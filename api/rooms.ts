import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  bearerToken,
  clientIp,
  rateLimited,
  requireActor,
} from './_server.js';

// Salas a partir do banco (Lote 6 — V30). A memória forjável foi
// aposentada: POST exige sessão e a sala precisa existir no banco
// com código e dono iguais ao ator; isPrivate/hasPassword saem do
// banco e nunca são rebaixados pelo corpo. GET exige sessão com
// token SÓ em Authorization: Bearer (nunca query string, que vaza
// em log/histórico — B7) e privada só para dono/passe, ou — só
// em sala SEM PIN — convidado (aceito sem prazo, pendente 7
// dias) ou seguidor do dono; presença NÃO autoriza (linha
// auto-inserível). Convite não fura PIN
// (mesma regra do room_entry_info e do token de voz). Banco
// indisponível: falha fechado.

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/; // numérico novo ou código antigo na transição

interface RoomRow {
  id: string;
  code: string;
  title: string;
  theme: string | null;
  language: string | null;
  vibe: string | null;
  is_public: boolean;
  has_password: boolean;
  owner_uid: number;
  created_at: string;
}

function toRoomInfo(r: RoomRow, hostName: string) {
  return {
    // Id só sai para sala visível/autorizada nesta resposta.
    dbId: r.id,
    code: r.code,
    name: r.title,
    topic: r.theme ?? 'Bate-papo',
    color: '#a855f7',
    isPrivate: !r.is_public,
    hasPassword: r.has_password,
    hostName,
    hostUid: String(r.owner_uid),
    createdAt: Date.parse(r.created_at) || Date.now(),
    language: r.language ?? 'pt-BR',
    vibe: r.vibe ?? 'Descontraída',
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (rateLimited(`rooms-ip:${clientIp(req)}`, 60, 60_000)) {
    res.status(429).json({ error: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }
  const accessToken =
    (req.body as { accessToken?: unknown } | null)?.accessToken ??
    bearerToken(req);
  const auth = await requireActor(accessToken);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.error });
    return;
  }
  const { actor, admin } = auth;

  if (req.method === 'GET') {
    const codeParam = typeof req.query?.code === 'string'
      ? req.query.code.trim().toUpperCase() : '';
    let query = admin.from('rooms')
      .select('id,code,title,theme,language,vibe,is_public,has_password,owner_uid,created_at');
    if (codeParam) {
      if (!ROOM_CODE_RE.test(codeParam)) {
        res.status(200).json({ rooms: [] });
        return;
      }
      query = query.eq('code', codeParam);
    } else {
      query = query.eq('is_public', true)
        .order('created_at', { ascending: false }).limit(100);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      res.status(503).json({ ok: false, code: 'lookup_failed', error: 'Não consegui listar salas agora.' });
      return;
    }
    const visible: RoomRow[] = [];
    for (const row of data as RoomRow[]) {
      if (row.is_public || row.owner_uid === actor.uid || actor.uid === 1) {
        visible.push(row);
        continue;
      }
      // Presença NÃO autoriza: room_members é inserido pelo
      // próprio cliente; presença forjada abriria a privada.
      const { data: invite } = await admin.from('room_invites')
        .select('id').eq('room_code', row.code).eq('to_uid', actor.uid)
        .or(`status.eq.accepted,and(status.eq.pending,created_at.gt.${new Date(Date.now() - 7 * 24 * 3600_000).toISOString()})`)
        .limit(1);
      let { data: grant, error: grantError } = await admin
        .from('room_password_grants')
        .select('expires_at,pin_version').eq('room_code', row.code)
        .eq('uid', actor.uid).maybeSingle();
      const legacyNoVersionColumn = Boolean(grantError);
      if (grantError) {
        const fb = await admin.from('room_password_grants')
          .select('expires_at').eq('room_code', row.code)
          .eq('uid', actor.uid).maybeSingle();
        grant = fb.data as typeof grant;
      }
      let grantOk = typeof (grant as { expires_at?: unknown } | null)?.expires_at === 'string' &&
        Date.parse((grant as { expires_at: string }).expires_at) > Date.now();
      const grantVersion = (grant as { pin_version?: unknown } | null)?.pin_version;
      // Pós-093 passe sem versão não autoriza (derrubado na ponte).
      if (grantOk && !legacyNoVersionColumn && typeof grantVersion !== 'number') {
        grantOk = false;
      }
      if (grantOk && typeof grantVersion === 'number') {
        const { data: pinRow } = await admin.from('room_passwords')
          .select('pin_version').eq('room_code', row.code).maybeSingle();
        grantOk = (pinRow as { pin_version?: unknown } | null)?.pin_version
          === grantVersion;
      }
      // Privada sem PIN: seguidor do dono vê/entrar (estou em festa).
      let followerOk = false;
      if (!row.has_password) {
        const { data: follow } = await admin.from('follows')
          .select('follower_uid').eq('follower_uid', actor.uid)
          .eq('following_uid', row.owner_uid).limit(1);
        followerOk = Array.isArray(follow) && follow.length > 0;
      }
      // Convite/seguidor só abrem sala SEM PIN; com PIN, só o
      // passe válido mostra a sala completa.
      if (grantOk || (!row.has_password &&
          ((Array.isArray(invite) && invite.length > 0) || followerOk))) {
        visible.push(row);
      }
    }
    const rooms = [];
    for (const row of visible) {
      const { data: owner } = await admin.from('profiles')
        .select('display_name').eq('uid', row.owner_uid).maybeSingle();
      rooms.push(toRoomInfo(
        row,
        (owner as { display_name?: string } | null)?.display_name ?? 'Host',
      ));
    }
    res.status(200).json({ rooms });
    return;
  }

  if (req.method === 'POST') {
    const body = (req.body ?? {}) as { code?: unknown };
    const code = typeof body.code === 'string'
      ? body.code.trim().toUpperCase() : '';
    if (!ROOM_CODE_RE.test(code)) {
      res.status(400).json({ error: 'code inválido' });
      return;
    }
    const { data: room, error } = await admin.from('rooms')
      .select('id,code,title,theme,language,vibe,is_public,has_password,owner_uid,created_at')
      .eq('code', code).maybeSingle();
    if (error || !room) {
      res.status(404).json({ ok: false, code: 'room_not_found', error: 'Sala não encontrada no servidor.' });
      return;
    }
    const row = room as RoomRow;
    if (row.owner_uid !== actor.uid && actor.uid !== 1) {
      res.status(403).json({ ok: false, code: 'not_room_owner', error: 'Só o dono registra a própria sala.' });
      return;
    }
    res.status(200).json({
      ok: true,
      room: toRoomInfo(row, actor.display_name ?? 'Host'),
      existing: true,
    });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
