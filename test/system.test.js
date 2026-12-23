// Data rules in the database, error handling, first-time setup and production safety.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';
import { loadConfig } from '../server/config.js';
import { createDb } from '../server/db/index.js';
import { ensureCeo, ensureAdmin } from '../server/db/init.js';

describe('database rules (a second line of defence behind the API)', () => {
  let app; before(async () => { app = await startApp(); }); after(() => app.close());
  const bad = (sql, params = []) => assert.rejects(() => app.db.query(sql, params));
  test('invalid values are rejected by the database itself', async () => {
    const proj = (await app.db.one('SELECT id FROM projects LIMIT 1')).id;
    await bad("INSERT INTO tasks(title, project_id, status) VALUES ('x', $1, 'finished')", [proj]);
    await bad("INSERT INTO tasks(title, project_id, priority) VALUES ('x', $1, 'urgent')", [proj]);
    await bad("INSERT INTO tasks(title, project_id, progress) VALUES ('x', $1, 140)", [proj]);
    await bad("INSERT INTO tasks(title, project_id, start_date, deadline) VALUES ('x', $1, '2026-12-10', '2026-12-01')", [proj]);
    await bad("INSERT INTO leave_requests(employee_id, leave_type_id, start_date, end_date, days, reason) VALUES (1, 1, '2026-12-10', '2026-12-01', 1, 'x')");
    await bad("INSERT INTO leave_requests(employee_id, leave_type_id, start_date, end_date, days, reason) VALUES (1, 1, '2026-12-01', '2026-12-01', 0, 'x')");
    await bad("INSERT INTO employees(name, email, role) VALUES ('x', 'a@b.org', 'superuser')");
    await bad("INSERT INTO employees(name, email) VALUES ('dup', 'suresh.babu@example.org')");
    await bad("INSERT INTO subtask_comments(subtask_id, employee_id, body) VALUES (1, 2, 'test')", /employees/i);
    await bad("INSERT INTO weekend_work(employee_id, work_date, project_id, planned_hours, planned_work) VALUES (1, '2026-12-06', $1, 30, 'x')", [proj]);
    await bad("INSERT INTO task_assignees(task_id, employee_id) VALUES (1, 99999)");
    await bad("INSERT INTO approvals(type, requester_id, title) VALUES ('gift', 1, 'x')");
  });
  test('the task code is generated and unique', async () => {
    const codes = (await app.db.query('SELECT code FROM tasks')).map((r) => r.code); assert.equal(new Set(codes).size, codes.length); assert.ok(codes.every((c) => /^T-\d{4}$/.test(c)));
  });
  test('deleting a task removes its links but keeps reports', async () => {
    const t = await app.db.one("SELECT t.id FROM tasks t JOIN daily_report_tasks rt ON rt.task_id = t.id LIMIT 1"); const reports = await app.db.val('SELECT COUNT(*) FROM daily_reports');
    await app.db.query('DELETE FROM tasks WHERE id = $1', [t.id]); assert.equal(await app.db.val('SELECT COUNT(*) FROM daily_reports'), reports); assert.equal(await app.db.val('SELECT COUNT(*) FROM task_assignees WHERE task_id = $1', [t.id]), 0);
  });
});

