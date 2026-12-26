import type { CinemaState, PkState, PkTeam } from './types';

/**
 * PK completo + Cinema sincronizado — lógica pura (testável).
 *
 * PK: dono/admin inicia e o aparelho dele é a autoridade do relógio e do
 * placar. Pontos nascem SÓ de eventos de presente já sanitizados pelo
 * wireGuard (preço do catálogo, remetente real): presente para o capitão
 * do Time A pontua para o A, idem B. No momento de sorte vale o dobro.
 * O estado inteiro viaja pelo wire (pk-state) — quem entra no meio recebe
 * o placar atual na próxima retransmissão da autoridade.
 *
 * Cinema: o controlador (dono/admin) transmite posição+relógio; cada
 * aparelho calcula onde o vídeo deveria estar e corrige a deriva.
 */

export const PK_DURATIONS = [5, 10, 20, 30] as const;

export const PK_PUNISHMENTS = [
  'Cantar um trecho de música para a sala',
  'Falar com voz de robô por 1 minuto',
  'Contar uma piada para a sala',
  'Elogiar o vencedor no chat',
  'Ficar mutado por 2 minutos',
  'Trocar o apelido por 1 dia (combinar com o dono)',
] as const;

export function createPkState(opts: {
  id: string;
  now: number;
  durationMin: number;
  punishment: string;
  teamA: PkTeam;
  teamB: PkTeam;
  authorityUid?: string;
}): PkState {
  const durationMs = opts.durationMin * 60_000;
  // Momento de sorte: janela de 30s começando a 60% da duração,
  // anunciada desde o início para a sala se preparar.
  const luckyStartsAt = opts.now + Math.round(durationMs * 0.6);
  return {
    id: opts.id,
    startedAt: opts.now,
    endsAt: opts.now + durationMs,
    durationMin: opts.durationMin,
    punishment: opts.punishment,
    teamA: opts.teamA,
    teamB: opts.teamB,
    scoreA: 0,
    scoreB: 0,
    contributors: [],
    luckyStartsAt,
    luckyEndsAt: Math.min(luckyStartsAt + 30_000, opts.now + durationMs),
    finished: false,
    winner: null,
    authorityUid: opts.authorityUid,
    authorityEpoch: 0,
  };
}

export function pkLuckyActive(state: PkState, now: number): boolean {
  return !state.finished && now >= state.luckyStartsAt && now < state.luckyEndsAt;
}

/**
 * Aplica um presente validado ao placar. Retorna o novo estado ou o mesmo
 * (presente fora do PK: destinatário não é capitão, PK acabado, etc.).
 */
export function applyGiftToPk(
  state: PkState,
  gift: { toUid: string; fromUid: string; fromName: string; price: number; qty: number; at: number },
): PkState {
  if (state.finished || gift.at < state.startedAt || gift.at > state.endsAt) return state;
  const team = gift.toUid === state.teamA.uid ? 'a' : gift.toUid === state.teamB.uid ? 'b' : null;
  if (!team) return state;
  const base = Math.max(0, Math.floor(gift.price)) * Math.max(1, Math.min(100, Math.floor(gift.qty) || 1));
  if (base <= 0) return state;
  const points = pkLuckyActive(state, gift.at) ? base * 2 : base;
  const contributors = [...state.contributors];
  const idx = contributors.findIndex((c) => c.uid === gift.fromUid && c.team === team);
  if (idx >= 0) contributors[idx] = { ...contributors[idx], points: contributors[idx].points + points };
  else contributors.push({ uid: gift.fromUid, name: gift.fromName, team, points });
  contributors.sort((x, y) => y.points - x.points);
  return {
    ...state,
    scoreA: state.scoreA + (team === 'a' ? points : 0),
    scoreB: state.scoreB + (team === 'b' ? points : 0),
    contributors: contributors.slice(0, 20),
  };
}

export function finishPk(state: PkState): PkState {
  if (state.finished) return state;
  return {
    ...state,
    finished: true,
    winner: state.scoreA === state.scoreB ? 'draw' : state.scoreA > state.scoreB ? 'a' : 'b',
  };
}

/** Extrai o ID de um link do YouTube em qualquer formato comum:
 *  watch, youtu.be, shorts, live, embed, music, m., link dentro de
 *  texto compartilhado ("olha esse vídeo https://...") e ID puro. */
