/* Hemma service worker: caches the same-origin app shell and hashed assets only.
   Cross-origin requests (SL, Open-Meteo, Spotify) and anything with credentials are never touched. */
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'hemma-' + VERSION;
const SCOPE = new URL(self.registration.scope).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([SCOPE, SCOPE + 'manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hemma-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  if (url.search.includes('code=') || url.search.includes('state=')) return; // OAuth callback: never cache

  if (req.mode === 'navigate') {
    // Network first so updates land; fall back to the cached shell when offline.
    e.respondWith(
      fetch(req, { cache: 'no-cache' }) // always revalidate HTML so it never points at assets from an old deploy
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(SCOPE, copy)); return res; })
        .catch(() => caches.match(SCOPE)),
    );
    return;
  }
  if (url.pathname.startsWith(SCOPE + 'assets/') || url.pathname.startsWith(SCOPE + 'icons/')) {
    // Hashed, immutable assets: cache first.
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});
