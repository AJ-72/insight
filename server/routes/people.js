// Module 1: employees, departments, programmes, projects (with linked employee/project progress).
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin, canSee, isManagerial, scopeSql } from '../lib/auth.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { parse, textReq, textOpt, dateOpt, idOpt, bool, id as idSchema } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { leaveBalances } from '../services/leaveRules.js';
import { addDays, monthStart } from '../lib/dates.js';
import { getSettings, calendar } from '../lib/settings.js';
import { taskVisible } from '../lib/access.js';

const empSchema = z.object({
  name: textReq(120), email: z.string().trim().toLowerCase().email().max(200),
  phone: textOpt(30), whatsapp: textOpt(30), emergency_contact: textOpt(200), address: textOpt(300),
  designation: textOpt(120), department_id: idOpt, joining_date: dateOpt,
  role: z.enum(['ceo', 'admin', 'manager', 'employee']), org_wide: bool, manager_id: idOpt, daily_reports: bool, active: bool,
  notify_email: bool, notify_whatsapp: bool, notify_inapp: bool,
});

export default function peopleRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  const EMP_COLS = 'e.id, e.name, e.email, e.phone, e.whatsapp, e.emergency_contact, e.address, e.designation, e.department_id, d.name AS department, e.joining_date, e.role, e.org_wide, e.manager_id, m.name AS manager_name, e.daily_reports, e.active, e.notify_email, e.notify_whatsapp, e.notify_inapp, e.last_login';
  const EMP_FROM = 'FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id';

  // ---------- employees ----------
  r.get('/employees', async (req, res) => {
    const q = (req.query.q || '').trim();
    const rows = await db.query(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE ${scopeSql(req.user, 'e.id')} ${req.query.all === '1' ? '' : 'AND e.active'} ${q ? 'AND (e.name ILIKE $1 OR e.designation ILIKE $1 OR d.name ILIKE $1)' : ''} ORDER BY e.active DESC, e.name`, q ? [`%${q}%`] : []);
    // contact details of others are visible to managers only
    res.json(rows.map((e) => (isManagerial(req.user) || e.id === req.user.id ? e : { ...e, phone: null, whatsapp: null, emergency_contact: null, address: null, email: e.email })));
  });

  async function assertCycleFree(empId, managerId) {
    let cur = managerId; const seen = new Set();
    while (cur) { if (cur === empId) throw bad('This would make a reporting loop. Choose a different manager.'); if (seen.has(cur)) break; seen.add(cur); cur = (await db.one('SELECT manager_id FROM employees WHERE id = $1', [cur]))?.manager_id; }
  }
  function assertRoleRights(user, b, existing) {
    const top = user.role === 'ceo' || user.role === 'admin';
    if ((b.role === 'ceo' || b.role === 'admin' || b.org_wide) && !top && !(existing && existing.role === b.role && existing.org_wide === b.org_wide)) throw forbidden('Only the CEO or an administrator can give the CEO or admin role, or organisation-wide access.');
    if ((existing?.role === 'ceo' || existing?.role === 'admin') && !top) throw forbidden('Only the CEO or an administrator can change the CEO or an administrator.');
  }

  r.post('/employees', requireAdmin, async (req, res) => {
    const b = parse(empSchema.partial({ role: true, org_wide: true, daily_reports: true, active: true, notify_email: true, notify_whatsapp: true, notify_inapp: true }), req.body);
    const data = { role: 'employee', org_wide: false, daily_reports: true, active: true, notify_email: true, notify_whatsapp: true, notify_inapp: true, ...b };
    assertRoleRights(req.user, data, null);
    if (data.manager_id) await assertCycleFree(-1, data.manager_id);
    const keys = Object.keys(data);
    try {
      const row = await db.one(`INSERT INTO employees(${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, keys.map((k) => data[k]));
      await audit(db, 'employee', row.id, 'created', req.user.id, { email: data.email });
      res.status(201).json({ id: row.id });
    } catch (e) { if (e.code === '23505') throw conflict('An employee with this email already exists.'); throw e; }
  });

  r.patch('/employees/:id', requireAdmin, async (req, res) => {
    const eid = parse(idSchema, req.params.id);
    const existing = await db.one('SELECT * FROM employees WHERE id = $1', [eid]);
    if (!existing) throw notFound('Employee not found.');
    const b = parse(empSchema.partial(), req.body);
    const merged = { ...existing, ...b };
    assertRoleRights(req.user, merged, existing);
    if (b.manager_id) { if (b.manager_id === eid) throw bad('A person cannot be their own manager.'); await assertCycleFree(eid, b.manager_id); }
    if (b.active === false) {
      if (eid === req.user.id) throw bad('You cannot deactivate yourself.');
      if (existing.role === 'ceo' && (await db.val("SELECT COUNT(*) FROM employees WHERE role='ceo' AND active AND id <> $1", [eid])) === 0) throw bad('The last active CEO cannot be deactivated.');
    }
    if (b.role && b.role !== 'ceo' && existing.role === 'ceo' && (await db.val("SELECT COUNT(*) FROM employees WHERE role='ceo' AND active AND id <> $1", [eid])) === 0) throw bad('There must be at least one CEO.');
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    try { await db.query(`UPDATE employees SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [eid, ...keys.map((k) => b[k])]); }
    catch (e) { if (e.code === '23505') throw conflict('An employee with this email already exists.'); throw e; }
    await audit(db, 'employee', eid, 'updated', req.user.id, b);
    res.json({ ok: true });
  });

  /** Profile page: the person's own work across projects, plus attendance and compliance. */
  r.get('/employees/:id/overview', async (req, res) => {
    const eid = parse(idSchema, req.params.id);
    if (!canSee(req.user, eid)) throw forbidden('You cannot see this person.');
    const emp = await db.one(`SELECT ${EMP_COLS} ${EMP_FROM} WHERE e.id = $1`, [eid]);
    if (!emp) throw notFound('Employee not found.');
    if (!isManagerial(req.user) && eid !== req.user.id) Object.assign(emp, { phone: null, whatsapp: null, emergency_contact: null, address: null });
    const today = ctx.today();
    const byStatus = await db.query("SELECT t.status, COUNT(*) AS n FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = $1 AND NOT t.is_template GROUP BY t.status", [eid]);
    const overdue = await db.val("SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status <> 'completed' AND t.deadline < $2", [eid, today]);
    const projects = await db.query(`SELECT p.id, p.name, p.location, COUNT(*) AS tasks, COUNT(*) FILTER (WHERE t.status = 'completed') AS completed,
        COUNT(*) FILTER (WHERE t.status <> 'completed' AND t.deadline < $2) AS overdue, ROUND(AVG(t.progress)) AS progress
      FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN projects p ON p.id = t.project_id WHERE ta.employee_id = $1 AND NOT t.is_template GROUP BY p.id ORDER BY tasks DESC`, [eid, today]);
    const cal = await calendar(db, await getSettings(db));
    const from = addDays(today, -29);
    const reportDays = (await db.query('SELECT report_date FROM daily_reports WHERE employee_id = $1 AND report_date BETWEEN $2 AND $3', [eid, from, today])).map((x) => x.report_date);
    let expected = 0, submitted = 0;
    for (let d = from; d <= today; d = addDays(d, 1)) if (cal.isWorkingDay(d)) { expected++; if (reportDays.includes(d)) submitted++; }
    const month = monthStart(today);
    const wfhDays = await db.val("SELECT COALESCE(SUM(days),0) FROM wfh_requests WHERE employee_id=$1 AND status='approved' AND start_date >= $2", [eid, month]);
    const weekendHours = await db.val("SELECT COALESCE(SUM(COALESCE(actual_hours, planned_hours)),0) FROM weekend_work WHERE employee_id=$1 AND status='approved' AND work_date >= $2", [eid, month]);
    const leave = await leaveBalances(db, eid, Number(today.slice(0, 4)));
    const recentReports = await db.query('SELECT report_date, completed, worked_on, pending, support_needed FROM daily_reports WHERE employee_id = $1 ORDER BY report_date DESC LIMIT 5', [eid]);
    const openTasks = await db.query(`SELECT t.id, t.code, t.title, t.status, t.progress, t.deadline, t.priority, p.name AS project_name FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN projects p ON p.id = t.project_id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status <> 'completed' ORDER BY t.deadline NULLS LAST LIMIT 15`, [eid]);
    res.json({ employee: emp, byStatus, overdue, projects, compliance: { expected, submitted }, wfhDays, weekendHours, leave, recentReports, openTasks });
  });

  r.get('/departments', async (_req, res) => res.json(await db.query('SELECT * FROM departments ORDER BY name')));
  r.post('/departments', requireAdmin, async (req, res) => {
    const b = parse(z.object({ name: textReq(80) }), req.body);
    try { res.status(201).json(await db.one('INSERT INTO departments(name) VALUES ($1) RETURNING *', [b.name])); } catch (e) { if (e.code === '23505') throw conflict('This department already exists.'); throw e; }
  });
  r.delete('/departments/:id', requireAdmin, async (req, res) => { await db.query('DELETE FROM departments WHERE id = $1', [parse(idSchema, req.params.id)]); res.json({ ok: true }); });

  // ---------- programmes ----------
  r.get('/programmes', async (_req, res) => res.json(await db.query('SELECT * FROM programmes ORDER BY name')));
  r.post('/programmes', requireAdmin, async (req, res) => {
    const b = parse(z.object({ name: textReq(120), description: textOpt(1000) }), req.body);
    try { res.status(201).json(await db.one('INSERT INTO programmes(name, description) VALUES ($1,$2) RETURNING *', [b.name, b.description])); } catch (e) { if (e.code === '23505') throw conflict('This programme already exists.'); throw e; }
  });
  r.patch('/programmes/:id', requireAdmin, async (req, res) => {
    const b = parse(z.object({ name: textReq(120), description: textOpt(1000) }).partial(), req.body);
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE programmes SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [parse(idSchema, req.params.id), ...keys.map((k) => b[k])]);
    res.json({ ok: true });
  });

  // ---------- projects ----------
  const projSchema = z.object({ name: textReq(120), programme_id: idOpt, location: textOpt(120), lead_id: idOpt, start_date: dateOpt, end_date: dateOpt, status: z.enum(['planned', 'active', 'on_hold', 'completed']), description: textOpt(2000) });
  const canEditProject = async (user, pid) => {
    if (user.isAll) return true;
    if (user.role !== 'manager') return false;
    const p = await db.one('SELECT lead_id FROM projects WHERE id = $1', [pid]);
    return !!p && p.lead_id === user.id;
  };

  r.post('/projects', async (req, res) => {
    if (!isManagerial(req.user)) throw forbidden('Only managers and the CEO can create projects.');
    const b = parse(projSchema.partial({ status: true }), req.body);
    if (b.start_date && b.end_date && b.end_date < b.start_date) throw bad('The end date cannot be before the start date.');
    const data = { status: 'active', ...b }; const keys = Object.keys(data);
    try { const row = await db.one(`INSERT INTO projects(${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, keys.map((k) => data[k])); await audit(db, 'project', row.id, 'created', req.user.id); res.status(201).json({ id: row.id }); }
    catch (e) { if (e.code === '23505') throw conflict('A project with this name already exists.'); throw e; }
  });
  r.patch('/projects/:id', async (req, res) => {
    const pid = parse(idSchema, req.params.id);
    if (!(await canEditProject(req.user, pid))) throw forbidden('Only the CEO, a designated manager or the project lead can edit this project.');
    const b = parse(projSchema.partial(), req.body);
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE projects SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [pid, ...keys.map((k) => b[k])]);
    await audit(db, 'project', pid, 'updated', req.user.id, b);
    res.json({ ok: true });
  });
  r.delete('/projects/:id', async (req, res) => {
    const pid = parse(idSchema, req.params.id);
    if (!(await canEditProject(req.user, pid))) throw forbidden('Only the CEO, a designated manager or the project lead can delete this project.');
    const count = await db.val('SELECT COUNT(*) FROM tasks WHERE project_id = $1', [pid]);
    if (count > 0) throw conflict(`Cannot delete this project: it has ${count} task(s). Move or delete them first.`);
    await db.query('DELETE FROM projects WHERE id = $1', [pid]);
    await audit(db, 'project', pid, 'deleted', req.user.id);
    res.json({ ok: true });
  });

  /** Task numbers per project use only tasks the user may see; employees see only projects they work on. */
  r.get('/projects', async (req, res) => {
    const today = ctx.today();
    const vis = taskVisible(req.user, 't');
    const rows = await db.query(`SELECT p.id, p.name, p.location, p.status, p.start_date, p.end_date, p.programme_id, pr.name AS programme_name, p.lead_id, l.name AS lead_name,
        COUNT(t.id) AS tasks, COUNT(t.id) FILTER (WHERE t.status = 'completed') AS completed,
        COUNT(t.id) FILTER (WHERE t.status <> 'completed' AND t.deadline < $1) AS overdue,
        COUNT(t.id) FILTER (WHERE t.status IN ('blocked','on_hold')) AS stuck,
        COALESCE(ROUND(AVG(t.progress)), 0) AS progress
      FROM projects p LEFT JOIN programmes pr ON pr.id = p.programme_id LEFT JOIN employees l ON l.id = p.lead_id
      LEFT JOIN tasks t ON t.project_id = p.id AND NOT t.is_template AND ${vis}
      GROUP BY p.id, pr.name, l.name ORDER BY pr.name NULLS LAST, p.name`, [today]);
    res.json(req.user.isAll || isManagerial(req.user) ? rows : rows.filter((p) => p.tasks > 0));
  });

  /** Project page: overall progress AND each employee's contribution — the key link between the two views. */
  r.get('/projects/:id', async (req, res) => {
    const pid = parse(idSchema, req.params.id);
    const today = ctx.today(); const vis = taskVisible(req.user, 't');
    const p = await db.one('SELECT p.*, pr.name AS programme_name, l.name AS lead_name FROM projects p LEFT JOIN programmes pr ON pr.id = p.programme_id LEFT JOIN employees l ON l.id = p.lead_id WHERE p.id = $1', [pid]);
    if (!p) throw notFound('Project not found.');
    const stats = await db.one(`SELECT COUNT(*) AS tasks, COUNT(*) FILTER (WHERE t.status='completed') AS completed, COUNT(*) FILTER (WHERE t.status='in_progress') AS in_progress,
        COUNT(*) FILTER (WHERE t.status='not_started') AS not_started, COUNT(*) FILTER (WHERE t.status='on_hold') AS on_hold, COUNT(*) FILTER (WHERE t.status='blocked') AS blocked,
        COUNT(*) FILTER (WHERE t.status<>'completed' AND t.deadline < $2) AS overdue, COALESCE(ROUND(AVG(t.progress)),0) AS progress
      FROM tasks t WHERE t.project_id = $1 AND NOT t.is_template AND ${vis}`, [pid, today]);
    const contributors = await db.query(`SELECT e.id, e.name, e.designation, COUNT(*) AS tasks, COUNT(*) FILTER (WHERE t.status='completed') AS completed,
        COUNT(*) FILTER (WHERE t.status<>'completed' AND t.deadline < $2) AS overdue, COALESCE(ROUND(AVG(t.progress)),0) AS progress
      FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id
      WHERE t.project_id = $1 AND NOT t.is_template AND ${vis} AND ${scopeSql(req.user, 'e.id')} GROUP BY e.id ORDER BY tasks DESC`, [pid, today]);
    const tasks = await db.query(`SELECT t.id, t.code, t.title, t.status, t.progress, t.deadline, t.priority,
        (t.status<>'completed' AND t.deadline < $2) AS overdue,
        COALESCE((SELECT string_agg(e.name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id),'') AS assignee_names
      FROM tasks t WHERE t.project_id = $1 AND NOT t.is_template AND ${vis} ORDER BY (t.status='completed'), t.deadline NULLS LAST LIMIT 200`, [pid, today]);
    const meetings = await db.query(`SELECT m.id, m.title, m.meeting_date, m.kind FROM meetings m WHERE m.project_id = $1 AND ${(await import('../lib/access.js')).meetingVisible(req.user)} ORDER BY m.meeting_date DESC LIMIT 10`, [pid]);
    const stories = await db.query(`SELECT s.id, s.title, s.story_date, s.person_type FROM stories s WHERE s.project_id = $1 AND ${scopeSql(req.user, 's.recorded_by')} ORDER BY s.story_date DESC LIMIT 10`, [pid]);
    const weekend = await db.one("SELECT COALESCE(SUM(COALESCE(actual_hours, planned_hours)),0) AS hours FROM weekend_work WHERE project_id = $1 AND status='approved'", [pid]);
    res.json({ project: p, stats, contributors, tasks, meetings, stories, weekendHours: weekend.hours, canEdit: await canEditProject(req.user, pid) });
  });

  return r;
}
