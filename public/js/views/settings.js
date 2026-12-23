import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, modal, confirmBox, field, formHtml, fmtDate, fmtDateTime, empty, cap, downloadUrl, readForm, raw, todayStr } from '../ui.js';
import { ring, unlockAudio } from '../alerts.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const TABS = [['work', 'Work week & holidays'], ['features', 'Features'], ['attendance', 'Attendance'], ['reminders', 'Reminders'], ['leave', 'Leave types'], ['org', 'Departments'], ['log', 'Delivery log'], ['backup', 'Backup & audit']];

export default async function render(el, ctx) {
  if (!S.me.isApprover) return mount(el, empty('Only the CEO or a designated manager can open Settings.'));
  let tab = ctx.query.get('tab') || 'work';
  mount(el, html`<div class="page-head"><h1>Settings</h1></div><div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`)}</div><div id="tb"></div>`);
  let body = $('#tb', el);
  const show = () => { const f = body.cloneNode(false); body.replaceWith(f); body = f; return ({ work, features, attendance, reminders, leave, org, log, backup }[tab])(body, ctx).catch((e) => mount(body, html`<div class="card empty">${e.message}</div>`)); };
  on(el, 'click', '[data-tab]', (_e, b) => { tab = b.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('on', x === b)); show(); });
  show();
}

// ---------------------------------------------------------------- work week + holidays
async function work(body, ctx) {
  const [s, hol] = await Promise.all([api.get('/settings'), api.get('/holidays')]); const w = s.work;
  const thisYear = todayStr().slice(0, 4);
  const hyears = [...new Set([thisYear, String(Number(thisYear) + 1), ...hol.map((h) => String(h.date).slice(0, 4))])].sort();
  const hyear = ctx.query.get('year') && hyears.includes(ctx.query.get('year')) ? ctx.query.get('year') : thisYear;
  const shown = hol.filter((h) => String(h.date).startsWith(hyear));
  mount(body, html`<div class="grid g2" style="align-items:start"><form id="wf" class="card stack"><h2>Working week</h2>
    <div><div class="label">Working days</div><div class="checks">${DAYS.map(([v, l]) => html`<label class="check"><input type="checkbox" name="days" value="${v}" ${w.days.includes(v) ? 'checked' : ''}> ${l}</label>`)}</div></div>
    <div class="form-grid two">${field({ name: 'start', label: 'Office starts', type: 'time' }, w.start)}${field({ name: 'end', label: 'Office ends', type: 'time' }, w.end)}${field({ name: 'backfill_days', label: 'Days allowed to add a late report', type: 'number', min: 0, max: 14 }, w.backfill_days)}${field({ name: 'window_hours', label: 'Send a reminder up to … hours late', type: 'number', min: 1, max: 8, help: 'If the scheduler is late, reminders still go out within this window.' }, w.window_hours)}</div>
    <div id="werr" class="banner bad hide"></div><button class="btn primary" type="submit">Save working week</button><div class="small muted">Reminders, leave calculation and compliance use these days. Times are Indian Standard Time.</div></form>
  <div class="card"><div class="card-head"><h2 style="margin:0">Holidays</h2><button class="btn sm" id="pull">${icon('download')} Pull Kerala & national holidays</button></div>
    <div class="toolbar"><label class="small muted" for="hy">Year</label><select id="hy">${hyears.map((y) => html`<option value="${y}" ${y === hyear ? 'selected' : ''}>${y}</option>`)}</select><span class="small muted">${shown.length} holiday${shown.length === 1 ? '' : 's'}</span></div>
    <form id="hf" class="row" style="align-items:flex-end;margin-bottom:.8rem"><div>${field({ name: 'date', label: 'Date', type: 'date', required: true })}</div><div class="grow">${field({ name: 'name', label: 'Holiday name', required: true })}</div><div class="field"><button class="btn primary" type="submit">Add</button></div></form>
    ${shown.length ? html`<div class="list" style="margin:0 -1rem">${shown.map((h) => html`<div class="item" style="align-items:center"><div class="grow"><b>${h.name}</b></div><span class="muted">${fmtDate(h.date)}</span><button class="btn sm danger" data-del="${h.id}" aria-label="Delete holiday">✕</button></div>`)}</div>` : empty('No holidays added', 'Add public holidays so they are not counted as working days.')}</div></div>`);
  $('#wf', body).onsubmit = async (e) => { e.preventDefault(); const d = readForm(e.target); try { await api.put('/settings/work', { days: (d.days || []).map(Number), start: d.start, end: d.end, backfill_days: d.backfill_days, window_hours: d.window_hours }); toast('Saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); } catch (ex) { const b = $('#werr', body); b.textContent = ex.message; b.classList.remove('hide'); } };
  $('#hf', body).onsubmit = async (e) => { e.preventDefault(); try { await api.post('/holidays', readForm(e.target)); toast('Holiday added', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } catch (ex) { toast(ex.message, 'bad'); } };
  $('#hy', body).onchange = (e) => { ctx.go(`#/settings?tab=work&year=${e.target.value}`); };
  $('#pull', body).onclick = () => pullHolidays(ctx, Number(hyear));
  on(body, 'click', '[data-del]', async (_e, b) => { await api.del(`/holidays/${b.dataset.del}`); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); });
}

