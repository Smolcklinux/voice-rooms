import { getSupabase } from './supabase';
import { isRpcKnownMissing, isRpcKnownPresent, isRpcMissingError, isUuid, markRpcMissing, markRpcPresent } from './serverRpc';
import type { PkContributor } from './types';

/**
 * PK no servidor (migração 073, ainda NÃO aplicada em produção):
 * o PK nasce/encerra por RPC (room_pk_start/room_pk_finish, só
 * dono/admin/UID 1) e o placar é DERIVADO do gifts_log pelo
 * room_pk_score(p_pk_id) — evolução da função órfã da 065, que
 * ninguém chamava. O fio (PeerJS/LiveKit) só anuncia que existe um
 * PK (serverPkId + nomes); placar, janela, capitães, contribuidores
 * e vencedor vêm da resposta do servidor, conferidos contra a sala
 * e os capitães do estado recebido. Admin forjando pk-state com
 * placar inventado não muda nada: sem linha no gifts_log, sem ponto;
 * replay de presente pago não cria linha nova, não pontua de novo.
 *
 * Servidor sem a 073 (RPC ausente): 'legacy' e o PK local de hoje
 * continua (placar do aparelho autoridade — brincadeira social,
 * nunca atrelar prêmio/item). Recusa de regra do servidor novo
 * (já existe PK, capitão fora da sala, sem permissão) NÃO cai para
 * o local: cai para erro visível, senão o local reabriria o buraco.
 */

export interface ServerPk {
  id: string;
  roomCode: string;
  teamAuid: string;
  teamBuid: string;
  scoreA: number;
  scoreB: number;
  contributors: PkContributor[];
  authorityUid: string;
  punishment: string;
  durationMin: number;
  startedAt: number;
  endsAt: number;
  luckyStartsAt: number;
  luckyEndsAt: number;
  finished: boolean;
  winner: 'a' | 'b' | 'draw' | null;
}

interface ServerPkRow {
  pk_id?: unknown;
  room_code?: unknown;
  team_a_uid?: unknown;
  team_b_uid?: unknown;
  score_a?: unknown;
  score_b?: unknown;
  contributors?: unknown;
  authority_uid?: unknown;
  punishment?: unknown;
  duration_min?: unknown;
  started_at?: unknown;
  ends_at?: unknown;
  lucky_starts_at?: unknown;
  lucky_ends_at?: unknown;
  finished?: unknown;
  winner?: unknown;
}

const nonNegInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;

const uidText = (v: unknown): string | null =>
  (typeof v === 'number' && Number.isInteger(v) && v > 0) ||
  (typeof v === 'string' && /^[1-9]\d*$/.test(v))
    ? String(v)
    : null;

const timeMs = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Linha do servidor torta não vira placar: tudo conferido. */
export function parseServerPkRow(row: ServerPkRow | null | undefined): ServerPk | null {
  if (!row || !isUuid(row.pk_id)) return null;
  const teamAuid = uidText(row.team_a_uid);
  const teamBuid = uidText(row.team_b_uid);
  const authorityUid = uidText(row.authority_uid);
  const startedAt = timeMs(row.started_at);
  const endsAt = timeMs(row.ends_at);
  const luckyStartsAt = timeMs(row.lucky_starts_at);
  const luckyEndsAt = timeMs(row.lucky_ends_at);
  if (
    !teamAuid || !teamBuid || teamAuid === teamBuid || !authorityUid ||
    typeof row.room_code !== 'string' || !row.room_code ||
    !nonNegInt(row.score_a) || !nonNegInt(row.score_b) ||
    typeof row.duration_min !== 'number' ||
    ![5, 10, 20, 30].includes(row.duration_min) ||
    startedAt === null || endsAt === null || endsAt <= startedAt ||
    luckyStartsAt === null || luckyEndsAt === null ||
    typeof row.finished !== 'boolean'
  ) {
    return null;
  }
  const contributors: PkContributor[] = Array.isArray(row.contributors)
    ? row.contributors
        .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
        .flatMap((c) => {
          const uid = uidText(c.uid);
          if (!uid || (c.team !== 'a' && c.team !== 'b') || !nonNegInt(c.points)) return [];
          return [{
            uid,
            name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 20) : 'Usuário',
            team: c.team as 'a' | 'b',
            points: c.points,
          }];
        })
        .slice(0, 20)
    : [];
  const winner =
    row.winner === 'a' || row.winner === 'b' || row.winner === 'draw'
      ? row.winner
      : null;
  return {
    id: row.pk_id,
    roomCode: row.room_code,
    teamAuid,
    teamBuid,
    scoreA: row.score_a,
    scoreB: row.score_b,
    contributors,
    authorityUid,
    punishment: typeof row.punishment === 'string' ? row.punishment.slice(0, 80) : '',
    durationMin: row.duration_min,
    startedAt,
    endsAt,
    luckyStartsAt,
    luckyEndsAt,
    finished: row.finished,
    // Vencedor só com PK encerrado no servidor; linha inconsistente
    // (winner sem finished) é tratada como ainda em andamento.
    winner: row.finished ? winner : null,
  };
}