export function parseYoutubeId(raw: string): string {
  const text = (raw ?? '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  const found = text.match(/https?:\/\/[^\s"'<>]+/i)?.[0] ?? text;
  try {
    const u = new URL(found.startsWith('http') ? found : `https://${found}`);
    const host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.|music\.|gaming\.)/, '');
    let id = '';
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id =
        u.searchParams.get('v') ??
        u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{6,20})\/?$/)?.[1] ??
        '';
      if (!id && u.pathname === '/attribution_link') {
        const inner = u.searchParams.get('u') ?? '';
        id = parseYoutubeId(`https://youtube.com${inner}`);
      }
    } else if (host === 'youtu.be') {
      id = u.pathname.match(/^\/([A-Za-z0-9_-]{6,20})\/?$/)?.[1] ?? '';
    }
    return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : '';
  } catch {
    return '';
  }
}

/**
 * Fim do vídeo: próximo da fila tocando, ou estado final pausado no fim
 * (nunca continua "tocando" além da duração, senão a deriva fica
 * buscando um ponto que não existe).
 */
export function cinemaAfterEnd(state: CinemaState, now: number, controllerUid: string): CinemaState {
  const [next, ...rest] = state.queue;
  if (next) {
    return { videoId: next.videoId, title: next.title, playing: true, positionSec: 0, updatedAt: now, queue: rest, controllerUid };
  }
  return { ...state, playing: false, positionSec: Math.max(0, state.positionSec), updatedAt: now, controllerUid };
}

/** Onde o vídeo deveria estar agora, pelo relógio do controlador. */
export function expectedCinemaPosition(state: CinemaState, now: number): number {
  if (!state.playing) return Math.max(0, state.positionSec);
  return Math.max(0, state.positionSec + (now - state.updatedAt) / 1000);
}

/** Avançar/voltar do dono vale para TODOS: alvo calculado da posição
 *  esperada agora (não da posição velha do estado), preso entre 0 e o
 *  fim. Perto do fim, +10 para 2s antes de acabar — nunca pula o fim
 *  nem volta para trás sem querer. */
export function cinemaSeekTarget(state: CinemaState, deltaSec: number, durationSec: number, now: number): number {
  const cur = expectedCinemaPosition(state, now);
  const max = durationSec > 4 ? durationSec - 2 : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(cur + deltaSec, max));
}

/** Barra de posição: soltar confirma preso ao vídeo (0..fim-2). */
export function cinemaScrubTarget(valueSec: number, durationSec: number): number {
  const max = durationSec > 4 ? durationSec - 2 : Math.max(0, valueSec);
  return Math.max(0, Math.min(valueSec, max));
}

export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/* ---------------- PK sem autoridade (lote 3) ----------------
 * Antes: se o aparelho que iniciou o PK saísse, ninguém pontuava,
 * ninguém encerrava e o PK congelava sem resultado para sempre.
 * Agora a autoridade viaja no estado (authorityUid + epoch):
 * - sucessor determinístico = moderador presente de menor UID
 *   (dono/admin/UID 1); todos calculam o mesmo, só ele assume,
 *   com epoch+1 — estado da autoridade antiga (epoch menor) é
 *   ignorado, então ela não volta a pontuar se reaparecer;
 * - sem moderador presente, ninguém pontua presente novo, mas no
 *   horário final TODOS encerram localmente com o último placar
 *   conhecido (finishPk é determinístico): resultado sempre sai;
 * - presente pontuado durante a troca de autoridade pode se perder
 *   (o sucessor só conta o que vê depois de assumir) — limite do
 *   cliente; placar autoritativo no servidor é Fase 2.
 */
export function pkSuccessor(
  presentUids: readonly string[],
  moderatorUids: readonly string[],
  authorityUid: string | undefined,
): string | null {
  const present = new Set(presentUids);
  const candidates = [...new Set(moderatorUids)]
    .filter((uid) => present.has(uid) && uid !== authorityUid)
    .sort((a, b) => Number(a) - Number(b));
  return candidates[0] ?? null;
}

export type PkTakeoverDecision = 'mine' | 'assume' | 'wait' | 'finish-local';

