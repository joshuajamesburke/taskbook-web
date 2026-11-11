/* ---------------------------------------------------------------
   sw.js — the service worker. Two jobs:

   1. Offline. Taskbook has no build step, so there is no list of
      files to precache. Every same-origin GET goes to the network
      first and is kept; when the network is gone the kept copy
      answers. The page also sends the list of what it actually
      loaded ("warm"), so the first visit fills the cache instead of
      the second. Network first, because a cached module graph mixed
      from two deploys is worse than a slow load.
   2. Reminders. A push from the Worker carries one reminder, which
      is shown here, so it arrives with Taskbook closed. A click
      opens the app on that task.

   /api/* is never touched: those answers are per user and per moment.
   --------------------------------------------------------------- */
const CACHE = 'taskbook-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const ours = (url) => url.origin === self.location.origin && !url.pathname.startsWith('/api/');
// A redirect or an error must not replace a good copy; a navigation's redirect comes back opaque and is passed on as is.
const keepable = (res) => res.ok && res.type === 'basic' && !res.redirected;

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !ours(new URL(req.url))) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (keepable(res)) cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      // /app?signin and /app?task=… are the same page as /app
      const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      throw err;
    }
  })());
});

self.addEventListener('message', (e) => {
  if (e.data?.type !== 'warm' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const u of e.data.urls.slice(0, 300)) {
      try {
        const url = new URL(u, self.location.origin);
        if (!ours(url) || await cache.match(url.href)) continue;
        const res = await fetch(url.href);
        if (keepable(res)) await cache.put(url.href, res);
      } catch { /* offline or gone: the next load tries again */ }
    }
  })());
});

/* ---------------- reminders ---------------- */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* a push with nothing readable still has to show something */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Taskbook', {
    body: d.body || 'Something is due. Open Taskbook to see it.',
    tag: d.tag || 'taskbook',
    icon: '/logo/icon-192.png',
    data: { task: d.task || null },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const task = e.notification.data?.task || null;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = all.find((c) => new URL(c.url).pathname === '/app');
    if (app) {
      try { await app.focus(); } catch { /* the browser decides whether focus is allowed */ }
      app.postMessage({ type: 'remind-open', task });
      return;
    }
    await self.clients.openWindow('/app' + (task ? '?task=' + encodeURIComponent(task) : ''));
  })());
});
