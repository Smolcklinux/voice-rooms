/**
 * Arte congelada do DONO vista por TERCEIROS (regra Gabriel
 * 2026-12-23, lote complementar da loja 097): arte nova do slot não
 * muda quem já comprou — nem na tela dos outros (sala/cadeira,
 * perfil alheio, listas). O servidor já expõe o snapshot por
 * shop_frame_art_owned(p_uid); aqui fica só a lógica pura (sem
 * catálogo, sem rede) para teste direto no Node:
 * - decisão snapshot × arte atual da vitrine;
 * - cache por uid com dedupe, teto de concorrência e TTL, para uma
 *   sala cheia não virar N+1 descontrolado (1 RPC por dono, no
 *   máximo 4 em voo, reaproveitada entre cadeiras/listas/perfil).
 *
 * Fallback honesto: sem snapshot (posse legada/grant de painel),
 * snapshot igual à arte atual, RPC ausente ou erro => arte atual
 * da vitrine. Nunca quebra o avatar: quem chama sempre tem um id
 * renderizável (o slot) para desenhar enquanto resolve ou se falhar.
 */

/** Identidade da arte de um slot (mesma forma de ShopFrameArt). */
export interface OwnerFrameArt {
  imageUrl: string | null;
  sourceFrameId: string | null;
  frameScale: number;
  frameCenter: [number, number];
}

/** Snapshot de um slot comprado por um dono (shop_frame_art_owned). */
export interface OwnerFrameSnapshot {
  slotId: string;
  name: string;
  artKind: 'base' | 'image' | 'source';
  art: OwnerFrameArt;
}

/** Id sintético da arte congelada de um dono no registro do cliente:
 * existe só para o AvatarBadge resolver `<slot>#dono-<uid>`; nunca é
 * equipado, nunca viaja no wire/banco (sanitizadores recusam '#'). */
export function ownerArtFrameId(uid: string | number, slotId: string): string {
  return `${slotId}#dono-${uid}`;
}

export function isSyntheticFrameId(frameId?: string | null): boolean {
  return Boolean(frameId && frameId.includes('#'));
}

/** UID canônico (sem zero à esquerda, sem sinal): o mesmo critério
 * das RPCs/painel. Inválido => não busca snapshot. */
export function canonicalOwnerUid(uid: string | number | null | undefined): string | null {
  if (uid === null || uid === undefined) return null;
  const s = String(uid);
  return /^[1-9]\d*$/.test(s) ? s : null;
}

/**
 * O snapshot difere da arte atual da vitrine?
 * - imagem/fonte diferentes => difere (é a troca de arte do slot);
 * - os dois "base" (sem imagem/fonte) => mesma arte original do
 *   catálogo, mesmo que escala/centro divirjam: o snapshot base sem
 *   override grava o sentinela 160/[50,50] do servidor, que não é
 *   geometria da arte — tratar como diferença criaria sintético à toa;
 * - mesma imagem/fonte com escala/centro diferentes => difere
 *   (encaixe faz parte do que o comprador veste).
 */
export function snapshotDiffersFromCurrent(
  snapshot: OwnerFrameArt,
  current: OwnerFrameArt,
): boolean {
  if (snapshot.imageUrl !== current.imageUrl) return true;
  if (snapshot.sourceFrameId !== current.sourceFrameId) return true;
  if (!snapshot.imageUrl && !snapshot.sourceFrameId) return false;
  return snapshot.frameScale !== current.frameScale
    || snapshot.frameCenter[0] !== current.frameCenter[0]
    || snapshot.frameCenter[1] !== current.frameCenter[1];
}

export type OwnerArtDecision =
  | { kind: 'snapshot'; snapshot: OwnerFrameSnapshot }
  | { kind: 'current' };

/** Decisão de desenho para terceiros: snapshot só quando existe e
 * difere da vitrine; qualquer outro caso é a arte atual. */
export function decideOwnerArt(
  snapshot: OwnerFrameSnapshot | null | undefined,
  current: OwnerFrameArt,
): OwnerArtDecision {
  if (!snapshot) return { kind: 'current' };
  return snapshotDiffersFromCurrent(snapshot.art, current)
    ? { kind: 'snapshot', snapshot }
    : { kind: 'current' };
}

