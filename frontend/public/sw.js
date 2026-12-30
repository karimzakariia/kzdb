// Z Coaching Offline-First Service Worker
const CACHE_NAME = 'z-coaching-static-v2';
// Must keep the prefix the app clears on logout (API_CACHE_PREFIX in clientSession.js).
const API_CACHE_NAME = 'z-coaching-api-v2';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json'
];

// Personal or live answers that are never stored on the device.
const NEVER_CACHED_API = /^\/api\/v1\/(auth|profile|notifications|public|admin|checkin\/schedule)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key !== API_CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

// API reads: the network answer always wins; the stored copy is only for offline.
async function apiNetworkFirst(request) {
  const cache = await caches.open(API_CACHE_NAME);
  try {
    const res = await fetch(request);
    if (res && res.status === 200) await cache.put(request, res.clone());
    // A refusal (expired, frozen, signed out) drops the older copy too.
    else if (res && (res.status === 401 || res.status === 403)) await cache.delete(request);
    return res;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const { pathname } = new URL(event.request.url);
  if (pathname.startsWith('/api/')) {
    if (NEVER_CACHED_API.test(pathname)) return;
    event.respondWith(apiNetworkFirst(event.request));
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request).then((networkRes) => {
        if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
          const resClone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, resClone));
        }
        return networkRes;
      }).catch(() => cached);

      // Pages are read from the network first so a new release is picked up.
      if (event.request.mode === 'navigate') return fetchPromise.then((res) => res || cached);
      return cached || fetchPromise;
    })
  );
});

// P2-C7: real web-push handling (appended to the existing offline worker;
// the offline install/activate/fetch behavior above is untouched).
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'إشعار من الكوتش';
  const options = {
    body: data.body || '',
    data: { url: (data.payload && data.payload.url) || '/client/today' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/client/today';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })
  );
});
