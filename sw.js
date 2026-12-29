/**
 * sw.js — Jednostavan Service Worker za offline rad i PWA instalaciju
 * Strategija:
 *   - Lokalni app shell (./, index.html, shared/rules.js, manifest.json, icons/*):
 *     network-first sa fallback-om na keš (ažurira se odmah kad ima mreže, radi offline bez nje).
 *   - Spoljni CDN resursi (Tailwind CDN, Google Fonts):
 *     stale-while-revalidate radi očuvanja stila u offline modu posle prvog učitavanja.
 */
const CACHE_NAME = 'srpski-preferans-v3';
const APP_SHELL = [
  './',
  './index.html',
  './shared/rules.js',
  './preferans-shuffle.js',
  './assets/cards/k.webp',
  './assets/cards/q.webp',
  './assets/cards/j.webp',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (url.origin === self.location.origin) {
    // Same-origin: network-first with cache fallback
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  // Cross-origin (Tailwind CDN, Google Fonts): cache-first / stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