/** Alguma RPC da 073 já respondeu nesta sessão? Então o servidor
 * TEM PK de verdade e pk-state legacy (sem serverPkId) é
 * rebaixamento forjável — quem recebe rejeita (pkCinema). */
export function isPkServerRpcKnownPresent(): boolean {
  return (
    isRpcKnownPresent('room_pk_start') ||
    isRpcKnownPresent('room_pk_score') ||
    isRpcKnownPresent('room_pk_finish')
  );
}

export type PkStartResult =
  | { status: 'server'; pk: ServerPk }
  /** Servidor sem a 073: PK local de hoje. */
  | { status: 'legacy' }
  | { status: 'failed'; message: string };

const firstRow = (data: unknown): ServerPkRow | null =>
  (Array.isArray(data) ? data[0] : data) as ServerPkRow | null;

export async function startPkOnServer(args: {
  roomCode: string;
  teamAuid: string;
  teamBuid: string;
  durationMin: number;
  punishment: string;
}): Promise<PkStartResult> {
  const sb = getSupabase();
  if (!sb || isRpcKnownMissing('room_pk_start')) return { status: 'legacy' };
  try {
    const { data, error } = await sb.rpc('room_pk_start', {
      p_code: args.roomCode,
      p_team_a_uid: Number(args.teamAuid),
      p_team_b_uid: Number(args.teamBuid),
      p_duration_min: args.durationMin,
      p_punishment: args.punishment,
    });
    if (error) {
      if (isRpcMissingError(error)) {
        markRpcMissing('room_pk_start');
        return { status: 'legacy' };
      }
      markRpcPresent('room_pk_start');
      return {
        status: 'failed',
        message: error.message || 'O servidor recusou o PK agora.',
      };
    }
    markRpcPresent('room_pk_start');
    const pk = parseServerPkRow(firstRow(data));
    if (!pk) {
      return { status: 'failed', message: 'O servidor respondeu o PK de um jeito inesperado — tente de novo.' };
    }
    return { status: 'server', pk };
  } catch {
    return { status: 'failed', message: 'Sem conexão para iniciar o PK no servidor — confira a internet e tente de novo.' };
  }
}

/** Placar atual derivado do servidor; null = sem prova agora
 * (RPC ausente, rede ou recusa) — quem chama mantém o último
 * placar do servidor, nunca o do fio. */
export async function fetchPkScoreOnServer(pkId: string): Promise<ServerPk | null> {
  const sb = getSupabase();
  if (!sb || !isUuid(pkId) || isRpcKnownMissing('room_pk_score')) return null;
  try {
    const { data, error } = await sb.rpc('room_pk_score', { p_pk_id: pkId });
    if (error) {
      if (isRpcMissingError(error)) markRpcMissing('room_pk_score');
      return null;
    }
    markRpcPresent('room_pk_score');
    return parseServerPkRow(firstRow(data));
  } catch {
    return null;
  }
}

/** Encerra no servidor (idempotente) e devolve o placar final
 * derivado; null = não conseguiu — quem chama NÃO forja o fim
 * local com placar do fio. */
export async function finishPkOnServer(pkId: string): Promise<ServerPk | null> {
  const sb = getSupabase();
  if (!sb || !isUuid(pkId) || isRpcKnownMissing('room_pk_finish')) return null;
  try {
    const { data, error } = await sb.rpc('room_pk_finish', { p_pk_id: pkId });
    if (error) {
      if (isRpcMissingError(error)) markRpcMissing('room_pk_finish');
      return null;
    }
    markRpcPresent('room_pk_finish');
    return parseServerPkRow(firstRow(data));
  } catch {
    return null;
  }
}