// ---------------------------------------------------------------- features
async function features(body, ctx) {
  const s = await api.get('/settings'); const f = s.features || {};
  const FEATURES = [
    { key: 'stories', label: 'Field stories', desc: 'Capture and report on field activities with photos and consent tracking.' },
    { key: 'projects', label: 'Projects', desc: 'Group tasks under programmes and projects. Turning this off hides the Projects page and the project progress card on the dashboard.' },
    { key: 'meetings', label: 'Meetings', desc: 'Schedule meetings with agenda, minutes, participants and action points that become tasks.' },
    { key: 'wfh', label: 'Work from home & weekend work', desc: 'Request and track work-from-home days and weekend work with comp-off.' },
    { key: 'attendance', label: 'Attendance', desc: 'Daily check-in / check-out tracking and staff attendance view.' },
  ];
  mount(body, html`<form id="ff" class="stack"><p class="muted small" style="margin-top:0">Turn features on or off. When a feature is off, its navigation link and page are hidden from everyone. Settings and data are preserved.</p>
    ${FEATURES.map((fe) => html`<div class="card"><div class="row between"><h3 style="margin:0">${fe.label}</h3><label class="check"><input type="checkbox" name="${fe.key}" ${f[fe.key] !== false ? 'checked' : ''}> On</label></div><p class="muted small" style="margin:.4rem 0 0">${fe.desc}</p></div>`)}
    <div id="ferr" class="banner bad hide"></div><button class="btn primary" type="submit">Save feature settings</button></form>`);
  $('#ff', body).onsubmit = async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(FEATURES.map((fe) => [fe.key, $(`[name="${fe.key}"]`, body).checked]));
    try { await api.put('/settings/features', payload); toast('Feature settings saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); } catch (ex) { const b = $('#ferr', body); b.textContent = ex.message; b.classList.remove('hide'); }
  };
}

// ---------------------------------------------------------------- attendance settings
async function attendance(body, ctx) {
  const s = await api.get('/settings'); const a = s.attendance || {};
  mount(body, html`<form id="af" class="card stack"><h2>Attendance configuration</h2>
    <div class="form-grid two">${field({ name: 'check_in_time', label: 'Check-in time (late after this)', type: 'time' }, a.check_in_time || '09:30')}
    <label class="check" style="border-radius:10px;padding:.7rem"><input type="checkbox" name="require_report_before_checkout" data-single="1" ${a.require_report_before_checkout !== false ? 'checked' : ''}> Require evening report before checkout</label></div>
    <div class="small muted">Check-ins after this time will be marked as <span class="chip warn">Late</span>.</div>
    <div id="aerr" class="banner bad hide"></div>
    <button class="btn primary" type="submit">Save attendance settings</button></form>`);
  $('#af', body).onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const payload = { check_in_time: d.check_in_time, require_report_before_checkout: d.require_report_before_checkout === 'on' };
    try { await api.put('/settings/attendance', payload); toast('Saved', 'ok'); window.dispatchEvent(new Event('insight:refresh-boot')); } catch (ex) { const b = $('#aerr', body); b.textContent = ex.message; b.classList.remove('hide'); }
  };
}

