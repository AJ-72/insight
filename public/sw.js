// Service worker: keeps the app installable, shows push alerts (critical ones stay on screen until tapped).
const CACHE = 'insight-shell-v1';
const SHELL = ['/', '/css/app.css', '/js/main.js', '/js/ui.js', '/js/api.js', '/js/alerts.js', '/icons/icon.svg'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });

// Network first for the app files (so updates arrive), cache only as an offline fallback. API calls are never cached.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {}); return r; }).catch(() => caches.match(e.request).then((m) => m || caches.match('/'))));
});

self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: 'Insight', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.critical ? '🔔 ' + d.title : d.title, {
    body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: d.critical ? 'critical' : undefined,
    requireInteraction: !!d.critical, vibrate: d.critical ? [400, 150, 400, 150, 400, 150, 400] : [120], data: { link: d.link || '#/' }, renotify: !!d.critical,
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const link = e.notification.data?.link || '#/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) { c.navigate?.('/' + link); return c.focus(); }
    return self.clients.openWindow('/' + link);
  }));
});
