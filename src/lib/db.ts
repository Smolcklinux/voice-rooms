import type { ChatMessage, Language, Profile, RoomInfo } from './types';
import { AVATAR_COLORS, ROOM_THEMES, avatarInitial } from './types';
import { levelFromXp } from './level';
import { getSupabase, isSupabaseConfigured } from './supabase';

/**
 * Operações no Supabase (plano gratuito).
 *
 * Toda função aqui é "best effort" e retorna null/false quando o Supabase
 * não está configurado ou a rede falha — quem chama decide o fallback
 * (modo local). Nenhuma função joga exceção para fora: o app nunca quebra
 * por causa do banco.
 *
 * Tabelas (ver supabase/schema.sql): profiles, rooms, room_members,
 * messages, gifts_log. Salas, chat e presentes passam a ser compartilhados
 * entre aparelhos; voz/vídeo continuam P2P via PeerJS (voice.ts).
 */

export { isSupabaseConfigured };

/* ---------------- tipos das linhas ---------------- */

interface DbRoomRow {
  id: string;
  owner_uid: number;
  code: string;
  title: string;
  theme: string;
  language: string;
  vibe: string;
  is_public: boolean;
  created_at: string;
}

interface DbProfileRow {
  uid: number;
  email: string | null;
  display_name: string;
}

interface DbMessageRow {
  id: string;
  room_id: string;
  uid: number;
  display_name: string;
  body: string;
  created_at: string;
}

/* ---------------- conversão ---------------- */

const LANG_TO_CODE: Record<string, Language> = {
  'Português': 'pt-BR',
  English: 'en',
  'Español': 'es',
  'pt-BR': 'pt-BR',
  en: 'en',
  es: 'es',
};

const LANG_TO_LABEL: Record<Language, string> = {
  'pt-BR': 'Português',
  en: 'English',
  es: 'Español',
};

function langCode(value: string | null | undefined): Language {
  if (!value) return 'pt-BR';
  return LANG_TO_CODE[value] ?? 'pt-BR';
}

function themeColor(topic: string): string {
  return ROOM_THEMES.find((t) => t.topic === topic)?.color ?? '#a855f7';
}

function toRoomInfo(row: DbRoomRow, hostName: string, participants: number): RoomInfo {
  return {
    code: row.code,
    name: row.title,
    topic: row.theme,
    color: themeColor(row.theme),
    isPrivate: !row.is_public,
    hostName,
    hostUid: String(row.owner_uid),
    createdAt: Date.parse(row.created_at) || Date.now(),
    participants,
    language: langCode(row.language),
    vibe: row.vibe || 'Descontraída',
    dbId: row.id,
  };
}

export function toChatMessage(row: DbMessageRow): ChatMessage {
  return {
    id: row.id,
    from: row.display_name,
    avatar: avatarInitial(row.display_name),
    color: AVATAR_COLORS[Math.abs(row.uid) % AVATAR_COLORS.length],
    text: row.body,
    at: Date.parse(row.created_at) || Date.now(),
  };
}

async function hostNamesAndCounts(
  roomIds: string[],
  ownerUids: number[],
): Promise<{ names: Map<number, string>; counts: Map<string, number> }> {
  const sb = getSupabase();
  const names = new Map<number, string>();
  const counts = new Map<string, number>();
  if (!sb) return { names, counts };
  try {
    if (ownerUids.length > 0) {
      const { data } = await sb
        .from('profiles')
        .select('uid,display_name')
        .in('uid', ownerUids);
      for (const p of (data ?? []) as DbProfileRow[]) names.set(p.uid, p.display_name);
    }
    if (roomIds.length > 0) {
      const { data } = await sb.from('room_members').select('room_id').in('room_id', roomIds);
      for (const m of (data ?? []) as { room_id: string }[]) {
        counts.set(m.room_id, (counts.get(m.room_id) ?? 0) + 1);
      }
    }
  } catch {
    // segue sem nomes/contagens — o lobby continua funcionando
  }
  return { names, counts };
}

/* ---------------- salas ---------------- */

