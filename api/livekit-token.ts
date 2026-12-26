import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clientIp,
  rateLimited,
  requireActor,
  safeImageUrl,
  type ActorProfile,
} from './_server.js';

// Token de voz do LiveKit (Lote 6 — V05/V09/V27).
// - accessToken obrigatório para TODO UID; ator sai da sessão/perfil
//   vinculado; UID declarado, se vier, precisa bater. Nome/foto/cor/
//   moldura vêm do perfil no servidor, nunca do corpo.
// - Sala desconhecida, cadastro incompleto, ban, bloqueio, lista
//   negra e senha sem passe recusam com código terminal
//   (terminal:true) — cliente NÃO cai para PeerJS nesses casos.
// - Sem chave de servidor ou sem chaves LiveKit: falha fechado.
//   Confirmar PRESENÇA (nunca valores) das variáveis na Vercel com
//   o Gabriel antes de aplicar.
// - Token curto (10 min); renovação reconfere tudo.
// - canPublish: dono, UID 1, dono oficial UID 1–3 sentado, ou
//   sentado válido e não mutado.
// - Ações: stage-grant (próprio sentado), stage-revoke
//   (próprio/dono/admin da sala/staff 1–3; UID 1 e o DONO da sala
//   nunca são alvo de outro — admin não desce/expulsa/blacklista o
//   dono, B7), remove-participant (expulsar/banir; limpa presença e
//   passe), room-revoke-all (só dono; derruba não-donos),
//   official-close-evict (contrato do fechamento oficial, abaixo).
//   Remoção depende do plano LiveKit — confirmar com o Gabriel;
//   erro é devolvido, nunca escondido.
//
// Salas oficiais (101): oficial SÓ com prova completa do servidor —
// is_official=true + owner_uid=0 + official_kind casado com o código
// (welcome=101, games=102, support=103). owner_uid=0 sozinho NÃO faz
// oficial nem dá poder a ninguém. Donos UID 1–3 (cadeira 0, moderar,
// abrir/fechar, configurar); UID 1 intocável; UID 2/3 não agem um no
// outro; staff UID 4–50 modera não-donos, sem configurar nem virar
// dono. Admin nomeado NÃO existe em oficial em nenhuma camada.
// Hierarquia única API x SQL: UID 4–10 só alvo >=11; UID 11–50 e
// nomeado só alvo >50. Dono oficial imune a mute/blacklist
// inclusive contra UID 1 (só descer/expulsar/remover pelo UID 1).
// Revogado perde poder operacional: dono UID 2/3 revogado não
// entra em fechada, não senta/publica como dono (cadeira 0) nem
// modera; staff/nomeado revogado não modera (UID 1 nunca perde
// por revogação). E-mail confirmado p/ UID ≤50 já é exigido pelo
// requireActor (sem confirmação só entra comum novo UID >50).
// Fechada some p/ não-donos e dono revogado (sem token).
//
// CONTRATO fechar oficial (cliente chama NESTA ordem):
// 1) RPC official_room_command('/f...') fecha no banco (evicta
//    room_members não-donos) e devolve is_open=false/code;
// 2) POST /api/livekit-token { roomCode: code,
//    action: 'official-close-evict', accessToken } — só dono UID 1–3
//    sem revogação, só com a sala JÁ fechada no banco (aberta = 409
//    official_still_open, ninguém é derrubado). Derruba do LiveKit
//    todos menos fallou-1/2/3 e limpa presença/passes não-donos.
//    Resposta { ok, removed, failed, preserved:[1,2,3] };
//    ok=false com failed>0 = repetir a chamada (idempotente).

interface TokenBody {
  roomCode?: unknown;
  uid?: unknown;
  targetUid?: unknown;
  accessToken?: unknown;
  action?: unknown;
  blacklist?: unknown;
}

const ROOM_CODE_RE = /^(101|102|103|[A-Z0-9]{6})$/; // oficiais 101-103 ou código comum
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const FRAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

