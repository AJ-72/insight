import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, fmtDate, fmtShort, fmtTime, dueText, statusChip, prioChip, progressBar, empty, avatar, approvalChip, cap, pctClass, raw, toast, confirmBox, modal } from '../ui.js';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const taskRow = (t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>${t.code}</span><span>${t.project_name}</span>${t.assignees?.length ? html`<span>${t.assignees.map((a) => a.name.split(' ')[0]).join(', ')}</span>` : ''}</div></div><div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.2rem">${statusChip(t.status)}</div></div></a>`;

export default async function render(el, ctx) {
  const d = await api.get('/dashboard');
  const me = S.me; const isMgr = d.kind !== 'employee';
  const k = d.kpi;
  const features = S.boot.settings?.features || {};
  // Fetch attendance if feature is enabled
  const att = features.attendance ? await api.get('/attendance/me').catch(() => null) : null;
  const attCfg = features.attendance ? await api.get('/attendance/config').catch(() => ({ check_in_time: '09:30' })) : null;
  const myDay = me.daily_reports && d.isWorkingDay ? html`<div class="card"><div class="card-head"><h2>My day</h2><span class="chip ${d.me.plan && d.me.report ? 'ok' : 'warn'}">${d.me.plan && d.me.report ? 'All done' : 'To do'}</span></div>
      <div class="grid g2"><a class="btn ${d.me.plan ? '' : 'primary'}" href="#/daily?tab=plan">${icon('daily')} ${d.me.plan ? 'Plan submitted ✓' : 'Enter today\'s plan'}</a>
      <a class="btn ${d.me.report ? '' : 'primary'}" href="#/daily?tab=report">${icon('check')} ${d.me.report ? 'Report submitted ✓' : 'Submit evening report'}</a></div></div>` : '';
  const mySubtasks = await api.get('/subtasks/mine').then((r) => Array.isArray(r) ? r : []).catch(() => []);
  const tile = (n, l, cls = '', href = '') => (href ? html`<a class="kpi ${cls}" href="${href}"><span class="n">${n}</span><span class="l">${l}</span></a>` : html`<div class="kpi ${cls}"><span class="n">${n}</span><span class="l">${l}</span></div>`);
  const trendMax = Math.max(1, ...(d.trend || []).map((t) => t.expected));

  // Build attendance display
  let attDisplay = '';
  if (att) {
    const isLate = att.check_in && attCfg && att.check_in > attCfg.check_in_time;
    const attSvgs = { check: icon('check').s, x: icon('x').s };
    attDisplay = html`<div class="card"><div class="card-head"><h2>Today's attendance</h2><a class="small" href="#/attendance">History</a></div>
      <div class="row between" style="align-items:center">
        <div>${att.check_in ? html`${raw(attSvgs.check)} Checked in at <b class="${isLate ? 'late' : ''}">${att.check_in.slice(0,5)}</b>${att.check_out ? html` · Checked out at <b>${att.check_out.slice(0,5)}</b>` : html` <span class="chip warn">Not checked out</span>`}${isLate ? html` <span class="chip warn">Late</span>` : ''}` : html`<span class="muted">Not checked in today</span>`}</div>
        <div class="row" style="gap:.4rem">${!att.check_in ? html`<button class="btn primary" id="att-in">${icon('check')} Check in</button>` : ''}${att.check_in && !att.check_out ? html`<button class="btn" id="att-out">Check out</button>` : ''}${att.check_in && att.check_out ? html`<span class="chip ok">Done ✓</span>` : ''}</div>
      </div>
      <div class="row small muted" style="margin-top:.3rem;gap:.3rem">
        <span class="dot ok"></span> On time &nbsp;
        <span class="dot warn"></span> Late (after ${attCfg?.check_in_time || '09:30'}) &nbsp;
        <span class="dot info"></span> On leave
      </div></div>`;
  }

  // Project progress section
  const projectSection = features.projects ? html`<div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Project progress</h2><a class="small" href="#/projects">All projects</a></div>
    ${d.projects.length ? html`<div class="list">${d.projects.map((p) => html`<a class="item" href="#/projects/${p.id}"><div class="grow"><div class="title">${p.name}</div><div class="meta"><span>${p.completed}/${p.tasks} tasks done</span>${p.overdue ? html`<span class="chip bad">${p.overdue} overdue</span>` : ''}</div><div style="margin-top:.35rem">${progressBar(p.progress, p.overdue ? 'warn' : '')}</div></div></a>`)}</div>` : empty('No projects yet')}</div>` : '';

  mount(el, html`
  <div class="page-head"><div><h1>${greeting()}, ${me.name.split(' ').slice(-1)[0] === me.name ? me.name : me.name.replace(/^Dr\.\s*/, '').split(' ')[0]}</h1>
    <div class="muted">${fmtDate(d.today)} · ${d.kind === 'ceo' ? 'Organisation overview' : d.kind === 'manager' ? 'Your team overview' : 'Your work'}${d.offReason ? ` · ${d.offReason} (non-working day)` : ''}</div></div>
    <div class="row"><a class="btn primary" href="#/tasks?new=1">${icon('plus')} New task</a></div></div>
  <div class="stack">
  ${attDisplay}
  ${myDay}
  ${mySubtasks.length ? html`<div class="card"><div class="card-head"><h2>My pending sub-tasks</h2><a class="small" href="#/tasks">All tasks</a></div>
    ${mySubtasks.slice(0, 6).map((s) => html`<div class="row between" style="padding:.35rem 0"><div class="grow"><span class="small"><a href="#/tasks/${s.task_id}">${s.task_code}</a>: ${s.title}</span><div class="tiny muted">${s.assignee_name ? 'Assigned to ' + s.assignee_name : ''}</div></div><button class="btn sm primary" data-subdone="${s.id}" style="flex:none">Done</button></div>`)}
    ${mySubtasks.length > 6 ? html`<div class="muted small">+ ${mySubtasks.length - 6} more</div>` : ''}</div>` : ''}
  <div class="grid g4">
    ${tile(k.open, isMgr ? 'Open tasks' : 'My open tasks', '', '#/tasks?status=open')}
    ${tile(k.overdue, 'Overdue', k.overdue ? 'bad' : 'ok', '#/tasks?overdue=1')}
    ${tile(k.due_week, 'Due in 7 days', k.due_week ? 'warn' : '', '#/tasks?status=open')}
    ${tile(k.completed_month, 'Completed this month', 'ok')}
    ${isMgr ? tile(k.to_verify, 'Waiting for verification', k.to_verify ? 'info' : '', '#/tasks?verification=pending') : ''}
    ${d.approvals.queue !== null ? tile(d.approvals.queue, 'Approvals waiting', d.approvals.queue ? 'warn' : 'ok', '#/approvals') : ''}
    ${features.meetings ? tile(d.meetingActions.open, 'Open meeting actions' + (d.meetingActions.overdue ? ` (${d.meetingActions.overdue} late)` : ''), d.meetingActions.overdue ? 'bad' : '', '#/reports/meeting_actions?back=home') : ''}
    ${features.stories ? tile(d.stories.n, 'Stories this month', '', '#/stories') : ''}
  </div>

  ${isMgr ? html`<div class="grid g2">
    <div class="card"><h2>Today's reporting</h2>
      ${d.compliance.expected ? html`<div class="row between"><b style="font-size:1.6rem">${d.compliance.reports}/${d.compliance.expected}</b><span class="muted">reports submitted · ${d.compliance.plans} plans</span></div>
        <div style="margin:.4rem 0">${progressBar(Math.round((d.compliance.reports / d.compliance.expected) * 100), pctClass(Math.round((d.compliance.reports / d.compliance.expected) * 100)))}</div>
        ${d.compliance.missing.length ? html`<div class="small muted">Not yet submitted:</div><div class="row" style="margin-top:.3rem">${d.compliance.missing.map((n) => html`<span class="chip warn">${n}</span>`)}</div>` : html`<div class="banner ok">Everyone has submitted.</div>`}` : html`<div class="muted">${d.isWorkingDay ? 'No reports expected.' : 'Today is not a working day.'}</div>`}
      <div style="margin-top:.8rem"><a href="#/daily?tab=team">Open compliance details →</a></div></div>
    <div class="card"><h2>Who is away today</h2>
      <div class="small muted">On leave</div><div class="row" style="margin:.25rem 0 .6rem">${d.onLeave.length ? d.onLeave.map((n) => html`<span class="chip info">${n}</span>`) : html`<span class="muted small">Nobody</span>`}</div>
      <div class="small muted">Working from home</div><div class="row" style="margin-top:.25rem">${d.wfhToday.length ? d.wfhToday.map((n) => html`<span class="chip primary">${n}</span>`) : html`<span class="muted small">Nobody</span>`}</div>
      ${d.weekendUpcoming.length ? html`<hr><div class="small muted">Upcoming approved weekend work</div>${d.weekendUpcoming.map((w) => html`<div class="small" style="margin-top:.25rem">${fmtShort(w.work_date)} · <b>${w.name}</b> · ${w.project}</div>`)}` : ''}
    </div></div>
  ` : ''}

  ${projectSection}

  ${isMgr && d.people.length ? html`<div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>${d.kind === 'ceo' ? 'Everyone' : 'My team'}</h2><a class="small" href="#/reports/employee_tasks?back=home">Employee report</a></div>
    <div class="table-wrap" style="border:0;border-radius:0"><table><thead><tr><th>Person</th><th class="num">Open</th><th class="num">Overdue</th><th class="num">Done this month</th><th>Plan</th><th>Report</th><th>Today</th></tr></thead><tbody>
    ${d.people.map((p) => html`<tr><td><a href="#/people/${p.id}"><b>${p.name}</b></a><div class="tiny muted">${p.designation || ''}</div></td><td class="num">${p.open}</td><td class="num">${p.overdue ? html`<span class="chip bad">${p.overdue}</span>` : 0}</td><td class="num">${p.done_month}</td>
      <td>${p.daily_reports ? html`<span class="dot ${p.plan_today ? 'ok' : 'warn'}" title="${p.plan_today ? 'Submitted' : 'Not yet'}"></span>` : '—'}</td><td>${p.daily_reports ? html`<span class="dot ${p.report_today ? 'ok' : 'warn'}" title="${p.report_today ? 'Submitted' : 'Not yet'}"></span>` : '—'}</td>
      <td>${p.on_leave ? html`<span class="chip info">On leave</span>` : p.wfh_today ? html`<span class="chip primary">WFH</span>` : html`<span class="muted small">Office / field</span>`}</td></tr>`)}</tbody></table></div></div>` : ''}

  ${d.approvals.queue !== null ? html`<div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Waiting for your approval</h2><a class="small" href="#/approvals">Open</a></div>${d.approvals.queueTop.length ? html`<div class="list">${d.approvals.queueTop.map((a) => html`<a class="item" href="#/approvals"><div class="grow"><div class="title">${a.title}</div><div class="meta">${cap(a.type)} · requested ${fmtShort(a.created_at)}</div></div>${approvalChip('pending')}</a>`)}</div>` : empty('No pending requests')}</div>` : ''}
  </div>`);

  // Attendance check-in/check-out from dashboard
  const openCheckModal = (kind, label) => {
    const now = new Date();
    const def = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    modal({
      title: label,
      submit: 'Save',
      body: html`<p class="small muted" style="margin-top:0">The current time is <b>${def}</b>. Change it only if you are logging for a different time.</p>
        <label class="field"><span class="label">Time (HH:MM)</span><input type="time" name="time" value="${def}" style="width:auto;min-width:160px"></label>`,
      onSubmit: async (data, _f, close) => {
        const time = data.time?.trim();
        if (!time || !/^\d{2}:\d{2}$/.test(time)) { toast('Please enter a valid time (HH:MM).', 'bad'); return; }
        try {
          const r = await api.post('/attendance/' + kind, { time });
          toast(label + ' at ' + r[kind === 'check-in' ? 'check_in' : 'check_out'].slice(0, 5), 'ok');
          close(); ctx.refresh();
        } catch (ex) { toast(ex.message, 'bad'); }
      }
    });
  };
  $('#att-in')?.addEventListener('click', () => openCheckModal('check-in', 'Check in'));
  $('#att-out')?.addEventListener('click', () => openCheckModal('check-out', 'Check out'));
  // Sub-task mark done from dashboard
  on(el, 'click', '[data-subdone]', async (_e, btn) => {
    const sid = Number(btn.dataset.subdone);
    const c = await confirmBox('Mark this sub-task as done?', { yes: 'Done', comment: { label: 'Completion note (required)', required: true } });
    if (!c) return;
    try {
      await api.post('/subtasks/' + sid + '/done', { comment: c === true ? 'Completed' : c });
      toast('Sub-task completed', 'ok'); ctx.refresh();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
}