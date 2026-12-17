/**
 * Fatia 5 — Convite para a sala pela lista de amigos.
 *
 * Quem está na sala abre "Convidar", escolhe um amigo (quem segue ou
 * seguidor) e o convite chega para o amigo: uma linha em `room_invites`
 * (migração 012) + notificação push (item 10, best-effort). O amigo vê o
 * convite ao abrir o app e entra direto na sala, sem digitar código.
 *
 * Sem Supabase, o convite não tem como chegar dentro do app — nesse caso
 * a folha de convite oferece copiar o link da sala (comportamento antigo).
 */
import { getSupabase, uniqueChannelTopic } from './supabase';
import { callServerRpc, isUuid } from './serverRpc';
import { isRoomInviteFresh, ROOM_INVITE_TTL_MS } from './baixosLogic';

export { isRoomInviteFresh, ROOM_INVITE_TTL_MS } from './baixosLogic';

export interface RoomInvite {
  id: string;
  roomCode: string;
  roomName: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
}

interface RoomInviteRow {
  id: string;
  room_code: string;
  room_name: string;
  from_uid: number;
  from_name: string;
  to_uid: number;
  status: string;
  created_at: string;
}

function toInvite(row: RoomInviteRow): RoomInvite {
  return {
    id: row.id,
    roomCode: row.room_code,
    roomName: row.room_name,
    fromUid: String(row.from_uid),
    fromName: row.from_name,
    toUid: String(row.to_uid),
    status: row.status === 'accepted' ? 'accepted' : row.status === 'declined' ? 'declined' : 'pending',
    createdAt: row.created_at,
  };
}

/**
 * Envia o convite para a sala. Se já existe um convite pendente igual
 * (mesma sala, mesmo remetente, mesmo amigo, últimos 10 minutos), reusa
 * ele em vez de duplicar. Null = sem Supabase/falha.
 */
export async function sendRoomInvite(
  roomCode: string,
  roomName: string,
  fromUid: string,
  fromName: string,
  toUid: string,
): Promise<RoomInvite | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: existing } = await sb
      .from('room_invites')
      .select('*')
      .eq('room_code', roomCode)
      .eq('from_uid', Number(fromUid))
      .eq('to_uid', Number(toUid))
      .eq('status', 'pending')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(1);
    if (existing && existing.length > 0) return toInvite(existing[0] as RoomInviteRow);
    // 063: convite por RPC (sala privada só dono/admin convida,
    // bloqueio e teto de convites conferidos no servidor).
    // Fallback direto só pré-063/sessão não vinculada; recusa de
    // regra devolve null e a folha oferece o link, como hoje.
    const rpc = await callServerRpc('room_invite_create', {
      p_code: roomCode.trim().toUpperCase(),
      p_to_uid: Number(toUid),
    });
    if (rpc.status === 'ok') {
      if (!isUuid(rpc.data)) return null;
      return {
        id: rpc.data,
        roomCode: roomCode.trim().toUpperCase(),
        roomName,
        fromUid,
        fromName,
        toUid,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
    }
    if (rpc.status === 'refused') return null;
    const { data, error } = await sb
      .from('room_invites')
      .insert({
        room_code: roomCode,
        room_name: roomName,
        from_uid: Number(fromUid),
        from_name: fromName,
        to_uid: Number(toUid),
        status: 'pending',
      })
      .select()
      .single();
    if (error || !data) return null;
    return toInvite(data as RoomInviteRow);
  } catch {
    return null;
  }
}

/** Convites pendentes para mim (mais recentes primeiro). Vazio = sem Supabase/falha. */
export async function listPendingRoomInvites(toUid: string): Promise<RoomInvite[]> {
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const since = new Date(Date.now() - ROOM_INVITE_TTL_MS).toISOString();
    const { data, error } = await sb
      .from('room_invites')
      .select('*')
      .eq('to_uid', Number(toUid))
      .eq('status', 'pending')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error || !data) return [];
    return (data as RoomInviteRow[]).map(toInvite).filter((i) => isRoomInviteFresh(i.createdAt));
  } catch {
    return [];
  }
}

/** Aceitar ou recusar um convite (marca o status; a linha fica para histórico). */
export async function respondRoomInvite(id: string, accepted: boolean): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    // 063: responder por RPC (só o convidado responde o próprio
    // convite); direto só pré-063/sessão não vinculada. Aceitar
    // mantém o convite válido para entrar na sala privada
    // (room_get_by_code/room_join conferem o status accepted).
    if (isUuid(id)) {
      const rpc = await callServerRpc('room_invite_respond', {
        p_invite_id: id,
        p_accept: accepted,
      });
      if (rpc.status !== 'missing' && rpc.status !== 'unverified') return;
    }
    await sb
      .from('room_invites')
      .update({ status: accepted ? 'accepted' : 'declined' })
      .eq('id', id);
  } catch {
    // best-effort
  }
}

/**
 * Assina convites novos para mim em tempo real. Sem Supabase, não faz
 * nada e devolve um cancelar vazio. O cancelador deve ser chamado ao sair.
 */
export function subscribeRoomInvites(toUid: string, onInvite: (invite: RoomInvite) => void): () => void {
  const sb = getSupabase();
  if (!sb) return () => undefined;
  try {
    const channel = sb
      .channel(uniqueChannelTopic(`fallou-room-invites-${toUid}`))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'room_invites', filter: `to_uid=eq.${Number(toUid)}` },
        (payload) => {
          const row = payload.new as RoomInviteRow | undefined;
          if (!row || row.status !== 'pending' || !isRoomInviteFresh(row.created_at)) return;
          onInvite(toInvite(row));
        },
      )
      .subscribe();
    return () => {
      try {
        channel.unsubscribe();
      } catch {
        // ignora
      }
    };
  } catch {
    return () => undefined;
  }
}
