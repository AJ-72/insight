import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { addDays, addMonths, diffDays, pretty } from '../lib/dates.js';
import { canManage } from '../lib/auth.js';
import { taskVisible } from '../lib/access.js';
import { getSettings, calendar } from '../lib/settings.js';

export const TASK_SELECT = (today) => `
  SELECT t.*, p.name AS project_name, p.location AS project_location, pr.name AS programme_name,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) ORDER BY e.name) FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id), '[]'::jsonb) AS assignees,
    (t.status <> 'completed' AND t.deadline IS NOT NULL AND t.deadline < '${today}') AS overdue,
    (SELECT COUNT(*) FROM task_dependencies d JOIN tasks dt ON dt.id = d.depends_on_id WHERE d.task_id = t.id AND dt.status <> 'completed') AS open_dependencies
  FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN programmes pr ON pr.id = p.programme_id`;

export async function loadTask(ctx, user, id, { full = false } = {}) {
  const today = ctx.today();
  const t = await ctx.db.one(`${TASK_SELECT(today)} WHERE t.id = $1 AND ${taskVisible(user)}`, [id]);
  if (!t) throw notFound('Task not found.');
  t.can_edit_all = canEditAll(user, t);
  t.can_update = t.can_edit_all || t.assignees.some((a) => a.id === user.id);
  t.can_verify = canVerify(user, t);
  if (full) {
    t.dependencies = await ctx.db.query(`SELECT d.depends_on_id AS id, dt.code, dt.title, dt.status, dt.progress, dt.deadline, d.owner_id, oe.name AS owner_name, d.note,
        COALESCE((SELECT string_agg(e.name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = dt.id), '') AS assignee_names
      FROM task_dependencies d JOIN tasks dt ON dt.id = d.depends_on_id LEFT JOIN employees oe ON oe.id = d.owner_id WHERE d.task_id = $1 ORDER BY dt.deadline NULLS LAST`, [id]);
    t.dependents = await ctx.db.query('SELECT dt.id, dt.code, dt.title, dt.status FROM task_dependencies d JOIN tasks dt ON dt.id = d.task_id WHERE d.depends_on_id = $1', [id]);
    t.comments = await ctx.db.query('SELECT c.id, c.body, c.created_at, e.name AS author FROM task_comments c LEFT JOIN employees e ON e.id = c.author_id WHERE c.task_id = $1 ORDER BY c.created_at', [id]);
    t.attachments = await ctx.db.query("SELECT id, filename, mime, size, created_at FROM attachments WHERE entity_type = 'task' AND entity_id = $1 ORDER BY id", [id]);
    t.deadline_changes = await ctx.db.query('SELECT c.old_deadline, c.new_deadline, c.reason, c.created_at, e.name AS changed_by FROM deadline_changes c LEFT JOIN employees e ON e.id = c.changed_by WHERE c.task_id = $1 ORDER BY c.id', [id]);
    t.history = await ctx.db.query('SELECT a.action, a.details, a.created_at, e.name AS actor FROM audit_log a LEFT JOIN employees e ON e.id = a.actor_id WHERE a.entity = \'task\' AND a.entity_id = $1 ORDER BY a.id DESC LIMIT 30', [id]);
    t.verifier_name = t.verified_by ? (await ctx.db.one('SELECT name FROM employees WHERE id = $1', [t.verified_by]))?.name : null;
    t.pending_extension = await ctx.db.one("SELECT id, payload FROM approvals WHERE type = 'extension' AND status = 'pending' AND (payload->>'task_id')::int = $1", [id]);
    t.series = t.recur_parent_id ? await ctx.db.one('SELECT id, code, recurrence, recur_interval FROM tasks WHERE id = $1', [t.recur_parent_id]) : null;
  }
  return t;
}

const isAssignee = (user, t) => t.assignees.some((a) => a.id === user.id);
export const canEditAll = (user, t) => user.isAll || t.created_by === user.id || (user.role === 'manager' && t.assignees.some((a) => canManage(user, a.id)));
export const canVerify = (user, t) => !isAssignee(user, t) && (user.isAll || (user.role === 'manager' && t.assignees.some((a) => canManage(user, a.id))) || t.created_by === user.id && user.role !== 'employee');

/** Who may a user assign work to? */
export function assertAssignable(user, ids) {
  for (const id of ids) {
    if (id === user.id) continue;
    if (!canManage(user, id)) throw forbidden('You can assign tasks only to yourself or to people in your team.');
  }
}

