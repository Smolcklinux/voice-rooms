import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Função serverless da Fase 0 (SDK de voz próprio): emite um token JWT do
// LiveKit para o usuário entrar numa sala de voz.
//
// Variáveis de ambiente na Vercel (nunca no repo, nunca no app):
// - LIVEKIT_URL        (wss://<projeto>.livekit.cloud — endereço do servidor)
// - LIVEKIT_API_KEY    (chave pública da API — só no painel da Vercel)
// - LIVEKIT_API_SECRET (segredo — SÓ no painel da Vercel e nesta função;
//   nunca vai para o código do app, para o bundle, para relatórios ou chat)
// - SUPABASE_SERVICE_ROLE_KEY (opcional, recomendado — migração 048: com a
//   leitura pública de profiles.email/blocked_users fechada, só o servidor
//   com service_role confere e-mail do admin e bloqueio dono↔usuário.
//   Sem ela, UID 1–50 é recusado aqui (cai para o PeerJS) e o bloqueio não
//   é conferido; usuário comum continua entrando.)
//
// O token vale 1h, para 1 sala (`fallou-<código>`) e 1 identidade
// (`fallou-<uid>`). O app nunca gera token no navegador.
//
// Validação (best-effort, mesmo espírito do resto do app):
// - Código da sala e UID numérico no formato certo.
// - Se o app mandar o accessToken do Supabase (login Google), o token é
//   verificado e o e-mail dele precisa bater com o perfil desse UID.
// - UIDs de administrador (1–50) EXIGEM accessToken válido com o e-mail
//   do perfil: sem ele, qualquer um com a URL do endpoint entrava numa
//   sala se passando por Staff. Quem é admin e entra com e-mail local
//   (sem sessão do Supabase) cai para o PeerJS, como já acontece quando
//   o token falha — a sala continua funcionando.
// - Sala conhecida no Supabase: confere bloqueio dono↔usuário
//   (blocked_users) e recusa com 403. A lista negra DA SALA (expulsão)
//   vive só no aparelho/P2P, não existe tabela — o servidor não tem como
//   conferi-la (limite documentado na migração 048).
// - Salas só locais (sem registro no Supabase) também recebem token —
//   igual ao resto do app, que funciona sem Supabase.
//
// canPublish (quem pode publicar o microfone):
// - Sala conhecida: o token nasce OUVINTE (canPublish=false,
//   canSubscribe/canPublishData=true — chat/presentes da plateia seguem).
//   Só nasce publicando quem é dono da sala, UID 1–50 ou já está sentado
//   numa cadeira (room_members.seat). Ao subir na cadeira, o cliente chama
//   esta mesma função com action:'stage-grant'; o servidor confere a
//   cadeira no banco e libera a publicação do participante já conectado
//   (RoomServiceClient.updateParticipant). Ao descer, action:'stage-revoke'
//   tira a publicação de quem não é dono/admin. Fonte limitada ao
//   microfone (sem câmera do usuário — decisão do Gabriel: Cinema é só
//   YouTube — e sem compartilhamento de tela).
// - Sala desconhecida/sem Supabase (sala só local): token nasce publicando,
//   como antes — sem banco não há cadeira para conferir, e recusar
//   quebraria a voz local. O PeerJS continua sendo o caminho dessas salas
//   quando o LiveKit falha.
// - Limite honesto: cadeira trancada/só-convidados/mutados são estado
//   P2P/local, não estão no banco; quem gravar a própria cadeira em
//   room_members (escrita ainda transitória para não vinculados) consegue
//   o grant — é o mesmo poder de subir direto numa sala aberta. A Fase 2
//   (todos vinculados + estado da sala no banco) fecha isso.
// - Limite de uso: 20 tokens/min por IP, 10/min por UID, 30 ações de
//   palco/min por IP (memória da instância; best-effort contra esgotar a
//   cota gratuita do LiveKit).
// Sem as chaves do LiveKit, responde 200 com ok:false — o app cai para o
// PeerJS sozinho e nunca quebra por isso.

interface TokenBody {
  roomCode?: unknown;
  uid?: unknown;
  name?: unknown;
  avatarUrl?: unknown;
  color?: unknown;
  /** Moldura de avatar vestida (loja, migração 015). */
  frame?: unknown;
  accessToken?: unknown;
  /** 'stage-grant' | 'stage-revoke' — sem action, emite token. */
  action?: unknown;
}

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;
const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{7})$/;
const COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const FRAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** UIDs 1–50 são reservados para administradores (Gabriel = 1). */
const ADMIN_UID_MAX = 50;

