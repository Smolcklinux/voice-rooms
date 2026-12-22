import { callServerRpc } from './serverRpc';
import {
  sanitizeDominoState,
  type DominoFestaInfo,
  type DominoMeta,
  type DominoSide,
  type DominoStateView,
  type DominoTeam,
  type DominoTile,
} from './dominoEngine';

/**
 * Cliente do Dominó (migração 090, ainda NÃO aplicada em produção).
 *
 * Degradação honesta, sem função fantasma: se as RPCs domino_* não
 * existem neste servidor, tudo devolve `unavailable` e a tela diz
 * claramente que o Dominó ainda não foi liberado — nunca finge mesa,
 * nunca cai para jogo local com mão no aparelho (isso vazaria a mão
 * e quebraria a autoridade do servidor). Ludo/Cinema/voz não passam
 * por aqui e seguem intactos com ou sem a 090.
 *
 * Identidade: nenhuma chamada manda UID — o servidor descobre quem
 * sou pela sessão verificada (falou_my_uid). O `myUid` local serve
 * só para sanitizar/redigir o que voltou.
 */

export type DominoApiResult =
  | { status: 'ok'; state: DominoStateView | null }
  | { status: 'unavailable' }
  | { status: 'unverified' }
  | { status: 'refused'; message: string };

function refusedMessage(error: unknown): string {
  const raw = (error as { message?: string } | null)?.message ?? '';
  // Mensagens do servidor são curtas e em português; qualquer coisa
  // com cara de detalhe interno vira texto genérico.
  if (/^[A-Za-zÀ-ÿ0-9 ,.:;()\-]{4,160}$/.test(raw) && !/sql|postgres|relation|column|function/i.test(raw)) {
    return raw;
  }
  return 'O servidor recusou a ação agora. Confira a mesa e tente de novo.';
}

async function call(
  name: string,
  args: Record<string, unknown>,
  myUid: string,
): Promise<DominoApiResult> {
  const res = await callServerRpc<unknown>(name, args);
  if (res.status === 'missing') return { status: 'unavailable' };
  if (res.status === 'unverified') return { status: 'unverified' };
  if (res.status === 'refused') return { status: 'refused', message: refusedMessage(res.error) };
  if (res.data === null || res.data === undefined) return { status: 'ok', state: null };
  const state = sanitizeDominoState(res.data, myUid);
  if (!state) {
    return {
      status: 'refused',
      message: 'A mesa voltou num formato inesperado e foi descartada por segurança.',
    };
  }
  return { status: 'ok', state };
}

const newActionId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `dom-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

export function fetchDominoState(roomCode: string, myUid: string): Promise<DominoApiResult> {
  return call('domino_state', { p_room_code: roomCode }, myUid);
}

export function createDominoTable(
  roomCode: string, meta: DominoMeta, myUid: string,
): Promise<DominoApiResult> {
  return call('domino_create', {
    p_room_code: roomCode, p_meta: meta, p_action_id: newActionId(),
  }, myUid);
}

export type DominoAction =
  | { kind: 'join'; seat?: number }
  | { kind: 'leave' }
  | { kind: 'queue' }
  | { kind: 'unqueue' }
  | { kind: 'invite'; uid: string }
  | { kind: 'accept_invite' }
  | { kind: 'decline_invite' }
  | { kind: 'start' }
  | { kind: 'next_hand' }
  | { kind: 'play'; tile: DominoTile; side: DominoSide }
  | { kind: 'pass' }
  | { kind: 'cheer'; team: DominoTeam }
  | { kind: 'cancel' }
  | { kind: 'rematch'; meta: DominoMeta };

/**
 * Toda ação leva um action_id único: toque duplo/retry de rede é
 * replay no servidor (devolve o estado atual, não joga duas vezes).
 * `expectedVersion` trava ação sobre mesa velha.
 */
export function dominoAct(
  roomCode: string,
  action: DominoAction,
  expectedVersion: number | null,
  myUid: string,
): Promise<DominoApiResult> {
  return call('domino_act', {
    p_room_code: roomCode,
    p_action: action.kind,
    p_payload: action,
    p_action_id: newActionId(),
    p_expected_version: expectedVersion,
  }, myUid);
}

/** Lista da Festa: salas públicas com Dominó rolando ou esperando. */
export async function fetchDominoFesta(): Promise<Map<string, DominoFestaInfo> | null> {
  const res = await callServerRpc<unknown>('domino_festa_list', {});
  if (res.status !== 'ok' || !Array.isArray(res.data)) return null;
  const map = new Map<string, DominoFestaInfo>();
  for (const item of res.data.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const roomCode = typeof r.roomCode === 'string' ? r.roomCode.slice(0, 12) : '';
    const status = r.status;
    if (!roomCode || (status !== 'lobby' && status !== 'playing' && status !== 'hand_end')) continue;
    const num = (v: unknown, hi: number): number =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= hi ? v : 0;
    const score = (r.score ?? {}) as Record<string, unknown>;
    map.set(roomCode, {
      roomCode,
      status,
      humans: num(r.humans, 4),
      seatsFilled: num(r.seatsFilled, 4),
      missing: num(r.missing, 4),
      meta: r.meta === 50 ? 50 : 100,
      score: { A: num(score.A, 10000), B: num(score.B, 10000) },
    });
  }
  return map;
}
