/**
 * Engine pura do Ludo do Fallou — sem React, sem DOM, sem rede.
 *
 * Arquitetura adaptada de Petit Renne
 * (https://github.com/ninjaprox/petit-reindeer, commit
 * d4afcf9112bacdc7fc1918cde79a3ffac532362b): estado imutável, dado
 * como parâmetro validado, movimentos legais calculados à parte e
 * ação ilegal devolvendo a MESMA referência de estado.
 *
 * Copyright (c) 2026 Vinh Nguyen
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Regras da NOSSA casa (divergências deliberadas do Petit Renne):
 * - Geometria clássica: anel de 52 casas, entradas 0/13/26/39,
 *   reta final 51..55 e centro 56 (FINISH). Posição da peça:
 *   -1 base, 0..50 anel, 51..55 reta final, 56 centro.
 * - SEM captura em nenhum modo (sala e solo): cair na casa de um
 *   adversário não mexe em peça nenhuma; empilhar é livre.
 * - Só sai da base com 6 (vai para a posição 0); 6 dá jogada extra
 *   e chegar ao centro (56) também dá jogada extra.
 * - Chegada exata: passar de 56 é movimento ilegal.
 * - Vence quem levar as 4 peças ao centro. Encerrar no meio
 *   (dono fecha, só restam parceiros) decide pelo progresso.
 * - Turno humano de 30s no TOTAL: `turnDeadlineAt` nasce com a vez
 *   e rolar o dado NÃO renova o prazo.
 *
 * Limite honesto: quem é autoridade ainda escolhe o valor do dado
 * dentro de 1..6 (a validação de transição garante que todo o resto
 * foi legal). Dado justo de verdade só com o servidor (rascunho 072).
 */

export interface LudoPlayer {
  uid: string;
  name: string;
  bot?: boolean;
  quit?: boolean;
}

export interface LudoState {
  players: LudoPlayer[];
  tokens: number[][];
  turn: number;
  dice: number;
  rolled: boolean;
  winner: number | null;
  log: string;
  /** Identidade/autoridade da partida: se o aparelho autoridade
   * sair, um sucessor determinístico assume com epoch+1; estado de
   * epoch menor, seq menor, ou mesmo seq com conteúdo diferente é
   * ignorado. finished = encerrada com resultado. */
  id?: string;
  authorityUid?: string;
  authorityEpoch?: number;
  seq?: number;
  finished?: boolean;
  /** Prazo absoluto (ms) do fim da vez atual — 30s no total.
   * Opcional para estados antigos/em trânsito sem o campo. */
  turnDeadlineAt?: number;
  /** Quantas peças já se moveram na partida. Opcional para estados
   * antigos; sem ele a partida não conta para a tarefa diária. */
  moves?: number;
}

export interface LegalMove {
  token: number;
  from: number;
  to: number;
}

export const LUDO_RING_SIZE = 52;
export const LUDO_FINISH = 56;
export const LUDO_TOKENS_PER_PLAYER = 4;
export const LUDO_OFFSET = [0, 13, 26, 39];
/** Prazo da vez humana inteira (rolar + mover), em segundos. */
export const LUDO_TURN_SECONDS = 30;
/** Teto do prazo vindo do wire: vez de 30s + folga de relógio entre
 * aparelhos. Prazo além disso é forja para travar a vez dos outros. */
export const LUDO_MAX_DEADLINE_AHEAD_MS = 35_000;
/** Folga para o jogador da vez que sumiu da sala antes do pulo. */
export const LUDO_ABSENT_SKIP_SECONDS = 8;
/** Mínimo de movimentos de peça para a partida encerrada contar
 * para a tarefa diária (abrir e fechar não conta). */
export const LUDO_MIN_MOVES_FOR_TASK = 40;

export const LUDO_BOTS: LudoPlayer[] = [
  { uid: '20000001', name: 'Luna', bot: true },
  { uid: '20000002', name: 'Rafa', bot: true },
  { uid: '20000003', name: 'Bia', bot: true },
  { uid: '20000004', name: 'Theo', bot: true },
  { uid: '20000005', name: 'Maya', bot: true },
  { uid: '20000006', name: 'Enzo', bot: true },
];

