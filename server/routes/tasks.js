// Module 2: tasks, comments, dependencies, recurring, verification, deadline extension.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, canManage } from '../lib/auth.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { parse, textReq, textOpt, dateOpt, idOpt, idList, id as idSchema, date } from '../lib/validate.js';
import { taskVisible } from '../lib/access.js';
import { TASK_SELECT, TASK_SELECT_COMPACT, loadTask, createTask, updateTask, verifyTask, canEditAll } from '../services/tasks.js';
import { createApproval, announceApproval } from '../services/approvals.js';
import { audit } from '../lib/audit.js';
import { pretty } from '../lib/dates.js';

const base = {
  title: textReq(200), description: textOpt(5000), project_id: idSchema, priority: z.enum(['low', 'medium', 'high', 'critical']),
  start_date: dateOpt, deadline: dateOpt, assignee_ids: idList,
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']), recur_interval: z.coerce.number().int().min(1).max(52), recur_until: dateOpt,
  delay_reason: textOpt(1000),
};
const createSchema = z.object(base).partial({ priority: true, assignee_ids: true, recurrence: true, recur_interval: true, recur_until: true, delay_reason: true });
const updateSchema = z.object({ ...base, status: z.enum(['not_started', 'in_progress', 'completed', 'on_hold', 'blocked']), progress: z.coerce.number().int().min(0).max(100) }).partial();

export default function taskRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  r.get('/tasks', async (req, res) => {
    const u = req.user; const q = req.query; const today = ctx.today();
    const where = [`NOT t.is_template`, taskVisible(u, 't')]; const params = [];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    if (q.view === 'mine') where.push(`EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${p(u.id)})`);
    else if (q.view === 'team') where.push(`EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id IN (${(u.teamIds.length ? u.teamIds : [-1]).map(Number).join(',')}))`);
    if (q.assignee) where.push(`EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${p(Number(q.assignee))})`);
    if (q.project) where.push(`t.project_id = ${p(Number(q.project))}`);
    if (q.programme) where.push(`p.programme_id = ${p(Number(q.programme))}`);
    if (q.priority) where.push(`t.priority = ${p(String(q.priority))}`);
    if (q.status === 'open') where.push("t.status <> 'completed'");
    else if (q.status) where.push(`t.status = ANY(${p(String(q.status).split(','))})`);
    if (q.verification) where.push(`t.verification_status = ${p(String(q.verification))}`);
    if (q.overdue === '1') where.push(`(t.status <> 'completed' AND t.deadline < '${today}')`);
    if (q.from) where.push(`t.deadline >= ${p(String(q.from))}`);
    if (q.to) where.push(`t.deadline <= ${p(String(q.to))}`);
    if (q.q) where.push(`(t.title ILIKE ${p('%' + String(q.q).trim() + '%')} OR t.code ILIKE $${params.length} OR t.description ILIKE $${params.length})`);
    const select = q.compact === '1' ? TASK_SELECT_COMPACT(today) : TASK_SELECT(today);
    const order = q.compact === '1' ?
      `ORDER BY CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.deadline NULLS LAST` :
      `ORDER BY (t.status = 'completed'), t.deadline NULLS LAST, CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
    const rows = await db.query(`${select} WHERE ${where.join(' AND ')} ${order} LIMIT 500`, params);
    res.json(rows);
  });

  /** Recurring series (templates) the user created or manages. */
  r.get('/tasks/series', async (req, res) => {
    const rows = await db.query(`${TASK_SELECT(ctx.today())} WHERE t.is_template AND ${taskVisible(req.user, 't')} ORDER BY t.title`);
    res.json(rows);
  });

  r.get('/tasks/:id', async (req, res) => res.json(await loadTask(ctx, req.user, parse(idSchema, req.params.id), { full: req.query.compact !== '1' })));

  r.post('/tasks', async (req, res) => {
    const b = parse(createSchema, req.body);
    const id = await createTask(ctx, req.user, b);
    res.status(201).json(await loadTask(ctx, req.user, id, { full: true }));
  });

  r.patch('/tasks/:id', async (req, res) => {
    const b = parse(updateSchema, req.body);
    if (!Object.keys(b).length) throw bad('Nothing to update.');
    res.json(await updateTask(ctx, req.user, parse(idSchema, req.params.id), b));
  });

  r.delete('/tasks/:id', async (req, res) => {
    const t = await loadTask(ctx, req.user, parse(idSchema, req.params.id));
    if (!t.can_edit_all) throw forbidden('Only the person who created the task, or a manager, can delete it.');
    await db.query('DELETE FROM tasks WHERE id = $1', [t.id]);
    await audit(db, 'task', t.id, 'deleted', req.user.id, { title: t.title });
    res.json({ ok: true });
  });

  r.post('/tasks/:id/comments', async (req, res) => {
    const t = await loadTask(ctx, req.user, parse(idSchema, req.params.id));
    const { body } = parse(z.object({ body: textReq(2000) }), req.body);
    const c = await db.one('INSERT INTO task_comments(task_id, author_id, body) VALUES ($1,$2,$3) RETURNING id, body, created_at', [t.id, req.user.id, body]);
    const targets = new Set([...t.assignees.map((a) => a.id), t.created_by].filter((x) => x && x !== req.user.id));
    for (const to of targets) await ctx.notifier.notify({ to, kind: 'task_comment', title: `New comment on ${t.code}: ${t.title}`, body: `${req.user.name}: ${body.slice(0, 200)}`, link: `#/tasks/${t.id}`, channels: { email: false, whatsapp: false, inapp: true }, dedupe: `task-comment:${c.id}` });
    res.status(201).json({ ...c, author: req.user.name });
  });

  r.post('/tasks/:id/verify', async (req, res) => {
    const b = parse(z.object({ action: z.enum(['verify', 'return']), comment: textOpt(1000) }), req.body);
    res.json(await verifyTask(ctx, req.user, parse(idSchema, req.params.id), b.action, b.comment));
  });

  /** Deadline extension goes through the approval centre. */
  r.post('/tasks/:id/extension', async (req, res) => {
    const t = await loadTask(ctx, req.user, parse(idSchema, req.params.id));
    if (!t.can_update) throw forbidden('Only people working on the task can ask for an extension.');
    if (t.status === 'completed') throw conflict('This task is already completed.');
    const b = parse(z.object({ new_deadline: date, reason: textReq(1000) }), req.body);
    if (t.deadline && b.new_deadline <= t.deadline) throw bad('The new deadline must be after the current deadline.');
    if (t.start_date && b.new_deadline < t.start_date) throw bad('The new deadline cannot be before the start date.');
    if (await db.one("SELECT id FROM approvals WHERE type='extension' AND status='pending' AND (payload->>'task_id')::int = $1", [t.id])) throw conflict('An extension request for this task is already waiting for approval.');
    const a = await createApproval(ctx, db, { type: 'extension', refId: t.id, requesterId: req.user.id, title: `Deadline extension: ${t.code} ${t.title}`, summary: `New deadline ${pretty(b.new_deadline)} (now ${t.deadline ? pretty(t.deadline) : 'none'}). Reason: ${b.reason}`, payload: { task_id: t.id, old_deadline: t.deadline, new_deadline: b.new_deadline, reason: b.reason } });
    await announceApproval(ctx, a);
    res.status(201).json(a);
  });

  return r;
}