/** Limite de uso por chave (memória da instância serverless, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateLimitHits = new Map<string, number[]>();

function rateLimited(key: string, max: number): boolean {
  const now = Date.now();
  // Poda do mapa: sem isso, chaves variadas faziam a memória da instância
  // crescer sem limite (DoS lento na função serverless).
  if (rateLimitHits.size > 5000) {
    for (const [k, times] of rateLimitHits) {
      if (times.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) rateLimitHits.delete(k);
    }
    while (rateLimitHits.size > 5000) {
      const oldest = rateLimitHits.keys().next().value as string | undefined;
      if (!oldest) break;
      rateLimitHits.delete(oldest);
    }
  }
  const hits = (rateLimitHits.get(key) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= max) {
    rateLimitHits.set(key, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(key, hits);
  return false;
}

function clientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : (forwarded ?? '').split(',')[0];
  return (first ?? '').trim() || req.socket?.remoteAddress || 'unknown';
}

/** Foto só de hosts esperados (Cloudinary do app / foto do Google). */
function safeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return undefined;
    const host = u.hostname.toLowerCase();
    if (host === 'res.cloudinary.com' || host.endsWith('.googleusercontent.com')) return u.toString();
    return undefined;
  } catch {
    return undefined;
  }
}

function livekitRoomName(roomCode: string): string {
  return `fallou-${roomCode}`;
}

/**
 * Cliente Supabase do servidor: service_role quando configurada (lê o que a
 * migração 048 fechou para a anon key), senão a anon key (comportamento
 * antigo, degradado depois da 048 — ver cabeçalho).
 */
function serverSupabase(): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

interface IdentityCheck {
  ok: boolean;
  status?: number;
  reason?: string;
}

/**
 * Quem é você? Mesmas regras de antes, compartilhadas entre emitir token e
 * liberar/tirar publicação de palco:
 * - UID 1–50 exige sessão verificada com o e-mail do perfil.
 * - Perfil vinculado (auth_id) só com a sessão do dono.
 * - Conta suspensa não entra (UID 1 imune).
 * Falha de rede: admin recusa (fail-closed); comum segue (sala local).
 */
async function verifyIdentity(
  sb: SupabaseClient,
  uidNum: number,
  accessToken: string | undefined,
): Promise<IdentityCheck> {
  const isAdminUid = uidNum >= 1 && uidNum <= ADMIN_UID_MAX;
  if (isAdminUid && !accessToken) {
    return { ok: false, status: 401, reason: 'UID de administrador exige sessão do Google' };
  }

  // Ban/vínculo primeiro (colunas que continuam legíveis sem service_role);
  // e-mail em consulta separada best-effort (fechado pela 048 para anon).
  const { data: profile, error: profileError } = await sb
    .from('profiles')
    .select('banned_at,banned_until,auth_id')
    .eq('uid', uidNum)
    .maybeSingle();
  if (profileError && isAdminUid) {
    return { ok: false, status: 401, reason: 'não consegui verificar a sessão' };
  }
  const row = profile as {
    banned_at?: unknown;
    banned_until?: unknown;
    auth_id?: unknown;
  } | null;

  if (accessToken) {
    let tokenEmail = '';
    try {
      const { data: userData, error: userError } = await sb.auth.getUser(accessToken);
      if (userError || !userData?.user?.email) {
        return { ok: false, status: 401, reason: 'sessão inválida' };
      }
      tokenEmail = userData.user.email.trim().toLowerCase();
    } catch {
      if (isAdminUid) {
        return { ok: false, status: 401, reason: 'não consegui verificar a sessão' };
      }
    }
    if (tokenEmail) {
      const { data: emailRow } = await sb
        .from('profiles')
        .select('email')
        .eq('uid', uidNum)
        .maybeSingle();
      const profileEmail =
        typeof (emailRow as { email?: unknown } | null)?.email === 'string'
          ? String((emailRow as { email: string }).email).trim().toLowerCase()
          : '';
      // Admin: perfil precisa existir, ter e-mail e bater com a sessão.
      // Sem service_role depois da 048 o e-mail não vem: recusa (PeerJS).
      if (isAdminUid && (!row || !profileEmail || profileEmail !== tokenEmail)) {
        return { ok: false, status: 401, reason: 'sessão não corresponde a este usuário' };
      }
      if (profileEmail && profileEmail !== tokenEmail) {
        return { ok: false, status: 401, reason: 'sessão não corresponde a este usuário' };
      }
    }
  } else if (row?.auth_id) {
    // Perfil já vinculado: token só com a sessão do dono — sem isso,
    // qualquer um entrava na voz como esse UID (nome/foto).
    return { ok: false, status: 401, reason: 'sessão não corresponde a este usuário' };
  }

  const banActive =
    typeof row?.banned_at === 'string' &&
    row.banned_at.length > 0 &&
    (typeof row.banned_until !== 'string' ||
      !row.banned_until ||
      Date.parse(row.banned_until) > Date.now());
  if (banActive && uidNum !== 1) {
    return { ok: false, status: 403, reason: 'conta suspensa' };
  }
  return { ok: true };
}

