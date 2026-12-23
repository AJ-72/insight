import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtDateTime, approvalChip, empty, avatar, personOptions, qs, cap, addDays, todayStr, raw } from '../ui.js';

const TYPES = { leave: 'Leave', wfh: 'Work from home', weekend: 'Weekend work', extension: 'Deadline extension', other: 'Other' };

export default async function render(el, ctx) {
  const me = S.me;
  const tabs = [...(me.isApprover ? [['queue', 'To approve']] : []), ['mine', 'My requests'], ...(me.isManager ? [['team', 'Team requests']] : []), ...(me.isApprover ? [['history', 'Full history']] : [])];
  let tab = ctx.query.get('tab') || tabs[0][0];
  const f = { type: '', status: '', employee: '', from: '', to: '' };
  mount(el, html`<div class="page-head"><h1>Approval centre</h1><button class="btn" id="other">${icon('plus')} New request</button></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}${k === 'queue' && S.boot.pendingApprovals ? html`<span class="cnt">${S.boot.pendingApprovals}</span>` : ''}</button>`)}</div>
    <div class="toolbar" id="filters"><select id="type" aria-label="Type"><option value="">All types</option>${Object.entries(TYPES).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
      <select id="status" aria-label="Status"><option value="">Any status</option>${['pending', 'approved', 'rejected', 'cancelled'].map((s) => html`<option value="${s}">${cap(s)}</option>`)}</select>
      ${me.isManager ? html`<select id="employee" aria-label="Employee"><option value="">Everyone</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>` : ''}
      <label class="small muted" title="Shows requests whose dates start on or after From and end on or before To. Leave, WFH and weekend work use the dates requested; other requests use the day they were made.">From <input type="date" id="from" aria-label="From date"></label><label class="small muted">To <input type="date" id="to" aria-label="To date"></label><button type="button" class="btn sm" id="clearf">Clear</button></div>
    <div id="res"><div class="spinner"></div></div>`);
  const res = $('#res', el);
  const syncFilters = () => $('#status', el).classList.toggle('hide', tab === 'queue');

  async function load() {
    syncFilters();
    try {
      const rows = await api.get('/approvals' + qs({ tab, type: f.type, status: f.status, employee: f.employee, from: f.from, to: f.to }));
      mount(res, rows.length ? html`<div class="stack">${rows.map((a) => card(a, tab))}</div>` : empty(tab === 'queue' ? 'Nothing waiting for approval 🎉' : 'No requests found'));
    } catch (e) { mount(res, html`<div class="card empty">${e.message}</div>`); }
  }
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('#filters', el).onchange = (e) => { if (e.target.id in f) { f[e.target.id] = e.target.value; load(); } };
  $('#clearf', el).onclick = () => { for (const k of Object.keys(f)) f[k] = ''; $$('#filters select, #filters input', el).forEach((x) => { x.value = ''; }); load(); };
  $('#other', el).onclick = () => modal({ title: 'New request', submit: 'Send for approval', body: html`<p class="muted small" style="margin-top:0">Use this for anything that needs approval and is not leave, WFH, weekend work or a deadline extension. Example: a purchase, travel, training.</p>${formHtml([{ name: 'title', label: 'Request title', required: true, full: true }, { name: 'details', label: 'Details', type: 'textarea', rows: 4, required: true, full: true }])}`, onSubmit: async (d, _f, close) => { await api.post('/approvals', d); close(); toast('Request sent', 'ok'); ctx.refresh(); } });
  on(res, 'click', '[data-decide]', (_e, b) => decide(Number(b.dataset.id), b.dataset.decide, ctx));
  on(res, 'click', '[data-open]', (_e, b) => openDetail(Number(b.dataset.open), ctx));
  on(res, 'click', '[data-cancel]', async (_e, b) => { if (await confirmBox('Cancel this request?', { yes: 'Cancel request', danger: true })) { try { await api.post(`/approvals/${b.dataset.cancel}/cancel`); toast('Request cancelled'); load(); } catch (e) { toast(e.message, 'bad'); } } });
  load();
}

const typeChip = (t) => html`<span class="chip primary">${TYPES[t] || t}</span>`;
function card(a, tab) {
  const mineTab = tab === 'mine';
  return html`<div class="card"><div class="row between" style="align-items:flex-start"><div class="grow"><div class="row">${typeChip(a.type)}${approvalChip(a.status)}</div><div class="title" style="font-weight:600;margin-top:.35rem">${a.title}</div></div><div class="small muted right nowrap">${fmtDate(a.created_at)}</div></div>
    <p style="white-space:pre-wrap;margin:.5rem 0">${a.summary}</p>
    <div class="small muted">${mineTab ? '' : `Requested by ${a.requester_name}`}${a.decided_by_name ? ` · ${cap(a.status)} by ${a.decided_by_name}${a.decided_at ? ' on ' + fmtDate(a.decided_at) : ''}` : ''}${a.decision_comment ? ` · “${a.decision_comment}”` : ''}</div>
    <div class="row" style="margin-top:.7rem">${tab === 'queue' && a.status === 'pending' ? html`<button class="btn ok" data-decide="approve" data-id="${a.id}">${icon('check')} Approve</button><button class="btn danger" data-decide="reject" data-id="${a.id}">Reject</button>` : ''}
      <button class="btn sm" data-open="${a.id}">History &amp; comments</button>${mineTab && a.status === 'pending' ? html`<button class="btn sm danger" data-cancel="${a.id}">Cancel request</button>` : ''}</div></div>`;
}

async function decide(id, action, ctx) {
  const ok = await confirmBox(action === 'approve' ? 'Approve this request?' : 'Reject this request?', { yes: action === 'approve' ? 'Approve' : 'Reject', danger: action === 'reject', comment: { label: action === 'approve' ? 'Comment (optional)' : 'Reason for rejection (required)', required: action === 'reject' } });
  if (!ok) return;
  try { await api.post(`/approvals/${id}/decision`, { action, comment: ok === true ? '' : ok }); toast(action === 'approve' ? 'Approved' : 'Rejected', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } catch (e) { toast(e.message, 'bad'); }
}

async function openDetail(id, ctx) {
  const a = await api.get(`/approvals/${id}`);
  const m = modal({ title: a.title, wide: true, body: html`<div class="row">${typeChip(a.type)}${approvalChip(a.status)}</div><p style="white-space:pre-wrap">${a.summary}</p><div class="small muted">Requested by ${a.requester_name} on ${fmtDateTime(a.created_at)}</div>
    <h3 style="margin-top:1rem">History</h3><div class="timeline">${a.history.map((h) => html`<div><b>${cap(h.action)}</b> <span class="muted small">by ${h.actor || 'system'} · ${fmtDateTime(h.created_at)}</span>${h.comment ? html`<div class="small" style="white-space:pre-wrap">${h.comment}</div>` : ''}</div>`)}</div>
    <form id="cm" class="row" style="flex-wrap:nowrap;align-items:flex-end"><div class="grow"><textarea name="comment" rows="2" placeholder="Add a comment or question…" aria-label="Comment" required></textarea></div><button class="btn primary" type="submit">Send</button></form>` });
  $('#cm', m.el).onsubmit = async (e) => { e.preventDefault(); const c = e.target.comment.value.trim(); if (!c) return; try { await api.post(`/approvals/${id}/comment`, { comment: c }); m.close(); openDetail(id, ctx); } catch (ex) { toast(ex.message, 'bad'); } };
}