/** Review the built-in Kerala state and national holiday list for one year, then add the ticked days. */
async function pullHolidays(ctx, startYear) {
  let data;
  try { data = await api.get('/holidays/presets' + (startYear ? '?year=' + startYear : '')); }
  catch { data = await api.get('/holidays/presets'); }
  const listHtml = (d) => html`<p class="small muted" style="margin:0 0 .5rem">Source: ${d.source}. Untick the days your office does not close. Days already added are skipped.</p>
    <div class="row" style="margin-bottom:.5rem"><button type="button" class="btn sm" data-all="1">Tick all</button><button type="button" class="btn sm" data-all="0">Untick all</button><span class="small muted" id="pcount" aria-live="polite"></span></div>
    <div class="preset-list">${d.items.map((h, i) => html`<label class="${h.existing ? 'done' : ''}"><input type="checkbox" name="pick" value="${i}" ${h.existing ? 'disabled' : !h.weekly_off ? 'checked' : ''}>
      <span class="grow"><b>${h.name}</b>${h.national ? html` <span class="chip primary">National</span>` : html` <span class="chip">Kerala</span>`}${h.moon ? html` <span class="chip warn" title="The date can change depending on the appearance of the moon">Moon date</span>` : ''}
      <br><span class="small muted">${fmtDate(h.date)} · ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(h.date + 'T00:00:00Z').getUTCDay()]}${h.existing ? ` · Already added${h.existing !== h.name ? ' as “' + h.existing + '”' : ''}` : h.weekly_off ? ' · Already a weekly off day' : ''}${h.note ? ' · ' + h.note : ''}</span></span></label>`)}</div>`;
  const m = modal({ title: 'Pull Kerala & national holidays', wide: true, submit: 'Add ticked holidays',
    body: html`<div class="field"><label for="pyear">Year</label><select id="pyear">${data.years.map((y) => html`<option value="${y}" ${y === data.year ? 'selected' : ''}>${y}</option>`)}</select></div><div id="plist">${listHtml(data)}</div>`,
    onSubmit: async (d, _f, close) => {
      const items = (d.pick || []).map((i) => data.items[Number(i)]).map((h) => ({ date: h.date, name: h.name }));
      if (!items.length) throw new Error('Tick at least one holiday.');
      const r = await api.post('/holidays/bulk', { holidays: items });
      close(); toast(`${r.added} holiday${r.added === 1 ? '' : 's'} added${r.skipped ? `, ${r.skipped} skipped (date already used)` : ''}.`, 'ok');
      window.dispatchEvent(new Event('insight:refresh-boot'));
      const h = `#/settings?tab=work&year=${data.year}`; if (location.hash === h) ctx.refresh(); else ctx.go(h);
    } });
  const count = () => { const n = $$('input[name=pick]:checked', m.el).length; $('#pcount', m.el).textContent = `${n} ticked`; };
  m.el.addEventListener('change', async (e) => {
    if (e.target.id === 'pyear') { try { data = await api.get('/holidays/presets?year=' + e.target.value); mount($('#plist', m.el), listHtml(data)); count(); } catch (ex) { toast(ex.message, 'bad'); } }
    else count();
  });
  m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-all]'); if (!b) return; $$('input[name=pick]:not(:disabled)', m.el).forEach((c) => { c.checked = b.dataset.all === '1'; }); count(); });
  count();
}

