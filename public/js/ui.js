// Small UI toolkit: safe HTML templates, forms, modals, badges, charts.
export const S = { me: null, boot: null }; // shared state (set by main.js)

// ---------- safe html ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const part = (v) => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v));
/** Tagged template: every value is escaped unless it is already html. */
export const html = (strings, ...vals) => new Raw(strings.reduce((o, s, i) => o + s + (i < vals.length ? part(vals[i]) : ''), ''));
export const mount = (el, tpl) => { el.innerHTML = tpl instanceof Raw ? tpl.s : String(tpl); };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
/** Delegated event listener. */
export function on(root, type, sel, fn) {
  root.addEventListener(type, (e) => { const t = e.target.closest(sel); if (t && root.contains(t)) fn(e, t); });
}
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- icons ----------
const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z', tasks: 'M9 11l3 3 8-8M4 6h2M4 12h2M4 18h12', daily: 'M8 2v4M16 2v4M3 9h18M5 5h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2zM8 14l2.5 2.5L16 12',
  leave: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4', wfh: 'M3 12l9-9 9 9M5 10v10h14V10M9 20v-5h6v5', meetings: 'M17 20h5v-2a4 4 0 00-3-3.9M9 20H4v-2a4 4 0 014-4h2a4 4 0 014 4v2zM12 7a3 3 0 11-6 0 3 3 0 016 0zM16 3.1a3 3 0 010 5.8',
  stories: 'M4 4h12a4 4 0 014 4v12H8a4 4 0 01-4-4zM8 9h8M8 13h6', projects: 'M3 7h6l2 2h10v10a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7V5a2 2 0 012-2h4l2 2', approvals: 'M9 12l2 2 4-4M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2', people: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8', settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0', plus: 'M12 5v14M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01', x: 'M18 6L6 18M6 6l12 12', download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 21h16', search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
  check: 'M5 13l4 4L19 7', clip: 'M21 12.8l-8.5 8.5a5.5 5.5 0 01-7.8-7.8l8.5-8.5a3.7 3.7 0 015.2 5.2l-8.5 8.5a1.8 1.8 0 01-2.6-2.6l7.8-7.8', edit: 'M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z', logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9', user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z', repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3',
};
export const icon = (name) => raw(`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ''}"/></svg>`);

