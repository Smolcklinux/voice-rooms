import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  bearerToken,
  clientIp,
  rateLimited,
  requireActor,
} from './_server.js';
import { youtubeSearchHandler } from './_youtube.js';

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
//
// Salas oficiais (101): oficial SÓ com prova completa —
// is_official=true + owner_uid=0 + official_kind casado com o
// código (welcome=101, games=102, support=103); owner_uid=0
// sozinho não faz oficial nem dá poder. GET devolve officialKind/
// officialIsOpen/seatCount/dbId e announcement (descrição oficial
// sincronizada em rooms.announcement, até 500 sem truncar em 100;
// sala comum continua 100). Oficial fechada: só dono operacional
// (UID 1, ou UID 2/3 sem painel revogado) vê/inspeciona — não-dono
// e dono revogado nem na lista nem por código. POST oficial: só
// dono operacional registra sem not_room_owner; staff/comum/dono
// revogado não. Não fixada: aberta entra na lista normal.

const ROOM_CODE_RE = /^(101|102|103|[A-Z0-9]{6})$/; // oficiais 101-103 ou código comum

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
  seat_count?: number | null;
  announcement?: string | null;
  is_official?: boolean | null;
  official_kind?: string | null;
  official_is_open?: boolean | null;
}

const OFFICIAL_KIND_BY_CODE: Record<string, string> = {
  '101': 'welcome', '102': 'games', '103': 'support',
};

/** Oficial só com prova completa; owner_uid=0 sozinho não basta. */
function officialKindOf(r: RoomRow): string | undefined {
  return r.is_official === true && r.owner_uid === 0 &&
    OFFICIAL_KIND_BY_CODE[r.code] === r.official_kind
    ? (r.official_kind as string) : undefined;
}

/** Dono operacional: UID 1 sempre; UID 2/3 só sem revogação. */
function isOfficialOwner(
  r: RoomRow, actor: { uid: number; panel_revoked_at: string | null },
): boolean {
  return officialKindOf(r) !== undefined &&
    (actor.uid === 1 ||
     (actor.uid >= 2 && actor.uid <= 3 && !actor.panel_revoked_at));
}

// Escada por era (schema real): pós-101 seat_count/announcement/
// official_* existem juntos; degrau oficial sem seat/announcement
// cobre aplicação parcial sem perder o selo que esconde a
// fechada. Sem a 101: nenhuma sala é oficial neste caminho.
const ROOM_COLUMN_RUNGS = [
  'id,code,title,theme,language,vibe,is_public,has_password,owner_uid,created_at,seat_count,announcement,is_official,official_kind,official_is_open',
  'id,code,title,theme,language,vibe,is_public,has_password,owner_uid,created_at,is_official,official_kind,official_is_open',
  'id,code,title,theme,language,vibe,is_public,has_password,owner_uid,created_at',
];