/** Lista as salas públicas, mais recentes primeiro. Null = sem Supabase/falha. */
export async function listRooms(): Promise<RoomInfo[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('rooms')
      .select('*')
      .eq('is_public', true)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !data) return null;
    const rows = data as DbRoomRow[];
    const { names, counts } = await hostNamesAndCounts(
      rows.map((r) => r.id),
      rows.map((r) => r.owner_uid),
    );
    return rows.map((r) =>
      toRoomInfo(r, names.get(r.owner_uid) ?? 'Host', counts.get(r.id) ?? 1),
    );
  } catch {
    return null;
  }
}

/** Sala que o usuário já tem (limite de 1 sala por usuário). */
export async function getMyRoom(uid: string): Promise<RoomInfo | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('rooms')
      .select('*')
      .eq('owner_uid', Number(uid))
      .maybeSingle();
    if (error || !data) return null;
    const row = data as DbRoomRow;
    const { names, counts } = await hostNamesAndCounts([row.id], [row.owner_uid]);
    return toRoomInfo(row, names.get(row.owner_uid) ?? 'Host', counts.get(row.id) ?? 1);
  } catch {
    return null;
  }
}

/** Busca uma sala pelo código de 6 letras. */
export async function getRoomByCode(code: string): Promise<RoomInfo | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('rooms')
      .select('*')
      .eq('code', code.trim().toUpperCase())
      .maybeSingle();
    if (error || !data) return null;
    const row = data as DbRoomRow;
    const { names, counts } = await hostNamesAndCounts([row.id], [row.owner_uid]);
    return toRoomInfo(row, names.get(row.owner_uid) ?? 'Host', counts.get(row.id) ?? 1);
  } catch {
    return null;
  }
}

/**
 * Cria a sala. Se o usuário já tiver uma, devolve a existente
 * (o UNIQUE(owner_uid) do banco também garante isso).
 */
export async function createRoom(
  room: RoomInfo,
  profile: Profile,
): Promise<{ room: RoomInfo; existing: boolean } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const existing = await getMyRoom(profile.uid);
    if (existing) return { room: existing, existing: true };
    const { data, error } = await sb
      .from('rooms')
      .insert({
        owner_uid: Number(profile.uid),
        code: room.code,
        title: room.name,
        theme: room.topic,
        language: LANG_TO_LABEL[room.language ?? 'pt-BR'],
        vibe: room.vibe ?? 'Descontraída',
        is_public: !room.isPrivate,
      })
      .select('*')
      .single();
    if (error || !data) {
      // Corrida: outra aba criou a sala no meio do caminho.
      const retry = await getMyRoom(profile.uid);
      return retry ? { room: retry, existing: true } : null;
    }
    const row = data as DbRoomRow;
    return { room: toRoomInfo(row, profile.name, 1), existing: false };
  } catch {
    return null;
  }
}

/** Exclui a sala do dono (por código). */
export async function deleteRoomByCode(code: string, uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from('rooms')
      .delete()
      .eq('code', code.trim().toUpperCase())
      .eq('owner_uid', Number(uid));
    return !error;
  } catch {
    return false;
  }
}

/**
 * Atualiza título, tema, idioma, vibe e privacidade da sala do dono.
 * Capa, anúncio e etiquetas não têm coluna no banco — ficam no aparelho
 * (ver lib/roomExtras.ts). Null/false = sem Supabase/falha.
 */
export async function updateRoom(room: RoomInfo, uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from('rooms')
      .update({
        title: room.name.slice(0, 60),
        theme: room.topic,
        language: LANG_TO_LABEL[room.language ?? 'pt-BR'],
        vibe: room.vibe ?? 'Descontraída',
        is_public: !room.isPrivate,
      })
      .eq('code', room.code.trim().toUpperCase())
      .eq('owner_uid', Number(uid));
    return !error;
  } catch {
    return false;
  }
}

/** Total de presentes (valor em moedas e quantidade) por sala — para o filtro Riqueza e o nível da sala. */
export async function roomGiftTotals(): Promise<Map<string, { total: number; count: number }> | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('gifts_log').select('room_id,amount');
    if (error || !data) return null;
    const map = new Map<string, { total: number; count: number }>();
    for (const row of data as { room_id: string; amount: number }[]) {
      const cur = map.get(row.room_id) ?? { total: 0, count: 0 };
      cur.total += Number(row.amount) || 0;
      cur.count += 1;
      map.set(row.room_id, cur);
    }
    return map;
  } catch {
    return null;
  }
}

