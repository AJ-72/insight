// Automated reminders with a controlled clock. 09:30 IST = 04:00Z, 17:30 IST = 12:00Z.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';
import { runTick } from '../server/services/reminders.js';

const apps = []; const fresh = async (at, overrides) => { const a = await startApp({ at, overrides }); apps.push(a); return a; };
after(async () => { for (const a of apps) await a.close(); });
const notes = (a, kind) => a.db.query("SELECT n.*, e.name FROM notifications n JOIN employees e ON e.id = n.employee_id WHERE n.kind = $1 ORDER BY e.name", [kind]);

describe('reminders', () => {
  test('morning plan: sent at the configured time, only to people who have not planned and are not on leave', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); const r = await runTick(a.ctx);
    assert.equal(r.working_day, true); assert.equal(r.time, '09:30');
    const m = await notes(a, 'morning_plan'); assert.deepEqual(m.map((x) => x.name), ['Divya Nambiar', 'Nikhil Raj']);
    assert.equal(r.sent.morning_plan, 2); assert.match(m[0].body, /planned tasks for today/); assert.equal(m[0].link, '#/daily');
    assert.ok(!(await notes(a, 'morning_plan')).some((x) => x.name === 'Arjun Das'), 'Arjun is on approved leave');
    assert.ok(!(await notes(a, 'morning_plan')).some((x) => /Meera/.test(x.name)), 'CEO does not file daily reports');
    const again = await runTick(a.ctx); assert.equal(again.sent.morning_plan || 0, 0, 'second run sends nothing (once per person per day)');
    assert.equal((await notes(a, 'morning_plan')).length, 2);
  });
  test('nothing is sent before the time or after the window', async () => {
    const early = await fresh('2026-11-12T03:00:00Z'); assert.deepEqual((await runTick(early.ctx)).sent, {});
    const late = await fresh('2026-11-12T10:30:00Z'); const r = await runTick(late.ctx); assert.equal(r.sent.morning_plan || 0, 0, '16:00 is outside the 4-hour window');
  });
  test('working days only: Sunday and a holiday send nothing', async () => {
    const sun = await fresh('2026-11-15T04:00:00Z'); const r = await runTick(sun.ctx); assert.equal(r.working_day, false); assert.deepEqual(r.sent, {}); assert.equal(await sun.db.val("SELECT COUNT(*) FROM notifications WHERE kind <> 'task_assigned'"), 0, 'no reminders');
    const hol = await fresh('2026-12-25T04:00:00Z'); assert.equal((await runTick(hol.ctx)).working_day, false); assert.equal(await hol.db.val("SELECT COUNT(*) FROM notifications WHERE kind <> 'task_assigned'"), 0, 'no reminders');
  });
  test('working hours and days are configurable', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); const ceo = await a.as(USERS.ceo);
    await ceo.put('/api/settings/reminders', { morning_plan: { time: '11:00' } });
    assert.equal((await runTick(a.ctx)).sent.morning_plan || 0, 0, 'not due until 11:00');
    await ceo.put('/api/settings/reminders', { morning_plan: { time: '09:30', enabled: false } });
    assert.equal((await runTick(a.ctx)).sent.morning_plan || 0, 0, 'disabled');
    await ceo.put('/api/settings/reminders', { morning_plan: { enabled: true } });
    assert.equal((await runTick(a.ctx)).sent.morning_plan, 2);
    await ceo.put('/api/settings/work', { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '17:30', backfill_days: 3, window_hours: 4 });
    const b = await fresh('2026-11-12T04:00:00Z'); const c2 = await b.as(USERS.ceo);
    await c2.put('/api/settings/work', { days: [1, 2, 3, 5, 6], start: '09:30', end: '17:30', backfill_days: 3, window_hours: 4 });
    assert.equal((await runTick(b.ctx)).working_day, false, 'Thursday switched off as a working day');
  });
  test('evening update goes to people without a report; the missing-report nudge and manager digest follow', async () => {
    const a = await fresh('2026-11-12T12:00:00Z');
    const sur = await a.as(USERS.suresh);
    const st = await a.db.one("SELECT t.id FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id WHERE e.name = 'Suresh Babu' AND NOT t.is_template AND t.status <> 'completed' ORDER BY t.id LIMIT 1");
    assert.equal((await sur.put('/api/daily/report', { date: a.today, completed: 'Done', tasks: [{ task_id: st.id }] })).status, 200);
    const r = await runTick(a.ctx); assert.equal(r.time, '17:30'); assert.equal(r.sent.evening_update, 8, '9 eligible minus Suresh');
    const ev = await notes(a, 'evening_update'); assert.ok(!ev.some((x) => x.name === 'Suresh Babu')); assert.match(ev[0].body, /What did you complete today\?/); assert.match(ev[0].body, /Do you need any support\?/); assert.match(ev[0].body, /carried forward/);
    a.clock.now = new Date('2026-11-12T13:00:00Z'); const r2 = await runTick(a.ctx);
    assert.equal(r2.sent.missing_report, 8);
    const digest = await a.db.one("SELECT n.body FROM notifications n JOIN employees e ON e.id = n.employee_id WHERE n.kind='missing_digest' AND e.name='Anitha Kumar'");
    assert.match(digest.body, /Fathima Rasheed/); assert.match(digest.body, /Joseph Mathew/); assert.doesNotMatch(digest.body, /Suresh Babu/); assert.doesNotMatch(digest.body, /Divya/, 'only her own team');
    const ceoDigest = await a.db.one("SELECT n.body FROM notifications n JOIN employees e ON e.id = n.employee_id WHERE n.kind='missing_digest' AND e.name='Dr. Meera Nair'"); assert.match(ceoDigest.body, /Divya Nambiar/); assert.match(ceoDigest.body, /Fathima Rasheed/);
  });
  test('upcoming deadlines and overdue tasks; long-overdue and critical items are marked critical (ringtone)', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); await runTick(a.ctx);
    const over = await notes(a, 'overdue'); const fat = over.find((x) => x.name === 'Fathima Rasheed'); assert.ok(fat); assert.equal(fat.critical, true, 'critical-priority task is overdue'); assert.match(fat.body, /Home visits for 25 dropout students/); assert.match(fat.body, /day\(s\) late/);
    const lak = over.find((x) => x.name === 'Lakshmi Iyer'); assert.equal(lak.critical, true, '3+ days overdue (books task is 9 days late)');
    const soon = await notes(a, 'deadline'); assert.ok(soon.length >= 4); const gen3 = soon.find((x) => x.name === 'Nikhil Raj'); assert.match(gen3.body, /Website: publish October stories — TODAY/);
    const dig = await notes(a, 'overdue_digest'); assert.ok(dig.some((x) => x.name === 'Anitha Kumar' && /Fathima Rasheed: 3/.test(x.body)));
    assert.ok(dig.some((x) => /Meera/.test(x.name)));
    const poll = await (await a.as(USERS.fathima)).get('/api/poll?since=0'); assert.ok(poll.data.critical.length >= 1, 'the app can ring for it');
  });
  test('pending approvals are reminded to the CEO and designated managers (never about their own requests)', async () => {
    const a = await fresh('2026-11-12T05:30:00Z'); const r = await runTick(a.ctx); assert.equal(r.time, '11:00');
    const ap = await notes(a, 'approvals_pending'); assert.deepEqual(ap.map((x) => x.name), ['Dr. Meera Nair', 'Rahul Menon']); assert.equal(ap[0].critical, true, 'a request has waited 3 days');
    assert.match(ap[0].body, /leave/); assert.match(ap[0].body, /wfh/);
    assert.equal(r.sent.approvals_pending, 2);
  });
  test('a person on half-day leave is still reminded; one on full leave is not', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); const arjun = await a.emp('Arjun');
    assert.equal((await a.db.val("SELECT COUNT(*) FROM leave_requests WHERE employee_id=$1 AND half_day='none' AND status='approved' AND $2 BETWEEN start_date AND end_date", [arjun.id, a.today])), 1);
    await a.db.query("UPDATE leave_requests SET half_day='first', days=0.5 WHERE employee_id=$1", [arjun.id]);
    await a.db.query('DELETE FROM daily_plans WHERE employee_id = $1', [arjun.id]);
    await runTick(a.ctx); assert.ok((await notes(a, 'morning_plan')).some((x) => x.name === 'Arjun Das'));
  });
  test('email, WhatsApp and in-app: each channel is used only when switched on, connected and allowed by the person', async () => {
    const a = await fresh('2026-11-12T04:00:00Z', { whatsapp: { token: 'tok', phoneId: '123', template: 'insight_alert', lang: 'en', defaultCountry: '91' } });
    const sent = { email: [], wa: [] };
    a.ctx.channels.email = async (m) => { sent.email.push(m); return { status: 'sent' }; };
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opt) => { if (String(url).startsWith('https://graph.facebook.com')) { sent.wa.push({ url: String(url), body: JSON.parse(opt.body), auth: opt.headers.Authorization }); return new Response('{"messages":[{"id":"x"}]}', { status: 200 }); } return realFetch(url, opt); };
    try {
      const div = await a.emp('Divya'); await a.db.query("UPDATE employees SET whatsapp = '98470 00008' WHERE id = $1", [div.id]);
      const nik = await a.emp('Nikhil'); await a.db.query('UPDATE employees SET notify_whatsapp = false WHERE id = $1', [nik.id]);
      const ceo = await a.as(USERS.ceo); await ceo.put('/api/settings/reminders', { morning_plan: { channels: { email: true, whatsapp: true, inapp: true } } });
      await runTick(a.ctx);
      const wa = sent.wa.filter((x) => /planned tasks/.test(JSON.stringify(x.body))); assert.equal(wa.length, 1, 'Divya only; Nikhil opted out');
      const w = wa[0]; assert.equal(w.url, 'https://graph.facebook.com/v21.0/123/messages'); assert.equal(w.auth, 'Bearer tok'); assert.equal(w.body.to, '919847000008', 'country code added, spaces removed'); assert.equal(w.body.type, 'template'); assert.equal(w.body.template.name, 'insight_alert');
      assert.equal(w.body.template.components[0].parameters[0].text, 'Plan your day'); assert.ok(!/\n/.test(w.body.template.components[0].parameters[1].text), 'no line breaks inside a template parameter');
      assert.ok(sent.email.some((m) => m.to === 'divya.nambiar@example.org' && m.subject === 'Plan your day'));
      const rows = await a.db.query("SELECT channel, status, e.name FROM outbox o JOIN employees e ON e.id = o.employee_id WHERE o.subject = 'Plan your day'"); assert.equal(rows.filter((x) => x.channel === 'whatsapp').length, 1); assert.ok(rows.every((x) => x.status === 'sent'));
      assert.equal((await notes(a, 'morning_plan')).length, 2, 'in-app notification for both');
      await ceo.put('/api/settings/reminders', { evening_update: { time: '09:30', channels: { email: false, whatsapp: false, inapp: true } } });
      const before = sent.email.length; a.clock.now = new Date('2026-11-12T04:05:00Z'); await runTick(a.ctx); assert.equal(sent.email.filter((m) => m.subject === 'Submit your daily report').length, 0, 'email switched off for this reminder'); void before;
      assert.ok((await notes(a, 'evening_update')).length > 0, 'in-app still sent');
    } finally { globalThis.fetch = realFetch; }
  });
  test('when the services are not connected the messages are logged as not sent, never lost silently', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); await runTick(a.ctx);
    const rows = await a.db.query("SELECT channel, status, error FROM outbox WHERE channel IN ('email','whatsapp') LIMIT 50"); assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.status === 'skipped' && /not configured|no WhatsApp/i.test(r.error)));
    const ceo = await a.as(USERS.ceo); const log = (await ceo.get('/api/admin/outbox')).data; assert.ok(log.rows.length && log.stats.length);
  });
  test('failures from the provider are recorded', async () => {
    const a = await fresh('2026-11-12T04:00:00Z', { whatsapp: { token: 't', phoneId: '1', template: 'x', lang: 'en', defaultCountry: '91' } });
    const realFetch = globalThis.fetch; globalThis.fetch = async (url, opt) => (String(url).startsWith('https://graph.facebook.com') ? new Response('{"error":{"message":"template not approved"}}', { status: 400 }) : realFetch(url, opt));
    try { await a.db.query("UPDATE employees SET whatsapp='9847000008' WHERE name='Divya Nambiar'"); await runTick(a.ctx); const f = await a.db.one("SELECT status, error FROM outbox WHERE channel='whatsapp' AND status='failed'"); assert.match(f.error, /template not approved/); } finally { globalThis.fetch = realFetch; }
  });
  test('the scheduler URL needs the secret and works from a plain HTTP call', async () => {
    const a = await fresh('2026-11-12T04:00:00Z');
    assert.equal((await fetch(a.base + '/api/cron/tick', { method: 'POST' })).status, 401);
    assert.equal((await fetch(a.base + '/api/cron/tick', { method: 'POST', headers: { 'x-cron-secret': 'wrong-secret-0000000000' } })).status, 401);
    const ok = await fetch(a.base + '/api/cron/tick', { method: 'POST', headers: { 'x-cron-secret': 'test-cron-secret-123456' } }); assert.equal(ok.status, 200); const j = await ok.json(); assert.equal(j.sent.morning_plan, 2);
    assert.equal((await (await fetch(a.base + '/api/cron/tick', { method: 'POST', headers: { 'x-cron-secret': 'test-cron-secret-123456' } })).json()).sent.morning_plan || 0, 0, 'repeat call is harmless');
  });
  test('recurring tasks are generated by the scheduler even on off days', async () => {
    const a = await fresh('2026-11-15T04:00:00Z'); const tpl = await a.db.one('SELECT id FROM tasks WHERE is_template');
    await a.db.query('DELETE FROM tasks WHERE recur_parent_id = $1 AND start_date >= $2', [tpl.id, '2026-11-15']);
    const r = await runTick(a.ctx); assert.ok(r.recurring_created >= 1);
  });
  test('users can see and manage their own notifications', async () => {
    const a = await fresh('2026-11-12T04:00:00Z'); await runTick(a.ctx); const div = await a.as(USERS.divya);
    const list = (await div.get('/api/notifications')).data; assert.ok(list.length >= 1 && list.every((n) => !n.read_at));
    assert.ok((await div.get('/api/poll')).data.unread >= 1);
    await div.post('/api/notifications/read', { ids: [list[0].id] }); assert.equal((await div.get('/api/notifications')).data.find((n) => n.id === list[0].id).read_at !== null, true);
    await div.post('/api/notifications/read', { all: true }); assert.equal((await div.get('/api/poll')).data.unread, 0);
    const other = await a.as(USERS.suresh); assert.ok(!(await other.get('/api/notifications')).data.some((n) => n.id === list[0].id));
  });
});
