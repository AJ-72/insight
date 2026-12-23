import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtShort, fmtRange, approvalChip, empty, avatar, personOptions, qs, addDays, todayStr, cap, raw } from '../ui.js';

export default async function render(el, ctx) {
  const me = S.me;
  const tabs = [['mine', 'My leave'], ...(me.isManager ? [['team', 'Team leave']] : [])];
  let tab = ctx.query.get('tab') || 'mine';
  mount(el, html`<div class="page-head"><h1>Leave</h1><button class="btn primary" id="apply">${icon('plus')} Apply for leave</button></div>${tabs.length > 1 ? html`<div class="tabs">${tabs.map(([k, l]) => html`<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`)}</div>` : ''}<div id="tb"></div>`);
  $('#apply', el).onclick = () => applyForm(ctx);
  let body = $('#tb', el);
  const show = () => { const f = body.cloneNode(false); body.replaceWith(f); body = f; return (tab === 'mine' ? mine : team)(body, ctx).catch((e) => mount(body, html`<div class="card empty">${e.message}</div>`)); };
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  show();
}

/** Public holidays from today on, for everyone to plan around. */
function upcomingHolidays(limit = 8) {
  const today = todayStr();
  return (S.boot.holidays || []).filter((h) => String(h.date) >= today).slice(0, limit);
}
function holidayCard() {
  const list = upcomingHolidays();
  return html`<div class="card"><div class="card-head"><h2>Upcoming public holidays</h2></div>${list.length ? html`<div class="list" style="margin:0 -1rem">${list.map((h) => html`<div class="item"><span class="chip info" style="flex:none">${fmtShort(h.date)}</span><div class="grow">${h.name}</div><span class="small muted">${new Date(String(h.date) + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long' })}</span></div>`)}</div>` : html`<p class="muted" style="margin:0">No upcoming public holidays.</p>`}<div class="small muted" style="margin-top:.4rem">Holidays are not counted as leave days.</div></div>`;
}

function balanceCards(bal) {
  return html`<div class="grid g4">${bal.filter((b) => b.check_balance || b.allotted > 0).map((b) => html`<div class="kpi ${b.available <= 0 ? 'bad' : ''}"><span class="n">${b.available}</span><span class="l">${b.name} left</span><span class="tiny muted">of ${b.allotted} · used ${b.used}${b.pending ? ` · pending ${b.pending}` : ''}</span></div>`)}${bal.filter((b) => !b.check_balance && !b.allotted).map((b) => html`<div class="kpi"><span class="n">${b.used}</span><span class="l">${b.name} taken</span><span class="tiny muted">no limit</span></div>`)}</div>`;
}

const row = (l, showName) => html`<div class="item"><div class="grow"><div class="title">${showName ? l.employee_name + ' · ' : ''}${l.leave_type}${l.half_day !== 'none' ? html` <span class="chip">½ day (${l.half_day} half)</span>` : ''}</div>
  <div class="meta"><span>${fmtRange(l.start_date, l.end_date)}</span><span><b>${l.days}</b> day${l.days === 1 ? '' : 's'}</span><span>${l.reason}</span></div>
  ${l.status !== 'pending' && l.decided_by_name ? html`<div class="small muted" style="margin-top:.2rem">${cap(l.status)} by ${l.decided_by_name}${l.decision_comment ? ' – “' + l.decision_comment + '”' : ''}</div>` : ''}</div>
  <div class="side">${approvalChip(l.status)}${!showName && l.approval_id && (l.status === 'pending' || (l.status === 'approved' && l.start_date > todayStr())) ? html`<div style="margin-top:.4rem"><button class="btn sm danger" data-cancel="${l.approval_id}">Cancel</button></div>` : ''}</div></div>`;

async function mine(body, ctx) {
  const year = Number(todayStr().slice(0, 4));
  const [bal, hist] = await Promise.all([api.get('/leave/balances?year=' + year), api.get('/leave?mine=1')]);
  mount(body, html`<div class="stack"><div><h2>Balance for ${year}</h2>${balanceCards(bal)}</div>
    ${holidayCard()}
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Leave history</h2></div>${hist.length ? html`<div class="list">${hist.map((l) => row(l, false))}</div>` : empty('No leave applications yet')}</div></div>`);
  on(body, 'click', '[data-cancel]', async (_e, b) => { if (await confirmBox('Cancel this leave request?', { yes: 'Cancel request', danger: true })) { try { await api.post(`/approvals/${b.dataset.cancel}/cancel`); toast('Request cancelled'); ctx.refresh(); } catch (e) { toast(e.message, 'bad'); } } });
}

