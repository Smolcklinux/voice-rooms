/* Service worker do Fallou Chat Voice — notificações push.
 * Segurança: o toque/botão da notificação só abre caminho interno
 * do app ('/', '/?sala=ABC123', '/?conversa=UID', '/?perfil=UID',
 * '/?carteira=1').
 * URL externa vinda no payload é ignorada — push nunca vira link
 * de phishing. Espelho de safeInternalUrl (src/lib/pushBridge.ts);
 * este arquivo não importa módulos, então a regra vive nos dois
 * lugares e o teste de contrato confere os dois.
 *
 * Payload híbrido: { title, body, type/tipo, pet, url, tag,
 * actions: [{action:'entrar'|'responder', title, url}] }.
 * Corpo é genérico do servidor — texto de DM nunca chega aqui.
 * Pet viaja no payload (APK usa pet+som); no web o ícone é
 * /favicon.svg até existir arte de constelação no repo.
 *
 * Atualização para todos (Gabriel, 2026-12-14): este worker NÃO
 * guarda cache de página/arquivos (sem handler de fetch, a rede
 * sempre entrega a versão publicada) e se substitui sozinho assim
 * que uma versão nova dele é publicada — skipWaiting + claim, sem
 * esperar fechar todas as abas. Quem avisa/recarrega o app é o
 * vigia de versão (src/components/AppUpdateWatcher.tsx). */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

var PETS = ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado'];

function safeInternalUrl(raw) {
  if (typeof raw !== 'string') return '/';
  if (raw === '/') return '/';
  var m = raw.match(/^\/?\?sala=([A-Za-z0-9]{6})$/);
  if (m) return '/?sala=' + m[1].toUpperCase();
  m = raw.match(/^\/?\?(?:conversa|dm)=([1-9]\d{0,11})$/);
  if (m) return '/?conversa=' + m[1];
  m = raw.match(/^\/?\?perfil=([1-9]\d{0,11})$/);
  if (m) return '/?perfil=' + m[1];
  if (/^\/?\?carteira=1$/.test(raw)) return '/?carteira=1';
  return '/';
}

function safeActions(raw) {
  if (!Array.isArray(raw)) return { buttons: [], urls: {} };
  var buttons = [];
  var urls = {};
  for (var i = 0; i < raw.length && buttons.length < 2; i++) {
    var a = raw[i];
    if (!a || (a.action !== 'entrar' && a.action !== 'responder')) continue;
    if (urls[a.action]) continue;
    urls[a.action] = safeInternalUrl(a.url);
    buttons.push({
      action: a.action,
      title: String(a.title || (a.action === 'responder' ? 'Responder' : 'Entrar')).slice(0, 24),
    });
  }
  return { buttons: buttons, urls: urls };
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = String(data.title || 'Fallou Chat Voice').slice(0, 80);
  const pet = PETS.indexOf(data.pet) >= 0 ? data.pet : null;
  const actions = safeActions(data.actions);
  const options = {
    body: String(data.body || '').slice(0, 200),
    // Pet viaja no payload (APK usa pet+som próprios); no web não há
    // asset de constelação no repo — ícone real existente, sem 404.
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: String(data.tag || 'fallou').slice(0, 60),
    actions: actions.buttons,
    data: {
      url: safeInternalUrl(data.url),
      actionUrls: actions.urls,
      type: typeof data.type === 'string' ? data.type : null,
      pet: pet,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const actionUrl =
    event.action && data.actionUrls ? data.actionUrls[event.action] : null;
  const url = safeInternalUrl(actionUrl || data.url);
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ('focus' in client) {
            // App já aberto: navega para a conversa/sala do push e
            // foca — antes só focava e a pessoa caía onde estava.
            if ('navigate' in client) {
              return client
                .navigate(url)
                .then((navigated) => (navigated || client).focus())
                .catch(() => client.focus());
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      })
      .catch(() => self.clients.openWindow(url)),
  );
});
