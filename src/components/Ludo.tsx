import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/**
 * Ludo simplificado e jogável (local, sem adversários reais):
 * - 2 jogadores no mesmo aparelho, ou Você contra o Robô.
 * - Tabuleiro 15x15 com o caminho clássico de 52 casas + reta final.
 * - Precisa tirar 6 para sair da base; 6 dá jogada extra; captura manda
 *   a peça adversária de volta à base; chegada exata ao centro vence.
 * - Casas de início são seguras (não há captura nelas).
 */

const PATH: [number, number][] = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5], [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [6, 9], [6, 10], [6, 11], [6, 12],
  [6, 13], [6, 14], [7, 14], [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9], [9, 8],
  [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [14, 7], [14, 6], [13, 6], [12, 6], [11, 6],
  [10, 6], [9, 6], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], [7, 0], [6, 0],
];

const HOME: [number, number][][] = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]], // vermelho
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]], // verde
];

const START_OFFSET = [0, 13];
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const PLAYER_COLORS = ['#ef4444', '#22c55e'];

type TokenPos = number; // -1 base, 0..50 caminho, 51..55 reta final, 56 centro

function cellOf(player: number, pos: TokenPos): [number, number] | null {
  if (pos < 0) return null;
  if (pos <= 50) return PATH[(START_OFFSET[player] + pos) % 52];
  if (pos <= 55) return HOME[player][pos - 51];
  return [7, 7];
}

function canMove(pos: TokenPos, dice: number): boolean {
  if (dice === 0) return false;
  if (pos === -1) return dice === 6;
  if (pos === 56) return false;
  return pos + dice <= 56;
}

