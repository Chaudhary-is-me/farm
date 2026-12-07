// Al Qasim Poultry Farm: service worker (overhaul P7, 2026-12-07).
// Upload next to index.html. It lets the app open with no internet at all.
//
// Rules:
// - The app page and its icons: NETWORK FIRST, always. Online, every open fetches the newest
//   index.html, so an update is never stuck behind an old copy. The copy kept here is used
//   only when the network fails, or gives nothing within 4 s (then the fresh copy still
//   arrives in the background and is used next time).
// - The pinned Firebase scripts (www.gstatic.com/firebasejs/<version>/): kept once, reused.
//   The version in the address never changes its contents.
// - Everything else (Firestore, sign-in, Google APIs): not touched; the app and the
//   Firebase SDK handle being offline themselves.
// - Notifications later (needs Blaze: Cloud Functions + Cloud Messaging): this is the one
//   worker for the site. Messaging can be given this registration
//   (getToken(messaging, { serviceWorkerRegistration })) and the push and notificationclick
//   handlers at the foot are already here to build on. No new worker, no re-registration.
'use strict';
const SHELL_CACHE = 'aqpf-shell-1';        // app page + icons (always refreshed from the network)
const LIB_CACHE = 'aqpf-lib-1';            // pinned Firebase scripts
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon-32.png'];
const NET_WAIT_MS = 4000;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL_CACHE);
    // One missing icon must not stop the worker from installing.
    await Promise.all(SHELL.map(u => fetch(u, { cache: 'no-store' }).then(r => r.ok ? c.put(u, r) : null).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL_CACHE, LIB_CACHE];
    for (const k of await caches.keys()) if (k.startsWith('aqpf-') && !keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isLib = url => url.origin === 'https://www.gstatic.com' && url.pathname.startsWith('/firebasejs/');

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (isLib(url)) { e.respondWith(libFirst(req)); return; }
  if (url.origin !== self.location.origin) return;
  // Only the app page and the files listed in SHELL; anything else on the site passes through.
  const scopePath = new URL(self.registration.scope).pathname;
  const rel = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : null;
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req, true)); return; }
  if (rel !== null && rel !== '' && SHELL.includes(rel)) e.respondWith(networkFirst(req, rel === 'index.html'));
});

async function networkFirst(req, isPage) {
  const c = await caches.open(SHELL_CACHE);
  const key = isPage ? 'index.html' : req;
  // The phone already knows it has no network: open the saved copy at once.
  if (self.navigator && self.navigator.onLine === false) {
    const saved = await c.match(key, { ignoreSearch: true });
    if (saved) return saved;
  }
  const net = fetch(req, { cache: 'no-store' }).then(r => {
    if (r && r.ok && r.type === 'basic') c.put(key, r.clone());
    return r;
  });
  // Whichever is first: the network, or 4 s of waiting with a saved copy to fall back on.
  const timer = new Promise(res => setTimeout(res, NET_WAIT_MS, 'slow'));
  try {
    const first = await Promise.race([net, timer]);
    if (first !== 'slow') return first;
    const saved = await c.match(key, { ignoreSearch: true });
    return saved || await net;
  } catch (err) {
    const saved = await c.match(key, { ignoreSearch: true });
    if (saved) return saved;
    throw err;
  }
}

async function libFirst(req) {
  const c = await caches.open(LIB_CACHE);
  const saved = await c.match(req);
  if (saved) return saved;
  const r = await fetch(req);
  if (r && r.ok) c.put(req, r.clone());
  return r;
}

// ── Notifications (ready for later; nothing sends any yet) ─────────
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  const n = d.notification || d;
  e.waitUntil(self.registration.showNotification(n.title || 'Al Qasim Poultry Farm', {
    body: n.body || '', icon: 'icon-192.png', badge: 'icon-192.png', data: { url: n.url || d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = open.find(w => w.url.startsWith(self.registration.scope));
    if (same) { await same.focus(); if (same.url !== target && 'navigate' in same) await same.navigate(target); return; }
    await self.clients.openWindow(target);
  })());
});
