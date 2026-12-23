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
// - canPublish: dono, UID 1, ou sentado válido e não mutado.
// - Ações: stage-grant (próprio sentado), stage-revoke
//   (próprio/dono/admin da sala/staff 1–3; UID 1 e o DONO da sala
//   nunca são alvo de outro — admin não desce/expulsa/blacklista o
//   dono, B7), remove-participant (expulsar/banir; limpa presença e
//   passe), room-revoke-all (troca de senha derruba não-donos).
//   Remoção depende do plano LiveKit — confirmar com o Gabriel;
//   erro é devolvido, nunca escondido.

interface TokenBody {
  roomCode?: unknown;
  uid?: unknown;
  targetUid?: unknown;
  accessToken?: unknown;
  action?: unknown;
  blacklist?: unknown;
}

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/; // numérico novo ou código antigo na transição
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
}

function fail(res: VercelResponse, status: number, code: string, reason: string) {
  res.status(status).json({ ok: false, code, reason, terminal: true });
}

async function isRoomAdmin(
  admin: SupabaseClient, room: RoomRow, uid: number,
): Promise<boolean> {
  if (uid === 1 || uid === room.owner_uid) return true;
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
  const seated = seat !== null && seat >= 0 &&
    seat < (room.seat_count ?? 15) &&
    (fresh || lastSeen === undefined || uid === room.owner_uid || uid === 1);

  if (uid !== 1 && uid !== room.owner_uid) {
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
  let muted = false;
  if (uid !== 1) {
    const { data: mute } = await admin.from('room_mutes')
      .select('muted_until').eq('room_id', room.id).eq('uid', uid)
      .maybeSingle();
    if (mute) {
      const until = (mute as { muted_until?: unknown }).muted_until;
      muted = until === null ||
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
  if (!['', 'stage-grant', 'stage-revoke', 'remove-participant', 'room-revoke-all'].includes(action)) {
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
  if (actor.uid !== 1 && room.banned_until &&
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
  const staff13 = actor.uid >= 1 && actor.uid <= 3 && !actor.panel_revoked_at;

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
    // Dono da sala: admin/staff 2–3 não descem, expulsam nem
    // blacklistam o dono (B7) — só ele mesmo ou o UID 1.
    if (targetUid === room.owner_uid && actor.uid !== targetUid &&
        actor.uid !== 1) {
      fail(res, 403, 'owner_immune', 'O dono não pode ser descido nem expulso da própria sala.');
      return;
    }
    const self = targetUid === actor.uid;
    if (!self && !(await isRoomAdmin(admin, room, actor.uid)) && !staff13) {
      fail(res, 403, 'not_room_admin', 'Só dono/admin da sala faz isso.');
      return;
    }
    if (action === 'stage-revoke') {
      const keepPublish = targetUid === room.owner_uid;
      try {
        await svc.updateParticipant(lkRoom, `fallou-${targetUid}`, {
          permission: {
            canPublish: keepPublish, canSubscribe: true,
            canPublishData: true,
            canPublishSources: keepPublish ? [TrackSource.MICROPHONE] : [],
          },
        });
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
    if (body.blacklist === true && !self) {
      await admin.from('room_blacklist').upsert(
        { room_id: room.id, uid: targetUid, banned_by: actor.uid },
        { onConflict: 'room_id,uid' },
      );
    }
    try {
      await svc.removeParticipant(lkRoom, `fallou-${targetUid}`);
      res.status(200).json({ ok: true, removed: true });
    } catch {
      res.status(502).json({
        ok: false, code: 'remove_failed',
        reason: 'Presença limpa, mas não consegui derrubar a voz do participante.',
      });
    }
    return;
  }

  if (action === 'room-revoke-all') {
    if (actor.uid !== room.owner_uid && !staff13) {
      fail(res, 403, 'not_room_owner', 'Só o dono ou staff 1–3 faz isso.');
      return;
    }
    let removed = 0;
    let failed = 0;
    try {
      const participants = await svc.listParticipants(lkRoom);
      for (const p of participants) {
        if (p.identity === `fallou-${room.owner_uid}` ||
            p.identity === 'fallou-1') continue;
        try {
          await svc.removeParticipant(lkRoom, p.identity);
          removed += 1;
        } catch { failed += 1; }
      }
    } catch {
      res.status(502).json({ ok: false, code: 'revoke_failed', reason: 'Não consegui listar/derrubar participantes.' });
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
