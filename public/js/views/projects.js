import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, field, formHtml, fmtDate, fmtShort, statusChip, prioChip, dueText, progressBar, empty, avatar, personOptions, cap, raw, STATUS, STATUS_COLORS, donut } from '../ui.js';

export default async function render(el, ctx) { return ctx.params[0] ? detail(el, ctx, Number(ctx.params[0])) : list(el, ctx); }

const PSTATUS = [['planned', 'Planned'], ['active', 'Active'], ['on_hold', 'On hold'], ['completed', 'Completed']];

function projectForm(p, ctx) {
  const progs = S.boot.programmes;
  modal({ title: p ? 'Edit project' : 'New project', submit: 'Save', body: formHtml([
    { name: 'name', label: 'Project name', required: true, full: true, placeholder: 'e.g. Kozhikode Learning Centres' }, { name: 'programme_id', label: 'Programme', type: 'select', options: progs.map((x) => ({ v: x.id, l: x.name })) }, { name: 'location', label: 'Location / district' },
    { name: 'lead_id', label: 'Project lead', type: 'select', options: personOptions() }, { name: 'status', label: 'Status', type: 'select', options: PSTATUS.map(([v, l]) => ({ v, l })) },
    { name: 'start_date', label: 'Start date', type: 'date' }, { name: 'end_date', label: 'End date', type: 'date' }, { name: 'description', label: 'Description', type: 'textarea', rows: 3, full: true }], p?.project || p || { status: 'active' }, 2),
  onSubmit: async (d, _f, close) => { if (p) await api.patch(`/projects/${p.project?.id || p.id}`, d); else await api.post('/projects', d); close(); toast('Project saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } });
}
function programmeForm(ctx) {
  modal({ title: 'New programme', submit: 'Save', body: formHtml([{ name: 'name', label: 'Programme name', required: true, full: true }, { name: 'description', label: 'Description', type: 'textarea', rows: 2, full: true }]),
    onSubmit: async (d, _f, close) => { await api.post('/programmes', d); close(); toast('Programme saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); setTimeout(ctx.refresh, 300); } });
}

async function list(el, ctx) {
  const rows = await api.get('/projects'); const me = S.me;
  const groups = Map.groupBy(rows, (p) => p.programme_name || 'General');
  const totals = { tasks: rows.reduce((s, p) => s + p.tasks, 0), done: rows.reduce((s, p) => s + p.completed, 0), over: rows.reduce((s, p) => s + p.overdue, 0) };
  mount(el, html`<div class="page-head"><div><h1>Projects</h1><div class="muted small">Overall progress of each programme, built from the tasks inside it</div></div><div class="row">${me.isAll ? html`<button class="btn" id="newprog">${icon('plus')} Programme</button>` : ''}${me.isManager ? html`<button class="btn primary" id="newproj">${icon('plus')} New project</button>` : ''}<a class="btn" href="#/reports/project_employee">${icon('reports')} Project × employee</a></div></div>
    <div class="grid g4" style="margin-bottom:1rem"><div class="kpi"><span class="n">${rows.length}</span><span class="l">Projects</span></div><div class="kpi"><span class="n">${totals.tasks}</span><span class="l">Tasks</span></div><div class="kpi ok"><span class="n">${totals.done}</span><span class="l">Completed</span></div><div class="kpi ${totals.over ? 'bad' : 'ok'}"><span class="n">${totals.over}</span><span class="l">Overdue</span></div></div>
    ${rows.length ? [...groups].map(([g, ps]) => html`<h2 style="margin-top:1rem">${g}</h2><div class="grid g2">${ps.map((p) => html`<a class="card" href="#/projects/${p.id}" style="color:inherit;text-decoration:none"><div class="row between"><h3 style="margin:0">${p.name}</h3><span class="chip ${p.status === 'active' ? 'ok' : p.status === 'on_hold' ? 'warn' : ''}">${cap(p.status)}</span></div>
      <div class="muted small" style="margin:.2rem 0 .6rem">${p.location || ''}${p.lead_name ? ' · Lead: ' + p.lead_name : ''}</div>${progressBar(p.progress, p.overdue ? 'warn' : '')}
      <div class="row small muted" style="margin-top:.5rem"><span>${p.completed}/${p.tasks} tasks done</span>${p.overdue ? html`<span class="chip bad">${p.overdue} overdue</span>` : ''}${p.stuck ? html`<span class="chip warn">${p.stuck} blocked / on hold</span>` : ''}</div></a>`)}</div>`) : empty('No projects yet', 'Projects appear here when you have tasks in them.')}`);
  $('#newproj', el)?.addEventListener('click', () => projectForm(null, ctx)); $('#newprog', el)?.addEventListener('click', () => programmeForm(ctx));
}

async function detail(el, ctx, id) {
  const d = await api.get(`/projects/${id}`); const p = d.project; const s = d.stats; const me = S.me;
  const items = Object.keys(STATUS).map((k) => ({ label: STATUS[k][0], value: s[k] ?? 0, color: STATUS_COLORS[k] }));
  mount(el, html`<div class="page-head"><div><a href="#/projects" class="small">← All projects</a><h1 style="margin-top:.3rem">${p.name}</h1><div class="row muted"><span>${p.programme_name || 'No programme'}</span>${p.location ? html`<span>· ${p.location}</span>` : ''}<span class="chip ${p.status === 'active' ? 'ok' : ''}">${cap(p.status)}</span></div></div>
    <div class="row">${d.canEdit ? html`<button class="btn" id="edit">Edit project</button>` : ''}<a class="btn primary" href="#/tasks?project=${p.id}&status=">${icon('tasks')} All tasks</a><a class="btn" href="#/reports/project_employee?project=${p.id}">${icon('reports')} Report</a></div></div>
  <div class="grid g2" style="align-items:start"><div class="stack">
    <div class="card"><h2>Overall progress</h2>${progressBar(s.progress, s.overdue ? 'warn' : '')}<div class="donut-wrap" style="margin-top:.8rem">${donut(items.map((i) => ({ value: i.value, color: i.color })))}<div class="legend">${items.map((i) => html`<div><i style="background:${i.color}"></i>${i.label}: <b>${i.value}</b></div>`)}<div><i style="background:#d64541"></i>Overdue: <b>${s.overdue}</b></div></div></div>
      <dl class="kv" style="margin-top:.8rem"><dt>Lead</dt><dd>${p.lead_name || '—'}</dd><dt>Dates</dt><dd>${fmtDate(p.start_date)} – ${fmtDate(p.end_date)}</dd><dt>Weekend work</dt><dd>${d.weekendHours} hours</dd>${p.description ? html`<dt>About</dt><dd>${p.description}</dd>` : ''}</dl></div>
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Who is working on this project</h2></div>${d.contributors.length ? html`<div class="table-wrap" style="border:0;border-radius:0"><table><thead><tr><th>Person</th><th class="num">Tasks</th><th class="num">Done</th><th class="num">Overdue</th><th style="min-width:130px">Progress</th></tr></thead><tbody>${d.contributors.map((c) => html`<tr><td>${me.isManager ? html`<a href="#/people/${c.id}"><b>${c.name}</b></a>` : html`<b>${c.name}</b>`}<div class="tiny muted">${c.designation || ''}</div></td><td class="num">${c.tasks}</td><td class="num">${c.completed}</td><td class="num">${c.overdue ? html`<span class="chip bad">${c.overdue}</span>` : 0}</td><td>${progressBar(c.progress)}</td></tr>`)}</tbody></table></div>` : empty('No one is assigned yet')}</div></div>
  <div class="stack">
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Tasks</h2></div>${d.tasks.length ? html`<div class="list">${d.tasks.map((t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>${t.code}</span><span>${t.assignee_names}</span></div><div style="max-width:260px;margin-top:.3rem">${progressBar(t.progress, t.overdue ? 'bad' : t.status === 'completed' ? 'ok' : '')}</div></div><div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.2rem">${statusChip(t.status)}</div></div></a>`)}</div>` : empty('No tasks yet')}</div>
    ${d.meetings.length ? html`<div class="card"><h2>Meetings</h2>${d.meetings.map((m) => html`<div class="row between"><a href="#/meetings/${m.id}">${m.title}</a><span class="muted small">${fmtShort(m.meeting_date)}</span></div>`)}</div>` : ''}
    ${d.stories.length ? html`<div class="card"><h2>Stories</h2>${d.stories.map((st) => html`<div class="row between"><a href="#/stories?open=${st.id}">${st.title}</a><span class="muted small">${fmtShort(st.story_date)}</span></div>`)}</div>` : ''}</div></div>`);
  $('#edit', el)?.addEventListener('click', () => projectForm(d, ctx));
}
