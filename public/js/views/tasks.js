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
  const f = { view: q.get('view') || (me.isAll ? 'all' : 'mine'), status: q.get('status') || (q.get('overdue') || q.get('verification') ? '' : 'open'), overdue: q.get('overdue') || '', verification: q.get('verification') || '', project: q.get('project') || '', assignee: q.get('assignee') || '', priority: '', q: '', tab: 'tasks' };
  const views = me.isAll ? ['mine', 'all'] : me.isManager && me.teamIds.length ? ['mine', 'team'] : ['mine'];
  if (!views.includes(f.view)) f.view = views[0];

  mount(el, html`<div class="page-head"><h1>Tasks</h1><button class="btn primary" id="newtask">${icon('plus')} New task</button></div>
    <div class="filter-bar"><input type="search" id="q" class="search" placeholder="Search by title or ID" aria-label="Search tasks">
      <button class="filter-toggle" id="filterToggle">${icon('search')} Filters</button></div>
    <div class="filter-overlay" id="filterOverlay"></div>
    <div class="filter-panel" id="filterPanel" role="dialog" aria-label="Task filters">
      <button class="close" id="filterClose" aria-label="Close filters">${icon('x')}</button>
      <h3 style="margin:0 0 .3rem">Filters</h3>
      ${views.length > 1 ? html`<div class="seg">${views.map((v) => html`<button type="button" data-v="${v}" class="${f.view === v ? 'on' : ''}">${view[v]}</button>`)}</div>` : ''}
      <div class="fgroup"><label>Status</label><select id="status" aria-label="Status"><option value="open" ${f.status === 'open' ? 'selected' : ''}>Open tasks</option><option value="" ${f.status === '' ? 'selected' : ''}>All statuses</option>${Object.entries(STATUS).map(([k, v]) => html`<option value="${k}" ${f.status === k ? 'selected' : ''}>${v[0]}</option>`)}</select></div>
      <div class="fgroup"><label>Project</label><select id="project" aria-label="Project"><option value="">All projects</option>${projectOptions().map((p) => html`<option value="${p.v}" ${String(p.v) === f.project ? 'selected' : ''}>${p.l}</option>`)}</select></div>
      ${me.isManager ? html`<div class="fgroup"><label>Assigned to</label><select id="assignee" aria-label="Assigned to"><option value="">Anyone</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}" ${String(p.v) === f.assignee ? 'selected' : ''}>${p.l}</option>`)}</select></div>` : ''}
      <div class="fgroup"><label>Priority</label><select id="priority" aria-label="Priority"><option value="">Any priority</option>${Object.entries(PRIORITY).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></div>
      <div class="fgroup"><label>Verification</label><select id="verif" aria-label="Verification"><option value="">Any verification</option><option value="pending" ${f.verification === 'pending' ? 'selected' : ''}>Waiting for verification</option><option value="verified">Verified</option><option value="returned">Returned</option></select></div>
      <div class="fgroup"><label class="check"><input type="checkbox" id="overdue" ${f.overdue ? 'checked' : ''}> Overdue only</label></div>
    </div>
    <div class="card flush" id="results"><div class="spinner"></div></div>`);

  const results = $('#results', el);
  async function load() {
    const params = { view: f.view, status: f.status, overdue: f.overdue ? '1' : '', project: f.project, assignee: f.assignee, priority: f.priority, q: f.q, verification: f.verification, compact: '1' };
    try {
      const rows = collapseRepeats(await api.get('/tasks' + qs(params)));
      // Also fetch user's pending subtasks when viewing "mine"
      let mySubtasks = [];
      if (f.view === 'mine') {
        try { mySubtasks = await api.get('/subtasks/mine').then((r) => Array.isArray(r) ? r : []); } catch (_) {}
      }
      const subtaskSection = mySubtasks.length ? html`<div style="margin-top:.6rem"><div class="small muted" style="padding:.3rem 1rem;font-weight:600">My pending sub-tasks</div><div class="list">${mySubtasks.map((s) => html`<div class="item" style="align-items:center"><span class="chip warn" style="flex:none">Sub-task</span><div class="grow"><div class="title"><a href="#/tasks/${s.task_id}">${s.task_code}: ${s.title}</a></div><div class="meta">${s.assignee_name ? html`<span>Assigned to ${s.assignee_name}</span>` : ''}${s.due_date ? html`<span>Due ${fmtShort(s.due_date)}</span>` : ''}</div></div><div class="side">${s.due_date ? dueText(s.due_date, 'pending') : ''}</div></div>`)}</div></div>` : '';
      mount(results, rows.length || mySubtasks.length ? html`${rows.length ? html`<div class="list">${rows.map(card)}</div><div class="small muted" style="padding:.6rem 1rem">${rows.length} task${rows.length === 1 ? '' : 's'}</div>` : ''}${subtaskSection}` : empty('No tasks found', 'Change the filters or add a new task.'));
    } catch (e) { mount(results, html`<div class="empty">${e.message}</div>`); }
  }
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { f.q = e.target.value; load(); } }, 300));
  el.addEventListener('change', (e) => {
    const m = { status: 'status', project: 'project', assignee: 'assignee', priority: 'priority', verif: 'verification' }[e.target.id];
    if (m) { f[m] = e.target.value; load(); } else if (e.target.id === 'overdue') { f.overdue = e.target.checked ? '1' : ''; if (f.overdue) { f.status = 'open'; $('#status', el).value = 'open'; } load(); }
  });
  on(el, 'click', '.seg button', (_e, b) => { f.view = b.dataset.v; $$('.seg button', el).forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('#newtask', el).onclick = () => taskForm(null, ctx);
  function toggleFilters(open) {
    const panel = $('#filterPanel', el); const overlay = $('#filterOverlay', el); const btn = $('#filterToggle', el);
    panel.classList.toggle('open', open); overlay.classList.toggle('show', open); btn.classList.toggle('on', open);
  }
  $('#filterToggle', el).onclick = () => toggleFilters(!$('#filterPanel', el).classList.contains('open'));
  $('#filterClose', el).onclick = () => toggleFilters(false);
  $('#filterOverlay', el).onclick = () => toggleFilters(false);
  document.addEventListener('keydown', function escFilter(e) { if (e.key === 'Escape') { toggleFilters(false); document.removeEventListener('keydown', escFilter); } });
  if (q.get('new')) taskForm(null, ctx);
  // Inline progress update from the task card
  on(el, 'click', '[data-update]', async (_e, btn) => {
    const id = Number(btn.dataset.update);
    try {
      const t = await api.get(`/tasks/${id}?compact=1`);
      const today = todayStr();
      const late = t.status !== 'completed' && t.deadline && t.deadline < today;
      modal({ title: `Update: ${t.title.slice(0, 40)}`, submit: 'Save update',
        body: html`${formHtml([
          { name: 'status', label: 'Status', type: 'select', required: true, options: Object.entries(STATUS).map(([v, l]) => ({ v, l: l[0] })) },
          { name: 'progress', label: 'Progress (%)', type: 'number', min: 0, max: 100, step: 5, required: true },
          { name: 'delay_reason', label: 'Delay or blocker reason', type: 'textarea', rows: 2, help: 'Required when the task is late, blocked or on hold.' }], t)}
        `,
        onSubmit: async (data, _f, close) => {
          await api.patch(`/tasks/${id}`, { status: data.status, progress: Number(data.progress), delay_reason: data.delay_reason });
          close(); toast('Task updated', 'ok'); load();
        } });
    } catch (e) { toast(e.message, 'bad'); }
  });
  // Inline verify/return from the task card
  on(el, 'click', '[data-verify]', async (e, btn) => {
    e.preventDefault();
    const id = Number(btn.dataset.verify);
    modal({ title: 'Verify or return',
      body: html`<p>This task was completed by the assignee and is waiting for your review.</p>
        <div class="row" style="gap:.6rem;margin-top:.8rem">
          <button class="btn primary" id="vr-ok-${id}" style="flex:1">${icon('check')} Verify</button>
          <button class="btn" style="flex:1" id="vr-ret-${id}">${icon('x')} Return</button>
        </div>`,
      onSubmit: null
    });
    // Verify action
    const okBtn = $('#vr-ok-' + id);
    okBtn.onclick = async () => {
      const c = await confirmBox('Mark this task as verified?', { yes: 'Verify', comment: { label: 'Comment (optional)', required: false } });
      if (c) { try { await api.post('/tasks/' + id + '/verify', { action: 'verify', comment: c === true ? '' : c }); toast('Verified ✓', 'ok'); load(); } catch (ex) { toast(ex.message, 'bad'); } }
    };
    // Return action
    const retBtn = $('#vr-ret-' + id);
    retBtn.onclick = async () => {
      const c = await confirmBox('Send this task back?', { yes: 'Return', danger: true, comment: { label: 'What must be corrected?', required: true } });
      if (c) { try { await api.post('/tasks/' + id + '/verify', { action: 'return', comment: c === true ? '' : c }); toast('Returned', 'ok'); load(); } catch (ex) { toast(ex.message, 'bad'); } }
    };
  });
  load();
}

/** A recurring series creates one task per occurrence. Show one occurrence per series
 * (the earliest still open, or else the latest one) and say how many more there are. */
function collapseRepeats(rows) {
  const first = new Map();
  const better = (a, b) => {
    const ao = a.status !== 'completed', bo = b.status !== 'completed';
    if (ao !== bo) return ao;
    return ao ? (a.start_date || '') < (b.start_date || '') : (a.start_date || '') > (b.start_date || '');
  };
  for (const t of rows) {
    if (!t.recur_parent_id) continue;
    const cur = first.get(t.recur_parent_id);
    if (!cur || better(t, cur)) first.set(t.recur_parent_id, t);
  }
  const counts = new Map();
  for (const t of rows) if (t.recur_parent_id) counts.set(t.recur_parent_id, (counts.get(t.recur_parent_id) || 0) + 1);
  return rows.filter((t) => !t.recur_parent_id || first.get(t.recur_parent_id) === t).map((t) => (t.recur_parent_id ? { ...t, more_repeats: counts.get(t.recur_parent_id) - 1 } : t));
}

const card = (t) => html`<a class="item" href="#/tasks/${t.id}"><span class="prio ${t.priority}" title="${PRIORITY[t.priority]} priority"></span>
  <div class="grow"><div class="title">${t.title}${t.recur_parent_id ? html` <span class="muted" title="Recurring">${icon('repeat')}</span>${t.more_repeats ? html` <span class="chip" title="Later repeats of this task are hidden">+${t.more_repeats} more</span>` : ''}` : ''}</div>
  <div class="meta"><span>${t.code}</span><span>${t.project_name}${t.project_location ? ' · ' + t.project_location : ''}</span><span>${t.assignees.map((a) => a.name).join(', ')}</span>${t.subtask_count > 0 ? html`<span class="chip ${t.open_subtasks === 0 ? 'ok' : ''}">${t.open_subtasks === 0 ? '✓ ' : ''}${t.subtask_count} subtask${t.subtask_count > 1 ? 's' : ''}${t.open_subtasks > 0 ? ` (${t.open_subtasks} open)` : ''}</span>` : ''}${t.verification_status === 'pending' ? html`<button class="chip info" data-verify="${t.id}" style="cursor:pointer;border:0;padding:.15rem .5rem;font:inherit" title="Verify or return this task">Verify</button>` : ''}</div>
  <div style="margin-top:.4rem;max-width:340px">${progressBar(t.progress, t.overdue ? 'bad' : t.status === 'completed' ? 'ok' : '')}</div></div>
  <div class="side">${dueText(t.deadline, t.status)}<div style="margin-top:.25rem;display:flex;gap:.25rem;align-items:center">${statusChip(t.status)}<button class="btn sm" data-update="${t.id}" title="Quick update" style="min-height:30px;padding:0 .35rem;font-size:.78rem;border:0;background:transparent" aria-label="Quick update progress">${icon('tasks')}</button></div></div></a>`;

// =============================================================== quick form
async function quickTaskForm(ctx) {
  const me = S.me;
  modal({ title: 'Quick task', submit: 'Create', body: html`<p class="muted small" style="margin-top:0">Just a title and project. Everything else gets sensible defaults.</p>${formHtml([
    { name: 'title', label: 'Task title', required: true, full: true, placeholder: 'e.g. Fix the chair at Beypore centre' },
    { name: 'project_id', label: 'Project', type: 'select', required: true, options: projectOptions() },
  ], { assignee_ids: [me.id] })}
  <div class="small muted" style="margin-top:.5rem">Assigned to <b>${me.name}</b> · Medium priority · No deadline</div>`,
    onSubmit: async (data, _f, close) => {
      if (!data.title?.trim()) { toast('Please enter a title.', 'bad'); return; }
      data.assignee_ids = [me.id];
      data.priority = 'medium';
      try {
        const res = await api.post('/tasks', data);
        close(); toast('Task created', 'ok');
        location.hash = `#/tasks/${res.id}`;
      } catch (ex) { toast(ex.message, 'bad'); }
    } });
}

