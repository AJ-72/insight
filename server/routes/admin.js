// Reports/dashboards/exports, settings, holidays, delivery log, backup, scheduler endpoint.
import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { requireAuth, requireAdmin, requireCeo } from '../lib/auth.js';
import { bad, conflict, forbidden, HttpError } from '../lib/errors.js';
import { parse, textReq, textOpt, date, time, id as idSchema } from '../lib/validate.js';
import { getSettings, saveSettings, DEFAULTS, calendar } from '../lib/settings.js';
import { reportList, runReport, dashboard } from '../services/reports.js';
import { toXlsx, toPdf } from '../services/export.js';
import { runTick } from '../services/reminders.js';
import { audit } from '../lib/audit.js';
import { pretty, dow } from '../lib/dates.js';
import { PUBLIC_HOLIDAYS, publicHolidayYears } from '../lib/publicHolidays.js';

export const BACKUP_TABLES = ['settings', 'holidays', 'departments', 'employees', 'programmes', 'projects', 'tasks', 'task_assignees', 'subtasks', 'subtask_comments', 'task_comments', 'deadline_changes', 'daily_plans', 'daily_plan_items', 'daily_reports', 'daily_report_tasks', 'leave_types', 'leave_balances', 'leave_requests', 'wfh_requests', 'weekend_work', 'approvals', 'approval_history', 'meetings', 'meeting_participants', 'meeting_actions', 'stories', 'notifications', 'push_subscriptions', 'audit_log', 'attendance'];

export async function buildBackup(db, { files = false } = {}) {
  const out = { app: 'insight-staff-tracker', version: 1, created_at: new Date().toISOString(), tables: {} };
  for (const t of BACKUP_TABLES) out.tables[t] = await db.query(`SELECT * FROM ${t}`);
  if (files) out.tables.attachments = (await db.query('SELECT * FROM attachments')).map((a) => ({ ...a, data: Buffer.from(a.data).toString('base64') }));
  else out.tables.attachments_index = await db.query('SELECT id, entity_type, entity_id, filename, mime, size, created_at FROM attachments');
  return out;
}

