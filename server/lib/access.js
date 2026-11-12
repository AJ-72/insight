// Who can see what. SQL fragments take integer ids from the database only.
import { canSee, canManage } from './auth.js';

/** Fragment that is true for tasks visible to the user. */
export function taskVisible(user, alias = 't') {
  if (user.scopeIds === null) return 'TRUE';
  const ids = user.scopeIds.map(Number).join(',') || '-1';
  return `(EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = ${alias}.id AND ta.employee_id IN (${ids})) OR ${alias}.created_by = ${Number(user.id)})`;
}
export async function canViewTask(db, user, taskId) {
  return !!(await db.one(`SELECT 1 AS ok FROM tasks t WHERE t.id = $1 AND ${taskVisible(user)}`, [taskId]));
}

/** Meetings: visible to creator, participants, and managers over a participant/creator. */
export function meetingVisible(user, alias = 'm') {
  if (user.scopeIds === null) return 'TRUE';
  const ids = user.scopeIds.map(Number).join(',') || '-1';
  return `(${alias}.created_by IN (${ids}) OR EXISTS (SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id = ${alias}.id AND mp.employee_id IN (${ids})))`;
}

export async function canAccessEntity(db, user, type, entityId) {
  switch (type) {
    case 'task': return canViewTask(db, user, entityId);
    case 'meeting': return !!(await db.one(`SELECT 1 AS ok FROM meetings m WHERE m.id = $1 AND ${meetingVisible(user)}`, [entityId]));
    case 'story': { const s = await db.one('SELECT recorded_by FROM stories WHERE id = $1', [entityId]); return !!s && canSee(user, s.recorded_by); }
    case 'wfh': case 'weekend': case 'leave': {
      const table = { wfh: 'wfh_requests', weekend: 'weekend_work', leave: 'leave_requests' }[type];
      const r = await db.one(`SELECT employee_id FROM ${table} WHERE id = $1`, [entityId]); return !!r && canSee(user, r.employee_id);
    }
    default: return false;
  }
}
export { canSee, canManage };
