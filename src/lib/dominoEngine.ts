/**
 * Dominó Fallou — engine pura das regras da proposta da mesa 93
 * (duplas na mesma sala). Esta engine NÃO é a autoridade: quem manda
 * é o servidor (migração 090, RPCs security definer com estado
 * redigido). Aqui ficam as regras compartilhadas para a interface
 * prever jogadas (JOGA/NÃO JOGA, pontas) e para os testes provarem
 * a regra sem banco. Nenhuma mão alheia passa por este arquivo no
 * cliente: o estado que a tela recebe já vem redigido do servidor e
 * `sanitizeDominoState` descarta qualquer mão que não seja a minha.
 *
 * Regras (proposta aprovada para construção):
 * - Duplo-6 (28 pedras), 6 para cada um, 4 dormem, SEM compra.
 * - Duplas: cadeiras 0+2 = A (losango violeta, NÓS) × 1+3 = B
 *   (círculo ciano, ELES). Parceiro é quem está em frente.
 * - Saída forçada em toda mão: 6|6 de quem tiver, senão maior
 *   duplo, senão maior pedra (servidor escolhe quem abre e a pedra).
 * - Passa só quem não tem encaixe em nenhuma ponta.
 * - Meta 100 (padrão) ou 50 (partida rápida), escolhida só pelo
 *   dono da sala ao abrir a mesa e travada; revanche só sentado
 *   pede, placar zera e a meta só muda se quem pede é o dono.
 * - Batida (mão vazia): pontos = pedras restantes dos ADVERSÁRIOS
 *   (parceiro não conta) + bônus único, só o maior:
 *   carroça +10, lá-e-lô +20, cruzada +30.
 * - Travada (ninguém encaixa): vence a dupla de menor soma nas mãos
 *   e marca a diferença, sem bônus; empate anula a mão.
 * - Turno de 30 s (o relógio é do servidor; aqui só a constante).
 * - Sem aposta; torcida grátis. Ouro leve só no fim por meta
 *   (+10 terminar, +5 dupla vencedora; tetos 40/dia Dominó e
 *   300/dia geral) e só para quem jogou manualmente: mínimo de
 *   6 jogadas manuais e maioria manual — timeout/bot/polling
 *   não contam (anti-AFK).
 */

export type DominoTeam = 'A' | 'B';
export type DominoSide = 'left' | 'right';
export type DominoTile = readonly [number, number];

export const DOMINO_TURN_SECONDS = 30;
export const DOMINO_INVITE_SECONDS = 30;
export const DOMINO_RECONNECT_SECONDS = 180;
export const DOMINO_HAND_SIZE = 6;
export const DOMINO_SLEEP_SIZE = 4;
export const DOMINO_MIN_HUMANS = 2;
export const DOMINO_METAS = [50, 100] as const;
export const DOMINO_GOLD_FINISH = 10;
export const DOMINO_GOLD_WINNER_BONUS = 5;
export const DOMINO_GOLD_DAY_CAP = 40;
export const DOMINO_GOLD_GENERAL_DAY_CAP = 300;
export const DOMINO_GOLD_MIN_MANUAL = 6;
export type DominoMeta = (typeof DOMINO_METAS)[number];

export const teamOfSeat = (seat: number): DominoTeam => (seat % 2 === 0 ? 'A' : 'B');
export const partnerSeat = (seat: number): number => (seat + 2) % 4;
export const tileKey = (t: DominoTile): string => `${Math.min(t[0], t[1])}|${Math.max(t[0], t[1])}`;
export const tilePips = (t: DominoTile): number => t[0] + t[1];
export const isDouble = (t: DominoTile): boolean => t[0] === t[1];

export function fullSet(): DominoTile[] {
  const tiles: DominoTile[] = [];
  for (let a = 0; a <= 6; a += 1) for (let b = a; b <= 6; b += 1) tiles.push([a, b]);
  return tiles;
}

export interface PlacedTile {
  /** Pedra orientada na cadeia: `a` encosta no vizinho anterior. */
  a: number;
  b: number;
  bySeat: number;
}

export interface DominoEnds {
  left: number | null;
  right: number | null;
}

export function chainEnds(chain: readonly PlacedTile[]): DominoEnds {
  if (chain.length === 0) return { left: null, right: null };
  return { left: chain[0].a, right: chain[chain.length - 1].b };
}

