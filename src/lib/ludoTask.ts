/**
 * Registro da tarefa diária do Ludo em cada aparelho humano.
 *
 * Antes, só o aparelho da autoridade registrava (e registrava até
 * abrindo e fechando sem jogar). Agora cada jogador humano real
 * registra no próprio aparelho quando vê a partida encerrada, uma
 * vez por partida (dedupe persistido por id do jogo + UID) e só com
 * movimentos de verdade (LUDO_MIN_MOVES_FOR_TASK na engine).
 * Quem só assistiu, quem saiu no meio e parceiro não registram.
 */
import { ludoFinishedCountsForTask, type LudoState } from './ludoEngine.ts';

export interface LudoTaskDeps {
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  record: () => void;
}

const MAX_REMEMBERED_GAMES = 50;

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Registra a partida encerrada para este UID, se ela conta e ainda
 * não foi registrada neste aparelho. Devolve true se registrou.
 * Sem storage disponível, não registra (sem dedupe persistido,
 * retransmissão contaria de novo).
 */
export function maybeRecordLudoFinished(
  state: LudoState | null,
  uid: string,
  deps: LudoTaskDeps,
): boolean {
  if (!state || !uid || !ludoFinishedCountsForTask(state, uid)) return false;
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  if (!storage) return false;
  const key = `fallou.ludo.recordedGames.${uid}`;
  let seen: string[] = [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    if (Array.isArray(parsed)) seen = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    seen = [];
  }
  if (seen.includes(state.id as string)) return false;
  try {
    storage.setItem(key, JSON.stringify([...seen, state.id as string].slice(-MAX_REMEMBERED_GAMES)));
  } catch {
    return false;
  }
  deps.record();
  return true;
}
