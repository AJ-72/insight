// Module 7: meetings, minutes, action points (convertible to tasks) and field stories.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, canManage, scopeSql } from '../lib/auth.js';
import { bad, forbidden, notFound, conflict } from '../lib/errors.js';
import { parse, textReq, textOpt, date, dateOpt, idOpt, idList, bool, id as idSchema } from '../lib/validate.js';
import { meetingVisible, canAccessEntity } from '../lib/access.js';
import { createTask } from '../services/tasks.js';
import { audit } from '../lib/audit.js';
import { pretty } from '../lib/dates.js';

const KINDS = ['internal', 'volunteer', 'parent', 'partner', 'donor', 'community', 'other'];
const PERSON = ['volunteer', 'parent', 'beneficiary', 'partner', 'community', 'donor', 'other'];
const actionSchema = z.object({ description: textReq(500), responsible_id: idOpt, deadline: dateOpt });
const meetingSchema = z.object({
  title: textReq(200), meeting_date: date, start_time: textOpt(10), location: textOpt(200), kind: z.enum(KINDS), project_id: idOpt,
  agenda: textOpt(5000), minutes: textOpt(10000), decisions: textOpt(5000), external_participants: textOpt(500),
  participant_ids: idList, actions: z.array(actionSchema).max(30),
});
const ACTION_STATUS = `CASE WHEN a.task_id IS NOT NULL THEN CASE t.status WHEN 'completed' THEN 'done' WHEN 'not_started' THEN 'open' ELSE 'in_progress' END ELSE a.status END`;

