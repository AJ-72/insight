// Attendance: check-in/check-out and daily staff attendance view.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, isManagerial, scopeSql } from '../lib/auth.js';
import { bad } from '../lib/errors.js';
import { parse, date } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { getSettings, calendar } from '../lib/settings.js';
import { pretty } from '../lib/dates.js';

export default function attendanceRoutes(ctx) {
  const r = Router();
  const { db } = ctx;

  // ---- today's attendance for the signed-in user ----
  r.get('/attendance/me', async (req, res) => {
    const today = ctx.today();
    const row = await db.one('SELECT * FROM attendance WHERE employee_id = $1 AND date = $2', [req.user.id, today]);
    res.json(row || { date: today, employee_id: req.user.id, status: null, check_in: null, check_out: null });
  });

  // Accept HH:MM or HH:MM:SS, defaults to current time
  function parseTime(v) {
    if (!v) return null;
    const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
    if (!m) throw bad('Invalid time. Use HH:MM format (e.g. 09:15).');
    const h = Number(m[1]), min = Number(m[2]), s = m[3] ? Number(m[3]) : 0;
    if (h > 23 || min > 59 || s > 59) throw bad('Invalid time. Use HH:MM format (e.g. 09:15).');
    return m[3] ? v : v + ':00';
  }

  // ---- check in ----
  r.post('/attendance/check-in', async (req, res) => {
    const today = ctx.today();
    const existing = await db.one('SELECT id, check_in, status FROM attendance WHERE employee_id = $1 AND date = $2', [req.user.id, today]);
    if (existing?.check_in) throw bad('You already checked in today at ' + existing.check_in.slice(0, 5) + '.');
    const custom = parseTime(req.body.time || null);
    const now = ctx.now();
    const time = custom || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    if (existing) {
      await db.query('UPDATE attendance SET check_in = $1, status = $2 WHERE id = $3', [time, 'present', existing.id]);
    } else {
      await db.query('INSERT INTO attendance(employee_id, date, check_in, status) VALUES ($1,$2,$3,$4)', [req.user.id, today, time, 'present']);
    }
    await audit(db, 'attendance', req.user.id, 'check-in', req.user.id, { time });
    res.json({ ok: true, check_in: time, status: 'present' });
  });

  // ---- check out ----
  r.post('/attendance/check-out', async (req, res) => {
    const today = ctx.today();
    const row = await db.one('SELECT id, check_in, check_out FROM attendance WHERE employee_id = $1 AND date = $2', [req.user.id, today]);
    if (!row) throw bad('You must check in first before checking out.');
    if (!row.check_in) throw bad('You must check in first before checking out.');
    if (row.check_out) throw bad('You already checked out today.');
    // Check if evening report was submitted
    const report = await db.one('SELECT 1 AS ok FROM daily_reports WHERE employee_id = $1 AND report_date = $2', [req.user.id, today]);
    if (!report) {
      const s = await getSettings(db);
      if (s.attendance?.require_report_before_checkout !== false) throw bad('You must submit your evening report before checking out. Go to Daily report → Evening report first.');
    }
    const custom = parseTime(req.body.time || null);
    const now = ctx.now();
    const time = custom || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    await db.query('UPDATE attendance SET check_out = $1 WHERE id = $2', [time, row.id]);
    await audit(db, 'attendance', req.user.id, 'check-out', req.user.id, { time });
    res.json({ ok: true, check_in: row.check_in, check_out: time, status: 'present' });
  });

  // ---- staff attendance for a date (manager/CEO view) ----
  // ---- staff attendance for a date (manager/CEO view) ----
  r.get('/attendance/staff', async (req, res) => {
    const u = req.user;
    if (!isManagerial(u)) throw bad('Only managers can view staff attendance.');
    const d = String(req.query.date || ctx.today() || '');
    const scope = u.scopeIds === null ? '' : `WHERE e.id IN (${u.scopeIds.map(Number).join(',')})`;
    const s = await getSettings(db);
    const checkInTime = s.attendance?.check_in_time || '09:30';
    const rows = await db.query(`
      SELECT e.id, e.name, e.designation, a.check_in, a.check_out, a.status AS att_status, a.note,
        lr.status AS leave_status, wr.status AS wfh_status
      FROM employees e
      LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = $1
      LEFT JOIN leave_requests lr ON lr.employee_id = e.id AND lr.start_date <= $1 AND lr.end_date >= $1 AND lr.status = 'approved'
      LEFT JOIN wfh_requests wr ON wr.employee_id = e.id AND wr.start_date <= $1 AND wr.end_date >= $1 AND wr.status = 'approved'
      ${scope}
      ORDER BY e.name
    `, [d]);
    res.json(rows.map((r) => ({ ...r, _check_in_time: checkInTime })));
  });

  // ---- my monthly attendance summary ----
  r.get('/attendance/month', async (req, res) => {
    const u = req.user;
    const year = Number(req.query.year) || Number(ctx.today().slice(0, 4));
    const month = Number(req.query.month) || Number(ctx.today().slice(5, 7));
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    // Last day of the month (handles 28/29/30/31 correctly)
    const end = `${year}-${String(month).padStart(2, '0')}-${new Date(year, month, 0).getDate()}`;
    const rows = await db.query('SELECT date, check_in, check_out, status, note FROM attendance WHERE employee_id = $1 AND date >= $2 AND date <= $3 ORDER BY date', [u.id, start, end]);
    res.json(rows);
  });

  // ---- GET attendance check-in time config ----
  r.get('/attendance/config', async (req, res) => {
    const s = await getSettings(db);
    res.json({ check_in_time: s.attendance?.check_in_time || '09:30', require_report_before_checkout: s.attendance?.require_report_before_checkout !== false });
  });

  return r;
}