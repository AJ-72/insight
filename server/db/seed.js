// Demo data for testing. All people and records are fictional. Run: npm run seed
// Dates are relative to "today", so the demo always looks current.
import { fileURLToPath } from 'node:url';
import { addDays, dow, todayIn, pretty } from '../lib/dates.js';
import { ensureBaseline } from './init.js';

const HOLIDAYS = [['2026-10-02', 'Gandhi Jayanti'], ['2026-11-08', 'Diwali'], ['2026-12-25', 'Christmas'], ['2027-01-26', 'Republic Day']];

export async function seedDemo(db, today = todayIn('Asia/Kolkata')) {
  if (await db.val('SELECT COUNT(*) FROM employees')) throw new Error('The database already has employees. Seed an empty database only.');
  await ensureBaseline(db);
  const d = (n) => addDays(today, n);
  const holidaySet = new Set(HOLIDAYS.map((h) => h[0]));
  const isWork = (s) => dow(s) !== 0 && !holidaySet.has(s);
  const workdaysBack = (n) => { const out = []; let x = today; while (out.length < n) { x = addDays(x, -1); if (isWork(x)) out.push(x); } return out; };
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  for (const [date, name] of HOLIDAYS) await db.query('INSERT INTO holidays(date, name) VALUES ($1,$2)', [date, name]);
  const dept = {};
  for (const n of ['Management', 'Programmes', 'Education', 'Finance & Admin', 'Communications']) dept[n] = (await db.one('INSERT INTO departments(name) VALUES ($1) RETURNING id', [n])).id;

  // ---------- people ----------
  const E = {};
  const people = [
    ['meera', 'Dr. Meera Nair', 'meera.nair@example.org', 'Chief Executive Officer', 'Management', 'ceo', false, null, false, '2015-04-01', '9847000001'],
    ['rahul', 'Rahul Menon', 'rahul.menon@example.org', 'Operations Manager', 'Management', 'manager', true, 'meera', true, '2017-06-12', '9847000002'],
    ['anitha', 'Anitha Kumar', 'anitha.kumar@example.org', 'Field Programme Manager', 'Programmes', 'manager', false, 'meera', true, '2018-02-05', '9847000003'],
    ['vivek', 'Vivek Pillai', 'vivek.pillai@example.org', 'Education Manager', 'Education', 'manager', false, 'meera', true, '2019-07-01', '9847000004'],
    ['suresh', 'Suresh Babu', 'suresh.babu@example.org', 'Field Coordinator, Kozhikode', 'Programmes', 'employee', false, 'anitha', true, '2020-01-15', '9847000005'],
    ['fathima', 'Fathima Rasheed', 'fathima.rasheed@example.org', 'Community Mobiliser', 'Programmes', 'employee', false, 'anitha', true, '2021-03-10', '9847000006'],
    ['joseph', 'Joseph Mathew', 'joseph.mathew@example.org', 'M&E Officer', 'Programmes', 'employee', false, 'anitha', true, '2021-09-01', '9847000007'],
    ['divya', 'Divya Nambiar', 'divya.nambiar@example.org', 'Education Officer', 'Education', 'employee', false, 'vivek', true, '2022-06-20', '9847000008'],
    ['arjun', 'Arjun Das', 'arjun.das@example.org', 'Volunteer Coordinator', 'Education', 'employee', false, 'vivek', true, '2023-01-09', '9847000009'],
    ['lakshmi', 'Lakshmi Iyer', 'lakshmi.iyer@example.org', 'Finance & Admin Officer', 'Finance & Admin', 'employee', false, 'rahul', true, '2022-11-14', '9847000010'],
    ['nikhil', 'Nikhil Raj', 'nikhil.raj@example.org', 'Communications Executive', 'Communications', 'employee', false, 'rahul', true, '2024-02-01', '9847000011'],
  ];
  for (const [key, name, email, desig, dp, role, orgWide, , rep, join, phone] of people) {
    E[key] = (await db.one('INSERT INTO employees(name, email, designation, department_id, role, org_wide, daily_reports, joining_date, phone, whatsapp) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id', [name, email, desig, dept[dp], role, orgWide, rep, join, '+91' + phone])).id;
  }
  for (const p of people) if (p[7]) await db.query('UPDATE employees SET manager_id = $1 WHERE id = $2', [E[p[7]], E[p[0]]]);

  // ---------- programmes and projects ----------
  const P = {}; const PR = {};
  for (const [k, n, ds] of [['edu', 'Education for All', 'Learning centres, school support and volunteers'], ['health', 'Community Health', 'Health camps and awareness'], ['live', 'Livelihoods', 'Women’s livelihood and skills']]) PR[k] = (await db.one('INSERT INTO programmes(name, description) VALUES ($1,$2) RETURNING id', [n, ds])).id;
  for (const [k, n, prog, loc, lead, st, en] of [
    ['koz', 'Kozhikode Learning Centres', 'edu', 'Kozhikode', 'anitha', d(-120), d(120)],
    ['way', 'Wayanad Tribal Education', 'edu', 'Wayanad', 'vivek', d(-90), d(150)],
    ['mal', 'Malappuram Health Camps', 'health', 'Malappuram', 'anitha', d(-60), d(60)],
    ['thr', 'Women’s Livelihood Thrissur', 'live', 'Thrissur', 'anitha', d(-30), d(200)],
  ]) P[k] = (await db.one('INSERT INTO projects(name, programme_id, location, lead_id, start_date, end_date, status) VALUES ($1,$2,$3,$4,$5,$6,\'active\') RETURNING id', [n, PR[prog], loc, E[lead], st, en])).id;
  P.gen = (await db.one("SELECT id FROM projects WHERE name = 'General / Administration'")).id;

  // ---------- tasks ----------
  const T = {};
  const task = async (key, title, project, who, priority, startOff, deadOff, status, progress, by, extra = {}) => {
    const done = status === 'completed';
    const row = await db.one(`INSERT INTO tasks(title, description, project_id, priority, start_date, deadline, original_deadline, status, progress, completion_date, delay_reason, verification_status, verified_by, verified_at, created_by, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() - interval '20 days') RETURNING id`,
      [title, extra.description || null, P[project], priority, startOff === null ? null : d(startOff), deadOff === null ? null : d(deadOff), status, progress, done ? d(extra.doneOff ?? deadOff ?? -1) : null, extra.delay || null,
        done ? (extra.verified === false ? 'pending' : 'verified') : 'not_required', done && extra.verified !== false ? E[by] : null, done && extra.verified !== false ? new Date().toISOString() : null, E[by]]);
    T[key] = row.id;
    for (const w of who) await db.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [row.id, E[w]]);
  };
  await task('koz1', 'Enrol 40 new children at Beypore centre', 'koz', ['suresh', 'fathima'], 'high', -30, -3, 'in_progress', 70, 'anitha', { description: 'Door-to-door survey, parent meetings and registration.' });
  await task('koz2', 'Procure books and stationery for 6 centres', 'koz', ['lakshmi'], 'medium', -20, -9, 'in_progress', 60, 'rahul', { delay: 'Supplier quotation delayed by one week.' });
  await task('koz3', 'Monthly attendance report – Kozhikode centres', 'koz', ['suresh'], 'medium', -7, 2, 'in_progress', 40, 'anitha');
  await task('koz4', 'Train 12 volunteer teachers', 'koz', ['arjun', 'divya'], 'high', -15, 6, 'in_progress', 50, 'vivek');
  await task('koz5', 'Set up learning corner at Feroke centre', 'koz', ['suresh'], 'low', -40, -25, 'completed', 100, 'anitha', { doneOff: -26 });
  await task('koz6', 'Baseline learning assessment – Grade 3 to 5', 'koz', ['joseph'], 'high', -25, -10, 'completed', 100, 'anitha', { doneOff: -8, delay: 'Schools closed for exams; assessment moved by two days.' });
  await task('koz7', 'Prepare Kozhikode quarterly donor update', 'koz', ['nikhil', 'joseph'], 'high', -5, 4, 'not_started', 0, 'anitha');
  await task('way1', 'Home visits for 25 dropout students', 'way', ['fathima'], 'critical', -20, -2, 'blocked', 35, 'vivek', { delay: 'Road to two hamlets closed after landslide. Waiting for forest dept permission.' });
  await task('way2', 'Develop bilingual worksheets (Malayalam–Paniya)', 'way', ['divya'], 'medium', -18, 5, 'in_progress', 55, 'vivek');
  await task('way3', 'Community meeting with Oorukoottam leaders', 'way', ['anitha', 'fathima'], 'medium', -3, 1, 'in_progress', 20, 'anitha');
  await task('way4', 'Print and distribute worksheets', 'way', ['arjun'], 'medium', 3, 12, 'not_started', 0, 'vivek');
  await task('mal1', 'Organise eye-check camp at Tirur', 'mal', ['anitha', 'suresh'], 'high', -14, 3, 'in_progress', 80, 'anitha');
  await task('mal2', 'Book doctors and optometrists for camp', 'mal', ['fathima'], 'high', -14, -6, 'completed', 100, 'anitha', { doneOff: -7 });
  await task('mal3', 'Camp beneficiary register and follow-up sheet', 'mal', ['joseph'], 'medium', -10, 5, 'in_progress', 30, 'anitha');
  await task('mal4', 'Health camp photo and video documentation', 'mal', ['nikhil'], 'low', 2, 8, 'not_started', 0, 'rahul');
  await task('thr1', 'Select 30 women for tailoring training', 'thr', ['fathima', 'suresh'], 'high', -12, -1, 'in_progress', 85, 'anitha');
  await task('thr2', 'Procure 15 sewing machines', 'thr', ['lakshmi'], 'high', -10, 7, 'on_hold', 25, 'rahul', { delay: 'Waiting for donor fund release.' });
  await task('thr3', 'Design 3-month training curriculum', 'thr', ['divya', 'joseph'], 'medium', -8, 9, 'in_progress', 45, 'anitha');
  await task('thr4', 'Launch event for tailoring programme', 'thr', ['nikhil', 'arjun'], 'medium', 5, 20, 'not_started', 0, 'anitha');
  await task('gen1', 'Annual FCRA return filing', 'gen', ['lakshmi'], 'critical', -15, 3, 'in_progress', 75, 'rahul');
  await task('gen2', 'Update staff leave policy document', 'gen', ['lakshmi', 'rahul'], 'low', -10, 14, 'in_progress', 30, 'meera');
  await task('gen3', 'Website: publish October stories', 'gen', ['nikhil'], 'medium', -6, 0, 'in_progress', 60, 'rahul');
  await task('gen4', 'Renew office internet and phone contracts', 'gen', ['lakshmi'], 'low', -20, -12, 'completed', 100, 'rahul', { doneOff: -13 });
  await task('gen5', 'Board meeting presentation', 'gen', ['rahul', 'nikhil'], 'high', -4, 8, 'in_progress', 35, 'meera');
  await task('gen6', 'Collect monthly utility bills', 'gen', ['lakshmi'], 'low', -2, -1, 'completed', 100, 'rahul', { doneOff: -1, verified: false });
  await task('gen7', 'Staff training calendar for next quarter', 'gen', ['rahul'], 'medium', 0, 15, 'not_started', 0, 'meera');

  // sub-tasks
  const st = (task, title, assignee, description, dd) => db.query(`INSERT INTO subtasks(task_id, title, description, assignee_id, status, created_by, due_date) VALUES ($1,$2,$3,$4,'pending',$5,$6)`, [T[task], title, description || '', E[assignee] || null, E.meera, dd || null]);
  await st('koz1', 'Prepare door-to-door survey forms', 'suresh', 'Design and print survey forms for 40 households.', d(7));
  await st('koz1', 'Conduct parent meetings at 3 centres', 'fathima', 'Schedule and conduct meetings to explain enrolment benefits.', d(10));
  await st('koz1', 'Compile enrolment data in spreadsheet', 'joseph', 'Enter all collected data in the master spreadsheet.');

  // recurring series + two generated instances
  const tpl = await db.one(`INSERT INTO tasks(title, description, project_id, priority, start_date, deadline, original_deadline, status, progress, recurrence, recur_interval, is_template, created_by)
    VALUES ('Weekly centre visit report', 'Visit centres and file the weekly report.', $1, 'medium', $2, $3, $3, 'not_started', 0, 'weekly', 1, true, $4) RETURNING id`, [P.koz, d(-14), d(-12), E.anitha]);
  await db.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [tpl.id, E.suresh]);
  for (const [off, st, pr] of [[-14, 'completed', 100], [-7, 'completed', 100], [0, 'in_progress', 30]]) {
    const row = await db.one(`INSERT INTO tasks(title, description, project_id, priority, start_date, deadline, original_deadline, status, progress, completion_date, recur_parent_id, created_by, verification_status)
      VALUES ('Weekly centre visit report', 'Visit centres and file the weekly report.', $1, 'medium', $2, $3, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [P.koz, d(off), d(off + 2), st, pr, st === 'completed' ? d(off + 1) : null, tpl.id, E.anitha, st === 'completed' ? 'verified' : 'not_required']);
    await db.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [row.id, E.suresh]);
  }
  await db.query("INSERT INTO task_comments(task_id, author_id, body, created_at) VALUES ($1,$2,'Two hamlets still cut off. I asked the Range Officer for a vehicle pass.', now() - interval '2 days'), ($1,$3,'Please send me the officer’s number. I will follow up from my side.', now() - interval '1 day')", [T.way1, E.fathima, E.vivek]);
  await db.query("INSERT INTO task_comments(task_id, author_id, body) VALUES ($1,$2,'Quotation from the second supplier received. Comparing prices.')", [T.koz2, E.lakshmi]);

  // ---------- daily plans & reports for the last 12 working days ----------
  const reportProb = { anitha: 0.9, vivek: 0.9, rahul: 0.85, suresh: 1, fathima: 0.8, joseph: 0.6, divya: 1, arjun: 0.7, lakshmi: 0.9, nikhil: 0.5 };
  const taskOf = { suresh: ['koz1', 'koz3'], fathima: ['way1', 'thr1'], joseph: ['mal3', 'thr3'], divya: ['way2', 'koz4'], arjun: ['koz4', 'way4'], lakshmi: ['koz2', 'gen1'], nikhil: ['gen3', 'koz7'], anitha: ['mal1', 'way3'], vivek: ['way2', 'koz4'], rahul: ['gen5', 'gen7'] };
  const days = workdaysBack(12).reverse();
  for (const [key, prob] of Object.entries(reportProb)) {
    for (const day of days) {
      if (key === 'divya' && day >= d(0)) continue;
      const planned = rnd() < Math.min(1, prob + 0.1);
      const reported = rnd() < prob;
      if (planned) {
        const p = await db.one('INSERT INTO daily_plans(employee_id, plan_date, notes, submitted_at) VALUES ($1,$2,$3,$4) RETURNING id', [E[key], day, 'Focus on field work and follow-ups.', day + 'T04:30:00Z']);
        await db.query('INSERT INTO daily_plan_items(plan_id, task_id, text) VALUES ($1,$2,NULL)', [p.id, T[taskOf[key][0]]]);
      }
      if (reported) {
        const support = rnd() < 0.08;
        const r = await db.one(`INSERT INTO daily_reports(employee_id, report_date, completed, worked_on, pending, pending_reason, carry_forward, support_needed, support_details, submitted_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [E[key], day, 'Completed planned visits and updated registers.', 'Worked on ' + taskOf[key].join(' and ').replace(/(\w+)(\d)/g, '$1 task $2') + '.', 'Documentation of two meetings.', 'Network problems at the centre.', 'Documentation and follow-up calls.', support, support ? 'Need a vehicle for the next field visit.' : null, day + 'T12:10:00Z']);
        await db.query('INSERT INTO daily_report_tasks(report_id, task_id, progress_after, note) VALUES ($1,$2,NULL,$3)', [r.id, T[taskOf[key][0]], 'Worked on it today']);
      }
    }
  }
  // Today: most people planned, a few already reported
  for (const key of Object.keys(reportProb)) {
    if (key === 'divya' || key === 'nikhil') continue;
    const p = await db.one('INSERT INTO daily_plans(employee_id, plan_date, notes) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id', [E[key], today, 'Plan for today']);
    if (p) await db.query('INSERT INTO daily_plan_items(plan_id, task_id) VALUES ($1,$2)', [p.id, T[taskOf[key][0]]]);
  }

  // ---------- leave, WFH, weekend work, approvals ----------
  const lt = Object.fromEntries((await db.query('SELECT id, name FROM leave_types')).map((t) => [t.name.split(' ')[0], t.id]));
  const approval = async (type, ref, who, title, summary, status, by, comment, daysAgo) => {
    const a = await db.one('INSERT INTO approvals(type, ref_id, requester_id, title, summary, status, decided_by, decided_at, decision_comment, created_at, payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, ($12::date + time \'10:00\') - ($10 || \' days\')::interval, $11) RETURNING id',
      // created_at counts back from the seed's own "today" (not the database clock), so a seed with a fixed date stays consistent.
      [type, ref, E[who], title, summary, status, by ? E[by] : null, by ? new Date().toISOString() : null, comment || null, String(daysAgo), JSON.stringify(type === 'extension' ? { task_id: ref, new_deadline: d(5), reason: summary } : {}), today]);
    await db.query("INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,'submitted',$3)", [a.id, E[who], summary]);
    if (by) await db.query('INSERT INTO approval_history(approval_id, actor_id, action, comment) VALUES ($1,$2,$3,$4)', [a.id, E[by], status, comment || null]);
    return a;
  };
  const leave = async (who, type, s, e, half, days, reason, status, by, comment, ago) => {
    const l = await db.one('INSERT INTO leave_requests(employee_id, leave_type_id, start_date, end_date, half_day, days, reason, status, decided_by, decided_at, decision_comment) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id', [E[who], lt[type], s, e, half, days, reason, status, by ? E[by] : null, by ? new Date().toISOString() : null, comment || null]);
    await approval('leave', l.id, who, `${type} leave: ${people.find((p) => p[0] === who)[1]}`, `${pretty(s)}${s === e ? '' : ' to ' + pretty(e)} (${days} day${days === 1 ? '' : 's'}). Reason: ${reason}`, status, by, comment, ago);
  };
  await leave('suresh', 'Sick', d(-8), d(-8), 'none', 1, 'Fever', 'approved', 'anitha', null, 9);
  await leave('arjun', 'Casual', d(0), d(0), 'none', 1, 'Family function', 'approved', 'rahul', null, 4);
  await leave('divya', 'Earned', d(4), d(6), 'none', 3, 'Family trip to Munnar', 'approved', 'meera', 'Enjoy the trip.', 6);
  await leave('fathima', 'Casual', d(5), d(6), 'none', 2, 'Sister’s wedding', 'pending', null, null, 1);
  await leave('joseph', 'Casual', d(1), d(1), 'first', 0.5, 'Bank work', 'rejected', 'rahul', 'Camp register deadline is tomorrow. Please choose another day.', 2);
  await leave('nikhil', 'Casual', d(-20), d(-19), 'none', 2, 'Personal', 'approved', 'rahul', null, 25);

  const wfh = async (who, s, e, days, reason, plan, status, by, actual, ago) => {
    const w = await db.one('INSERT INTO wfh_requests(employee_id, start_date, end_date, days, reason, planned_activities, status, decided_by, decided_at, actual_work, actual_submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id', [E[who], s, e, days, reason, plan, status, by ? E[by] : null, by ? new Date().toISOString() : null, actual, actual ? new Date().toISOString() : null]);
    await approval('wfh', w.id, who, `Work from home: ${people.find((p) => p[0] === who)[1]}`, `${pretty(s)}${s === e ? '' : ' to ' + pretty(e)}. Reason: ${reason}. Plan: ${plan}`, status, by, null, ago);
  };
  const lastTue = workdaysBack(6).find((x) => dow(x) === 2) || d(-3);
  await wfh('joseph', lastTue, lastTue, 1, 'Plumber coming to the house', 'Compile camp data and write the evaluation note', 'approved', 'anitha', 'Compiled 3 camp sheets and wrote the first draft of the evaluation note.', 8);
  await wfh('nikhil', d(1), d(1), 1, 'Internet fibre installation at home', 'Edit health camp video and design newsletter', 'approved', 'rahul', null, 2);
  await wfh('lakshmi', d(4), d(4), 1, 'Home repair work', 'FCRA return documents and ledger review', 'pending', null, null, 0);

  const nextSun = (() => { let x = d(1); while (dow(x) !== 0) x = addDays(x, 1); return x; })();
  const prevSun = (() => { let x = d(-1); while (dow(x) !== 0) x = addDays(x, -1); return x; })();
  const weekend = async (who, date, proj, hrs, plan, status, by, actualHrs, deliv, ago) => {
    const w = await db.one('INSERT INTO weekend_work(employee_id, work_date, project_id, planned_hours, planned_work, status, decided_by, decided_at, actual_hours, deliverables, completed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id', [E[who], date, P[proj], hrs, plan, status, by ? E[by] : null, by ? new Date().toISOString() : null, actualHrs, deliv, actualHrs ? new Date().toISOString() : null]);
    await approval('weekend', w.id, who, `Weekend work: ${people.find((p) => p[0] === who)[1]}`, `${pretty(date)}, ${hrs} h. Plan: ${plan}`, status, by, null, ago);
  };
  await weekend('suresh', prevSun, 'koz', 6, 'Enrolment drive at Beypore', 'approved', 'anitha', 7, 'Enrolled 9 children; 3 parent meetings held', 8);
  await weekend('suresh', nextSun, 'mal', 8, 'Set up the camp venue at Tirur', 'approved', 'anitha', null, null, 3);
  await weekend('fathima', nextSun, 'thr', 5, 'Women’s group meeting – evening only possible on Sunday', 'pending', null, null, null, 1);

  const ext = await approval('extension', T.koz2, 'lakshmi', 'Deadline extension: ' + 'Procure books and stationery for 6 centres', 'Supplier needs 5 more days. Reason: Second quotation pending.', 'pending', null, null, 2);
  await approval('other', null, 'lakshmi', 'Purchase approval: printer cartridges', 'Office printer cartridges, about ₹4,800. Quotation attached in the finance folder.', 'pending', null, null, 3);
  void ext;

  // ---------- meetings ----------
  const meeting = async (title, date, time, place, kind, proj, agenda, minutes, decisions, ext, who, parts) => {
    const m = await db.one('INSERT INTO meetings(title, meeting_date, start_time, location, kind, project_id, agenda, minutes, decisions, external_participants, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id', [title, date, time, place, kind, proj ? P[proj] : null, agenda, minutes, decisions, ext, E[who]]);
    for (const p of [who, ...parts]) await db.query('INSERT INTO meeting_participants(meeting_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [m.id, E[p]]);
    return m.id;
  };
  const act = async (m, text, who, deadline, status) => (await db.one('INSERT INTO meeting_actions(meeting_id, description, responsible_id, deadline, status) VALUES ($1,$2,$3,$4,$5) RETURNING id', [m, text, who ? E[who] : null, deadline, status])).id;
  const m1 = await meeting('Weekly programme review', d(-3), '10:30', 'Head office', 'internal', null, '1. Centre enrolment status\n2. Eye-check camp plan\n3. Funding updates', 'Enrolment at Beypore is behind target. Camp venue confirmed. Donor funds expected next week.', 'Camp date fixed. Enrolment drive extended to weekends with prior approval.', null, 'meera', ['rahul', 'anitha', 'vivek', 'lakshmi']);
  await act(m1, 'Share revised enrolment plan with all field staff', 'anitha', d(-1), 'done');
  const a2 = await act(m1, 'Follow up with the donor on fund release date', 'rahul', d(2), 'open');
  const a3 = await act(m1, 'Prepare budget note for the sewing machines', 'lakshmi', d(-1), 'open');
  const m2 = await meeting('Parents’ meeting – Beypore centre', d(-5), '16:00', 'Beypore learning centre', 'parent', 'koz', 'Share learning progress; hear parents’ concerns; invite volunteers', 'Around 35 parents attended. Parents asked for evening classes and a reading corner. Two mothers volunteered to help with meals.', 'Start evening class 3 days a week from next month.', '35 parents, 2 volunteers', 'suresh', ['fathima', 'anitha']);
  await act(m2, 'Prepare timetable for the evening classes', 'divya', d(7), 'open');
  await act(m2, 'Collect names and phone numbers of the volunteer mothers', 'fathima', d(3), 'open');
  const m3 = await meeting('Volunteer orientation – Wayanad', d(1), '11:00', 'Kalpetta', 'volunteer', 'way', 'Welcome; role of volunteers; child safeguarding', null, null, '12 new volunteers', 'arjun', ['vivek', 'divya']);
  void m3;
  // convert one action point into a task
  const t1 = await db.one(`INSERT INTO tasks(title, description, project_id, priority, deadline, original_deadline, status, progress, created_by) VALUES ('Follow up with the donor on fund release date', 'From meeting "Weekly programme review".', $1, 'high', $2, $2, 'in_progress', 20, $3) RETURNING id`, [P.thr, d(2), E.meera]);
  await db.query('INSERT INTO task_assignees(task_id, employee_id) VALUES ($1,$2)', [t1.id, E.rahul]);
  await db.query('UPDATE meeting_actions SET task_id = $1 WHERE id = $2', [t1.id, a2]);
  await db.query('UPDATE tasks SET meeting_action_id = $2 WHERE id = $1', [t1.id, a2]);
  void a3;

  // ---------- stories ----------
  const story = (date, proj, meet, who, type, name, place, title, text, quote, outcome, follow, consent) => db.query('INSERT INTO stories(story_date, project_id, meeting_id, recorded_by, person_type, person_name, place, title, story, quote, outcome, follow_up, consent) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [date, proj ? P[proj] : null, meet, E[who], type, name, place, title, text, quote, outcome, follow, consent]);
  await story(d(-5), 'koz', m2, 'suresh', 'parent', 'Shabana', 'Beypore', 'A mother asks for evening classes', 'Shabana works as a fish vendor and returns home at 6 pm. Her daughter was missing the afternoon sessions. She asked whether classes could be held in the evening so both of them could be present.', 'My daughter should read better than I can.', 'Evening classes approved for three days a week.', 'Share the timetable with Shabana.', true);
  await story(d(-9), 'way', null, 'fathima', 'beneficiary', 'Bindu (name changed)', 'Thirunelli hamlet', 'Back to school after one year', 'Bindu, 13, left school to look after her younger brother. After three home visits and a talk with her grandmother she returned to class this month.', 'I missed my friends and my books.', 'Re-enrolled in Grade 7.', 'Monitor attendance for the first three months.', false);
  await story(d(-2), 'mal', null, 'anitha', 'volunteer', 'Dr. Salim', 'Tirur', 'A doctor gives his Sundays', 'Dr. Salim, a retired eye surgeon, offered to run the screening table at every camp for free.', 'Seeing a child read the board clearly for the first time is my salary.', 'Doctor available for all four camps.', 'Send a thank-you letter and ask for photos with consent.', true);

  // ---------- attendance ----------
  const attToday = (who, time) => db.query('INSERT INTO attendance(employee_id, date, check_in, check_out, status) VALUES ($1,$2,$3,$4,$5)', [E[who], today, time, time, 'present']);
  await attToday('meera', '09:15:00');
  await attToday('rahul', '09:00:00');
  await attToday('anitha', '08:45:00');
  await attToday('vivek', '09:30:00');
  await attToday('suresh', '08:30:00');
  await attToday('fathima', '08:50:00');
  await attToday('divya', '09:10:00');
  await attToday('lakshmi', '09:05:00');
  await attToday('nikhil', '10:00:00');
  await db.query('INSERT INTO attendance(employee_id, date, status) VALUES ($1,$2,$3)', [E.joseph, today, 'absent']);
  await db.query('INSERT INTO attendance(employee_id, date, status) VALUES ($1,$2,$3)', [E.arjun, today, 'half_day']);

  return { today, employees: Object.keys(E).length, tasks: Object.keys(T).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadConfig } = await import('../config.js');
  const { createDb } = await import('./index.js');
  const cfg = loadConfig(); const db = await createDb({ url: cfg.databaseUrl, dataDir: cfg.dataDir });
  try { console.log('Seeded:', await seedDemo(db)); } catch (e) { console.error(e.message); process.exitCode = 1; }
  await db.close();
}
