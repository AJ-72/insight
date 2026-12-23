// Leave duration, overlap, balances, WFH, weekend work and the approval workflow.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';

// Calendar facts for the fixed clock (today = Thu 12 Nov 2026): Sundays 15, 22, 29 Nov; holiday Fri 25 Dec 2026.
describe('leave rules', () => {
  let app, lak, type; before(async () => { app = await startApp(); lak = await app.as(USERS.lakshmi); type = Object.fromEntries((await app.db.query('SELECT id, name FROM leave_types')).map((t) => [t.name.split(' ')[0], t.id])); }); after(() => app.close());
  const calc = async (s, e, h = 'none') => (await lak.get(`/api/leave/calc?start=${s}&end=${e}&half=${h}`)).data;

  test('duration counts working days only (Sundays and holidays excluded)', async () => {
    assert.equal((await calc('2026-11-23', '2026-11-28')).days, 6, 'Mon–Sat = 6');
    assert.equal((await calc('2026-11-23', '2026-11-30')).days, 7, 'Mon–next Mon skips one Sunday');
    assert.equal((await calc('2026-12-24', '2026-12-26')).days, 2, 'Thu, Fri(holiday), Sat = 2');
    assert.equal((await calc('2026-11-12', '2026-11-12')).days, 1);
    assert.equal((await calc('2026-11-12', '2026-11-12', 'first')).days, 0.5);
  });
  test('impossible durations are refused with a clear message', async () => {
    assert.match((await calc('2026-11-15', '2026-11-15')).error, /no working days/i, 'Sunday only');
    assert.match((await calc('2026-12-25', '2026-12-25')).error, /no working days/i, 'holiday only');
    assert.match((await calc('2026-11-15', '2026-11-15', 'first')).error, /not a working day/i);
    assert.match((await calc('2026-11-23', '2026-11-24', 'first')).error, /single date/i);
    assert.match((await calc('2026-11-24', '2026-11-23')).error, /before/i);
    assert.match((await calc('2026-12-30', '2027-01-04')).error, /each calendar year/i);
  });
  test('changing the working week changes the calculation', async () => {
    const ceo = await app.as(USERS.ceo);
    assert.equal((await ceo.put('/api/settings/work', { days: [1, 2, 3, 4, 5], start: '09:30', end: '17:30', backfill_days: 3, window_hours: 4 })).status, 200);
    assert.equal((await calc('2026-11-23', '2026-11-28')).days, 5, 'Saturday now off');
    await ceo.put('/api/settings/work', { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '17:30', backfill_days: 3, window_hours: 4 });
    const h = await ceo.post('/api/holidays', { date: '2026-11-24', name: 'Test holiday' });
    assert.equal((await calc('2026-11-23', '2026-11-28')).days, 5, 'new holiday excluded');
    await ceo.del(`/api/holidays/${h.data.id}`);
    assert.equal((await calc('2026-11-23', '2026-11-28')).days, 6);
  });
  test('an application is stored with the right duration and goes to approvers', async () => {
    const r = await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-11-23', end_date: '2026-11-28', reason: 'Family' });
    assert.equal(r.status, 201); assert.equal(r.data.days, 6); assert.equal(r.data.status, 'pending');
    const ap = await app.db.one("SELECT * FROM approvals WHERE type = 'leave' AND ref_id = $1", [r.data.id]); assert.equal(ap.status, 'pending');
    const ceo = await app.as(USERS.ceo); const q = (await ceo.get('/api/approvals?tab=queue')).data; assert.ok(q.some((x) => x.id === ap.id));
    assert.ok(await app.db.one("SELECT 1 AS ok FROM notifications WHERE kind = 'approval_new' AND link = '#/approvals' AND employee_id = $1 AND title LIKE '%Lakshmi%'", [(await app.emp('Meera')).id]));
  });
  test('the approval date filter uses the leave dates: start on or after From, end on or before To', async () => {
    const ceo = await app.as(USERS.ceo);
    // Leave 23–28 Nov 2026, requested on 12 Nov.
    const ap = await app.db.one("SELECT a.id FROM approvals a JOIN leave_requests l ON a.type = 'leave' AND l.id = a.ref_id WHERE l.start_date = '2026-11-23' AND l.end_date = '2026-11-28'");
    const has = async (qs) => (await ceo.get('/api/approvals?tab=queue&type=leave&' + qs)).data.some((x) => x.id === ap.id);
    assert.ok(await has('from=2026-11-23'), 'From equal to the start date includes it');
    assert.ok(await has('from=2026-11-01'), 'From before the start includes it');
    assert.ok(!(await has('from=2026-11-24')), 'From after the start excludes it');
    assert.ok(await has('to=2026-11-28'), 'To equal to the end date includes it');
    assert.ok(!(await has('to=2026-11-27')), 'To before the end excludes it');
    assert.ok(await has('from=2026-11-23&to=2026-11-28'), 'exact range includes it');
    assert.ok(!(await has('from=2026-11-12&to=2026-11-12')), 'the request day alone does not');
  });
  test('overlapping applications are refused', async () => {
    const same = await lak.post('/api/leave', { leave_type_id: type.Sick, start_date: '2026-11-25', end_date: '2026-11-25', reason: 'x' });
    assert.equal(same.status, 409); assert.match(same.data.error, /overlaps/i);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Sick, start_date: '2026-11-28', end_date: '2026-12-02', reason: 'x' })).status, 409, 'partial overlap');
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Sick, start_date: '2026-11-30', end_date: '2026-11-30', reason: 'x' })).status, 201, 'next day is fine');
  });
  test('two opposite half-days on one date are allowed; the same half is not', async () => {
    const a = await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-03', end_date: '2026-12-03', half_day: 'first', reason: 'x' }); assert.equal(a.status, 201);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-03', end_date: '2026-12-03', half_day: 'second', reason: 'x' })).status, 201);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-03', end_date: '2026-12-03', half_day: 'first', reason: 'x' })).status, 409);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-03', end_date: '2026-12-03', reason: 'x' })).status, 409, 'full day over half days');
  });
  test('leave cannot exceed the balance, except unpaid leave', async () => {
    const big = await lak.post('/api/leave', { leave_type_id: type.Sick, start_date: '2027-02-01', end_date: '2027-02-27', reason: 'long' });
    assert.equal(big.status, 409); assert.match(big.data.error, /Not enough Sick Leave/);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Unpaid, start_date: '2027-02-01', end_date: '2027-02-27', reason: 'long' })).status, 201);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type['Comp-off'], start_date: '2027-03-01', end_date: '2027-03-01', reason: 'x' })).status, 409, 'comp-off balance is 0');
  });
  test('balance reflects pending and approved leave; cancelling restores it', async () => {
    const bal = async () => (await lak.get('/api/leave/balances')).data.find((b) => b.name === 'Casual Leave');
    const before = await bal(); assert.equal(before.allotted, 12); assert.equal(before.pending, 7, '6 days + two half days');
    const l = await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-10', end_date: '2026-12-10', reason: 'x' });
    assert.equal((await bal()).pending, 8);
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='leave' AND ref_id=$1", [l.data.id]);
    assert.equal((await lak.post(`/api/approvals/${ap.id}/cancel`)).status, 200);
    assert.equal((await bal()).pending, 7); assert.equal((await app.db.one('SELECT status FROM leave_requests WHERE id=$1', [l.data.id])).status, 'cancelled');
  });
  test('year balance is shared with approvals: approving moves days from pending to used', async () => {
    const ceo = await app.as(USERS.ceo);
    const l = await lak.post('/api/leave', { leave_type_id: type.Earned, start_date: '2027-01-11', end_date: '2027-01-12', reason: 'x' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='leave' AND ref_id=$1", [l.data.id]);
    assert.equal((await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' })).status, 200);
    const b = (await lak.get('/api/leave/balances?year=2027')).data.find((x) => x.name === 'Earned Leave');
    assert.equal(b.used, 2); assert.equal(b.available, 13);
  });
  test('approved leave blocks WFH on the same days and vice versa', async () => {
    const w = await lak.post('/api/wfh', { start_date: '2026-11-23', end_date: '2026-11-23', reason: 'r', planned_activities: 'p' });
    assert.equal(w.status, 409, 'pending leave 23–28 Nov');
    assert.equal((await lak.post('/api/wfh', { start_date: '2026-12-08', end_date: '2026-12-08', reason: 'r', planned_activities: 'p' })).status, 201);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-08', end_date: '2026-12-08', reason: 'x' })).status, 409);
    assert.equal((await lak.post('/api/wfh', { start_date: '2026-12-08', end_date: '2026-12-09', reason: 'r', planned_activities: 'p' })).status, 409, 'WFH overlaps WFH');
  });
  test('required fields and invalid dates are rejected', async () => {
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-13-01', end_date: '2026-13-02', reason: 'x' })).status, 400);
    assert.equal((await lak.post('/api/leave', { leave_type_id: type.Casual, start_date: '2027-04-01', end_date: '2027-04-01', reason: '' })).status, 400);
    assert.equal((await lak.post('/api/leave', { start_date: '2027-04-01', end_date: '2027-04-01', reason: 'x' })).status, 400);
  });
});

describe('approval workflow', () => {
  let app, ceo, des, suresh, type; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); des = await app.as(USERS.designated); suresh = await app.as(USERS.suresh); type = Object.fromEntries((await app.db.query('SELECT id, name FROM leave_types')).map((t) => [t.name.split(' ')[0], t.id])); }); after(() => app.close());

  test('approve records approver, date, comment and full history; requester is told', async () => {
    const l = await suresh.post('/api/leave', { leave_type_id: type.Casual, start_date: '2026-12-14', end_date: '2026-12-15', reason: 'Wedding' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='leave' AND ref_id=$1", [l.data.id]);
    await ceo.post(`/api/approvals/${ap.id}/comment`, { comment: 'Is the register work covered?' });
    await suresh.post(`/api/approvals/${ap.id}/comment`, { comment: 'Yes, Fathima will cover.' });
    const r = await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve', comment: 'Approved. Enjoy.' });
    assert.equal(r.status, 200); assert.equal(r.data.status, 'approved'); assert.equal(r.data.decision_comment, 'Approved. Enjoy.'); assert.ok(r.data.decided_at);
    assert.equal(r.data.decided_by, (await app.emp('Meera')).id);
    const d = (await ceo.get(`/api/approvals/${ap.id}`)).data;
    assert.deepEqual(d.history.map((h) => h.action), ['submitted', 'commented', 'commented', 'approved']);
    assert.equal((await app.db.one('SELECT status, decided_by FROM leave_requests WHERE id=$1', [l.data.id])).status, 'approved');
    const n = await app.db.one("SELECT * FROM notifications WHERE kind='approval_approved' AND employee_id=$1", [(await app.emp('Suresh')).id]); assert.match(n.body, /Comment: Approved/);
  });
  test('reject needs a reason and frees the balance', async () => {
    const l = await suresh.post('/api/leave', { leave_type_id: type.Casual, start_date: '2027-01-18', end_date: '2027-01-18', reason: 'x' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='leave' AND ref_id=$1", [l.data.id]);
    assert.equal((await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'reject' })).status, 400);
    assert.equal((await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'reject', comment: 'Audit week' })).status, 200);
    assert.equal((await app.db.one('SELECT status FROM leave_requests WHERE id=$1', [l.data.id])).status, 'rejected');
  });
  test('a request is decided only once', async () => {
    const a = await app.db.one("SELECT id FROM approvals WHERE status='approved' LIMIT 1");
    assert.equal((await ceo.post(`/api/approvals/${a.id}/decision`, { action: 'reject', comment: 'x' })).status, 409);
  });
  test('nobody approves their own request', async () => {
    const r = await des.post('/api/leave', { leave_type_id: type.Casual, start_date: '2027-01-20', end_date: '2027-01-20', reason: 'x' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='leave' AND ref_id=$1", [r.data.id]);
    assert.equal((await des.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' })).status, 403);
    assert.ok(!(await des.get('/api/approvals?tab=queue')).data.some((x) => x.id === ap.id), 'not in own queue');
    assert.equal((await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' })).status, 200, 'CEO can approve the designated manager');
  });
  test('"other" requests work and are visible in history and to the requester', async () => {
    const r = await suresh.post('/api/approvals', { title: 'Travel advance', details: 'Rs 3000 for the Tirur camp' }); assert.equal(r.status, 201);
    const mine = (await suresh.get('/api/approvals?tab=mine')).data; assert.ok(mine.some((x) => x.id === r.data.id && x.type === 'other'));
    await des.post(`/api/approvals/${r.data.id}/decision`, { action: 'approve' });
    assert.ok((await ceo.get('/api/approvals?tab=history&type=other')).data.some((x) => x.id === r.data.id));
    assert.equal((await ceo.get('/api/approvals?tab=history&status=rejected&type=leave')).data.every((x) => x.status === 'rejected' && x.type === 'leave'), true);
  });
  test('deadline extension: approval changes the deadline and keeps the original', async () => {
    const t = await app.db.one("SELECT id, deadline FROM tasks WHERE title LIKE 'Procure books%'");
    const newDate = '2026-11-25';
    const lak = await app.as(USERS.lakshmi);
    assert.equal((await lak.post(`/api/tasks/${t.id}/extension`, { new_deadline: '2026-01-01', reason: 'x' })).status, 400, 'must be later');
    const dup = await app.db.one("SELECT id FROM approvals WHERE type='extension' AND status='pending' AND (payload->>'task_id')::int=$1", [t.id]);
    assert.ok(dup, 'seed already has a pending extension request');
    assert.equal((await lak.post(`/api/tasks/${t.id}/extension`, { new_deadline: newDate, reason: 'again' })).status, 409, 'only one open request');
    const r = await des.post(`/api/approvals/${dup.id}/decision`, { action: 'approve', comment: 'ok' }); assert.equal(r.status, 200);
    const after = await app.db.one('SELECT deadline, original_deadline FROM tasks WHERE id=$1', [t.id]);
    assert.equal(after.deadline, dup && r.data.payload.new_deadline); assert.equal(after.original_deadline, t.deadline);
    const ch = await app.db.one('SELECT * FROM deadline_changes WHERE task_id=$1', [t.id]); assert.equal(ch.old_deadline, t.deadline); assert.equal(ch.new_deadline, after.deadline); assert.equal(ch.approval_id, dup.id);
    const detail = (await lak.get(`/api/tasks/${t.id}`)).data; assert.equal(detail.deadline_changes.length, 1);
  });
  test('a rejected extension leaves the deadline alone', async () => {
    const t = await app.db.one("SELECT id, deadline FROM tasks WHERE title LIKE 'Monthly attendance report%'");
    const r = await suresh.post(`/api/tasks/${t.id}/extension`, { new_deadline: '2026-12-30', reason: 'Data pending' }); assert.equal(r.status, 201);
    await ceo.post(`/api/approvals/${r.data.id}/decision`, { action: 'reject', comment: 'No, finish by Monday' });
    assert.equal((await app.db.one('SELECT deadline FROM tasks WHERE id=$1', [t.id])).deadline, t.deadline);
  });
});

describe('WFH and weekend work', () => {
  let app, ceo, suresh, proj; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); suresh = await app.as(USERS.suresh); proj = (await app.db.one("SELECT id FROM projects WHERE name LIKE 'Kozhikode%'")).id; }); after(() => app.close());

  test('WFH must be in advance and records the actual work after approval', async () => {
    assert.equal((await suresh.post('/api/wfh', { start_date: '2026-11-10', end_date: '2026-11-10', reason: 'r', planned_activities: 'p' })).status, 400, 'past date');
    assert.equal((await suresh.post('/api/wfh', { start_date: '2026-11-15', end_date: '2026-11-15', reason: 'r', planned_activities: 'p' })).status, 400, 'Sunday only has no working days');
    const w = await suresh.post('/api/wfh', { start_date: '2026-11-12', end_date: '2026-11-13', reason: 'Internet repair', planned_activities: 'Write report' }); assert.equal(w.status, 201); assert.equal(w.data.days, 2);
    assert.equal((await suresh.put(`/api/wfh/${w.data.id}/actual`, { actual_work: 'x' })).status, 409, 'not approved yet');
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='wfh' AND ref_id=$1", [w.data.id]);
    await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' });
    assert.equal((await suresh.put(`/api/wfh/${w.data.id}/actual`, { actual_work: 'Wrote the Beypore report and updated 3 registers.' })).status, 200);
    const row = (await suresh.get('/api/wfh?mine=1')).data.find((x) => x.id === w.data.id); assert.match(row.actual_work, /Beypore/); assert.ok(row.actual_submitted_at);
  });
  test('weekend work: prior approval, must be an off day, one request per date', async () => {
    assert.equal((await suresh.post('/api/weekend', { work_date: '2026-11-13', project_id: proj, planned_hours: 4, planned_work: 'x' })).status, 400, 'Friday is a working day');
    assert.equal((await suresh.post('/api/weekend', { work_date: '2026-11-08', project_id: proj, planned_hours: 4, planned_work: 'x' })).status, 400, 'past date');
    assert.equal((await suresh.post('/api/weekend', { work_date: '2026-11-22', project_id: proj, planned_hours: 0, planned_work: 'x' })).status, 400);
    const w = await suresh.post('/api/weekend', { work_date: '2026-11-22', project_id: proj, planned_hours: 6, planned_work: 'Enrolment drive' }); assert.equal(w.status, 201);
    assert.equal((await suresh.post('/api/weekend', { work_date: '2026-11-22', project_id: proj, planned_hours: 2, planned_work: 'again' })).status, 409);
    assert.equal((await suresh.post('/api/weekend', { work_date: '2026-12-25', project_id: proj, planned_hours: 2, planned_work: 'holiday work' })).status, 201, 'holiday counts as weekend work');
  });
  test('completed weekend work records hours and deliverables, and earns comp-off once', async () => {
    const approved = await app.db.one("SELECT w.* FROM weekend_work w JOIN employees e ON e.id = w.employee_id WHERE e.email = 'suresh.babu@example.org' AND w.completed_at IS NOT NULL");
    assert.ok(approved, 'seed has a completed weekend work');
    assert.equal(approved.comp_off_granted, false);
    assert.equal((await suresh.post(`/api/weekend/${approved.id}/comp-off`, { days: 1 })).status, 403, 'employee cannot grant');
    assert.equal((await ceo.post(`/api/weekend/${approved.id}/comp-off`, { days: 2 })).status, 400);
    assert.equal((await ceo.post(`/api/weekend/${approved.id}/comp-off`, { days: 1 })).status, 200);
    assert.equal((await ceo.post(`/api/weekend/${approved.id}/comp-off`, { days: 1 })).status, 409, 'only once');
    const bal = (await suresh.get('/api/leave/balances?year=2026')).data.find((b) => b.is_comp_off); assert.equal(bal.allotted, 1); assert.equal(bal.available, 1);
    const comp = (await app.db.one("SELECT id FROM leave_types WHERE is_comp_off")).id;
    assert.equal((await suresh.post('/api/leave', { leave_type_id: comp, start_date: '2026-12-01', end_date: '2026-12-01', reason: 'comp-off' })).status, 201, 'can now use the comp-off');
    const unfinished = await suresh.post('/api/weekend', { work_date: '2026-11-29', project_id: proj, planned_hours: 3, planned_work: 'x' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='weekend' AND ref_id=$1", [unfinished.data.id]); await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' });
    assert.equal((await ceo.post(`/api/weekend/${unfinished.data.id}/comp-off`, { days: 1 })).status, 409, 'work not recorded yet');
  });
  test('an approved request can be cancelled only before it starts', async () => {
    const w = await suresh.post('/api/weekend', { work_date: '2026-12-06', project_id: proj, planned_hours: 3, planned_work: 'x' });
    const ap = await app.db.one("SELECT id FROM approvals WHERE type='weekend' AND ref_id=$1", [w.data.id]); await ceo.post(`/api/approvals/${ap.id}/decision`, { action: 'approve' });
    assert.equal((await suresh.post(`/api/approvals/${ap.id}/cancel`)).status, 200);
    const past = await app.db.one("SELECT a.id FROM approvals a WHERE a.type='leave' AND a.status='approved' AND a.requester_id = $1 LIMIT 1", [(await app.emp('Suresh')).id]);
    assert.equal((await suresh.post(`/api/approvals/${past.id}/cancel`)).status, 409, 'past approved leave cannot be cancelled');
    assert.equal((await ceo.post(`/api/approvals/${ap.id}/cancel`)).status, 403, 'only the requester can cancel');
  });
});
