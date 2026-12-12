import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AccessToken } from 'livekit-server-sdk';
import { createClient } from '@supabase/supabase-js';

// Função serverless da Fase 0 (SDK de voz próprio): emite um token JWT do
// LiveKit para o usuário entrar numa sala de voz.
//
// Variáveis de ambiente na Vercel (nunca no repo, nunca no app):
// - LIVEKIT_URL        (wss://<projeto>.livekit.cloud — endereço do servidor)
// - LIVEKIT_API_KEY    (chave pública da API — só no painel da Vercel)
// - LIVEKIT_API_SECRET (segredo — SÓ no painel da Vercel e nesta função;
//   nunca vai para o código do app, para o bundle, para relatórios ou chat)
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
// - Se a sala existir no Supabase, verifica se o host bloqueou o usuário
//   (ou vice-versa) e recusa com 403.
// - Salas só locais (sem registro no Supabase) também recebem token —
//   igual ao resto do app, que funciona sem Supabase.
// - Limite de uso: no máximo 20 tokens por minuto por IP (memória da
//   instância; best-effort contra esgotar a cota gratuita do LiveKit).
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
}

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;
const UID_RE = /^\d{1,8}$/;
const COLOR_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const FRAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** UIDs 1–50 são reservados para administradores (Gabriel = 1). */
const ADMIN_UID_MAX = 50;

/** Limite de uso por IP (memória da instância serverless, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;
const rateLimitHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (rateLimitHits.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) {
    rateLimitHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  rateLimitHits.set(ip, hits);
  return false;
}

function clientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : (forwarded ?? '').split(',')[0];
  return (first ?? '').trim() || req.socket?.remoteAddress || 'unknown';
}

function livekitRoomName(roomCode: string): string {
  return `fallou-${roomCode}`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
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
  // Nome sem caracteres de controle; cor só em hexadecimal; moldura só
  // com os caracteres do catálogo (nada disso vai para o banco, mas evita
  // metadados forjados estranhos viajando para os outros participantes).
  const name = typeof body.name === 'string'
    ? body.name.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 20)
    : 'Usuário';
  const avatarUrl = typeof body.avatarUrl === 'string' ? body.avatarUrl.slice(0, 300) : undefined;
  const colorRaw = typeof body.color === 'string' ? body.color.trim() : '';
  const color = COLOR_RE.test(colorRaw) ? colorRaw : undefined;
  const frameRaw = typeof body.frame === 'string' ? body.frame.trim() : '';
  const frame = FRAME_RE.test(frameRaw) ? frameRaw : undefined;
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken : undefined;

  if (!ROOM_CODE_RE.test(roomCode) || !UID_RE.test(uid)) {
    res.status(400).json({ ok: false, reason: 'código da sala ou UID inválido' });
    return;
  }

  if (rateLimited(clientIp(req))) {
    res.status(429).json({ ok: false, reason: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }

  const uidNum = Number(uid);
  const isAdminUid = uidNum >= 1 && uidNum <= ADMIN_UID_MAX;

  // Verificações no Supabase (só quando configurado; falha de rede não
  // bloqueia salas locais, mas um accessToken inválido sempre recusa).
  const sbUrl = process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    try {
      const sb = createClient(sbUrl, sbKey);

      // UID de administrador sem sessão verificável: recusa. Sem isso,
      // qualquer um pedia um token como UID 1 e entrava na sala como Staff.
      if (isAdminUid && !accessToken) {
        res.status(401).json({ ok: false, reason: 'UID de administrador exige sessão do Google' });
        return;
      }

      if (accessToken) {
        // Sessão verificada num bloco próprio: se a verificação falhar por
        // rede e o UID for de administrador, recusa (não deixa passar
        // sem verificar); para UID comum, segue como antes.
        let tokenEmail = '';
        try {
          const { data: userData, error: userError } = await sb.auth.getUser(accessToken);
          if (userError || !userData?.user?.email) {
            res.status(401).json({ ok: false, reason: 'sessão inválida' });
            return;
          }
          tokenEmail = userData.user.email.trim().toLowerCase();
        } catch {
          if (isAdminUid) {
            res.status(401).json({ ok: false, reason: 'não consegui verificar a sessão' });
            return;
          }
        }
        const { data: profile } = await sb
          .from('profiles')
          .select('email')
          .eq('uid', Number(uid))
          .maybeSingle();
        const profileEmail =
          typeof (profile as { email?: unknown } | null)?.email === 'string'
            ? String((profile as { email: string }).email).trim().toLowerCase()
            : '';
        if (tokenEmail && profileEmail && profileEmail !== tokenEmail) {
          res.status(401).json({ ok: false, reason: 'sessão não corresponde a este usuário' });
          return;
        }
      }

      const { data: room } = await sb
        .from('rooms')
        .select('owner_uid')
        .eq('code', roomCode)
        .maybeSingle();
      const ownerUid = (room as { owner_uid?: unknown } | null)?.owner_uid;
      // Imunidade do UID 1: bloqueio nunca barra o dono do app de entrar.
      if (typeof ownerUid === 'number' && Number(uid) !== 1) {
        const { data: blocks } = await sb
          .from('blocked_users')
          .select('blocker_uid,blocked_uid')
          .or(
            `and(blocker_uid.eq.${ownerUid},blocked_uid.eq.${Number(uid)}),and(blocker_uid.eq.${Number(uid)},blocked_uid.eq.${ownerUid})`,
          )
          .limit(1);
        if (Array.isArray(blocks) && blocks.length > 0) {
          res.status(403).json({ ok: false, reason: 'usuário bloqueado nesta sala' });
          return;
        }
      }
    } catch {
      // Supabase fora do ar: segue sem a checagem de bloqueio (salas locais
      // continuam funcionando); o accessToken já foi recusado acima quando
      // a verificação dele mesma falhou.
    }
  }

  try {
    const at = new AccessToken(apiKey, apiSecret, {
      identity: `fallou-${uid}`,
      name: name || 'Usuário',
      ttl: '1h',
      metadata: JSON.stringify({ uid, avatarUrl: avatarUrl ?? null, color: color ?? null, frame: frame ?? null }),
    });
    at.addGrant({
      roomJoin: true,
      room: livekitRoomName(roomCode),
      canPublish: true,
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
    });
  } catch {
    res.status(200).json({ ok: false, reason: 'não consegui gerar o token' });
  }
}
