/* Service worker: the app opens without a connection, and site forms can be filled in offline.
 *  - App files (HTML, scripts, styles) listed in /precache.json are cached at install, so every page opens offline.
 *  - Page loads: network first, the cached app when offline.
 *  - Lists used by forms (/api/auth/me, …/lookups/…): network first, the last copy when offline. Cleared at sign-out.
 *  - Every other API call goes to the network only; nothing is saved offline except by the app's own outbox.
 */
const SHELL = 'shell-';
const RUNTIME = 'runtime-v1';
const API = 'api-v1';

async function hasAppHtml() {
  try {
    const res = await fetch('/app.html', { method: 'HEAD', cache: 'no-store' });
    return res.ok && (res.headers.get('content-type') || '').includes('html');
  } catch {
    return false;
  }
}

async function precacheList() {
  const res = await fetch('/precache.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('precache.json missing');
  return res.json();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const { id, files } = await precacheList();
      const cache = await caches.open(SHELL + id);
      // app.html is the signed-in app ("/" may be the public home page); older builds only have "/".
      await cache.addAll([...(await hasAppHtml() ? ['/app.html'] : ['/']), ...files]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      let current = null;
      try {
        current = SHELL + (await precacheList()).id;
      } catch {
        /* offline while activating: keep every cache */
      }
      if (current) for (const k of await caches.keys()) if (k.startsWith(SHELL) && k !== current) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'clear-api') event.waitUntil(caches.delete(API));
});

const isFormList = (p) => p === '/api/auth/me' || /^\/api\/(projects\/[^/]+\/)?lookups\//.test(p);

async function networkFirst(request, cacheName, fallback) {
  try {
    const res = await fetch(request);
    if (res.ok) (await caches.open(cacheName)).put(request, res.clone());
    return res;
  } catch (err) {
    const hit = (await caches.match(request)) || (fallback && (await caches.match(fallback)));
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    if (url.pathname.startsWith('/api/')) return;
    event.respondWith(networkFirst(req, RUNTIME, '/app.html').catch(() => caches.match('/')));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    if (isFormList(url.pathname)) event.respondWith(networkFirst(req, API));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    // Hashed file names never change: cache first.
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then(async (res) => {
            if (res.ok) (await caches.open(RUNTIME)).put(req, res.clone());
            return res;
          }),
      ),
    );
    return;
  }
  // Images, icons and other public files: the cached copy at once, refreshed in the background.
  event.respondWith(
    caches.match(req).then((hit) => {
      const fresh = fetch(req)
        .then(async (res) => {
          if (res.ok) (await caches.open(RUNTIME)).put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || fresh;
    }),
  );
});