describe('error handling', () => {
  let app, c; before(async () => { app = await startApp(); c = await app.as(USERS.ceo); }); after(() => app.close());
  test('clear messages for bad input', async () => {
    assert.equal((await c.get('/api/tasks/abc')).status, 400); assert.equal((await c.get('/api/tasks/99999')).status, 404); assert.equal((await c.get('/api/nothing')).status, 404);
    const r = await c.post('/api/tasks', { title: 'x' }); assert.equal(r.status, 400); assert.match(r.data.error, /Project/i);
    const raw = await fetch(app.base + '/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'insight', Cookie: '' }, body: '{bad json' }); assert.ok([400, 401].includes(raw.status));
    const big = await c.call('POST', '/api/tasks', { title: 'x'.repeat(2_000_000), project_id: 1 }); assert.equal(big.status, 413);
    assert.equal((await c.post('/api/leave', {})).status, 400); assert.equal((await c.get('/api/leave/calc?start=x&end=y')).status, 400); assert.equal((await c.get('/api/tasks?project=abc')).status, 400); assert.equal((await c.get('/api/reports/pending_overdue?from=31-12-2026')).status, 400);
  });
  test('server errors never leak internals', async () => {
    const r = await c.get('/api/reports/employee_tasks?employee=' + encodeURIComponent("1 OR 1=1")); assert.ok(r.status < 500, 'no crash'); if (r.status >= 400) assert.ok(!/select|syntax|stack/i.test(JSON.stringify(r.data)));
  });
  test('stored text is returned as plain data (the screens escape it)', async () => {
    const proj = (await app.db.one('SELECT id FROM projects LIMIT 1')).id; const x = '<img src=x onerror=alert(1)>';
    const t = await c.post('/api/tasks', { title: x, project_id: proj, description: '<script>alert(1)</script>' }); assert.equal(t.status, 201); assert.equal(t.data.title, x);
    assert.match((await c.get(`/api/tasks/${t.data.id}`)).headers.get('content-type'), /application\/json/);
  });
});

describe('first-time setup and production safety', () => {
  test('an empty database gets the baseline data and the CEO account from CEO_EMAIL', async () => {
    const db = await createDb({ dataDir: ':memory:' });
    assert.equal(await ensureCeo(db, { ceoEmail: '' }), false); assert.ok(await db.val('SELECT COUNT(*) FROM leave_types') >= 5);
    assert.equal(await ensureCeo(db, { ceoEmail: 'boss@insight.org' }), true); assert.equal(await ensureCeo(db, { ceoEmail: 'boss@insight.org' }), false, 'only once');
    const e = await db.one('SELECT role, email, daily_reports FROM employees'); assert.deepEqual({ ...e }, { role: 'ceo', email: 'boss@insight.org', daily_reports: false });
    const types = await db.query('SELECT name, annual_quota FROM leave_types ORDER BY id'); assert.deepEqual(types.map((t) => `${t.name}:${t.annual_quota}`), ['Casual Leave:12', 'Sick Leave:12', 'Earned Leave:15', 'Comp-off:0', 'Unpaid Leave:0']);
    assert.ok(await db.one("SELECT 1 AS ok FROM projects WHERE name = 'General / Administration'")); await db.close();
  });
  test('the admin email always gets an active admin account', async () => {
    const db = await createDb({ dataDir: ':memory:' });
    await ensureCeo(db, { ceoEmail: 'boss@insight.org' });
    assert.equal(await ensureAdmin(db, { adminEmail: '' }), false);
    assert.equal(await ensureAdmin(db, { adminEmail: 'Admin@Insight.org' }), true); assert.equal(await ensureAdmin(db, { adminEmail: 'admin@insight.org' }), false, 'only once');
    assert.equal((await db.one("SELECT role FROM employees WHERE email = 'admin@insight.org'")).role, 'admin');
    await db.query("UPDATE employees SET role='employee', active=false WHERE email='admin@insight.org'");
    assert.equal(await ensureAdmin(db, { adminEmail: 'admin@insight.org' }), true);
    const e = await db.one("SELECT role, active FROM employees WHERE email = 'admin@insight.org'"); assert.deepEqual({ ...e }, { role: 'admin', active: true });
    assert.equal(await ensureAdmin(db, { adminEmail: 'boss@insight.org' }), false, 'the CEO keeps the CEO role'); await db.close();
  });
  test('production refuses unsafe configuration', () => {
    const base = { production: true, sessionSecret: 'x'.repeat(40), databaseUrl: 'postgres://u:p@h/db', devLogin: false };
    assert.throws(() => loadConfig({ ...base, devLogin: true }), /DEV_LOGIN/); assert.throws(() => loadConfig({ ...base, sessionSecret: 'short' }), /SESSION_SECRET/); assert.throws(() => loadConfig({ ...base, databaseUrl: '' }), /DATABASE_URL/);
    assert.doesNotThrow(() => loadConfig(base));
  });
  test('demo sign-in does not exist when it is switched off', async () => {
    const a = await startApp({ overrides: { devLogin: false } }); const anon = await a.as(null);
    assert.equal((await anon.post('/api/auth/dev', { email: USERS.ceo })).status, 404); const cfg = (await anon.get('/api/auth/config')).data; assert.equal(cfg.devLogin, false); assert.equal(cfg.devUsers, undefined);
    assert.equal((await anon.post('/api/auth/google', { credential: 'x'.repeat(30) })).status, 400, 'Google sign-in is not configured here'); await a.close();
  });
  test('seed refuses to run on a database that already has people', async () => {
    const { seedDemo } = await import('../server/db/seed.js'); const a = await startApp(); await assert.rejects(() => seedDemo(a.db, a.today), /already has employees/); await a.close();
  });
  test('the app files are served and the single-page app falls back to index', async () => {
    const a = await startApp({ seed: false }); for (const p of ['/', '/css/app.css', '/js/main.js', '/sw.js', '/manifest.webmanifest', '/icons/icon-192.png', '/tasks/12']) assert.equal((await fetch(a.base + p)).status, 200, p);
    assert.equal((await fetch(a.base + '/api/health')).status, 200); await a.close();
  });
});

describe('Google sign-in popup', () => {
  test('the page allows the Google sign-in popup to report back', async () => {
    const app = await startApp({ seed: false });
    try {
      const res = await fetch(app.base + '/');
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    } finally { await app.close(); }
  });
});
