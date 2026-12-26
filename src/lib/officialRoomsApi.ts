/** Chamadas RPC das salas oficiais (migração 101, fusão A+B).
 *  Fail-closed: sem Supabase ou sem a 101 aplicada, devolve erro
 *  explícito — nunca finge sucesso, nunca grava local como servidor. */
import { getSupabase } from './supabase';
import type { ServerOfficialRoom } from './officialRooms';

export interface OfficialResult<T> { data: T | null; error: string | null }

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<OfficialResult<T>> {
  const supabase = getSupabase();
  if (!supabase) return { data: null, error: 'Supabase não configurado neste aparelho.' };
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const missing = /function .* does not exist|could not find the function|schema cache/i
      .test(error.message);
    return {
      data: null,
      error: missing
        ? 'Salas oficiais ainda não estão no servidor (migração 101 pendente).'
        : error.message,
    };
  }
  return { data: data as T, error: null };
}

export const listOfficialRooms = () => rpc<ServerOfficialRoom[]>('official_rooms_list');

/** Painel: todas as oficiais, inclusive fechadas (staff UID 1–50). */
export const listOfficialRoomsAdmin = () =>
  rpc<ServerOfficialRoom[]>('official_rooms_admin_list');

export interface OfficialCommandResult {
  command: string;
  action: 'open' | 'close' | 'help';
  kind: string | null;
  code: string | null;
  title: string | null;
  is_open: boolean | null;
  changed: boolean;
  message: string;
  help?: string;
}

/** Comando do chat oficial; servidor decide permissão e estado. */
export const runOfficialRoomCommand = (command: string) =>
  rpc<OfficialCommandResult>('official_room_command', { p_command: command });

export interface OfficialCloseEvictResult {
  ok: boolean; removed: number; failed: number; preserved: number[];
}

/**
 * CONTRATO fechar oficial (coordenador integra no chamador do
 * comando, ex. Mensagem.tsx): depois que official_room_command
 * devolver action='close' (is_open=false, code 101/102/103), chamar
 * evictOfficialRoomVoice(code) p/ derrubar do LiveKit quem ficou
 * (preserva UID 1–3). Só dono operacional (UID 1 ou UID 2/3 sem
 * painel revogado); sala ainda aberta no banco
 * = erro official_still_open e ninguém cai. Idempotente: repetir
 * até failed=0. Sem isto, quem estava na voz continua ouvindo
 * numa sala já fechada até o token vencer.
 */
export async function evictOfficialRoomVoice(
  code: string,
): Promise<OfficialResult<OfficialCloseEvictResult>> {
  const supabase = getSupabase();
  if (!supabase) return { data: null, error: 'Supabase não configurado neste aparelho.' };
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) return { data: null, error: 'Sessão necessária para fechar a voz da sala oficial.' };
  try {
    const res = await fetch('/api/livekit-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode: code, action: 'official-close-evict', accessToken,
      }),
    });
    const body = await res.json().catch(() => null) as
      (OfficialCloseEvictResult & { reason?: string; code?: string }) | null;
    if (!res.ok || !body) {
      return {
        data: null,
        error: body?.reason ?? 'Não consegui derrubar a voz da sala oficial agora.',
      };
    }
    return { data: body, error: body.failed > 0
      ? `${body.failed} participante(s) ainda na voz; tente fechar de novo.`
      : null };
  } catch {
    return { data: null, error: 'Sem conexão para derrubar a voz da sala oficial.' };
  }
}

export interface OfficialDescriptionResult {
  slug: string; title: string; description: string;
  description_version: number; description_length: number;
  stage_invite_only: boolean; seat_theme: string;
  changed: boolean;
}

/** Descrição oficial (até 500): servidor sincroniza
 *  rooms.announcement e audita versão/hash/tamanho, sem o texto.
 *  expectedVersion = description_version carregada da lista; se
 *  outro dono salvou no meio, o servidor recusa com erro de
 *  conflito e não sobrescreve. Sem expectedVersion, vale a
 *  última escrita (compatibilidade). */
export const updateOfficialRoomDescription = (
  slug: string, description: string, expectedVersion?: number | null,
) => rpc<OfficialDescriptionResult>('official_room_admin_upsert', {
  p_slug: slug, p_description: description,
  p_expected_version: expectedVersion ?? null,
});

export type OfficialSeatTheme = 'padrao' | 'ouro' | 'neon' | 'rosa';

export interface OfficialRoomSettingsResult {
  slug: string; code: string; title: string;
  stage_invite_only: boolean; seat_theme: string;
  description_version: number;
  rooms_stage_invite_only_synced: boolean;
  changed: boolean;
}

/**
 * CONTRATO config oficial p/ o cliente (sala/painel): só dono
 * operacional (UID 1 ou UID 2/3 sem painel revogado) grava
 * só-convidados do palco e/ou tema das cadeiras no servidor
 * (official_rooms.stage_invite_only/seat_theme, sincronizado em
 * rooms.stage_invite_only quando a coluna existe). Parcial:
 * campo omitido mantém o atual; os dois omitidos = erro do
 * servidor. Leitura: official_rooms_list/admin_list devolvem
 * stage_invite_only, seat_theme e description_version.
 */
