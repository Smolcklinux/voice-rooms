/**
 * Item 10 — Notificações push (service worker + Web Push VAPID).
 *
 * Como funciona:
 * - O usuário liga em Eu > Notificações (chave mestra + uma por tipo).
 * - Com a permissão concedida, o navegador cria uma inscrição push
 *   (endpoint + chaves p256dh/auth) e ela é guardada no Supabase
 *   (tabela push_subscriptions, migração 007) e em espelho local.
 * - Quem dispara um evento (seguir, presente, convite, mensagem) busca a
 *   inscrição do destinatário no Supabase e pede para a função
 *   serverless /api/push entregar (web-push + chaves VAPID do ambiente).
 * - Tudo é best-effort: sem chave VAPID no servidor, sem permissão ou sem
 *   inscrição, o app segue normal — só não chega push.
 *
 * Chaves: a PÚBLICA vai para a variável VITE_VAPID_PUBLIC_KEY na Vercel
 * (ela é pública por desenho). A PRIVADA fica só no arquivo
 * .secrets/vapid-private-key.txt (fora do repo) e na variável
 * VAPID_PRIVATE_KEY da Vercel — nunca no código, nunca nos relatórios.
 *
 * Híbrido (APK): o lado nativo registra no distribuidor UnifiedPush
 * escolhido pela pessoa e entrega endpoint/chaves à ponte React
 * window.FallouPush (enable/disable/registration, abaixo). O canal
 * viaja em types.channel ('unifiedpush'|'web') — o schema atual
 * (types jsonb) tolera sem migração. Lote 1 é só FCM: registro
 * fora de fcm.googleapis.com é recusado no normalize, sem
 * pendente. Se a RPC recusar o registro FCM, ele fica pendente
 * e o fallback Web Push só roda dentro do gesto de ativar
 * (enablePushBridge) — flush de login e callback do nativo
 * NUNCA pedem permissão. Contrato puro em pushBridge.ts;
 * payload/botões/URL interna validados lá.
 */
import { KEYS, store } from './store';
import {
  normalizeRegistration,
  type PushChannel,
  type PushRegistration,
} from './pushBridge';

export type { PushChannel, PushRegistration };

export type PushType = 'follow' | 'gift' | 'invite' | 'message' | 'reward';

export interface NotifPrefs {
  /** Chave mestra — sem ela, nenhuma notificação é entregue. */
  enabled: boolean;
  /** Alguém começou a seguir você. */
  follow: boolean;
  /** Alguém te enviou um presente numa sala. */
  gift: boolean;
  /** Alguém entrou na sua sala (pelo convite/código). */
  invite: boolean;
  /** Nova mensagem direta. */
  message: boolean;
  /** Recompensa de cristais do Fallou Oficial (painel, só UID 1). */
  reward: boolean;
}

export const NOTIF_TYPES: { id: PushType; label: string; desc: string }[] = [
  { id: 'follow', label: 'Novos seguidores', desc: 'Quando alguém começar a seguir você.' },
  { id: 'gift', label: 'Presentes recebidos', desc: 'Quando alguém te enviar um presente numa sala.' },
  { id: 'invite', label: 'Convites de sala', desc: 'Quando alguém entrar na sua sala.' },
  { id: 'message', label: 'Mensagens', desc: 'Quando alguém te mandar uma mensagem direta.' },
  { id: 'reward', label: 'Recompensas', desc: 'Quando o Fallou Oficial te enviar cristais de recompensa.' },
];

const DEFAULT_PREFS: NotifPrefs = {
  enabled: false,
  follow: true,
  gift: true,
  invite: true,
  message: true,
  reward: true,
};

export function loadNotifPrefs(): NotifPrefs {
  const raw = store.getJson<Partial<NotifPrefs>>(KEYS.notif, {});
  return { ...DEFAULT_PREFS, ...raw };
}

