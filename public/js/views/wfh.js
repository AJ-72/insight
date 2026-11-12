import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtRange, approvalChip, empty, personOptions, projectOptions, qs, addDays, todayStr, cap } from '../ui.js';

export default async function render(el, ctx) {
  const me = S.me;
  let tab = ctx.query.get('tab') || 'wfh'; let scope = 'mine';
  mount(el, html`<div class="page-head"><h1>Work from home &amp; weekend work</h1><div class="row"><button class="btn primary" id="newwfh">${icon('plus')} Request WFH</button><button class="btn" id="newwk">${icon('plus')} Request weekend work</button></div></div>
    <div class="row between" style="margin-bottom:.6rem"><div class="tabs" style="margin:0;border:0"><button data-tab="wfh" class="${tab === 'wfh' ? 'on' : ''}">Work from home</button><button data-tab="weekend" class="${tab === 'weekend' ? 'on' : ''}">Weekend work</button></div>
    ${me.isManager ? html`<div class="seg" id="scope"><button data-s="mine" class="on">Mine</button><button data-s="team">${me.isAll ? 'Everyone' : 'My team'}</button></div>` : ''}</div><div id="tb"></div>`);
  let body = $('#tb', el);
  const show = () => { const f = body.cloneNode(false); body.replaceWith(f); body = f; return (tab === 'wfh' ? wfhList : weekendList)(body, ctx, scope === 'mine').catch((e) => mount(body, html`<div class="card empty">${e.message}</div>`)); };
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  on(el, 'click', '#scope button', (_e, b) => { scope = b.dataset.s; $$('#scope button', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  $('#newwfh', el).onclick = () => wfhForm(ctx); $('#newwk', el).onclick = () => weekendForm(ctx);
  show();
}

async function cancelIt(id, ctx) { if (await confirmBox('Cancel this request?', { yes: 'Cancel request', danger: true })) { try { await api.post(`/approvals/${id}/cancel`); toast('Request cancelled'); ctx.refresh(); } catch (e) { toast(e.message, 'bad'); } } }

// ------------------------------------------------------------------ WFH
async function wfhList(body, ctx, mineOnly) {
  const rows = await api.get('/wfh' + qs({ mine: mineOnly ? 1 : '' }));
  const today = todayStr();
  mount(body, rows.length ? html`<div class="card flush"><div class="list">${rows.map((w) => html`<div class="item"><div class="grow"><div class="title">${mineOnly ? '' : w.employee_name + ' · '}${fmtRange(w.start_date, w.end_date)} <span class="muted small">(${w.days} working day${w.days === 1 ? '' : 's'})</span></div>
      <div class="meta"><span><b>Reason:</b> ${w.reason}</span></div><div class="meta"><span><b>Planned:</b> ${w.planned_activities}</span></div>
      ${w.decision_comment ? html`<div class="small muted">Comment: ${w.decision_comment}</div>` : ''}
      ${w.actual_work ? html`<div class="banner ok" style="margin-top:.5rem"><b>Work completed:</b> ${w.actual_work}</div>` : w.status === 'approved' && w.start_date <= today && w.employee_id === S.me.id ? html`<div style="margin-top:.5rem"><button class="btn sm primary" data-actual="${w.id}">Record work completed</button></div>` : w.status === 'approved' && w.end_date < today ? html`<div class="banner warn" style="margin-top:.5rem">Actual work not recorded yet.</div>` : ''}</div>
      <div class="side">${approvalChip(w.status)}${mineOnly && w.approval_id && (w.status === 'pending' || (w.status === 'approved' && w.start_date > today)) ? html`<div style="margin-top:.4rem"><button class="btn sm danger" data-cancel="${w.approval_id}">Cancel</button></div>` : ''}</div></div>`)}</div></div>` : empty('No work-from-home requests'));
  on(body, 'click', '[data-cancel]', (_e, b) => cancelIt(b.dataset.cancel, ctx));
  on(body, 'click', '[data-actual]', (_e, b) => modal({ title: 'Work completed from home', submit: 'Save', body: field({ name: 'actual_work', label: 'What did you actually complete?', type: 'textarea', rows: 4, required: true }), onSubmit: async (d, _f, close) => { await api.put(`/wfh/${b.dataset.actual}/actual`, d); close(); toast('Saved', 'ok'); ctx.refresh(); } }));
}

function wfhForm(ctx) {
  modal({ title: 'Request work from home', submit: 'Send for approval', body: html`${formHtml([
    { name: 'start_date', label: 'From', type: 'date', required: true, min: todayStr() }, { name: 'end_date', label: 'To', type: 'date', required: true, min: todayStr() },
    { name: 'reason', label: 'Reason', type: 'textarea', required: true, rows: 2, full: true }, { name: 'planned_activities', label: 'What work will you do at home?', type: 'textarea', required: true, rows: 3, full: true }], {}, 2)}<div class="banner">WFH must be requested before the day. Sundays and holidays are not counted.</div>`,
  onOpen: (_ov, f) => f.start_date.addEventListener('change', () => { if (!f.end_date.value || f.end_date.value < f.start_date.value) f.end_date.value = f.start_date.value; }),
  onSubmit: async (d, _f, close) => { await api.post('/wfh', d); close(); toast('WFH request sent for approval', 'ok'); ctx.refresh(); } });
}

// ------------------------------------------------------------------ weekend
async function weekendList(body, ctx, mineOnly) {
  const rows = await api.get('/weekend' + qs({ mine: mineOnly ? 1 : '' }));
  const today = todayStr(); const me = S.me;
  mount(body, rows.length ? html`<div class="card flush"><div class="list">${rows.map((w) => html`<div class="item"><div class="grow"><div class="title">${mineOnly ? '' : w.employee_name + ' · '}${fmtDate(w.work_date)} · ${w.project_name}</div>
      <div class="meta"><span><b>${w.completed_at ? w.actual_hours : w.planned_hours}</b> hours ${w.completed_at ? 'worked' : 'planned'}</span><span>${w.planned_work}</span></div>
      ${w.completed_at ? html`<div class="banner ok" style="margin-top:.5rem"><b>Deliverables:</b> ${w.deliverables}</div>` : w.status === 'approved' && w.work_date <= today && w.employee_id === me.id ? html`<div style="margin-top:.5rem"><button class="btn sm primary" data-actual="${w.id}">Record hours and deliverables</button></div>` : ''}
      ${w.comp_off_granted ? html`<div class="chip ok" style="margin-top:.4rem">Comp-off granted</div>` : w.completed_at && me.isApprover && w.employee_id !== me.id && w.status === 'approved' ? html`<div style="margin-top:.5rem"><button class="btn sm" data-comp="${w.id}">Grant comp-off</button></div>` : ''}</div>
      <div class="side">${approvalChip(w.status)}${mineOnly && w.approval_id && (w.status === 'pending' || (w.status === 'approved' && w.work_date > today)) ? html`<div style="margin-top:.4rem"><button class="btn sm danger" data-cancel="${w.approval_id}">Cancel</button></div>` : ''}</div></div>`)}</div></div>` : empty('No weekend work requests'));
  on(body, 'click', '[data-cancel]', (_e, b) => cancelIt(b.dataset.cancel, ctx));
  on(body, 'click', '[data-actual]', (_e, b) => modal({ title: 'Weekend work completed', submit: 'Save', body: formHtml([{ name: 'actual_hours', label: 'Hours worked', type: 'number', step: '0.5', min: 0.5, max: 24, required: true }, { name: 'deliverables', label: 'Deliverables / what was done', type: 'textarea', rows: 3, required: true }]), onSubmit: async (d, _f, close) => { await api.put(`/weekend/${b.dataset.actual}/actual`, d); close(); toast('Saved', 'ok'); ctx.refresh(); } }));
  on(body, 'click', '[data-comp]', (_e, b) => modal({ title: 'Grant comp-off', submit: 'Grant', body: formHtml([{ name: 'days', label: 'Comp-off days to add to the balance', type: 'select', required: true, options: [{ v: 0.5, l: 'Half day (0.5)' }, { v: 1, l: 'One day (1)' }] }]), onSubmit: async (d, _f, close) => { await api.post(`/weekend/${b.dataset.comp}/comp-off`, d); close(); toast('Comp-off granted', 'ok'); ctx.refresh(); } }));
}

function weekendForm(ctx) {
  modal({ title: 'Request weekend work', submit: 'Send for approval', body: html`${formHtml([
    { name: 'work_date', label: 'Date (Sunday or holiday)', type: 'date', required: true, min: todayStr() }, { name: 'project_id', label: 'Project', type: 'select', required: true, options: projectOptions() },
    { name: 'planned_hours', label: 'Planned hours', type: 'number', step: '0.5', min: 0.5, max: 24, required: true }, { name: 'planned_work', label: 'What will you do?', type: 'textarea', rows: 3, required: true, full: true }], {}, 2)}<div class="banner">Weekend work needs approval <b>before</b> the day. After the day, record your hours and deliverables.</div>`,
  onSubmit: async (d, _f, close) => { await api.post('/weekend', d); close(); toast('Request sent for approval', 'ok'); ctx.refresh(); } });
}
