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
export const LUDO_COLORS = ['#ec4899', '#f59e0b', '#a855f7', '#06b6d4'];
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

export function newLudoState(players: LudoPlayer[]): LudoState {
  return {
    players,
    tokens: players.map(() => [-1, -1, -1, -1]),
    turn: 0, dice: 0, rolled: false, winner: null,
    log: `${players[0]?.name ?? ''} começa. Role o dado.`,
  };
}

/** Dado justo: aleatório do aparelho do dono, sem manipulação. */
export function ludoQuit(s: LudoState, uid: string): LudoState {
  const players = s.players.map((p) => (p.uid === uid ? { ...p, quit: true } : p));
  const active = players.map((p, i) => (p.quit ? -1 : i)).filter((i) => i >= 0);
  if (active.length === 1) {
    return { ...s, players, winner: active[0], rolled: false, dice: 0, log: `${players[active[0]].name} venceu — os outros saíram da partida.` };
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
  return {
    ...s, tokens, dice: 0, rolled: false, winner,
    turn: winner !== null || extra ? p : (() => { let t = p; do { t = (t + 1) % s.players.length; } while (s.players[t].quit); return t; })(),
    log: winner !== null
      ? `${s.players[p].name} venceu o Ludo!`
      : captured
        ? `${s.players[p].name} joga de novo.`
        : extra
          ? `${s.players[p].name} joga de novo.`
          : `Vez de ${s.players[(p + 1) % s.players.length].name}.`,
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
  state, myUid, isHost, waiting, onStart, onRoll, onMove, onClose, onQuit, invitees, invited, onInvite,
}: {
  state: LudoState | null;
  myUid: string;
  isHost: boolean;
  waiting: number | null;
  onStart: () => void;
  onRoll: () => void;
  onMove: (token: number) => void;
  onClose: () => void;
  onQuit: () => void;
  invitees: { uid: string; name: string }[];
  invited: string[];
  onInvite: (uid: string) => void;
}) {
  const myTurn = state ? state.players[state.turn]?.uid === myUid : false;
  return (
    <div className="rounded-3xl bg-panel2 p-4 ring-1 ring-paper/15">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-lg font-black text-paper">
          <Icon name="dice" size={20} /> Ludo da Galera
          <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-bold text-mist ring-1 ring-[var(--fallou-border)]">Modo Ludo</span>
        </h3>
        <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar">
          <Icon name="close" size={18} />
        </button>
      </div>
      {!state ? (
        <div className="py-6 text-center">
          <p className="text-sm leading-relaxed text-faint/80">
            {waiting !== null
              ? `Aguardando jogadores subirem nas cadeiras... (${waiting}s) Se ninguém entrar, os parceiros completam a mesa.`
              : 'Quem estiver nas cadeiras joga. Se faltar gente, os parceiros completam a mesa.'}
          </p>
          {isHost && waiting === null && (
            <>
              {invitees.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs font-bold text-faint/70">Convidar quem está na sala:</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                    {invitees.map((u) => (
                      <button key={u.uid} onClick={() => onInvite(u.uid)} className={`rounded-full px-3 py-1.5 text-xs font-bold active:scale-95 ${invited.includes(u.uid) ? 'bg-brand text-paper' : 'bg-paper/10 text-mist'}`}>
                        {invited.includes(u.uid) ? 'Convidado: ' : 'Convidar '}{u.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button onClick={onStart} className="mt-4 rounded-full bg-brand px-6 py-3 text-sm font-bold text-paper active:scale-95">
                Iniciar Ludo
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {state.players.map((p, i) => {
              const active = state.turn === i && state.winner === null;
              return (
                <div
                  key={p.uid}
                  className={`rounded-[18px] px-1 py-2.5 text-center ring-1 transition ${active ? 'scale-[1.03]' : 'opacity-85'}`}
                  style={{
                    background: `linear-gradient(180deg, ${LUDO_COLORS[i]}2e, ${LUDO_COLORS[i]}12)`,
                    ['--tw-ring-color' as string]: active ? LUDO_COLORS[i] : `${LUDO_COLORS[i]}55`,
                    boxShadow: active ? `0 0 22px ${LUDO_COLORS[i]}66, inset 0 1px 0 rgba(255,255,255,.18)` : 'inset 0 1px 0 rgba(255,255,255,.1)',
                  }}
                >
                  <span className="relative mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#171126] text-lg font-black ring-[3px]" style={{ ['--tw-ring-color' as string]: LUDO_COLORS[i], color: LUDO_COLORS[i] }}>
                    {p.quit ? '—' : p.name.slice(0, 1)}
                    <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-inkdeep text-paper ring-1 ring-paper/30">
                      <Icon name="mic" size={10} />
                    </span>
                    <span className="absolute -left-1 -top-1 rounded-full bg-inkdeep px-1 text-[9px] font-bold text-paper ring-1 ring-paper/30">{state.tokens[i].filter((t) => t === 56).length}/4</span>
                  </span>
                  <span className="mt-1.5 block truncate text-xs font-black text-paper">{p.name}</span>
                  <span className="block text-[10px] font-bold" style={{ color: active ? LUDO_COLORS[i] : '#93a1b5' }}>
                    {p.quit ? 'Saiu' : state.winner === i ? 'Venceu' : active ? (p.uid === myUid ? 'Sua vez' : 'Jogando') : 'Aguardando'}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="relative mx-auto mt-6 aspect-square w-full max-w-[360px] overflow-hidden rounded-[20px] bg-[radial-gradient(circle_at_center,#2b1d55,#120e24_72%)] shadow-2xl ring-1 ring-violet-400/50 [transform:perspective(700px)_rotateX(38deg)_rotateZ(-4deg)]">
            {LUDO_COLORS.map((color, p) => (
              <span key={p} className="absolute rounded-2xl opacity-35 ring-1 ring-white/20" style={{
                left: p === 1 || p === 2 ? '60%' : '0%', top: p >= 2 ? '60%' : '0%',
                width: '40%', height: '40%', background: `radial-gradient(circle at center, ${color}, transparent 78%)`,
              }} />
            ))}
            <span className="absolute left-1/2 top-1/2 h-[13%] w-[13%] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-md bg-[conic-gradient(#ec4899_0_25%,#f59e0b_0_50%,#a855f7_0_75%,#06b6d4_0)] shadow-lg ring-1 ring-white/40" />
            {PATH.map(([r, c], i) => (
              <span key={i} className={`absolute rounded-[3px] ${SAFE.has(i) ? 'bg-amber-300/50' : 'bg-paper/15'}`} style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%' }} />
            ))}
            {HOME.flatMap((cells, p) => cells.map(([r, c], i) => (
              <span key={`${p}-${i}`} className="absolute rounded-[3px] opacity-60" style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%', background: LUDO_COLORS[p] }} />
            )))}
            {state.tokens.flatMap((t, p) => t.map((pos, i) => {
              const [r, c] = cellOf(p, pos, i);
              const mine = myTurn && p === state.turn && state.rolled && canMove(pos, state.dice);
              return (
                <button
                  key={`${p}-${i}`}
                  disabled={!mine}
                  onClick={() => onMove(i)}
                  className={`absolute z-10 flex items-center justify-center rounded-full text-[10px] font-black text-white shadow-[0_3px_6px_rgba(0,0,0,.55),inset_0_2px_3px_rgba(255,255,255,.65)] ring-2 transition-all duration-500 ${mine ? 'animate-bounce ring-paper' : 'ring-black/40'}`}
                  style={{ left: `${(c / 15) * 100 + 0.4}%`, top: `${(r / 15) * 100 + 0.4}%`, width: '5.6%', height: '5.6%', background: `radial-gradient(circle at 35% 30%, #ffffff88, transparent 42%), ${LUDO_COLORS[p]}` }}
                  aria-label={`Peça ${i + 1} de ${state.players[p].name}`}
                >
                  {i + 1}
                </button>
              );
            }))}
          </div>
          <p className="mx-auto mt-4 flex w-fit items-center gap-2 rounded-full bg-panel px-4 py-1.5 text-xs font-bold text-mist ring-1 ring-[var(--fallou-border)]">
            <span className="fallou-online-dot h-2 w-2 rounded-full bg-neonemerald" />
            {state.winner !== null ? 'Partida encerrada' : 'Partida em andamento'}
          </p>
          <p className="mt-2.5 text-center text-sm font-bold text-paper">{state.log}</p>
          <div className="mt-3 flex items-center justify-center gap-3">
            <Pet size={52} />
            <span className="grid h-14 w-14 grid-cols-3 grid-rows-3 gap-0.5 rounded-2xl bg-gradient-to-br from-white to-[#dbeafe] p-2 shadow-[0_10px_24px_rgba(0,0,0,0.45),0_0_20px_rgba(245,158,11,0.35)] ring-1 ring-solargold/50">
              {[1,2,3,4,5,6,7,8,9].map((n) => {
                const pips: Record<number, number[]> = {1:[5],2:[1,9],3:[1,5,9],4:[1,3,7,9],5:[1,3,5,7,9],6:[1,3,4,6,7,9]};
                return <span key={n} className={`rounded-full ${state.dice && pips[state.dice]?.includes(n) ? 'bg-ink' : 'bg-transparent'}`} />;
              })}
            </span>
            {state.winner === null && (
              <button
                disabled={!myTurn || state.rolled}
                onClick={onRoll}
                className="rounded-full bg-brand px-6 py-3 text-sm font-bold text-paper active:scale-95 disabled:opacity-40"
              >
                {myTurn ? 'Rolar dado' : `Vez de ${state.players[state.turn]?.name}`}
              </button>
            )}
            {state.winner !== null && isHost && (
              <>
                <button onClick={onStart} className="rounded-full bg-brand px-6 py-3 text-sm font-bold text-paper active:scale-95">
                  Jogar de novo
                </button>
                <button onClick={onClose} className="rounded-full bg-paper/10 px-5 py-3 text-sm font-bold text-paper active:scale-95">
                  Fechar jogo
                </button>
              </>
            )}
            {state.winner === null && state.players.some((p) => p.uid === myUid && !p.quit) && (
              <button onClick={onQuit} className="rounded-full bg-paper/10 px-5 py-3 text-sm font-bold text-paper active:scale-95">
                Sair da partida
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