interface RoomRow {
  id: string;
  owner_uid: number;
  is_public: boolean;
  has_password: boolean;
  seat_count: number | null;
  stage_invite_only: boolean | null;
  banned_until?: string | null;
  code?: string;
  is_official?: boolean | null;
  official_kind?: string | null;
  official_is_open?: boolean | null;
}

const OFFICIAL_KIND_BY_CODE: Record<string, string> = {
  '101': 'welcome', '102': 'games', '103': 'support',
};

/** Oficial só com prova completa; owner_uid=0 sozinho não basta. */
function isOfficialRoom(room: RoomRow): boolean {
  return room.is_official === true && room.owner_uid === 0 &&
    typeof room.code === 'string' &&
    OFFICIAL_KIND_BY_CODE[room.code] === room.official_kind;
}

function isOfficialOwner(room: RoomRow, uid: number): boolean {
  return isOfficialRoom(room) && uid >= 1 && uid <= 3;
}

/** Dono com poder operacional: UID 1 sempre; UID 2/3 só sem
 *  painel revogado. Imunidade de alvo continua p/ dono revogado;
 *  entrada em fechada/cadeira 0/publicar como dono, não. */
function canOperateOfficialOwner(room: RoomRow, actor: ActorProfile): boolean {
  return isOfficialOwner(room, actor.uid) &&
    (actor.uid === 1 || !actor.panel_revoked_at);
}

/** Poder de moderar oficial: dono 1–3 ou staff 4–50, sem revogação
 *  (UID 1 intocável: revogação nunca tira o poder dele). */
function canModerateOfficial(room: RoomRow, actor: ActorProfile): boolean {
  if (!isOfficialRoom(room)) return false;
  if (actor.uid === 1) return true;
  return actor.uid >= 2 && actor.uid <= 50 && !actor.panel_revoked_at;
}

function fail(res: VercelResponse, status: number, code: string, reason: string) {
  res.status(status).json({ ok: false, code, reason, terminal: true });
}

/** Auditoria oficial (101): ação de voz em sala oficial grava no
 *  mesmo log append-only das RPCs. Pré-101 a tabela não existe e
 *  o insert falha em silêncio — a ação em si já foi validada. */
async function auditOfficial(
  admin: SupabaseClient, room: RoomRow, actorUid: number,
  action: string, targetUid: number | null,
): Promise<void> {
  if (!isOfficialRoom(room)) return;
  try {
    await admin.from('official_room_audit_log').insert({
      actor_uid: actorUid, action, entity: 'official_rooms',
      entity_id: room.official_kind ?? '',
      details: { code: room.code, target_uid: targetUid, via: 'livekit-api' },
    });
  } catch { /* pré-101: sem log, sem travar a moderação */ }
}

/** Estado de moderação oficial gravado pela RPC de donos (101):
 *  mute/ban/cooldown de expulsão valem no token, não só no fio. */
async function officialModerationState(
  admin: SupabaseClient, room: RoomRow, uid: number,
): Promise<{ muted: boolean; blacklisted: boolean; kicked: boolean }> {
  const none = { muted: false, blacklisted: false, kicked: false };
  if (!isOfficialRoom(room) || (uid >= 1 && uid <= 3)) return none;
  const { data: official } = await admin.from('official_rooms')
    .select('id').eq('code', room.code ?? '').maybeSingle();
  if (!official) return none;
  const { data } = await admin.from('official_room_moderation_state')
    .select('muted,blacklisted_until,kicked_until')
    .eq('official_room_id', (official as { id: string }).id)
    .eq('target_uid', uid).maybeSingle();
  if (!data) return none;
  const row = data as { muted?: boolean; blacklisted_until?: string | null; kicked_until?: string | null };
  const future = (v?: string | null) =>
    typeof v === 'string' && Date.parse(v) > Date.now();
  return {
    muted: row.muted === true,
    blacklisted: future(row.blacklisted_until),
    kicked: future(row.kicked_until),
  };
}