export interface RoomSupporter {
  uid: string;
  name: string;
  total: number;
  count: number;
}

/** TOP supporters da sala: quem mais enviou presentes (valor total). */
export async function listRoomTopSupporters(roomId: string, limit = 2): Promise<RoomSupporter[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('gifts_log')
      .select('from_uid,amount')
      .eq('room_id', roomId);
    if (error || !data) return null;
    const totals = new Map<number, { total: number; count: number }>();
    for (const row of data as { from_uid: number; amount: number }[]) {
      const cur = totals.get(row.from_uid) ?? { total: 0, count: 0 };
      cur.total += Number(row.amount) || 0;
      cur.count += 1;
      totals.set(row.from_uid, cur);
    }
    if (totals.size === 0) return [];
    const uids = [...totals.keys()];
    const { data: members } = await sb
      .from('room_members')
      .select('uid,display_name')
      .eq('room_id', roomId)
      .in('uid', uids);
    const names = new Map<number, string>();
    for (const m of (members ?? []) as { uid: number; display_name: string }[]) {
      names.set(m.uid, m.display_name);
    }
    return [...totals.entries()]
      .map(([uid, t]) => ({ uid: String(uid), name: names.get(uid) ?? `UID ${uid}`, total: t.total, count: t.count }))
      .sort((a, b) => b.total - a.total)
      .slice(0, limit);
  } catch {
    return null;
  }
}

/* ---------------- presença na sala ---------------- */

export async function joinRoom(
  roomId: string,
  uid: string,
  displayName: string,
  isSpeaker: boolean,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from('room_members').upsert(
      { room_id: roomId, uid: Number(uid), display_name: displayName, is_speaker: isSpeaker },
      { onConflict: 'room_id,uid' },
    );
  } catch {
    // presença é secundária — a sala continua funcionando sem ela
  }
}

export async function leaveRoom(roomId: string, uid: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.from('room_members').delete().eq('room_id', roomId).eq('uid', Number(uid));
  } catch {
    // ignora
  }
}

export async function setMemberSpeaker(
  roomId: string,
  uid: string,
  isSpeaker: boolean,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb
      .from('room_members')
      .update({ is_speaker: isSpeaker })
      .eq('room_id', roomId)
      .eq('uid', Number(uid));
  } catch {
    // ignora
  }
}

/* ---------------- chat da sala ---------------- */

export async function listMessages(roomId: string, limit = 100): Promise<ChatMessage[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: true })
      .limit(limit);
    if (error || !data) return null;
    return (data as DbMessageRow[]).map(toChatMessage);
  } catch {
    return null;
  }
}

/** Envia a mensagem e devolve a linha salva (para exibir sem esperar o Realtime). */
export async function sendMessage(
  roomId: string,
  uid: string,
  displayName: string,
  body: string,
): Promise<ChatMessage | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('messages')
      .insert({ room_id: roomId, uid: Number(uid), display_name: displayName, body })
      .select('*')
      .single();
    if (error || !data) return null;
    return toChatMessage(data as DbMessageRow);
  } catch {
    return null;
  }
}

/* ---------------- presentes ---------------- */

export async function logGift(
  roomId: string,
  fromUid: string,
  toUid: string,
  giftId: string,
  amount: number,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const from = Number(fromUid);
  const to = Number(toUid);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return;
  try {
    await sb
      .from('gifts_log')
      .insert({ room_id: roomId, from_uid: from, to_uid: to, gift_id: giftId, amount });
  } catch {
    // o presente já animou via PeerJS — o histórico é secundário
  }
}

/* ---------------- perfis / UID / moedas ---------------- */

/** Próximo UID numérico (8 dígitos) gerado no servidor — sem colisão entre aparelhos. */
export async function nextUid(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('next_user_uid');
    if (error || data === null || data === undefined) return null;
    return String(data);
  } catch {
    return null;
  }
}

/**
 * Aloca um UID no servidor. Admins usam 1–50 (Gabriel = 1, se livre ou já dele);
 * usuários comuns usam a sequência de 8 dígitos. Null = sem Supabase/falha.
 */
