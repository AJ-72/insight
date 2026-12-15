// Built-in Kerala and national holiday lists, bulk add, and the leave calendar (with pending leave).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, USERS } from './helpers.js';
import { PUBLIC_HOLIDAYS } from '../server/lib/publicHolidays.js';

const dowOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();

describe('built-in holiday lists', () => {
  test('every entry is a real date in its own year, with no repeated dates', () => {
    for (const [year, p] of Object.entries(PUBLIC_HOLIDAYS)) {
      assert.ok(p.source.length > 10, `${year} has a source`);
      const seen = new Set();
      for (const h of p.items) {
        assert.match(h.date, /^\d{4}-\d{2}-\d{2}$/);
        assert.equal(new Date(h.date + 'T00:00:00Z').toISOString().slice(0, 10), h.date, `${h.date} is a real date`);
        assert.equal(h.date.slice(0, 4), year, `${h.name} is in ${year}`);
        assert.ok(!seen.has(h.date), `${h.date} is listed once`); seen.add(h.date);
        if (/Second Saturday/.test(h.note || '')) assert.ok(dowOf(h.date) === 6 && Number(h.date.slice(8)) >= 8 && Number(h.date.slice(8)) <= 14, `${h.name} is a second Saturday`);
        if (/Sunday/.test(h.note || '')) assert.equal(dowOf(h.date), 0, `${h.name} is a Sunday`);
      }
      const national = p.items.filter((h) => h.national).map((h) => h.date.slice(5)).sort();
      assert.deepEqual(national, ['01-26', '08-15', '10-02'], `${year}: the three national holidays`);
    }
  });

  test('2027 matches the weekdays printed in the Kerala Gazette', () => {
    const gazette = { '2027-01-02': 6, '2027-01-26': 2, '2027-03-10': 3, '2027-03-26': 5, '2027-04-15': 4, '2027-05-17': 1, '2027-06-15': 2, '2027-08-02': 1, '2027-09-13': 1, '2027-09-22': 3, '2027-10-28': 4, '2027-12-25': 6 };
    for (const [d, w] of Object.entries(gazette)) assert.equal(dowOf(d), w, d);
  });
});

describe('holiday presets and bulk add', () => {
  let app, ceo, emp; before(async () => { app = await startApp(); ceo = await app.as(USERS.ceo); emp = await app.as(USERS.lakshmi); }); after(() => app.close());

  test('only the CEO or a designated manager can see or add a preset', async () => {
    assert.equal((await emp.get('/api/holidays/presets?year=2027')).status, 403);
    assert.equal((await emp.post('/api/holidays/bulk', { holidays: [{ date: '2027-01-26', name: 'Republic Day' }] })).status, 403);
  });

  test('the preset marks days already added and weekly-off days', async () => {
    const r = await ceo.get('/api/holidays/presets?year=2026');
    assert.equal(r.status, 200); assert.equal(r.data.year, 2026); assert.deepEqual(r.data.years, [2026, 2027]);
    const xmas = r.data.items.find((h) => h.date === '2026-12-25');
    assert.ok(xmas.existing, 'the demo data already has Christmas 2026');
    assert.equal(r.data.items.find((h) => h.date === '2026-11-08').weekly_off, true, 'Deepavali 2026 is a Sunday');
    assert.equal(r.data.items.find((h) => h.date === '2026-10-02').weekly_off, false);
    assert.equal((await ceo.get('/api/holidays/presets?year=1999')).status, 400);
  });

  test('bulk add inserts new dates and skips dates already used', async () => {
    const items = PUBLIC_HOLIDAYS[2027].items.slice(0, 5).map(({ date, name }) => ({ date, name }));
    const count = () => app.db.val("SELECT COUNT(*) FROM holidays WHERE date BETWEEN '2027-01-01' AND '2027-12-31'");
    const pre = (await app.db.query("SELECT date FROM holidays WHERE date BETWEEN '2027-01-01' AND '2027-12-31'")).map((h) => h.date);
    const fresh = items.filter((h) => !pre.includes(h.date)).length;
    const before = await count();
    const r = await ceo.post('/api/holidays/bulk', { holidays: items });
    assert.equal(r.status, 201); assert.deepEqual(r.data, { added: fresh, skipped: 5 - fresh });
    const extra = pre.includes('2027-12-25') ? 0 : 1;
    const again = await ceo.post('/api/holidays/bulk', { holidays: [...items, { date: '2027-12-25', name: 'Christmas' }] });
    assert.deepEqual(again.data, { added: extra, skipped: 5 + 1 - extra }, 'second run adds only the new date');
    assert.equal(await count(), before + fresh + extra);
    assert.equal((await ceo.post('/api/holidays/bulk', { holidays: [{ date: '2027-02-30', name: 'Bad' }] })).status, 400, 'invalid date');
    assert.equal((await ceo.post('/api/holidays/bulk', { holidays: [] })).status, 400, 'empty list');
  });

  test('new holidays count as days off in the leave calculation', async () => {
    await ceo.post('/api/holidays/bulk', { holidays: [{ date: '2027-01-26', name: 'Republic Day' }] });
    const r = await emp.get('/api/leave/calc?start=2027-01-25&end=2027-01-27&half=none');
    assert.equal(r.data.days, 2, 'Mon, Tue (holiday), Wed = 2');
  });
});