interface RoomState {
  /** Sala existe no Supabase (consulta respondeu). */
  known: boolean;
  ownerUid: number | null;
  /** Já sentado numa cadeira (room_members.seat). */
  seated: boolean;
  /** Dono bloqueou o usuário ou vice-versa. */
  blocked: boolean;
  /** Sala com senha de 4 dígitos sem passe válido para este usuário. */
  passwordLocked: boolean;
}

async function roomState(
  sb: SupabaseClient,
  roomCode: string,
  uidNum: number,
): Promise<RoomState> {
  // has_password só existe depois da migração 057: sem a coluna, a
  // consulta antiga continua valendo (sala sem senha no servidor).
  let roomQuery = await sb
    .from('rooms')
    .select('id,owner_uid,has_password')
    .eq('code', roomCode)
    .maybeSingle();
  if (roomQuery.error) {
    roomQuery = await sb
      .from('rooms')
      .select('id,owner_uid')
      .eq('code', roomCode)
      .maybeSingle();
  }
  const room = roomQuery.data;
  if (roomQuery.error || !room) {
    return { known: false, ownerUid: null, seated: false, blocked: false, passwordLocked: false };
  }
  const hasPassword =
    (room as { has_password?: unknown }).has_password === true;
  const roomId = (room as { id?: unknown }).id;
  const ownerUid =
    typeof (room as { owner_uid?: unknown }).owner_uid === 'number'
      ? ((room as { owner_uid: number }).owner_uid as number)
      : null;

  let seated = false;
  if (typeof roomId === 'string') {
    const { data: member } = await sb
      .from('room_members')
      .select('seat')
      .eq('room_id', roomId)
      .eq('uid', uidNum)
      .maybeSingle();
    const seat = (member as { seat?: unknown } | null)?.seat;
    seated = typeof seat === 'number' && seat >= 0 && seat <= 14;
  }

  // Imunidade do UID 1: bloqueio nunca barra o dono do app de entrar.
  let blocked = false;
  if (ownerUid !== null && uidNum !== 1 && ownerUid !== uidNum) {
    const { data: blocks } = await sb
      .from('blocked_users')
      .select('blocker_uid,blocked_uid')
      .or(
        `and(blocker_uid.eq.${ownerUid},blocked_uid.eq.${uidNum}),and(blocker_uid.eq.${uidNum},blocked_uid.eq.${ownerUid})`,
      )
      .limit(1);
    blocked = Array.isArray(blocks) && blocks.length > 0;
  }
  // Senha da sala (057): token de voz só com passe válido gravado
  // pela conferência da senha. Dono e UID 1 entram direto.
  let passwordLocked = false;
  if (hasPassword && uidNum !== 1 && ownerUid !== uidNum) {
    const { data: grant } = await sb
      .from('room_password_grants')
      .select('expires_at')
      .eq('uid', uidNum)
      .eq('room_code', roomCode)
      .maybeSingle();
    const expiresAt = (grant as { expires_at?: unknown } | null)?.expires_at;
    passwordLocked =
      typeof expiresAt !== 'string' || Date.parse(expiresAt) <= Date.now();
  }
  return { known: true, ownerUid, seated, blocked, passwordLocked };
}

