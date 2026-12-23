import { api } from './api.js';
import { S, html, mount, $, $$, on, icon, toast, esc, raw, modal, confirmBox, initials } from './ui.js';
import { ring, unlockAudio, enablePush } from './alerts.js';

const NAV = [
  { id: '', label: 'Home', icon: 'home', bottom: true },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', bottom: true },
  { id: 'daily', label: 'Daily report', icon: 'daily', bottom: true },
  { id: 'attendance', label: 'Attendance', icon: 'check', bottom: true },
  { id: 'approvals', label: 'Approvals', icon: 'approvals', bottom: true, badge: 'approvals' },
  { id: 'leave', label: 'Leave', icon: 'leave' },
  { id: 'wfh', label: 'WFH & weekend', icon: 'wfh' },
  { id: 'meetings', label: 'Meetings', icon: 'meetings' },
  { id: 'stories', label: 'Stories', icon: 'stories' },
  { id: 'projects', label: 'Projects', icon: 'projects' },
  { id: 'people', label: 'People', icon: 'people', managerial: true },
  { id: 'reports', label: 'Reports', icon: 'reports' },
  { id: 'settings', label: 'Settings', icon: 'settings', admin: true },
];
const VIEWS = { '': 'dashboard', tasks: 'tasks', daily: 'daily', leave: 'leave', wfh: 'wfh', approvals: 'approvals', meetings: 'meetings', stories: 'stories', projects: 'projects', people: 'people', reports: 'reports', settings: 'settings', profile: 'profile', attendance: 'attendance' };
const root = document.getElementById('app');
// Scrollable tables must be reachable by keyboard (accessibility).
new MutationObserver(() => $$('.table-wrap:not([tabindex])').forEach((t) => { t.tabIndex = 0; t.setAttribute('role', 'region'); t.setAttribute('aria-label', 'Table. Scroll sideways to see more columns.'); })).observe(document.body, { childList: true, subtree: true });
let poller = null, current = null;

const safeStore = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage may be blocked */ } } };

