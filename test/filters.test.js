// Every filter on every list screen and report: does it narrow the results, and only to matching rows?
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';

const NOBODY = 999999;
const FAR = '2099-01-01';

describe('filters on list screens', () => {
  let app, ceo, any;
  before(async () => {
    app = await startApp(); ceo = await app.as(USERS.ceo);
    any = async (sql, params = []) => app.db.one(sql, params);
  });
  after(() => app.close());
  const get = async (path) => { const r = await ceo.get(path); assert.equal(r.status, 200, `${path} → ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

  test('tasks: every filter returns only matching tasks', async () => {
    const all = await get('/api/tasks?view=all&status=');
    assert.ok(all.length > 3, 'seed has tasks');
    const t = all.find((x) => x.assignees.length && x.project_id);
    const byProject = await get(`/api/tasks?view=all&status=&project=${t.project_id}`);
    assert.ok(byProject.length && byProject.every((x) => x.project_id === t.project_id), 'project');
    const who = t.assignees[0].id;
    const byAssignee = await get(`/api/tasks?view=all&status=&assignee=${who}`);
    assert.ok(byAssignee.length && byAssignee.every((x) => x.assignees.some((a) => a.id === who)), 'assignee');
    const byPrio = await get(`/api/tasks?view=all&status=&priority=${t.priority}`);
    assert.ok(byPrio.length && byPrio.every((x) => x.priority === t.priority), 'priority');
    const byStatus = await get(`/api/tasks?view=all&status=${t.status}`);
    assert.ok(byStatus.length && byStatus.every((x) => x.status === t.status), 'status');
    const open = await get('/api/tasks?view=all&status=open');
    assert.ok(open.every((x) => x.status !== 'completed'), 'open');
    const overdue = await get('/api/tasks?view=all&status=&overdue=1');
    assert.ok(overdue.every((x) => x.overdue), 'overdue');
    const search = await get(`/api/tasks?view=all&status=&q=${encodeURIComponent(t.code)}`);
    assert.ok(search.some((x) => x.id === t.id) && search.length < all.length, 'search by code');
    const mine = await get('/api/tasks?view=mine&status=');
    const me = await app.emp('Meera');
    assert.ok(mine.every((x) => x.assignees.some((a) => a.id === me.id)), 'mine');
    for (const v of ['pending', 'verified', 'returned']) assert.ok((await get(`/api/tasks?view=all&status=&verification=${v}`)).every((x) => x.verification_status === v), 'verification ' + v);
    assert.equal((await get(`/api/tasks?view=all&status=&project=${NOBODY}`)).length, 0);
  });

  test('approvals: type, status, employee and dates', async () => {
    const all = await get('/api/approvals?tab=history');
    assert.ok(all.length, 'seed has decided approvals');
    const a = all[0];
    assert.ok((await get(`/api/approvals?tab=history&type=${a.type}`)).every((x) => x.type === a.type), 'type');
    assert.ok((await get(`/api/approvals?tab=history&status=${a.status}`)).every((x) => x.status === a.status), 'status');
    const byEmp = await get(`/api/approvals?tab=history&employee=${a.requester_id}`);
    assert.ok(byEmp.length && byEmp.every((x) => x.requester_id === a.requester_id), 'employee');
    assert.equal((await get(`/api/approvals?tab=history&from=${FAR}`)).length, 0, 'far future from');
    assert.equal((await get('/api/approvals?tab=history&to=2000-01-01')).length, 0, 'far past to');
  });

  test('leave: employee, status and dates overlap the leave', async () => {
    const all = await get('/api/leave');
    assert.ok(all.length, 'seed has leave');
    const l = all[0];
    const byEmp = await get(`/api/leave?employee=${l.employee_id}`);
    assert.ok(byEmp.length && byEmp.every((x) => x.employee_id === l.employee_id), 'employee');
    assert.ok((await get(`/api/leave?status=${l.status}`)).every((x) => x.status === l.status), 'status');
    const inside = await get(`/api/leave?from=${l.start_date}&to=${l.start_date}`);
    assert.ok(inside.some((x) => x.id === l.id), 'a day inside the leave finds it');
    assert.ok(inside.every((x) => x.start_date <= l.start_date && x.end_date >= l.start_date), 'only overlapping leave');
    assert.equal((await get(`/api/leave?from=${FAR}`)).length, 0);
  });

  test('daily reports: employee, dates and needs-support', async () => {
    const all = await get('/api/daily/reports?from=2000-01-01&to=2099-12-31');
    assert.ok(all.length, 'seed has reports');
    const r = all[0];
    const byEmp = await get(`/api/daily/reports?employee=${r.employee_id}&from=2000-01-01&to=2099-12-31`);
    assert.ok(byEmp.length && byEmp.every((x) => x.employee_id === r.employee_id), 'employee');
    const day = await get(`/api/daily/reports?from=${r.report_date}&to=${r.report_date}`);
    assert.ok(day.length && day.every((x) => x.report_date === r.report_date), 'single day');
    assert.ok((await get('/api/daily/reports?support=1&from=2000-01-01&to=2099-12-31')).every((x) => x.support_needed), 'needs support');
  });

  test('meetings and stories: every filter', async () => {
    const ms = await get('/api/meetings');
    if (ms.length) {
      const m = ms[0];
      assert.ok((await get(`/api/meetings?kind=${m.kind}`)).every((x) => x.kind === m.kind), 'kind');
      if (m.project_id) assert.ok((await get(`/api/meetings?project=${m.project_id}`)).every((x) => x.project_id === m.project_id), 'project');
      const day = await get(`/api/meetings?from=${m.meeting_date}&to=${m.meeting_date}`);
      assert.ok(day.some((x) => x.id === m.id) && day.every((x) => x.meeting_date === m.meeting_date), 'dates');
      assert.ok((await get(`/api/meetings?q=${encodeURIComponent(m.title.slice(0, 6))}`)).some((x) => x.id === m.id), 'search');
      const p = await any('SELECT employee_id FROM meeting_participants WHERE meeting_id = $1 LIMIT 1', [m.id]);
      if (p) assert.ok((await get(`/api/meetings?employee=${p.employee_id}`)).some((x) => x.id === m.id), 'participant');
    }
    const ss = await get('/api/stories');
    if (ss.length) {
      const s = ss[0];
      assert.ok((await get(`/api/stories?person_type=${s.person_type}`)).every((x) => x.person_type === s.person_type), 'person type');
      assert.ok((await get(`/api/stories?employee=${s.recorded_by}`)).every((x) => x.recorded_by === s.recorded_by), 'recorded by');
      const day = await get(`/api/stories?from=${s.story_date}&to=${s.story_date}`);
      assert.ok(day.some((x) => x.id === s.id) && day.every((x) => x.story_date === s.story_date), 'dates');
    }
  });

  test('people: search and include inactive', async () => {
    const active = await get('/api/employees');
    assert.ok(active.every((e) => e.active), 'inactive hidden by default');
    const someone = active.find((e) => e.role === 'employee');
    assert.equal((await ceo.patch(`/api/employees/${someone.id}`, { active: false })).status, 200);
    assert.ok(!(await get('/api/employees')).some((e) => e.id === someone.id), 'made inactive → hidden');
    assert.ok((await get('/api/employees?all=1')).some((e) => e.id === someone.id && !e.active), 'include inactive shows them');
    assert.equal((await ceo.patch(`/api/employees/${someone.id}`, { active: true })).status, 200, 'reactivate');
    const s = await get(`/api/employees?q=${encodeURIComponent(someone.name.split(' ')[0])}`);
    assert.ok(s.some((e) => e.id === someone.id) && s.length < active.length, 'search');
  });
});

describe('filters on reports', () => {
  let app, ceo, list;
  before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); list = (await ceo.get('/api/reports')).data; });
  after(() => app.close());

  // A filter value that matches nothing must change the result; if the rows stay the same, the filter is ignored.
  const impossible = { employee: String(NOBODY), project: String(NOBODY), status: 'zzz_none', from: FAR, to: '2000-01-01' };
  test('every declared filter changes the result', async () => {
    const ignored = [];
    for (const r of list) {
      const base = { from: '2026-01-01', to: '2026-12-31' };
      const baseRes = await ceo.get(`/api/reports/${r.key}?` + new URLSearchParams(r.filters.includes('from') ? base : {}));
      assert.equal(baseRes.status, 200, `${r.key}: ${JSON.stringify(baseRes.data).slice(0, 200)}`);
      if (!baseRes.data.rows.length) { ignored.push(`${r.key}: no rows in seed, cannot check`); continue; }
      for (const k of ['employee', 'project', 'status', 'from', 'to']) {
        if (!r.filters.includes(k)) continue;
        const qp = { ...(r.filters.includes('from') ? base : {}), [k]: impossible[k] };
        if (k === 'from') qp.to = '2099-12-31';
        if (k === 'to') qp.from = '1999-01-01';
        const res = await ceo.get(`/api/reports/${r.key}?` + new URLSearchParams(qp));
        if (res.status !== 200) { ignored.push(`${r.key}.${k}: HTTP ${res.status}`); continue; }
        if (JSON.stringify(res.data.rows) === JSON.stringify(baseRes.data.rows)) ignored.push(`${r.key}.${k}: ignored`);
      }
    }
    if (process.env.SHOW_SKIPS) console.log("SKIPS", JSON.stringify(ignored), "REPORTS", list.length);
    assert.deepEqual(ignored.filter((x) => !x.includes('cannot check')), [], 'filters that had no effect:\n' + ignored.join('\n'));
  });
});
