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
