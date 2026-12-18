const prefix = 'ssrs-enok-' + self.registration.scope + '-';
const version = prefix + '6';
const shell = [
  './', 'app.js?v=enok-6', 'places.js?v=enok-6', 'styles.css?v=enok-6',
  'comments-config.js?v=shared-login-2', 'manifest.webmanifest?v=enok-2',
  'assets/maplibre/maplibre-gl.css', 'assets/ssrs-svavare.jpeg',
  'assets/arrow-up-right.svg', 'assets/comment.svg', 'assets/share.svg', 'assets/sun.svg', 'assets/icon-32.png',
  'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/icon-maskable-512.png'
].map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await cache.addAll(shell.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== version) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// Only the public shell has a fallback. API responses and live map data never enter this cache.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization')) return;
  const url = new URL(request.url);
  const home = request.mode === 'navigate' && [shell[0], shell[0] + 'index.html'].includes(url.origin + url.pathname);
  if (!home && !shell.includes(request.url)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.status < 500) return response;
    } catch { /* The browser may have lost connectivity. */ }
    const cache = await caches.open(version);
    return await cache.match(home ? shell[0] : request.url) || Response.error();
  })());
});

self.addEventListener('push', event => {
  if (!event.data) return;
  const data = event.data.json();
  const { title, body } = data.notification || data;
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: 'assets/icon-192.png',
    badge: 'assets/icon-192.png',
    data: { url: self.registration.scope }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(self.registration.scope));
    if (existing) return existing.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
