// Modules 4, 5 and 6: leave, WFH, weekend work, and the approval centre.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin, scopeSql, canSee, isManagerial } from '../lib/auth.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { parse, textReq, textOpt, date, dateOpt, idOpt, id as idSchema } from '../lib/validate.js';
import { getSettings, calendar } from '../lib/settings.js';
import { leaveDays, assertNoOverlap, assertBalance, leaveBalances } from '../services/leaveRules.js';
import { createApproval, announceApproval, decide, cancelRequest } from '../services/approvals.js';
import { pretty, eachDate, diffDays } from '../lib/dates.js';
import { audit } from '../lib/audit.js';

export default function leaveRoutes(ctx) {
  const r = Router();
  const { db } = ctx;
  const cal = async () => calendar(db, await getSettings(db));

  // ---------------- leave ----------------
  r.get('/leave/types', async (_req, res) => res.json(await db.query('SELECT * FROM leave_types ORDER BY id')));
  r.post('/leave/types', requireAdmin, async (req, res) => {
    const b = parse(z.object({ name: textReq(60), annual_quota: z.coerce.number().min(0).max(366), paid: z.boolean().default(true), allow_half_day: z.boolean().default(true), check_balance: z.boolean().default(true), is_comp_off: z.boolean().default(false) }), req.body);
    try { res.status(201).json(await db.one('INSERT INTO leave_types(name, annual_quota, paid, allow_half_day, check_balance, is_comp_off) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [b.name, b.annual_quota, b.paid, b.allow_half_day, b.check_balance, b.is_comp_off])); }
    catch (e) { if (e.code === '23505') throw conflict('This leave type already exists.'); throw e; }
  });
  r.patch('/leave/types/:id', requireAdmin, async (req, res) => {
    const b = parse(z.object({ annual_quota: z.coerce.number().min(0).max(366), active: z.boolean(), allow_half_day: z.boolean(), check_balance: z.boolean() }).partial(), req.body);
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE leave_types SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [parse(idSchema, req.params.id), ...keys.map((k) => b[k])]);
    res.json({ ok: true });
  });

  r.get('/leave/balances', async (req, res) => {
    const eid = req.query.employee ? Number(req.query.employee) : req.user.id;
    if (!canSee(req.user, eid)) throw forbidden();
    res.json(await leaveBalances(db, eid, Number(req.query.year) || Number(ctx.today().slice(0, 4))));
  });
  r.put('/leave/balances', requireAdmin, async (req, res) => {
    const b = parse(z.object({ employee_id: idSchema, leave_type_id: idSchema, year: z.coerce.number().int().min(2000).max(2100), allotted: z.coerce.number().min(0).max(366) }), req.body);
    await db.query('INSERT INTO leave_balances(employee_id, leave_type_id, year, allotted) VALUES ($1,$2,$3,$4) ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET allotted = EXCLUDED.allotted', [b.employee_id, b.leave_type_id, b.year, b.allotted]);
    await audit(db, 'leave_balance', b.employee_id, 'adjusted', req.user.id, b);
    res.json({ ok: true });
  });

  /** Preview of duration before the employee submits. */
  r.get('/leave/calc', async (req, res) => {
    const { start, end, half } = req.query;
    try { parse(z.object({ start: date, end: date }), { start, end }); res.json({ days: leaveDays(await cal(), start, end, half || 'none') }); }
    catch (e) { res.json({ days: 0, error: e.message }); }
  });

  const leaveSchema = z.object({ leave_type_id: idSchema, start_date: date, end_date: date, half_day: z.enum(['none', 'first', 'second']).default('none'), reason: textReq(1000) });
  r.post('/leave', async (req, res) => {
    const u = req.user; const b = parse(leaveSchema, req.body);
    const type = await db.one('SELECT * FROM leave_types WHERE id = $1 AND active', [b.leave_type_id]);
    if (!type) throw bad('Leave type not found.');
    if (b.half_day !== 'none' && !type.allow_half_day) throw bad(`${type.name} cannot be taken as a half day.`);
    if (b.end_date < b.start_date) throw bad('The end date cannot be before the start date.');
    const days = leaveDays(await cal(), b.start_date, b.end_date, b.half_day);
    const out = await db.tx(async (t) => {
      await assertNoOverlap(t, u.id, b.start_date, b.end_date, { kind: 'leave', half: b.half_day });
      await assertBalance(t, u.id, type, days, Number(b.start_date.slice(0, 4)));
      const l = await t.one('INSERT INTO leave_requests(employee_id, leave_type_id, start_date, end_date, half_day, days, reason) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [u.id, type.id, b.start_date, b.end_date, b.half_day, days, b.reason]);
      const range = b.start_date === b.end_date ? pretty(b.start_date) : `${pretty(b.start_date)} to ${pretty(b.end_date)}`;
      const a = await createApproval(ctx, t, { type: 'leave', refId: l.id, requesterId: u.id, title: `${type.name}: ${u.name}`, summary: `${range} (${days} day${days === 1 ? '' : 's'}${b.half_day !== 'none' ? ', ' + b.half_day + ' half' : ''}). Reason: ${b.reason}`, payload: { leave_id: l.id } });
      return { leave: l, approval: a };
    });
    await announceApproval(ctx, out.approval);
    res.status(201).json(out.leave);
  });

  r.get('/leave', async (req, res) => {
    const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [q.mine === '1' ? `l.employee_id = ${p(req.user.id)}` : scopeSql(req.user, 'l.employee_id')];
    if (q.employee) where.push(`l.employee_id = ${p(Number(q.employee))}`);
    if (q.status) where.push(`l.status = ${p(String(q.status))}`);
    if (q.from) where.push(`l.end_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`l.start_date <= ${p(String(q.to))}`);
    res.json(await db.query(`SELECT l.*, e.name AS employee_name, lt.name AS leave_type, a.id AS approval_id, dec.name AS decided_by_name
      FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types lt ON lt.id = l.leave_type_id
      LEFT JOIN approvals a ON a.type = 'leave' AND a.ref_id = l.id LEFT JOIN employees dec ON dec.id = l.decided_by
      WHERE ${where.join(' AND ')} ORDER BY l.start_date DESC, l.id DESC LIMIT 300`, params));
  });

  // ---------------- work from home ----------------
  const wfhSchema = z.object({ start_date: date, end_date: date, reason: textReq(1000), planned_activities: textOpt(2000).default('') });
  r.post('/wfh', async (req, res) => {
    const u = req.user; const b = parse(wfhSchema, req.body);
    if (b.end_date < b.start_date) throw bad('The end date cannot be before the start date.');
    if (b.start_date < ctx.today()) throw bad('Work from home must be requested in advance (today or a later date).');
    const c = await cal();
    const days = c.workingDays(b.start_date, b.end_date);
    if (!days) throw bad('The selected dates have no working days.');
    const out = await db.tx(async (t) => {
      await assertNoOverlap(t, u.id, b.start_date, b.end_date, { kind: 'wfh' });
      const w = await t.one('INSERT INTO wfh_requests(employee_id, start_date, end_date, days, reason, planned_activities) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [u.id, b.start_date, b.end_date, days, b.reason, b.planned_activities || '']);
      const range = b.start_date === b.end_date ? pretty(b.start_date) : `${pretty(b.start_date)} to ${pretty(b.end_date)}`;
      const a = await createApproval(ctx, t, { type: 'wfh', refId: w.id, requesterId: u.id, title: `Work from home: ${u.name}`, summary: `${range} (${days} working day${days === 1 ? '' : 's'}). Reason: ${b.reason}${b.planned_activities ? '. Plan: ' + b.planned_activities : ''}`, payload: { wfh_id: w.id } });
      return { w, a };
    });
    await announceApproval(ctx, out.a);
    res.status(201).json(out.w);
  });
  r.get('/wfh', async (req, res) => {
    const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [q.mine === '1' ? `w.employee_id = ${p(req.user.id)}` : scopeSql(req.user, 'w.employee_id')];
    if (q.employee) where.push(`w.employee_id = ${p(Number(q.employee))}`);
    if (q.status) where.push(`w.status = ${p(String(q.status))}`);
    if (q.from) where.push(`w.end_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`w.start_date <= ${p(String(q.to))}`);
    res.json(await db.query(`SELECT w.*, e.name AS employee_name, a.id AS approval_id FROM wfh_requests w JOIN employees e ON e.id = w.employee_id LEFT JOIN approvals a ON a.type = 'wfh' AND a.ref_id = w.id WHERE ${where.join(' AND ')} ORDER BY w.start_date DESC, w.id DESC LIMIT 300`, params));
  });
  /** After the WFH days, the employee records the work actually completed. */
  r.put('/wfh/:id/actual', async (req, res) => {
    const w = await db.one('SELECT * FROM wfh_requests WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!w || w.employee_id !== req.user.id) throw notFound('Request not found.');
    if (w.status !== 'approved') throw conflict('You can record actual work only for an approved request.');
    if (w.start_date > ctx.today()) throw conflict('The work-from-home period has not started yet.');
    const b = parse(z.object({ actual_work: textReq(3000) }), req.body);
    await db.query('UPDATE wfh_requests SET actual_work = $2, actual_submitted_at = now() WHERE id = $1', [w.id, b.actual_work]);
    res.json({ ok: true });
  });

  // ---------------- weekend work ----------------
  const weSchema = z.object({ work_date: date, project_id: idSchema, planned_hours: z.coerce.number().min(0.5).max(24).optional().default(4), planned_work: textOpt(2000).default(''), reason: textOpt(1000).default('') });
  r.post('/weekend', async (req, res) => {
    const u = req.user; const b = parse(weSchema, req.body);
    const c = await cal();
    if (b.work_date < ctx.today()) throw bad('Weekend work needs prior approval. Choose today or a later date.');
    if (!c.isOffDay(b.work_date)) throw bad(`${pretty(b.work_date)} is a normal working day. Weekend work is for weekly-off days and holidays.`);
    if (!(await db.one('SELECT 1 AS ok FROM projects WHERE id = $1', [b.project_id]))) throw bad('Project not found.');
    const out = await db.tx(async (t) => {
      if (await t.one("SELECT 1 AS ok FROM weekend_work WHERE employee_id = $1 AND work_date = $2 AND status IN ('pending','approved')", [u.id, b.work_date])) throw conflict('You already have a weekend work request for this date.');
      const planWork = b.planned_work || b.reason || '';
      const w = await t.one('INSERT INTO weekend_work(employee_id, work_date, project_id, planned_hours, planned_work) VALUES ($1,$2,$3,$4,$5) RETURNING *', [u.id, b.work_date, b.project_id, b.planned_hours || 4, planWork]);
      const proj = await t.one('SELECT name FROM projects WHERE id = $1', [b.project_id]);
      const summary = `${pretty(b.work_date)}, project ${proj.name}` + (planWork ? `. Work: ${planWork}` : '');
      const a = await createApproval(ctx, t, { type: 'weekend', refId: w.id, requesterId: u.id, title: `Weekend work: ${u.name}`, summary, payload: { weekend_id: w.id } });
      return { w, a };
    });
    await announceApproval(ctx, out.a);
    res.status(201).json(out.w);
  });
  r.get('/weekend', async (req, res) => {
    const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [q.mine === '1' ? `w.employee_id = ${p(req.user.id)}` : scopeSql(req.user, 'w.employee_id')];
    if (q.employee) where.push(`w.employee_id = ${p(Number(q.employee))}`);
    if (q.project) where.push(`w.project_id = ${p(Number(q.project))}`);
    if (q.status) where.push(`w.status = ${p(String(q.status))}`);
    if (q.from) where.push(`w.work_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`w.work_date <= ${p(String(q.to))}`);
    res.json(await db.query(`SELECT w.*, e.name AS employee_name, p.name AS project_name, a.id AS approval_id FROM weekend_work w JOIN employees e ON e.id = w.employee_id JOIN projects p ON p.id = w.project_id LEFT JOIN approvals a ON a.type = 'weekend' AND a.ref_id = w.id WHERE ${where.join(' AND ')} ORDER BY w.work_date DESC, w.id DESC LIMIT 300`, params));
  });
  r.put('/weekend/:id/actual', async (req, res) => {
    const w = await db.one('SELECT * FROM weekend_work WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!w || w.employee_id !== req.user.id) throw notFound('Request not found.');
    if (w.status !== 'approved') throw conflict('You can record actual work only for an approved request.');
    if (w.work_date > ctx.today()) throw conflict('The work date has not come yet.');
    const b = parse(z.object({ actual_hours: z.coerce.number().min(0.5).max(24), deliverables: textReq(2000) }), req.body);
    await db.query('UPDATE weekend_work SET actual_hours = $2, deliverables = $3, completed_at = now() WHERE id = $1', [w.id, b.actual_hours, b.deliverables]);
    for (const a of await db.query("SELECT id FROM employees WHERE active AND (role IN ('ceo','admin') OR org_wide) AND id <> $1", [req.user.id])) await ctx.notifier.notify({ to: a.id, kind: 'weekend_done', title: `Weekend work completed: ${req.user.name}`, body: `${pretty(w.work_date)}: ${b.actual_hours} h. ${b.deliverables}`, link: '#/wfh', channels: { email: false, whatsapp: false, inapp: true }, dedupe: `weekend-done:${w.id}` });
    res.json({ ok: true });
  });
  /** Approver grants comp-off leave for completed weekend work. */
  r.post('/weekend/:id/comp-off', async (req, res) => {
    if (!req.user.isApprover) throw forbidden('Only approvers can grant comp-off.');
    const b = parse(z.object({ days: z.coerce.number().refine((v) => [0.5, 1].includes(v), 'must be 0.5 or 1') }), req.body);
    const w = await db.one('SELECT * FROM weekend_work WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!w) throw notFound('Not found.');
    if (!w.completed_at) throw conflict('The employee has not recorded the completed work yet.');
    if (w.comp_off_granted) throw conflict('Comp-off was already granted.');
    if (w.employee_id === req.user.id) throw forbidden('You cannot grant comp-off to yourself.');
    const type = await db.one('SELECT id, annual_quota FROM leave_types WHERE is_comp_off AND active LIMIT 1');
    if (!type) throw conflict('No comp-off leave type is set up.');
    const year = Number(w.work_date.slice(0, 4));
    await db.tx(async (t) => {
      await t.query('INSERT INTO leave_balances(employee_id, leave_type_id, year, allotted) VALUES ($1,$2,$3,$4) ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET allotted = leave_balances.allotted + $4', [w.employee_id, type.id, year, b.days]);
      await t.query('UPDATE weekend_work SET comp_off_granted = true WHERE id = $1', [w.id]);
      await audit(t, 'weekend', w.id, 'comp_off', req.user.id, b);
    });
    await ctx.notifier.notify({ to: w.employee_id, kind: 'comp_off', title: `Comp-off granted: ${b.days} day(s)`, body: `For weekend work on ${pretty(w.work_date)}.`, link: '#/leave', dedupe: `comp-off:${w.id}` });
    res.json({ ok: true });
  });

  // ---------------- approval centre ----------------
  r.get('/approvals', async (req, res) => {
    const u = req.user; const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [];
    const tab = q.tab || (u.isApprover ? 'queue' : 'mine');
    if (tab === 'queue') { if (!u.isApprover) throw forbidden('Only approvers have an approval queue.'); where.push("a.status = 'pending'", `a.requester_id <> ${p(u.id)}`); }
    else if (tab === 'mine') where.push(`a.requester_id = ${p(u.id)}`);
    else if (tab === 'team') { if (!isManagerial(u)) throw forbidden(); where.push(scopeSql(u, 'a.requester_id'), `a.requester_id <> ${p(u.id)}`); }
    else if (tab === 'history') { if (!u.isApprover) throw forbidden('Only approvers can see the full history.'); where.push("a.status <> 'pending'"); }
    else throw bad('Unknown tab.');
    if (q.type) where.push(`a.type = ${p(String(q.type))}`);
    if (q.status && tab !== 'queue') where.push(`a.status = ${p(String(q.status))}`);
    if (q.employee) where.push(`a.requester_id = ${p(Number(q.employee))}`);
    // Leave, WFH and weekend work are filtered by the dates they cover: start on or after From, end on or before To (inclusive);
    // other requests by the day they were made.
    const covStart = 'COALESCE(flr.start_date, fwr.start_date, fww.work_date, a.created_at::date)';
    const covEnd = 'COALESCE(flr.end_date, fwr.end_date, fww.work_date, a.created_at::date)';
    if (q.from) where.push(`${covStart} >= ${p(String(q.from))}::date`);
    if (q.to) where.push(`${covEnd} <= ${p(String(q.to))}::date`);
    res.json(await db.query(`SELECT a.*, e.name AS requester_name, dec.name AS decided_by_name FROM approvals a JOIN employees e ON e.id = a.requester_id LEFT JOIN employees dec ON dec.id = a.decided_by
      LEFT JOIN leave_requests flr ON a.type = 'leave' AND flr.id = a.ref_id
      LEFT JOIN wfh_requests fwr ON a.type = 'wfh' AND fwr.id = a.ref_id
      LEFT JOIN weekend_work fww ON a.type = 'weekend' AND fww.id = a.ref_id
      WHERE ${where.join(' AND ')} ORDER BY (a.status = 'pending') DESC, a.created_at DESC LIMIT 300`, params));
  });

  r.get('/approvals/:id', async (req, res) => {
    const a = await db.one('SELECT a.*, e.name AS requester_name, dec.name AS decided_by_name FROM approvals a JOIN employees e ON e.id = a.requester_id LEFT JOIN employees dec ON dec.id = a.decided_by WHERE a.id = $1', [parse(idSchema, req.params.id)]);
    if (!a) throw notFound('Request not found.');
    if (!req.user.isApprover && !canSee(req.user, a.requester_id)) throw forbidden();
    a.history = await db.query('SELECT h.action, h.comment, h.created_at, e.name AS actor FROM approval_history h LEFT JOIN employees e ON e.id = h.actor_id WHERE h.approval_id = $1 ORDER BY h.id', [a.id]);
    res.json(a);
  });

  r.post('/approvals', async (req, res) => {
    const b = parse(z.object({ title: textReq(150), details: textReq(2000) }), req.body);
    const a = await createApproval(ctx, db, { type: 'other', requesterId: req.user.id, title: b.title, summary: b.details });
    await announceApproval(ctx, a);
    res.status(201).json(a);
  });
  r.post('/approvals/:id/decision', async (req, res) => {
    const b = parse(z.object({ action: z.enum(['approve', 'reject']), comment: textOpt(1000) }), req.body);
    res.json(await decide(ctx, parse(idSchema, req.params.id), req.user, b.action, b.comment));
  });
  r.post('/approvals/:id/comment', async (req, res) => {
    const a = await db.one('SELECT * FROM approvals WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!a) throw notFound('Request not found.');
    if (!req.user.isApprover && a.requester_id !== req.user.id) throw forbidden();
    const b = parse(z.object({ comment: textReq(1000) }), req.body);
    await db.query("INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,'commented',$3)", [a.id, req.user.id, b.comment]);
    const to = req.user.id === a.requester_id ? null : a.requester_id;
    if (to) await ctx.notifier.notify({ to, kind: 'approval_comment', title: `Comment on your request: ${a.title}`, body: `${req.user.name}: ${b.comment}`, link: '#/approvals', dedupe: `approval-comment:${a.id}:${Date.now()}` });
    else await ctx.notifier.notifyApprovers({ kind: 'approval_comment', title: `Comment on request: ${a.title}`, body: `${req.user.name}: ${b.comment}`, link: '#/approvals', dedupe: `approval-comment:${a.id}:${Date.now()}` }, req.user.id);
    res.status(201).json({ ok: true });
  });
  r.post('/approvals/:id/cancel', async (req, res) => res.json(await cancelRequest(ctx, parse(idSchema, req.params.id), req.user)));

  /** Who is away or working from home in a date window (calendar view). */
  r.get('/calendar', async (req, res) => {
    const from = parse(date, req.query.from); const to = parse(date, req.query.to);
    if (to < from) throw bad('The end date cannot be before the start date.');
    if (diffDays(from, to) > 120) throw bad('Choose a period of 120 days or less.');
    const sc = scopeSql(req.user, 'x.employee_id');
    // include_pending=1 adds leave that is still waiting for approval (the leave calendar shows it in a lighter colour).
    const leaveStatus = req.query.include_pending === '1' ? "x.status IN ('approved','pending')" : "x.status = 'approved'";
    const leave = await db.query(`SELECT x.id, x.employee_id, e.name, x.start_date, x.end_date, x.half_day, x.days, x.status, lt.name AS type FROM leave_requests x JOIN employees e ON e.id = x.employee_id JOIN leave_types lt ON lt.id = x.leave_type_id WHERE ${leaveStatus} AND x.start_date <= $2 AND x.end_date >= $1 AND ${sc}`, [from, to]);
    const wfh = await db.query(`SELECT x.employee_id, e.name, x.start_date, x.end_date FROM wfh_requests x JOIN employees e ON e.id = x.employee_id WHERE x.status = 'approved' AND x.start_date <= $2 AND x.end_date >= $1 AND ${sc}`, [from, to]);
    const weekend = await db.query(`SELECT x.employee_id, e.name, x.work_date FROM weekend_work x JOIN employees e ON e.id = x.employee_id WHERE x.status = 'approved' AND x.work_date BETWEEN $1 AND $2 AND ${sc}`, [from, to]);
    const c = await cal();
    res.json({ leave, wfh, weekend, holidays: [...eachDate(from, to)].filter((d) => c.holidays.has(d)).map((d) => ({ date: d, name: c.holidays.get(d) })) });
  });

  return r;
}