// ---------------------------------------------------------------- reminders
async function reminders(body, ctx) {
  const s = await api.get('/settings'); const R = s.reminders; const ch = s.channels;
  const banner = (label, on_) => html`<span class="chip ${on_ ? 'ok' : 'warn'}">${label}: ${on_ ? 'connected' : 'not connected'}</span>`;
  mount(body, html`<div class="row" style="margin-bottom:.8rem">${banner('Email', ch.email)}${banner('WhatsApp', ch.whatsapp)}${banner('Phone push / ringtone', ch.push)}<span class="chip ok">In-app alerts: always on</span></div>
    ${!ch.email || !ch.whatsapp ? html`<div class="banner warn" style="margin-bottom:.8rem">Email and WhatsApp messages are only <b>recorded</b> in the Delivery log until you connect the services (see README, “Connect the external services”).</div>` : ''}
    <form id="rf" class="stack">${Object.entries(R).map(([k, r]) => html`<div class="card" data-k="${k}"><div class="row between"><h3 style="margin:0">${r.label}</h3><label class="check"><input type="checkbox" data-f="enabled" ${r.enabled ? 'checked' : ''}> On</label></div>
      <div class="form-grid two" style="margin-top:.6rem">${k === 'request_events' ? '' : field({ name: 'time_' + k, label: 'Send at (IST)', type: 'time' }, r.time)}
        ${k === 'deadline_upcoming' ? field({ name: 'days_' + k, label: 'Days before deadline (comma separated)', help: '3,1,0 means 3 days before, 1 day before and on the day' }, (r.days_before || []).join(',')) : ''}
        ${k === 'overdue' || k === 'approvals_pending' ? field({ name: 'crit_' + k, label: 'Critical (ringtone) after … days', type: 'number', min: 0, max: 60 }, r.critical_after_days) : ''}</div>
      <div class="row" style="margin-top:.3rem"><span class="small muted">Send by:</span>${['email', 'whatsapp', 'inapp'].map((c) => html`<label class="check"><input type="checkbox" data-c="${c}" ${r.channels[c] ? 'checked' : ''}> ${c === 'inapp' ? 'In-app / phone push' : cap(c)}</label>`)}</div></div>`)}
      <div id="rerr" class="banner bad hide"></div><button class="btn primary" type="submit">Save reminder settings</button>
      <div class="small muted">Reminders go only on working days, only to active staff who are not on approved leave, and once per person per day.</div></form>`);
  $('#rf', body).onsubmit = async (e) => {
    e.preventDefault(); const payload = {};
    for (const card of $$('[data-k]', body)) {
      const k = card.dataset.k; const o = { enabled: $('[data-f=enabled]', card).checked, channels: Object.fromEntries($$('[data-c]', card).map((c) => [c.dataset.c, c.checked])) };
      const t = $(`[name=time_${k}]`, card); if (t) o.time = t.value;
      const d = $(`[name=days_${k}]`, card); if (d) o.days_before = d.value.split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x));
      const c = $(`[name=crit_${k}]`, card); if (c && c.value !== '') o.critical_after_days = Number(c.value);
      payload[k] = o;
    }
    try { await api.put('/settings/reminders', payload); toast('Reminder settings saved', 'ok'); } catch (ex) { const b = $('#rerr', body); b.textContent = ex.message; b.classList.remove('hide'); }
  };
}

