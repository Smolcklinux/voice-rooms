import { getSupabase } from './supabase';

/**
 * Contrato cliente↔servidor do lote 6 (migrações 060–066, ainda NÃO
 * aplicadas em produção): as RPCs novas (register_profile, room_join,
 * room_chat_send, gift_event_verify, xp_claim, megaphone_send,
 * people_search e, da 063, cadeira/convite/pedido —
 * room_seat_take/leave, seat_invite_*, seat_request_*,
 * room_invite_*, room_stage_remove, room_seat_lock_set,
 * room_settings_set, room_heartbeat/leave, moderação persistida
 * room_admin_set/room_mute_set/room_blacklist_set — e listagem/busca
 * room_list_public/room_get_by_code) são chamadas primeiro; se a
 * função não existe no
 * servidor atual (PGRST202 / "could not find the function"), o cliente
 * cai no caminho de hoje sem erro para a pessoa — o app atual não pode
 * quebrar antes da migração.
 *
 * Recusa de regra do servidor novo (banido, silenciado, sem passe,
 * cadastro incompleto, presente sem prova) NUNCA cai para o caminho
 * antigo: o fallback ali reabriria o buraco que a RPC fecha. A única
 * exceção é "sessão verificada necessária" nas RPCs de sala/cadastro
 * durante a transição aditiva (061/063 antes de 062/064): conta antiga
 * ainda não vinculada continua pelo caminho atual, e quando a
 * migração restritiva fechar a escrita direta esse caminho passa a
 * falhar sozinho no banco. Registrado em
 * fallou-motion/correcao-tudo/integracao-cliente-rpcs.md.
 */

/**
 * Só "a FUNÇÃO não existe" conta como RPC ausente: PGRST202
 * (PostgREST não achou a função no schema cache), 42883
 * (undefined_function) ou a mensagem nomeando a função. Erro de
 * coluna/tabela ("column ... does not exist", PGRST204/205 "could
 * not find the ... in the schema cache") NÃO é RPC ausente — é
 * migração parcial ou erro interno da função presente, e tratá-lo
 * como ausente cairia para a escrita direta antiga, reabrindo o
 * buraco que a RPC fecha. Esses viram `refused` (fail-closed).
 */
export function isRpcMissingError(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return (
    e?.code === 'PGRST202' ||
    e?.code === '42883' ||
    /could not find the function|function .* does not exist/i.test(
      e?.message ?? '',
    )
  );
}

/** Sessão sem vínculo (conta antiga) — transição aditiva, ver cabeçalho. */
export function isUnverifiedSessionError(error: unknown): boolean {
  const e = error as { message?: string } | null;
  return /sessão verificada necessária/i.test(e?.message ?? '');
}

/**
 * Ausência conhecida COM VALIDADE: sem isto, cada presente/chat
 * pagaria uma chamada falhada a mais no servidor antigo. Mas ausência
 * eterna na sessão era o bloqueio do validador (2026-12-22): app
 * aberto durante a aplicação da ponte 091 guardava "v2 ausente" e
 * caía para a v1 revogada até reabrir o app. Agora a ausência expira
 * (60s) e a próxima chamada RECONFERE no servidor: migração aplicada
 * com o app aberto passa a valer sozinha, sem reabrir e sem aviso.
 * Vale para toda RPC (entrega v2, decisão de denúncia, Registro...).
 */
export const RPC_MISSING_TTL_MS = 60_000;
const knownMissing = new Map<string, number>();
const knownPresent = new Set<string>();

export function markRpcMissing(name: string): void {
  knownMissing.set(name, Date.now());
  knownPresent.delete(name);
}

export function markRpcPresent(name: string): void {
  knownPresent.add(name);
  knownMissing.delete(name);
}

export function isRpcKnownMissing(name: string): boolean {
  const markedAt = knownMissing.get(name);
  if (markedAt === undefined) return false;
  if (Date.now() - markedAt >= RPC_MISSING_TTL_MS) {
    knownMissing.delete(name);
    return false;
  }
  return true;
}

export function isRpcKnownPresent(name: string): boolean {
  return knownPresent.has(name);
}

/**
 * Resultado classificado de uma RPC do servidor novo (063/064):
 * - `ok`: o servidor executou (data é o retorno cru da função);
 * - `missing`: função não existe neste servidor (pré-063) — o
 *   chamador cai no caminho direto de hoje;
 * - `unverified`: sessão ainda não vinculada (transição aditiva
 *   063 antes de 062/064) — mesmo fallback do `missing`;
 * - `refused`: recusa de regra ou falha de rede com a função
 *   presente — NUNCA cai para escrita direta (reabriria o buraco
 *   que a RPC fecha e, pós-064, a escrita direta está revogada).
 */
export type ServerRpcResult<T = unknown> =
  | { status: 'ok'; data: T }
  | { status: 'missing' }
  | { status: 'unverified'; error: unknown }
  | { status: 'refused'; error: unknown };