async function team(body, ctx) {
  const me = S.me; const f = { employee: '', status: '', from: addDays(todayStr(), -30), to: addDays(todayStr(), 60) };
  mount(body, html`<div class="stack"><div class="card"><div class="card-head"><h2>Who is away (next 30 days)</h2></div><div id="away"><div class="spinner"></div></div></div>
    <div class="toolbar"><select id="emp" aria-label="Employee"><option value="">Everyone in view</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}">${p.l}</option>`)}</select>
      <select id="st" aria-label="Status"><option value="">Any status</option>${['pending', 'approved', 'rejected', 'cancelled'].map((s) => html`<option value="${s}">${cap(s)}</option>`)}</select><input type="date" id="from" value="${f.from}" aria-label="From"><input type="date" id="to" value="${f.to}" aria-label="To">
      ${me.isApprover ? html`<button class="btn sm" id="adjust">Adjust balances</button>` : ''}<a class="btn sm" href="#/reports/leave_attendance?back=leave">${icon('reports')} Leave report</a></div>
    <div class="card flush" id="res"><div class="spinner"></div></div></div>`);
  const cal = await api.get('/calendar' + qs({ from: todayStr(), to: addDays(todayStr(), 30) }));
  const away = [...cal.leave.map((l) => ({ ...l, kind: 'Leave', cls: 'info', from: l.start_date, to: l.end_date })), ...cal.wfh.map((l) => ({ ...l, kind: 'WFH', cls: 'primary', from: l.start_date, to: l.end_date })), ...cal.weekend.map((l) => ({ ...l, kind: 'Weekend work', cls: 'warn', from: l.work_date, to: l.work_date }))].sort((a, b) => (a.from < b.from ? -1 : 1));
  mount($('#away', body), away.length ? html`<div class="list" style="margin:0 -1rem">${away.map((a) => html`<div class="item"><span class="chip ${a.cls}">${a.kind}</span><div class="grow"><b>${a.name}</b></div><span class="small muted">${fmtRange(a.from, a.to)}</span></div>`)}</div>${cal.holidays.length ? html`<div class="small muted" style="margin-top:.5rem">Holidays: ${cal.holidays.map((h) => `${fmtShort(h.date)} ${h.name}`).join(', ')}</div>` : ''}` : html`<div class="muted">Nobody is away in the next 30 days.</div>`);
  const load = async () => { const rows = await api.get('/leave' + qs({ employee: f.employee, status: f.status, from: f.from, to: f.to })); mount($('#res', body), rows.length ? html`<div class="list">${rows.map((l) => row(l, true))}</div>` : empty('No leave in this period')); };
  body.onchange = (e) => { const m = { emp: 'employee', st: 'status', from: 'from', to: 'to' }[e.target.id]; if (m) { f[m] = e.target.value; load(); } };
  $('#adjust', body)?.addEventListener('click', () => adjustForm());
  load();
}

async function adjustForm() {
  const types = (await api.get('/leave/types')).filter((t) => t.active);
  modal({ title: 'Adjust leave balance', submit: 'Save balance', body: html`<p class="muted small" style="margin-top:0">Set the total days allotted for one person, one leave type and one year. Used days are counted from approved leave.</p>${formHtml([
    { name: 'employee_id', label: 'Employee', type: 'select', required: true, options: personOptions() },
    { name: 'leave_type_id', label: 'Leave type', type: 'select', required: true, options: types.map((t) => ({ v: t.id, l: t.name })) },
    { name: 'year', label: 'Year', type: 'number', required: true, value: todayStr().slice(0, 4) },
    { name: 'allotted', label: 'Total days allotted', type: 'number', step: '0.5', required: true }])}`,
  onSubmit: async (d, _f, close) => { await api.put('/leave/balances', d); close(); toast('Balance saved', 'ok'); } });
}

function applyForm(ctx) {
  const types = S.boot.leaveTypes;
  const m = modal({ title: 'Apply for leave', submit: 'Send for approval', body: html`<div id="bal" class="small muted" style="margin-bottom:.6rem"></div>${formHtml([
    { name: 'leave_type_id', label: 'Leave type', type: 'select', required: true, options: types.map((t) => ({ v: t.id, l: t.name })) },
    { name: 'half_day', label: 'Full or half day', type: 'select', options: [{ v: 'none', l: 'Full day(s)' }, { v: 'first', l: 'Half day – first half' }, { v: 'second', l: 'Half day – second half' }] },
    { name: 'start_date', label: 'From', type: 'date', required: true, min: addDays(todayStr(), -30) },
    { name: 'end_date', label: 'To', type: 'date', required: true, min: addDays(todayStr(), -30) },
    { name: 'reason', label: 'Reason', type: 'textarea', required: true, full: true, rows: 3 }], { half_day: 'none' }, 2)}
    <div id="calc" class="banner" aria-live="polite">Choose the dates to see the number of leave days.</div>
    ${upcomingHolidays(5).length ? html`<div class="small muted" style="margin-top:.5rem">Upcoming public holidays: ${upcomingHolidays(5).map((h) => `${fmtShort(h.date)} ${h.name}`).join(', ')}</div>` : ''}`,
  onSubmit: async (d, _f, close) => { await api.post('/leave', d); close(); toast('Leave request sent for approval', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); },
  onOpen: (ov, form) => {
    const upd = async () => {
      const s = form.start_date.value, e = form.end_date.value, h = form.half_day.value;
      const box = $('#calc', ov);
      if (h !== 'none') { form.end_date.value = s; }
      if (!s || !form.end_date.value) return;
      const r = await api.get('/leave/calc' + qs({ start: s, end: form.end_date.value, half: h })).catch((e) => ({ days: 0, error: e.message }));
      box.className = 'banner ' + (r.error ? 'bad' : 'ok'); box.textContent = r.error ? r.error : `${r.days} leave day${r.days === 1 ? '' : 's'} (Sundays and holidays are not counted).`;
    };
    const bal = async () => { const t = form.leave_type_id.value; if (!t) return; const b = (await api.get('/leave/balances')).find((x) => x.leave_type_id === Number(t)); if (b) $('#bal', ov).textContent = b.check_balance ? `Available: ${b.available} day(s) of ${b.allotted}.` : 'This leave type has no balance limit.'; };
    form.start_date.addEventListener('change', () => { if (!form.end_date.value || form.end_date.value < form.start_date.value) form.end_date.value = form.start_date.value; upd(); });
    form.end_date.addEventListener('change', upd); form.half_day.addEventListener('change', upd); form.leave_type_id.addEventListener('change', bal);
  } });
  void m;
}
