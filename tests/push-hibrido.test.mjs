// Push híbrido Fallou (web + UnifiedPush): contrato puro, service
// worker simulado e travas estáticas cliente/servidor/SQL proposta.
// Sem banco, sem rede, sem publicar nada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const bridge = await import('../src/lib/pushBridge.ts');
const {
  safeInternalUrl,
  parseConversaUid,
  buildPushPayload,
  normalizeRegistration,
  isDeliverablePushEndpoint,
  isFcmPushEndpoint,
  inviteRoomUrl,
  validPetId,
} = bridge;

/* ---------- URL interna: só caminhos do app ---------- */
assert.equal(safeInternalUrl('/'), '/');
assert.equal(safeInternalUrl('/?sala=abc123'), '/?sala=ABC123');
assert.equal(safeInternalUrl('/?conversa=100000'), '/?conversa=100000');
assert.equal(safeInternalUrl('/?dm=1'), '/?conversa=1', 'legado dm vira conversa');
assert.equal(safeInternalUrl('/?perfil=100000'), '/?perfil=100000');
for (const evil of [
  'https://evil.example/?conversa=1',
  '//evil.example',
  'javascript:alert(1)',
  '/?conversa=1&next=https://evil.example',
  '/?conversa=0',
  '/?conversa=-1',
  '/?conversa=abc',
  '/?sala=../../etc',
  '',
  null,
  42,
]) {
  assert.equal(safeInternalUrl(evil), '/', `recusa ${String(evil)}`);
}
assert.equal(parseConversaUid('?conversa=100000'), '100000');
assert.equal(parseConversaUid('?dm=1'), '1');
assert.equal(parseConversaUid('?conversa=0'), null);
assert.equal(parseConversaUid('?sala=ABC123'), null);

/* ---------- payload: tipo/pet/url/tag, botão, sem texto de DM ---------- */
const dm = buildPushPayload({
  type: 'message',
  pet: 'misterioso',
  title: 'Lago',
  body: 'Te mandou uma mensagem.',
  url: '/?conversa=100000',
  tag: 'fallou-message-100000',
});
assert.equal(dm.type, 'message');
assert.equal(dm.tipo, 'message');
assert.equal(dm.pet, 'misterioso');
assert.equal(dm.url, '/?conversa=100000');
assert.equal(dm.tag, 'fallou-message-100000');
assert.deepEqual(dm.actions, [
  { action: 'responder', title: 'Responder', url: '/?conversa=100000' },
]);
assert.ok(!('text' in dm) && !('preview' in dm), 'sem texto/prévia de DM no payload');

const invite = buildPushPayload({
  type: 'invite',
  pet: 'pet-inventado',
  title: 'Convite para sala',
  body: 'Alguém te convidou para uma sala.',
  url: 'https://evil.example',
  tag: 'fallou-invite-1',
});
assert.equal(invite.pet, null, 'pet fora dos 6 oficiais vira null');
assert.equal(invite.url, '/', 'url externa neutralizada');
assert.deepEqual(invite.actions, [{ action: 'entrar', title: 'Entrar', url: '/' }]);
assert.equal(validPetId('astuto'), 'astuto');
assert.equal(validPetId('Astuto'), null);