/** Em quais pontas a pedra encaixa (mesa vazia: as duas valem uma só). */
export function legalSides(
  tile: DominoTile, ends: DominoEnds, forcedTile?: DominoTile | null,
): DominoSide[] {
  if (ends.left === null || ends.right === null) {
    // Mesa vazia: só a pedra da saída forçada joga.
    if (forcedTile && tileKey(tile) !== tileKey(forcedTile)) return [];
    return ['left'];
  }
  const sides: DominoSide[] = [];
  if (tile[0] === ends.left || tile[1] === ends.left) sides.push('left');
  if (tile[0] === ends.right || tile[1] === ends.right) sides.push('right');
  return sides;
}

export function handHasMove(
  hand: readonly DominoTile[], ends: DominoEnds,
  forcedTile?: DominoTile | null,
): boolean {
  return hand.some((t) => legalSides(t, ends, forcedTile).length > 0);
}

/**
 * Saída forçada da mão: maior duplo distribuído (6|6 primeiro);
 * sem duplo nas mãos, a maior pedra (soma, desempate maior ponta).
 * Espelho da escolha do servidor em domino_deal.
 */
export function forcedOpening(
  hands: readonly (readonly DominoTile[])[],
): { seat: number; tile: DominoTile } | null {
  let bestSeat = -1;
  let bestTile: DominoTile | null = null;
  let bestScore = -1;
  hands.forEach((hand, seat) => {
    for (const tile of hand) {
      const score = isDouble(tile)
        ? 1000 + tile[0] * 10
        : tilePips(tile) * 10 + Math.max(tile[0], tile[1]);
      if (score > bestScore) {
        bestScore = score; bestSeat = seat; bestTile = tile;
      }
    }
  });
  return bestTile ? { seat: bestSeat, tile: bestTile } : null;
}

/** Orienta a pedra para encostar na ponta escolhida. */
export function orient(tile: DominoTile, side: DominoSide, ends: DominoEnds): PlacedTile | null {
  const end = side === 'left' ? ends.left : ends.right;
  if (end === null) return { a: tile[0], b: tile[1], bySeat: -1 };
  if (side === 'left') {
    // A ponta esquerda nova é o lado livre; o lado que encosta é `b`.
    if (tile[1] === end) return { a: tile[0], b: tile[1], bySeat: -1 };
    if (tile[0] === end) return { a: tile[1], b: tile[0], bySeat: -1 };
    return null;
  }
  if (tile[0] === end) return { a: tile[0], b: tile[1], bySeat: -1 };
  if (tile[1] === end) return { a: tile[1], b: tile[0], bySeat: -1 };
  return null;
}

export type DominoBonusKind = 'carroca' | 'la-e-lo' | 'cruzada' | null;

export interface DominoBonus {
  kind: DominoBonusKind;
  points: number;
}

/**
 * Bônus da batida, só o maior (sem acumular):
 * - cruzada +30: carroça que encaixa nas DUAS pontas (pontas iguais
 *   ao valor da carroça);
 * - lá-e-lô +20: pedra que encaixava nas duas pontas;
 * - carroça +10: última pedra é dupla.
 * `endsBefore` são as pontas ANTES da pedra final entrar.
 */
export function batidaBonus(finalTile: DominoTile, endsBefore: DominoEnds): DominoBonus {
  if (endsBefore.left === null || endsBefore.right === null) return { kind: null, points: 0 };
  const fitsLeft = finalTile[0] === endsBefore.left || finalTile[1] === endsBefore.left;
  const fitsRight = finalTile[0] === endsBefore.right || finalTile[1] === endsBefore.right;
  const dbl = isDouble(finalTile);
  if (dbl && fitsLeft && fitsRight) return { kind: 'cruzada', points: 30 };
  if (!dbl && fitsLeft && fitsRight) return { kind: 'la-e-lo', points: 20 };
  if (dbl) return { kind: 'carroca', points: 10 };
  return { kind: null, points: 0 };
}

export interface HandResult {
  kind: 'batida' | 'travada' | 'anulada';
  winnerTeam: DominoTeam | null;
  /** Pontos marcados pela dupla vencedora nesta mão. */
  points: number;
  bonus: DominoBonus;
  /** Soma das pedras restantes dos adversários (batida) p/ conta aberta. */
  opponentsPips: number;
  /** Soma por dupla (travada) p/ conta aberta. */
  teamPips: Record<DominoTeam, number>;
  bySeat: number | null;
}

