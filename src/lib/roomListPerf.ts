import type { RoomInfo } from './types';
import { filterGameCinemaRooms, isRoomSuspended } from './festaGames.ts';
import { isOfficialRoom, isOfficialRoomOpen } from './officialRooms.ts';

/**
 * Desempenho da lista de salas (Festa/Planeta).
 *
 * A tela nunca precisa desenhar centenas de cartões de uma vez: a
 * consulta pede uma página pequena, a rolagem pede a próxima e o
 * cursor diz onde parou. Enquanto a RPC paginada proposta não está
 * no servidor, o mesmo contrato pagina a lista legada (teto atual de
 * 100) neste aparelho — sem fingir que isso já economiza o servidor.
 */
export const ROOM_PAGE_SIZE = 24;
export const ROOM_SEARCH_DEBOUNCE_MS = 300;
export const ROOM_CACHE_TTL_MS = 5 * 60 * 1000;
export const ROOM_GIFT_TOTALS_TTL_MS = 60 * 1000;
export const ROOM_REALTIME_COALESCE_MS = 2500;

export type RoomListSort = 'calor' | 'riqueza' | 'popular' | 'novatos';
export type RoomListMode = 'popularidade' | 'jogos';

export interface RoomListQuery {
  mode: RoomListMode;
  sort: RoomListSort;
  /** Tema da categoria; ausente = todas. Jogos ignora categoria. */
  topic?: string;
  search?: string;
  limit?: number;
  cursor?: string | null;
  /** Só para o fallback local filtrar privada alheia/suspensa. */
  viewerUid?: string;
  blockedUids?: ReadonlySet<string>;
}

export interface RoomListPage {
  rooms: RoomInfo[];
  giftTotals: Map<string, { total: number; count: number }>;
  nextCursor: string | null;
  hasMore: boolean;
  /** rpc-v2 = página veio do servidor; legacy = página local. */
  source: 'rpc-v2' | 'legacy';
  fetchedAt: number;
}

interface RoomCursor {
  /** Valor principal da ordenação na última sala da página. */
  score: number;
  /** Desempate da ordenação (calor ou participantes). */
  secondary: number;
  createdAt: number;
  code: string;
}

export function foldRoomSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .slice(0, 80);
}

export function roomHeatScore(room: RoomInfo, giftTotal = 0): number {
  return giftTotal + (room.participants ?? 0) * 25;
}

function giftTotalOf(
  room: RoomInfo,
  totals: ReadonlyMap<string, { total: number; count: number }>,
): number {
  return room.dbId ? (totals.get(room.dbId)?.total ?? 0) : 0;
}

function sortScore(
  room: RoomInfo,
  query: RoomListQuery,
  totals: ReadonlyMap<string, { total: number; count: number }>,
): number {
  if (query.mode === 'jogos' || query.sort === 'popular') return room.participants ?? 0;
  if (query.sort === 'riqueza') return giftTotalOf(room, totals);
  if (query.sort === 'novatos') return room.createdAt;
  // Em Alta: gente agora manda; calor total desempata na comparação.
  return room.participants ?? 0;
}

function compareRooms(
  a: RoomInfo,
  b: RoomInfo,
  query: RoomListQuery,
  totals: ReadonlyMap<string, { total: number; count: number }>,
): number {
  const score = sortScore(b, query, totals) - sortScore(a, query, totals);
  if (score !== 0) return score;
  if (query.mode !== 'jogos' && query.sort === 'calor') {
    const heat = roomHeatScore(b, giftTotalOf(b, totals)) - roomHeatScore(a, giftTotalOf(a, totals));
    if (heat !== 0) return heat;
  }
  if (query.mode !== 'jogos' && query.sort === 'riqueza') {
    const people = (b.participants ?? 0) - (a.participants ?? 0);
    if (people !== 0) return people;
  }
  return b.createdAt - a.createdAt || a.code.localeCompare(b.code);
}

