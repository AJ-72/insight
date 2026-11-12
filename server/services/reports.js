// Module 9: reports and dashboards. Every figure is calculated from saved records at request time.
import { scopeSql, isManagerial } from '../lib/auth.js';
import { taskVisible, meetingVisible } from '../lib/access.js';
import { addDays, eachDate, monthStart, monthEnd, weekStart, diffDays, pretty } from '../lib/dates.js';
import { getSettings, calendar } from '../lib/settings.js';
import { bad } from '../lib/errors.js';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

/** Resolve filters to a concrete date range. period = day | week | month | custom */
export function resolveRange(f, today) {
  const ref = f.date || today;
  if (f.from || f.to) return { from: f.from || addDays(f.to, -30), to: f.to || today };
  if (f.period === 'day') return { from: ref, to: ref };
  if (f.period === 'week') return { from: weekStart(ref), to: addDays(weekStart(ref), 6) };
  return { from: monthStart(ref), to: monthEnd(ref) };
}

function builder() {
  const params = [];
  return { params, p: (v) => { params.push(v); return `$${params.length}`; } };
}
const numFilter = (v) => (v === undefined || v === '' || v === null ? null : Number(v));

export const REPORTS = {
  period_summary: {
    title: 'Daily / weekly / monthly summary', description: 'Work, reporting and attendance for each employee in the chosen period.', filters: ['period', 'date', 'from', 'to', 'employee', 'project'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { from, to } = resolveRange(f, today); const cal = await calendar(ctx.db, await getSettings(ctx.db));
      const emps = await ctx.db.query(`SELECT e.id, e.name FROM employees e WHERE e.active AND ${scopeSql(u, 'e.id')} ${f.employee ? 'AND e.id = ' + Number(f.employee) : ''} ORDER BY e.name`);
      const proj = numFilter(f.project);
      const rows = [];
      for (const e of emps) {
        const q = async (sql, extra = []) => ctx.db.val(sql, [e.id, from, to, ...extra]);
        const completed = await q(`SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = $1 AND NOT t.is_template AND t.status = 'completed' AND t.completion_date BETWEEN $2 AND $3 ${proj ? 'AND t.project_id = ' + proj : ''}`);
        const touched = await q(`SELECT COUNT(DISTINCT rt.task_id) FROM daily_report_tasks rt JOIN daily_reports r ON r.id = rt.report_id JOIN tasks t ON t.id = rt.task_id WHERE r.employee_id = $1 AND r.report_date BETWEEN $2 AND $3 ${proj ? 'AND t.project_id = ' + proj : ''}`);
        const reports = await q('SELECT COUNT(*) FROM daily_reports WHERE employee_id = $1 AND report_date BETWEEN $2 AND $3');
        const leave = await q("SELECT COALESCE(SUM(days),0) FROM leave_requests WHERE employee_id = $1 AND status = 'approved' AND start_date <= $3 AND end_date >= $2");
        const wfh = await q("SELECT COALESCE(SUM(days),0) FROM wfh_requests WHERE employee_id = $1 AND status = 'approved' AND start_date <= $3 AND end_date >= $2");
        const wk = await q("SELECT COALESCE(SUM(COALESCE(actual_hours, planned_hours)),0) FROM weekend_work WHERE employee_id = $1 AND status = 'approved' AND work_date BETWEEN $2 AND $3");
        rows.push({ employee: e.name, working_days: cal.workingDays(from, to), tasks_completed: completed, tasks_worked_on: touched, reports: reports, leave_days: leave, wfh_days: wfh, weekend_hours: wk });
      }
      return { columns: [c('employee', 'Employee'), n('working_days', 'Working days'), n('tasks_completed', 'Tasks completed'), n('tasks_worked_on', 'Tasks worked on'), n('reports', 'Reports submitted'), n('leave_days', 'Leave days'), n('wfh_days', 'WFH days'), n('weekend_hours', 'Weekend hours')], rows, range: { from, to },
        summary: [['Period', `${pretty(from)} – ${pretty(to)}`], ['Tasks completed', sum(rows, 'tasks_completed')], ['Reports submitted', sum(rows, 'reports')]] };
    },
  },

  employee_tasks: {
    title: 'Employee-wise task completion', description: 'How many tasks each person has finished, is working on, or is late with.', filters: ['from', 'to', 'employee', 'project', 'status'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { params, p } = builder(); const w = [`NOT t.is_template`, scopeSql(u, 'ta.employee_id'), taskVisible(u, 't')];
      if (f.employee) w.push(`ta.employee_id = ${p(Number(f.employee))}`);
      if (f.project) w.push(`t.project_id = ${p(Number(f.project))}`);
      if (f.status) w.push(`t.status = ${p(String(f.status))}`);
      if (f.from) w.push(`COALESCE(t.deadline, t.start_date, t.created_at::date) >= ${p(f.from)}`);
      if (f.to) w.push(`COALESCE(t.deadline, t.start_date, t.created_at::date) <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT e.name AS employee, COUNT(*) AS total, COUNT(*) FILTER (WHERE t.status='completed') AS completed, COUNT(*) FILTER (WHERE t.status='in_progress') AS in_progress,
          COUNT(*) FILTER (WHERE t.status='not_started') AS not_started, COUNT(*) FILTER (WHERE t.status IN ('blocked','on_hold')) AS stuck,
          COUNT(*) FILTER (WHERE t.status<>'completed' AND t.deadline < '${today}') AS overdue,
          COUNT(*) FILTER (WHERE t.status='completed' AND t.deadline IS NOT NULL AND t.completion_date <= t.deadline) AS on_time,
          COUNT(*) FILTER (WHERE t.status='completed' AND t.deadline IS NOT NULL) AS completed_with_deadline,
          COALESCE(ROUND(AVG(t.progress)),0) AS avg_progress
        FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id WHERE ${w.join(' AND ')} GROUP BY e.id ORDER BY e.name`, params);
      rows.forEach((r) => { r.completion_rate = pct(r.completed, r.total); r.on_time_rate = pct(r.on_time, r.completed_with_deadline); });
      return { columns: [c('employee', 'Employee'), n('total', 'Assigned'), n('completed', 'Completed'), n('in_progress', 'In progress'), n('not_started', 'Not started'), n('stuck', 'Blocked / on hold'), n('overdue', 'Overdue'), p_('completion_rate', 'Completion %'), p_('on_time_rate', 'On-time %'), p_('avg_progress', 'Avg progress %')], rows,
        summary: [['Tasks', sum(rows, 'total')], ['Completed', sum(rows, 'completed')], ['Overdue', sum(rows, 'overdue')]] };
    },
  },

  project_progress: {
    title: 'Project-wise progress', description: 'Overall progress of each programme and project, from the tasks inside it.', filters: ['project', 'employee', 'status'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { params, p } = builder(); const w = [`NOT t.is_template`, taskVisible(u, 't')];
      if (f.employee) w.push(`EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${p(Number(f.employee))})`);
      if (f.status) w.push(`t.status = ${p(String(f.status))}`);
      const pw = f.project ? `AND p.id = ${p(Number(f.project))}` : '';
      const rows = await ctx.db.query(`SELECT COALESCE(pr.name, '—') AS programme, p.name AS project, p.location, l.name AS lead, p.status AS project_status, p.end_date,
          COUNT(t.id) AS tasks, COUNT(t.id) FILTER (WHERE t.status='completed') AS completed, COUNT(t.id) FILTER (WHERE t.status='in_progress') AS in_progress,
          COUNT(t.id) FILTER (WHERE t.status IN ('blocked','on_hold')) AS stuck, COUNT(t.id) FILTER (WHERE t.status<>'completed' AND t.deadline < '${today}') AS overdue,
          COALESCE(ROUND(AVG(t.progress)),0) AS progress,
          (SELECT COUNT(DISTINCT ta.employee_id) FROM task_assignees ta JOIN tasks t2 ON t2.id = ta.task_id WHERE t2.project_id = p.id AND NOT t2.is_template AND ${taskVisible(u, 't2')}) AS people,
          (SELECT COALESCE(SUM(COALESCE(w2.actual_hours, w2.planned_hours)),0) FROM weekend_work w2 WHERE w2.project_id = p.id AND w2.status='approved') AS weekend_hours
        FROM projects p LEFT JOIN programmes pr ON pr.id = p.programme_id LEFT JOIN employees l ON l.id = p.lead_id
        LEFT JOIN tasks t ON t.project_id = p.id AND ${w.join(' AND ')}
        WHERE TRUE ${pw} GROUP BY p.id, pr.name, l.name ${isManagerial(u) ? '' : 'HAVING COUNT(t.id) > 0'} ORDER BY pr.name NULLS LAST, p.name`, params);
      return { columns: [c('programme', 'Programme'), c('project', 'Project'), c('location', 'Location'), c('lead', 'Lead'), c('project_status', 'Status'), n('tasks', 'Tasks'), n('completed', 'Completed'), n('in_progress', 'In progress'), n('stuck', 'Blocked / hold'), n('overdue', 'Overdue'), p_('progress', 'Progress %'), n('people', 'People'), n('weekend_hours', 'Weekend hrs')], rows,
        summary: [['Projects', rows.length], ['Tasks', sum(rows, 'tasks')], ['Overdue', sum(rows, 'overdue')]] };
    },
  },

  project_employee: {
    title: 'Project × employee contribution', description: 'Who works on which project, and how far each person has progressed there.', filters: ['project', 'employee', 'from', 'to'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { params, p } = builder(); const w = [`NOT t.is_template`, scopeSql(u, 'ta.employee_id'), taskVisible(u, 't')];
      if (f.employee) w.push(`ta.employee_id = ${p(Number(f.employee))}`);
      if (f.project) w.push(`t.project_id = ${p(Number(f.project))}`);
      if (f.from) w.push(`COALESCE(t.deadline, t.start_date, t.created_at::date) >= ${p(f.from)}`);
      if (f.to) w.push(`COALESCE(t.deadline, t.start_date, t.created_at::date) <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT p.name AS project, COALESCE(p.location, '') AS location, e.name AS employee, COUNT(*) AS tasks, COUNT(*) FILTER (WHERE t.status='completed') AS completed,
          COUNT(*) FILTER (WHERE t.status<>'completed' AND t.deadline < '${today}') AS overdue, COALESCE(ROUND(AVG(t.progress)),0) AS progress
        FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id JOIN employees e ON e.id = ta.employee_id JOIN projects p ON p.id = t.project_id WHERE ${w.join(' AND ')} GROUP BY p.id, e.id ORDER BY p.name, e.name`, params);
      return { columns: [c('project', 'Project'), c('location', 'Location'), c('employee', 'Employee'), n('tasks', 'Tasks'), n('completed', 'Completed'), n('overdue', 'Overdue'), p_('progress', 'Avg progress %')], rows, summary: [['Rows', rows.length]] };
    },
  },

  pending_overdue: {
    title: 'Pending and overdue tasks', description: 'Every open task, with how many days it is late.', filters: ['employee', 'project', 'status', 'from', 'to'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { params, p } = builder(); const w = [`NOT t.is_template`, taskVisible(u, 't'), f.status ? `t.status = ${p(String(f.status))}` : "t.status <> 'completed'"];
      if (f.employee) w.push(`EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${p(Number(f.employee))})`);
      if (f.project) w.push(`t.project_id = ${p(Number(f.project))}`);
      if (f.from) w.push(`t.deadline >= ${p(f.from)}`);
      if (f.to) w.push(`t.deadline <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT t.code, t.title, p.name AS project, COALESCE((SELECT string_agg(e.name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id),'') AS assignees,
          t.priority, t.status, t.progress, t.deadline, GREATEST(0, '${today}'::date - t.deadline) AS days_overdue, t.delay_reason
        FROM tasks t JOIN projects p ON p.id = t.project_id WHERE ${w.join(' AND ')} ORDER BY days_overdue DESC, t.deadline NULLS LAST LIMIT 1000`, params);
      return { columns: [c('code', 'ID'), c('title', 'Task'), c('project', 'Project'), c('assignees', 'Assigned to'), c('priority', 'Priority'), c('status', 'Status'), p_('progress', 'Progress %'), d_('deadline', 'Deadline'), n('days_overdue', 'Days overdue'), c('delay_reason', 'Delay reason')], rows,
        summary: [['Open tasks', rows.length], ['Overdue', rows.filter((r) => r.days_overdue > 0).length]] };
    },
  },

  daily_compliance: {
    title: 'Daily reporting compliance', description: 'Who submitted their daily plan and report, and who did not.', filters: ['period', 'date', 'from', 'to', 'employee'],
    async run(ctx, u, f) {
      const today = ctx.today(); let { from, to } = resolveRange(f, today); if (to > today) to = today;
      const cal = await calendar(ctx.db, await getSettings(ctx.db));
      const emps = await ctx.db.query(`SELECT e.id, e.name, e.joining_date FROM employees e WHERE e.active AND e.daily_reports AND ${scopeSql(u, 'e.id')} ${f.employee ? 'AND e.id = ' + Number(f.employee) : ''} ORDER BY e.name`);
      const rows = [];
      for (const e of emps) {
        const reports = new Set((await ctx.db.query('SELECT report_date FROM daily_reports WHERE employee_id = $1 AND report_date BETWEEN $2 AND $3', [e.id, from, to])).map((r) => r.report_date));
        const plans = new Set((await ctx.db.query('SELECT plan_date FROM daily_plans WHERE employee_id = $1 AND plan_date BETWEEN $2 AND $3', [e.id, from, to])).map((r) => r.plan_date));
        const leaves = await ctx.db.query("SELECT start_date, end_date FROM leave_requests WHERE employee_id = $1 AND status = 'approved' AND half_day = 'none' AND start_date <= $3 AND end_date >= $2", [e.id, from, to]);
        let expected = 0, sub = 0, planned = 0; const missing = [];
        for (const d of eachDate(from, to)) {
          if (!cal.isWorkingDay(d) || (e.joining_date && d < e.joining_date) || leaves.some((l) => d >= l.start_date && d <= l.end_date)) continue;
          expected++; if (reports.has(d)) sub++; else missing.push(d); if (plans.has(d)) planned++;
        }
        rows.push({ employee: e.name, expected, plans: planned, reports: sub, missing: expected - sub, compliance: pct(sub, expected), missing_dates: missing.slice(-6).map(pretty).join(', ') });
      }
      return { columns: [c('employee', 'Employee'), n('expected', 'Working days'), n('plans', 'Plans submitted'), n('reports', 'Reports submitted'), n('missing', 'Reports missing'), p_('compliance', 'Compliance %'), c('missing_dates', 'Latest missing dates')], rows, range: { from, to },
        summary: [['Period', `${pretty(from)} – ${pretty(to)}`], ['Overall compliance', (pct(sum(rows, 'reports'), sum(rows, 'expected')) ?? '—') + '%']] };
    },
  },

  leave_attendance: {
    title: 'Leave and attendance summary', description: 'Leave taken by type, work-from-home, weekend work and days present. Present days = working days − leave days (no punch-in device is connected).', filters: ['period', 'date', 'from', 'to', 'employee'],
    async run(ctx, u, f) {
      const { from, to } = resolveRange(f, ctx.today()); const cal = await calendar(ctx.db, await getSettings(ctx.db));
      const types = await ctx.db.query('SELECT id, name FROM leave_types WHERE active ORDER BY id');
      const emps = await ctx.db.query(`SELECT e.id, e.name FROM employees e WHERE e.active AND ${scopeSql(u, 'e.id')} ${f.employee ? 'AND e.id = ' + Number(f.employee) : ''} ORDER BY e.name`);
      const wd = cal.workingDays(from, to); const rows = [];
      for (const e of emps) {
        const row = { employee: e.name, working_days: wd };
        let total = 0;
        for (const t of types) {
          // Only the days of a request that fall inside the period count (requests can straddle the period).
          const leaves = await ctx.db.query("SELECT start_date, end_date, half_day, days FROM leave_requests WHERE employee_id = $1 AND leave_type_id = $2 AND status = 'approved' AND start_date <= $4 AND end_date >= $3", [e.id, t.id, from, to]);
          let d = 0; for (const l of leaves) d += l.half_day !== 'none' ? 0.5 : cal.workingDays(l.start_date < from ? from : l.start_date, l.end_date > to ? to : l.end_date);
          row['lt_' + t.id] = d; total += d;
        }
        const wfhs = await ctx.db.query("SELECT start_date, end_date FROM wfh_requests WHERE employee_id = $1 AND status = 'approved' AND start_date <= $3 AND end_date >= $2", [e.id, from, to]);
        row.wfh_days = wfhs.reduce((s, w) => s + cal.workingDays(w.start_date < from ? from : w.start_date, w.end_date > to ? to : w.end_date), 0);
        row.leave_total = total; row.present = Math.max(0, wd - total);
        row.weekend_days = await ctx.db.val("SELECT COUNT(*) FROM weekend_work WHERE employee_id = $1 AND status = 'approved' AND work_date BETWEEN $2 AND $3", [e.id, from, to]);
        rows.push(row);
      }
      return { columns: [c('employee', 'Employee'), n('working_days', 'Working days'), ...types.map((t) => n('lt_' + t.id, t.name)), n('leave_total', 'Total leave'), n('present', 'Days present'), n('wfh_days', 'WFH days'), n('weekend_days', 'Weekend days worked')], rows, range: { from, to }, summary: [['Period', `${pretty(from)} – ${pretty(to)}`], ['Working days', wd], ['Total leave days', sum(rows, 'leave_total')]] };
    },
  },

  leave_history: {
    title: 'Leave history', description: 'Every leave application with its decision.', filters: ['from', 'to', 'employee', 'status'],
    async run(ctx, u, f) {
      const { params, p } = builder(); const w = [scopeSql(u, 'l.employee_id')];
      if (f.employee) w.push(`l.employee_id = ${p(Number(f.employee))}`);
      if (f.status) w.push(`l.status = ${p(String(f.status))}`);
      if (f.from) w.push(`l.end_date >= ${p(f.from)}`); if (f.to) w.push(`l.start_date <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT e.name AS employee, lt.name AS leave_type, l.start_date, l.end_date, l.half_day, l.days, l.reason, l.status, dec.name AS decided_by, l.decided_at::date AS decided_on, l.decision_comment
        FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types lt ON lt.id = l.leave_type_id LEFT JOIN employees dec ON dec.id = l.decided_by WHERE ${w.join(' AND ')} ORDER BY l.start_date DESC LIMIT 1000`, params);
      return { columns: [c('employee', 'Employee'), c('leave_type', 'Type'), d_('start_date', 'From'), d_('end_date', 'To'), c('half_day', 'Half day'), n('days', 'Days'), c('reason', 'Reason'), c('status', 'Status'), c('decided_by', 'Decided by'), d_('decided_on', 'Decided on'), c('decision_comment', 'Comment')], rows, summary: [['Requests', rows.length], ['Approved days', rows.filter((r) => r.status === 'approved').reduce((s, r) => s + r.days, 0)]] };
    },
  },

  wfh_weekend: {
    title: 'WFH and weekend work summary', description: 'Work-from-home requests and weekend work, with the actual work done.', filters: ['from', 'to', 'employee', 'project', 'status'],
    async run(ctx, u, f) {
      const a = builder(), b = builder();
      const wa = [scopeSql(u, 'w.employee_id')]; const wb = [scopeSql(u, 'w.employee_id')];
      if (f.employee) { wa.push(`w.employee_id = ${a.p(Number(f.employee))}`); wb.push(`w.employee_id = ${b.p(Number(f.employee))}`); }
      if (f.status) { wa.push(`w.status = ${a.p(String(f.status))}`); wb.push(`w.status = ${b.p(String(f.status))}`); }
      if (f.from) { wa.push(`w.end_date >= ${a.p(f.from)}`); wb.push(`w.work_date >= ${b.p(f.from)}`); }
      if (f.to) { wa.push(`w.start_date <= ${a.p(f.to)}`); wb.push(`w.work_date <= ${b.p(f.to)}`); }
      if (f.project) wb.push(`w.project_id = ${b.p(Number(f.project))}`);
      const wfh = f.project ? [] : await ctx.db.query(`SELECT e.name AS employee, 'Work from home' AS kind, w.start_date AS date_from, w.end_date AS date_to, w.days, NULL::numeric AS hours, NULL AS project, w.reason, w.planned_activities AS planned, w.actual_work AS actual, w.status
        FROM wfh_requests w JOIN employees e ON e.id = w.employee_id WHERE ${wa.join(' AND ')}`, a.params);
      const we = await ctx.db.query(`SELECT e.name AS employee, 'Weekend work' AS kind, w.work_date AS date_from, w.work_date AS date_to, 1 AS days, COALESCE(w.actual_hours, w.planned_hours) AS hours, p.name AS project, NULL AS reason, w.planned_work AS planned, w.deliverables AS actual, w.status
        FROM weekend_work w JOIN employees e ON e.id = w.employee_id JOIN projects p ON p.id = w.project_id WHERE ${wb.join(' AND ')}`, b.params);
      const rows = [...wfh, ...we].sort((x, y) => (x.date_from < y.date_from ? 1 : -1));
      return { columns: [c('employee', 'Employee'), c('kind', 'Type'), d_('date_from', 'From'), d_('date_to', 'To'), n('days', 'Days'), n('hours', 'Hours'), c('project', 'Project'), c('reason', 'Reason'), c('planned', 'Planned'), c('actual', 'Actual work / deliverables'), c('status', 'Status')], rows,
        summary: [['WFH days (approved)', wfh.filter((r) => r.status === 'approved').reduce((s, r) => s + r.days, 0)], ['Weekend hours (approved)', we.filter((r) => r.status === 'approved').reduce((s, r) => s + r.hours, 0)]] };
    },
  },

  meeting_actions: {
    title: 'Meeting action-point tracking', description: 'All action points from meetings, with their owners, deadlines and status.', filters: ['from', 'to', 'employee', 'project', 'status'],
    async run(ctx, u, f) {
      const today = ctx.today(); const { params, p } = builder(); const w = [meetingVisible(u, 'm')];
      const st = `CASE WHEN a.task_id IS NOT NULL THEN CASE t.status WHEN 'completed' THEN 'done' WHEN 'not_started' THEN 'open' ELSE 'in_progress' END ELSE a.status END`;
      if (f.employee) w.push(`a.responsible_id = ${p(Number(f.employee))}`); else w.push(`(a.responsible_id IS NULL OR ${scopeSql(u, 'a.responsible_id')} OR m.created_by = ${Number(u.id)})`);
      if (f.project) w.push(`m.project_id = ${p(Number(f.project))}`);
      if (f.status) w.push(`(${st}) = ${p(String(f.status))}`);
      if (f.from) w.push(`m.meeting_date >= ${p(f.from)}`); if (f.to) w.push(`m.meeting_date <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT m.title AS meeting, m.meeting_date, COALESCE(pj.name, '') AS project, a.description AS action, COALESCE(e.name, 'Unassigned') AS responsible, a.deadline, ${st} AS status,
          CASE WHEN a.task_id IS NULL THEN 'No' ELSE t.code END AS task, GREATEST(0, CASE WHEN ${st} <> 'done' THEN '${today}'::date - a.deadline ELSE 0 END) AS days_overdue
        FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id LEFT JOIN projects pj ON pj.id = m.project_id LEFT JOIN employees e ON e.id = a.responsible_id LEFT JOIN tasks t ON t.id = a.task_id
        WHERE ${w.join(' AND ')} ORDER BY (${st} = 'done'), a.deadline NULLS LAST LIMIT 1000`, params);
      return { columns: [c('meeting', 'Meeting'), d_('meeting_date', 'Meeting date'), c('project', 'Project'), c('action', 'Action point'), c('responsible', 'Responsible'), d_('deadline', 'Deadline'), c('status', 'Status'), c('task', 'Task'), n('days_overdue', 'Days overdue')], rows,
        summary: [['Action points', rows.length], ['Done', rows.filter((r) => r.status === 'done').length], ['Overdue', rows.filter((r) => r.days_overdue > 0).length]] };
    },
  },

  stories: {
    title: 'Field stories', description: 'Stories collected from volunteers, parents, beneficiaries and partners. Names are hidden when consent was not recorded.', filters: ['from', 'to', 'employee', 'project'],
    async run(ctx, u, f) {
      const { params, p } = builder(); const w = [scopeSql(u, 's.recorded_by')];
      if (f.employee) w.push(`s.recorded_by = ${p(Number(f.employee))}`);
      if (f.project) w.push(`s.project_id = ${p(Number(f.project))}`);
      if (f.from) w.push(`s.story_date >= ${p(f.from)}`); if (f.to) w.push(`s.story_date <= ${p(f.to)}`);
      const rows = await ctx.db.query(`SELECT s.story_date, COALESCE(p.name, '') AS project, s.person_type, CASE WHEN s.consent THEN COALESCE(s.person_name, '') ELSE '(consent not recorded)' END AS person, COALESCE(s.place, '') AS place, s.title, s.story, s.quote, s.outcome, s.follow_up, CASE WHEN s.consent THEN 'Yes' ELSE 'No' END AS consent, e.name AS recorded_by
        FROM stories s JOIN employees e ON e.id = s.recorded_by LEFT JOIN projects p ON p.id = s.project_id WHERE ${w.join(' AND ')} ORDER BY s.story_date DESC LIMIT 1000`, params);
      return { columns: [d_('story_date', 'Date'), c('project', 'Project'), c('person_type', 'Person type'), c('person', 'Person'), c('place', 'Place'), c('title', 'Title'), c('story', 'Story'), c('quote', 'Quote'), c('outcome', 'Outcome'), c('follow_up', 'Follow-up'), c('consent', 'Consent'), c('recorded_by', 'Recorded by')], rows,
        summary: [['Stories', rows.length], ['With consent', rows.filter((r) => r.consent === 'Yes').length]] };
    },
  },

  approvals: {
    title: 'Approval status', description: 'All requests, who decided them and how long it took.', filters: ['from', 'to', 'employee', 'status'],
    async run(ctx, u, f) {
      const { params, p } = builder(); const w = [u.isApprover ? 'TRUE' : scopeSql(u, 'a.requester_id')];
      if (f.employee) w.push(`a.requester_id = ${p(Number(f.employee))}`);
      if (f.status) w.push(`a.status = ${p(String(f.status))}`);
      if (f.from) w.push(`a.created_at >= ${p(f.from)}`); if (f.to) w.push(`a.created_at < (${p(f.to)}::date + 1)`);
      const rows = await ctx.db.query(`SELECT a.type, e.name AS requester, a.title, a.summary, a.status, a.created_at::date AS requested_on, dec.name AS approver, a.decided_at::date AS decided_on,
          CASE WHEN a.decided_at IS NULL THEN NULL ELSE GREATEST(0, a.decided_at::date - a.created_at::date) END AS days_to_decide, a.decision_comment
        FROM approvals a JOIN employees e ON e.id = a.requester_id LEFT JOIN employees dec ON dec.id = a.decided_by WHERE ${w.join(' AND ')} ORDER BY a.created_at DESC LIMIT 1000`, params);
      return { columns: [c('type', 'Type'), c('requester', 'Requested by'), c('title', 'Request'), c('status', 'Status'), d_('requested_on', 'Requested'), c('approver', 'Decided by'), d_('decided_on', 'Decided'), n('days_to_decide', 'Days to decide'), c('decision_comment', 'Comment')], rows,
        summary: [['Pending', rows.filter((r) => r.status === 'pending').length], ['Approved', rows.filter((r) => r.status === 'approved').length], ['Rejected', rows.filter((r) => r.status === 'rejected').length]] };
    },
  },
};

