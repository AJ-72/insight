import { api } from '../api.js';
import { S, html, mount, icon, fmtDate, fmtShort, dueText, statusChip, prioChip, progressBar, donut, STATUS, STATUS_COLORS, empty, avatar, approvalChip, cap, pctClass, raw } from '../ui.js';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const taskRow = (t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>${t.code}</span><span>${t.project_name}</span>${t.assignees?.length ? html`<span>${t.assignees.map((a) => a.name.split(' ')[0]).join(', ')}</span>` : ''}</div></div><div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.2rem">${statusChip(t.status)}</div></div></a>`;

export default async function render(el) {
  const d = await api.get('/dashboard');
  const me = S.me; const isMgr = d.kind !== 'employee';
  const k = d.kpi;
  const myDay = me.daily_reports && d.isWorkingDay ? html`<div class="card"><div class="card-head"><h2>My day</h2><span class="chip ${d.me.plan && d.me.report ? 'ok' : 'warn'}">${d.me.plan && d.me.report ? 'All done' : 'To do'}</span></div>
      <div class="grid g2"><a class="btn ${d.me.plan ? '' : 'primary'}" href="#/daily?tab=plan">${icon('daily')} ${d.me.plan ? 'Plan submitted ✓' : 'Enter today’s plan'}</a>
      <a class="btn ${d.me.report ? '' : 'primary'}" href="#/daily?tab=report">${icon('check')} ${d.me.report ? 'Report submitted ✓' : 'Submit evening report'}</a></div></div>` : '';
  const tile = (n, l, cls = '', href = '') => (href ? html`<a class="kpi ${cls}" href="${href}"><span class="n">${n}</span><span class="l">${l}</span></a>` : html`<div class="kpi ${cls}"><span class="n">${n}</span><span class="l">${l}</span></div>`);
  const statusItems = Object.keys(STATUS).map((s) => ({ key: s, label: STATUS[s][0], value: d.status.find((x) => x.status === s)?.n || 0, color: STATUS_COLORS[s] }));
  const trendMax = Math.max(1, ...(d.trend || []).map((t) => t.expected));

  mount(el, html`
  <div class="page-head"><div><h1>${greeting()}, ${me.name.split(' ').slice(-1)[0] === me.name ? me.name : me.name.replace(/^Dr\.\s*/, '').split(' ')[0]}</h1>
    <div class="muted">${fmtDate(d.today)} · ${d.kind === 'ceo' ? 'Organisation overview' : d.kind === 'manager' ? 'Your team overview' : 'Your work'}${d.offReason ? ` · ${d.offReason} (non-working day)` : ''}</div></div>
    <div class="row"><a class="btn primary" href="#/tasks?new=1">${icon('plus')} New task</a></div></div>
  <div class="stack">
  ${myDay}
  <div class="grid g4">
    ${tile(k.open, isMgr ? 'Open tasks' : 'My open tasks', '', '#/tasks?status=open')}
    ${tile(k.overdue, 'Overdue', k.overdue ? 'bad' : 'ok', '#/tasks?overdue=1')}
    ${tile(k.due_week, 'Due in 7 days', k.due_week ? 'warn' : '', '#/tasks?status=open')}
    ${tile(k.completed_month, 'Completed this month', 'ok')}
    ${isMgr ? tile(k.to_verify, 'Waiting for verification', k.to_verify ? 'info' : '', '#/tasks?verification=pending') : ''}
    ${d.approvals.queue !== null ? tile(d.approvals.queue, 'Approvals waiting', d.approvals.queue ? 'warn' : 'ok', '#/approvals') : ''}
    ${tile(d.meetingActions.open, 'Open meeting actions' + (d.meetingActions.overdue ? ` (${d.meetingActions.overdue} late)` : ''), d.meetingActions.overdue ? 'bad' : '', '#/reports/meeting_actions')}
    ${tile(d.stories.n, 'Stories this month', '', '#/stories')}
  </div>

  ${isMgr ? html`<div class="grid g2">
    <div class="card"><h2>Today’s reporting</h2>
      ${d.compliance.expected ? html`<div class="row between"><b style="font-size:1.6rem">${d.compliance.reports}/${d.compliance.expected}</b><span class="muted">reports submitted · ${d.compliance.plans} plans</span></div>
        <div style="margin:.4rem 0">${progressBar(Math.round((d.compliance.reports / d.compliance.expected) * 100), pctClass(Math.round((d.compliance.reports / d.compliance.expected) * 100)))}</div>
        ${d.compliance.missing.length ? html`<div class="small muted">Not yet submitted:</div><div class="row" style="margin-top:.3rem">${d.compliance.missing.map((n) => html`<span class="chip warn">${n}</span>`)}</div>` : html`<div class="banner ok">Everyone has submitted.</div>`}` : html`<div class="muted">${d.isWorkingDay ? 'No reports expected.' : 'Today is not a working day.'}</div>`}
      <div style="margin-top:.8rem"><a href="#/daily?tab=team">Open compliance details →</a></div></div>
    <div class="card"><h2>Who is away today</h2>
      <div class="small muted">On leave</div><div class="row" style="margin:.25rem 0 .6rem">${d.onLeave.length ? d.onLeave.map((n) => html`<span class="chip info">${n}</span>`) : html`<span class="muted small">Nobody</span>`}</div>
      <div class="small muted">Working from home</div><div class="row" style="margin-top:.25rem">${d.wfhToday.length ? d.wfhToday.map((n) => html`<span class="chip primary">${n}</span>`) : html`<span class="muted small">Nobody</span>`}</div>
      ${d.weekendUpcoming.length ? html`<hr><div class="small muted">Upcoming approved weekend work</div>${d.weekendUpcoming.map((w) => html`<div class="small" style="margin-top:.25rem">${fmtShort(w.work_date)} · <b>${w.name}</b> · ${w.project} · ${w.planned_hours} h</div>`)}` : ''}
    </div></div>
  ${d.support.length ? html`<div class="card"><h2>🔔 Support requests (last 3 days)</h2><div class="list">${d.support.map((s) => html`<a class="item" href="#/daily?tab=team&date=${s.report_date}"><div class="grow"><div class="title">${s.name} · ${fmtShort(s.report_date)}</div><div class="meta">${s.support_details}</div></div></a>`)}</div></div>` : ''}` : ''}

  <div class="grid g2">
    <div class="card"><h2>Tasks by status</h2><div class="donut-wrap">${donut(statusItems.map((s) => ({ value: s.value, color: s.color })))}<div class="legend">${statusItems.map((s) => html`<div><i style="background:${s.color}"></i>${s.label}: <b>${s.value}</b></div>`)}</div></div></div>
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Project progress</h2><a class="small" href="#/projects">All projects</a></div>
      ${d.projects.length ? html`<div class="list">${d.projects.map((p) => html`<a class="item" href="#/projects/${p.id}"><div class="grow"><div class="title">${p.name}</div><div class="meta"><span>${p.programme || ''}</span><span>${p.completed}/${p.tasks} tasks done</span>${p.overdue ? html`<span class="chip bad">${p.overdue} overdue</span>` : ''}</div><div style="margin-top:.35rem">${progressBar(p.progress, p.overdue ? 'warn' : '')}</div></div></a>`)}</div>` : empty('No projects yet')}</div>
  </div>

  <div class="grid g2">
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Overdue tasks</h2><a class="small" href="#/tasks?overdue=1">See all</a></div>${d.overdueTasks.length ? html`<div class="list">${d.overdueTasks.map(taskRow)}</div>` : html`<div class="empty"><b>Nothing overdue 🎉</b></div>`}</div>
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Due in the next 7 days</h2></div>${d.dueSoon.length ? html`<div class="list">${d.dueSoon.map(taskRow)}</div>` : html`<div class="empty"><b>No deadlines this week</b></div>`}</div>
  </div>

  ${isMgr && d.people.length ? html`<div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>${d.kind === 'ceo' ? 'Everyone' : 'My team'}</h2><a class="small" href="#/reports/employee_tasks">Employee report</a></div>
    <div class="table-wrap" style="border:0;border-radius:0"><table><thead><tr><th>Person</th><th class="num">Open</th><th class="num">Overdue</th><th class="num">Done this month</th><th>Plan</th><th>Report</th><th>Today</th></tr></thead><tbody>
    ${d.people.map((p) => html`<tr><td><a href="#/people/${p.id}"><b>${p.name}</b></a><div class="tiny muted">${p.designation || ''}</div></td><td class="num">${p.open}</td><td class="num">${p.overdue ? html`<span class="chip bad">${p.overdue}</span>` : 0}</td><td class="num">${p.done_month}</td>
      <td>${p.daily_reports ? html`<span class="dot ${p.plan_today ? 'ok' : 'warn'}" title="${p.plan_today ? 'Submitted' : 'Not yet'}"></span>` : '—'}</td><td>${p.daily_reports ? html`<span class="dot ${p.report_today ? 'ok' : 'warn'}" title="${p.report_today ? 'Submitted' : 'Not yet'}"></span>` : '—'}</td>
      <td>${p.on_leave ? html`<span class="chip info">On leave</span>` : p.wfh_today ? html`<span class="chip primary">WFH</span>` : html`<span class="muted small">Office / field</span>`}</td></tr>`)}</tbody></table></div></div>
    <div class="card"><h2>Reporting over the last working days</h2><div class="trend">${d.trend.map((t) => html`<div title="${fmtShort(t.date)}: ${t.submitted}/${t.expected}" style="height:${Math.max(6, (t.expected / trendMax) * 100)}%"><i style="height:${t.expected ? (t.submitted / t.expected) * 100 : 0}%"></i></div>`)}</div><div class="trend-l">${d.trend.map((t) => html`<span>${t.date.slice(8)}</span>`)}</div></div>` : ''}

  <div class="grid g2">
    ${d.approvals.queue !== null ? html`<div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Waiting for your approval</h2><a class="small" href="#/approvals">Open</a></div>${d.approvals.queueTop.length ? html`<div class="list">${d.approvals.queueTop.map((a) => html`<a class="item" href="#/approvals"><div class="grow"><div class="title">${a.title}</div><div class="meta">${cap(a.type)} · requested ${fmtShort(a.created_at)}</div></div>${approvalChip('pending')}</a>`)}</div>` : html`<div class="empty"><b>No pending requests</b></div>`}</div>` : ''}
    <div class="card"><h2>My leave balance</h2>${d.me.leave.filter((l) => l.check_balance || l.allotted).map((l) => html`<div class="row between" style="padding:.3rem 0"><span>${l.name}</span><span><b>${l.available}</b> <span class="muted small">of ${l.allotted} left${l.pending ? ` (${l.pending} pending)` : ''}</span></span></div>`)}
      ${d.me.upcoming.length ? html`<hr><div class="small muted">My upcoming requests</div>${d.me.upcoming.map((u) => html`<div class="row between small" style="margin-top:.3rem"><span>${u.kind} · ${fmtShort(u.start_date)}${u.end_date !== u.start_date ? ' – ' + fmtShort(u.end_date) : ''}</span>${approvalChip(u.status)}</div>`)}` : ''}
      <div style="margin-top:.8rem" class="row"><a class="btn sm" href="#/leave">Apply for leave</a><a class="btn sm" href="#/wfh">WFH / weekend work</a></div></div>
  </div>
  </div>`);
}