async function start() {
  try {
    S.boot = await api.get('/bootstrap'); S.me = S.boot.me;
  } catch (e) {
    if (e.status === 401) return showLogin();
    return mount(root, html`<div class="login"><div class="card"><h1>Cannot load</h1><p>${e.message}</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div>`);
  }
  shell(); refreshNav(); route();
  startPolling();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// ---------------------------------------------------------------- login
async function showLogin(msg) {
  const cfg = await api.get('/auth/config');
  mount(root, html`<div class="login"><div class="card stack">
    <img class="logo" src="/icons/logo.png" alt="" aria-hidden="true">
    <div><h1>Insight for Innovation</h1><p class="muted" style="margin:0">Staff task and work tracker</p></div>
    ${msg ? html`<div class="banner bad" role="alert">${msg}</div>` : ''}
    ${cfg.googleClientId ? html`<div id="gbtn" style="min-height:44px"></div><p class="small muted">Use the Google account the CEO registered for you.</p>` : ''}
    ${cfg.devLogin ? html`<div class="banner warn"><b>Demo mode.</b> Choose a sample person to sign in. This is turned off in the live system.</div>
      <div class="stack" id="devusers">${cfg.devUsers.map((u) => html`<button class="btn" style="width:100%;justify-content:flex-start" data-email="${u.email}"><span class="avatar">${initials(u.name)}</span><span style="text-align:left"><b>${u.name}</b><br><span class="small muted">${u.designation || ''}${u.role === 'ceo' ? ' · CEO' : u.org_wide ? ' · Designated manager' : u.role === 'manager' ? ' · Manager' : ''}</span></span></button>`)}</div>` : ''}
    ${!cfg.googleClientId && !cfg.devLogin ? html`<div class="banner bad">Sign-in is not configured. Ask the administrator to set GOOGLE_CLIENT_ID.</div>` : ''}
  </div></div>`);
  root.onclick = async (e) => { const b = e.target.closest('[data-email]'); if (!b) return; try { await api.post('/auth/dev', { email: b.dataset.email }); start(); } catch (ex) { toast(ex.message, 'bad'); } };
  if (cfg.googleClientId) {
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => {
      window.google.accounts.id.initialize({ client_id: cfg.googleClientId, callback: async (r) => { try { await api.post('/auth/google', { credential: r.credential }); start(); } catch (e) { showLogin(e.message); } } });
      window.google.accounts.id.renderButton($('#gbtn'), { theme: 'filled_blue', size: 'large', text: 'signin_with', width: 320 });
    };
    s.onerror = () => toast('Could not load Google sign-in. Check your internet connection.', 'bad');
    document.head.append(s);
  }
}
window.addEventListener('insight:signed-out', () => { stopPolling(); showLogin('Your session ended. Please sign in again.'); });

// ---------------------------------------------------------------- shell
function navItems() {
  const m = S.me;
  // Role-based filtering only. Feature flags are applied dynamically by refreshNav() so toggling
  // features in Settings updates the nav without a full page reload.
  return NAV.filter((n) => (!n.managerial || m.isManager) && (!n.admin || m.isApprover));
}
function navLink(n, cls = '') {
  return html`<a href="#/${n.id}" data-nav="${n.id}" class="${cls}">${icon(n.icon)}<span>${n.label}</span>${n.badge ? html`<b class="count hide" data-badge="${n.badge}"></b>` : ''}</a>`;
}
function shell() {
  root.onclick = null;
  const items = navItems(); const bottom = items.filter((n) => n.bottom);
  mount(root, html`<a class="skip" href="#main">Skip to content</a>
  <header class="topbar"><div class="brand"><img class="logo" src="/icons/logo.png" alt="" aria-hidden="true"><span>${S.boot.settings.org.name}</span></div><div class="grow"></div>
    <button class="iconbtn" id="bell" aria-label="Notifications">${icon('bell')}<b class="badge-dot hide" id="bellcount"></b></button>
    <button class="iconbtn" id="me" aria-label="My account"><span class="avatar" style="background:#fff">${initials(S.me.name)}</span></button></header>
  <nav class="sidebar" aria-label="Main">${items.map((n) => navLink(n))}</nav>
  <main class="main" id="main"><div class="page" id="view" tabindex="-1"></div></main>
  <nav class="bottomnav" aria-label="Main">${bottom.map((n) => html`<a href="#/${n.id}" data-nav="${n.id}">${icon(n.icon)}<span>${n.label.replace('Daily report', 'Daily')}</span>${n.badge ? html`<b class="badge-dot hide" data-badge="${n.badge}"></b>` : ''}</a>`)}<a href="#" id="morebtn">${icon('more')}<span>More</span></a></nav>`);
  $('#bell').onclick = toggleNotifications;
  $('#me').onclick = accountMenu;
  $('#morebtn').onclick = (e) => { e.preventDefault(); moreSheet(); };
  updateBadges({ unread: S.boot.unread, pendingApprovals: S.boot.pendingApprovals });
  document.addEventListener('click', unlockAudio, { once: true });
}

function moreSheet() {
  const m = modal({ title: 'Menu', wide: false, body: html`<div class="list">${navItems().map((n) => html`<a class="item" href="#/${n.id}" data-close style="align-items:center">${icon(n.icon)}<span class="title" style="margin-left:.5rem">${n.label}</span></a>`)}<a class="item" href="#/profile" data-close>${icon('user')}<span class="title" style="margin-left:.5rem">My profile & alerts</span></a></div>` });
  void m;
}
function accountMenu() {
  const m = modal({ title: S.me.name, body: html`<p class="muted small" style="margin-top:0">${S.me.designation || ''} ${S.me.email ? '· ' + S.me.email : ''}</p>
    <div class="stack"><a class="btn" href="#/profile" data-close>${icon('user')} My profile and alerts</a><button class="btn" id="signout">${icon('logout')} Sign out</button></div>` });
  $('#signout', m.el).onclick = async () => { await api.post('/auth/logout'); stopPolling(); m.close(); showLogin(); };
}

// ---------------------------------------------------------------- routing
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, ''); const [path, q] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { id: parts[0] || '', params: parts.slice(1), query: new URLSearchParams(q || '') };
}
async function route() {
  if (!S.me) return;
  const r = parseHash(); current = r;
  const el = $('#view'); if (!el) return;
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === r.id));
  const name = VIEWS[r.id];
  if (name === undefined) { mount(el, html`<div class="card empty"><b>Page not found</b><a href="#/">Go to the home page</a></div>`); return; }
  // Check feature flags
  const features = S.boot.settings?.features || {};
  const disabled = { stories: 'stories', projects: 'projects', meetings: 'meetings', wfh: 'wfh', attendance: 'attendance' };
  if (disabled[r.id] && !features[disabled[r.id]]) {
    mount(el, html`<div class="card empty"><b>This feature is turned off</b><p class="muted">An administrator can turn it back on in Settings → Features.</p><a href="#/" class="btn">Go to home page</a></div>`); return;
  }
  mount(el, raw('<div class="spinner" role="status" aria-label="Loading"></div>'));
  try {
    const mod = await import(`./views/${name}.js`);
    const fresh = el.cloneNode(false); el.replaceWith(fresh); // drop old event listeners
    await mod.default(fresh, { params: r.params, query: r.query, refresh: route, go: (h) => { location.hash = h; } });
    document.title = `${NAV.find((n) => n.id === r.id)?.label || 'Insight'} · ${S.boot.settings.org.name}`;
    window.scrollTo(0, 0);
  } catch (e) {
    const v = $('#view'); mount(v, html`<div class="card"><h2>Could not load this page</h2><p>${e.message}</p><button class="btn" id="retry">Try again</button></div>`); $('#retry').onclick = route;
  }
}
window.addEventListener('hashchange', route);

