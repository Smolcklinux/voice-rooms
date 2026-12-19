import type { RoomInfo } from './types';
import { fetchRooms } from './roomsApi';
import { isSupabaseConfigured, roomGiftTotals } from './db';
import { callServerRpc } from './serverRpc';
import { getSupabase, uniqueChannelTopic } from './supabase';
import { safeColor, safeImageUrl } from './wireGuard';
import {
  ROOM_GIFT_TOTALS_TTL_MS,
  ROOM_PAGE_SIZE,
  ROOM_REALTIME_COALESCE_MS,
  pageRoomsLocally,
  type RoomListPage,
  type RoomListQuery,
} from './roomListPerf';

interface RoomListRpcRow {
  id: string;
  code: string;
  title: string;
  theme: string;
  language?: string | null;
  vibe?: string | null;
  is_public: boolean;
  has_password?: boolean | null;
  cover_url?: string | null;
  announcement?: string | null;
  legacy_code?: string | null;
  banned_until?: string | null;
  ban_reason?: string | null;
  live_activity?: string | null;
  live_activity_at?: string | null;
  seat_count?: number | null;
  owner_uid: number;
  owner_name?: string | null;
  member_count?: number | null;
  gift_total?: number | null;
  gift_count?: number | null;
  created_at: string;
  next_cursor?: string | null;
  has_more?: boolean | null;
}

const THEME_COLORS: Record<string, string> = {
  'Bate-papo': '#8b5cf6',
  Música: '#ec4899',
  Filmes: '#06b6d4',
  Karaokê: '#f59e0b',
  Namoro: '#f43f5e',
  Festa: '#10b981',
  Estudo: '#2563eb',
  Jogos: '#10b981',
};

function clean(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

function rpcRowToRoom(row: RoomListRpcRow): RoomInfo {
  const topic = clean(row.theme, 30, 'Bate-papo');
  const rawCover = clean(row.cover_url, 500);
  const coverUrl = rawCover.startsWith('preset:') ? rawCover : safeImageUrl(rawCover);
  return {
    code: clean(row.code, 6).toUpperCase(),
    name: clean(row.title, 60, 'Sala'),
    topic,
    color: safeColor(THEME_COLORS[topic] ?? '#8b5cf6'),
    isPrivate: !row.is_public,
    hasPassword: row.has_password === true,
    seatCount: [4, 8, 12, 15].includes(row.seat_count ?? 0) ? (row.seat_count as number) : undefined,
    legacyCode: row.legacy_code ? clean(row.legacy_code, 6).toUpperCase() : undefined,
    roomBannedUntil: row.banned_until ?? null,
    roomBanReason: row.ban_reason ? clean(row.ban_reason, 160) : null,
    liveActivity:
      row.live_activity === 'ludo' || row.live_activity === 'cinema' || row.live_activity === 'pk'
        ? row.live_activity
        : null,
    liveActivityAt: row.live_activity_at ? Date.parse(row.live_activity_at) || undefined : undefined,
    hostName: clean(row.owner_name, 20, 'Host'),
    hostUid: String(row.owner_uid),
    createdAt: Date.parse(row.created_at) || Date.now(),
    // Sala com senha não revela ocupantes na lista pública.
    participants: row.has_password === true ? 0 : Math.min(10000, Math.max(0, Math.floor(Number(row.member_count) || 0))),
    language: row.language === 'en' || row.language === 'es' ? row.language : 'pt-BR',
    vibe: ['Descontraída', 'Romântica', 'Festa', 'Calma'].includes(row.vibe ?? '')
      ? (row.vibe as RoomInfo['vibe'])
      : 'Descontraída',
    dbId: row.id,
    coverUrl: coverUrl || undefined,
    announcement: row.announcement ? clean(row.announcement, 100) : undefined,
  };
}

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
 * 1) Tenta a RPC paginada proposta `room_list_public_v2` (cursor,
 *    busca, categoria, ordenação e totais só da página).
 * 2) Se ela ainda não existe, pagina localmente a lista legada.
 *    Isso já limita render/imagens, mas NÃO é economia de servidor;
 *    a proposta SQL separada é quem fecha essa parte.
 * 3) Recusa de regra da RPC nova nunca cai para caminho que exponha
 *    sala privada: lança para a tela mostrar erro honesto.
 */
export async function fetchRoomPage(
  query: RoomListQuery,
  options: FetchRoomPageOptions = {},
): Promise<RoomListPage> {
  throwIfAborted(options.signal);
  const limit = Math.max(1, Math.min(50, Math.floor(query.limit ?? ROOM_PAGE_SIZE)));

  if (isSupabaseConfigured()) {
    const rpc = await callServerRpc<RoomListRpcRow[]>('room_list_public_v2', {
      p_limit: limit,
      p_cursor: query.cursor ?? null,
      p_search: query.search?.trim() || null,
      p_topic: query.mode === 'jogos' ? null : (query.topic ?? null),
      p_sort: query.mode === 'jogos' ? 'jogos' : query.sort,
      p_blocked_uids: [...(query.blockedUids ?? [])].map(Number).filter(Number.isFinite),
    });
    throwIfAborted(options.signal);
    if (rpc.status === 'ok') {
      const rows = Array.isArray(rpc.data) ? rpc.data : [];
      const giftTotals = new Map<string, { total: number; count: number }>();
      for (const row of rows) {
        if (row.has_password === true) continue;
        giftTotals.set(row.id, {
          total: Number(row.gift_total) || 0,
          count: Number(row.gift_count) || 0,
        });
      }
      const last = rows[rows.length - 1];
      return {
        rooms: rows.map(rpcRowToRoom),
        giftTotals,
        nextCursor: last?.next_cursor ?? null,
        hasMore: Boolean(last?.has_more && last?.next_cursor),
        source: 'rpc-v2',
        fetchedAt: Date.now(),
      };
    }
    if (rpc.status === 'refused') {
      throw new Error('Não consegui carregar as salas agora.');
    }
    // missing/unverified: servidor atual, caminho legado abaixo.
  }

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
