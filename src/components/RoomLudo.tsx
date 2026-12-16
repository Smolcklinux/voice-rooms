import { Icon } from './icons';
import Pet from './Pet';

export interface LudoPlayer { uid: string; name: string; bot?: boolean; quit?: boolean }
export interface LudoState {
  players: LudoPlayer[];
  tokens: number[][];
  turn: number;
  dice: number;
  rolled: boolean;
  winner: number | null;
  log: string;
  /** Lote 3: identidade/autoridade da partida. Se o aparelho
   * autoridade sair, um sucessor determinístico assume com epoch+1;
   * estado de epoch menor ou seq menor é ignorado (sem voltar no
   * tempo). finished = encerrada com resultado (vitória, saída de
   * todos ou fechamento pelo dono no meio — nunca some sem resultado). */
  id?: string;
  authorityUid?: string;
  authorityEpoch?: number;
  seq?: number;
  finished?: boolean;
}

export const LUDO_BOTS: LudoPlayer[] = [
  { uid: '20000001', name: 'Luna', bot: true },
  { uid: '20000002', name: 'Rafa', bot: true },
  { uid: '20000003', name: 'Bia', bot: true },
  { uid: '20000004', name: 'Theo', bot: true },
  { uid: '20000005', name: 'Maya', bot: true },
  { uid: '20000006', name: 'Enzo', bot: true },
];

const PATH: [number, number][] = [
  [6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],[14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0],
];
const HOME: [number, number][][] = [
  [[7,1],[7,2],[7,3],[7,4],[7,5]],
  [[1,7],[2,7],[3,7],[4,7],[5,7]],
  [[7,13],[7,12],[7,11],[7,10],[7,9]],
  [[13,7],[12,7],[11,7],[10,7],[9,7]],
];
const OFFSET = [0, 13, 26, 39];
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
export const LUDO_COLORS = ['#ec4899', '#f59e0b', '#8b5cf6', '#06b6d4'];
const BASE_CELLS: [number, number][][] = [
  [[1,1],[1,4],[4,1],[4,4]],
  [[1,10],[1,13],[4,10],[4,13]],
  [[10,10],[10,13],[13,10],[13,13]],
  [[10,1],[10,4],[13,1],[13,4]],
];

function canMove(pos: number, dice: number) {
  if (!dice || pos === 56) return false;
  if (pos === -1) return dice === 6;
  return pos + dice <= 56;
}
function cellOf(p: number, pos: number, i: number): [number, number] {
  if (pos === -1) return BASE_CELLS[p][i];
  if (pos <= 50) return PATH[(OFFSET[p] + pos) % 52];
  if (pos <= 55) return HOME[p][pos - 51];
  return [7, 7];
}

export function newLudoState(players: LudoPlayer[], authorityUid?: string, id?: string): LudoState {
  return {
    players,
    tokens: players.map(() => [-1, -1, -1, -1]),
    turn: 0, dice: 0, rolled: false, winner: null,
    log: `${players[0]?.name ?? ''} começa. Role o dado.`,
    id,
    authorityUid,
    authorityEpoch: 0,
    seq: 0,
    finished: false,
  };
}

/** Progresso de um jogador (para encerrar com resultado justo). */
export function ludoProgress(s: LudoState, player: number): number {
  return (s.tokens[player] ?? []).reduce((sum, pos) => sum + (pos === -1 ? 0 : pos + 1), 0);
}

/**
 * Encerra a partida COM resultado (lote 3): quem tem mais peças em
 * casa/progresso vence; empate de verdade fica empate. Usado quando
 * o dono fecha no meio, quando a autoridade some sem sucessor e
 * quando só restam bots. Nunca congela nem some sem resultado.
 */