/** Casas do anel de 52 no tabuleiro 15x15, em ordem. */
export const LUDO_PATH: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
];
/** Reta final de cada jogador (posições 51..55). */
export const LUDO_HOME: [number, number][][] = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
];
/** Casas da base de cada jogador (posição -1). */
export const LUDO_BASE_CELLS: [number, number][][] = [
  [[1, 1], [1, 4], [4, 1], [4, 4]],
  [[1, 10], [1, 13], [4, 10], [4, 13]],
  [[10, 10], [10, 13], [13, 10], [13, 13]],
  [[10, 1], [10, 4], [13, 1], [13, 4]],
];

/** Casa [linha, coluna] do tabuleiro 15x15 para uma peça. */
export function ludoCellOf(player: number, pos: number, token: number): [number, number] {
  if (pos === -1) return LUDO_BASE_CELLS[player][token];
  if (pos <= 50) return LUDO_PATH[(LUDO_OFFSET[player] + pos) % LUDO_RING_SIZE];
  if (pos <= 55) return LUDO_HOME[player][pos - 51];
  return [7, 7];
}

const isOver = (s: LudoState) => s.finished === true || s.winner !== null;
const activeIndexes = (s: LudoState) =>
  s.players.map((p, i) => (p.quit ? -1 : i)).filter((i) => i >= 0);
const activeHumans = (s: LudoState) =>
  s.players.filter((p) => !p.quit && !p.bot).length;

/** Próximo jogador que não desistiu, a partir de `from` (exclusive).
 * Nunca gira para sempre: sem outro ativo, devolve o próprio `from`. */
function nextActiveTurn(s: LudoState, from: number): number {
  for (let step = 1; step <= s.players.length; step++) {
    const turn = (from + step) % s.players.length;
    if (!s.players[turn].quit) return turn;
  }
  return from;
}

const deadlineFor = (now?: number) =>
  typeof now === 'number' && Number.isFinite(now) ? now + LUDO_TURN_SECONDS * 1000 : undefined;

export interface CreateLudoOptions {
  authorityUid?: string;
  id?: string;
  now?: number;
}

/** Cria a partida. Lança com menos de 2 ou mais de 4 jogadores, ou
 * UID repetido — quem chama monta a mesa, o wire passa pelo sanitize. */
export function createLudoGame(players: LudoPlayer[], opts: CreateLudoOptions = {}): LudoState {
  if (players.length < 2 || players.length > 4) {
    throw new Error(`Ludo precisa de 2 a 4 jogadores, recebeu ${players.length}`);
  }
  if (new Set(players.map((p) => p.uid)).size !== players.length) {
    throw new Error('Ludo com UID de jogador repetido');
  }
  const clean = players.map((p) => ({
    uid: p.uid,
    name: (p.name?.trim() || 'Jogador').slice(0, 20),
    bot: p.bot === true,
    quit: false,
  }));
  return {
    players: clean,
    tokens: clean.map(() => [-1, -1, -1, -1]),
    turn: 0,
    dice: 0,
    rolled: false,
    winner: null,
    log: `${clean[0].name} começa. Role o dado.`,
    id: opts.id,
    authorityUid: opts.authorityUid,
    authorityEpoch: 0,
    seq: 0,
    finished: false,
    turnDeadlineAt: deadlineFor(opts.now),
    moves: 0,
  };
}

/** Dado criptográfico 1..6 para quem é autoridade (sem viés de módulo). */
export function rollDie(): number {
  const limit = 4294967292; // maior múltiplo de 6 abaixo de 2^32
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);
  return (buf[0] % 6) + 1;
}

function canMove(pos: number, dice: number): boolean {
  if (!dice || pos === LUDO_FINISH) return false;
  if (pos === -1) return dice === 6;
  return pos + dice <= LUDO_FINISH;
}