/** Salva localmente e tenta espelhar no Supabase (best-effort, nunca quebra). */
export function saveNotifPrefs(prefs: NotifPrefs): void {
  store.setJson(KEYS.notif, prefs);
  try {
    const uid = store.getString(KEYS.session);
    if (!uid) return;
    void import('./db')
      .then((db) => db.syncNotifPrefs(uid, prefs))
      .catch(() => undefined);
  } catch {
    // ignora
  }
}

export type PushStatus = 'unsupported' | 'no-key' | 'denied' | 'off' | 'activating' | 'on';

/** O navegador/app suporta push (service worker + PushManager + Notification). */
export function pushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Chave pública VAPID (variável VITE_VAPID_PUBLIC_KEY na Vercel). */
export function vapidPublicKey(): string | undefined {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  return key && key.trim().length > 0 ? key.trim() : undefined;
}

function hasLocalSubscription(): boolean {
  const sub = store.getJson<{ endpoint?: string } | null>(KEYS.pushSub, null);
  return Boolean(sub?.endpoint);
}

/* Estado "ativando" (fiscal item 4): ligar pelo nativo é
 * assíncrono — a chave fica ligada COM prazo. Se o registro não
 * chegar/salvar até o prazo (permissão negada, nativo mudo),
 * rollback: enabled volta a false, sem chave fantasma ligada
 * com status "desligadas". Prazo persistido escopado por conta
 * sobrevive a fechar o app; vencido é aplicado na leitura. */
const PUSH_ACTIVATING_MS = 120_000;
let activatingTimer: ReturnType<typeof setTimeout> | null = null;