const c = (key, label) => ({ key, label, type: 'text' });
const n = (key, label) => ({ key, label, type: 'number' });
const p_ = (key, label) => ({ key, label, type: 'percent' });
const d_ = (key, label) => ({ key, label, type: 'date' });
const sum = (rows, k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);

export const reportList = () => Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title, description: r.description, filters: r.filters }));

export async function runReport(ctx, user, key, filters) {
  const def = REPORTS[key];
  if (!def) throw bad('Unknown report.');
  const data = await def.run(ctx, user, filters || {});
  return { key, title: def.title, description: def.description, generated_at: new Date().toISOString(), ...data };
}

// ------------------------------------------------------------------ dashboards
export async function dashboard(ctx, user) {
  const { db } = ctx; const today = ctx.today(); const cal = await calendar(db, await getSettings(db));
  const kind = user.isAll ? 'ceo' : user.role === 'manager' ? 'manager' : 'employee';
  const sc = scopeSql(user, 'ta.employee_id'); const vis = taskVisible(user, 't');
  const out = { kind, today, isWorkingDay: cal.isWorkingDay(today), offReason: cal.offReason(today) };
  const mStart = monthStart(today);

  out.status = await db.query(`SELECT t.status, COUNT(*) AS n FROM tasks t WHERE NOT t.is_template AND ${vis} AND ${kind === 'employee' ? 'EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ' + user.id + ')' : 'TRUE'} GROUP BY t.status`);
  const scopedTask = kind === 'employee' ? `EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${user.id})` : 'TRUE';
  out.kpi = {
    open: await db.val(`SELECT COUNT(*) FROM tasks t WHERE NOT t.is_template AND t.status <> 'completed' AND ${vis} AND ${scopedTask}`),
    overdue: await db.val(`SELECT COUNT(*) FROM tasks t WHERE NOT t.is_template AND t.status <> 'completed' AND t.deadline < $1 AND ${vis} AND ${scopedTask}`, [today]),
    due_week: await db.val(`SELECT COUNT(*) FROM tasks t WHERE NOT t.is_template AND t.status <> 'completed' AND t.deadline BETWEEN $1 AND $2 AND ${vis} AND ${scopedTask}`, [today, addDays(today, 7)]),
    completed_month: await db.val(`SELECT COUNT(*) FROM tasks t WHERE NOT t.is_template AND t.status = 'completed' AND t.completion_date >= $1 AND ${vis} AND ${scopedTask}`, [mStart]),
    to_verify: user.role === 'employee' && !user.isAll ? 0 : await db.val(`SELECT COUNT(*) FROM tasks t WHERE NOT t.is_template AND t.verification_status = 'pending' AND ${vis} AND NOT EXISTS (SELECT 1 FROM task_assignees x WHERE x.task_id = t.id AND x.employee_id = ${user.id})`),
  };
  out.overdueTasks = await db.query(`${(await import('./tasks.js')).TASK_SELECT(today)} WHERE NOT t.is_template AND t.status <> 'completed' AND t.deadline < $1 AND ${vis} AND ${scopedTask} ORDER BY t.deadline LIMIT 8`, [today]);
  out.dueSoon = await db.query(`${(await import('./tasks.js')).TASK_SELECT(today)} WHERE NOT t.is_template AND t.status <> 'completed' AND t.deadline BETWEEN $1 AND $2 AND ${vis} AND ${scopedTask} ORDER BY t.deadline LIMIT 8`, [today, addDays(today, 7)]);

  // projects (overall progress) — same data an employee's tasks roll up into
  out.projects = await db.query(`SELECT p.id, p.name, p.location, COALESCE(pr.name,'') AS programme, COUNT(t.id) AS tasks, COUNT(t.id) FILTER (WHERE t.status='completed') AS completed,
      COUNT(t.id) FILTER (WHERE t.status<>'completed' AND t.deadline < $1) AS overdue, COALESCE(ROUND(AVG(t.progress)),0) AS progress
    FROM projects p LEFT JOIN programmes pr ON pr.id = p.programme_id JOIN tasks t ON t.project_id = p.id AND NOT t.is_template AND ${vis} AND ${scopedTask}
    WHERE p.status <> 'completed' GROUP BY p.id, pr.name ORDER BY overdue DESC, p.name LIMIT 12`, [today]);

  if (kind !== 'employee') {
    const people = await db.query(`SELECT e.id, e.name, e.designation, e.daily_reports,
        (SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = e.id AND NOT t.is_template AND t.status <> 'completed') AS open,
        (SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = e.id AND NOT t.is_template AND t.status <> 'completed' AND t.deadline < $1) AS overdue,
        (SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = e.id AND NOT t.is_template AND t.status = 'completed' AND t.completion_date >= $2) AS done_month,
        EXISTS (SELECT 1 FROM daily_plans x WHERE x.employee_id = e.id AND x.plan_date = $1) AS plan_today,
        EXISTS (SELECT 1 FROM daily_reports x WHERE x.employee_id = e.id AND x.report_date = $1) AS report_today,
        EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND $1 BETWEEN l.start_date AND l.end_date) AS on_leave,
        EXISTS (SELECT 1 FROM wfh_requests w WHERE w.employee_id = e.id AND w.status = 'approved' AND $1 BETWEEN w.start_date AND w.end_date) AS wfh_today
      FROM employees e WHERE e.active AND ${scopeSql(user, 'e.id')} AND e.id <> $3 ORDER BY overdue DESC, e.name`, [today, mStart, user.id]);
    out.people = people;
    const eligible = people.filter((x) => x.daily_reports && !x.on_leave);
    out.compliance = { expected: cal.isWorkingDay(today) ? eligible.length : 0, plans: eligible.filter((x) => x.plan_today).length, reports: eligible.filter((x) => x.report_today).length, missing: eligible.filter((x) => !x.report_today).map((x) => x.name) };
    out.onLeave = people.filter((x) => x.on_leave).map((x) => x.name);
    out.wfhToday = people.filter((x) => x.wfh_today).map((x) => x.name);
    // 14-day reporting trend
    const from = addDays(today, -13);
    const counts = await db.query(`SELECT report_date, COUNT(*) AS n FROM daily_reports r WHERE report_date BETWEEN $1 AND $2 AND ${scopeSql(user, 'r.employee_id')} AND r.employee_id <> $3 GROUP BY report_date`, [from, today, user.id]);
    out.trend = [...eachDate(from, today)].filter((d) => cal.isWorkingDay(d)).map((d) => ({ date: d, submitted: counts.find((c2) => c2.report_date === d)?.n || 0, expected: people.filter((x) => x.daily_reports).length }));
    out.support = await db.query(`SELECT r.id, r.report_date, e.name, r.support_details FROM daily_reports r JOIN employees e ON e.id = r.employee_id WHERE r.support_needed AND r.report_date >= $1 AND ${scopeSql(user, 'r.employee_id')} AND r.employee_id <> $2 ORDER BY r.report_date DESC LIMIT 6`, [addDays(today, -3), user.id]);
    out.weekendUpcoming = await db.query(`SELECT w.id, e.name, w.work_date, w.planned_hours, p.name AS project FROM weekend_work w JOIN employees e ON e.id = w.employee_id JOIN projects p ON p.id = w.project_id WHERE w.status = 'approved' AND w.work_date >= $1 AND ${scopeSql(user, 'w.employee_id')} ORDER BY w.work_date LIMIT 6`, [today]);
  }

  // approvals: approvers see the queue, everyone sees their own requests
  out.approvals = {
    queue: user.isApprover ? await db.val("SELECT COUNT(*) FROM approvals WHERE status = 'pending' AND requester_id <> $1", [user.id]) : null,
    queueTop: user.isApprover ? await db.query("SELECT a.id, a.type, a.title, a.created_at, e.name AS requester FROM approvals a JOIN employees e ON e.id = a.requester_id WHERE a.status = 'pending' AND a.requester_id <> $1 ORDER BY a.created_at LIMIT 5", [user.id]) : [],
    mine: await db.query("SELECT status, COUNT(*) AS n FROM approvals WHERE requester_id = $1 GROUP BY status", [user.id]),
    team: isManagerial(user) ? await db.query(`SELECT status, COUNT(*) AS n FROM approvals a WHERE ${scopeSql(user, 'a.requester_id')} AND a.requester_id <> ${user.id} GROUP BY status`) : [],
  };
  out.meetingActions = await db.one(`SELECT COUNT(*) FILTER (WHERE s <> 'done') AS open, COUNT(*) FILTER (WHERE s <> 'done' AND deadline < $1) AS overdue FROM (
      SELECT a.deadline, CASE WHEN a.task_id IS NOT NULL THEN CASE t.status WHEN 'completed' THEN 'done' WHEN 'not_started' THEN 'open' ELSE 'in_progress' END ELSE a.status END AS s
      FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id LEFT JOIN tasks t ON t.id = a.task_id WHERE ${meetingVisible(user, 'm')} ${kind === 'employee' ? 'AND a.responsible_id = ' + user.id : ''}) q`, [today]);
  out.stories = await db.one(`SELECT COUNT(*) AS n FROM stories s WHERE s.story_date >= $1 AND ${scopeSql(user, 's.recorded_by')}`, [mStart]);
  out.weekendHours = await db.val(`SELECT COALESCE(SUM(COALESCE(actual_hours, planned_hours)),0) FROM weekend_work w WHERE status = 'approved' AND work_date >= $1 AND ${scopeSql(user, 'w.employee_id')}`, [mStart]);

  // personal block (everyone)
  out.me = {
    plan: !!(await db.one('SELECT 1 AS ok FROM daily_plans WHERE employee_id = $1 AND plan_date = $2', [user.id, today])),
    report: !!(await db.one('SELECT 1 AS ok FROM daily_reports WHERE employee_id = $1 AND report_date = $2', [user.id, today])),
    reportsRequired: user.daily_reports,
    leave: await (await import('./leaveRules.js')).leaveBalances(db, user.id, Number(today.slice(0, 4))),
    upcoming: await db.query(`SELECT 'Leave' AS kind, start_date, end_date, status FROM leave_requests WHERE employee_id = $1 AND status IN ('pending','approved') AND end_date >= $2
        UNION ALL SELECT 'Work from home', start_date, end_date, status FROM wfh_requests WHERE employee_id = $1 AND status IN ('pending','approved') AND end_date >= $2
        UNION ALL SELECT 'Weekend work', work_date, work_date, status FROM weekend_work WHERE employee_id = $1 AND status IN ('pending','approved') AND work_date >= $2 ORDER BY start_date LIMIT 6`, [user.id, today]),
  };
  return out;
}

export { diffDays };
