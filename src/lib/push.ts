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
 */
import { KEYS, store } from './store';
import { getSupabase } from './supabase';
import { fetchWithTimeout, withTimeout } from './withTimeout';

export type PushType = 'follow' | 'gift' | 'invite' | 'message';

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
}

export const NOTIF_TYPES: { id: PushType; label: string; desc: string }[] = [
  { id: 'follow', label: 'Novos seguidores', desc: 'Quando alguém começar a seguir você.' },
  { id: 'gift', label: 'Presentes recebidos', desc: 'Quando alguém te enviar um presente numa sala.' },
  { id: 'invite', label: 'Convites de sala', desc: 'Quando alguém entrar na sua sala.' },
  { id: 'message', label: 'Mensagens', desc: 'Quando alguém te mandar uma mensagem direta.' },
];

const DEFAULT_PREFS: NotifPrefs = {
  enabled: false,
  follow: true,
  gift: true,
  invite: true,
  message: true,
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

export type PushStatus = 'unsupported' | 'no-key' | 'denied' | 'off' | 'on';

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

/** Estado atual, para exibir no painel sem prometer o que não existe. */
export function pushStatus(): PushStatus {
  if (!pushSupported()) return 'unsupported';
  if (!vapidPublicKey()) return 'no-key';
  if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'denied';
  const prefs = loadNotifPrefs();
  if (!prefs.enabled) return 'off';
  return hasLocalSubscription() ? 'on' : 'off';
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
}

function subToPlain(sub: PushSubscription): PlainSub | null {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return null;
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

function pickTypes(prefs: NotifPrefs): Record<PushType, boolean> {
  return { follow: prefs.follow, gift: prefs.gift, invite: prefs.invite, message: prefs.message };
}

function storeSubLocal(sub: PushSubscription): void {
  const plain = subToPlain(sub);
  if (plain) store.setJson(KEYS.pushSub, plain);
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
    storeSubLocal(sub);
    const prefs = { ...loadNotifPrefs(), enabled: true };
    saveNotifPrefs(prefs);
    const plain = subToPlain(sub);
    if (plain) {
      const db = await import('./db');
      await db.savePushSubscription(uid, plain, pickTypes(prefs));
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** Desliga: cancela a inscrição neste aparelho e apaga da nuvem. */
export async function disablePush(uid: string): Promise<void> {
  try {
    saveNotifPrefs({ ...loadNotifPrefs(), enabled: false });
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => undefined);
      const db = await import('./db');
      await db.deletePushSubscription(uid, endpoint);
    }
    store.remove(KEYS.pushSub);
  } catch {
    // ignora — o valor local já está desligado
  }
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
    storeSubLocal(sub);
    const plain = subToPlain(sub);
    if (plain) {
      const db = await import('./db');
      await db.savePushSubscription(uid, plain, pickTypes(prefs));
    }
  } catch {
    // ignora
  }
}

/** Atualiza só os tipos da inscrição que já existe (quando o usuário muda as chaves). */
export async function syncSubscriptionTypes(uid: string): Promise<void> {
  try {
    const plain = store.getJson<PlainSub | null>(KEYS.pushSub, null);
    if (!plain) return;
    const db = await import('./db');
    await db.savePushSubscription(uid, plain, pickTypes(loadNotifPrefs()));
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
    const throttleKey = `${type}:${event.variant ?? ''}:${myUid ?? ''}->${targetUid}:${event.roomCode ?? ''}`;
    if (pushThrottled(throttleKey)) return;
    // Contrato do servidor (api/push.ts): accessToken da sessão +
    // type fechado + targetUid numérico; o fato (seguir/DM/presente/
    // convite/entrada) é provado no banco e título/texto nascem lá.
    // Antes o cliente mandava {targetUid, tag, event} sem token e sem
    // type: o servidor respondia 400 sempre e nenhum push saía —
    // função morta engolida em silêncio. Sem sessão, nem dispara.
    const sb = getSupabase();
    if (!sb) return;
    const { data } = await withTimeout(sb.auth.getSession(), 5000);
    const accessToken = data.session?.access_token;
    if (!accessToken) return;
    const serverType =
      type === 'invite' && event.variant === 'entered' ? 'room-entry' : type;
    await fetchWithTimeout(
      '/api/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessToken,
          targetUid: Number(targetUid),
          type: serverType,
          roomCode: event.roomCode,
        }),
      },
      8000,
    ).catch(() => undefined);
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
