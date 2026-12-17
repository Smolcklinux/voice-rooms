/**
 * Ludo da sala — só apresentação. As regras moram na engine pura
 * (src/lib/ludoEngine.ts, arquitetura adaptada de Petit Renne,
 * Copyright (c) 2026 Vinh Nguyen, MIT — texto integral e crédito
 * na engine e em docs/creditos.md). Sem captura, parceiros
 * identificados como "Parceiro" e sem ícone de microfone.
 */
import { Icon } from './icons';
import Pet from './Pet';
import {
  LUDO_FINISH,
  LUDO_HOME,
  LUDO_OFFSET,
  LUDO_PATH,
  applyMove,
  applyRoll,
  createLudoGame,
  legalMoves,
  ludoCellOf,
  rollDie,
  quitLudo,
  skipTurn,
  type LudoPlayer,
  type LudoState,
} from '../lib/ludoEngine';

export type { LudoPlayer, LudoState };
export {
  LUDO_ABSENT_SKIP_SECONDS,
  LUDO_BOTS,
  LUDO_MIN_MOVES_FOR_TASK,
  LUDO_TURN_SECONDS,
  assumeLudo,
  botToken,
  bumpLudo,
  finishLudoGame as finishLudo,
  ludoProgress,
  ludoSuccessor,
  sanitizeLudoState,
  validateTransition,
} from '../lib/ludoEngine';

export const LUDO_COLORS = ['#ec4899', '#f59e0b', '#8b5cf6', '#06b6d4'];

/** Compatibilidade: mesa nova já nasce com prazo da vez e contador. */
export function newLudoState(players: LudoPlayer[], authorityUid?: string, id?: string): LudoState {
  return createLudoGame(players, { authorityUid, id, now: Date.now() });
}

/** Autoridade rola: dado criptográfico validado pela engine.
 * Limite: a autoridade ainda escolhe o valor dentro de 1..6 até o
 * servidor (rascunho 072) assumir o dado. */
export function ludoRoll(s: LudoState, now: number = Date.now()): LudoState {
  return applyRoll(s, rollDie(), now);
}

export function ludoMove(s: LudoState, token: number, now: number = Date.now()): LudoState {
  return applyMove(s, token, now);
}

export function ludoQuit(s: LudoState, uid: string, now: number = Date.now()): LudoState {
  return quitLudo(s, uid, now);
}

export function ludoSkipTurn(s: LudoState, reason: string, now: number = Date.now()): LudoState {
  return skipTurn(s, reason, now);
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
      const [r, c] = ludoCellOf(p, pos, i);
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
  const movableTokens = state && myTurn ? legalMoves(state).map((m) => m.token) : [];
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
                    {!p.bot && !p.quit && (
                      <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-inkdeep text-paper ring-1 ring-paper/30">
                        <Icon name="mic" size={10} />
                      </span>
                    )}
                    <span className="absolute -left-1 -top-1 rounded-full bg-inkdeep px-1 text-[11px] font-medium text-paper ring-1 ring-paper/30">{state.tokens[i].filter((t) => t === LUDO_FINISH).length}/4</span>
                  </span>
                  <span className="mt-1.5 block truncate text-xs font-bold text-paper">{p.name}</span>
                  <span className="block text-[11px] font-bold" style={{ color: active ? LUDO_COLORS[i] : '#93a1b5' }}>
                    {p.quit ? 'Saiu' : state.winner === i ? 'Venceu' : active ? (p.uid === myUid ? 'Sua vez' : p.bot ? 'Parceiro jogando' : 'Jogando') : p.bot ? 'Parceiro' : 'Aguardando'}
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
            {LUDO_PATH.map(([r, c], i) => {
              const entry = LUDO_OFFSET.indexOf(i);
              return (
                <span key={i} className="absolute rounded-[3px] bg-paper/15" style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%', ...(entry >= 0 ? { background: `${LUDO_COLORS[entry]}99` } : {}) }} />
              );
            })}
            {LUDO_HOME.flatMap((cells, p) => cells.map(([r, c], i) => (
              <span key={`${p}-${i}`} className="absolute rounded-[3px] opacity-60" style={{ left: `${(c / 15) * 100}%`, top: `${(r / 15) * 100}%`, width: '6.2%', height: '6.2%', background: LUDO_COLORS[p] }} />
            )))}
            {state.tokens.flatMap((t, p) => t.map((pos, i) => {
              const [r, c] = ludoCellOf(p, pos, i);
              const mine = myTurn && p === state.turn && movableTokens.includes(i);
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
                    className={`flex items-center justify-center rounded-full text-[11px] font-semibold text-white shadow-[0_3px_6px_rgba(0,0,0,.55),inset_0_2px_3px_rgba(255,255,255,.65)] ring-2 transition-[background-color,border-color,color,opacity,transform] duration-500 ${mine ? 'motion-safe:animate-bounce ring-paper' : 'ring-black/40'}`}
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
                {/* onStart só aceita o dono: sucessor via botão que sempre
                    falhava. Ele fecha o jogo e o dono reabre. */}
                {isHost ? (
                  <button onClick={onStart} className="min-h-11 rounded-full bg-brand px-6 text-sm font-semibold text-paper active:scale-95">
                    Jogar de novo
                  </button>
                ) : (
                  <span className="text-xs font-medium text-faint/70">
                    Só o dono da sala pode começar outra partida.
                  </span>
                )}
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