export default function meetingRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  const canEditMeeting = (u, m) => m.created_by === u.id || u.isAll || (m.created_by && canManage(u, m.created_by));
  async function loadMeeting(u, id) {
    const m = await db.one(`SELECT m.*, p.name AS project_name, c.name AS created_by_name FROM meetings m LEFT JOIN projects p ON p.id = m.project_id LEFT JOIN employees c ON c.id = m.created_by WHERE m.id = $1 AND ${meetingVisible(u)}`, [id]);
    if (!m) throw notFound('Meeting not found.');
    m.can_edit = canEditMeeting(u, m);
    return m;
  }

  r.get('/meetings', async (req, res) => {
    const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [meetingVisible(req.user)];
    if (q.kind) where.push(`m.kind = ${p(String(q.kind))}`);
    if (q.project) where.push(`m.project_id = ${p(Number(q.project))}`);
    if (q.from) where.push(`m.meeting_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`m.meeting_date <= ${p(String(q.to))}`);
    if (q.employee) where.push(`EXISTS (SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id = m.id AND mp.employee_id = ${p(Number(q.employee))})`);
    if (q.q) where.push(`(m.title ILIKE ${p('%' + q.q + '%')} OR m.minutes ILIKE $${params.length} OR m.agenda ILIKE $${params.length})`);
    res.json(await db.query(`SELECT m.id, m.title, m.meeting_date, m.start_time, m.kind, m.location, m.project_id, p.name AS project_name,
        (SELECT COUNT(*) FROM meeting_participants mp WHERE mp.meeting_id = m.id) AS participants,
        (SELECT COUNT(*) FROM meeting_actions a LEFT JOIN tasks t ON t.id = a.task_id WHERE a.meeting_id = m.id) AS actions,
        (SELECT COUNT(*) FROM meeting_actions a LEFT JOIN tasks t ON t.id = a.task_id WHERE a.meeting_id = m.id AND ${ACTION_STATUS} <> 'done') AS open_actions
      FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE ${where.join(' AND ')} ORDER BY m.meeting_date DESC, m.id DESC LIMIT 300`, params));
  });

  r.get('/meetings/:id', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    const today = ctx.today();
    m.participants = await db.query('SELECT e.id, e.name FROM meeting_participants mp JOIN employees e ON e.id = mp.employee_id WHERE mp.meeting_id = $1 ORDER BY e.name', [m.id]);
    m.actions = await db.query(`SELECT a.id, a.description, a.responsible_id, e.name AS responsible_name, a.deadline, a.task_id, t.code AS task_code, ${ACTION_STATUS} AS status,
        (${ACTION_STATUS} <> 'done' AND a.deadline < $2) AS overdue
      FROM meeting_actions a LEFT JOIN employees e ON e.id = a.responsible_id LEFT JOIN tasks t ON t.id = a.task_id WHERE a.meeting_id = $1 ORDER BY a.id`, [m.id, today]);
    m.attachments = await db.query("SELECT id, filename, mime, size FROM attachments WHERE entity_type = 'meeting' AND entity_id = $1 ORDER BY id", [m.id]);
    m.stories = await db.query(`SELECT id, title, person_type FROM stories s WHERE s.meeting_id = $1 AND ${scopeSql(req.user, 's.recorded_by')}`, [m.id]);
    res.json(m);
  });

  async function saveParticipants(t, meetingId, ids) { await t.query('DELETE FROM meeting_participants WHERE meeting_id = $1', [meetingId]); for (const e of [...new Set(ids)]) await t.query('INSERT INTO meeting_participants(meeting_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [meetingId, e]); }

  r.post('/meetings', async (req, res) => {
    const u = req.user; const b = parse(meetingSchema.partial({ participant_ids: true, actions: true, kind: true }), req.body);
    const ids = [...new Set([u.id, ...(b.participant_ids || [])])];
    const id = await db.tx(async (t) => {
      const m = await t.one(`INSERT INTO meetings(title, meeting_date, start_time, location, kind, project_id, agenda, minutes, decisions, external_participants, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [b.title, b.meeting_date, b.start_time, b.location, b.kind || 'internal', b.project_id, b.agenda, b.minutes, b.decisions, b.external_participants, u.id]);
      await saveParticipants(t, m.id, ids);
      for (const a of b.actions || []) await t.query('INSERT INTO meeting_actions(meeting_id, description, responsible_id, deadline) VALUES ($1,$2,$3,$4)', [m.id, a.description, a.responsible_id, a.deadline]);
      await audit(t, 'meeting', m.id, 'created', u.id);
      return m.id;
    });
    for (const e of ids) if (e !== u.id) await ctx.notifier.notify({ to: e, kind: 'meeting', title: `Meeting: ${b.title}`, body: `${pretty(b.meeting_date)}${b.start_time ? ' at ' + b.start_time : ''}${b.location ? ', ' + b.location : ''}`, link: `#/meetings/${id}`, channels: { email: true, whatsapp: false, inapp: true }, dedupe: `meeting:${id}` });
    res.status(201).json({ id });
  });

  r.patch('/meetings/:id', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    if (!m.can_edit) throw forbidden('Only the person who created the meeting, or their manager, can edit it.');
    const b = parse(meetingSchema.omit({ actions: true }).partial(), req.body);
    const { participant_ids, ...fields } = b; const keys = Object.keys(fields);
    await db.tx(async (t) => {
      if (keys.length) await t.query(`UPDATE meetings SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [m.id, ...keys.map((k) => fields[k])]);
      if (participant_ids) await saveParticipants(t, m.id, [m.created_by, ...participant_ids].filter(Boolean));
      await audit(t, 'meeting', m.id, 'updated', req.user.id);
    });
    res.json({ ok: true });
  });
  r.delete('/meetings/:id', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    if (!m.can_edit) throw forbidden();
    await db.query('DELETE FROM meetings WHERE id = $1', [m.id]);
    await audit(db, 'meeting', m.id, 'deleted', req.user.id, { title: m.title });
    res.json({ ok: true });
  });

  // ----- action points -----
  r.post('/meetings/:id/actions', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    if (!m.can_edit) throw forbidden();
    const a = parse(actionSchema, req.body);
    const row = await db.one('INSERT INTO meeting_actions(meeting_id, description, responsible_id, deadline) VALUES ($1,$2,$3,$4) RETURNING id', [m.id, a.description, a.responsible_id, a.deadline]);
    if (a.responsible_id && a.responsible_id !== req.user.id) await ctx.notifier.notify({ to: a.responsible_id, kind: 'meeting_action', title: `Action point from meeting: ${m.title}`, body: `${a.description}${a.deadline ? ' (by ' + pretty(a.deadline) + ')' : ''}`, link: `#/meetings/${m.id}`, dedupe: `meeting-action:${row.id}` });
    res.status(201).json({ id: row.id });
  });
  r.patch('/meetings/:id/actions/:aid', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    const act = await db.one('SELECT * FROM meeting_actions WHERE id = $1 AND meeting_id = $2', [parse(idSchema, req.params.aid), m.id]);
    if (!act) throw notFound('Action point not found.');
    const mine = act.responsible_id === req.user.id;
    if (!m.can_edit && !mine) throw forbidden();
    const b = parse(actionSchema.extend({ status: z.enum(['open', 'in_progress', 'done']) }).partial(), req.body);
    if (!m.can_edit) for (const k of Object.keys(b)) if (k !== 'status') throw forbidden('You can change only the status of your own action point.');
    if (act.task_id && b.status) throw conflict('This action point is linked to a task. Update the task instead.');
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE meeting_actions SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [act.id, ...keys.map((k) => b[k])]);
    res.json({ ok: true });
  });
  r.delete('/meetings/:id/actions/:aid', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    if (!m.can_edit) throw forbidden();
    await db.query('DELETE FROM meeting_actions WHERE id = $1 AND meeting_id = $2', [parse(idSchema, req.params.aid), m.id]);
    res.json({ ok: true });
  });

  /** Convert an action point into a real task (appears in the person's task list, reports and reminders). */
  r.post('/meetings/:id/actions/:aid/convert', async (req, res) => {
    const m = await loadMeeting(req.user, parse(idSchema, req.params.id));
    if (!m.can_edit) throw forbidden('Only the person who created the meeting, or their manager, can convert action points.');
    const act = await db.one('SELECT * FROM meeting_actions WHERE id = $1 AND meeting_id = $2', [parse(idSchema, req.params.aid), m.id]);
    if (!act) throw notFound('Action point not found.');
    if (act.task_id) throw conflict('This action point is already a task.');
    if (!act.responsible_id) throw bad('Choose a responsible person first.');
    const b = parse(z.object({ project_id: idOpt, priority: z.enum(['low', 'medium', 'high', 'critical']).optional() }), req.body);
    const projectId = b.project_id || m.project_id || (await db.val("SELECT id FROM projects ORDER BY (name ILIKE 'General%') DESC, id LIMIT 1"));
    // The meeting group agreed this assignment, so the converter may assign it even outside their own team.
    const id = await createTask(ctx, { ...req.user, isAll: true, teamIds: [] }, { title: act.description.slice(0, 200), description: `From meeting "${m.title}" on ${pretty(m.meeting_date)}.`, project_id: projectId, priority: b.priority || 'medium', start_date: null, deadline: act.deadline, assignee_ids: [act.responsible_id], meeting_action_id: act.id });
    await db.query('UPDATE meeting_actions SET task_id = $2 WHERE id = $1', [act.id, id]);
    await audit(db, 'meeting', m.id, 'action_converted', req.user.id, { action: act.id, task: id });
    res.status(201).json({ task_id: id });
  });

  // ---------------- stories ----------------
  const storySchema = z.object({
    story_date: date, project_id: idOpt, meeting_id: idOpt, person_type: z.enum(PERSON), person_name: textOpt(120), place: textOpt(200),
    title: textReq(200), story: textReq(10000), quote: textOpt(1000), outcome: textOpt(2000), follow_up: textOpt(2000), consent: bool,
  });
  const canEditStory = (u, s) => s.recorded_by === u.id || u.isAll || canManage(u, s.recorded_by);

  r.get('/stories', async (req, res) => {
    const q = req.query; const params = []; const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [scopeSql(req.user, 's.recorded_by')];
    if (q.project) where.push(`s.project_id = ${p(Number(q.project))}`);
    if (q.person_type) where.push(`s.person_type = ${p(String(q.person_type))}`);
    if (q.employee) where.push(`s.recorded_by = ${p(Number(q.employee))}`);
    if (q.from) where.push(`s.story_date >= ${p(String(q.from))}`);
    if (q.to) where.push(`s.story_date <= ${p(String(q.to))}`);
    if (q.q) where.push(`(s.title ILIKE ${p('%' + q.q + '%')} OR s.story ILIKE $${params.length} OR s.place ILIKE $${params.length})`);
    res.json(await db.query(`SELECT s.*, e.name AS recorded_by_name, p.name AS project_name, (SELECT COUNT(*) FROM attachments a WHERE a.entity_type = 'story' AND a.entity_id = s.id) AS photos
      FROM stories s JOIN employees e ON e.id = s.recorded_by LEFT JOIN projects p ON p.id = s.project_id WHERE ${where.join(' AND ')} ORDER BY s.story_date DESC, s.id DESC LIMIT 300`, params));
  });
  r.get('/stories/:id', async (req, res) => {
    const s = await db.one(`SELECT s.*, e.name AS recorded_by_name, p.name AS project_name, m.title AS meeting_title FROM stories s JOIN employees e ON e.id = s.recorded_by LEFT JOIN projects p ON p.id = s.project_id LEFT JOIN meetings m ON m.id = s.meeting_id WHERE s.id = $1 AND ${scopeSql(req.user, 's.recorded_by')}`, [parse(idSchema, req.params.id)]);
    if (!s) throw notFound('Story not found.');
    s.attachments = await db.query("SELECT id, filename, mime, size FROM attachments WHERE entity_type = 'story' AND entity_id = $1 ORDER BY id", [s.id]);
    s.can_edit = canEditStory(req.user, s);
    res.json(s);
  });
  r.post('/stories', async (req, res) => {
    const b = parse(storySchema.partial({ consent: true, project_id: true, meeting_id: true }), req.body);
    if (b.meeting_id && !(await canAccessEntity(db, req.user, 'meeting', b.meeting_id))) throw bad('Meeting not found.');
    const data = { consent: false, ...b, recorded_by: req.user.id }; const keys = Object.keys(data);
    const row = await db.one(`INSERT INTO stories(${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, keys.map((k) => data[k]));
    await audit(db, 'story', row.id, 'created', req.user.id);
    res.status(201).json({ id: row.id });
  });
  r.patch('/stories/:id', async (req, res) => {
    const s = await db.one('SELECT * FROM stories WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!s || !canEditStory(req.user, s)) throw s ? forbidden() : notFound('Story not found.');
    const b = parse(storySchema.partial(), req.body); const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE stories SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [s.id, ...keys.map((k) => b[k])]);
    res.json({ ok: true });
  });
  r.delete('/stories/:id', async (req, res) => {
    const s = await db.one('SELECT * FROM stories WHERE id = $1', [parse(idSchema, req.params.id)]);
    if (!s || !canEditStory(req.user, s)) throw s ? forbidden() : notFound('Story not found.');
    await db.query('DELETE FROM attachments WHERE entity_type = \'story\' AND entity_id = $1', [s.id]);
    await db.query('DELETE FROM stories WHERE id = $1', [s.id]);
    res.json({ ok: true });
  });

  return r;
}