export async function callServerRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
): Promise<ServerRpcResult<T>> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  if (isRpcKnownMissing(name)) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc(name, args);
    if (!error) {
      markRpcPresent(name);
      return { status: 'ok', data: data as T };
    }
    if (isRpcMissingError(error)) {
      markRpcMissing(name);
      return { status: 'missing' };
    }
    // Qualquer outro erro prova que a função existe neste servidor.
    markRpcPresent(name);
    if (isUnverifiedSessionError(error)) {
      return { status: 'unverified', error };
    }
    return { status: 'refused', error };
  } catch (error) {
    // Rede caiu no meio: se a função já era conhecida, é recusa
    // (fail-closed); sem saber se ela existe, o caminho de hoje.
    return isRpcKnownPresent(name)
      ? { status: 'refused', error }
      : { status: 'missing' };
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/* ---------------- presente provado (gift_event_verify, 065) ---------------- */

export interface GiftProofExpectation {
  fromUid: string;
  toUid: string;
  giftId: string;
  /** Total do evento (preço do catálogo x quantidade). */
  amount: number;
  /** Sala onde a cena/PK/balão vai tocar. Prova de outra sala
   * (replay entre salas) não vale. */
  roomCode?: string;
  /** Balão público anuncia a sala: aí room_code precisa vir e
   * bater. Na sala privada/com senha o gift_event_verify devolve
   * room_code null de propósito (065) — sem esta flag, null passa
   * e código presente divergente cai. */
  roomCodeRequired?: boolean;
}

export interface GiftProofRow {
  event_id?: unknown;
  from_uid?: unknown;
  to_uid?: unknown;
  gift_id?: unknown;
  amount?: unknown;
  room_code?: unknown;
}

/**
 * A prova do servidor precisa bater com o evento do fio: quem mandou,
 * PARA QUEM, qual presente e quanto. Desde a 073 o gift_send_server
 * devolve um event_id por destinatário (event_ids), então to_uid é
 * exigido: reusar a prova de um presente pago para outra pessoa —
 * o replay que pontuava infinitas vezes no PK (auditoria A2) — não
 * prova cena/PK/balão para o capitão. Ordem obrigatória registrada
 * na migração: aplicar a 073 antes de publicar este cliente.
 */
export function giftProofMatches(
  row: GiftProofRow | null | undefined,
  expect: GiftProofExpectation,
): boolean {
  if (!row) return false;
  const roomOk =
    expect.roomCode === undefined ||
    (typeof row.room_code === 'string' && row.room_code
      ? row.room_code === expect.roomCode
      : !expect.roomCodeRequired);
  return (
    roomOk &&
    String(row.from_uid) === expect.fromUid &&
    String(row.to_uid) === expect.toUid &&
    row.gift_id === expect.giftId &&
    Number(row.amount) === expect.amount
  );
}

export type GiftVerifyResult =
  /** Servidor confirmou o evento: cena/PK/balão podem tocar. */
  | 'verified'
  /** Servidor antigo (sem a RPC) ou sem Supabase: caminho de hoje. */
  | 'legacy'
  /** Servidor novo sem prova deste evento: NÃO toca cena/PK/balão. */
  | 'unproven';

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

async function callGiftVerify(eventId: string) {
  const sb = getSupabase();
  if (!sb) return null;
  return sb.rpc('gift_event_verify', { p_event_id: eventId });
}

/**
 * Só toca cena/PK/balão com evento que o servidor confirma (V19).
 * Evento sem serverEventId (cliente antigo, presente de mochila) num
 * servidor que já tem a RPC é 'unproven' — fail-closed, porque aceitar
 * o fio sem prova é exatamente o buraco. No servidor de hoje (RPC
 * ausente) devolve 'legacy' e o comportamento atual continua.
 */
export async function verifyGiftEventOnServer(
  serverEventId: string | undefined,
  expect: GiftProofExpectation,
): Promise<GiftVerifyResult> {
  const sb = getSupabase();
  if (!sb) return 'legacy';
  if (isRpcKnownMissing('gift_event_verify')) return 'legacy';
  try {
    if (!isUuid(serverEventId)) {
      if (isRpcKnownPresent('gift_event_verify')) return 'unproven';
      // Sonda de existência: UUID zerado não prova presente nenhum,
      // só diz se a função existe neste servidor.
      const probe = await callGiftVerify(ZERO_UUID);
      if (!probe) return 'legacy';
      if (probe.error) {
        if (isRpcMissingError(probe.error)) {
          markRpcMissing('gift_event_verify');
          return 'legacy';
        }
        // Recusa (sessão/cadastro) também prova que a função existe.
        markRpcPresent('gift_event_verify');
        return 'unproven';
      }
      markRpcPresent('gift_event_verify');
      return 'unproven';
    }
    let res = await callGiftVerify(serverEventId);
    if (res?.error && !isRpcMissingError(res.error)) {
      // Uma repetição para rede instável: quem pagou não perde a cena
      // por um soluço, mas erro persistente continua fail-closed.
      res = await callGiftVerify(serverEventId);
    }
    if (!res) return 'legacy';
    if (res.error) {
      if (isRpcMissingError(res.error)) {
        markRpcMissing('gift_event_verify');
        return 'legacy';
      }
      markRpcPresent('gift_event_verify');
      return 'unproven';
    }
    markRpcPresent('gift_event_verify');
    const row = (Array.isArray(res.data) ? res.data[0] : res.data) as
      | GiftProofRow
      | null
      | undefined;
    return giftProofMatches(row, expect) ? 'verified' : 'unproven';
  } catch {
    // Rede caiu na verificação: com a RPC conhecida, fail-closed;
    // sem saber se ela existe, o caminho de hoje (servidor antigo
    // offline já não entregaria o presente pelo fio da sala).
    return isRpcKnownPresent('gift_event_verify') ? 'unproven' : 'legacy';
  }
}
