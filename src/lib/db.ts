import type { ChatMessage, Gender, Language, Profile, RoomInfo } from './types';
import {
  baseAdminPanelAccess,
  canManageAdminPanel,
  canonicalUid,
  isAppOwner,
  type AdminPanelAccess,
} from './staff';
import { AVATAR_COLORS, ROOM_THEMES, avatarInitial } from './types';
import { GIFT_CATALOG } from './gifts';
import { findAccessory, petItemsByIds, sanitizeFrameForUid } from './accessories';
import { cleanText, isValidUid, safeAudioUrl, safeColor, safeDisplayName, safeImageUrl } from './wireGuard';
import { findWallpaperPreset, wallpaperPresetId, wallpaperPresetValue } from './wallpapers';
import { levelFromXp } from './level';
import { KEYS, store } from './store';
import { getSupabase, isSupabaseConfigured, uniqueChannelTopic } from './supabase';
import { MAX_WALLET_BALANCE } from './economy';
import { COUNTRIES, ageFromBirthDate } from './personality';
import {
  callServerRpc,
  isRpcKnownMissing,
  isRpcMissingError,
  isUnverifiedSessionError,
  markRpcMissing,
  markRpcPresent,
} from './serverRpc';
import {
  classifyRegistrationSyncError,
  decideServerUidChange,
  isOwnerEmail,
} from './registrationDecision';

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

/**
 * V32 — URL de imagem que entra/sai da nuvem só da cloud do app ou do
 * Google (`safeImageUrl`, amarrado em wireGuard). Leitura filtra o que
 * já está gravado (cliente modificado gravou pixel/svg de terceiro);
 * escrita nunca grava URL crua, para o rastreio não nascer no banco.
 * Foto legítima do Google (*.googleusercontent.com) continua valendo.
 */
function safeCoverPhotos(raw: unknown): string[] {
  return Array.isArray(raw)
    ? raw.slice(0, 3).map((u) => safeImageUrl(u)).filter((u): u is string => Boolean(u))
    : [];
}

/** Capa da sala: preset pronto vira o valor canônico `preset:<id>`
 *  (nunca a string crua do banco) ou foto segura; resto some. */
function safeRoomCoverUrl(raw: unknown): string | undefined {
  const preset = findWallpaperPreset(wallpaperPresetId(typeof raw === 'string' ? raw : undefined));
  return preset ? wallpaperPresetValue(preset.id) : safeImageUrl(raw);
}

/**
 * Identidade da conta Fallou Oficial nas DMs (direct_messages.from_uid).
 * UID 0 nunca é alocado para uma pessoa (admins 1–50, usuários a partir de 100000),
 * então a transmissão oficial chega como "Fallou Oficial" no canal oficial
 * do destinatário — nunca como DM do UID 1 ("Staff").
 */
export const OFFICIAL_UID = '0';

/**
 * Erro do Supabase nunca some em silêncio (item 32): caminho central
 * que não tem como devolver o erro para a tela pelo menos registra.
 * Só a mensagem do erro — nenhum dado do usuário no log.
 */
function logDbError(context: string, error: unknown): void {
  if (!error) return;
  const msg = (error as { message?: string })?.message ?? String(error);
  console.warn(`[Fallou] ${context}:`, msg);
}

/** UID da sessão local neste aparelho (ator das ações do painel/DM oficial). */
function sessionActorUid(): string | null {
  const uid = store.getString(KEYS.session);
  return uid && isValidUid(uid) ? uid : null;
}

/**
 * Ator de ação sensível: o UID declarado pelo chamador precisa ser o
 * da sessão aberta neste aparelho (ou a própria sessão, quando o
 * chamador antigo não declara). Declarar outro UID não concede nada.
 */
let officialActorCache: { uid: string; at: number; ok: boolean } = {
  uid: '',
  at: 0,
  ok: false,
};

function resolveActorUid(declared?: string): string | null {
  const session = sessionActorUid();
  if (!session) return null;
  if (declared !== undefined && String(declared) !== session) return null;
  return session;
}

/** Migração 025 ainda não aplicada? (função RPC inexistente no PostgREST) */
/** E-mail da sessão Supabase Auth (login Google) neste aparelho, ou null.
 * As ações sensíveis do painel (trocar ID, enviar diamantes/moldura,
 * banir) exigem essa sessão verificada no banco (migrações 020/025).
 * Conta só de e-mail local NÃO tem sessão: era isso que fazia a troca
 * de ID e a distribuição de diamantes falharem em silêncio no painel. */
export async function verifiedSessionEmail(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) {
      logDbError('sessão verificada não confirmada', error);
      return null;
    }
    const email = data.session?.user?.email?.trim().toLowerCase();
    return email || null;
  } catch (e) {
    logDbError('sessão verificada não confirmada', e);
    return null;
  }
}

function rpcMissing(error: unknown): boolean {
  return isRpcMissingError(error);
}

/**
 * Erro do painel para a pessoa (check-up 2026-12-16, item 73): nunca
 * texto técnico/migração/error.message bruto. Só passa a mensagem de
 * regra já escrita em português pelas funções do servidor (hierarquia,
 * sessão verificada, já ocupado...); qualquer outra coisa vira um aviso
 * simples dizendo que nada foi feito e para tentar de novo.
 */
function friendlyPanelError(msg: string, fallback: string): string {
  const clean = (msg ?? '').trim();
  const technical =
    /supabase|migraç|postgres|postgrest|schema|relation|does not exist|permission denied|violates|duplicate key|syntax|column|table|function|rpc|sql|jwt|auth/i;
  const knownRule =
    /sessão verificada|só o uid|uid 1|não pode|sem permissão|hierarquia|já está|já foi|ocupado|inválid|motivo|painel.*retirad|não encontrad|não é adm|diamantes|moldura oficial|banid|suspens|autoenvio|imune|denúncia|aviso|vínculo|reparo|conflito|perfil sem e-mail|mesmo e-mail|outro perfil|login confirmado/i;
  return clean && clean.length <= 240 && !technical.test(clean) && knownRule.test(clean)
    ? clean
    : fallback;
}

/** Coluna de migração ainda não aplicada (update best-effort pode pular;
 * qualquer outro erro de escrita é falha de verdade). */
function columnMissing(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return (
    e?.code === 'PGRST204' ||
    e?.code === '42703' ||
    /could not find the .* column|column .* does not exist|schema cache/i.test(e?.message ?? '')
  );
}

/**
 * A sessão autenticada neste aparelho é mesmo a do e-mail informado?
 * As RPCs de perfil próprio (migração 048) devolvem o perfil da SESSÃO,
 * ignorando o e-mail que o chamador passou: sem esta conferência, um
 * e-mail digitado de outra pessoa era colado no perfil/UID da sessão
 * atual (restauração misturada). Sem sessão ou com e-mail divergente,
 * não há perfil restaurável para aquele e-mail.
 */
async function sessionMatchesEmail(
  sb: NonNullable<ReturnType<typeof getSupabase>>,
  email: string,
): Promise<boolean> {
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) return false;
    const sessionEmail = data.session?.user?.email?.trim().toLowerCase();
    return Boolean(sessionEmail) && sessionEmail === email.trim().toLowerCase();
  } catch {
    return false;
  }
}

/* ---------------- remoção de foto pela staff (migrações 020/051) ----------------
 * Quando a staff remove a foto, a nuvem zera avatar_url/cover_photos e
 * marca photo_removed_at (a "lápide" da remoção). O aparelho da pessoa
 * ainda guarda a foto local e, sem trava, o próximo sync mandaria a foto
 * de volta. Regras (causa raiz de "remove e a foto volta", 2026-12-15):
 * - Sync AUTOMÁTICO (boot/ensureProfile, foto do Google, restauração de
 *   conta) nunca escreve avatar/capa enquanto a lápide estiver ativa,
 *   mesmo depois do ack deste aparelho. O ack só diz "este aparelho já
 *   limpou a foto local"; ele NÃO libera a foto antiga nem a foto
 *   automática do Google de voltar. Era o ack que reabria a porta.
 * - Foto NOVA escolhida pela pessoa (syncProfileFields, salvar perfil)
 *   só sincroniza depois que este aparelho aplicou a remoção (ack, com a
 *   foto local limpa): aí a foto presente foi escolhida depois da
 *   remoção. Sem ack, salvar com foto é recusado com erro visível, em
 *   vez de "salvar" em silêncio e a foto voltar (ou sumir) depois.
 * - A migração 051 fecha no banco: a URL removida nunca volta (nem de
 *   aparelho velho/cache) e uma foto diferente limpa a lápide. */
export interface PhotoRemovalStatus {
  removedAt: number;
  removedBy?: string;
  avatarUrl?: string;
  coverPhotos: string[];
}

function photoRemovalAcks(): Record<string, number> {
  return store.getJson<Record<string, number>>(KEYS.photoRemovalAck, {});
}

export function photoRemovalAcknowledged(uid: string, removedAt: number): boolean {
  return photoRemovalAcks()[String(uid)] === removedAt;
}

/** Lápide ativa: remoção marcada e nuvem ainda sem foto/capa. Com foto
 * nova na nuvem, a remoção já foi superada e a lápide não trava nada. */
export function isPhotoRemovalActive(status: PhotoRemovalStatus | null): status is PhotoRemovalStatus {
  return status !== null && !status.avatarUrl && status.coverPhotos.length === 0;
}

export function acknowledgePhotoRemoval(uid: string, removedAt: number): void {
  const acks = photoRemovalAcks();
  acks[String(uid)] = removedAt;
  store.setJson(KEYS.photoRemovalAck, acks);
}

/** Marca de remoção de foto ativa na nuvem (null = sem remoção/sem migração). */
export async function getPhotoRemovalStatus(uid: string): Promise<PhotoRemovalStatus | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('avatar_url,cover_photos,photo_removed_at,photo_removed_by')
      .eq('uid', Number(uid))
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      avatar_url: string | null;
      cover_photos: string[] | null;
      photo_removed_at: string | null;
      photo_removed_by: number | null;
    };
    if (!row.photo_removed_at) return null;
    return {
      removedAt: Date.parse(row.photo_removed_at) || 0,
      removedBy: row.photo_removed_by != null ? String(row.photo_removed_by) : undefined,
      avatarUrl: safeImageUrl(row.avatar_url),
      coverPhotos: safeCoverPhotos(row.cover_photos),
    };
  } catch {
    return null;
  }
}

/**
 * Remove as fotos de um usuário (painel /pn, staff UID 1–50): foto de
 * perfil E fotos de capa, mais os retratos já gravados nos posts do
 * Momento e na lista de visitantes — senão a foto "removida" continuaria
 * aparecendo nesses lugares. O arquivo no Cloudinary não é apagado (o
 * preset sem assinatura não permite delete): a remoção é do app.
 * Hierarquia: UID 1 intocável (ninguém tira a foto dele), staff limitada
 * (4–50) não remove foto de UID 1–3, ninguém remove a própria pelo painel.
 * Devolve o erro REAL (antes era só true/false e o painel culpava a
 * migração 020 até quando faltava a sessão Google da staff) e só diz
 * sucesso depois de reler a nuvem e confirmar avatar/capa zerados.
 */
export type RemovePhotosResult =
  | { ok: true; removedAt: number }
  | { ok: false; error: string; needsGoogle?: boolean };

export async function removeUserPhotosOnCloud(uid: string, byUid: string): Promise<RemovePhotosResult> {
  if (isAppOwner(uid)) return { ok: false, error: 'A foto do UID 1 não pode ser removida.' };
  if (String(uid) === String(byUid)) {
    return { ok: false, error: 'Você não remove a própria foto pelo painel; use o seu perfil.' };
  }
  const access = await resolveAdminPanelAccess(byUid);
  if (!access) return { ok: false, error: 'Seu acesso ao painel foi retirado. Esta ação não foi feita.' };
  if (access === 'limited' && Number(uid) >= 1 && Number(uid) <= 3) {
    return { ok: false, error: 'A staff não remove foto do UID 1, 2 ou 3.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    // Migração 025/051: remoção só pela função com sessão verificada da
    // staff. Fail-closed: sem a RPC, NÃO escreve direto na tabela — o
    // caminho antigo furava a sessão verificada.
    const rpc = await sb.rpc('admin_remove_user_photos', { p_target_uid: Number(uid) });
    if (rpc.error) {
      const msg = rpc.error.message ?? '';
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'Remover foto pelo painel não está ativo no servidor. Nada foi feito.' };
      }
      if (/sessão verificada|google/i.test(msg)) {
        return {
          ok: false,
          needsGoogle: true,
          error: friendlyPanelError(
            msg,
            'Falta a sessão verificada: entre com o Google para remover foto pelo painel.',
          ),
        };
      }
      return { ok: false, error: friendlyPanelError(msg, 'Não consegui remover a foto. Nada foi feito; tente de novo.') };
    }
    if (rpc.data !== true) return { ok: false, error: 'Usuário não encontrado na nuvem.' };
    // Confirma relendo: sucesso só com avatar/capa zerados e a lápide
    // marcada. Sem isto, o painel dizia "removida" e a foto continuava.
    const status = await getPhotoRemovalStatus(uid);
    if (!isPhotoRemovalActive(status)) {
      return {
        ok: false,
        error: 'A foto ainda aparece para os outros. Tente remover de novo.',
      };
    }
    return { ok: true, removedAt: status.removedAt };
  } catch {
    return { ok: false, error: 'Não consegui remover a foto (sem rede?). Confira a internet e tente de novo.' };
  }
}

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
  /** Bandeira da senha de 4 dígitos (migração 057) — nunca o hash. */
  has_password?: boolean | null;
  legacy_code?: string | null;
  banned_until?: string | null;
  ban_reason?: string | null;
  /** Atividade ao vivo da sala (migração 079) — aba Jogos da Festa. */
  live_activity?: string | null;
  live_activity_at?: string | null;
  created_at: string;
  cover_url?: string | null;
  /** Mensagem automática de boas-vindas do dono (migração 013). */
  welcome_message?: string | null;
  announcement?: string | null;
  /** Nº de cadeiras / só-convidados (063, via RPC de listagem). */
  seat_count?: number | null;
  stage_invite_only?: boolean | null;
  /** Contagem viva e dono já resolvidos pela RPC (063). */
  member_count?: number | null;
  owner_name?: string | null;
  can_enter?: boolean | null;
}

interface DbProfileRow {
  uid: number;
  email?: string | null;
  provider?: string | null;
  display_name: string;
  avatar_color?: string | null;
  avatar_url?: string | null;
  xp?: number | null;
  level?: number | null;
  gender?: string | null;
  language?: string | null;
  interests?: string[] | null;
  vibe?: string | null;
  created_at?: string | null;
  /** Fotos de capa do perfil (até 3) — migração 010. */
  cover_photos?: string[] | null;
  /** Assinatura do perfil — migração 010. */
  bio?: string | null;
  /** Tags do perfil — migração 010. */
  tags?: string[] | null;
  is_admin?: boolean | null;
  /** Moldura de avatar vestida — migração 015. */
  equipped_frame?: string | null;
  /** Balão de chat vestido — migração 015. */
  equipped_bubble?: string | null;
  /** TAG escolhida para exibir — migração 016. */
  display_tag?: string | null;
  pet_id?: string | null;
  /** País do cadastro (people_search, migração 066). */
  country?: string | null;
  /** Última vez com o app aberto (heartbeat) — migração 018. */
  last_seen_at?: string | null;
  /** Banimento/suspensão — migração 020. */
  banned_at?: string | null;
  banned_until?: string | null;
  ban_reason?: string | null;
  banned_by?: number | null;
  ban_protocol?: string | null;
  /** Remoção de foto pela staff — migração 020. */
  photo_removed_at?: string | null;
  photo_removed_by?: number | null;
  /** Painel de ADM retirado — migração 024. Nulo = painel ativo. */
  panel_revoked_at?: string | null;
  panel_revoked_by?: number | null;
  panel_revoked_reason?: string | null;
}

interface DbMessageRow {
  id: string;
  room_id: string;
  uid: number;
  display_name: string;
  body: string;
  audio_url?: string | null;
  audio_duration?: number | null;
  /** Balão de chat vestido de quem escreveu — migração 015. */
  bubble_id?: string | null;
  created_at: string;
}

/** Linha da tabela direct_messages (DMs na nuvem, migração 015). */
interface DbDmRow {
  id: string;
  from_uid: number;
  to_uid: number;
  text: string;
  audio_url?: string | null;
  audio_duration?: number | null;
  created_at: string;
  read_at?: string | null;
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
  return ROOM_THEMES.find((t) => t.topic === topic)?.color ?? '#8b5cf6';
}

function toRoomInfo(row: DbRoomRow, hostName: string, participants: number): RoomInfo {
  const topic = cleanText(row.theme, 30, 'Bate-papo');
  return {
    code: cleanText(row.code, 6).toUpperCase(),
    name: cleanText(row.title, 60, 'Sala'),
    topic,
    color: themeColor(topic),
    isPrivate: !row.is_public,
    hasPassword: row.has_password === true,
    seatCount: [4, 8, 12, 15].includes(row.seat_count ?? 0) ? (row.seat_count as number) : undefined,
    stageInviteOnly: typeof row.stage_invite_only === 'boolean' ? row.stage_invite_only : undefined,
    canEnter: typeof row.can_enter === 'boolean' ? row.can_enter : undefined,
    hostName: cleanText(hostName, 20, 'Host'),
    hostUid: String(row.owner_uid),
    createdAt: Date.parse(row.created_at) || Date.now(),
    participants: Math.min(10000, Math.max(0, Math.floor(participants) || 0)),
    language: langCode(row.language),
    vibe: ['Descontraída', 'Romântica', 'Festa', 'Calma'].includes(row.vibe) ? row.vibe : 'Descontraída',
    dbId: row.id,
    legacyCode: row.legacy_code ? cleanText(row.legacy_code, 6).toUpperCase() : undefined,
    roomBannedUntil: row.banned_until ?? null,
    roomBanReason: row.ban_reason ? cleanText(row.ban_reason, 160) : null,
    // Só os três valores conhecidos viajam; o frescor quem julga é
    // lib/festaGames.ts (sinal velho não vira "rolando").
    liveActivity:
      row.live_activity === 'ludo' || row.live_activity === 'cinema' || row.live_activity === 'pk'
        ? row.live_activity
        : null,
    liveActivityAt: row.live_activity_at ? Date.parse(row.live_activity_at) || undefined : undefined,
    coverUrl: safeRoomCoverUrl(row.cover_url),
    welcomeMessage: row.welcome_message ? cleanText(row.welcome_message, 200) : undefined,
    announcement: row.announcement ? cleanText(row.announcement, 100) : undefined,
  };
}

/**
 * Linha do chat da nuvem -> mensagem da tela (lote 3). UID fora do
 * padrão (0, negativo, inventado) descarta a linha; nome "Fallou
 * Oficial" de usuário comum vira "Usuário" — a identidade oficial
 * nunca nasce de uma linha comum da tabela messages. LIMITE FASE 2:
 * com RLS aberta, cliente modificado ainda INSERE linha com uid de
 * outra pessoa; fechar exige policy/RPC amarrando uid à sessão
 * verificada (auth.uid) e reservando o canal oficial ao servidor.
 * Aqui o cliente honesto pelo menos nunca exibe forja óbvia.
 */
export function toChatMessage(row: DbMessageRow): ChatMessage | null {
  if (!row || !isValidUid(String(row.uid))) return null;
  const name = safeDisplayName(row.display_name, String(row.uid), 20);
  const audioUrl = safeAudioUrl(row.audio_url);
  return {
    id: row.id,
    from: name,
    avatar: avatarInitial(name),
    color: AVATAR_COLORS[Math.abs(row.uid) % AVATAR_COLORS.length],
    text: cleanText(row.body, 200),
    audioUrl,
    audioDuration:
      audioUrl && row.audio_duration != null
        ? Math.min(120, Math.max(0, Math.round(Number(row.audio_duration) || 0)))
        : undefined,
    at: Date.parse(row.created_at) || Date.now(),
    uid: String(row.uid),
    bubble: row.bubble_id && findAccessory('bubble', row.bubble_id) ? row.bubble_id : undefined,
  };
}

/** Mensagem direta vinda da nuvem — mesmo formato de DmMessage (social.ts). */
export interface CloudDmMessage {
  id: string;
  fromUid: string;
  text: string;
  audioUrl?: string;
  audioDuration?: number;
  at: number;
  /** Quando a outra pessoa leu (read_at) — tick de lido honesto. */
  readAt?: number;
}

/** Linha de DM da nuvem → mensagem direta local (mesmo formato). */
export function toDmMessage(row: DbDmRow): CloudDmMessage | null {
  // from_uid 0 é o canal oficial; qualquer outro remetente/destinatário
  // precisa ser UID válido — linha forjada fora disso não vira DM.
  if (!row || !(String(row.from_uid) === OFFICIAL_UID || isValidUid(String(row.from_uid)))) return null;
  if (!isValidUid(String(row.to_uid))) return null;
  const audioUrl = safeAudioUrl(row.audio_url);
  return {
    id: row.id,
    fromUid: String(row.from_uid),
    text: cleanText(row.text, 500),
    audioUrl,
    audioDuration:
      audioUrl && row.audio_duration != null
        ? Math.min(120, Math.max(0, Math.round(Number(row.audio_duration) || 0)))
        : undefined,
    at: Date.parse(row.created_at) || Date.now(),
    readAt: row.read_at ? Date.parse(row.read_at) || undefined : undefined,
  };
}

/** Janela de presença numa sala: heartbeat é de 1 min com o app aberto;
 * 10 min tolera aba em segundo plano sem contar fantasma para sempre. */
export const ROOM_PRESENCE_FRESH_MS = 10 * 60 * 1000;

/** Presença recente de verdade: app aberto há pouco (last_seen_at) ou
 * entrada na sala há pouco (joined_at). Linha velha de room_members
 * (app fechado/caiu sem sair) NÃO conta como gente na sala. */
export function isFreshRoomPresence(
  joinedAt: string | null | undefined,
  lastSeenAt: number | null | undefined,
  now = Date.now(),
): boolean {
  // Timestamp do futuro não é presença fresca (item 83): só tolera
  // 1 min de diferença de relógio entre aparelho e servidor.
  const fresh = (at: number) =>
    Number.isFinite(at) && at - now <= 60_000 && now - at <= ROOM_PRESENCE_FRESH_MS;
  if (lastSeenAt && fresh(lastSeenAt)) return true;
  const joined = joinedAt ? Date.parse(joinedAt) : NaN;
  return fresh(joined);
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
    let members: { room_id: string; uid: number; joined_at?: string | null }[] = [];
    if (roomIds.length > 0) {
      const { data, error } = await sb
        .from('room_members')
        .select('room_id,uid,joined_at')
        .in('room_id', roomIds);
      if (error) logDbError('presença das salas não carregou', error);
      members = (data ?? []) as typeof members;
    }
    const profileUids = [...new Set([...ownerUids, ...members.map((m) => m.uid)])];
    const lastSeen = new Map<number, number>();
    if (profileUids.length > 0) {
      const { data, error } = await sb
        .from('profiles')
        .select('uid,display_name,last_seen_at')
        .in('uid', profileUids);
      if (error) logDbError('nomes/presença dos donos não carregaram', error);
      for (const p of (data ?? []) as DbProfileRow[]) {
        names.set(p.uid, p.display_name);
        const at = p.last_seen_at ? Date.parse(p.last_seen_at) : NaN;
        if (Number.isFinite(at)) lastSeen.set(p.uid, at);
      }
    }
    const now = Date.now();
    for (const m of members) {
      if (!isFreshRoomPresence(m.joined_at, lastSeen.get(m.uid), now)) continue;
      counts.set(m.room_id, (counts.get(m.room_id) ?? 0) + 1);
    }
  } catch {
    // segue sem nomes/contagens — o lobby continua funcionando
  }
  return { names, counts };
}

/* ---------------- salas ---------------- */

/**
 * Extras que as RPCs da 063 não devolvem (anúncio 076, atividade
 * ao vivo 079, código legado/banimento da sala 074): leitura
 * direta SÓ desses campos de sala pública — pós-064 a política de
 * rooms continua deixando ler sala pública. Privada, contagem e
 * senha nunca vêm daqui: são da RPC. Falha = sem extras, a lista
 * da RPC continua valendo.
 */
async function publicRoomExtras(ids: string[]): Promise<Map<string, DbRoomRow>> {
  const sb = getSupabase();
  const map = new Map<string, DbRoomRow>();
  if (!sb || ids.length === 0) return map;
  try {
    let res = await sb
      .from('rooms')
      .select('id,announcement,legacy_code,banned_until,ban_reason,live_activity,live_activity_at')
      .in('id', ids);
    if (res.error) {
      // Coluna de migração ainda não aplicada: tenta o básico.
      res = (await sb.from('rooms').select('id,announcement').in('id', ids)) as typeof res;
    }
    for (const row of (res.data ?? []) as DbRoomRow[]) map.set(row.id, row);
  } catch {
    // sem extras
  }
  return map;
}

function mergeRoomExtras(info: RoomInfo, extra: DbRoomRow | undefined): RoomInfo {
  if (!extra) return info;
  return {
    ...info,
    announcement: extra.announcement ? cleanText(extra.announcement, 100) : info.announcement,
    legacyCode: extra.legacy_code ? cleanText(extra.legacy_code, 6).toUpperCase() : info.legacyCode,
    roomBannedUntil: extra.banned_until ?? info.roomBannedUntil,
    roomBanReason: extra.ban_reason ? cleanText(extra.ban_reason, 160) : info.roomBanReason,
    liveActivity:
      extra.live_activity === 'ludo' || extra.live_activity === 'cinema' || extra.live_activity === 'pk'
        ? extra.live_activity
        : info.liveActivity,
    liveActivityAt: extra.live_activity_at
      ? Date.parse(extra.live_activity_at) || info.liveActivityAt
      : info.liveActivityAt,
  };
}

/** Linha de room_list_public/room_get_by_code -> RoomInfo. A
 * contagem (member_count, janela de 90 s do servidor) e o cadeado
 * (has_password) vêm prontos: pós-064, contar room_members direto
 * devolve zero para sala pública com senha (leitura fechada sem
 * passe) e enumeraria presença de sala que a pessoa não pode ler. */
function rpcRoomToInfo(row: DbRoomRow): RoomInfo {
  return toRoomInfo(row, row.owner_name ?? 'Host', row.member_count ?? 0);
}

/** Lista as salas públicas, mais recentes primeiro. Null = sem Supabase/falha. */
export async function listRooms(): Promise<RoomInfo[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // 063/064: listagem pela RPC (só pública, contagem e senha do
    // servidor). Fallback direto só pré-063/sessão não vinculada.
    const rpc = await callServerRpc<DbRoomRow[]>('room_list_public', { p_limit: 100 });
    if (rpc.status === 'ok') {
      const rows = Array.isArray(rpc.data) ? rpc.data : [];
      const extras = await publicRoomExtras(rows.map((r) => r.id));
      return rows.map((r) => mergeRoomExtras(rpcRoomToInfo(r), extras.get(r.id)));
    }
    if (rpc.status === 'refused') {
      logDbError('lista de salas recusada pelo servidor', rpc.error);
      return null;
    }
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
      toRoomInfo(r, names.get(r.owner_uid) ?? 'Host', counts.get(r.id) ?? 0),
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
    return toRoomInfo(row, names.get(row.owner_uid) ?? 'Host', counts.get(row.id) ?? 0);
  } catch {
    return null;
  }
}

export interface RoomOccupant {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  seat: number | null;
  isSpeaker: boolean;
}

/**
 * Quem está agora numa sala (presença fresca, mesma janela da
 * contagem da Festa): foto, nome e cadeira. Usado no Eu para o dono
 * ver quem está na sala dele. Null = sem Supabase/falha.
 */
export async function listRoomOccupants(roomId: string, limit = 24): Promise<RoomOccupant[] | null> {
  const sb = getSupabase();
  if (!sb || !roomId) return null;
  try {
    const { data, error } = await sb
      .from('room_members')
      .select('uid,display_name,is_speaker,seat,joined_at')
      .eq('room_id', roomId)
      .order('joined_at', { ascending: true })
      .limit(100);
    if (error || !data) return null;
    const members = data as { uid: number; display_name?: string | null; is_speaker?: boolean | null; seat?: number | null; joined_at?: string | null }[];
    if (members.length === 0) return [];
    const { data: profiles } = await sb
      .from('profiles')
      .select('uid,display_name,avatar_color,avatar_url,last_seen_at')
      .in('uid', members.map((m) => m.uid));
    const byUid = new Map<number, DbProfileRow>();
    for (const row of (profiles ?? []) as DbProfileRow[]) byUid.set(row.uid, row);
    const now = Date.now();
    return members
      .filter((m) => {
        const lastSeen = byUid.get(m.uid)?.last_seen_at;
        return isFreshRoomPresence(m.joined_at, lastSeen ? Date.parse(lastSeen) : null, now);
      })
      .slice(0, Math.max(1, Math.min(100, limit)))
      .map((m) => {
        const profile = byUid.get(m.uid);
        return {
          uid: String(m.uid),
          name: profile?.display_name || m.display_name || 'Usuário',
          color: profile?.avatar_color || '#8b5cf6',
          avatarUrl: profile?.avatar_url || undefined,
          seat: typeof m.seat === 'number' ? m.seat : null,
          isSpeaker: Boolean(m.is_speaker),
        };
      });
  } catch {
    return null;
  }
}

export type RoomByCodeResult =
  | { status: 'found'; room: RoomInfo }
  | { status: 'not-found' }
  | { status: 'unavailable' };