const sumHand = (hand: readonly DominoTile[]): number =>
  hand.reduce((acc, t) => acc + tilePips(t), 0);

/** Conta da batida: adversários restantes + bônus único. */
export function scoreBatida(
  hands: readonly (readonly DominoTile[])[],
  bySeat: number,
  finalTile: DominoTile,
  endsBefore: DominoEnds,
): HandResult {
  const team = teamOfSeat(bySeat);
  const opponents = [0, 1, 2, 3].filter((s) => teamOfSeat(s) !== team);
  const opponentsPips = opponents.reduce((acc, s) => acc + sumHand(hands[s]), 0);
  const bonus = batidaBonus(finalTile, endsBefore);
  return {
    kind: 'batida',
    winnerTeam: team,
    points: opponentsPips + bonus.points,
    bonus,
    opponentsPips,
    teamPips: {
      A: sumHand(hands[0]) + sumHand(hands[2]),
      B: sumHand(hands[1]) + sumHand(hands[3]),
    },
    bySeat,
  };
}

/** Conta da travada: menor soma vence e marca a diferença; empate anula. */
export function scoreTravada(hands: readonly (readonly DominoTile[])[]): HandResult {
  const teamPips: Record<DominoTeam, number> = {
    A: sumHand(hands[0]) + sumHand(hands[2]),
    B: sumHand(hands[1]) + sumHand(hands[3]),
  };
  if (teamPips.A === teamPips.B) {
    return {
      kind: 'anulada', winnerTeam: null, points: 0,
      bonus: { kind: null, points: 0 }, opponentsPips: 0, teamPips, bySeat: null,
    };
  }
  const winnerTeam: DominoTeam = teamPips.A < teamPips.B ? 'A' : 'B';
  return {
    kind: 'travada',
    winnerTeam,
    points: Math.abs(teamPips.A - teamPips.B),
    bonus: { kind: null, points: 0 },
    opponentsPips: 0,
    teamPips,
    bySeat: null,
  };
}

/**
 * Escolha do bot (e do timeout): determinística e defensável —
 * livra-se da maior soma de pontos; em empate, prefere carroça;
 * depois a ponta que deixa o valor mais comum na própria mão.
 * O servidor usa a mesma heurística (migração 090).
 */
export function botChoice(
  hand: readonly DominoTile[],
  ends: DominoEnds,
  forcedTile?: DominoTile | null,
): { tile: DominoTile; side: DominoSide } | null {
  let best: { tile: DominoTile; side: DominoSide; score: number } | null = null;
  for (const tile of hand) {
    for (const side of legalSides(tile, ends, forcedTile)) {
      const placed = orient(tile, side, ends);
      if (!placed) continue;
      const newEnd = side === 'left' ? placed.a : placed.b;
      const support = hand.filter(
        (t) => t !== tile && (t[0] === newEnd || t[1] === newEnd),
      ).length;
      const score = tilePips(tile) * 10 + (isDouble(tile) ? 3 : 0) + support;
      if (!best || score > best.score) best = { tile, side, score };
    }
  }
  return best ? { tile: best.tile, side: best.side } : null;
}

/** Quem abre a mão: dono da pedra da saída forçada. */
export function openingSeat(hands: readonly (readonly DominoTile[])[]): number {
  return forcedOpening(hands)?.seat ?? 0;
}

/* ------------------------------------------------------------------ */
/* Estado redigido que a tela recebe do servidor                       */
/* ------------------------------------------------------------------ */

export type DominoStatus = 'lobby' | 'playing' | 'hand_end' | 'finished' | 'cancelled';

export interface DominoSeatView {
  seat: number;
  team: DominoTeam;
  uid: string | null;
  name: string;
  bot: boolean;
  /** Bot assumiu a cadeira de um humano ausente (selo BOT continua). */
  botControlled: boolean;
  avatarUrl: string | null;
  color: string;
  petId: string | null;
  frameId: string | null;
  handCount: number;
  /** Fim da mão: só adversários revelam (parceiro/própria não). */
  revealed: DominoTile[] | null;
  connected: boolean;
}

export interface DominoQueueView {
  uid: string;
  name: string;
  position: number;
}

export interface DominoInviteView {
  uid: string;
  name: string;
  seat: number;
  expiresAt: number;
}

export interface DominoGoldView {
  wanted: number;
  credited: number;
  eligible: boolean;
  manualMoves: number;
}