export function pkTakeoverDecision(opts: {
  state: PkState;
  myUid: string;
  presentUids: readonly string[];
  moderatorUids: readonly string[];
  now: number;
  /** ms desde o último pk-state recebido (autoridade presente mas muda). */
  silentMs?: number;
}): PkTakeoverDecision {
  const { state, myUid, presentUids, moderatorUids, now } = opts;
  if (state.finished) return 'wait';
  if (state.authorityUid === myUid) return 'mine';
  const authorityHere = state.authorityUid ? presentUids.includes(state.authorityUid) : false;
  const authoritySilent = authorityHere && (opts.silentMs ?? 0) > 25_000;
  if (authorityHere && !authoritySilent) return 'wait';
  const successor = pkSuccessor(presentUids, moderatorUids, state.authorityUid);
  if (successor === myUid) return 'assume';
  if (now >= state.endsAt && !successor) return 'finish-local';
  // Sucessor existe (outro aparelho): ele assume e encerra; se ele
  // também sumir, a próxima rodada recalcula. Passado o fim + folga
  // sem estado novo, encerro local para nunca congelar sem resultado.
  if (now >= state.endsAt + 15_000 && (opts.silentMs ?? 0) > 15_000) return 'finish-local';
  return 'wait';
}

/** Estado assumido pelo sucessor: mesmo PK, autoridade nova, epoch+1. */
export function assumePk(state: PkState, successorUid: string): PkState {
  return {
    ...state,
    authorityUid: successorUid,
    authorityEpoch: (state.authorityEpoch ?? 0) + 1,
  };
}

/**
 * Aceito este pk-state recebido? Mesmo PK: epoch menor que o atual
 * é da autoridade antiga e cai; placar nunca anda para trás dentro
 * do mesmo epoch (replay de estado velho não apaga pontos).
 */
export function pkStateAcceptable(current: PkState | null, incoming: PkState | null): boolean {
  if (!incoming) return true;
  if (!current || current.id !== incoming.id) return true;
  const curEpoch = current.authorityEpoch ?? 0;
  const inEpoch = incoming.authorityEpoch ?? 0;
  if (inEpoch < curEpoch) return false;
  if (inEpoch === curEpoch && (incoming.scoreA < current.scoreA || incoming.scoreB < current.scoreB)) return false;
  if (current.finished && !incoming.finished) return false;
  return true;
}

/* ---------------- Autoridade amarrada ao remetente (V35) ----------------
 * Estado de PK/Cinema aceito pelo wire precisa declarar como
 * autoridade QUEM MANDOU: admin forjando `authorityUid`/`controllerUid`
 * de outra pessoa (ex.: do dono ou do UID 1) não entra. Todo caminho
 * legítimo já manda o próprio UID (criar, assumir, retransmitir,
 * controlar); estado sem autoridade declarada (cliente antigo) é
 * atribuído ao remetente. Placar absurdo também cai: presente mais
 * caro x100 no momento de sorte rende ~1 milhão de pontos, então
 * placar acima do teto abaixo não nasceu de presente de verdade —
 * placar autoritativo continua sendo o servidor (Fase 2). */
export const PK_MAX_PLAUSIBLE_SCORE = 50_000_000;

export function pkStateFromSender(state: PkState | null, senderUid: string): PkState | null {
  if (!state) return null;
  if (state.authorityUid && state.authorityUid !== senderUid) return null;
  if (!Number.isFinite(state.scoreA) || !Number.isFinite(state.scoreB)) return null;
  if (state.scoreA < 0 || state.scoreB < 0) return null;
  if (state.scoreA > PK_MAX_PLAUSIBLE_SCORE || state.scoreB > PK_MAX_PLAUSIBLE_SCORE) return null;
  return { ...state, authorityUid: senderUid };
}

/* ---------------- PK do servidor x rebaixamento legacy (073) ----------------
 * Defeito bloqueante (validador 2026-12-17): pk-state SEM serverPkId
 * era adotado verbatim, então um admin forjava um PK "legacy" com
 * placar/janela inventados por cima do PK do servidor — ou num
 * servidor que já tem a 073, onde PK local nem deveria nascer.
 * Regra: legacy só existe em servidor sem a 073 e sem PK do
 * servidor nesta tela. Conhecida a RPC 073 (start/score/finish
 * respondeu alguma vez nesta sessão) ou havendo serverPkId atual
 * (ativo ou recém-encerrado, até limpar), pk-state legacy é
 * rebaixamento forjável e cai inteiro. */
