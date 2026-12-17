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