/**
 * Busca uma sala pelo código. 063/064: room_get_by_code é a
 * autoridade — pública devolve o mínimo com cadeado e contagem;
 * privada só para dono/convidado/membro (código sozinho não
 * confirma nem que a sala privada existe). Resposta vazia da RPC
 * é `not-found` definitivo: quem chama NÃO pode cair para
 * API/lista local, senão a sala privada alheia ressuscita pelo
 * fallback. Código antigo (legacy_code, 074) a própria RPC
 * resolve pós-074 e devolve o código atual — sem fallback.
 * Fallback direto só pré-063/sessão não vinculada (também
 * resolve legacy_code; pós-064 a leitura direta de privada
 * alheia já vem vazia pela RLS). `unavailable` = rede/recusa:
 * aí o chamador decide (o portão de entrada continua
 * fail-closed sem sala fresca).
 */
export async function getRoomByCodeDetailed(code: string): Promise<RoomByCodeResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'unavailable' };
  const wanted = code.trim().toUpperCase();
  try {
    const rpc = await callServerRpc<DbRoomRow[]>('room_get_by_code', { p_code: wanted });
    if (rpc.status === 'ok') {
      const row = Array.isArray(rpc.data) ? rpc.data[0] : undefined;
      if (!row) return { status: 'not-found' };
      const extras = await publicRoomExtras([row.id]);
      return { status: 'found', room: mergeRoomExtras(rpcRoomToInfo(row), extras.get(row.id)) };
    }
    if (rpc.status === 'refused') {
      logDbError('busca de sala por código recusada pelo servidor', rpc.error);
      return { status: 'unavailable' };
    }
    let { data, error } = await sb
      .from('rooms')
      .select('*')
      .eq('code', wanted)
      .maybeSingle();
    if (!data && !error) {
      // Transição 074: código antigo (letras) continua achando a sala.
      const legacy = await sb.from('rooms').select('*')
        .eq('legacy_code', wanted).maybeSingle();
      if (!legacy.error) data = legacy.data;
    }
    if (error) return { status: 'unavailable' };
    if (!data) return { status: 'not-found' };
    const row = data as DbRoomRow;
    const { names, counts } = await hostNamesAndCounts([row.id], [row.owner_uid]);
    return {
      status: 'found',
      room: toRoomInfo(row, names.get(row.owner_uid) ?? 'Host', counts.get(row.id) ?? 0),
    };
  } catch {
    return { status: 'unavailable' };
  }
}

/** Busca uma sala pelo código de 6 letras. */
export async function getRoomByCode(code: string): Promise<RoomInfo | null> {
  const result = await getRoomByCodeDetailed(code);
  return result.status === 'found' ? result.room : null;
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
    // ID da sala é permanente do usuário: recriar usa o mesmo código.
    try {
      const { data: prof, error: profError } = await sb.from('profiles').select('room_code').eq('uid', Number(profile.uid)).maybeSingle();
      if (profError && !columnMissing(profError)) {
        logDbError('ID permanente da sala não conferido', profError);
      } else if (prof?.room_code) {
        room = { ...room, code: String(prof.room_code) };
      } else if (!profError) {
        const { error: bindError } = await sb.from('profiles').update({ room_code: room.code }).eq('uid', Number(profile.uid));
        if (bindError && !columnMissing(bindError)) {
          logDbError('ID permanente da sala não vinculado', bindError);
        }
      }
    } catch (e) {
      logDbError('ID permanente da sala não conferido', e);
    }
    let data: DbRoomRow | null = null;
    let error: { message?: string; code?: string } | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const ins = await sb
      .from('rooms')
      .insert({
        owner_uid: Number(profile.uid),
        code: room.code,
        title: room.name,
        theme: room.topic,
        language: LANG_TO_LABEL[room.language ?? 'pt-BR'],
        vibe: room.vibe ?? 'Descontraída',
        is_public: !room.isPrivate,
        cover_url: safeRoomCoverUrl(room.coverUrl) ?? null,
      })
      .select('*')
      .single();
      data = (ins.data as DbRoomRow | null) ?? null;
      error = ins.error;
      if (data) break;
      // ID numérico colidiu com outra sala: sorteia outro e vincula.
      const msg = String(error?.message ?? '');
      if (!/duplicate|unique|23505/i.test(msg + String(error?.code ?? ''))) break;
      const { randomRoomCode } = await import('./types');
      room = { ...room, code: randomRoomCode() };
      await sb.from('profiles').update({ room_code: room.code })
        .eq('uid', Number(profile.uid));
    }
    if (error || !data) {
      // Corrida: outra aba criou a sala no meio do caminho.
      const retry = await getMyRoom(profile.uid);
      if (!retry) {
        // Antes este erro era engolido em silêncio e a sala ficava só no
        // aparelho (a "Pudim" 49HBYS do Gabriel nunca chegou ao banco).
        console.warn('[Fallou] createRoom: gravação no Supabase falhou:', error?.message ?? 'sem dados');
      }
      return retry ? { room: retry, existing: true } : null;
    }
    const row = data as DbRoomRow;
    return { room: toRoomInfo(row, profile.name, 0), existing: false };
  } catch {
    return null;
  }
}

/** Exclui a sala do dono (por código). */
export async function deleteRoomByCode(code: string, uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    // Resetar sala apaga só as configurações: o ID fica vinculado ao
    // usuário para sempre (1 sala por usuário, mesmo código) e a
    // privacidade é MANTIDA — sala privada não vira pública no reset.
    const { error } = await sb
      .from('rooms')
      .update({ title: 'Minha sala', theme: null, cover_url: null, welcome_message: null, announcement: null })
      .eq('code', code.trim().toUpperCase())
      .eq('owner_uid', Number(uid));
    return !error;
  } catch {
    return false;
  }
}


/* ---------------- senha da sala (4 dígitos, migração 057) ---------------- */

export type RoomPasswordResult =
  | { status: 'ok' }
  | { status: 'wrong' }
  | { status: 'locked'; retryAfterSeconds?: number }
  | { status: 'missing' }
  | { status: 'error'; message?: string };

/**
 * Dono define/troca (pin de 4 dígitos) ou remove (pin null) a senha da
 * própria sala. O hash mora só no servidor; sem a migração 057 devolve
 * 'missing' para a tela avisar honestamente em vez de fingir proteção.
 */
export async function setRoomPassword(
  code: string,
  pin: string | null,
): Promise<RoomPasswordResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { error } = await sb.rpc('room_password_set', {
      p_code: code.trim().toUpperCase(),
      p_pin: pin,
    });
    if (!error) return { status: 'ok' };
    if (rpcMissing(error)) return { status: 'missing' };
    return { status: 'error', message: error.message };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Confere a senha digitada no servidor (só sim/não volta). Tentativas
 * erradas são limitadas no banco; sem a 057, 'missing' e a entrada
 * continua barrada — nunca entra fingindo que conferiu.
 */
export async function verifyRoomPassword(
  code: string,
  pin: string,
): Promise<RoomPasswordResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('room_password_verify', {
      p_code: code.trim().toUpperCase(),
      p_pin: pin,
    });
    if (error) {
      if (rpcMissing(error)) return { status: 'missing' };
      return { status: 'error', message: error.message };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { ok?: boolean; locked_seconds?: number }
      | null;
    if (row?.ok) return { status: 'ok' };
    if ((row?.locked_seconds ?? 0) > 0) {
      return { status: 'locked', retryAfterSeconds: row?.locked_seconds };
    }
    return { status: 'wrong' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Atualiza título, tema, idioma, vibe, privacidade e capa da sala do dono.
 *
 * Causa do "não consegui salvar na nuvem" para sempre (teste do Gabriel
 * 2026-12-17): o UPDATE filtrava código+dono; se o código guardado no
 * aparelho divergia do código da sala na nuvem (sala antiga/reparo/ID
 * trocado no painel), gravava ZERO linhas e toda nova tentativa repetia
 * o mesmo erro genérico. Agora: a sala da nuvem do dono manda (1 sala
 * por usuário) — acha a linha pelo dono, grava nela, devolve o código
 * certo e confere a capa gravada. Sem linha nenhuma, cria a sala na
 * nuvem com os dados editados. Erro volta detalhado para a tela.
 */
export type UpdateRoomResult =
  | { ok: true; code: string }
  | { ok: false; error: string };

export async function updateRoomDetailed(
  room: RoomInfo,
  uid: string,
): Promise<UpdateRoomResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Supabase não configurado neste aparelho.' };
  const payload = {
    title: room.name.slice(0, 60),
    theme: room.topic,
    language: LANG_TO_LABEL[room.language ?? 'pt-BR'],
    vibe: room.vibe ?? 'Descontraída',
    is_public: !room.isPrivate,
    cover_url: safeRoomCoverUrl(room.coverUrl) ?? null,
    welcome_message: room.welcomeMessage?.trim() ? room.welcomeMessage.trim().slice(0, 200) : null,
    announcement: room.announcement?.trim() ? room.announcement.trim().slice(0, 100) : null,
  };
  const detail = (e: { message?: string; code?: string } | null | undefined) =>
    [e?.code, e?.message].filter(Boolean).join(' — ') || 'erro desconhecido do servidor';
  try {
    // A linha certa é a do dono na nuvem, não o código velho do aparelho.
    const mine = await getMyRoom(uid);
    const targetCode = (mine?.code ?? room.code).trim().toUpperCase();
    const run = async (body: Record<string, unknown>) =>
      sb.from('rooms').update(body)
        .eq('code', targetCode)
        .eq('owner_uid', Number(uid))
        .select('code, cover_url');
    let { data, error } = await run(payload);
    if (error && /welcome_message|announcement/i.test(error.message ?? '')) {
      // Colunas novas (013/076): sem elas, salva o resto sem falhar tudo.
      const { welcome_message: _omit, announcement: _omit2, ...legacy } = payload;
      ({ data, error } = await run(legacy));
    }
    if (error) return { ok: false, error: detail(error) };
    if (!data || data.length === 0) {
      // Nenhuma sala do dono na nuvem: cria agora com o que ele editou,
      // em vez de falhar para sempre numa sala só-local.
      const ins = await sb.from('rooms').insert({
        owner_uid: Number(uid),
        code: targetCode,
        title: payload.title,
        theme: payload.theme,
        language: payload.language,
        vibe: payload.vibe,
        is_public: payload.is_public,
        cover_url: payload.cover_url,
        welcome_message: payload.welcome_message,
        announcement: payload.announcement,
      }).select('code, cover_url');
      if (ins.error || !ins.data?.length) {
        return { ok: false, error: `sala não encontrada na nuvem e não consegui criá-la: ${detail(ins.error)}` };
      }
      data = ins.data;
    }
    const row = data[0] as { code: string; cover_url: string | null };
    const expected = payload.cover_url;
    const saved = safeRoomCoverUrl(row.cover_url) ?? null;
    if (saved !== expected) {
      return { ok: false, error: `o servidor gravou outra capa (${saved ?? 'nenhuma'}) em vez da escolhida (${expected ?? 'nenhuma'})` };
    }
    return { ok: true, code: String(row.code).toUpperCase() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'falha de rede ao salvar na nuvem' };
  }
}

export async function updateRoom(room: RoomInfo, uid: string): Promise<boolean> {
  return (await updateRoomDetailed(room, uid)).ok;
}

/**
 * Reporta a atividade ao vivo da sala (Ludo/Cinema/PK rolando) para a
 * aba Jogos da Festa — migração 079. Só dono/admin da sala (ou UID 1)
 * reporta, conferido no servidor; null limpa o próprio sinal. Sem a
 * 079 aplicada, devolve false em silêncio e nenhuma sala entra na
 * aba Jogos (tema não substitui o sinal — lib/festaGames.ts).
 */
export async function setRoomLiveActivity(
  code: string,
  activity: 'ludo' | 'cinema' | 'pk' | null,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.rpc('room_live_activity_set', {
      p_code: code.trim().toUpperCase(),
      p_activity: activity,
    });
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
    // 063/064: totais só de sala pública sem senha, pela RPC —
    // pós-064 o select direto em gifts_log só enxerga sala que a
    // pessoa pode ler e o filtro Riqueza subcontaria o resto.
    const rpc = await callServerRpc<{ room_id: string; total: number; gift_count: number }[]>(
      'room_gift_totals_public',
      {},
    );
    if (rpc.status === 'ok') {
      const map = new Map<string, { total: number; count: number }>();
      for (const row of Array.isArray(rpc.data) ? rpc.data : []) {
        map.set(row.room_id, {
          total: Number(row.total) || 0,
          count: Number(row.gift_count) || 0,
        });
      }
      return map;
    }
    if (rpc.status === 'refused') return null;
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
    const { data: members, error: membersError } = await sb
      .from('room_members')
      .select('uid,display_name')
      .eq('room_id', roomId)
      .in('uid', uids);
    if (membersError) logDbError('nomes dos apoiadores não carregaram', membersError);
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

/**
 * Corrida sair/reentrar rápido: a exclusão de presença da sessão
 * anterior é assíncrona e podia pousar depois do upsert da sessão
 * nova, apagando a presença nova. Cada entrada marca o instante;
 * a saída atrasada só apaga se ninguém reentrou depois dela.
 */
const roomPresenceJoins = new Map<string, number>();

/** Código da sala por id (as RPCs do lote 6 são por código). Cache da
 * sessão: código de sala não muda no uso comum; troca pelo painel
 * resolve no próximo abrir do app. */
const roomCodeById = new Map<string, string>();

async function resolveRoomCode(
  sb: NonNullable<ReturnType<typeof getSupabase>>,
  roomId: string,
): Promise<string | null> {
  const cached = roomCodeById.get(roomId);
  if (cached) return cached;
  try {
    const { data, error } = await sb
      .from('rooms')
      .select('code')
      .eq('id', roomId)
      .maybeSingle();
    const code = (data as { code?: string } | null)?.code;
    if (error || !code) return null;
    roomCodeById.set(roomId, code);
    return code;
  } catch {
    return null;
  }
}

export async function joinRoom(
  roomId: string,
  uid: string,
  displayName: string,
  isSpeaker: boolean,
): Promise<void> {
  roomPresenceJoins.set(`${roomId}:${uid}`, Date.now());
  const sb = getSupabase();
  if (!sb) return;
  try {
    // Lote 6 (063): presença entra por room_join, que confere ban,
    // lista negra, bloqueio do dono, convite e passe de senha no
    // servidor. Sem a RPC (servidor de hoje) ou com conta antiga sem
    // sessão vinculada (transição 063→064), cai no upsert atual.
    // Recusa de regra NÃO cai: presença direta furaria a lista negra.
    if (!isRpcKnownMissing('room_join')) {
      const code = await resolveRoomCode(sb, roomId);
      if (code) {
        const rpc = await sb.rpc('room_join', { p_code: code });
        if (!rpc.error) {
          markRpcPresent('room_join');
          return;
        }
        if (rpcMissing(rpc.error)) {
          markRpcMissing('room_join');
        } else if (!isUnverifiedSessionError(rpc.error)) {
          markRpcPresent('room_join');
          logDbError('entrada na sala recusada pelo servidor', rpc.error);
          return;
        }
      }
    }
    // Entrada sempre como ouvinte: o assento começa vazio (limpa assento
    // velho de sessão anterior — sem isso, o usuário reentrava "no palco"
    // sem microfone e o pedido de subida era ignorado em silêncio).
    const { error } = await sb.from('room_members').upsert(
      { room_id: roomId, uid: Number(uid), display_name: displayName, is_speaker: isSpeaker, seat: null, joined_at: new Date().toISOString() },
      { onConflict: 'room_id,uid' },
    );
    // Presença é secundária (a sala continua), mas a falha fica registrada.
    if (error) logDbError('presença na sala não registrada', error);
  } catch (e) {
    logDbError('presença na sala não registrada', e);
  }
}

export async function leaveRoom(roomId: string, uid: string): Promise<void> {
  const leftAt = Date.now();
  // Respiro curto: se a pessoa reentrou na mesma sala logo em seguida,
  // a presença nova manda e esta exclusão velha é descartada.
  await new Promise((r) => setTimeout(r, 800));
  if ((roomPresenceJoins.get(`${roomId}:${uid}`) ?? 0) > leftAt) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    // 063: sair pela RPC (pós-064 delete direto está revogado).
    const code = await resolveRoomCode(sb, roomId);
    if (code) {
      const rpc = await callServerRpc('room_leave', { p_code: code });
      if (rpc.status === 'ok') return;
      if (rpc.status === 'refused') {
        logDbError('saída da sala recusada pelo servidor', rpc.error);
        return;
      }
    }
    const { error } = await sb.from('room_members').delete().eq('room_id', roomId).eq('uid', Number(uid));
    if (error) logDbError('saída da sala não registrada', error);
  } catch (e) {
    logDbError('saída da sala não registrada', e);
  }
}

/**
 * Presença viva na sala (063): renova last_seen_at a cada ~15 s
 * enquanto a pessoa está dentro. Sem isto, pós-063 a contagem do
 * lobby (janela de 90 s) zera com a sala cheia e o
 * room_seat_take de outra pessoa trata quem está sentado há mais
 * de 90 s como presença velha e libera a cadeira dele — derrubar
 * cadeira por falta de heartbeat. Pré-063 é no-op (a contagem
 * antiga usa joined_at + last_seen do perfil).
 */
export async function heartbeatRoom(roomId: string): Promise<void> {
  const sb = getSupabase();
  if (!sb || !roomId) return;
  try {
    const code = await resolveRoomCode(sb, roomId);
    if (!code) return;
    await callServerRpc('room_heartbeat', { p_code: code });
  } catch {
    // presença é secundária; a próxima batida tenta de novo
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
    // Pós-063 is_speaker é mantido por room_seat_take/leave; aqui
    // só renova a presença. Update direto só no legado pré-063.
    const code = await resolveRoomCode(sb, roomId);
    if (code) {
      const rpc = await callServerRpc('room_heartbeat', { p_code: code });
      if (rpc.status === 'ok' || rpc.status === 'refused') return;
    }
    const { error } = await sb
      .from('room_members')
      .update({ is_speaker: isSpeaker })
      .eq('room_id', roomId)
      .eq('uid', Number(uid));
    if (error) logDbError('estado de palco na presença não atualizado', error);
  } catch (e) {
    logDbError('estado de palco na presença não atualizado', e);
  }
}

/* ---------------- moderação persistida da sala (063) ----------------
 * Tranca de cadeira, nº de cadeiras e só-convidados moram no
 * servidor para o room_seat_take conferir de verdade — o estado
 * do fio/local continua mandando na tela na hora (sem aguardar) e
 * estas chamadas são o espelho. Retorno false = servidor novo
 * recusou (ex.: admin de fio ainda não persistido em
 * room_admins); true = gravou ou servidor antigo (legado). */

export async function roomSeatLockSet(
  code: string,
  seat: number,
  locked: boolean,
): Promise<boolean> {
  const rpc = await callServerRpc('room_seat_lock_set', {
    p_code: code.trim().toUpperCase(),
    p_seat: seat,
    p_locked: locked,
  });
  if (rpc.status === 'refused') {
    logDbError('tranca de cadeira recusada pelo servidor', rpc.error);
    return false;
  }
  return true;
}

export async function roomSettingsSet(
  code: string,
  settings: { seatCount?: number; stageInviteOnly?: boolean; isPublic?: boolean },
): Promise<boolean> {
  const rpc = await callServerRpc('room_settings_set', {
    p_code: code.trim().toUpperCase(),
    p_seat_count: settings.seatCount ?? null,
    p_stage_invite_only: settings.stageInviteOnly ?? null,
    p_is_public: settings.isPublic ?? null,
  });
  if (rpc.status === 'refused') {
    logDbError('configuração da sala recusada pelo servidor', rpc.error);
    return false;
  }
  return true;
}

/**
 * Moderação persistida da sala (063): admin nomeado, silenciado e
 * lista negra moram no servidor e voltam em qualquer aparelho —
 * antes viviam só no fio/localStorage de quem agiu (admin sumia ao
 * dono reentrar, banido voltava por outro aparelho sem o dono
 * presente, mute não segurava o token de voz).
 *
 * Contrato com a tela: a ação vale na hora pelo fio/local (sem
 * aguardar rede) e a RPC é o espelho persistido em segundo plano.
 * - 'server': gravou no servidor (063 aplicada e sessão vinculada);
 * - 'legacy': pré-063 ou sessão ainda não vinculada — vale o
 *   caminho de hoje (fio + localStorage), sem erro para a pessoa;
 * - 'refused': servidor novo recusou a regra (alvo protegido, sem
 *   poder, admin ainda não persistido...) — a tela avisa que não
 *   persistiu, nunca finge que salvou.
 *
 * SEMÂNTICA DO SILENCIAR (decisão, igual na 063): silenciar é SÓ o
 * microfone. A pessoa fica na cadeira, continua no chat e pode
 * sentar de novo; o token de voz trava a publicação de quem está
 * mutado. Descer/expulsar/banir são ações separadas — room_mute_set
 * não desce ninguém. Mute da tela é "até desmutar" (p_minutes 0 =
 * muted_until null no servidor), igual à lista local de hoje.
 * Lista negra da tela tem prazo (Banir 24h): p_hours leva o mesmo
 * prazo ao servidor, senão o banimento viraria permanente e
 * invisível depois que a lista local expirasse.
 */
export type RoomModerationPersistResult = 'server' | 'legacy' | 'refused';

async function roomModerationRpc(
  name: string,
  args: Record<string, unknown>,
  context: string,
): Promise<RoomModerationPersistResult> {
  const rpc = await callServerRpc(name, args);
  if (rpc.status === 'ok') return 'server';
  if (rpc.status === 'refused') {
    logDbError(context, rpc.error);
    return 'refused';
  }
  // missing (pré-063) / unverified (transição): fallback do fio.
  return 'legacy';
}

/** Dono (ou UID 1) nomeia/remove admin da sala no servidor. */
export async function roomAdminSet(
  code: string,
  targetUid: string,
  admin: boolean,
): Promise<RoomModerationPersistResult> {
  // UID 1 nunca entra na lista de admins nomeados: já pode tudo e
  // a linha só ocuparia vaga do teto de 10. O servidor também barra.
  if (isAppOwner(targetUid)) return 'refused';
  return roomModerationRpc('room_admin_set', {
    p_code: code.trim().toUpperCase(),
    p_target_uid: Number(targetUid),
    p_admin: admin,
  }, 'admin da sala recusado pelo servidor');
}

/** Silencia (só o mic, até desmutar) ou desmuta no servidor. */
export async function roomMuteSet(
  code: string,
  targetUid: string,
  muted: boolean,
): Promise<RoomModerationPersistResult> {
  // UID 1 imune: ninguém silencia o dono do app, em camada nenhuma.
  if (isAppOwner(targetUid)) return 'refused';
  return roomModerationRpc('room_mute_set', {
    p_code: code.trim().toUpperCase(),
    p_target_uid: Number(targetUid),
    // 0 = até desmutar; null = desmutar (contrato da 063).
    p_minutes: muted ? 0 : null,
  }, 'silêncio da sala recusado pelo servidor');
}

/** Bane (com o prazo da tela) ou desbane no servidor. */
export async function roomBlacklistSet(
  code: string,
  targetUid: string,
  banned: boolean,
  hours?: number,
): Promise<RoomModerationPersistResult> {
  // UID 1 imune: nunca entra na lista negra de sala nenhuma.
  if (isAppOwner(targetUid)) return 'refused';
  return roomModerationRpc('room_blacklist_set', {
    p_code: code.trim().toUpperCase(),
    p_target_uid: Number(targetUid),
    p_banned: banned,
    // Sem prazo informado = até desbanir; a tela manda as horas.
    p_hours: banned ? (hours && hours > 0 ? Math.round(hours) : 0) : null,
  }, 'lista negra da sala recusada pelo servidor');
}

export interface ServerRoomModeration {
  adminUids: string[];
  mutedUids: string[];
  blacklist: { uid: string; name: string; until: number }[];
}

/** Teto do fio para banimento sem prazo (wireGuard): a entrada
 * local de banimento permanente renova a cada sincronização. */
const BLACKLIST_NO_EXPIRY_MS = 31 * 86_400_000;

/**
 * Moderação persistida da sala, para sincronizar ao entrar (e a
 * cada mudança do Realtime). Leitura direta das tabelas da 063
 * com a RLS da 064 (admin/mute: quem lê a sala; lista negra: dono/
 * admin e o próprio banido). Pré-063 a tabela não existe e volta
 * null (vale fio/local); entre 063 e 064 a RLS sem política
 * devolve lista vazia — por isso quem chama MESCLA (união) com o
 * estado do fio/local e nunca substitui: vazio daqui não apaga
 * admin/mute/banimento conhecido. UID 1 nunca vem nas listas.
 */
export async function fetchRoomModeration(
  roomId: string,
): Promise<ServerRoomModeration | null> {
  const sb = getSupabase();
  if (!sb || !roomId) return null;
  try {
    const [admins, mutes, blacklist] = await Promise.all([
      sb.from('room_admins').select('uid').eq('room_id', roomId),
      sb.from('room_mutes').select('uid,muted_until').eq('room_id', roomId),
      sb.from('room_blacklist').select('uid,banned_until').eq('room_id', roomId),
    ]);
    if (admins.error && mutes.error && blacklist.error) return null;
    const now = Date.now();
    const cleanUids = (rows: unknown): string[] =>
      (Array.isArray(rows) ? rows : [])
        .map((r) => String((r as { uid?: unknown })?.uid ?? ''))
        .filter((u) => isValidUid(u) && !isAppOwner(u))
        .slice(0, 100);
    const mutedUids = (Array.isArray(mutes.data) ? mutes.data : [])
      .filter((r) => {
        const until = (r as { muted_until?: unknown })?.muted_until;
        return until === null || until === undefined ||
          (typeof until === 'string' && Date.parse(until) > now);
      })
      .map((r) => String((r as { uid?: unknown })?.uid ?? ''))
      .filter((u) => isValidUid(u) && !isAppOwner(u))
      .slice(0, 100);
    const bannedRows = (Array.isArray(blacklist.data) ? blacklist.data : [])
      .map((r) => {
        const row = r as { uid?: unknown; banned_until?: unknown };
        const until = typeof row.banned_until === 'string'
          ? Date.parse(row.banned_until)
          : NaN;
        return {
          uid: String(row.uid ?? ''),
          until: Number.isFinite(until) ? until : now + BLACKLIST_NO_EXPIRY_MS,
        };
      })
      .filter((b) => isValidUid(b.uid) && !isAppOwner(b.uid) && b.until > now)
      .slice(0, 100);
    // Nome para a lista negra da tela (o servidor guarda só o UID).
    const names = new Map<string, string>();
    if (bannedRows.length > 0) {
      const { data: profiles } = await sb
        .from('profiles')
        .select('uid,display_name')
        .in('uid', bannedRows.map((b) => Number(b.uid)));
      for (const row of (profiles ?? []) as DbProfileRow[]) {
        names.set(String(row.uid), safeDisplayName(row.display_name, String(row.uid), 20));
      }
    }
    return {
      adminUids: cleanUids(admins.data),
      mutedUids,
      blacklist: bannedRows.map((b) => ({
        uid: b.uid,
        name: names.get(b.uid) ?? `UID ${b.uid}`,
        until: b.until,
      })),
    };
  } catch {
    return null;
  }
}

/**
 * Mudança de moderação persistida chega sem refresh (063 põe as
 * tabelas na publication do Realtime; a RLS da 064 decide quem
 * recebe cada linha). O callback só avisa "mudou": quem chama
 * relê com fetchRoomModeration e mescla — evento cru nunca vira
 * estado direto (payload de DELETE vem sem a linha antiga).
 * Pré-063 o canal simplesmente nunca dispara. Devolve o cancelador.
 */
export function subscribeRoomModeration(
  roomId: string,
  onChange: () => void,
): () => void {
  const sb = getSupabase();
  if (!sb || !roomId) return () => {};
  const channel = sb.channel(uniqueChannelTopic(`fallou-moderacao-${roomId}`));
  for (const table of ['room_admins', 'room_mutes', 'room_blacklist']) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter: `room_id=eq.${roomId}` },
      () => onChange(),
    );
  }
  channel.subscribe();
  return () => { void sb.removeChannel(channel); };
}

/* ---------------- chat da sala ---------------- */

export async function listMessages(roomId: string, limit = 100): Promise<ChatMessage[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 100;
  try {
    // Recentes primeiro no banco (desc + limite) e revertido para a
    // ordem de leitura: antes asc+limite trazia as 100 MAIS ANTIGAS e
    // o chat novo nunca aparecia em sala movimentada (item 69).
    const { data, error } = await sb
      .from('messages')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (error || !data) return null;
    return (data as DbMessageRow[])
      .map(toChatMessage)
      .filter((m): m is ChatMessage => m !== null)
      .reverse();
  } catch {
    return null;
  }
}

/**
 * Apaga as mensagens da sala mais antigas que `minutes` (padrão 15).
 * O chat da sala é limpo sozinho para não sobrecarregar o servidor —
 * quem está na sala roda a limpeza de tempos em tempos (best-effort).
 */
export async function deleteOldRoomMessages(roomId: string, minutes = 15): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const cutoff = new Date(Date.now() - minutes * 60 * 1000).toISOString();
    const { error } = await sb.from('messages').delete().eq('room_id', roomId).lt('created_at', cutoff);
    if (error) logDbError('limpeza do chat da sala falhou', error);
  } catch (e) {
    logDbError('limpeza do chat da sala falhou', e);
  }
}

/** Envia a mensagem e devolve a linha salva (para exibir sem esperar o Realtime).
 * `opts.bubble`: balão de chat vestido de quem escreveu (migração 015) —
 * sem a coluna no banco, a inserção cai sem ela (best-effort). */