export function pkLegacyDowngradeBlocked(
  current: PkState | null,
  incoming: PkState,
  serverRpcKnownPresent: boolean,
): boolean {
  if (incoming.serverPkId) return false;
  if (serverRpcKnownPresent) return true;
  return !!current?.serverPkId;
}

/** Verdade do room_pk_score (073), forma estrutural de ServerPk. */
export interface ServerPkTruth {
  id: string;
  roomCode: string;
  teamAuid: string;
  teamBuid: string;
  scoreA: number;
  scoreB: number;
  contributors: PkState['contributors'];
  authorityUid: string;
  punishment: string;
  durationMin: number;
  startedAt: number;
  endsAt: number;
  luckyStartsAt: number;
  luckyEndsAt: number;
  finished: boolean;
  winner: PkState['winner'];
}

/**
 * Estado exibido de um PK do servidor nasce SÓ da resposta do
 * room_pk_score: capitães (UID), janela, momento de sorte, placar,
 * contribuidores, punição e vencedor são do servidor — o fio só
 * anuncia o serverPkId. Nome de capitão é cosmético: vem da sala
 * (nameForUid) ou do fio/atual SOMENTE se o UID bater com o capitão
 * do servidor; fio divergente não troca capitão nem janela, e
 * resposta de outra sala não entra (null). Autoridade assumida por
 * sucessor (epoch > 0 no mesmo PK) é preservada para o relógio de
 * retransmissão não regredir ao autor original que já saiu.
 */
export function pkStateFromServerTruth(
  srv: ServerPkTruth,
  opts: {
    roomCode: string;
    wire?: PkState | null;
    current?: PkState | null;
    nameForUid?: (uid: string) => string | undefined;
  },
): PkState | null {
  if (srv.roomCode !== opts.roomCode) return null;
  const nameFor = (uid: string): string => {
    const fromRoom = opts.nameForUid?.(uid)?.trim();
    if (fromRoom) return fromRoom.slice(0, 40);
    for (const s of [opts.current, opts.wire]) {
      if (!s) continue;
      if (s.teamA.uid === uid && s.teamA.name.trim()) return s.teamA.name.trim().slice(0, 40);
      if (s.teamB.uid === uid && s.teamB.name.trim()) return s.teamB.name.trim().slice(0, 40);
    }
    return 'Usuário';
  };
  const sameCurrent = opts.current?.serverPkId === srv.id ? opts.current : null;
  const assumedAuthority =
    sameCurrent && (sameCurrent.authorityEpoch ?? 0) > 0 && sameCurrent.authorityUid
      ? sameCurrent.authorityUid
      : null;
  return {
    id: srv.id,
    startedAt: srv.startedAt,
    endsAt: srv.endsAt,
    durationMin: srv.durationMin,
    punishment: srv.punishment,
    teamA: { uid: srv.teamAuid, name: nameFor(srv.teamAuid) },
    teamB: { uid: srv.teamBuid, name: nameFor(srv.teamBuid) },
    scoreA: srv.scoreA,
    scoreB: srv.scoreB,
    contributors: srv.contributors,
    luckyStartsAt: srv.luckyStartsAt,
    luckyEndsAt: srv.luckyEndsAt,
    finished: srv.finished,
    winner: srv.winner,
    authorityUid: assumedAuthority ?? srv.authorityUid,
    authorityEpoch: sameCurrent?.authorityEpoch ?? 0,
    serverPkId: srv.id,
  };
}

/**
 * Um PK do servidor anunciado pode substituir o atual? Replay de PK
 * antigo (encerrado) ou de outro PK enquanto o atual está ativo e
 * dentro da janela não entra — no servidor há um PK ativo por sala,
 * então troca legítima só depois do atual encerrar/vencer.
 */
export function pkServerReplacementAllowed(
  current: PkState | null,
  srv: ServerPkTruth,
  now: number,
): boolean {
  if (!current?.serverPkId || current.serverPkId === srv.id) return true;
  if (current.finished || now >= current.endsAt) return true;
  return false;
}

export function cinemaStateFromSender(state: CinemaState | null, senderUid: string): CinemaState | null {
  if (!state) return null;
  if (state.controllerUid !== senderUid) return null;
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(state.videoId)) return null;
  return state;
}
