/**
 * Fluxo de entrada do Dominó pedido por Gabriel (2026-12-22),
 * adaptado às duplas — lógica pura, sem autoridade local:
 *
 * - Tocar em Dominó abre na hora o layout da sala (banner e acessos
 *   em cima, cabecinhas/cadeiras embaixo). Nada de mensagem de
 *   "carregando" por segundos: enquanto o servidor responde, a tela
 *   já é o esqueleto do lobby.
 * - Descer numa cadeira vaga é o que joga: máximo 4, duas duplas
 *   (cadeiras 0+2 = dupla A, 1+3 = dupla B, parceiro em frente).
 * - Completou 4 humanos: contagem de 3 s e a tela do jogo abre
 *   (quem dispara o `start` no servidor é o dono da mesa, ou um
 *   sentado se o dono não estiver sentado — regra da 090).
 * - Faltando gente (2 ou 3 humanos), bots identificados só entram
 *   depois da opção explícita "completar com bots" + a mesma
 *   contagem de 3 s. Com menos de 2 humanos não há opção de bot.
 * - A voz da sala nunca desmonta: a folha é sobre a sala viva.
 *
 * O servidor (090) continua autoritativo: esta lógica só decide o
 * que a tela mostra e quando pede o `start`; os bots só existem
 * quando o servidor os senta no `start`, depois da contagem.
 */

export const DOMINO_MAX_PLAYERS = 4;
export const DOMINO_MIN_HUMANS = 2;
export const DOMINO_COUNTDOWN_MS = 3000;

export type DominoLobbyPhase =
  /** Esperando gente descer nas cadeiras (sem contagem). */
  | 'waiting'
  /** 4 humanos: contagem de 3 s para abrir a tela do jogo. */
  | 'countdown-full'
  /** Opção de bots escolhida: contagem de 3 s, bots entram no fim. */
  | 'countdown-bots'
  /** Contagem zerou: pode pedir o start ao servidor. */
  | 'ready-to-start';

export interface DominoLobbyInput {
  /** Humanos sentados (0..4). Bots não contam aqui. */
  humans: number;
  /** Opção explícita de completar com bots (só vale com 2-3 humanos). */
  botsOptedIn: boolean;
  /** Início da contagem atual (ms), ou null se não está contando. */
  countdownStartedAt: number | null;
  now: number;
}

export interface DominoLobbyFlow {
  phase: DominoLobbyPhase;
  /** Cadeiras vagas para humanos (4 - humans, nunca negativo). */
  vacantSeats: number;
  /** Bots que entrariam no start (0 se mesa cheia de humanos). */
  botsToEnter: number;
  /** A opção "completar com bots" pode ser oferecida agora? */
  canOfferBots: boolean;
  /** Segundos restantes da contagem (3, 2, 1) ou null fora dela. */
  countdownLeft: number | null;
  /** A contagem deve estar rodando neste instante? */
  counting: boolean;
}

/** A contagem só roda com mesa cheia ou com a opção de bots válida. */
export function dominoCountdownWanted(humans: number, botsOptedIn: boolean): boolean {
  if (humans >= DOMINO_MAX_PLAYERS) return true;
  return botsOptedIn && humans >= DOMINO_MIN_HUMANS && humans < DOMINO_MAX_PLAYERS;
}

export function dominoLobbyFlow(input: DominoLobbyInput): DominoLobbyFlow {
  const humans = Math.max(0, Math.min(DOMINO_MAX_PLAYERS, Math.floor(input.humans)));
  const vacantSeats = DOMINO_MAX_PLAYERS - humans;
  const full = humans >= DOMINO_MAX_PLAYERS;
  const canOfferBots = humans >= DOMINO_MIN_HUMANS && !full;
  const botsToEnter = full ? 0 : vacantSeats;
  const wanted = dominoCountdownWanted(humans, input.botsOptedIn);

  if (!wanted || input.countdownStartedAt === null) {
    return {
      phase: 'waiting', vacantSeats, botsToEnter, canOfferBots,
      countdownLeft: null, counting: wanted,
    };
  }
  const elapsed = input.now - input.countdownStartedAt;
  if (elapsed >= DOMINO_COUNTDOWN_MS) {
    return {
      phase: 'ready-to-start', vacantSeats, botsToEnter, canOfferBots,
      countdownLeft: 0, counting: false,
    };
  }
  return {
    phase: full ? 'countdown-full' : 'countdown-bots',
    vacantSeats, botsToEnter, canOfferBots,
    countdownLeft: Math.ceil((DOMINO_COUNTDOWN_MS - elapsed) / 1000),
    counting: true,
  };
}

