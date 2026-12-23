import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtShort, statusChip, progressBar, empty, avatar, personOptions, cap, debounce, qs, dueText, pctClass, raw, STATUS, STATUS_COLORS, donut } from '../ui.js';

export default async function render(el, ctx) { return ctx.params[0] ? profile(el, ctx, ctx.params[0] === 'me' ? S.me.id : Number(ctx.params[0])) : list(el, ctx); }

function roleChip(e) { return e.role === 'admin' ? html`<span class="chip primary">Admin</span>` : e.role === 'ceo' ? html`<span class="chip primary">CEO</span>` : e.org_wide ? html`<span class="chip primary">Designated manager</span>` : e.role === 'manager' ? html`<span class="chip info">Manager</span>` : html`<span class="chip">Employee</span>`; }

async function list(el, ctx) {
  const f = { q: '', all: '' };
  mount(el, html`<div class="page-head"><div><h1>People</h1><div class="muted small">${S.me.isAll ? 'Everyone in the organisation' : 'Your team'}</div></div>${S.me.isApprover ? html`<button class="btn primary" id="new">${icon('plus')} Add employee</button>` : ''}</div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search name, designation or department" aria-label="Search">${S.me.isApprover ? html`<label class="check"><input type="checkbox" id="all"> Include inactive staff</label>` : ''}</div><div id="res" class="card flush"><div class="spinner"></div></div>`);
  const load = async () => { const rows = await api.get('/employees' + qs(f)); mount($('#res', el), rows.length ? html`<div class="list">${rows.map((e) => html`<a class="item" href="#/people/${e.id}" style="align-items:center">${avatar(e.name)}<div class="grow"><div class="title">${e.name} ${e.active ? '' : html`<span class="chip bad">Inactive</span>`}</div><div class="meta"><span>${e.designation || ''}</span><span>${e.department || ''}</span>${e.manager_name ? html`<span>Reports to ${e.manager_name}</span>` : ''}</div></div><div class="side">${roleChip(e)}</div></a>`)}</div>` : empty('No one found')); };
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { f.q = e.target.value; load(); } }));
  el.addEventListener('change', (e) => { if (e.target.id === 'all') { f.all = e.target.checked ? '1' : ''; load(); } });
  $('#new', el)?.addEventListener('click', () => employeeForm(null, ctx)); load();
}