/** Refresh nav visibility after bootstrap changes (e.g. feature flags). */
function refreshNav() {
  const features = S.boot.settings?.features || {};
  const hidden = [];
  if (!features.stories) hidden.push('stories');
  if (!features.projects) hidden.push('projects');
  if (!features.meetings) hidden.push('meetings');
  if (!features.wfh) hidden.push('wfh');
  if (!features.attendance) hidden.push('attendance');
  $$('[data-nav]').forEach((a) => {
    const show = !hidden.includes(a.dataset.nav);
    a.style.display = show ? '' : 'none';
  });
  // If current view is now disabled, go home
  if (current && hidden.includes(current.id)) location.hash = '#/';
}

/** Views call this after changes so the badges and lookups stay current. */
export async function refreshBoot() { S.boot = await api.get('/bootstrap'); S.me = S.boot.me; updateBadges({ unread: S.boot.unread, pendingApprovals: S.boot.pendingApprovals }); refreshNav(); }
window.addEventListener('insight:refresh-boot', () => refreshBoot().catch(() => {}));

// ---------------------------------------------------------------- notifications
function updateBadges(p) {
  const bc = $('#bellcount'); if (bc) { bc.textContent = p.unread > 99 ? '99+' : p.unread; bc.classList.toggle('hide', !p.unread); bc.classList.toggle('crit', !!p.critical); }
  $$('[data-badge="approvals"]').forEach((b) => { b.textContent = p.pendingApprovals; b.classList.toggle('hide', !p.pendingApprovals); });
  navigator.setAppBadge?.(p.unread || 0).catch?.(() => {});
}
async function toggleNotifications() {
  const old = $('.drop'); if (old) { old.remove(); return; }
  const box = document.createElement('div'); box.className = 'drop'; box.innerHTML = '<div class="spinner"></div>'; document.body.append(box);
  const close = (e) => { if (!box.contains(e.target) && !e.target.closest('#bell')) { box.remove(); document.removeEventListener('click', close, true); } };
  setTimeout(() => document.addEventListener('click', close, true), 0);
  try {
    const list = await api.get('/notifications');
    mount(box, html`<div class="row between" style="padding:.7rem 1rem;border-bottom:1px solid var(--border)"><b>Notifications</b><button class="btn sm" id="readall">Mark all read</button></div>
      ${list.length ? list.map((n) => html`<div class="notif ${n.read_at ? '' : 'unread'} ${n.critical ? 'critical' : ''}" data-id="${n.id}" data-link="${n.link || ''}"><div class="grow"><div class="t">${n.critical ? '🔔 ' : ''}${n.title}</div><div class="b">${n.body || ''}</div><div class="tiny muted">${new Date(n.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div></div>`) : html`<div class="empty"><b>No notifications yet</b></div>`}`);
    $('#readall', box).onclick = async () => { await api.post('/notifications/read', { all: true }); box.remove(); poll(); };
    on(box, 'click', '.notif', async (_e, n) => { await api.post('/notifications/read', { ids: [Number(n.dataset.id)] }); box.remove(); if (n.dataset.link) location.hash = n.dataset.link; else route(); poll(); });
  } catch (e) { box.textContent = e.message; }
}

// ---------------------------------------------------------------- polling + critical ringtone
function seenKey() { return `crit_seen_${S.me?.id}`; }
async function poll() {
  try {
    const since = Number(safeStore.get(seenKey()) || 0);
    const p = await api.get('/poll?since=' + since);
    updateBadges({ ...p, critical: p.critical.length > 0 });
    if (p.critical.length) {
      safeStore.set(seenKey(), String(Math.max(...p.critical.map((c) => c.id))));
      ring(); criticalBanner(p.critical[p.critical.length - 1], p.critical.length);
    }
  } catch { /* offline: try again later */ }
}
function criticalBanner(n, count) {
  $('.critical-alert')?.remove();
  const el = document.createElement('div'); el.className = 'critical-alert'; el.setAttribute('role', 'alert');
  el.innerHTML = `<b>🔔 Critical alert${count > 1 ? ` (+${count - 1} more)` : ''}</b><div>${esc(n.title)}</div><div class="small">${esc((n.body || '').split('\n')[0])}</div><div class="row"><button class="btn sm" data-open>Open</button><button class="btn sm" data-dismiss>Dismiss</button></div>`;
  document.body.append(el);
  $('[data-dismiss]', el).onclick = () => el.remove();
  $('[data-open]', el).onclick = async () => { await api.post('/notifications/read', { ids: [n.id] }).catch(() => {}); el.remove(); if (n.link) location.hash = n.link; poll(); };
  setTimeout(() => el.remove(), 60000);
}
function startPolling() { stopPolling(); poll(); poller = setInterval(poll, 30000); document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); }); }
function stopPolling() { clearInterval(poller); poller = null; }

export { route, current as currentRoute, enablePush, confirmBox, toast };
start();