export function encodeRoomCursor(
  room: RoomInfo,
  query: RoomListQuery,
  totals: ReadonlyMap<string, { total: number; count: number }> = new Map(),
): string {
  const cursor: RoomCursor = {
    score: sortScore(room, query, totals),
    secondary: secondaryScore(room, query, totals),
    createdAt: room.createdAt,
    code: room.code,
  };
  const json = JSON.stringify(cursor);
  if (typeof btoa === 'function') {
    return btoa(unescape(encodeURIComponent(json)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }
  return (globalThis as { Buffer?: { from: (value: string, encoding: string) => { toString: (encoding: string) => string } } }).Buffer!.from(json, 'utf8').toString('base64url');
}

export function decodeRoomCursor(value: string | null | undefined): RoomCursor | null {
  if (!value) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const json =
      typeof atob === 'function'
        ? decodeURIComponent(escape(atob(normalized)))
        : (globalThis as { Buffer?: { from: (value: string, encoding: string) => { toString: (encoding: string) => string } } }).Buffer!.from(value, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as Partial<RoomCursor>;
    if (
      !Number.isFinite(parsed.score) ||
      !Number.isFinite(parsed.createdAt) ||
      typeof parsed.code !== 'string' ||
      !parsed.code
    ) {
      return null;
    }
    return {
      score: Number(parsed.score),
      secondary: Number.isFinite(parsed.secondary) ? Number(parsed.secondary) : 0,
      createdAt: Number(parsed.createdAt),
      code: parsed.code.slice(0, 12).toUpperCase(),
    };
  } catch {
    return null;
  }
}

function secondaryScore(
  room: RoomInfo,
  query: RoomListQuery,
  totals: ReadonlyMap<string, { total: number; count: number }>,
): number {
  if (query.mode !== 'jogos' && query.sort === 'calor') {
    return roomHeatScore(room, giftTotalOf(room, totals));
  }
  if (query.mode !== 'jogos' && query.sort === 'riqueza') return room.participants ?? 0;
  return 0;
}

function isAfterCursor(
  room: RoomInfo,
  cursor: RoomCursor,
  query: RoomListQuery,
  totals: ReadonlyMap<string, { total: number; count: number }>,
): boolean {
  const score = sortScore(room, query, totals);
  if (score !== cursor.score) return score < cursor.score;
  const secondary = secondaryScore(room, query, totals);
  if (secondary !== cursor.secondary) return secondary < cursor.secondary;
  if (room.createdAt !== cursor.createdAt) return room.createdAt < cursor.createdAt;
  return room.code.localeCompare(cursor.code) > 0;
}

/**
 * Filtra/ordena/pagina uma lista já carregada. É o caminho legado e
 * também a simulação local de muitas salas: o custo de desenhar fica
 * limitado à página, mesmo com milhares de registros em memória.
 */
export function pageRoomsLocally(
  allRooms: readonly RoomInfo[],
  query: RoomListQuery,
  giftTotals: ReadonlyMap<string, { total: number; count: number }> = new Map(),
  now = Date.now(),
): Omit<RoomListPage, 'source' | 'fetchedAt'> {
  const limit = Math.max(1, Math.min(50, Math.floor(query.limit ?? ROOM_PAGE_SIZE)));
  const search = foldRoomSearch(query.search ?? '');
  const blocked = query.blockedUids ?? new Set<string>();

  const privacySafe = allRooms.map((room) =>
    room.hasPassword && room.hostUid !== query.viewerUid ? { ...room, participants: 0 } : room,
  );
  let visible = privacySafe.filter(
    (room) =>
      !isRoomSuspended(room, now) &&
      // Oficial fechada some de toda lista (Festa/Planeta/Jogos),
      // inclusive para donos: aberta ela entra na lista normal,
      // fechada só se inspeciona pelo comando/painel.
      (!isOfficialRoom(room) || isOfficialRoomOpen(room)) &&
      !blocked.has(room.hostUid ?? '') &&
      (!room.isPrivate || room.hostUid === query.viewerUid),
  );
  if (search) {
    visible = visible.filter(
      (room) =>
        foldRoomSearch(room.name).includes(search) ||
        foldRoomSearch(room.topic).includes(search) ||
        foldRoomSearch(room.hostName).includes(search) ||
        foldRoomSearch(room.code).includes(search),
    );
  }
  if (query.mode === 'jogos') {
    visible = filterGameCinemaRooms(visible, now);
  } else if (query.topic) {
    visible = visible.filter((room) => room.topic === query.topic);
  }

  const sorted = [...visible].sort((a, b) => compareRooms(a, b, query, giftTotals));
  const cursor = decodeRoomCursor(query.cursor);
  const afterCursor = cursor
    ? sorted.filter((room) => isAfterCursor(room, cursor, query, giftTotals))
    : sorted;
  // Pede um a mais só em memória para saber se existe próxima página
  // sem desenhar nem anunciar total inventado.
  const window = afterCursor.slice(0, limit + 1);
  const rooms = window.slice(0, limit);
  const hasMore = window.length > limit;
  const pageGiftTotals = new Map<string, { total: number; count: number }>();
  for (const room of rooms) {
    if (room.dbId && giftTotals.has(room.dbId) && !(room.hasPassword && room.hostUid !== query.viewerUid)) pageGiftTotals.set(room.dbId, giftTotals.get(room.dbId)!);
  }
  return {
    rooms,
    giftTotals: pageGiftTotals,
    nextCursor: hasMore && rooms.length > 0 ? encodeRoomCursor(rooms[rooms.length - 1], query, giftTotals) : null,
    hasMore,
  };
}

function sameRoom(a: RoomInfo, b: RoomInfo): boolean {
  return (
    a.code === b.code &&
    a.name === b.name &&
    a.topic === b.topic &&
    a.color === b.color &&
    a.isPrivate === b.isPrivate &&
    a.hasPassword === b.hasPassword &&
    a.hostName === b.hostName &&
    a.hostUid === b.hostUid &&
    a.createdAt === b.createdAt &&
    a.participants === b.participants &&
    a.coverUrl === b.coverUrl &&
    a.liveActivity === b.liveActivity &&
    a.liveActivityAt === b.liveActivityAt &&
    a.seatCount === b.seatCount &&
    a.roomBannedUntil === b.roomBannedUntil &&
    a.dbId === b.dbId &&
    a.announcement === b.announcement &&
    a.language === b.language &&
    a.vibe === b.vibe &&
    a.cover === b.cover &&
    a.roomBanReason === b.roomBanReason &&
    a.stageInviteOnly === b.stageInviteOnly &&
    a.canEnter === b.canEnter &&
    a.legacyCode === b.legacyCode &&
    a.officialKind === b.officialKind &&
    a.officialIsOpen === b.officialIsOpen &&
    a.welcomeMessage === b.welcomeMessage &&
    JSON.stringify(a.tags ?? []) === JSON.stringify(b.tags ?? [])
  );
}

/**
 * Junta páginas/atualizações sem duplicar e reaproveitando o objeto
 * da sala que não mudou — cartão memoizado não redesenha à toa.
 */
export function mergeRoomPages(
  currentIn: readonly RoomInfo[],
  incomingIn: readonly RoomInfo[],
  replaceFirstPage = false,
  incomingHasMore = true,
): RoomInfo[] {
  // Oficial fechada nunca volta pela cauda/cache da lista: se a
  // página fresca não traz a oficial (fechou), a cópia velha com
  // officialIsOpen=true da cauda também sai.
  const notClosedOfficial = (room: RoomInfo) =>
    !isOfficialRoom(room) || isOfficialRoomOpen(room);
  const incoming = incomingIn.filter(notClosedOfficial);
  const incomingOfficialCodes = new Set(
    incomingIn.filter((room) => isOfficialRoom(room)).map((room) => room.code),
  );
  // Na reconciliação da 1ª página, oficial que a página fresca não
  // traz sai da cauda: ela pode ter fechado (a cópia velha dizia
  // aberta). Aberta além da 1ª página volta ao rolar para ela.
  const current = currentIn.filter(
    (room) => notClosedOfficial(room)
      && !(replaceFirstPage && isOfficialRoom(room) && !incomingOfficialCodes.has(room.code)),
  );
  if (!replaceFirstPage) {
    const byCode = new Map(current.map((room) => [room.code, room]));
    const out = [...current];
    for (const room of incoming) {
      const existing = byCode.get(room.code);
      if (!existing) {
        byCode.set(room.code, room);
        out.push(room);
      } else if (!sameRoom(existing, room)) {
        const at = out.findIndex((item) => item.code === room.code);
        if (at >= 0) out[at] = { ...existing, ...room };
      }
    }
    return out;
  }

  const currentByCode = new Map(current.map((room) => [room.code, room]));
  const incomingCodes = new Set(incoming.map((room) => room.code));
  const first = incoming.map((room) => {
    const existing = currentByCode.get(room.code);
    return existing && sameRoom(existing, room) ? existing : room;
  });
  // Reconcilia sem crescer: com uma página só, a fresca substitui tudo
  // (sala apagada some). Com páginas roladas, mantém no máximo o total
  // já carregado — churn no topo nunca acumula centenas de cartões.
  if (!incomingHasMore || current.length <= incoming.length) return first;
  const tail = current.filter((room) => !incomingCodes.has(room.code));
  return [...first, ...tail].slice(0, current.length);
}

/** Miniatura certa para o cartão: capa 800px não entra num selo de 76px. */
export function roomCoverThumbUrl(url: string | undefined, width = 192): string | undefined {
  if (!url || !/^https:\/\//i.test(url)) return undefined;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return undefined; }
  if (parsed.hostname !== 'res.cloudinary.com') return url;
  const marker = '/upload/';
  const at = parsed.pathname.indexOf(marker);
  if (at === -1) return url;
  const rest = parsed.pathname.slice(at + marker.length);
  const firstSegment = rest.split('/')[0] ?? '';
  // Só remove transformação conhecida; pasta tipo img_2024/ fica intacta.
  const isTransform = /(^|,)(w|h|c|f|q|e|g|ar|dpr)_[^,/]+/.test(firstSegment) && !/^v\d+$/.test(firstSegment);
  const withoutTransform = isTransform ? rest.slice(rest.indexOf('/') + 1) : rest;
  return `${parsed.origin}${parsed.pathname.slice(0, at + marker.length)}w_${width},h_${width},c_fill,f_auto,q_auto/${withoutTransform}`;
}

export interface RoomListCacheEntry {
  key: string;
  page: RoomListPage;
  savedAt: number;
}

const memoryCache = new Map<string, RoomListCacheEntry>();

export function roomListCacheKey(uid: string, query: RoomListQuery): string {
  return [
    uid,
    query.mode,
    query.sort,
    query.topic ?? '',
    foldRoomSearch(query.search ?? ''),
  ].join('|');
}

function safeCachedRooms(rooms: readonly RoomInfo[], uid: string): RoomInfo[] {
  // Cache nunca ressuscita sala privada de outra conta, suspensa,
  // oficial fechada (officialIsOpen velho não reabre a sala) nem
  // fantasma só-local: sem dbId e sem ser oficial, não foi
  // confirmada pelo servidor e não lista (2026-12-26).
  return rooms.filter(
    (room) => !isRoomSuspended(room)
      && (Boolean(room.dbId) || isOfficialRoom(room))
      && (!isOfficialRoom(room) || isOfficialRoomOpen(room))
      && (!room.isPrivate || room.hostUid === uid),
  ).slice(0, ROOM_PAGE_SIZE);
}

/**
 * Cache da lista: stale-while-revalidate.
 *
 * O TTL é janela de frescor, não prazo de validade da tela: cache
 * vencido continua aparecendo na hora ao voltar/recarregar (skeleton
 * é só para carga fria, sem cache nenhum) e a rede reconcilia em
 * segundo plano. Persistir em localStorage (não sessionStorage) faz
 * recarregar/reabrir o app também abrir com a lista; só salas
 * públicas são gravadas no aparelho, busca fica só em memória e
 * página vazia apaga a entrada em vez de virar "cache" sem salas.
 */
export const ROOM_CACHE_MAX_STALE_MS = 24 * 60 * 60 * 1000;
const ROOM_CACHE_STORAGE_PREFIX = 'fallou.rooms.page.';
const ROOM_CACHE_MAX_ENTRIES = 12;

export function isRoomListCacheFresh(savedAt: number, now = Date.now()): boolean {
  return now - savedAt <= ROOM_CACHE_TTL_MS;
}

/** Limpa só a memória (recarregar de verdade lê do aparelho). */
export function clearRoomListMemoryCache(): void {
  memoryCache.clear();
}

function parseCachedPage(raw: string | null, uid: string, now: number): { page: RoomListPage; savedAt: number } | null {
  if (!raw) return null;
  const parsed = JSON.parse(raw) as {
    savedAt: number;
    rooms: RoomInfo[];
    giftTotals: [string, { total: number; count: number }][];
    nextCursor: string | null;
    hasMore: boolean;
    source: RoomListPage['source'];
    fetchedAt: number;
  };
  if (
    !parsed ||
    !Number.isFinite(parsed.savedAt) ||
    now - parsed.savedAt > ROOM_CACHE_MAX_STALE_MS ||
    !Array.isArray(parsed.rooms)
  ) return null;
  const shaped = parsed.rooms.filter(
    (room) =>
      room &&
      typeof room.code === 'string' && room.code &&
      typeof room.name === 'string' && room.name &&
      typeof room.topic === 'string' &&
      typeof room.hostName === 'string' &&
      Number.isFinite(room.createdAt),
  );
  if (parsed.rooms.length > 0 && shaped.length === 0) return null;
  return {
    savedAt: parsed.savedAt,
    page: {
      rooms: safeCachedRooms(shaped, uid),
      giftTotals: new Map(parsed.giftTotals ?? []),
      nextCursor: parsed.nextCursor ?? null,
      hasMore: Boolean(parsed.hasMore),
      source: parsed.source === 'rpc-v2' ? 'rpc-v2' : 'legacy',
      fetchedAt: parsed.fetchedAt || parsed.savedAt,
    },
  };
}

export function readRoomListCache(uid: string, query: RoomListQuery): RoomListPage | null {
  const key = roomListCacheKey(uid, query);
  const now = Date.now();
  const memory = memoryCache.get(key);
  if (memory && now - memory.savedAt <= ROOM_CACHE_MAX_STALE_MS) {
    return { ...memory.page, rooms: safeCachedRooms(memory.page.rooms, uid) };
  }
  const readStored = (candidateKey: string) => {
    // localStorage primeiro; sessionStorage é legado da versão anterior.
    // Corrompido num cofre não impede tentar o outro.
    for (const storage of [localStorage, sessionStorage]) {
      try {
        const stored = parseCachedPage(storage.getItem(`${ROOM_CACHE_STORAGE_PREFIX}${candidateKey}`), uid, now);
        if (stored) return stored;
      } catch { /* tenta o próximo cofre */ }
    }
    return null;
  };
  let stored = readStored(key);
  if (!stored && query.mode === 'popularidade' && !foldRoomSearch(query.search ?? '')) {
    // Planeta grava 'popular' e Festa lê 'calor' (e vice-versa): a
    // primeira entrada numa tela reaproveita as salas já conhecidas
    // da outra ordenação e reconcilia — sem skeleton à toa.
    const siblingSort = query.sort === 'calor' ? 'popular' : query.sort === 'popular' ? 'calor' : null;
    if (siblingSort) {
      const siblingKey = roomListCacheKey(uid, { ...query, sort: siblingSort });
      const siblingMemory = memoryCache.get(siblingKey);
      if (siblingMemory && now - siblingMemory.savedAt <= ROOM_CACHE_MAX_STALE_MS) {
        return { ...siblingMemory.page, rooms: safeCachedRooms(siblingMemory.page.rooms, uid) };
      }
      stored = readStored(siblingKey);
    }
  }
  if (!stored) return null;
  memoryCache.set(key, { key, page: stored.page, savedAt: stored.savedAt });
  return stored.page;
}

function pruneRoomListStorage(): void {
  try {
    const entries: { key: string; savedAt: number }[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(ROOM_CACHE_STORAGE_PREFIX)) continue;
      let savedAt = 0;
      try { savedAt = Number(JSON.parse(localStorage.getItem(key) ?? '{}').savedAt) || 0; } catch { savedAt = 0; }
      entries.push({ key, savedAt });
    }
    entries.sort((a, b) => b.savedAt - a.savedAt);
    for (const entry of entries.slice(ROOM_CACHE_MAX_ENTRIES)) localStorage.removeItem(entry.key);
  } catch {
    // Cache é atalho, nunca requisito para a lista funcionar.
  }
}

export function writeRoomListCache(uid: string, query: RoomListQuery, page: RoomListPage): void {
  const key = roomListCacheKey(uid, query);
  const safePage = { ...page, rooms: safeCachedRooms(page.rooms, uid) };
  if (safePage.rooms.length === 0) {
    // Página vazia confirmada apaga o cache: sala que sumiu não
    // ressuscita e "cache vazio" não esconde o skeleton da carga fria.
    memoryCache.delete(key);
    try {
      localStorage.removeItem(`${ROOM_CACHE_STORAGE_PREFIX}${key}`);
      sessionStorage.removeItem(`${ROOM_CACHE_STORAGE_PREFIX}${key}`);
    } catch { /* atalho */ }
    return;
  }
  memoryCache.set(key, { key, page: safePage, savedAt: Date.now() });
  // Busca não persiste termo nem resultado no aparelho; voltar dentro
  // da sessão usa a memória acima.
  if (foldRoomSearch(query.search ?? '')) return;
  try {
    const publicRooms = safePage.rooms.filter((room) => !room.isPrivate);
    if (publicRooms.length === 0) return;
    const publicIds = new Set(publicRooms.map((room) => room.dbId).filter(Boolean));
    localStorage.setItem(
      `${ROOM_CACHE_STORAGE_PREFIX}${key}`,
      JSON.stringify({
        savedAt: Date.now(),
        // No aparelho só sala pública (e totais dela): privada própria
        // e seus presentes ficam só em memória.
        rooms: publicRooms,
        giftTotals: [...safePage.giftTotals.entries()].filter(([id]) => publicIds.has(id)),
        nextCursor: safePage.nextCursor,
        hasMore: safePage.hasMore,
        source: safePage.source,
        fetchedAt: safePage.fetchedAt,
      }),
    );
    try { sessionStorage.removeItem(`${ROOM_CACHE_STORAGE_PREFIX}${key}`); } catch { /* legado */ }
    pruneRoomListStorage();
  } catch {
    // Cache é atalho, nunca requisito para a lista funcionar.
  }
}

/** Quantos cartões desenhar agora sem travar celular fraco. */
export function nextRoomRenderCount(current: number, total: number): number {
  return Math.min(total, Math.max(ROOM_PAGE_SIZE, current + ROOM_PAGE_SIZE));
}