function employeeForm(e, ctx) {
  const me = S.me; const people = S.boot.people.filter((p) => !e || p.id !== e.id);
  modal({ title: e ? 'Edit ' + e.name : 'Add employee', wide: true, submit: 'Save', body: html`${formHtml([
    { name: 'name', label: 'Full name', required: true }, { name: 'email', label: 'Google email (used to sign in)', type: 'email', required: true, help: 'The person signs in with this Google account.' },
    { name: 'designation', label: 'Designation' }, { name: 'department_id', label: 'Department', type: 'select', options: S.boot.departments.map((d) => ({ v: d.id, l: d.name })) },
    { name: 'joining_date', label: 'Joining date', type: 'date' }, { name: 'manager_id', label: 'Reports to', type: 'select', options: people.filter((p) => p.role !== 'employee').map((p) => ({ v: p.id, l: p.name })) },
    { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', help: 'With country code if not Indian, e.g. +91 98470 00000' },
    { name: 'emergency_contact', label: 'Emergency contact' }, { name: 'address', label: 'Address' },
    { name: 'role', label: 'Access level', type: 'select', required: true, options: [{ v: 'employee', l: 'Employee – sees own work only' }, { v: 'manager', l: 'Manager – sees own team' }, ...(me.isApprover ? [{ v: 'ceo', l: 'CEO – sees and approves everything' }, { v: 'admin', l: 'Admin – full access, manages people and settings' }] : [])] },
    { name: 'daily_reports', label: 'Must submit daily plan and report', type: 'check' }, { name: 'active', label: 'Active (can sign in)', type: 'check' },
    ...(me.role === 'ceo' || me.role === 'admin' ? [{ name: 'org_wide', label: 'Designated manager: sees the whole organisation and can approve requests', type: 'check', full: true }] : [])], e ? { ...e, department_id: e.department_id ?? '', manager_id: e.manager_id ?? '' } : { role: 'employee', daily_reports: true, active: true }, 2)}`,
  onSubmit: async (d, _f, close) => { if (e) await api.patch(`/employees/${e.id}`, d); else await api.post('/employees', d); close(); toast('Saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } });
}

async function profile(el, ctx, id) {
  const d = await api.get(`/employees/${id}/overview`); const e = d.employee; const me = S.me;
  const total = d.byStatus.reduce((s, x) => s + x.n, 0);
  const comp = d.compliance.expected ? Math.round((d.compliance.submitted / d.compliance.expected) * 100) : null;
  mount(el, html`<div class="page-head"><div class="row">${avatar(e.name)}<div><a href="#/people" class="small">← People</a><h1 style="margin:0">${e.name}</h1><div class="muted">${e.designation || ''}${e.department ? ' · ' + e.department : ''}</div></div></div>
    <div class="row">${roleChip(e)}${e.active ? '' : html`<span class="chip bad">Inactive</span>`}${me.isApprover ? html`<button class="btn" id="edit">Edit</button>` : ''}${me.isApprover && e.id !== me.id ? (e.active ? html`<button class="btn danger" id="deactivate">Make inactive</button>` : html`<button class="btn ok" id="reactivate">Reactivate</button>`) : ''}<a class="btn" href="#/tasks?assignee=${e.id}&status=">${icon('tasks')} Tasks</a><a class="btn" href="#/reports/leave_attendance?employee=${e.id}&back=people/${e.id}">${icon('reports')} Attendance</a></div></div>
  <div class="grid g4" style="margin-bottom:1rem"><div class="kpi"><span class="n">${total}</span><span class="l">Tasks assigned</span></div><div class="kpi ${d.overdue ? 'bad' : 'ok'}"><span class="n">${d.overdue}</span><span class="l">Overdue</span></div>
    <div class="kpi ${pctClass(comp)}"><span class="n">${comp === null ? '—' : comp + '%'}</span><span class="l">Reports submitted (30 days)</span></div><div class="kpi"><span class="n">${d.wfhDays}</span><span class="l">WFH days this month</span><span class="tiny muted">${d.weekendHours} weekend hours</span></div></div>
  <div class="grid g2" style="align-items:start"><div class="stack">
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Work by project</h2></div>${d.projects.length ? html`<div class="table-wrap" style="border:0;border-radius:0"><table><thead><tr><th>Project</th><th class="num">Tasks</th><th class="num">Done</th><th class="num">Late</th><th style="min-width:120px">Avg progress</th></tr></thead><tbody>${d.projects.map((p) => html`<tr><td><a href="#/projects/${p.id}"><b>${p.name}</b></a><div class="tiny muted">${p.location || ''}</div></td><td class="num">${p.tasks}</td><td class="num">${p.completed}</td><td class="num">${p.overdue ? html`<span class="chip bad">${p.overdue}</span>` : 0}</td><td>${progressBar(p.progress)}</td></tr>`)}</tbody></table></div>` : empty('No tasks yet')}</div>
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Open tasks</h2></div>${d.openTasks.length ? html`<div class="list">${d.openTasks.map((t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>${t.project_name}</span></div><div style="max-width:240px;margin-top:.3rem">${progressBar(t.progress)}</div></div><div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.2rem">${statusChip(t.status)}</div></div></a>`)}</div>` : empty('No open tasks')}</div></div>
  <div class="stack"><div class="card"><h2>Leave balance (${S.boot.today.slice(0, 4)})</h2>${d.leave.filter((l) => l.check_balance || l.allotted || l.used).map((l) => html`<div class="row between" style="padding:.25rem 0"><span>${l.name}</span><span><b>${l.available}</b> <span class="muted small">of ${l.allotted} left · used ${l.used}</span></span></div>`)}</div>
    <div class="card"><h2>Latest daily reports</h2>${d.recentReports.length ? d.recentReports.map((r) => html`<div style="margin-bottom:.7rem"><b>${fmtDate(r.report_date)}</b>${r.support_needed ? html` <span class="chip bad">Needs support</span>` : ''}<div class="small" style="white-space:pre-wrap">${r.completed || r.worked_on || ''}</div></div>`) : html`<p class="muted" style="margin:0">No reports yet.</p>`}<a href="#/daily?tab=history">All reports</a></div>
    <div class="card"><h2>Contact</h2>${e.phone || e.whatsapp || e.emergency_contact || e.address ? html`<dl class="kv"><dt>Email</dt><dd>${e.email}</dd><dt>Phone</dt><dd>${e.phone || '—'}</dd><dt>WhatsApp</dt><dd>${e.whatsapp || '—'}</dd><dt>Emergency</dt><dd>${e.emergency_contact || '—'}</dd><dt>Address</dt><dd>${e.address || '—'}</dd><dt>Joined</dt><dd>${fmtDate(e.joining_date)}</dd><dt>Reports to</dt><dd>${e.manager_name || '—'}</dd></dl>` : html`<dl class="kv"><dt>Email</dt><dd>${e.email}</dd><dt>Joined</dt><dd>${fmtDate(e.joining_date)}</dd><dt>Reports to</dt><dd>${e.manager_name || '—'}</dd></dl>`}</div></div></div>`);
  $('#edit', el)?.addEventListener('click', () => employeeForm(e, ctx));
  const setActive = async (active) => {
    const open = d.openTasks.length;
    const msg = active
      ? `Reactivate ${e.name}? They will be able to sign in again and will get reminders and daily-report requests.`
      : `Make ${e.name} inactive? They will no longer be able to sign in, will not get reminders, and will not appear in pick lists. Their past work and reports are kept.${open ? ` They still have ${open} open task${open === 1 ? '' : 's'}; reassign ${open === 1 ? 'it' : 'them'} afterwards.` : ''}`;
    if (!(await confirmBox(msg, { yes: active ? 'Reactivate' : 'Make inactive', danger: !active }))) return;
    try {
      await api.patch(`/employees/${e.id}`, { active });
      toast(active ? `${e.name} is active again` : `${e.name} is now inactive`, 'ok');
      window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh();
    } catch (ex) { toast(ex.message, 'bad'); }
  };
  $('#deactivate', el)?.addEventListener('click', () => setActive(false));
  $('#reactivate', el)?.addEventListener('click', () => setActive(true));
}