export default function adminRoutes(ctx) {
  const r = Router();
  const { db, cfg } = ctx;

  // ---- scheduler endpoint: protected by a secret, called by GitHub Actions / cron-job.org, or the Cloudflare Cron Trigger (cloudflare/src/worker.js) ----
  r.post('/cron/tick', async (req, res) => {
    const given = String(req.get('x-cron-secret') || '');
    const ok = cfg.cronSecret && given.length === cfg.cronSecret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(cfg.cronSecret));
    if (!ok) throw new HttpError(401, 'Invalid scheduler secret.');
    res.json(await runTick(ctx));
  });
  r.get('/cron/backup', async (req, res) => {
    const given = String(req.get('x-cron-secret') || '');
    const ok = cfg.cronSecret && given.length === cfg.cronSecret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(cfg.cronSecret));
    if (!ok) throw new HttpError(401, 'Invalid scheduler secret.');
    res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="insight-backup-${ctx.today()}.json"` });
    res.send(JSON.stringify(await buildBackup(db, { files: req.query.files === '1' })));
  });
  r.get('/health', async (_req, res) => { await db.val('SELECT 1'); res.json({ ok: true, db: db.kind }); });


  // ---- reports ----
  r.get('/reports', (_req, res) => res.json(reportList()));
  const filtersOf = (q) => { const f = {}; for (const k of ['period', 'date', 'from', 'to', 'employee', 'project', 'status']) if (q[k]) f[k] = String(q[k]); for (const k of ['date', 'from', 'to']) if (f[k]) parse(date, f[k]); return f; };
  const describeFilters = async (f) => {
    const parts = [];
    if (f.employee) parts.push('Employee: ' + ((await db.one('SELECT name FROM employees WHERE id = $1', [Number(f.employee)]))?.name || f.employee));
    if (f.project) parts.push('Project: ' + ((await db.one('SELECT name FROM projects WHERE id = $1', [Number(f.project)]))?.name || f.project));
    if (f.status) parts.push('Status: ' + f.status);
    if (f.from || f.to) parts.push(`${f.from ? pretty(f.from) : '…'} – ${f.to ? pretty(f.to) : '…'}`);
    if (f.period && !f.from && !f.to) parts.push('Period: ' + f.period + (f.date ? ' of ' + pretty(f.date) : ''));
    return parts.join(' · ');
  };
  r.get('/reports/:key', async (req, res) => {
    const f = filtersOf(req.query);
    const rep = await runReport(ctx, req.user, req.params.key, f); rep.filters_text = await describeFilters(f);
    res.json(rep);
  });
  r.get('/reports/:key/export', async (req, res) => {
    const f = filtersOf(req.query); const fmt = req.query.format;
    if (!['xlsx', 'pdf'].includes(fmt)) throw bad('Format must be xlsx or pdf.');
    const rep = await runReport(ctx, req.user, req.params.key, f); rep.filters_text = await describeFilters(f);
    const org = (await getSettings(db)).org.name;
    const buf = fmt === 'xlsx' ? await toXlsx(rep, org) : await toPdf(rep, org);
    await audit(db, 'report', null, 'exported', req.user.id, { key: req.params.key, format: fmt, filters: f });
    res.set({ 'Content-Type': fmt === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf', 'Content-Disposition': `attachment; filename="insight-${req.params.key}-${ctx.today()}.${fmt}"` });
    res.send(buf);
  });
  r.get('/dashboard', async (req, res) => res.json(await dashboard(ctx, req.user)));

  // ---- settings ----
  r.get('/settings', requireAdmin, async (_req, res) => res.json({ ...(await getSettings(db)), channels: { email: ctx.channels.emailConfigured, whatsapp: ctx.channels.whatsappConfigured, push: ctx.channels.pushConfigured } }));
  const chanSchema = z.object({ email: z.boolean(), whatsapp: z.boolean(), inapp: z.boolean() });
  r.put('/settings/work', requireAdmin, async (req, res) => {
    const b = parse(z.object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), start: time, end: time, backfill_days: z.coerce.number().int().min(0).max(14), window_hours: z.coerce.number().int().min(1).max(8) }), req.body);
    if (b.end <= b.start) throw bad('The end time must be after the start time.');
    await saveSettings(db, 'work', b); await audit(db, 'settings', null, 'work', req.user.id, b);
    res.json(await getSettings(db).then((s) => s.work));
  });
  r.put('/settings/reminders', requireAdmin, async (req, res) => {
    const item = z.object({ enabled: z.boolean(), time: time, channels: chanSchema, days_before: z.array(z.number().int().min(0).max(30)).max(6).optional(), critical_after_days: z.number().int().min(0).max(60).optional() }).partial();
    const b = parse(z.object(Object.fromEntries(Object.keys(DEFAULTS.reminders).map((k) => [k, item]))).partial(), req.body);
    const cur = (await getSettings(db)).reminders; const next = {};
    for (const k of Object.keys(cur)) next[k] = { ...cur[k], ...(b[k] || {}), channels: { ...cur[k].channels, ...(b[k]?.channels || {}) } };
    await saveSettings(db, 'reminders', next); await audit(db, 'settings', null, 'reminders', req.user.id);
    res.json(next);
  });
  r.put('/settings/org', requireCeo, async (req, res) => {
    const b = parse(z.object({ name: textReq(120) }), req.body);
    await saveSettings(db, 'org', b); res.json(b);
  });
  r.put('/settings/features', requireAdmin, async (req, res) => {
    const b = parse(z.object({ stories: z.boolean(), projects: z.boolean(), meetings: z.boolean(), wfh: z.boolean(), attendance: z.boolean().optional() }), req.body);
    await saveSettings(db, 'features', b);
    await audit(db, 'settings', null, 'features', req.user.id, b);
    res.json(b);
  });
  r.put('/settings/attendance', requireAdmin, async (req, res) => {
    const b = parse(z.object({ check_in_time: z.string().regex(/^\d{2}:\d{2}$/), require_report_before_checkout: z.boolean().optional() }).partial(), req.body);
    const cur = (await getSettings(db)).attendance || {};
    const next = { ...cur, ...b };
    await saveSettings(db, 'attendance', next);
    await audit(db, 'settings', null, 'attendance', req.user.id, b);
    res.json(next);
  });

  r.get('/holidays', async (_req, res) => res.json(await db.query('SELECT * FROM holidays ORDER BY date')));
  r.post('/holidays', requireAdmin, async (req, res) => {
    const b = parse(z.object({ date, name: textReq(120) }), req.body);
    try { res.status(201).json(await db.one('INSERT INTO holidays(date, name) VALUES ($1,$2) RETURNING *', [b.date, b.name])); } catch (e) { if (e.code === '23505') throw conflict('A holiday already exists on this date.'); throw e; }
  });
  // Built-in Kerala state and national holiday lists: the CEO reviews a year, then adds the chosen days.
  r.get('/holidays/presets', requireAdmin, async (req, res) => {
    const years = publicHolidayYears();
    const year = req.query.year ? Number(req.query.year) : years.find((y) => y >= Number(ctx.today().slice(0, 4))) ?? years[years.length - 1];
    const preset = PUBLIC_HOLIDAYS[year];
    if (!preset) throw bad(`No built-in holiday list for ${year}. Available years: ${years.join(', ')}.`);
    const cal = await calendar(db, await getSettings(db));
    res.json({ year, years, source: preset.source, items: preset.items.map((h) => ({ ...h, national: !!h.national, moon: !!h.moon, existing: cal.holidays.get(h.date) || null, weekly_off: !cal.workDays.has(dow(h.date)) })) });
  });
  r.post('/holidays/bulk', requireAdmin, async (req, res) => {
    const b = parse(z.object({ holidays: z.array(z.object({ date, name: textReq(120) })).min(1).max(100) }), req.body);
    const added = [];
    await db.tx(async (t) => {
      for (const h of b.holidays) { const row = await t.one('INSERT INTO holidays(date, name) VALUES ($1,$2) ON CONFLICT (date) DO NOTHING RETURNING *', [h.date, h.name]); if (row) added.push(row); }
      await audit(t, 'settings', null, 'holidays_bulk', req.user.id, { added: added.length, skipped: b.holidays.length - added.length });
    });
    res.status(201).json({ added: added.length, skipped: b.holidays.length - added.length });
  });
  r.delete('/holidays/:id', requireAdmin, async (req, res) => { await db.query('DELETE FROM holidays WHERE id = $1', [parse(idSchema, req.params.id)]); res.json({ ok: true }); });

  // ---- delivery log, manual run, test message ----
  r.get('/admin/outbox', requireAdmin, async (req, res) => {
    const rows = await db.query('SELECT o.id, o.channel, o.to_addr, o.subject, o.status, o.error, o.created_at, o.sent_at, e.name AS employee FROM outbox o LEFT JOIN employees e ON e.id = o.employee_id ORDER BY o.id DESC LIMIT 100');
    const stats = await db.query("SELECT channel, status, COUNT(*) AS n FROM outbox WHERE created_at > now() - INTERVAL '7 days' GROUP BY channel, status");
    res.json({ rows, stats });
  });
  r.post('/admin/run-reminders', requireAdmin, async (req, res) => {
    const out = await runTick(ctx, { force: req.body?.force === true });
    await audit(db, 'settings', null, 'run_reminders', req.user.id, out);
    res.json(out);
  });
  r.post('/admin/test-notification', requireAdmin, async (req, res) => {
    const ok = await ctx.notifier.notify({ to: req.user.id, kind: 'test', title: 'Test notification', body: 'If you can read this, notifications work. A critical alert plays a ringtone.', link: '#/', critical: req.body?.critical === true, dedupe: `test:${Date.now()}` });
    res.json({ ok });
  });
  r.get('/admin/audit', requireAdmin, async (req, res) => res.json(await db.query('SELECT a.id, a.entity, a.entity_id, a.action, a.details, a.created_at, e.name AS actor FROM audit_log a LEFT JOIN employees e ON e.id = a.actor_id ORDER BY a.id DESC LIMIT 200')));

  // ---- backup (CEO only) ----
  r.get('/admin/backup', requireCeo, async (req, res) => {
    await audit(db, 'system', null, 'backup_download', req.user.id);
    res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="insight-backup-${ctx.today()}.json"` });
    res.send(JSON.stringify(await buildBackup(db, { files: req.query.files === '1' })));
  });
  r.get('/admin/backup/xlsx', requireCeo, async (req, res) => {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const b = await buildBackup(db);
    for (const [name, rows] of Object.entries(b.tables)) {
      const ws = wb.addWorksheet(name.slice(0, 31));
      if (!rows.length) continue;
      const keys = Object.keys(rows[0]); ws.addRow(keys).font = { bold: true };
      for (const row of rows) ws.addRow(keys.map((k) => (row[k] !== null && typeof row[k] === 'object' && !(row[k] instanceof Date) ? JSON.stringify(row[k]) : row[k])));
    }
    await audit(db, 'system', null, 'backup_xlsx', req.user.id);
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="insight-all-data-${ctx.today()}.xlsx"` });
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });

  return r;
}