export interface DominoStateView {
  matchId: string;
  roomCode: string;
  status: DominoStatus;
  version: number;
  meta: DominoMeta;
  score: Record<DominoTeam, number>;
  handNumber: number;
  creatorUid: string;
  roomOwnerUid: string | null;
  isRoomOwner: boolean;
  matchEpoch: number;
  /** Pedra da saída forçada enquanto a mesa está vazia. */
  forcedTile: DominoTile | null;
  /** Pedra que abriu a mão (aro champanhe na cadeia). */
  openingTile: DominoTile | null;
  myManualMoves: number;
  myAutoMoves: number;
  goldMinManual: number;
  myGold: DominoGoldView | null;
  seats: DominoSeatView[];
  queue: DominoQueueView[];
  invites: DominoInviteView[];
  chain: PlacedTile[];
  ends: DominoEnds;
  sleepCount: number;
  turnSeat: number | null;
  turnEndsAt: number | null;
  /** Minha mão — a ÚNICA mão que este aparelho recebe. */
  myHand: DominoTile[];
  mySeat: number | null;
  myQueuePosition: number | null;
  lastResult: HandResult | null;
  winnerTeam: DominoTeam | null;
  cheer: Record<DominoTeam, number>;
  myCheer: DominoTeam | null;
  audienceCount: number;
  log: string;
  serverNow: number;
}

const isIntIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

function cleanTile(v: unknown): DominoTile | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [a, b] = v;
  if (!isIntIn(a, 0, 6) || !isIntIn(b, 0, 6)) return null;
  return [Math.min(a, b), Math.max(a, b)];
}

function cleanText(v: unknown, max: number, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fallback;
}

/**
 * Sanitiza o estado vindo do servidor antes de desenhar. Defesa em
 * profundidade: mesmo que um servidor comprometido/mal configurado
 * mande mãos alheias, elas são DESCARTADAS aqui (só contagem entra),
 * pedras repetidas/inválidas derrubam o estado inteiro (fail-closed:
 * melhor mensagem de erro que mesa mentirosa) e a cadeia precisa
 * encostar ponta com ponta.
 */