export async function sendMessage(
  roomId: string,
  uid: string,
  displayName: string,
  body: string,
  audio?: { url: string; duration: number },
  opts?: { bubble?: string },
): Promise<ChatMessage | null> {
  const sb = getSupabase();
  if (!sb || !isValidUid(uid)) return null;
  const safeName = safeDisplayName(displayName, uid, 20);
  const safeBody = cleanText(body, 200);
  if (!safeBody && !audio) return null;
  try {
    // Lote 6 (063): chat entra por room_chat_send — presença na sala,
    // mute persistido, passe de senha e teto de 30/min conferidos no
    // servidor; a RPC devolve o id da linha salva. Sem a RPC
    // (servidor de hoje) ou conta antiga sem sessão vinculada
    // (transição 063→064), cai no insert atual. Recusa de regra
    // (silenciado/banido/sem passe) NÃO cai: insert direto furaria o
    // mute. Null aqui = mensagem não enviada; quem chama avisa.
    if (!isRpcKnownMissing('room_chat_send')) {
      const code = await resolveRoomCode(sb, roomId);
      if (code) {
        const audioUrl = safeAudioUrl(audio?.url) ?? null;
        const rpc = await sb.rpc('room_chat_send', {
          p_code: code,
          p_body: safeBody,
          p_audio_url: audioUrl,
          p_audio_duration:
            audio && audioUrl
              ? Math.min(120, Math.max(0, Math.round(audio.duration) || 0))
              : null,
          p_bubble_id: opts?.bubble ?? null,
        });
        if (!rpc.error && typeof rpc.data === 'string' && rpc.data) {
          markRpcPresent('room_chat_send');
          return {
            id: rpc.data,
            from: safeName,
            avatar: avatarInitial(safeName),
            color: AVATAR_COLORS[Math.abs(Number(uid)) % AVATAR_COLORS.length],
            text: safeBody,
            audioUrl: audioUrl ?? undefined,
            audioDuration:
              audio && audioUrl
                ? Math.min(120, Math.max(0, Math.round(audio.duration) || 0))
                : undefined,
            at: Date.now(),
            uid,
            bubble:
              opts?.bubble && findAccessory('bubble', opts.bubble)
                ? opts.bubble
                : undefined,
          };
        }
        if (rpc.error && rpcMissing(rpc.error)) {
          markRpcMissing('room_chat_send');
        } else if (rpc.error && !isUnverifiedSessionError(rpc.error)) {
          markRpcPresent('room_chat_send');
          logDbError('mensagem recusada pelo servidor', rpc.error);
          return null;
        }
      }
    }
    const insertOnce = async (withBubble: boolean) => {
      const { data, error } = await sb
        .from('messages')
        .insert({
          room_id: roomId,
          uid: Number(uid),
          display_name: safeName,
          body: safeBody,
          audio_url: safeAudioUrl(audio?.url) ?? null,
          audio_duration: audio && safeAudioUrl(audio.url) ? Math.min(120, Math.max(0, Math.round(audio.duration) || 0)) : null,
          ...(withBubble && opts?.bubble ? { bubble_id: opts.bubble } : {}),
        })
        .select('*')
        .single();
      return { data, error };
    };
    let { data, error } = await insertOnce(true);
    if ((error || !data) && opts?.bubble && /bubble_id/i.test(error?.message ?? '')) {
      // A coluna bubble_id só existe depois da migração 015: sem ela,
      // salva a mensagem sem o balão em vez de perder o chat inteiro.
      ({ data, error } = await insertOnce(false));
    }
    if (error || !data) return null;
    return toChatMessage(data as DbMessageRow);
  } catch {
    return null;
  }
}

/* ---------------- mensagens diretas (DMs na nuvem, migração 015) ---------------- */

/**
 * Envia uma DM para a nuvem e devolve a linha salva. Sem Supabase ou sem
 * a tabela, devolve null — o app segue com a DM local (social.ts).
 */
export async function sendDirectMessage(
  fromUid: string,
  toUid: string,
  text: string,
  audio?: { url: string; duration: number },
  opts?: { official?: boolean; actorUid?: string },
): Promise<CloudDmMessage | null> {
  const sb = getSupabase();
  if (!sb) return null;
  // Canal oficial (from_uid 0) não sai só pela flag do chamador
  // (item 65): o ator precisa ser a sessão aberta neste aparelho e
  // ter painel completo ativo (UID 1–3, sem revogação). DM comum
  // nunca sai como Fallou Oficial por esta porta. Cliente modificado
  // ignora isto — a trava de verdade é RLS/RPC (Fase 2). Quem pode
  // transmitir (só UID 1 x UID 1–3) é decisão separada (A2).
  if (fromUid === OFFICIAL_UID) {
    if (!opts?.official) return null;
    const actor = resolveActorUid(opts.actorUid);
    if (!actor) return null;
    // Broadcast manda para todo mundo em sequência: conferir o painel
    // a cada destinatário viraria centenas de consultas. Cache de
    // 30 s por ator (revogação vale na próxima janela; a RPC/RLS do
    // servidor continua sendo a trava de verdade).
    const now = Date.now();
    if (
      officialActorCache.uid !== actor ||
      now - officialActorCache.at > 30_000
    ) {
      officialActorCache = {
        uid: actor,
        at: now,
        ok: (await resolveAdminPanelAccess(actor)) === 'full',
      };
    }
    if (!officialActorCache.ok) return null;
  }
  if (fromUid !== OFFICIAL_UID && !isValidUid(fromUid)) return null;
  if (!isValidUid(toUid)) return null;
  if (!cleanText(text, 500) && !audio) return null;
  try {
    const { data, error } = await sb
      .from('direct_messages')
      .insert({
        from_uid: Number(fromUid),
        to_uid: Number(toUid),
        text: cleanText(text, 500),
        audio_url: safeAudioUrl(audio?.url) ?? null,
        audio_duration: audio && safeAudioUrl(audio.url) ? Math.min(120, Math.max(0, Math.round(audio.duration) || 0)) : null,
      })
      .select('*')
      .single();
    if (error || !data) return null;
    return toDmMessage(data as DbDmRow);
  } catch {
    return null;
  }
}

/** Histórico da conversa entre dois usuários (ordem cronológica). */
export async function listDirectMessages(
  uidA: string,
  uidB: string,
  limit = 200,
): Promise<CloudDmMessage[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const a = Number(uidA);
    const b = Number(uidB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const { data, error } = await sb
      .from('direct_messages')
      .select('id,from_uid,to_uid,text,audio_url,audio_duration,created_at,read_at')
      .or(`and(from_uid.eq.${a},to_uid.eq.${b}),and(from_uid.eq.${b},to_uid.eq.${a})`)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error || !data) return null;
    return (data as DbDmRow[])
      .map(toDmMessage)
      .filter((m): m is CloudDmMessage => m !== null)
      .reverse();
  } catch {
    return null;
  }
}

/** Última DM da conversa (para a lista de conversas). */
export async function getLastDirectMessage(uidA: string, uidB: string): Promise<CloudDmMessage | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const a = Number(uidA);
    const b = Number(uidB);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const { data, error } = await sb
      .from('direct_messages')
      .select('id,from_uid,to_uid,text,audio_url,audio_duration,created_at,read_at')
      .or(`and(from_uid.eq.${a},to_uid.eq.${b}),and(from_uid.eq.${b},to_uid.eq.${a})`)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error || !data || data.length === 0) return null;
    return toDmMessage(data[0] as DbDmRow);
  } catch {
    return null;
  }
}

/** Assina as DMs que chegam para mim (ao vivo, no aparelho do destinatário). */
export function subscribeDirectMessages(
  myUid: string,
  onInsert: (msg: CloudDmMessage) => void,
  onSubscribed?: (ok: boolean) => void,
): () => void {
  const sb = getSupabase();
  if (!sb) {
    onSubscribed?.(false);
    return () => undefined;
  }
  try {
    // Tópico único por assinatura: a global do App e a da conversa
    // aberta assinam ao mesmo tempo — com o mesmo nome, o supabase-js
    // devolve o canal já inscrito e o .on() lança erro (tela preta).
    const channel = sb
      .channel(uniqueChannelTopic(`fallou-dm-${myUid}`))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'direct_messages', filter: `to_uid=eq.${Number(myUid)}` },
        (payload) => {
          const msg = toDmMessage(payload.new as DbDmRow);
          if (msg) onInsert(msg);
        },
      )
      // Tick de lido ao vivo (S4): UPDATE de read_at nas MINHAS mensagens
      // anuncia para social.ts aplicar sem reabrir a conversa.
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'direct_messages', filter: `from_uid=eq.${Number(myUid)}` },
        (payload) => {
          const msg = toDmMessage(payload.new as DbDmRow);
          if (msg?.readAt && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('fallou:dm-read', {
              detail: { otherUid: String((payload.new as DbDmRow).to_uid), id: msg.id, readAt: msg.readAt },
            }));
          }
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onSubscribed?.(true);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
      });
    return () => {
      void sb.removeChannel(channel);
    };
  } catch {
    // Realtime nunca pode derrubar a tela: sem assinatura, a conversa
    // continua com o histórico local + nuvem ao abrir.
    onSubscribed?.(false);
    return () => undefined;
  }
}

/** Marca como lidas as DMs que um usuário me enviou. */
export async function markDirectMessagesRead(fromUid: string, toUid: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb
      .from('direct_messages')
      .update({ read_at: new Date().toISOString() })
      .eq('from_uid', Number(fromUid))
      .eq('to_uid', Number(toUid))
      .is('read_at', null);
    if (error) logDbError('DMs não marcadas como lidas', error);
  } catch (e) {
    logDbError('DMs não marcadas como lidas', e);
  }
}

/** RPC de apagar DM ainda não aplicada (075 pendente): só então o
 * cliente usa o delete direto antigo, sempre excluindo o Oficial. */
function dmDeleteRpcMissing(error: { code?: string; message?: string } | null): boolean {
  const msg = (error?.message ?? '').toLowerCase();
  return error?.code === 'PGRST202' || error?.code === '42883'
    || (msg.includes('could not find the function')
      && (msg.includes('delete_dm_conversation') || msg.includes('delete_my_dm_conversations')));
}

/**
 * Apaga TODAS as DMs de um usuário na nuvem (enviadas e recebidas).
 * O canal Fallou Oficial (from_uid 0) NUNCA entra: usuário não apaga
 * o Oficial; só o UID 1 limpa com /clear (admin_clear_official).
 * Servidor (075): RPC verifica a sessão e apaga só as minhas DMs
 * não oficiais. Sem a 075, delete direto com a mesma exclusão.
 */
export async function deleteAllDirectMessagesOnCloud(myUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  if (!isValidUid(myUid) || resolveActorUid(myUid) !== myUid) return false;
  const uid = Number(myUid);
  try {
    const { error } = await sb.rpc('delete_my_dm_conversations');
    if (!error) return true;
    if (!dmDeleteRpcMissing(error)) {
      logDbError('exclusão de todas as DMs recusada', error);
      return false;
    }
    const { error: directError } = await sb
      .from('direct_messages')
      .delete()
      .or(`and(from_uid.eq.${uid},to_uid.neq.0),and(to_uid.eq.${uid},from_uid.neq.0)`);
    if (directError) {
      logDbError('exclusão de todas as DMs recusada', directError);
      return false;
    }
    // 0 linhas apagadas por RLS não é sucesso: confere se restou algo.
    const { data: left, error: checkError } = await sb
      .from('direct_messages').select('id')
      .or(`and(from_uid.eq.${uid},to_uid.neq.0),and(to_uid.eq.${uid},from_uid.neq.0)`)
      .limit(1);
    if (checkError || (left && left.length > 0)) return false;
    return true;
  } catch (e) {
    logDbError('exclusão de todas as DMs recusada', e);
    return false;
  }
}

/**
 * Apaga SÓ a conversa direta com um contato na nuvem (os dois
 * sentidos). Oficial (UID 0) e a própria conta são recusados aqui,
 * no social e no servidor (075) — nenhuma camada apaga o Oficial
 * por este caminho.
 */
export async function deleteDirectMessagesOnCloud(myUid: string, otherUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  if (!isValidUid(myUid) || !isValidUid(otherUid)) return false;
  const me = Number(myUid);
  const other = Number(otherUid);
  if (other === 0 || other === me) return false;
  if (resolveActorUid(myUid) !== myUid) return false;
  try {
    const { error } = await sb.rpc('delete_dm_conversation', { p_other_uid: other });
    if (!error) return true;
    if (!dmDeleteRpcMissing(error)) {
      logDbError('exclusão da conversa recusada', error);
      return false;
    }
    const { error: directError } = await sb
      .from('direct_messages')
      .delete()
      .or(`and(from_uid.eq.${me},to_uid.eq.${other}),and(from_uid.eq.${other},to_uid.eq.${me})`);
    if (directError) {
      logDbError('exclusão da conversa recusada', directError);
      return false;
    }
    const { data: left, error: checkError } = await sb
      .from('direct_messages').select('id')
      .or(`and(from_uid.eq.${me},to_uid.eq.${other}),and(from_uid.eq.${other},to_uid.eq.${me})`)
      .limit(1);
    if (checkError || (left && left.length > 0)) return false;
    return true;
  } catch (e) {
    logDbError('exclusão da conversa recusada', e);
    return false;
  }
}

/* ---------------- presentes ---------------- */

export async function logGift(
  roomId: string,
  fromUid: string,
  toUid: string,
  giftId: string,
  amount: number,
): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const from = Number(fromUid);
  const to = Number(toUid);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  try {
    const { error } = await sb
      .from('gifts_log')
      .insert({ room_id: roomId, from_uid: from, to_uid: to, gift_id: giftId, amount });
    // Erro REAL devolvido: quem envia mostra na tela e não debita à toa
    // (ex.: presente novo antes da migração do catálogo ser aplicada).
    return error ? error.message : null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Não consegui registrar o presente.';
  }
}

/* ---------------- perfis / UID / moedas ---------------- */

/** Próximo UID numérico (comum a partir de 100000) gerado no servidor — sem colisão entre aparelhos. */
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
 * usuários comuns usam a sequência a partir de 100000. Null = sem Supabase/falha.
 */
export async function allocateUidOnline(isAdmin: boolean, email: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Lote 6 (061/062): UID nasce no register_profile (rascunho sem
    // acesso social até completar; dono verificado volta como 1;
    // conta antiga do mesmo e-mail mantém o UID). next_user_uid é
    // revogado na 062 — sem esta rota o cadastro novo morria na
    // alocação. Sem a RPC (servidor de hoje), caminho atual abaixo.
    if (
      email?.trim() &&
      !isRpcKnownMissing('register_profile') &&
      (await sessionMatchesEmail(sb, email))
    ) {
      const rpc = await sb.rpc('register_profile', {});
      if (!rpc.error) {
        markRpcPresent('register_profile');
        const rpcRow = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
          | { uid?: unknown }
          | null
          | undefined;
        const rpcUid = Number(rpcRow?.uid);
        if (!Number.isInteger(rpcUid) || rpcUid <= 0) return null;
        // Fronteira do UID 1 (2026-12-17): dono verificado só aceita
        // o 1 (UID 1 aposentado no reset não rebaixa o dono para
        // comum em silêncio) e comum nunca recebe o 1.
        const verdict = decideServerUidChange({
          email,
          requestedUid: isAdmin ? '1' : String(rpcUid),
          serverUid: String(rpcUid),
        });
        if (!verdict.adopt) {
          logDbError('alocação de UID recusada pela fronteira do UID 1', verdict.message);
          return null;
        }
        return String(rpcUid);
      }
      if (rpcMissing(rpc.error)) {
        markRpcMissing('register_profile');
      } else {
        // Servidor novo recusou/rede: não inventa UID local nem cai
        // para a sequência antiga (revogada na 062).
        markRpcPresent('register_profile');
        logDbError('alocação de UID recusada pelo servidor', rpc.error);
        return null;
      }
    }
    if (isAdmin) {
      // isAdmin aqui é o DONO verificado (único chamador): o UID dele
      // é sempre o 1. A varredura antiga "primeiro livre em 1–50"
      // rebaixava o dono para 2–50 quando a linha UID 1 existia mas
      // a busca pelo e-mail falhava — conta do dono como staff
      // comum, sem painel de dono. Linha UID 1 existente é dele (a
      // trava do servidor, migração 038, só aceita gravar nela com a
      // sessão verificada do dono); se estiver ocupada por outro
      // e-mail, ensureProfile recusa com erro específico em vez de
      // inventar outro UID. Sem buscar e-mail de ninguém.
      void email;
      return '1';
    }
    return await nextUid();
  } catch {
    return null;
  }
}

function validTermsAcceptedAt(value?: number): string | null {
  if (!value || !Number.isFinite(value)) return null;
  if (value < Date.parse('2020-01-01T00:00:00Z') || value > Date.now() + 86400000) return null;
  return new Date(value).toISOString();
}

export interface EnsureProfileInput {
  uid: string;
  email: string;
  provider: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  ageRange?: string;
  /** Idade em anos (tela "Complete seu cadastro"); sincronizada best-effort (coluna age, migração 008). */
  age?: number;
  interests?: string[];
  language?: Language;
  vibe?: string;
  gender?: Gender;
  isAdmin?: boolean;
  /** Fotos de capa do perfil (até 3) — sincronizadas best-effort (migração 010). */
  coverPhotos?: string[];
  /** Assinatura do perfil — sincronizada best-effort (migração 010). */
  bio?: string;
  /** Tags do perfil — sincronizadas best-effort (migração 010). */
  tags?: string[];
  /** Pet/bio/país/nascimento do cadastro (migração 036): o cadastro por
   * e-mail sobe os mesmos dados que o fluxo Google. Só escreve o que o
   * chamador trouxe (undefined nunca apaga o que está na nuvem). */
  petId?: string;
  birthDate?: string;
  country?: string;
  hideAge?: boolean;
  frameId?: string;
  bubbleId?: string;
  /** Versão dos termos aceita (register_profile, migração 061). */
  termsVersion?: string;
  /** Aceite dos termos (epoch ms): vai na MESMA gravação que cria a
   * linha. Antes o espelho era um UPDATE antes do INSERT: afetava 0
   * linhas sem erro, a linha nascia sem termos e o filtro de
   * completude escondia todo usuário comum do Planeta (2026-12-17). */
  termsAcceptedAt?: number;
}

/**
 * Garante a linha do perfil no Supabase. Se o UID já pertencer a outro
 * e-mail (conta criada offline com UID que colidiu), devolve um UID novo
 * do servidor para a conta local ser corrigida. Null = sem Supabase/falha
 * DE VERDADE (insert/update recusado ou sem linha gravada): quem chama
 * nunca recebe sucesso fingido. Campo omitido (undefined/vazio) não é
 * gravado — o que já está no banco fica; default só vale em linha nova,
 * pelo default da própria tabela.
 */
export async function ensureProfile(
  input: EnsureProfileInput,
): Promise<{ uidChanged: string | null } | { error: string } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // UID canônico: "01"/"1e0" não viram UID 1 por Number() (check-up 29/31).
    const uidNum = canonicalUid(input.uid);
    if (uidNum === null) return null;
    // Fronteira do UID 1 no cliente (2026-12-17): gravar no UID 1 só
    // com o e-mail do dono; comum com UID 1 local/nuvem é
    // inconsistência com erro específico, nunca escrita por cima da
    // conta do dono nem rebaixamento silencioso para UID comum.
    if (uidNum === 1 && !isOwnerEmail(input.email)) {
      return {
        error:
          'Este aparelho tem uma conta com o ID 1 (dono do app), mas o e-mail dela não é o do dono. Saia e entre com a sua conta; nenhum dado foi apagado.',
      };
    }
    if (uidNum !== 1 && isOwnerEmail(input.email)) {
      return {
        error:
          'A conta do dono só grava como ID 1. Este aparelho tentou gravar como usuário comum; saia e entre com o botão Google para recriar/completar como UID 1.',
      };
    }
    // Colisão de UID sem ler o e-mail gravado (migração 048 fecha a
    // coluna email): a RPC responde só sim/não. Antes da 048 (RPC
    // inexistente), cai para a leitura antiga. Erro desconhecido na
    // conferência = não escreve por cima de um perfil que pode ser de
    // outra pessoa.
    if (input.email) {
      const collision = await sb.rpc('profile_uid_collision', {
        p_uid: uidNum,
        p_email: input.email.trim().toLowerCase(),
      });
      if (!collision.error && collision.data === true) {
        if (uidNum === 1) {
          return {
            error:
              'O ID 1 já existe no servidor ligado a outro e-mail. Nada foi apagado nem criado como usuário comum; avise o suporte para liberar o ID 1 do dono.',
          };
        }
        const fresh = await nextUid();
        if (fresh === '1') return { error: 'O servidor tentou entregar o ID 1 para uma conta comum. Cadastro interrompido por segurança.' };
        return { uidChanged: fresh };
      }
      if (collision.error && rpcMissing(collision.error)) {
        const { data, error } = await sb
          .from('profiles')
          .select('email')
          .eq('uid', uidNum)
          .maybeSingle();
        if (error) return null;
        const stored = (data as { email: string | null } | null)?.email;
        if (stored && stored.trim().toLowerCase() !== input.email.trim().toLowerCase()) {
          if (uidNum === 1) {
            return {
              error:
                'O ID 1 já existe no servidor ligado a outro e-mail. Nada foi apagado nem criado como usuário comum; avise o suporte para liberar o ID 1 do dono.',
            };
          }
          const fresh = await nextUid();
          if (fresh === '1') return { error: 'O servidor tentou entregar o ID 1 para uma conta comum. Cadastro interrompido por segurança.' };
          return { uidChanged: fresh };
        }
      } else if (collision.error) {
        return null;
      }
    }
    // photo_removed_at (migração 020) pode ainda não existir: sem a coluna,
    // cai para a consulta antiga (só existência da linha).
    let row: {
      avatar_url?: string | null;
      cover_photos?: string[] | null;
      photo_removed_at?: string | null;
    } | null = null;
    const withPhoto = await sb
      .from('profiles')
      .select('avatar_url,cover_photos,photo_removed_at')
      .eq('uid', uidNum)
      .maybeSingle();
    if (!withPhoto.error) {
      row = withPhoto.data as typeof row;
    } else if (columnMissing(withPhoto.error)) {
      const { data, error } = await sb.from('profiles').select('uid').eq('uid', uidNum).maybeSingle();
      // Sem confirmar se a linha existe, não chuta insert (duplicaria ou
      // sobrescreveria): falha honesta, o próximo sync tenta de novo.
      if (error) return null;
      row = data ? {} : null;
    } else {
      return null;
    }
    // Remoção de foto pela staff ainda não aplicada neste aparelho: o
    // boot NÃO pode mandar a foto local de volta para a nuvem.
    const removedAt = row?.photo_removed_at ? Date.parse(row.photo_removed_at) || 0 : 0;
    // Sync automático NUNCA reenvia foto com a lápide ativa — nem depois
    // do ack (o ack é só "este aparelho limpou"; foto nova entra pelo
    // salvar explícito do perfil, syncProfileFields).
    const photoRemovalActive =
      removedAt > 0 &&
      !safeImageUrl(row?.avatar_url) &&
      safeCoverPhotos(row?.cover_photos).length === 0;
    // Só grava o que o chamador informou: campo omitido/vazio NÃO vira
    // null/false/[] por cima do banco (antes todo sync apagava e-mail,
    // interesses e is_admin de quem não trazia esses campos). Em linha
    // nova, o omitido cai no default da tabela.
    const fields: Record<string, unknown> = {};
    if (input.name?.trim()) fields.display_name = input.name;
    if (input.email?.trim()) fields.email = input.email.trim().toLowerCase();
    if (input.ageRange !== undefined) fields.age_range = input.ageRange;
    if (input.interests !== undefined) fields.interests = input.interests;
    if (input.language !== undefined) fields.language = LANG_TO_LABEL[input.language];
    if (input.vibe?.trim()) fields.vibe = input.vibe;
    if (input.avatarColor?.trim()) fields.avatar_color = input.avatarColor;
    // is_admin segue a faixa do UID: omitido preserva o banco, e um
    // false perdido no sync nunca rebaixa UID 1–50 nem um true perdido
    // promove usuário comum.
    if (input.isAdmin !== undefined && input.isAdmin === (uidNum >= 1 && uidNum <= 50)) {
      fields.is_admin = input.isAdmin;
    }
    if (input.provider?.trim()) fields.provider = input.provider;
    // Termos na gravação principal: INSERT já nasce completo e UPDATE
    // repara linha antiga sem aceite. Só com aceite local real.
    const termsAt = validTermsAcceptedAt(input.termsAcceptedAt);
    if (termsAt) {
      fields.terms_accepted_at = termsAt;
      if (input.termsVersion && /^\d{4}-\d{2}-\d{2}$/.test(input.termsVersion.trim())) {
        fields.terms_version = input.termsVersion.trim();
      }
    }
    // Foto: só sobrescreve quando o chamador trouxe uma. Sem foto no
    // perfil local, a foto que já estiver na nuvem é preservada — antes
    // o boot apagava avatar_url com null e a foto sumia de todo o app.
    if (input.avatarUrl !== undefined && !photoRemovalActive) {
      const safeAvatar = safeImageUrl(input.avatarUrl);
      if (safeAvatar) fields.avatar_url = safeAvatar;
      else if (!input.avatarUrl) fields.avatar_url = null;
      // URL presente mas inválida (terceiro/svg): não grava o rastreio
      // e não apaga uma foto boa que já esteja na nuvem.
    }
    // Lote 6 (061): cadastro/vínculo por register_profile — UID,
    // e-mail, auth_id e created_at são do servidor (dono verificado
    // volta como UID 1; conta antiga vincula pelo e-mail confirmado
    // mantendo o UID). Só chama com a sessão do PRÓPRIO e-mail: sem
    // sessão (confirmação pendente, conta local antiga) ou sem a RPC
    // (servidor de hoje), cai no insert/update atual — transição
    // aditiva 061→062, registrada no relatório. Recusa de regra
    // (gênero/nascimento imutável, nome reservado, e-mail vinculado a
    // outra sessão) NÃO cai para escrita direta: furaria a trava.
    // Parâmetro fora da whitelist do servidor vira null (mantém o que
    // já está na nuvem) em vez de derrubar a sincronização inteira.
    let mainViaRpc = false;
    if (
      !isRpcKnownMissing('register_profile') &&
      input.email?.trim() &&
      (await sessionMatchesEmail(sb, input.email))
    ) {
      const rpcName = input.name?.trim();
      const rpc = await sb.rpc('register_profile', {
        p_display_name:
          rpcName && rpcName.length >= 2 ? rpcName.slice(0, 20) : null,
        p_birth_date:
          input.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)
            ? input.birthDate
            : null,
        p_gender:
          input.gender &&
          ['masculino', 'feminino', 'outro', 'prefiro-nao-dizer'].includes(
            input.gender,
          )
            ? input.gender
            : null,
        p_country:
          input.country && COUNTRIES.includes(input.country)
            ? input.country
            : null,
        p_avatar_url:
          typeof fields.avatar_url === 'string' ? fields.avatar_url : null,
        p_pet_id:
          input.petId &&
          ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado'].includes(
            input.petId,
          )
            ? input.petId
            : null,
        p_bio: input.bio !== undefined ? input.bio.slice(0, 140) : null,
        p_terms_version:
          input.termsVersion && /^\d{4}-\d{2}-\d{2}$/.test(input.termsVersion)
            ? input.termsVersion
            : null,
        p_interests:
          input.interests !== undefined
            ? input.interests.slice(0, 12).map((i) => i.slice(0, 30))
            : null,
        p_language: input.language ? LANG_TO_LABEL[input.language] : null,
        p_vibe:
          input.vibe &&
          ['Descontraída', 'Romântica', 'Festa', 'Calma'].includes(input.vibe)
            ? input.vibe
            : null,
        p_avatar_color: input.avatarColor?.trim() || null,
        p_hide_age: input.hideAge ?? null,
      });
      if (!rpc.error) {
        markRpcPresent('register_profile');
        const rpcRow = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
          | { uid?: unknown }
          | null
          | undefined;
        const rpcUid = Number(rpcRow?.uid);
        if (!Number.isInteger(rpcUid) || rpcUid <= 0) return null;
        // Servidor alocou/vinculou outro UID (ex.: conta antiga do
        // mesmo e-mail): quem chama corrige a conta local e o próximo
        // sync completa os campos secundários. Cruzar a fronteira do
        // UID 1 (dono rebaixado por UID 1 aposentado, ou comum
        // promovido a 1) nunca é adotado em silêncio.
        const verdict = decideServerUidChange({
          email: input.email,
          requestedUid: String(uidNum),
          serverUid: String(rpcUid),
        });
        if (!verdict.adopt) return { error: verdict.message };
        if (rpcUid !== uidNum) return { uidChanged: String(rpcUid) };
        mainViaRpc = true;
      } else if (rpcMissing(rpc.error)) {
        markRpcMissing('register_profile');
      } else if (!isUnverifiedSessionError(rpc.error)) {
        markRpcPresent('register_profile');
        console.error(
          'ensureProfile: register_profile recusado',
          rpc.error.message,
        );
        // Recusa de regra com mensagem específica para a tela
        // (aposentado, vinculado, nome reservado...), não null mudo.
        return {
          error:
            classifyRegistrationSyncError(rpc.error.message) ??
            'O servidor recusou concluir o cadastro agora. Confira os dados e tente de novo; nenhum dado foi apagado.',
        };
      }
    }
    if (mainViaRpc) {
      // Linha principal já gravada pela RPC; secundários abaixo.
    } else if (row) {
      if (Object.keys(fields).length > 0) {
        const { data, error } = await sb
          .from('profiles')
          .update(fields)
          .eq('uid', uidNum)
          .select('uid');
        // Erro ou 0 linhas (RLS barrou sem erro): falha de verdade,
        // nunca { uidChanged: null } fingindo que sincronizou.
        if (error || !data || data.length === 0) {
          if (error) console.error('ensureProfile: update do perfil recusado', error.message);
          const specific = error ? classifyRegistrationSyncError(error.message) : null;
          return specific ? { error: specific } : null;
        }
      }
    } else {
      const { data, error } = await sb
        .from('profiles')
        .insert({
          uid: uidNum,
          // coins fora do insert: coluna fechada ao cliente (048 tirou
          // do SELECT; PostgREST responde schema cache) e o DEFAULT
          // 1000 do schema já nasce certo. Ouro de verdade é servidor.
          xp: 0,
          level: 1,
          // Linha nova de staff já nasce admin pela faixa do UID.
          is_admin: uidNum >= 1 && uidNum <= 50,
          ...fields,
        })
        .select('uid');
      // INSERT recusado (ex.: UID 1 bloqueado pela trava antes da
      // migração 038) não some mais em silêncio nem finge sucesso:
      // recusa de regra conhecida vira erro específico para a tela.
      if (error || !data || data.length === 0) {
        if (error) console.error('ensureProfile: insert do perfil recusado', error.message);
        const specific = error ? classifyRegistrationSyncError(error.message) : null;
        return specific ? { error: specific } : null;
      }
    }
    // Updates secundários (colunas de migrações separadas): coluna que
    // ainda não existe é pulada sem quebrar; qualquer outro erro é
    // falha de verdade e o retorno final vira null (o perfil local
    // continua valendo e o próximo sync tenta de novo).
    let secondaryFailed = false;
    const noteSecondary = (label: string, error: unknown, data?: unknown[] | null) => {
      if (error && columnMissing(error)) return;
      if (!error && data && data.length > 0) return;
      if (error) {
        console.error(`ensureProfile: update de ${label} recusado`, (error as { message?: string }).message);
      }
      secondaryFailed = true;
    };
    // Gênero em chamada separada (coluna gender, migração 003_block.sql).
    if (input.gender) {
      try {
        const { data, error } = await sb.from('profiles').update({ gender: input.gender }).eq('uid', uidNum).select('uid');
        noteSecondary('gênero', error, data);
      } catch {
        secondaryFailed = true;
      }
    }
    // Idade em chamada separada (coluna age, migração 008).
    if (input.age != null) {
      try {
        const { data, error } = await sb.from('profiles').update({ age: input.age }).eq('uid', uidNum).select('uid');
        noteSecondary('idade', error, data);
      } catch {
        secondaryFailed = true;
      }
    }
    // Capa/assinatura/tags em chamada separada e best-effort (colunas
    // cover_photos/bio/tags, migração 010). Sem elas, nada quebra.
    // Só escreve o que o chamador trouxe: sem coverPhotos/bio/tags no
    // perfil local (ex.: login, que não passa esses campos), a nuvem NÃO
    // é zerada — antes, todo login apagava cover_photos/bio/tags com
    // []/null e os outros aparelhos deixavam de ver a capa do perfil.
    try {
      const extraFields: { cover_photos?: string[]; bio?: string | null; tags?: string[] } = {};
      if (input.coverPhotos !== undefined && !photoRemovalActive) {
        const safeCovers = safeCoverPhotos(input.coverPhotos);
        // Lista só com URL inválida: preserva a capa da nuvem em vez
        // de gravar rastreio ou zerar capa boa de outro aparelho.
        if (input.coverPhotos.length === 0 || safeCovers.length > 0) {
          extraFields.cover_photos = safeCovers;
        }
      }
      if (input.bio !== undefined) extraFields.bio = input.bio;
      if (input.tags !== undefined) extraFields.tags = input.tags;
      if (Object.keys(extraFields).length > 0) {
        const { data, error } = await sb.from('profiles').update(extraFields).eq('uid', uidNum).select('uid');
        noteSecondary('capa/assinatura/tags', error, data);
      }
    } catch {
      secondaryFailed = true;
    }
    // Pet/nascimento/país/idade oculta + visual vestido, só quando o
    // chamador trouxe o dado: undefined não apaga a nuvem.
    try {
      const reg: Record<string, unknown> = {};
      if (input.petId !== undefined) reg.pet_id = input.petId;
      if (input.birthDate !== undefined) reg.birth_date = input.birthDate;
      if (input.country !== undefined) reg.country = input.country;
      if (input.hideAge !== undefined) reg.hide_age = input.hideAge;
      if (Object.keys(reg).length > 0) {
        const { data, error } = await sb.from('profiles').update(reg).eq('uid', uidNum).select('uid');
        noteSecondary('pet/nascimento/país', error, data);
      }
    } catch {
      secondaryFailed = true;
    }
    // Via RPC a gravação principal não usa `fields`: espelha os termos
    // depois que a linha existe (nunca antes, senão são 0 linhas).
    const rpcTermsAt = validTermsAcceptedAt(input.termsAcceptedAt);
    if (mainViaRpc && rpcTermsAt) {
      try {
        const terms: Record<string, unknown> = {
          terms_accepted_at: rpcTermsAt,
        };
        if (input.termsVersion && /^\d{4}-\d{2}-\d{2}$/.test(input.termsVersion.trim())) {
          terms.terms_version = input.termsVersion.trim();
        }
        const { data, error } = await sb.from('profiles').update(terms).eq('uid', uidNum).select('uid');
        noteSecondary('aceite dos termos', error, data);
      } catch {
        secondaryFailed = true;
      }
    }
    if (input.frameId !== undefined || input.bubbleId !== undefined) {
      try {
        const look: Record<string, unknown> = {};
        if (input.frameId !== undefined) look.equipped_frame = sanitizeFrameForUid(input.uid, input.frameId) ?? null;
        if (input.bubbleId !== undefined) look.equipped_bubble = input.bubbleId;
        const { data, error } = await sb.from('profiles').update(look).eq('uid', uidNum).select('uid');
        noteSecondary('visual vestido', error, data);
      } catch {
        secondaryFailed = true;
      }
    }
    return secondaryFailed ? null : { uidChanged: null };
  } catch {
    return null;
  }
}