function canPublishNow(uidNum: number, room: RoomState): boolean {
  if (!room.known) return true; // sala só local: sem banco para conferir
  return uidNum <= ADMIN_UID_MAX || room.ownerUid === uidNum || room.seated;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Sem CORS aberto: o app chama same-origin (auditoria 2026-12-13).
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido' });
    return;
  }

  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    res.status(200).json({ ok: false, reason: 'livekit não configurado no servidor' });
    return;
  }

  const body = (req.body ?? {}) as TokenBody;
  const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
  const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
  const action = typeof body.action === 'string' ? body.action : '';
  // Nome sem caracteres de controle; cor só em hexadecimal; moldura só
  // com os caracteres do catálogo (nada disso vai para o banco, mas evita
  // metadados forjados estranhos viajando para os outros participantes).
  const name = typeof body.name === 'string'
    ? body.name.replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '').trim().slice(0, 20)
    : 'Usuário';
  const avatarUrl = safeAvatarUrl(body.avatarUrl);
  const colorRaw = typeof body.color === 'string' ? body.color.trim() : '';
  const color = COLOR_RE.test(colorRaw) ? colorRaw : undefined;
  const frameRaw = typeof body.frame === 'string' ? body.frame.trim() : '';
  // Moldura Fallou Oficial é exclusiva do UID 1 — ninguém entra na voz
  // vestindo a identidade visual do dono.
  const frame =
    FRAME_RE.test(frameRaw) && !(frameRaw === 'frame-oficial' && uid !== '1')
      ? frameRaw
      : undefined;
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken : undefined;

  if (!ROOM_CODE_RE.test(roomCode) || !UID_RE.test(uid)) {
    res.status(400).json({ ok: false, reason: 'código da sala ou UID inválido' });
    return;
  }
  if (action !== '' && action !== 'stage-grant' && action !== 'stage-revoke') {
    res.status(400).json({ ok: false, reason: 'ação inválida' });
    return;
  }

  const ip = clientIp(req);
  const limited =
    action === ''
      ? rateLimited(`token-ip:${ip}`, 20) || rateLimited(`token-uid:${uid}`, 10)
      : rateLimited(`stage-ip:${ip}`, 30) || rateLimited(`stage-uid:${uid}`, 20);
  if (limited) {
    res.status(429).json({ ok: false, reason: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }

  const uidNum = Number(uid);
  const isAdminUid = uidNum >= 1 && uidNum <= ADMIN_UID_MAX;

  // Verificações no Supabase (só quando configurado; falha de rede não
  // bloqueia salas locais, mas um accessToken inválido sempre recusa).
  const sb = serverSupabase();
  if (isAdminUid && !sb) {
    // Fail closed: sem Supabase no servidor não dá para verificar a
    // sessão do admin — antes o token saía mesmo assim.
    res.status(401).json({ ok: false, reason: 'não consegui verificar a sessão' });
    return;
  }

  let room: RoomState = { known: false, ownerUid: null, seated: false, blocked: false, passwordLocked: false };
  if (sb) {
    try {
      const identity = await verifyIdentity(sb, uidNum, accessToken);
      if (!identity.ok) {
        res.status(identity.status ?? 401).json({ ok: false, reason: identity.reason });
        return;
      }
      room = await roomState(sb, roomCode, uidNum);
      if (room.blocked) {
        res.status(403).json({ ok: false, reason: 'usuário bloqueado nesta sala' });
        return;
      }
      if (room.passwordLocked) {
        res.status(403).json({ ok: false, reason: 'sala protegida por senha' });
        return;
      }
    } catch {
      if (isAdminUid) {
        res.status(401).json({ ok: false, reason: 'não consegui verificar a sessão' });
        return;
      }
      // Supabase fora do ar: usuário comum segue sem as checagens
      // (salas locais continuam funcionando).
      room = { known: false, ownerUid: null, seated: false, blocked: false, passwordLocked: false };
    }
  }

  // Subir/descer do palco: ajusta a permissão do participante já conectado.
  if (action === 'stage-grant' || action === 'stage-revoke') {
    const grant = action === 'stage-grant';
    if (grant && !canPublishNow(uidNum, room)) {
      // Cadeira ainda não gravada/visível: o cliente tenta de novo.
      res.status(403).json({ ok: false, reason: 'sem cadeira nesta sala' });
      return;
    }
    // Dono/admin não perde a publicação ao descer da cadeira.
    const publish = grant || uidNum <= ADMIN_UID_MAX || room.ownerUid === uidNum;
    try {
      const svc = new RoomServiceClient(
        url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'),
        apiKey,
        apiSecret,
      );
      await svc.updateParticipant(livekitRoomName(roomCode), `fallou-${uid}`, {
        permission: {
          canPublish: publish,
          canSubscribe: true,
          canPublishData: true,
          canPublishSources: publish
            ? [TrackSource.MICROPHONE]
            : [],
        },
      });
      res.status(200).json({ ok: true, canPublish: publish });
    } catch {
      // Participante ainda não conectado/sala inexistente no LiveKit:
      // o cliente tenta publicar mesmo assim (token antigo pode liberar).
      res.status(200).json({ ok: false, reason: 'não consegui ajustar o palco' });
    }
    return;
  }

  try {
    const publish = canPublishNow(uidNum, room);
    const at = new AccessToken(apiKey, apiSecret, {
      identity: `fallou-${uid}`,
      name: name || 'Usuário',
      ttl: '1h',
      metadata: JSON.stringify({ uid, avatarUrl: avatarUrl ?? null, color: color ?? null, frame: frame ?? null }),
    });
    at.addGrant({
      roomJoin: true,
      room: livekitRoomName(roomCode),
      canPublish: publish,
      // canPublishSources substitui canPublish quando presente: só vai
      // no token de quem pode publicar (plateia fica sem a lista).
      ...(publish
        ? { canPublishSources: [TrackSource.MICROPHONE] }
        : {}),
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();
    res.status(200).json({
      ok: true,
      token,
      url,
      room: livekitRoomName(roomCode),
      expiresIn: 3600,
      canPublish: publish,
    });
  } catch {
    res.status(200).json({ ok: false, reason: 'não consegui gerar o token' });
  }
}
