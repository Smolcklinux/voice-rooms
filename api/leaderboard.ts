import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GIFT_CATALOG } from '../src/lib/gifts';

// Registro leve de presentes enviados, em memória por instância serverless.
// O ranking autoritativo da sala vive nos peers (cada cliente soma os
// eventos de presente recebidos via PeerJS em tempo real); esta rota apenas
// registra os eventos para telemetria/placar global enquanto a instância
// estiver quente.
//
// Endurecimento (migração 019): antes o chamador mandava qualquer preço
// e qualquer giftId, então qualquer um inflava o placar global. Agora o
// giftId precisa existir no catálogo e o preço usado é o do catálogo
// (o preço mandado pelo chamador é ignorado); o código da sala precisa
// ter o formato do app e há limite de 30 registros por minuto por IP.
const GIFT_PRICES = new Map(GIFT_CATALOG.map((g) => [g.id, g.price]));

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;

/** Limite de uso por IP (memória da instância, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10;
const rateLimitHits = new Map<string, number[]>();

function cleanName(raw: unknown): string {
  const clean = String(raw ?? '')
    .replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return clean || 'Alguém';
}

function rateLimited(ip: string): boolean {
  const now = Date.now();
  if (rateLimitHits.size > 5000) {
    for (const [key, times] of rateLimitHits) {
      if (times.every((t) => now - t >= RATE_LIMIT_WINDOW_MS)) rateLimitHits.delete(key);
    }
    while (rateLimitHits.size > 5000) {
      const oldest = rateLimitHits.keys().next().value as string | undefined;
      if (!oldest) break;
      rateLimitHits.delete(oldest);
    }
  }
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
  // Sem CORS aberto: o app chama same-origin (auditoria 2026-12-13).
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'GET') {
    // Placar em memória expira em 24h (não acumula forja antiga).
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    while (records.length > 0 && records[0].at < cutoff) records.shift();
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
    const roomCode = String(body.roomCode).toUpperCase();
    if (!ROOM_CODE_RE.test(roomCode)) {
      res.status(400).json({ error: 'roomCode inválido' });
      return;
    }
    // Só presentes do catálogo; o preço é o do catálogo, nunca o do chamador.
    const price = GIFT_PRICES.get(String(body.giftId));
    if (price === undefined) {
      res.status(400).json({ error: 'giftId inválido' });
      return;
    }
    if (rateLimited(clientIp(req))) {
      res.status(429).json({ error: 'muitas tentativas, tente de novo em um minuto' });
      return;
    }
    records.push({
      roomCode,
      giftId: String(body.giftId),
      fromName: cleanName(body.fromName),
      toName: cleanName(body.toName),
      price,
      at: Date.now(),
    });
    if (records.length > 500) records.splice(0, records.length - 500);
    res.status(201).json({ ok: true });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