export async function allocateUidOnline(isAdmin: boolean, email: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    if (isAdmin) {
      for (let uid = 1; uid <= 50; uid++) {
        const { data } = await sb.from('profiles').select('email').eq('uid', uid).maybeSingle();
        const row = data as { email: string | null } | null;
        if (!row || !row.email || row.email === email) return String(uid);
      }
      return null;
    }
    return await nextUid();
  } catch {
    return null;
  }
}

export interface EnsureProfileInput {
  uid: string;
  email: string;
  provider: string;
  name: string;
  avatarColor: string;
  ageRange?: string;
  interests?: string[];
  language?: Language;
  vibe?: string;
  isAdmin?: boolean;
}

/**
 * Garante a linha do perfil no Supabase. Se o UID já pertencer a outro
 * e-mail (conta criada offline com UID que colidiu), devolve um UID novo
 * do servidor para a conta local ser corrigida. Null = sem Supabase/falha.
 */
export async function ensureProfile(
  input: EnsureProfileInput,
): Promise<{ uidChanged: string | null } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const uidNum = Number(input.uid);
    const { data } = await sb.from('profiles').select('email').eq('uid', uidNum).maybeSingle();
    const row = data as { email: string | null } | null;
    if (row && row.email && input.email && row.email !== input.email) {
      const fresh = await nextUid();
      return { uidChanged: fresh };
    }
    const fields = {
      display_name: input.name,
      email: input.email || null,
      age_range: input.ageRange ?? null,
      interests: input.interests ?? [],
      language: LANG_TO_LABEL[input.language ?? 'pt-BR'],
      vibe: input.vibe ?? 'Descontraída',
      avatar_color: input.avatarColor,
      is_admin: input.isAdmin ?? false,
      provider: input.provider,
    };
    if (row) {
      await sb.from('profiles').update(fields).eq('uid', uidNum);
    } else {
      await sb.from('profiles').insert({
        uid: uidNum,
        coins: 1000,
        xp: 0,
        level: 1,
        ...fields,
      });
    }
    return { uidChanged: null };
  } catch {
    return null;
  }
}

/** Sincroniza moedas/XP/nível do perfil (chamado quando mudam no app). */
export async function syncCoinsXp(
  uid: string,
  coins: number,
  xp: number,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb
      .from('profiles')
      .update({ coins, xp, level: levelFromXp(xp).level })
      .eq('uid', Number(uid));
  } catch {
    // o valor local continua valendo — sincroniza na próxima mudança
  }
}

/** Sincroniza nome/cor/dados do perfil editado (chamado ao salvar o perfil). */
export async function syncProfileFields(profile: Profile): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb
      .from('profiles')
      .update({
        display_name: profile.name,
        avatar_color: profile.color,
        age_range: profile.ageRange ?? null,
        interests: profile.interests ?? [],
        language: LANG_TO_LABEL[profile.language ?? 'pt-BR'],
        vibe: profile.vibe ?? 'Descontraída',
      })
      .eq('uid', Number(profile.uid));
  } catch {
    // ignora — o perfil local continua valendo
  }
}

/* ---------------- Realtime ---------------- */

/**
 * Assina mudanças na lista de salas. `onSubscribed(true)` = Realtime ativo;
 * se nunca confirmar, quem chama usa polling leve (5 s) como fallback.
 * Sem Supabase, não faz nada e chama onSubscribed(false).
 */
export function subscribeRooms(
  onChange: () => void,
  onSubscribed?: (ok: boolean) => void,
): () => void {
  const sb = getSupabase();
  if (!sb) {
    onSubscribed?.(false);
    return () => undefined;
  }
  const channel = sb
    .channel('fallou-rooms')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => onChange())
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') onSubscribed?.(true);
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
    });
  return () => {
    void sb.removeChannel(channel);
  };
}

/** Assina novas mensagens do chat de uma sala. */
export function subscribeMessages(
  roomId: string,
  onInsert: (msg: ChatMessage) => void,
  onSubscribed?: (ok: boolean) => void,
): () => void {
  const sb = getSupabase();
  if (!sb) {
    onSubscribed?.(false);
    return () => undefined;
  }
  const channel = sb
    .channel(`fallou-chat-${roomId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
      (payload) => onInsert(toChatMessage(payload.new as DbMessageRow)),
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') onSubscribed?.(true);
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
    });
  return () => {
    void sb.removeChannel(channel);
  };
}
