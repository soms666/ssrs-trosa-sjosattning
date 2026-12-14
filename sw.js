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
