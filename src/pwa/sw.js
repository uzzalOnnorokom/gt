// The service worker of the installable desktop app (PWA). The build (pwaWorker in vite.config.ts) fills in
// VERSION and PRECACHE, the app's own files, and serves this as /sw.js. With it the app opens without a network:
// pages fall back to the cached app, built files and the OCR data come from the cache, and the API is never cached
// (the local database in src/local holds the bank and results; pictures are kept once seen).

const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const APP = `examghor-app-${VERSION}`;
// Kept across versions: the OCR data (23 MB, same between builds), pictures and fonts.
const LASTING = 'examghor-lasting-1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('examghor-app-') && k !== APP).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const fromCache = async (name, request) => {
  const cache = await caches.open(name);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const same = url.origin === self.location.origin;
  // Signing in, the API and the change feed always go to the network; pictures are the one exception.
  if (same && url.pathname.startsWith('/api/media/')) {
    event.respondWith(fromCache(LASTING, request));
    return;
  }
  if (same && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/'))) return;
  if (/^https:\/\/fonts\.(googleapis|gstatic)\.com$/.test(url.origin)) {
    event.respondWith(fromCache(LASTING, request));
    return;
  }
  if (!same) return;
  // A page: the network first, so an update shows at once; offline, the cached app.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html', { cacheName: APP })));
    return;
  }
  if (url.pathname.startsWith('/ocr/')) {
    event.respondWith(fromCache(LASTING, request));
    return;
  }
  // Built files have the content's hash in their name, so a cached one never goes stale.
  event.respondWith(caches.match(request).then((hit) => hit ?? fromCache(APP, request)));
});