/**
 * Perfil na nuvem do PRÓPRIO dono (para o login reutilizar o UID
 * existente). Só vale com sessão autenticada do MESMO e-mail informado:
 * a RPC devolve o perfil da sessão, então e-mail informado divergente
 * (ou sem sessão) é tratado como "sem perfil desta sessão" — nunca
 * cola o perfil de uma sessão no e-mail de outra pessoa.
 */
export async function getProfileByEmail(
  email: string,
): Promise<{ uid: string; name: string; avatarUrl?: string } | null> {
  const sb = getSupabase();
  if (!sb || !email) return null;
  try {
    if (!(await sessionMatchesEmail(sb, email))) return null;
    // Migração 048: e-mail de perfil não é mais legível nem filtrável com
    // a anon key. A RPC devolve o perfil do e-mail CONFIRMADO da sessão
    // (login Google) — é o único uso legítimo desta busca.
    const rpc = await sb.rpc('profile_by_session_email');
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
        | { uid: number; display_name: string; avatar_url: string | null }
        | null
        | undefined;
      if (!row) return null;
      return { uid: String(row.uid), name: row.display_name, avatarUrl: safeImageUrl(row.avatar_url) };
    }
    if (!rpcMissing(rpc.error)) return null;
    // Antes da 048: consulta antiga por e-mail.
    const { data, error } = await sb
      .from('profiles')
      .select('uid,display_name,avatar_url')
      .eq('email', email.trim().toLowerCase())
      .maybeSingle();
    if (error || !data) return null;
    const row = data as DbProfileRow;
    return { uid: String(row.uid), name: row.display_name, avatarUrl: safeImageUrl(row.avatar_url) };
  } catch {
    return null;
  }
}

/** Perfil COMPLETO do próprio dono, pelo e-mail da sessão verificada.
 * Só deve ser chamado depois de login real (Supabase Auth/Google) com
 * esse e-mail: é o que restaura a conta em outro aparelho sem criar
 * UID novo. Inclui birth_date/terms porque são do próprio usuário. */
export interface OwnCloudProfile {
  uid: string;
  name: string;
  color?: string;
  avatarUrl?: string;
  provider?: string;
  gender?: Gender;
  age?: number;
  birthDate?: string;
  country?: string;
  hideAge?: boolean;
  bio?: string;
  petId?: string;
  interests?: string[];
  language?: Language;
  vibe?: string;
  coverPhotos?: string[];
  tags?: string[];
  frameId?: string;
  bubbleId?: string;
  xp?: number;
  termsAcceptedAt?: number;
  termsVersion?: string;
}

export async function getOwnCloudProfile(email: string): Promise<OwnCloudProfile | null> {
  const sb = getSupabase();
  if (!sb || !email) return null;
  const norm = email.trim().toLowerCase();
  try {
    // A RPC devolve o perfil da SESSÃO, não do e-mail informado: se a
    // sessão autenticada não é a desse e-mail, não restaura nada (o
    // perfil de outra sessão nunca é misturado com este e-mail).
    if (!(await sessionMatchesEmail(sb, norm))) return null;
    // Migração 048: email/birth_date/terms não são mais legíveis direto.
    // A RPC devolve o perfil completo do e-mail confirmado da sessão.
    let row: Record<string, unknown> | null = null;
    const rpc = await sb.rpc('my_cloud_profile');
    if (!rpc.error) {
      row = ((Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) ?? null) as
        | Record<string, unknown>
        | null;
      if (!row) return null;
    } else if (rpcMissing(rpc.error)) {
      // Antes da 048: consulta direta antiga.
      const full = await sb
        .from('profiles')
        .select(
          'uid,display_name,avatar_color,avatar_url,provider,gender,age,birth_date,country,hide_age,bio,pet_id,interests,language,vibe,cover_photos,tags,equipped_frame,equipped_bubble,xp,terms_accepted_at,terms_version',
        )
        .eq('email', norm)
        .maybeSingle();
      row = full.data as Record<string, unknown> | null;
      if (full.error) {
        const basic = await sb
          .from('profiles')
          .select('uid,display_name,avatar_color,avatar_url,provider,gender,interests,language,vibe,cover_photos,bio,tags,equipped_frame,equipped_bubble,xp')
          .eq('email', norm)
          .maybeSingle();
        if (basic.error) return null;
        row = basic.data as Record<string, unknown> | null;
      }
    } else {
      return null;
    }
    if (!row) return null;
    // Se a linha trouxer o e-mail gravado e ele divergir do informado/
    // da sessão, descarta: restauração misturada nunca vale.
    if (
      typeof row.email === 'string' &&
      row.email.trim() &&
      row.email.trim().toLowerCase() !== norm
    ) {
      return null;
    }
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
    return {
      uid: String(row.uid),
      name: str(row.display_name) ?? '',
      color: str(row.avatar_color),
      avatarUrl: safeImageUrl(row.avatar_url as string | null),
      provider: str(row.provider),
      gender: VALID_GENDERS.includes((row.gender ?? '') as Gender) ? (row.gender as Gender) : undefined,
      age: typeof row.age === 'number' ? row.age : undefined,
      birthDate: str(row.birth_date),
      country: str(row.country),
      hideAge: row.hide_age === true,
      bio: str(row.bio),
      petId: str(row.pet_id),
      interests: arr(row.interests),
      language: row.language ? langCode(row.language as string) : undefined,
      vibe: str(row.vibe),
      coverPhotos: Array.isArray(row.cover_photos) ? safeCoverPhotos(row.cover_photos) : undefined,
      tags: arr(row.tags),
      frameId: sanitizeFrameForUid(Number(row.uid), row.equipped_frame as string | null, { petId: str(row.pet_id) }),
      bubbleId: str(row.equipped_bubble),
      xp: typeof row.xp === 'number' ? row.xp : undefined,
      termsAcceptedAt: row.terms_accepted_at ? Date.parse(row.terms_accepted_at as string) || undefined : undefined,
      termsVersion: str(row.terms_version),
    };
  } catch {
    return null;
  }
}

/**
 * Todos os UIDs cadastrados (para a transmissão oficial: o que o UID 1
 * manda no canal oficial chega na DM de cada conta).
 */
export async function listAllUids(): Promise<string[]> {
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb.from('profiles').select('uid');
    if (error || !data) return [];
    return (data as { uid: number }[]).map((p) => String(p.uid));
  } catch {
    return [];
  }
}

''/** Sincroniza XP/nível do perfil (chamado quando mudam no app).
 * Ouro NÃO sobe daqui: saldo de ouro é do servidor (054/055) e a
 * coluna legada `coins` está fechada ao cliente — mandar coins no
 * update/insert derruba a chamada com erro de schema cache do
 * PostgREST (conta Trem, 2026-12-17). O parâmetro gold fica só para
 * validação/compatibilidade da chamada. */
export async function syncGoldXp(
  uid: string,
  gold: number,
  xp: number,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  // Só inteiro finito não-negativo sobe (item 32): NaN/negativo/
  // fracionário não grava por cima do saldo/XP da nuvem.
  if (
    !isValidUid(uid) ||
    !Number.isInteger(gold) ||
    gold < 0 ||
    gold > MAX_WALLET_BALANCE ||
    !Number.isInteger(xp) ||
    xp < 0 ||
    xp > 100_000_000
  ) {
    console.warn('[Fallou] syncGoldXp recusado: ouro/XP inválido');
    return false;
  }
  try {
    const { error } = await sb
      .from('profiles')
      // coins fora do update: coluna fechada ao cliente (schema cache
      // em produção, conta Trem 2026-12-17); ouro é saldo do servidor
      // (054/055), aqui só XP/nível sincronizam.
      .update({ xp, level: levelFromXp(xp).level })
      .eq('uid', Number(uid));
    if (error) {
      logDbError('ouro/XP não sincronizados', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('ouro/XP não sincronizados', e);
    return false;
  }
}

/** Sincroniza o visual vestido (moldura + balão) na nuvem — chamado ao
 * vestir/remover na mochila. Best-effort: sem as colunas (migração 015
 * ainda não aplicada), nada quebra; o visual local continua valendo. */
export async function syncEquippedLook(uid: string, frameId?: string, bubbleId?: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from('profiles')
      .update({ equipped_frame: sanitizeFrameForUid(uid, frameId) ?? null, equipped_bubble: bubbleId ?? null })
      .eq('uid', Number(uid));
    if (error && !columnMissing(error)) {
      logDbError('visual vestido não sincronizado', error);
      return false;
    }
    return !error;
  } catch (e) {
    logDbError('visual vestido não sincronizado', e);
    return false;
  }
}

const VALID_PET_AURAS = new Set(['carismatico', 'astuto', 'apaixonado', 'energetico', 'misterioso', 'ousado', 'calmo']);
const VALID_PET_DISPLAY_IDS = new Set(['carismatico', 'astuto', 'apaixonado', 'energetico', 'misterioso', 'ousado']);

/** Sincroniza o pet vestido (Estúdio do Pet) na nuvem para os OUTROS
 * verem: itens combinados + aura. Best-effort: sem a migração 040,
 * nada quebra; o visual local continua valendo. Id inventado ou
 * repetido no mesmo lugar do corpo é descartado aqui e na leitura. */
export async function syncPetLook(uid: string, itemIds: readonly string[], aura?: string, displayPetId?: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from('profiles')
      .update({
        pet_equipped: petItemsByIds(itemIds).map((i) => i.id),
        pet_aura: aura && VALID_PET_AURAS.has(aura) ? aura : null,
        pet_display: displayPetId && VALID_PET_DISPLAY_IDS.has(displayPetId) ? displayPetId : null,
      })
      .eq('uid', Number(uid));
    if (error && !columnMissing(error)) {
      logDbError('visual do pet não sincronizado', error);
      return false;
    }
    return !error;
  } catch (e) {
    logDbError('visual do pet não sincronizado', e);
    return false;
  }
}

/** Resultado do sync do perfil: a tela da foto precisa saber se a nuvem
 * confirmou (antes era disparado e esquecido e a falha era invisível). */
export type ProfileSyncResult = { ok: true } | { ok: false; error: string };

/** Sincroniza nome/cor/foto/dados do perfil editado (chamado ao salvar o perfil). */
export async function syncProfileFields(profile: Profile): Promise<ProfileSyncResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'nuvem não configurada neste aparelho' };
  // Fronteira do UID 1 também no salvar explícito (fim do cadastro):
  // comum nunca grava no UID 1 e o dono nunca grava como comum.
  if (profile.uid === '1' && !isOwnerEmail(profile.email)) {
    return {
      ok: false,
      error:
        'Este aparelho tem uma conta com o ID 1 (dono do app), mas o e-mail dela não é o do dono. Saia e entre com a sua conta; nenhum dado foi apagado.',
    };
  }
  if (profile.uid !== '1' && isOwnerEmail(profile.email)) {
    return {
      ok: false,
      error:
        'A conta do dono só grava como ID 1. Saia e entre com o botão Google para recriar/completar como UID 1.',
    };
  }
  try {
    // Remoção de foto pela staff (migrações 020/051): salvar o perfil é
    // a via explícita de foto nova, mas só depois que este aparelho
    // aplicou a remoção (ack + foto local limpa pelo App). Sem ack, a
    // foto presente neste aparelho é a removida (ou uma cópia velha) e
    // salvar é recusado com erro visível — antes o sync pulava a foto em
    // silêncio, dizia ok, e a foto "voltava" ou sumia sem explicação.
    const removal = await getPhotoRemovalStatus(profile.uid);
    const removalActive = isPhotoRemovalActive(removal);
    const removalApplied = removalActive && photoRemovalAcknowledged(profile.uid, removal.removedAt);
    const carriesPhoto = Boolean(profile.avatarUrl) || (profile.coverPhotos?.length ?? 0) > 0;
    if (removalActive && !removalApplied && carriesPhoto) {
      return {
        ok: false,
        error: 'Sua foto foi removida pela moderação. Feche e abra o app para aplicar a remoção e depois envie uma foto nova.',
      };
    }
    const photoWriteBlocked = removalActive && !removalApplied;
    // V32: salvar explícito limpa URL inválida antiga (vira null) em
    // vez de regravar rastreio; a conferência de volta compara com o
    // valor seguro que foi realmente gravado.
    const safeAvatarUrl = safeImageUrl(profile.avatarUrl) ?? null;
    const safeCovers = profile.coverPhotos !== undefined ? safeCoverPhotos(profile.coverPhotos) : undefined;
    // Linha ainda inexistente (Google que só agora completou o cadastro:
    // a linha não é criada antes, para não aparecer incompleto para os
    // outros): cria agora, com e-mail/provedor do próprio perfil.
    try {
      const { data: existing, error: existingError } = await sb
        .from('profiles')
        .select('uid')
        .eq('uid', Number(profile.uid))
        .maybeSingle();
      if (existingError) {
        logDbError('existência do perfil não conferida', existingError);
        return { ok: false, error: existingError.message };
      }
      if (!existing) {
        const { error: insertError } = await sb.from('profiles').insert({
          uid: Number(profile.uid),
          // coins fora do insert: coluna fechada ao cliente (048 tirou
          // do SELECT; PostgREST responde schema cache) e o DEFAULT
          // 1000 do schema já nasce certo. Ouro de verdade é servidor.
          xp: profile.xp ?? 0,
          level: 1,
          email: profile.email?.trim().toLowerCase() || null,
          provider: profile.provider,
          display_name: profile.name,
          avatar_color: profile.color,
          avatar_url: photoWriteBlocked ? null : safeAvatarUrl,
          is_admin: profile.isAdmin ?? false,
        });
        if (insertError) {
          return {
            ok: false,
            error:
              classifyRegistrationSyncError(insertError.message) ?? insertError.message,
          };
        }
      }
    } catch { /* segue para os updates abaixo */ }
    // Núcleo (nome/cor/FOTO) em update próprio, ANTES dos campos
    // opcionais: antes tudo ia num update só e qualquer coluna
    // opcional recusada derrubava junto a foto nova. avatar_url é
    // coluna pública também depois da migração 048 (a 048 fecha
    // email/birth_date, não a foto).
    const { error: coreError } = await sb
      .from('profiles')
      .update({
        display_name: profile.name,
        avatar_color: profile.color,
        ...(photoWriteBlocked ? {} : { avatar_url: safeAvatarUrl }),
      })
      .eq('uid', Number(profile.uid));
    if (coreError) {
      return {
        ok: false,
        error: classifyRegistrationSyncError(coreError.message) ?? coreError.message,
      };
    }
    // Confirma lendo de volta: update barrado pela RLS (conta vinculada
    // sem a sessão dela neste aparelho, migração 029) não dá erro, só
    // afeta 0 linhas — sem esta leitura a foto "salvava" e os outros
    // continuavam vendo a antiga.
    if (!photoWriteBlocked) {
      const { data: check, error: checkError } = await sb
        .from('profiles')
        .select('avatar_url')
        .eq('uid', Number(profile.uid))
        .maybeSingle();
      if (checkError) return { ok: false, error: checkError.message };
      const saved = (check as { avatar_url: string | null } | null)?.avatar_url ?? null;
      if (!check || saved !== safeAvatarUrl) {
        return {
          ok: false,
          error: 'a nuvem não confirmou a foto nova (entre de novo na sua conta e tente outra vez)',
        };
      }
    }
    // Campos opcionais best-effort, sem derrubar nome/cor/foto — mas
    // erro que não é coluna ausente fica registrado (item 32).
    const optional = async (label: string, fields: Record<string, unknown>): Promise<boolean> => {
      try {
        const { error } = await sb
          .from('profiles')
          .update(fields)
          .eq('uid', Number(profile.uid));
        if (error && !columnMissing(error)) {
          logDbError(`perfil: ${label} não sincronizado`, error);
          return false;
        }
        return !error;
      } catch (e) {
        logDbError(`perfil: ${label} não sincronizado`, e);
        return false;
      }
    };
    await optional('dados básicos', {
      age_range: profile.ageRange ?? null,
      interests: profile.interests ?? [],
      language: LANG_TO_LABEL[profile.language ?? 'pt-BR'],
      vibe: profile.vibe ?? 'Descontraída',
    });
    if (
      removalActive &&
      removalApplied &&
      (safeAvatarUrl || (safeCovers && safeCovers.length > 0))
    ) {
      // Foto nova depois da remoção: tenta limpar a lápide. Antes da
      // migração 051 a trava de colunas da staff recusa este update
      // (fica a lápide, mas a foto nova na nuvem já desativa a trava);
      // com a 051, o próprio banco limpa ao ver foto diferente.
      await optional('limpeza da remoção de foto', {
        photo_removed_at: null,
        photo_removed_by: null,
      });
    }
    // Gênero separado e best-effort (coluna pode ainda não existir — vai na migração 003_block.sql).
    if (profile.gender) {
      await optional('gênero', { gender: profile.gender });
    }
    // Idade separada e best-effort (coluna age, migração 008).
    // Sem age local, deriva da data de nascimento: sem idade na nuvem
    // o filtro de completude escondia a conta do Planeta.
    const syncAge = profile.age ?? ageFromBirthDate(profile.birthDate) ?? undefined;
    if (syncAge != null) {
      await optional('idade', { age: syncAge });
    }
    // TAG escolhida separada e best-effort (coluna display_tag, migração 016).
    // Sem a coluna, a TAG escolhida só vale neste aparelho até a migração.
    if (profile.displayTag !== undefined) {
      await optional('TAG', { display_tag: profile.displayTag ?? null });
    }
    // Capa/assinatura/tags separadas e best-effort (migração 010).
    // Só escreve quando o perfil traz o dado: um Profile sem
    // coverPhotos (ex.: salvo por um fluxo que só mudou o avatar) não
    // pode zerar a capa que já está na nuvem.
    try {
      const extraFields: { cover_photos?: string[]; bio?: string | null; tags?: string[] } = {};
      if (safeCovers !== undefined && !photoWriteBlocked) {
        extraFields.cover_photos = safeCovers;
      }
      if (profile.bio !== undefined) extraFields.bio = profile.bio;
      if (profile.tags !== undefined) extraFields.tags = profile.tags;
      if (Object.keys(extraFields).length > 0) {
        await optional('capa/assinatura/tags', extraFields);
      }
    } catch (e) {
      logDbError('perfil: capa/assinatura/tags não sincronizado', e);
    }
    // Pet/data/país/privacidade de idade (migração 036, best-effort).
    // Só o que o perfil traz: editar nome/alternar idade com um objeto
    // sem petId/birthDate NÃO apaga esses dados da nuvem.
    try {
      const reg: Record<string, unknown> = {};
      if (profile.petId !== undefined) reg.pet_id = profile.petId;
      if (profile.birthDate !== undefined) reg.birth_date = profile.birthDate;
      if (profile.country !== undefined) reg.country = profile.country;
      if (profile.hideAge !== undefined) reg.hide_age = profile.hideAge;
      if (Object.keys(reg).length > 0) {
        const regOk = await optional('pet/nascimento/país', reg);
        // Ocultar idade é privacidade (B4): falha NÃO pode voltar ok —
        // a tela precisa avisar/reverter em vez de dizer "Oculta".
        if (profile.hideAge !== undefined) {
          if (!regOk) return { ok: false, error: 'a nuvem não confirmou a privacidade da idade (confira a internet e tente de novo)' };
          const { data: check, error: checkError } = await sb.from('profiles').select('hide_age').eq('uid', Number(profile.uid)).maybeSingle();
          if (checkError || !check || (check as { hide_age: boolean | null }).hide_age !== profile.hideAge) {
            return { ok: false, error: 'a nuvem não confirmou a privacidade da idade (entre de novo na sua conta e tente outra vez)' };
          }
        }
      }
    } catch (e) {
      logDbError('perfil: pet/nascimento/país não sincronizado', e);
      // Exceção aqui (ex.: a leitura de volta de hide_age lançando em
      // vez de retornar erro) é a mesma falha do regOk acima:
      // privacidade pedida e não confirmada nunca volta {ok:true} —
      // a tela precisa reverter/avisar em vez de dizer "Oculta".
      // Pet/nascimento/país seguem best-effort, igual ao caminho de
      // erro normal do optional() (registrado, sem derrubar nome/foto
      // já confirmados); só hideAge é fail-closed neste bloco.
      if (profile.hideAge !== undefined) {
        return { ok: false, error: 'a nuvem não confirmou a privacidade da idade (confira a internet e tente de novo)' };
      }
    }
    // Visual vestido (migração 015): o Profile quase nunca traz
    // frameId/bubbleId — quem sabe o vestido é a mochila DESTA conta
    // neste aparelho. Antes isto chamava syncEquippedLook(uid,
    // undefined, undefined) e APAGAVA moldura/balão da nuvem a cada
    // edição de perfil ou alternância de idade. Agora: só sincroniza
    // quando o estado local desta conta existe (conhecido); sem ele
    // (aparelho novo), a nuvem fica como está.
    try {
      if (profile.frameId !== undefined || profile.bubbleId !== undefined) {
        const look: Record<string, unknown> = {};
        if (profile.frameId !== undefined) look.equipped_frame = sanitizeFrameForUid(profile.uid, profile.frameId) ?? null;
        if (profile.bubbleId !== undefined) look.equipped_bubble = profile.bubbleId;
        await optional('visual vestido', look);
      } else if (store.getString(KEYS.session) === profile.uid) {
        const raw = store.getString(KEYS.accessories);
        if (raw !== null) {
          const acc = JSON.parse(raw) as { equipped?: Record<string, string> };
          await syncEquippedLook(profile.uid, acc.equipped?.['frame'], acc.equipped?.['bubble']);
        }
      }
    } catch (e) {
      logDbError('perfil: visual vestido não sincronizado', e);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'falha de rede ao salvar na nuvem' };
  }
}

/** Sincroniza as chaves de efeitos da sala (item 9, best-effort; coluna room_fx na migração 006). */
export async function syncRoomFx(
  uid: string,
  prefs: { entryEffect: boolean; giftSound: boolean },
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb.from('profiles').update({ room_fx: prefs }).eq('uid', Number(uid));
    if (error && !columnMissing(error)) logDbError('efeitos da sala não sincronizados', error);
  } catch (e) {
    logDbError('efeitos da sala não sincronizados', e);
  }
}

/* ---------------- notificações push (item 10) ---------------- */

/** Guarda/atualiza a inscrição push do usuário (migrações 007 + 048).
 * Pela RPC: a tabela não é mais acessível direto com a anon key, e a
 * inscrição de terceiro (endpoint/chaves) não é lida por cliente nenhum
 * — quem entrega é /api/push no servidor. Antes da 048, upsert direto. */
export async function savePushSubscription(
  uid: string,
  sub: { endpoint: string; p256dh: string; auth: string },
  types: Record<string, boolean>,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const rpc = await sb.rpc('save_push_subscription', {
      p_uid: Number(uid),
      p_endpoint: sub.endpoint,
      p_p256dh: sub.p256dh,
      p_auth: sub.auth,
      p_types: types,
    });
    if (!rpc.error) return;
    if (!rpcMissing(rpc.error)) {
      logDbError('inscrição push não salva', rpc.error);
      return;
    }
    const { error } = await sb.from('push_subscriptions').upsert(
      { uid: Number(uid), endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, types },
      { onConflict: 'uid,endpoint' },
    );
    if (error) logDbError('inscrição push não salva', error);
  } catch (e) {
    logDbError('inscrição push não salva', e);
  }
}

/** Apaga a inscrição push deste aparelho. */
export async function deletePushSubscription(uid: string, endpoint: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const rpc = await sb.rpc('delete_push_subscription', {
      p_uid: Number(uid),
      p_endpoint: endpoint,
    });
    if (!rpc.error) return;
    if (!rpcMissing(rpc.error)) {
      logDbError('inscrição push não apagada', rpc.error);
      return;
    }
    const { error } = await sb.from('push_subscriptions').delete().eq('uid', Number(uid)).eq('endpoint', endpoint);
    if (error) logDbError('inscrição push não apagada', error);
  } catch (e) {
    logDbError('inscrição push não apagada', e);
  }
}