export function sanitizeDominoState(raw: unknown, myUid: string): DominoStateView | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const status = r.status;
  if (status !== 'lobby' && status !== 'playing' && status !== 'hand_end'
    && status !== 'finished' && status !== 'cancelled') return null;
  const meta = r.meta === 50 ? 50 : r.meta === 100 ? 100 : null;
  if (!meta) return null;
  if (!Array.isArray(r.seats) || r.seats.length !== 4) return null;
  if (!Array.isArray(r.chain) || r.chain.length > 24) return null;

  const seen = new Set<string>();
  const chain: PlacedTile[] = [];
  for (const item of r.chain) {
    if (!item || typeof item !== 'object') return null;
    const p = item as Record<string, unknown>;
    if (!isIntIn(p.a, 0, 6) || !isIntIn(p.b, 0, 6) || !isIntIn(p.bySeat, 0, 3)) return null;
    const key = tileKey([p.a, p.b]);
    if (seen.has(key)) return null;
    seen.add(key);
    if (chain.length > 0 && chain[chain.length - 1].b !== p.a) return null;
    chain.push({ a: p.a, b: p.b, bySeat: p.bySeat });
  }

  const myHandRaw = Array.isArray(r.myHand) ? r.myHand : [];
  if (myHandRaw.length > DOMINO_HAND_SIZE) return null;
  const myHand: DominoTile[] = [];
  for (const item of myHandRaw) {
    const t = cleanTile(item);
    if (!t || seen.has(tileKey(t))) return null;
    seen.add(tileKey(t));
    myHand.push(t);
  }

  const rawMySeat = (r.seats as unknown[]).findIndex((item) => {
    if (!item || typeof item !== 'object') return false;
    return (item as Record<string, unknown>).uid === myUid;
  });
  const seats: DominoSeatView[] = [];
  for (let seat = 0; seat < 4; seat += 1) {
    const item = (r.seats as unknown[])[seat];
    if (!item || typeof item !== 'object') return null;
    const s = item as Record<string, unknown>;
    if (s.seat !== seat) return null;
    const uid = typeof s.uid === 'string' && /^\d{1,12}$/.test(s.uid) ? s.uid : null;
    const revealedRaw = Array.isArray(s.revealed) ? s.revealed : null;
    let revealed: DominoTile[] | null = null;
    // Defesa em profundidade: parceiro e a minha cadeira nunca
    // revelam para mim, mesmo se o servidor mandasse.
    const revealAllowed = rawMySeat < 0 || seat % 2 !== rawMySeat % 2;
    if (revealedRaw && revealAllowed
      && (status === 'hand_end' || status === 'finished')) {
      revealed = [];
      for (const item2 of revealedRaw) {
        const t = cleanTile(item2);
        if (!t) return null;
        // A minha pedra revelada já está na minha mão: não é repetição.
        if (uid !== myUid) {
          if (seen.has(tileKey(t))) return null;
          seen.add(tileKey(t));
        }
        revealed.push(t);
      }
    }
    seats.push({
      seat,
      team: teamOfSeat(seat),
      uid,
      name: cleanText(s.name, 24, uid ? 'Jogador' : 'Cadeira livre'),
      bot: s.bot === true,
      botControlled: s.botControlled === true,
      avatarUrl: typeof s.avatarUrl === 'string' && /^https:\/\//.test(s.avatarUrl)
        ? s.avatarUrl.slice(0, 500) : null,
      color: typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#7C5CFF',
      petId: typeof s.petId === 'string' ? s.petId.slice(0, 20) : null,
      frameId: typeof s.frameId === 'string' ? s.frameId.slice(0, 40) : null,
      handCount: isIntIn(s.handCount, 0, DOMINO_HAND_SIZE) ? s.handCount : 0,
      revealed,
      connected: s.connected !== false,
    });
  }

  const scoreRaw = (r.score ?? {}) as Record<string, unknown>;
  const cheerRaw = (r.cheer ?? {}) as Record<string, unknown>;
  const queueRaw = Array.isArray(r.queue) ? r.queue.slice(0, 50) : [];
  const queue: DominoQueueView[] = [];
  queueRaw.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const q = item as Record<string, unknown>;
    if (typeof q.uid === 'string' && /^\d{1,12}$/.test(q.uid)) {
      queue.push({ uid: q.uid, name: cleanText(q.name, 24, 'Jogador'), position: i + 1 });
    }
  });
  const invitesRaw = Array.isArray(r.invites) ? r.invites.slice(0, 8) : [];
  const invites: DominoInviteView[] = [];
  for (const item of invitesRaw) {
    if (!item || typeof item !== 'object') continue;
    const inv = item as Record<string, unknown>;
    if (typeof inv.uid === 'string' && isIntIn(inv.seat, 0, 3)
      && typeof inv.expiresAt === 'number') {
      invites.push({
        uid: inv.uid, name: cleanText(inv.name, 24, 'Jogador'),
        seat: inv.seat, expiresAt: inv.expiresAt,
      });
    }
  }

  const mySeat = rawMySeat;
  const result = sanitizeResult(r.lastResult);
  return {
    matchId: cleanText(r.matchId, 64),
    roomCode: cleanText(r.roomCode, 12),
    status,
    version: isIntIn(r.version, 0, Number.MAX_SAFE_INTEGER) ? r.version : 0,
    meta,
    score: {
      A: isIntIn(scoreRaw.A, 0, 10000) ? scoreRaw.A : 0,
      B: isIntIn(scoreRaw.B, 0, 10000) ? scoreRaw.B : 0,
    },
    handNumber: isIntIn(r.handNumber, 0, 1000) ? r.handNumber : 0,
    creatorUid: typeof r.creatorUid === 'string' ? r.creatorUid : '',
    roomOwnerUid: typeof r.roomOwnerUid === 'string'
      && /^\d{1,12}$/.test(r.roomOwnerUid) ? r.roomOwnerUid : null,
    isRoomOwner: typeof r.roomOwnerUid === 'string'
      ? r.roomOwnerUid === myUid : r.isRoomOwner === true,
    matchEpoch: isIntIn(r.matchEpoch, 1, 100000) ? r.matchEpoch : 1,
    forcedTile: cleanTile(r.forcedTile),
    openingTile: cleanTile(r.openingTile),
    myManualMoves: isIntIn(r.myManualMoves, 0, 100000) ? r.myManualMoves : 0,
    myAutoMoves: isIntIn(r.myAutoMoves, 0, 100000) ? r.myAutoMoves : 0,
    goldMinManual: isIntIn(r.goldMinManual, 1, 100)
      ? r.goldMinManual : DOMINO_GOLD_MIN_MANUAL,
    myGold: sanitizeGold(r.myGold),
    seats,
    queue,
    invites,
    chain,
    ends: chainEnds(chain),
    sleepCount: isIntIn(r.sleepCount, 0, DOMINO_SLEEP_SIZE) ? r.sleepCount : 0,
    turnSeat: isIntIn(r.turnSeat, 0, 3) ? r.turnSeat : null,
    turnEndsAt: typeof r.turnEndsAt === 'number' && Number.isFinite(r.turnEndsAt)
      ? r.turnEndsAt : null,
    // Mão só existe se eu estou sentado; espectador nunca recebe pedra.
    myHand: mySeat >= 0 ? myHand : [],
    mySeat: mySeat >= 0 ? mySeat : null,
    myQueuePosition: queue.find((q) => q.uid === myUid)?.position ?? null,
    lastResult: result,
    winnerTeam: r.winnerTeam === 'A' || r.winnerTeam === 'B' ? r.winnerTeam : null,
    cheer: {
      A: isIntIn(cheerRaw.A, 0, 100000) ? cheerRaw.A : 0,
      B: isIntIn(cheerRaw.B, 0, 100000) ? cheerRaw.B : 0,
    },
    myCheer: r.myCheer === 'A' || r.myCheer === 'B' ? r.myCheer : null,
    audienceCount: isIntIn(r.audienceCount, 0, 100000) ? r.audienceCount : 0,
    log: cleanText(r.log, 200),
    serverNow: typeof r.serverNow === 'number' ? r.serverNow : Date.now(),
  };
}