describe('leave calendar', () => {
  let app, ceo, lak, other, leaveId;
  before(async () => {
    app = await startApp(); ceo = await app.as(USERS.ceo); lak = await app.as(USERS.lakshmi);
    const me = await app.emp('Lakshmi');
    // Someone who is not Lakshmi, not one of her managers and has nobody reporting to them.
    const o = await app.db.one(`SELECT email FROM employees e WHERE e.active AND e.role = 'employee' AND NOT e.org_wide AND e.id <> $1
      AND NOT EXISTS (SELECT 1 FROM employees r WHERE r.manager_id = e.id) ORDER BY e.id LIMIT 1`, [me.id]);
    other = await app.as(o.email);
    const type = await app.db.one('SELECT id FROM leave_types WHERE active AND NOT check_balance ORDER BY id LIMIT 1') || await app.db.one('SELECT id FROM leave_types WHERE active ORDER BY id LIMIT 1');
    const r = await lak.post('/api/leave', { leave_type_id: type.id, start_date: '2026-12-21', end_date: '2026-12-22', reason: 'Family function' });
    assert.equal(r.status, 201, JSON.stringify(r.data)); leaveId = r.data.id;
  });
  after(() => app.close());
  const q = '/api/calendar?from=2026-11-30&to=2027-01-03';

  test('pending leave shows only when asked for', async () => {
    assert.ok(!(await lak.get(q)).data.leave.some((l) => l.id === leaveId), 'approved only by default');
    const r = await lak.get(q + '&include_pending=1');
    const mine = r.data.leave.find((l) => l.id === leaveId);
    assert.equal(mine.status, 'pending'); assert.equal(mine.start_date, '2026-12-21');
    assert.ok(r.data.holidays.some((h) => h.date === '2026-12-25'), 'holidays are included');
  });

  test('the calendar follows the role: own, team or everyone', async () => {
    assert.ok(!(await other.get(q + '&include_pending=1')).data.leave.some((l) => l.id === leaveId), 'another employee does not see it');
    assert.ok((await other.get(q + '&include_pending=1')).data.holidays.length > 0, 'but sees the holidays');
    assert.ok((await ceo.get(q + '&include_pending=1')).data.leave.some((l) => l.id === leaveId), 'the CEO sees it');
  });

  test('the date window is checked', async () => {
    assert.equal((await lak.get('/api/calendar?from=2026-12-10&to=2026-12-01')).status, 400);
    assert.equal((await lak.get('/api/calendar?from=2026-01-01&to=2026-12-31')).status, 400);
  });
});
