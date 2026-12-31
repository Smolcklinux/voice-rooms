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
import { cleanText, isValidUid, safeAudioUrl, safeColor, safeDisplayName, safeImageUrl, safeMomentMediaUrl, safeStoryPhotoUrl, safeVideoUrl } from './wireGuard';
import { findWallpaperPreset, wallpaperPresetId, wallpaperPresetValue } from './wallpapers';
import { levelFromXp } from './level';
import {
  isNumericRoomCode,
  panelRpcErrorMessage,
  roomPanelDecision,
  type RoomPanelAction,
} from './roomPanelRules';
import { resolveAnnouncementSignature } from './announcementSignature';
import { KEYS, store } from './store';
import { getSupabase, isSupabaseConfigured, uniqueChannelTopic } from './supabase';
import { MAX_WALLET_BALANCE } from './economy';
import { captureDbError } from './errorMonitoring/monitor';
import {
  blockedByClosedOfficialRoom,
  isOfficialRoom,
  officialKindFromServerRow,
  visibleRooms as visibleOfficialRooms,
  withOfficialDescription,
} from './officialRooms';
import { COUNTRIES, ageFromBirthDate } from './personality';
import {
  callServerRpc,
  isRpcKnownMissing,
  isRpcKnownPresent,
  isRpcMissingError,
  isUnverifiedSessionError,
  markRpcMissing,
  markRpcPresent,
} from './serverRpc';
import {
  classifyRegistrationSyncError,
  decideServerUidChange,
  isOwnerEmail,
  normalizeGender,
} from './registrationDecision';
import {
  MOMENT_ADOPTION_WINDOW_MS,
  classifyMomentCloudError,
  countAdoptableCloudMoments,
  findAdoptableCloudMoment,
  isMomentClientId,
  momentCloudFailureLog,
  type MomentCloudFailure,
  type MomentCloudResult,
} from './momentSync';
import {
  classifyRoomCreateSession,
  roomCreateBlocked,
  roomCreateRefusalMessage,
  shouldAttemptRoomCreateLink,
  type RoomCreateSession,
} from './roomCreateDecision';

export type { MomentCloudFailureKind, MomentCloudResult } from './momentSync';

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
 * V32/087 — foto que entra/sai da nuvem só da cloud do app ou do
 * Google e só foto de verdade (`safeImageUrl` estrito, amarrado em
 * wireGuard): avatar/capa/snapshot não aceitam vídeo/voz/gif/svg.
 * Leitura filtra o que já está gravado (cliente modificado gravou
 * pixel/svg/vídeo de terceiro); escrita nunca grava URL crua, para
 * o rastreio não nascer no banco. Foto legítima do Google
 * (*.googleusercontent.com) continua valendo. Vídeo/voz de Momento
 * têm gate próprio (`safeVideoUrl`/`safeAudioUrl`).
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
 * Mensagem honesta da DM na nuvem sem vínculo (089 final, enxerto 4):
 * entrada aberta continua (cadastrar/testar não trava), mas DM exige
 * a sessão vinculada ao perfil no servidor. Sem botão fantasma: a
 * tela mostra isto e o envio não finge que foi.
 */
export const DM_UNLINKED_MESSAGE =
  'Vincule sua conta para usar mensagens na nuvem. Sua conta entrou, mas a sessão ainda não está ligada ao seu perfil — conclua o vínculo e tente de novo.';

/**
 * A sessão da nuvem está vinculada a este UID? true/false quando o
 * servidor responde; null quando não deu para conferir (rede/RPC) —
 * nesse caso quem chama não bloqueia por chute, o servidor decide.
 * falou_my_uid já é executável por authenticated desde a 087, então
 * funciona antes e depois da 089 (cliente tolerante).
 */
export async function checkDmCloudSession(myUid: string): Promise<boolean | null> {
  const sb = getSupabase();
  if (!sb || !isValidUid(myUid)) return null;
  try {
    const { data, error } = await sb.rpc('falou_my_uid');
    if (error) return null;
    return data !== null && String(data) === myUid;
  } catch {
    return null;
  }
}

/**
 * Sessão para CRIAR sala: diferente da DM, sessão null/anônima/sem
 * vínculo não é recusa — é 'unknown' e o insert decide pela RLS
 * (correção sala de voz 30/12, fiscal: preflight não pode barrar
 * quem criava). Só UID de outra conta é 'mismatch'.
 */
export async function checkRoomCreateSession(myUid: string): Promise<RoomCreateSession> {
  const sb = getSupabase();
  if (!sb || !isValidUid(myUid)) return 'unknown';
  try {
    const { data, error } = await sb.rpc('falou_my_uid');
    return classifyRoomCreateSession(myUid, data, Boolean(error));
  } catch {
    return 'unknown';
  }
}

/**
 * UID 2/3 pode anunciar/avisar assinado como equipe? Só ator
 * verificado completo no servidor (falou_verified_actor_uid(3):
 * e-mail confirmado do perfil, painel ativo, sem banimento).
 * Pré-089 essa função não é executável pelo cliente (grant só na
 * 089): erro de permissão/ausência = estado antigo, devolve null e
 * quem chama segue tolerante — pós-089 o trigger recusa o formato
 * assinado de quem não é verificado, então tolerar o erro aqui não
 * reabre nada depois do SQL. Resposta null do servidor (sem erro)
 * é recusa de verdade: false.
 */
export async function canSendSignedStaffMessage(uid: string): Promise<boolean | null> {
  if (uid !== '2' && uid !== '3') return false;
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('falou_verified_actor_uid', { p_max_uid: 3 });
    if (error) return null;
    return data !== null && String(data) === uid;
  } catch {
    return null;
  }
}

/**
 * Erro do Supabase nunca some em silêncio (item 32): caminho central
 * que não tem como devolver o erro para a tela pelo menos registra.
 * Só causa classificada + código sanitizado, como Momentos/Auth —
 * a mensagem crua pode carregar e-mail, token, SQL ou corpo da
 * requisição e nunca vai para o console.
 */
