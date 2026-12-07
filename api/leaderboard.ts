import type { VercelRequest, VercelResponse } from '@vercel/node';

// Registro leve de presentes enviados, em memória por instância serverless.
// O ranking autoritativo da sala vive nos peers (cada cliente soma os
// eventos de presente recebidos via PeerJS em tempo real); esta rota apenas
// registra os eventos para telemetria/placar global enquanto a instância
// estiver quente.
interface GiftRecord {
  roomCode: string;
  giftId: string;
  fromName: string;
  toName: string;
  price: number;
  at: number;
}

const records: GiftRecord[] = [];

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'GET') {
    const totals = new Map<string, { toName: string; total: number; count: number }>();
    for (const r of records) {
      const cur = totals.get(r.toName) ?? { toName: r.toName, total: 0, count: 0 };
      cur.total += r.price;
      cur.count += 1;
      totals.set(r.toName, cur);
    }
    res.status(200).json({
      leaderboard: [...totals.values()].sort((a, b) => b.total - a.total).slice(0, 20),
      totalGifts: records.length,
    });
    return;
  }

  if (req.method === 'POST') {
    const body = (req.body ?? {}) as Partial<GiftRecord>;
    if (!body.roomCode || !body.giftId || !body.toName) {
      res.status(400).json({ error: 'roomCode, giftId e toName são obrigatórios' });
      return;
    }
    records.push({
      roomCode: String(body.roomCode),
      giftId: String(body.giftId),
      fromName: String(body.fromName ?? 'Alguém'),
      toName: String(body.toName),
      price: Number(body.price) || 0,
      at: Date.now(),
    });
    if (records.length > 500) records.splice(0, records.length - 500);
    res.status(201).json({ ok: true });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
