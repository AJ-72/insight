// Sub-tasks: CRUD under a parent task, mark done with mandatory comment
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../lib/auth.js';
import { bad, notFound, conflict } from '../lib/errors.js';
import { parse, textReq, textOpt, idOpt, id as idSchema, dateOpt } from '../lib/validate.js';
import { audit } from '../lib/audit.js';

export default function subtaskRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  // ---- helper: sub-task detail with assignee name ----
  async function enrich(sub) {
    if (!sub) return null;
    if (sub.assignee_id) {
      const a = await db.one('SELECT name FROM employees WHERE id=$1', [sub.assignee_id]);
      sub.assignee_name = a?.name || null;
    }
    if (sub.completed_by) {
      const a = await db.one('SELECT name FROM employees WHERE id=$1', [sub.completed_by]);
      sub.completed_by_name = a?.name || null;
    }
    sub.comments = await db.query('SELECT sc.*, e.name AS author_name FROM subtask_comments sc LEFT JOIN employees e ON e.id=sc.employee_id WHERE sc.subtask_id=$1 ORDER BY sc.created_at', [sub.id]);
    return sub;
  }

  // ---- GET /api/subtasks/mine — pending sub-tasks assigned to me ----
  r.get('/subtasks/mine', async (req, res) => {
    const rows = await db.query(`SELECT s.*, t.title AS task_title, t.code AS task_code, t.id AS task_id
      FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE s.assignee_id=$1 AND s.status='pending' ORDER BY s.created_at DESC`, [req.user.id]);
    res.json(await Promise.all(rows.map(enrich)));
  });

  // ---- GET /api/subtasks/:taskId — list sub-tasks of a task ----
  r.get('/subtasks/:taskId', async (req, res) => {
    const taskId = Number(req.params.taskId);
    const rows = await db.query('SELECT s.* FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE s.task_id=$1 ORDER BY s.created_at', [taskId]);
    res.json(await Promise.all(rows.map(enrich)));
  });

  // ---- POST /api/subtasks/:taskId — create sub-task ----
  const createSchema = z.object({
    title: textReq(200),
    description: textOpt(2000),
    assignee_id: idOpt,
    due_date: dateOpt,
  });
  r.post('/subtasks/:taskId', async (req, res) => {
    const taskId = Number(req.params.taskId);
    const task = await db.one('SELECT id, status FROM tasks WHERE id=$1', [taskId]);
    if (!task) throw notFound('Task not found.');
    const b = parse(createSchema, req.body);
    const row = await db.one(`INSERT INTO subtasks(task_id, title, description, assignee_id, created_by, due_date)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [taskId, b.title, b.description || '', b.assignee_id || null, req.user.id, b.due_date || null]);
    await audit(db, 'subtask', req.user.id, 'create', row.id, { task_id: taskId, title: b.title, assignee_id: b.assignee_id, due_date: b.due_date });
    res.status(201).json(await enrich(row));
  });

  // ---- PATCH /api/subtasks/:id — update sub-task (title, description, assignee, due_date) ----
  const updateSchema = z.object({
    title: textOpt(200),
    description: textOpt(2000),
    assignee_id: idOpt,
    due_date: dateOpt,
  });
  r.patch('/subtasks/:id', async (req, res) => {
    const id = Number(req.params.id);
    const sub = await db.one('SELECT * FROM subtasks WHERE id=$1', [id]);
    if (!sub) throw notFound('Sub-task not found.');
    const b = parse(updateSchema, req.body);
    const changes = [];
    const vals = [];
    let idx = 1;
    if (b.title !== undefined) { changes.push(`title = $${idx++}`); vals.push(b.title); }
    if (b.description !== undefined) { changes.push(`description = $${idx++}`); vals.push(b.description); }
    if (b.assignee_id !== undefined) { changes.push(`assignee_id = $${idx++}`); vals.push(b.assignee_id || null); }
    if (b.due_date !== undefined) { changes.push(`due_date = $${idx++}`); vals.push(b.due_date || null); }
    if (!changes.length) return res.json(await enrich(sub));
    await db.query(`UPDATE subtasks SET ${changes.join(', ')} WHERE id=$${idx}`, [...vals, id]);
    await audit(db, 'subtask', req.user.id, 'update', id, { changes });
    res.json(await enrich(await db.one('SELECT * FROM subtasks WHERE id=$1', [id])));
  });

  // ---- POST /api/subtasks/:id/done — mark sub-task done with mandatory comment ----
  const doneSchema = z.object({ comment: textReq(2000) });
  r.post('/subtasks/:id/done', async (req, res) => {
    const id = Number(req.params.id);
    const sub = await db.one('SELECT * FROM subtasks WHERE id=$1', [id]);
    if (!sub) throw notFound('Sub-task not found.');
    if (sub.status === 'done') throw conflict('This sub-task is already marked done.');
    const b = parse(doneSchema, req.body);
    const now = ctx.now();
    const ts = now.toISOString();
    await db.query(`UPDATE subtasks SET status='done', completed_by=$1, completed_at=$2 WHERE id=$3`,
      [req.user.id, ts, id]);
    // Save the mandatory comment
    await db.query('INSERT INTO subtask_comments(subtask_id, employee_id, body) VALUES ($1,$2,$3)',
      [id, req.user.id, b.comment]);
    await audit(db, 'subtask', req.user.id, 'done', id, { completed_by: req.user.id, completed_at: ts, comment: b.comment });
    res.json({ ok: true, completed_by: req.user.id, completed_at: ts });
  });

  // ---- DELETE /api/subtasks/:id — delete sub-task ----
  r.delete('/subtasks/:id', async (req, res) => {
    const id = Number(req.params.id);
    const sub = await db.one('SELECT id, task_id FROM subtasks WHERE id=$1', [id]);
    if (!sub) throw notFound('Sub-task not found.');
    await db.query('DELETE FROM subtasks WHERE id=$1', [id]);
    await audit(db, 'subtask', req.user.id, 'delete', id, { task_id: sub.task_id });
    res.json({ ok: true });
  });

  return r;
}