/* Service worker do Fallou Chat Voice — notificações push.
 * Segurança: o toque na notificação só abre caminho interno do app
 * ('/' ou '/?sala=ABC123'). URL externa vinda no payload é ignorada —
 * push nunca vira link de phishing. */

function safeInternalUrl(raw) {
  if (typeof raw !== 'string') return '/';
  if (raw === '/') return '/';
  const m = raw.match(/^\/?\?sala=([A-Za-z0-9]{6})$/);
  return m ? `/?sala=${m[1].toUpperCase()}` : '/';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = String(data.title || 'Fallou Chat Voice').slice(0, 80);
  const options = {
    body: String(data.body || '').slice(0, 200),
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: String(data.tag || 'fallou').slice(0, 40),
    data: { url: safeInternalUrl(data.url) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeInternalUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      })
      .catch(() => self.clients.openWindow(url)),
  );
});