export function finishLudo(s: LudoState, reason: string): LudoState {
  if (s.finished || s.winner !== null) return { ...s, finished: true };
  const active = s.players.map((p, i) => ({ p, i })).filter(({ p }) => !p.quit);
  if (active.length === 1) {
    return { ...s, finished: true, winner: active[0].i, rolled: false, dice: 0, log: `${active[0].p.name} venceu — ${reason}` };
  }
  const scored = active.map(({ p, i }) => ({ p, i, score: ludoProgress(s, i) })).sort((a, b) => b.score - a.score);
  if (scored.length === 0 || (scored[1] && scored[0].score === scored[1].score)) {
    return { ...s, finished: true, winner: null, rolled: false, dice: 0, log: `Partida encerrada em empate — ${reason}` };
  }
  return { ...s, finished: true, winner: scored[0].i, rolled: false, dice: 0, log: `${scored[0].p.name} venceu no progresso das peças — ${reason}` };
}

/**
 * Sucessor determinístico da autoridade do Ludo: moderador presente
 * de menor UID; sem moderador, jogador humano presente de menor UID;
 * sem jogador, qualquer humano presente de menor UID (ele só roda
 * dado/bots, não joga). Bots nunca são autoridade. Todos calculam o
 * mesmo sucessor a partir da mesma lista de presentes.
 */
export function ludoSuccessor(
  state: LudoState,
  presentUids: readonly string[],
  moderatorUids: readonly string[],
): string | null {
  const present = new Set(presentUids);
  const byUid = (a: string, b: string) => Number(a) - Number(b);
  const mods = [...new Set(moderatorUids)].filter((u) => present.has(u) && u !== state.authorityUid).sort(byUid);
  if (mods.length) return mods[0];
  const players = state.players.filter((p) => !p.bot && !p.quit && present.has(p.uid) && p.uid !== state.authorityUid).map((p) => p.uid).sort(byUid);
  if (players.length) return players[0];
  const anyone = [...present].filter((u) => u !== state.authorityUid).sort(byUid);
  return anyone[0] ?? null;
}

export function assumeLudo(state: LudoState, successorUid: string): LudoState {
  return {
    ...state,
    authorityUid: successorUid,
    authorityEpoch: (state.authorityEpoch ?? 0) + 1,
    seq: (state.seq ?? 0) + 1,
    log: state.finished || state.winner !== null ? state.log : `${state.log} (outro jogador assumiu a partida)`,
  };
}

/**
 * Valida um ludo-state vindo do wire (lote 3): formato fechado,
 * jogadores/peças dentro da faixa, mesma partida = mesmos jogadores,
 * epoch/seq nunca andam para trás. Quem pode mandar (dono,
 * autoridade atual ou sucessor determinístico) é conferido na tela,
 * que conhece presentes/moderadores.
 */
export function sanitizeLudoState(raw: unknown, current: LudoState | null): LudoState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  if (!Array.isArray(m.players) || m.players.length < 2 || m.players.length > 4) return null;
  const players: LudoPlayer[] = [];
  for (const rawP of m.players) {
    if (!rawP || typeof rawP !== 'object') return null;
    const p = rawP as Record<string, unknown>;
    if (typeof p.uid !== 'string' || !/^(?:[1-9]|[1-4]\d|50|[1-9]\d{7})$/.test(p.uid)) return null;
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
    if (!Array.isArray(row) || row.length !== 4) return null;
    if (!row.every((v) => Number.isInteger(v) && (v as number) >= -1 && (v as number) <= 56)) return null;
    tokens.push([...(row as number[])]);
  }
  const turn = m.turn;
  const dice = m.dice;
  if (!Number.isInteger(turn) || (turn as number) < 0 || (turn as number) >= players.length) return null;
  if (!Number.isInteger(dice) || (dice as number) < 0 || (dice as number) > 6) return null;
  const winner = m.winner === null || m.winner === undefined ? null : m.winner;
  if (winner !== null && (!Number.isInteger(winner) || (winner as number) < 0 || (winner as number) >= players.length)) return null;
  const id = typeof m.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(m.id) ? m.id : undefined;
  const epoch = Number.isInteger(m.authorityEpoch) ? Math.min(1000, Math.max(0, m.authorityEpoch as number)) : 0;
  const seq = Number.isInteger(m.seq) ? Math.min(1_000_000, Math.max(0, m.seq as number)) : 0;
  if (current && id && current.id && id === current.id) {
    // Mesma partida: jogadores não trocam no meio, epoch/seq só sobem.
    if (players.map((p) => p.uid).join(',') !== current.players.map((p) => p.uid).join(',')) return null;
    if (epoch < (current.authorityEpoch ?? 0)) return null;
    if (epoch === (current.authorityEpoch ?? 0) && seq < (current.seq ?? 0)) return null;
    if ((current.finished || current.winner !== null) && !(m.finished === true || winner !== null)) return null;
  }
  return {
    players,
    tokens,
    turn: turn as number,
    dice: dice as number,
    rolled: m.rolled === true,
    winner: winner as number | null,
    log: typeof m.log === 'string' ? m.log.slice(0, 160) : '',
    id,
    authorityUid: typeof m.authorityUid === 'string' ? m.authorityUid : undefined,
    authorityEpoch: epoch,
    seq,
    finished: m.finished === true || winner !== null,
  };
}

