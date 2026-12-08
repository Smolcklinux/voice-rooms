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
// - Se a sala existir no Supabase, verifica se o host bloqueou o usuário
//   (ou vice-versa) e recusa com 403.
// - Salas só locais (sem registro no Supabase) também recebem token —
//   igual ao resto do app, que funciona sem Supabase.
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
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : 'Usuário';
  const avatarUrl = typeof body.avatarUrl === 'string' ? body.avatarUrl.slice(0, 300) : undefined;
  const color = typeof body.color === 'string' ? body.color.slice(0, 16) : undefined;
  const frame = typeof body.frame === 'string' ? body.frame.slice(0, 40) : undefined;
  const accessToken = typeof body.accessToken === 'string' ? body.accessToken : undefined;

  if (!ROOM_CODE_RE.test(roomCode) || !UID_RE.test(uid)) {
    res.status(400).json({ ok: false, reason: 'código da sala ou UID inválido' });
    return;
  }

  // Verificações no Supabase (só quando configurado; falha de rede não
  // bloqueia salas locais, mas um accessToken inválido sempre recusa).
  const sbUrl = process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    try {
      const sb = createClient(sbUrl, sbKey);

      if (accessToken) {
        const { data: userData, error: userError } = await sb.auth.getUser(accessToken);
        if (userError || !userData?.user?.email) {
          res.status(401).json({ ok: false, reason: 'sessão inválida' });
          return;
        }
        const tokenEmail = userData.user.email.trim().toLowerCase();
        const { data: profile } = await sb
          .from('profiles')
          .select('email')
          .eq('uid', Number(uid))
          .maybeSingle();
        const profileEmail =
          typeof (profile as { email?: unknown } | null)?.email === 'string'
            ? String((profile as { email: string }).email).trim().toLowerCase()
            : '';
        if (profileEmail && profileEmail !== tokenEmail) {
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
      if (typeof ownerUid === 'number') {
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
