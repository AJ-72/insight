import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { pretty } from '../lib/dates.js';
import { getSettings } from '../lib/settings.js';

export const LINK = { leave: '#/leave', wfh: '#/wfh', weekend: '#/wfh', extension: '#/approvals', other: '#/approvals' };
const TABLE = { leave: 'leave_requests', wfh: 'wfh_requests', weekend: 'weekend_work' };

export async function channelsFor(db, key, extra = {}) {
  const s = (await getSettings(db)).reminders[key];
  const c = s.channels;
  return { email: s.enabled && c.email, whatsapp: s.enabled && c.whatsapp, inapp: c.inapp, ...extra };
}

/** Create an approval row and tell the approvers. Call inside the caller's transaction where possible. */
export async function createApproval(ctx, db, { type, refId = null, requesterId, title, summary = '', payload = {} }) {
  const a = await db.one('INSERT INTO approvals(type, ref_id, requester_id, title, summary, payload) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [type, refId, requesterId, title, summary, JSON.stringify(payload)]);
  await db.query("INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,'submitted',$3)", [a.id, requesterId, summary]);
  await audit(db, 'approval', a.id, 'submitted', requesterId, { type, refId });
  return a;
}

export async function announceApproval(ctx, approval) {
  const who = await ctx.db.one('SELECT name FROM employees WHERE id = $1', [approval.requester_id]);
  const channels = await channelsFor(ctx.db, 'request_events');
  await ctx.notifier.notifyApprovers({ kind: 'approval_new', title: `Approval needed: ${approval.title}`, body: `${who.name} sent a request.\n${approval.summary || ''}`, link: '#/approvals', channels, dedupe: `approval-new:${approval.id}` }, approval.requester_id);
}

/** Approve or reject. Applies the effect of the request in one transaction. */
export async function decide(ctx, approvalId, actor, action, comment) {
  if (!['approve', 'reject'].includes(action)) throw bad('Action must be approve or reject.');
  if (!actor.isApprover) throw forbidden('Only the CEO or a designated manager can approve or reject.');
  if (action === 'reject' && !(comment || '').trim()) throw bad('Please write a comment when you reject a request.');
  const status = action === 'approve' ? 'approved' : 'rejected';

  const result = await ctx.db.tx(async (t) => {
    const a = await t.one('SELECT * FROM approvals WHERE id = $1', [approvalId]);
    if (!a) throw notFound('Approval not found.');
    if (a.status !== 'pending') throw conflict(`This request is already ${a.status}.`);
    if (a.requester_id === actor.id) throw forbidden('You cannot approve or reject your own request. Another approver must do it.');

    if (TABLE[a.type]) {
      if (action === 'approve' && a.type === 'leave') await recheckLeave(t, a.ref_id);
      await t.query(`UPDATE ${TABLE[a.type]} SET status=$2, decided_by=$3, decided_at=now(), decision_comment=$4 WHERE id=$1`, [a.ref_id, status, actor.id, comment || null]);
    }
    if (a.type === 'extension' && action === 'approve') {
      const p = a.payload;
      const task = await t.one('SELECT id, deadline, original_deadline FROM tasks WHERE id = $1', [p.task_id]);
      if (task) {
        await t.query('UPDATE tasks SET deadline=$2, original_deadline=COALESCE(original_deadline,$3), delay_reason=$4, updated_at=now() WHERE id=$1', [task.id, p.new_deadline, task.deadline, p.reason || null]);
        await t.query('INSERT INTO deadline_changes(task_id, old_deadline, new_deadline, reason, changed_by, approval_id) VALUES ($1,$2,$3,$4,$5,$6)', [task.id, task.deadline, p.new_deadline, p.reason || null, actor.id, a.id]);
      }
    }
    await t.query('UPDATE approvals SET status=$2, decided_by=$3, decided_at=now(), decision_comment=$4 WHERE id=$1', [a.id, status, actor.id, comment || null]);
    await t.query('INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,$3,$4)', [a.id, actor.id, status, comment || null]);
    await audit(t, 'approval', a.id, status, actor.id, { type: a.type, comment });
    return a;
  });

  const channels = await channelsFor(ctx.db, 'request_events');
  await ctx.notifier.notify({ to: result.requester_id, kind: `approval_${status}`, title: `${status === 'approved' ? 'Approved' : 'Rejected'}: ${result.title}`, body: `${actor.name} ${status} your request.${comment ? '\nComment: ' + comment : ''}`, link: LINK[result.type], channels, critical: false, dedupe: `approval-decision:${result.id}` });
  if (result.type === 'extension' && action === 'approve') {
    const assignees = await ctx.db.query('SELECT employee_id FROM task_assignees WHERE task_id = $1 AND employee_id <> $2', [result.payload.task_id, result.requester_id]);
    for (const x of assignees) await ctx.notifier.notify({ to: x.employee_id, kind: 'deadline_changed', title: 'Task deadline changed', body: `New deadline: ${pretty(result.payload.new_deadline)}`, link: `#/tasks/${result.payload.task_id}`, dedupe: `deadline-changed:${result.id}` });
  }
  return ctx.db.one('SELECT * FROM approvals WHERE id = $1', [approvalId]);
}

async function recheckLeave(t, leaveId) {
  // Balance may have changed since the request was sent (other leave approved first).
  const l = await t.one('SELECT l.*, lt.check_balance, lt.name FROM leave_requests l JOIN leave_types lt ON lt.id = l.leave_type_id WHERE l.id = $1', [leaveId]);
  if (!l || !l.check_balance) return;
  const year = Number(l.start_date.slice(0, 4));
  const bal = await t.one('SELECT allotted FROM leave_balances WHERE employee_id=$1 AND leave_type_id=$2 AND year=$3', [l.employee_id, l.leave_type_id, year]);
  const quota = bal ? bal.allotted : (await t.one('SELECT annual_quota FROM leave_types WHERE id=$1', [l.leave_type_id])).annual_quota;
  const used = await t.val("SELECT COALESCE(SUM(days),0) FROM leave_requests WHERE employee_id=$1 AND leave_type_id=$2 AND status='approved' AND EXTRACT(YEAR FROM start_date)=$3 AND id<>$4", [l.employee_id, l.leave_type_id, year, leaveId]);
  if (used + l.days > quota) throw conflict(`Cannot approve: ${l.name} balance is only ${quota - used} day(s) now.`);
}

/** The requester withdraws a pending request (or an approved one that has not started). */
export async function cancelRequest(ctx, approvalId, actor) {
  const a = await ctx.db.one('SELECT * FROM approvals WHERE id = $1', [approvalId]);
  if (!a) throw notFound('Request not found.');
  if (a.requester_id !== actor.id) throw forbidden('Only the person who made the request can cancel it.');
  if (!['pending', 'approved'].includes(a.status)) throw conflict(`This request is already ${a.status}.`);
  if (a.status === 'approved') {
    const row = TABLE[a.type] ? await ctx.db.one(`SELECT * FROM ${TABLE[a.type]} WHERE id = $1`, [a.ref_id]) : null;
    const start = row?.start_date || row?.work_date;
    if (!row || !start || start <= ctx.today()) throw conflict('An approved request can be cancelled only before it starts.');
  }
  await ctx.db.tx(async (t) => {
    if (TABLE[a.type]) await t.query(`UPDATE ${TABLE[a.type]} SET status='cancelled' WHERE id=$1`, [a.ref_id]);
    await t.query("UPDATE approvals SET status='cancelled' WHERE id=$1", [a.id]);
    await t.query("INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,'cancelled',$3)", [a.id, actor.id, 'Cancelled by requester']);
    await audit(t, 'approval', a.id, 'cancelled', actor.id);
  });
  if (a.status === 'approved') await ctx.notifier.notifyApprovers({ kind: 'approval_cancelled', title: `Cancelled: ${a.title}`, body: 'An approved request was cancelled by the requester.', link: '#/approvals', dedupe: `approval-cancel:${a.id}` }, actor.id);
  return ctx.db.one('SELECT * FROM approvals WHERE id = $1', [a.id]);
}