function activatingUntil(): number {
  const raw = store.getJson<number | null>(KEYS.pushActivating, null);
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function clearPushActivating(): void {
  store.remove(KEYS.pushActivating);
  if (activatingTimer) {
    clearTimeout(activatingTimer);
    activatingTimer = null;
  }
}

/** Aplica rollback se o prazo venceu sem inscrição. true = rolou. */
function rollbackExpiredActivating(): boolean {
  const until = activatingUntil();
  if (!until) return false;
  if (hasLocalSubscription()) {
    clearPushActivating();
    return false;
  }
  if (Date.now() < until) return false;
  clearPushActivating();
  if (loadNotifPrefs().enabled) {
    saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
    return true;
  }
  return false;
}

function startPushActivating(): void {
  store.setJson(KEYS.pushActivating, Date.now() + PUSH_ACTIVATING_MS);
  if (activatingTimer) clearTimeout(activatingTimer);
  activatingTimer = setTimeout(() => rollbackExpiredActivating(), PUSH_ACTIVATING_MS);
}

/** Ligando pelo nativo e ainda aguardando o registro salvar. */
export function pushActivating(): boolean {
  rollbackExpiredActivating();
  return (
    loadNotifPrefs().enabled &&
    !hasLocalSubscription() &&
    activatingUntil() > Date.now()
  );
}

/** Estado atual, para exibir no painel sem prometer o que não existe. */
export function pushStatus(): PushStatus {
  rollbackExpiredActivating();
  // APK híbrido: com distribuidor nativo, Web Push do navegador não
  // é requisito — ligado+inscrito (qualquer canal) é 'on'.
  if (hasNativePush()) {
    if (!loadNotifPrefs().enabled) return 'off';
    if (hasLocalSubscription()) return 'on';
    return pushActivating() ? 'activating' : 'off';
  }
  if (!pushSupported()) return 'unsupported';
  if (!vapidPublicKey()) return 'no-key';
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'denied';
  const prefs = loadNotifPrefs();
  if (!prefs.enabled) return 'off';
  if (hasLocalSubscription()) return 'on';
  return pushActivating() ? 'activating' : 'off';
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

interface PlainSub {
  endpoint: string;
  p256dh: string;
  auth: string;
  /** Canal desta inscrição neste aparelho (ausente = web, legado). */
  channel?: PushChannel;
}

function subToPlain(sub: PushSubscription): PlainSub | null {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

function pickTypes(prefs: NotifPrefs): Record<PushType, boolean> {
  return { follow: prefs.follow, gift: prefs.gift, invite: prefs.invite, message: prefs.message, reward: prefs.reward };
}

/** Tipos + canal: types é jsonb, então o canal viaja sem migração. */
function typesWithChannel(
  prefs: NotifPrefs,
  channel: PushChannel,
): Record<string, boolean | string> {
  return { ...pickTypes(prefs), channel };
}

function storeSubLocal(sub: PushSubscription, channel: PushChannel = 'web'): void {
  const plain = subToPlain(sub);
  if (plain) store.setJson(KEYS.pushSub, { ...plain, channel });
}

function localSub(): PlainSub | null {
  return store.getJson<PlainSub | null>(KEYS.pushSub, null);
}

/** Canal da inscrição deste aparelho (null = nenhuma inscrição). */
export function pushChannel(): PushChannel | null {
  const sub = localSub();
  if (!sub?.endpoint) return null;
  return sub.channel === 'unifiedpush' ? 'unifiedpush' : 'web';
}

/**
 * Liga as notificações: pede a permissão do navegador, registra o service
 * worker e cria a inscrição push. Sem chave VAPID, salva só a preferência
 * local — a inscrição é criada sozinha quando a chave existir.
 */
export async function enablePush(uid: string): Promise<{ ok: boolean; reason?: string }> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  const key = vapidPublicKey();
  if (!key) {
    saveNotifPrefs({ ...loadNotifPrefs(), enabled: true });
    return { ok: false, reason: 'no-key' };
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { ok: false, reason: 'denied' };
    const reg = await navigator.serviceWorker.register('/sw.js');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
      });
    }
    storeSubLocal(sub, 'web');
    const prefs = { ...loadNotifPrefs(), enabled: true };
    saveNotifPrefs(prefs);
    const plain = subToPlain(sub);
    if (plain) {
      const db = await import('./db');
      const saved = await db.savePushSubscription(
        uid,
        plain,
        typesWithChannel(prefs, 'web'),
      );
      // Sem salvar na nuvem ninguém entrega: dizer a verdade em vez
      // de "ativado" fantasma (preferência local continua salva).
      if (!saved) return { ok: false, reason: 'save-failed' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/**
 * Desliga: cancela a inscrição neste aparelho e apaga da nuvem.
 * Fiscal item 2: sem API de service worker (WebView/casco) ou com
 * erro nela, NADA aborta — endpoint local é lido primeiro, o
 * servidor é apagado e o espelho local sai em finally. Resultado
 * honesto: ok=false se o servidor não confirmou a exclusão (a
 * chave local desliga, mas pode chegar push até apagar de fato).
 * Também pede unregister ao nativo (cobre exclusão de conta,
 * que chama disablePush direto).
 */
export async function disablePush(
  uid: string,
): Promise<{ ok: boolean; reason?: string }> {
  saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
  clearPendingRegistration();
  clearPushActivating();
  try {
    nativePush()?.unregister?.();
  } catch {
    // ignora — servidor+local abaixo é o que vale
  }
  const endpoints = new Set<string>();
  const local = localSub();
  if (local?.endpoint) endpoints.add(local.endpoint);
  // Service worker é OPCIONAL aqui: guardado, erro não aborta.
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        endpoints.add(sub.endpoint);
        await sub.unsubscribe().catch(() => undefined);
      }
    }
  } catch {
    // WebView sem SW/erro de SW: segue para servidor+local
  }
  let serverOk = true;
  try {
    if (endpoints.size > 0) {
      const db = await import('./db');
      for (const endpoint of endpoints) {
        if (!(await db.deletePushSubscription(uid, endpoint))) {
          serverOk = false;
        }
      }
    }
  } catch {
    serverOk = false;
  } finally {
    store.remove(KEYS.pushSub);
  }
  return serverOk
    ? { ok: true }
    : { ok: false, reason: 'server-delete-failed' };
}

/**
 * Revalida a inscrição na abertura do app (quando as notificações estão
 * ligadas): registra o worker de novo e garante que a inscrição existe
 * na nuvem com os tipos atuais. Best-effort, nunca quebra a abertura.
 */
