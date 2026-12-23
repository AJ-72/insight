// Reports and dashboards must equal independent counts from the saved records. Exports must match the screen.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { startApp, USERS } from './helpers.js';
import { restoreBackup } from '../server/db/restore.js';
import { createDb } from '../server/db/index.js';

describe('reports are calculated from saved records', () => {
  let app, ceo, mgr, suresh; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); mgr = await app.as(USERS.manager); suresh = await app.as(USERS.suresh); }); after(() => app.close());
  const rep = async (c, key, q = '') => (await c.get(`/api/reports/${key}${q}`)).data;

  test('employee-wise task completion equals counts taken straight from the database', async () => {
    const r = await rep(ceo, 'employee_tasks');
    for (const row of r.rows) {
      const e = await app.db.one('SELECT id FROM employees WHERE name = $1', [row.employee]);
      const total = await app.db.val('SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE ta.employee_id = $1 AND NOT t.is_template', [e.id]);
      const done = await app.db.val("SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status = 'completed'", [e.id]);
      const late = await app.db.val("SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status <> 'completed' AND t.deadline < $2", [e.id, app.today]);
      assert.equal(row.total, total, `${row.employee} total`); assert.equal(row.completed, done, `${row.employee} completed`); assert.equal(row.overdue, late, `${row.employee} overdue`);
      assert.equal(row.completion_rate, Math.round((done / total) * 100));
    }
    assert.equal(r.rows.length, 9, 'everyone with tasks');
  });
  test('project progress equals the average of its tasks', async () => {
    const r = await rep(ceo, 'project_progress');
    for (const row of r.rows.filter((x) => x.tasks > 0)) {
      const p = await app.db.one('SELECT id FROM projects WHERE name = $1', [row.project]);
      const t = await app.db.query('SELECT progress, status, deadline FROM tasks WHERE project_id = $1 AND NOT is_template', [p.id]);
      assert.equal(row.tasks, t.length); assert.equal(row.completed, t.filter((x) => x.status === 'completed').length);
      assert.equal(row.progress, Math.round(t.reduce((s, x) => s + x.progress, 0) / t.length), `${row.project} progress`);
      assert.equal(row.overdue, t.filter((x) => x.status !== 'completed' && x.deadline < app.today).length);
    }
  });
  test('project and employee views agree with each other (one set of records)', async () => {
    const koz = await app.db.one("SELECT id FROM projects WHERE name LIKE 'Kozhikode%'"); const sur = await app.emp('Suresh');
    const proj = (await ceo.get(`/api/projects/${koz.id}`)).data; const contrib = proj.contributors.find((c) => c.id === sur.id);
    const overview = (await ceo.get(`/api/employees/${sur.id}/overview`)).data.projects.find((p) => p.id === koz.id);
    const matrix = (await rep(ceo, 'project_employee', `?project=${koz.id}&employee=${sur.id}`)).rows[0];
    for (const x of [overview, matrix]) { assert.equal(x.tasks, contrib.tasks); assert.equal(x.completed, contrib.completed); assert.equal(x.overdue, contrib.overdue); assert.equal(x.progress, contrib.progress); }
    const tasksTotal = (await rep(ceo, 'project_employee')).rows.reduce((s, r) => s + r.tasks, 0);
    assert.equal(tasksTotal, await app.db.val('SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE NOT t.is_template'), 'every assignment appears once');
    const listed = (await ceo.get('/api/projects')).data.find((p) => p.id === koz.id); assert.equal(listed.tasks, proj.stats.tasks); assert.equal(listed.progress, proj.stats.progress);
  });
  test('daily reporting compliance equals a calculation from reports, leave and the calendar', async () => {
    const r = await rep(ceo, 'daily_compliance', '?period=month'); assert.equal(r.range.from, '2026-11-01'); assert.equal(r.range.to, app.today);
    const holidays = new Set((await app.db.query('SELECT date FROM holidays')).map((h) => h.date));
    const days = []; for (let d = new Date('2026-11-01T00:00:00Z'); d.toISOString().slice(0, 10) <= app.today; d.setUTCDate(d.getUTCDate() + 1)) { const s = d.toISOString().slice(0, 10); if (d.getUTCDay() !== 0 && !holidays.has(s)) days.push(s); }
    for (const row of r.rows) {
      const e = await app.db.one('SELECT id FROM employees WHERE name = $1', [row.employee]);
      const leave = await app.db.query("SELECT start_date, end_date FROM leave_requests WHERE employee_id=$1 AND status='approved' AND half_day='none'", [e.id]);
      const expected = days.filter((d) => !leave.some((l) => d >= l.start_date && d <= l.end_date));
      const reports = new Set((await app.db.query('SELECT report_date FROM daily_reports WHERE employee_id=$1', [e.id])).map((x) => x.report_date));
      const sub = expected.filter((d) => reports.has(d)).length;
      assert.equal(row.expected, expected.length, `${row.employee} expected`); assert.equal(row.reports, sub, `${row.employee} submitted`); assert.equal(row.missing, expected.length - sub); assert.equal(row.compliance, Math.round((sub / expected.length) * 100));
    }
    assert.ok(!r.rows.some((x) => /Meera/.test(x.employee)), 'CEO does not report daily');
    const one = await rep(ceo, 'daily_compliance', `?period=day&date=${app.today}`); assert.ok(one.rows.every((x) => x.expected <= 1));
  });
  test('leave and attendance summary: working days, leave by type, WFH and weekend work', async () => {
    const r = await rep(ceo, 'leave_attendance', '?period=month'); const by = Object.fromEntries(r.rows.map((x) => [x.employee, x]));
    const sick = r.columns.find((c) => c.label === 'Sick Leave').key; const casual = r.columns.find((c) => c.label === 'Casual Leave').key;
    assert.equal(by['Suresh Babu'].working_days, 25, 'Nov 2026: 30 days minus 5 Sundays'); assert.equal(by['Suresh Babu'][sick], 1); assert.equal(by['Suresh Babu'].present, 24); assert.equal(by['Suresh Babu'].weekend_days, 2);
    assert.equal(by['Arjun Das'][casual], 1); assert.equal(by['Divya Nambiar'].leave_total, 3, 'earned leave Mon–Wed next week');
    assert.equal(by['Joseph Mathew'].wfh_days, 1); assert.equal(by['Joseph Mathew'].leave_total, 0, 'rejected leave is not counted'); assert.equal(by['Fathima Rasheed'].leave_total, 0, 'pending leave is not counted');
    const wk = await rep(ceo, 'leave_attendance', '?period=week&date=2026-11-12'); assert.equal(wk.range.from, '2026-11-09'); assert.equal(wk.rows[0].working_days, 6);
    const h = await rep(ceo, 'leave_history'); assert.equal(h.rows.length, await app.db.val('SELECT COUNT(*) FROM leave_requests')); assert.ok(h.rows.some((x) => x.status === 'rejected' && /Camp register/.test(x.decision_comment)));
  });
  test('WFH, weekend, meeting action and approval reports count the saved records', async () => {
    const w = await rep(ceo, 'wfh_weekend'); assert.equal(w.rows.length, (await app.db.val('SELECT COUNT(*) FROM wfh_requests')) + (await app.db.val('SELECT COUNT(*) FROM weekend_work')));
    assert.ok(w.rows.some((x) => x.kind === 'Weekend work' && x.actual && /Enrolled 9 children/.test(x.actual)));
    const m = await rep(ceo, 'meeting_actions'); assert.equal(m.rows.length, await app.db.val('SELECT COUNT(*) FROM meeting_actions')); assert.equal(m.rows.filter((x) => x.status === 'done').length, 1);
    assert.ok(m.rows.some((x) => x.action.startsWith('Follow up with the donor') && x.task !== 'No' && x.status === 'in_progress'), 'converted action follows its task');
    const a = await rep(ceo, 'approvals'); assert.equal(a.rows.length, await app.db.val('SELECT COUNT(*) FROM approvals')); const pending = a.rows.filter((x) => x.status === 'pending').length; assert.equal(pending, await app.db.val("SELECT COUNT(*) FROM approvals WHERE status='pending'"));
    const done = a.rows.find((x) => x.status === 'approved' && x.approver); assert.ok(done.decided_on);
  });
  test('filters: employee, project, status and date', async () => {
    const sur = await app.emp('Suresh'); const koz = await app.db.one("SELECT id FROM projects WHERE name LIKE 'Kozhikode%'");
    const e = await rep(ceo, 'pending_overdue', `?employee=${sur.id}`); assert.ok(e.rows.length > 0 && e.rows.every((x) => x.assignees.includes('Suresh Babu')));
    const p = await rep(ceo, 'pending_overdue', `?project=${koz.id}`); assert.ok(p.rows.every((x) => x.project === 'Kozhikode Learning Centres'));
    const s = await rep(ceo, 'pending_overdue', '?status=blocked'); assert.ok(s.rows.length >= 1 && s.rows.every((x) => x.status === 'blocked'));
    const d = await rep(ceo, 'pending_overdue', '?from=2026-11-12&to=2026-11-19'); assert.ok(d.rows.every((x) => x.deadline >= '2026-11-12' && x.deadline <= '2026-11-19'));
    const all = await rep(ceo, 'pending_overdue'); assert.ok(all.rows.length > e.rows.length); assert.equal(all.rows.filter((x) => x.days_overdue > 0).length, await app.db.val("SELECT COUNT(*) FROM tasks WHERE NOT is_template AND status <> 'completed' AND deadline < $1", [app.today]));
    const combo = await rep(ceo, 'employee_tasks', `?project=${koz.id}&employee=${sur.id}`); assert.equal(combo.rows.length, 1); assert.equal(combo.rows[0].employee, 'Suresh Babu');
    assert.equal((await ceo.get('/api/reports/employee_tasks?from=bad')).status, 400); assert.equal((await ceo.get('/api/reports/nope')).status, 400);
  });
  test('reports respect role scope', async () => {
    assert.deepEqual((await rep(suresh, 'employee_tasks')).rows.map((r) => r.employee), ['Suresh Babu']);
    assert.deepEqual((await rep(mgr, 'employee_tasks')).rows.map((r) => r.employee).sort(), ['Anitha Kumar', 'Fathima Rasheed', 'Joseph Mathew', 'Suresh Babu']);
    assert.equal((await rep(suresh, 'leave_history')).rows.every((r) => r.employee === 'Suresh Babu'), true);
    assert.equal((await rep(suresh, 'approvals')).rows.every((r) => r.requester === 'Suresh Babu'), true);
    const sd = await rep(suresh, 'project_progress'); assert.ok(sd.rows.length >= 1 && sd.rows.every((p) => p.tasks > 0), 'employees see only projects they work on');
    const ceoP = await rep(ceo, 'project_progress'); assert.ok(ceoP.rows.length >= sd.rows.length);
  });
  test('dashboards: figures equal the database for the CEO, a manager and an employee', async () => {
    const d = (await ceo.get('/api/dashboard')).data; assert.equal(d.kind, 'ceo');
    assert.equal(d.kpi.open, await app.db.val("SELECT COUNT(*) FROM tasks WHERE NOT is_template AND status <> 'completed'")); assert.equal(d.kpi.overdue, await app.db.val("SELECT COUNT(*) FROM tasks WHERE NOT is_template AND status <> 'completed' AND deadline < $1", [app.today]));
    assert.equal(d.approvals.queue, await app.db.val("SELECT COUNT(*) FROM approvals WHERE status='pending'")); assert.deepEqual(d.onLeave, ['Arjun Das']); assert.equal(d.compliance.expected, 9);
    assert.equal(d.status.reduce((s, x) => s + x.n, 0), await app.db.val('SELECT COUNT(*) FROM tasks WHERE NOT is_template'));
    const m = (await mgr.get('/api/dashboard')).data; assert.equal(m.kind, 'manager'); assert.deepEqual(m.people.map((p) => p.name).sort(), ['Fathima Rasheed', 'Joseph Mathew', 'Suresh Babu']); assert.equal(m.approvals.queue, null);
    const e = (await suresh.get('/api/dashboard')).data; assert.equal(e.kind, 'employee'); assert.equal(e.people, undefined);
    const me = await app.emp('Suresh'); assert.equal(e.kpi.open, await app.db.val("SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id WHERE ta.employee_id=$1 AND NOT t.is_template AND t.status <> 'completed'", [me.id]));
    assert.equal(e.me.plan, true); assert.equal(e.me.report, false); assert.ok(e.me.leave.length >= 4);
  });
});