/** Próxima versão do estado (seq sobe a cada mudança da autoridade). */
export function bumpLudo(s: LudoState): LudoState {
  return { ...s, seq: (s.seq ?? 0) + 1, finished: s.finished === true || s.winner !== null };
}

/** Item 26: prazo de cada ação da vez (rolar ou mover), em segundos.
 * A autoridade impõe; todo aparelho mostra a contagem. */
export const LUDO_TURN_SECONDS = 30;
/** Item 26: folga para o jogador da vez que sumiu da sala antes do
 * pulo automático (queda rápida de conexão não perde a vez). */
export const LUDO_ABSENT_SKIP_SECONDS = 8;

/** Próximo jogador que não desistiu, a partir de `from` (exclusive). */
function nextActiveTurn(s: LudoState, from: number): number {
  let turn = from;
  do { turn = (turn + 1) % s.players.length; } while (s.players[turn].quit && turn !== from);
  return turn;
}

/**
 * Item 26: pulo automático da vez — jogador saiu da sala ou ficou
 * sem agir até o prazo. Não é desistência: ele continua na partida
 * e joga quando a vez voltar (se estiver de volta). Sem captura e
 * sem mexer em peça nenhuma; dado pendente é descartado.
 */
export function ludoSkipTurn(s: LudoState, reason: string): LudoState {
  if (s.finished || s.winner !== null) return s;
  const current = s.players[s.turn];
  if (!current || current.quit) return s;
  const active = s.players.filter((p) => !p.quit);
  if (active.length <= 1) return s;
  const turn = nextActiveTurn(s, s.turn);
  return {
    ...s,
    turn,
    dice: 0,
    rolled: false,
    log: `${current.name} perdeu a vez — ${reason} Vez de ${s.players[turn].name}.`,
  };
}

/** Dado justo: aleatório do aparelho da autoridade, sem manipulação. */
export function ludoQuit(s: LudoState, uid: string): LudoState {
  const players = s.players.map((p) => (p.uid === uid ? { ...p, quit: true } : p));
  const active = players.map((p, i) => (p.quit ? -1 : i)).filter((i) => i >= 0);
  if (active.length === 1) {
    return { ...s, players, winner: active[0], finished: true, rolled: false, dice: 0, log: `${players[active[0]].name} venceu — os outros saíram da partida.` };
  }
  let turn = s.turn;
  if (players[turn]?.quit) {
    do { turn = (turn + 1) % players.length; } while (players[turn].quit);
  }
  return { ...s, players, turn, rolled: players[s.turn]?.quit ? false : s.rolled, dice: players[s.turn]?.quit ? 0 : s.dice, log: `${players.find((p) => p.uid === uid)?.name ?? 'Jogador'} saiu da partida.` };
}