async function isRoomAdmin(
  admin: SupabaseClient, room: RoomRow, actor: ActorProfile,
): Promise<boolean> {
  const uid = actor.uid;
  if (uid === 1) return true;
  if (isOfficialRoom(room)) {
    // Oficial: dono 2–3 / staff 4–50 sem revogação moderam
    // não-donos. room_admins e nomeação antiga são ignorados:
    // sala oficial não tem admin nomeado.
    return canModerateOfficial(room, actor);
  }
  if (uid === room.owner_uid) return true;
  const { data } = await admin.from('room_admins').select('uid')
    .eq('room_id', room.id).eq('uid', uid).maybeSingle();
  return Boolean(data);
}

async function checkEntry(
  admin: SupabaseClient, room: RoomRow, roomCode: string,
  actor: ActorProfile,
): Promise<{ error?: [number, string, string]; seated: boolean; muted: boolean }> {
  const uid = actor.uid;
  let { data: member, error: memberError } = await admin.from('room_members')
    .select('seat,last_seen_at').eq('room_id', room.id).eq('uid', uid)
    .maybeSingle();
  if (memberError) {
    // Banco ainda sem last_seen_at (migração 063 pendente): lê só a
    // cadeira — sentado de verdade não fica sem microfone por isso.
    // Sessão, senha, blacklist e mute continuam conferidos abaixo.
    const fallback = await admin.from('room_members')
      .select('seat').eq('room_id', room.id).eq('uid', uid)
      .maybeSingle();
    member = fallback.data as typeof member;
    memberError = fallback.error;
  }
  const seat = typeof (member as { seat?: unknown } | null)?.seat === 'number'
    ? ((member as { seat: number }).seat as number) : null;
  const lastSeen = (member as { last_seen_at?: unknown } | null)?.last_seen_at;
  const fresh = typeof lastSeen === 'string' &&
    Date.now() - Date.parse(lastSeen) < 90_000;
  const operationalOwner = canOperateOfficialOwner(room, actor);
  const seatLimit = isOfficialRoom(room) ? 15 : (room.seat_count ?? 15);
  const seated = seat !== null && seat >= 0 &&
    seat < seatLimit &&
    // Cadeira 0 oficial só publica p/ dono operacional; revogado
    // sentado nela (linha velha) não ganha microfone de dono.
    !(isOfficialRoom(room) && seat === 0 && !operationalOwner) &&
    (fresh || lastSeen === undefined || uid === room.owner_uid || uid === 1
      || operationalOwner);

  const officialMod = await officialModerationState(admin, room, uid);
  if (officialMod.blacklisted || officialMod.kicked) {
    return { error: [403, 'room_blacklisted', 'Você foi removido desta sala.'], seated, muted: false };
  }
  if (uid !== 1 && uid !== room.owner_uid && !operationalOwner) {
    // Lista negra com prazo (063): vencido não barra. Pré-063 a
    // coluna/tabela não existe — relê só o uid e, sem tabela,
    // segue (a lista do fio/local é quem barra no cliente).
    let { data: black, error: blackError } = await admin
      .from('room_blacklist').select('uid,banned_until')
      .eq('room_id', room.id).eq('uid', uid).maybeSingle();
    if (blackError) {
      const fallback = await admin.from('room_blacklist').select('uid')
        .eq('room_id', room.id).eq('uid', uid).maybeSingle();
      black = fallback.data as typeof black;
    }
    const bannedUntil = (black as { banned_until?: unknown } | null)?.banned_until;
    const blacklisted = Boolean(black) &&
      (bannedUntil === null || bannedUntil === undefined ||
        (typeof bannedUntil === 'string' && Date.parse(bannedUntil) > Date.now()));
    if (blacklisted) return { error: [403, 'room_blacklisted', 'Você foi removido desta sala.'], seated, muted: false };
    const { data: blocks } = await admin.from('blocked_users')
      .select('blocker_uid').eq('blocker_uid', room.owner_uid)
      .eq('blocked_uid', uid).limit(1);
    if (Array.isArray(blocks) && blocks.length > 0) {
      return { error: [403, 'blocked_by_owner', 'Você não pode entrar nesta sala.'], seated, muted: false };
    }
    // PIN (ponte 093): passe curto (45 min) amarrado à versão do
    // PIN. Trocar/remover o PIN apaga passes e sobe a versão —
    // passe velho não emite token. Quem está dentro com presença
    // viva renova o passe na renovação do token; saiu e esfriou
    // (presença > 5 min), digita o PIN de novo. Banido/lista
    // negra/bloqueado já barraram acima, antes de qualquer passe.
    const memberFresh = typeof lastSeen === 'string' &&
      Date.now() - Date.parse(lastSeen) < 5 * 60_000;
    let pinGrantOk = false;
    if (room.has_password) {
      let { data: grant, error: grantError } = await admin
        .from('room_password_grants')
        .select('expires_at,pin_version').eq('uid', uid)
        .eq('room_code', roomCode).maybeSingle();
      // Coluna pin_version ausente = servidor pré-093 (057): só aí
      // o passe legado vale pela expiração. Pós-093, passe sem
      // versão foi derrubado na ponte e nunca emite token.
      const legacyNoVersionColumn = Boolean(grantError);
      if (grantError) {
        const fb = await admin.from('room_password_grants')
          .select('expires_at').eq('uid', uid)
          .eq('room_code', roomCode).maybeSingle();
        grant = fb.data as typeof grant;
      }
      const expiresAt = (grant as { expires_at?: unknown } | null)?.expires_at;
      const grantVersion = (grant as { pin_version?: unknown } | null)?.pin_version;
      let versionOk = legacyNoVersionColumn;
      if (typeof grantVersion === 'number') {
        const { data: pinRow } = await admin.from('room_passwords')
          .select('pin_version').eq('room_code', roomCode).maybeSingle();
        versionOk = (pinRow as { pin_version?: unknown } | null)?.pin_version
          === grantVersion;
      }
      const grantAlive = typeof expiresAt === 'string' &&
        Date.parse(expiresAt) > Date.now();
      if (!versionOk || !grant) {
        return { error: [403, 'password_required', 'Sala protegida por PIN.'], seated, muted: false };
      }
      // Renovação só com presença viva E passe vencido há pouco
      // (graça de 15 min): passe velho + presença forjada não
      // ressuscita entrada sem digitar o PIN de novo.
      const grantGrace = typeof expiresAt === 'string' &&
        Date.now() - Date.parse(expiresAt) < 15 * 60_000;
      if (!grantAlive && !(memberFresh && grantGrace)) {
        return { error: [403, 'password_required', 'Sala protegida por PIN.'], seated, muted: false };
      }
      if (!grantAlive && memberFresh && grantGrace) {
        await admin.from('room_password_grants')
          .update({ expires_at: new Date(Date.now() + 45 * 60_000).toISOString() })
          .eq('uid', uid).eq('room_code', roomCode);
      }
      pinGrantOk = true;
    }
    // Presença velha expira sem cron (B7): membro só vale por
    // 5 minutos; convite vale 7 dias — mesma validade do banco
    // (falou_room_invited, 063), sem divergência API x banco.
    // Sala privada com PIN: o passe do PIN é a entrada (toque no
    // "estou em festa" do perfil), convite não é exigido junto.
    // Presença NÃO autoriza sala privada (linha auto-inserível);
    // convite aceito vale sem prazo, pendente por 7 dias.
    if (!room.is_public && !pinGrantOk) {
      const { data: invite } = await admin.from('room_invites').select('id')
        .eq('room_code', roomCode).eq('to_uid', uid)
        .or(`status.eq.accepted,and(status.eq.pending,created_at.gt.${new Date(Date.now() - 7 * 24 * 3600_000).toISOString()})`)
        .limit(1);
      let allowed = Array.isArray(invite) && invite.length > 0;
      // Privada SEM PIN: seguidor do dono entra pelo "estou em
      // festa" (mesma regra do room_entry_info). Com PIN, só o
      // passe: convite NÃO fura PIN e seguidor digita o PIN —
      // o passe já foi exigido acima, antes desta checagem.
      if (!allowed && !room.has_password) {
        const { data: follow } = await admin.from('follows')
          .select('follower_uid').eq('follower_uid', uid)
          .eq('following_uid', room.owner_uid).limit(1);
        allowed = Array.isArray(follow) && follow.length > 0;
      }
      if (!allowed) {
        return { error: [403, 'private_room', 'Sala privada: só com convite, PIN ou seguindo o dono.'], seated, muted: false };
      }
    }
  }
  let muted = officialMod.muted;
  if (uid !== 1 && !operationalOwner) {
    const { data: mute } = await admin.from('room_mutes')
      .select('muted_until').eq('room_id', room.id).eq('uid', uid)
      .maybeSingle();
    if (mute) {
      const until = (mute as { muted_until?: unknown }).muted_until;
      muted = muted || until === null ||
        (typeof until === 'string' && Date.parse(until) > Date.now());
    }
  }
  return { seated, muted };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido' });
    return;
  }
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    fail(res, 503, 'livekit_not_configured', 'Voz não configurada no servidor.');
    return;
  }
  const body = (req.body ?? {}) as TokenBody;
  const roomCode = typeof body.roomCode === 'string'
    ? body.roomCode.trim().toUpperCase() : '';
  const action = typeof body.action === 'string' ? body.action : '';
  if (!ROOM_CODE_RE.test(roomCode)) {
    fail(res, 400, 'room_invalid', 'Código da sala inválido.');
    return;
  }
  if (!['', 'stage-grant', 'stage-revoke', 'remove-participant', 'room-revoke-all', 'official-close-evict'].includes(action)) {
    fail(res, 400, 'action_invalid', 'Ação inválida.');
    return;
  }
  if (rateLimited(`livekit-ip:${clientIp(req)}`, 60, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', reason: 'Muitas tentativas, tente de novo em um minuto.' });
    return;
  }
  const auth = await requireActor(body.accessToken);
  if (!auth.ok) { fail(res, auth.status, auth.code, auth.error); return; }
  const { actor, admin } = auth;
  if (body.uid !== undefined && String(body.uid) !== String(actor.uid)) {
    fail(res, 403, 'uid_mismatch', 'UID declarado não bate com a sessão.');
    return;
  }
  if (rateLimited(`livekit-uid:${actor.uid}`, 30, 60_000)) {
    res.status(429).json({ ok: false, code: 'rate_limited', reason: 'Muitas tentativas, tente de novo em um minuto.' });
    return;
  }
  // Colunas por era do banco: seat_count/stage_invite_only só
  // existem na 063 e banned_until na 074 — a produção pós-ponte
  // 087 NÃO rodou a cadeia 061–079, então o fallback antigo (que
  // mantinha seat_count) errava igual à primeira leitura e TODA
  // sala virava room_not_found, que o cliente mostrava como
  // "sessão expirou" mesmo após relogin (sala Admin/Lago,
  // 2026-12-19). Degraus do mais novo ao pré-063: coluna ausente
  // cai no padrão do código (seat_count ?? 15 em checkEntry;
  // has_password ausente = recurso de senha inexistente no banco,
  // sem grants para conferir). Nenhum degrau afrouxa sessão,
  // vínculo, senha com passe, bloqueio ou UID 1.
  const ROOM_SELECTS = [
    // 101: colunas oficiais primeiro; banco pré-101 erra e cai no
    // degrau seguinte (nenhuma sala é oficial sem as colunas).
    // Schema real: stage_invite_only/banned_until podem não
    // existir mesmo pós-101 — degraus oficiais SEM elas vêm
    // antes de qualquer degrau sem selo, senão a oficial
    // fechada emitia token como sala comum.
    'id,owner_uid,is_public,has_password,seat_count,stage_invite_only,banned_until,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,has_password,seat_count,banned_until,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,has_password,seat_count,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,has_password,banned_until,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,has_password,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,code,is_official,official_kind,official_is_open',
    'id,owner_uid,is_public,has_password,seat_count,stage_invite_only,banned_until,code',
    'id,owner_uid,is_public,has_password,banned_until,code',
    'id,owner_uid,is_public,has_password,code',
    'id,owner_uid,is_public,code',
  ];
  const fetchRoom = async (column: 'code' | 'legacy_code') => {
    let lastError: unknown = null;
    for (const cols of ROOM_SELECTS) {
      const r = await admin.from('rooms').select(cols)
        .eq(column, roomCode).maybeSingle();
      if (!r.error) return { data: r.data as RoomRow | null, error: null };
      lastError = r.error;
    }
    return { data: null, error: lastError };
  };
  let roomLookup = await fetchRoom('code');
  if (!roomLookup.data && !roomLookup.error) {
    // Código antigo (legacy_code, 086): mesma escada de colunas.
    // Sem a coluna, a leitura erra e vale o "não encontrada" da
    // leitura por code, que já respondeu vazia sem erro.
    const legacy = await fetchRoom('legacy_code');
    if (legacy.data) roomLookup = legacy;
  }
  if (roomLookup.error) {
    // Erro de banco NÃO é sala inexistente: 503 terminal com
    // código próprio, sem cair para PeerJS nem culpar a sessão.
    fail(res, 503, 'lookup_failed', 'Não consegui conferir a sala agora.');
    return;
  }
  const roomData = roomLookup.data;
  if (!roomData) {
    fail(res, 404, 'room_not_found', 'Sala não encontrada.');
    return;
  }
  const room = roomData as RoomRow;
  const canonicalCode = room.code ?? roomCode;
  // Oficial fechada: sem token/ação p/ não-donos e dono revogado;
  // dono operacional inspeciona e chama official-close-evict.
  if (isOfficialRoom(room) && room.official_is_open !== true
      && !canOperateOfficialOwner(room, actor)) {
    fail(res, 403, 'official_closed', 'Esta sala oficial está fechada agora.');
    return;
  }
  if (actor.uid !== 1 && !canOperateOfficialOwner(room, actor) && room.banned_until &&
      (room.banned_until === 'infinity' || Date.parse(room.banned_until) > Date.now())) {
    fail(res, 403, 'room_banned', 'Esta sala está suspensa pela moderação.');
    return;
  }
  const entry = await checkEntry(admin, room, canonicalCode, actor);
  if (entry.error) {
    fail(res, entry.error[0], entry.error[1], entry.error[2]);
    return;
  }
  const svc = new RoomServiceClient(
    url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'),
    apiKey, apiSecret,
  );
  const lkRoom = `fallou-${canonicalCode}`;
  // Staff 1–3 verificado e sem revogação (UID 1 nunca perde).
  const staff13 = actor.uid === 1 ||
    (actor.uid >= 2 && actor.uid <= 3 && !actor.panel_revoked_at);

  if (action === 'stage-grant') {
    const publish = actor.uid === 1 || actor.uid === room.owner_uid ||
      (entry.seated && !entry.muted);
    if (!publish) {
      fail(res, 403, 'no_seat', 'Sem cadeira válida nesta sala.');
      return;
    }
    try {
      await svc.updateParticipant(lkRoom, `fallou-${actor.uid}`, {
        permission: {
          canPublish: true, canSubscribe: true, canPublishData: true,
          canPublishSources: [TrackSource.MICROPHONE],
        },
      });
      res.status(200).json({ ok: true, canPublish: true });
    } catch {
      res.status(502).json({ ok: false, code: 'stage_update_failed', reason: 'Não consegui liberar o palco agora.' });
    }
    return;
  }

  if (action === 'stage-revoke' || action === 'remove-participant') {
    const targetUid = Number(body.targetUid ?? actor.uid);
    if (!Number.isInteger(targetUid) || targetUid <= 0) {
      fail(res, 400, 'target_invalid', 'Alvo inválido.');
      return;
    }
    if (targetUid === 1 && actor.uid !== 1) {
      fail(res, 403, 'uid1_immune', 'O UID 1 nunca é descido nem expulso.');
      return;
    }
    const self = targetUid === actor.uid;
    if (isOfficialRoom(room) && !self && targetUid >= 1 && targetUid <= 3
        && actor.uid !== 1) {
      // Oficial: UID 1 intocável (acima), UID 2↔3 bloqueado,
      // staff/comum nunca modera dono. Só UID 1 age em UID 2/3.
      await auditOfficial(admin, room, actor.uid,
        `official_owner_${action}_rejected`, targetUid);
      fail(res, 403, 'official_owner_immune', 'Dono da sala oficial não é descido nem expulso por outro dono/staff.');
      return;
    }
    if (isOfficialRoom(room) && !self &&
        ((targetUid >= 4 && targetUid <= 10 &&
          actor.uid >= 4 && actor.uid <= 50) ||
         (targetUid >= 11 && targetUid <= 50 &&
          (actor.uid >= 11 && actor.uid <= 50 || actor.uid > 50)) ||
         (targetUid >= 4 && targetUid <= 50 && actor.uid > 50))) {
      // Hierarquia única: 4–10 só alvo >=11; 11–50/nomeado só >50.
      await auditOfficial(admin, room, actor.uid,
        `official_owner_${action}_rejected`, targetUid);
      fail(res, 403, 'staff_hierarchy', 'Hierarquia da equipe: você não modera este administrador.');
      return;
    }
    // Dono da sala comum: admin/staff 2–3 não descem, expulsam nem
    // blacklistam o dono (B7) — só ele mesmo ou o UID 1.
    if (!isOfficialRoom(room) && targetUid === room.owner_uid && !self &&
        actor.uid !== 1) {
      fail(res, 403, 'owner_immune', 'O dono não pode ser descido nem expulso da própria sala.');
      return;
    }
    if (!self && !(await isRoomAdmin(admin, room, actor)) &&
        !(staff13 && !isOfficialRoom(room))) {
      // Em oficial, staff13 revogado/comum nomeado não entra por
      // esta porta: só canModerateOfficial (isRoomAdmin acima).
      fail(res, 403, 'not_room_admin', 'Só dono/admin da sala faz isso.');
      return;
    }
    if (action === 'stage-revoke') {
      // Só o próprio dono descendo mantém publicação; moderação de
      // outro (ex.: UID 1 em UID 2/3) revoga de verdade.
      const keepPublish = self &&
        (targetUid === room.owner_uid ||
         canOperateOfficialOwner(room, actor));
      try {
        await svc.updateParticipant(lkRoom, `fallou-${targetUid}`, {
          permission: {
            canPublish: keepPublish, canSubscribe: true,
            canPublishData: true,
            canPublishSources: keepPublish ? [TrackSource.MICROPHONE] : [],
          },
        });
        await auditOfficial(admin, room, actor.uid,
          'official_owner_stage_remove', targetUid);
        res.status(200).json({ ok: true, canPublish: keepPublish });
      } catch {
        res.status(502).json({ ok: false, code: 'stage_update_failed', reason: 'Não consegui ajustar o palco agora.' });
      }
      return;
    }
    await admin.from('room_members').delete()
      .eq('room_id', room.id).eq('uid', targetUid);
    await admin.from('room_password_grants').delete()
      .eq('room_code', roomCode).eq('uid', targetUid);
    // Dono oficial imune a blacklist inclusive contra UID 1:
    // expulsa/desce, mas nenhuma linha de blacklist nasce.
    const blacklisted = body.blacklist === true && !self &&
      !(isOfficialRoom(room) && targetUid >= 1 && targetUid <= 3);
    if (blacklisted) {
      await admin.from('room_blacklist').upsert(
        { room_id: room.id, uid: targetUid, banned_by: actor.uid },
        { onConflict: 'room_id,uid' },
      );
    }
    try {
      await svc.removeParticipant(lkRoom, `fallou-${targetUid}`);
      await auditOfficial(admin, room, actor.uid,
        blacklisted ? 'official_owner_blacklist' : 'official_owner_kick',
        targetUid);
      res.status(200).json({ ok: true, removed: true });
    } catch {
      res.status(502).json({
        ok: false, code: 'remove_failed',
        reason: 'Presença limpa, mas não consegui derrubar a voz do participante.',
      });
    }
    return;
  }

  if (action === 'room-revoke-all' || action === 'official-close-evict') {
    const official = isOfficialRoom(room);
    if (action === 'official-close-evict' && !official) {
      fail(res, 400, 'not_official_room', 'Esta sala não é oficial.');
      return;
    }
    // Só dono: oficial = UID 1–3 sem revogação; comum = dono ou
    // UID 1. Staff 2–50 não derruba sala alheia/oficial.
    const isOwner = official
      ? canOperateOfficialOwner(room, actor)
      : actor.uid === room.owner_uid || actor.uid === 1;
    if (!isOwner) {
      fail(res, 403, 'not_room_owner', 'Só o dono faz isso.');
      return;
    }
    if (action === 'official-close-evict' && room.official_is_open === true) {
      // Fechar é primeiro no banco (comando oficial); evict com a
      // sala aberta derrubaria usuário legítimo — não faz.
      fail(res, 409, 'official_still_open', 'Feche a sala pelo comando oficial antes de derrubar a voz.');
      return;
    }
    let removed = 0;
    let failed = 0;
    try {
      const participants = await svc.listParticipants(lkRoom);
      for (const p of participants) {
        if (p.identity === `fallou-${room.owner_uid}` ||
            p.identity === 'fallou-1' ||
            (official &&
              ['fallou-2', 'fallou-3'].includes(p.identity))) continue;
        try {
          await svc.removeParticipant(lkRoom, p.identity);
          removed += 1;
        } catch { failed += 1; }
      }
    } catch {
      res.status(502).json({ ok: false, code: 'revoke_failed', reason: 'Não consegui listar/derrubar participantes.' });
      return;
    }
    if (action === 'official-close-evict') {
      // Presença/passe de não-dono também saem (comando já evictou
      // room_members; aqui é idempotente p/ quem entrou no meio).
      await admin.from('room_members').delete()
        .eq('room_id', room.id).not('uid', 'in', '(1,2,3)');
      await admin.from('room_password_grants').delete()
        .eq('room_code', canonicalCode);
      await auditOfficial(admin, room, actor.uid,
        'official_owner_close_evict', null);
      res.status(200).json({
        ok: failed === 0, removed, failed, preserved: [1, 2, 3],
      });
      return;
    }
    res.status(200).json({ ok: failed === 0, removed, failed });
    return;
  }


  const publish = actor.uid === 1 || actor.uid === room.owner_uid ||
    (entry.seated && !entry.muted);
  const frame = actor.equipped_frame && FRAME_RE.test(actor.equipped_frame) &&
    !(actor.equipped_frame === 'frame-oficial' && actor.uid !== 1)
    ? actor.equipped_frame : null;
  try {
    const at = new AccessToken(apiKey, apiSecret, {
      identity: `fallou-${actor.uid}`,
      name: (actor.display_name ?? 'Usuário').slice(0, 20),
      ttl: '10m',
      metadata: JSON.stringify({
        uid: String(actor.uid),
        avatarUrl: safeImageUrl(actor.avatar_url),
        color: actor.avatar_color && COLOR_RE.test(actor.avatar_color)
          ? actor.avatar_color : null,
        frame,
      }),
    });
    at.addGrant({
      roomJoin: true,
      room: lkRoom,
      canPublish: publish,
      ...(publish ? { canPublishSources: [TrackSource.MICROPHONE] } : {}),
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();
    res.status(200).json({
      ok: true, token, url, room: lkRoom, expiresIn: 600,
      canPublish: publish,
    });
  } catch {
    res.status(502).json({ ok: false, code: 'token_failed', reason: 'Não consegui gerar o token de voz.' });
  }
}
