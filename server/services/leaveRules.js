// Business rules for leave, WFH and weekend work (pure logic + checks against saved records).
import { bad, conflict } from '../lib/errors.js';
import { eachDate, pretty } from '../lib/dates.js';

/** Leave duration in days: working days only; half day = 0.5. */
export function leaveDays(cal, start, end, half = 'none') {
  if (end < start) throw bad('The end date cannot be before the start date.');
  if (start.slice(0, 4) !== end.slice(0, 4)) throw bad('Please apply separately for each calendar year.');
  if (half !== 'none') {
    if (start !== end) throw bad('Half-day leave must be for a single date.');
    if (!cal.isWorkingDay(start)) throw bad(`${pretty(start)} is not a working day (${cal.offReason(start)}).`);
    return 0.5;
  }
  const n = cal.workingDays(start, end);
  if (n === 0) throw bad('The selected dates have no working days (weekly off or holidays).');
  return n;
}

/** Throw if the dates overlap with an existing pending/approved leave or WFH of the employee. */
export async function assertNoOverlap(db, empId, start, end, { kind, half = 'none', excludeId = null }) {
  const leaves = await db.query(`SELECT id, start_date, end_date, half_day, status FROM leave_requests
      WHERE employee_id = $1 AND status IN ('pending','approved') AND start_date <= $3 AND end_date >= $2`, [empId, start, end]);
  for (const l of leaves) {
    if (kind === 'leave' && excludeId === l.id) continue;
    const sameDayHalves = kind === 'leave' && half !== 'none' && l.half_day !== 'none' && l.half_day !== half && start === end && l.start_date === l.end_date;
    if (sameDayHalves) continue;
    throw conflict(`This overlaps with a ${l.status} leave request (${pretty(l.start_date)}${l.end_date !== l.start_date ? ' to ' + pretty(l.end_date) : ''}).`);
  }
  if (kind === 'wfh' || kind === 'leave') {
    const wfh = await db.query(`SELECT id, start_date, end_date, status FROM wfh_requests
        WHERE employee_id = $1 AND status IN ('pending','approved') AND start_date <= $3 AND end_date >= $2`, [empId, start, end]);
    for (const w of wfh) {
      if (kind === 'wfh' && excludeId === w.id) continue;
      throw conflict(`This overlaps with a ${w.status} work-from-home request (${pretty(w.start_date)}${w.end_date !== w.start_date ? ' to ' + pretty(w.end_date) : ''}).`);
    }
  }
}

export async function leaveBalances(db, empId, year) {
  const types = await db.query('SELECT * FROM leave_types WHERE active ORDER BY id');
  const bal = await db.query('SELECT leave_type_id, allotted FROM leave_balances WHERE employee_id = $1 AND year = $2', [empId, year]);
  const usage = await db.query(`SELECT leave_type_id, status, SUM(days) AS days FROM leave_requests
      WHERE employee_id = $1 AND status IN ('approved','pending') AND EXTRACT(YEAR FROM start_date) = $2 GROUP BY leave_type_id, status`, [empId, year]);
  return types.map((t) => {
    const b = bal.find((x) => x.leave_type_id === t.id);
    const allotted = b ? b.allotted : t.annual_quota;
    const used = usage.find((u) => u.leave_type_id === t.id && u.status === 'approved')?.days || 0;
    const pending = usage.find((u) => u.leave_type_id === t.id && u.status === 'pending')?.days || 0;
    return { leave_type_id: t.id, name: t.name, paid: t.paid, check_balance: t.check_balance, is_comp_off: t.is_comp_off, allow_half_day: t.allow_half_day, allotted, used, pending, available: allotted - used - pending };
  });
}

export async function assertBalance(db, empId, type, days, year) {
  if (!type.check_balance) return;
  const b = (await leaveBalances(db, empId, year)).find((x) => x.leave_type_id === type.id);
  if (days > b.available) throw conflict(`Not enough ${type.name} balance. Available: ${b.available} day(s), requested: ${days}.`);
}

export { eachDate };