/** Espelha as preferências de notificação no perfil (coluna notif_prefs, migração 007). */
export async function syncNotifPrefs(
  uid: string,
  prefs: { enabled: boolean; follow: boolean; gift: boolean; invite: boolean; message: boolean },
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb.from('profiles').update({ notif_prefs: prefs }).eq('uid', Number(uid));
    if (error && !columnMissing(error)) logDbError('preferências de notificação não sincronizadas', error);
  } catch (e) {
    logDbError('preferências de notificação não sincronizadas', e);
  }
}

/* ---------------- social (Parte 3): follows, busca, momentos, tarefas ---------------- */

/**
 * Contato vindo da nuvem. O `social.ts` converte para o tipo Contact
 * local — este módulo não importa `social.ts` (evita ciclo).
 */
export interface CloudContact {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  /** @deprecated O cliente não busca mais e-mail de terceiros; fica só
   * para compatibilidade de tipo. Use hasEmail. */
  email?: string;
  /** Tem e-mail na conta (sem expor o endereço) — painel /pn. */
  hasEmail?: boolean;
  provider?: string;
  /** Cadastro completo (nome, gênero, 18+, pet e termos aceitos):
   * só quem completou aparece para os outros (Novatos/busca/Planeta). */
  profileComplete?: boolean;
  termsAcceptedAt?: number;
  /** Última remoção de foto pela staff (migração 020). */
  photoRemovedAt?: number;
  xp?: number;
  /** Gênero (só quando o usuário informou; sem ele, só aparece no filtro "Todos"). */
  gender?: Gender;
  language?: Language;
  interests?: string[];
  vibe?: string;
  /** Criação da conta (para a aba Novatos). */
  createdAt?: number;
  /** Fotos de capa do perfil (até 3). */
  coverPhotos?: string[];
  /** Assinatura do perfil. */
  bio?: string;
  /** Tags do perfil. */
  tags?: string[];
  /** Administrador (UID 1–50). */
  isAdmin?: boolean;
  /** Banimento/suspensão ativo agora (fora do Planeta). */
  banned?: boolean;
  /** Moldura de avatar vestida (migração 015). */
  frameId?: string;
  /** Balão de chat vestido (migração 015). */
  bubbleId?: string;
  /** TAG escolhida para exibir (migração 016). null = automática. */
  displayTag?: string | null;
  /** Última vez com o app aberto (heartbeat) — migração 018. */
  lastSeenAt?: number;
  /** Painel de ADM retirado (migração 024): quando/quem/motivo. */
  panelRevokedAt?: number;
  panelRevokedBy?: string;
  panelRevokedReason?: string;
  petId?: string;
  petEquipped?: string[];
  petAura?: string;
  petDisplayId?: string;
  /** Selo Fallou Star válido até (epoch ms, migração 042). */
  starUntil?: number;
  age?: number;
  hideAge?: boolean;
  country?: string;
}

const VALID_GENDERS: Gender[] = ['masculino', 'feminino', 'outro', 'prefiro-nao-dizer'];

// Sem email e sem birth_date: o cliente não busca dado sensível de
// terceiros. provider basta para saber se a conta tem e-mail.
const PROFILE_COLUMNS =
  'uid,provider,display_name,avatar_color,avatar_url,xp,gender,language,interests,vibe,created_at,cover_photos,bio,tags,is_admin,equipped_frame,equipped_bubble,display_tag,last_seen_at,banned_at,banned_until,photo_removed_at,panel_revoked_at,panel_revoked_by,panel_revoked_reason';

function toCloudContact(row: DbProfileRow): CloudContact {
  const gender = VALID_GENDERS.includes((row.gender ?? '') as Gender)
    ? (row.gender as Gender)
    : undefined;
  return {
    uid: String(row.uid),
    name: safeDisplayName(row.display_name, String(row.uid), 20),
    color: safeColor(row.avatar_color, AVATAR_COLORS[Math.abs(row.uid) % AVATAR_COLORS.length]),
    avatarUrl: safeImageUrl(row.avatar_url),
    hasEmail: row.provider === 'email' || row.provider === 'google' ? true : undefined,
    provider: row.provider ?? undefined,
    photoRemovedAt: row.photo_removed_at ? Date.parse(row.photo_removed_at) || undefined : undefined,
    xp: row.xp != null ? Math.min(10_000_000, Math.max(0, Math.floor(Number(row.xp) || 0))) : undefined,
    gender,
    language: row.language ? langCode(row.language) : undefined,
    interests: Array.isArray(row.interests) ? row.interests.slice(0, 8).map((i) => cleanText(i, 30)).filter(Boolean) : undefined,
    vibe: row.vibe && ['Descontraída', 'Romântica', 'Festa', 'Calma'].includes(row.vibe) ? row.vibe : undefined,
    createdAt: row.created_at ? Date.parse(row.created_at) || undefined : undefined,
    coverPhotos: Array.isArray(row.cover_photos) ? safeCoverPhotos(row.cover_photos) : undefined,
    bio: row.bio ? cleanText(row.bio, 140) : undefined,
    tags: Array.isArray(row.tags) ? row.tags.slice(0, 8).map((t) => cleanText(t, 30)).filter(Boolean) : undefined,
    isAdmin: row.is_admin === true && row.uid >= 1 && row.uid <= 50 ? true : undefined,
    banned:
      row.uid !== 1 &&
      row.banned_at != null &&
      (row.banned_until == null || Date.parse(row.banned_until) > Date.now())
        ? true
        : undefined,
    frameId: sanitizeFrameForUid(row.uid, row.equipped_frame, { petId: row.pet_id ?? undefined }),
    bubbleId: row.equipped_bubble && findAccessory('bubble', row.equipped_bubble) ? row.equipped_bubble : undefined,
    displayTag: row.uid === 1 ? (row.display_tag ?? undefined) : undefined,
    lastSeenAt: row.last_seen_at ? Date.parse(row.last_seen_at) || undefined : undefined,
    panelRevokedAt: row.panel_revoked_at
      ? Date.parse(row.panel_revoked_at) || undefined
      : undefined,
    panelRevokedBy: row.panel_revoked_by != null ? String(row.panel_revoked_by) : undefined,
    panelRevokedReason: row.panel_revoked_reason ? cleanText(row.panel_revoked_reason, 200) : undefined,
  };
}

const VALID_PET_IDS = new Set(['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']);

/** Cadastro completo para aparecer aos outros: nome de usuário de
 * verdade (nunca o UID cru), gênero, 18+, pet do teste e termos
 * aceitos. Quem entrou com Google e ainda não completou fica fora de
 * Novatos, busca e Planeta até terminar. */
export function isCompleteCloudProfile(c: CloudContact, rawAge?: number): boolean {
  const name = (c.name ?? '').trim();
  if (name.length < 2 || name === `UID ${c.uid}`) return false;
  const uidNum = Number(c.uid);
  // Administração (1-50, dono incluído) nunca some das listas por
  // campo antigo faltando; o nome real continua exigido acima.
  if (uidNum >= 1 && uidNum <= 50) return true;
  // Conta real não some do Planeta por campo secundário que não
  // sincronizou (idade/termos): nome real + pet ou gênero já prova
  // cadastro feito. Rascunho Google sem nada continua fora.
  void rawAge;
  return Boolean(c.petId || c.gender);
}

/** Pode aparecer para outros usuários (listas públicas). Sem o dado de
 * completude (coluna ainda não aplicada), cai para nome+gênero. */
export function isPublicCloudProfile(c: CloudContact): boolean {
  if (c.banned) return false;
  if (c.profileComplete !== undefined) return c.profileComplete;
  const name = (c.name ?? '').trim();
  if (name.length < 2 || name === `UID ${c.uid}`) return false;
  const uidNum = Number(c.uid);
  if (uidNum >= 1 && uidNum <= 50) return true;
  return Boolean(c.gender);
}


/**
 * Anexa o pet de personalidade (migração 036) a uma lista de contatos.
 * Consulta separada e best-effort de propósito: se a coluna ainda não
 * existir num ambiente, só o pet some — a lista inteira continua vindo.
 * Sem isto, o filtro "Mesmo Pet" do Planeta não tinha dado real da nuvem.
 */
async function attachPetIds(contacts: CloudContact[]): Promise<CloudContact[]> {
  const sb = getSupabase();
  if (!sb || contacts.length === 0) return contacts;
  try {
    const ids = [...new Set(contacts.map((c) => Number(c.uid)).filter(Number.isFinite))];
    if (ids.length === 0) return contacts;
    // Pet + visual vestido do Estúdio (migração 040). Se as colunas novas
    // ainda não existirem, cai para a consulta antiga (só pet_id).
    type PetRow = { uid: number; pet_id?: string | null; pet_equipped?: string[] | null; pet_aura?: string | null; pet_display?: string | null; fallou_star_until?: string | null; age?: number | null; hide_age?: boolean | null; terms_accepted_at?: string | null };
    let rows: PetRow[] | null = null;
    // Selo Fallou Star (042) junto: quem ganhou o último baú mostra a
    // medalha para os outros, não só na própria aba Eu.
    const withStar = await sb.from('profiles').select('uid,pet_id,pet_equipped,pet_aura,pet_display,fallou_star_until,age,hide_age,terms_accepted_at').in('uid', ids);
    if (!withStar.error && withStar.data) rows = withStar.data as PetRow[];
    else {
      const full = await sb.from('profiles').select('uid,pet_id,pet_equipped,pet_aura,pet_display').in('uid', ids);
      if (!full.error && full.data) rows = full.data as PetRow[];
      else {
        const mid = await sb.from('profiles').select('uid,pet_id,pet_equipped,pet_aura').in('uid', ids);
        if (!mid.error && mid.data) rows = mid.data as PetRow[];
        else {
          const basic = await sb.from('profiles').select('uid,pet_id').in('uid', ids);
          if (!basic.error && basic.data) rows = basic.data as PetRow[];
          else if (basic.error && !columnMissing(basic.error)) {
            logDbError('pet/estrela dos contatos não carregaram', basic.error);
          }
        }
      }
    }
    if (!rows) return contacts;
    for (const row of rows) {
      const c = contacts.find((x) => Number(x.uid) === row.uid);
      if (!c) continue;
      if (row.pet_id && VALID_PET_IDS.has(row.pet_id)) c.petId = row.pet_id;
      if (Array.isArray(row.pet_equipped)) c.petEquipped = petItemsByIds(row.pet_equipped).map((i) => i.id);
      if (row.pet_aura && VALID_PET_AURAS.has(row.pet_aura)) c.petAura = row.pet_aura;
      if (row.pet_display && VALID_PET_DISPLAY_IDS.has(row.pet_display)) c.petDisplayId = row.pet_display;
      const starUntil = row.fallou_star_until ? Date.parse(row.fallou_star_until) || 0 : 0;
      if (starUntil > Date.now()) c.starUntil = starUntil;
      // Completude do cadastro (sem birth_date de terceiros: a coluna
      // age basta; idade só é exposta se a pessoa não ocultou).
      c.hideAge = row.hide_age === true;
      if (typeof row.age === 'number' && !c.hideAge) c.age = row.age;
      c.termsAcceptedAt = row.terms_accepted_at ? Date.parse(row.terms_accepted_at) || undefined : undefined;
      c.profileComplete = isCompleteCloudProfile(c, typeof row.age === 'number' ? row.age : undefined);
    }
  } catch (e) {
    logDbError('pet/estrela dos contatos não carregaram', e);
  }
  return contacts;
}

/* ---------------- presença online (migração 018) ---------------- */

/**
 * Heartbeat da presença: marca agora como a última vez que este usuário
 * esteve com o app aberto. Best-effort, nunca trava nada — sem a coluna
 * (migração 018 ainda não aplicada) o update falha em silêncio e a UI
 * simplesmente não mostra presença. Chamado 1x por minuto pelo heartbeat
 * do App (src/lib/presence.ts), não a cada interação.
 */
export async function touchPresenceOnCloud(uid: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb
      .from('profiles')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('uid', Number(uid));
    if (error && !columnMissing(error)) logDbError('presença não atualizada', error);
  } catch (e) {
    logDbError('presença não atualizada', e);
  }
}

/**
 * Última vez com o app aberto de vários usuários de uma vez (uid → epoch
 * ms). Só o que existe volta no mapa — quem nunca abriu o app depois da
 * migração 018 (ou sem Supabase) simplesmente não aparece. Uma consulta
 * só, com `.in()`: nunca um select por usuário.
 */
export async function getPresenceOnCloud(uids: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const sb = getSupabase();
  if (!sb || uids.length === 0) return map;
  try {
    const { data, error } = await sb.from('profiles').select('uid,last_seen_at').in('uid', uids);
    if (error) logDbError('presença não carregou', error);
    const now = Date.now();
    for (const r of (data ?? []) as { uid: number; last_seen_at: string | null }[]) {
      if (r.last_seen_at) {
        const at = Date.parse(r.last_seen_at);
        // Futuro além do relógio tolerado não entra como "online agora".
        if (at && at - now <= 60_000) map.set(r.uid, Math.min(at, now));
      }
    }
  } catch (e) {
    logDbError('presença não carregou', e);
  }
  return map;
}

/** Usuário online no globo: contato + a sala onde ele está (quando há uma). */
export interface GlobeUser extends CloudContact {
  roomCode?: string;
  roomName?: string;
  roomTopic?: string;
}

async function contactsByUids(uids: number[]): Promise<Map<number, CloudContact>> {
  const map = new Map<number, CloudContact>();
  const sb = getSupabase();
  if (!sb || uids.length === 0) return map;
  try {
    const { data, error } = await sb.from('profiles').select(PROFILE_COLUMNS).in('uid', uids);
    if (error) logDbError('contatos não carregaram', error);
    const contacts = ((data ?? []) as DbProfileRow[]).map(toCloudContact);
    await attachPetIds(contacts);
    for (const c of contacts) map.set(Number(c.uid), c);
  } catch (e) {
    logDbError('contatos não carregaram', e);
  }
  return map;
}

/** Seguidores de vários usuários numa consulta só (uid -> total real). */
export async function getFollowerCountsOnCloud(uids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const sb = getSupabase();
  const numeric = [...new Set(uids.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  if (!sb || numeric.length === 0) return out;
  try {
    const { data, error } = await sb
      .from('follows')
      .select('following_uid')
      .in('following_uid', numeric)
      .limit(5000);
    if (error || !data) return out;
    for (const row of data as { following_uid: number }[]) {
      const uid = String(row.following_uid);
      out.set(uid, (out.get(uid) ?? 0) + 1);
    }
  } catch {
    return out;
  }
  return out;
}

export async function followOnCloud(myUid: string, targetUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('follows').insert({
      follower_uid: Number(myUid),
      following_uid: Number(targetUid),
    });
    // Já seguir (duplicado) também é confirmação.
    if (error && error.code !== '23505') {
      logDbError('follow não sincronizado', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('follow não sincronizado', e);
    return false;
  }
}

export async function unfollowOnCloud(myUid: string, targetUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb
      .from('follows')
      .delete()
      .eq('follower_uid', Number(myUid))
      .eq('following_uid', Number(targetUid));
    if (error) {
      logDbError('unfollow não sincronizado', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('unfollow não sincronizado', e);
    return false;
  }
}

/** Seguir a sala na nuvem (migração 014): true só com a nuvem confirmando
 * (já ser membro também conta). Item 53: a tela não promete sucesso antes. */
export async function followRoomOnCloud(roomId: string, uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('room_followers').insert({ room_id: roomId, uid: Number(uid) });
    return !error || error.code === '23505';
  } catch {
    return false;
  }
}

/** Deixar de seguir a sala na nuvem (migração 014): true só com confirmação. */
export async function unfollowRoomOnCloud(roomId: string, uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('room_followers').delete().eq('room_id', roomId).eq('uid', Number(uid));
    return !error;
  } catch {
    return false;
  }
}

/** Membros da sala na nuvem (migração 014): quem segue a sala, com nomes. Null = sem Supabase/falha. */
export async function listRoomFollowersOnCloud(roomId: string): Promise<CloudContact[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('room_followers').select('uid').eq('room_id', roomId);
    if (error || !data) return null;
    const uids = (data as { uid: number }[]).map((r) => r.uid);
    if (uids.length === 0) return [];
    const names = await contactsByUids(uids);
    return uids.map(
      (u) =>
        names.get(u) ?? {
          uid: String(u),
          name: `UID ${u}`,
          color: AVATAR_COLORS[Math.abs(u) % AVATAR_COLORS.length],
        },
    );
  } catch {
    return null;
  }
}

/** Relações na nuvem: quem eu sigo e quem me segue (com nomes). Null = sem Supabase/falha. */
export async function listFollowsOnCloud(
  myUid: string,
): Promise<{ following: CloudContact[]; followers: CloudContact[] } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('follows')
      .select('follower_uid,following_uid')
      .or(`follower_uid.eq.${Number(myUid)},following_uid.eq.${Number(myUid)}`);
    if (error || !data) return null;
    const followingUids: number[] = [];
    const followerUids: number[] = [];
    for (const r of data as { follower_uid: number; following_uid: number }[]) {
      if (r.follower_uid === Number(myUid)) followingUids.push(r.following_uid);
      if (r.following_uid === Number(myUid)) followerUids.push(r.follower_uid);
    }
    const names = await contactsByUids([...new Set([...followingUids, ...followerUids])]);
    const toList = (uids: number[]): CloudContact[] =>
      uids.map(
        (u) =>
          names.get(u) ?? {
            uid: String(u),
            name: `UID ${u}`,
            color: AVATAR_COLORS[Math.abs(u) % AVATAR_COLORS.length],
          },
      );
    return { following: toList(followingUids), followers: toList(followerUids) };
  } catch {
    return null;
  }
}

/** Contagens de seguindo/seguidores de um usuário na nuvem. Null = sem Supabase/falha. */
export async function followCountsOnCloud(
  uid: string,
): Promise<{ following: number; followers: number } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const [a, b] = await Promise.all([
      sb.from('follows').select('id', { count: 'exact', head: true }).eq('follower_uid', Number(uid)),
      sb.from('follows').select('id', { count: 'exact', head: true }).eq('following_uid', Number(uid)),
    ]);
    if (a.error || b.error) return null;
    return { following: a.count ?? 0, followers: b.count ?? 0 };
  } catch {
    return null;
  }
}

/* ---------------- bloqueio (Parte 5) ---------------- */

/** Bloqueia alguém na nuvem (best-effort). */
export async function blockOnCloud(myUid: string, targetUid: string): Promise<boolean> {
  if (isAppOwner(targetUid)) return false; // o dono do app não pode ser bloqueado
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('blocked_users').insert({
      blocker_uid: Number(myUid),
      blocked_uid: Number(targetUid),
    });
    if (error && error.code !== '23505') {
      logDbError('bloqueio não sincronizado', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('bloqueio não sincronizado', e);
    return false;
  }
}

/** Desbloqueia alguém na nuvem (best-effort). */
export async function unblockOnCloud(myUid: string, targetUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    // Migração 048: DELETE direto revogado; RPC com trava de vínculo.
    const rpc = await sb.rpc('remove_block', {
      p_blocker_uid: Number(myUid),
      p_target_uid: Number(targetUid),
    });
    if (!rpc.error) return true;
    if (!rpcMissing(rpc.error)) {
      logDbError('desbloqueio não sincronizado', rpc.error);
      return false;
    }
    const { error } = await sb
      .from('blocked_users')
      .delete()
      .eq('blocker_uid', Number(myUid))
      .eq('blocked_uid', Number(targetUid));
    if (error) {
      logDbError('desbloqueio não sincronizado', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('desbloqueio não sincronizado', e);
    return false;
  }
}

/** Quem eu bloqueei, na nuvem (com nomes). Null = sem Supabase/falha. */
export async function listBlockedOnCloud(myUid: string): Promise<CloudContact[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Migração 048: leitura direta revogada (sem despejo da rede de
    // bloqueios); RPC devolve só os meus, com trava de vínculo.
    let uids: number[];
    const rpc = await sb.rpc('my_blocked_uids', { p_blocker_uid: Number(myUid) });
    if (!rpc.error) {
      uids = [...new Set((rpc.data as number[] | null) ?? [])];
    } else if (rpcMissing(rpc.error)) {
      const { data, error } = await sb
        .from('blocked_users')
        .select('blocked_uid')
        .eq('blocker_uid', Number(myUid));
      if (error || !data) return null;
      uids = [...new Set((data as { blocked_uid: number }[]).map((r) => r.blocked_uid))];
    } else {
      return null;
    }
    if (uids.length === 0) return [];
    const names = await contactsByUids(uids);
    return uids.map(
      (u) =>
        names.get(u) ?? {
          uid: String(u),
          name: `UID ${u}`,
          color: AVATAR_COLORS[Math.abs(u) % AVATAR_COLORS.length],
        },
    );
  } catch {
    return null;
  }
}

/**
 * O usuário `blockerUid` bloqueou `targetUid`? (para a checagem de entrada
 * na sala: o dono bloqueou quem está tentando entrar.) Null = sem
 * Supabase/falha (quem chama deixa entrar — o bloqueio local do dono não
 * alcança outro aparelho sem a nuvem).
 */
export async function isBlockedByCloud(
  blockerUid: string,
  targetUid: string,
): Promise<boolean | null> {
  // Imunidade do UID 1: linha antiga/forjada de bloqueio contra o dono
  // do app não barra a entrada dele em sala nenhuma.
  if (isAppOwner(targetUid)) return false;
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Migração 048: só sim/não por par, sem ler a tabela.
    const rpc = await sb.rpc('is_blocked', {
      p_blocker_uid: Number(blockerUid),
      p_target_uid: Number(targetUid),
    });
    if (!rpc.error) return rpc.data === true;
    if (!rpcMissing(rpc.error)) return null;
    const { data, error } = await sb
      .from('blocked_users')
      .select('id')
      .eq('blocker_uid', Number(blockerUid))
      .eq('blocked_uid', Number(targetUid))
      .maybeSingle();
    if (error) return null;
    return !!data;
  } catch {
    return null;
  }
}

/* ---------------- apelidos (Parte 5b) ---------------- */

/** Salva o apelido que eu dei a alguém na nuvem (upsert por dono+alvo). */
export async function setRemarkOnCloud(
  ownerUid: string,
  targetUid: string,
  remark: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    // Migração 048: tabela só por RPC (apelido é dado privado do dono).
    const rpc = await sb.rpc('save_remark', {
      p_owner_uid: Number(ownerUid),
      p_target_uid: Number(targetUid),
      p_remark: remark,
    });
    if (!rpc.error) return;
    if (!rpcMissing(rpc.error)) {
      logDbError('apelido não sincronizado', rpc.error);
      return;
    }
    const { error } = await sb.from('user_remarks').upsert(
      { owner_uid: Number(ownerUid), target_uid: Number(targetUid), remark },
      { onConflict: 'owner_uid,target_uid' },
    );
    if (error) logDbError('apelido não sincronizado', error);
  } catch (e) {
    logDbError('apelido não sincronizado', e);
  }
}

/** Remove o apelido na nuvem (best-effort). */
export async function removeRemarkOnCloud(ownerUid: string, targetUid: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const rpc = await sb.rpc('remove_remark', {
      p_owner_uid: Number(ownerUid),
      p_target_uid: Number(targetUid),
    });
    if (!rpc.error) return;
    if (!rpcMissing(rpc.error)) {
      logDbError('apelido não removido na nuvem', rpc.error);
      return;
    }
    const { error } = await sb
      .from('user_remarks')
      .delete()
      .eq('owner_uid', Number(ownerUid))
      .eq('target_uid', Number(targetUid));
    if (error) logDbError('apelido não removido na nuvem', error);
  } catch (e) {
    logDbError('apelido não removido na nuvem', e);
  }
}

/** Meus apelidos na nuvem. Null = sem Supabase/falha. */
export async function listRemarksOnCloud(
  ownerUid: string,
): Promise<{ uid: string; remark: string }[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Migração 048: só os meus apelidos, pela RPC com trava de vínculo.
    const rpc = await sb.rpc('my_remarks', { p_owner_uid: Number(ownerUid) });
    if (!rpc.error) {
      return ((rpc.data as { target_uid: number; remark: string }[] | null) ?? []).map((r) => ({
        uid: String(r.target_uid),
        remark: r.remark,
      }));
    }
    if (!rpcMissing(rpc.error)) return null;
    const { data, error } = await sb
      .from('user_remarks')
      .select('target_uid,remark')
      .eq('owner_uid', Number(ownerUid));
    if (error || !data) return null;
    return (data as { target_uid: number; remark: string }[]).map((r) => ({
      uid: String(r.target_uid),
      remark: r.remark,
    }));
  } catch {
    return null;
  }
}

/* ---------------- denúncias (item 6) ---------------- */

export interface CloudReport {
  id: string;
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'room';
  targetName: string;
  reason: string;
  details: string;
  status: string;
  at: number;
}

/**
 * Envia a denúncia para a nuvem. Devolve a linha salva (com id e data) ou
 * null quando sem Supabase/falha (quem chama guarda só local).
 */
export async function submitReportOnCloud(report: {
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'room';
  targetName: string;
  reason: string;
  details: string;
}): Promise<{ id: string } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('reports')
      .insert({
        reporter_uid: Number(report.reporterUid),
        target_uid: Number(report.targetUid),
        target_type: report.targetType,
        target_name: report.targetName,
        reason: report.reason,
        details: report.details,
        status: 'pendente',
      })
      .select('id')
      .single();
    if (error || !data) return null;
    return { id: (data as { id: string }).id };
  } catch {
    return null;
  }
}

/** Todas as denúncias (para a Moderação do admin). Null = sem Supabase/falha.
 * Migração 048: o banco só devolve linhas para staff verificada (UID 1–50
 * com sessão) ou para o próprio denunciante — sem sessão, lista vazia. */
export async function listReportsOnCloud(): Promise<
  import('./reports').Report[] | null
> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return null;
    return (data as {
      id: string;
      reporter_uid: number;
      target_uid: number;
      target_type: string;
      target_name: string;
      reason: string;
      details: string;
      status: string;
      created_at: string;
      decision_reason?: string | null;
      decided_by?: number | null;
      decided_at?: string | null;
      punishment_days?: number | null;
    }[]).map((r) => ({
      id: r.id,
      reporterUid: String(r.reporter_uid),
      targetUid: String(r.target_uid),
      targetType: r.target_type === 'room' ? 'room' : 'user',
      targetName: r.target_name,
      reason: (r.reason === 'spam' || r.reason === 'assedio' || r.reason === 'conteudo'
        || r.reason === 'direitos-autorais'
        ? r.reason
        : 'outro') as import('./reports').ReportReason,
      details: r.details ?? '',
      status: (r.status === 'analisada' || r.status === 'dispensada'
        ? r.status
        : 'pendente') as import('./reports').ReportStatus,
      at: Date.parse(r.created_at) || Date.now(),
      pendingSync: false,
      decisionReason: r.decision_reason ?? undefined,
      decidedBy: r.decided_by != null ? String(r.decided_by) : undefined,
      decidedAt: r.decided_at ? Date.parse(r.decided_at) || undefined : undefined,
      punishmentDays: r.punishment_days ?? undefined,
    }));
  } catch {
    return null;
  }
}

/** Atualiza o status de uma denúncia (Moderação; exige painel ativo). */
export async function updateReportStatusOnCloud(
  id: string,
  status: string,
  byUid: string,
): Promise<boolean> {
  if (!(await actorHasPanelAccess(byUid, 'limited'))) return false;
  const sb = getSupabase();
  if (!sb || id.startsWith('local-')) return false;
  try {
    const { error } = await sb.rpc('admin_set_report_status', { p_report_id: id, p_status: status });
    if (error) {
      logDbError('status da denúncia não atualizado', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('status da denúncia não atualizado', e);
    return false;
  }
}

export type DecideReportResult =
  | { ok: true; decision: 'punish' | 'dismiss'; targetUid: string; protocol?: string; banDays?: number }
  | { ok: false; error: string; needsGoogle?: boolean };

/**
 * Decisão da fila de denúncias do painel (migração 069): punir é ban de
 * verdade e descartar arquiva, sempre com motivo gravado, numa transação
 * só. Só painel completo (UID 1–3); staff 4–50 não decide denúncia.
 * Sem a 069 no servidor, falha fechado e visível — nunca finge decisão.
 */
export async function decideReportOnCloud(input: {
  id: string;
  decision: 'punish' | 'dismiss';
  reason: string;
  banDays?: number;
  byUid: string;
}): Promise<DecideReportResult> {
  if (!(await actorHasPanelAccess(input.byUid, 'full'))) {
    return { ok: false, error: 'Só o painel completo (UID 1, 2 ou 3) decide denúncias. Nada foi feito.' };
  }
  if (!input.reason.trim()) {
    return { ok: false, error: 'Digite o motivo da decisão. Nada foi feito.' };
  }
  const sb = getSupabase();
  if (!sb || input.id.startsWith('local-')) {
    return { ok: false, error: 'Esta denúncia ainda não está no servidor. Nada foi decidido.' };
  }
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada: entre com o Google para decidir denúncias.' };
  }
  try {
    const rpc = await sb.rpc('admin_decide_report', {
      p_report_id: input.id,
      p_decision: input.decision,
      p_reason: input.reason.trim().slice(0, 500),
      p_ban_days: input.decision === 'punish' ? (input.banDays ?? null) : null,
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'A decisão de denúncias ainda não está ativa no servidor. Nada foi feito.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui decidir a denúncia. Nada foi feito; tente de novo.'),
      };
    }
    const row = rpc.data as {
      decision?: string; target_uid?: number; protocol?: string; ban_days?: number | null;
    } | null;
    if (!row) return { ok: false, error: 'O servidor não confirmou a decisão. Confira a fila antes de repetir.' };
    return {
      ok: true,
      decision: row.decision === 'punish' ? 'punish' : 'dismiss',
      targetUid: String(row.target_uid ?? ''),
      protocol: row.protocol,
      banDays: row.ban_days ?? undefined,
    };
  } catch {
    return { ok: false, error: 'Não consegui decidir a denúncia (sem rede?). Nada foi feito; tente de novo.' };
  }
}

