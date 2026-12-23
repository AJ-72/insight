// Module 3: daily plan (morning) and daily report (evening), linked to tasks; compliance tracking.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, scopeSql, isManagerial } from '../lib/auth.js';
import { bad, forbidden } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { parse, textReq, textOpt, dateOpt, idOpt, bool, date } from '../lib/validate.js';
import { taskVisible } from '../lib/access.js';
import { createTask, updateTask } from '../services/tasks.js';
import { getSettings, calendar } from '../lib/settings.js';
import { addDays, pretty } from '../lib/dates.js';

const newTask = z.object({ title: textReq(200), project_id: z.coerce.number().int().positive(), deadline: dateOpt, priority: z.enum(['low', 'medium', 'high', 'critical']).optional() });
const planSchema = z.object({
  date, notes: textOpt(2000),
  items: z.array(z.object({ task_id: idOpt, text: textOpt(300), subtask_id: idOpt })).max(30).default([]),
  new_tasks: z.array(newTask).max(10).default([]),
});
const reportSchema = z.object({
  date, completed: textOpt(3000), worked_on: textOpt(3000), other_work: textOpt(3000), pending: textOpt(3000), pending_reason: textOpt(2000), carry_forward: textOpt(2000),
  support_needed: bool.default(false), support_details: textOpt(2000),
  tasks: z.array(z.object({ task_id: z.coerce.number().int().positive(), progress: z.coerce.number().int().min(0).max(100).nullish(), note: textOpt(500) })).max(30).default([]),
  new_tasks: z.array(newTask).max(10).default([]),
});

