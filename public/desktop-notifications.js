self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = new URL(data.url || '/', self.location.origin);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const current = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (current) {
        await current.focus();
        current.postMessage({
          type: 'workspace:notification-click',
          id: data.id,
          url: `${url.pathname}${url.search}${url.hash}`,
        });
        return;
      }
      if (data.id) url.searchParams.set('notificationId', data.id);
      await self.clients.openWindow(url.href);
    })(),
  );
});