function toRoomInfo(r: RoomRow, hostName: string, description?: string | null) {
  const officialKind = officialKindOf(r);
  const official = officialKind !== undefined;
  return {
    // Id só sai para sala visível/autorizada nesta resposta.
    dbId: r.id,
    code: r.code,
    name: r.title,
    topic: r.theme ?? 'Bate-papo',
    color: '#a855f7',
    isPrivate: official ? false : !r.is_public,
    hasPassword: official ? false : r.has_password === true,
    hostName: official ? 'Fallou Oficial' : hostName,
    hostUid: official ? undefined : String(r.owner_uid),
    createdAt: Date.parse(r.created_at) || Date.now(),
    language: r.language ?? 'pt-BR',
    vibe: r.vibe ?? 'Descontraída',
    seatCount: official ? 15 : (r.seat_count ?? undefined),
    // Anúncio oficial usa description (official_rooms); o
    // rooms.announcement sincronizado é só reserva. Comum: 100.
    announcement: official && typeof description === 'string'
      ? description.trim().slice(0, 500) || undefined
      : r.announcement
        ? r.announcement.slice(0, official ? 500 : 100) : undefined,
    officialKind,
    officialIsOpen: official ? r.official_is_open === true : undefined,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Vercel Hobby: max 12 functions. Cinema catalog consolidated here (was api/youtube-search.ts, 13th function).
  if (req.query?.action === 'youtube-search') { await youtubeSearchHandler(req,res); return; }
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
    if (codeParam && !ROOM_CODE_RE.test(codeParam)) {
      res.status(200).json({ rooms: [] });
      return;
    }
    let data: RoomRow[] | null = null;
    let error: unknown = null;
    for (const cols of ROOM_COLUMN_RUNGS) {
      let query = admin.from('rooms').select(cols);
      query = codeParam ? query.eq('code', codeParam)
        : query.eq('is_public', true)
          .order('created_at', { ascending: false }).limit(100);
      const res2 = await query;
      data = res2.data as RoomRow[] | null;
      error = res2.error;
      if (!error) break;
    }
    if (error || !Array.isArray(data)) {
      res.status(503).json({ ok: false, code: 'lookup_failed', error: 'Não consegui listar salas agora.' });
      return;
    }
    const visible: RoomRow[] = [];
    for (const row of data as RoomRow[]) {
      // Oficial fechada some p/ não-donos e dono revogado; dono
      // operacional inspeciona (officialIsOpen=false no retorno).
      if (officialKindOf(row) !== undefined &&
          row.official_is_open !== true &&
          !isOfficialOwner(row, actor)) continue;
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
    // Description oficial (fonte do anúncio); pré-101 a tabela
    // não existe e o erro só significa usar rooms.announcement.
    const descriptions: Record<string, string> = {};
    if (visible.some((r) => officialKindOf(r) !== undefined)) {
      const { data: officials } = await admin.from('official_rooms')
        .select('code,description').in('code', ['101', '102', '103']);
      for (const o of (officials ?? []) as { code?: unknown; description?: unknown }[]) {
        if (typeof o.code === 'string' && typeof o.description === 'string') {
          descriptions[o.code] = o.description;
        }
      }
    }
    const rooms = [];
    for (const row of visible) {
      if (officialKindOf(row) !== undefined) {
        rooms.push(toRoomInfo(row, 'Fallou Oficial', descriptions[row.code]));
        continue;
      }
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
    let room: RoomRow | null = null;
    let error: unknown = null;
    for (const cols of ROOM_COLUMN_RUNGS) {
      const res2 = await admin.from('rooms').select(cols)
        .eq('code', code).maybeSingle();
      room = res2.data as RoomRow | null;
      error = res2.error;
      if (!error) break;
    }
    if (error || !room) {
      res.status(404).json({ ok: false, code: 'room_not_found', error: 'Sala não encontrada no servidor.' });
      return;
    }
    const row = room as RoomRow;
    if (officialKindOf(row) !== undefined) {
      // Dono operacional registra/inspeciona (aberta ou fechada)
      // sem not_room_owner; staff/comum/dono revogado não registra.
      if (!isOfficialOwner(row, actor)) {
        res.status(403).json({
          ok: false,
          code: row.official_is_open === true
            ? 'not_room_owner' : 'official_closed',
          error: row.official_is_open === true
            ? 'Só os donos UID 1–3 registram a sala oficial.'
            : 'Esta sala oficial está fechada agora.',
        });
        return;
      }
    } else if (row.owner_uid !== actor.uid && actor.uid !== 1) {
      res.status(403).json({ ok: false, code: 'not_room_owner', error: 'Só o dono registra a própria sala.' });
      return;
    }
    let description: string | null | undefined;
    if (officialKindOf(row) !== undefined) {
      const { data: official } = await admin.from('official_rooms')
        .select('description').eq('code', row.code).maybeSingle();
      description = (official as { description?: string | null } | null)?.description;
    }
    res.status(200).json({
      ok: true,
      room: toRoomInfo(row, actor.display_name ?? 'Host', description),
      existing: true,
    });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