export async function refreshPushSubscription(uid: string): Promise<void> {
  try {
    const prefs = loadNotifPrefs();
    if (!prefs.enabled) return;
    if (!pushSupported()) return;
    const key = vapidPublicKey();
    if (!key) return;
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.register('/sw.js');
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
      });
    }
    // Aparelho com canal UnifiedPush ativo não é sobrescrito pelo
    // refresh web: quem manda é o registro do distribuidor.
    if (pushChannel() === 'unifiedpush') return;
    storeSubLocal(sub, 'web');
    const plain = subToPlain(sub);
    if (plain) {
      const db = await import('./db');
      await db.savePushSubscription(uid, plain, typesWithChannel(prefs, 'web'));
    }
  } catch {
    // ignora
  }
}

/** Atualiza só os tipos da inscrição que já existe (quando o usuário muda as chaves). */
export async function syncSubscriptionTypes(uid: string): Promise<void> {
  try {
    const plain = localSub();
    if (!plain) return;
    const db = await import('./db');
    await db.savePushSubscription(
      uid,
      plain,
      typesWithChannel(loadNotifPrefs(), plain.channel ?? 'web'),
    );
  } catch {
    // ignora
  }
}

/** Notificação local de teste (não usa VAPID — só prova que o canal funciona). */
export async function sendTestNotification(): Promise<{ ok: boolean; reason?: string }> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };
  try {
    if (Notification.permission !== 'granted') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return { ok: false, reason: 'denied' };
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await reg.showNotification('Fallou Chat Voice', {
      body: 'Notificação de teste — o canal está funcionando.',
      icon: '/favicon.svg',
      tag: 'fallou-test',
    });
    return { ok: true };
  } catch {
    try {
      new Notification('Fallou Chat Voice', {
        body: 'Notificação de teste — o canal está funcionando.',
      });
      return { ok: true };
    } catch {
      return { ok: false, reason: 'error' };
    }
  }
}

export interface PushEventData {
  actorName?: string;
  roomName?: string;
  roomCode?: string;
  giftName?: string;
  count?: number;
  variant?: 'invited' | 'entered';
  /** Entrega do painel (admin_grants) que prova a recompensa. */
  grantId?: string;
}

/**
 * Avisa um usuário (seguir, presente, convite, mensagem). O cliente manda
 * só o UID do destinatário e o evento estruturado; título/texto/URL são
 * montados no servidor (/api/push) a partir de modelos fechados — texto
 * livre de push e prévia de DM na notificação foram removidos no teste de
 * invasão. A inscrição (endpoint/chaves) do destinatário NÃO é mais lida
 * pelo cliente (migração 048): quem busca e entrega é o servidor.
 * Fire-and-forget: nunca joga exceção e nunca trava quem enviou.
 */
const lastPushAt = new Map<string, number>();
/** Anti-spam cliente (S21): 'entrou na sala' no máximo 1x/10min por pessoa+sala; demais eventos idênticos 1x/5s. */
export function pushThrottled(key: string, now = Date.now()): boolean {
  const windowMs = key.startsWith('invite:entered:') ? 10 * 60_000 : 5_000;
  const last = lastPushAt.get(key) ?? 0;
  if (now - last < windowMs) return true;
  lastPushAt.set(key, now);
  return false;
}