export const updateOfficialRoomSettings = (
  slug: string,
  settings: { stageInviteOnly?: boolean; seatTheme?: OfficialSeatTheme | string },
) => rpc<OfficialRoomSettingsResult>('official_room_settings_set', {
  p_slug: slug,
  p_stage_invite_only: settings.stageInviteOnly ?? null,
  p_seat_theme: settings.seatTheme ?? null,
});

export type OfficialOwnerAction =
  | 'mute' | 'unmute' | 'stage_remove' | 'kick' | 'blacklist'
  | 'unblacklist' | 'cinema' | 'games' | 'config' | 'announcement';

export interface OfficialOwnerActionResult {
  ok: boolean; action: string; code: string; actor_uid: number;
  target_uid: number | null; version: number | null; message: string;
}

/**
 * Poderes de dono UID 1–3 validados no servidor (101): mutar,
 * descer, expulsar, banir, anúncio, Cinema, jogos, configuração
 * Recusa volta ok:false auditada — o cliente
 * NÃO executa a ação no fio sem este ok. Fechar sala continua
 * sendo comando no chat oficial, nunca esta chamada.
 */
export async function runOfficialOwnerAction(
  code: string,
  action: OfficialOwnerAction,
  targetUid?: string | number | null,
  payload: Record<string, unknown> = {},
): Promise<OfficialResult<OfficialOwnerActionResult>> {
  const res = await rpc<OfficialOwnerActionResult>('official_room_owner_action', {
    p_code: code,
    p_action: action,
    p_target_uid: targetUid == null ? null : Number(targetUid),
    p_payload: payload,
  });
  if (res.data && !res.data.ok) {
    return { data: res.data, error: res.data.message };
  }
  return res;
}

export interface OfficialLiveState {
  code: string; kind: string; is_open: boolean; announcement: string;
  cinema: { enabled?: boolean; videoId?: string | null; playing?: boolean };
  games: { game?: string; state?: string };
  config: { inviteOnly?: boolean; seatTheme?: string; lockedSeats?: number[] };
  admins: number[]; muted: number[];
  blacklist: { uid: number; until: string }[];
}

/** Estado ao vivo da oficial direto do servidor, p/ sincronizar ao entrar. */
export const getOfficialLiveState = (code: string) =>
  rpc<OfficialLiveState>('official_room_live_state', { p_code: code });

export const upsertOfficialSlot = (input: {
  id: string | null; slug: string; weekday: number;
  startsAt: string; endsAt: string; label: string; isActive: boolean;
}) => rpc('official_slot_upsert', {
  p_id: input.id, p_slug: input.slug, p_weekday: input.weekday,
  p_starts_at: input.startsAt, p_ends_at: input.endsAt,
  p_label: input.label, p_is_active: input.isActive,
});

export const deleteOfficialSlot = (id: string) =>
  rpc('official_slot_delete', { p_id: id });

export const assignOfficialStaff = (slotId: string, staffUid: number, role: string) =>
  rpc('official_staff_assign', { p_slot_id: slotId, p_staff_uid: staffUid, p_role: role });

export const unassignOfficialStaff = (slotId: string, staffUid: number) =>
  rpc('official_staff_unassign', { p_slot_id: slotId, p_staff_uid: staffUid });

// ── Tickets privados ─────────────────────────────────────────────────

export interface SupportTicketMessage {
  author_uid: number;
  body: string;
  is_internal_note: boolean;
  created_at: string;
}

export interface SupportTicket {
  id: string;
  protocol: string;
  requester_uid: number;
  target_uid: number | null;
  category: string;
  subject: string;
  status: string;
  assigned_staff_uid: number | null;
  report_id: string | null;
  created_at: string;
  updated_at: string;
  messages: SupportTicketMessage[];
}

export const createSupportTicket = (input: {
  category: string; subject: string; body: string; targetUid: number | null;
}) => rpc<{ id: string; status: string; protocol: string }>('support_ticket_create', {
  p_category: input.category, p_subject: input.subject, p_body: input.body,
  p_target_uid: input.targetUid, p_report_id: null,
});

export const listMySupportTickets = () =>
  rpc<SupportTicket[]>('support_tickets_mine');

export interface StaffTicketPage {
  total: number; limit: number; offset: number; tickets: SupportTicket[];
}

export const listSupportTicketsStaff = (
  status: string | null = null, limit = 50, offset = 0,
) => rpc<StaffTicketPage>('support_tickets_staff_list', {
  p_status: status, p_limit: limit, p_offset: offset,
});

export const replySupportTicket = (
  ticketId: string, body: string, internalNote = false,
) => rpc<SupportTicket>('support_ticket_reply', {
  p_ticket_id: ticketId, p_body: body, p_internal_note: internalNote,
});

export const setSupportTicketStatus = (
  ticketId: string, status: string, assignedStaffUid: number | null = null,
) => rpc<SupportTicket>('support_ticket_set_status', {
  p_ticket_id: ticketId, p_status: status, p_assigned_staff_uid: assignedStaffUid,
});