// =============================================================== form
export async function taskForm(task, ctx, preset = {}) {
  const me = S.me; const isEdit = !!task;
  const assignable = personOptions(S.boot.assignable);
  const fullEdit = !isEdit || task.can_edit_all;
  const values = task ? { ...task, assignee_ids: task.assignees.map((a) => a.id), project_id: task.project_id } : { priority: 'medium', assignee_ids: [me.id], recurrence: 'none', recur_interval: 1, ...preset };

  const body = html`${formHtml([
    { name: 'title', label: 'Task title', required: true, full: true, placeholder: 'e.g. Visit Beypore centre and update register' },
    { name: 'description', label: 'Details', type: 'textarea', rows: 4, full: true, placeholder: 'What exactly must be done? Any instructions?' },
    { name: 'project_id', label: 'Project / category', type: 'select', required: true, options: projectOptions() },
    { name: 'priority', label: 'Priority', type: 'select', required: true, options: Object.entries(PRIORITY).map(([v, l]) => ({ v, l })) },
    { name: 'assignee_ids', label: 'Assigned to (one or more)', type: 'checks', options: assignable, full: true },
    { name: 'start_date', label: 'Start date', type: 'date' },
    { name: 'deadline', label: 'Deadline', type: 'date' },
  ], values, 2)}
  ${!isEdit || task.is_template ? html`<div class="form-grid two">${field({ name: 'recurrence', label: 'Repeats', type: 'select', options: [{ v: 'none', l: 'Does not repeat' }, { v: 'daily', l: 'Every working day' }, { v: 'weekly', l: 'Weekly' }, { v: 'monthly', l: 'Monthly' }] }, values.recurrence)}${field({ name: 'recur_until', label: 'Repeat until (optional)', type: 'date' }, values.recur_until)}${field({ name: 'recur_interval', label: 'Every … (1 = every time)', type: 'number', min: 1, max: 52 }, values.recur_interval)}</div><div class="help small muted" style="margin:-.4rem 0 .8rem">A repeating task needs a start date. New copies are created automatically.</div>` : ''}`;

  const m = modal({ title: isEdit ? `Edit ${task.code}` : 'New task', body, wide: true, submit: isEdit ? 'Save changes' : 'Create task', onSubmit: async (data, _f, close) => {
    if (!data.assignee_ids?.length) data.assignee_ids = [me.id];
    let res;
    if (isEdit) res = await api.patch(`/tasks/${task.id}`, data);
    else res = await api.post('/tasks', data);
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

    <div class="card"><div class="card-head"><h2>Sub-tasks</h2><button class="btn sm" id="addsub">${icon('plus')} Add</button></div>
      ${t.subtasks?.length ? html`<div class="list" style="margin:0 -1rem">${t.subtasks.map((s) => html`<div class="item" style="align-items:flex-start">
        <span class="chip ${s.status === 'done' ? 'ok' : 'warn'}" style="margin-top:.1rem;flex:none">${s.status === 'done' ? '✓ Done' : 'Pending'}</span>
        <div class="grow"><div class="title">${s.title}</div>
          ${s.description ? html`<div class="small">${s.description}</div>` : ''}
          <div class="meta">${s.assignee_name ? html`<span>Assigned to <b>${s.assignee_name}</b></span>` : ''}${s.due_date ? html`<span>Due <b>${fmtDate(s.due_date)}</b></span>` : ''}${s.completed_by_name ? html`<span>Completed by ${s.completed_by_name} ${s.completed_at ? '· ' + fmtDateTime(s.completed_at) : ''}</span>` : ''}</div>
          ${s.comments?.length ? s.comments.map((c) => html`<div class="small muted" style="margin-top:.3rem"><b>${c.author_name}</b>: ${c.body}</div>`) : ''}</div>
        <div class="side">${s.status === 'pending' ? html`<button class="btn sm" data-subedit="${s.id}" title="Edit" style="padding:.1rem .3rem">${icon('edit')}</button><button class="btn sm primary" data-subdone="${s.id}">Done</button>` : html`<button class="btn sm danger" data-subdel="${s.id}" title="Delete">✕</button>`}</div></div>`)}</div>` : html`<p class="muted" style="margin:0">No sub-tasks yet. Break this task into smaller pieces.</p>`}</div>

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
      `,
    onSubmit: async (data, _f, close) => { await api.patch(`/tasks/${id}`, { status: data.status, progress: data.progress, delay_reason: data.delay_reason }); close(); toast('Task updated', 'ok'); refresh(); } }));

  $('#extend', el)?.addEventListener('click', () => modal({ title: 'Ask for a deadline extension', submit: 'Send for approval', body: html`<p class="muted small" style="margin-top:0">The CEO or a designated manager will approve or reject. Current deadline: <b>${fmtDate(t.deadline)}</b>.</p>${formHtml([{ name: 'new_deadline', label: 'New deadline', type: 'date', required: true, min: t.deadline || today }, { name: 'reason', label: 'Why do you need more time?', type: 'textarea', required: true }])}`,
    onSubmit: async (data, _f, close) => { await api.post(`/tasks/${id}/extension`, data); close(); toast('Request sent for approval', 'ok'); refresh(); } }));

  // Sub-task: mark done
  on(el, 'click', '[data-subdone]', async (_e, btn) => {
    const sid = Number(btn.dataset.subdone);
    const c = await confirmBox('Mark this sub-task as done?', { yes: 'Done', comment: { label: 'Completion note (required)', required: true } });
    if (!c) return;
    try {
      await api.post(`/subtasks/${sid}/done`, { comment: c === true ? 'Completed' : c });
      toast('Sub-task completed', 'ok'); refresh();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  // Sub-task: delete
  on(el, 'click', '[data-subdel]', async (_e, btn) => {
    const sid = Number(btn.dataset.subdel);
    if (await confirmBox('Delete this sub-task?', { yes: 'Delete', danger: true })) {
      try { await api.del(`/subtasks/${sid}`); toast('Sub-task deleted', 'ok'); refresh(); } catch (ex) { toast(ex.message, 'bad'); }
    }
  });
  // Sub-task: add from detail view
  $('#addsub', el)?.addEventListener('click', () => {
    modal({ title: 'Add sub-task', submit: 'Create', body: html`${formHtml([
      { name: 'title', label: 'Title', required: true, full: true, placeholder: 'What needs to be done?' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, full: true },
      { name: 'assignee_id', label: 'Assign to', type: 'select', options: personOptions() },
      { name: 'due_date', label: 'Due date', type: 'date' },
    ])}`,
    onSubmit: async (data, _f, close) => {
      if (!data.title?.trim()) { toast('Please enter a title.', 'bad'); return; }
      try {
        await api.post(`/subtasks/${id}`, { title: data.title, description: data.description, assignee_id: data.assignee_id || null, due_date: data.due_date || null });
        close(); toast('Sub-task created', 'ok'); refresh();
      } catch (ex) { toast(ex.message, 'bad'); }
    } });
  });

  // Sub-task: edit
  on(el, 'click', '[data-subedit]', async (_e, btn) => {
    const sid = Number(btn.dataset.subedit);
    const sub = t.subtasks.find((s) => s.id === sid);
    if (!sub) return;
    modal({ title: 'Edit sub-task', submit: 'Save', body: html`${formHtml([
      { name: 'title', label: 'Title', required: true, full: true },
      { name: 'description', label: 'Description', type: 'textarea', rows: 3, full: true },
      { name: 'assignee_id', label: 'Assign to', type: 'select', options: personOptions() },
      { name: 'due_date', label: 'Due date', type: 'date' },
    ], sub)}`,
    onSubmit: async (data, _f, close) => {
      if (!data.title?.trim()) { toast('Please enter a title.', 'bad'); return; }
      try {
        await api.patch(`/subtasks/${sid}`, { title: data.title, description: data.description, assignee_id: data.assignee_id || null, due_date: data.due_date || null });
        close(); toast('Sub-task updated', 'ok'); refresh();
      } catch (ex) { toast(ex.message, 'bad'); }
    } });
  });
}