/** Movimentos legais da vez atual ([] fora da fase de mover). */
export function legalMoves(s: LudoState): LegalMove[] {
  if (isOver(s) || !s.rolled) return [];
  if (!Number.isInteger(s.dice) || s.dice < 1 || s.dice > 6) return [];
  const row = s.tokens[s.turn] ?? [];
  const moves: LegalMove[] = [];
  row.forEach((pos, token) => {
    if (canMove(pos, s.dice)) moves.push({ token, from: pos, to: pos === -1 ? 0 : pos + s.dice });
  });
  return moves;
}

/**
 * Aplica o valor do dado (validado: inteiro 1..6, senão devolve o
 * mesmo estado). Sem movimento legal a vez passa — exceto com 6,
 * que rola de novo. Rolar NÃO renova `turnDeadlineAt`: os 30s são
 * da vez inteira, inclusive rolando 6 sem movimento repetido (a
 * mesma vez continua e o prazo original manda; sem isso, spam de
 * 6 preso estenderia a vez para sempre). Vez de OUTRO jogador
 * ganha prazo novo se `now` for informado; sem `now`, o prazo
 * antigo é descartado para nunca valer para outro jogador.
 */
export function applyRoll(s: LudoState, value: number, now?: number): LudoState {
  if (isOver(s) || s.rolled) return s;
  if (!Number.isInteger(value) || value < 1 || value > 6) return s;
  const current = s.players[s.turn];
  if (!current || current.quit) return s;
  const movable = (s.tokens[s.turn] ?? []).some((pos) => canMove(pos, value));
  if (!movable) {
    const turn = value === 6 ? s.turn : nextActiveTurn(s, s.turn);
    return {
      ...s,
      dice: value,
      rolled: false,
      turn,
      // Mesma vez (6 sem movimento, ou ninguém mais ativo): prazo
      // intacto. Só vez de outro jogador nasce com prazo novo.
      turnDeadlineAt: turn === s.turn ? s.turnDeadlineAt : deadlineFor(now),
      log: value === 6
        ? `${current.name} tirou 6 e não pode mover — rola de novo.`
        : `${current.name} tirou ${value} e não pode mover. Vez de ${s.players[turn].name}.`,
    };
  }
  return {
    ...s,
    dice: value,
    rolled: true,
    // turnDeadlineAt intacto de propósito: rolar não renova a vez.
    log: `${current.name} tirou ${value}. Escolha uma peça.`,
  };
}

/**
 * Move uma peça da vez atual. Sem captura: nenhuma peça adversária
 * é tocada, mesmo caindo na mesma casa. Extra com 6 ou ao chegar
 * ao centro; vitória com as 4 no centro.
 */
export function applyMove(s: LudoState, token: number, now?: number): LudoState {
  if (isOver(s) || !s.rolled) return s;
  const move = legalMoves(s).find((m) => m.token === token);
  if (!move) return s;
  const p = s.turn;
  const tokens = s.tokens.map((row) => [...row]);
  tokens[p][token] = move.to;
  const winner = tokens[p].every((t) => t === LUDO_FINISH) ? p : null;
  const extra = winner === null && (s.dice === 6 || move.to === LUDO_FINISH);
  const turn = winner !== null || extra ? p : nextActiveTurn(s, p);
  return {
    ...s,
    tokens,
    dice: 0,
    rolled: false,
    winner,
    finished: winner !== null,
    turn,
    moves: (s.moves ?? 0) + 1,
    turnDeadlineAt: winner !== null ? undefined : deadlineFor(now),
    log: winner !== null
      ? `Dupla vencedora do Ludo: ${s.players[p].name} e ${s.players[(p + 2) % s.players.length].name}!`
      : extra
        ? `${s.players[p].name} joga de novo.`
        : `Vez de ${s.players[turn].name}.`,
  };
}

/** Progresso de um jogador (para encerrar com resultado justo). */
export function ludoProgress(s: LudoState, player: number): number {
  return (s.tokens[player] ?? []).reduce((sum, pos) => sum + (pos === -1 ? 0 : pos + 1), 0);
}