/* ---------- registro UnifiedPush: normalize SÓ FCM (fiscal 3) ---------- */
const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
const fcm = 'https://fcm.googleapis.com/fcm/send/abc123';
assert.deepEqual(
  normalizeRegistration({ endpoint: fcm, ...keys }),
  { endpoint: fcm, ...keys, channel: 'unifiedpush' },
  'FCM embutido normaliza',
);
assert.equal(
  normalizeRegistration(fcm, keys.p256dh, keys.auth).channel,
  'unifiedpush',
  'posicional do nativo aceito (FCM)',
);
assert.equal(
  normalizeRegistration({ endpoint: 'https://fcm.googleapis.com:443/fcm/send/abc', ...keys }).channel,
  'unifiedpush',
  'porta 443 explícita aceita',
);
for (const bad of [
  { endpoint: 'https://ntfy.sh/fallou-abc', ...keys },
  { endpoint: 'https://push.example.com/up/1', ...keys },
  { endpoint: 'https://updates.push.services.mozilla.com/x', ...keys },
  { endpoint: 'http://fcm.googleapis.com/x', ...keys },
  { endpoint: 'https://localhost/x', ...keys },
  { endpoint: 'https://192.168.0.10/x', ...keys },
  { endpoint: 'https://user:pass@fcm.googleapis.com/x', ...keys },
  { endpoint: 'https://fcm.googleapis.com:8443/x', ...keys },
  { endpoint: fcm, p256dh: 'curta', auth: keys.auth },
  { endpoint: fcm, p256dh: keys.p256dh, auth: 'x' },
  null,
  fcm,
]) {
  assert.equal(normalizeRegistration(bad), null, `normalize recusa ${JSON.stringify(bad)}`);
}
assert.equal(isFcmPushEndpoint(fcm), true);
assert.equal(isFcmPushEndpoint('https://ntfy.sh/x'), false);

/* ---------- entrega: web allowlist, unifiedpush só FCM (lote 1) ---------- */
assert.equal(isDeliverablePushEndpoint('https://fcm.googleapis.com/fcm/send/abc', 'web'), true);
assert.equal(isDeliverablePushEndpoint('https://ntfy.sh/abc', 'web'), false);
assert.equal(isDeliverablePushEndpoint('https://ntfy.sh/abc', 'unifiedpush'), false, 'distribuidor externo fora do lote 1 (anti-SSRF)');
assert.equal(isDeliverablePushEndpoint('https://fcm.googleapis.com/fcm/send/abc', 'unifiedpush'), true, 'FCM embutido entrega');
assert.equal(isDeliverablePushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc', 'unifiedpush'), false, 'credencial na URL recusa');
assert.equal(isDeliverablePushEndpoint('https://127.0.0.1/abc', 'unifiedpush'), false);
assert.equal(isDeliverablePushEndpoint('https://fcm.googleapis.com/fcm/send/abc', undefined), true, 'legado sem canal = web');
/* entrega web apertada (fiscal 3): sem credencial, sem porta arbitrária */
assert.equal(isDeliverablePushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc', 'web'), false, 'web com credencial recusa');
assert.equal(isDeliverablePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc', 'web'), false, 'web porta arbitrária recusa');
assert.equal(isDeliverablePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc', 'unifiedpush'), false, 'unifiedpush porta arbitrária recusa');
assert.equal(isDeliverablePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc', 'web'), true, 'Mozilla web entrega');
assert.equal(isDeliverablePushEndpoint('https://user:pass@updates.push.services.mozilla.com/x', 'web'), false);

/* ---------- convite: código só sala pública sem senha (fiscal 5) ---------- */
assert.equal(inviteRoomUrl({ is_public: true, has_password: false }, 'abc123'), '/?sala=ABC123');
assert.equal(inviteRoomUrl({ is_public: true, has_password: null }, 'ABC123'), '/?sala=ABC123');
assert.equal(inviteRoomUrl({ is_public: false, has_password: false }, 'ABC123'), '/', 'sala privada sem código');
assert.equal(inviteRoomUrl({ is_public: true, has_password: true }, 'ABC123'), '/', 'sala com senha sem código');
assert.equal(inviteRoomUrl({ is_public: false, has_password: true }, 'ABC123'), '/');
assert.equal(inviteRoomUrl(null, 'ABC123'), '/', 'sala desconhecida sem código');
assert.equal(inviteRoomUrl({ is_public: true, has_password: false }, 'x'), '/');

/* ---------- service worker simulado ---------- */
function loadSw(clients) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    skipWaiting: () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => clients,
      openWindow: async (url) => { opened.push(url); },
    },
    registration: {
      showNotification: async (title, options) => { shown.push({ title, options }); },
    },
  };
  vm.runInNewContext(read('public/sw.js'), { self, console });
  return { handlers, shown, opened };
}
const pushEvent = (data) => {
  let waited;
  return {
    data: { json: () => data },
    waitUntil: (p) => { waited = p; },
    done: () => waited,
  };
};

{
  const { handlers, shown } = loadSw([]);
  const ev = pushEvent({
    title: 'Lago', body: 'Te mandou uma mensagem.', type: 'message',
    pet: 'energetico', url: '/?conversa=100000', tag: 'fallou-message-100000',
    actions: [{ action: 'responder', title: 'Responder', url: '/?conversa=100000' },
              { action: 'hack', title: 'X', url: 'https://evil.example' }],
  });
  handlers.push(ev);
  await ev.done();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].options.icon, '/favicon.svg', 'sem asset de constelação no repo: ícone real, pet vai no payload p/ APK');
  assert.equal(JSON.stringify(shown[0].options.actions), JSON.stringify([{ action: 'responder', title: 'Responder' }]));
  assert.equal(shown[0].options.data.url, '/?conversa=100000');
  assert.equal(shown[0].options.data.actionUrls.responder, '/?conversa=100000');
}
{
  // Clique em Responder com app aberto: navega e foca.
  const calls = [];
  const client = {
    focus: async () => { calls.push('focus'); return client; },
    navigate: async (url) => { calls.push(`navigate:${url}`); return client; },
  };
  const { handlers, opened } = loadSw([client]);
  let waited;
  handlers.notificationclick({
    action: 'responder',
    notification: {
      close: () => {},
      data: { url: '/', actionUrls: { responder: '/?conversa=100000' } },
    },
    waitUntil: (p) => { waited = p; },
  });
  await waited;
  assert.deepEqual(calls, ['navigate:/?conversa=100000', 'focus']);
  assert.deepEqual(opened, []);
}
{
  // Sem app aberto e URL externa no payload: abre só o início.
  const { handlers, opened } = loadSw([]);
  let waited;
  handlers.notificationclick({
    action: '',
    notification: { close: () => {}, data: { url: 'https://evil.example' } },
    waitUntil: (p) => { waited = p; },
  });
  await waited;
  assert.deepEqual(opened, ['/']);
}