// ---------------------------------------------------------------- leave types
async function leave(body, ctx) {
  const types = await api.get('/leave/types');
  mount(body, html`<div class="row between" style="margin-bottom:.8rem"><div class="muted small">Yearly quota is the default for every employee. Use “Adjust balances” on the Leave page for one person.</div><button class="btn primary" id="new">${icon('plus')} New leave type</button></div>
    <div class="card flush"><div class="table-wrap" style="border:0"><table><thead><tr><th>Leave type</th><th class="num">Yearly days</th><th>Paid</th><th>Half day</th><th>Balance check</th><th>Active</th><th></th></tr></thead><tbody>${types.map((t) => html`<tr><td><b>${t.name}</b>${t.is_comp_off ? html` <span class="chip primary">Earned from weekend work</span>` : ''}</td><td class="num">${t.annual_quota}</td><td>${t.paid ? 'Yes' : 'No'}</td><td>${t.allow_half_day ? 'Yes' : 'No'}</td><td>${t.check_balance ? 'Yes' : 'No limit'}</td><td>${t.active ? 'Yes' : html`<span class="chip bad">No</span>`}</td><td><button class="btn sm" data-edit="${t.id}">Edit</button></td></tr>`)}</tbody></table></div></div>`);
  $('#new', body).onclick = () => modal({ title: 'New leave type', submit: 'Save', body: formHtml([{ name: 'name', label: 'Name', required: true }, { name: 'annual_quota', label: 'Days per year', type: 'number', step: '0.5', min: 0, required: true }, { name: 'paid', label: 'Paid leave', type: 'check' }, { name: 'allow_half_day', label: 'Half day allowed', type: 'check' }, { name: 'check_balance', label: 'Limit to balance', type: 'check' }], { paid: true, allow_half_day: true, check_balance: true }), onSubmit: async (d, _f, close) => { await api.post('/leave/types', d); close(); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } });
  on(body, 'click', '[data-edit]', (_e, b) => { const t = types.find((x) => x.id === Number(b.dataset.edit)); modal({ title: 'Edit ' + t.name, submit: 'Save', body: formHtml([{ name: 'annual_quota', label: 'Days per year', type: 'number', step: '0.5', min: 0 }, { name: 'allow_half_day', label: 'Half day allowed', type: 'check' }, { name: 'check_balance', label: 'Limit to balance', type: 'check' }, { name: 'active', label: 'Active', type: 'check' }], t), onSubmit: async (d, _f, close) => { await api.patch(`/leave/types/${t.id}`, d); close(); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } }); });
}

// ---------------------------------------------------------------- departments
async function org(body, ctx) {
  const deps = await api.get('/departments');
  mount(body, html`<div class="card" style="max-width:560px"><h2>Departments</h2><form id="df" class="row" style="align-items:flex-end"><div class="grow">${field({ name: 'name', label: 'New department', required: true })}</div><div class="field"><button class="btn primary">Add</button></div></form>
    ${deps.length ? html`<div class="list" style="margin:0 -1rem">${deps.map((d) => html`<div class="item" style="align-items:center"><div class="grow">${d.name}</div><button class="btn sm danger" data-del="${d.id}">Remove</button></div>`)}</div>` : empty('No departments yet')}</div>
    <p class="muted small">Programmes and projects are managed on the Projects page. Employees are managed on the People page.</p>`);
  $('#df', body).onsubmit = async (e) => { e.preventDefault(); try { await api.post('/departments', readForm(e.target)); window.dispatchEvent(new Event('insight:refresh-boot')); ctx.refresh(); } catch (ex) { toast(ex.message, 'bad'); } };
  on(body, 'click', '[data-del]', async (_e, b) => { if (await confirmBox('Remove this department?', { yes: 'Remove', danger: true })) { await api.del(`/departments/${b.dataset.del}`); ctx.refresh(); } });
}

