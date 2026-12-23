// Sign-in, current user, bootstrap data, notifications, push subscriptions.
import { Router } from 'express';
import { z } from 'zod';
import { OAuth2Client } from 'google-auth-library';
import rateLimit from 'express-rate-limit';
import { issueSession, clearSession, requireAuth } from '../lib/auth.js';
import { HttpError, bad } from '../lib/errors.js';
import { parse, textOpt, bool } from '../lib/validate.js';
import { getSettings } from '../lib/settings.js';
import { audit } from '../lib/audit.js';
import { rateLimitKey } from '../lib/clientIp.js';

export default function sessionRoutes(ctx) {
  const r = Router();
  const { db, cfg } = ctx;
  const google = cfg.googleClientId ? new OAuth2Client(cfg.googleClientId) : null;
  const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: rateLimitKey(cfg), skip: () => !!cfg.test });

  const signIn = async (res, email) => {
    const emp = await db.one('SELECT id, active FROM employees WHERE lower(email) = $1', [email.toLowerCase()]);
    if (!emp || !emp.active) throw new HttpError(403, 'This email is not registered in the system. Please ask the CEO to add you.');
    await db.query('UPDATE employees SET last_login = now() WHERE id = $1', [emp.id]);
    await issueSession(res, cfg, emp.id);
    await audit(db, 'employee', emp.id, 'login', emp.id);
    return emp.id;
  };

  r.get('/auth/config', async (_req, res) => {
    const out = { googleClientId: cfg.googleClientId || null, devLogin: cfg.devLogin && !cfg.production };
    if (out.devLogin) out.devUsers = await db.query("SELECT id, name, email, role, org_wide, designation FROM employees WHERE active ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'ceo' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END, name");
    res.json(out);
  });

  r.post('/auth/google', authLimit, async (req, res) => {
    if (!google) throw bad('Google sign-in is not configured on this server.');
    const { credential } = parse(z.object({ credential: z.string().min(20) }), req.body);
    let payload;
    try { payload = (await google.verifyIdToken({ idToken: credential, audience: cfg.googleClientId })).getPayload(); }
    catch { throw new HttpError(401, 'Google sign-in failed. Please try again.'); }
    if (!payload?.email || !payload.email_verified) throw new HttpError(401, 'Your Google email is not verified.');
    await signIn(res, payload.email);
    res.json({ ok: true });
  });

  r.post('/auth/dev', authLimit, async (req, res) => {
    if (!(cfg.devLogin && !cfg.production)) throw new HttpError(404, 'Not found.');
    const { email } = parse(z.object({ email: z.string().email() }), req.body);
    await signIn(res, email);
    res.json({ ok: true });
  });

  r.post('/auth/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });


  r.get('/bootstrap', async (req, res) => {
    const u = req.user;
    const settings = await getSettings(db);
    const [people, departments, programmes, projects, leaveTypes, holidays, unread] = await Promise.all([
      db.query('SELECT e.id, e.name, e.designation, e.role, e.manager_id, e.department_id, e.org_wide, e.daily_reports FROM employees e WHERE e.active ORDER BY e.name'),
      db.query('SELECT id, name FROM departments ORDER BY name'),
      db.query('SELECT id, name FROM programmes ORDER BY name'),
      db.query('SELECT id, name, location, programme_id, status, lead_id FROM projects ORDER BY name'),
      db.query('SELECT id, name, annual_quota, paid, allow_half_day, is_comp_off FROM leave_types WHERE active ORDER BY id'),
      db.query('SELECT date, name FROM holidays ORDER BY date'),
      db.val('SELECT COUNT(*) FROM notifications WHERE employee_id = $1 AND read_at IS NULL', [u.id]),
    ]);
    const me = await db.one('SELECT e.*, d.name AS department FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.id = $1', [u.id]);
    const assignable = u.isAll ? people.map((p) => p.id) : [u.id, ...u.teamIds];
    const pendingApprovals = u.isApprover ? await db.val("SELECT COUNT(*) FROM approvals WHERE status = 'pending' AND requester_id <> $1", [u.id]) : 0;
    res.json({
      me: { ...me, isApprover: u.isApprover, isAll: u.isAll, isManager: u.isAll || u.role === 'manager', teamIds: u.teamIds },
      people, departments, programmes, projects, leaveTypes, holidays, assignable, unread, pendingApprovals,
      settings: { org: settings.org, work: settings.work, features: settings.features, attendance: settings.attendance },
      channels: { email: ctx.channels.emailConfigured, whatsapp: ctx.channels.whatsappConfigured, push: ctx.channels.pushConfigured, vapidKey: cfg.vapid.publicKey || null },
      today: ctx.today(),
    });
  });

  /** Light poll every 30 s: counts and new critical alerts (for the ringtone). */
  r.get('/poll', async (req, res) => {
    const u = req.user; const since = Number(req.query.since) || 0;
    const unread = await db.val('SELECT COUNT(*) FROM notifications WHERE employee_id = $1 AND read_at IS NULL', [u.id]);
    const critical = await db.query('SELECT id, title, body, link FROM notifications WHERE employee_id = $1 AND critical AND read_at IS NULL AND id > $2 ORDER BY id LIMIT 5', [u.id, since]);
    const pending = u.isApprover ? await db.val("SELECT COUNT(*) FROM approvals WHERE status = 'pending' AND requester_id <> $1", [u.id]) : 0;
    res.json({ unread, critical, pendingApprovals: pending });
  });

  r.get('/notifications', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 40, 100);
    res.json(await db.query('SELECT id, kind, title, body, link, critical, read_at, created_at FROM notifications WHERE employee_id = $1 ORDER BY id DESC LIMIT $2', [req.user.id, limit]));
  });
  r.post('/notifications/read', async (req, res) => {
    const { ids, all } = parse(z.object({ ids: z.array(z.coerce.number().int()).optional(), all: bool.optional() }), req.body);
    if (all) await db.query('UPDATE notifications SET read_at = now() WHERE employee_id = $1 AND read_at IS NULL', [req.user.id]);
    else if (ids?.length) await db.query('UPDATE notifications SET read_at = now() WHERE employee_id = $1 AND read_at IS NULL AND id = ANY($2)', [req.user.id, ids]);
    res.json({ ok: true });
  });

  // Profile: employees may change only their own contact details and notification choices.
  r.patch('/me', async (req, res) => {
    const b = parse(z.object({ phone: textOpt(30), whatsapp: textOpt(30), emergency_contact: textOpt(200), address: textOpt(300), notify_email: bool, notify_whatsapp: bool, notify_inapp: bool }).partial(), req.body);
    const keys = Object.keys(b); if (!keys.length) throw bad('Nothing to update.');
    await db.query(`UPDATE employees SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1`, [req.user.id, ...keys.map((k) => b[k])]);
    res.json({ ok: true });
  });

  r.get('/push/key', (_req, res) => res.json({ key: cfg.vapid.publicKey || null }));
  r.post('/push/subscribe', async (req, res) => {
    const b = parse(z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(300), auth: z.string().max(100) }) }), req.body);
    await db.query('INSERT INTO push_subscriptions(employee_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET employee_id = EXCLUDED.employee_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth', [req.user.id, b.endpoint, b.keys.p256dh, b.keys.auth]);
    res.json({ ok: true });
  });
  return r;
}