// ---------- dates & labels ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (s) => { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`; };
export const fmtShort = (s) => { if (!s) return '—'; const [, m, d] = String(s).slice(0, 10).split('-'); return `${Number(d)} ${MONTHS[Number(m) - 1]}`; };
export const fmtRange = (a, b) => (a === b ? fmtDate(a) : `${fmtShort(a)} – ${fmtDate(b)}`);
export const fmtDateTime = (t) => { if (!t) return ''; const d = new Date(t); return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
export const fmtTime = (s) => { if (!s) return '—'; return String(s).slice(0, 5); };
export const todayStr = () => S.boot?.today || new Date().toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
export function dueText(deadline, status) {
  if (!deadline) return raw('<span class="muted">No deadline</span>');
  if (status === 'completed') return html`<span class="muted">Due ${fmtShort(deadline)}</span>`;
  const n = daysBetween(todayStr(), String(deadline).slice(0, 10));
  if (n < 0) return html`<span class="chip bad">${-n} day${n === -1 ? '' : 's'} overdue</span>`;
  if (n === 0) return html`<span class="chip warn">Due today</span>`;
  if (n <= 2) return html`<span class="chip warn">Due in ${n} day${n === 1 ? '' : 's'}</span>`;
  return html`<span class="muted">Due ${fmtShort(deadline)}</span>`;
}
export const STATUS = { not_started: ['Not started', ''], in_progress: ['In progress', 'info'], completed: ['Completed', 'ok'], on_hold: ['On hold', 'warn'], blocked: ['Blocked', 'bad'] };
export const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
export const statusChip = (s) => html`<span class="chip ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || s}</span>`;
const APPROVAL_CLS = { pending: 'warn', approved: 'ok', rejected: 'bad', cancelled: '', done: 'ok', open: '', in_progress: 'info' };
export const approvalChip = (s) => html`<span class="chip ${APPROVAL_CLS[s] ?? ''}">${s.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())}</span>`;
export const prioChip = (p) => (p === 'critical' ? html`<span class="chip tag-crit">Critical</span>` : p === 'high' ? html`<span class="chip warn">High</span>` : html`<span class="chip">${PRIORITY[p] || p}</span>`);
export const progressBar = (p, cls = '') => html`<div class="pbar"><div class="bar ${cls}"><i style="width:${Math.max(0, Math.min(100, Number(p) || 0))}%"></i></div><span>${Math.round(Number(p) || 0)}%</span></div>`;
export const initials = (n) => (n || '?').split(/\s+/).filter((w) => /[A-Za-z]/.test(w) && !/^(dr|mr|mrs|ms|shri|smt)\.?$/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const avatar = (n) => html`<span class="avatar" title="${n}">${initials(n)}</span>`;
export const empty = (title, sub = '') => html`<div class="empty"><b>${title}</b>${sub}</div>`;
export const cap = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const pctClass = (p) => (p === null || p === undefined ? '' : p >= 85 ? 'ok' : p >= 60 ? 'warn' : 'bad');

// ---------- toasts ----------
export function toast(msg, type = '') {
  let box = $('.toasts'); if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; box.append(t);
  setTimeout(() => t.remove(), type === 'bad' ? 6000 : 3200);
}

// ---------- forms ----------
const optList = (o) => (o || []).map((x) => (typeof x === 'object' ? x : { v: x, l: x }));
export function field(f, value) {
  const id = 'f_' + f.name + '_' + Math.random().toString(36).slice(2, 6);
  const v = value ?? f.value ?? '';
  const req = f.required ? raw(' <span class="req" aria-hidden="true">*</span>') : '';
  const help = f.help ? html`<div class="help">${f.help}</div>` : '';
  let input;
  switch (f.type) {
    case 'textarea': input = html`<textarea id="${id}" name="${f.name}" rows="${f.rows || 3}" placeholder="${f.placeholder || ''}" ${raw(f.required ? 'required' : '')} maxlength="${f.max || 3000}">${v}</textarea>`; break;
    case 'select': input = html`<select id="${id}" name="${f.name}" ${raw(f.required ? 'required' : '')}>${f.required && v === '' ? html`<option value="" disabled selected>${f.placeholder || 'Choose…'}</option>` : html`<option value="">${f.placeholder || (f.required ? 'Choose…' : '—')}</option>`}${optList(f.options).map((o) => html`<option value="${o.v}" ${String(o.v) === String(v) ? 'selected' : ''}>${o.l}</option>`)}</select>`; break;
    case 'checks': { const sel = new Set((Array.isArray(v) ? v : []).map(String)); input = html`<div class="checks" role="group" aria-label="${f.label}">${optList(f.options).map((o) => html`<label class="check"><input type="checkbox" name="${f.name}" value="${o.v}" ${sel.has(String(o.v)) ? 'checked' : ''}> ${o.l}</label>`)}</div>`; break; }
    case 'check': return html`<div class="field"><label class="check single"><input type="checkbox" name="${f.name}" data-single="1" ${v === true || v === 'true' ? 'checked' : ''}> ${f.label}</label>${help}</div>`;
    default: {
      const attrs = [f.required ? 'required' : '', f.min !== undefined ? `min="${esc(f.min)}"` : '', f.max !== undefined && f.type === 'number' ? `max="${esc(f.max)}"` : '', f.step ? `step="${esc(f.step)}"` : '', (f.type || 'text') === 'text' ? 'maxlength="200"' : '', f.autofocus ? 'autofocus' : ''].filter(Boolean).join(' ');
      input = html`<input id="${id}" type="${f.type || 'text'}" name="${f.name}" value="${v}" placeholder="${f.placeholder || ''}" ${raw(attrs)}>`;
    }
  }
  return html`<div class="field ${f.full ? 'full' : ''}"><label ${raw(f.type === 'checks' ? '' : `for="${esc(id)}"`)}>${f.label}${req}</label>${input}${help}</div>`;
}
export const formHtml = (fields, values = {}, cols = 1) => html`<div class="form-grid ${cols === 2 ? 'two' : ''}">${fields.map((f) => field(f, values[f.name]))}</div>`;
export function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { if (el.dataset.single) out[el.name] = el.checked; else { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); } }
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}

