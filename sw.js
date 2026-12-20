// AtticSafe CRM — lets the app open fast and with a weak signal. Data always comes live from Google.
const CACHE = 'atticsafe-crm-v2.4.0';
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest',
  'icons/crm-192.png', 'icons/crm-apple-touch.png', 'brand/logo.png',
  'inspect.html', 'manifest-inspect.webmanifest', 'icons/inspect-192.png',
  'fonts/montserrat-latin-600-normal.woff2', 'fonts/montserrat-latin-700-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first (so updates show up), saved copy after 4 s or when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (new URL(req.url).pathname.endsWith('version.json')) return; // always live
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // no-cache: always ask GitHub whether the file changed (it answers quickly when it didn't)
    const fromNet = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, 4000, null));
    try {
      const res = await Promise.race([fromNet, timeout]);
      if (res) return res;
    } catch (err) { /* offline */ }
    const cached = await cache.match(req, { ignoreSearch: true }) ||
      (req.mode === 'navigate' ? await cache.match('index.html') : null);
    if (cached) return cached;
    return fromNet;
  })());
});
