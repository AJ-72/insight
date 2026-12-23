import { api } from '../api.js';
import { S, html, mount, $, $$, on, icon, toast, fmtDate, empty, personOptions, projectOptions, qs, cap, downloadUrl, addDays, todayStr, STATUS, pctClass, raw } from '../ui.js';

export default async function render(el, ctx) {
  const key = ctx.params[0];
  const list = await api.get('/reports');
  const features = S.boot.settings?.features || {};
  const HIDDEN_REPORTS = [];
  if (!features.stories) HIDDEN_REPORTS.push('stories');
  if (!features.meetings) HIDDEN_REPORTS.push('meeting_actions');
  if (!features.wfh) HIDDEN_REPORTS.push('wfh_weekend');
  if (!features.projects) { HIDDEN_REPORTS.push('project_progress', 'project_employee'); }
  const filtered = list.filter((r) => !HIDDEN_REPORTS.includes(r.key));
  if (!key) return menu(el, filtered);
  const def = filtered.find((r) => r.key === key);
  if (!def && list.find((r) => r.key === key)) {
    // Report exists but is hidden by a feature flag
    return mount(el, html`<div class="card empty"><b>This report is not available</b><p class="muted">The related feature is turned off. Turn it back on in Settings → Features to view this report.</p><a href="#/reports" class="btn">All reports</a></div>`);
  }
  return run(el, ctx, def || list.find((r) => r.key === key));
}

// Reports opened from another screen (?back=meetings) link back to that screen instead of the report list.
const BACK_LABELS = { home: ['#/', 'Home'], meetings: ['#/meetings', 'Meetings'], leave: ['#/leave?tab=team', 'Leave'], projects: ['#/projects', 'Projects'], stories: ['#/stories', 'Stories'] };
function backLink(back) {
  if (BACK_LABELS[back]) return { href: BACK_LABELS[back][0], label: BACK_LABELS[back][1] };
  const m = /^people\/(\d+)$/.exec(back || '') || /^projects\/(\d+)$/.exec(back || '');
  if (m) return { href: '#/' + back, label: back.startsWith('people') ? 'Profile' : 'Project' };
  return { href: '#/reports', label: 'All reports' };
}
const ICON_FOR = { period_summary: 'daily', employee_tasks: 'people', project_progress: 'projects', project_employee: 'projects', pending_overdue: 'tasks', daily_compliance: 'daily', leave_attendance: 'leave', leave_history: 'leave', wfh_weekend: 'wfh', meeting_actions: 'meetings', stories: 'stories', approvals: 'approvals' };
function menu(el, list) {
  mount(el, html`<div class="page-head"><div><h1>Reports</h1><div class="muted small">Every report is calculated from the saved records. Download as Excel or PDF.</div></div></div>
    <div class="grid g2">${list.map((r) => html`<a class="card" href="#/reports/${r.key}" style="color:inherit;text-decoration:none;display:flex;gap:.8rem"><span class="avatar" style="width:42px;height:42px">${icon(ICON_FOR[r.key] || 'reports')}</span><div><h3 style="margin:0">${r.title}</h3><div class="muted small">${r.description}</div></div></a>`)}</div>`);
}