function sanitizeGold(raw: unknown): DominoGoldView | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    wanted: isIntIn(r.wanted, 0, 1000) ? r.wanted : 0,
    credited: isIntIn(r.credited, 0, 1000) ? r.credited : 0,
    eligible: r.eligible === true,
    manualMoves: isIntIn(r.manualMoves, 0, 100000) ? r.manualMoves : 0,
  };
}

function sanitizeResult(raw: unknown): HandResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'batida' && r.kind !== 'travada' && r.kind !== 'anulada') return null;
  const bonusRaw = (r.bonus ?? {}) as Record<string, unknown>;
  const kind = bonusRaw.kind === 'carroca' || bonusRaw.kind === 'la-e-lo'
    || bonusRaw.kind === 'cruzada' ? bonusRaw.kind : null;
  const teamPipsRaw = (r.teamPips ?? {}) as Record<string, unknown>;
  return {
    kind: r.kind,
    winnerTeam: r.winnerTeam === 'A' || r.winnerTeam === 'B' ? r.winnerTeam : null,
    points: isIntIn(r.points, 0, 10000) ? r.points : 0,
    bonus: { kind, points: isIntIn(bonusRaw.points, 0, 30) ? bonusRaw.points : 0 },
    opponentsPips: isIntIn(r.opponentsPips, 0, 1000) ? r.opponentsPips : 0,
    teamPips: {
      A: isIntIn(teamPipsRaw.A, 0, 1000) ? teamPipsRaw.A : 0,
      B: isIntIn(teamPipsRaw.B, 0, 1000) ? teamPipsRaw.B : 0,
    },
    bySeat: isIntIn(r.bySeat, 0, 3) ? r.bySeat : null,
  };
}

/* ------------------------------------------------------------------ */
/* Festa: selo da sala (rolando / Falta 1)                             */
/* ------------------------------------------------------------------ */

export interface DominoFestaInfo {
  roomCode: string;
  status: DominoStatus;
  humans: number;
  seatsFilled: number;
  /** Cadeiras humanas que faltam para fechar a mesa no lobby. */
  missing: number;
  meta: DominoMeta;
  score: Record<DominoTeam, number>;
}

export function dominoFestaLabel(info: DominoFestaInfo | null | undefined): string | null {
  if (!info) return null;
  if (info.status === 'playing' || info.status === 'hand_end') return 'Dominó rolando';
  if (info.status === 'lobby') {
    if (info.missing === 1) return 'Dominó · Falta 1';
    if (info.missing > 1) return `Dominó · Faltam ${info.missing}`;
    return 'Dominó · mesa cheia';
  }
  return null;
}

/** A sala entra na aba Jogos pelo Dominó? Lobby esperando gente conta. */
export function dominoCountsForFesta(info: DominoFestaInfo | null | undefined): boolean {
  return dominoFestaLabel(info) !== null;
}