/** Token da sessão Supabase (prazo curto; sem token, sem push). */
async function sessionAccessToken(): Promise<string | undefined> {
  try {
    const { getSupabase } = await import('./supabase');
    const sb = getSupabase();
    if (!sb) return undefined;
    const session = await Promise.race([
      sb.auth.getSession(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    return session?.data.session?.access_token || undefined;
  } catch {
    return undefined;
  }
}

export async function notifyUser(
  targetUid: string,
  myUid: string | undefined,
  type: PushType,
  event: PushEventData,
): Promise<void> {
  try {
    if (!targetUid || (myUid && targetUid === myUid)) return;
    // Quem eu bloqueei não recebe push meu; e quem me bloqueou também
    // não (confere na nuvem, par a par — S21). UID 1 imune no db.
    const myBlocked = store.getJson<{ uid: string }[]>(KEYS.blocked, []);
    if (Array.isArray(myBlocked) && myBlocked.some((b) => b.uid === targetUid)) return;
    if (myUid) {
      const db = await import('./db').catch(() => null);
      if (db && (await db.isBlockedByCloud(targetUid, myUid).catch(() => null)) === true) return;
    }
    const throttleKey = `${type}:${event.variant ?? ''}:${myUid ?? ''}->${targetUid}:${event.roomCode ?? ''}:${event.grantId ?? ''}`;
    if (pushThrottled(throttleKey)) return;
    // Contrato do servidor (api/push): accessToken da sessão + type +
    // targetUid; título/corpo/url/pet/tag/botões nascem lá, de fato
    // provado no banco. Antes o cliente mandava {targetUid,tag,event}
    // e o servidor recusava tudo com 400 — push nunca saía.
    // 'entrou na sala' (invite+entered) é o tipo room-entry do servidor.
    const serverType =
      type === 'invite' && event.variant === 'entered' ? 'room-entry' : type;
    const accessToken = await sessionAccessToken();
    if (!accessToken) return;
    await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken,
        type: serverType,
        targetUid: Number(targetUid),
        ...(event.roomCode ? { roomCode: event.roomCode } : {}),
        ...(event.grantId ? { grantId: event.grantId } : {}),
      }),
    }).catch(() => undefined);
  } catch {
    // nunca quebra o app
  }
}

/**
 * Avisa TODOS os destinatários de um evento (ex.: presente para várias
 * pessoas na sala — antes só o primeiro recebia push). Deduplica UIDs,
 * nunca avisa quem enviou e dispara em paralelo, best-effort.
 */
export async function notifyUsers(
  targetUids: readonly string[],
  myUid: string | undefined,
  type: PushType,
  event: PushEventData,
): Promise<void> {
  const unique = [...new Set(targetUids.filter((uid) => uid && uid !== myUid))];
  await Promise.allSettled(unique.map((uid) => notifyUser(uid, myUid, type, event)));
}

/* ---------------- ponte híbrida window.FallouPush (APK) ----------------
 *
 * Contrato com o lado nativo (Android/WebView):
 * - O nativo injeta window.FallouNativePush = { register(), unregister?() }
 *   quando há distribuidor UnifiedPush disponível no aparelho.
 * - Depois de registrar no distribuidor, o nativo chama
 *   window.FallouPush.registration({ endpoint, p256dh, auth })
 *   (ou posicional registration(endpoint, p256dh, auth)).
 * - enable()/disable() são a chave mestra: no APK pedem registro ao
 *   nativo; sem nativo, caem para o Web Push do navegador.
 * - O UID nunca vem do nativo: vale a sessão logada neste aparelho.
 * - Sem login ou com a chave desligada, o registro fica pendente
 *   local e NADA vai para o servidor até a pessoa ativar logada.
 */

export interface FallouPushResult {
  ok: boolean;
  channel?: PushChannel | null;
  reason?: string;
}

interface NativePushBridge {
  register: (vapidPublicKey?: string) => void;
  unregister?: () => void;
}

function nativePush(): NativePushBridge | null {
  if (typeof window === 'undefined') return null;
  const native = (window as { FallouNativePush?: unknown }).FallouNativePush;
  if (
    native &&
    typeof native === 'object' &&
    typeof (native as NativePushBridge).register === 'function'
  ) {
    return native as NativePushBridge;
  }
  return null;
}

/** Há distribuidor UnifiedPush via lado nativo neste aparelho? */
export function hasNativePush(): boolean {
  return nativePush() !== null;
}

function sessionUid(): string | null {
  const uid = store.getString(KEYS.session);
  return uid && /^[1-9]\d{0,11}$/.test(uid) ? uid : null;
}

