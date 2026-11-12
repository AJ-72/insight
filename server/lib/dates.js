// Date helpers. Dates are 'YYYY-MM-DD' strings (calendar dates, no time zone problems).
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const toUtc = (s) => new Date(s + 'T00:00:00Z');
const fmt = (d) => d.toISOString().slice(0, 10);

export const addDays = (s, n) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const dow = (s) => toUtc(s).getUTCDay(); // 0 = Sunday
export const diffDays = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000); // b - a
export function* eachDate(from, to) { for (let d = from; d <= to; d = addDays(d, 1)) yield d; }
export const monthStart = (s) => s.slice(0, 8) + '01';
export const monthEnd = (s) => { const d = toUtc(s); return fmt(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))); };
export function addMonths(s, n) {
  const d = toUtc(s); const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return fmt(t);
}
export const weekStart = (s) => addDays(s, -((dow(s) + 6) % 7)); // Monday

/** Local calendar parts for an instant in a time zone. */
export function localParts(now, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export const todayIn = (tz, now = new Date()) => localParts(now, tz).date;
export const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Pretty date for messages: 12 Nov 2026 */
export const pretty = (s) => s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
