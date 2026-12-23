import { api } from '../api.js';
import { S, html, mount, $, $$, on, toast, modal, field, fmtDate, fmtShort, dueText, statusChip, progressBar, empty, avatar, esc, cap, projectOptions, personOptions, qs, addDays, todayStr, raw, icon } from '../ui.js';

export default async function render(el, ctx) {
  const me = S.me;
  const tabs = [['plan', 'Morning plan'], ['report', 'Evening report'], ...(me.isManager ? [['team', 'Team compliance']] : []), ['history', me.isManager ? 'Reports' : 'My reports']];
  let tab = ctx.query.get('tab') || 'plan'; if (!tabs.some((t) => t[0] === tab)) tab = 'plan';
  let date = clampDate(ctx.query.get('date'));
  mount(el, html`<div class="page-head"><h1>Daily reporting</h1></div><div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`)}</div><div id="tabbody"></div>`);
  let body = $('#tabbody', el);
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  const show = () => { const fresh = body.cloneNode(false); body.replaceWith(fresh); body = fresh; return { plan, report, team, history }[tab](body, { date, setDate: (d) => { date = d; show(); }, ctx }).catch((e) => mount(body, html`<div class="card empty">${e.message}</div>`)); };
  show();
}

// Daily dates never go past today: no plans or reports for future days.
const clampDate = (d) => (d && d <= todayStr() ? d : todayStr());
const dateBar = (date) => html`<div class="row" style="margin-bottom:.8rem"><button class="btn sm" data-shift="-1" aria-label="Previous day">‹</button><input type="date" id="d" value="${date}" style="width:auto" max="${todayStr()}" aria-label="Date"><button class="btn sm" data-shift="1" aria-label="Next day" ${date >= todayStr() ? 'disabled' : ''}>›</button><button class="btn sm" id="today">Today</button></div>`;
function wireDate(root, date, setDate) {
  $('#d', root).onchange = (e) => e.target.value && setDate(clampDate(e.target.value));
  $('#today', root).onclick = () => setDate(todayStr());
  on(root, 'click', '[data-shift]', (_e, b) => setDate(clampDate(addDays(date, Number(b.dataset.shift)))));
}
const newTaskRow = () => html`<div class="dep-owner row" data-new style="align-items:stretch"><input type="text" data-nt-title placeholder="New task title" aria-label="New task title" style="flex:2 1 200px"><select data-nt-project aria-label="Project" style="flex:1 1 150px"><option value="">Project…</option>${projectOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select><button type="button" class="btn sm danger" data-nt-del aria-label="Remove">✕</button></div>`;
const newSubtaskRow = (taskId, tasks = []) => html`<div class="dep-owner row" data-new-sub style="align-items:stretch"><input type="text" data-ns-title placeholder="New sub-task title" aria-label="New sub-task title" style="flex:2 1 200px"><select data-ns-task aria-label="Parent task" style="flex:1 1 150px"><option value="">Parent task…</option>${(tasks || []).filter((t) => t.status !== 'completed').map((p) => html`<option value="${p.id}" ${String(p.id) === String(taskId) ? 'selected' : ''}>${p.code}: ${p.title}</option>`)}</select><input type="date" data-ns-due placeholder="Due date" aria-label="Due date" style="width:auto;flex:0 0 140px"><button type="button" class="btn sm danger" data-ns-del aria-label="Remove">✕</button></div>`;
const readNew = (root) => $$('[data-new]', root).map((r) => ({ title: $('[data-nt-title]', r).value.trim(), project_id: $('[data-nt-project]', r).value })).filter((r) => r.title);
const readNewSub = (root) => $$('[data-new-sub]', root).map((r) => ({ title: $('[data-ns-title]', r).value.trim(), task_id: Number($('[data-ns-task]', r).value) || null, due_date: $('[data-ns-due]', r).value || null })).filter((r) => r.title && r.task_id);

// ------------------------------------------------------------------ plan
async function plan(body, { date, setDate, ctx }) {
  mount(body, raw('<div class="spinner"></div>'));
  const d = await api.get('/daily/today?date=' + date);
  const planned = new Set((d.plan?.items || []).filter((i) => i.task_id).map((i) => i.task_id));
  const other = (d.plan?.items || []).filter((i) => !i.task_id && i.text).map((i) => i.text).join('\n');
  mount(body, html`${dateBar(date)}
    ${d.offDay ? html`<div class="banner warn" style="margin-bottom:.8rem">${fmtDate(date)} is a non-working day (${d.offDay}).</div>` : ''}
    ${d.onLeave ? html`<div class="banner" style="margin-bottom:.8rem">You are on approved leave on this date.</div>` : d.wfh ? html`<div class="banner" style="margin-bottom:.8rem">You are working from home on this date.</div>` : ''}
    ${d.plan ? html`<div class="banner ok" style="margin-bottom:.8rem">Plan submitted. Your manager has been notified. You can still change it.</div>` : ''}
    ${d.previous && (d.previous.carry_forward || d.previous.pending) ? html`<div class="card" style="margin-bottom:.8rem;background:#fffbe9"><b>Carried forward from ${fmtDate(d.previous.report_date)}</b><div style="white-space:pre-wrap">${d.previous.carry_forward || d.previous.pending}</div></div>` : ''}
    <form id="pf" class="card stack"><h2>What will you work on today?</h2>
      ${d.myTasks.length || d.mySubtasks?.length ? html`<div class="label">Tick the tasks you plan to work on</div><div class="list" style="margin:0 -1rem">${d.myTasks.map((t) => html`<label class="item" style="cursor:pointer;align-items:center"><input type="checkbox" name="tid" value="${t.id}" ${planned.has(t.id) ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--primary)"><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>${t.code}</span><span>${t.project_name}</span>${statusChip(t.status)}</div></div><div class="side">${dueText(t.deadline, t.status)}</div></label>`)}${(d.mySubtasks || []).map((s) => html`<label class="item" style="cursor:pointer;align-items:center"><input type="checkbox" name="sid" value="${s.id}" ${planned.has('s' + s.id) ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--primary)"><span class="chip" style="flex:none">Sub-task</span><div class="grow"><div class="title"><a href="#/tasks/${s.task_id}">${s.task_code}: ${s.title}</a></div><div class="meta"><span>${s.project_name}</span>${s.due_date ? html`<span>Due ${fmtShort(s.due_date)}</span>` : ''}</div></div><div class="side">${s.due_date ? dueText(s.due_date, 'pending') : ''}</div></label>`)}</div>` : html`<p class="muted">You have no open tasks. Add a new task below.</p>`}
      <div><div class="label">New task, not in the list?</div><div id="newrows">${newTaskRow()}</div><button type="button" class="btn sm" id="addnew">${icon('plus')} Add another new task</button></div>
      <div><div class="label">New sub-task under a task?</div><div id="newsubrows"></div><button type="button" class="btn sm" id="addnewsub">${icon('plus')} Add a new sub-task</button></div>
      ${field({ name: 'notes', label: 'Notes for your manager (optional)', type: 'textarea', rows: 2 }, d.plan?.notes)}
      <div id="err" class="banner bad hide" role="alert"></div>
      <button class="btn primary" type="submit">${d.plan ? 'Update plan' : 'Submit plan'}</button></form>`);
  wireDate(body, date, setDate);
  const addNewTask = () => $('#newrows', body).insertAdjacentHTML('beforeend', newTaskRow().s);
  const addNewSub = () => $('#newsubrows', body).insertAdjacentHTML('beforeend', newSubtaskRow(null, d.myTasks).s);
  $('#addnew', body).onclick = addNewTask;
  $('#addnewsub', body).onclick = addNewSub;
  body.onclick = (e) => { if (e.target.closest('[data-nt-del]')) e.target.closest('[data-new]').remove(); if (e.target.closest('[data-ns-del]')) e.target.closest('[data-new-sub]').remove(); };
  $('#pf', body).onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; const err = $('#err', body); err.classList.add('hide');
    const items = [...$$('[name=tid]:checked', f).map((c) => ({ task_id: c.value })), ...$$('[name=sid]:checked', f).map((c) => ({ subtask_id: c.value }))];
    const nt = readNew(body);
    const nsub = readNewSub(body);
    if (nt.some((n) => !n.project_id)) { err.textContent = 'Please choose a project for each new task.'; err.classList.remove('hide'); return; }
    // Pre-create subtasks before saving the plan
    if (nsub.length) {
      for (const s of nsub) {
        try { await api.post('/subtasks/' + s.task_id, { title: s.title, due_date: s.due_date || null }); } catch (ex) { /* best effort */ }
      }
    }
    try { await api.put('/daily/plan', { date, notes: f.notes.value, items, new_tasks: nt }); toast('Plan saved. Your manager has been notified.', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); setDate(date); } catch (ex) { err.textContent = ex.message; err.classList.remove('hide'); }
  };
}

// ------------------------------------------------------------------ evening report
async function report(body, { date, setDate }) {
  mount(body, raw('<div class="spinner"></div>'));
  const d = await api.get('/daily/today?date=' + date);
  let r = d.report || {};
  // Report fields removed — only planned tasks and subtasks are shown below
  const linked = new Map((r.tasks || []).map((t) => [t.task_id, t.progress]));
  const plannedIds = new Set((d.plan?.items || []).filter((i) => i.task_id).map((i) => i.task_id));
  // Also get planned subtask ids from plan
  const planSubtaskIds = new Set((d.plan?.items || []).filter((i) => i.subtask_id).map((i) => i.subtask_id));
  const show = d.myTasks.filter((t) => t.status !== 'completed' || linked.has(t.id));
  mount(body, html`${dateBar(date)}
    ${d.report ? html`<div class="banner ok" style="margin-bottom:.8rem">Report submitted. You can still change it.</div>` : ''}
    <form id="rf" class="card stack">
      ${d.myTasks.length ? html`<div><div class="label">Tick what you worked on today and update progress</div><div class="list" style="margin:0 -1rem">${show.map((t) => html`<div class="item" style="align-items:center;flex-wrap:wrap"><input type="checkbox" name="lt" value="${t.id}" ${linked.has(t.id) || plannedIds.has(t.id) ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--primary)" aria-label="Worked on ${t.title}"><div class="grow" style="min-width:160px"><div class="title"><a href="#/tasks/${t.id}">${t.title}</a></div><div class="meta"><span>${t.code}</span><span>${t.project_name}</span>${statusChip(t.status)}</div></div><label class="small muted" style="display:flex;align-items:center;gap:.4rem">Progress <input type="number" data-prog="${t.id}" min="0" max="100" step="5" value="${linked.get(t.id) ?? t.progress}" style="width:84px" aria-label="Progress percent for ${t.title}">%</label></div>`)}</div></div>` : html`<p class="muted">No tasks to report on.</p>`}
      ${d.mySubtasks?.length ? html`<div style="margin-top:.6rem"><div class="label">Sub-tasks</div><div class="list" style="margin:0 -1rem">${d.mySubtasks.map((s) => html`<label class="item" style="cursor:pointer;align-items:center;flex-wrap:wrap"><input type="checkbox" name="lsid" value="${s.id}" ${planSubtaskIds.has(s.id) ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--primary)"><span class="chip" style="flex:none">Sub-task</span><div class="grow"><div class="title"><a href="#/tasks/${s.task_id}">${s.task_code}: ${s.title}</a></div><div class="meta"><span>${s.project_name}</span>${s.due_date ? html`<span>Due ${fmtShort(s.due_date)}</span>` : ''}</div></div><div class="side"><button type="button" class="btn sm primary" data-subdone="${s.id}" style="font-size:.78rem">Done</button></div></label>`)}</div></div>` : ''}
      <div style="margin-top:.6rem"><div class="label">Worked on something new?</div><div id="newrows">${newTaskRow()}</div><button type="button" class="btn sm" id="addnew">${icon('plus')} Add another new task</button></div>
      <div><div class="label">New sub-task under a task?</div><div id="newsubrows"></div><button type="button" class="btn sm" id="addnewsub">${icon('plus')} Add a new sub-task</button></div>
      <div id="err" class="banner bad hide" role="alert"></div>
      <button class="btn primary" type="submit">${d.report ? 'Update report' : 'Submit report'}</button></form>`);
  wireDate(body, date, setDate);
  $('#addnew', body).onclick = () => $('#newrows', body).insertAdjacentHTML('beforeend', newTaskRow().s);
  $('#addnewsub', body).onclick = () => $('#newsubrows', body).insertAdjacentHTML('beforeend', newSubtaskRow(null, d.myTasks).s);
  body.onclick = (e) => { if (e.target.closest('[data-nt-del]')) e.target.closest('[data-new]').remove(); if (e.target.closest('[data-ns-del]')) e.target.closest('[data-new-sub]').remove(); };
  // Mark sub-task done inline from report
  on(body, 'click', '[data-subdone]', async (_e, btn) => {
    const sid = Number(btn.dataset.subdone);
    const c = await new Promise((resolve) => {
      modal({ title: 'Mark sub-task done', submit: 'Done', body: field({ name: 'comment', label: 'Completion note', type: 'textarea', rows: 2, required: true }),
        onSubmit: async (data, _f, close) => { close(); resolve(data.comment); } });
    });
    if (!c) return;
    try { await api.post('/subtasks/' + sid + '/done', { comment: c }); toast('Sub-task completed', 'ok'); setDate(date); } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('#rf', body).onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; const err = $('#err', body); err.classList.add('hide');
    const tasks = $$('[name=lt]:checked', f).map((c) => ({ task_id: c.value, progress: $(`[data-prog="${c.value}"]`, f).value }));
    const nt = readNew(body);
    const nsub = readNewSub(body);
    if (nt.some((n) => !n.project_id)) { err.textContent = 'Please choose a project for each new task.'; err.classList.remove('hide'); return; }
    // Pre-create subtasks
    if (nsub.length) {
      for (const s of nsub) {
        try { await api.post('/subtasks/' + s.task_id, { title: s.title, due_date: s.due_date || null }); } catch (ex) { /* best effort */ }
      }
    }
    const payload = { date, tasks, new_tasks: nt };
    try {
      const res = await api.put('/daily/report', payload);
      toast('Report submitted. Thank you!', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot'));
      if (res.warnings?.length) { await new Promise((ok) => modal({ title: 'Report saved. Please check:', body: html`<p>Your report is saved, but some task updates need attention:</p><ul>${res.warnings.map((w) => html`<li>${w}</li>`)}</ul>`, onSubmit: async (_d, _f, close) => { close(); ok(); }, submit: 'OK', cancel: 'Close' })); }
      setDate(date);
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hide'); err.scrollIntoView({ block: 'center' }); }
  };
}

// ------------------------------------------------------------------ team compliance
async function team(body, { date, setDate }) {
  mount(body, raw('<div class="spinner"></div>'));
  const c = await api.get('/daily/compliance?date=' + date);
  const miss = c.rows.filter((r) => r.status === 'missing').length, sub = c.rows.filter((r) => r.status === 'submitted').length;
  mount(body, html`${dateBar(date)}
    ${c.offDay ? html`<div class="banner warn" style="margin-bottom:.8rem">${fmtDate(date)} is a non-working day (${c.offDay}).</div>` : html`<div class="grid g4" style="margin-bottom:.8rem"><div class="kpi ok"><span class="n">${sub}</span><span class="l">Submitted report</span></div><div class="kpi ${miss ? 'bad' : 'ok'}"><span class="n">${miss}</span><span class="l">Not submitted</span></div><div class="kpi"><span class="n">${c.rows.filter((r) => r.plan_at).length}</span><span class="l">Submitted plan</span></div><div class="kpi info"><span class="n">${c.rows.filter((r) => r.status === 'leave').length}</span><span class="l">On leave</span></div></div>`}
    <div class="card flush"><div class="table-wrap" style="border:0"><table><thead><tr><th>Person</th><th>Morning plan</th><th>Evening report</th><th>Status</th><th></th></tr></thead><tbody>
      ${c.rows.map((r) => html`<tr><td><b>${r.name}</b><div class="tiny muted">${r.designation || ''}</div></td>
        <td>${r.plan_at ? html`<span class="chip ok">✓ ${new Date(r.plan_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>` : html`<span class="chip">—</span>`}</td>
        <td>${r.report_at ? html`<span class="chip ok">✓ ${new Date(r.report_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>${r.support_needed ? html` <span class="chip bad">Needs support</span>` : ''}` : html`<span class="chip ${r.status === 'missing' ? 'bad' : ''}">—</span>`}</td>
        <td>${r.status === 'submitted' ? html`<span class="chip ok">Submitted</span>` : r.status === 'missing' ? html`<span class="chip bad">Missing</span>` : r.status === 'leave' ? html`<span class="chip info">On leave</span>` : html`<span class="chip">Off day</span>`}${r.wfh ? html` <span class="chip primary">WFH</span>` : ''}</td>
        <td>${r.report_at ? html`<button class="btn sm" data-view="${r.id}">Read</button>` : ''}</td></tr>`)}</tbody></table></div></div>`);
  wireDate(body, date, setDate);
  on(body, 'click', '[data-view]', async (_e, b) => { const rows = await api.get('/daily/reports' + qs({ employee: b.dataset.view, from: date, to: date })); showReports(rows); });
}

function reportCard(r) {
  return html`<div class="card" style="margin-bottom:.8rem"><div class="row between"><div class="row">${avatar(r.employee_name)}<div><b>${r.employee_name}</b><div class="small muted">${fmtDate(r.report_date)}</div></div></div>${r.support_needed ? html`<span class="chip bad">Needs support</span>` : ''}</div>
    <dl class="kv" style="margin-top:.7rem"><dt>Completed</dt><dd style="white-space:pre-wrap">${r.completed || '—'}</dd><dt>Worked on</dt><dd style="white-space:pre-wrap">${r.worked_on || '—'}</dd>
    <dt>Pending</dt><dd style="white-space:pre-wrap">${r.pending || '—'}</dd><dt>Why pending</dt><dd style="white-space:pre-wrap">${r.pending_reason || '—'}</dd><dt>Carry forward</dt><dd style="white-space:pre-wrap">${r.carry_forward || '—'}</dd>
    <dt>Support needed</dt><dd>${r.support_needed ? r.support_details : 'No'}</dd>${r.tasks.length ? html`<dt>Linked tasks</dt><dd>${r.tasks.map((t) => html`<div><a href="#/tasks/${t.task_id}" data-close>${t.code} ${t.title}</a>${t.progress !== null ? ` → ${t.progress}%` : ''}</div>`)}</dd>` : ''}</dl></div>`;
}
function showReports(rows) { modal({ title: 'Daily report', wide: true, body: rows.length ? html`${rows.map(reportCard)}` : empty('No report found') }); }

// ------------------------------------------------------------------ history
async function history(body) {
  const me = S.me; const f = { employee: '', from: addDays(todayStr(), -14), to: todayStr(), support: '' };
  mount(body, html`<div class="toolbar">${me.isManager ? html`<select id="emp" aria-label="Employee"><option value="">Everyone in view</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>` : ''}<input type="date" id="from" value="${f.from}" aria-label="From"><input type="date" id="to" value="${f.to}" aria-label="To">${me.isManager ? html`<label class="check"><input type="checkbox" id="sup"> Needs support</label>` : ''}</div><div id="res"><div class="spinner"></div></div>`);
  const load = async () => { try { const rows = await api.get('/daily/reports' + qs({ employee: f.employee || (me.isManager ? '' : me.id), from: f.from, to: f.to, support: f.support })); mount($('#res', body), rows.length ? html`${rows.map(reportCard)}` : empty('No reports in this period')); } catch (e) { mount($('#res', body), html`<div class="empty">${e.message}</div>`); } };
  body.onchange = (e) => { const m = { emp: 'employee', from: 'from', to: 'to' }[e.target.id]; if (m) f[m] = e.target.value; if (e.target.id === 'sup') f.support = e.target.checked ? '1' : ''; load(); };
  load();
}