/**
 * Busca usuários reais por nome (parcial) ou UID numérico exato.
 * Null = sem Supabase/falha (quem chama cai para os contatos locais).
 */
export async function searchProfilesOnCloud(
  query: string,
  opts?: { includeIncomplete?: boolean; includeBanned?: boolean },
): Promise<CloudContact[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const q = query.trim().replace(/[%_,()]/g, '');
    // Lote 6 (066): busca pública por people_search — só cadastro
    // completo, sem e-mail/nascimento, teto de 30 e sem oráculo de
    // UID parcial. Painel (includeIncomplete/includeBanned) continua
    // na rota própria. Sem a RPC (servidor de hoje), consulta direta
    // atual. Recusa de sessão/cadastro incompleto devolve lista
    // vazia honesta, sem cair para a consulta direta que a 066 fecha.
    if (q && !opts?.includeIncomplete && !opts?.includeBanned && !isRpcKnownMissing('people_search')) {
      const rpc = await sb.rpc('people_search', { p_query: q });
      if (!rpc.error && Array.isArray(rpc.data)) {
        markRpcPresent('people_search');
        return (rpc.data as DbProfileRow[]).map((r) => ({
          ...toCloudContact(r),
          petId:
            r.pet_id && VALID_PET_IDS.has(r.pet_id) ? r.pet_id : undefined,
          country: r.country ?? undefined,
          profileComplete: true,
        }));
      }
      if (rpc.error && rpcMissing(rpc.error)) {
        markRpcMissing('people_search');
      } else if (rpc.error && isUnverifiedSessionError(rpc.error)) {
        markRpcPresent('people_search');
        return [];
      } else if (rpc.error) {
        // Rede/servidor: null = quem chama usa os contatos locais.
        logDbError('busca de usuários falhou', rpc.error);
        return null;
      }
    }
    const numeric = /^\d+$/.test(q);
    let req = sb.from('profiles').select(PROFILE_COLUMNS)
      .order('created_at', { ascending: false }).limit(50);
    if (q) {
      req = numeric
        ? req.or(`uid.eq.${Number(q)},display_name.ilike.%${q}%`)
        : req.ilike('display_name', `%${q}%`);
    }
    const { data, error } = await req;
    if (error) { logDbError('busca de usuários falhou', error); return null; }
    if (!data) return null;
    const mapped = (data as DbProfileRow[]).map(toCloudContact);
    const found = await attachPetIds(opts?.includeBanned ? mapped : mapped.filter((c) => !c.banned));
    // Cadastro incompleto (Google sem completar) não aparece na busca
    // comum; o painel passa includeIncomplete para moderar.
    return opts?.includeIncomplete ? found : found.filter(isPublicCloudProfile);
  } catch {
    return null;
  }
}

/** Busca do painel /pn: RPC staff (058) por nome (sem acento), UID
 * parcial/exato e e-mail, incluindo banido/incompleto; vazio lista os
 * mais recentes. Sem a 058, cai para a consulta direta melhorada
 * (sem e-mail: coluna fechada desde a 048). Null = falha de verdade. */
export async function searchUsersForPanel(query: string): Promise<CloudContact[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const rpc = await sb.rpc('admin_search_users', { p_query: query.trim() });
    if (!rpc.error && Array.isArray(rpc.data)) {
      return attachPetIds((rpc.data as DbProfileRow[]).map(toCloudContact));
    }
    if (rpc.error && !rpcMissing(rpc.error)) {
      logDbError('busca do painel recusada', rpc.error);
      // Sessão não verificada: a consulta direta ainda acha por nome/UID.
      if (!/sessão verificada|permission denied/i.test(rpc.error.message ?? '')) return null;
    }
  } catch { /* cai para a consulta direta */ }
  return searchProfilesOnCloud(query, { includeIncomplete: true, includeBanned: true });
}

/* -------- diagnóstico/reparo de vínculo da conta (migração 083) -------- */

export interface AccountLinkDiagnosis {
  uid: string;
  displayName?: string;
  provider?: string;
  profileEmailMasked?: string;
  profileEmailPresent: boolean;
  authLinked: boolean;
  authIdSuffix?: string;
  linkedAuthExists: boolean;
  linkedAuthEmailMasked?: string;
  linkedAuthConfirmed: boolean;
  candidateEmailMasked?: string;
  authMatchCount: number;
  authConfirmedCount: number;
  duplicateProfileCount: number;
  authIdHolderUid?: string;
  status: string;
  repairAction: string;
  repairSafe: boolean;
  explanation: string;
  createdAt?: number;
  lastSeenAt?: number;
  banned: boolean;
  panelRevoked: boolean;
  actorUid?: string;
  sessionEmailMasked?: string;
  sessionConfirmed?: boolean;
  sessionAuthSuffix?: string;
  canRepair: boolean;
  repaired?: boolean;
  alreadyOk?: boolean;
  repairActionDone?: string;
}

type AccountLinkResult =
  | { ok: true; diagnosis: AccountLinkDiagnosis }
  | { ok: false; error: string; needsGoogle?: boolean };

function mapAccountLinkDiagnosis(raw: unknown): AccountLinkDiagnosis | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const uid = canonicalUid(r.uid as number);
  if (uid === null) return null;
  const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const time = (v: unknown) =>
    typeof v === 'string' && v ? Date.parse(v) || undefined : undefined;
  return {
    uid: String(uid),
    displayName: text(r.display_name),
    provider: text(r.provider),
    profileEmailMasked: text(r.profile_email_masked),
    profileEmailPresent: r.profile_email_present === true,
    authLinked: r.auth_linked === true,
    authIdSuffix: text(r.auth_id_suffix),
    linkedAuthExists: r.linked_auth_exists === true,
    linkedAuthEmailMasked: text(r.linked_auth_email_masked),
    linkedAuthConfirmed: r.linked_auth_confirmed === true,
    candidateEmailMasked: text(r.candidate_email_masked),
    authMatchCount: num(r.auth_match_count),
    authConfirmedCount: num(r.auth_confirmed_count),
    duplicateProfileCount: num(r.duplicate_profile_count),
    authIdHolderUid:
      typeof r.auth_id_holder_uid === 'number' ? String(r.auth_id_holder_uid) : undefined,
    status: text(r.status) ?? 'conflict',
    repairAction: text(r.repair_action) ?? 'none',
    repairSafe: r.repair_safe === true,
    explanation:
      text(r.explanation) ??
      'Estado de vínculo não conclusivo. Nada foi alterado.',
    createdAt: time(r.created_at),
    lastSeenAt: time(r.last_seen_at),
    banned: r.banned === true,
    panelRevoked: r.panel_revoked === true,
    actorUid: typeof r.actor_uid === 'number' ? String(r.actor_uid) : undefined,
    sessionEmailMasked: text(r.session_email_masked),
    sessionConfirmed:
      typeof r.session_confirmed === 'boolean' ? r.session_confirmed : undefined,
    sessionAuthSuffix: text(r.session_auth_suffix),
    canRepair: r.can_repair === true,
    repaired: r.repaired === true,
    alreadyOk: r.already_ok === true,
    repairActionDone: text(r.repair_action_done),
  };
}

/**
 * Identifica sessão/UID/e-mail/vínculo sem expor e-mail inteiro nem
 * auth_id inteiro. Só painel completo verificado (servidor confere).
 * Sem a 083, falha fechado e visível — nunca inventa diagnóstico.
 */
export async function diagnoseAccountLink(
  targetUid: string,
  byUid: string,
): Promise<AccountLinkResult> {
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return {
      ok: false,
      error: 'Diagnóstico de vínculo é só do painel completo (UID 1, 2 ou 3).',
    };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error: 'Falta a sessão verificada: entre com o Google para diagnosticar o vínculo.',
    };
  }
  try {
    const rpc = await sb.rpc('admin_account_link_diagnosis', {
      p_uid: Number(targetUid),
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return {
          ok: false,
          error: 'O diagnóstico de vínculo ainda não está ativo no servidor. Nada foi alterado.',
        };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(
          msg,
          'Não consegui diagnosticar o vínculo agora. Nada foi alterado.',
        ),
      };
    }
    const diagnosis = mapAccountLinkDiagnosis(rpc.data);
    return diagnosis
      ? { ok: true, diagnosis }
      : { ok: false, error: 'Diagnóstico veio incompleto do servidor. Nada foi alterado.' };
  } catch {
    return { ok: false, error: 'Não consegui diagnosticar o vínculo (sem rede?). Nada foi alterado.' };
  }
}

/**
 * Reparo seguro de vínculo: só UID 1 dono confirmado no servidor,
 * só com prova de e-mail confirmado único. Nunca deleta/reseta
 * conta nem troca UID; conflito volta como erro visível.
 */
export async function repairAccountLink(input: {
  targetUid: string;
  byUid: string;
  reason: string;
  confirmUid: string;
}): Promise<AccountLinkResult> {
  if (input.byUid !== '1') {
    return { ok: false, error: 'Reparo de vínculo é só do UID 1. Nada foi alterado.' };
  }
  if (input.confirmUid.trim() !== input.targetUid) {
    return { ok: false, error: 'Digite o UID alvo para confirmar o reparo. Nada foi alterado.' };
  }
  if (input.reason.trim().length < 3) {
    return { ok: false, error: 'Escreva o motivo do reparo para o Registro. Nada foi alterado.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error: 'Falta a sessão verificada do dono: entre com o Google para reparar o vínculo.',
    };
  }
  try {
    const rpc = await sb.rpc('admin_repair_account_link', {
      p_uid: Number(input.targetUid),
      p_reason: input.reason.trim().slice(0, 500),
      p_confirm_uid: Number(input.confirmUid),
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return {
          ok: false,
          error: 'O reparo de vínculo ainda não está ativo no servidor. Nada foi alterado.',
        };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied|dono confirmado/i.test(msg),
        error: friendlyPanelError(
          msg,
          'O servidor recusou o reparo. Nada foi alterado; confira o diagnóstico.',
        ),
      };
    }
    const diagnosis = mapAccountLinkDiagnosis(rpc.data);
    return diagnosis
      ? { ok: true, diagnosis }
      : { ok: false, error: 'Reparo sem confirmação completa do servidor. Confira o diagnóstico de novo.' };
  } catch {
    return { ok: false, error: 'Não consegui reparar o vínculo (sem rede?). Confira o diagnóstico antes de repetir.' };
  }
}

/** Perfil de um usuário pelo UID na nuvem. Null = sem Supabase/falha/sem perfil. */
export async function getProfileOnCloud(
  uid: string,
  opts?: { allowIncomplete?: boolean },
): Promise<CloudContact | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('uid', Number(uid))
      .maybeSingle();
    if (error || !data) return null;
    const contact = toCloudContact(data as DbProfileRow);
    // Colunas da migração 036 (pet/idade/país): consulta separada e
    // best-effort — antes da migração, falha em silêncio e o resto segue.
    try {
      let extra = await sb.from('profiles').select('pet_id,age,country,hide_age,pet_equipped,pet_aura,pet_display,fallou_star_until,terms_accepted_at').eq('uid', Number(uid)).maybeSingle();
      if (extra.error) extra = await sb.from('profiles').select('pet_id,age,country,hide_age,pet_equipped,pet_aura,pet_display,terms_accepted_at').eq('uid', Number(uid)).maybeSingle();
      if (extra.error) extra = await sb.from('profiles').select('pet_id,age,country,hide_age,pet_equipped,pet_aura,terms_accepted_at').eq('uid', Number(uid)).maybeSingle();
      if (extra.error) extra = await sb.from('profiles').select('pet_id,age,country,hide_age,terms_accepted_at').eq('uid', Number(uid)).maybeSingle();
      const row = extra.data as { pet_id?: string; age?: number | null; country?: string; hide_age?: boolean; pet_equipped?: string[] | null; pet_aura?: string | null; pet_display?: string | null; fallou_star_until?: string | null; terms_accepted_at?: string | null } | null;
      if (row) {
        contact.petId = row.pet_id && VALID_PET_IDS.has(row.pet_id) ? row.pet_id : undefined;
        if (Array.isArray(row.pet_equipped)) contact.petEquipped = petItemsByIds(row.pet_equipped).map((i) => i.id);
        if (row.pet_aura && VALID_PET_AURAS.has(row.pet_aura)) contact.petAura = row.pet_aura;
        if (row.pet_display && VALID_PET_DISPLAY_IDS.has(row.pet_display)) contact.petDisplayId = row.pet_display;
        const starUntil = row.fallou_star_until ? Date.parse(row.fallou_star_until) || 0 : 0;
        if (starUntil > Date.now()) contact.starUntil = starUntil;
        contact.country = row.country ?? undefined;
        contact.hideAge = row.hide_age === true;
        // Sem birth_date de terceiros: só a idade pronta, e só se a
        // pessoa não ocultou.
        if (!contact.hideAge) {
          // Idade calculada no banco (birth_date) vence a coluna age
          // congelada do cadastro (B6); age é só reserva sem RPC.
          const ageRpc = await sb.rpc('profile_public_age', { p_uid: Number(uid) });
          if (!ageRpc.error && typeof ageRpc.data === 'number') contact.age = ageRpc.data;
          else if (typeof row.age === 'number' && row.age >= 0 && row.age <= 120) contact.age = row.age;
        }
        contact.termsAcceptedAt = row.terms_accepted_at ? Date.parse(row.terms_accepted_at) || undefined : undefined;
        contact.profileComplete = isCompleteCloudProfile(
          contact,
          typeof row.age === 'number' ? row.age : undefined,
        );
      }
    } catch { /* migração 036 ainda não aplicada */ }
    if (!opts?.allowIncomplete && !isPublicCloudProfile(contact)) return null;
    return contact;
  } catch {
    return null;
  }
}

/**
 * Perfis de vários usuários numa consulta só (lista de conversas: antes
 * era 1 consulta por contato, em série). Só as colunas que a lista usa
 * (nome/foto/visual vestido). Null = sem Supabase/falha.
 */
export async function getProfilesOnCloud(uids: string[]): Promise<Map<string, CloudContact> | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const ids = [...new Set(uids.map(Number).filter(Number.isFinite))];
  if (ids.length === 0) return new Map();
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('uid,display_name,avatar_color,avatar_url,cover_photos,photo_removed_at,is_admin,equipped_frame,equipped_bubble')
      .in('uid', ids);
    if (error || !data) return null;
    return new Map((data as DbProfileRow[]).map((r) => [String(r.uid), toCloudContact(r)]));
  } catch {
    return null;
  }
}
 
/* ---------------- globo do Planeta: quem está online / novatos ---------------- */

/**
 * Usuários online de verdade no Planeta: quem está com o app aberto
 * agora (heartbeat last_seen_at recente), esteja ou não numa sala.
 * Antes só contava quem estava DENTRO de sala pública — quem estava
 * no app fora de sala, ou em sala privada, sumia do Planeta (bug
 * relatado por Gabriel em 2026-12-16: nenhum usuário aparecia).
 * Sala privada continua privada: a pessoa aparece online, mas sem
 * revelar em que sala está. Banido/cadastro incompleto fora.
 * Null = sem Supabase/falha.
 */
export const PLANET_ONLINE_WINDOW_MS = 3 * 60 * 1000;

export async function listOnlineUsers(): Promise<GlobeUser[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const since = new Date(Date.now() - PLANET_ONLINE_WINDOW_MS).toISOString();
    const [profilesRes, membersRes, roomsRes] = await Promise.all([
      sb.from('profiles').select(PROFILE_COLUMNS)
        .gte('last_seen_at', since)
        .order('last_seen_at', { ascending: false })
        .limit(100),
      sb.from('room_members').select('room_id,uid,joined_at').limit(500),
      sb.from('rooms').select('id,code,title,theme,owner_uid,is_public').eq('is_public', true).limit(100),
    ]);
    if (profilesRes.error) return null;
    const now = Date.now();
    const contacts = ((profilesRes.data ?? []) as DbProfileRow[]).map(toCloudContact);
    await attachPetIds(contacts);
    const byUid = new Map<number, GlobeUser>();
    for (const c of contacts) {
      if (c.banned || !isPublicCloudProfile(c)) continue;
      // Futuro além da tolerância de relógio não é online.
      if (!c.lastSeenAt || c.lastSeenAt - now > 60_000) continue;
      byUid.set(Number(c.uid), { ...c });
    }
    // Quem está em sala pública ganha o atalho da sala no globo;
    // sala privada nunca é revelada aqui.
    if (!membersRes.error && !roomsRes.error) {
      const rooms = (roomsRes.data ?? []) as { id: string; code: string; title: string; theme: string }[];
      const roomById = new Map(rooms.map((r) => [r.id, r]));
      const members = (membersRes.data ?? []) as { room_id: string; uid: number; joined_at?: string | null }[];
      for (const m of members) {
        const room = roomById.get(m.room_id);
        const user = byUid.get(m.uid);
        if (!room || !user) continue;
        if (!isFreshRoomPresence(m.joined_at, user.lastSeenAt, now)) continue;
        byUid.set(m.uid, { ...user, roomCode: room.code, roomName: room.title, roomTopic: room.theme });
      }
    }
    return [...byUid.values()];
  } catch {
    return null;
  }
}

/**
 * Contas mais recentes (aba Novatos): perfis ordenados pela criação,
 * mais novos primeiro. Null = sem Supabase/falha.
 */
export async function listRecentProfiles(limit = 50): Promise<CloudContact[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .order('created_at', { ascending: false })
      // Busca mais para sobrar Novatos completos depois do filtro.
      .limit(Math.min(200, limit * 3));
    if (error || !data) return null;
    const recent = await attachPetIds((data as DbProfileRow[]).map(toCloudContact).filter((c) => !c.banned));
    return recent.filter(isPublicCloudProfile).slice(0, limit);
  } catch {
    return null;
  }
}

interface DbMomentRow {
  id: string;
  uid: number;
  display_name: string;
  avatar_color: string | null;
  avatar_url: string | null;
  body: string;
  image_url: string | null;
  created_at: string;
  /** Soft-delete pela staff — migração 020. */
  hidden_at?: string | null;
  /** Stories (migração 059): kind/media_type/expires_at. */
  kind?: string | null;
  media_type?: string | null;
  expires_at?: string | null;
  hidden_by?: number | null;
  hidden_reason?: string | null;
}

function toMomentPost(
  r: DbMomentRow,
  likes: number,
  comments: import('./social').MomentComment[],
  likedByMe = false,
): import('./social').MomentPost {
  return {
    id: r.id,
    uid: String(r.uid),
    authorName: safeDisplayName(r.display_name, String(r.uid), 20),
    authorColor: safeColor(r.avatar_color),
    authorAvatarUrl: safeImageUrl(r.avatar_url),
    text: cleanText(r.body, 500),
    imageUrl: safeImageUrl(r.image_url),
    at: Date.parse(r.created_at) || Date.now(),
    likes,
    likedByMe,
    views: 0,
    comments,
    hidden: Boolean(r.hidden_at),
    kind: r.kind === 'story' ? 'story' : 'moment',
    mediaType: (['image', 'video', 'audio', 'text'].includes(r.media_type ?? '')
      ? r.media_type
      : safeImageUrl(r.image_url) ? 'image' : 'text') as import('./social').MomentPost['mediaType'],
    expiresAt: r.expires_at ? Date.parse(r.expires_at) || undefined : undefined,
    hiddenAt: r.hidden_at ? Date.parse(r.hidden_at) || undefined : undefined,
    hiddenBy: r.hidden_by != null ? String(r.hidden_by) : undefined,
  };
}

/** Linha da tabela moment_comments (migração 017). */
interface DbMomentCommentRow {
  id: string;
  post_id: string;
  uid: number;
  display_name: string;
  body: string;
  created_at: string;
}

/** Posts de Momentos da nuvem (mais recentes primeiro). Null = sem Supabase/falha. */
export async function listMomentsOnCloud(
  myUid?: string,
  limit = 100,
): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Posts removidos pela staff (soft-delete, migração 020) fora do feed.
    // Sem a coluna hidden_at (migração ainda não aplicada), a consulta
    // falha e repete sem o filtro — o feed nunca quebra por isso.
    // Filtro ANTES do limite (S7): stories recentes não engolem o feed.
    // kind null (posts pré-059) continua sendo Momento.
    let { data, error } = await sb
      .from('moments_posts')
      .select('*')
      .is('hidden_at', null)
      .or('kind.is.null,kind.neq.story')
      .order('created_at', { ascending: false })
      .limit(Math.min(200, Math.max(1, limit)));
    if (error) {
      const retry = await sb
        .from('moments_posts')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(Math.min(200, Math.max(1, limit)));
      data = retry.data;
      error = retry.error;
    }
    if (error || !data) return null;
    const rows = (data as DbMomentRow[]).filter((r) => !r.hidden_at && r.kind !== 'story');
    const likeCounts = new Map<string, number>();
    const likedByMeIds = new Set<string>();
    if (rows.length > 0) {
      const { data: likes, error: likesError } = await sb
        .from('moment_likes')
        .select('post_id,uid')
        .in('post_id', rows.map((r) => r.id));
      if (likesError) logDbError('curtidas dos Momentos não carregaram', likesError);
      for (const l of (likes ?? []) as { post_id: string; uid: number }[]) {
        likeCounts.set(l.post_id, (likeCounts.get(l.post_id) ?? 0) + 1);
        if (myUid && String(l.uid) === myUid) likedByMeIds.add(l.post_id);
      }
    }
    // Comentários da nuvem (migração 017): sem a tabela, o feed volta
    // com comentários vazios e o app segue com os locais (best-effort).
    const commentsByPost = await listMomentCommentsMap(rows.map((r) => r.id));
    return rows.map((r) =>
      toMomentPost(r, likeCounts.get(r.id) ?? 0, commentsByPost.get(r.id) ?? [], likedByMeIds.has(r.id)),
    );
  } catch {
    return null;
  }
}

/**
 * IDs dos posts removidos pela staff (soft-delete, migração 020). O feed
 * usa para esconder também o espelho local do post removido. Sem a
 * coluna/migração, devolve lista vazia e o feed segue como antes.
 */
export async function listHiddenMomentIdsOnCloud(): Promise<string[]> {
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb
      .from('moments_posts')
      .select('id')
      .not('hidden_at', 'is', null)
      .order('hidden_at', { ascending: false })
      .limit(1000);
    if (error || !data) return [];
    return (data as { id: string }[]).map((r) => r.id);
  } catch {
    return [];
  }
}

/**
 * Posts de um usuário para o painel /pn (inclui os já removidos, marcados
 * com hidden — a staff vê o estado e pode restaurar). Null = sem
 * Supabase/falha.
 */
/** Momentos visíveis de UMA pessoa (perfil, S8): consulta por uid, sem depender da janela do feed. */
export async function listVisibleMomentsByUserOnCloud(uid: string, limit = 100): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('moments_posts').select('*')
      .eq('uid', Number(uid)).is('hidden_at', null).or('kind.is.null,kind.neq.story')
      .order('created_at', { ascending: false }).limit(Math.min(200, Math.max(1, limit)));
    if (error || !data) return null;
    return (data as DbMomentRow[]).filter((r) => !r.hidden_at && r.kind !== 'story').map((r) => toMomentPost(r, 0, []));
  } catch { return null; }
}

export async function listMomentsByUserOnCloud(
  uid: string,
): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('moments_posts')
      .select('*')
      .eq('uid', Number(uid))
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !data) return null;
    return (data as DbMomentRow[]).map((r) => toMomentPost(r, 0, []));
  } catch {
    return null;
  }
}

/**
 * Quem pode ocultar/restaurar um Momento (conferido NA FUNÇÃO, não só
 * na UI do painel — check-up 30):
 * - o AUTOR sempre pode ocultar/restaurar o próprio Momento (inclusive
 *   o UID 1 no dele);
 * - Momento do UID 1 nunca é ocultado/restaurado por outra pessoa,
 *   nem por staff 2/3;
 * - staff limitada (UID 4–50) só mexe em Momento de usuário comum
 *   (autor fora de 1–50) — foto/Momento é o limite dela;
 * - painel completo (UID 1–3) mexe nos demais, como a UI do /pn já
 *   decidia (alvo ≠ UID 1 e ≠ si mesmo pelo painel; si mesmo entra
 *   pelo caminho de autor acima).
 * Autor desconhecido/ator inválido/sem acesso confirmado = recusa.
 * Isto é a trava do cliente honesto: a RPC admin_set_moment_hidden
 * (migração 025) confere a sessão verificada no servidor e hoje só
 * aceita staff 1–50 — autor comum e o próprio UID 1 ainda dependem de
 * a RPC passar a aceitar o autor da sessão para a escrita valer.
 */
async function canSetMomentHidden(postId: string, byUid: string): Promise<boolean> {
  const actor = canonicalUid(byUid);
  if (actor === null) return false;
  const sb = getSupabase();
  if (!sb || !postId || postId.startsWith('local-')) return false;
  try {
    const { data, error } = await sb
      .from('moments_posts')
      .select('uid')
      .eq('id', postId)
      .maybeSingle();
    if (error || !data) return false;
    const author = canonicalUid((data as { uid: number }).uid);
    if (author === null) return false;
    if (actor === author) return true;
    if (author === 1) return false;
    const access = await resolveAdminPanelAccess(String(actor));
    if (!access) return false;
    if (access === 'limited') return author > 50;
    return true;
  } catch {
    return false;
  }
}

async function setMomentHiddenOnCloud(
  postId: string,
  byUid: string,
  hidden: boolean,
  reason?: string,
): Promise<boolean> {
  if (!(await canSetMomentHidden(postId, byUid))) return false;
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const rpc = await sb.rpc('admin_set_moment_hidden', {
      p_post_id: postId,
      p_hidden: hidden,
      p_reason: hidden ? (reason?.slice(0, 300) ?? null) : null,
    });
    if (!rpc.error) return rpc.data === true;
    // Fail-closed (auditoria 2026-12-13): sem a RPC, NÃO escreve direto
    // na tabela — o caminho antigo furava a sessão verificada da staff.
    return false;
  } catch {
    return false;
  }
}

/**
 * Remove um post do Momento (soft-delete, migração 020): marca hidden e
 * ele some do feed para todo mundo, com curtidas/comentários junto da
 * exibição. Não apaga a linha — a migração 019 tirou o DELETE de
 * propósito e o soft-delete é reversível. False = sem permissão (autor/
 * hierarquia conferidos em canSetMomentHidden), sem migração, falha ou
 * já removido.
 */
export async function hideMomentOnCloud(
  postId: string,
  byUid: string,
  reason?: string,
): Promise<boolean> {
  return setMomentHiddenOnCloud(postId, byUid, true, reason);
}

/** Restaura um Momento ocultado (mesma conferência de autor/hierarquia). */
export async function restoreMomentOnCloud(postId: string, byUid: string): Promise<boolean> {
  return setMomentHiddenOnCloud(postId, byUid, false);
}

/** Comentários da nuvem para vários posts de uma vez (post_id → lista).
 * Devolve mapa vazio quando sem Supabase, sem a tabela ou sem posts. */
async function listMomentCommentsMap(
  postIds: string[],
): Promise<Map<string, import('./social').MomentComment[]>> {
  const map = new Map<string, import('./social').MomentComment[]>();
  const sb = getSupabase();
  if (!sb || postIds.length === 0) return map;
  try {
    const { data, error } = await sb
      .from('moment_comments')
      .select('*')
      .in('post_id', postIds)
      .order('created_at', { ascending: true })
      .limit(1000);
    if (error || !data) return map;
    for (const r of data as DbMomentCommentRow[]) {
      const list = map.get(r.post_id) ?? [];
      list.push({
        id: r.id,
        uid: String(r.uid),
        name: safeDisplayName(r.display_name, String(r.uid), 20),
        text: cleanText(r.body, 500),
        at: Date.parse(r.created_at) || Date.now(),
      });
      map.set(r.post_id, list);
    }
  } catch {
    // sem a tabela (migração 017 ainda não aplicada): comentários vazios
  }
  return map;
}

/**
 * Grava um comentário na nuvem e devolve a linha salva (com o id da
 * nuvem). Null = sem Supabase, sem a tabela (migração 017) ou post
 * só-local — quem chama mantém o comentário só no aparelho.
 */
export async function addMomentCommentOnCloud(
  postId: string,
  uid: string,
  displayName: string,
  body: string,
): Promise<import('./social').MomentComment | null> {
  const sb = getSupabase();
  if (!sb || postId.startsWith('local-')) return null;
  try {
    const { data, error } = await sb
      .from('moment_comments')
      .insert({
        post_id: postId,
        uid: Number(uid),
        display_name: displayName,
        body: body.slice(0, 200),
      })
      .select('*')
      .single();
    if (error || !data) return null;
    const r = data as DbMomentCommentRow;
    return {
      id: r.id,
      uid: String(r.uid),
      name: safeDisplayName(r.display_name, String(r.uid), 20),
      text: cleanText(r.body, 500),
      at: Date.parse(r.created_at) || Date.now(),
    };
  } catch {
    return null;
  }
}

