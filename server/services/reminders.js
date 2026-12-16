// Module 8: automated reminders. runTick() is called every ~15 minutes by an external scheduler.
// It is idempotent: every message has a dedupe key (type + date + person), so late or repeated calls never double-send.
import { localParts, minutes, addDays, diffDays, pretty } from '../lib/dates.js';
import { getSettings, calendar } from '../lib/settings.js';
import { generateRecurring } from './tasks.js';

const list = (rows, fmt, n = 6) => rows.slice(0, n).map((r, i) => `${i + 1}. ${fmt(r)}`).join('\n') + (rows.length > n ? `\n…and ${rows.length - n} more` : '');

export async function runTick(ctx, { force = false } = {}) {
  const { db, cfg, notifier } = ctx;
  const now = ctx.now();
  const { date, time } = localParts(now, cfg.timezone);
  const settings = await getSettings(db);
  const cal = await calendar(db, settings);
  const R = settings.reminders;
  const out = { date, time, working_day: cal.isWorkingDay(date), recurring_created: 0, sent: {} };

  // Recurring tasks are generated every day, even on off days.
  for (const t of await db.query('SELECT id FROM tasks WHERE is_template')) out.recurring_created += await generateRecurring(ctx, t.id, date);

  if (!out.working_day) return out;

  const nowMin = minutes(time);
  const due = (key) => R[key]?.enabled && (force || (nowMin >= minutes(R[key].time) && nowMin <= minutes(R[key].time) + settings.work.window_hours * 60));
  const chans = (key) => R[key].channels;
  const count = (key, ok) => { if (ok) out.sent[key] = (out.sent[key] || 0) + 1; };

  const staff = await db.query(`SELECT e.id, e.name, e.manager_id FROM employees e WHERE e.active AND e.daily_reports AND (e.joining_date IS NULL OR e.joining_date <= $1)
      AND NOT EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND l.half_day = 'none' AND $1 BETWEEN l.start_date AND l.end_date)`, [date]);
  const hasPlan = new Set((await db.query('SELECT employee_id FROM daily_plans WHERE plan_date = $1', [date])).map((r) => r.employee_id));
  const hasReport = new Set((await db.query('SELECT employee_id FROM daily_reports WHERE report_date = $1', [date])).map((r) => r.employee_id));

  // 1. Morning planning
  if (due('morning_plan')) {
    const prevDay = (() => { let d = addDays(date, -1); for (let i = 0; i < 7 && cal.isOffDay(d); i++) d = addDays(d, -1); return d; })();
    for (const e of staff) {
      if (hasPlan.has(e.id)) continue;
      const open = await db.val("SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status <> 'completed' AND (t.start_date IS NULL OR t.start_date <= $2)", [e.id, date]);
      const dueToday = await db.val("SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status <> 'completed' AND t.deadline = $2", [e.id, date]);
      const missedYesterday = !(await db.one('SELECT 1 AS ok FROM daily_reports WHERE employee_id = $1 AND report_date = $2', [e.id, prevDay])) && !(await db.one("SELECT 1 AS ok FROM leave_requests WHERE employee_id = $1 AND status = 'approved' AND half_day = 'none' AND $2 BETWEEN start_date AND end_date", [e.id, prevDay]));
      const wfhPending = await db.val("SELECT COUNT(*) FROM wfh_requests WHERE employee_id = $1 AND status = 'approved' AND end_date < $2 AND actual_work IS NULL", [e.id, date]);
      const body = `Good morning ${e.name.split(' ')[0]}. Please enter your planned tasks for today.\nYou have ${open} open task(s)${dueToday ? `, ${dueToday} due today` : ''}.` + (missedYesterday ? `\nYour report for ${pretty(prevDay)} is missing. Please add it.` : '') + (wfhPending ? `\nPlease record the actual work for ${wfhPending} work-from-home request(s).` : '');
      count('morning_plan', await notifier.notify({ to: e.id, kind: 'morning_plan', title: 'Plan your day', body, link: '#/daily', channels: chans('morning_plan'), dedupe: `morning:${date}` }));
    }
  }

  // 2. Evening update
  if (due('evening_update')) {
    for (const e of staff) {
      if (hasReport.has(e.id)) continue;
      const body = 'Please submit your daily report:\n• What did you complete today?\n• What did you work on?\n• What is pending, and why?\n• What will be carried forward?\n• Do you need any support?';
      count('evening_update', await notifier.notify({ to: e.id, kind: 'evening_update', title: 'Submit your daily report', body, link: '#/daily', channels: chans('evening_update'), dedupe: `evening:${date}` }));
    }
  }

  // 3. Missing daily reports: nudge the employee and tell the line managers and the CEO.
  if (due('missing_report')) {
    const missing = staff.filter((e) => !hasReport.has(e.id));
    for (const e of missing) count('missing_report', await notifier.notify({ to: e.id, kind: 'missing_report', title: "Today's report is not submitted", body: 'Your daily report for today is still missing. Please submit it now.', link: '#/daily', critical: false, channels: chans('missing_report'), dedupe: `missing:${date}` }));
    if (missing.length) {
      const byManager = new Map();
      const approvers = (await db.query("SELECT id FROM employees WHERE active AND (role IN ('ceo','admin') OR org_wide)")).map((r) => r.id);
      for (const e of missing) {
        const chain = (await db.query(`WITH RECURSIVE up(id) AS (SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL UNION SELECT x.manager_id FROM employees x JOIN up ON x.id = up.id WHERE x.manager_id IS NOT NULL) SELECT id FROM up`, [e.id])).map((r) => r.id);
        for (const m of new Set([...chain, ...approvers])) { if (m === e.id) continue; if (!byManager.has(m)) byManager.set(m, []); byManager.get(m).push(e.name); }
      }
      for (const [mid, names] of byManager) count('missing_report_digest', await notifier.notify({ to: mid, kind: 'missing_digest', title: `${names.length} daily report(s) missing`, body: `Not submitted today:\n${names.slice(0, 15).join(', ')}`, link: '#/daily', channels: { ...chans('missing_report'), whatsapp: false }, dedupe: `missing-digest:${date}` }));
    }
  }

  // 4. Upcoming deadlines
  if (due('deadline_upcoming')) {
    const days = R.deadline_upcoming.days_before || [3, 1, 0];
    const dates = days.map((n) => addDays(date, n));
    const rows = await db.query(`SELECT ta.employee_id, t.id, t.code, t.title, t.deadline, t.priority FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id
      WHERE NOT t.is_template AND t.status <> 'completed' AND e.active AND t.deadline = ANY($1::date[]) ORDER BY t.deadline`, [dates]);
    const by = Map.groupBy(rows, (x) => x.employee_id);
    for (const [eid, items] of by) {
      const crit = items.some((i) => i.deadline === date && ['high', 'critical'].includes(i.priority));
      count('deadline_upcoming', await notifier.notify({ to: eid, kind: 'deadline', title: `${items.length} task(s) due soon`, body: list(items, (i) => `${i.title} — ${i.deadline === date ? 'TODAY' : 'due ' + pretty(i.deadline)}`), link: '#/tasks', critical: crit, channels: chans('deadline_upcoming'), dedupe: `deadline:${date}` }));
    }
  }

  // 5. Overdue tasks (employee) and a digest for managers/CEO
  if (due('overdue')) {
    const crit = R.overdue.critical_after_days ?? 3;
    const rows = await db.query(`SELECT ta.employee_id, e.name AS employee, e.manager_id, t.id, t.title, t.deadline, t.priority FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id
      WHERE NOT t.is_template AND t.status <> 'completed' AND t.deadline < $1 AND e.active ORDER BY t.deadline`, [date]);
    for (const [eid, items] of Map.groupBy(rows, (x) => x.employee_id)) {
      const isCrit = items.some((i) => diffDays(i.deadline, date) >= crit || i.priority === 'critical');
      count('overdue', await notifier.notify({ to: eid, kind: 'overdue', title: `${items.length} overdue task(s)`, body: list(items, (i) => `${i.title} — ${diffDays(i.deadline, date)} day(s) late`), link: '#/tasks?overdue=1', critical: isCrit, channels: chans('overdue'), dedupe: `overdue:${date}` }));
    }
    const managers = new Map();
    const approvers = (await db.query("SELECT id FROM employees WHERE active AND (role IN ('ceo','admin') OR org_wide)")).map((r) => r.id);
    for (const [eid, items] of Map.groupBy(rows, (x) => x.employee_id)) {
      const chain = (await db.query(`WITH RECURSIVE up(id) AS (SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL UNION SELECT x.manager_id FROM employees x JOIN up ON x.id = up.id WHERE x.manager_id IS NOT NULL) SELECT id FROM up`, [eid])).map((r) => r.id);
      for (const m of new Set([...chain, ...approvers])) { if (m === eid) continue; if (!managers.has(m)) managers.set(m, []); managers.get(m).push(`${items[0].employee}: ${items.length}`); }
    }
    for (const [mid, lines] of managers) count('overdue_digest', await notifier.notify({ to: mid, kind: 'overdue_digest', title: 'Overdue tasks in your team', body: lines.slice(0, 15).join('\n'), link: '#/tasks?overdue=1', channels: { ...chans('overdue'), whatsapp: false }, dedupe: `overdue-digest:${date}` }));
  }

  // 6. Pending approvals (leave, WFH, weekend work, deadline extensions, other)
  if (due('approvals_pending')) {
    const crit = R.approvals_pending.critical_after_days ?? 2;
    const pending = await db.query("SELECT a.id, a.type, a.title, a.requester_id, a.created_at FROM approvals a WHERE a.status = 'pending' ORDER BY a.created_at");
    if (pending.length) {
      for (const ap of await db.query("SELECT id FROM employees WHERE active AND (role IN ('ceo','admin') OR org_wide)")) {
        const mine = pending.filter((p) => p.requester_id !== ap.id);
        if (!mine.length) continue;
        const oldest = Math.max(...mine.map((p) => diffDays(String(p.created_at.toISOString ? p.created_at.toISOString() : p.created_at).slice(0, 10), date)));
        const types = Object.entries(Object.groupBy(mine, (p) => p.type)).map(([k, v]) => `${v.length} ${k}`).join(', ');
        count('approvals_pending', await notifier.notify({ to: ap.id, kind: 'approvals_pending', title: `${mine.length} request(s) waiting for approval`, body: `${types}.\n${list(mine, (p) => p.title, 5)}`, link: '#/approvals', critical: oldest >= crit, channels: chans('approvals_pending'), dedupe: `approvals:${date}` }));
      }
    }
  }
  return out;
}