// ---------- modal ----------
/** modal({ title, body, submit, onSubmit(data, form) , wide }) - onSubmit may throw; its message is shown in the form. */
export function modal({ title, body, submit = 'Save', onSubmit, wide = false, danger = false, cancel = 'Cancel', onOpen }) {
  const prev = document.activeElement;
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<form class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" novalidate><header><h2>${esc(title)}</h2><button type="button" class="iconbtn" data-close aria-label="Close" style="color:inherit"></button></header><div class="body"></div>${onSubmit ? `<footer><div class="banner bad hide grow" data-err role="alert"></div><button type="button" class="btn" data-close>${esc(cancel)}</button><button type="submit" class="btn ${danger ? 'danger solid' : 'primary'}">${esc(submit)}</button></footer>` : ''}</form>`;
  $('[data-close]', ov).innerHTML = icon('x').s;
  const bodyEl = $('.body', ov); mount(bodyEl, body);
  document.body.append(ov); document.body.style.overflow = 'hidden';
  const close = () => { ov.remove(); document.body.style.overflow = ''; prev?.focus?.(); };
  ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const form = $('form', ov);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('[data-err]', ov); err.classList.add('hide');
    const missing = [...form.elements].find((el) => el.required && !el.value.trim?.());
    if (missing) { err.textContent = 'Please fill the required fields (*).'; err.classList.remove('hide'); missing.focus(); return; }
    const btn = $('button[type=submit]', ov); btn.disabled = true;
    try { await onSubmit(readForm(form), form, close); } catch (ex) { err.textContent = ex.message || 'Something went wrong.'; err.classList.remove('hide'); btn.disabled = false; err.scrollIntoView?.({ block: 'nearest' }); }
  });
  (form.querySelector('[autofocus]') || form.querySelector('input:not([type=hidden]),select,textarea') || form).focus?.();
  onOpen?.(ov, form);
  return { close, el: ov, form };
}
export function confirmBox(message, { yes = 'Yes', danger = false, title = 'Please confirm', comment = null } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title, body: html`<p>${message}</p>${comment ? field({ name: 'comment', label: comment.label, type: 'textarea', required: comment.required }) : ''}`, submit: yes, danger, onSubmit: async (data, _f, close) => { done = true; close(); resolve(comment ? data.comment || true : true); } });
    m.el.addEventListener('click', () => setTimeout(() => { if (!done && !document.body.contains(m.el)) resolve(false); }, 0));
  });
}

// ---------- charts ----------
export function donut(items, size = 140) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1; let acc = 0; const r = 52, c = 2 * Math.PI * r;
  const arcs = items.filter((i) => i.value > 0).map((i) => { const len = (i.value / total) * c; const el = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${i.color}" stroke-width="22" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 70 70)"></circle>`; acc += len; return el; }).join('');
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 140 140" role="img" aria-label="Chart"><circle r="${r}" cx="70" cy="70" fill="none" stroke="#e8eef0" stroke-width="22"></circle>${arcs}<text x="70" y="76" text-anchor="middle" font-size="26" font-weight="700" fill="#16262b">${items.reduce((s, i) => s + i.value, 0)}</text></svg>`);
}
export const STATUS_COLORS = { not_started: '#9aa9af', in_progress: '#1e6bd6', completed: '#2e9d4f', on_hold: '#e6a100', blocked: '#d64541' };

// ---------- misc ----------
export function downloadUrl(url) { const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove(); }
export const qs = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== '' && v !== undefined && v !== null && v !== false) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };
export const personOptions = (ids) => (S.boot.people || []).filter((p) => !ids || ids.includes(p.id)).map((p) => ({ v: p.id, l: p.name }));
export const projectOptions = () => (S.boot.projects || []).filter((p) => p.status !== 'completed').map((p) => ({ v: p.id, l: p.name + (p.location ? ` (${p.location})` : '') }));
export const personName = (id) => (S.boot.people || []).find((p) => p.id === Number(id))?.name || '';
