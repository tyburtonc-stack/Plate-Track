// CACHE_NAME is stamped with a content hash by build.js, so every deploy installs a fresh cache.
const CACHE_NAME = 'platetrack-2553b85f3a';
const URLS_TO_CACHE = [
  '/Plate-Track/',
  '/Plate-Track/pt.css',
  '/Plate-Track/manifest.json',
  '/Plate-Track/assets/logo.png',
  '/Plate-Track/assets/touch-icon.png',
  '/Plate-Track/v2/',
  '/Plate-Track/v2/pt.css',
  '/Plate-Track/v2/manifest.json'
];

// The current app (/Plate-Track/) and the job-first v2 (/Plate-Track/v2/) are cached as separate pages.
function pageKey(url) {
  return new URL(url).pathname.indexOf('/Plate-Track/v2/') === 0 ? '/Plate-Track/v2/' : '/Plate-Track/';
}

self.addEventListener('install', event => {
  // Cache files one by one so a single missing file doesn't abort the install.
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache =>
      Promise.all(URLS_TO_CACHE.map(url => cache.add(url).catch(() => {})))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith('platetrack-') && k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // The website at /Plate-Track/site/ is not part of the app: leave it to the network, so its pages
  // are never stored as (and never replace) the app page used offline.
  if (new URL(req.url).pathname.indexOf('/Plate-Track/site/') === 0) return;
  if (req.mode === 'navigate') {
    // Network first for the app page so updates show up on the next open; cache when offline.
    const key = pageKey(req.url);
    event.respondWith(
      fetch(req).then(res => {
        // Never keep an error page as the offline copy of the app.
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(key, copy));
        }
        return res;
      }).catch(() => caches.match(key))
    );
    return;
  }
  event.respondWith(caches.match(req).then(cached => cached || fetch(req)));
});