async function hasPath(db, fromId, targetId) {
  // does `fromId` (transitively) depend on `targetId`?
  const r = await db.val(`WITH RECURSIVE r(id) AS (SELECT depends_on_id FROM task_dependencies WHERE task_id = $1 UNION SELECT d.depends_on_id FROM task_dependencies d JOIN r ON d.task_id = r.id) SELECT COUNT(*) FROM r WHERE id = $2`, [fromId, targetId]);
  return r > 0;
}

async function setDependencies(ctx, t, taskId, deps, user) {
  await t.query('DELETE FROM task_dependencies WHERE task_id = $1', [taskId]);
  for (const d of deps) {
    if (d.depends_on_id === taskId) throw bad('A task cannot depend on itself.');
    if (!(await t.one(`SELECT 1 AS ok FROM tasks t WHERE t.id = $1 AND ${taskVisible(user)}`, [d.depends_on_id]))) throw bad(`Dependency task ${d.depends_on_id} was not found.`);
    if (await hasPath(t, d.depends_on_id, taskId)) throw conflict('This dependency would create a circle (the other task already depends on this one).');
    await t.query('INSERT INTO task_dependencies(task_id, depends_on_id, owner_id, note) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [taskId, d.depends_on_id, d.owner_id || null, d.note || null]);
  }
}

export async function createTask(ctx, user, input, { skipRecurrence = false } = {}) {
  const assignees = [...new Set(input.assignee_ids?.length ? input.assignee_ids : [user.id])];
  assertAssignable(user, assignees);
  const active = await ctx.db.query('SELECT id FROM employees WHERE active AND id IN (' + assignees.map(Number).join(',') + ')');
  if (active.length !== assignees.length) throw bad('One or more assignees are not active employees.');
  if (!(await ctx.db.one('SELECT 1 AS ok FROM projects WHERE id = $1', [input.project_id]))) throw bad('Project not found.');
  if (input.start_date && input.deadline && input.deadline < input.start_date) throw bad('The deadline cannot be before the start date.');
  const recurring = input.recurrence && input.recurrence !== 'none' && !skipRecurrence;
  if (recurring && !input.start_date) throw bad('A recurring task needs a start date.');

  const id = await ctx.db.tx(async (t) => {
    const row = await t.one(`INSERT INTO tasks(title, description, project_id, priority, start_date, deadline, original_deadline, status, progress, recurrence, recur_interval, recur_until, is_template, meeting_action_id, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$6,'not_started',0,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [input.title, input.description || null, input.project_id, input.priority || 'medium', input.start_date || null, input.deadline || null, recurring ? input.recurrence : 'none', input.recur_interval || 1, recurring ? input.recur_until || null : null, !!recurring, input.meeting_action_id || null, user.id]);
    for (const a of assignees) await t.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [row.id, a]);
    if (input.dependencies?.length) await setDependencies(ctx, t, row.id, input.dependencies, user);
    await audit(t, 'task', row.id, 'created', user.id, { title: input.title });
    return row.id;
  });

  if (recurring) await generateRecurring(ctx, id, ctx.today());
  else await notifyAssigned(ctx, user, id, assignees);
  return id;
}

async function notifyAssigned(ctx, user, taskId, assigneeIds) {
  const t = await ctx.db.one('SELECT title, deadline, priority FROM tasks WHERE id = $1', [taskId]);
  for (const a of assigneeIds) {
    if (a === user?.id) continue;
    await ctx.notifier.notify({ to: a, kind: 'task_assigned', title: `New task: ${t.title}`, body: `${user ? user.name + ' assigned you a task.' : 'A recurring task was created for you.'}${t.deadline ? ' Deadline: ' + pretty(t.deadline) : ''}`, link: `#/tasks/${taskId}`, critical: t.priority === 'critical', channels: { email: true, whatsapp: false, inapp: true }, dedupe: `task-assigned:${taskId}` });
  }
}

/** Create the instances of a recurring series that fall between its start and today+14 days. */
export async function generateRecurring(ctx, templateId, today) {
  const tpl = await ctx.db.one('SELECT * FROM tasks WHERE id = $1 AND is_template', [templateId]);
  if (!tpl || !tpl.start_date) return 0;
  const cal = await calendar(ctx.db, await getSettings(ctx.db));
  const horizon = addDays(today, 14);
  const span = tpl.deadline ? diffDays(tpl.start_date, tpl.deadline) : 0;
  const assignees = (await ctx.db.query('SELECT employee_id FROM task_assignees WHERE task_id = $1', [templateId])).map((r) => r.employee_id);
  let made = 0;
  for (let i = 0; i < 400; i++) {
    const d = tpl.recurrence === 'daily' ? addDays(tpl.start_date, i * tpl.recur_interval) : tpl.recurrence === 'weekly' ? addDays(tpl.start_date, i * 7 * tpl.recur_interval) : addMonths(tpl.start_date, i * tpl.recur_interval);
    if (d > horizon || (tpl.recur_until && d > tpl.recur_until)) break;
    if (tpl.recurrence === 'daily' && cal.isOffDay(d)) continue;
    const exists = await ctx.db.one('SELECT id FROM tasks WHERE recur_parent_id = $1 AND start_date = $2', [templateId, d]);
    if (exists) continue;
    const ins = await ctx.db.tx(async (t) => {
      const r = await t.one(`INSERT INTO tasks(title, description, project_id, priority, start_date, deadline, original_deadline, status, progress, recur_parent_id, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$6,'not_started',0,$7,$8) ON CONFLICT DO NOTHING RETURNING id`, [tpl.title, tpl.description, tpl.project_id, tpl.priority, d, addDays(d, span), templateId, tpl.created_by]);
      if (r) for (const a of assignees) await t.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [r.id, a]);
      return r;
    });
    if (ins) { made++; await notifyAssigned(ctx, null, ins.id, assignees); }
  }
  return made;
}

export async function updateTask(ctx, user, id, patch) {
  const t = await loadTask(ctx, user, id);
  const all = t.can_edit_all;
  if (!all && !t.can_update) throw forbidden('You cannot edit this task.');
  const limited = ['status', 'progress', 'delay_reason'];
  if (!all) for (const k of Object.keys(patch)) if (!limited.includes(k)) throw forbidden('You can update only status, progress and delay reason on this task.');

  const today = ctx.today();
  const set = {};
  for (const k of ['title', 'description', 'project_id', 'priority', 'start_date', 'deadline', 'delay_reason', 'recurrence', 'recur_interval', 'recur_until']) if (k in patch) set[k] = patch[k];
  if ('recurrence' in set && !t.is_template) delete set.recurrence;
  const start = 'start_date' in set ? set.start_date : t.start_date;
  const deadline = 'deadline' in set ? set.deadline : t.deadline;
  if (start && deadline && deadline < start) throw bad('The deadline cannot be before the start date.');
  if ('deadline' in set && set.deadline !== t.deadline && !all) throw forbidden('Ask for a deadline extension instead.');
  if ('deadline' in set && set.deadline !== t.deadline && t.status !== 'not_started' && !t.can_edit_all) throw forbidden('Ask for a deadline extension instead.');

  let status = patch.status ?? t.status;
  let progress = patch.progress ?? t.progress;
  if (patch.status !== undefined && patch.progress === undefined) {
    if (status === 'completed') progress = 100;
    else if (status === 'not_started') progress = 0;
    else if (t.status === 'completed' && progress === 100) progress = 90;
  } else if (patch.progress !== undefined && patch.status === undefined) {
    if (progress === 100) status = 'completed';
    else if (progress > 0 && status === 'not_started') status = 'in_progress';
    else if (progress < 100 && status === 'completed') status = 'in_progress';
  } else if (patch.status === 'completed' && patch.progress !== undefined && patch.progress !== 100) throw bad('A completed task must be 100% done.');

  const reason = ('delay_reason' in set ? set.delay_reason : t.delay_reason) || '';
  let verification = {};
  if (status === 'completed' && t.status !== 'completed') {
    if (t.open_dependencies > 0) throw conflict('This task depends on other tasks that are not completed yet.');
    if (t.deadline && today > t.deadline && !reason.trim()) throw bad('This task is late. Please write the delay reason before you complete it.');
    set.completion_date = today;
    const selfVerify = canVerify(user, t) || (user.isAll && !isAssignee(user, t));
    verification = selfVerify ? { verification_status: 'verified', verified_by: user.id, verified_at: new Date().toISOString(), verification_comment: null } : { verification_status: 'pending', verified_by: null, verified_at: null, verification_comment: null };
  } else if (status !== 'completed' && t.status === 'completed') {
    set.completion_date = null;
    verification = { verification_status: 'not_required', verified_by: null, verified_at: null, verification_comment: null };
  }
  if (['blocked', 'on_hold'].includes(status) && status !== t.status && !reason.trim()) throw bad(`Please write the reason why the task is ${status.replace('_', ' ')}.`);

  const cols = { ...set, ...verification, status, progress };
  const keys = Object.keys(cols);
  await ctx.db.tx(async (tx) => {
    await tx.query(`UPDATE tasks SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => cols[k])]);
    if (all && patch.assignee_ids) {
      const ids = [...new Set(patch.assignee_ids)];
      if (!ids.length) throw bad('A task needs at least one assignee.');
      assertAssignable(user, ids);
      const act = await tx.query('SELECT id FROM employees WHERE active AND id IN (' + ids.map(Number).join(',') + ')');
      if (act.length !== ids.length) throw bad('One or more assignees are not active employees.');
      await tx.query('DELETE FROM task_assignees WHERE task_id = $1', [id]);
      for (const a of ids) await tx.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [id, a]);
      patch._added = ids.filter((x) => !t.assignees.some((a) => a.id === x));
    }
    if (all && patch.dependencies) await setDependencies(ctx, tx, id, patch.dependencies, user);
    const changes = {};
    for (const k of keys) if (['status', 'progress', 'deadline', 'priority', 'title', 'project_id', 'delay_reason'].includes(k) && String(cols[k] ?? '') !== String(t[k] ?? '')) changes[k] = { from: t[k], to: cols[k] };
    if (Object.keys(changes).length || patch.assignee_ids || patch.dependencies) await audit(tx, 'task', id, 'updated', user.id, changes);
  });

  if (patch._added?.length) await notifyAssigned(ctx, user, id, patch._added);
  if (status === 'completed' && t.status !== 'completed') await onCompleted(ctx, user, id, verification.verification_status === 'pending');
  return loadTask(ctx, user, id, { full: true });
}

async function onCompleted(ctx, user, id, needsVerify) {
  const t = await ctx.db.one('SELECT title, created_by FROM tasks WHERE id = $1', [id]);
  if (needsVerify) {
    const who = (await ctx.db.query('SELECT employee_id FROM task_assignees WHERE task_id = $1', [id])).map((r) => r.employee_id);
    const targets = new Set();
    if (t.created_by && t.created_by !== user.id && !who.includes(t.created_by)) targets.add(t.created_by);
    for (const a of who) for (const m of (await ctx.db.query('SELECT manager_id FROM employees WHERE id = $1 AND manager_id IS NOT NULL', [a])).map((r) => r.manager_id)) if (!who.includes(m)) targets.add(m);
    for (const m of targets) await ctx.notifier.notify({ to: m, kind: 'task_verify', title: `Verify task: ${t.title}`, body: `${user.name} marked this task completed. Please verify it.`, link: `#/tasks/${id}`, channels: { email: false, whatsapp: false, inapp: true }, dedupe: `task-verify:${id}:${ctx.today()}` });
  }
  // Tell people waiting on this task.
  const waiting = await ctx.db.query(`SELECT d.task_id, wt.title, wt.status FROM task_dependencies d JOIN tasks wt ON wt.id = d.task_id WHERE d.depends_on_id = $1`, [id]);
  for (const w of waiting) {
    const open = await ctx.db.val("SELECT COUNT(*) FROM task_dependencies d JOIN tasks dt ON dt.id = d.depends_on_id WHERE d.task_id = $1 AND dt.status <> 'completed'", [w.task_id]);
    if (open > 0 || w.status === 'completed') continue;
    for (const a of await ctx.db.query('SELECT employee_id FROM task_assignees WHERE task_id = $1', [w.task_id])) await ctx.notifier.notify({ to: a.employee_id, kind: 'task_unblocked', title: `Ready to start: ${w.title}`, body: `All tasks this one depended on are now completed (${t.title}).`, link: `#/tasks/${w.task_id}`, dedupe: `task-unblocked:${w.task_id}` });
  }
}

export async function verifyTask(ctx, user, id, action, comment) {
  const t = await loadTask(ctx, user, id);
  if (t.status !== 'completed') throw conflict('Only completed tasks can be verified.');
  if (!t.can_verify) throw forbidden('You cannot verify this task. A manager who is not an assignee must do it.');
  if (action === 'return' && !(comment || '').trim()) throw bad('Please write a comment to explain what must be corrected.');
  if (action === 'verify') await ctx.db.query("UPDATE tasks SET verification_status='verified', verified_by=$2, verified_at=now(), verification_comment=$3, updated_at=now() WHERE id=$1", [id, user.id, comment || null]);
  else await ctx.db.query("UPDATE tasks SET status='in_progress', progress=LEAST(progress, 90), completion_date=NULL, verification_status='returned', verified_by=$2, verified_at=now(), verification_comment=$3, updated_at=now() WHERE id=$1", [id, user.id, comment]);
  await audit(ctx.db, 'task', id, action === 'verify' ? 'verified' : 'returned', user.id, { comment });
  for (const a of t.assignees) if (a.id !== user.id) await ctx.notifier.notify({ to: a.id, kind: 'task_verified', title: action === 'verify' ? `Task verified: ${t.title}` : `Task returned: ${t.title}`, body: comment || (action === 'verify' ? 'Your manager verified this task.' : ''), link: `#/tasks/${id}`, critical: false, dedupe: `task-verify-result:${id}:${Date.now()}` });
  return loadTask(ctx, user, id, { full: true });
}
