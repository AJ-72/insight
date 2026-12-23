import { eachDate, dow } from './dates.js';

const ch = (email = true, whatsapp = true, inapp = true) => ({ email, whatsapp, inapp });

export const DEFAULTS = {
  org: { name: 'Insight for Innovation' },
  work: { days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '17:30', backfill_days: 3, window_hours: 4 },
  features: { stories: true, projects: true, meetings: true, wfh: true, attendance: true },
  attendance: { check_in_time: '09:30', require_report_before_checkout: true },
  reminders: {
    morning_plan:     { label: 'Morning task planning', enabled: true, time: '09:30', channels: ch() },
    evening_update:   { label: 'Evening work update', enabled: true, time: '17:30', channels: ch() },
    deadline_upcoming:{ label: 'Upcoming deadlines', enabled: true, time: '09:00', days_before: [3, 1, 0], channels: ch(true, false, true) },
    overdue:          { label: 'Overdue tasks', enabled: true, time: '09:15', critical_after_days: 3, channels: ch(true, true, true) },
    missing_report:   { label: 'Missing daily report', enabled: true, time: '18:30', channels: ch() },
    approvals_pending:{ label: 'Pending approvals', enabled: true, time: '11:00', critical_after_days: 2, channels: ch() },
    request_events:   { label: 'Leave / WFH / request updates', enabled: true, time: '00:00', channels: ch() },
  },
};

const merge = (a, b) => {
  if (b === undefined || b === null) return a;
  if (typeof a !== 'object' || Array.isArray(a) || typeof b !== 'object' || Array.isArray(b)) return b;
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = k in a ? merge(a[k], b[k]) : b[k];
  return out;
};

export async function getSettings(db) {
  const rows = await db.query('SELECT key, value FROM settings');
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    org: merge(DEFAULTS.org, stored.org),
    work: merge(DEFAULTS.work, stored.work),
    features: merge(DEFAULTS.features, stored.features),
    attendance: merge(DEFAULTS.attendance, stored.attendance),
    reminders: merge(DEFAULTS.reminders, stored.reminders),
  };
}
export async function saveSettings(db, key, value) {
  await db.query('INSERT INTO settings(key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, JSON.stringify(value)]);
}

/** Calendar context: which dates are working days. */
export async function calendar(db, settings) {
  const holidays = new Map((await db.query('SELECT date, name FROM holidays')).map((h) => [h.date, h.name]));
  const workDays = new Set(settings.work.days);
  const isOffDay = (d) => !workDays.has(dow(d)) || holidays.has(d);
  const isWorkingDay = (d) => !isOffDay(d);
  const offReason = (d) => holidays.get(d) || (!workDays.has(dow(d)) ? 'Weekly off' : null);
  /** Working days between two dates inclusive. */
  const workingDays = (from, to) => { let n = 0; for (const d of eachDate(from, to)) if (isWorkingDay(d)) n++; return n; };
  return { holidays, workDays, isOffDay, isWorkingDay, offReason, workingDays };
}
