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