/* ---------------- cache por uid (anti N+1) ---------------- */

export interface OwnerArtCacheOptions {
  /** Validade de uma leitura boa (snapshot é imutável por compra;
   * TTL curto cobre recompra vencida pegando arte nova). */
  ttlMs?: number;
  /** Validade de uma falha/ausência: não martela a RPC a cada
   * render, mas volta a tentar logo (rede voltou, RPC subiu). */
  errorTtlMs?: number;
  /** RPCs simultâneas no máximo; o resto espera na fila. */
  maxConcurrent?: number;
  /** Donos guardados no máximo (LRU simples por ordem de uso). */
  maxEntries?: number;
  now?: () => number;
}

export type OwnerArtFetchResult =
  | { status: 'server'; frames: OwnerFrameSnapshot[] }
  | { status: 'missing' | 'failed' };

interface CacheEntry {
  /** null = sem snapshot conhecido (legado/erro/ausente): fallback. */
  bySlot: Map<string, OwnerFrameSnapshot> | null;
  expiresAt: number;
}

/**
 * Cache de snapshots por uid. `get(uid)` resolve para o mapa
 * slot->snapshot do dono, ou null quando não há snapshot conhecido
 * (sem linha, RPC ausente ou erro) — quem chama cai para a arte
 * atual. Nunca rejeita: erro de RPC não quebra tela nenhuma.
 * Chamadas simultâneas para o mesmo uid dividem a mesma promessa;
 * uids diferentes respeitam o teto de concorrência (fila FIFO).
 */
export function createOwnerArtCache(
  fetchOwned: (uid: string) => Promise<OwnerArtFetchResult>,
  options: OwnerArtCacheOptions = {},
) {
  const ttlMs = options.ttlMs ?? 120_000;
  const errorTtlMs = options.errorTtlMs ?? 30_000;
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 4);
  const maxEntries = Math.max(1, options.maxEntries ?? 256);
  const now = options.now ?? Date.now;

  const entries = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<Map<string, OwnerFrameSnapshot> | null>>();
  let running = 0;
  const queue: (() => void)[] = [];

  function pump(): void {
    while (running < maxConcurrent && queue.length > 0) {
      const next = queue.shift()!;
      running += 1;
      next();
    }
  }

  function store(uid: string, entry: CacheEntry): void {
    entries.delete(uid);
    entries.set(uid, entry);
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value as string;
      entries.delete(oldest);
    }
  }

  async function fetchQueued(uid: string): Promise<Map<string, OwnerFrameSnapshot> | null> {
    await new Promise<void>((resolve) => {
      queue.push(resolve);
      pump();
    });
    try {
      const result = await fetchOwned(uid);
      if (result.status === 'server') {
        const bySlot = new Map(result.frames.map((f) => [f.slotId, f]));
        store(uid, { bySlot, expiresAt: now() + ttlMs });
        return bySlot;
      }
      store(uid, { bySlot: null, expiresAt: now() + errorTtlMs });
      return null;
    } catch {
      // Erro de RPC/rede: fallback honesto, sem rejeitar para a tela.
      store(uid, { bySlot: null, expiresAt: now() + errorTtlMs });
      return null;
    } finally {
      running -= 1;
      pump();
    }
  }

  return {
    get(uidRaw: string | number | null | undefined): Promise<Map<string, OwnerFrameSnapshot> | null> {
      const uid = canonicalOwnerUid(uidRaw);
      if (!uid) return Promise.resolve(null);
      const hit = entries.get(uid);
      if (hit && hit.expiresAt > now()) {
        // LRU: uso recente vai para o fim.
        entries.delete(uid);
        entries.set(uid, hit);
        return Promise.resolve(hit.bySlot);
      }
      const pending = inflight.get(uid);
      if (pending) return pending;
      const promise = fetchQueued(uid).finally(() => {
        inflight.delete(uid);
      });
      inflight.set(uid, promise);
      return promise;
    },
    /** Só para teste/diagnóstico: tamanhos atuais do cache/fila. */
    stats(): { entries: number; inflight: number; queued: number; running: number } {
      return { entries: entries.size, inflight: inflight.size, queued: queue.length, running };
    },
  };
}

export type OwnerArtCache = ReturnType<typeof createOwnerArtCache>;