/**
 * Quem pode disparar o `start` quando a contagem zera (espelho da
 * regra da 090): o dono/criador da mesa; se ele não estiver sentado,
 * qualquer sentado. Os outros só assistem à contagem e a tela do
 * jogo abre para todos quando o estado virar `playing`.
 */
export function dominoCanFireStart(input: {
  myUid: string;
  creatorUid: string;
  mySeat: number | null;
  creatorSeated: boolean;
}): boolean {
  if (input.myUid === input.creatorUid) return true;
  return input.mySeat !== null && !input.creatorSeated;
}

/** Rótulo curto do estado do lobby para o banner (sem texto de espera). */
export function dominoLobbyHeadline(flow: DominoLobbyFlow, humans: number): string {
  if (flow.phase === 'countdown-full') return 'Mesa completa — o jogo vai abrir';
  if (flow.phase === 'countdown-bots') {
    return flow.botsToEnter === 1
      ? 'Um bot identificado vai completar a mesa'
      : `${flow.botsToEnter} bots identificados vão completar a mesa`;
  }
  if (flow.phase === 'ready-to-start') return 'Abrindo a mesa…';
  if (humans >= DOMINO_MAX_PLAYERS) return 'Mesa completa';
  if (humans === 0) return 'Desça numa cadeira para jogar';
  return flow.vacantSeats === 1
    ? 'Falta 1 cadeira — desça para jogar'
    : `Faltam ${flow.vacantSeats} cadeiras — desça para jogar`;
}

/**
 * Quem quer / quem joga / quem assiste (Gabriel, 2026-12-22):
 * ninguém é obrigado a convidar nem a descer — desce quem quer.
 * O dono da sala pode convidar quem está em cima (no palco da sala);
 * o convidado aceita e desce na cadeira reservada, ou recusa e
 * continua assistindo, sem punição.
 */
export type DominoPresence = 'jogando' | 'querendo' | 'assistindo' | 'bot';

export function dominoPresence(input: {
  uid: string;
  seatedUids: ReadonlySet<string>;
  queueUids: ReadonlySet<string>;
  invitedUids: ReadonlySet<string>;
}): Exclude<DominoPresence, 'bot'> {
  if (input.seatedUids.has(input.uid)) return 'jogando';
  if (input.queueUids.has(input.uid) || input.invitedUids.has(input.uid)) {
    return 'querendo';
  }
  return 'assistindo';
}

export const DOMINO_PRESENCE_LABEL: Record<DominoPresence, string> = {
  jogando: 'Jogando',
  querendo: 'Querendo jogar',
  assistindo: 'Assistindo',
  bot: 'BOT',
};

/**
 * Quem o dono pode convidar: quem está em cima na sala (palco),
 * ainda não sentado e sem convite pendente. Convite é opção do
 * dono, nunca obrigação — a cadeira vaga aberta já deixa qualquer
 * um descer por vontade própria.
 */
export function dominoInvitable<T extends { uid: string; onStage: boolean }>(
  peers: readonly T[],
  input: { myUid: string; seatedUids: ReadonlySet<string>; invitedUids: ReadonlySet<string> },
): T[] {
  return peers.filter((p) => p.onStage
    && p.uid !== input.myUid
    && !input.seatedUids.has(p.uid)
    && !input.invitedUids.has(p.uid));
}
