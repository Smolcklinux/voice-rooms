import type { RoomInfo } from './types';
import { fetchRooms } from './roomsApi';
import { isSupabaseConfigured, roomGiftTotals } from './db';
import { getSupabase, uniqueChannelTopic } from './supabase';
import {
  ROOM_GIFT_TOTALS_TTL_MS,
  ROOM_PAGE_SIZE,
  ROOM_REALTIME_COALESCE_MS,
  pageRoomsLocally,
  type RoomListPage,
  type RoomListQuery,
} from './roomListPerf';

let legacyRoomsCache: { at: number; rooms: RoomInfo[] } | null = null;
let legacyRoomsInFlight: Promise<RoomInfo[]> | null = null;
let giftTotalsCache: {
  at: number;
  totals: Map<string, { total: number; count: number }>;
} | null = null;
let giftTotalsInFlight: Promise<Map<string, { total: number; count: number }>> | null = null;

/**
 * Lista legada compartilhada por Festa/Planeta por poucos segundos.
 * Sem isto, trocar de aba ou evento realtime repetia a mesma consulta
 * de até 100 salas + totais em cada tela.
 */
export async function fetchLegacyRoomsCached(force = false): Promise<RoomInfo[]> {
  const now = Date.now();
  if (!force && legacyRoomsCache && now - legacyRoomsCache.at < 15_000) {
    return legacyRoomsCache.rooms;
  }
  if (legacyRoomsInFlight) return legacyRoomsInFlight;
  legacyRoomsInFlight = fetchRooms()
    .then((rooms) => {
      legacyRoomsCache = { at: Date.now(), rooms };
      return rooms;
    })
    .finally(() => {
      legacyRoomsInFlight = null;
    });
  return legacyRoomsInFlight;
}

async function fetchGiftTotalsCached(
  force = false,
): Promise<Map<string, { total: number; count: number }>> {
  const now = Date.now();
  if (!force && giftTotalsCache && now - giftTotalsCache.at < ROOM_GIFT_TOTALS_TTL_MS) {
    return giftTotalsCache.totals;
  }
  if (giftTotalsInFlight) return giftTotalsInFlight;
  giftTotalsInFlight = (isSupabaseConfigured() ? roomGiftTotals() : Promise.resolve(null))
    .then((totals) => {
      const safe = totals ?? giftTotalsCache?.totals ?? new Map();
      giftTotalsCache = { at: Date.now(), totals: safe };
      return safe;
    })
    .catch(() => giftTotalsCache?.totals ?? new Map())
    .finally(() => {
      giftTotalsInFlight = null;
    });
  return giftTotalsInFlight;
}

export interface FetchRoomPageOptions {
  force?: boolean;
  refreshTotals?: boolean;
  signal?: AbortSignal;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Busca de salas cancelada', 'AbortError');
}

/**
 * Página de salas.
 *
 * room_list_public_v2 nunca existiu em migração nenhuma
 * (auditoria funções mortas 2026-12-22): a sonda morta saiu e a
 * página é a lista legada paginada localmente (teto de 100 do
 * fetchRooms). Isso limita render/imagens, mas NÃO é economia de
 * servidor — dito como é, sem fingir RPC paginada.
 */
export async function fetchRoomPage(
  query: RoomListQuery,
  options: FetchRoomPageOptions = {},
): Promise<RoomListPage> {
  throwIfAborted(options.signal);
  const limit = Math.max(1, Math.min(50, Math.floor(query.limit ?? ROOM_PAGE_SIZE)));

  const [rooms, totals] = await Promise.all([
    fetchLegacyRoomsCached(options.force),
    fetchGiftTotalsCached(options.refreshTotals),
  ]);
  throwIfAborted(options.signal);
  const page = pageRoomsLocally(rooms, { ...query, limit }, totals);
  return {
    ...page,
    source: 'legacy',
    fetchedAt: Date.now(),
  };
}

export interface RoomRealtimePatch {
  code?: string;
  roomId?: string;
  /** true quando só contagem/presença pode ter mudado. */
  presenceOnly: boolean;
}

/**
 * Realtime econômico: eventos são agrupados numa janela curta e a
 * tela reconcilia só a primeira página visível. Aba oculta não
 * busca nada; ao voltar, um único aviso reconcilia.
 */
export function subscribeRoomListChanges(
  onCoalescedChange: (patches: RoomRealtimePatch[]) => void,
  onSubscribed?: (ok: boolean) => void,
): () => void {
  const sb = getSupabase();
  if (!sb) {
    onSubscribed?.(false);
    return () => undefined;
  }

  let timer: number | undefined;
  let pending: RoomRealtimePatch[] = [];
  let dirtyWhileHidden = false;
  let disposed = false;

  const flush = () => {
    timer = undefined;
    if (disposed || pending.length === 0) return;
    if (document.hidden) {
      dirtyWhileHidden = true;
      return;
    }
    const patches = pending;
    pending = [];
    onCoalescedChange(patches);
  };
  const schedule = (patch: RoomRealtimePatch) => {
    pending.push(patch);
    if (document.hidden) {
      dirtyWhileHidden = true;
      return;
    }
    if (timer === undefined) {
      timer = window.setTimeout(flush, ROOM_REALTIME_COALESCE_MS);
    }
  };
  const onVisible = () => {
    if (!document.hidden && dirtyWhileHidden) {
      dirtyWhileHidden = false;
      if (timer === undefined) timer = window.setTimeout(flush, 150);
    }
  };
  document.addEventListener('visibilitychange', onVisible);

  try {
    const channel = sb
      .channel(uniqueChannelTopic('fallou-rooms-page'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, (payload) => {
        const row = (payload.new ?? payload.old ?? {}) as { code?: string; id?: string };
        schedule({ code: row.code, roomId: row.id, presenceOnly: false });
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_members' },
        (payload) => {
          const row = (payload.new ?? payload.old ?? {}) as { room_id?: string };
          schedule({ roomId: row.room_id, presenceOnly: true });
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onSubscribed?.(true);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
      });
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      void sb.removeChannel(channel);
    };
  } catch {
    document.removeEventListener('visibilitychange', onVisible);
    onSubscribed?.(false);
    return () => undefined;
  }
}