// ---------------------------------------------------------------- delivery log
async function log(body, ctx) {
  const d = await api.get('/admin/outbox');
  const stat = (c, s) => d.stats.find((x) => x.channel === c && x.status === s)?.n || 0;
  mount(body, html`<div class="row" style="margin-bottom:.8rem"><button class="btn" id="test">Send me a test alert</button><button class="btn" id="testc">Test critical alert + ringtone</button><button class="btn" id="run">Run scheduler now</button><button class="btn danger" id="force">Force all reminders now…</button></div>
    <div class="grid g3" style="margin-bottom:.8rem">${['email', 'whatsapp', 'push'].map((c) => html`<div class="kpi"><span class="n">${stat(c, 'sent')}</span><span class="l">${cap(c)} sent (7 days)</span><span class="tiny muted">${stat(c, 'failed')} failed · ${stat(c, 'skipped')} not sent (not connected / no number)</span></div>`)}</div>
    <div class="card flush"><div class="table-wrap" style="border:0"><table><thead><tr><th>When</th><th>To</th><th>Channel</th><th>Message</th><th>Status</th></tr></thead><tbody>${d.rows.map((r) => html`<tr><td class="nowrap">${fmtDateTime(r.created_at)}</td><td>${r.employee || ''}<div class="tiny muted">${r.to_addr || ''}</div></td><td>${cap(r.channel)}</td><td class="wrap">${r.subject}</td><td><span class="chip ${r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'warn'}">${cap(r.status)}</span>${r.error ? html`<div class="tiny muted">${r.error}</div>` : ''}</td></tr>`)}</tbody></table></div></div>`);
  $('#test', body).onclick = async () => { await api.post('/admin/test-notification', {}); toast('Test alert sent. Check the bell.', 'ok'); };
  $('#testc', body).onclick = async () => { unlockAudio(); await api.post('/admin/test-notification', { critical: true }); toast('Critical test sent. The ringtone plays within 30 seconds.', 'ok'); ring(1); };
  $('#run', body).onclick = async () => { const r = await api.post('/admin/run-reminders', {}); toast(r.working_day ? `Done. Sent: ${JSON.stringify(r.sent)}` : 'Today is not a working day. No reminders sent.', 'ok'); ctx.refresh(); };
  $('#force', body).onclick = async () => { if (await confirmBox('This sends every enabled reminder to all staff now, even outside the normal times. Use it for testing only.', { yes: 'Send now', danger: true })) { const r = await api.post('/admin/run-reminders', { force: true }); toast(`Done. Sent: ${JSON.stringify(r.sent)}`, 'ok'); ctx.refresh(); } };
}

// ---------------------------------------------------------------- backup & audit
async function backup(body) {
  const me = S.me; const audit = await api.get('/admin/audit');
  mount(body, html`${me.role === 'ceo' || me.role === 'admin' ? html`<div class="card" style="margin-bottom:1rem"><h2>Backup</h2><p class="muted">Download a full copy of all data. Keep it in a safe place. The system also makes a nightly backup automatically if the GitHub backup job is set up (see README).</p>
    <div class="row"><button class="btn primary" id="bj">${icon('download')} Download backup (JSON)</button><button class="btn" id="bjf">${icon('download')} Backup with attached files</button><button class="btn" id="bx">${icon('download')} All data as Excel</button></div></div>` : html`<div class="banner" style="margin-bottom:1rem">Only the CEO can download backups.</div>`}
    <div class="card flush"><div class="card-head" style="padding:1rem 1rem 0"><h2>Audit log (latest 200)</h2></div><div class="table-wrap" style="border:0;max-height:60vh"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>${audit.map((a) => html`<tr><td class="nowrap">${fmtDateTime(a.created_at)}</td><td>${a.actor || 'system'}</td><td>${cap(a.entity)} ${a.entity_id || ''} · ${cap(a.action)}</td><td class="wrap tiny muted">${a.details ? JSON.stringify(a.details).slice(0, 160) : ''}</td></tr>`)}</tbody></table></div></div>`);
  $('#bj', body)?.addEventListener('click', () => downloadUrl('/api/admin/backup')); $('#bjf', body)?.addEventListener('click', () => downloadUrl('/api/admin/backup?files=1')); $('#bx', body)?.addEventListener('click', () => downloadUrl('/api/admin/backup/xlsx'));
}
