import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import {
  LUDO_FINISH,
  LUDO_MIN_MOVES_FOR_TASK,
  LUDO_PATH,
  applyMove,
  applyRoll,
  botToken,
  createLudoGame,
  legalMoves,
  ludoCellOf,
  rollDie,
  type LudoState,
} from '../lib/ludoEngine';

/**
 * APOSENTADO em 2026-12-17 (Gabriel): a aba Jogos da Festa é lista
 * rolável de salas com jogo/Cinema rolando — nunca esta tela de
 * Ludo contra parceiro. Nenhum lugar monta este componente; ele
 * fica só como referência da engine até a limpeza do repositório
 * (o snapshot de publicação não apaga arquivo remoto). Não remontar.
 *
 * Ludo solo sobre a MESMA engine pura da sala
 * (src/lib/ludoEngine.ts, arquitetura adaptada de Petit Renne,
 * Copyright (c) 2026 Vinh Nguyen, MIT — texto integral e crédito
 * na engine e em docs/creditos.md):
 * - Você contra o Parceiro, ou 2 jogadores no mesmo aparelho.
 * - Tabuleiro 15x15, anel clássico de 52 casas + reta final.
 * - SEM captura (igual à sala): cair na casa do adversário não
 *   mexe em peça nenhuma. Só sai da base com 6; 6 e chegar ao
 *   centro dão jogada extra; chegada exata ao centro vence.
 */

const PLAYER_COLORS = ['#ef4444', '#22c55e'];

// Fundo das 225 células pré-computado uma vez (celular fraco).
const CELL_BG: string[] = (() => {
  const pathIndex = new Map(LUDO_PATH.map(([r, c], i) => [`${r},${c}`, i]));
  const bg: string[] = [];
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      let color = '#1b2331';
      if (r === 7 && c === 7) color = '#8b5cf6';
      else if (r < 6 && c < 6) color = '#ef444433';
      else if (r < 6 && c > 8) color = '#22c55e33';
      else if (r > 8 && c < 6) color = '#3b82f633';
      else if (r > 8 && c > 8) color = '#f59e0b33';
      else if (pathIndex.has(`${r},${c}`)) {
        const idx = pathIndex.get(`${r},${c}`) as number;
        color = idx === 0 ? '#ef4444' : idx === 13 ? '#22c55e' : idx === 26 ? '#f59e0b' : idx === 39 ? '#3b82f6' : '#2e3a4d';
      } else if (r === 7 && c >= 1 && c <= 5) color = '#ef4444';
      else if (c === 7 && r >= 1 && r <= 5) color = '#22c55e';
      else if (r === 7 && c >= 9 && c <= 13) color = '#f59e0b';
      else if (c === 7 && r >= 9 && r <= 13) color = '#3b82f6';
      bg.push(color);
    }
  }
  return bg;
})();

type Mode = 'bot' | '2p';

function newSoloGame(mode: Mode, gameSeq: number): LudoState {
  return createLudoGame(
    mode === 'bot'
      ? [
          { uid: 'solo-voce', name: 'Você' },
          { uid: 'solo-parceiro', name: 'Parceiro', bot: true },
        ]
      : [
          { uid: 'solo-jogador-1', name: 'Jogador 1' },
          { uid: 'solo-jogador-2', name: 'Jogador 2' },
        ],
    { id: `solo-${gameSeq}` },
  );
}