function storePendingRegistration(
  reg: PushRegistration,
  saveAttempted = false,
): void {
  // at só marca tentativa de salvar recusada (throttle do retry);
  // pendente por falta de login/ativação tenta já no próximo login.
  store.setJson(KEYS.pushPending, { ...reg, at: saveAttempted ? Date.now() : 0 });
}

function pendingRegistration(): PushRegistration | null {
  const raw = store.getJson<unknown>(KEYS.pushPending, null);
  return normalizeRegistration(raw);
}

function pendingRegistrationAt(): number {
  const raw = store.getJson<{ at?: unknown } | null>(KEYS.pushPending, null);
  return typeof raw?.at === 'number' ? raw.at : 0;
}

/** UID da ponte: sessão manda; argumento divergente é ignorado. */
function bridgeUid(uid?: string): string | null {
  const session = sessionUid();
  if (session) return session;
  return uid && /^[1-9]\d{0,11}$/.test(uid) ? uid : null;
}

function clearPendingRegistration(): void {
  store.remove(KEYS.pushPending);
}

/**
 * Recebe o registro do distribuidor (chamado pelo nativo) e salva
 * via savePushSubscription com channel='unifiedpush' em types.
 * Fiscal item 4: fallback Web Push (que pede permissão) SÓ com
 * allowWebFallback, que só enablePushBridge passa — dentro do
 * gesto de ativar. Callback do nativo e flush de login nunca
 * pedem permissão: registro recusado fica pendente e, sem
 * inscrição local, a chave sofre rollback (nada de fantasma).
 */
export async function registrationPush(
  input: unknown,
  p256dh?: unknown,
  auth?: unknown,
  opts?: { allowWebFallback?: boolean },
): Promise<FallouPushResult> {
  const reg = normalizeRegistration(input, p256dh, auth);
  if (!reg) {
    // Fora do FCM no lote 1: recusa honesta, sem pendente eterno.
    if (!hasLocalSubscription() && loadNotifPrefs().enabled) {
      clearPushActivating();
      saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
    }
    return { ok: false, channel: null, reason: 'invalid-registration' };
  }
  const uid = sessionUid();
  if (!uid) {
    storePendingRegistration(reg);
    return { ok: false, channel: null, reason: 'no-session-pending' };
  }
  if (!loadNotifPrefs().enabled) {
    storePendingRegistration(reg);
    return { ok: false, channel: null, reason: 'not-enabled' };
  }
  try {
    const db = await import('./db');
    const saved = await db.savePushSubscription(
      uid,
      { endpoint: reg.endpoint, p256dh: reg.p256dh, auth: reg.auth },
      typesWithChannel(loadNotifPrefs(), reg.channel),
    );
    if (saved) {
      store.setJson(KEYS.pushSub, { ...reg });
      clearPendingRegistration();
      clearPushActivating();
      return { ok: true, channel: reg.channel };
    }
  } catch {
    // cai para pendente/fallback abaixo
  }
  storePendingRegistration(reg, true);
  if (opts?.allowWebFallback) {
    const web = await enablePush(uid);
    if (web.ok) {
      clearPushActivating();
      return { ok: true, channel: 'web', reason: 'unifiedpush-rejected-fallback-web' };
    }
  }
  if (!hasLocalSubscription()) {
    clearPushActivating();
    saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
  }
  return { ok: false, channel: null, reason: 'unifiedpush-rejected' };
}

/** Tenta salvar o registro pendente (login/ativação/migração nova). */
export async function flushPendingPushRegistration(
  uid?: string,
  force = false,
  opts?: { allowWebFallback?: boolean },
): Promise<FallouPushResult | null> {
  const pending = pendingRegistration();
  if (!pending) {
    // Pendente legado fora do FCM (pré-fiscal 3): limpa em vez de
    // tentar para sempre um registro que nunca vai salvar.
    if (store.getJson<unknown>(KEYS.pushPending, null)) {
      clearPendingRegistration();
    }
    return null;
  }
  if (!uid && !sessionUid()) return null;
  if (!loadNotifPrefs().enabled) return null;
  // Retry automático no máximo 1x/dia: sem a migração, cada abertura
  // repetiria o save recusado. Ligar na mão força (enable).
  // Flush de login NÃO passa allowWebFallback: sem permissão
  // fora do gesto (fiscal item 4).
  if (!force && Date.now() - pendingRegistrationAt() < 24 * 60 * 60_000) {
    return null;
  }
  return registrationPush(pending, undefined, undefined, opts);
}