export default function dailyRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  async function checkDate(d, kind) {
    const settings = await getSettings(db); const today = ctx.today();
    const back = settings.work.backfill_days;
    if (d > addDays(today, kind === 'plan' ? 1 : 0)) throw bad(kind === 'plan' ? 'You can plan only for today or tomorrow.' : 'You cannot submit a report for a future date.');
    if (d < addDays(today, -back)) throw bad(`Reports can be added only for the last ${back} days. Ask your manager if you need to add an older one.`);
  }
  async function assertTasksVisible(user, ids) {
    for (const id of ids) if (!(await db.one(`SELECT 1 AS ok FROM tasks t WHERE t.id = $1 AND ${taskVisible(user)}`, [id]))) throw bad(`Task ${id} was not found.`);
  }
  const planItemTable = 'daily_plan_items';

  r.get('/daily/today', async (req, res) => {
    const u = req.user; const today = ctx.today();
    const d = req.query.date || today;
    const cal = await calendar(db, await getSettings(db));
    const plan = await db.one('SELECT * FROM daily_plans WHERE employee_id = $1 AND plan_date = $2', [u.id, d]);
    if (plan) plan.items = await db.query(`SELECT i.id, i.task_id, i.subtask_id, i.text, t.code, t.title, t.status, t.progress, s.title AS subtask_title FROM daily_plan_items i LEFT JOIN tasks t ON t.id = i.task_id LEFT JOIN subtasks s ON s.id = i.subtask_id WHERE i.plan_id = $1 ORDER BY i.id`, [plan.id]);
    const report = await db.one('SELECT * FROM daily_reports WHERE employee_id = $1 AND report_date = $2', [u.id, d]);
    if (report) report.tasks = await db.query('SELECT rt.task_id, rt.progress_after AS progress, rt.note, t.code, t.title FROM daily_report_tasks rt JOIN tasks t ON t.id = rt.task_id WHERE rt.report_id = $1', [report.id]);
    const prev = await db.one('SELECT report_date, carry_forward, pending FROM daily_reports WHERE employee_id = $1 AND report_date < $2 ORDER BY report_date DESC LIMIT 1', [u.id, d]);
    const myTasks = await db.query(`SELECT t.id, t.code, t.title, t.status, t.progress, t.deadline, t.priority, p.name AS project_name, (t.status <> 'completed' AND t.deadline < $2) AS overdue
      FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id AND ta.employee_id = $1 JOIN projects p ON p.id = t.project_id
      WHERE NOT t.is_template AND (t.status <> 'completed' OR t.completion_date = $2) AND (t.start_date IS NULL OR t.start_date <= $2) ORDER BY t.deadline NULLS LAST`, [u.id, d]);
    const mySubtasks = await db.query(`SELECT s.id, s.title, s.description, s.status, s.due_date, t.id AS task_id, t.code AS task_code, t.title AS task_title, p.name AS project_name
      FROM subtasks s JOIN tasks t ON t.id = s.task_id JOIN projects p ON p.id = t.project_id
      WHERE s.assignee_id = $1 AND s.status = 'pending' ORDER BY s.due_date NULLS LAST, s.created_at`, [u.id]);
    const leave = await db.one("SELECT id, half_day FROM leave_requests WHERE employee_id = $1 AND status = 'approved' AND $2 BETWEEN start_date AND end_date", [u.id, d]);
    const wfh = await db.one("SELECT id FROM wfh_requests WHERE employee_id = $1 AND status = 'approved' AND $2 BETWEEN start_date AND end_date", [u.id, d]);
    res.json({ date: d, today, plan, report, previous: prev, myTasks, mySubtasks, onLeave: leave, wfh: !!wfh, offDay: cal.offReason(d) });
  });

  r.put('/daily/plan', async (req, res) => {
    const u = req.user; const b = parse(planSchema, req.body);
    await checkDate(b.date, 'plan');
    const created = [];
    for (const nt of b.new_tasks) created.push(await createTask(ctx, u, { ...nt, assignee_ids: [u.id], start_date: b.date }));
    const items = [...b.items.filter((i) => i.task_id || i.text || i.subtask_id), ...created.map((id) => ({ task_id: id, text: null }))];
    if (!items.length && !(b.notes || '').trim()) throw bad('Please add at least one planned task or a note.');
    await assertTasksVisible(u, items.map((i) => i.task_id).filter(Boolean));
    const wasUpdate = !!(await db.one('SELECT 1 AS ok FROM daily_plans WHERE employee_id = $1 AND plan_date = $2', [u.id, b.date]));
    const planId = await db.tx(async (t) => {
      const p = await t.one('INSERT INTO daily_plans(employee_id, plan_date, notes, submitted_at) VALUES ($1,$2,$3,now()) ON CONFLICT (employee_id, plan_date) DO UPDATE SET notes = EXCLUDED.notes, submitted_at = now() RETURNING id', [u.id, b.date, b.notes]);
      await t.query('DELETE FROM daily_plan_items WHERE plan_id = $1', [p.id]);
      for (const i of items) await t.query('INSERT INTO daily_plan_items(plan_id, task_id, subtask_id, text) VALUES ($1,$2,$3,$4)', [p.id, i.task_id || null, i.subtask_id || null, i.text || null]);
      return p.id;
    });
    // Notify managers/CEO about the plan submission (informational, not for approval)
    if (!wasUpdate) {
      const taskNames = items.filter((i) => i.task_id).length;
      const args = { kind: 'plan_submitted', title: `${u.name} submitted today's plan`, body: `${u.name} has submitted their morning plan with ${taskNames ? taskNames + ' task(s)' : 'other work'}${b.notes ? '. Note: ' + b.notes : ''}`, link: '#/daily', critical: false, dedupe: `plan:${u.id}:${b.date}` };
      const managers = await db.query(`WITH RECURSIVE up(id) AS (SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL UNION SELECT e.manager_id FROM employees e JOIN up ON e.id = up.id WHERE e.manager_id IS NOT NULL) SELECT id FROM up`, [u.id]);
      if (managers.length) for (const m of managers) await ctx.notifier.notify({ ...args, to: m.id });
      await ctx.notifier.notifyApprovers(args, u.id);
    }
    await audit(db, 'daily_plan', planId, 'submitted', u.id);
    res.json({ ok: true, id: planId, new_task_ids: created });
  });

  r.put('/daily/report', async (req, res) => {
    const u = req.user; const b = parse(reportSchema, req.body);
    await checkDate(b.date, 'report');
    const has = b.tasks.length || b.new_tasks.length;
    if (!has) throw bad('Please tick at least one task or add a new one.');
    // Only apply when these optional fields are sent (the current screen does not send them).
    if ((b.pending || '').trim() && !(b.pending_reason || '').trim()) throw bad('Please tell us why these items are pending.');
    if (b.support_needed && !(b.support_details || '').trim()) throw bad('Please describe what support you need.');
    await assertTasksVisible(u, b.tasks.map((t) => t.task_id));

    const created = [];
    for (const nt of b.new_tasks) created.push(await createTask(ctx, u, { ...nt, assignee_ids: [u.id], start_date: b.date }));
    const links = [...b.tasks, ...created.map((id) => ({ task_id: id, progress: null, note: 'New task added in report' }))];

    const wasSubmitted = !!(await db.one('SELECT 1 AS ok FROM daily_reports WHERE employee_id = $1 AND report_date = $2', [u.id, b.date]));
    const reportId = await db.tx(async (t) => {
      const p = await t.one(`INSERT INTO daily_reports(employee_id, report_date, completed, worked_on, pending, pending_reason, carry_forward, support_needed, support_details, submitted_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) ON CONFLICT (employee_id, report_date) DO UPDATE SET completed=EXCLUDED.completed, worked_on=EXCLUDED.worked_on, pending=EXCLUDED.pending,
        pending_reason=EXCLUDED.pending_reason, carry_forward=EXCLUDED.carry_forward, support_needed=EXCLUDED.support_needed, support_details=EXCLUDED.support_details, submitted_at=now() RETURNING id`,
        [u.id, b.date, b.completed, b.worked_on, b.pending, b.pending_reason, b.carry_forward, b.support_needed, b.support_details]);
      await t.query('DELETE FROM daily_report_tasks WHERE report_id = $1', [p.id]);
      for (const l of links) await t.query('INSERT INTO daily_report_tasks(report_id, task_id, progress_after, note) VALUES ($1,$2,$3,$4)', [p.id, l.task_id, l.progress ?? null, l.note || null]);
      return p.id;
    });

    // Update task progress from the report (best effort; problems are returned as warnings, the report is saved).
    const warnings = [];
    for (const l of b.tasks) {
      if (l.progress === null || l.progress === undefined) continue;
      try {
        const cur = await db.one('SELECT progress, status FROM tasks WHERE id = $1', [l.task_id]);
        if (cur && cur.progress !== l.progress) await updateTask(ctx, u, l.task_id, { progress: l.progress });
      } catch (e) { const t = await db.one('SELECT code FROM tasks WHERE id = $1', [l.task_id]); warnings.push(`${t?.code || l.task_id}: ${e.message}`); }
    }

    if (b.support_needed && !wasSubmitted) {
      const args = { kind: 'support_needed', title: `${u.name} needs support`, body: `${b.support_details}\n(Daily report ${pretty(b.date)})`, link: '#/daily', critical: true, dedupe: `support:${u.id}:${b.date}` };
      const managers = await db.query(`WITH RECURSIVE up(id) AS (SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL UNION SELECT e.manager_id FROM employees e JOIN up ON e.id = up.id WHERE e.manager_id IS NOT NULL) SELECT id FROM up`, [u.id]);
      if (managers.length) for (const m of managers) await ctx.notifier.notify({ ...args, to: m.id });
      else await ctx.notifier.notifyApprovers(args, u.id);
    }
    res.json({ ok: true, id: reportId, new_task_ids: created, warnings });
  });

  /** Who has submitted and who has not (managers see their team, CEO sees everyone). */
  r.get('/daily/compliance', async (req, res) => {
    if (!isManagerial(req.user)) throw forbidden('Only managers can see team compliance.');
    const d = req.query.date || ctx.today();
    const cal = await calendar(db, await getSettings(db));
    const rows = await db.query(`SELECT e.id, e.name, e.designation, e.manager_id,
        pl.submitted_at AS plan_at, rp.submitted_at AS report_at, rp.support_needed,
        (SELECT l.half_day FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND $1 BETWEEN l.start_date AND l.end_date LIMIT 1) AS leave_half,
        EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND $1 BETWEEN l.start_date AND l.end_date) AS on_leave,
        EXISTS (SELECT 1 FROM wfh_requests w WHERE w.employee_id = e.id AND w.status = 'approved' AND $1 BETWEEN w.start_date AND w.end_date) AS wfh
      FROM employees e LEFT JOIN daily_plans pl ON pl.employee_id = e.id AND pl.plan_date = $1 LEFT JOIN daily_reports rp ON rp.employee_id = e.id AND rp.report_date = $1
      WHERE e.active AND e.daily_reports AND (e.joining_date IS NULL OR e.joining_date <= $1) AND ${scopeSql(req.user, 'e.id')} AND e.id <> $2 ORDER BY e.name`, [d, req.user.id]);
    const off = cal.offReason(d);
    res.json({ date: d, offDay: off, rows: rows.map((x) => ({ ...x, status: off ? 'off' : x.on_leave && x.leave_half === 'none' ? 'leave' : x.report_at ? 'submitted' : 'missing' })) });
  });

  r.get('/daily/reports', async (req, res) => {
    const u = req.user; const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [scopeSql(u, 'r.employee_id')];
    if (q.employee) where.push(`r.employee_id = ${p(Number(q.employee))}`);
    if (q.from) where.push(`r.report_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`r.report_date <= ${p(String(q.to))}`);
    if (q.support === '1') where.push('r.support_needed');
    if (q.project) where.push(`EXISTS (SELECT 1 FROM daily_report_tasks rt JOIN tasks t ON t.id = rt.task_id WHERE rt.report_id = r.id AND t.project_id = ${p(Number(q.project))})`);
    const rows = await db.query(`SELECT r.*, e.name AS employee_name,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('task_id', t.id, 'code', t.code, 'title', t.title, 'progress', rt.progress_after, 'note', rt.note)) FROM daily_report_tasks rt JOIN tasks t ON t.id = rt.task_id WHERE rt.report_id = r.id), '[]'::jsonb) AS tasks
      FROM daily_reports r JOIN employees e ON e.id = r.employee_id WHERE ${where.join(' AND ')} ORDER BY r.report_date DESC, e.name LIMIT 200`, params);
    res.json(rows);
  });

  return r;
}
