import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtShort, fmtDateTime, dueText, statusChip, prioChip, progressBar, empty, avatar, approvalChip, cap, STATUS, PRIORITY, projectOptions, personOptions, debounce, qs, raw, todayStr, esc } from '../ui.js';

const view = { mine: 'My tasks', team: 'My team', all: 'Everyone' };

export default async function render(el, ctx) {
  if (ctx.params[0]) return detail(el, ctx, Number(ctx.params[0]));
  return list(el, ctx);
}

// =============================================================== list
async function list(el, ctx) {
  const me = S.me; const q = ctx.query;
  const f = { view: q.get('view') || (me.isAll ? 'all' : me.isManager && me.teamIds.length ? 'team' : 'mine'), status: q.get('status') || (q.get('overdue') || q.get('verification') ? '' : 'open'), overdue: q.get('overdue') || '', verification: q.get('verification') || '', project: q.get('project') || '', assignee: q.get('assignee') || '', priority: '', q: '', tab: 'tasks' };
  const views = me.isAll ? ['mine', 'all'] : me.isManager && me.teamIds.length ? ['mine', 'team'] : ['mine'];
  if (!views.includes(f.view)) f.view = views[0];

  mount(el, html`<div class="page-head"><h1>Tasks</h1><button class="btn primary" id="newtask">${icon('plus')} New task</button></div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search by title or ID" aria-label="Search tasks">
      ${views.length > 1 ? html`<div class="seg" id="seg">${views.map((v) => html`<button type="button" data-v="${v}" class="${f.view === v ? 'on' : ''}">${view[v]}</button>`)}</div>` : ''}
      <select id="status" aria-label="Status"><option value="open" ${f.status === 'open' ? 'selected' : ''}>Open tasks</option><option value="" ${f.status === '' ? 'selected' : ''}>All statuses</option>${Object.entries(STATUS).map(([k, v]) => html`<option value="${k}" ${f.status === k ? 'selected' : ''}>${v[0]}</option>`)}</select>
      <select id="project" aria-label="Project"><option value="">All projects</option>${projectOptions().map((p) => html`<option value="${p.v}" ${String(p.v) === f.project ? 'selected' : ''}>${p.l}</option>`)}</select>
      ${me.isManager ? html`<select id="assignee" aria-label="Assigned to"><option value="">Anyone</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}" ${String(p.v) === f.assignee ? 'selected' : ''}>${p.l}</option>`)}</select>` : ''}
      <select id="priority" aria-label="Priority"><option value="">Any priority</option>${Object.entries(PRIORITY).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
      <select id="verif" aria-label="Verification"><option value="">Any verification</option><option value="pending" ${f.verification === 'pending' ? 'selected' : ''}>Waiting for verification</option><option value="verified">Verified</option><option value="returned">Returned</option></select>
      <label class="check"><input type="checkbox" id="overdue" ${f.overdue ? 'checked' : ''}> Overdue only</label>
      <button class="btn sm" id="series">${icon('repeat')} Recurring</button></div>
    <div class="card flush" id="results"><div class="spinner"></div></div>`);

  const results = $('#results', el);
  async function load() {
    const params = { view: f.view, status: f.status, overdue: f.overdue ? '1' : '', project: f.project, assignee: f.assignee, priority: f.priority, q: f.q, verification: f.verification };
    try {
      const rows = await api.get('/tasks' + qs(params));
      mount(results, rows.length ? html`<div class="list">${rows.map(card)}</div><div class="small muted" style="padding:.6rem 1rem">${rows.length} task${rows.length === 1 ? '' : 's'}</div>` : empty('No tasks found', 'Change the filters or add a new task.'));
    } catch (e) { mount(results, html`<div class="empty">${e.message}</div>`); }
  }
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { f.q = e.target.value; load(); } }, 300));
  el.addEventListener('change', (e) => {
    const m = { status: 'status', project: 'project', assignee: 'assignee', priority: 'priority', verif: 'verification' }[e.target.id];
    if (m) { f[m] = e.target.value; load(); } else if (e.target.id === 'overdue') { f.overdue = e.target.checked ? '1' : ''; if (f.overdue) { f.status = 'open'; $('#status', el).value = 'open'; } load(); }
  });
  on(el, 'click', '#seg button', (_e, b) => { f.view = b.dataset.v; $$('#seg button', el).forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('#newtask', el).onclick = () => taskForm(null, ctx);
  $('#series', el).onclick = () => seriesList(ctx);
  if (q.get('new')) taskForm(null, ctx);
  load();
}

const card = (t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}" title="${PRIORITY[t.priority]} priority"></span>
  <div class="grow"><div class="title">${t.title}${t.recur_parent_id ? html` <span class="muted" title="Recurring">${icon('repeat')}</span>` : ''}</div>
  <div class="meta"><span>${t.code}</span><span>${t.project_name}${t.project_location ? ' · ' + t.project_location : ''}</span><span>${t.assignees.map((a) => a.name).join(', ')}</span>${t.open_dependencies > 0 ? html`<span class="chip warn">Waiting on ${t.open_dependencies} task${t.open_dependencies > 1 ? 's' : ''}</span>` : ''}${t.verification_status === 'pending' ? html`<span class="chip info">Verify</span>` : ''}</div>
  <div style="margin-top:.4rem;max-width:340px">${progressBar(t.progress, t.overdue ? 'bad' : t.status === 'completed' ? 'ok' : '')}</div></div>
  <div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.25rem">${statusChip(t.status)}</div></div></a>`;

async function seriesList() {
  const rows = await api.get('/tasks/series');
  modal({ title: 'Recurring task series', body: rows.length ? html`<div class="list">${rows.map((t) => html`<a class="item" href="#/tasks/${t.id}" data-close><div class="grow"><div class="title">${t.title}</div><div class="meta"><span>Every ${t.recur_interval > 1 ? t.recur_interval + ' ' : ''}${t.recurrence === 'daily' ? 'day' : t.recurrence === 'weekly' ? 'week' : 'month'}${t.recur_interval > 1 ? 's' : ''}</span><span>${t.assignees.map((a) => a.name).join(', ')}</span><span>${t.project_name}</span>${t.recur_until ? html`<span>until ${fmtDate(t.recur_until)}</span>` : ''}</div></div></a>`)}</div>` : empty('No recurring tasks', 'Create a task and choose “Repeats”.') });
}

// =============================================================== form
export async function taskForm(task, ctx, preset = {}) {
  const me = S.me; const isEdit = !!task;
  const assignable = personOptions(S.boot.assignable);
  const open = (await api.get('/tasks?status=open&view=all')).filter((t) => !task || t.id !== task.id);
  const depOpts = open.map((t) => ({ v: t.id, l: `${t.code} · ${t.title}` }));
  const owners = personOptions();
  const fullEdit = !isEdit || task.can_edit_all;
  const values = task ? { ...task, assignee_ids: task.assignees.map((a) => a.id), project_id: task.project_id } : { priority: 'medium', assignee_ids: [me.id], recurrence: 'none', recur_interval: 1, ...preset };
  const depRow = (d = {}) => html`<div class="dep-owner row" data-dep style="align-items:stretch"><select data-dep-task aria-label="Depends on task" style="flex:2 1 220px"><option value="">Depends on task…</option>${depOpts.map((o) => html`<option value="${o.v}" ${String(o.v) === String(d.depends_on_id) ? 'selected' : ''}>${o.l}</option>`)}</select>
    <select data-dep-owner aria-label="Who clears the dependency" style="flex:1 1 150px"><option value="">Responsible person…</option>${owners.map((o) => html`<option value="${o.v}" ${String(o.v) === String(d.owner_id) ? 'selected' : ''}>${o.l}</option>`)}</select><button type="button" class="btn sm danger" data-dep-del aria-label="Remove">✕</button></div>`;

  const body = html`${formHtml([
    { name: 'title', label: 'Task title', required: true, full: true, placeholder: 'e.g. Visit Beypore centre and update register' },
    { name: 'description', label: 'Details', type: 'textarea', rows: 4, full: true, placeholder: 'What exactly must be done? Any instructions?' },
    { name: 'project_id', label: 'Project / category', type: 'select', required: true, options: projectOptions() },
    { name: 'priority', label: 'Priority', type: 'select', required: true, options: Object.entries(PRIORITY).map(([v, l]) => ({ v, l })) },
    { name: 'assignee_ids', label: 'Assigned to (one or more)', type: 'checks', options: assignable, full: true },
    { name: 'start_date', label: 'Start date', type: 'date' },
    { name: 'deadline', label: 'Deadline', type: 'date' },
  ], values, 2)}
  ${!isEdit || task.is_template ? html`<div class="form-grid two">${field({ name: 'recurrence', label: 'Repeats', type: 'select', options: [{ v: 'none', l: 'Does not repeat' }, { v: 'daily', l: 'Every working day' }, { v: 'weekly', l: 'Weekly' }, { v: 'monthly', l: 'Monthly' }] }, values.recurrence)}${field({ name: 'recur_until', label: 'Repeat until (optional)', type: 'date' }, values.recur_until)}${field({ name: 'recur_interval', label: 'Every … (1 = every time)', type: 'number', min: 1, max: 52 }, values.recur_interval)}</div><div class="help small muted" style="margin:-.4rem 0 .8rem">A repeating task needs a start date. New copies are created automatically.</div>` : ''}
  ${fullEdit ? html`<div class="label">Dependencies <span class="muted small">(this task cannot be completed until these are done)</span></div><div id="deps">${(task?.dependencies || []).map(depRow)}</div><button type="button" class="btn sm" id="adddep">${icon('plus')} Add dependency</button>` : ''}`;

  const m = modal({ title: isEdit ? `Edit ${task.code}` : 'New task', body, wide: true, submit: isEdit ? 'Save changes' : 'Create task', onOpen: (ov) => {
    $('#adddep', ov)?.addEventListener('click', () => { $('#deps', ov).insertAdjacentHTML('beforeend', depRow().s); });
    ov.addEventListener('click', (e) => { if (e.target.closest('[data-dep-del]')) e.target.closest('[data-dep]').remove(); });
  }, onSubmit: async (data, form, close) => {
    const deps = $$('[data-dep]', form).map((r) => ({ depends_on_id: $('[data-dep-task]', r).value, owner_id: $('[data-dep-owner]', r).value })).filter((d) => d.depends_on_id);
    const payload = { ...data, dependencies: deps };
    if (!data.assignee_ids?.length) payload.assignee_ids = [me.id];
    let res;
    if (isEdit) res = await api.patch(`/tasks/${task.id}`, fullEdit ? payload : { status: data.status });
    else res = await api.post('/tasks', payload);
    close(); toast(isEdit ? 'Task saved' : 'Task created', 'ok');
    if (!isEdit && !res.is_template) location.hash = `#/tasks/${res.id}`; else ctx?.refresh?.();
  } });
  void m;
}

// =============================================================== detail
async function detail(el, ctx, id) {
  const t = await api.get(`/tasks/${id}`);
  const me = S.me; const today = todayStr();
  const late = t.status !== 'completed' && t.deadline && t.deadline < today;
  mount(el, html`<div class="page-head"><div><a href="#/tasks" class="small">← All tasks</a><h1 style="margin-top:.3rem">${t.title}</h1>
      <div class="row" style="margin-top:.3rem"><span class="muted">${t.code}</span>${statusChip(t.status)}${prioChip(t.priority)}${t.is_template ? html`<span class="chip primary">${icon('repeat')} Recurring series</span>` : t.series ? html`<a class="chip primary" href="#/tasks/${t.series.id}">${icon('repeat')} From series ${t.series.code}</a>` : ''}${late ? html`<span class="chip bad">Overdue</span>` : ''}${t.verification_status === 'pending' ? html`<span class="chip info">Waiting for verification</span>` : t.verification_status === 'verified' ? html`<span class="chip ok">Verified</span>` : t.verification_status === 'returned' ? html`<span class="chip bad">Returned</span>` : ''}</div></div>
    <div class="row">${t.can_update && !t.is_template ? html`<button class="btn primary" id="update">Update progress</button>` : ''}${t.can_verify && t.status === 'completed' && t.verification_status === 'pending' ? html`<button class="btn ok" id="verify">Verify</button><button class="btn danger" id="return">Return</button>` : ''}
      ${t.can_update && t.status !== 'completed' && !t.is_template ? html`<button class="btn" id="extend">Ask for more time</button>` : ''}${t.can_edit_all ? html`<button class="btn" id="edit">Edit</button>` : ''}${t.can_edit_all ? html`<button class="btn danger" id="delete">Delete</button>` : ''}</div></div>

  ${t.pending_extension ? html`<div class="banner warn" style="margin-bottom:.8rem">An extension to ${fmtDate(t.pending_extension.payload.new_deadline)} is waiting for approval.</div>` : ''}
  ${t.open_dependencies > 0 ? html`<div class="banner warn" style="margin-bottom:.8rem">This task is waiting for ${t.open_dependencies} other task${t.open_dependencies > 1 ? 's' : ''} to be completed.</div>` : ''}
  ${t.verification_status === 'returned' && t.verification_comment ? html`<div class="banner bad" style="margin-bottom:.8rem"><b>Returned by ${t.verifier_name}:</b> ${t.verification_comment}</div>` : ''}

  <div class="grid g2" style="align-items:start">
   <div class="stack">
    <div class="card"><h2>Details</h2>${t.description ? html`<p style="white-space:pre-wrap;margin-top:0">${t.description}</p>` : html`<p class="muted">No description.</p>`}
      <div style="margin:.6rem 0">${progressBar(t.progress, late ? 'bad' : t.status === 'completed' ? 'ok' : '')}</div>
      <dl class="kv"><dt>Project</dt><dd><a href="#/projects/${t.project_id}">${t.project_name}</a>${t.project_location ? ' · ' + t.project_location : ''}${t.programme_name ? html` <span class="muted small">(${t.programme_name})</span>` : ''}</dd>
        <dt>Assigned to</dt><dd class="row">${t.assignees.map((a) => html`<span class="row" style="gap:.3rem">${avatar(a.name)} ${S.me.isManager ? html`<a href="#/people/${a.id}">${a.name}</a>` : a.name}</span>`)}</dd>
        <dt>Start date</dt><dd>${fmtDate(t.start_date)}</dd>
        <dt>Deadline</dt><dd>${fmtDate(t.deadline)} ${dueText(t.deadline, t.status)}${t.original_deadline && t.original_deadline !== t.deadline ? html`<div class="small muted">Original deadline: ${fmtDate(t.original_deadline)}</div>` : ''}</dd>
        ${t.completion_date ? html`<dt>Completed on</dt><dd>${fmtDate(t.completion_date)}</dd>` : ''}
        ${t.delay_reason ? html`<dt>Delay / blocker</dt><dd>${t.delay_reason}</dd>` : ''}
        ${t.recurrence !== 'none' ? html`<dt>Repeats</dt><dd>${cap(t.recurrence)}${t.recur_until ? ' until ' + fmtDate(t.recur_until) : ''}</dd>` : ''}
        ${t.verification_status === 'verified' ? html`<dt>Verified by</dt><dd>${t.verifier_name || ''} on ${fmtDate(t.verified_at)}${t.verification_comment ? ' – ' + t.verification_comment : ''}</dd>` : ''}</dl></div>

    <div class="card"><h2>Dependencies</h2>
      ${t.dependencies.length ? html`<div class="list" style="margin:0 -1rem">${t.dependencies.map((d) => html`<a class="item" href="#/tasks/${d.id}"><div class="grow"><div class="title">${d.code} · ${d.title}</div><div class="meta"><span>Worked on by ${d.assignee_names || '—'}</span><span>Due ${fmtShort(d.deadline)}</span>${d.owner_name ? html`<span><b>Responsible to clear it:</b> ${d.owner_name}</span>` : ''}</div>${d.note ? html`<div class="small">${d.note}</div>` : ''}</div><div class="side">${statusChip(d.status)}</div></a>`)}</div>` : html`<p class="muted" style="margin:0">This task does not depend on other tasks.</p>`}
      ${t.dependents.length ? html`<hr><div class="small muted">Tasks waiting for this one</div>${t.dependents.map((d) => html`<div class="row between small" style="margin-top:.3rem"><a href="#/tasks/${d.id}">${d.code} · ${d.title}</a>${statusChip(d.status)}</div>`)}` : ''}</div>

    ${t.deadline_changes.length ? html`<div class="card"><h2>Deadline history</h2><div class="timeline">${t.deadline_changes.map((c) => html`<div><b>${fmtDate(c.old_deadline)} → ${fmtDate(c.new_deadline)}</b><div class="small muted">${fmtDateTime(c.created_at)} · approved by ${c.changed_by || '—'}</div><div class="small">${c.reason || ''}</div></div>`)}</div></div>` : ''}
   </div>

   <div class="stack">
    <div class="card"><div class="card-head"><h2>Attachments</h2>${t.can_update ? html`<button class="btn sm" id="attach">${icon('clip')} Add file</button><input type="file" id="file" class="hide" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv">` : ''}</div>
      ${t.attachments.length ? html`<div class="list" style="margin:0 -1rem">${t.attachments.map((a) => html`<div class="item" style="align-items:center"><a class="grow" href="/api/files/${a.id}" target="_blank" rel="noopener">${icon('clip')} ${a.filename}</a><span class="small muted">${Math.max(1, Math.round(a.size / 1024))} KB</span><button class="btn sm danger" data-delfile="${a.id}" aria-label="Remove file">✕</button></div>`)}</div>` : html`<p class="muted" style="margin:0">No files yet. You can add photos, PDFs and office files (up to 5 MB).</p>`}</div>

    <div class="card"><h2>Comments</h2>
      ${t.comments.length ? t.comments.map((c) => html`<div class="row" style="align-items:flex-start;margin-bottom:.7rem;flex-wrap:nowrap">${avatar(c.author || '?')}<div><b>${c.author || 'Someone'}</b> <span class="muted tiny">${fmtDateTime(c.created_at)}</span><div style="white-space:pre-wrap">${c.body}</div></div></div>`) : html`<p class="muted" style="margin-top:0">No comments yet.</p>`}
      <form id="cform" class="row" style="flex-wrap:nowrap;align-items:flex-end"><div class="grow"><textarea name="body" rows="2" placeholder="Write a comment…" aria-label="Comment" maxlength="2000" required></textarea></div><button class="btn primary" type="submit">Send</button></form></div>

    <div class="card"><h2>History</h2>${t.history.length ? html`<div class="timeline">${t.history.map((h) => html`<div><b>${cap(h.action)}</b> <span class="muted small">by ${h.actor || 'system'} · ${fmtDateTime(h.created_at)}</span>${h.details && Object.keys(h.details).length ? html`<div class="small muted">${Object.entries(h.details).filter(([, v]) => v && typeof v === 'object' && 'to' in v).map(([k, v]) => `${cap(k)}: ${v.from ?? '—'} → ${v.to ?? '—'}`).join(' · ')}</div>` : ''}</div>`)}</div>` : html`<p class="muted" style="margin:0">No history yet.</p>`}</div>
   </div></div>`);

  const refresh = () => ctx.refresh();
  $('#cform', el).onsubmit = async (e) => { e.preventDefault(); const body = e.target.body.value.trim(); if (!body) return; try { await api.post(`/tasks/${id}/comments`, { body }); refresh(); } catch (ex) { toast(ex.message, 'bad'); } };
  $('#attach', el)?.addEventListener('click', () => $('#file', el).click());
  $('#file', el)?.addEventListener('change', async (e) => { const f = e.target.files[0]; if (!f) return; try { await api.upload(`/files/task/${id}`, f); toast('File added', 'ok'); refresh(); } catch (ex) { toast(ex.message, 'bad'); } });
  on(el, 'click', '[data-delfile]', async (_e, b) => { if (await confirmBox('Remove this file?', { yes: 'Remove', danger: true })) { try { await api.del(`/files/${b.dataset.delfile}`); refresh(); } catch (ex) { toast(ex.message, 'bad'); } } });
  $('#edit', el)?.addEventListener('click', () => taskForm(t, ctx));
  $('#delete', el)?.addEventListener('click', async () => { if (await confirmBox(`Delete “${t.title}”? This cannot be undone.`, { yes: 'Delete task', danger: true })) { try { await api.del(`/tasks/${id}`); toast('Task deleted'); location.hash = '#/tasks'; } catch (ex) { toast(ex.message, 'bad'); } } });
  $('#verify', el)?.addEventListener('click', async () => { const c = await confirmBox('Mark this task as verified?', { yes: 'Verify', comment: { label: 'Comment (optional)', required: false } }); if (c) { try { await api.post(`/tasks/${id}/verify`, { action: 'verify', comment: c === true ? '' : c }); toast('Verified', 'ok'); refresh(); } catch (ex) { toast(ex.message, 'bad'); } } });
  $('#return', el)?.addEventListener('click', async () => { const c = await confirmBox('Send this task back to the employee?', { yes: 'Return task', danger: true, comment: { label: 'What must be corrected?', required: true } }); if (c) { try { await api.post(`/tasks/${id}/verify`, { action: 'return', comment: c === true ? '' : c }); toast('Returned to the employee'); refresh(); } catch (ex) { toast(ex.message, 'bad'); } } });

  $('#update', el)?.addEventListener('click', () => modal({ title: 'Update progress', submit: 'Save update', body: html`${formHtml([
      { name: 'status', label: 'Status', type: 'select', required: true, options: Object.entries(STATUS).map(([v, l]) => ({ v, l: l[0] })) },
      { name: 'progress', label: 'Progress (%)', type: 'number', min: 0, max: 100, step: 5, required: true },
      { name: 'delay_reason', label: 'Delay or blocker reason', type: 'textarea', rows: 3, help: 'Required when the task is late, blocked or on hold.' }], t)}
      ${t.open_dependencies > 0 ? html`<div class="banner warn">This task cannot be completed until its dependencies are done.</div>` : ''}`,
    onSubmit: async (data, _f, close) => { await api.patch(`/tasks/${id}`, { status: data.status, progress: data.progress, delay_reason: data.delay_reason }); close(); toast('Task updated', 'ok'); refresh(); } }));

  $('#extend', el)?.addEventListener('click', () => modal({ title: 'Ask for a deadline extension', submit: 'Send for approval', body: html`<p class="muted small" style="margin-top:0">The CEO or a designated manager will approve or reject. Current deadline: <b>${fmtDate(t.deadline)}</b>.</p>${formHtml([{ name: 'new_deadline', label: 'New deadline', type: 'date', required: true, min: t.deadline || today }, { name: 'reason', label: 'Why do you need more time?', type: 'textarea', required: true }])}`,
    onSubmit: async (data, _f, close) => { await api.post(`/tasks/${id}/extension`, data); close(); toast('Request sent for approval', 'ok'); refresh(); } }));
}