/**
 * Encerra a partida COM resultado: quem tem mais progresso vence;
 * empate de verdade fica empate. Usado quando o dono fecha no
 * meio e quando só restam parceiros. Nunca reabre partida encerrada
 * nem troca um vencedor já declarado.
 */
export function finishLudoGame(s: LudoState, reason: string): LudoState {
  if (s.finished) return s;
  if (s.winner !== null) return { ...s, finished: true, turnDeadlineAt: undefined };
  const active = activeIndexes(s);
  if (active.length === 1) {
    const i = active[0];
    return {
      ...s, finished: true, winner: i, rolled: false, dice: 0, turnDeadlineAt: undefined,
      log: `${s.players[i].name} venceu — ${reason}`,
    };
  }
  const scored = active
    .map((i) => ({ i, score: ludoProgress(s, i) }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  if (scored.length === 0 || (scored[1] && scored[0].score === scored[1].score)) {
    return {
      ...s, finished: true, winner: null, rolled: false, dice: 0, turnDeadlineAt: undefined,
      log: `Partida encerrada em empate — ${reason}`,
    };
  }
  return {
    ...s, finished: true, winner: scored[0].i, rolled: false, dice: 0, turnDeadlineAt: undefined,
    log: `${s.players[scored[0].i].name} venceu no progresso das peças — ${reason}`,
  };
}

/**
 * Pula a vez atual (prazo estourou ou jogador sumiu da sala). Não é
 * desistência. Se não resta humano ativo, encerra com resultado em
 * vez de parceiro jogar contra parceiro para sempre.
 */
export function skipTurn(s: LudoState, reason = 'ficou sem agir.', now?: number): LudoState {
  if (isOver(s)) return s;
  const current = s.players[s.turn];
  if (!current || current.quit) return s;
  if (activeIndexes(s).length <= 1 || activeHumans(s) === 0) {
    return finishLudoGame(s, 'não restou jogador humano na partida.');
  }
  const turn = nextActiveTurn(s, s.turn);
  return {
    ...s,
    turn,
    dice: 0,
    rolled: false,
    turnDeadlineAt: deadlineFor(now),
    log: `${current.name} perdeu a vez — ${reason} Vez de ${s.players[turn].name}.`,
  };
}

/** Passar a vez = mesmo pulo, sem motivo de prazo. */
export function passTurn(s: LudoState, now?: number): LudoState {
  return skipTurn(s, 'passou a vez.', now);
}

/**
 * Jogador sai da partida. Guardas: partida encerrada, UID
 * desconhecido ou quem já saiu devolvem o MESMO estado (quit depois
 * do fim não sobrescreve vencedor nem trava a autoridade). Sobrou
 * um ativo: ele vence. Só restaram parceiros: encerra com resultado.
 * Ninguém ativo: empate encerrado, sem loop.
 */
export function quitLudo(s: LudoState, uid: string, now?: number): LudoState {
  if (isOver(s)) return s;
  const idx = s.players.findIndex((p) => p.uid === uid);
  if (idx < 0 || s.players[idx].quit) return s;
  const players = s.players.map((p, i) => (i === idx ? { ...p, quit: true } : p));
  const next: LudoState = { ...s, players };
  const active = activeIndexes(next);
  if (active.length === 0) {
    return {
      ...next, finished: true, winner: null, rolled: false, dice: 0, turnDeadlineAt: undefined,
      log: 'Partida encerrada em empate — todos saíram da partida.',
    };
  }
  if (active.length === 1) {
    const i = active[0];
    return {
      ...next, finished: true, winner: i, rolled: false, dice: 0, turnDeadlineAt: undefined,
      log: `${players[i].name} venceu — os outros saíram da partida.`,
    };
  }
  if (activeHumans(next) === 0) {
    return finishLudoGame(next, 'só restaram parceiros na partida.');
  }
  if (idx === s.turn) {
    const turn = nextActiveTurn(next, s.turn);
    return {
      ...next, turn, dice: 0, rolled: false, turnDeadlineAt: deadlineFor(now),
      log: `${players[idx].name} saiu da partida. Vez de ${players[turn].name}.`,
    };
  }
  return { ...next, log: `${players[idx].name} saiu da partida.` };
}

/**
 * Escolha do parceiro, determinística dado o estado (a autoridade
 * não escolhe pelos parceiros): fechar peça > sair da base > entrar
 * na reta final > avançar a mais adiantada; empate pelo menor índice.
 * Sem captura, não existe prioridade de capturar.
 */
export function botToken(s: LudoState): number {
  const moves = legalMoves(s);
  if (!moves.length) return -1;
  const score = (m: LegalMove) =>
    (m.to === LUDO_FINISH ? 1000 : 0) +
    (m.from === -1 ? 500 : 0) +
    (m.to >= 51 && m.from < 51 ? 100 : 0) +
    m.to;
  return moves.reduce((best, m) => (score(m) > score(best) ? m : best), moves[0]).token;
}

/**
 * Sucessor determinístico da autoridade: moderador presente de
 * menor UID; sem moderador, jogador humano presente de menor UID;
 * sem jogador, qualquer humano presente de menor UID (ele só roda
 * dado/parceiros, não joga). Parceiros nunca são autoridade.
 */
export function ludoSuccessor(
  state: LudoState,
  presentUids: readonly string[],
  moderatorUids: readonly string[],
): string | null {
  const present = new Set(presentUids);
  const byUid = (a: string, b: string) => Number(a) - Number(b);
  const mods = [...new Set(moderatorUids)]
    .filter((u) => present.has(u) && u !== state.authorityUid)
    .sort(byUid);
  if (mods.length) return mods[0];
  const players = state.players
    .filter((p) => !p.bot && !p.quit && present.has(p.uid) && p.uid !== state.authorityUid)
    .map((p) => p.uid)
    .sort(byUid);
  if (players.length) return players[0];
  const anyone = [...present].filter((u) => u !== state.authorityUid).sort(byUid);
  return anyone[0] ?? null;
}

/** Sucessor assume: só autoridade/epoch/seq mudam, o resto é idêntico. */
export function assumeLudo(state: LudoState, successorUid: string): LudoState {
  return {
    ...state,
    authorityUid: successorUid,
    authorityEpoch: (state.authorityEpoch ?? 0) + 1,
    seq: (state.seq ?? 0) + 1,
    log: isOver(state) ? state.log : `${state.log} (outro jogador assumiu a partida)`,
  };
}

/** Próxima versão do estado (seq sobe a cada mudança da autoridade). */
export function bumpLudo(s: LudoState): LudoState {
  return { ...s, seq: (s.seq ?? 0) + 1, finished: s.finished === true || s.winner !== null };
}

/** A partida encerrada conta para a tarefa diária deste UID?
 * Só jogador humano real que não saiu, com movimentos de verdade. */
export function ludoFinishedCountsForTask(s: LudoState, uid: string): boolean {
  if (!isOver(s) || !s.id) return false;
  if ((s.moves ?? 0) < LUDO_MIN_MOVES_FOR_TASK) return false;
  return s.players.some((p) => p.uid === uid && !p.bot && !p.quit);
}

const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;

/** Núcleo comparável do estado (sem log/prazo/seq/autoridade). */
function coreOf(s: LudoState) {
  return {
    players: s.players.map((p) => ({ uid: p.uid, name: p.name, bot: p.bot === true, quit: p.quit === true })),
    tokens: s.tokens,
    turn: s.turn,
    dice: s.dice,
    rolled: s.rolled,
    winner: s.winner,
    finished: s.finished === true || s.winner !== null,
    moves: s.moves,
  };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Retransmissão idêntica do estado atual (mesmo conteúdo e seq)? */
export function isSameLudoState(a: LudoState, b: LudoState): boolean {
  return (
    a.id === b.id &&
    (a.seq ?? 0) === (b.seq ?? 0) &&
    (a.authorityEpoch ?? 0) === (b.authorityEpoch ?? 0) &&
    a.authorityUid === b.authorityUid &&
    a.turnDeadlineAt === b.turnDeadlineAt &&
    a.log === b.log &&
    sameJson(coreOf(a), coreOf(b))
  );
}

/**
 * Valida um ludo-state vindo do wire: formato fechado, faixas,
 * jogadores CONGELADOS na mesma partida (UID/nome/parceiro não
 * trocam no meio, quit nunca volta atrás), epoch/seq nunca andam
 * para trás e seq igual só vale para retransmissão idêntica —
 * mesmo seq com conteúdo diferente é recusado. Retransmissão
 * idêntica devolve a referência atual (sem re-render à toa).
 * Quem pode mandar e se a transição foi legal são conferidos fora
 * (tela conhece presentes; validateTransition confere a jogada).
 * O prazo da vez tem teto de ~35s a partir de `now` (relógio de
 * quem recebe): prazo forjado para daqui a horas cai aqui.
 */
export function sanitizeLudoState(
  raw: unknown,
  current: LudoState | null,
  now: number = Date.now(),
): LudoState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.players) || m.players.length < 2 || m.players.length > 4) return null;
  const players: LudoPlayer[] = [];
  for (const rawP of m.players) {
    if (!rawP || typeof rawP !== 'object') return null;
    const p = rawP as Record<string, unknown>;
    if (typeof p.uid !== 'string' || !UID_RE.test(p.uid)) return null;
    players.push({
      uid: p.uid,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 20) : 'Jogador',
      bot: p.bot === true,
      quit: p.quit === true,
    });
  }
  if (new Set(players.map((p) => p.uid)).size !== players.length) return null;
  if (!Array.isArray(m.tokens) || m.tokens.length !== players.length) return null;
  const tokens: number[][] = [];
  for (const row of m.tokens) {
    if (!Array.isArray(row) || row.length !== LUDO_TOKENS_PER_PLAYER) return null;
    if (!row.every((v) => Number.isInteger(v) && (v as number) >= -1 && (v as number) <= LUDO_FINISH)) return null;
    tokens.push([...(row as number[])]);
  }
  const turn = m.turn;
  const dice = m.dice;
  if (!Number.isInteger(turn) || (turn as number) < 0 || (turn as number) >= players.length) return null;
  if (!Number.isInteger(dice) || (dice as number) < 0 || (dice as number) > 6) return null;
  const rolled = m.rolled === true;
  if (rolled && (dice as number) < 1) return null;
  const winner = m.winner === null || m.winner === undefined ? null : m.winner;
  if (winner !== null && (!Number.isInteger(winner) || (winner as number) < 0 || (winner as number) >= players.length)) return null;
  if (winner !== null && players[winner as number].quit) return null;
  const finished = m.finished === true || winner !== null;
  if (!finished && players[turn as number].quit) return null;
  const id = typeof m.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(m.id) ? m.id : undefined;
  const epoch = Number.isInteger(m.authorityEpoch) ? Math.min(1000, Math.max(0, m.authorityEpoch as number)) : 0;
  const seq = Number.isInteger(m.seq) ? Math.min(1_000_000, Math.max(0, m.seq as number)) : 0;
  const moves =
    m.moves === undefined ? undefined
    : Number.isInteger(m.moves) && (m.moves as number) >= 0 && (m.moves as number) <= 100_000
      ? (m.moves as number)
      : null;
  if (moves === null) return null;
  const turnDeadlineAt =
    m.turnDeadlineAt === undefined ? undefined
    : typeof m.turnDeadlineAt === 'number' && Number.isFinite(m.turnDeadlineAt) && m.turnDeadlineAt > 0
      ? m.turnDeadlineAt
      : null;
  if (turnDeadlineAt === null) return null;
  if (
    turnDeadlineAt !== undefined &&
    Number.isFinite(now) &&
    turnDeadlineAt > now + LUDO_MAX_DEADLINE_AHEAD_MS
  ) return null;
  const authorityUid =
    typeof m.authorityUid === 'string' && UID_RE.test(m.authorityUid) ? m.authorityUid : undefined;

  const clean: LudoState = {
    players,
    tokens,
    turn: turn as number,
    dice: dice as number,
    rolled,
    winner: winner as number | null,
    log: typeof m.log === 'string' ? m.log.slice(0, 160) : '',
    id,
    authorityUid,
    authorityEpoch: epoch,
    seq,
    finished,
    // Partida encerrada não tem vez: prazo residual não vale nada.
    turnDeadlineAt: finished ? undefined : turnDeadlineAt,
    moves,
  };

  const sameGame = Boolean(current && id && current.id && id === current.id);
  if (!sameGame) {
    // Partida nova no seq 0 tem que nascer do zero (peça adiantada
    // ou vencedor no nascimento é forja). Quem entra no meio recebe
    // seq maior do dono/autoridade e passa pelo formato acima.
    if (seq === 0) {
      const fresh =
        tokens.every((row) => row.every((v) => v === -1)) &&
        turn === 0 && dice === 0 && !rolled && winner === null && !finished &&
        players.every((p) => !p.quit) &&
        (moves === undefined || moves === 0);
      if (!fresh) return null;
    }
    return clean;
  }

  const cur = current as LudoState;
  // Jogadores congelados: UID, nome e parceiro/humano não mudam;
  // quit só vai de false para true.
  for (let i = 0; i < players.length; i++) {
    const before = cur.players[i];
    const after = players[i];
    if (!before || before.uid !== after.uid || before.name !== after.name || (before.bot === true) !== (after.bot === true)) return null;
    if (before.quit && !after.quit) return null;
  }
  if (players.length !== cur.players.length) return null;
  if (epoch < (cur.authorityEpoch ?? 0)) return null;
  if (isSameLudoState(clean, cur)) return cur;
  if (epoch === (cur.authorityEpoch ?? 0) && seq <= (cur.seq ?? 0)) return null;
  if (epoch > (cur.authorityEpoch ?? 0) && seq <= (cur.seq ?? 0)) return null;
  if (isOver(cur) && !finished) return null;
  return clean;
}