describe('exports', () => {
  let app, ceo, suresh; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); suresh = await app.as(USERS.suresh); }); after(() => app.close());
  const KEYS = ['period_summary', 'employee_tasks', 'project_progress', 'project_employee', 'pending_overdue', 'daily_compliance', 'leave_attendance', 'leave_history', 'wfh_weekend', 'meeting_actions', 'stories', 'approvals'];

  test('every report exports to Excel with the same headers and rows as the screen', async () => {
    for (const key of KEYS) {
      const screen = (await ceo.get(`/api/reports/${key}`)).data; const x = await ceo.get(`/api/reports/${key}/export?format=xlsx`);
      assert.equal(x.status, 200, key); assert.match(x.headers.get('content-type'), /spreadsheetml/); assert.match(x.headers.get('content-disposition'), new RegExp(`insight-${key}-2026-11-12.xlsx`));
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.data); const ws = wb.worksheets[0];
      let headerRow = 0; ws.eachRow((row, n) => { if (!headerRow && row.getCell(1).value === screen.columns[0].label) headerRow = n; });
      assert.ok(headerRow > 0, `${key}: header found`);
      assert.deepEqual(screen.columns.map((c) => c.label), screen.columns.map((_, i) => ws.getRow(headerRow).getCell(i + 1).value));
      assert.equal(ws.rowCount - headerRow, screen.rows.length, `${key}: row count`);
      const numCols = screen.columns.map((c, i) => [c, i]).filter(([c]) => c.type === 'number');
      screen.rows.slice(0, 15).forEach((r, ri) => { for (const [c, i] of numCols) { const v = ws.getRow(headerRow + 1 + ri).getCell(i + 1).value; assert.equal(v === null ? null : Number(v), r[c.key] === null || r[c.key] === undefined ? null : Number(r[c.key]), `${key} ${c.key} row ${ri}`); } });
    }
  });
  test('every report exports to a PDF', async () => {
    for (const key of KEYS) { const p = await ceo.get(`/api/reports/${key}/export?format=pdf`); assert.equal(p.status, 200, key); assert.equal(p.data.subarray(0, 5).toString(), '%PDF-'); assert.ok(p.data.length > 1500, `${key} pdf has content`); assert.equal(p.headers.get('content-type'), 'application/pdf'); assert.ok(p.data.subarray(-8).toString().includes('%%EOF')); }
  });
  test('exports honour the filters and the role scope', async () => {
    const sur = await app.emp('Suresh');
    const x = await ceo.get(`/api/reports/pending_overdue/export?format=xlsx&employee=${sur.id}`); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.data); const ws = wb.worksheets[0];
    const screen = (await ceo.get(`/api/reports/pending_overdue?employee=${sur.id}`)).data; assert.equal(ws.rowCount - 5, screen.rows.length);
    const header = []; ws.eachRow((row) => header.push(String(row.getCell(1).value))); assert.ok(header.some((h) => /Employee: Suresh Babu/.test(h)), 'filters are printed on the export');
    const own = await suresh.get('/api/reports/employee_tasks/export?format=xlsx'); const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(own.data); let names = []; wb2.worksheets[0].eachRow((r) => names.push(r.getCell(1).value));
    assert.ok(names.includes('Suresh Babu') && !names.includes('Divya Nambiar'), 'an employee exports only own data');
    assert.equal((await ceo.get('/api/reports/employee_tasks/export?format=docx')).status, 400);
    assert.equal((await (await app.as(null)).get('/api/reports/employee_tasks/export?format=xlsx')).status, 401);
  });
});

