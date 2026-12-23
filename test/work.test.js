// Tasks, dependencies, recurring tasks, verification, files, daily reporting, meetings and stories.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';
import { generateRecurring } from '../server/services/tasks.js';

describe('tasks', () => {
  let app, ceo, mgr, suresh, fathima, proj, ids; before(async () => {
    app = await startApp(); ceo = await app.as(USERS.ceo); mgr = await app.as(USERS.manager); suresh = await app.as(USERS.suresh); fathima = await app.as(USERS.fathima);
    proj = (await app.db.one("SELECT id FROM projects WHERE name LIKE 'Kozhikode%'")).id; ids = { s: (await app.emp('Suresh')).id, f: (await app.emp('Fathima')).id, j: (await app.emp('Joseph')).id };
  }); after(() => app.close());
  const mk = async (c, body) => { const r = await c.post('/api/tasks', { project_id: proj, ...body }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };

  test('a task has every required field and supports several assignees', async () => {
    const t = await mk(mgr, { title: 'Survey 3 hamlets', description: 'Door to door', priority: 'high', assignee_ids: [ids.s, ids.f], start_date: '2026-11-13', deadline: '2026-11-20' });
    assert.match(t.code, /^T-\d{4}$/); assert.equal(t.assignees.length, 2); assert.equal(t.status, 'not_started'); assert.equal(t.progress, 0); assert.equal(t.priority, 'high');
    assert.equal(t.original_deadline, '2026-11-20'); assert.equal(t.project_name, 'Kozhikode Learning Centres');
    assert.ok((await fathima.get('/api/tasks?status=open')).data.some((x) => x.id === t.id), 'second assignee sees it too');
    assert.ok(await app.db.one("SELECT 1 AS ok FROM notifications WHERE kind='task_assigned' AND employee_id=$1", [ids.f]), 'assignees are notified');
  });
  test('compact list omits description and recurrence fields', async () => {
    await mk(mgr, { title: 'Has description', description: 'This is a long description that should not appear in compact mode', deadline: '2026-12-30' });
    const full = (await ceo.get('/api/tasks?status=open&view=all')).data;
    const compact = (await ceo.get('/api/tasks?status=open&view=all&compact=1')).data;
    assert.ok(compact.length > 0);
    assert.equal(compact.length, full.length, 'same number of tasks');
    assert.ok(full.some((t) => t.description && t.description.length > 0), 'full mode has description');
    assert.equal(compact.some((t) => 'description' in t), false, 'compact mode omits description');
    assert.equal(compact.some((t) => 'recurrence' in t), false, 'compact mode omits recurrence');
    assert.equal(compact.some((t) => 'created_at' in t), false, 'compact mode omits created_at');
    assert.equal(compact.some((t) => 'assignees' in t), true, 'compact mode still has assignees');
    assert.equal(compact.some((t) => 'code' in t), true, 'compact mode has code');
    assert.equal(compact.some((t) => 'project_name' in t), true, 'compact mode has project_name');
  });
  test('validation: missing title, bad dates, deadline before start, unknown project', async () => { 
    assert.equal((await mgr.post('/api/tasks', { project_id: proj })).status, 400);
    assert.equal((await mgr.post('/api/tasks', { title: 'x', project_id: proj, start_date: '2026-11-20', deadline: '2026-11-10' })).status, 400);
    assert.equal((await mgr.post('/api/tasks', { title: 'x', project_id: proj, deadline: 'tomorrow' })).status, 400);
    assert.equal((await mgr.post('/api/tasks', { title: 'x', project_id: 99999 })).status, 400);
    assert.equal((await mgr.post('/api/tasks', { title: 'x', project_id: proj, priority: 'urgent' })).status, 400);
  });
  test('progress and status stay consistent', async () => {
    const t = await mk(suresh, { title: 'Consistency', deadline: '2026-12-30' });
    let r = await suresh.patch(`/api/tasks/${t.id}`, { progress: 40 }); assert.equal(r.data.status, 'in_progress');
    r = await suresh.patch(`/api/tasks/${t.id}`, { progress: 100 }); assert.equal(r.data.status, 'completed'); assert.equal(r.data.completion_date, app.today);
    r = await suresh.patch(`/api/tasks/${t.id}`, { status: 'in_progress' }); assert.equal(r.data.completion_date, null); assert.ok(r.data.progress < 100);
    r = await suresh.patch(`/api/tasks/${t.id}`, { status: 'completed' }); assert.equal(r.data.progress, 100);
    assert.equal((await suresh.patch(`/api/tasks/${t.id}`, { progress: 150 })).status, 400);
  });
  test('late completion needs a delay reason; blocked and on hold need a reason', async () => {
    const t = await mk(suresh, { title: 'Late one', start_date: '2026-10-01', deadline: '2026-11-01' });
    const r = await suresh.patch(`/api/tasks/${t.id}`, { status: 'completed' }); assert.equal(r.status, 400); assert.match(r.data.error, /delay reason/i);
    assert.equal((await suresh.patch(`/api/tasks/${t.id}`, { status: 'completed', delay_reason: 'Schools were closed' })).status, 200);
    const u = await mk(suresh, { title: 'Stuck' });
    assert.equal((await suresh.patch(`/api/tasks/${u.id}`, { status: 'blocked' })).status, 400);
    assert.equal((await suresh.patch(`/api/tasks/${u.id}`, { status: 'blocked', delay_reason: 'Waiting for permission' })).data.status, 'blocked');
    assert.equal((await suresh.patch(`/api/tasks/${u.id}`, { status: 'on_hold', delay_reason: 'Funds' })).data.status, 'on_hold');
  });
  test('sub-tasks: creation, block completion, mark done with comment then complete', async () => {
    const task = await mk(mgr, { title: 'Parent task with sub-tasks', assignee_ids: [ids.s, ids.f] });
    const s1 = await suresh.post(`/api/subtasks/${task.id}`, { title: 'Sub A: collect data', assignee_id: ids.f, description: 'Field survey' });
    assert.equal(s1.status, 201); assert.equal(s1.data.title, 'Sub A: collect data');
    const s2 = await suresh.post(`/api/subtasks/${task.id}`, { title: 'Sub B: write summary', assignee_id: ids.s });
    assert.equal(s2.status, 201);
    const list = await suresh.get(`/api/subtasks/${task.id}`);
    assert.equal(list.data.length, 2);
    const blocked = await suresh.patch(`/api/tasks/${task.id}`, { status: 'completed' });
    assert.equal(blocked.status, 409); assert.match(blocked.data.error, /sub-task/);
    const done1 = await suresh.post(`/api/subtasks/${s1.data.id}/done`, { comment: 'Completed survey.' });
    assert.equal(done1.status, 200);
    const done2 = await fathima.post(`/api/subtasks/${s2.data.id}/done`, { comment: 'Summary written.' });
    assert.equal(done2.status, 200);
    assert.equal((await suresh.post(`/api/subtasks/${s1.data.id}/done`, { comment: 'Again' })).status, 409);
    const complete = await suresh.patch(`/api/tasks/${task.id}`, { status: 'completed' });
    assert.equal(complete.status, 200);
    const list2 = await suresh.get(`/api/subtasks/${task.id}`);
    const a = list2.data.find((s) => s.id === s1.data.id);
    assert.equal(a.status, 'done');
    assert.equal(a.completed_by, ids.s);
    assert.ok(a.completed_at);
  });
  test('manager verification: pending after employee completion, verify, or return with comment', async () => {
    const t = await mk(mgr, { title: 'Verify me', assignee_ids: [ids.s] });
    let r = await suresh.patch(`/api/tasks/${t.id}`, { status: 'completed' }); assert.equal(r.data.verification_status, 'pending'); assert.equal(r.data.can_verify, false);
    assert.equal((await suresh.post(`/api/tasks/${t.id}/verify`, { action: 'verify' })).status, 403, 'assignee cannot verify own work');
    assert.ok(await app.db.one("SELECT 1 AS ok FROM notifications WHERE kind='task_verify' AND employee_id=$1", [(await app.emp('Anitha')).id]));
    assert.equal((await mgr.post(`/api/tasks/${t.id}/verify`, { action: 'return' })).status, 400, 'return needs a comment');
    r = await mgr.post(`/api/tasks/${t.id}/verify`, { action: 'return', comment: 'Add the attendance sheet' }); assert.equal(r.data.status, 'in_progress'); assert.equal(r.data.verification_status, 'returned');
    await suresh.patch(`/api/tasks/${t.id}`, { status: 'completed' });
    r = await mgr.post(`/api/tasks/${t.id}/verify`, { action: 'verify', comment: 'Good' }); assert.equal(r.data.verification_status, 'verified'); assert.equal(r.data.verifier_name, 'Anitha Kumar');
    const other = await app.as(USERS.divya); assert.equal((await other.post(`/api/tasks/${t.id}/verify`, { action: 'verify' })).status, 404);
  });
  test('a manager completing a team member\'s task verifies it at once', async () => {
    const t = await mk(mgr, { title: 'Manager closes', assignee_ids: [ids.s] });
    assert.equal((await mgr.patch(`/api/tasks/${t.id}`, { status: 'completed' })).data.verification_status, 'verified');
  });
  test('comments and attachments', async () => {
    const t = await mk(suresh, { title: 'Files' });
    const c = await suresh.post(`/api/tasks/${t.id}/comments`, { body: 'Started today' }); assert.equal(c.status, 201);
    assert.equal((await suresh.post(`/api/tasks/${t.id}/comments`, { body: '  ' })).status, 400);
    const fd = new FormData(); fd.append('file', new Blob(['hello pdf'], { type: 'application/pdf' }), 'note.pdf');
    const up = await suresh.call('POST', `/api/files/task/${t.id}`, fd); assert.equal(up.status, 201);
    const dl = await suresh.get(`/api/files/${up.data.id}`); assert.equal(dl.status, 200); assert.equal(dl.data.toString(), 'hello pdf'); assert.equal(dl.headers.get('content-type'), 'application/pdf');
    const bad = new FormData(); bad.append('file', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'virus.exe');
    assert.equal((await suresh.call('POST', `/api/files/task/${t.id}`, bad)).status, 400);
    const big = new FormData(); big.append('file', new Blob([Buffer.alloc(6 * 1024 * 1024)], { type: 'application/pdf' }), 'big.pdf');
    assert.equal((await suresh.call('POST', `/api/files/task/${t.id}`, big)).status, 400, 'over 5 MB');
    assert.equal((await (await app.as(USERS.divya)).get(`/api/files/${up.data.id}`)).status, 404, 'others cannot download');
    const detail = (await suresh.get(`/api/tasks/${t.id}`)).data; assert.equal(detail.comments.length, 1); assert.equal(detail.attachments.length, 1);
    assert.equal((await suresh.del(`/api/files/${up.data.id}`)).status, 200);
  });
  test('recurring tasks create instances once, on the right dates', async () => {
    const t = await mk(mgr, { title: 'Weekly visit log', assignee_ids: [ids.s], recurrence: 'weekly', start_date: '2026-11-09', deadline: '2026-11-11' });
    assert.equal(t.is_template, true);
    const inst = await app.db.query('SELECT start_date, deadline FROM tasks WHERE recur_parent_id = $1 ORDER BY start_date', [t.id]);
    assert.deepEqual(inst.map((i) => i.start_date), ['2026-11-09', '2026-11-16', '2026-11-23'], 'today+14 days horizon = until 26 Nov');
    assert.equal(inst[1].deadline, '2026-11-18', 'same 2-day span');
    assert.equal(await generateRecurring(app.ctx, t.id, '2026-11-12'), 0, 'idempotent');
    assert.equal(await generateRecurring(app.ctx, t.id, '2026-12-01'), 3, 'later horizon (to 15 Dec) adds 30 Nov, 7 Dec and 14 Dec');
    assert.ok(!(await suresh.get('/api/tasks?status=')).data.some((x) => x.id === t.id), 'templates are not in the normal list');
    assert.ok((await mgr.get('/api/tasks/series')).data.some((x) => x.id === t.id));
    const daily = await mk(mgr, { title: 'Daily check', assignee_ids: [ids.s], recurrence: 'daily', start_date: '2026-11-12', deadline: '2026-11-12', recur_until: '2026-11-19' });
    const days = (await app.db.query('SELECT start_date FROM tasks WHERE recur_parent_id=$1 ORDER BY start_date', [daily.id])).map((x) => x.start_date);
    assert.deepEqual(days, ['2026-11-12', '2026-11-13', '2026-11-14', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'], 'Sunday 15 Nov skipped');
    assert.equal((await mgr.post('/api/tasks', { title: 'x', project_id: proj, recurrence: 'weekly' })).status, 400, 'needs a start date');
  });
  test('only managers or the creator can edit all fields or delete', async () => {
    const t = await mk(mgr, { title: 'Manager owned', assignee_ids: [ids.s] });
    assert.equal((await suresh.patch(`/api/tasks/${t.id}`, { title: 'Hacked' })).status, 403);
    assert.equal((await suresh.patch(`/api/tasks/${t.id}`, { deadline: '2027-01-01' })).status, 403);
    assert.equal((await suresh.del(`/api/tasks/${t.id}`)).status, 403);
    assert.equal((await mgr.patch(`/api/tasks/${t.id}`, { title: 'Renamed', priority: 'critical' })).data.title, 'Renamed');
    const hist = (await mgr.get(`/api/tasks/${t.id}`)).data.history; assert.ok(hist.some((h) => h.action === 'updated'));
    assert.equal((await mgr.del(`/api/tasks/${t.id}`)).status, 200);
  });
  test('filters work: assignee, project, status, overdue, priority and search', async () => {
    const all = (await ceo.get('/api/tasks?view=all&status=')).data;
    assert.ok(all.length > 25);
    const over = (await ceo.get('/api/tasks?overdue=1')).data; assert.ok(over.length >= 4 && over.every((t) => t.overdue && t.status !== 'completed'));
    const crit = (await ceo.get('/api/tasks?priority=critical&status=')).data; assert.ok(crit.length && crit.every((t) => t.priority === 'critical'));
    const bySur = (await ceo.get(`/api/tasks?assignee=${ids.s}&status=`)).data; assert.ok(bySur.every((t) => t.assignees.some((a) => a.id === ids.s)));
    const byProj = (await ceo.get(`/api/tasks?project=${proj}&status=blocked,on_hold`)).data; assert.ok(byProj.every((t) => t.project_id === proj && ['blocked', 'on_hold'].includes(t.status)));
    assert.equal((await ceo.get('/api/tasks?q=FCRA&status=')).data.length, 1);
    assert.equal((await ceo.get('/api/tasks?q=T-0001&status=')).data[0].code, 'T-0001');
  });
});

describe('daily reporting', () => {
  let app, suresh, mgr, ceo; before(async () => { app = await startApp(); suresh = await app.as(USERS.suresh); mgr = await app.as(USERS.manager); ceo = await app.as(USERS.ceo); }); after(() => app.close());
  const t = (title) => app.db.one('SELECT id FROM tasks WHERE title LIKE $1', [title + '%']);
  // A report must tick at least one task: the first open task assigned to this person.
  const own = async (name) => [{ task_id: (await app.db.one("SELECT t.id FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id WHERE e.name LIKE $1 AND NOT t.is_template AND t.status <> 'completed' ORDER BY t.id LIMIT 1", [name + '%'])).id }];

  test('morning plan links existing tasks, free text and new tasks; can be updated', async () => {
    const t1 = await t('Enrol 40 new'); const proj = (await app.db.one("SELECT id FROM projects WHERE name LIKE 'Kozhikode%'")).id;
    assert.equal((await suresh.put('/api/daily/plan', { date: app.today, items: [] })).status, 400, 'empty plan');
    const r = await suresh.put('/api/daily/plan', { date: app.today, notes: 'Busy day', items: [{ task_id: t1.id }, { text: 'Call two parents' }], new_tasks: [{ title: 'Fix the projector', project_id: proj }] });
    assert.equal(r.status, 200); assert.equal(r.data.new_task_ids.length, 1);
    const today = (await suresh.get('/api/daily/today')).data; assert.equal(today.plan.items.length, 3); assert.equal(today.plan.notes, 'Busy day');
    assert.equal((await app.db.one('SELECT created_by, status FROM tasks WHERE id=$1', [r.data.new_task_ids[0]])).created_by, (await app.emp('Suresh')).id);
    assert.equal((await suresh.put('/api/daily/plan', { date: app.today, items: [{ text: 'Only this' }] })).status, 200);
    assert.equal((await suresh.get('/api/daily/today')).data.plan.items.length, 1, 'updated, not duplicated');
    assert.equal((await suresh.put('/api/daily/plan', { date: '2026-11-20', items: [{ text: 'x' }] })).status, 400, 'too far ahead');
    assert.equal((await suresh.put('/api/daily/plan', { date: app.today, items: [{ task_id: (await t('Develop bilingual')).id }] })).status, 400, 'cannot link a task you cannot see');
  });
  test('daily/today returns plan items for report pre-fill', async () => {
    const t1 = await t('Enrol 40 new');
    await suresh.put('/api/daily/plan', { date: app.today, items: [{ task_id: t1.id }, { text: 'Call two parents' }] });
    const d = (await suresh.get('/api/daily/today')).data;
    assert.ok(d.plan, 'plan is present');
    assert.equal(d.plan.items.length, 2, 'plan has 2 items');
    assert.ok(d.plan.items.some((i) => i.task_id === t1.id), 'plan includes the task link');
    assert.ok(d.plan.items.some((i) => i.text === 'Call two parents'), 'plan includes the free text');
    assert.equal(d.report, null, 'no report yet');
    assert.ok(d.myTasks.some((t) => t.id === t1.id), 'myTasks includes the task');
  });
  test('evening report: six questions, validation, task links update progress', async () => { 
    const t1 = await t('Enrol 40 new');
    const base = { date: app.today, completed: 'Visited 12 homes', worked_on: 'Enrolment', pending: 'Two forms', pending_reason: 'Parents away', carry_forward: 'Collect forms', support_needed: false };
    assert.equal((await suresh.put('/api/daily/report', { date: app.today })).status, 400, 'nothing written');
    assert.match((await suresh.put('/api/daily/report', { ...base })).data.error, /tick at least one task/i, 'text alone is not enough');
    const withTask = { ...base, tasks: [{ task_id: t1.id }] };
    assert.match((await suresh.put('/api/daily/report', { ...withTask, pending_reason: '' })).data.error, /why/i, 'why pending is required');
    assert.match((await suresh.put('/api/daily/report', { ...withTask, support_needed: true })).data.error, /support/i, 'support details required');
    const r = await suresh.put('/api/daily/report', { ...base, tasks: [{ task_id: t1.id, progress: 85, note: 'More forms in' }] });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.deepEqual(r.data.warnings, []);
    assert.equal((await app.db.one('SELECT progress, status FROM tasks WHERE id=$1', [t1.id])).progress, 85);
    const rep = (await suresh.get('/api/daily/today')).data.report; assert.equal(rep.tasks.length, 1); assert.equal(rep.carry_forward, 'Collect forms');
    assert.equal((await app.db.val('SELECT COUNT(*) FROM audit_log WHERE entity=$1 AND entity_id=$2 AND action=$3', ['task', t1.id, 'updated'])) >= 1, true, 'progress change is in the task history');
  });
  test('a report can add new tasks and a problem with one task does not lose the report', async () => {
    const proj = (await app.db.one('SELECT id FROM projects LIMIT 1')).id;
    const nikhil = await app.as(USERS.nikhil);
    const t = await nikhil.post('/api/tasks', { title: 'Regular task', project_id: proj });
    assert.equal(t.status, 201);
    const r = await nikhil.put('/api/daily/report', { date: app.today, completed: 'Edited video', tasks: [{ task_id: t.data.id, progress: 100 }], new_tasks: [{ title: 'Design poster', project_id: proj }] });
    assert.equal(r.status, 200);
    assert.equal(r.data.new_task_ids.length, 1);
    assert.ok((await nikhil.get('/api/daily/today')).data.report);
  });
  test('support request alerts the managers as a critical notification', async () => {
    const fathima = await app.as(USERS.fathima);
    const sent = await fathima.put('/api/daily/report', { date: app.today, worked_on: 'Home visits', support_needed: true, support_details: 'Need a vehicle pass for the hamlet road', tasks: await own('Fathima') });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    const n = await app.db.one("SELECT * FROM notifications WHERE kind='support_needed' AND employee_id=$1", [(await app.emp('Anitha')).id]); assert.ok(n); assert.equal(n.critical, true); assert.match(n.body, /vehicle pass/);
    const poll = (await mgr.get('/api/poll?since=0')).data; assert.ok(poll.critical.some((c) => /Fathima/.test(c.title)), 'the app polls critical alerts to ring');
    assert.equal((await mgr.get('/api/poll?since=' + poll.critical.at(-1).id)).data.critical.length, 0, 'not repeated');
  });
  test('late reports are limited to the allowed number of days', async () => {
    const tasks = await own('Suresh');
    const y = await suresh.put('/api/daily/report', { date: '2026-11-11', completed: 'Yesterday', tasks });
    assert.equal(y.status, 200, JSON.stringify(y.data));
    assert.match((await suresh.put('/api/daily/report', { date: '2026-11-01', completed: 'Too old', tasks })).data.error, /days|late|old/i);
    assert.match((await suresh.put('/api/daily/report', { date: '2026-11-13', completed: 'Future', tasks })).data.error, /future|advance|today/i);
  });
  test('compliance shows who has and has not submitted', async () => {
    const c = (await mgr.get(`/api/daily/compliance?date=${app.today}`)).data; const by = Object.fromEntries(c.rows.map((r) => [r.name, r.status]));
    assert.equal(by['Suresh Babu'], 'submitted'); assert.equal(by['Fathima Rasheed'], 'submitted'); assert.equal(by['Joseph Mathew'], 'missing');
    const org = (await ceo.get(`/api/daily/compliance?date=${app.today}`)).data; assert.equal(org.rows.find((r) => r.name === 'Arjun Das').status, 'leave', 'on approved leave today');
    const sun = (await ceo.get('/api/daily/compliance?date=2026-11-15')).data; assert.equal(sun.offDay, 'Weekly off'); assert.ok(sun.rows.every((r) => r.status === 'off'));
    const reports = (await mgr.get(`/api/daily/reports?from=${app.today}&to=${app.today}`)).data; assert.ok(reports.some((r) => r.employee_name === 'Suresh Babu' && r.tasks.length === 1));
    assert.ok((await mgr.get('/api/daily/reports?support=1')).data.every((r) => r.support_needed));
  });
});

describe('meetings and stories', () => {
  let app, ceo, mgr, suresh, arjun, proj; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); mgr = await app.as(USERS.manager); suresh = await app.as(USERS.suresh); arjun = await app.as(USERS.arjun); proj = (await app.db.one("SELECT id FROM projects WHERE name LIKE 'Wayanad%'")).id; }); after(() => app.close());

  test('a meeting records agenda, minutes, decisions, participants and action points', async () => {
    const f = (await app.emp('Fathima')).id; const s = (await app.emp('Suresh')).id;
    const r = await mgr.post('/api/meetings', { title: 'Oorukoottam visit', meeting_date: '2026-11-11', kind: 'community', project_id: proj, agenda: 'Dropouts', minutes: 'Elders agreed to help', decisions: 'Monthly meeting', external_participants: '8 elders', participant_ids: [f, s], actions: [{ description: 'Share list of dropouts', responsible_id: f, deadline: '2026-11-18' }, { description: 'Book hall', responsible_id: s, deadline: '2026-11-20' }] });
    assert.equal(r.status, 201);
    const m = (await mgr.get(`/api/meetings/${r.data.id}`)).data;
    assert.equal(m.participants.length, 3, 'creator is included'); assert.equal(m.actions.length, 2); assert.equal(m.decisions, 'Monthly meeting'); assert.equal(m.external_participants, '8 elders');
    assert.ok(await app.db.one("SELECT 1 AS ok FROM notifications WHERE kind='meeting' AND employee_id=$1", [f]));
    assert.equal((await mgr.post('/api/meetings', { title: '', meeting_date: '2026-11-11' })).status, 400);
  });
  test('an action point converts into a task with the same owner and deadline, and stays linked', async () => {
    const id = (await app.db.one("SELECT id FROM meetings WHERE title = 'Oorukoottam visit'")).id; const a = (await mgr.get(`/api/meetings/${id}`)).data.actions[0];
    assert.equal((await suresh.post(`/api/meetings/${id}/actions/${a.id}/convert`, {})).status, 403, 'a participant who is not the organiser cannot convert');
    const r = await mgr.post(`/api/meetings/${id}/actions/${a.id}/convert`, {}); assert.equal(r.status, 201);
    const task = await app.db.one('SELECT * FROM tasks WHERE id=$1', [r.data.task_id]); assert.equal(task.deadline, '2026-11-18'); assert.equal(task.project_id, proj); assert.equal(task.meeting_action_id, a.id);
    assert.equal((await app.db.one('SELECT employee_id FROM task_assignees WHERE task_id=$1', [task.id])).employee_id, a.responsible_id);
    assert.equal((await mgr.post(`/api/meetings/${id}/actions/${a.id}/convert`, {})).status, 409, 'only once');
    const fath = await app.as(USERS.fathima);
    assert.equal((await mgr.get(`/api/meetings/${id}`)).data.actions[0].status, 'open');
    await fath.patch(`/api/tasks/${task.id}`, { status: 'completed' });
    assert.equal((await mgr.get(`/api/meetings/${id}`)).data.actions[0].status, 'done', 'action status follows the task');
    const rep = (await mgr.get('/api/reports/meeting_actions?employee=' + a.responsible_id)).data; assert.ok(rep.rows.some((x) => x.action === 'Share list of dropouts' && x.status === 'done' && x.task === task.code));
  });
  test('meetings are visible to participants only (plus managers over them)', async () => {
    const id = (await app.db.one("SELECT id FROM meetings WHERE title = 'Oorukoottam visit'")).id;
    assert.equal((await arjun.get(`/api/meetings/${id}`)).status, 404, 'Arjun is not a participant');
    assert.equal((await suresh.get(`/api/meetings/${id}`)).status, 200);
    assert.equal((await ceo.get(`/api/meetings/${id}`)).status, 200);
    assert.ok(!(await arjun.get('/api/meetings')).data.some((m) => m.id === id));
    const upload = new FormData(); upload.append('file', new Blob(['x'], { type: 'text/plain' }), 'a.txt'); assert.equal((await arjun.call('POST', `/api/files/meeting/${id}`, upload)).status, 403);
  });
  test('action point owners can update their own status; others cannot', async () => {
    const id = (await app.db.one("SELECT id FROM meetings WHERE title = 'Oorukoottam visit'")).id; const a = (await mgr.get(`/api/meetings/${id}`)).data.actions.find((x) => !x.task_id);
    assert.equal((await suresh.patch(`/api/meetings/${id}/actions/${a.id}`, { status: 'done' })).status, 200);
    assert.equal((await suresh.patch(`/api/meetings/${id}/actions/${a.id}`, { description: 'Changed' })).status, 403);
    assert.equal((await mgr.get(`/api/meetings/${id}`)).data.actions.find((x) => x.id === a.id).status, 'done');
  });
  test('stories: full record, consent, photos, visibility and report privacy', async () => {
    const r = await suresh.post('/api/stories', { story_date: '2026-11-11', project_id: proj, person_type: 'parent', person_name: 'Mrs Latha', place: 'Kalpetta', title: 'Evening class', story: 'She asked for…', quote: 'Thank you', outcome: 'Class started', follow_up: 'Visit', consent: true });
    assert.equal(r.status, 201);
    const n = await suresh.post('/api/stories', { story_date: '2026-11-11', person_type: 'beneficiary', person_name: 'Child Name', title: 'Back to school', story: 'text' }); assert.equal(n.status, 201);
    assert.equal((await suresh.post('/api/stories', { story_date: '2026-11-11', person_type: 'alien', title: 't', story: 's' })).status, 400);
    const fd = new FormData(); fd.append('file', new Blob([Buffer.from('89504e47', 'hex')], { type: 'image/png' }), 'photo.png'); assert.equal((await suresh.call('POST', `/api/files/story/${r.data.id}`, fd)).status, 201);
    const s = (await suresh.get(`/api/stories/${r.data.id}`)).data; assert.equal(s.attachments.length, 1); assert.equal(s.can_edit, true);
    assert.equal((await arjun.get(`/api/stories/${r.data.id}`)).status, 404); assert.equal((await mgr.get(`/api/stories/${r.data.id}`)).status, 200);
    assert.equal((await arjun.patch(`/api/stories/${r.data.id}`, { title: 'x' })).status, 403 || 404);
    const rep = (await ceo.get('/api/reports/stories')).data.rows; assert.equal(rep.find((x) => x.title === 'Evening class').person, 'Mrs Latha'); assert.match(rep.find((x) => x.title === 'Back to school').person, /consent not recorded/, 'name hidden without consent');
    assert.ok((await ceo.get(`/api/stories?project=${proj}`)).data.some((x) => x.id === r.data.id)); assert.ok((await ceo.get('/api/stories?q=evening')).data.length >= 1);
  });
});
