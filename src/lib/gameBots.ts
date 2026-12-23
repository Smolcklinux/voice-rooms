/**
 * Bots dos jogos da sala (Ludo/Dominó) — puro, sem React/DOM/rede.
 * Regras do Gabriel (2026-12-23, fase de teste):
 *
 * 1. Bot SÓ completa vaga depois de 10s esperando e ninguém
 *    entrar — e mesmo assim não entra de surpresa: aos 10s a tela
 *    OFERECE ("Quer jogar com bots?") e só preenche se o dono da
 *    mesa aceitar. Humano entrou/saiu antes -> a contagem recomeça
 *    conforme as vagas novas. Recusou -> não oferece de novo para
 *    a MESMA configuração de vagas (só se as vagas mudarem).
 * 2. Bot NUNCA joga sozinho: só completa mesa com usuário real
 *    esperando/jogando. Sem humano real sentado, não preenche;
 *    sem humano real na partida (desistiu/saiu), bot não continua
 *    — a partida encerra e os bots saem.
 * 3. Bot é identificado como BOT na tela e não tem microfone
 *    (quem desenha é a tela; aqui o assento carrega `bot: true`).
 */

export const BOT_OFFER_WAIT_MS = 10_000;

export interface BotSeatLike {
  uid: string;
  name: string;
  bot?: boolean;
}

export type BotOfferPhase = 'idle' | 'waiting' | 'offer' | 'declined';

export interface BotOfferTracker {
  /** Configuração de vagas vigente (humanos sentados + nº de vagas). */
  key: string;
  /** Desde quando esta configuração está esperando gente. */
  since: number;
  /** Configuração para a qual o dono já recusou os bots. */
  declinedKey: string | null;
}

export interface BotOfferStatus {
  phase: BotOfferPhase;
  /** Segundos restantes até oferecer (só em 'waiting'). */
  secondsLeft: number;
  emptyCount: number;
  humanCount: number;
  tracker: BotOfferTracker;
}

/** Chave da configuração: mudou humano sentado ou nº de vagas,
 * a espera de 10s recomeça (regra: humano entrou -> conta de novo). */
export function botOfferKey(humanUids: string[], emptyCount: number): string {
  return `${[...humanUids].sort().join(',')}|vagas:${emptyCount}`;
}

/**
 * Um tick da oferta de bots. `now` injetável p/ teste do timer.
 * - Sem humano sentado ou sem vaga: 'idle' (bot nunca inicia
 *   mesa sozinho, e mesa cheia não precisa de bot).
 * - Configuração nova: começa a esperar ('waiting', 10s).
 * - 10s sem ninguém entrar: 'offer' (a tela pergunta; NÃO
 *   preenche sozinho).
 * - Dono recusou esta configuração: 'declined' até as vagas
 *   mudarem (aí volta a esperar 10s e oferece de novo).
 */
export function nextBotOffer(
  prev: BotOfferTracker | null,
  input: { humanUids: string[]; emptyCount: number; now: number },
): BotOfferStatus {
  const { humanUids, emptyCount, now } = input;
  const humanCount = humanUids.length;
  const key = botOfferKey(humanUids, emptyCount);
  const base: BotOfferTracker =
    prev && prev.key === key
      ? prev
      : { key, since: now, declinedKey: prev?.declinedKey ?? null };
  if (humanCount === 0 || emptyCount === 0) {
    return { phase: 'idle', secondsLeft: 0, emptyCount, humanCount, tracker: base };
  }
  if (base.declinedKey === key) {
    return { phase: 'declined', secondsLeft: 0, emptyCount, humanCount, tracker: base };
  }
  const waited = now - base.since;
  if (waited >= BOT_OFFER_WAIT_MS) {
    return { phase: 'offer', secondsLeft: 0, emptyCount, humanCount, tracker: base };
  }
  return {
    phase: 'waiting',
    secondsLeft: Math.ceil((BOT_OFFER_WAIT_MS - waited) / 1000),
    emptyCount,
    humanCount,
    tracker: base,
  };
}

/** Dono recusou: não oferece de novo para esta configuração. */
export function declineBotOffer(tracker: BotOfferTracker): BotOfferTracker {
  return { ...tracker, declinedKey: tracker.key };
}

/**
 * Preenche as vagas com bots do pool (na ordem, sem repetir UID
 * já sentado). Devolve a MESMA referência (nada muda) quando:
 * não há humano real sentado (bot nunca joga sozinho), não há
 * vaga, ou o pool acabou. Genérico p/ Ludo e Dominó.
 */
export function fillSeatsWithBots<T extends BotSeatLike>(
  seats: (T | null)[],
  botPool: T[],
): (T | null)[] {
  const seated = seats.filter((s): s is T => s !== null);
  const humans = seated.filter((s) => !s.bot);
  if (humans.length === 0) return seats;
  if (!seats.some((s) => s === null)) return seats;
  const used = new Set(seated.map((s) => s.uid));
  const available = botPool.filter((b) => !used.has(b.uid));
  if (available.length === 0) return seats;
  let next = 0;
  return seats.map((s) => {
    if (s !== null) return s;
    const bot = available[next];
    if (!bot) return null;
    next += 1;
    return { ...bot, bot: true };
  });
}

export interface BotPlayerLike {
  uid: string;
  bot?: boolean;
  quit?: boolean;
}

/** Humano real ainda na partida (não desistiu). */
export const activeHumanCount = (players: BotPlayerLike[]): number =>
  players.filter((p) => !p.bot && !p.quit).length;

/**
 * Bot pode jogar agora? Só com humano real na partida — e, se a
 * lista de presentes da sala for informada, com pelo menos um
 * humano da partida PRESENTE (humano saiu da sala sem desistir:
 * bot para em vez de jogar sozinho infinitamente).
 */
export function botsMayPlay(
  players: BotPlayerLike[],
  presentUids?: string[],
): boolean {
  const humans = players.filter((p) => !p.bot && !p.quit);
  if (humans.length === 0) return false;
  if (!presentUids) return true;
  const present = new Set(presentUids);
  return humans.some((p) => present.has(p.uid));
}