/* ---------- contratos estáticos cliente/servidor ---------- */
const push = read('src/lib/push.ts');
assert.match(push, /installFallouPushBridge/);
assert.match(push, /FallouPush\??: FallouPushBridge/, 'window.FallouPush tipado');
assert.match(push, /enable: enablePushBridge/);
assert.match(push, /disable: disablePushBridge/);
assert.match(push, /registration: registrationPush/);
assert.match(push, /typesWithChannel\(loadNotifPrefs\(\), reg\.channel\)/,
  'registration salva com channel');
assert.match(push, /unifiedpush-rejected-fallback-web/, 'fallback web explícito');
/* fiscal 4: permissão só no gesto + ativando/rollback */
assert.match(push, /opts\?\.allowWebFallback/, 'fallback web exige opt explícita');
assert.match(push, /flushPendingPushRegistration\(target, true, \{\s*allowWebFallback: true/, 'só enablePushBridge (gesto) autoriza fallback');
assert.doesNotMatch(push, /flushPendingPushRegistration\(profile/, 'flush de login não mora em push.ts');
assert.match(push, /startPushActivating\(\)/, 'estado ativando com prazo');
assert.match(push, /rollbackExpiredActivating/, 'rollback do ativando vencido');
assert.match(push, /'activating'/, 'status ativando distinto');
/* fiscal 2: disablePush guardado + finally + honesto */
assert.match(push, /'serviceWorker' in navigator/, 'SW guardado no disable');
assert.match(push, /server-delete-failed/, 'disable honesto quando servidor não confirma');
assert.match(push, /finally \{\s*store\.remove\(KEYS\.pushSub\)/, 'espelho local sai em finally');
assert.match(push, /nativePush\(\)\?\.unregister/, 'unregister nativo no disablePush (cobre exclusão de conta)');
assert.match(push, /no-session-pending/, 'sem login fica pendente, não salva');
assert.match(push, /accessToken,\s*\n\s*type: serverType/, 'notifyUser no contrato do servidor');
assert.match(push, /'room-entry'/, 'entrou na sala vira room-entry');
assert.doesNotMatch(push, /body: JSON\.stringify\(\{ targetUid, tag/, 'contrato antigo quebrado fora');

const api = read('api/push.ts');
assert.match(api, /buildPushPayload\(/);
assert.match(api, /url = `\/\?conversa=\$\{actor\.uid\}`/);
assert.doesNotMatch(api, /\?dm=/, 'servidor não emite mais ?dm= sem tratador');
assert.match(api, /text = 'Te mandou uma mensagem\.'/, 'corpo de DM genérico');
assert.doesNotMatch(api, /direct_messages'\)\.select\('id,/, 'servidor nem lê texto da DM');
assert.match(api, /isDeliverablePushEndpoint\(sub\.endpoint, channel\)/);
assert.match(api, /select\('endpoint,p256dh,auth,types,channel'\)/, 'tenta coluna channel');
assert.match(api, /fallou-\$\{type\}-\$\{type === 'room-entry'/, 'tag por pessoa');

const db = read('src/lib/db.ts');
assert.match(db, /p_channel: channel/, 'tenta schema com canal');
assert.match(db, /rpcSignatureMissing\(withChannel\.error\)/, 'sem p_channel cai para RPC atual');
assert.match(db, /\): Promise<boolean> \{/, 'save devolve sucesso/falha de verdade');

const app = read('src/App.tsx');
assert.match(app, /installFallouPushBridge\(\)/);
assert.match(app, /parseConversaUid\(window\.location\.search\)/, 'tratador ?conversa=');
assert.match(app, /setPendingDmUid\(target\)/);
assert.match(app, /flushPendingPushRegistration\(profile\.uid\)/);

const panel = read('src/components/NotificationsPanel.tsx');
assert.match(panel, /enablePushBridge\(me\.uid\)/);
assert.match(panel, /disablePushBridge\(me\.uid\)/);
assert.match(panel, /result\.ok[\s\S]*servidor não confirmou/, 'painel honesto ao desligar');
assert.match(panel, /activating:/, 'painel mostra estado ativando');

const sql = read('supabase/migrations/104_push_unifiedpush.sql');
assert.match(sql, /NÃO APLICADA/);
assert.match(sql, /channel in \('web', 'unifiedpush'\)/);
assert.match(sql, /p_channel text default 'web'/);
assert.match(sql, /v_channel = 'unifiedpush'[\s\S]*fcm..googleapis..com/, 'SQL 104: unifiedpush só FCM (allowlist, anti-SSRF)');
/* fiscal 1: A->B mesmo endpoint — ao salvar apaga outros UIDs, ANTES do insert */
const delAt = sql.indexOf('delete from public.push_subscriptions');
const insAt = sql.indexOf('insert into public.push_subscriptions');
assert.ok(delAt > 0 && insAt > delAt, 'delete de outros UIDs antes do insert');
assert.match(sql, /where endpoint = p_endpoint\s+and uid <> p_uid/, 'mesmo endpoint, outro UID: apaga');
const rollback = read('supabase/migrations/104_push_unifiedpush_rollback.sql');
assert.match(rollback, /where endpoint = p_endpoint\s+and uid <> p_uid/, 'rollback mantém endpoint-do-aparelho');
assert.match(rollback, /types\.channel='unifiedpush' continuam entregáveis/, 'rollback honesto sobre entrega legada');
/* fiscal 5/6 na API */
assert.match(api, /inviteRoomUrl\(/, 'convite confere sala pública sem senha');
assert.match(api, /from\('rooms'\)[\s\S]*select\('is_public,has_password'\)[\s\S]*eq\('code', inviteCode\)/, 'convite lê a sala do código provado');
assert.match(api, /as unknown as SubsQuery/, 'cast explícito da query de subs');
const pkg = JSON.parse(read('package.json'));
assert.equal(pkg.scripts['typecheck:api'], 'tsc -p tsconfig.api.json', 'typecheck da API no lote');
assert.match(read('tsconfig.api.json'), /api\/push\.ts/, 'tsconfig.api cobre api/push.ts');
/* fiscal 2 no db: delete devolve boolean */
assert.match(db, /deletePushSubscription\(uid: string, endpoint: string\): Promise<boolean>/, 'delete honesto boolean');

console.log('push-hibrido: todos os testes passaram');