function logDbError(context: string, error: unknown): void {
  if (!error) return;
  const failure = classifyMomentCloudError(error);
  console.warn(momentCloudFailureLog(context, failure));
  // Diagnóstico zero-mensagem: só contexto fechado + causa + código.
  captureDbError(context, failure);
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
 * Produção sem 061–079/081/084 (auditoria 2026-12-22): função que só
 * entra na ponte 091 não finge existir. A mensagem diz exatamente
 * isso — "aguardando a ponte 091" — e que nada foi feito.
 */
export function ponte091Message(what: string, done = 'Nada foi feito.'): string {
  return `${what} aguardando a ponte 091. ${done}`;
}

/** Assinatura RPC divergente no PostgREST (PGRST202): só isto
 * libera tentar a MESMA função com o nome de parâmetro legado
 * (p_moment_id). Recusa de regra, rede ou outro código nunca cai
 * para outra forma — fail-closed. */
function rpcSignatureMissing(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'PGRST202';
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
    /sessão verificada|só o uid|uid 1|não pode|sem permissão|hierarquia|já está|já foi|ocupado|inválid|motivo|painel.*retirad|não encontrad|não é adm|diamantes|moldura oficial|banid|suspens|autoenvio|imune|denúncia|aviso|vínculo|reparo|conflito|perfil sem e-mail|mesmo e-mail|outro perfil|login confirmado|não banem|não mexem no ban|só o painel|não tem sala|sala do dono/i;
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


/* ---------------- detalhe sensível do perfil: ponte 087 ----------------
 * Pós-087, motivo/quem de banimento, painel e remoção de foto, mais
 * room_code/auth_id/age crua, NÃO são colunas legíveis de profiles
 * pelo cliente. As vias são:
 * - próprio: my_cloud_profile() estendido (photo_removed_by,
 *   ban_reason, banned_by, ban_protocol, panel_revoked_by,
 *   panel_revoked_reason, room_code, auth_linked, age);
 * - terceiro (staff): panel_profile_details(p_uids) com os mesmos
 *   campos de detalhe por uid;
 * - idade pública: profiles_public.age_years (hide_age respeitado
 *   na view e conferido de novo aqui) ou profile_public_age.
 * Leitura direta dessas colunas só no servidor pré-087 COMPROVADO
 * (RPC ausente PGRST202/42883 ou resposta antiga sem o campo) —
 * permission denied NUNCA libera o fallback direto em loop. */
interface MyCloudProfileDetail {
  uid?: unknown;
  room_code?: unknown;
  auth_linked?: unknown;
  age?: unknown;
  photo_removed_by?: unknown;
  ban_reason?: unknown;
  banned_by?: unknown;
  ban_protocol?: unknown;
  panel_revoked_by?: unknown;
  panel_revoked_reason?: unknown;
  [key: string]: unknown;
}

type DetailLookup<T> =
  | { status: 'ok'; value: T }
  | { status: 'missing' }
  | { status: 'refused' };

async function myCloudProfileDetail(): Promise<DetailLookup<MyCloudProfileDetail | null>> {
  const sb = getSupabase();
  if (!sb) return { status: 'refused' };
  try {
    const rpc = await sb.rpc('my_cloud_profile');
    if (!rpc.error) {
      markRpcPresent('my_cloud_profile');
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
        | MyCloudProfileDetail
        | null
        | undefined;
      return { status: 'ok', value: row ?? null };
    }
    if (rpcMissing(rpc.error)) {
      markRpcMissing('my_cloud_profile');
      return { status: 'missing' };
    }
    markRpcPresent('my_cloud_profile');
    logDbError('perfil próprio não conferido', rpc.error);
    return { status: 'refused' };
  } catch (e) {
    logDbError('perfil próprio não conferido', e);
    return { status: 'refused' };
  }
}

interface PanelProfileDetail {
  uid: number;
  panel_revoked_by?: number | null;
  panel_revoked_reason?: string | null;
  ban_reason?: string | null;
  banned_by?: number | null;
  ban_protocol?: string | null;
  photo_removed_by?: number | null;
}

async function panelProfileDetails(
  uids: number[],
): Promise<DetailLookup<Map<number, PanelProfileDetail>>> {
  const map = new Map<number, PanelProfileDetail>();
  const sb = getSupabase();
  const ids = [...new Set(uids.filter((u) => Number.isInteger(u) && u > 0))];
  if (!sb || ids.length === 0) return { status: 'refused' };
  if (isRpcKnownMissing('panel_profile_details')) return { status: 'missing' };
  try {
    const rpc = await sb.rpc('panel_profile_details', { p_uids: ids });
    if (!rpc.error) {
      markRpcPresent('panel_profile_details');
      const rows = Array.isArray(rpc.data) ? rpc.data : [];
      for (const raw of rows as PanelProfileDetail[]) {
        if (raw && Number.isInteger(Number(raw.uid))) {
          map.set(Number(raw.uid), raw);
        }
      }
      return { status: 'ok', value: map };
    }
    if (rpcMissing(rpc.error)) {
      markRpcMissing('panel_profile_details');
      return { status: 'missing' };
    }
    // Recusa (não-staff/sessão) é resposta do servidor presente:
    // detalhe fica vazio, sem cair para select direto fechado.
    markRpcPresent('panel_profile_details');
    return { status: 'refused' };
  } catch {
    return { status: 'refused' };
  }
}

/** Idade pública pronta (anos) por UID, sem age/birth_date crus:
 * profiles_public.age_years já zera com hide_age; conferimos
 * hide_age de novo e nunca expomos idade de quem ocultou. View
 * ausente (pré-087) devolve mapa vazio — idade some, lista segue. */
async function publicAgeYears(
  uids: number[],
): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const sb = getSupabase();
  const ids = [...new Set(uids.filter((u) => Number.isInteger(u) && u > 0))];
  if (!sb || ids.length === 0) return map;
  try {
    const { data, error } = await sb
      .from('profiles_public')
      .select('uid,age_years,hide_age')
      .in('uid', ids);
    if (error || !data) return map;
    for (const row of data as {
      uid: number;
      age_years?: number | null;
      hide_age?: boolean | null;
    }[]) {
      if (row.hide_age === true) continue;
      if (typeof row.age_years === 'number'
          && row.age_years >= 18 && row.age_years <= 100) {
        map.set(Number(row.uid), row.age_years);
      }
    }
  } catch {
    // idade pública é best-effort; o resto do perfil segue
  }
  return map;
}

/* ---------------- colunas de perfil: ponte 087 ----------------
 * Produção real (dump 2026-12-18): presença em `last_seen_at`, sem
 * `registration_complete` e gender capitalizado. Ponte 087:
 * `registration_complete` presente e `last_seen_at` continua a
 * coluna de presença (alias last_seen sincronizado no servidor).
 * Servidor da premissa antiga: só `last_seen`. Ordem real primeiro:
 * last_seen_at direto (+registration_complete pós-087; sem ela
 * pré-087) e, SÓ em erro de coluna ausente, as variantes de alias
 * last_seen_at:last_seen — lista de perfis nunca quebra inteira
 * por uma coluna da ponte ainda não aplicada. A variante que
 * funcionou fica em cache nesta sessão. */
interface ProfileColumnsVariant {
  columns: string;
  lastSeenColumn: 'last_seen' | 'last_seen_at';
}

let profileColumnsVariantIndex = 0;

function profileColumnsVariants(): ProfileColumnsVariant[] {
  return [
    { columns: PROFILE_COLUMNS, lastSeenColumn: 'last_seen_at' },
    { columns: PROFILE_COLUMNS_REAL_PRE087, lastSeenColumn: 'last_seen_at' },
    { columns: PROFILE_COLUMNS_PRE087, lastSeenColumn: 'last_seen' },
    { columns: PROFILE_COLUMNS_LEGACY, lastSeenColumn: 'last_seen' },
  ];
}

async function runProfileQuery<T>(
  build: (variant: ProfileColumnsVariant) => PromiseLike<{
    data: unknown;
    error: unknown;
  }>,
): Promise<{ data: T | null; error: unknown }> {
  const variants = profileColumnsVariants();
  const order = [
    profileColumnsVariantIndex,
    ...variants.keys(),
  ].filter((v, i, a) => a.indexOf(v) === i);
  let last: { data: T | null; error: unknown } = { data: null, error: null };
  for (const idx of order) {
    last = (await build(variants[idx])) as { data: T | null; error: unknown };
    if (!last.error) {
      profileColumnsVariantIndex = idx;
      return last;
    }
    if (!columnMissing(last.error)) return last;
  }
  return last;
}

/** Presença (last_seen × last_seen_at) com o mesmo fallback de
 * coluna: select devolve sempre `last_seen_at` (alias na variante
 * nova), update grava na coluna que o servidor tem. */
async function selectPresenceRows(
  sb: NonNullable<ReturnType<typeof getSupabase>>,
  columns: string,
  uids: number[],
): Promise<{ data: DbProfileRow[] | null; error: unknown }> {
  // Real primeiro: last_seen_at direto. Alias last_seen só em
  // coluna ausente comprovada (servidor da premissa antiga).
  const first = await sb.from('profiles').select(columns).in('uid', uids);
  if (!first.error || !columnMissing(first.error)) {
    return { data: first.data as DbProfileRow[] | null, error: first.error };
  }
  const aliased = columns.replace('last_seen_at', 'last_seen_at:last_seen');
  const legacy = await sb.from('profiles').select(aliased).in('uid', uids);
  return { data: legacy.data as DbProfileRow[] | null, error: legacy.error };
}

function profileLastSeenAt(row: DbProfileRow): string | null | undefined {
  return row.last_seen_at ?? row.last_seen;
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

/** Marca de remoção de foto ativa na nuvem (null = sem remoção/sem migração).
 * Base segura (avatar/capa/photo_removed_at, dentro do grant 087);
 * quem removeu (photo_removed_by) vem de my_cloud_profile quando é
 * o próprio, de panel_profile_details quando é staff olhando
 * terceiro, e só cai para select direto no pré-087 comprovado. */
export async function getPhotoRemovalStatus(uid: string): Promise<PhotoRemovalStatus | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('avatar_url,cover_photos,photo_removed_at')
      .eq('uid', Number(uid))
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      avatar_url: string | null;
      cover_photos: string[] | null;
      photo_removed_at: string | null;
    };
    if (!row.photo_removed_at) return null;
    let removedBy: string | undefined;
    if (sessionActorUid() === String(uid)) {
      const mine = await myCloudProfileDetail();
      if (mine.status === 'ok' && mine.value
          && Number(mine.value.uid) === Number(uid)
          && 'photo_removed_by' in mine.value) {
        removedBy = mine.value.photo_removed_by != null
          ? String(mine.value.photo_removed_by)
          : undefined;
      } else if (mine.status === 'missing'
          || (mine.status === 'ok' && mine.value
            && Number(mine.value.uid) === Number(uid))) {
        // Pré-087 comprovado (RPC ausente ou resposta sem o campo).
        const detail = await sb
          .from('profiles')
          .select('photo_removed_by')
          .eq('uid', Number(uid))
          .maybeSingle();
        const d = detail.data as { photo_removed_by: number | null } | null;
        if (!detail.error && d?.photo_removed_by != null) {
          removedBy = String(d.photo_removed_by);
        }
      }
    } else {
      const details = await panelProfileDetails([Number(uid)]);
      if (details.status === 'ok') {
        const d = details.value.get(Number(uid));
        removedBy = d?.photo_removed_by != null ? String(d.photo_removed_by) : undefined;
      } else if (details.status === 'missing') {
        const detail = await sb
          .from('profiles')
          .select('photo_removed_by')
          .eq('uid', Number(uid))
          .maybeSingle();
        const d = detail.data as { photo_removed_by: number | null } | null;
        if (!detail.error && d?.photo_removed_by != null) {
          removedBy = String(d.photo_removed_by);
        }
      }
    }
    return {
      removedAt: Date.parse(row.photo_removed_at) || 0,
      removedBy,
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
  /** Sala oficial da plataforma (101): kind do servidor. */
  official_kind?: string | null;
  is_official?: boolean | null;
  official_is_open?: boolean | null;
  official_slug?: string | null;
  seat_theme?: string | null;
  /** Descrição oficial (official_rooms.description) quando a
   * linha vem de RPC que a devolve: é o anúncio oficial. */
  description?: string | null;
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
  /** Última vez com o app aberto (heartbeat) — migração 018.
   * Produção real chama a coluna de `last_seen_at`; o alias
   * `last_seen` da premissa antiga cai aqui e o campo cru fica
   * como reserva quando a linha vem de RPC/consulta antiga. */
  last_seen_at?: string | null;
  last_seen?: string | null;
  /** Cadastro completo no servidor (ponte 087/061). Ausente no
   * servidor anterior: aí vale a completude derivada no cliente. */
  registration_complete?: boolean | null;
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
  // Oficial só com prova do servidor (kind ou dono plataforma 0);
  // código 101 de usuário continua sala comum dele.
  const officialKind = officialKindFromServerRow(row);
  return {
    code: cleanText(row.code, 6).toUpperCase(),
    name: cleanText(row.title, 60, 'Sala'),
    topic,
    color: themeColor(topic),
    isPrivate: officialKind ? false : !row.is_public,
    hasPassword: officialKind ? false : row.has_password === true,
    seatCount: officialKind ? 15 : [4, 8, 12, 15].includes(row.seat_count ?? 0) ? (row.seat_count as number) : undefined,
    // Só-convidados é configuração dos donos UID 1–3 também na
    // oficial: o valor do servidor vale (não força aberta).
    stageInviteOnly: typeof row.stage_invite_only === 'boolean' ? row.stage_invite_only : undefined,
    canEnter: typeof row.can_enter === 'boolean' ? row.can_enter : undefined,
    hostName: officialKind ? 'Fallou Oficial' : cleanText(hostName, 20, 'Host'),
    hostUid: officialKind ? undefined : String(row.owner_uid),
    createdAt: Date.parse(row.created_at) || Date.now(),
    participants: Math.min(10000, Math.max(0, Math.floor(participants) || 0)),
    language: langCode(row.language),
    vibe: ['Descontraída', 'Romântica', 'Festa', 'Calma'].includes(row.vibe) ? row.vibe : 'Descontraída',
    dbId: row.id,
    legacyCode: row.legacy_code ? cleanText(row.legacy_code, 6).toUpperCase() : undefined,
    roomBannedUntil: officialKind ? null : row.banned_until ?? null,
    officialKind,
    officialIsOpen: officialKind ? row.official_is_open === true : undefined,
    officialSlug: officialKind ? cleanText(row.official_slug, 60) || undefined : undefined,
    seatTheme: cleanText(row.seat_theme, 30) || undefined,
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
    // Anúncio oficial usa description; rooms.announcement é só
    // espelho/reserva quando a description não veio na linha.
    announcement: officialKind && typeof row.description === 'string'
      ? cleanText(row.description, 500) || undefined
      : row.announcement ? cleanText(row.announcement, officialKind ? 500 : 100) : undefined,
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
      const { data, error } = await selectPresenceRows(
        sb,
        'uid,display_name,last_seen_at',
        profileUids,
      );
      if (error) logDbError('nomes/presença dos donos não carregaram', error);
      for (const p of data ?? []) {
        names.set(p.uid, p.display_name);
        const seen = profileLastSeenAt(p);
        const at = seen ? Date.parse(seen) : NaN;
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
  // Escada por era do schema real: pré-101 não há seat_count/
  // announcement/official_*; live_activity nunca existiu neste
  // fingerprint (a 101 não a cria) — um degrau só com ela
  // derrubava TODOS os extras, inclusive o selo oficial que
  // esconde a fechada. Cada degrau tira só a coluna que falta.
  const RUNGS = [
    'id,announcement,legacy_code,banned_until,ban_reason,live_activity,live_activity_at,seat_count,is_official,official_kind,official_is_open',
    'id,announcement,legacy_code,banned_until,ban_reason,seat_count,is_official,official_kind,official_is_open',
    'id,announcement,is_official,official_kind,official_is_open',
    'id,is_official,official_kind,official_is_open',
    'id,announcement,legacy_code,banned_until,ban_reason',
    'id,announcement',
    'id',
  ];
  try {
    for (const cols of RUNGS) {
      const res = await sb.from('rooms').select(cols).in('id', ids);
      if (!res.error) {
        for (const row of (res.data ?? []) as unknown as DbRoomRow[]) {
          map.set(row.id, row);
        }
        return map;
      }
    }
  } catch {
    // sem extras
  }
  return map;
}

/**
 * Description oficial (fonte do anúncio) por código, via
 * official_rooms_list — só quando há oficial na lista/busca.
 * A lista pública só traz oficial ABERTA; fechada de dono
 * UID 1–3 mantém rooms.announcement até o live_state da sala.
 * Falha/101 pendente: mapa vazio, sem inventar texto.
 */
async function officialDescriptions(
  rooms: readonly RoomInfo[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const sb = getSupabase();
  if (!sb || !rooms.some((r) => isOfficialRoom(r))) return out;
  try {
    const { data, error } = await sb.rpc('official_rooms_list');
    if (error || !Array.isArray(data)) return out;
    for (const row of data as { code?: unknown; description?: unknown }[]) {
      if (typeof row.code === 'string' && typeof row.description === 'string') {
        out.set(row.code.toUpperCase(), row.description);
      }
    }
  } catch {
    // sem description: vale rooms.announcement
  }
  return out;
}

async function withOfficialDescriptions(
  rooms: RoomInfo[],
): Promise<RoomInfo[]> {
  const descriptions = await officialDescriptions(rooms);
  if (descriptions.size === 0) return rooms;
  return rooms.map((r) => withOfficialDescription(r, descriptions.get(r.code)));
}

function mergeRoomExtras(info: RoomInfo, extra: DbRoomRow | undefined): RoomInfo {
  if (!extra) return info;
  // Selo oficial dos extras manda quando a linha da RPC veio sem
  // ele: é o que esconde a oficial fechada mesmo via RPC antiga.
  const extraKind = officialKindFromServerRow({
    code: info.code,
    owner_uid: info.officialKind || info.hostUid === '0' ? 0 : undefined,
    official_kind: extra.official_kind,
    is_official: extra.is_official,
  });
  const officialKind = info.officialKind ?? extraKind;
  return {
    ...info,
    officialKind,
    officialIsOpen: officialKind
      ? (typeof extra.official_is_open === 'boolean'
        ? extra.official_is_open
        : info.officialIsOpen === true)
      : undefined,
    seatCount: officialKind ? 15 : info.seatCount,
    announcement: officialKind && typeof extra.description === 'string'
      ? cleanText(extra.description, 500) || undefined
      : extra.announcement ? cleanText(extra.announcement, officialKind ? 500 : 100) : info.announcement,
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
      // Oficial fechada some da lista mesmo se a RPC/select a
      // devolver (Festa/Planeta/Momentos consomem daqui).
      return withOfficialDescriptions(visibleOfficialRooms(
        rows.map((r) => mergeRoomExtras(rpcRoomToInfo(r), extras.get(r.id))),
      ));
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
    // Select direto pré/pós-101: select('*') traz o que existe;
    // fechada some aqui, não só na tela.
    return withOfficialDescriptions(visibleOfficialRooms(rows.map((r) =>
      toRoomInfo(r, names.get(r.owner_uid) ?? 'Host', counts.get(r.id) ?? 0),
    )));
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
    const { data: profiles } = await selectPresenceRows(
      sb,
      'uid,display_name,avatar_color,avatar_url,last_seen_at',
      members.map((m) => m.uid),
    );
    const byUid = new Map<number, DbProfileRow>();
    for (const row of profiles ?? []) byUid.set(row.uid, row);
    const now = Date.now();
    return members
      .filter((m) => {
        const row = byUid.get(m.uid);
        const lastSeen = row ? profileLastSeenAt(row) : undefined;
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
export async function getRoomByCodeDetailed(
  code: string,
  viewerUid?: string,
): Promise<RoomByCodeResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'unavailable' };
  const wanted = code.trim().toUpperCase();
  // Oficial fechada: comum/staff nem por código (not-found
  // definitivo, sem ressuscitar por fallback); UID 1–3 inspeciona.
  // Sem viewer declarado vale a sessão deste aparelho.
  const viewer = viewerUid ?? sessionActorUid() ?? undefined;
  const gate = async (room: RoomInfo): Promise<RoomByCodeResult> => {
    if (blockedByClosedOfficialRoom(room, viewer)) {
      return { status: 'not-found' };
    }
    const [withDescription] = await withOfficialDescriptions([room]);
    return { status: 'found', room: withDescription };
  };
  try {
    const rpc = await callServerRpc<DbRoomRow[]>('room_get_by_code', { p_code: wanted });
    if (rpc.status === 'ok') {
      const row = Array.isArray(rpc.data) ? rpc.data[0] : undefined;
      if (!row) return { status: 'not-found' };
      const extras = await publicRoomExtras([row.id]);
      return gate(mergeRoomExtras(rpcRoomToInfo(row), extras.get(row.id)));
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
    return gate(
      toRoomInfo(row, names.get(row.owner_uid) ?? 'Host', counts.get(row.id) ?? 0),
    );
  } catch {
    return { status: 'unavailable' };
  }
}

/** Busca uma sala pelo código de 6 letras. */
export async function getRoomByCode(
  code: string,
  viewerUid?: string,
): Promise<RoomInfo | null> {
  const result = await getRoomByCodeDetailed(code, viewerUid);
  return result.status === 'found' ? result.room : null;
}


/** ID permanente da sala do próprio usuário (ponte 087): leitura
 * por my_cloud_profile().room_code — room_code saiu do grant de
 * select de profiles. Select direto só no pré-087 comprovado
 * (RPC ausente ou resposta antiga sem o campo room_code).
 * Null = não conferiu (recusa/rede): quem chama NÃO inventa
 * código novo por cima do permanente sem saber. */
async function readMyRoomCode(
  uid: string,
): Promise<{ room_code: string | null } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const mine = await myCloudProfileDetail();
  if (mine.status === 'ok' && mine.value
      && Number(mine.value.uid) === Number(uid)
      && 'room_code' in mine.value) {
    return {
      room_code: typeof mine.value.room_code === 'string' && mine.value.room_code
        ? mine.value.room_code
        : null,
    };
  }
  if (mine.status === 'refused') return null;
  if (mine.status === 'ok' && mine.value
      && Number(mine.value.uid) !== Number(uid)) return null;
  // Pré-087 comprovado: leitura direta antiga.
  const { data, error } = await sb
    .from('profiles')
    .select('room_code')
    .eq('uid', Number(uid))
    .maybeSingle();
  if (error) {
    if (!columnMissing(error)) logDbError('ID permanente da sala não conferido', error);
    return columnMissing(error) ? { room_code: null } : null;
  }
  const prof = data as { room_code?: string | null } | null;
  return { room_code: prof?.room_code ? String(prof.room_code) : null };
}

/** Vincula o código numérico como ID permanente da minha sala.
 * Pós-087 é bind_my_room_code(p_room_code) -> text (código final
 * vinculado; se já havia um permanente, ele manda e volta aqui
 * para o cliente adotar). Update direto em profiles.room_code só
 * no pré-087 comprovado (RPC ausente); recusa/permission denied
 * nunca mascara com escrita direta. Null = não vinculou. */
async function bindMyRoomCode(
  uid: string,
  code: string,
): Promise<{ bound: string } | { taken: true } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  if (!isRpcKnownMissing('bind_my_room_code')) {
    try {
      const rpc = await sb.rpc('bind_my_room_code', { p_room_code: code });
      if (!rpc.error) {
        markRpcPresent('bind_my_room_code');
        const bound = typeof rpc.data === 'string' && rpc.data
          ? rpc.data
          : code;
        return { bound };
      }
      if (!rpcMissing(rpc.error)) {
        markRpcPresent('bind_my_room_code');
        // Código já vinculado a outro perfil/sala: colisão de
        // verdade — quem chama sorteia outro e vincula de novo,
        // sem criar sala com código alheio.
        if (/já vinculado a outro perfil|já pertence à sala de outra pessoa/i.test(rpc.error.message ?? '')) {
          return { taken: true };
        }
        logDbError('ID permanente da sala não vinculado', rpc.error);
        return null;
      }
      markRpcMissing('bind_my_room_code');
    } catch (e) {
      logDbError('ID permanente da sala não vinculado', e);
      return null;
    }
  }
  // Pré-087 comprovado (bind_my_room_code ausente).
  const { error } = await sb
    .from('profiles')
    .update({ room_code: code })
    .eq('uid', Number(uid));
  if (error) {
    if (/duplicate|unique|23505/i.test(`${error.message ?? ''} ${error.code ?? ''}`)) {
      return { taken: true };
    }
    if (!columnMissing(error)) logDbError('ID permanente da sala não vinculado', error);
    return null;
  }
  return { bound: code };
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
    // Preflight de vínculo (testes reais 30/12): sessão divergente
    // OU sem vínculo (unknown — perfil preso a sessão antiga, caso
    // UID 3) caía no insert e ouvia "saia e entre de novo", que não
    // resolve. Agora tenta vincular a sessão atual em todo caso não
    // vinculado; falha do vínculo não barra conta comum (o insert
    // decide), só mismatch comprovado depois da tentativa barra.
    let linkErrorMessage: string | null = null;
    const tryLinkSession = async (): Promise<boolean> => {
      try {
        const { data, error } = await sb.rpc('link_my_auth_id', { p_uid: Number(profile.uid) });
        if (!error && data === true) {
          linkErrorMessage = null;
          return true;
        }
        linkErrorMessage = error?.message ?? 'vínculo não confirmado pelo servidor';
        return false;
      } catch (e) {
        linkErrorMessage = e instanceof Error ? e.message : 'falha de rede ao vincular';
        return false;
      }
    };
    if (shouldAttemptRoomCreateLink(await checkRoomCreateSession(profile.uid))) {
      await tryLinkSession();
      if (roomCreateBlocked(await checkRoomCreateSession(profile.uid))) {
        throw new Error(roomCreateRefusalMessage(linkErrorMessage));
      }
    }
    // F7: código antigo com letras NUNCA volta como código
    // atual nem é regravado em profiles.room_code — ele vira
    // legacy_code da sala nova e o código atual nasce numérico.
    let legacyCode: string | null =
      room.legacyCode && !isNumericRoomCode(room.legacyCode)
        ? String(room.legacyCode).toUpperCase()
        : null;
    if (!isNumericRoomCode(room.code)) {
      legacyCode = legacyCode ?? String(room.code).toUpperCase();
      const { randomRoomCode } = await import('./types');
      room = { ...room, code: randomRoomCode() };
    }
    try {
      const prof = await readMyRoomCode(profile.uid);
      if (prof?.room_code && isNumericRoomCode(String(prof.room_code))) {
        room = { ...room, code: String(prof.room_code) };
      } else if (prof) {
        if (prof.room_code) {
          legacyCode = legacyCode ?? String(prof.room_code).toUpperCase();
        }
        // Colisão de código (já vinculado a outro perfil/sala):
        // sorteia outro e vincula de novo — a sala nunca nasce
        // com código permanente de outra pessoa.
        for (let bindAttempt = 0; bindAttempt < 8; bindAttempt += 1) {
          const bound = await bindMyRoomCode(profile.uid, room.code);
          if (bound && 'bound' in bound && isNumericRoomCode(bound.bound)) {
            room = { ...room, code: bound.bound };
            break;
          }
          if (!bound || !('taken' in bound)) break;
          const { randomRoomCode } = await import('./types');
          room = { ...room, code: randomRoomCode() };
        }
      }
      // prof null = não conferiu (recusa/rede): segue com o código
      // local sem regravar por cima do permanente no escuro; o
      // insert da sala e a colisão abaixo continuam valendo.
    } catch (e) {
      logDbError('ID permanente da sala não conferido', e);
    }
    let data: DbRoomRow | null = null;
    let error: { message?: string; code?: string } | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const payload: Record<string, unknown> = {
        owner_uid: Number(profile.uid),
        code: room.code,
        title: room.name,
        theme: room.topic,
        language: LANG_TO_LABEL[room.language ?? 'pt-BR'],
        vibe: room.vibe ?? 'Descontraída',
        is_public: !room.isPrivate,
        cover_url: safeRoomCoverUrl(room.coverUrl) ?? null,
      };
      if (legacyCode) payload.legacy_code = legacyCode;
      let ins = await sb.from('rooms').insert(payload).select('*').single();
      if (ins.error && legacyCode && columnMissing(ins.error)) {
        // Servidor pré-086 sem legacy_code: sala nasce numérica
        // mesmo assim; o código antigo só existia local/perfil.
        legacyCode = null;
        delete payload.legacy_code;
        ins = await sb.from('rooms').insert(payload).select('*').single();
      }
      // Recusa 42501 pode ser vínculo que só o insert revela
      // (sessão nova, perfil preso à antiga): vincula e repete o
      // MESMO insert uma vez, sem pedir sair/entrar. Se o vínculo
      // não confirmar, não repete à toa.
      if (ins.error?.code === '42501' && attempt === 0 && await tryLinkSession()) {
        ins = await sb.from('rooms').insert(payload).select('*').single();
      }
      data = (ins.data as DbRoomRow | null) ?? null;
      error = ins.error;
      if (data) break;
      // ID numérico colidiu com outra sala: sorteia outro e vincula.
      const msg = String(error?.message ?? '');
      if (!/duplicate|unique|23505/i.test(msg + String(error?.code ?? ''))) break;
      const { randomRoomCode } = await import('./types');
      room = { ...room, code: randomRoomCode() };
      const bound = await bindMyRoomCode(profile.uid, room.code);
      if (bound && 'bound' in bound && isNumericRoomCode(bound.bound)) {
        room = { ...room, code: bound.bound };
      }
    }
    if (error || !data) {
      // Corrida: outra aba criou a sala no meio do caminho.
      const retry = await getMyRoom(profile.uid);
      if (!retry) {
        // Antes este erro era engolido em silêncio e a sala ficava só no
        // aparelho (a "Pudim" 49HBYS do Gabriel nunca chegou ao banco).
        logDbError('criação da sala não gravada', error ?? 'sem dados');
      }
      if (retry) return { room: retry, existing: true };
      if (error?.code === '42501') {
        throw new Error(roomCreateRefusalMessage(linkErrorMessage));
      }
      return null;
    }
    const row = data as DbRoomRow;
    return { room: toRoomInfo(row, profile.name, 0), existing: false };
  } catch (e) {
    // Erro honesto de vínculo/recusa sobe para a tela; resto vira null.
    if (e instanceof Error && /criar a sala|não foi criada|diagnóstico do painel|sessão verificada da sua conta/.test(e.message)) throw e;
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
    // Pré-101 não há announcement: sem escada o reset inteiro
    // falhava por uma coluna que ainda não existe.
    const bodies: Record<string, unknown>[] = [
      { title: 'Minha sala', theme: null, cover_url: null, welcome_message: null, announcement: null },
      { title: 'Minha sala', theme: null, cover_url: null, welcome_message: null },
      { title: 'Minha sala', theme: null, cover_url: null },
    ];
    for (const body of bodies) {
      const { error } = await sb
        .from('rooms')
        .update(body)
        .eq('code', code.trim().toUpperCase())
        .eq('owner_uid', Number(uid));
      if (!error) return true;
      if (!columnMissing(error)) return false;
    }
    return false;
  } catch {
    return false;
  }
}


/* ---------------- PIN da sala (4–6 dígitos, ponte 093) ---------------- */

export type RoomPasswordResult =
  | { status: 'ok'; expiresAt?: string | null }
  | { status: 'wrong' }
  | { status: 'locked'; retryAfterSeconds?: number }
  | { status: 'denied' }
  | { status: 'missing' }
  | { status: 'error'; message?: string };

/**
 * Dono define/troca (PIN de 4 a 6 dígitos) ou remove (pin null) o PIN
 * da própria sala. O hash mora só no servidor; sem a ponte, devolve
 * 'missing' para a tela avisar honestamente em vez de fingir proteção.
 * Moderador/painel nunca definem nem veem o PIN (painel só remove).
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
 * Confere o PIN digitado no servidor (só estado volta, PIN/hash
 * nunca). Tentativas erradas travam no banco por usuário/IP/sala;
 * banido/lista negra/bloqueado volta 'denied' genérico, nem com PIN
 * certo. Sem a ponte, 'missing' e a entrada continua barrada.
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
      | { ok?: boolean; locked_seconds?: number; status?: string;
          expires_at?: string | null }
      | null;
    if (row?.ok) return { status: 'ok', expiresAt: row.expires_at ?? null };
    if (row?.status === 'denied') return { status: 'denied' };
    if ((row?.locked_seconds ?? 0) > 0 || row?.status === 'locked') {
      return { status: 'locked', retryAfterSeconds: row?.locked_seconds };
    }
    return { status: 'wrong' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * "Estou em festa" do perfil (ponte 093): o servidor só devolve
 * para quem segue a pessoa (ou ela mesma/UID 1) e não vaza nome
 * nem dono de sala trancada/privada. Sem a ponte, null e o perfil
 * segue como antes — nada de festa inventada no cliente.
 */
export interface PartyStatusRow {
  inParty: boolean;
  roomCode: string | null;
  roomName: string | null;
  hostUid: string | null;
  hasPassword: boolean;
  isPrivate: boolean;
  canEnter: boolean;
}

export async function getPartyStatus(
  targetUid: string,
): Promise<PartyStatusRow | null> {
  const sb = getSupabase();
  if (!sb || !/^\d+$/.test(targetUid)) return null;
  try {
    const { data, error } = await sb.rpc('profile_party_status', {
      p_target_uid: Number(targetUid),
    });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as
      | { in_party?: boolean; room_code?: string | null;
          room_name?: string | null; host_uid?: number | null;
          has_password?: boolean; is_private?: boolean;
          can_enter?: boolean }
      | null;
    if (!row) return null;
    return {
      inParty: row.in_party === true,
      roomCode: row.room_code ?? null,
      roomName: row.room_name ?? null,
      hostUid: row.host_uid != null ? String(row.host_uid) : null,
      hasPassword: row.has_password === true,
      isPrivate: row.is_private === true,
      canEnter: row.can_enter === true,
    };
  } catch {
    return null;
  }
}

/**
 * Porta mínima da sala trancada (ponte 093): sem passe devolve só
 * código + bandeiras para a tela do PIN abrir (convite não fura
 * PIN); autorizado devolve nome, dono e o id da sala (roomId) —
 * sem o id a privada autorizada entrava num stub sem membros/
 * heartbeat/chat/cadeiras do servidor. Null sem a ponte.
 */
export async function getRoomEntryInfo(code: string): Promise<{
  code: string; name: string | null; hostUid: string | null;
  hostName: string | null; isPrivate: boolean; hasPassword: boolean;
  authorized: boolean; canEnter: boolean; roomId: string | null;
} | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('room_entry_info', {
      p_code: code.trim().toUpperCase(),
    });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as
      | { code?: string; name?: string | null; host_uid?: number | null;
          host_name?: string | null; is_private?: boolean;
          has_password?: boolean; authorized?: boolean;
          can_enter?: boolean; room_id?: string | null }
      | null;
    if (!row?.code) return null;
    return {
      code: row.code,
      name: row.name ?? null,
      hostUid: row.host_uid != null ? String(row.host_uid) : null,
      hostName: row.host_name ?? null,
      isPrivate: row.is_private === true,
      hasPassword: row.has_password === true,
      authorized: row.authorized === true,
      canEnter: row.can_enter === true,
      // Id só vale autorizado; sem autorização o cliente nem
      // guarda o que viesse (defesa em profundidade).
      roomId: row.authorized === true &&
        typeof row.room_id === 'string' && row.room_id
        ? row.room_id
        : null,
    };
  } catch {
    return null;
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
    // Escada pré-101: announcement só nasce na 101 e
    // welcome_message pode faltar sozinha — tira só a coluna
    // que o erro nomeia, sem perder a outra em silêncio.
    const { welcome_message: _w, announcement: _a, ...base } = payload;
    const variants: Record<string, unknown>[] = [
      payload,
      { ...base, welcome_message: payload.welcome_message },
      { ...base, announcement: payload.announcement },
      base,
    ];
    let data: { code: string; cover_url: string | null }[] | null = null;
    let error: { message?: string; code?: string } | null = null;
    // (tipos largos p/ escada de variantes abaixo)
    for (const body of variants) {
      const res = await run(body);
      data = res.data as { code: string; cover_url: string | null }[] | null;
      error = res.error as { message?: string; code?: string } | null;
      if (!error || !columnMissing(error)) break;
    }
    if (error) return { ok: false, error: detail(error) };
    if (!data || data.length === 0) {
      // Nenhuma sala do dono na nuvem: cria agora com o que ele editou,
      // em vez de falhar para sempre numa sala só-local.
      // Mesma escada do update: insert pré-101 sem announcement.
      let ins: {
        data: { code: string; cover_url: string | null }[] | null;
        error: { message?: string; code?: string } | null;
      } = { data: null, error: null };
      for (const body of variants) {
        const res = await sb.from('rooms').insert({
          owner_uid: Number(uid),
          code: targetCode,
          ...body,
        }).select('code, cover_url');
        ins = {
          data: res.data as { code: string; cover_url: string | null }[] | null,
          error: res.error as { message?: string; code?: string } | null,
        };
        if (!ins.error || !columnMissing(ins.error)) break;
      }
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
        if (rpcMissing(rpc.error) || columnMissing(rpc.error)) {
          // Ausente (fingerprint real) ou quebrada por coluna que
          // não existe neste schema: presença direta de hoje,
          // entrada comum e oficial não quebram por isso.
          markRpcMissing('room_join');
        } else if (!isUnverifiedSessionError(rpc.error)) {
          markRpcPresent('room_join');
          logDbError('entrada na sala recusada pelo servidor', rpc.error);
          return;
        }
      }
    }
    // Presença NÃO toca seat/is_speaker: o upsert antigo gravava
    // seat=null por cima e, pousando depois do espelho da cadeira
    // (entrada e subida em paralelo), apagava a cadeira recém-tomada
    // no banco — sentado na tela, sem publicação no LiveKit e
    // plateia para os outros. Sem os campos, linha nova nasce
    // ouvinte (default null/false) e linha existente preserva a
    // cadeira. Assento velho de sessão anterior quem limpa é o
    // SeatStore.start (só quando ainda não sentei nesta sessão).
    const { error } = await sb.from('room_members').upsert(
      { room_id: roomId, uid: Number(uid), display_name: displayName, joined_at: new Date().toISOString() },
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
): Promise<RoomModerationPersistResult> {
  const rpc = await callServerRpc('room_seat_lock_set', {
    p_code: code.trim().toUpperCase(),
    p_seat: seat,
    p_locked: locked,
  });
  if (rpc.status === 'refused') {
    logDbError('tranca de cadeira recusada pelo servidor', rpc.error);
    return 'refused';
  }
  // ok = gravou; missing/unverified = pré-063, vale fio/local.
  return rpc.status === 'ok' ? 'server' : 'legacy';
}

export async function roomSettingsSet(
  code: string,
  settings: { seatCount?: number; stageInviteOnly?: boolean; isPublic?: boolean },
): Promise<RoomModerationPersistResult> {
  const rpc = await callServerRpc('room_settings_set', {
    p_code: code.trim().toUpperCase(),
    p_seat_count: settings.seatCount ?? null,
    p_stage_invite_only: settings.stageInviteOnly ?? null,
    p_is_public: settings.isPublic ?? null,
  });
  if (rpc.status === 'refused') {
    logDbError('configuração da sala recusada pelo servidor', rpc.error);
    return 'refused';
  }
  return rpc.status === 'ok' ? 'server' : 'legacy';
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

/** Expulsar (105 preparada): cooldown no servidor quando a RPC
 * existir; sem ela, 'unavailable' silencioso — fio/cooldown local
 * continuam valendo e nada de aviso falso na tela. */
export async function roomKickSet(code: string, targetUid: string, minutes = 5): Promise<'ok' | 'unavailable'> {
  if (isAppOwner(targetUid)) return 'unavailable';
  const r = await roomModerationRpc('room_kick_set', {
    p_code: code.trim().toUpperCase(),
    p_target_uid: Number(targetUid),
    p_minutes: minutes,
  }, 'expulsao recusada pelo servidor').catch(() => 'unavailable' as const);
  return r === 'server' ? 'ok' : 'unavailable';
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
  // Canal oficial (from_uid 0) é só do UID 1 (089): não sai só pela
  // flag do chamador, e UID 2–3 nunca transmite como Fallou Oficial
  // — anuncia assinado como ele mesmo (from_uid próprio, sem a flag).
  // Cliente modificado ignora isto; a trava de verdade é a RLS e o
  // trigger da 089 (falou_verified_actor_uid(1) = 1 no servidor).
  if (fromUid === OFFICIAL_UID) {
    if (!opts?.official) return null;
    if (resolveActorUid(opts.actorUid) !== '1') return null;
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
      // Colunas explícitas: grants por coluna da 089 (select *
      // quebraria com kind/megaphone_key fora do grant do cliente).
      .select('id,from_uid,to_uid,text,audio_url,audio_duration,created_at,read_at')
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

/**
 * Apaga TODAS as DMs de um usuário na nuvem (enviadas e recebidas).
 * O canal Fallou Oficial (from_uid 0) NUNCA entra: usuário não apaga
 * o Oficial; só o UID 1 limpa com /clear (admin_clear_official).
 * Servidor (089): RPC verifica a sessão vinculada e apaga só as
 * minhas DMs não oficiais.
 */
export async function deleteAllDirectMessagesOnCloud(myUid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return true;
  if (!isValidUid(myUid) || resolveActorUid(myUid) !== myUid) return false;
  try {
    // Sem fallback de delete direto (089 final, enxerto 4): RPC
    // ausente ou recusa = falha visível para a tela, nunca delete
    // direto na tabela como plano B. Na janela cliente->SQL o
    // apagar falha honestamente até a 089 aplicar; nada some
    // fingindo exclusão (social.ts mantém a thread local).
    const { error } = await sb.rpc('delete_my_dm_conversations');
    if (!error) return true;
    logDbError('exclusão de todas as DMs recusada', error);
    return false;
  } catch (e) {
    logDbError('exclusão de todas as DMs recusada', e);
    return false;
  }
}

/**
 * Apaga SÓ a conversa direta com um contato na nuvem (os dois
 * sentidos). Oficial (UID 0) e a própria conta são recusados aqui,
 * no social e no servidor (089) — nenhuma camada apaga o Oficial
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
    // Sem fallback de delete direto (089 final, enxerto 4): idem
    // deleteAllDirectMessagesOnCloud — falha visível, nunca plano B
    // direto na tabela.
    const { error } = await sb.rpc('delete_dm_conversation', { p_other_uid: other });
    if (!error) return true;
    logDbError('exclusão da conversa recusada', error);
    return false;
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
    // Sequência comum só entrega >=100000: staff/faixa morta/UID 1
    // vindos da sequência são recusados, nunca adotados.
    const allocated = Number(data);
    if (!Number.isInteger(allocated) || allocated < 100000) return null;
    return String(allocated);
  } catch {
    return null;
  }
}

/**
 * Aloca um UID no servidor. Admins usam 1–50 (Gabriel = 1, se livre ou já dele);
 * usuários comuns usam a sequência a partir de 100000. Null = sem Supabase/falha.
 *
 * Ponte 087: alocação é pelo register_profile (sem p_requested_uid o
 * servidor aloca da sequência 100000 ou devolve o UID já vinculado ao
 * e-mail confirmado da sessão; dono verificado volta como 1). A
 * sequência direta (next_user_uid) só é reserva do servidor pré-087,
 * quando register_profile comprovadamente não existe — com a RPC
 * presente, sessão divergente/ausente NÃO queima UID pela sequência
 * nem inventa UID local: devolve null e quem chama mostra o erro.
 */
export async function allocateUidOnline(isAdmin: boolean, email: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const wantedEmail = email?.trim().toLowerCase() ?? '';
    // E-mail efetivo da alocação: o informado, ou o da sessão quando
    // o chamador não informou (login social). Sessão de OUTRA conta
    // nunca aloca para o e-mail informado.
    const sessionEmail = await verifiedSessionEmail();
    const effectiveEmail = wantedEmail || sessionEmail || '';
    const sessionProves = Boolean(
      effectiveEmail && sessionEmail && sessionEmail === effectiveEmail,
    );
    if (sessionProves && !isRpcKnownMissing('register_profile')) {
      let rpc = await sb.rpc('register_profile', {});
      // Corrida transitória/idempotente (ponte 087): "Cadastro
      // concorrente" e "Conta já cadastrada nesta sessão" ganham
      // UM retry — o segundo cai no caminho existente do servidor.
      // Sem loop: persistindo, devolve null honesto abaixo.
      if (rpc.error && /cadastro concorrente|conta já cadastrada nesta sessão/i.test(rpc.error.message ?? '')) {
        await new Promise((resolve) => { setTimeout(resolve, 500); });
        rpc = await sb.rpc('register_profile', {});
      }
      if (!rpc.error) {
        markRpcPresent('register_profile');
        const rpcRow = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
          | { uid?: unknown }
          | null
          | undefined;
        const rpcUid = Number(rpcRow?.uid);
        if (!Number.isInteger(rpcUid) || rpcUid <= 0) return null;
        // UID alocado válido: dono 1, staff 2–50 ou comum >=100000.
        // Faixa morta 51–99999 nunca é adotada.
        if (!(rpcUid >= 1 && rpcUid <= 50) && rpcUid < 100000) return null;
        // Fronteira do UID 1 (2026-12-17): dono verificado só aceita
        // o 1 (UID 1 aposentado no reset não rebaixa o dono para
        // comum em silêncio) e comum nunca recebe o 1.
        const verdict = decideServerUidChange({
          email: effectiveEmail,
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
        // para a sequência antiga (revogada na 062/087).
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
      return '1';
    }
    // Sem sessão que prove o e-mail: se register_profile já é
    // conhecido neste servidor, alocar pela sequência furaria a
    // ponte — null honesto. Sem saber ainda, a sonda sem sessão é
    // segura (a RPC recusa sem criar nada) e só a ausência
    // comprovada libera a sequência pré-087.
    if (isRpcKnownPresent('register_profile')) return null;
    if (!sessionEmail && !isRpcKnownMissing('register_profile')) {
      const probe = await sb.rpc('register_profile', {});
      if (!probe.error) {
        // Sem sessão a RPC não deveria criar; se criou/devolveu,
        // trata como presente e não usa UID sem prova de e-mail.
        markRpcPresent('register_profile');
        return null;
      }
      if (rpcMissing(probe.error)) {
        markRpcMissing('register_profile');
      } else {
        markRpcPresent('register_profile');
        logDbError('alocação de UID sem sessão verificada recusada', probe.error);
        return null;
      }
    }
    if (sessionEmail && wantedEmail && sessionEmail !== wantedEmail
        && !isRpcKnownMissing('register_profile')) {
      // Sessão divergente e register ainda não sondado: não dá para
      // sondar sem alocar para a conta da sessão. Pré-087 conhecido
      // cai na sequência abaixo; desconhecido falha honesto em vez
      // de queimar UID que o ensureProfile recusaria depois.
      return null;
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
    // Colisão de UID NÃO é decidida aqui antes da ponte: com
    // register_profile presente (087), quem decide o UID pedido
    // (honra, aloca outro ou recusa ocupado) é o servidor, com a
    // sessão provando o e-mail. A conferência de colisão antiga só
    // roda no fallback direto pré-087, mais abaixo.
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
    // Ponte 087: cadastro/vínculo por register_profile com os 13
    // parâmetros atuais + p_requested_uid (o UID que este aparelho
    // já tem/alocou). UID, e-mail, auth_id e created_at são do
    // servidor: dono verificado volta como UID 1, conta antiga
    // vincula pelo e-mail confirmado mantendo o UID, UID pedido
    // livre é honrado e UID ocupado é recusado/alocado pelo
    // servidor — nunca insert direto por cima.
    // A RPC é tentada sempre que há e-mail, mesmo sem sessão neste
    // aparelho: é ela que prova se existe neste servidor. Ausente
    // comprovada (pré-087) cai no insert/update direto de hoje;
    // presente recusando (sessão, e-mail divergente, check, schema,
    // UID ocupado) devolve o erro real classificado e NUNCA cai
    // para insert direto — furaria a policy segura da ponte.
    // Parâmetro fora da whitelist do servidor vira null (mantém o
    // que já está na nuvem) em vez de derrubar a sincronização.
    let mainViaRpc = false;
    const sentToRegister = new Set<string>();
    const normalizedGender = normalizeGender(input.gender);
    if (!isRpcKnownMissing('register_profile') && input.email?.trim()) {
      const rpcName = input.name?.trim();
      const rpcParams = {
        p_display_name:
          rpcName && rpcName.length >= 2 ? rpcName.slice(0, 20) : null,
        p_birth_date:
          input.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)
            ? input.birthDate
            : null,
        // Gender sempre lowercase na escrita (produção anterior
        // gravou capitalizado; a leitura normaliza).
        p_gender: normalizedGender ?? null,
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
        p_requested_uid: uidNum,
      };
      if (rpcParams.p_gender) sentToRegister.add('gender');
      if (rpcParams.p_bio !== null) sentToRegister.add('bio');
      if (rpcParams.p_pet_id) sentToRegister.add('petId');
      if (rpcParams.p_birth_date) sentToRegister.add('birthDate');
      if (rpcParams.p_country) sentToRegister.add('country');
      if (rpcParams.p_hide_age !== null) sentToRegister.add('hideAge');
      let rpc = await sb.rpc('register_profile', rpcParams);
      // Corrida transitória/idempotente (ponte 087): "Cadastro
      // concorrente" é retry, não pendente permanente; "Conta já
      // cadastrada nesta sessão" cai no caminho existente no
      // retry. UM retry só, sem loop — persistindo, a mensagem
      // específica classificada abaixo vai para a tela.
      if (rpc.error && /cadastro concorrente|conta já cadastrada nesta sessão/i.test(rpc.error.message ?? '')) {
        await new Promise((resolve) => { setTimeout(resolve, 500); });
        rpc = await sb.rpc('register_profile', rpcParams);
      }
      if (!rpc.error) {
        markRpcPresent('register_profile');
        const rpcRow = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
          | { uid?: unknown }
          | null
          | undefined;
        const rpcUid = Number(rpcRow?.uid);
        if (!Number.isInteger(rpcUid) || rpcUid <= 0) return null;
        if (!(rpcUid >= 1 && rpcUid <= 50) && rpcUid < 100000) {
          return { error: 'O servidor devolveu um ID inválido para a conta. Cadastro interrompido por segurança; nenhum dado foi apagado.' };
        }
        // Servidor alocou/vinculou outro UID (ex.: conta antiga do
        // mesmo e-mail, ou UID pedido ocupado): quem chama corrige
        // a conta local e o próximo sync completa os secundários.
        // Cruzar a fronteira do UID 1 (dono rebaixado por UID 1
        // aposentado, ou comum promovido a 1) nunca é adotado.
        const verdict = decideServerUidChange({
          email: input.email,
          requestedUid: String(uidNum),
          serverUid: String(rpcUid),
        });
        if (!verdict.adopt) return { error: verdict.message };
        if (rpcUid !== uidNum) return { uidChanged: String(rpcUid) };
        mainViaRpc = true;
      } else if (rpcMissing(rpc.error)) {
        // Assinatura antiga (13 parâmetros, sem p_requested_uid)
        // também responde PGRST202, mas o hint nomeia a função que
        // existe: register presente com schema velho NÃO libera
        // insert direto, é erro de schema classificado.
        const hint = `${(rpc.error as { hint?: string }).hint ?? ''} ${(rpc.error as { details?: string }).details ?? ''}`;
        if (/register_profile/.test(hint)) {
          markRpcPresent('register_profile');
          logDbError('ensureProfile: register_profile recusado', rpc.error);
          return {
            error:
              classifyRegistrationSyncError(rpc.error.message, rpc.error.code) ??
              'O servidor ainda não recebeu a atualização do cadastro (ponte 087). Seu cadastro ficou guardado neste aparelho; tente concluir de novo depois da atualização — não crie outra conta.',
          };
        }
        markRpcMissing('register_profile');
      } else if (/failed to fetch|network|timeout|timed out|abort|offline|load failed/i.test(rpc.error.message ?? '')) {
        // Rede no meio: não prova presença nem ausência e a
        // requisição pode ter pousado — nada de insert direto
        // duplicando; o próximo sync confere pelo mesmo UID.
        logDbError('ensureProfile: register_profile sem resposta', rpc.error);
        return null;
      } else {
        markRpcPresent('register_profile');
        logDbError('ensureProfile: register_profile recusado', rpc.error);
        // Erro real classificado (schema/check/sessão/e-mail
        // divergente/UID ocupado), nunca null mudo nem "sem conexão".
        return {
          error:
            classifyRegistrationSyncError(rpc.error.message, rpc.error.code) ??
            'O servidor recusou concluir o cadastro agora. Confira os dados e tente de novo; nenhum dado foi apagado.',
        };
      }
    }
    if (!mainViaRpc && !input.email?.trim() && !isRpcKnownMissing('register_profile')) {
      // Sem e-mail não há como provar a conta para a ponte nem
      // sondar a RPC: insert/update direto (email/is_admin/xp/
      // level, fora dos grants 087) só no pré-087 COMPROVADO
      // (register_profile ausente conhecido). Presente ou ainda
      // não sondado: erro específico, pendente preservado.
      return {
        error:
          'Sua sessão ainda não está verificada/vinculada para concluir o cadastro. Entre de novo com a sua conta e tente outra vez; nenhum dado foi apagado.',
      };
    }
    if (!mainViaRpc && input.email?.trim()) {
      // Fallback direto só com a colisão canônica confirmada sem
      // colisão; sem a 087 no servidor, nada de insert direto.
      // Colisão só na forma canônica (p_uid, p_email) da 087, na
      // mesma sessão da ponte: a legada (p_uid) é oráculo de UID
      // alheio e o select direto de e-mail é a brecha — nenhum dos
      // dois é fallback. PGRST202 = servidor ainda sem a 087:
      // cadastro guardado neste aparelho, erro específico.
      const collision = await sb.rpc('profile_uid_collision', {
        p_uid: uidNum,
        p_email: input.email.trim().toLowerCase(),
      });
      if (collision.error && rpcSignatureMissing(collision.error)) {
        return {
          error:
            'O servidor ainda não recebeu a atualização do cadastro (ponte 087). Seu cadastro ficou guardado neste aparelho; tente concluir de novo depois da atualização — não crie outra conta.',
        };
      }
      let collides = !collision.error && collision.data === true;
      if (collision.error) {
        const specific = classifyRegistrationSyncError(
          collision.error.message,
          collision.error.code,
        );
        return specific ? { error: specific } : null;
      }
      if (collides) {
        if (uidNum === 1) {
          return {
            error:
              'O ID 1 já existe no servidor ligado a outro e-mail. Nada foi apagado nem criado como usuário comum; avise o suporte para liberar o ID 1 do dono.',
          };
        }
        const fresh = await nextUid();
        if (!fresh || Number(fresh) < 100000) return { error: 'O servidor tentou entregar um ID inválido para uma conta comum. Cadastro interrompido por segurança.' };
        return { uidChanged: fresh };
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
          if (error) logDbError('ensureProfile: update do perfil recusado', error);
          const specific = error
            ? classifyRegistrationSyncError(error.message, error.code)
            : 'Sua sessão ainda não está verificada/vinculada para concluir o cadastro. Entre de novo com a sua conta e tente outra vez; nenhum dado foi apagado.';
          return specific ? { error: specific } : null;
        }
      }
    } else {
      const { data, error } = await sb
        .from('profiles')
        .insert({
          uid: uidNum,
          // coins fora do insert: produção anterior nem tem a coluna
          // e o cliente nunca manda coins (schema cache/ouro do
          // servidor). Gender já nasce lowercase na mesma gravação.
          xp: 0,
          level: 1,
          // Linha nova de staff já nasce admin pela faixa do UID.
          is_admin: uidNum >= 1 && uidNum <= 50,
          ...(normalizedGender ? { gender: normalizedGender } : {}),
          ...fields,
        })
        .select('uid');
      // INSERT recusado (ex.: UID 1 bloqueado pela trava antes da
      // migração 038) não some mais em silêncio nem finge sucesso:
      // recusa de regra conhecida vira erro específico para a tela.
      if (error || !data || data.length === 0) {
        if (error) logDbError('ensureProfile: insert do perfil recusado', error);
        const specific = error
          ? classifyRegistrationSyncError(error.message, error.code)
          : 'Sua sessão ainda não está verificada/vinculada para concluir o cadastro. Entre de novo com a sua conta e tente outra vez; nenhum dado foi apagado.';
        return specific ? { error: specific } : null;
      }
    }
    // Updates secundários (colunas de migrações separadas): coluna que
    // ainda não existe é pulada sem quebrar; qualquer outro erro é
    // falha de verdade e o retorno final vira null (o perfil local
    // continua valendo e o próximo sync tenta de novo).
    let secondaryFailed = false;
    let secondaryError: string | null = null;
    const noteSecondary = (label: string, error: unknown, data?: unknown[] | null) => {
      if (error && columnMissing(error)) return;
      if (!error && data && data.length > 0) return;
      if (error) {
        logDbError(`ensureProfile: update de ${label} recusado`, error);
        const e = error as { message?: string; code?: string };
        secondaryError ??= classifyRegistrationSyncError(e.message, e.code);
      }
      secondaryFailed = true;
    };
    // Gênero em chamada separada, sempre lowercase. Via register ele
    // já foi gravado pela RPC: repetir direto pode bater na trava
    // de imutabilidade do trigger, então só o fallback direto grava.
    if (normalizedGender && !sentToRegister.has('gender')) {
      try {
        const { data, error } = await sb.from('profiles').update({ gender: normalizedGender }).eq('uid', uidNum).select('uid');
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
      if (input.bio !== undefined && !sentToRegister.has('bio')) extraFields.bio = input.bio;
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
      if (input.petId !== undefined && !sentToRegister.has('petId')) reg.pet_id = input.petId;
      if (input.birthDate !== undefined && !sentToRegister.has('birthDate')) reg.birth_date = input.birthDate;
      if (input.country !== undefined && !sentToRegister.has('country')) reg.country = input.country;
      if (input.hideAge !== undefined && !sentToRegister.has('hideAge')) reg.hide_age = input.hideAge;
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
    if (secondaryError) return { error: secondaryError };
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
  createdAt?: number;
  /** Painel retirado (panel_revoked_at) do próprio perfil, epoch ms. */
  panelRevokedAt?: number;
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
          'uid,display_name,avatar_color,avatar_url,provider,gender,age,birth_date,country,hide_age,bio,pet_id,interests,language,vibe,cover_photos,tags,equipped_frame,equipped_bubble,xp,terms_accepted_at,terms_version,panel_revoked_at',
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
      gender: cloudGender(row.gender as string | null | undefined),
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
      createdAt: row.created_at ? Date.parse(row.created_at as string) || undefined : undefined,
      panelRevokedAt: row.panel_revoked_at
        ? Date.parse(row.panel_revoked_at as string) || undefined
        : undefined,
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

/** Sincroniza XP/nível do perfil (chamado quando mudam no app).
 * Ouro NÃO sobe daqui: saldo de ouro é do servidor (054/055) e a
 * coluna legada `coins` está fechada ao cliente — mandar coins no
 * update/insert derruba a chamada com erro de schema cache do
 * PostgREST (conta Trem, 2026-12-17). O parâmetro gold fica só para
 * validação/compatibilidade da chamada.
 * Ponte 087: xp/level saem do grant de update de profiles; quem
 * grava é sync_my_xp(p_xp) -> (uid, xp, level), do próprio dono
 * da sessão. Update direto só no pré-087 comprovado (RPC
 * ausente); permission denied/recusa nunca é mascarado com
 * escrita direta nem vira sucesso fingido. */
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
    console.warn('[Fallou] db.gold-xp-invalid causa=server-rule');
    captureDbError('ouro/XP inválido recusado', { kind: 'server-rule' });
    return false;
  }
  // sync_my_xp grava o XP da SESSÃO: declarar outro UID não pode
  // colar o XP dele na conta aberta neste aparelho.
  const actor = sessionActorUid();
  if (actor && actor !== String(uid)) {
    logDbError('ouro/XP não sincronizados', 'uid divergente da sessão');
    return false;
  }
  try {
    if (!isRpcKnownMissing('sync_my_xp')) {
      // sync_my_xp é monotônico com salto máximo por chamada:
      // adota o XP que ficou gravado e, se o local ainda estiver
      // acima, sincroniza de novo (teto de voltas por chamada; o
      // próximo sync continua de onde parou, sem perder XP).
      let stored = -1;
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const rpc = await sb.rpc('sync_my_xp', { p_xp: xp });
        if (rpc.error) {
          if (!rpcMissing(rpc.error)) {
            markRpcPresent('sync_my_xp');
            logDbError('ouro/XP não sincronizados', rpc.error);
            return false;
          }
          markRpcMissing('sync_my_xp');
          break;
        }
        markRpcPresent('sync_my_xp');
        const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
          | { uid?: unknown; xp?: unknown; level?: unknown }
          | null
          | undefined;
        // Confirmação do servidor: linha do próprio UID com o XP
        // gravado. Resposta vazia/divergente não é sucesso.
        if (!row || Number(row.uid) !== Number(uid)
            || typeof row.xp !== 'number' || !Number.isFinite(row.xp)) {
          logDbError('ouro/XP não sincronizados', 'sync_my_xp sem confirmação');
          return false;
        }
        if (row.xp >= xp) return true;
        if (row.xp <= stored) break;
        stored = row.xp;
      }
      if (isRpcKnownPresent('sync_my_xp')) {
        // Progresso parcial confirmado; falta XP local acima do
        // salto permitido — próximo sync continua, sem fingir.
        return false;
      }
    }
    // Pré-087 comprovado (sync_my_xp ausente): update direto antigo.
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
    // Linha ainda inexistente (Google que só agora completou o
    // cadastro): quem cria é o ensureProfile — register_profile da
    // ponte 087 com p_requested_uid quando a RPC existe, insert
    // direto só no servidor pré-087 comprovado. Salvar perfil nunca
    // faz insert direto próprio furando a ponte.
    try {
      const { data: existing, error: existingError } = await sb
        .from('profiles')
        .select('uid')
        .eq('uid', Number(profile.uid))
        .maybeSingle();
      if (existingError) {
        logDbError('existência do perfil não conferida', existingError);
        return {
          ok: false,
          error:
            classifyRegistrationSyncError(existingError.message, existingError.code) ??
            'Não consegui conferir seu perfil na nuvem agora. Confira a conexão e tente salvar de novo.',
        };
      }
      if (!existing) {
        const ensured = await ensureProfile({
          uid: profile.uid,
          email: profile.email ?? '',
          provider: profile.provider,
          name: profile.name,
          avatarColor: profile.color,
          avatarUrl: photoWriteBlocked ? undefined : (safeAvatarUrl ?? undefined),
          ageRange: profile.ageRange,
          age: profile.age ?? ageFromBirthDate(profile.birthDate) ?? undefined,
          interests: profile.interests,
          language: profile.language,
          vibe: profile.vibe,
          gender: normalizeGender(profile.gender),
          isAdmin: profile.isAdmin,
          coverPhotos: photoWriteBlocked ? undefined : profile.coverPhotos,
          bio: profile.bio,
          tags: profile.tags,
          petId: profile.petId,
          birthDate: profile.birthDate,
          country: profile.country,
          hideAge: profile.hideAge,
          frameId: profile.frameId,
          bubbleId: profile.bubbleId,
        });
        if (!ensured) {
          return {
            ok: false,
            error: 'Não consegui criar seu perfil na nuvem agora. Confira a conexão e tente salvar de novo; nenhum dado foi apagado.',
          };
        }
        if ('error' in ensured) return { ok: false, error: ensured.error };
        if (ensured.uidChanged && ensured.uidChanged !== profile.uid) {
          return {
            ok: false,
            error: 'Seu ID foi corrigido no servidor. Feche e abra o app para continuar com o ID certo.',
          };
        }
      }
    } catch {
      return {
        ok: false,
        error: 'Não consegui conferir seu perfil na nuvem agora. Confira a conexão e tente salvar de novo.',
      };
    }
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
        error:
          classifyRegistrationSyncError(coreError.message, coreError.code) ??
          'Não consegui salvar seu perfil na nuvem agora. Confira a conexão e tente de novo.',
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
      // photo_removed_at/by fora do grant de update pós-087: quem
      // limpa a lápide ao ver foto nova é o banco (051/087).
      // Update direto só no pré-087 comprovado.
      && isRpcKnownMissing('register_profile')
    ) {
      await optional('limpeza da remoção de foto', {
        photo_removed_at: null,
        photo_removed_by: null,
      });
    }
    // Gênero separado e best-effort, sempre lowercase na escrita
    // (leitura aceita o capitalizado da produção anterior).
    const normalizedGender = normalizeGender(profile.gender);
    if (normalizedGender) {
      await optional('gênero', { gender: normalizedGender });
    }
    // Idade separada e best-effort (coluna age, migração 008).
    // Sem age local, deriva da data de nascimento: sem idade na nuvem
    // o filtro de completude escondia a conta do Planeta.
    const syncAge = profile.age ?? ageFromBirthDate(profile.birthDate) ?? undefined;
    if (syncAge != null) {
      await optional('idade', { age: syncAge });
    }
    // TAG escolhida separada e best-effort (coluna display_tag, migração 016).
    // display_tag é legível pós-087 mas fora do grant de update e
    // sem RPC própria: escrita direta só no pré-087 comprovado;
    // pós-087 a TAG escolhida vale neste aparelho (sem permission
    // denied em loop a cada salvar).
    if (profile.displayTag !== undefined && isRpcKnownMissing('register_profile')) {
      await optional('TAG', { display_tag: profile.displayTag ?? null });
    }
    // Capa é OBRIGATÓRIA quando o perfil traz coverPhotos (Gabriel,
    // 2026-12-22: "não está funcionando para colocar capa de fundo").
    // Antes ela ia num update "opcional" junto de bio/tags, sem
    // select e sem conferir: RLS/grant barrando (0 linhas, sem erro)
    // ou qualquer recusa virava { ok: true } e a tela dizia "Foto de
    // capa adicionada" — mas só este aparelho via; para todo mundo a
    // capa nunca existiu. Agora: update próprio com select, leitura
    // de volta comparando a lista exata, e falha volta erro visível.
    // Profile sem coverPhotos continua sem tocar na capa da nuvem.
    let coverFailure: string | null = null;
    if (safeCovers !== undefined && !photoWriteBlocked) {
      const { data: coverData, error: coverError } = await sb
        .from('profiles')
        .update({ cover_photos: safeCovers })
        .eq('uid', Number(profile.uid))
        .select('cover_photos');
      if (coverError || !coverData || coverData.length === 0) {
        if (coverError) logDbError('perfil: capa recusada', coverError);
        coverFailure =
          (coverError
            ? classifyRegistrationSyncError(coverError.message, coverError.code)
            : null) ??
          'a nuvem não confirmou a capa nova (entre de novo na sua conta e tente outra vez)';
      }
      const savedCovers = coverData && coverData.length > 0
        ? safeCoverPhotos((coverData[0] as { cover_photos?: string[] | null }).cover_photos)
        : [];
      if (!coverFailure && JSON.stringify(savedCovers) !== JSON.stringify(safeCovers)) {
        coverFailure = 'a nuvem gravou outra capa em vez da escolhida (tente de novo)';
      }
    }
    // Assinatura/tags seguem best-effort, separadas da capa.
    try {
      const extraFields: { bio?: string | null; tags?: string[] } = {};
      if (profile.bio !== undefined) extraFields.bio = profile.bio;
      if (profile.tags !== undefined) extraFields.tags = profile.tags;
      if (Object.keys(extraFields).length > 0) {
        await optional('assinatura/tags', extraFields);
      }
    } catch (e) {
      logDbError('perfil: assinatura/tags não sincronizado', e);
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
    // Capa recusada não derruba bio/pet/visual já tentados acima,
    // mas o resultado continua falha visível — nunca sucesso falso.
    if (coverFailure) return { ok: false, error: coverFailure };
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
let pushChannelRpcMissing = false;

export async function savePushSubscription(
  uid: string,
  sub: { endpoint: string; p256dh: string; auth: string },
  types: Record<string, boolean | string>,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  const channel =
    types.channel === 'unifiedpush' || types.channel === 'web'
      ? types.channel
      : null;
  try {
    // Híbrido: se o schema já tiver p_channel (migração
    // 104), salva o canal em coluna própria; se a assinatura não
    // existir (PGRST202), cai para a RPC atual, com o canal dentro
    // de types (jsonb tolera). Recusa de regra (ex.: endpoint de
    // distribuidor fora da allowlist web) NÃO cai para escrita
    // direta: devolve false e a ponte decide o fallback web.
    if (channel && !pushChannelRpcMissing) {
      const withChannel = await sb.rpc('save_push_subscription', {
        p_uid: Number(uid),
        p_endpoint: sub.endpoint,
        p_p256dh: sub.p256dh,
        p_auth: sub.auth,
        p_types: types,
        p_channel: channel,
      });
      if (!withChannel.error) return true;
      if (!rpcSignatureMissing(withChannel.error)) {
        logDbError('inscrição push não salva', withChannel.error);
        return false;
      }
      pushChannelRpcMissing = true;
    }
    const rpc = await sb.rpc('save_push_subscription', {
      p_uid: Number(uid),
      p_endpoint: sub.endpoint,
      p_p256dh: sub.p256dh,
      p_auth: sub.auth,
      p_types: types,
    });
    if (!rpc.error) return true;
    if (!rpcMissing(rpc.error)) {
      logDbError('inscrição push não salva', rpc.error);
      return false;
    }
    const { error } = await sb.from('push_subscriptions').upsert(
      { uid: Number(uid), endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, types },
      { onConflict: 'uid,endpoint' },
    );
    if (error) {
      logDbError('inscrição push não salva', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('inscrição push não salva', e);
    return false;
  }
}

/** Apaga a inscrição push deste aparelho. Devolve se o servidor confirmou. */
export async function deletePushSubscription(uid: string, endpoint: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const rpc = await sb.rpc('delete_push_subscription', {
      p_uid: Number(uid),
      p_endpoint: endpoint,
    });
    if (!rpc.error) return true;
    if (!rpcMissing(rpc.error)) {
      logDbError('inscrição push não apagada', rpc.error);
      return false;
    }
    const { error } = await sb.from('push_subscriptions').delete().eq('uid', Number(uid)).eq('endpoint', endpoint);
    if (error) {
      logDbError('inscrição push não apagada', error);
      return false;
    }
    return true;
  } catch (e) {
    logDbError('inscrição push não apagada', e);
    return false;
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

/** Gender da nuvem no formato do cliente: produção anterior gravou
 * capitalizado ('Masculino'); escrita nova é sempre lowercase. */
function cloudGender(value: string | null | undefined): Gender | undefined {
  const gender = normalizeGender(value);
  return gender && VALID_GENDERS.includes(gender) ? gender : undefined;
}

// Sem email e sem birth_date: o cliente não busca dado sensível de
// terceiros. provider basta para saber se a conta tem e-mail.
// Ponte 087: contatos/Planeta só pedem colunas do grant seguro —
// nada de age crua, photo_removed_by, ban/panel by/reason,
// room_code ou auth_id. panel_revoked_at (seguro) fica; quem/motivo
// vêm de my_cloud_profile (próprio) ou panel_profile_details
// (staff), nunca desta lista pública.
// Ponte 087: presença real é `last_seen_at` (dump 2026-12-18),
// lida direto, e registration_complete diz no servidor quem
// completou o cadastro. Ordem real primeiro: canônica
// (last_seen_at + registration_complete), real pré-087
// (last_seen_at sem registration_complete) e só depois as
// variantes de alias last_seen da premissa antiga —
// runProfileQuery só cai de variante em erro de coluna ausente.
const PROFILE_COLUMNS =
  'uid,provider,display_name,avatar_color,avatar_url,xp,gender,language,interests,vibe,created_at,cover_photos,bio,tags,is_admin,equipped_frame,equipped_bubble,display_tag,last_seen_at,registration_complete,banned_at,banned_until,photo_removed_at,panel_revoked_at';
const PROFILE_COLUMNS_REAL_PRE087 =
  'uid,provider,display_name,avatar_color,avatar_url,xp,gender,language,interests,vibe,created_at,cover_photos,bio,tags,is_admin,equipped_frame,equipped_bubble,display_tag,last_seen_at,banned_at,banned_until,photo_removed_at,panel_revoked_at';
const PROFILE_COLUMNS_PRE087 =
  'uid,provider,display_name,avatar_color,avatar_url,xp,gender,language,interests,vibe,created_at,cover_photos,bio,tags,is_admin,equipped_frame,equipped_bubble,display_tag,last_seen_at:last_seen,registration_complete,banned_at,banned_until,photo_removed_at,panel_revoked_at';
const PROFILE_COLUMNS_LEGACY =
  'uid,provider,display_name,avatar_color,avatar_url,xp,gender,language,interests,vibe,created_at,cover_photos,bio,tags,is_admin,equipped_frame,equipped_bubble,display_tag,last_seen_at:last_seen,banned_at,banned_until,photo_removed_at,panel_revoked_at';

function toCloudContact(row: DbProfileRow): CloudContact {
  const gender = cloudGender(row.gender);
  const lastSeen = profileLastSeenAt(row);
  const contactName = safeDisplayName(row.display_name, String(row.uid), 20);
  return {
    uid: String(row.uid),
    name: contactName,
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
    // registration_complete do servidor manda quando existe; sem a
    // coluna (pré-087) fica undefined e a completude derivada vale.
    profileComplete:
      row.uid >= 1 && row.uid <= 50
        ? contactName.trim().length >= 2 && contactName !== `UID ${row.uid}`
        : typeof row.registration_complete === 'boolean'
          ? row.registration_complete
          : undefined,
    lastSeenAt: lastSeen ? Date.parse(lastSeen) || undefined : undefined,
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
    // Pet + visual vestido do Estúdio (migração 040) + selo Fallou
    // Star (042): só colunas do grant seguro 087. Idade NÃO vem
    // daqui (age crua fora do grant): vem de profiles_public.
    // age_years abaixo, com hide_age respeitado. Variante menor só
    // em erro de coluna ausente — permission denied não entra em
    // loop de variantes.
    type PetRow = { uid: number; pet_id?: string | null; pet_equipped?: string[] | null; pet_aura?: string | null; pet_display?: string | null; fallou_star_until?: string | null; hide_age?: boolean | null; terms_accepted_at?: string | null };
    let rows: PetRow[] | null = null;
    const variants = [
      'uid,pet_id,pet_equipped,pet_aura,pet_display,fallou_star_until,hide_age,terms_accepted_at',
      'uid,pet_id,pet_equipped,pet_aura,pet_display',
      'uid,pet_id,pet_equipped,pet_aura',
      'uid,pet_id',
    ];
    for (const columns of variants) {
      const res = await sb.from('profiles').select(columns).in('uid', ids);
      if (!res.error && res.data) {
        rows = res.data as unknown as PetRow[];
        break;
      }
      if (res.error && !columnMissing(res.error)) {
        logDbError('pet/estrela dos contatos não carregaram', res.error);
        break;
      }
    }
    if (!rows) return contacts;
    const ages = await publicAgeYears(ids);
    for (const row of rows) {
      const c = contacts.find((x) => Number(x.uid) === row.uid);
      if (!c) continue;
      if (row.pet_id && VALID_PET_IDS.has(row.pet_id)) c.petId = row.pet_id;
      if (Array.isArray(row.pet_equipped)) c.petEquipped = petItemsByIds(row.pet_equipped).map((i) => i.id);
      if (row.pet_aura && VALID_PET_AURAS.has(row.pet_aura)) c.petAura = row.pet_aura;
      if (row.pet_display && VALID_PET_DISPLAY_IDS.has(row.pet_display)) c.petDisplayId = row.pet_display;
      const starUntil = row.fallou_star_until ? Date.parse(row.fallou_star_until) || 0 : 0;
      if (starUntil > Date.now()) c.starUntil = starUntil;
      // Idade pronta da view pública, só se a pessoa não ocultou
      // (hide_age da linha segura E da view conferidos).
      c.hideAge = row.hide_age === true;
      const ageYears = ages.get(row.uid);
      if (!c.hideAge && typeof ageYears === 'number') c.age = ageYears;
      else if (c.hideAge) c.age = undefined;
      c.termsAcceptedAt = row.terms_accepted_at ? Date.parse(row.terms_accepted_at) || undefined : undefined;
      // registration_complete (087) é a autoridade para usuário
      // comum; staff 1–50 nunca some por campo antigo faltando.
      const staffUid = Number(c.uid) >= 1 && Number(c.uid) <= 50;
      c.profileComplete = staffUid || c.profileComplete === undefined
        ? isCompleteCloudProfile(c, typeof ageYears === 'number' ? ageYears : undefined)
        : c.profileComplete;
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
    const now = new Date().toISOString();
    // Produção real/087: a coluna é last_seen_at, gravada
    // primeiro. Servidor da premissa antiga: last_seen. Só cai de
    // coluna em erro de coluna ausente; recusa de policy/sessão é
    // registrada, não disfarçada de sucesso.
    const legacyFirst = profileColumnsVariantIndex >= 2;
    const first = legacyFirst
      ? await sb.from('profiles').update({ last_seen: now }).eq('uid', Number(uid))
      : await sb.from('profiles').update({ last_seen_at: now }).eq('uid', Number(uid));
    if (!first.error) return;
    if (!columnMissing(first.error)) {
      logDbError('presença não atualizada', first.error);
      return;
    }
    const { error } = legacyFirst
      ? await sb.from('profiles').update({ last_seen_at: now }).eq('uid', Number(uid))
      : await sb.from('profiles').update({ last_seen: now }).eq('uid', Number(uid));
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
    const { data, error } = await selectPresenceRows(sb, 'uid,last_seen_at', uids);
    if (error) logDbError('presença não carregou', error);
    const now = Date.now();
    for (const r of data ?? []) {
      const seen = profileLastSeenAt(r);
      if (seen) {
        const at = Date.parse(seen);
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
    const { data, error } = await runProfileQuery<DbProfileRow[]>((variant) =>
      sb.from('profiles').select(variant.columns).in('uid', uids),
    );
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

/**
 * Decidir denúncia é SÓ por decideReportOnCloud abaixo (também no
 * Eu -> Moderação): com a ponte 091, admin_decide_report grava
 * motivo + auditoria na mesma transação; sem ela, o fallback interno
 * usa o caminho antigo. Não existe mais caminho cliente que só troca
 * o status (admin_set_report_status) furando motivo/Registro — e a
 * 091 aperta essa RPC antiga no servidor (só UID 1-3, hierarquia,
 * sem reabrir, com auditoria) para chamada direta não furar.
 */

export type DecideReportResult =
  | {
      ok: true;
      decision: 'punish' | 'dismiss';
      targetUid: string;
      protocol?: string;
      banDays?: number;
      /** true = decidiu pelo caminho antigo (sem a 069): motivo da
       * decisão/Registro ainda aguardam a ponte 091. */
      fallback?: boolean;
      /** Parte aplicada com pendência escrita (nunca silencia). */
      warning?: string;
    }
  | { ok: false; error: string; needsGoogle?: boolean };

/**
 * Decisão da fila de denúncias do painel: punir é ban de verdade e
 * descartar arquiva, sempre com motivo obrigatório.
 * Hierarquia (mesma da 069, travada no cliente porque o caminho
 * antigo do servidor aceita staff 1–50): só painel completo
 * (UID 1–3) decide; ninguém decide denúncia contra si mesmo;
 * contra UID 1–3 só o UID 1 decide (punir ou descartar); UID 1
 * nunca é punido; denúncia de sala não pune pessoa direto.
 * Sem a 069 (admin_decide_report ausente), cai para o caminho que
 * já existe em produção: admin_set_ban (025/053) + 
 * admin_set_report_status (025). Nesse caminho o motivo vai no
 * banimento (punir), mas o motivo do descarte e o Registro ainda
 * aguardam a ponte 091 — a tela avisa, não finge que gravou.
 */
export async function decideReportOnCloud(input: {
  id: string;
  decision: 'punish' | 'dismiss';
  reason: string;
  banDays?: number;
  byUid: string;
  targetUid: string;
  targetType?: 'user' | 'room';
}): Promise<DecideReportResult> {
  if (!(await actorHasPanelAccess(input.byUid, 'full'))) {
    return { ok: false, error: 'Só o painel completo (UID 1, 2 ou 3) decide denúncias. Nada foi feito.' };
  }
  if (!input.reason.trim()) {
    return { ok: false, error: 'Digite o motivo da decisão. Nada foi feito.' };
  }
  const targetUid = String(input.targetUid ?? '');
  if (!/^\d+$/.test(targetUid)) {
    return { ok: false, error: 'Não identifiquei quem foi denunciado. Nada foi decidido.' };
  }
  if (targetUid === String(input.byUid)) {
    return { ok: false, error: 'Você não decide denúncia contra você mesmo. Nada foi feito.' };
  }
  if (input.byUid !== '1' && Number(targetUid) >= 1 && Number(targetUid) <= 3) {
    return { ok: false, error: 'Só o UID 1 decide denúncia contra UID 1, 2 ou 3. Nada foi feito.' };
  }
  if (input.decision === 'punish') {
    if (targetUid === '1') {
      return { ok: false, error: 'O UID 1 é imune: ninguém pune o dono do app. Nada foi feito.' };
    }
    if (input.targetType === 'room') {
      return { ok: false, error: 'Denúncia de sala não pune pessoa direto: descarte com motivo ou use a aba Pessoas. Nada foi feito.' };
    }
    if (input.banDays != null && ![1, 3, 7, 30].includes(input.banDays)) {
      return { ok: false, error: 'Duração inválida (1, 3, 7 ou 30 dias, ou permanente). Nada foi feito.' };
    }
  }
  const sb = getSupabase();
  if (!sb || input.id.startsWith('local-')) {
    return { ok: false, error: 'Esta denúncia ainda não está no servidor. Nada foi decidido.' };
  }
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada: entre com o Google para decidir denúncias.' };
  }
  const reason = input.reason.trim().slice(0, 500);
  // Caminho antigo (produção sem a 069): ban de verdade + status.
  const decideFallback = async (): Promise<DecideReportResult> => {
    if (input.decision === 'dismiss') {
      const st = await sb.rpc('admin_set_report_status', {
        p_report_id: input.id,
        p_status: 'dispensada',
      });
      if (st.error || st.data !== true) {
        if (st.error && rpcMissing(st.error)) {
          return { ok: false, error: ponte091Message('Descartar denúncia') };
        }
        const msg = st.error?.message ?? '';
        return {
          ok: false,
          needsGoogle: /sessão verificada|permission denied/i.test(msg),
          error: friendlyPanelError(msg, 'Não consegui descartar a denúncia. Nada foi feito; tente de novo.'),
        };
      }
      return { ok: true, decision: 'dismiss', targetUid, fallback: true };
    }
    const ban = await sb.rpc('admin_set_ban', {
      p_target_uid: Number(targetUid),
      p_reason: reason,
      p_duration_days: input.banDays ?? null,
    });
    if (ban.error) {
      if (rpcMissing(ban.error)) {
        return { ok: false, error: ponte091Message('Punir pela denúncia') };
      }
      const msg = ban.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui punir pela denúncia. Nada foi feito; tente de novo.'),
      };
    }
    const banRow = (Array.isArray(ban.data) ? ban.data[0] : ban.data) as {
      ban_protocol?: string;
    } | null;
    if (!banRow) {
      return { ok: false, error: 'O servidor não confirmou a punição. Confira a pessoa em Pessoas antes de repetir.' };
    }
    const st = await sb.rpc('admin_set_report_status', {
      p_report_id: input.id,
      p_status: 'analisada',
    });
    return {
      ok: true,
      decision: 'punish',
      targetUid,
      protocol: banRow.ban_protocol,
      banDays: input.banDays,
      fallback: true,
      warning: st.error || st.data !== true
        ? 'A punição foi aplicada, mas a denúncia não foi marcada como analisada no servidor — confira a fila antes de repetir a punição.'
        : undefined,
    };
  };
  try {
    if (isRpcKnownMissing('admin_decide_report')) return decideFallback();
    const rpc = await sb.rpc('admin_decide_report', {
      p_report_id: input.id,
      p_decision: input.decision,
      p_reason: reason,
      p_ban_days: input.decision === 'punish' ? (input.banDays ?? null) : null,
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        markRpcMissing('admin_decide_report');
        return decideFallback();
      }
      markRpcPresent('admin_decide_report');
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui decidir a denúncia. Nada foi feito; tente de novo.'),
      };
    }
    markRpcPresent('admin_decide_report');
    const row = rpc.data as {
      decision?: string; target_uid?: number; protocol?: string; ban_days?: number | null;
    } | null;
    if (!row) return { ok: false, error: 'O servidor não confirmou a decisão. Confira a fila antes de repetir.' };
    return {
      ok: true,
      decision: row.decision === 'punish' ? 'punish' : 'dismiss',
      targetUid: String(row.target_uid ?? targetUid),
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
        // attachPetIds completa pet/visual e a idade pública
        // (profiles_public.age_years, hide_age respeitado) sem
        // pedir age crua de profiles.
        return attachPetIds((rpc.data as DbProfileRow[]).map((r) => ({
          ...toCloudContact(r),
          petId:
            r.pet_id && VALID_PET_IDS.has(r.pet_id) ? r.pet_id : undefined,
          country: r.country ?? undefined,
          profileComplete: true,
        })));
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
    const { data, error } = await runProfileQuery<DbProfileRow[]>((variant) => {
      let req = sb.from('profiles').select(variant.columns)
        .order('created_at', { ascending: false }).limit(50);
      if (q) {
        req = numeric
          ? req.or(`uid.eq.${Number(q)},display_name.ilike.%${q}%`)
          : req.ilike('display_name', `%${q}%`);
      }
      return req;
    });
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
    lastSeenAt: time(r.last_seen_at ?? r.last_seen),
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

export interface UidResetPreview {
  oldUid: string;
  newUidCandidate?: string;
  displayName?: string;
  eligible: boolean;
  referenceCount: number;
  explanation: string;
}
export interface UidResetDone {
  oldUid: string;
  newUid: string;
  displayName?: string;
  referencesMoved: number;
  explanation: string;
}
type UidResetPreviewResult =
  | { ok: true; preview: UidResetPreview }
  | { ok: false; error: string; needsGoogle?: boolean };
type UidResetResult =
  | { ok: true; reset: UidResetDone }
  | { ok: false; error: string; needsGoogle?: boolean };

function mapUidReset(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
}

/** Prévia do reset de UID antigo: só UID 1, servidor confere dono. */
export async function previewUidReset(targetUid: string, byUid: string): Promise<UidResetPreviewResult> {
  if (byUid !== '1') return { ok: false, error: 'Reset de UID é só do UID 1. Nada foi alterado.' };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada do dono: entre com o Google para resetar o UID.' };
  }
  try {
    const rpc = await sb.rpc('admin_uid_reset_preview', { p_uid: Number(targetUid) });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) return { ok: false, error: ponte091Message('O reset de UID', 'Nada foi alterado.') };
      const msg = rpc.error.message ?? '';
      return { ok: false, needsGoogle: /sessão verificada|permission denied|dono confirmado/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui prever o reset de UID agora. Nada foi alterado.') };
    }
    const r = mapUidReset(rpc.data);
    if (!r || typeof r.old_uid !== 'number') return { ok: false, error: 'Prévia veio incompleta do servidor. Nada foi alterado.' };
    return { ok: true, preview: {
      oldUid: String(r.old_uid),
      newUidCandidate: typeof r.new_uid_candidate === 'number' ? String(r.new_uid_candidate) : undefined,
      displayName: typeof r.display_name === 'string' ? r.display_name : undefined,
      eligible: r.eligible === true,
      referenceCount: typeof r.reference_count === 'number' ? r.reference_count : 0,
      explanation: typeof r.explanation === 'string' ? r.explanation : 'Prévia do reset de UID.',
    } };
  } catch {
    return { ok: false, error: 'Não consegui prever o reset de UID (sem rede?). Nada foi alterado.' };
  }
}

/**
 * Reseta UID antigo errado para o próximo 100000+ migrando todas as
 * referências no servidor, sem deletar a conta. Só UID 1 dono
 * confirmado, confirmação digitando o UID antigo e motivo.
 */
export async function resetOldUid(input: {
  targetUid: string; byUid: string; reason: string; confirmUid: string;
}): Promise<UidResetResult> {
  if (input.byUid !== '1') return { ok: false, error: 'Reset de UID é só do UID 1. Nada foi alterado.' };
  if (Number(input.targetUid) < 10000000) return { ok: false, error: 'Só UID antigo (10000000 ou mais) pode ser resetado. Nada foi alterado.' };
  if (input.confirmUid.trim() !== input.targetUid) return { ok: false, error: 'Digite o UID antigo para confirmar o reset. Nada foi alterado.' };
  if (input.reason.trim().length < 3) return { ok: false, error: 'Escreva o motivo do reset para o Registro. Nada foi alterado.' };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  if (!(await verifiedSessionEmail())) {
    return { ok: false, needsGoogle: true, error: 'Falta a sessão verificada do dono: entre com o Google para resetar o UID.' };
  }
  try {
    const rpc = await sb.rpc('admin_reset_old_uid', {
      p_uid: Number(input.targetUid),
      p_reason: input.reason.trim().slice(0, 500),
      p_confirm_uid: Number(input.confirmUid),
    });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) return { ok: false, error: ponte091Message('O reset de UID', 'Nada foi alterado.') };
      const msg = rpc.error.message ?? '';
      return { ok: false, needsGoogle: /sessão verificada|permission denied|dono confirmado/i.test(msg),
        error: friendlyPanelError(msg, 'O servidor recusou o reset de UID. Nada foi alterado; confira a prévia.') };
    }
    const r = mapUidReset(rpc.data);
    if (!r || typeof r.old_uid !== 'number' || typeof r.new_uid !== 'number') {
      return { ok: false, error: 'Reset sem confirmação completa do servidor. Confira a pessoa no painel antes de repetir.' };
    }
    return { ok: true, reset: {
      oldUid: String(r.old_uid), newUid: String(r.new_uid),
      displayName: typeof r.display_name === 'string' ? r.display_name : undefined,
      referencesMoved: typeof r.references_moved === 'number' ? r.references_moved : 0,
      explanation: typeof r.explanation === 'string' ? r.explanation : 'UID resetado sem deletar a conta.',
    } };
  } catch {
    return { ok: false, error: 'Não consegui resetar o UID (sem rede?). Confira a pessoa no painel antes de repetir.' };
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
    const { data, error } = await runProfileQuery<DbProfileRow>((variant) =>
      sb.from('profiles').select(variant.columns).eq('uid', Number(uid)).maybeSingle(),
    );
    if (error || !data) return null;
    const contact = toCloudContact(data);
    // Colunas da migração 036 (pet/país): consulta separada e
    // best-effort, só colunas do grant seguro 087 — SEM age crua.
    // Variante menor só em erro de coluna ausente; permission
    // denied não entra em loop de variantes (era 4 selects iguais
    // falhando pós-087).
    try {
      type ExtraRow = { pet_id?: string; country?: string; hide_age?: boolean; pet_equipped?: string[] | null; pet_aura?: string | null; pet_display?: string | null; fallou_star_until?: string | null; terms_accepted_at?: string | null };
      let row: ExtraRow | null = null;
      const variants = [
        'pet_id,country,hide_age,pet_equipped,pet_aura,pet_display,fallou_star_until,terms_accepted_at',
        'pet_id,country,hide_age,pet_equipped,pet_aura,pet_display,terms_accepted_at',
        'pet_id,country,hide_age,pet_equipped,pet_aura,terms_accepted_at',
        'pet_id,country,hide_age,terms_accepted_at',
      ];
      for (const columns of variants) {
        const extra = await sb.from('profiles').select(columns).eq('uid', Number(uid)).maybeSingle();
        if (!extra.error) {
          row = extra.data as ExtraRow | null;
          break;
        }
        if (!columnMissing(extra.error)) break;
      }
      if (row) {
        contact.petId = row.pet_id && VALID_PET_IDS.has(row.pet_id) ? row.pet_id : undefined;
        if (Array.isArray(row.pet_equipped)) contact.petEquipped = petItemsByIds(row.pet_equipped).map((i) => i.id);
        if (row.pet_aura && VALID_PET_AURAS.has(row.pet_aura)) contact.petAura = row.pet_aura;
        if (row.pet_display && VALID_PET_DISPLAY_IDS.has(row.pet_display)) contact.petDisplayId = row.pet_display;
        const starUntil = row.fallou_star_until ? Date.parse(row.fallou_star_until) || 0 : 0;
        if (starUntil > Date.now()) contact.starUntil = starUntil;
        contact.country = row.country ?? undefined;
        contact.hideAge = row.hide_age === true;
        // Sem birth_date de terceiros: idade pronta, nunca age
        // crua de terceiros — view
        // pública age_years (hide_age já aplicado nela), RPC de
        // idade existente como reserva, e my_cloud_profile.age só
        // quando é o próprio perfil da sessão.
        let ageYears: number | undefined;
        if (!contact.hideAge) {
          ageYears = (await publicAgeYears([Number(uid)])).get(Number(uid));
          if (ageYears === undefined) {
            const ageRpc = await sb.rpc('profile_public_age', { p_uid: Number(uid) });
            if (!ageRpc.error && typeof ageRpc.data === 'number'
                && ageRpc.data >= 18 && ageRpc.data <= 100) {
              ageYears = ageRpc.data;
            }
          }
          if (ageYears === undefined && sessionActorUid() === String(uid)) {
            const mine = await myCloudProfileDetail();
            if (mine.status === 'ok' && mine.value
                && Number(mine.value.uid) === Number(uid)
                && typeof mine.value.age === 'number'
                && mine.value.age >= 18 && mine.value.age <= 100) {
              ageYears = mine.value.age;
            }
          }
          if (ageYears !== undefined) contact.age = ageYears;
        } else {
          contact.age = undefined;
        }
        contact.termsAcceptedAt = row.terms_accepted_at ? Date.parse(row.terms_accepted_at) || undefined : undefined;
        const staffUid = Number(contact.uid) >= 1 && Number(contact.uid) <= 50;
        if (staffUid || contact.profileComplete === undefined) {
          contact.profileComplete = isCompleteCloudProfile(contact, ageYears);
        }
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
    // Em lotes: lista grande de conhecidos não pode truncar no
    // PostgREST e virar "ausência" falsa de gente real (a
    // conferência anti-fantasma do Planeta usa este mapa).
    // panel_revoked_at junto (101): quem recebe estado de staff na
    // sala oficial precisa saber se o remetente foi revogado;
    // servidor sem a coluna cai para a consulta antiga.
    const out = new Map<string, CloudContact>();
    let withRevoked = true;
    for (let i = 0; i < ids.length; i += 500) {
      let res: { data: unknown; error: unknown } = await sb
        .from('profiles')
        .select(withRevoked
          ? 'uid,display_name,avatar_color,avatar_url,cover_photos,photo_removed_at,is_admin,equipped_frame,equipped_bubble,panel_revoked_at'
          : 'uid,display_name,avatar_color,avatar_url,cover_photos,photo_removed_at,is_admin,equipped_frame,equipped_bubble')
        .in('uid', ids.slice(i, i + 500));
      if (res.error && withRevoked && columnMissing(res.error)) {
        withRevoked = false;
        res = await sb
          .from('profiles')
          .select('uid,display_name,avatar_color,avatar_url,cover_photos,photo_removed_at,is_admin,equipped_frame,equipped_bubble')
          .in('uid', ids.slice(i, i + 500));
      }
      if (res.error || !res.data) return null;
      for (const r of res.data as DbProfileRow[]) out.set(String(r.uid), toCloudContact(r));
    }
    return out;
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
    const [profilesRes, membersRes, roomsResInitial] = await Promise.all([
      runProfileQuery<DbProfileRow[]>((variant) =>
        variant.lastSeenColumn === 'last_seen_at'
          ? sb.from('profiles').select(variant.columns)
              .gte('last_seen_at', since)
              .order('last_seen_at', { ascending: false })
              .limit(100)
          : sb.from('profiles').select(variant.columns)
              .gte('last_seen', since)
              .order('last_seen', { ascending: false })
              .limit(100),
      ),
      sb.from('room_members').select('room_id,uid,joined_at').limit(500),
      // official_kind/is_open: presença em oficial FECHADA não é
      // revelada no Planeta (nem nome/código). Pré-101 sem as
      // colunas cai para a consulta antiga logo abaixo.
      sb.from('rooms').select('id,code,title,theme,owner_uid,is_public,is_official,official_kind,official_is_open').eq('is_public', true).limit(100),
    ]);
    let roomsRes = roomsResInitial;
    if (roomsRes.error && columnMissing(roomsRes.error)) {
      // Degrau sem is_official (kind/is_open bastam p/ esconder
      // a fechada) antes do legado pré-101 sem selo nenhum.
      roomsRes = await sb.from('rooms')
        .select('id,code,title,theme,owner_uid,is_public,official_kind,official_is_open')
        .eq('is_public', true).limit(100) as typeof roomsRes;
    }
    if (roomsRes.error && columnMissing(roomsRes.error)) {
      roomsRes = await sb.from('rooms')
        .select('id,code,title,theme,owner_uid,is_public')
        .eq('is_public', true).limit(100) as typeof roomsRes;
    }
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
      const rooms = (roomsRes.data ?? []) as {
        id: string; code: string; title: string; theme: string;
        owner_uid?: number | string | null;
        is_official?: boolean | null;
        official_kind?: string | null; official_is_open?: boolean | null;
      }[];
      // Oficial fechada (official_is_open !== true) não anexa
      // presença: a pessoa segue online, sem sala revelada.
      const roomById = new Map(rooms
        .filter((r) => !officialKindFromServerRow(r) || r.official_is_open === true)
        .map((r) => [r.id, r]));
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
    const { data, error } = await runProfileQuery<DbProfileRow[]>((variant) =>
      sb.from('profiles').select(variant.columns)
        .order('created_at', { ascending: false })
        // Busca mais para sobrar Novatos completos depois do filtro.
        .limit(Math.min(200, limit * 3)),
    );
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
  /** Snapshot do autor (ponte 087, sincronizado por trigger).
   * Produção anterior não tem snapshot: autor vem de
   * moment_authors/perfil, com fallback para o post local. */
  display_name?: string | null;
  avatar_color?: string | null;
  avatar_url?: string | null;
  /** Texto dual: body (cliente atual) × caption (produção anterior). */
  body?: string | null;
  caption?: string | null;
  /** Mídia dual: image_url (atual) × media_url (anterior). */
  image_url?: string | null;
  media_url?: string | null;
  created_at: string;
  /** Soft-delete pela staff — migração 020. */
  hidden_at?: string | null;
  /** kind dual: 'momento' (produção anterior/087) × 'moment'
   * (migrações antigas); story é 'story' nos dois. */
  kind?: string | null;
  media_type?: string | null;
  expires_at?: string | null;
  hidden_by?: number | null;
  hidden_reason?: string | null;
}

/** Select explícito dual da ponte 087 — nunca `*`: coluna nova de
 * outro lote não vaza para o cliente e a ausência de uma coluna da
 * ponte cai para a variante anterior em runMomentQuery. */
// Real primeiro (dump 2026-12-18): body/image_url/snapshot/kind
// moment, sem media/caption. Canônica dual da 087 depois, sem
// quebrar o servidor media_url/caption da premissa antiga.
const MOMENT_COLUMNS_REAL =
  'id,uid,display_name,avatar_color,avatar_url,body,image_url,kind,media_type,expires_at,hidden_at,hidden_by,hidden_reason,created_at';
const MOMENT_COLUMNS =
  'id,uid,display_name,avatar_color,avatar_url,body,caption,image_url,media_url,kind,media_type,expires_at,hidden_at,hidden_by,hidden_reason,created_at';
const MOMENT_COLUMNS_PRE087 =
  'id,uid,media_url,caption,kind,media_type,expires_at,hidden_at,created_at';
const MOMENT_COLUMNS_PRE087_MIN =
  'id,uid,media_url,caption,kind,expires_at,created_at';
const MOMENT_COLUMNS_LEGACY =
  'id,uid,display_name,avatar_color,avatar_url,body,image_url,kind,expires_at,hidden_at,created_at';

interface MomentColumnsVariant {
  columns: string;
  hasHidden: boolean;
  hasKind: boolean;
  hasExpires: boolean;
  hasMediaType: boolean;
  hasMediaUrl: boolean;
  hasImageUrl: boolean;
}

let momentColumnsVariantIndex = 0;

function momentColumnsVariants(): MomentColumnsVariant[] {
  return [
    { columns: MOMENT_COLUMNS_REAL, hasHidden: true, hasKind: true, hasExpires: true, hasMediaType: true, hasMediaUrl: false, hasImageUrl: true },
    { columns: MOMENT_COLUMNS, hasHidden: true, hasKind: true, hasExpires: true, hasMediaType: true, hasMediaUrl: true, hasImageUrl: true },
    { columns: MOMENT_COLUMNS_PRE087, hasHidden: true, hasKind: true, hasExpires: true, hasMediaType: true, hasMediaUrl: true, hasImageUrl: false },
    { columns: MOMENT_COLUMNS_PRE087_MIN, hasHidden: false, hasKind: true, hasExpires: true, hasMediaType: false, hasMediaUrl: true, hasImageUrl: false },
    { columns: MOMENT_COLUMNS_LEGACY, hasHidden: true, hasKind: true, hasExpires: true, hasMediaType: false, hasMediaUrl: false, hasImageUrl: true },
  ];
}

async function runMomentQuery<T>(
  build: (variant: MomentColumnsVariant) => PromiseLike<{
    data: unknown;
    error: unknown;
    count?: number | null;
  }>,
): Promise<{ data: T | null; error: unknown; count?: number | null }> {
  const variants = momentColumnsVariants();
  const order = [momentColumnsVariantIndex, ...variants.keys()]
    .filter((v, i, a) => a.indexOf(v) === i);
  let last: { data: T | null; error: unknown; count?: number | null } = {
    data: null,
    error: null,
  };
  for (const idx of order) {
    last = (await build(variants[idx])) as typeof last;
    if (!last.error) {
      momentColumnsVariantIndex = idx;
      return last;
    }
    if (!columnMissing(last.error)) return last;
  }
  return last;
}

function momentRowKind(r: DbMomentRow): 'moment' | 'story' {
  return r.kind === 'story' ? 'story' : 'moment';
}

/** Coalesce dual da ponte: body/caption e image_url/media_url,
 * o que estiver gravado vale (trigger da 087 mantém os dois). */
function momentRowText(r: DbMomentRow): string {
  return r.body || r.caption || '';
}

function momentRowMedia(r: DbMomentRow): string | null {
  return r.image_url || r.media_url || null;
}

function momentRowMediaType(
  r: DbMomentRow,
): import('./social').MomentPost['mediaType'] {
  if (['image', 'video', 'audio', 'text'].includes(r.media_type ?? '')) {
    return r.media_type as import('./social').MomentPost['mediaType'];
  }
  // Tipo declarado que não existe não ganha inferência: a
  // leitura trata como texto e o dispatch descarta a mídia,
  // em vez de exibir foto/vídeo/voz sob um tipo inventado.
  if (typeof r.media_type === 'string' && r.media_type.trim()) return 'text';
  const media = momentRowMedia(r);
  if (!media) return 'text';
  // Legado sem media_type: infere pelo gate que a URL passa
  // (extensão ou conversão f_<tipo>). `webm` passa nos dois e
  // continua vídeo, como antes; sem gate de vídeo/voz é foto.
  const asVideo = Boolean(safeVideoUrl(media));
  const asAudio = Boolean(safeAudioUrl(media));
  if (asAudio && !asVideo) return 'audio';
  if (asVideo) return 'video';
  return 'image';
}

function toMomentPost(
  r: DbMomentRow,
  likes: number,
  comments: import('./social').MomentComment[],
  likedByMe = false,
): import('./social').MomentPost {
  const kind = momentRowKind(r);
  const mediaType = momentRowMediaType(r);
  // Story de outro tipo não exibe a foto que veio junto: a
  // mídia dele nem entra no gate de foto abaixo.
  const media = kind === 'story' && mediaType !== 'image'
    ? null
    : momentRowMedia(r);
  return {
    id: r.id,
    uid: String(r.uid),
    authorName: safeDisplayName(r.display_name ?? '', String(r.uid), 20),
    authorColor: safeColor(r.avatar_color),
    // Snapshot do autor é foto estrita: avatar de vídeo não exibe.
    authorAvatarUrl: safeImageUrl(r.avatar_url),
    text: cleanText(momentRowText(r), 500),
    // Story é só foto (tipo image, inclusive legado inferido) e
    // Momento segue o tipo declarado: a leitura aplica o mesmo
    // dispatch da escrita, sem allowlist geral que deixava
    // vídeo passar como foto (e vice-versa) nem story de outro
    // tipo exibindo a foto que veio junto.
    imageUrl: kind === 'story'
      ? safeStoryPhotoUrl(media)
      : safeMomentMediaUrl(media, mediaType),
    at: Date.parse(r.created_at) || Date.now(),
    likes,
    likedByMe,
    views: 0,
    comments,
    hidden: Boolean(r.hidden_at),
    kind,
    mediaType,
    expiresAt: r.expires_at
      ? Date.parse(r.expires_at) || undefined
      : kind === 'story'
        ? (Date.parse(r.created_at) || Date.now()) + 24 * 60 * 60 * 1000
        : undefined,
    hiddenAt: r.hidden_at ? Date.parse(r.hidden_at) || undefined : undefined,
    hiddenBy: r.hidden_by != null ? String(r.hidden_by) : undefined,
  };
}

/* ---------------- autor do Momento (ponte 087) ----------------
 * Ordem: RPC moment_authors(p_post_ids) mapeada por post_id
 * (autor mínimo mesmo com profiles fechado pelas policies
 * seguras) → snapshot da linha → post local (quem mescla é o
 * social/Momento). Perfil público direto só no pré-087 com
 * ausência da RPC comprovada. Foto removida pela staff nunca
 * ressuscita pelo snapshot: autor confirmado sem avatar limpa
 * a foto do post. */
interface MomentAuthorInfo {
  uid: number;
  name?: string;
  color?: string;
  avatarUrl?: string;
  photoRemoved: boolean;
}

function parseMomentAuthorRow(raw: unknown): MomentAuthorInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const uid = Number(r.uid ?? r.author_uid);
  if (!Number.isInteger(uid) || uid <= 0) return null;
  const text = (...keys: string[]) => {
    for (const k of keys) {
      if (typeof r[k] === 'string' && (r[k] as string).trim()) return r[k] as string;
    }
    return undefined;
  };
  const avatarUrl = safeImageUrl(text('avatar_url', 'author_avatar_url'));
  return {
    uid,
    name: text('display_name', 'name', 'author_name'),
    color: text('avatar_color', 'color', 'author_color'),
    avatarUrl,
    // Autor confirmado sem avatar (foto removida pela staff ou
    // sem foto): snapshot antigo do post não ressuscita a foto.
    photoRemoved: Boolean(
      r.photo_removed_at || r.photo_removed === true
      || r.avatar_removed === true || !avatarUrl,
    ),
  };
}

async function momentAuthors(
  postIds: string[],
): Promise<Map<string, MomentAuthorInfo>> {
  const map = new Map<string, MomentAuthorInfo>();
  const sb = getSupabase();
  // Contrato 087: moment_authors(p_post_ids uuid[]) ->
  // (post_id, uid, display_name, avatar_color, avatar_url).
  // Só UUID de post da nuvem entra; id local/legado fica no
  // snapshot/post local de quem mescla.
  const ids = [...new Set(postIds.filter((id) => isMomentClientId(id)))];
  if (!sb || ids.length === 0) return map;
  let rpcMissingProven = isRpcKnownMissing('moment_authors');
  if (!rpcMissingProven) {
    try {
      const rpc = await sb.rpc('moment_authors', { p_post_ids: ids });
      if (!rpc.error) {
        markRpcPresent('moment_authors');
        const rows = Array.isArray(rpc.data) ? rpc.data : [];
        for (const raw of rows as Record<string, unknown>[]) {
          const author = parseMomentAuthorRow(raw);
          const postId = typeof raw?.post_id === 'string' ? raw.post_id : null;
          if (author && postId) map.set(postId, author);
        }
        // RPC presente manda; post sem linha fica no snapshot/local.
        return map;
      }
      if (rpcMissing(rpc.error)) {
        markRpcMissing('moment_authors');
        rpcMissingProven = true;
      } else {
        // Recusa/rede com a RPC presente NÃO cai para leitura
        // direta de profiles: snapshot da linha continua valendo.
        markRpcPresent('moment_authors');
        logDbError('autores dos Momentos não carregaram', rpc.error);
        return map;
      }
    } catch (e) {
      logDbError('autores dos Momentos não carregaram', e);
      return map;
    }
  }
  // Fallback só com ausência COMPROVADA (pré-087): perfil público
  // mínimo dos autores, resolvido pelos posts pedidos. Colunas
  // dentro do grant seguro; variante menor só em coluna ausente.
  if (!rpcMissingProven) return map;
  try {
    const { data: posts, error: postsError } = await sb
      .from('moments_posts')
      .select('id,uid')
      .in('id', ids);
    if (postsError || !posts) return map;
    const postRows = posts as { id: string; uid: number }[];
    const authorUids = [...new Set(postRows.map((r) => Number(r.uid)).filter((u) => Number.isInteger(u) && u > 0))];
    if (authorUids.length === 0) return map;
    const selects = [
      'uid,display_name,avatar_color,avatar_url,photo_removed_at',
      'uid,display_name,avatar_color,avatar_url',
      'uid,display_name,avatar_url',
    ];
    const byUid = new Map<number, MomentAuthorInfo>();
    for (const columns of selects) {
      const { data, error } = await sb.from('profiles').select(columns).in('uid', authorUids);
      if (!error && data) {
        for (const row of data as unknown as Record<string, unknown>[]) {
          const author = parseMomentAuthorRow(row);
          if (author) byUid.set(author.uid, author);
        }
        break;
      }
      if (error && !columnMissing(error)) {
        logDbError('autores dos Momentos não carregaram', error);
        break;
      }
    }
    for (const post of postRows) {
      const author = byUid.get(Number(post.uid));
      if (author) map.set(post.id, author);
    }
  } catch (e) {
    logDbError('autores dos Momentos não carregaram', e);
  }
  return map;
}

async function enrichMomentAuthors<T extends import('./social').MomentPost>(
  posts: T[],
): Promise<T[]> {
  if (posts.length === 0) return posts;
  const authors = await momentAuthors(posts.map((p) => p.id));
  for (const post of posts) {
    const author = authors.get(post.id);
    // Autor de outro UID não cola neste post (resposta trocada).
    if (!author || String(author.uid) !== String(post.uid)) continue;
    if (author.name) post.authorName = safeDisplayName(author.name, post.uid, 20);
    if (author.color) post.authorColor = safeColor(author.color, post.authorColor);
    if (author.avatarUrl) post.authorAvatarUrl = author.avatarUrl;
    else if (author.photoRemoved) post.authorAvatarUrl = undefined;
  }
  return posts;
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
    // Select explícito (ponte 087) com fallback de variante só em
    // coluna ausente: real primeiro body/image_url/snapshot/kind
    // moment, dual canônico e media_url/caption depois. Filtro
    // aceita momento/moment/null e exclui story antes do limite,
    // para stories recentes não engolirem o feed.
    const { data, error } = await runMomentQuery<DbMomentRow[]>((variant) => {
      let req = sb.from('moments_posts').select(variant.columns);
      if (variant.hasHidden) req = req.is('hidden_at', null);
      if (variant.hasKind) req = req.or('kind.is.null,kind.eq.momento,kind.eq.moment');
      return req
        .order('created_at', { ascending: false })
        .limit(Math.min(200, Math.max(1, limit)));
    });
    if (error || !data) return null;
    const rows = data.filter((r) => !r.hidden_at && momentRowKind(r) !== 'story');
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
    const posts = rows.map((r) =>
      toMomentPost(r, likeCounts.get(r.id) ?? 0, commentsByPost.get(r.id) ?? [], likedByMeIds.has(r.id)),
    );
    return enrichMomentAuthors(posts);
  } catch {
    return null;
  }
}

/**
 * IDs dos posts ocultos na nuvem (soft-delete, migração 020/087). O
 * feed usa para esconder também o espelho local do post oculto. A
 * lista NÃO diz quem ocultou (hidden_by), então ela não promete
 * restore ao autor: moderação de staff só a staff restaura (painel,
 * via canSetMomentHidden com hidden_by conferido), e nenhum botão
 * de restaurar nasce desta lista. Sem a coluna/migração, devolve
 * lista vazia e o feed segue como antes.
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
    const { data, error } = await runMomentQuery<DbMomentRow[]>((variant) => {
      let req = sb.from('moments_posts').select(variant.columns).eq('uid', Number(uid));
      if (variant.hasHidden) req = req.is('hidden_at', null);
      if (variant.hasKind) req = req.or('kind.is.null,kind.eq.momento,kind.eq.moment');
      return req.order('created_at', { ascending: false }).limit(Math.min(200, Math.max(1, limit)));
    });
    if (error || !data) return null;
    const posts = data
      .filter((r) => !r.hidden_at && momentRowKind(r) !== 'story')
      .map((r) => toMomentPost(r, 0, []));
    return enrichMomentAuthors(posts);
  } catch { return null; }
}

export async function listMomentsByUserOnCloud(
  uid: string,
): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await runMomentQuery<DbMomentRow[]>((variant) =>
      sb.from('moments_posts').select(variant.columns)
        .eq('uid', Number(uid))
        .order('created_at', { ascending: false })
        .limit(100),
    );
    if (error || !data) return null;
    return enrichMomentAuthors(data.map((r) => toMomentPost(r, 0, [])));
  } catch {
    return null;
  }
}

/**
 * Quem pode ocultar/restaurar um Momento (conferido NA FUNÇÃO, não só
 * na UI do painel — check-up 30; ponte 087):
 * - o AUTOR oculta o próprio Momento e restaura só o que ELE mesmo
 *   ocultou (hidden_by nulo ou dele) — moderação de staff/terceiro
 *   o autor NÃO desfaz, e hidden_by desconhecido não promete
 *   restore ao autor (botão fantasma que o servidor recusaria);
 * - Momento do UID 1 nunca é ocultado/restaurado por outra pessoa,
 *   nem por staff 2/3;
 * - staff limitada (UID 4–50) só mexe em Momento de usuário comum
 *   (autor fora de 1–50) e não restaura ocultação de UID 1–3;
 * - painel completo (UID 1–3) restaura moderação alheia na
 *   hierarquia, inclusive o próprio post ocultado por outro 1–3.
 * Autor desconhecido/ator inválido/sem acesso confirmado = recusa.
 * Staff com hidden_by desconhecido (pré-087) ainda tenta pela
 * hierarquia e a recusa do servidor é honesta, sem loop; autor
 * comum nessa situação não ganha promessa de restore.
 * Isto é a trava do cliente honesto: a RPC admin_set_moment_hidden
 * confere a sessão verificada e a mesma hierarquia no servidor.
 */
async function canSetMomentHidden(
  postId: string,
  byUid: string,
  hidden: boolean,
): Promise<boolean> {
  const actor = canonicalUid(byUid);
  if (actor === null) return false;
  const sb = getSupabase();
  if (!sb || !postId || postId.startsWith('local-')) return false;
  try {
    // hidden_by decide o restore do autor: sem saber quem ocultou,
    // não prometer. Coluna ausente (pré-087) degrada para
    // uid/hidden_at e depois só uid, marcando o desconhecido.
    type HiddenRow = {
      uid: number;
      hidden_at?: string | null;
      hidden_by?: number | null;
    };
    let row: HiddenRow | null = null;
    let hiddenByKnown = true;
    let hiddenAtKnown = true;
    const full = await sb
      .from('moments_posts')
      .select('uid,hidden_at,hidden_by')
      .eq('id', postId)
      .maybeSingle();
    if (!full.error) {
      row = full.data as HiddenRow | null;
    } else if (columnMissing(full.error)) {
      hiddenByKnown = false;
      const mid = await sb
        .from('moments_posts')
        .select('uid,hidden_at')
        .eq('id', postId)
        .maybeSingle();
      if (!mid.error) {
        row = mid.data as HiddenRow | null;
      } else if (columnMissing(mid.error)) {
        hiddenAtKnown = false;
        const min = await sb
          .from('moments_posts')
          .select('uid')
          .eq('id', postId)
          .maybeSingle();
        if (min.error) return false;
        row = min.data as HiddenRow | null;
      } else {
        return false;
      }
    } else {
      return false;
    }
    if (!row) return false;
    const author = canonicalUid(row.uid);
    if (author === null) return false;
    if (author === 1) return actor === 1;
    const hiddenBy = hiddenByKnown && row.hidden_by != null
      ? canonicalUid(row.hidden_by)
      : null;
    // Ocultar: autor sempre (idempotente, preserva a moderação no
    // servidor); terceiro só staff na hierarquia.
    if (hidden && actor === author) return true;
    // Restaurar o que o próprio autor ocultou (ou ninguém): autor
    // pode; terceiro cai para a hierarquia de staff abaixo.
    if (
      !hidden && actor === author && hiddenByKnown
      && (row.hidden_by == null || hiddenBy === author)
    ) {
      return true;
    }
    // Restaurar post que nem está oculto: idempotente para o autor.
    if (!hidden && actor === author && hiddenAtKnown && !row.hidden_at) {
      return true;
    }
    // Demais casos (moderação alheia, hidden_by desconhecido ou
    // terceiro): só staff na hierarquia — autor comum não restaura
    // moderação de staff nem com hidden_by desconhecido.
    const access = await resolveAdminPanelAccess(String(actor));
    if (!access) return false;
    if (access === 'limited') {
      if (author <= 50) return false;
      // Ocultação de UID 1–3 só UID 1–3 desfaz.
      if (!hidden && hiddenBy !== null && hiddenBy >= 1 && hiddenBy <= 3) {
        return false;
      }
      return true;
    }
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
  if (!(await canSetMomentHidden(postId, byUid, hidden))) return false;
  const sb = getSupabase();
  if (!sb) return false;
  try {
    // Hide/restore só por RPC (ponte 087): tenta a canônica
    // p_post_id e, SÓ em PGRST202 (assinatura divergente no
    // PostgREST), a MESMA função com o parâmetro legado
    // p_moment_id do servidor real pré-087. Recusa de regra nunca
    // cai para outro nome nem para update direto na tabela
    // (furaria a sessão verificada/hierarquia).
    const rpc = await sb.rpc('admin_set_moment_hidden', {
      p_post_id: postId,
      p_hidden: hidden,
      p_reason: hidden ? (reason?.slice(0, 300) ?? null) : null,
    });
    if (!rpc.error) return rpc.data === true;
    if (!rpcSignatureMissing(rpc.error)) {
      logDbError('ocultar/restaurar Momento recusado', rpc.error);
      return false;
    }
    const legacy = await sb.rpc('admin_set_moment_hidden', {
      p_moment_id: postId,
      p_hidden: hidden,
      p_reason: hidden ? (reason?.slice(0, 300) ?? null) : null,
    });
    if (!legacy.error) return legacy.data === true;
    logDbError('ocultar/restaurar Momento recusado', legacy.error);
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

/** Restaura um Momento ocultado: autor só o que ele mesmo ocultou
 * (hidden_by nulo/dele); moderação de staff/terceiro ou hidden_by
 * desconhecido só staff na hierarquia (canSetMomentHidden). */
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
      .select('id,post_id,uid,display_name,body,created_at')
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

/**
 * Insert idempotente em moments_posts (Momento e story), real
 * primeiro na ponte 087: body/image_url/snapshot/kind 'moment'
 * (produção real, sem media/caption), dual canônico depois e
 * media_url/caption/kind 'momento' só para a premissa antiga
 * (story continua 'story' com expires_at do prazo da intenção).
 *
 * O UUID da intenção (clientId, persistido no post local) vai como
 * PK: retry depois de resposta perdida bate no conflito de PK e
 * ADOTA a linha existente se ela for do mesmo UID — nunca duplica.
 * Linha oculta pela staff não ressuscita; PK de outro UID não é
 * adotada.
 *
 * Servidor sem uma das colunas: a recusa é de coluna
 * (PGRST204/42703, nada gravado) e o MESMO insert cai uma vez
 * para o próximo formato — sem loop: real → dual → legado, cada
 * um uma vez, e só em erro de coluna/check de kind. Recusa de
 * regra/sessão/mídia/check de prazo não tenta outro formato:
 * volta classificada permanente (server-rule/invalid-media) e o
 * pendente fica guardado com "Tentar enviar" manual.
 */
function momentInsertCandidates(
  payload: Record<string, unknown>,
): Record<string, unknown>[] {
  const pick = (keys: string[], src: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const k of keys) if (k in src) out[k] = src[k];
    return out;
  };
  const legacy = pick(
    ['id', 'uid', 'media_url', 'caption', 'kind', 'media_type', 'expires_at'],
    payload,
  );
  const legacyMin = { ...legacy };
  delete legacyMin.media_type;
  const modern = pick(
    ['id', 'uid', 'display_name', 'avatar_color', 'avatar_url', 'body',
     'image_url', 'kind', 'media_type', 'expires_at'],
    payload,
  );
  // Servidor das migrações antigas só aceita kind 'moment'.
  if (modern.kind === 'momento') modern.kind = 'moment';
  const modernMin = { ...modern };
  delete modernMin.media_type;
  const hasMedia = Boolean(payload.media_url || payload.image_url);
  const hasText = Boolean(
    (typeof payload.body === 'string' && payload.body.trim()) ||
    (typeof payload.caption === 'string' && payload.caption.trim()),
  );
  const usable = (c: Record<string, unknown>) => {
    if (payload.kind === 'story') {
      // Story sem kind/prazo/mídia viraria Momento eterno: nunca.
      return c.kind === 'story' && Boolean(c.expires_at)
        && Boolean(c.media_url || c.image_url);
    }
    if (hasMedia && !c.media_url && !c.image_url) return false;
    if (hasText && !c.body && !c.caption) return false;
    return true;
  };
  const seen = new Set<string>();
  return [modern, payload, legacy, legacyMin, modernMin].filter((c) => {
    if (!usable(c)) return false;
    const key = JSON.stringify(c);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function insertMomentRow(
  context: string,
  authorUid: string,
  row: Record<string, unknown>,
  clientId?: string,
): Promise<MomentCloudResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, kind: 'not-configured' };
  const payload = isMomentClientId(clientId) ? { id: clientId, ...row } : row;
  try {
    const candidates = momentInsertCandidates(payload);
    let lastError: unknown = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const { data, error } = await sb
        .from('moments_posts')
        .insert(candidates[i])
        .select('id')
        .single();
      if (!error && data) return { ok: true, id: (data as { id: string }).id };
      lastError = error;
      if (error?.code === '23505' && isMomentClientId(clientId)) {
        let lookup = await sb
          .from('moments_posts')
          .select('id,uid,hidden_at')
          .eq('id', clientId)
          .maybeSingle();
        if (lookup.error && columnMissing(lookup.error)) {
          lookup = await sb
            .from('moments_posts')
            .select('id,uid')
            .eq('id', clientId)
            .maybeSingle() as typeof lookup;
        }
        if (!lookup.error && lookup.data) {
          const found = lookup.data as { id: string; uid: number; hidden_at?: string | null };
          if (String(found.uid) !== authorUid) {
            const failure: MomentCloudFailure = { kind: 'server-rule', code: '23505' };
            console.warn(momentCloudFailureLog(context, failure));
            captureDbError(context, failure);
            return { ok: false, ...failure };
          }
          if (found.hidden_at) return { ok: false, kind: 'hidden', code: '23505' };
          return { ok: true, id: found.id, adopted: true };
        }
        const failure = classifyMomentCloudError(lookup.error ?? error);
        console.warn(momentCloudFailureLog(context, failure));
        captureDbError(context, failure);
        return { ok: false, ...failure };
      }
      // Só schema (coluna ausente) ou check de kind momento×moment
      // tenta o próximo formato, uma vez cada. Qualquer outra
      // recusa é a resposta final classificada.
      const kindCheck = error?.code === '23514'
        && /kind|momento|moment/.test((error.message ?? '').toLowerCase())
        && (candidates[i].kind === 'momento'
          || candidates[i].kind === 'moment');
      if (!columnMissing(error) && !kindCheck) break;
      if (i === candidates.length - 1) break;
    }
    const failure = classifyMomentCloudError(lastError);
    console.warn(momentCloudFailureLog(context, failure));
    captureDbError(context, failure);
    return { ok: false, ...failure };
  } catch (e) {
    const failure = classifyMomentCloudError(e);
    console.warn(momentCloudFailureLog(context, failure));
    captureDbError(context, failure);
    return { ok: false, ...failure };
  }
}

/** Avatar do post com a trava da foto removida (051) herdada em todo
 * caminho — inclusive vídeo/voz, que antes inseria direto na tela. */
async function momentAvatarUrl(author: { uid: string; avatarUrl?: string }): Promise<string | null> {
  return author.avatarUrl && isPhotoRemovalActive(await getPhotoRemovalStatus(author.uid))
    ? null
    : (safeImageUrl(author.avatarUrl) ?? null);
}

/**
 * Cria o Momento na nuvem (foto, vídeo, voz ou texto) e devolve o
 * resultado discriminado — nunca null engolindo a causa. Insert
 * real primeiro (body/image_url/snapshot/kind 'moment'), dual
 * canônico e media_url/caption como candidatos seguintes.
 */
export async function createMomentOnCloud(
  author: { uid: string; name: string; color: string; avatarUrl?: string },
  text: string,
  imageUrl?: string,
  opts?: { clientId?: string; mediaType?: 'image' | 'video' | 'audio' | 'text' },
): Promise<MomentCloudResult> {
  const mediaType = opts?.mediaType ?? (imageUrl ? 'image' : 'text');
  // Gate LOCAL por tipo declarado, antes de qualquer servidor
  // (espelho do guard da ponte 087): image = foto estrita,
  // video = vídeo de verdade, audio = voz sem fallback para
  // foto/mp4, text = sem mídia. Mídia ausente/incoerente é
  // invalid-media permanente: não chama a nuvem, não duplica
  // pendente e o retry local repete a mesma recusa sem rede.
  const mediaUrl = safeMomentMediaUrl(imageUrl, mediaType);
  const hasMedia = imageUrl != null
    && !(typeof imageUrl === 'string' && !imageUrl.trim());
  if (mediaType !== 'image' && mediaType !== 'video'
      && mediaType !== 'audio' && mediaType !== 'text') {
    return { ok: false, kind: 'invalid-media' };
  }
  if (mediaType === 'text' ? hasMedia : !mediaUrl) {
    return { ok: false, kind: 'invalid-media' };
  }
  if (!getSupabase()) return { ok: false, kind: 'not-configured' };
  return insertMomentRow('momento recusado pela nuvem', author.uid, {
    uid: Number(author.uid),
    display_name: author.name,
    avatar_color: author.color,
    avatar_url: await momentAvatarUrl(author),
    body: text,
    caption: text,
    image_url: mediaUrl ?? null,
    media_url: mediaUrl ?? null,
    kind: 'momento',
    media_type: mediaType,
  }, opts?.clientId);
}

/**
 * Adoção do pendente legado (sem UUID): procura a cópia que já subiu
 * por UID + tipo + texto + imagem, com candidato ÚNICO criado dentro
 * da janela da intenção (`at` local ± MOMENT_ADOPTION_WINDOW_MS, já
 * filtrado na consulta). O match é no coalesce dual
 * (media_url/image_url, caption/body, kind momento/moment), então
 * cópia gravada por cliente antigo ou novo casa igual. Unicidade de
 * verdade: a consulta pede o count exato e busca até 1000 linhas da
 * janela — se truncar, volta 'error' (não deu para provar que é
 * único), nunca adota no escuro com duplicata escondida além do
 * limit. 'ambiguous' = 2+ candidatos idênticos: quem reenvia insere
 * novo (política antiga), quem apaga NÃO diz que apagou (apagar os
 * dois poderia apagar post legítimo). 'error' = não deu para
 * conferir — quem chama NÃO reenvia nem diz que apagou, para não
 * duplicar nem fingir exclusão.
 */
export async function findMomentOnCloudMatch(
  uid: string,
  pending: {
    kind?: 'moment' | 'story';
    imageUrl?: string;
    text?: string;
    at: number;
    mediaType?: 'image' | 'video' | 'audio' | 'text';
  },
): Promise<
  | { status: 'found'; id: string }
  | { status: 'not-found' }
  | { status: 'ambiguous' }
  | ({ status: 'error' } & MomentCloudFailure)
> {
  const sb = getSupabase();
  if (!sb) return { status: 'error', kind: 'not-configured' };
  const kind: 'moment' | 'story' = pending.kind === 'story' ? 'story' : 'moment';
  // Pendente legado de vídeo/voz também casa com a cópia: com tipo
  // declarado o gate é o dele; sem tipo (chamador antigo), vale o
  // gate que a URL passar — a string comparada é a mesma, então
  // `webm` ambíguo não muda o match. Story continua só foto.
  const imageUrl = kind === 'story'
    ? safeStoryPhotoUrl(pending.imageUrl)
    : pending.mediaType
      ? safeMomentMediaUrl(pending.imageUrl, pending.mediaType)
      : (safeStoryPhotoUrl(pending.imageUrl)
        ?? safeVideoUrl(pending.imageUrl)
        ?? safeAudioUrl(pending.imageUrl));
  try {
    const { data, error, count } = await runMomentQuery<DbMomentRow[]>((variant) => {
      let req = sb
        .from('moments_posts')
        .select(variant.columns, { count: 'exact' })
        .eq('uid', Number(uid));
      if (variant.hasHidden) req = req.is('hidden_at', null);
      return req
        .gte('created_at', new Date(pending.at - MOMENT_ADOPTION_WINDOW_MS).toISOString())
        .lte('created_at', new Date(pending.at + MOMENT_ADOPTION_WINDOW_MS).toISOString())
        .order('created_at', { ascending: false })
        .limit(1000);
    });
    if (!error && data && typeof count === 'number' && count > data.length) {
      // Janela truncada: pode existir duplicata além do que voltou.
      // Sem provar unicidade, não adota, não reenvia e não apaga.
      const failure: MomentCloudFailure = { kind: 'unknown' };
      console.warn(momentCloudFailureLog('conferência de momento pendente truncada', failure));
      captureDbError('conferência de momento pendente truncada', failure);
      return { status: 'error', ...failure };
    }
    if (error || !data) {
      const failure = classifyMomentCloudError(error);
      console.warn(momentCloudFailureLog('conferência de momento pendente falhou', failure));
      captureDbError('conferência de momento pendente falhou', failure);
      return { status: 'error', ...failure };
    }
    const rows = data.map((r) => ({
      id: r.id,
      uid: String(r.uid),
      kind: momentRowKind(r),
      // Mesmo dispatch da leitura: story de outro tipo não casa
      // como foto e Momento incoerente não casa como válido.
      imageUrl: momentRowKind(r) === 'story'
        ? (momentRowMediaType(r) === 'image'
          ? safeStoryPhotoUrl(momentRowMedia(r))
          : undefined)
        : safeMomentMediaUrl(momentRowMedia(r), momentRowMediaType(r)),
      text: momentRowText(r),
      hidden: Boolean(r.hidden_at),
      expiresAt: r.expires_at ? Date.parse(r.expires_at) || undefined : undefined,
      at: Date.parse(r.created_at) || undefined,
    }));
    const pendingLike = { id: 'local-legado', uid, kind, imageUrl, text: pending.text, at: pending.at };
    const candidates = countAdoptableCloudMoments(pendingLike, rows);
    if (candidates > 1) return { status: 'ambiguous' };
    const found = findAdoptableCloudMoment(pendingLike, rows);
    return found ? { status: 'found', id: found.id } : { status: 'not-found' };
  } catch (e) {
    const failure = classifyMomentCloudError(e);
    console.warn(momentCloudFailureLog('conferência de momento pendente falhou', failure));
    captureDbError('conferência de momento pendente falhou', failure);
    return { status: 'error', ...failure };
  }
}

/** Stories vivos na nuvem. Null = sem Supabase/falha. Leitura dual:
 * media_url (anterior/087) ou image_url (atual), caption/body
 * vazios, prazo da intenção em expires_at. */
export async function listStoriesOnCloud(myUid?: string): Promise<import('./social').MomentPost[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await runMomentQuery<DbMomentRow[]>((variant) => {
      let req = sb.from('moments_posts').select(variant.columns).eq('kind', 'story');
      if (variant.hasMediaType) req = req.eq('media_type', 'image');
      if (variant.hasMediaUrl && variant.hasImageUrl) {
        req = req.or('media_url.not.is.null,image_url.not.is.null');
      } else if (variant.hasMediaUrl) {
        req = req.not('media_url', 'is', null);
      } else {
        req = req.not('image_url', 'is', null);
      }
      if (variant.hasHidden) req = req.is('hidden_at', null);
      if (variant.hasExpires) req = req.gt('expires_at', nowIso);
      return req.order('created_at', { ascending: false }).limit(200);
    });
    if (error || !data) return null;
    const now = Date.now();
    const rows = data.filter((r) => {
      if (r.hidden_at || momentRowKind(r) !== 'story') return false;
      // Story é só foto também no tipo: linha story/video com
      // jpg junto não entra como story de foto.
      if (momentRowMediaType(r) !== 'image') return false;
      if (!safeStoryPhotoUrl(momentRowMedia(r))) return false;
      const expires = r.expires_at
        ? Date.parse(r.expires_at)
        : (Date.parse(r.created_at) || 0) + 24 * 60 * 60 * 1000;
      return expires > now;
    });
    const posts = await enrichMomentAuthors(rows.map((r) => toMomentPost(r, 0, [], false)));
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
  opts?: { clientId?: string; expiresAt?: number },
): Promise<MomentCloudResult> {
  const storyImageUrl = safeStoryPhotoUrl(mediaUrl);
  // Story é só foto também na escrita: vídeo/áudio/gif/svg (inclusive
  // disfarçado em image/upload/clip.mp4, f_svg ou l_fetch:) nem
  // tenta subir — mesmo gate do trigger 085/067/078.
  if (mediaType !== 'image' || !storyImageUrl) {
    return { ok: false, kind: 'invalid-media' };
  }
  if (!getSupabase()) return { ok: false, kind: 'not-configured' };
  return insertMomentRow('story recusado pela nuvem', author.uid, {
    uid: Number(author.uid), display_name: author.name,
    avatar_color: author.color, avatar_url: await momentAvatarUrl(author),
    body: '', image_url: storyImageUrl,
    caption: '', media_url: storyImageUrl,
    kind: 'story', media_type: mediaType,
    // O prazo nasce na intenção local e o trigger da ponte o
    // preserva: retry não estende as 24h, expirado é recusado e o
    // teto é now()+24h. Antes da ponte, o trigger antigo reiniciava
    // now()+24h no insert.
    expires_at: new Date(opts?.expiresAt ?? Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }, opts?.clientId);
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
    // Delete só por RPC (ponte 087): tenta a canônica p_post_id
    // e, SÓ em PGRST202, a MESMA função com o parâmetro legado
    // p_moment_id do servidor real pré-087. Sem RPC, false honesto
    // e o delete pendente retenta — nunca DELETE direto.
    const rpc = await sb.rpc('delete_own_moment', { p_post_id: postId });
    if (!rpc.error) return rpc.data === true;
    if (!rpcSignatureMissing(rpc.error)) {
      logDbError('apagar Momento recusado', rpc.error);
      return false;
    }
    const legacy = await sb.rpc('delete_own_moment', {
      p_moment_id: postId,
    });
    if (!legacy.error) return legacy.data === true;
    logDbError('apagar Momento recusado', legacy.error);
    return false;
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

/** Estado do painel de um ADM na nuvem. UID 1: sempre ativo e confirmado.
 * Base segura panel_revoked_at; quem/motivo (panel_revoked_by/
 * reason, fora do grant 087) vêm de my_cloud_profile quando é o
 * próprio, de panel_profile_details quando staff olha terceiro, e
 * só caem para select direto no pré-087 comprovado. */
export async function getAdminPanelState(uid: string): Promise<AdminPanelState> {
  const clean = String(uid);
  if (isAppOwner(clean)) return { uid: clean, known: true, revoked: false };
  if (!baseAdminPanelAccess(clean)) return { uid: clean, known: true, revoked: false };
  const sb = getSupabase();
  if (!sb) return { uid: clean, known: false, revoked: false };
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('panel_revoked_at')
      .eq('uid', Number(clean))
      .maybeSingle();
    if (error || !data) return { uid: clean, known: false, revoked: false };
    const row = data as { panel_revoked_at: string | null };
    let revokedBy: string | undefined;
    let reason: string | undefined;
    if (row.panel_revoked_at) {
      let detailMissingProven = false;
      if (sessionActorUid() === clean) {
        const mine = await myCloudProfileDetail();
        if (mine.status === 'ok' && mine.value
            && Number(mine.value.uid) === Number(clean)
            && 'panel_revoked_by' in mine.value) {
          revokedBy = mine.value.panel_revoked_by != null
            ? String(mine.value.panel_revoked_by)
            : undefined;
          reason = typeof mine.value.panel_revoked_reason === 'string'
            ? mine.value.panel_revoked_reason
            : undefined;
        } else if (mine.status === 'missing'
            || (mine.status === 'ok' && mine.value
              && Number(mine.value.uid) === Number(clean))) {
          detailMissingProven = true;
        }
      } else {
        const details = await panelProfileDetails([Number(clean)]);
        if (details.status === 'ok') {
          const d = details.value.get(Number(clean));
          revokedBy = d?.panel_revoked_by != null ? String(d.panel_revoked_by) : undefined;
          reason = d?.panel_revoked_reason ?? undefined;
        } else if (details.status === 'missing') {
          detailMissingProven = true;
        }
      }
      if (detailMissingProven) {
        // Pré-087 comprovado: leitura direta antiga do detalhe.
        const detail = await sb
          .from('profiles')
          .select('panel_revoked_by,panel_revoked_reason')
          .eq('uid', Number(clean))
          .maybeSingle();
        const d = detail.data as {
          panel_revoked_by: number | null;
          panel_revoked_reason: string | null;
        } | null;
        if (!detail.error && d) {
          revokedBy = d.panel_revoked_by != null ? String(d.panel_revoked_by) : undefined;
          reason = d.panel_revoked_reason ?? undefined;
        }
      }
    }
    return {
      uid: clean,
      known: true,
      revoked: Boolean(row.panel_revoked_at),
      revokedAt: row.panel_revoked_at ? Date.parse(row.panel_revoked_at) || undefined : undefined,
      revokedBy,
      reason,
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
  // Staff banida não abre painel (servidor já recusava as ações).
  const ban = await getBanStatusResult(uid);
  if (!ban.known || ban.ban) return null;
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

export type BanStatusResult =
  | { known: true; ban: BanInfo | null }
  | { known: false };

/**
 * Estado de ban com conhecido/desconhecido separados: erro de rede ou
 * de coluna NÃO é "não banido" — quem chama mantém a tela de banido
 * que já tinha e não resgata entrega do painel no escuro.
 * Leitura base só banned_at/banned_until (grant seguro 087);
 * motivo/quem/protocolo vêm de my_ban_status() (só o próprio) ou
 * panel_profile_details (staff olhando terceiro). Leitura direta
 * dessas colunas só no pré-087 comprovado. Perfil de outra pessoa
 * sem staff mostra banido sem motivo.
 */
export async function getBanStatusResult(uid: string): Promise<BanStatusResult> {
  if (isAppOwner(uid)) return { known: true, ban: null };
  const sb = getSupabase();
  if (!sb) return { known: false };
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('banned_at,banned_until')
      .eq('uid', Number(uid))
      .maybeSingle();
    if (error || !data) return { known: false };
    const row = data as { banned_at: string | null; banned_until: string | null };
    if (!row.banned_at) return { known: true, ban: null };
    const bannedUntil = row.banned_until ? Date.parse(row.banned_until) || null : null;
    // Suspensão vencida libera sozinha: ninguém precisa desbanir na mão.
    if (bannedUntil != null && bannedUntil <= Date.now()) return { known: true, ban: null };
    let reason = '';
    let bannedBy: string | undefined;
    let protocol: string | undefined;
    // Motivo/quem/protocolo fora do grant 087: próprio via
    // my_ban_status(); terceiro via panel_profile_details (o
    // servidor só entrega para staff — sem staff, banido sem
    // motivo). Select direto só no pré-087 comprovado (RPC de
    // detalhe ausente), nunca após permission denied.
    let detailMissingProven = false;
    if (sessionActorUid() === String(uid)) {
      if (isRpcKnownMissing('my_ban_status')) {
        detailMissingProven = true;
      } else {
        const mine = await sb.rpc('my_ban_status');
        if (!mine.error) {
          markRpcPresent('my_ban_status');
          const mineRow = (Array.isArray(mine.data) ? mine.data[0] : mine.data) as {
            ban_reason?: string | null;
            banned_by?: number | null;
            ban_protocol?: string | null;
          } | null;
          if (mineRow) {
            reason = mineRow.ban_reason ?? '';
            bannedBy = mineRow.banned_by != null ? String(mineRow.banned_by) : undefined;
            protocol = mineRow.ban_protocol ?? undefined;
          }
        } else if (rpcMissing(mine.error)) {
          markRpcMissing('my_ban_status');
          detailMissingProven = true;
        } else {
          markRpcPresent('my_ban_status');
          logDbError('motivo do banimento não conferido', mine.error);
        }
      }
      if (!reason && !protocol) {
        // my_ban_status só enxerga perfil vinculado; conta ainda
        // não vinculada com e-mail confirmado lê o próprio detalhe
        // de my_cloud_profile (mesma sessão, sem select direto).
        const mine = await myCloudProfileDetail();
        if (mine.status === 'ok' && mine.value
            && Number(mine.value.uid) === Number(uid)) {
          reason = typeof mine.value.ban_reason === 'string'
            ? mine.value.ban_reason
            : reason;
          bannedBy = mine.value.banned_by != null
            ? String(mine.value.banned_by)
            : bannedBy;
          protocol = typeof mine.value.ban_protocol === 'string'
            ? mine.value.ban_protocol
            : protocol;
        }
      }
    } else {
      const details = await panelProfileDetails([Number(uid)]);
      if (details.status === 'ok') {
        const d = details.value.get(Number(uid));
        reason = d?.ban_reason ?? '';
        bannedBy = d?.banned_by != null ? String(d.banned_by) : undefined;
        protocol = d?.ban_protocol ?? undefined;
      } else if (details.status === 'missing') {
        detailMissingProven = true;
      }
      // refused = não-staff/sem sessão: terceiro sem motivo.
    }
    if (detailMissingProven) {
      const detail = await sb
        .from('profiles')
        .select('ban_reason,banned_by,ban_protocol')
        .eq('uid', Number(uid))
        .maybeSingle();
      const d = detail.data as {
        ban_reason: string | null;
        banned_by: number | null;
        ban_protocol: string | null;
      } | null;
      if (!detail.error && d) {
        reason = d.ban_reason ?? '';
        bannedBy = d.banned_by != null ? String(d.banned_by) : undefined;
        protocol = d.ban_protocol ?? undefined;
      }
    }
    return {
      known: true,
      ban: {
        uid: String(uid),
        bannedAt: Date.parse(row.banned_at) || Date.now(),
        bannedUntil,
        reason,
        bannedBy,
        protocol,
      },
    };
  } catch {
    return { known: false };
  }
}

export async function getBanStatus(uid: string): Promise<BanInfo | null> {
  const result = await getBanStatusResult(uid);
  return result.known ? result.ban : null;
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
    // admin_list_banned_users nunca existiu em migração nenhuma
    // (auditoria funções mortas 2026-12-22): a sonda morta saiu.
    // A lista real é esta: base segura + panel_profile_details
    // (087, viva) para motivo/quem/protocolo.
    // Expirados fora ANTES do limite (item 83): filtrar depois do
    // limit(100) escondia banido ativo atrás de suspensões vencidas.
    const nowIso = new Date().toISOString();
    const { data, error } = await sb
      .from('profiles')
      .select(
        'uid,display_name,avatar_color,avatar_url,banned_at,banned_until',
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
    }
    const baseRows = (data as BannedRow[]).filter((row) => !isAppOwner(row.uid));
    const details = await panelProfileDetails(baseRows.map((r) => r.uid));
    const detailByUid = new Map<number, PanelProfileDetail>();
    if (details.status === 'ok') {
      for (const [k, v] of details.value) detailByUid.set(k, v);
    } else if (details.status === 'missing' && baseRows.length > 0) {
      // Pré-087 comprovado (panel_profile_details ausente):
      // detalhe direto antigo.
      const direct = await sb
        .from('profiles')
        .select('uid,ban_reason,banned_by,ban_protocol')
        .in('uid', baseRows.map((r) => r.uid));
      if (!direct.error && direct.data) {
        for (const d of direct.data as PanelProfileDetail[]) {
          detailByUid.set(Number(d.uid), d);
        }
      }
    }
    // refused = sem detalhe de staff: lista base sem motivo.
    const now = Date.now();
    return baseRows
      .map((row) => {
        const d = detailByUid.get(Number(row.uid));
        return {
          uid: String(row.uid),
          name: safeDisplayName(row.display_name, String(row.uid), 20),
          color: row.avatar_color ?? '#8b5cf6',
          avatarUrl: safeImageUrl(row.avatar_url),
          bannedAt: Date.parse(row.banned_at) || 0,
          bannedUntil: row.banned_until ? Date.parse(row.banned_until) || null : null,
          reason: d?.ban_reason ?? '',
          bannedBy: d?.banned_by != null ? String(d.banned_by) : undefined,
          protocol: d?.ban_protocol ?? undefined,
        };
      })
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
  | {
      ok: true;
      grant: AdminGrant;
      already?: boolean;
      /** true = enviou pelo admin_create_grant v1 (058): sem motivo
       * no Registro e sem trava anti-duplicação (ponte 091). */
      fallback?: boolean;
    }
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
  if (
    input.kind === 'frame' &&
    (input.itemId === 'frame-oficial' || input.itemId === 'frame-selo-oficial') &&
    input.createdBy !== '1'
  ) {
    return { ok: false, error: 'A Moldura Oficial e o Selo Oficial só o UID 1 pode enviar pelo painel.' };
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
  // Caminho antigo que já existe em produção (058): sem motivo no
  // Registro e sem idempotência. Prazo 30 não existe na v1
  // (1/3/7/31 ou permanente): 30 vira 31, nunca recusa nem encurta.
  const createGrantV1 = async (): Promise<CreateGrantResult> => {
    const days = input.durationDays === 30 ? 31 : input.durationDays;
    const rpc = await sb.rpc('admin_create_grant', {
      p_to_uid: Number(input.toUid),
      p_kind: input.kind,
      p_item_id: input.kind === 'frame' ? (input.itemId ?? null) : null,
      p_amount: input.kind === 'crystals' ? (input.amount ?? null) : null,
      p_duration_days: input.kind === 'frame' ? (days ?? null) : null,
    });
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as DbGrantRow | null;
      return row
        ? { ok: true, grant: toAdminGrant(row), fallback: true }
        : { ok: false, error: 'A entrega não foi registrada na nuvem. Confira com a pessoa antes de repetir.' };
    }
    if (rpcMissing(rpc.error)) {
      return { ok: false, error: ponte091Message('Enviar moldura/cristais pelo painel', 'Nada foi enviado.') };
    }
    const msg = (rpc.error as { message?: string }).message ?? '';
    return {
      ok: false,
      needsGoogle: /sessão verificada|permission denied/i.test(msg),
      error: friendlyPanelError(msg, 'Não consegui entregar. Nada foi enviado; tente de novo.'),
    };
  };
  try {
    // Painel refinado (069): com chave de idempotência, tenta o v2
    // (motivo + toque duplo não duplica + banido travado). Produção
    // sem a 069: v2 ausente cai para o v1 da 058 — enviar moldura e
    // cristal não pode ficar travado esperando a ponte 091. Recusa
    // de regra do v2 presente NUNCA cai para o v1.
    if (input.idempotencyKey && !isRpcKnownMissing('admin_create_grant_v2')) {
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
          markRpcMissing('admin_create_grant_v2');
          return createGrantV1();
        }
        markRpcPresent('admin_create_grant_v2');
        const msg = rpc.error.message ?? '';
        return {
          ok: false,
          needsGoogle: /sessão verificada|permission denied/i.test(msg),
          error: friendlyPanelError(msg, 'Não consegui entregar. Nada foi enviado; tente de novo.'),
        };
      }
      markRpcPresent('admin_create_grant_v2');
      const row = rpc.data as { already?: boolean; grant?: DbGrantRow } | null;
      return row?.grant
        ? { ok: true, grant: toAdminGrant(row.grant), already: row.already === true }
        : { ok: false, error: 'A entrega não foi registrada na nuvem. Confira o Registro antes de repetir.' };
    }
    return createGrantV1();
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
  /** Saldo de cristais no servidor; null = não migrou ou quem olha não é o UID 1. */
  crystalsBalance: number | null;
  /** Saldo de ouros no servidor (094); null igual acima. */
  goldBalance: number | null;
  /** not_migrated = saldo ainda no aparelho da pessoa. */
  walletStatus: string | null;
  quarantinedCrystals: number | null;
  quarantinedGold: number | null;
  /** Cristais de entregas ainda não resgatadas pela pessoa. */
  pendingCrystals: number;
  ownedFrameIds: string[];
  welcomeClaimed: boolean;
}

export type AdminSnapshotsResult =
  | { ok: true; snapshots: Map<string, AdminUserSnapshot> }
  | { ok: false; error: string; needsGoogle?: boolean; missing?: boolean };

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
  if (isRpcKnownMissing('admin_panel_snapshots')) {
    return { ok: false, missing: true, error: ponte091Message('Saldo e posse', 'O envio segue sem saldo conferido, com confirmação explícita.') };
  }
  try {
    // Ponte 094: snapshot rico (ouro/status/quarentena). Sem ela,
    // cai para o snapshot da 091 (saldo null honesto).
    const rich = await sb.rpc('admin_wallet_snapshots', { p_uids: ids });
    const richByUid = new Map<string, {
      gold_balance: number | null; status: string;
      quarantined_crystals: number | null; quarantined_gold: number | null;
    }>();
    if (!rich.error && Array.isArray(rich.data)) {
      for (const r of rich.data as { uid: number }[]) {
        richByUid.set(String(r.uid), r as never);
      }
    }
    const rpc = await sb.rpc('admin_panel_snapshots', { p_uids: ids });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        markRpcMissing('admin_panel_snapshots');
        return { ok: false, missing: true, error: ponte091Message('Saldo e posse', 'O envio segue sem saldo conferido, com confirmação explícita.') };
      }
      markRpcPresent('admin_panel_snapshots');
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui conferir saldo e posse agora.'),
      };
    }
    markRpcPresent('admin_panel_snapshots');
    const snapshots = new Map<string, AdminUserSnapshot>();
    for (const r of (Array.isArray(rpc.data) ? rpc.data : []) as {
      uid: number; crystals_balance: number | null; pending_crystals: number;
      owned_frame_ids: string[] | null; welcome_claimed: boolean;
    }[]) {
      const extra = richByUid.get(String(r.uid));
      snapshots.set(String(r.uid), {
        uid: String(r.uid),
        crystalsBalance: r.crystals_balance == null ? null : Number(r.crystals_balance),
        goldBalance: extra?.gold_balance == null ? null : Number(extra.gold_balance),
        walletStatus: extra?.status ?? null,
        quarantinedCrystals: extra?.quarantined_crystals == null
          ? null : Number(extra.quarantined_crystals),
        quarantinedGold: extra?.quarantined_gold == null
          ? null : Number(extra.quarantined_gold),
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

/* ---------------- quarentena da carteira (094, só UID 1) ---------------- */

export interface WalletQuarantineEntry {
  uid: string;
  status: string;
  declaredCrystals: number;
  declaredGold: number;
  creditedCrystals: number;
  creditedGold: number;
  quarantinedCrystals: number;
  quarantinedGold: number;
  claimedAt: number;
}

export async function listWalletQuarantine(
  byUid: string,
): Promise<{ ok: true; entries: WalletQuarantineEntry[] } | { ok: false; error: string }> {
  if (byUid !== '1') return { ok: false, error: 'Quarentena da carteira é só do UID 1.' };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = await sb.rpc('admin_wallet_quarantine_list', { p_limit: 50 });
    if (rpc.error) {
      return { ok: false, error: rpcMissing(rpc.error)
        ? 'Quarentena ainda não está ativa no servidor.'
        : friendlyPanelError(rpc.error.message ?? '', 'Não consegui carregar a quarentena.') };
    }
    const entries = (Array.isArray(rpc.data) ? rpc.data : []).map((r: {
      uid: number; status: string; declared_crystals: number; declared_gold: number;
      credited_crystals: number; credited_gold: number;
      quarantined_crystals: number; quarantined_gold: number; claimed_at: string;
    }) => ({
      uid: String(r.uid), status: r.status,
      declaredCrystals: Number(r.declared_crystals) || 0,
      declaredGold: Number(r.declared_gold) || 0,
      creditedCrystals: Number(r.credited_crystals) || 0,
      creditedGold: Number(r.credited_gold) || 0,
      quarantinedCrystals: Number(r.quarantined_crystals) || 0,
      quarantinedGold: Number(r.quarantined_gold) || 0,
      claimedAt: Date.parse(r.claimed_at) || 0,
    }));
    return { ok: true, entries };
  } catch {
    return { ok: false, error: 'Não consegui carregar a quarentena (sem rede?).' };
  }
}

export async function decideWalletQuarantine(
  byUid: string,
  entry: WalletQuarantineEntry,
  decision: 'release' | 'reject',
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (byUid !== '1') return { ok: false, error: 'Quarentena da carteira é só do UID 1.' };
  const clean = reason.trim().slice(0, 200);
  if (!clean) return { ok: false, error: 'Motivo é obrigatório.' };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho.' };
  try {
    const rpc = decision === 'release'
      ? await sb.rpc('admin_wallet_quarantine_release', {
          p_uid: Number(entry.uid),
          p_crystals: entry.quarantinedCrystals,
          p_gold: entry.quarantinedGold,
          p_reason: clean,
          p_key: `quarantine:${entry.uid}:${entry.claimedAt}`,
        })
      : await sb.rpc('admin_wallet_quarantine_reject', {
          p_uid: Number(entry.uid), p_reason: clean,
        });
    if (rpc.error) {
      return { ok: false, error: friendlyPanelError(
        rpc.error.message ?? '', 'Não consegui decidir a quarentena. Nada foi alterado.') };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui decidir a quarentena (sem rede?).' };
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
    if (isRpcKnownMissing('admin_panel_audit')) {
      return { ok: false, error: ponte091Message('O Registro', 'Nada foi carregado; ações feitas pelo caminho antigo não aparecem aqui ainda.') };
    }
    const rpc = await sb.rpc('admin_panel_audit', { p_limit: 80 });
    if (rpc.error) {
      if (rpcMissing(rpc.error)) {
        markRpcMissing('admin_panel_audit');
        return { ok: false, error: ponte091Message('O Registro', 'Nada foi carregado; ações feitas pelo caminho antigo não aparecem aqui ainda.') };
      }
      markRpcPresent('admin_panel_audit');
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

/** Grava uma ação já feita no Registro (ator vem da sessão no servidor).
 * missing=true: Registro aguardando a ponte 091 — quem chama avisa
 * que a ação valeu mas não ficou registrada, sem fingir Registro. */
export async function recordAdminAction(input: {
  action: string;
  targetUid?: string;
  reason?: string;
}): Promise<{ ok: boolean; missing?: boolean }> {
  const sb = getSupabase();
  if (!sb) return { ok: false };
  if (isRpcKnownMissing('admin_panel_record_action')) return { ok: false, missing: true };
  try {
    const rpc = await sb.rpc('admin_panel_record_action', {
      p_action: input.action,
      p_target_uid: input.targetUid ? Number(input.targetUid) : null,
      p_reason: input.reason?.trim().slice(0, 500) || null,
    });
    if (rpc.error && rpcMissing(rpc.error)) {
      markRpcMissing('admin_panel_record_action');
      return { ok: false, missing: true };
    }
    if (!rpc.error) markRpcPresent('admin_panel_record_action');
    return { ok: !rpc.error };
  } catch {
    return { ok: false };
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
  /**
   * Assinatura resolvida (095): a `signature` do servidor conferida
   * contra o autor — UID 1 "Fallou Oficial" puro, UID 2/3
   * "Equipe Fallou · UID n". Servidor pré-095 não manda a coluna e
   * ela é derivada de `createdBy` (ver announcementSignature.ts).
   */
  signature: string;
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
  /** Assinatura do servidor (095); ausente no servidor pré-095 e na
   * resposta de `admin_create_announcement` (linha crua sem a coluna
   * calculada) — nesses casos deriva do autor. */
  signature?: string | null;
  created_at: string;
  cancelled_at?: string | null;
  cancelled_by?: number | null;
}

/**
 * Linha da RPC → aviso exibível. Autor fora de UID 1–3 ou
 * `signature` divergente do autor devolve null e o aviso é
 * descartado inteiro (fail-closed: nada se exibe como
 * "Fallou Oficial" sem UID 1 por trás).
 */
function toAnnouncement(r: DbAnnouncementRow): GlobalAnnouncement | null {
  const createdBy = String(r.created_by);
  const signature = resolveAnnouncementSignature(createdBy, r.signature);
  if (!signature) return null;
  return {
    id: r.id,
    kind: r.kind === 'maintenance' || r.kind === 'activity' ? r.kind : 'general',
    title: cleanText(r.title, 80),
    body: cleanText(r.body, 280),
    startsAt: Date.parse(r.starts_at) || Date.now(),
    expiresAt: Date.parse(r.expires_at) || Date.now(),
    createdBy,
    signature,
    createdAt: Date.parse(r.created_at) || Date.now(),
    cancelledAt: r.cancelled_at ? Date.parse(r.cancelled_at) || undefined : undefined,
    cancelledBy: r.cancelled_by != null ? String(r.cancelled_by) : undefined,
  };
}

function toAnnouncements(rows: DbAnnouncementRow[]): GlobalAnnouncement[] {
  return rows.flatMap((r) => {
    const ann = toAnnouncement(r);
    return ann ? [ann] : [];
  });
}

/** Avisos ativos agora (bolha global). Null = sem servidor/falha. */
export async function listActiveAnnouncements(): Promise<GlobalAnnouncement[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const rpc = await sb.rpc('active_announcements');
    if (rpc.error || !Array.isArray(rpc.data)) return null;
    const now = Date.now();
    return toAnnouncements(rpc.data as DbAnnouncementRow[])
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
        return { ok: false, error: ponte091Message('O aviso global', 'Nada foi carregado.') };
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
      announcements: toAnnouncements((Array.isArray(rpc.data) ? rpc.data : []) as DbAnnouncementRow[]),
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
        return { ok: false, error: ponte091Message('O aviso global', 'Nada foi enviado.') };
      }
      const msg = rpc.error.message ?? '';
      return {
        ok: false,
        needsGoogle: /sessão verificada|permission denied/i.test(msg),
        error: friendlyPanelError(msg, 'Não consegui enviar o aviso. Nada foi enviado; tente de novo.'),
      };
    }
    const row = rpc.data as { already?: boolean; announcement?: DbAnnouncementRow } | null;
    const announcement = row?.announcement ? toAnnouncement(row.announcement) : null;
    return announcement
      ? { ok: true, announcement, already: row?.already === true }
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
        return { ok: false, error: ponte091Message('O aviso global', 'Nada foi cancelado.') };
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

/** Quem ocupa hoje os IDs administrativos 1–50 (para o painel mostrar os livres).
 * Base segura (panel_revoked_at dentro do grant 087) +
 * panel_profile_details para quem/motivo; select direto de
 * panel_revoked_by/reason só no pré-087 comprovado. */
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
    }
    let known = true;
    let data: SlotRow[] | null = null;
    let error: unknown = null;
    ({ data, error } = await sb
      .from('profiles')
      .select(
        'uid,display_name,avatar_color,avatar_url,panel_revoked_at',
      )
      .gte('uid', 1)
      .lte('uid', 50)
      .order('uid', { ascending: true }));
    if (error && columnMissing(error)) {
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
    const rows = data as SlotRow[];
    const detailByUid = new Map<number, PanelProfileDetail>();
    if (known && rows.length > 0) {
      const details = await panelProfileDetails(rows.map((r) => r.uid));
      if (details.status === 'ok') {
        for (const [k, v] of details.value) detailByUid.set(k, v);
      } else if (details.status === 'missing') {
        // Pré-087 comprovado: detalhe direto antigo.
        const direct = await sb
          .from('profiles')
          .select('uid,panel_revoked_by,panel_revoked_reason')
          .gte('uid', 1)
          .lte('uid', 50);
        if (!direct.error && direct.data) {
          for (const d of direct.data as PanelProfileDetail[]) {
            detailByUid.set(Number(d.uid), d);
          }
        }
      }
      // refused = sem detalhe de staff: slots sem quem/motivo.
    }
    return rows.map((row) => {
      const d = detailByUid.get(Number(row.uid));
      return {
        uid: String(row.uid),
        name: safeDisplayName(row.display_name, String(row.uid), 20),
        color: row.avatar_color ?? '#8b5cf6',
        avatarUrl: safeImageUrl(row.avatar_url),
        panelRevokedAt: row.panel_revoked_at
          ? Date.parse(row.panel_revoked_at) || undefined
          : undefined,
        panelRevokedBy: d?.panel_revoked_by != null ? String(d.panel_revoked_by) : undefined,
        panelRevokedReason: d?.panel_revoked_reason ? cleanText(d.panel_revoked_reason, 200) : undefined,
        panelStateKnown: known,
      };
    });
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

/* -------- sala do usuário no painel (ponte 086 / 074) -------- */

export interface RoomPanelCapabilities {
  /** Implementação numérica existe (086/066/074): reset seguro. */
  numericIdReady: boolean | null;
  /** banned_* existe: banir/desbanir sala existem (074). */
  roomBanReady: boolean | null;
}

/**
 * O que o servidor já sabe fazer, conferido pela existência das
 * colunas (consulta vazia não prova nada; erro de coluna prova
 * ausência). Sem a ponte 086 o reset geraria letras pelo RPC
 * antigo (033) — o painel desabilita com explicação em vez de
 * liberar botão que quebra o ID. Null = não conferiu (rede).
 */
export async function getRoomPanelCapabilities(): Promise<RoomPanelCapabilities> {
  const sb = getSupabase();
  if (!sb) return { numericIdReady: null, roomBanReady: null };
  const probeColumn = async (column: string): Promise<boolean | null> => {
    try {
      const { error } = await sb.from('rooms').select(column).limit(1);
      if (!error) return true;
      return columnMissing(error) ? false : null;
    } catch {
      return null;
    }
  };
  // F3: legacy_code NÃO prova reset numérico (a 063 cria a
  // coluna sem trocar o gerador de letras). A prova é a
  // implementação falou_admin_new_room_code_impl existir:
  // sonda com UID 0 — se executável, ela recusa antes de tocar
  // em qualquer sala; se revogada, "permission denied" prova
  // que existe; função ausente = servidor antigo gerando letras.
  const probeNumericImpl = async (): Promise<boolean | null> => {
    try {
      const { error } = await sb.rpc('falou_admin_new_room_code_impl', {
        p_owner_uid: 0,
        p_allow_uid1: false,
      });
      if (!error) return true;
      if (rpcMissing(error)) return false;
      const e = error as { code?: string; message?: string };
      if (
        e.code === '42501' ||
        /permission denied|sessão verificada|uid alvo inválido/i.test(
          e.message ?? '',
        )
      ) {
        return true;
      }
      return null;
    } catch {
      return null;
    }
  };
  const [numericIdReady, roomBanReady] = await Promise.all([
    probeNumericImpl(),
    probeColumn('banned_until'),
  ]);
  return { numericIdReady, roomBanReady };
}

export interface AdminTargetRoomState {
  known: boolean;
  exists: boolean;
  code?: string;
  legacyCode?: string;
  isPublic?: boolean;
  hasPassword?: boolean;
  /** true banida agora; false não banida; null desconhecido. */
  banned: boolean | null;
  bannedUntil?: string | null;
  banReason?: string | null;
  /** Por que o estado não é conhecido, quando known=false. */
  unknownReason?: string;
}

/**
 * Código/estado da sala do alvo para o painel mostrar a verdade
 * antes de agir. Leitura recusada (sala privada pós-064, rede)
 * volta known=false com o motivo — nunca inventa "sem sala"
 * nem "não banida" para habilitar botão no escuro.
 */
export async function getAdminTargetRoomState(
  ownerUid: string,
): Promise<AdminTargetRoomState> {
  const unknown = (unknownReason: string): AdminTargetRoomState => ({
    known: false, exists: false, banned: null, unknownReason,
  });
  const sb = getSupabase();
  if (!sb) return unknown('Sem conexão com a nuvem neste aparelho.');
  if (!isValidUid(ownerUid)) return unknown('UID alvo inválido.');
  try {
    // RPC do painel primeiro: sala privada não é legível direto
    // e o estado não pode ser inventado. Servidor sem a RPC
    // (pré-086) cai para a leitura direta abaixo.
    const rpc = await sb.rpc('admin_room_state', {
      p_owner_uid: Number(ownerUid),
    });
    if (!rpc.error && rpc.data && typeof rpc.data === 'object') {
      const r = rpc.data as Record<string, unknown>;
      if (r.exists !== true) {
        return { known: true, exists: false, banned: false };
      }
      return {
        known: true,
        exists: true,
        code: cleanText(String(r.code ?? ''), 6).toUpperCase(),
        legacyCode: r.legacy_code
          ? cleanText(String(r.legacy_code), 6).toUpperCase()
          : undefined,
        isPublic: r.is_public === true,
        hasPassword:
          typeof r.has_password === 'boolean' ? r.has_password : undefined,
        banned: typeof r.banned === 'boolean' ? r.banned : null,
        bannedUntil:
          typeof r.banned_until === 'string' ? r.banned_until : null,
        banReason: r.ban_reason
          ? cleanText(String(r.ban_reason), 160) : null,
      };
    }
    if (rpc.error && !rpcMissing(rpc.error)) {
      return unknown(
        panelRpcErrorMessage(
          (rpc.error as { message?: string }).message ?? '',
          'Não consegui ler a sala deste usuário no servidor agora.',
        ),
      );
    }
    let res = await sb.from('rooms')
      .select('code,legacy_code,is_public,has_password,banned_until,ban_reason')
      .eq('owner_uid', Number(ownerUid))
      .maybeSingle();
    if (res.error && columnMissing(res.error)) {
      // Servidor pré-074/086: lê o que existe; banimento fica
      // desconhecido (e indisponível pela capacidade acima).
      res = (await sb.from('rooms')
        .select('code,is_public,has_password')
        .eq('owner_uid', Number(ownerUid))
        .maybeSingle()) as typeof res;
    }
    if (res.error) {
      return unknown('Não consegui ler a sala deste usuário no servidor agora.');
    }
    if (!res.data) {
      return { known: true, exists: false, banned: false };
    }
    const row = res.data as DbRoomRow;
    // F5: undefined = coluna ausente (pré-074), nunca 'não suspensa'.
    const bannedUntil = row.banned_until;
    return {
      known: true,
      exists: true,
      code: cleanText(row.code, 6).toUpperCase(),
      legacyCode: row.legacy_code
        ? cleanText(row.legacy_code, 6).toUpperCase() : undefined,
      isPublic: row.is_public,
      hasPassword: row.has_password === true,
      banned: bannedUntil === undefined
        ? null
        : Boolean(
            bannedUntil &&
            (bannedUntil === 'infinity' ||
              Date.parse(bannedUntil) > Date.now()),
          ),
      bannedUntil,
      banReason: row.ban_reason ? cleanText(row.ban_reason, 160) : null,
    };
  } catch {
    return unknown('Não consegui ler a sala deste usuário agora (sem rede?).');
  }
}

/** Guarda cliente da matriz da sala (servidor confere de novo). */
async function roomPanelGuard(
  action: RoomPanelAction,
  ownerUid: string,
  actorUid: string | undefined,
  opts: {
    targetRoomBanned?: boolean | null;
    targetRoomExists?: boolean | null;
  } = {},
): Promise<{ actor: string } | { error: string }> {
  if (!isValidUid(ownerUid)) {
    return { error: 'UID alvo inválido. Nada foi feito.' };
  }
  const actor = await fullPanelActor(actorUid);
  if (!actor) {
    return {
      error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.',
    };
  }
  const caps = await getRoomPanelCapabilities();
  const decision = roomPanelDecision(action, {
    meUid: actor,
    targetUid: ownerUid,
    numericIdReady: caps.numericIdReady,
    roomBanReady: caps.roomBanReady,
    targetRoomBanned: opts.targetRoomBanned ?? null,
    targetRoomExists: opts.targetRoomExists ?? null,
  });
  if (!decision.allowed) return { error: decision.reason };
  return { actor };
}

/** Cache local da própria sala acompanha o reset na hora. */
function updateOwnRoomCache(code: string): void {
  try {
    const previous = store.getString(KEYS.myRoom);
    store.setString(KEYS.myRoom, code);
    const local = store.getJson<RoomInfo[]>(KEYS.localRooms, []);
    if (Array.isArray(local) && previous && previous !== code) {
      store.setJson(
        KEYS.localRooms,
        local.map((r) =>
          r.code === previous
            ? { ...r, code, legacyCode: r.legacyCode ?? previous }
            : r,
        ),
      );
    }
  } catch { /* cache é espelho; a nuvem já conferiu */ }
}

/**
 * Painel: resetar o ID da sala para só números (ponte 086).
 * Matriz: alvo UID 1 só o próprio UID 1 dono confirmado; alvo
 * 2/3 só UID 1; comum UID 1–3. Sala inexistente do UID 1 é
 * recriada privada pelo servidor. Retorno com letras = servidor
 * antigo: acusa, nunca comemora como ID numérico.
 */
export async function adminNewRoomCode(
  ownerUid: string,
  actorUid?: string,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  const state = await getAdminTargetRoomState(ownerUid);
  const guard = await roomPanelGuard('reset-id', ownerUid, actorUid, {
    targetRoomExists: state.known ? state.exists : null,
  });
  if ('error' in guard) return { ok: false, error: guard.error };
  try {
    const { data, error } = await sb.rpc('admin_new_room_code', { p_owner_uid: Number(ownerUid) });
    if (error) {
      return {
        ok: false,
        error: panelRpcErrorMessage(
          (error as { message?: string }).message ?? '',
          'Não consegui resetar o ID da sala. Nada foi feito; tente de novo.',
        ),
      };
    }
    const code = String(data ?? '');
    if (!isNumericRoomCode(code)) {
      return {
        ok: false,
        error: 'O servidor respondeu um código com letras: ele ainda está na versão antiga (sem a ponte 086). Confira a sala antes de compartilhar qualquer código.',
      };
    }
    if (guard.actor === ownerUid) updateOwnRoomCache(code);
    return { ok: true, code };
  } catch (e) {
    logDbError('gerar ID da sala falhou', e);
    return { ok: false, error: 'Não consegui resetar o ID da sala. Nada foi feito; tente de novo.' };
  }
}

/**
 * Painel: apagar a sala do usuário (ponte 086). Alvo UID 1
 * ninguém; alvo 2/3 só UID 1; comum UID 1–3. Apagar apaga: o
 * ID não fica vinculado à conta.
 */
export async function adminDeleteRoom(
  ownerUid: string,
  actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  const state = await getAdminTargetRoomState(ownerUid);
  const guard = await roomPanelGuard('delete-room', ownerUid, actorUid, {
    targetRoomExists: state.known ? state.exists : null,
  });
  if ('error' in guard) return { ok: false, error: guard.error };
  try {
    const { error } = await sb.rpc('admin_delete_room', { p_owner_uid: Number(ownerUid) });
    if (error) {
      return {
        ok: false,
        error: panelRpcErrorMessage(
          (error as { message?: string }).message ?? '',
          'Não consegui apagar a sala. Nada foi feito; tente de novo.',
        ),
      };
    }
    return { ok: true };
  } catch (e) {
    logDbError('apagar sala pelo painel falhou', e);
    return { ok: false, error: 'Não consegui apagar a sala. Nada foi feito; tente de novo.' };
  }
}

/** Painel: banir SÓ a sala (migração 074) — usuário continua normal. */
export async function adminBanRoom(
  ownerUid: string, days?: number, reason?: string, actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  const state = await getAdminTargetRoomState(ownerUid);
  const guard = await roomPanelGuard('ban-room', ownerUid, actorUid, {
    targetRoomBanned: state.known && state.exists ? state.banned : null,
    targetRoomExists: state.known ? state.exists : null,
  });
  if ('error' in guard) return { ok: false, error: guard.error };
  try {
    const { error } = await sb.rpc('admin_ban_room', {
      p_owner_uid: Number(ownerUid),
      p_days: days ?? null,
      p_reason: reason?.trim() || null,
    });
    if (error && rpcMissing(error)) {
      return { ok: false, error: ponte091Message('Banir só a sala', 'Nada foi banido.') };
    }
    if (error) {
      return {
        ok: false,
        error: panelRpcErrorMessage(
          (error as { message?: string }).message ?? '',
          'Não consegui banir a sala. Nada foi feito.',
        ),
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui banir a sala. Nada foi feito; tente de novo.' };
  }
}

/**
 * Painel: desbanir a sala (074). Alvo UID 1 nunca (a sala dele
 * nunca é banida); alvo 2/3 só UID 1; só com sala sabidamente
 * banida — pré-074 é indisponível explicado, nunca fantasma.
 */
export async function adminUnbanRoom(
  ownerUid: string, actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  const state = await getAdminTargetRoomState(ownerUid);
  const guard = await roomPanelGuard('unban-room', ownerUid, actorUid, {
    targetRoomBanned: state.known && state.exists ? state.banned : null,
    targetRoomExists: state.known ? state.exists : null,
  });
  if ('error' in guard) return { ok: false, error: guard.error };
  try {
    const { error } = await sb.rpc('admin_unban_room', { p_owner_uid: Number(ownerUid) });
    if (error && rpcMissing(error)) {
      return { ok: false, error: ponte091Message('Desbanir a sala', 'Nada foi feito.') };
    }
    if (error) {
      return {
        ok: false,
        error: panelRpcErrorMessage(
          (error as { message?: string }).message ?? '',
          'Não consegui desbanir a sala. Nada foi feito.',
        ),
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui desbanir a sala. Nada foi feito; tente de novo.' };
  }
}

/**
 * Painel: remover o PIN da sala do usuário (ponte 093,
 * admin_room_pin_clear). Só painel completo (UID 1–3 verificado
 * no servidor); UID 2/3 nunca em sala de UID 1–3; motivo
 * obrigatório e auditoria no servidor. O painel nunca vê nem
 * define o PIN — só remove. Sem a ponte, erro honesto.
 */
export async function adminClearRoomPin(
  roomCode: string,
  reason: string,
  actorUid?: string,
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: 'Sem conexão com a nuvem neste aparelho. Nada foi feito.' };
  const code = roomCode.trim().toUpperCase();
  if (!code) return { ok: false, error: 'Sala sem código confirmado. Nada foi feito.' };
  if (reason.trim().length < 3) {
    return { ok: false, error: 'Motivo obrigatório para remover o PIN pelo painel. Nada foi feito.' };
  }
  const actor = await fullPanelActor(actorUid);
  if (!actor) {
    return { ok: false, error: 'Seu acesso ao painel completo não foi confirmado. Nada foi feito.' };
  }
  try {
    const { data, error } = await sb.rpc('admin_room_pin_clear', {
      p_code: code,
      p_reason: reason.trim().slice(0, 300),
    });
    if (error && rpcMissing(error)) {
      return { ok: false, error: 'Remover PIN pelo painel ainda não está ativo no servidor (ponte 093 pendente). Nada foi feito.' };
    }
    if (error) {
      return {
        ok: false,
        error: panelRpcErrorMessage(
          (error as { message?: string }).message ?? '',
          'Não consegui remover o PIN desta sala. Nada foi feito; tente de novo.',
        ),
      };
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { has_password?: boolean }
      | null;
    if (!row || row.has_password !== false) {
      return { ok: false, error: 'O servidor não confirmou a remoção do PIN. Confira a sala antes de avisar o dono.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Não consegui remover o PIN desta sala. Nada foi feito; tente de novo.' };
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
