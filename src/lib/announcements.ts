import { listActiveAnnouncements, type GlobalAnnouncement } from './db';
import { getSupabase } from './supabase';

export type { GlobalAnnouncement };
export {
  expectedAnnouncementSignature,
  isOfficialAnnouncementSignature,
} from './announcementSignature';

/**
 * Aviso global do painel (Gabriel, 2026-12-16): bolha para todo o app,
 * em qualquer tela ou sala, só pós-login. A verdade é o servidor
 * (active_announcements, migração 069; assinatura do servidor na
 * ponte 095): o cliente confere ao abrir, a cada 30s, ao voltar para
 * a aba e quando chega o ping Realtime de um aviso novo — o ping só
 * manda reconferir, o texto nunca vem do broadcast (não dá para forjar
 * aviso sem passar pela RPC do painel). Fechar a bolha guarda só neste
 * aparelho/usuário; para os outros continua. Expiração é do servidor
 * (expires_at) e o cliente some com ela na hora certa.
 */

const PING_TOPIC = 'fallou-global-announcements';
const DISMISSED_KEY = 'fallou.announcements.dismissed.v1';

export function loadDismissedAnnouncements(uid: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${DISMISSED_KEY}.${uid}`);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function dismissAnnouncement(uid: string, id: string): void {
  try {
    const next = loadDismissedAnnouncements(uid);
    next.add(id);
    window.localStorage.setItem(
      `${DISMISSED_KEY}.${uid}`,
      JSON.stringify([...next].slice(-50)),
    );
  } catch {
    // sem storage: a bolha some nesta sessão pelo estado do componente
  }
}

export async function fetchActiveAnnouncements(): Promise<GlobalAnnouncement[]> {
  return (await listActiveAnnouncements()) ?? [];
}

/**
 * Canal único do ping (tópico FIXO, mesmo padrão do balão de presente):
 * remetente e receptores precisam cair no mesmo canal — tópico único por
 * chamada nunca se encontra. O ping só manda reconferir no servidor.
 */
type PingChannel = ReturnType<NonNullable<ReturnType<typeof getSupabase>>['channel']>;
let pingChannel: PingChannel | null = null;
let pingSubscribed = false;
const pingListeners = new Set<() => void>();

function ensurePingChannel(): PingChannel | null {
  const sb = getSupabase();
  if (!sb) return null;
  if (!pingChannel) {
    pingChannel = sb.channel(PING_TOPIC, {
      config: { broadcast: { self: false } },
    });
    pingChannel.on('broadcast', { event: 'changed' }, () => {
      for (const fn of [...pingListeners]) fn();
    });
  }
  if (!pingSubscribed) {
    pingSubscribed = true;
    pingChannel.subscribe();
  }
  return pingChannel;
}

/** Ping de "tem aviso novo/cancelado": quem recebe reconfere no servidor. */
export function pingAnnouncementsChanged(): void {
  // Neste aparelho a bolha reconfere na hora, sem esperar o broadcast.
  for (const fn of [...pingListeners]) fn();
  const channel = ensurePingChannel();
  if (!channel) return;
  void channel
    .send({ type: 'broadcast', event: 'changed', payload: { at: Date.now() } })
    .catch(() => undefined);
}

export function subscribeAnnouncementPings(onPing: () => void): () => void {
  pingListeners.add(onPing);
  ensurePingChannel();
  return () => {
    pingListeners.delete(onPing);
  };
}

export const ANNOUNCEMENT_KIND_LABEL: Record<GlobalAnnouncement['kind'], string> = {
  maintenance: 'Manutenção programada',
  activity: 'Atividade no Fallou',
  general: 'Aviso geral',
};

/**
 * Assinatura da bolha: a `signature` do servidor já conferida contra
 * o autor na leitura (db.ts / announcementSignature.ts) — UID 1 é o
 * Fallou Oficial puro; UID 2/3 assinam Equipe Fallou com o UID.
 */
export function announcementSignature(a: GlobalAnnouncement): string {
  return a.signature;
}