export default function Ludo({
  onClose,
  onGamePlayed,
}: {
  onClose?: () => void;
  /** Chamado uma vez quando a partida termina com movimentos de
   * verdade (tarefa "Tempo de jogo"); won = você venceu. */
  onGamePlayed?: (won: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>('bot');
  const [gameSeq, setGameSeq] = useState(1);
  const [state, setState] = useState<LudoState>(() => newSoloGame('bot', 1));
  const countedGameRef = useRef<string | null>(null);

  const { tokens, turn, dice, rolled, winner } = state;
  const partnerTurn = mode === 'bot' && turn === 1 && winner === null && !state.finished;

  // Fim de partida conta uma vez por jogo, e só com jogo de verdade.
  useEffect(() => {
    if (!state.finished && winner === null) return;
    if (!state.id || countedGameRef.current === state.id) return;
    countedGameRef.current = state.id;
    if ((state.moves ?? 0) >= LUDO_MIN_MOVES_FOR_TASK) onGamePlayed?.(winner === 0);
  }, [state, winner, onGamePlayed]);

  const playerLabel = (p: number) => state.players[p]?.name ?? `Jogador ${p + 1}`;

  const reset = (m: Mode) => {
    const seq = gameSeq + 1;
    setMode(m);
    setGameSeq(seq);
    setState(newSoloGame(m, seq));
  };

  const rollDice = () => {
    if (partnerTurn) return;
    setState((cur) => applyRoll(cur, rollDie()));
  };

  const moveToken = (tokenIdx: number) => {
    if (partnerTurn) return;
    setState((cur) => applyMove(cur, tokenIdx));
  };

  // Parceiro joga sozinho na vez dele; trocar de modo/reiniciar
  // cancela o timeout (cleanup) — nada de jogada velha na partida nova.
  useEffect(() => {
    if (!partnerTurn) return;
    const t = window.setTimeout(() => {
      setState((cur) => {
        if (cur.turn !== 1 || cur.finished || cur.winner !== null) return cur;
        return cur.rolled ? applyMove(cur, botToken(cur)) : applyRoll(cur, rollDie());
      });
    }, rolled ? 700 : 800);
    return () => window.clearTimeout(t);
  }, [partnerTurn, rolled, state]);

  const cells: Record<string, { player: number; idx: number }[]> = {};
  tokens.forEach((row, p) =>
    row.forEach((pos, i) => {
      if (pos === -1) return;
      const [r, c] = ludoCellOf(p, pos, i);
      (cells[`${r},${c}`] ??= []).push({ player: p, idx: i });
    }),
  );

  const movableNow = partnerTurn ? [] : legalMoves(state).map((m) => m.token);
  const baseTokens = (p: number) => tokens[p].map((pos, i) => (pos === -1 ? i : -1)).filter((i) => i >= 0);

  return (
    <div className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold text-paper">
          <Icon name="dice" size={20} />
          Ludo
        </h3>
        <div className="flex gap-1 rounded-full bg-ink p-1 ring-1 ring-paper/10">
          {(
            [
              ['bot', 'Contra o parceiro'],
              ['2p', '2 jogadores'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => reset(m)}
              className={`min-h-11 rounded-full px-3 text-xs font-medium active:scale-95 ${
                mode === m ? 'bg-paper/15 text-paper' : 'text-faint/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {onClose && (
          <button onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar jogo">
            <Icon name="close" size={16} />
          </button>
        )}
      </div>

      {/* tabuleiro */}
      <div className="mx-auto mt-3 grid w-full max-w-[340px] grid-cols-[repeat(15,1fr)] overflow-hidden rounded-xl ring-1 ring-paper/15" style={{ aspectRatio: '1' }}>
        {Array.from({ length: 15 }, (_, r) =>
          Array.from({ length: 15 }, (_, c) => {
            const here = cells[`${r},${c}`] ?? [];
            const isCenter = r === 7 && c === 7;
            return (
              <div
                key={`${r},${c}`}
                className="relative flex items-center justify-center"
                style={{ background: CELL_BG[r * 15 + c] }}
              >
                {here.map(({ player, idx }) => {
                  const isMovable = movableNow.includes(idx) && player === turn;
                  return (
                    <button
                      key={`${player}-${idx}`}
                      onClick={() => moveToken(idx)}
                      disabled={!isMovable}
                      aria-label={`Peça ${idx + 1} de ${playerLabel(player)}`}
                      className={`flex h-[78%] w-[78%] items-center justify-center rounded-full text-[11px] font-medium text-white ring-1 ring-white/60 ${
                        isMovable ? 'motion-safe:animate-pulse ring-2 ring-white' : ''
                      }`}
                      style={{ background: PLAYER_COLORS[player] }}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
                {isCenter && here.length === 0 && (
                  <span className="text-[11px] font-semibold leading-none text-white">FIM</span>
                )}
              </div>
            );
          }),
        )}
      </div>

      {/* bases */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {[0, 1].map((p) => (
          <div key={p} className="rounded-xl bg-ink px-3 py-2 ring-1 ring-paper/10">
            <p className="flex items-center gap-2 text-xs font-medium" style={{ color: PLAYER_COLORS[p] }}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: PLAYER_COLORS[p] }} />
              {playerLabel(p)}
              {turn === p && winner === null && <span className="text-paper">• sua vez</span>}
            </p>
            <p className="mt-1 text-xs text-faint/70">
              Na base: {baseTokens(p).length} • No centro: {tokens[p].filter((x) => x === LUDO_FINISH).length}/4
            </p>
          </div>
        ))}
      </div>

      {/* dado e ações */}
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={rollDice}
          disabled={rolled || winner !== null || partnerTurn}
          className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand text-paper ring-1 ring-paper/20 disabled:opacity-40 active:scale-95"
        >
          <Icon name="dice" size={22} />
          <span className="text-[11px] font-medium">Rolar</span>
        </button>
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-ink text-2xl font-bold text-paper ring-1 ring-paper/15">
          {dice || '–'}
        </div>
        <p className="min-w-0 flex-1 text-sm leading-snug text-mist">{state.log}</p>
      </div>

      {movableNow.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="self-center text-xs font-medium text-faint/70">Mover peça:</span>
          {movableNow.map((i) => (
            <button
              key={i}
              onClick={() => moveToken(i)}
              className="min-h-11 rounded-full px-4 text-xs font-medium text-white active:scale-95"
              style={{ background: PLAYER_COLORS[turn] }}
            >
              Peça {i + 1}
              {tokens[turn][i] === -1 ? ' (sair da base)' : ''}
            </button>
          ))}
        </div>
      )}

      {winner !== null && (
        <div className="mt-3 rounded-xl bg-brand/20 px-4 py-3 text-center ring-1 ring-paper/20">
          <p className="font-bold text-paper">{playerLabel(winner)} venceu o Ludo!</p>
          <button
            onClick={() => reset(mode)}
            className="mt-2 min-h-11 rounded-full bg-brand px-4 text-sm font-semibold text-paper active:scale-95"
          >
            Jogar de novo
          </button>
        </div>
      )}
      <p className="mt-3 text-center text-[11px] text-faint/50">
        Sem captura, igual ao Ludo da sala. Para jogar com a galera, abra o Ludo dentro de uma sala de voz.
      </p>
    </div>
  );
}