export interface ValidateTransitionOptions {
  /** Relógio de quem recebe, para recusar pulo de vez antes do prazo. */
  now?: number;
  /** UIDs presentes na sala de quem recebe (pulo por ausência). */
  presentUids?: readonly string[];
  /** Se informado, só este UID pode ter saído nesta transição. */
  allowQuitUid?: string;
}

interface Candidate {
  state: LudoState;
  kind: 'roll' | 'move' | 'quit' | 'skip' | 'finish' | 'assume';
  /** A vez continua a mesma (prazo não pode mudar). */
  continuesTurn: boolean;
  quitUid?: string;
}

/**
 * O estado novo é exatamente o resultado de UMA ação legal a partir
 * do anterior? Reexecuta todas as ações possíveis (rolar 1..6,
 * mover peça legal, sair, pular, encerrar, assumir) e compara o
 * núcleo. Teleporte de peça, vencedor forjado, humano virado
 * parceiro, dado fora de 1..6 e seq que não sobe de 1 em 1 caem.
 * Movimento de parceiro tem que ser o do botToken determinístico.
 *
 * O que NÃO resolve (limite do cliente): a autoridade escolhe o
 * valor do dado dentro de 1..6 e pode encerrar/pular/sair por
 * alguém no momento errado — dado e prova de verdade são do
 * servidor (rascunho 072). O log é texto da autoridade e não entra
 * na comparação.
 */