export default function Ludo({
  onClose,
  onGamePlayed,
}: {
  onClose?: () => void;
  /** Chamado uma vez quando alguém vence (tarefa "Tempo de jogo"). */
  onGamePlayed?: (won: boolean) => void;
}) {
  const [mode, setMode] = useState<'bot' | '2p'>('bot');
  const [tokens, setTokens] = useState<TokenPos[][]>([
    [-1, -1, -1, -1],
    [-1, -1, -1, -1],
  ]);
  const [turn, setTurn] = useState(0);
  const [dice, setDice] = useState(0);
  const [rolled, setRolled] = useState(false);
  const [log, setLog] = useState('Vermelho começa. Role o dado.');
  const [winner, setWinner] = useState<number | null>(null);
  const countedWinnerRef = useRef<number | null>(null);

  // Vitória conta uma vez por partida para a tarefa diária.
  useEffect(() => {
    if (winner === null) {
      countedWinnerRef.current = null;
      return;
    }
    if (countedWinnerRef.current === winner) return;
    countedWinnerRef.current = winner;
    onGamePlayed?.(winner === 0);
  }, [winner, onGamePlayed]);

  const playerLabel = (p: number) => (mode === 'bot' ? (p === 0 ? 'Você' : 'Robô') : `Jogador ${p + 1}`);

  const movable = (p: number, d: number): number[] =>
    tokens[p].map((pos, i) => (canMove(pos, d) ? i : -1)).filter((i) => i >= 0);

  const reset = (m: 'bot' | '2p') => {
    setMode(m);
    setTokens([
      [-1, -1, -1, -1],
      [-1, -1, -1, -1],
    ]);
    setTurn(0);
    setDice(0);
    setRolled(false);
    setWinner(null);
    setLog('Vermelho começa. Role o dado.');
  };

  const applyMove = (p: number, tokenIdx: number, d: number, cur: TokenPos[][]): { next: TokenPos[][]; captured: boolean } => {
    const next = cur.map((row) => [...row]);
    const from = next[p][tokenIdx];
    const to = from === -1 ? 0 : from + d;
    next[p][tokenIdx] = to;
    let captured = false;
    // Captura: casa do caminho, não segura, com peça adversária.
    if (to <= 50) {
      const abs = (START_OFFSET[p] + to) % 52;
      if (!SAFE.has(abs)) {
        const opp = 1 - p;
        for (let i = 0; i < 4; i++) {
          const op = next[opp][i];
          if (op >= 0 && op <= 50 && (START_OFFSET[opp] + op) % 52 === abs) {
            next[opp][i] = -1;
            captured = true;
          }
        }
      }
    }
    return { next, captured };
  };

  const endTurn = (p: number, d: number, next: TokenPos[][]) => {
    if (next[p].every((pos) => pos === 56)) {
      setWinner(p);
      setLog(`${playerLabel(p)} venceu! Todas as peças chegaram ao centro.`);
      setRolled(false);
      setDice(0);
      return;
    }
    // 6 dá jogada extra; senão passa a vez.
    if (d === 6) {
      setDice(0);
      setRolled(false);
      setLog(`${playerLabel(p)} tirou 6 — joga de novo!`);
    } else {
      setTurn(1 - p);
      setDice(0);
      setRolled(false);
      setLog(`Vez de ${playerLabel(1 - p)}.`);
    }
  };

  const moveToken = (p: number, tokenIdx: number) => {
    if (winner !== null || !rolled || dice === 0) return;
    if (p !== turn) return;
    if (!canMove(tokens[p][tokenIdx], dice)) return;
    const d = dice;
    const { next, captured } = applyMove(p, tokenIdx, d, tokens);
    setTokens(next);
    setLog(
      captured
        ? `${playerLabel(p)} capturou uma peça de ${playerLabel(1 - p)}!`
        : `${playerLabel(p)} moveu a peça ${tokenIdx + 1} (${d} casas).`,
    );
    endTurn(p, d, next);
  };

  const rollDice = () => {
    if (winner !== null || rolled) return;
    const d = 1 + Math.floor(Math.random() * 6);
    setDice(d);
    setRolled(true);
    const moves = movable(turn, d);
    if (moves.length === 0) {
      setLog(`${playerLabel(turn)} tirou ${d} e não pode mover — passa a vez.`);
      window.setTimeout(() => {
        if (d === 6) {
          setDice(0);
          setRolled(false);
          setLog(`${playerLabel(turn)} tirou 6 — joga de novo!`);
        } else {
          setTurn(1 - turn);
          setDice(0);
          setRolled(false);
          setLog(`Vez de ${playerLabel(1 - turn)}.`);
        }
      }, 900);
      return;
    }
    setLog(`${playerLabel(turn)} tirou ${d}. Toque numa peça para mover.`);
    // Robô joga sozinho depois de um instante.
    if (mode === 'bot' && turn === 1) {
      window.setTimeout(() => {
        const cur = tokens;
        const opts = movable(1, d);
        if (opts.length === 0) return;
        // Robô prefere captura, depois sair da base, depois a peça mais avançada.
        let pick = opts[0];
        let best = -1;
        for (const i of opts) {
          const pos = cur[1][i];
          let score = pos;
          if (pos === -1) score = 60;
          const to = pos === -1 ? 0 : pos + d;
          if (to <= 50) {
            const abs = (START_OFFSET[1] + to) % 52;
            if (!SAFE.has(abs)) {
              for (let j = 0; j < 4; j++) {
                const op = cur[0][j];
                if (op >= 0 && op <= 50 && (START_OFFSET[0] + op) % 52 === abs) score = 100;
              }
            }
          }
          if (score > best) {
            best = score;
            pick = i;
          }
        }
        moveTokenRef.current(1, pick);
      }, 900);
    }
  };

  // Referência estável para o timeout do robô sempre chamar o moveToken
  // do render mais recente (com o estado atualizado).
  const moveTokenRef = useRef(moveToken);
  moveTokenRef.current = moveToken;

  // No modo contra o robô, o robô rola o dado sozinho na vez dele.
  useEffect(() => {
    if (mode === 'bot' && turn === 1 && !rolled && winner === null) {
      const t = window.setTimeout(() => rollDice(), 800);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, turn, rolled, winner]);

  const cells: Record<string, { player: number; idx: number }[]> = {};
  tokens.forEach((row, p) =>
    row.forEach((pos, i) => {
      const cell = cellOf(p, pos);
      if (!cell) return;
      const key = `${cell[0]},${cell[1]}`;
      (cells[key] ??= []).push({ player: p, idx: i });
    }),
  );

  const movableNow = winner === null && rolled ? movable(turn, dice) : [];
  const baseTokens = (p: number) => tokens[p].map((pos, i) => (pos === -1 ? i : -1)).filter((i) => i >= 0);

  const cellBg = (r: number, c: number): string => {
    if (r === 7 && c === 7) return '#8b5cf6';
    if (r < 6 && c < 6) return '#ef444433';
    if (r < 6 && c > 8) return '#22c55e33';
    if (r > 8 && c < 6) return '#3b82f633';
    if (r > 8 && c > 8) return '#f59e0b33';
    const idx = PATH.findIndex(([pr, pc]) => pr === r && pc === c);
    if (idx >= 0) {
      if (idx === 0) return '#ef4444';
      if (idx === 13) return '#22c55e';
      if (idx === 26) return '#f59e0b';
      if (idx === 39) return '#3b82f6';
      return '#2e3a4d';
    }
    if (r === 7 && c >= 1 && c <= 5) return '#ef4444';
    if (c === 7 && r >= 1 && r <= 5) return '#22c55e';
    if (r === 7 && c >= 9 && c <= 13) return '#f59e0b';
    if (c === 7 && r >= 9 && r <= 13) return '#3b82f6';
    return '#1b2331';
  };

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
              ['bot', 'Contra o robô'],
              ['2p', '2 jogadores'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              onClick={() => reset(m)}
              className={`rounded-full px-3 py-1 text-xs font-medium active:scale-95 ${
                mode === m ? 'bg-paper/15 text-paper' : 'text-faint/60'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {onClose && (
          <button onClick={onClose} className="rounded-full bg-paper/10 p-1.5 text-paper active:scale-90" aria-label="Fechar jogo">
            <Icon name="close" size={16} />
          </button>
        )}
      </div>

      {/* tabuleiro */}
      <div className="mx-auto mt-3 grid w-full max-w-[340px] grid-cols-[repeat(15,1fr)] overflow-hidden rounded-xl ring-1 ring-paper/15" style={{ aspectRatio: '1' }}>
        {Array.from({ length: 15 }, (_, r) =>
          Array.from({ length: 15 }, (_, c) => {
            const key = `${r},${c}`;
            const here = cells[key] ?? [];
            const isCenter = r === 7 && c === 7;
            return (
              <div
                key={key}
                className="relative flex items-center justify-center"
                style={{ background: cellBg(r, c) }}
              >
                {here.map(({ player, idx }) => {
                  const isMovable = movableNow.includes(idx) && player === turn;
                  return (
                    <button
                      key={`${player}-${idx}`}
                      onClick={() => moveToken(player, idx)}
                      disabled={!isMovable}
                      aria-label={`Peça ${idx + 1} de ${playerLabel(player)}`}
                      className={`flex h-[78%] w-[78%] items-center justify-center rounded-full text-[11px] font-medium text-white ring-1 ring-white/60 ${
                        isMovable ? 'animate-pulse ring-2 ring-white' : ''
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
              Na base: {baseTokens(p).length} • No centro: {tokens[p].filter((x) => x === 56).length}/4
            </p>
          </div>
        ))}
      </div>

      {/* dado e ações */}
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={rollDice}
          disabled={rolled || winner !== null || (mode === 'bot' && turn === 1)}
          className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand text-paper ring-1 ring-paper/20 disabled:opacity-40 active:scale-95"
        >
          <Icon name="dice" size={22} />
          <span className="text-[11px] font-medium">Rolar</span>
        </button>
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-ink text-2xl font-bold text-paper ring-1 ring-paper/15">
          {dice || '–'}
        </div>
        <p className="min-w-0 flex-1 text-sm leading-snug text-mist">{log}</p>
      </div>

      {movableNow.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="self-center text-xs font-medium text-faint/70">Mover peça:</span>
          {movableNow.map((i) => (
            <button
              key={i}
              onClick={() => moveToken(turn, i)}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-white active:scale-95"
              style={{ background: PLAYER_COLORS[turn] }}
            >
              Peça {i + 1}
            </button>
          ))}
        </div>
      )}

      {winner !== null && (
        <div className="mt-3 rounded-xl bg-brand/20 px-4 py-3 text-center ring-1 ring-paper/20">
          <p className="font-bold text-paper">{playerLabel(winner)} venceu o Ludo!</p>
          <button
            onClick={() => reset(mode)}
            className="mt-2 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-paper active:scale-95"
          >
            Jogar de novo
          </button>
        </div>
      )}
      <p className="mt-3 text-center text-[11px] text-faint/50">
        Partida rápida nesta tela — para jogar com a sala, abra o Ludo dentro de uma sala de voz.
      </p>
    </div>
  );
}