async function run(el, ctx, def) {
  if (!def) return mount(el, empty('Report not found'));
  const me = S.me; const q = ctx.query;
  const f = { period: def.filters.includes('period') ? (q.get('period') || 'month') : '', date: q.get('date') || todayStr(), from: q.get('from') || '', to: q.get('to') || '', employee: q.get('employee') || '', project: q.get('project') || '', status: q.get('status') || '' };
  const has = (k) => def.filters.includes(k);
  const statusOpts = def.key === 'approvals' || def.key === 'leave_history' || def.key === 'wfh_weekend' ? ['pending', 'approved', 'rejected', 'cancelled'] : def.key === 'meeting_actions' ? ['open', 'in_progress', 'done'] : Object.keys(STATUS);
  const back = backLink(q.get('back'));
  mount(el, html`<div class="page-head"><div><a href="${back.href}" class="small">← ${back.label}</a><h1 style="margin-top:.3rem">${def.title}</h1><div class="muted small">${def.description}</div></div>
    <div class="row"><button class="btn" id="xlsx">${icon('download')} Excel</button><button class="btn" id="pdf">${icon('download')} PDF</button></div></div>
    <div class="toolbar" id="filters">
      ${has('period') ? html`<div class="seg" id="period">${[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([v, l]) => html`<button type="button" data-p="${v}" class="${f.period === v && !f.from && !f.to ? 'on' : ''}">${l}</button>`)}</div><input type="date" id="date" value="${f.date}" aria-label="Reference date">` : ''}
      ${has('from') ? html`<label class="small muted">From <input type="date" id="from" value="${f.from}"></label><label class="small muted">To <input type="date" id="to" value="${f.to}"></label>` : ''}
      ${has('employee') && me.isManager ? html`<select id="employee" aria-label="Employee"><option value="">All employees</option>${personOptions(me.isAll ? null : [me.id, ...me.teamIds]).map((p) => html`<option value="${p.v}" ${String(p.v) === f.employee ? 'selected' : ''}>${p.l}</option>`)}</select>` : ''}
      ${has('project') ? html`<select id="project" aria-label="Project"><option value="">All projects</option>${projectOptions().map((p) => html`<option value="${p.v}" ${String(p.v) === f.project ? 'selected' : ''}>${p.l}</option>`)}</select>` : ''}
      ${has('status') ? html`<select id="status" aria-label="Status"><option value="">Any status</option>${statusOpts.map((s) => html`<option value="${s}" ${s === f.status ? 'selected' : ''}>${cap(STATUS[s]?.[0] || s)}</option>`)}</select>` : ''}
      <button class="btn sm" id="clear">Clear</button></div>
    <div id="res"><div class="spinner"></div></div>`);
  const params = () => { const p = { ...f }; if (!has('period')) { delete p.period; delete p.date; } else if (p.from || p.to) { delete p.period; delete p.date; } return p; };
  async function load() {
    const res = $('#res', el); mount(res, raw('<div class="spinner"></div>'));
    try {
      const r = await api.get(`/reports/${def.key}` + qs(params()));
      const fmt = (c, v) => (v === null || v === undefined || v === '' ? '—' : c.type === 'date' ? fmtDate(v) : c.type === 'percent' ? html`<span class="chip ${pctClass(c.key.includes('progress') ? null : Number(v))}">${v}%</span>` : c.type === 'number' ? v : (c.key === 'status' || c.key === 'priority' || c.key === 'person_type' || c.key === 'type') ? cap(v) : v);
      mount(res, html`<div class="row" style="margin-bottom:.7rem">${(r.summary || []).map(([k, v]) => html`<span class="chip primary">${k}: <b>${v}</b></span>`)}${r.filters_text ? html`<span class="small muted">${r.filters_text}</span>` : ''}</div>
        ${r.rows.length ? html`<div class="table-wrap" style="max-height:70vh"><table><thead><tr>${r.columns.map((c) => html`<th class="${c.type === 'number' || c.type === 'percent' ? 'num' : ''}">${c.label}</th>`)}</tr></thead><tbody>${r.rows.map((row) => html`<tr>${r.columns.map((c) => html`<td class="${c.type === 'number' || c.type === 'percent' ? 'num' : /story|action|reason|planned|actual|title|summary|comment/.test(c.key) ? 'wrap' : ''}">${fmt(c, row[c.key])}</td>`)}</tr>`)}</tbody></table></div><div class="small muted" style="margin-top:.4rem">${r.rows.length} row${r.rows.length === 1 ? '' : 's'}</div>` : empty('No records for these filters')}`);
    } catch (e) { mount(res, html`<div class="card empty">${e.message}</div>`); }
  }
  $('#filters', el).addEventListener('change', (e) => { if (e.target.id in f) { f[e.target.id] = e.target.value; load(); } });
  on(el, 'click', '#period button', (_e, b) => { f.period = b.dataset.p; f.from = f.to = ''; $$('#period button', el).forEach((x) => x.classList.toggle('on', x === b)); const fr = $('#from', el), to = $('#to', el); if (fr) fr.value = ''; if (to) to.value = ''; load(); });
  $('#clear', el).onclick = () => { location.hash = `#/reports/${def.key}` + (q.get('back') ? '?back=' + encodeURIComponent(q.get('back')) : ''); ctx.refresh(); };
  const exp = (fmtName) => downloadUrl(`/api/reports/${def.key}/export` + qs({ ...params(), format: fmtName }));
  $('#xlsx', el).onclick = () => exp('xlsx'); $('#pdf', el).onclick = () => exp('pdf');
  load();
}