/** Cria o post na nuvem e devolve o id. Null = sem Supabase/falha. */
export async function createMomentOnCloud(
  author: { uid: string; name: string; color: string; avatarUrl?: string },
  text: string,
  imageUrl?: string,
): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Idem visitantes: post novo de aparelho com a foto removida ainda
    // local não ressuscita o retrato nos Momentos.
    const avatarUrl =
      author.avatarUrl && isPhotoRemovalActive(await getPhotoRemovalStatus(author.uid))
        ? null
        : (safeImageUrl(author.avatarUrl) ?? null);
    const { data, error } = await sb
      .from('moments_posts')
      .insert({
        uid: Number(author.uid),
        display_name: author.name,
        avatar_color: author.color,
        avatar_url: avatarUrl,
        body: text,
        image_url: safeImageUrl(imageUrl) ?? null,
      })
      .select('id')
      .single();
    if (error || !data) return null;
    return (data as { id: string }).id;
  } catch {
    return null;
  }
}


/** Stories vivos na nuvem (migração 059). Null = sem Supabase/059/falha. */
export async function listStoriesOnCloud(myUid?: string): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('moments_posts')
      .select('*')
      .eq('kind', 'story')
      .eq('media_type', 'image')
      .not('image_url', 'is', null)
      .is('hidden_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !data) return null;
    const rows = (data as DbMomentRow[]).filter((r) => !r.hidden_at && r.media_type === 'image' && Boolean(r.image_url));
    const posts = rows.map((r) => toMomentPost(r, 0, [], false));
    // Visualizações dos MEUS stories (quem viu) — best-effort.
    if (myUid) {
      const mine = posts.filter((p) => p.uid === myUid).map((p) => p.id);
      if (mine.length > 0) {
        const { data: views } = await sb.from('story_views').select('post_id,uid').in('post_id', mine);
        for (const v of (views ?? []) as { post_id: string; uid: number }[]) {
          const post = posts.find((p) => p.id === v.post_id);
          if (post && String(v.uid) !== myUid) post.views += 1;
        }
      }
    }
    return posts;
  } catch {
    return null;
  }
}

export async function createStoryOnCloud(
  author: { uid: string; name: string; color: string; avatarUrl?: string },
  _text: string,
  mediaUrl: string | undefined,
  mediaType: 'image',
): Promise<string | null> {
  const sb = getSupabase();
  const storyImageUrl = safeImageUrl(mediaUrl);
  if (!sb || mediaType !== 'image' || !storyImageUrl
      || /\/video\//i.test(storyImageUrl) || /\.gif(?:$|[?#])/i.test(storyImageUrl)) return null;
  try {
    const avatarUrl =
      author.avatarUrl && isPhotoRemovalActive(await getPhotoRemovalStatus(author.uid))
        ? null
        : (safeImageUrl(author.avatarUrl) ?? null);
    const { data, error } = await sb
      .from('moments_posts')
      .insert({
        uid: Number(author.uid), display_name: author.name,
        avatar_color: author.color, avatar_url: avatarUrl,
        body: '', image_url: storyImageUrl,
        kind: 'story', media_type: mediaType,
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      })
      .select('id')
      .single();
    if (error || !data) return null;
    return (data as { id: string }).id;
  } catch {
    return null;
  }
}

/** Marca que vi um story (quem viu, migração 059). Best-effort. */
export async function markStoryViewOnCloud(postId: string, myUid: string): Promise<void> {
  const sb = getSupabase();
  if (!sb || postId.startsWith('local-')) return;
  try {
    await sb.from('story_views').upsert(
      { post_id: postId, uid: Number(myUid) },
      { onConflict: 'post_id,uid', ignoreDuplicates: true },
    );
  } catch { /* sem 059: visto fica só neste aparelho */ }
}

/**
 * Curte/descurte um post na nuvem. True = nuvem confirmou (ou o estado
 * já era esse); false = falhou e quem chama desfaz o otimismo local.
 */
export async function likeMomentOnCloud(
  postId: string,
  myUid: string,
  liked: boolean,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  if (postId.startsWith('local-')) return true; // post só-local: nada a sincronizar
  try {
    if (liked) {
      const { error } = await sb
        .from('moment_likes')
        .upsert({ post_id: postId, uid: Number(myUid) }, { onConflict: 'post_id,uid', ignoreDuplicates: true });
      return !error;
    }
    const { error } = await sb
      .from('moment_likes')
      .delete()
      .eq('post_id', postId)
      .eq('uid', Number(myUid));
    return !error;
  } catch {
    return false;
  }
}

/**
 * Autor apaga o PRÓPRIO post na nuvem, só pela RPC delete_own_moment
 * (migração 049): sessão verificada do dono (auth_id ou e-mail
 * confirmado igual ao do perfil) ou staff verificada UID 1–3, nunca o
 * post do UID 1 por outra pessoa. Sem DELETE direto de reserva: o RLS
 * não tem DELETE em moments_posts e um reserva amarrado ao UID
 * declarado (sem prova) viraria brecha se o RLS abrisse um dia.
 * Idempotente no servidor: post que já sumiu devolve true.
 * Antes da 049 ser aplicada, a RPC não existe e devolvemos false —
 * quem chama esconde no aparelho (lápide local) e avisa com
 * honestidade, sem fingir que sumiu para todo mundo. Conta sem sessão
 * verificada (não vinculada) também recebe false até vincular.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function deleteOwnMomentOnCloud(postId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !UUID_RE.test(postId)) return false;
  try {
    const rpc = await sb.rpc('delete_own_moment', { p_post_id: postId });
    return !rpc.error && rpc.data === true;
  } catch {
    return false;
  }
}

/**
 * Autor apaga o PRÓPRIO comentário (mesma regra do post acima, RPC
 * delete_own_moment_comment da migração 049). Comentário recém-enviado
 * ainda tem id local neste aparelho: a cópia da nuvem tem outro id, por
 * isso id fora do formato uuid devolve false (aviso honesto) e, ao
 * recarregar o feed, o comentário volta com o id da nuvem e aí apaga.
 */
export async function deleteOwnMomentCommentOnCloud(commentId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !UUID_RE.test(commentId)) return false;
  try {
    const rpc = await sb.rpc('delete_own_moment_comment', { p_comment_id: commentId });
    return !rpc.error && rpc.data === true;
  } catch {
    return false;
  }
}

/** Salva o progresso do dia na nuvem (upsert por uid+dia). Best-effort. */
export async function saveDayProgressOnCloud(
  uid: string,
  p: import('./social').DayProgress,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !uid) return;
  try {
    const { error } = await sb.from('daily_tasks').upsert(
      {
        uid: Number(uid),
        day: p.date,
        messages_sent: p.messagesSent,
        stage_seconds: p.stageSeconds,
        ludo_games: p.ludoGames,
        hearts: p.hearts,
        claimed: p.claimed,
      },
      { onConflict: 'uid,day' },
    );
    if (error) logDbError('progresso do dia não sincronizado', error);
  } catch (e) {
    logDbError('progresso do dia não sincronizado', e);
  }
}

/** Presentes recebidos por mim (do gifts_log, com o nome de quem enviou). */
export async function listReceivedGiftsOnCloud(
  myUid: string,
): Promise<
  { giftId: string; giftName: string; price: number; fromName: string; at: number }[] | null
> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('gifts_log')
      .select('gift_id,amount,from_uid,created_at')
      .eq('to_uid', Number(myUid))
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !data) return null;
    const rows = data as { gift_id: string; amount: number; from_uid: number; created_at: string }[];
    const names = await contactsByUids([...new Set(rows.map((r) => r.from_uid))]);
    return rows.map((r) => ({
      giftId: r.gift_id,
      // Nome de verdade do catálogo ("Rosa"), não o id cru ("rose").
      giftName: GIFT_CATALOG.find((g) => g.id === r.gift_id)?.name ?? r.gift_id,
      price: r.amount,
      fromName: names.get(r.from_uid)?.name ?? `UID ${r.from_uid}`,
      at: Date.parse(r.created_at) || Date.now(),
    }));
  } catch {
    return null;
  }
}

/** Salas em que eu já entrei (room_members), com título e código. */
export async function listJoinedRoomsOnCloud(
  myUid: string,
): Promise<{ dbId: string; code: string; name: string }[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('room_members')
      .select('room_id')
      .eq('uid', Number(myUid));
    if (error || !data) return null;
    const ids = [...new Set((data as { room_id: string }[]).map((r) => r.room_id))];
    if (ids.length === 0) return [];
    const { data: rooms, error: roomsError } = await sb.from('rooms').select('id,code,title').in('id', ids);
    if (roomsError) {
      logDbError('salas participadas não carregaram', roomsError);
      return null;
    }
    return ((rooms ?? []) as { id: string; code: string; title: string }[]).map((r) => ({
      dbId: r.id,
      code: r.code,
      name: r.title,
    }));
  } catch {
    return null;
  }
}

/** Última mensagem do chat de uma sala (para a prévia da conversa). */
export async function getLastRoomMessageOnCloud(
  roomId: string,
): Promise<{ from: string; text: string; at: number; audioUrl?: string; audioDuration?: number } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('messages')
      .select('display_name,body,created_at,audio_url,audio_duration')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      display_name: string;
      body: string;
      created_at: string;
      audio_url?: string | null;
      audio_duration?: number | null;
    };
    const audioUrl = safeAudioUrl(row.audio_url);
    return {
      from: cleanText(row.display_name, 20, 'Usuário'),
      text: cleanText(row.body, 200),
      at: Date.parse(row.created_at) || Date.now(),
      audioUrl,
      audioDuration:
        audioUrl && row.audio_duration != null
          ? Math.min(120, Math.max(0, Math.round(Number(row.audio_duration) || 0)))
          : undefined,
    };
  } catch {
    return null;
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
  try {
    const channel = sb
      .channel(uniqueChannelTopic('fallou-rooms'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => onChange())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members' }, () => onChange())
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onSubscribed?.(true);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
      });
    return () => {
      void sb.removeChannel(channel);
    };
  } catch {
    onSubscribed?.(false);
    return () => undefined;
  }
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
  try {
    const channel = sb
      .channel(uniqueChannelTopic(`fallou-chat-${roomId}`))
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const msg = toChatMessage(payload.new as DbMessageRow);
          if (msg) onInsert(msg);
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') onSubscribed?.(true);
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onSubscribed?.(false);
      });
    return () => {
      void sb.removeChannel(channel);
    };
  } catch {
    onSubscribed?.(false);
    return () => undefined;
  }
}

/* ---------------- painel de ADM retirado/devolvido (migração 024) ----------------
 * O estado mora no perfil na nuvem (panel_revoked_*): conta, UID e TAG
 * não mudam — só o acesso ao painel /pn e às ações de staff. A escrita
 * NÃO é update direto: roda na função SQL set_admin_panel_revoked
 * (SECURITY DEFINER, sessão Google verificada de UID 1–3, hierarquia
 * conferida no servidor) e uma trigger impede mudar essas colunas por
 * API direta — o ADM revogado não se devolve o painel sozinho, e
 * ninguém revoga/restaura painel alheio com a anon key.
 * O painel do UID 1 é intocável: cliente recusa, função recusa e a
 * trigger recusa gravar revogação nele.
 *
 * Leitura é fail-closed para UID 2–50: se não der para confirmar o
 * estado na nuvem (sem rede/sem a migração 024), o painel não abre e a
 * ação sensível não roda. O UID 1 nunca depende dessa leitura. */

export interface AdminPanelState {
  uid: string;
  /** true = estado confirmado na nuvem; false = não deu para confirmar. */
  known: boolean;
  revoked: boolean;
  revokedAt?: number;
  revokedBy?: string;
  reason?: string;
}

/** Estado do painel de um ADM na nuvem. UID 1: sempre ativo e confirmado. */
export async function getAdminPanelState(uid: string): Promise<AdminPanelState> {
  const clean = String(uid);
  if (isAppOwner(clean)) return { uid: clean, known: true, revoked: false };
  if (!baseAdminPanelAccess(clean)) return { uid: clean, known: true, revoked: false };
  const sb = getSupabase();
  if (!sb) return { uid: clean, known: false, revoked: false };
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('panel_revoked_at,panel_revoked_by,panel_revoked_reason')
      .eq('uid', Number(clean))
      .maybeSingle();
    if (error || !data) return { uid: clean, known: false, revoked: false };
    const row = data as {
      panel_revoked_at: string | null;
      panel_revoked_by: number | null;
      panel_revoked_reason: string | null;
    };
    return {
      uid: clean,
      known: true,
      revoked: Boolean(row.panel_revoked_at),
      revokedAt: row.panel_revoked_at ? Date.parse(row.panel_revoked_at) || undefined : undefined,
      revokedBy: row.panel_revoked_by != null ? String(row.panel_revoked_by) : undefined,
      reason: row.panel_revoked_reason ?? undefined,
    };
  } catch {
    return { uid: clean, known: false, revoked: false };
  }
}

/**
 * Acesso efetivo ao painel agora: nível pelo UID + revogação conferida
 * na nuvem. UID 1 = completo sempre. UID 2–50 revogado ou sem
 * confirmação = sem painel (fail-closed).
 */
export async function resolveAdminPanelAccess(
  uid: string,
): Promise<AdminPanelAccess | null> {
  if (isAppOwner(uid)) return 'full';
  const base = baseAdminPanelAccess(uid);
  if (!base) return null;
  const state = await getAdminPanelState(uid);
  if (!state.known || state.revoked) return null;
  return base;
}

/** Trava das ações sensíveis do cliente honesto (painel/moderação). */
export async function actorHasPanelAccess(
  byUid: string,
  required: AdminPanelAccess,
): Promise<boolean> {
  const access = await resolveAdminPanelAccess(byUid);
  if (!access) return false;
  return required === 'limited' || access === 'full';
}

export type PanelRevocationResult =
  | { ok: true; state: AdminPanelState }
  | { ok: false; error: string };

/**
 * Tira (revoked=true) ou devolve (revoked=false) o painel de um ADM
 * (UID 2–50) pela função SQL da migração 024. Hierarquia: UID 2/3 só
 * mexem em UID 4–50; só o UID 1 mexe em UID 2/3; ninguém mexe no
 * próprio painel; o painel do UID 1 nunca é retirado.
 */
export async function setAdminPanelRevokedOnCloud(input: {
  targetUid: string;
  revoked: boolean;
  reason?: string;
  byUid: string;
}): Promise<PanelRevocationResult> {
  if (isAppOwner(input.targetUid)) {
    return { ok: false, error: 'O painel do UID 1 nunca pode ser retirado.' };
  }
  if (!canManageAdminPanel(input.byUid, input.targetUid)) {
    return {
      ok: false,
      error:
        'Sem permissão para isso: UID 2/3 só tiram/devolvem painel de UID 4–50, só o UID 1 mexe no painel do UID 2 e 3, e ninguém mexe no próprio painel.',
    };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  try {
    const { data, error } = await sb.rpc('set_admin_panel_revoked', {
      p_target_uid: Number(input.targetUid),
      p_revoked: input.revoked,
      p_reason: input.revoked ? input.reason?.trim().slice(0, 500) || null : null,
    });
    if (error) {
      const msg = (error as { message?: string }).message ?? '';
      if (/does not exist|schema cache|Could not find/i.test(msg)) {
        return {
          ok: false,
          error: 'Tirar/devolver painel não está ativo no servidor. Nada foi feito.',
        };
      }
      if (/permission denied/i.test(msg)) {
        return {
          ok: false,
          error:
            'Sem sessão verificada: tirar/devolver painel exige entrar com o Google (conta UID 1–3). Conta só de e-mail local não consegue.',
        };
      }
      return { ok: false, error: friendlyPanelError(msg, 'Não consegui mudar o painel. Nada foi feito; tente de novo.') };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          target_uid?: number;
          revoked?: boolean;
          revoked_at?: string | null;
          revoked_by?: number | null;
          reason?: string | null;
        }
      | null;
    return {
      ok: true,
      state: {
        uid: String(row?.target_uid ?? input.targetUid),
        known: true,
        revoked: row?.revoked === true,
        revokedAt: row?.revoked_at ? Date.parse(row.revoked_at) || undefined : undefined,
        revokedBy: row?.revoked_by != null ? String(row.revoked_by) : undefined,
        reason: row?.reason ?? undefined,
      },
    };
  } catch {
    return { ok: false, error: 'Não consegui mudar o painel. Tente de novo.' };
  }
}

/* ---------------- banimento + entregas do painel /pn (migração 020) ---------------- */

export interface BanInfo {
  uid: string;
  bannedAt: number;
  /** Fim da suspensão (ms). Undefined/null = banimento permanente. */
  bannedUntil?: number | null;
  reason: string;
  bannedBy?: string;
  /** Protocolo do banimento, ex.: "FL-98412" (tela mostra "#FL-98412"). */
  protocol?: string;
}

/**
 * Estado de ban do usuário (colunas banned_* em profiles, migração 020).
 * Null = não banido, sem Supabase ou sem a migração — sem as colunas a
 * consulta falha e o app segue normal (ninguém é expulso por engano).
 */
export async function getBanStatus(uid: string): Promise<BanInfo | null> {
  if (isAppOwner(uid)) return null; // o dono do app nunca está banido
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('banned_at,banned_until,ban_reason,banned_by,ban_protocol')
      .eq('uid', Number(uid))
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      banned_at: string | null;
      banned_until: string | null;
      ban_reason: string | null;
      banned_by: number | null;
      ban_protocol: string | null;
    };
    if (!row.banned_at) return null;
    const bannedUntil = row.banned_until ? Date.parse(row.banned_until) || null : null;
    // Suspensão vencida libera sozinha: ninguém precisa desbanir na mão.
    if (bannedUntil != null && bannedUntil <= Date.now()) return null;
    return {
      uid: String(uid),
      bannedAt: Date.parse(row.banned_at) || Date.now(),
      bannedUntil,
      reason: row.ban_reason ?? '',
      bannedBy: row.banned_by != null ? String(row.banned_by) : undefined,
      protocol: row.ban_protocol ?? undefined,
    };
  } catch {
    return null;
  }
}

export type BanResult =
  | { ok: true; info: BanInfo }
  | { ok: false; error: string; needsGoogle?: boolean };

export type UnbanResult =
  | { ok: true }
  | { ok: false; error: string; needsGoogle?: boolean };

/**
 * Bane/suspende um usuário (painel /pn): grava data/hora, motivo, quem
 * baniu, duração e protocolo. `durationDays` null/undefined = permanente
 * EXPLÍCITO; com dias (inteiro positivo), a suspensão vence sozinha.
 * Duração inválida (0, negativa, fracionária, NaN) é recusada aqui —
 * nunca vira permanente por erro (check-up 2026-12-16, item 66).
 */
export async function setBanOnCloud(
  uid: string,
  reason: string,
  byUid: string,
  durationDays?: number | null,
): Promise<BanResult> {
  if (isAppOwner(uid)) {
    return { ok: false, error: 'O UID 1 é o dono do app e nunca pode ser banido.' };
  }
  if (durationDays != null && (!Number.isInteger(durationDays) || durationDays <= 0)) {
    return {
      ok: false,
      error: 'Duração do banimento inválida. Escolha os dias ou permanente; nada foi feito.',
    };
  }
  if (!reason.trim()) {
    return { ok: false, error: 'Digite o motivo do banimento. Nada foi feito.' };
  }
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'Seu acesso ao painel não foi confirmado na nuvem. Nada foi feito.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error:
        'Falta a sessão verificada: entre com o Google (UID 1, 2 ou 3) para banir. Conta só de e-mail local não consegue banir (trava de segurança).',
    };
  }
  const bannedAt = Date.now();
  try {
    // Migração 025: ban só pela função com sessão Google verificada
    // (UID 1–3, painel ativo, hierarquia).
    const rpc = await sb.rpc('admin_set_ban', {
      p_target_uid: Number(uid),
      p_reason: reason.slice(0, 500),
      // Já validado acima: inteiro positivo ou null (permanente explícito).
      p_duration_days: durationDays ?? null,
    });
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as {
        banned_at?: string;
        banned_until?: string | null;
        ban_reason?: string;
        banned_by?: number;
        ban_protocol?: string;
      } | null;
      if (!row) {
        return { ok: false, error: 'O banimento não foi registrado na nuvem. Tente de novo.' };
      }
      return {
        ok: true,
        info: {
          uid: String(uid),
          bannedAt: row.banned_at ? Date.parse(row.banned_at) || bannedAt : bannedAt,
          bannedUntil: row.banned_until ? Date.parse(row.banned_until) || null : null,
          reason: row.ban_reason ?? reason.slice(0, 500),
          bannedBy: row.banned_by != null ? String(row.banned_by) : String(byUid),
          protocol: row.ban_protocol ?? undefined,
        },
      };
    }
    // Fail-closed (auditoria 2026-12-13): sem a RPC, NÃO escreve direto
    // na tabela — o caminho antigo furava a sessão verificada da staff.
    if (rpcMissing(rpc.error)) {
      return { ok: false, error: 'O banimento pelo painel não está ativo no servidor. Nada foi feito.' };
    }
    const msg = (rpc.error as { message?: string }).message ?? '';
    return {
      ok: false,
      needsGoogle: /sessão verificada|permission denied/i.test(msg),
      error: friendlyPanelError(msg, 'Não consegui banir. Nada foi feito; tente de novo.'),
    };
  } catch {
    return { ok: false, error: 'Não consegui banir (sem rede?). Confira a internet e tente de novo.' };
  }
}

/** Desbane: limpa todas as colunas de ban (inclusive duração/protocolo). */
export async function clearBanOnCloud(uid: string, byUid: string): Promise<UnbanResult> {
  if (isAppOwner(uid)) {
    return { ok: false, error: 'O UID 1 é o dono do app e nunca pode ser banido.' };
  }
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'Seu acesso ao painel não foi confirmado na nuvem. Nada foi feito.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error:
        'Falta a sessão verificada: entre com o Google (UID 1, 2 ou 3) para desbanir. Conta só de e-mail local não consegue desbanir (trava de segurança).',
    };
  }
  try {
    const rpc = await sb.rpc('admin_clear_ban', { p_target_uid: Number(uid) });
    if (!rpc.error) {
      return rpc.data === true
        ? { ok: true }
        : { ok: false, error: 'Esse usuário não estava banido na nuvem.' };
    }
    // Fail-closed (auditoria 2026-12-13): sem a RPC, NÃO escreve direto
    // na tabela — o caminho antigo furava a sessão verificada da staff.
    if (rpcMissing(rpc.error)) {
      return { ok: false, error: 'O desbanimento pelo painel não está ativo no servidor. Nada foi feito.' };
    }
    const msg = (rpc.error as { message?: string }).message ?? '';
    return {
      ok: false,
      needsGoogle: /sessão verificada|permission denied/i.test(msg),
      error: friendlyPanelError(msg, 'Não consegui desbanir. Nada foi feito; tente de novo.'),
    };
  } catch {
    return { ok: false, error: 'Não consegui desbanir (sem rede?). Confira a internet e tente de novo.' };
  }
}

export interface BannedUser extends BanInfo {
  name: string;
  color: string;
  avatarUrl?: string;
}

/**
 * Lista de banidos/suspensos ATIVOS para o painel /pn (mais recentes
 * primeiro). Suspensão vencida não aparece: já liberou sozinha.
 */
export async function listBannedUsers(): Promise<BannedUser[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Expirados fora ANTES do limite (item 83): filtrar depois do
    // limit(100) escondia banido ativo atrás de suspensões vencidas.
    const nowIso = new Date().toISOString();
    const { data, error } = await sb
      .from('profiles')
      .select(
        'uid,display_name,avatar_color,avatar_url,banned_at,banned_until,ban_reason,banned_by,ban_protocol',
      )
      .not('banned_at', 'is', null)
      .neq('uid', 1)
      .or(`banned_until.is.null,banned_until.gt.${nowIso}`)
      .order('banned_at', { ascending: false })
      .limit(100);
    if (error || !data) return null;
    interface BannedRow {
      uid: number;
      display_name: string;
      avatar_color: string | null;
      avatar_url: string | null;
      banned_at: string;
      banned_until: string | null;
      ban_reason: string | null;
      banned_by: number | null;
      ban_protocol: string | null;
    }
    const now = Date.now();
    return (data as BannedRow[])
      .filter((row) => !isAppOwner(row.uid))
      .map((row) => ({
        uid: String(row.uid),
        name: safeDisplayName(row.display_name, String(row.uid), 20),
        color: row.avatar_color ?? '#8b5cf6',
        avatarUrl: safeImageUrl(row.avatar_url),
        bannedAt: Date.parse(row.banned_at) || 0,
        bannedUntil: row.banned_until ? Date.parse(row.banned_until) || null : null,
        reason: row.ban_reason ?? '',
        bannedBy: row.banned_by != null ? String(row.banned_by) : undefined,
        protocol: row.ban_protocol ?? undefined,
      }))
      .filter((u) => u.bannedUntil == null || u.bannedUntil > now);
  } catch {
    return null;
  }
}

export interface AdminGrant {
  id: string;
  toUid: string;
  kind: 'frame' | 'crystals';
  itemId?: string;
  amount?: number;
  /** Prazo da moldura em dias; undefined = permanente. */
  durationDays?: number;
  createdBy: string;
  createdAt: number;
  reason?: string;
}

interface DbGrantRow {
  id: string;
  to_uid: number;
  kind: string;
  item_id: string | null;
  amount: number | null;
  duration_days: number | null;
  created_by: number;
  created_at: string;
  reason?: string | null;
}

function toAdminGrant(row: DbGrantRow): AdminGrant {
  return {
    id: row.id,
    toUid: String(row.to_uid),
    kind: row.kind === 'crystals' ? 'crystals' : 'frame',
    itemId: row.item_id ?? undefined,
    amount: row.amount ?? undefined,
    durationDays: row.duration_days ?? undefined,
    createdBy: String(row.created_by),
    createdAt: Date.parse(row.created_at) || Date.now(),
    reason: row.reason ?? undefined,
  };
}

export type CreateGrantResult =
  | { ok: true; grant: AdminGrant; already?: boolean }
  | { ok: false; error: string; needsGoogle?: boolean };

/**
 * Cria uma entrega do painel /pn (moldura ou diamantes/cristais).
 * Regras do Gabriel (2026-12-12), também travadas no banco: diamantes
 * SÓ o UID 1 distribui (UID 2/3 abrem o painel, mas sem essa opção);
 * a Moldura Oficial só o UID 1 envia; a Constelação antiga é só do
 * painel. Constelações do baú de boas-vindas NÃO são entregáveis para
 * outra pessoa (são do pet de quem se cadastrou) e cristais têm o teto
 * da carteira — acima dele o resgate cortaria em silêncio (item 66).
 */
export async function createAdminGrant(input: {
  toUid: string;
  kind: 'frame' | 'crystals';
  itemId?: string;
  amount?: number;
  durationDays?: number;
  createdBy: string;
  /** Motivo para o Registro (migração 069). */
  reason?: string;
  /** Chave de idempotência: retry com a mesma chave não duplica. */
  idempotencyKey?: string;
}): Promise<CreateGrantResult> {
  if (String(input.toUid) === String(input.createdBy) && input.createdBy !== '1') {
    return { ok: false, error: 'Autoenvio é só do UID 1: UID 2 e 3 não enviam moldura nem cristais para si mesmos.' };
  }
  if (input.kind === 'crystals' && input.createdBy !== '1') {
    return { ok: false, error: 'Distribuir diamantes é só do UID 1. UID 2 e 3 não têm essa opção.' };
  }
  if (input.kind === 'frame' && input.itemId === 'frame-oficial' && input.createdBy !== '1') {
    return { ok: false, error: 'A Moldura Oficial só o UID 1 pode enviar pelo painel.' };
  }
  if (input.kind === 'crystals') {
    const amount = input.amount ?? 0;
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_WALLET_BALANCE) {
      return {
        ok: false,
        error: `Quantidade de diamantes inválida. Envie de 1 a ${MAX_WALLET_BALANCE.toLocaleString('pt-BR')} (teto da carteira); nada foi enviado.`,
      };
    }
  } else {
    const item = input.itemId ? findAccessory('frame', input.itemId) : null;
    if (!item) return { ok: false, error: 'Escolha uma moldura válida. Nada foi enviado.' };
    // Constelações únicas do Pet (welcome): Gabriel pediu em
    // 2026-12-16 que o painel possa enviá-las; a whitelist do servidor
    // é a migração 058 (antes dela, o banco recusa com erro visível).
    if (
      input.durationDays !== undefined &&
      (!Number.isInteger(input.durationDays) || input.durationDays <= 0)
    ) {
      return { ok: false, error: 'Prazo da moldura inválido. Escolha os dias ou permanente; nada foi enviado.' };
    }
  }
  if (!(await actorHasPanelAccess(input.createdBy, 'full'))) {
    return { ok: false, error: 'Seu acesso ao painel não foi confirmado na nuvem. Nada foi enviado.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error:
        'Falta a sessão verificada: entre com o Google para enviar. Conta só de e-mail local não consegue distribuir pelo painel (trava de segurança).',
    };
  }
  try {
    // Painel refinado (069): com chave de idempotência, o envio é o v2
    // (motivo + toque duplo não duplica + banido travado). Sem a 069 no
    // servidor, falha fechado: nunca cai para o envio sem trava.
    if (input.idempotencyKey) {
      const rpc = await sb.rpc('admin_create_grant_v2', {
        p_to_uid: Number(input.toUid),
        p_kind: input.kind,
        p_item_id: input.kind === 'frame' ? (input.itemId ?? null) : null,
        p_amount: input.kind === 'crystals' ? (input.amount ?? null) : null,
        p_duration_days: input.kind === 'frame' ? (input.durationDays ?? null) : null,
        p_reason: (input.reason ?? '').trim().slice(0, 200),
        p_idempotency_key: input.idempotencyKey,
      });
      if (rpc.error) {
        if (rpcMissing(rpc.error)) {
          return { ok: false, error: 'O envio seguro ainda não está ativo no servidor. Nada foi enviado.' };
        }
        const msg = rpc.error.message ?? '';
        return {
          ok: false,
          needsGoogle: /sessão verificada|permission denied/i.test(msg),
          error: friendlyPanelError(msg, 'Não consegui entregar. Nada foi enviado; tente de novo.'),
        };
      }
      const row = rpc.data as { already?: boolean; grant?: DbGrantRow } | null;
      return row?.grant
        ? { ok: true, grant: toAdminGrant(row.grant), already: row.already === true }
        : { ok: false, error: 'A entrega não foi registrada na nuvem. Confira o Registro antes de repetir.' };
    }
    const rpc = await sb.rpc('admin_create_grant', {
      p_to_uid: Number(input.toUid),
      p_kind: input.kind,
      p_item_id: input.kind === 'frame' ? (input.itemId ?? null) : null,
      p_amount: input.kind === 'crystals' ? (input.amount ?? null) : null,
      p_duration_days: input.kind === 'frame' ? (input.durationDays ?? null) : null,
    });
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as DbGrantRow | null;
      return row
        ? { ok: true, grant: toAdminGrant(row) }
        : { ok: false, error: 'A entrega não foi registrada na nuvem. Tente de novo.' };
    }
    if (!rpcMissing(rpc.error)) {
      const msg = (rpc.error as { message?: string }).message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui entregar. Nada foi enviado; tente de novo.'),
      };
    }
    return { ok: false, error: 'A entrega pelo painel não está ativa no servidor. Nada foi enviado.' };
  } catch {
    return { ok: false, error: 'Não consegui entregar (sem rede?). Confira a internet e tente de novo.' };
  }
}