export function ludoRoll(s: LudoState): LudoState {
  if (s.winner !== null || s.rolled) return s;
  const dice = 1 + Math.floor(Math.random() * 6);
  const movable = s.tokens[s.turn].some((pos) => canMove(pos, dice));
  if (!movable) {
    let turn = s.turn; if (dice !== 6) { do { turn = (turn + 1) % s.players.length; } while (s.players[turn].quit); }
    return { ...s, dice, rolled: false, turn, log: `${s.players[s.turn].name} tirou ${dice} e não pode mover.` };
  }
  return { ...s, dice, rolled: true, log: `${s.players[s.turn].name} tirou ${dice}. Escolha uma peça.` };
}

export function ludoMove(s: LudoState, token: number): LudoState {
  if (s.winner !== null || !s.rolled) return s;
  const p = s.turn;
  const pos = s.tokens[p][token];
  if (!canMove(pos, s.dice)) return s;
  const tokens = s.tokens.map((t) => [...t]);
  const next = pos === -1 ? 0 : pos + s.dice;
  tokens[p][token] = next;
  const captured = false;
  const winner = tokens[p].every((t) => t === 56) ? p : null;
  const extra = s.dice === 6 || captured || next === 56;
  const nextTurn = winner !== null || extra ? p : nextActiveTurn(s, p);
  return {
    ...s, tokens, dice: 0, rolled: false, winner,
    turn: nextTurn,
    log: winner !== null
      ? `${s.players[p].name} venceu o Ludo!`
      : extra
        ? `${s.players[p].name} joga de novo.`
        : `Vez de ${s.players[nextTurn].name}.`,
  };
}

/** Escolha justa do bot: captura > sair da base > avançar a mais adiantada. */
export function botToken(s: LudoState): number {
  const p = s.turn;
  const options = s.tokens[p].map((pos, i) => (canMove(pos, s.dice) ? i : -1)).filter((i) => i >= 0);
  if (!options.length) return -1;
  for (const i of options) {
    const next = s.tokens[p][i] === -1 ? 0 : s.tokens[p][i] + s.dice;
    if (next > 50) continue;
    const abs = (OFFSET[p] + next) % 52;
    if (SAFE.has(abs)) continue;
    const hit = s.tokens.some((t, op) => op !== p && t.some((opos) => opos >= 0 && opos <= 50 && (OFFSET[op] + opos) % 52 === abs));
    if (hit) return i;
  }
  const out = options.find((i) => s.tokens[p][i] === -1);
  if (out !== undefined) return out;
  return options.sort((a, b) => s.tokens[p][b] - s.tokens[p][a])[0];
}

