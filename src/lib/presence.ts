import { useEffect, useState } from 'react';
import { getPresenceOnCloud, touchPresenceOnCloud } from './db';

/**
 * Presença online — "online" e "visto por último", SÓ para amigos
 * (follow mútuo, `isFriend` em social.ts). Quem não é amigo não vê nada:
 * a regra de quem vê é da UI (Mensagem e UserProfile), não do banco.
 *
 * Como funciona:
 * - O App roda `startPresenceHeartbeat` com a conta logada: marca
 *   `profiles.last_seen_at` na abertura e 1x por minuto com o app aberto,
 *   mais uma marcação ao voltar para a aba e ao sair (best-effort).
 *   Dentro de uma sala (`keepAliveWhenHidden`), o heartbeat continua
 *   mesmo com a aba em segundo plano — senão a contagem do lobby/globo
 *   (janela de 10 min em db.ts) derrubava quem estava na sala ouvindo
 *   com o app minimizado. Fora da sala, segundo plano continua sem
 *   marcar: "online" para amigo segue significando app em uso.
 * - "Online" = last_seen_at nos últimos 2 minutos (janela curta,
 *   compatível com o heartbeat de 1 minuto).
 * - A UI lê com `useFriendPresence` (1 consulta por amigo, refresh a
 *   cada 60 s com a tela aberta). Sem a migração 018, o mapa volta vazio
 *   e nada aparece — o app segue normal.
 */

/** Online = visto nos últimos 2 minutos (heartbeat é de 1 minuto). */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;
/** Heartbeat: marca presença 1x por minuto com o app aberto. */
export const HEARTBEAT_INTERVAL_MS = 60 * 1000;
/** Refresh da presença na tela aberta (DM / perfil). */
export const PRESENCE_REFRESH_MS = 60 * 1000;

export function isOnline(lastSeenAt: number | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;
  return now - lastSeenAt <= ONLINE_WINDOW_MS;
}

/**
 * Texto do "visto por último", estilo WhatsApp/Telegram, em português.
 * - até 2 min: "online"
 * - até 60 min: "online há X min"
 * - mesmo dia: "online há X h"
 * - dia anterior: "ontem"
 * - antes disso: a data "dd/mm"
 * Sem registro: "" (a UI não mostra nada).
 */
export function formatLastSeen(
  lastSeenAt: number | null | undefined,
  now = Date.now(),
): string {
  if (!lastSeenAt) return '';
  const diff = now - lastSeenAt;
  if (diff <= ONLINE_WINDOW_MS) return 'online';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `online há ${Math.max(1, minutes)} min`;
  const seen = new Date(lastSeenAt);
  const today = new Date(now);
  const sameDay =
    seen.getFullYear() === today.getFullYear() &&
    seen.getMonth() === today.getMonth() &&
    seen.getDate() === today.getDate();
  if (sameDay) {
    const hours = Math.floor(diff / 3_600_000);
    return `online há ${Math.max(1, hours)} h`;
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const isYesterday =
    seen.getFullYear() === yesterday.getFullYear() &&
    seen.getMonth() === yesterday.getMonth() &&
    seen.getDate() === yesterday.getDate();
  if (isYesterday) return 'ontem';
  return seen.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

/**
 * Heartbeat da presença para a conta logada. Marca na hora, 1x por minuto
 * com o app aberto, ao voltar para a aba e (best-effort) ao sair. O
 * cancelador para o intervalo e os listeners. Sem Supabase ou sem a
 * coluna (migração 018), as marcações falham em silêncio.
 */
export function startPresenceHeartbeat(
  uid: string,
  opts: { keepAliveWhenHidden?: boolean } = {},
): () => void {
  let stopped = false;
  let lastTouch = 0;
  const touch = () => {
    const now = Date.now();
    // Nunca mais que 1 marcação a cada 45 s, mesmo com vários gatilhos.
    if (now - lastTouch < 45_000) return;
    lastTouch = now;
    void touchPresenceOnCloud(uid);
  };
  touch();
  const timer = window.setInterval(() => {
    // Em segundo plano o navegador pode espaçar o timer (até ~1x/min
    // no Chrome), mas ele continua rodando enquanto a página vive —
    // dentro da janela de 10 min da contagem. Se o sistema congelar
    // a página (app morto), nada aqui roda e a presença expira, como
    // deve ser.
    if (!stopped && (!document.hidden || opts.keepAliveWhenHidden)) touch();
  }, HEARTBEAT_INTERVAL_MS);
  const onVisible = () => {
    if (!stopped && !document.hidden) touch();
  };
  const onHide = () => {
    if (!stopped) touch();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('pagehide', onHide);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('pagehide', onHide);
  };
}

/**
 * Presença de um amigo para exibir na DM ou no perfil. Só busca quando
 * `enabled` (quem chama passa `isFriend(uid)`) — quem não é amigo não
 * gera nem a consulta. Devolve `lastSeenAt` (null = sem registro) e `now`
 * (atualizado a cada 30 s para o texto "há X min" andar sozinho).
 */
export function useFriendPresence(
  uid: string | undefined,
  enabled: boolean,
): { lastSeenAt: number | null; now: number } {
  const [lastSeenAt, setLastSeenAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled || !uid) return;
    let alive = true;
    const fetch = async () => {
      const map = await getPresenceOnCloud([Number(uid)]);
      if (!alive) return;
      setLastSeenAt(map.get(Number(uid)) ?? null);
    };
    void fetch();
    const refresh = window.setInterval(() => void fetch(), PRESENCE_REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const onVisible = () => {
      if (!document.hidden) void fetch();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(refresh);
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [uid, enabled]);
  // Desabilitado (não é amigo / sem uid): nunca mostra o valor guardado.
  return { lastSeenAt: enabled && uid ? lastSeenAt : null, now };
}