describe('backup and restore', () => {
  let app, ceo; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); const f = new FormData(); f.append('file', new Blob(['restore me'], { type: 'text/plain' }), 'r.txt'); const t = await app.db.one('SELECT id FROM tasks LIMIT 1'); await (await app.as(USERS.suresh)).call('POST', `/api/files/task/${(await app.db.one("SELECT t.id FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees e ON e.id=ta.employee_id WHERE e.email='suresh.babu@example.org' LIMIT 1")).id}`, f); void t; }); after(() => app.close());

  test('only the CEO can download a backup; the backup holds every record', async () => {
    assert.equal((await (await app.as(USERS.designated)).get('/api/admin/backup')).status, 403);
    assert.equal((await (await app.as(USERS.manager)).get('/api/admin/backup')).status, 403);
    const j = (await ceo.get('/api/admin/backup?files=1')).data;
    for (const t of ['employees', 'tasks', 'daily_reports', 'leave_requests', 'approvals', 'approval_history', 'meetings', 'stories', 'audit_log', 'attachments']) assert.equal(j.tables[t].length, await app.db.val(`SELECT COUNT(*) FROM ${t}`), t);
    assert.ok(j.tables.attachments[0].data.length > 0);
    const xl = await ceo.get('/api/admin/backup/xlsx'); assert.equal(xl.status, 200);
  });
  test('the cron backup URL needs the secret', async () => {
    assert.equal((await fetch(app.base + '/api/cron/backup')).status, 401);
    const ok = await fetch(app.base + '/api/cron/backup?files=1', { headers: { 'x-cron-secret': 'test-cron-secret-123456' } }); assert.equal(ok.status, 200); assert.equal((await ok.json()).app, 'insight-staff-tracker');
  });
  test('a backup restores into an empty database with identical data, and the app works on it', async () => {
    const backup = (await ceo.get('/api/admin/backup?files=1')).data;
    const db2 = await createDb({ dataDir: ':memory:' });
    const counts = await restoreBackup(db2, backup); assert.equal(counts.employees, 11); assert.ok(counts.tasks > 25);
    for (const t of ['employees', 'tasks', 'task_assignees', 'subtasks', 'subtask_comments', 'daily_reports', 'daily_report_tasks', 'leave_requests', 'leave_balances', 'wfh_requests', 'weekend_work', 'approvals', 'approval_history', 'meetings', 'meeting_actions', 'stories', 'holidays', 'settings', 'attachments']) assert.equal(await db2.val(`SELECT COUNT(*) FROM ${t}`), await app.db.val(`SELECT COUNT(*) FROM ${t}`), `${t} count`);
    assert.deepEqual(await db2.query('SELECT id, code, title, status, progress, deadline FROM tasks ORDER BY id'), await app.db.query('SELECT id, code, title, status, progress, deadline FROM tasks ORDER BY id'), 'tasks identical, including generated task codes');
    assert.deepEqual(await db2.query('SELECT id, name, email, role, org_wide, manager_id, joining_date FROM employees ORDER BY id'), await app.db.query('SELECT id, name, email, role, org_wide, manager_id, joining_date FROM employees ORDER BY id'));
    assert.deepEqual((await db2.one('SELECT encode(data, $1) AS d FROM attachments LIMIT 1', ['escape'])).d, 'restore me');
    const newId = (await db2.one("INSERT INTO tasks(title, project_id) VALUES ('after restore', (SELECT id FROM projects LIMIT 1)) RETURNING id")).id; assert.equal(newId, (await app.db.val('SELECT MAX(id) FROM tasks')) + 1, 'sequences continue after the restored ids');
    await assert.rejects(() => restoreBackup(db2, backup), /not empty/, 'never overwrites by accident');
    await restoreBackup(db2, backup, { wipe: true }); assert.equal(await db2.val('SELECT COUNT(*) FROM tasks'), counts.tasks);
    await assert.rejects(() => restoreBackup(db2, { nope: 1 }), /not an Insight backup/);
    await db2.close();
  });
});