export function validateTransition(
  prev: LudoState,
  next: LudoState,
  opts: ValidateTransitionOptions = {},
): boolean {
  if (!prev.id || !next.id || prev.id !== next.id) return false;
  if (isSameLudoState(prev, next)) return true;
  if (isOver(prev)) return false;
  if ((next.seq ?? 0) !== (prev.seq ?? 0) + 1) return false;
  // Prazo com teto (~35s do relógio de quem recebe) e partida
  // encerrada sem prazo: forjar prazo longo não trava a vez.
  const now = opts.now ?? Date.now();
  if (
    next.turnDeadlineAt !== undefined &&
    Number.isFinite(now) &&
    next.turnDeadlineAt > now + LUDO_MAX_DEADLINE_AHEAD_MS
  ) return false;
  if (isOver(next) && next.turnDeadlineAt !== undefined) return false;

  const epochPrev = prev.authorityEpoch ?? 0;
  const epochNext = next.authorityEpoch ?? 0;
  const assumed = epochNext === epochPrev + 1 && next.authorityUid !== prev.authorityUid;
  if (epochNext === epochPrev) {
    if (next.authorityUid !== prev.authorityUid) return false;
  } else if (!assumed) {
    return false;
  }

  const candidates: Candidate[] = [];
  if (assumed) {
    candidates.push({ state: assumeLudo(prev, next.authorityUid as string), kind: 'assume', continuesTurn: true });
  } else {
    for (let value = 1; value <= 6; value++) {
      const rolled = applyRoll(prev, value);
      if (rolled !== prev) {
        // Vez que continua = mesmo jogador (rolou e vai mover, ou
        // tirou 6 sem movimento e rola de novo): prazo não renova.
        candidates.push({ state: rolled, kind: 'roll', continuesTurn: rolled.turn === prev.turn });
      }
    }
    const botTurn = prev.players[prev.turn]?.bot === true;
    for (const move of legalMoves(prev)) {
      if (botTurn && move.token !== botToken(prev)) continue;
      candidates.push({ state: applyMove(prev, move.token), kind: 'move', continuesTurn: false });
    }
    for (const p of prev.players) {
      if (p.quit) continue;
      if (opts.allowQuitUid && p.uid !== opts.allowQuitUid) continue;
      const quit = quitLudo(prev, p.uid);
      candidates.push({
        state: quit, kind: 'quit', quitUid: p.uid,
        continuesTurn: quit.turn === prev.turn && !isOver(quit),
      });
    }
    candidates.push({ state: skipTurn(prev), kind: 'skip', continuesTurn: false });
    candidates.push({ state: finishLudoGame(prev, ''), kind: 'finish', continuesTurn: false });
  }

  const nextCore = coreOf(next);
  return candidates.some((candidate) => {
    const expectedCore = coreOf(candidate.state);
    // Estado antigo sem contador: mover pode estrear moves=1 ou
    // seguir sem contador (autoridade antiga); nunca pular número.
    if (prev.moves === undefined && next.moves === undefined) {
      expectedCore.moves = undefined;
    }
    if (!sameJson(expectedCore, nextCore)) return false;
    // Prazo: vez que continua não renova; vez nova não volta no tempo.
    if (candidate.continuesTurn) {
      if (next.turnDeadlineAt !== prev.turnDeadlineAt) return false;
    } else if (
      prev.turnDeadlineAt !== undefined &&
      next.turnDeadlineAt !== undefined &&
      next.turnDeadlineAt < prev.turnDeadlineAt - 5000
    ) {
      return false;
    }
    // Pulo antes do prazo, com o jogador presente, é arma da
    // autoridade: o relógio de quem recebe manda.
    if (candidate.kind === 'skip' && prev.turnDeadlineAt !== undefined) {
      const current = prev.players[prev.turn];
      const present = !opts.presentUids || opts.presentUids.includes(current.uid);
      if (present && now < prev.turnDeadlineAt - 2000) return false;
    }
    return true;
  });
}

// Aliases curtos da arquitetura (create/legal/pass/quit/skip/finish).
export const create = createLudoGame;
export const legal = legalMoves;
export const pass = passTurn;
export const quit = quitLudo;
export const skip = skipTurn;
export const finish = finishLudoGame;