/**
 * Liga pela ponte — este é o GESTO de ativar (chave do painel):
 * APK com distribuidor pede registro ao nativo em estado
 * "ativando" com prazo/rollback; sem nativo, Web Push. Falha de
 * registro/permissão rola a chave de volta (exceto 'no-key',
 * preferência salva à espera da chave do servidor).
 */
export async function enablePushBridge(uid?: string): Promise<FallouPushResult> {
  const target = bridgeUid(uid);
  if (!target) return { ok: false, channel: null, reason: 'no-session' };
  saveNotifPrefs({ ...loadNotifPrefs(), enabled: true });
  const flushed = await flushPendingPushRegistration(target, true, {
    allowWebFallback: true,
  });
  if (flushed?.ok) return flushed;
  const native = nativePush();
  if (native) {
    try {
      saveNotifPrefs({ ...loadNotifPrefs(), enabled: true });
      startPushActivating();
      native.register(vapidPublicKey());
      return { ok: true, channel: 'unifiedpush', reason: 'registration-pending' };
    } catch {
      clearPushActivating();
      // nativo falhou: tenta o web abaixo, ainda no gesto
    }
  }
  const web = await enablePush(target);
  if (web.ok) {
    clearPushActivating();
    return { ok: true, channel: 'web' };
  }
  if (web.reason !== 'no-key' && !hasLocalSubscription()) {
    clearPushActivating();
    saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
  }
  return { ok: false, channel: null, reason: web.reason };
}

/** Desliga pela ponte: resultado honesto do disablePush. */
export async function disablePushBridge(uid?: string): Promise<FallouPushResult> {
  const target = bridgeUid(uid);
  if (target) {
    const result = await disablePush(target);
    return { ok: result.ok, channel: null, reason: result.reason };
  }
  // Sem sessão não dá para apagar no servidor: desliga local e
  // diz a verdade se havia inscrição conhecida neste aparelho.
  const hadSubscription = Boolean(localSub()?.endpoint);
  try {
    nativePush()?.unregister?.();
  } catch {
    // ignora
  }
  saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
  clearPendingRegistration();
  clearPushActivating();
  store.remove(KEYS.pushSub);
  return hadSubscription
    ? { ok: false, channel: null, reason: 'no-session' }
    : { ok: true, channel: null };
}

export interface FallouPushBridge {
  version: 1;
  enable: (uid?: string) => Promise<FallouPushResult>;
  disable: (uid?: string) => Promise<FallouPushResult>;
  registration: (
    input: unknown,
    p256dh?: unknown,
    auth?: unknown,
  ) => Promise<FallouPushResult>;
  status: () => {
    enabled: boolean;
    channel: PushChannel | null;
    hasSubscription: boolean;
    native: boolean;
  };
}

/** Instala window.FallouPush (idempotente) e avisa o lado nativo. */
export function installFallouPushBridge(): FallouPushBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge: FallouPushBridge = {
    version: 1,
    enable: enablePushBridge,
    disable: disablePushBridge,
    registration: registrationPush,
    status: () => ({
      enabled: loadNotifPrefs().enabled,
      channel: pushChannel(),
      hasSubscription: Boolean(localSub()?.endpoint),
      native: hasNativePush(),
    }),
  };
  (window as { FallouPush?: FallouPushBridge }).FallouPush = bridge;
  try {
    window.dispatchEvent(new CustomEvent('fallou:push-bridge-ready'));
  } catch {
    // ignora
  }
  return bridge;
}
