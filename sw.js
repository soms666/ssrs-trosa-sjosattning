const prefix = 'ssrs-enok-' + self.registration.scope + '-';
const version = prefix + '11';
const shell = [
  './', 'app.js?v=enok-11', 'places.js?v=enok-8', 'styles.css?v=enok-10',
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

function notificationUrl(navigate) {
  const destination = new URL(self.registration.scope);
  if (typeof navigate !== 'string') return destination.href;
  try {
    const source = new URL(navigate, destination);
    const target = new URLSearchParams(source.hash.slice(1));
    const id = target.get('plats');
    const view = target.get('vy');
    const route = new URLSearchParams();
    const announcement = target.get('meddelande');
    if (announcement && /^[a-f0-9-]{36}$/.test(announcement)) {
      route.set('meddelande', announcement);
    } else if (id && /^[A-Za-z0-9_-]{1,128}$/.test(id)) {
      route.set('plats', id);
      if (view === 'info' || view === 'kommentarer') route.set('vy', view);
    } else if (view === 'platser') route.set('vy', view);
    if (route.size) {
      destination.hash = route.toString();
      const marker = source.searchParams.get('notis');
      if (marker && /^[a-f0-9-]{36}$/.test(marker)) destination.searchParams.set('notis', marker);
    }
  } catch { /* Older or malformed payloads can open the app home. */ }
  return destination.href;
}

self.addEventListener('push', event => {
  if (!event.data) return;
  const data = event.data.json();
  const { title, body, navigate } = data.notification || data;
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: 'assets/icon-192.png',
    badge: 'assets/icon-192.png',
    data: { url: notificationUrl(navigate) }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = notificationUrl(event.notification.data?.url);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(self.registration.scope));
    if (existing) {
      if (target === self.registration.scope) return existing.focus();
      try {
        const client = await existing.navigate(target);
        if (client) return client.focus();
      } catch { /* Open a new app window if this client cannot navigate. */ }
    }
    return self.clients.openWindow(target);
  })());
});
