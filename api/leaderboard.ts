import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  bearerToken,
  clientIp,
  rateLimited,
  requireActor,
} from './_server.js';

// Placar de presentes a partir do banco (Lote 6 — V30).
// - POST exige sessão e prova de presente gravado: giftLogId de
//   gifts_log pertencente ao ator (ou presente recente dele).
//   Nome/preço saem do banco, nunca do corpo. Sem memória forjável.
// - GET exige sessão e agrega gifts_log das últimas 24h só de
//   salas públicas sem senha.
// - Banco indisponível: erro fechado.

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (rateLimited(`leaderboard-ip:${clientIp(req)}`, 60, 60_000)) {
    res.status(429).json({ error: 'muitas tentativas, tente de novo em um minuto' });
    return;
  }
  // Token só no corpo (POST) ou Authorization: Bearer — nunca em
  // query string (vaza em log/histórico, B7).
  const accessToken =
    (req.body as { accessToken?: unknown } | null)?.accessToken ??
    bearerToken(req);
  const auth = await requireActor(accessToken);
  if (!auth.ok) {
    res.status(auth.status).json({ ok: false, code: auth.code, error: auth.error });
    return;
  }
  const { actor, admin } = auth;

  if (req.method === 'POST') {
    const body = (req.body ?? {}) as { giftLogId?: unknown };
    let query = admin.from('gifts_log')
      .select('id,from_uid,to_uid,gift_id,amount,created_at')
      .eq('from_uid', actor.uid)
      .gt('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
      .order('created_at', { ascending: false }).limit(1);
    if (typeof body.giftLogId === 'string') {
      query = query.eq('id', body.giftLogId);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data) || data.length === 0) {
      res.status(403).json({
        ok: false, code: 'gift_unproven',
        error: 'Presente sem prova no servidor.',
      });
      return;
    }
    res.status(201).json({ ok: true, giftLogId: data[0].id });
    return;
  }


  // Ranking geral (Gabriel, 2026-12-22): GET ?ranking=semana|mes|total
  // agrega no servidor — Riqueza (enviou) e Carisma (recebeu) só de
  // sala pública sem senha, Popularidade = seguidores no período.
  // Cliente recebe top 50 por categoria + posição do ator; nada de
  // baixar o gifts_log inteiro no celular fraco.
  const rankingPeriod = typeof req.query?.ranking === 'string' ? req.query.ranking : '';
  if (req.method === 'GET' && rankingPeriod) {
    const days = rankingPeriod === 'semana' ? 7 : rankingPeriod === 'mes' ? 30 : rankingPeriod === 'total' ? null : undefined;
    if (days === undefined) {
      res.status(400).json({ ok: false, code: 'bad_period', error: 'Período inválido.' });
      return;
    }
    const since = days ? new Date(Date.now() - days * 24 * 3600_000).toISOString() : null;
    const fail = () => res.status(503).json({ ok: false, code: 'lookup_failed', error: 'Não consegui montar o ranking agora.' });
    const { data: publicRooms, error: roomsError } = await admin
      .from('rooms').select('id').eq('is_public', true).eq('has_password', false).limit(5000);
    if (roomsError || !Array.isArray(publicRooms)) { fail(); return; }
    const roomIds = publicRooms.map((r) => (r as { id: string }).id);

    type Total = { score: number; count: number };
    const riqueza = new Map<number, Total>();
    const carisma = new Map<number, Total>();
    const popularidade = new Map<number, Total>();
    const add = (map: Map<number, Total>, uid: number, value: number) => {
      if (!Number.isInteger(uid) || uid <= 0 || !(value > 0)) return;
      const cur = map.get(uid) ?? { score: 0, count: 0 };
      cur.score += value; cur.count += 1; map.set(uid, cur);
    };
    let truncated = false;
    const PAGE = 1000; const MAX = 100000;
    if (roomIds.length > 0) {
      for (let from = 0; from < MAX; from += PAGE) {
        let q = admin.from('gifts_log').select('from_uid,to_uid,amount').in('room_id', roomIds);
        if (since) q = q.gte('created_at', since);
        const { data, error } = await q.order('created_at', { ascending: false }).range(from, from + PAGE - 1);
        if (error || !Array.isArray(data)) { fail(); return; }
        for (const g of data as { from_uid: number; to_uid: number; amount: number }[]) {
          add(riqueza, g.from_uid, Number(g.amount) || 0);
          add(carisma, g.to_uid, Number(g.amount) || 0);
        }
        if (data.length < PAGE) break;
        if (from + PAGE >= MAX) truncated = true;
      }
    }
    for (let from = 0; from < MAX; from += PAGE) {
      let q = admin.from('follows').select('following_uid');
      if (since) q = q.gte('created_at', since);
      const { data, error } = await q.order('created_at', { ascending: false }).range(from, from + PAGE - 1);
      if (error || !Array.isArray(data)) { fail(); return; }
      for (const f of data as { following_uid: number }[]) add(popularidade, f.following_uid, 1);
      if (data.length < PAGE) break;
      if (from + PAGE >= MAX) truncated = true;
    }

    const sorted = (map: Map<number, Total>) => [...map.entries()]
      .filter(([, t]) => t.score > 0)
      .sort((a, b) => b[1].score - a[1].score || b[1].count - a[1].count || a[0] - b[0]);
    const lists = { riqueza: sorted(riqueza), carisma: sorted(carisma), popularidade: sorted(popularidade) };
    // Perfis de TODOS os pontuados (em lotes): filtrar banido/
    // incompleto antes de posicionar, senão posição e total mentem
    // acima do top 80 (validador, 2026-12-22).
    const wanted = new Set<number>([actor.uid]);
    for (const list of Object.values(lists)) for (const [uid] of list) wanted.add(uid);
    // Banido/cadastro incompleto fora do ranking quando as colunas
    // existem; servidor antigo sem elas cai para a seleção mínima.
    let profileRows: Record<string, unknown>[] | null = null;
    const wantedList = [...wanted];
    // Fail-closed (validador 2026-12-22): sem as colunas de banido/
    // foto removida/cadastro, fecha com erro em vez de vazar no ranking.
    for (const cols of [
      'uid,display_name,avatar_color,avatar_url,equipped_frame,pet_id,banned_at,banned_until,registration_complete,photo_removed_at',
    ]) {
      const rows: Record<string, unknown>[] = [];
      let failed = false;
      for (let i = 0; i < wantedList.length; i += 500) {
        const { data, error } = await admin.from('profiles').select(cols).in('uid', wantedList.slice(i, i + 500));
        if (error || !Array.isArray(data)) { failed = true; break; }
        rows.push(...(data as unknown as Record<string, unknown>[]));
      }
      if (!failed) { profileRows = rows; break; }
    }
    if (!profileRows) { fail(); return; }
    const now = Date.now();
    const profiles = new Map<number, Record<string, unknown>>();
    for (const row of profileRows) {
      // Banido: mesma regra de api/_server.ts — banned_at sem
      // banned_until é permanente; com banned_until futuro, temporário.
      if (row.banned_at) {
        const bannedUntil = typeof row.banned_until === 'string' ? Date.parse(row.banned_until) : NaN;
        if (!Number.isFinite(bannedUntil) || bannedUntil > now) continue;
      }
      if (row.registration_complete === false) continue;
      profiles.set(Number(row.uid), row);
    }
    const entry = (uid: number, t: Total, position: number) => {
      const p = profiles.get(uid);
      return {
        uid: String(uid),
        name: typeof p?.display_name === 'string' && p.display_name ? p.display_name : `UID ${uid}`,
        color: typeof p?.avatar_color === 'string' ? p.avatar_color : '#8B5CF6',
        // Foto removida pela staff não volta no ranking.
        avatarUrl: !p?.photo_removed_at && typeof p?.avatar_url === 'string' ? p.avatar_url : undefined,
        frameId: typeof p?.equipped_frame === 'string' ? p.equipped_frame : undefined,
        petId: typeof p?.pet_id === 'string' ? p.pet_id : undefined,
        score: t.score, count: t.count, position,
      };
    };
    const byCategory: Record<string, unknown[]> = {};
    const mine: Record<string, unknown> = {};
    const totals: Record<string, number> = {};
    for (const [key, list] of Object.entries(lists)) {
      const visible = list.filter(([uid]) => profiles.has(uid) || uid === actor.uid);
      totals[key] = visible.length;
      byCategory[key] = visible.slice(0, 50).map(([uid, t], i) => entry(uid, t, i + 1));
      const myIndex = visible.findIndex(([uid]) => uid === actor.uid);
      mine[key] = myIndex >= 0 ? entry(actor.uid, visible[myIndex][1], myIndex + 1) : null;
    }
    res.status(200).json({ ok: true, ranking: { period: rankingPeriod, truncated, byCategory, mine, totals } });
    return;
  }

  if (req.method === 'GET') {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: publicRooms, error: roomsError } = await admin
      .from('rooms').select('id')
      .eq('is_public', true).eq('has_password', false);
    if (roomsError || !Array.isArray(publicRooms)) {
      res.status(503).json({ ok: false, code: 'lookup_failed', error: 'Não consegui montar o placar agora.' });
      return;
    }
    const roomIds = publicRooms.map((r) => (r as { id: string }).id);
    if (roomIds.length === 0) {
      res.status(200).json({ leaderboard: [], totalGifts: 0 });
      return;
    }
    const { data: gifts, error } = await admin.from('gifts_log')
      .select('to_uid,amount')
      .in('room_id', roomIds).gt('created_at', since).limit(5000);
    if (error || !Array.isArray(gifts)) {
      res.status(503).json({ ok: false, code: 'lookup_failed', error: 'Não consegui montar o placar agora.' });
      return;
    }
    const totals = new Map<number, { total: number; count: number }>();
    for (const g of gifts as { to_uid: number; amount: number }[]) {
      const cur = totals.get(g.to_uid) ?? { total: 0, count: 0 };
      cur.total += g.amount;
      cur.count += 1;
      totals.set(g.to_uid, cur);
    }
    const top = [...totals.entries()]
      .sort((a, b) => b[1].total - a[1].total).slice(0, 20);
    const leaderboard = [];
    for (const [uid, agg] of top) {
      const { data: profile } = await admin.from('profiles')
        .select('display_name').eq('uid', uid).maybeSingle();
      leaderboard.push({
        uid,
        toName: (profile as { display_name?: string } | null)?.display_name ?? 'Alguém',
        total: agg.total,
        count: agg.count,
      });
    }
    res.status(200).json({ leaderboard, totalGifts: gifts.length });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
