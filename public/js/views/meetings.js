import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtShort, approvalChip, empty, avatar, personOptions, projectOptions, qs, cap, addDays, todayStr, debounce, raw, dueText, statusChip } from '../ui.js';

const KINDS = [['internal', 'Internal team'], ['volunteer', 'Volunteers'], ['parent', 'Parents'], ['partner', 'Partners'], ['donor', 'Donors'], ['community', 'Community'], ['other', 'Other']];
export default async function render(el, ctx) { return ctx.params[0] ? detail(el, ctx, Number(ctx.params[0])) : list(el, ctx); }

async function list(el, ctx) {
  const f = { kind: '', project: '', q: '', from: '', to: '', employee: '' };
  mount(el, html`<div class="page-head"><h1>Meetings</h1><button class="btn primary" id="new">${icon('plus')} New meeting</button></div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search title, agenda or minutes" aria-label="Search"><select id="kind" aria-label="Type"><option value="">All types</option>${KINDS.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select>
      <select id="project" aria-label="Project"><option value="">All projects</option>${projectOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>
      ${S.me.isManager ? html`<select id="employee" aria-label="Participant"><option value="">Any participant</option>${personOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>` : ''}
      <input type="date" id="from" aria-label="From"><input type="date" id="to" aria-label="To"><a class="btn sm" href="#/reports/meeting_actions?back=meetings">${icon('reports')} Action-point tracker</a></div>
    <div class="card flush" id="res"><div class="spinner"></div></div>`);
  const load = async () => { try { const rows = await api.get('/meetings' + qs(f)); mount($('#res', el), rows.length ? html`<div class="list">${rows.map((m) => html`<a class="item" href="#/meetings/${m.id}"><div class="grow"><div class="title">${m.title}</div><div class="meta"><span>${fmtDate(m.meeting_date)}${m.start_time ? ' · ' + m.start_time : ''}</span><span class="chip">${KINDS.find((k) => k[0] === m.kind)?.[1]}</span>${m.project_name ? html`<span>${m.project_name}</span>` : ''}<span>${m.participants} participant${m.participants == 1 ? '' : 's'}</span></div></div><div class="side">${m.actions ? html`<span class="chip ${m.open_actions ? 'warn' : 'ok'}">${m.open_actions ? m.open_actions + ' open' : 'All done'} / ${m.actions}</span>` : ''}</div></a>`)}</div>` : empty('No meetings found')); } catch (e) { mount($('#res', el), html`<div class="empty">${e.message}</div>`); } };
  el.addEventListener('input', debounce((e) => { if (e.target.id === 'q') { f.q = e.target.value; load(); } }));
  el.addEventListener('change', (e) => { if (e.target.id in f && e.target.id !== 'q') { f[e.target.id] = e.target.value; load(); } });
  $('#new', el).onclick = () => meetingForm(null, ctx);
  load();
}

const actionRow = () => html`<div class="dep-owner row" data-act style="align-items:stretch"><input type="text" data-a-desc placeholder="Action point" aria-label="Action point" style="flex:3 1 220px"><select data-a-who aria-label="Responsible" style="flex:1 1 140px"><option value="">Responsible…</option>${personOptions().map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select><input type="date" data-a-due aria-label="Deadline" style="flex:1 1 130px"><button type="button" class="btn sm danger" data-a-del aria-label="Remove">✕</button></div>`;

export function meetingForm(m, ctx, preset = {}) {
  const v = m ? { ...m, participant_ids: m.participants.map((p) => p.id) } : { kind: 'internal', meeting_date: todayStr(), participant_ids: [S.me.id], ...preset };
  modal({ title: m ? 'Edit meeting' : 'New meeting', wide: true, submit: m ? 'Save' : 'Save meeting', body: html`${formHtml([
    { name: 'title', label: 'Meeting title', required: true, full: true }, { name: 'meeting_date', label: 'Date', type: 'date', required: true }, { name: 'start_time', label: 'Time', type: 'time' },
    { name: 'kind', label: 'Type of meeting', type: 'select', required: true, options: KINDS.map(([v, l]) => ({ v, l })) }, { name: 'project_id', label: 'Project (optional)', type: 'select', options: projectOptions() },
    { name: 'location', label: 'Place', full: true }, { name: 'participant_ids', label: 'Staff participants', type: 'checks', options: personOptions(), full: true },
    { name: 'external_participants', label: 'Other participants (volunteers, parents, partners…)', full: true, placeholder: 'e.g. 12 parents, 2 volunteers, Mr. Joy (BDO)' },
    { name: 'agenda', label: 'Agenda', type: 'textarea', rows: 3, full: true }, { name: 'minutes', label: 'Minutes / discussion', type: 'textarea', rows: 5, full: true }, { name: 'decisions', label: 'Decisions', type: 'textarea', rows: 3, full: true }], v, 2)}
    ${!m ? html`<div class="label">Action points <span class="muted small">(who must do what, by when)</span></div><div id="acts">${actionRow()}</div><button type="button" class="btn sm" id="addact">${icon('plus')} Add action point</button>` : ''}`,
  onOpen: (ov) => { $('#addact', ov)?.addEventListener('click', () => $('#acts', ov).insertAdjacentHTML('beforeend', actionRow().s)); ov.addEventListener('click', (e) => { if (e.target.closest('[data-a-del]')) e.target.closest('[data-act]').remove(); }); },
  onSubmit: async (d, form, close) => {
    const actions = $$('[data-act]', form).map((r) => ({ description: $('[data-a-desc]', r).value.trim(), responsible_id: $('[data-a-who]', r).value, deadline: $('[data-a-due]', r).value })).filter((a) => a.description);
    if (m) await api.patch(`/meetings/${m.id}`, d); else { const r = await api.post('/meetings', { ...d, actions }); close(); toast('Meeting saved', 'ok'); location.hash = `#/meetings/${r.id}`; return; }
    close(); toast('Meeting saved', 'ok'); ctx.refresh();
  } });
}

async function detail(el, ctx, id) {
  const m = await api.get(`/meetings/${id}`);
  mount(el, html`<div class="page-head"><div><a href="#/meetings" class="small">← All meetings</a><h1 style="margin-top:.3rem">${m.title}</h1><div class="row"><span>${fmtDate(m.meeting_date)}${m.start_time ? ' · ' + m.start_time : ''}</span><span class="chip">${KINDS.find((k) => k[0] === m.kind)?.[1]}</span>${m.project_name ? html`<a class="chip primary" href="#/projects/${m.project_id}">${m.project_name}</a>` : ''}${m.location ? html`<span class="muted">${m.location}</span>` : ''}</div></div>
    <div class="row">${m.can_edit ? html`<button class="btn" id="edit">Edit</button><button class="btn danger" id="del">Delete</button>` : ''}<button class="btn" id="story">${icon('stories')} Record a story</button></div></div>
  <div class="grid g2" style="align-items:start"><div class="stack">
    <div class="card"><h2>Participants</h2><div class="row">${m.participants.map((p) => html`<span class="row" style="gap:.3rem">${avatar(p.name)} ${p.name}</span>`)}</div>${m.external_participants ? html`<p class="small" style="margin-bottom:0"><b>Others:</b> ${m.external_participants}</p>` : ''}</div>
    ${m.agenda ? html`<div class="card"><h2>Agenda</h2><div style="white-space:pre-wrap">${m.agenda}</div></div>` : ''}
    <div class="card"><h2>Minutes</h2>${m.minutes ? html`<div style="white-space:pre-wrap">${m.minutes}</div>` : html`<p class="muted" style="margin:0">Minutes not written yet.${m.can_edit ? ' Use Edit to add them.' : ''}</p>`}</div>
    ${m.decisions ? html`<div class="card"><h2>Decisions</h2><div style="white-space:pre-wrap">${m.decisions}</div></div>` : ''}</div>
  <div class="stack">
    <div class="card"><div class="card-head"><h2>Action points</h2>${m.can_edit ? html`<button class="btn sm" id="addact">${icon('plus')} Add</button>` : ''}</div>
      ${m.actions.length ? html`<div class="list" style="margin:0 -1rem">${m.actions.map((a) => html`<div class="item"><div class="grow"><div class="title">${a.description}</div><div class="meta"><span>${a.responsible_name || 'No one assigned'}</span><span>${a.deadline ? 'By ' + fmtShort(a.deadline) : 'No deadline'}</span>${a.overdue ? html`<span class="chip bad">Overdue</span>` : ''}</div>
        <div class="row" style="margin-top:.4rem">${a.task_id ? html`<a class="chip primary" href="#/tasks/${a.task_id}">${icon('tasks')} Task ${a.task_code}</a>` : m.can_edit && a.responsible_id ? html`<button class="btn sm" data-convert="${a.id}">Convert to task</button>` : ''}${!a.task_id && (m.can_edit || a.responsible_id === S.me.id) ? html`<select data-status="${a.id}" aria-label="Status" style="width:auto;min-height:36px">${['open', 'in_progress', 'done'].map((s) => html`<option value="${s}" ${a.status === s ? 'selected' : ''}>${cap(s)}</option>`)}</select>` : ''}${m.can_edit ? html`<button class="btn sm danger" data-delact="${a.id}" aria-label="Delete">✕</button>` : ''}</div></div><div class="side">${approvalChip(a.status)}</div></div>`)}</div>` : html`<p class="muted" style="margin:0">No action points.</p>`}</div>
    <div class="card"><div class="card-head"><h2>Files</h2><button class="btn sm" id="attach">${icon('clip')} Add</button><input type="file" id="file" class="hide"></div>${m.attachments.length ? html`<div class="list" style="margin:0 -1rem">${m.attachments.map((a) => html`<div class="item" style="align-items:center"><a class="grow" href="/api/files/${a.id}" target="_blank" rel="noopener">${icon('clip')} ${a.filename}</a><button class="btn sm danger" data-delfile="${a.id}" aria-label="Remove">✕</button></div>`)}</div>` : html`<p class="muted" style="margin:0">Attach photos, attendance sheets or signed minutes.</p>`}</div>
    ${m.stories.length ? html`<div class="card"><h2>Stories from this meeting</h2>${m.stories.map((s) => html`<div><a href="#/stories?open=${s.id}">${s.title}</a> <span class="muted small">(${cap(s.person_type)})</span></div>`)}</div>` : ''}</div></div>`);

  $('#edit', el)?.addEventListener('click', () => meetingForm(m, ctx));
  $('#del', el)?.addEventListener('click', async () => { if (await confirmBox(`Delete the meeting “${m.title}” and its action points?`, { yes: 'Delete', danger: true })) { try { await api.del(`/meetings/${id}`); location.hash = '#/meetings'; } catch (e) { toast(e.message, 'bad'); } } });
  $('#story', el).onclick = async () => { const { storyForm } = await import('./stories.js'); storyForm(null, ctx, { meeting_id: m.id, project_id: m.project_id || '', story_date: m.meeting_date, person_type: m.kind === 'parent' ? 'parent' : m.kind === 'volunteer' ? 'volunteer' : 'other' }); };
  $('#addact', el)?.addEventListener('click', () => modal({ title: 'Add action point', body: formHtml([{ name: 'description', label: 'Action point', type: 'textarea', rows: 2, required: true }, { name: 'responsible_id', label: 'Responsible person', type: 'select', options: personOptions() }, { name: 'deadline', label: 'Deadline', type: 'date' }]), onSubmit: async (d, _f, close) => { await api.post(`/meetings/${id}/actions`, d); close(); ctx.refresh(); } }));
  on(el, 'click', '[data-convert]', (_e, b) => modal({ title: 'Convert to task', submit: 'Create task', body: html`<p class="muted small" style="margin-top:0">A task will be created for the responsible person with the same deadline. It will appear in their task list, reminders and reports.</p>${formHtml([{ name: 'project_id', label: 'Project', type: 'select', options: projectOptions() }, { name: 'priority', label: 'Priority', type: 'select', options: [{ v: 'low', l: 'Low' }, { v: 'medium', l: 'Medium' }, { v: 'high', l: 'High' }, { v: 'critical', l: 'Critical' }] }], { project_id: m.project_id || '', priority: 'medium' })}`, onSubmit: async (d, _f, close) => { const r = await api.post(`/meetings/${id}/actions/${b.dataset.convert}/convert`, d); close(); toast('Task created', 'ok'); location.hash = `#/tasks/${r.task_id}`; } }));
  on(el, 'change', '[data-status]', async (_e, s) => { try { await api.patch(`/meetings/${id}/actions/${s.dataset.status}`, { status: s.value }); toast('Updated', 'ok'); ctx.refresh(); } catch (e) { toast(e.message, 'bad'); } });
  on(el, 'click', '[data-delact]', async (_e, b) => { if (await confirmBox('Delete this action point?', { yes: 'Delete', danger: true })) { await api.del(`/meetings/${id}/actions/${b.dataset.delact}`); ctx.refresh(); } });
  $('#attach', el).onclick = () => $('#file', el).click();
  $('#file', el).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await api.upload(`/files/meeting/${id}`, f); toast('File added', 'ok'); ctx.refresh(); } catch (ex) { toast(ex.message, 'bad'); } };
  on(el, 'click', '[data-delfile]', async (_e, b) => { if (await confirmBox('Remove this file?', { yes: 'Remove', danger: true })) { try { await api.del(`/files/${b.dataset.delfile}`); ctx.refresh(); } catch (ex) { toast(ex.message, 'bad'); } } });
}