export default function RoomLudo({
  state, myUid, isHost, canManage, waiting, turnLeft, onStart, onCancelWaiting, onRoll, onMove, onClose, onQuit, invitees, invited, onInvite,
}: {
  state: LudoState | null;
  myUid: string;
  isHost: boolean;
  /** Autoridade atual da partida (pode ser sucessor, não só o dono). */
  canManage?: boolean;
  waiting: number | null;
  /** Item 26: segundos restantes da vez (humano); null fora de vez humana. */
  turnLeft?: number | null;
  onStart: () => void;
  /** Item 46: cancela a contagem de 10s antes dos bots completarem. */
  onCancelWaiting?: () => void;
  onRoll: () => void;
  onMove: (token: number) => void;
  onClose: () => void;
  onQuit: () => void;
  invitees: { uid: string; name: string }[];
  invited: string[];
  onInvite: (uid: string) => void;
}) {
  const myTurn = state ? state.players[state.turn]?.uid === myUid : false;
  // Item 27: peças na mesma casa se deslocam em leque/grade em vez de
  // se cobrirem — cada uma continua visível e tocável pelo número.
  const tokenStacks = new Map<string, { dx: number; dy: number; count: number }>();
  if (state) {
    const byCell = new Map<string, string[]>();
    state.tokens.forEach((t, p) => t.forEach((pos, i) => {
      const [r, c] = cellOf(p, pos, i);
      const key = `${r},${c}`;
      byCell.set(key, [...(byCell.get(key) ?? []), `${p}-${i}`]);
    }));
    for (const keys of byCell.values()) {
      const count = keys.length;
      keys.forEach((key, idx) => {
        let dx = 0;
        let dy = 0;
        if (count === 2) dx = idx === 0 ? -1.6 : 1.6;
        else if (count === 3) { dx = [-1.6, 1.6, 0][idx]; dy = [-1.3, -1.3, 1.5][idx]; }
        else if (count === 4) { dx = idx % 2 === 0 ? -1.6 : 1.6; dy = idx < 2 ? -1.6 : 1.6; }
        else if (count > 4) {
          const cols = Math.ceil(Math.sqrt(count));
          const rows = Math.ceil(count / cols);
          dx = ((idx % cols) - (cols - 1) / 2) * 2.1;
          dy = (Math.floor(idx / cols) - (rows - 1) / 2) * 2.1;
        }
        tokenStacks.set(key, { dx, dy, count });
      });
    }
  }
  const movableTokens = state && myTurn && state.rolled && !state.finished && state.winner === null
    ? state.tokens[state.turn].map((pos, i) => (canMove(pos, state.dice) ? i : -1)).filter((i) => i >= 0)
    : [];
  return (
    <div className="rounded-3xl bg-panel2 p-4 ring-1 ring-paper/15">
      <div className="flex items-center justify-between">
        <h3 className="flex min-w-0 items-center gap-2 text-lg font-semibold text-paper">
          <Icon name="dice" size={20} /> Ludo da Galera
          <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-medium text-mist ring-1 ring-[var(--fallou-border)]">Modo Ludo</span>
        </h3>
        <button onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar Ludo">
          <Icon name="close" size={18} />
        </button>
      </div>
      {!state ? (
        <div className="py-6 text-center">
          <p className="text-sm leading-relaxed text-faint/80">
            {waiting !== null
              ? `Aguardando jogadores subirem nas cadeiras... (${waiting}s) Se ninguém entrar, os parceiros completam a mesa. Fechar cancela a contagem.`
              : 'Quem estiver nas cadeiras joga. Se faltar gente, os parceiros completam a mesa.'}
          </p>
          {waiting !== null && isHost && onCancelWaiting && (
            <button onClick={onCancelWaiting} className="mt-4 min-h-11 rounded-full bg-paper/10 px-6 text-sm font-semibold text-paper active:scale-95">
              Cancelar contagem
            </button>
          )}
          {isHost && waiting === null && (
            <>
              {invitees.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs font-medium text-faint/70">Convidar quem está na sala:</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                    {invitees.map((u) => (
                      <button key={u.uid} onClick={() => onInvite(u.uid)} className={`min-h-11 rounded-full px-4 text-xs font-medium active:scale-95 ${invited.includes(u.uid) ? 'bg-brand text-paper' : 'bg-paper/10 text-mist'}`}>
                        {invited.includes(u.uid) ? 'Convidado: ' : 'Convidar '}{u.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button onClick={onStart} className="mt-4 min-h-11 rounded-full bg-brand px-6 text-sm font-semibold text-paper active:scale-95">
                Iniciar Ludo
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {state.players.map((p, i) => {
              const active = state.turn === i && state.winner === null && !state.finished;
              return (
                <div
                  key={p.uid}
                  className={`rounded-2xl px-1 py-2.5 text-center ring-1 transition ${active ? 'scale-[1.03]' : 'opacity-85'}`}
                  style={{
                    background: `linear-gradient(180deg, ${LUDO_COLORS[i]}2e, ${LUDO_COLORS[i]}12)`,
                    ['--tw-ring-color' as string]: active ? LUDO_COLORS[i] : `${LUDO_COLORS[i]}55`,
                    boxShadow: active ? `0 0 22px ${LUDO_COLORS[i]}66, inset 0 1px 0 rgba(255,255,255,.18)` : 'inset 0 1px 0 rgba(255,255,255,.1)',
                  }}
                >
                  <span className="relative mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#171126] text-lg font-bold ring-[3px]" style={{ ['--tw-ring-color' as string]: LUDO_COLORS[i], color: LUDO_COLORS[i] }}>
                    {p.quit ? '—' : p.name.slice(0, 1)}
                    <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-inkdeep text-paper ring-1 ring-paper/30">
                      <Icon name="mic" size={10} />
                    </span>
                    <span className="absolute -left-1 -top-1 rounded-full bg-inkdeep px-1 text-[11px] font-medium text-paper ring-1 ring-paper/30">{state.tokens[i].filter((t) => t === 56).length}/4</span>
                  </span>
                  <span className="mt-1.5 block truncate text-xs font-bold text-paper">{p.name}</span>
                  <span className="block text-[11px] font-bold" style={{ color: active ? LUDO_COLORS[i] : '#93a1b5' }}>
                    {p.quit ? 'Saiu' : state.winner === i ? 'Venceu' : active ? (p.uid === myUid ? 'Sua vez' : 'Jogando') : 'Aguardando'}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="relative mx-auto mt-6 aspect-square w-full max-w-[360px] overflow-hidden rounded-[20px] bg-[radial-gradient(circle_at_center,#2b1d55,#120e24_72%)] shadow-2xl ring-1 ring-brand/50 [transform:perspective(700px)_rotateX(38deg)_rotateZ(-4deg)]">
            {LUDO_COLORS.map((color, p) => (
              <span key={p} className="absolute rounded-2xl opacity-35 ring-1 ring-white/20" style={{
                left: p === 1 || p === 2 ? '60%' : '0%', top: p >= 2 ? '60%' : '0%',
                width: '40%', height: '40%', background: `radial-gradient(circle at center, ${color}, transparent 78%)`,
              }} />
            ))}
            <span className="absolute left-1/2 top-1/2 h-[13%] w-[13%] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-md bg-[conic-gradient(#ec4899_0_25%,#f59e0b_0_50%,#8b5cf6_0_75%,#06b6d4_0)] shadow-lg ring-1 ring-white/40" />
            {PATH.map(([r, c], i) => (
              <span key={i} className={`absolute rounded-[3px] ${SAFE.has(i) ? 'bg-amber-300/50' : 'bg-paper/15'}`} style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%' }} />
            ))}
            {HOME.flatMap((cells, p) => cells.map(([r, c], i) => (
              <span key={`${p}-${i}`} className="absolute rounded-[3px] opacity-60" style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%', background: LUDO_COLORS[p] }} />
            )))}
            {state.tokens.flatMap((t, p) => t.map((pos, i) => {
              const [r, c] = cellOf(p, pos, i);
              const mine = myTurn && p === state.turn && state.rolled && canMove(pos, state.dice);
              const stack = tokenStacks.get(`${p}-${i}`) ?? { dx: 0, dy: 0, count: 1 };
              const visual = stack.count <= 1 ? '5.6%' : stack.count <= 4 ? '4.8%' : '3.6%';
              return (
                <button
                  key={`${p}-${i}`}
                  disabled={!mine}
                  onClick={() => onMove(i)}
                  // Item 27: peça que pode mover ganha alvo de toque de
                  // 44px (a casa tem ~24px); as outras não capturam toque.
                  className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center ${mine ? 'z-20' : 'pointer-events-none z-10'}`}
                  style={{
                    left: `${((c + 0.5) / 15) * 100 + stack.dx}%`,
                    top: `${((r + 0.5) / 15) * 100 + stack.dy}%`,
                    width: mine ? 44 : visual,
                    height: mine ? 44 : undefined,
                    aspectRatio: mine ? undefined : '1',
                  }}
                  aria-label={mine ? `Mover peça ${i + 1} de ${state.players[p].name}` : `Peça ${i + 1} de ${state.players[p].name}`}
                >
                  <span
                    className={`flex items-center justify-center rounded-full text-[11px] font-semibold text-white shadow-[0_3px_6px_rgba(0,0,0,.55),inset_0_2px_3px_rgba(255,255,255,.65)] ring-2 transition-[background-color,border-color,color,opacity,transform] duration-500 ${mine ? 'animate-bounce ring-paper' : 'ring-black/40'}`}
                    style={{
                      width: mine ? 22 : '100%',
                      height: mine ? 22 : '100%',
                      background: `radial-gradient(circle at 35% 30%, #ffffff88, transparent 42%), ${LUDO_COLORS[p]}`,
                    }}
                  >
                    {i + 1}
                  </span>
                </button>
              );
            }))}
          </div>
          <p className="mx-auto mt-4 flex w-fit items-center gap-2 rounded-full bg-panel px-4 py-1.5 text-xs font-medium text-mist ring-1 ring-[var(--fallou-border)]">
            <span className="fallou-online-dot h-2 w-2 rounded-full bg-neonemerald" />
            {state.finished || state.winner !== null ? 'Partida encerrada' : 'Partida em andamento'}
            {turnLeft !== null && turnLeft !== undefined && !state.finished && state.winner === null && (
              <span className={turnLeft <= 10 ? 'font-semibold text-amber-300' : 'text-faint/80'}>
                Tempo da vez: {Math.max(0, turnLeft)}s
              </span>
            )}
          </p>
          <p className="mt-2.5 text-center text-sm font-medium text-paper">{state.log}</p>
          {movableTokens.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-medium text-faint/80">Mover:</span>
              {movableTokens.map((i) => (
                <button
                  key={i}
                  onClick={() => onMove(i)}
                  className="min-h-11 rounded-full bg-paper/10 px-4 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                  aria-label={`Mover peça ${i + 1}`}
                >
                  Peça {i + 1}
                  {state.tokens[state.turn][i] === -1 ? ' (sair da base)' : ''}
                </button>
              ))}
            </div>
          )}
          <div className="mt-3 flex items-center justify-center gap-3">
            <Pet size={52} />
            <span className="grid h-14 w-14 grid-cols-3 grid-rows-3 gap-0.5 rounded-2xl bg-gradient-to-br from-white to-[#dbeafe] p-2 shadow-[0_10px_24px_rgba(0,0,0,0.45),0_0_20px_rgba(245,158,11,0.35)] ring-1 ring-solargold/50">
              {[1,2,3,4,5,6,7,8,9].map((n) => {
                const pips: Record<number, number[]> = {1:[5],2:[1,9],3:[1,5,9],4:[1,3,7,9],5:[1,3,5,7,9],6:[1,3,4,6,7,9]};
                return <span key={n} className={`rounded-full ${state.dice && pips[state.dice]?.includes(n) ? 'bg-ink' : 'bg-transparent'}`} />;
              })}
            </span>
            {!state.finished && state.winner === null && (
              <button
                disabled={!myTurn || state.rolled}
                onClick={onRoll}
                className="min-h-11 rounded-full bg-brand px-6 text-sm font-semibold text-paper active:scale-95 disabled:opacity-40"
              >
                {myTurn ? 'Rolar dado' : `Vez de ${state.players[state.turn]?.name}`}
              </button>
            )}
            {(state.finished || state.winner !== null) && (canManage ?? isHost) && (
              <>
                <button onClick={onStart} className="min-h-11 rounded-full bg-brand px-6 text-sm font-semibold text-paper active:scale-95">
                  Jogar de novo
                </button>
                <button onClick={onClose} className="min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
                  Fechar jogo
                </button>
              </>
            )}
            {!state.finished && state.winner === null && state.players.some((p) => p.uid === myUid && !p.quit) && (
              <button onClick={onQuit} className="min-h-11 rounded-full bg-paper/10 px-5 text-sm font-medium text-paper active:scale-95">
                Sair da partida
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