/** Recompensa de primeiro usuário pelo painel (058): só UID 1,
 * idempotente no servidor. already=true = já tinha resgatado. */
export async function grantWelcomeReward(
  toUid: string,
  createdBy: string,
): Promise<{ ok: true; granted: boolean; already: boolean; frameId: string; crystals: number } | { ok: false; error: string; needsGoogle?: boolean }> {
  if (createdBy !== '1') {
    return { ok: false, error: 'A recompensa de primeiro usuário envolve cristais: só o UID 1 pode conceder.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada: entre com o Google para conceder.' };
  }
  try {
    const rpc = await sb.rpc('admin_grant_welcome_reward', { p_to_uid: Number(toUid) });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'A recompensa pelo painel ainda não está ativa no servidor (migração 058). Nada foi concedido.' };
      }
      const msg = rpc.error.message ?? '';
      return { ok: false, needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui conceder a recompensa. Nada foi feito; tente de novo.') };
    }
    const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
      { granted: boolean; already: boolean; frame_id: string; crystals: number } | null;
    if (!row) return { ok: false, error: 'O servidor não confirmou a recompensa. Confira antes de tentar de novo.' };
    return { ok: true, granted: row.granted, already: row.already, frameId: row.frame_id, crystals: Number(row.crystals) || 0 };
  } catch {
    return { ok: false, error: 'Não consegui conceder (sem rede?). Confira a internet e tente de novo.' };
  }
}

/* ---------------- painel refinado (migração 069) ---------------- */

export interface AdminUserSnapshot {
  uid: string;
  /** Saldo de cristais no servidor; null = quem olha não é o UID 1. */
  crystalsBalance: number | null;
  /** Cristais de entregas ainda não resgatadas pela pessoa. */
  pendingCrystals: number;
  ownedFrameIds: string[];
  welcomeClaimed: boolean;
}

export type AdminSnapshotsResult =
  | { ok: true; snapshots: Map<string, AdminUserSnapshot> }
  | { ok: false; error: string; needsGoogle?: boolean };

/** Saldo/posse/baú das pessoas da busca (069). Só painel completo;
 * saldo só sai para o UID 1 (o servidor decide, não a tela). */
export async function getAdminUserSnapshots(
  uids: string[],
  byUid: string,
): Promise<AdminSnapshotsResult> {
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'Saldo e posse são do painel completo (UID 1, 2 ou 3).' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  const ids = [...new Set(uids.map(Number).filter((n) => Number.isFinite(n) && n > 0))].slice(0, 60);
  if (ids.length === 0) return { ok: true, snapshots: new Map() };
  try {
    const rpc = await sb.rpc('admin_panel_snapshots', { p_uids: ids });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'Saldo e posse ainda não estão ativos no servidor.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui conferir saldo e posse agora.'),
      };
    }
    const snapshots = new Map<string, AdminUserSnapshot>();
    for (const r of (Array.isArray(rpc.data) ? rpc.data : []) as {
      uid: number; crystals_balance: number | null; pending_crystals: number;
      owned_frame_ids: string[] | null; welcome_claimed: boolean;
    }[]) {
      snapshots.set(String(r.uid), {
        uid: String(r.uid),
        crystalsBalance: r.crystals_balance == null ? null : Number(r.crystals_balance),
        pendingCrystals: Number(r.pending_crystals) || 0,
        ownedFrameIds: Array.isArray(r.owned_frame_ids) ? r.owned_frame_ids : [],
        welcomeClaimed: r.welcome_claimed === true,
      });
    }
    return { ok: true, snapshots };
  } catch {
    return { ok: false, error: 'Não consegui conferir saldo e posse (sem rede?).' };
  }
}

export interface AdminAuditEntry {
  id: string;
  actorUid: string;
  action: string;
  targetUid?: string;
  summary: string;
  reason?: string;
  at: number;
}

/** Registro do painel (069): envios + decisões + ações gravadas. */
export async function listAdminAudit(
  byUid: string,
): Promise<{ ok: true; entries: AdminAuditEntry[] } | { ok: false; error: string; needsGoogle?: boolean }> {
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'O Registro é do painel completo (UID 1, 2 ou 3).' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_panel_audit', { p_limit: 80 });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'O Registro ainda não está ativo no servidor.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui carregar o Registro agora.'),
      };
    }
    const entries = ((Array.isArray(rpc.data) ? rpc.data : []) as {
      id: string; actor_uid: number; action: string; target_uid: number | null;
      summary: string; reason: string | null; created_at: string;
    }[]).map((r) => ({
      id: r.id,
      actorUid: String(r.actor_uid),
      action: r.action,
      targetUid: r.target_uid != null ? String(r.target_uid) : undefined,
      summary: r.summary,
      reason: r.reason ?? undefined,
      at: Date.parse(r.created_at) || Date.now(),
    }));
    return { ok: true, entries };
  } catch {
    return { ok: false, error: 'Não consegui carregar o Registro (sem rede?).' };
  }
}

/** Grava uma ação já feita no Registro (ator vem da sessão no servidor). */
export async function recordAdminAction(input: {
  action: string;
  targetUid?: string;
  reason?: string;
}): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const rpc = await sb.rpc('admin_panel_record_action', {
      p_action: input.action,
      p_target_uid: input.targetUid ? Number(input.targetUid) : null,
      p_reason: input.reason?.trim().slice(0, 500) || null,
    });
    return !rpc.error;
  } catch {
    return false;
  }
}

/* ---------------- aviso global (migração 069) ---------------- */

export type AnnouncementKind = 'maintenance' | 'activity' | 'general';

export interface GlobalAnnouncement {
  id: string;
  kind: AnnouncementKind;
  title: string;
  body: string;
  startsAt: number;
  expiresAt: number;
  createdBy: string;
  createdAt: number;
  cancelledAt?: number;
  cancelledBy?: string;
}

interface DbAnnouncementRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  starts_at: string;
  expires_at: string;
  created_by: number;
  created_at: string;
  cancelled_at?: string | null;
  cancelled_by?: number | null;
}

function toAnnouncement(r: DbAnnouncementRow): GlobalAnnouncement {
  return {
    id: r.id,
    kind: r.kind === 'maintenance' || r.kind === 'activity' ? r.kind : 'general',
    title: cleanText(r.title, 80),
    body: cleanText(r.body, 280),
    startsAt: Date.parse(r.starts_at) || Date.now(),
    expiresAt: Date.parse(r.expires_at) || Date.now(),
    createdBy: String(r.created_by),
    createdAt: Date.parse(r.created_at) || Date.now(),
    cancelledAt: r.cancelled_at ? Date.parse(r.cancelled_at) || undefined : undefined,
    cancelledBy: r.cancelled_by != null ? String(r.cancelled_by) : undefined,
  };
}

/** Avisos ativos agora (bolha global). Null = sem servidor/falha. */
export async function listActiveAnnouncements(): Promise<GlobalAnnouncement[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const rpc = await sb.rpc('active_announcements');
    if (rpc.error || !Array.isArray(rpc.data)) return null;
    const now = Date.now();
    return (rpc.data as DbAnnouncementRow[])
      .map(toAnnouncement)
      .filter((a) => a.startsAt <= now && a.expiresAt > now && !a.cancelledAt);
  } catch {
    return null;
  }
}

/** Avisos recentes para o painel (ativos, agendados e encerrados). */
export async function listAdminAnnouncements(
  byUid: string,
): Promise<{ ok: true; announcements: GlobalAnnouncement[] } | { ok: false; error: string; needsGoogle?: boolean }> {
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'Aviso global é do painel completo (UID 1, 2 ou 3).' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_list_announcements', { p_limit: 30 });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'O aviso global ainda não está ativo no servidor.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui carregar os avisos agora.'),
      };
    }
    return {
      ok: true,
      announcements: ((Array.isArray(rpc.data) ? rpc.data : []) as DbAnnouncementRow[]).map(toAnnouncement),
    };
  } catch {
    return { ok: false, error: 'Não consegui carregar os avisos (sem rede?).' };
  }
}

export type CreateAnnouncementResult =
  | { ok: true; announcement: GlobalAnnouncement; already?: boolean }
  | { ok: false; error: string; needsGoogle?: boolean };

/** Cria aviso global agendado/ativo (069), idempotente pela chave. */
export async function createGlobalAnnouncement(input: {
  kind: AnnouncementKind;
  title: string;
  body: string;
  startsAt: number;
  expiresAt: number;
  idempotencyKey: string;
  byUid: string;
}): Promise<CreateAnnouncementResult> {
  if (!(await actorHasPanelAccess(input.byUid, 'full'))) {
    return { ok: false, error: 'Aviso global é do painel completo (UID 1, 2 ou 3). Nada foi enviado.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi enviado.' };
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada: entre com o Google para enviar aviso global.' };
  }
  try {
    const rpc = await sb.rpc('admin_create_announcement', {
      p_kind: input.kind,
      p_title: input.title.trim().slice(0, 80),
      p_body: input.body.trim().slice(0, 280),
      p_starts_at: new Date(input.startsAt).toISOString(),
      p_expires_at: new Date(input.expiresAt).toISOString(),
      p_idempotency_key: input.idempotencyKey,
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'O aviso global ainda não está ativo no servidor. Nada foi enviado.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui enviar o aviso. Nada foi enviado; tente de novo.'),
      };
    }
    const row = rpc.data as { already?: boolean; announcement?: DbAnnouncementRow } | null;
    return row?.announcement
      ? { ok: true, announcement: toAnnouncement(row.announcement), already: row.already === true }
      : { ok: false, error: 'O servidor não confirmou o aviso. Confira a lista antes de repetir.' };
  } catch {
    return { ok: false, error: 'Não consegui enviar o aviso (sem rede?). Nada foi enviado; tente de novo.' };
  }
}

/** Cancela um aviso (some para todo mundo na próxima conferência). */
export async function cancelGlobalAnnouncement(
  id: string,
  byUid: string,
): Promise<{ ok: true } | { ok: false; error: string; needsGoogle?: boolean }> {
  if (!(await actorHasPanelAccess(byUid, 'full'))) {
    return { ok: false, error: 'Aviso global é do painel completo (UID 1, 2 ou 3).' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_cancel_announcement', { p_id: id });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        return { ok: false, error: 'O aviso global ainda não está ativo no servidor.' };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui cancelar o aviso. Tente de novo.'),
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui cancelar o aviso (sem rede?).' };
  }
}

/** Entregas esperando resgate deste usuário (ordem de criação). */
export async function listPendingGrants(uid: string): Promise<AdminGrant[]> {
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb
      .from('admin_grants')
      .select('*')
      .eq('to_uid', Number(uid))
      .is('claimed_at', null)
      .order('created_at', { ascending: true })
      .limit(50);
    if (error || !data) return [];
    return (data as DbGrantRow[]).map(toAdminGrant);
  } catch {
    return [];
  }
}

/**
 * Marca a entrega como resgatada — UPDATE condicional (só marca se ainda
 * estiver pendente). Devolve true só para o aparelho que marcou primeiro:
 * é isso que impede resgate duplicado com o app aberto em dois aparelhos.
 */
export async function claimAdminGrant(id: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const rpc = await sb.rpc('admin_grant_claim', { p_grant_id: id });
    if (!rpc.error) return rpc.data === true;
    const { data, error } = await sb
      .from('admin_grants')
      .update({ claimed_at: new Date().toISOString() })
      .eq('id', id)
      .is('claimed_at', null)
      .select('id');
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

/* ---------------- troca de ID para administrativo (migração 020) ----------------
 * A troca em si roda numa função SQL SECURITY DEFINER
 * (promote_user_to_admin_uid) que só aceita sessão Supabase Auth
 * verificada de quem já é UID 1–3 — a anon key sozinha não promove
 * ninguém. A função atualiza TODAS as tabelas que referenciam o UID de
 * forma atômica e grava o mapa em uid_promotions para o aparelho da
 * pessoa adotar o UID novo na próxima abertura. */

export interface AdminSlot {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  /** Painel retirado (migração 024); undefined = ativo ou sem a migração. */
  panelRevokedAt?: number;
  panelRevokedBy?: string;
  panelRevokedReason?: string;
  /** false = colunas da 024 ainda não existem (estado não confirmado). */
  panelStateKnown: boolean;
}

/** Quem ocupa hoje os IDs administrativos 1–50 (para o painel mostrar os livres). */
export async function listAdminSlotsOnCloud(): Promise<AdminSlot[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    interface SlotRow {
      uid: number;
      display_name: string;
      avatar_color: string | null;
      avatar_url: string | null;
      panel_revoked_at?: string | null;
      panel_revoked_by?: number | null;
      panel_revoked_reason?: string | null;
    }
    let known = true;
    let data: SlotRow[] | null = null;
    let error: unknown = null;
    ({ data, error } = await sb
      .from('profiles')
      .select(
        'uid,display_name,avatar_color,avatar_url,panel_revoked_at,panel_revoked_by,panel_revoked_reason',
      )
      .gte('uid', 1)
      .lte('uid', 50)
      .order('uid', { ascending: true }));
    if (error) {
      // Migração 024 ainda não aplicada: lista sem o estado do painel.
      known = false;
      const retry = await sb
        .from('profiles')
        .select('uid,display_name,avatar_color,avatar_url')
        .gte('uid', 1)
        .lte('uid', 50)
        .order('uid', { ascending: true });
      data = retry.data;
      error = retry.error;
    }
    if (error || !data) return null;
    return (data as SlotRow[]).map((row) => ({
      uid: String(row.uid),
      name: safeDisplayName(row.display_name, String(row.uid), 20),
      color: row.avatar_color ?? '#8b5cf6',
      avatarUrl: safeImageUrl(row.avatar_url),
      panelRevokedAt: row.panel_revoked_at
        ? Date.parse(row.panel_revoked_at) || undefined
        : undefined,
      panelRevokedBy: row.panel_revoked_by != null ? String(row.panel_revoked_by) : undefined,
      panelRevokedReason: row.panel_revoked_reason ? cleanText(row.panel_revoked_reason, 200) : undefined,
      panelStateKnown: known,
    }));
  } catch {
    return null;
  }
}

export type PromoteResult =
  | { ok: true; oldUid: string; newUid: string }
  | { ok: false; error: string; needsGoogle?: boolean };

/**
 * Promove um usuário para um ID administrativo livre (2–50) chamando a
 * função SQL da migração 020. Erros voltam em português da própria
 * função (slot ocupado, sem sessão verificada etc.) para o painel
 * mostrar sem inventar.
 */
export async function promoteUserToAdminUid(
  oldUid: string,
  newUid: string,
): Promise<PromoteResult> {
  // Guardas óbvias no cliente (item 70), antes de qualquer RPC:
  // nunca promover PARA o UID 1, nunca mover o UID 1, nunca o mesmo
  // ID, destino só 2–50. A garantia final é a RPC/RLS no servidor.
  const oldNum = canonicalUid(oldUid);
  const newNum = canonicalUid(newUid);
  if (oldNum === null || !isValidUid(oldUid) || newNum === null || newNum < 2 || newNum > 50) {
    return { ok: false, error: 'ID administrativo inválido. Escolha um ID livre de 2 a 50; nada foi feito.' };
  }
  if (oldNum === 1) {
    return { ok: false, error: 'O UID 1 nunca é movido. Nada foi feito.' };
  }
  if (oldNum === newNum) {
    return { ok: false, error: 'A pessoa já está neste ID. Nada foi feito.' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await verifiedSessionEmail())) {
    return {
      ok: false,
      needsGoogle: true,
      error:
        'Falta a sessão verificada: entre com o Google (UID 1, 2 ou 3) para trocar IDs. Conta só de e-mail local não consegue trocar (trava de segurança).',
    };
  }
  try {
    // Slot ocupado e ciclo/reuso óbvio conferidos antes da RPC:
    // destino já ocupado, ou histórico mostrando este destino como
    // origem de uma troca anterior para o UID atual (volta/ciclo),
    // recusam aqui sem tocar no banco.
    const slots = await listAdminSlotsOnCloud();
    if (slots && slots.some((slot) => slot.uid === String(newNum))) {
      return { ok: false, error: 'Este ID administrativo já está ocupado. Escolha outro; nada foi feito.' };
    }
    const history = await fetchRecentUidPromotions();
    if (
      history.some(
        (h) =>
          (h.oldUid === String(newNum) && h.newUid === String(oldNum)) ||
          (h.oldUid === String(oldNum) && h.newUid === String(newNum)),
      )
    ) {
      return {
        ok: false,
        error: 'Esta troca repetiria ou desfaria uma troca de ID anterior. Nada foi feito; confira o histórico com o dono do app.',
      };
    }
    const { data, error } = await sb.rpc('promote_user_to_admin_uid', {
      p_old_uid: oldNum,
      p_new_uid: newNum,
    });
    if (error) {
      const msg = (error as { message?: string }).message ?? '';
      if (/does not exist|schema cache|Could not find/i.test(msg)) {
        return {
          ok: false,
          error: 'A troca de ID não está ativa no servidor. Nada foi feito.',
        };
      }
      if (/permission denied|sessão verificada/i.test(msg)) {
        return {
          ok: false,
          needsGoogle: true,
          error: friendlyPanelError(
            msg,
            'Sem sessão verificada: a troca de ID exige entrar com o Google (conta UID 1–3).',
          ),
        };
      }
      return { ok: false, error: friendlyPanelError(msg, 'Não consegui trocar o ID. Nada foi feito; tente de novo.') };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { old_uid?: number; new_uid?: number }
      | null;
    return {
      ok: true,
      oldUid: String(row?.old_uid ?? oldUid),
      newUid: String(row?.new_uid ?? newUid),
    };
  } catch {
    return { ok: false, error: 'Não consegui trocar o ID. Tente de novo.' };
  }
}

export interface UidPromotion {
  /** IDs das linhas do mapa percorridas (para marcar adotado). */
  ids: string[];
  oldUid: string;
  newUid: string;
  promotedEmail?: string;
}

interface DbPromotionRow {
  id: string;
  old_uid: number;
  new_uid: number;
  promoted_email: string | null;
  created_at: string;
}

/**
 * Promoção pendente para este aparelho: procura no mapa uid_promotions
 * uma troca a partir do UID local atual. Se a pessoa foi promovida mais
 * de uma vez antes de abrir o app, segue a cadeia (mesmo e-mail, em
 * ordem de tempo) até o UID final. Com e-mail na conta, só aceita mapa
 * do mesmo e-mail; sem e-mail (conta social local), aceita pelo UID
 * antigo — limite honesto registrado no relatório.
 */

/** Promoções recentes (para atualizar ID em todos os aparelhos, sem reabrir). */
export async function fetchRecentUidPromotions(): Promise<{ oldUid: string; newUid: string }[]> {
  const sb = getSupabase();
  if (!sb) return [];
  try {
    const { data, error } = await sb
      .from('uid_promotions')
      .select('old_uid,new_uid')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !data) return [];
    // Linha torta do mapa não remapeia ninguém: destino UID 1, origem
    // UID 1, mesmo ID ou ID fora do formato ficam fora da lista.
    return (data as { old_uid: number; new_uid: number }[])
      .filter(
        (r) =>
          isValidUid(String(r.old_uid)) &&
          isValidUid(String(r.new_uid)) &&
          r.old_uid !== 1 &&
          r.new_uid !== 1 &&
          r.old_uid !== r.new_uid,
      )
      .map((r) => ({
        oldUid: String(r.old_uid),
        newUid: String(r.new_uid),
      }));
  } catch {
    return [];
  }
}

/** Se este UID foi trocado no painel, devolve o UID atual da pessoa. */
export async function resolvePromotedUid(uid: string): Promise<string> {
  const sb = getSupabase();
  if (!sb || !isValidUid(uid) || uid === '1') return uid;
  try {
    let current = Number(uid);
    const visited = new Set<number>([current]);
    for (let hop = 0; hop < 10; hop++) {
      const { data, error } = await sb
        .from('uid_promotions')
        .select('new_uid')
        .eq('old_uid', current)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error || !data) break;
      const next = (data as { new_uid: number }).new_uid;
      // Ciclo, destino UID 1 ou ID inválido: não resolve para lá.
      if (!isValidUid(String(next)) || next === 1 || visited.has(next)) return uid;
      visited.add(next);
      current = next;
    }
    return String(current);
  } catch {
    return uid;
  }
}

export async function findUidPromotion(
  oldUid: string,
  email: string,
): Promise<UidPromotion | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const normEmail = email.trim().toLowerCase();
  if (!isValidUid(oldUid) || oldUid === '1') return null;
  try {
    const ids: string[] = [];
    let current = Number(oldUid);
    const visited = new Set<number>([current]);
    let after = '';
    let promotedEmail: string | undefined;
    for (let hop = 0; hop < 10; hop++) {
      const { data, error } = await sb
        .from('uid_promotions')
        .select('id,old_uid,new_uid,promoted_email,created_at')
        .eq('old_uid', current)
        .order('created_at', { ascending: true })
        .limit(20);
      if (error || !data) return null;
      const rows = (data as DbPromotionRow[]).filter((r) => {
        if (after && r.created_at <= after) return false;
        const rowEmail = (r.promoted_email ?? '').trim().toLowerCase();
        if (normEmail) return rowEmail === normEmail;
        return rowEmail === '';
      });
      if (rows.length === 0) break;
      // Sem e-mail e com mais de uma candidata no mesmo salto: ambíguo,
      // não adota nada (melhor pedir ajuda ao dono do que trocar errado).
      if (!normEmail && rows.length > 1) return null;
      const row = rows[0];
      // Adoção nunca para o UID 1, nunca em ciclo e nunca reusando a
      // mesma linha do mapa: qualquer um disso anula a adoção.
      if (
        row.new_uid === 1 ||
        !Number.isInteger(row.new_uid) ||
        row.new_uid < 2 ||
        row.new_uid > 50 ||
        visited.has(row.new_uid) ||
        ids.includes(row.id)
      ) {
        return null;
      }
      visited.add(row.new_uid);
      ids.push(row.id);
      promotedEmail = row.promoted_email ?? undefined;
      after = row.created_at;
      current = row.new_uid;
    }
    if (ids.length === 0 || current === Number(oldUid)) return null;
    return { ids, oldUid: String(oldUid), newUid: String(current), promotedEmail };
  } catch {
    return null;
  }
}

/** Marca as linhas do mapa como adotadas por este aparelho (best-effort). */
export async function markUidPromotionAdopted(ids: string[]): Promise<void> {
  const sb = getSupabase();
  if (!sb || ids.length === 0) return;
  try {
    const { error } = await sb
      .from('uid_promotions')
      .update({ adopted_at: new Date().toISOString() })
      .in('id', ids)
      .is('adopted_at', null);
    if (error) logDbError('adoção de ID não marcada na nuvem', error);
  } catch (e) {
    logDbError('adoção de ID não marcada na nuvem', e);
  }
}

/**
 * Registra na nuvem o aceite dos Termos/Política (data/hora + versão),
 * colunas da migração 022. Best-effort: sem a migração aplicada, a
 * atualização falha em silêncio e o registro local continua valendo.
 */
export async function syncTermsAcceptance(
  uid: string,
  acceptedAtIso: string,
  version: string,
): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb
      .from('profiles')
      .update({ terms_accepted_at: acceptedAtIso, terms_version: version })
      .eq('uid', Number(uid));
    if (error && !columnMissing(error)) logDbError('aceite dos Termos não sincronizado', error);
  } catch (e) {
    logDbError('aceite dos Termos não sincronizado', e);
  }
}

/**
 * Ator do painel completo (UID 1–3 sem revogação) a partir da sessão
 * aberta neste aparelho (item 65): chamador antigo sem declarar ator
 * usa a sessão; declarar outro UID não concede nada. Null = recusa.
 */
async function fullPanelActor(declared?: string): Promise<string | null> {
  const actor = resolveActorUid(declared);
  if (!actor) return null;
  return (await resolveAdminPanelAccess(actor)) === 'full' ? actor : null;
}

/** Painel: gerar novo ID (código) da sala do usuário. Só UID 1–3. */
export async function adminNewRoomCode(
  ownerUid: string,
  actorUid?: string,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!isValidUid(ownerUid) || ownerUid === '1') {
    return { ok: false, error: 'A sala do UID 1 nunca é alterada pelo painel. Nada foi feito.' };
  }
  if (!(await fullPanelActor(actorUid))) {
    return { ok: false, error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.' };
  }
  try {
    const { data, error } = await sb.rpc('admin_new_room_code', { p_owner_uid: Number(ownerUid) });
    if (error) return { ok: false, error: friendlyPanelError((error as { message?: string }).message ?? '', 'Não consegui gerar o ID da sala. Nada foi feito; tente de novo.') };
    return { ok: true, code: String(data) };
  } catch (e) {
    logDbError('gerar ID da sala falhou', e);
    return { ok: false, error: 'Não consegui gerar o ID da sala. Nada foi feito; tente de novo.' };
  }
}

/** Painel: deletar a sala do usuário. Só UID 1–3; sala do UID 1 nunca. */
export async function adminDeleteRoom(
  ownerUid: string,
  actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!isValidUid(ownerUid) || ownerUid === '1') {
    return { ok: false, error: 'A sala do UID 1 nunca é resetada pelo painel. Nada foi feito.' };
  }
  if (!(await fullPanelActor(actorUid))) {
    return { ok: false, error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.' };
  }
  try {
    const { error } = await sb.rpc('admin_delete_room', { p_owner_uid: Number(ownerUid) });
    if (error) return { ok: false, error: friendlyPanelError((error as { message?: string }).message ?? '', 'Não consegui resetar a sala. Nada foi feito; tente de novo.') };
    return { ok: true };
  } catch (e) {
    logDbError('resetar sala pelo painel falhou', e);
    return { ok: false, error: 'Não consegui resetar a sala. Nada foi feito; tente de novo.' };
  }
}

/** Painel: banir SÓ a sala (migração 074) — usuário continua normal. */
export async function adminBanRoom(
  ownerUid: string, days?: number, reason?: string, actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!isValidUid(ownerUid) || ownerUid === '1') {
    return { ok: false, error: 'A sala do UID 1 nunca é banida. Nada foi feito.' };
  }
  if (!(await fullPanelActor(actorUid))) {
    return { ok: false, error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.' };
  }
  try {
    const { error } = await sb.rpc('admin_ban_room', {
      p_owner_uid: Number(ownerUid),
      p_days: days ?? null,
      p_reason: reason?.trim() || null,
    });
    if (error) return { ok: false, error: friendlyPanelError((error as { message?: string }).message ?? '', 'Não consegui banir a sala. A migração 074 já foi aplicada? Nada foi feito.') };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui banir a sala. Nada foi feito; tente de novo.' };
  }
}

export async function adminUnbanRoom(
  ownerUid: string, actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (!(await fullPanelActor(actorUid))) {
    return { ok: false, error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.' };
  }
  try {
    const { error } = await sb.rpc('admin_unban_room', { p_owner_uid: Number(ownerUid) });
    if (error) return { ok: false, error: friendlyPanelError((error as { message?: string }).message ?? '', 'Não consegui desbanir a sala. Nada foi feito.') };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui desbanir a sala. Nada foi feito; tente de novo.' };
  }
}

/** /clear: apaga o histórico do canal oficial de todos. Só UID 1
 * (Gabriel, 2026-12-17: Oficial usuário não apaga; só o dono com
 * /clear — UID 2–3 também não). Servidor confere de novo (075). */
export async function adminClearOfficial(
  actorUid?: string,
): Promise<{ ok: boolean; count?: number; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  if (resolveActorUid(actorUid) !== '1') {
    return { ok: false, error: 'Só o UID 1 pode usar o /clear no canal oficial. Nada foi feito.' };
  }
  try {
    const { data, error } = await sb.rpc('admin_clear_official');
    if (error) return { ok: false, error: friendlyPanelError((error as { message?: string }).message ?? '', 'Não consegui limpar o canal oficial. Nada foi feito; tente de novo.') };
    const count = Number(data ?? 0);
    return { ok: true, count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0 };
  } catch (e) {
    logDbError('limpar canal oficial falhou', e);
    return { ok: false, error: 'Não consegui limpar o canal oficial. Nada foi feito; tente de novo.' };
  }
}
