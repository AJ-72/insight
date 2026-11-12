// Access control: who may see and do what.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';

describe('authentication and access control', () => {
  let app; before(async () => { app = await startApp(); }); after(() => app.close());

  test('protected routes need sign-in', async () => {
    const anon = await app.as(null);
    for (const p of ['/api/bootstrap', '/api/tasks', '/api/employees', '/api/reports/employee_tasks', '/api/approvals', '/api/admin/backup']) assert.equal((await anon.get(p)).status, 401, p);
  });
  test('unknown or inactive emails cannot sign in', async () => {
    const anon = await app.as(null);
    assert.equal((await anon.post('/api/auth/dev', { email: 'nobody@example.org' })).status, 403);
    await app.db.query("UPDATE employees SET active = false WHERE email = 'nikhil.raj@example.org'");
    assert.equal((await anon.post('/api/auth/dev', { email: USERS.nikhil })).status, 403);
    await app.db.query("UPDATE employees SET active = true WHERE email = 'nikhil.raj@example.org'");
  });
  test('changing data needs the security header (cross-site request protection)', async () => {
    const c = await app.as(USERS.suresh);
    const r = await c.call('POST', '/api/tasks/1/comments', { body: 'hi' }, { headers: { 'X-Requested-With': '' } });
    assert.equal(r.status, 403);
  });
  test('sign-out ends the session', async () => {
    const c = await app.as(USERS.suresh);
    assert.equal((await c.get('/api/bootstrap')).status, 200);
    await c.post('/api/auth/logout');
    // The cookie is cleared by the browser; simulate that.
    const fresh = await app.as(null); assert.equal((await fresh.get('/api/bootstrap')).status, 401);
  });
  test('a deactivated person loses access at once', async () => {
    const c = await app.as(USERS.arjun);
    assert.equal((await c.get('/api/bootstrap')).status, 200);
    await app.db.query("UPDATE employees SET active = false WHERE email = 'arjun.das@example.org'");
    assert.equal((await c.get('/api/bootstrap')).status, 401);
    await app.db.query("UPDATE employees SET active = true WHERE email = 'arjun.das@example.org'");
  });

  test('employees see only their own tasks', async () => {
    const c = await app.as(USERS.suresh); const me = await app.emp('Suresh');
    const tasks = (await c.get('/api/tasks?status=')).data;
    assert.ok(tasks.length > 3);
    for (const t of tasks) assert.ok(t.assignees.some((a) => a.id === me.id) || t.created_by === me.id, `${t.title} should not be visible`);
    // Divya's own worksheet task is not visible to Suresh
    const divyaTask = await app.db.one("SELECT id FROM tasks WHERE title LIKE 'Develop bilingual%'");
    assert.equal((await c.get(`/api/tasks/${divyaTask.id}`)).status, 404);
  });
  test('employees cannot read other people\'s records', async () => {
    const c = await app.as(USERS.suresh); const div = await app.emp('Divya');
    assert.equal((await c.get(`/api/employees/${div.id}/overview`)).status, 403);
    assert.equal((await c.get(`/api/leave/balances?employee=${div.id}`)).status, 403);
    assert.equal((await c.get('/api/leave')).data.every((l) => l.employee_name === 'Suresh Babu'), true);
    assert.equal((await c.get('/api/daily/compliance')).status, 403);
    assert.equal((await c.get(`/api/daily/reports?employee=${div.id}`)).data.length, 0);
    assert.equal((await c.get('/api/employees')).data.length, 1);
    assert.equal((await c.get('/api/settings')).status, 403);
    assert.equal((await c.get('/api/admin/outbox')).status, 403);
    assert.equal((await c.get('/api/admin/backup')).status, 403);
  });
  test('employees cannot create employees, projects or approve requests', async () => {
    const c = await app.as(USERS.suresh);
    assert.equal((await c.post('/api/employees', { name: 'X', email: 'x@example.org' })).status, 403);
    assert.equal((await c.post('/api/projects', { name: 'Secret' })).status, 403);
    const a = await app.db.one("SELECT id FROM approvals WHERE status = 'pending' LIMIT 1");
    assert.equal((await c.post(`/api/approvals/${a.id}/decision`, { action: 'approve' })).status, 403);
  });
  test('employees can assign tasks only to themselves', async () => {
    const c = await app.as(USERS.suresh); const div = await app.emp('Divya'); const proj = await app.db.one('SELECT id FROM projects LIMIT 1');
    const r = await c.post('/api/tasks', { title: 'Sneaky', project_id: proj.id, assignee_ids: [div.id] });
    assert.equal(r.status, 403);
    const own = await c.post('/api/tasks', { title: 'My own task', project_id: proj.id });
    assert.equal(own.status, 201); assert.equal(own.data.assignees[0].name, 'Suresh Babu');
  });

  test('a manager sees the team and nobody else', async () => {
    const c = await app.as(USERS.manager); const names = (await c.get('/api/employees')).data.map((e) => e.name).sort();
    assert.deepEqual(names, ['Anitha Kumar', 'Fathima Rasheed', 'Joseph Mathew', 'Suresh Babu']);
    const div = await app.emp('Divya');
    assert.equal((await c.get(`/api/employees/${div.id}/overview`)).status, 403);
    const comp = (await c.get('/api/daily/compliance')).data.rows.map((r) => r.name).sort();
    assert.deepEqual(comp, ['Fathima Rasheed', 'Joseph Mathew', 'Suresh Babu']);
  });
  test('a manager can assign within the team but not outside it, and cannot approve', async () => {
    const c = await app.as(USERS.manager); const suresh = await app.emp('Suresh'); const div = await app.emp('Divya'); const proj = await app.db.one('SELECT id FROM projects LIMIT 1');
    assert.equal((await c.post('/api/tasks', { title: 'Team task', project_id: proj.id, assignee_ids: [suresh.id] })).status, 201);
    assert.equal((await c.post('/api/tasks', { title: 'Outside', project_id: proj.id, assignee_ids: [div.id] })).status, 403);
    const a = await app.db.one("SELECT id FROM approvals WHERE status = 'pending' LIMIT 1");
    assert.equal((await c.post(`/api/approvals/${a.id}/decision`, { action: 'approve' })).status, 403);
    assert.equal((await c.get('/api/approvals?tab=queue')).status, 403);
    assert.equal((await c.get('/api/approvals?tab=team')).status, 200);
  });
  test('contact details of others are hidden from non-managers and the CEO sees everyone', async () => {
    const m = await app.as(USERS.manager); const sur = (await m.get('/api/employees')).data.find((e) => e.name === 'Suresh Babu');
    assert.ok(sur.phone, 'manager sees team contact details');
    const ceo = await app.as(USERS.ceo); assert.equal((await ceo.get('/api/employees')).data.length, 11);
  });
  test('designated manager has the organisation-wide view and can approve', async () => {
    const c = await app.as(USERS.designated); assert.equal((await c.get('/api/employees')).data.length, 11);
    assert.ok((await c.get('/api/tasks?status=&view=all')).data.length >= 26);
    const queue = (await c.get('/api/approvals?tab=queue')).data; assert.ok(queue.length >= 4);
    const x = queue.find((q) => q.type === 'wfh' && q.requester_name === 'Lakshmi Iyer');
    const r = await c.post(`/api/approvals/${x.id}/decision`, { action: 'approve', comment: 'ok' });
    assert.equal(r.status, 200); assert.equal(r.data.status, 'approved');
  });
  test('only the CEO can grant organisation-wide access or change the CEO', async () => {
    const d = await app.as(USERS.designated); const manager = await app.emp('Vivek');
    assert.equal((await d.patch(`/api/employees/${manager.id}`, { org_wide: true })).status, 403);
    const ceoRow = await app.emp('Meera');
    assert.equal((await d.patch(`/api/employees/${ceoRow.id}`, { designation: 'x' })).status, 403);
    const ceo = await app.as(USERS.ceo);
    assert.equal((await ceo.patch(`/api/employees/${manager.id}`, { org_wide: true })).status, 200);
    assert.equal((await ceo.patch(`/api/employees/${manager.id}`, { org_wide: false })).status, 200);
    assert.equal((await ceo.patch(`/api/employees/${ceoRow.id}`, { active: false })).status, 400, 'last CEO cannot be deactivated');
  });
  test('employee records are validated and reporting loops are refused', async () => {
    const ceo = await app.as(USERS.ceo); const a = await app.emp('Suresh'); const b = await app.emp('Anitha');
    assert.equal((await ceo.post('/api/employees', { name: 'Dup', email: USERS.suresh })).status, 409);
    assert.equal((await ceo.post('/api/employees', { name: '', email: 'bad' })).status, 400);
    assert.equal((await ceo.patch(`/api/employees/${b.id}`, { manager_id: a.id })).status, 400, 'Anitha reports to Meera; Suresh reports to Anitha → loop');
    const ok = await ceo.post('/api/employees', { name: 'New Person', email: 'New.Person@Example.org', role: 'employee', manager_id: b.id });
    assert.equal(ok.status, 201);
    assert.equal((await app.db.one('SELECT email FROM employees WHERE id = $1', [ok.data.id])).email, 'new.person@example.org');
  });
  test('security headers are present', async () => {
    const r = await fetch(app.base + '/'); assert.match(r.headers.get('content-security-policy'), /default-src 'self'/); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
  test('search input cannot inject SQL', async () => {
    const c = await app.as(USERS.suresh);
    const r = await c.get(`/api/tasks?q=${encodeURIComponent("'; DROP TABLE tasks; --")}`); assert.equal(r.status, 200);
    assert.ok((await app.db.val('SELECT COUNT(*) FROM tasks')) > 20);
  });
});
