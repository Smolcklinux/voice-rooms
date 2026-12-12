import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { RoomInfo } from '../src/lib/types';

// Store em memória por instância serverless. Como funções serverless não
// guardam estado entre invocações, a lista autoritativa de salas ao vivo
// vive nos peers (PeerJS) e no fallback local do navegador; esta rota serve
// como registro leve e compartilhado enquanto a instância estiver quente.
//
// Endurecimento (migração 019): antes qualquer um registrava qualquer sala
// (até com código inválido). Agora o código precisa ter o formato do app
// (6 letras/números), o UID do host precisa ser numérico, o registro é
// limitado a 500 salas (as mais antigas saem) e há limite de 30 registros
// por minuto por IP. O conteúdo continua vindo do chamador — é só um
// registro leve, não a lista autoritativa de salas.
const rooms = new Map<string, RoomInfo>();

const ROOM_CODE_RE = /^[A-Z0-9]{6}$/;
const UID_RE = /^\d{1,8}$/;
const MAX_ROOMS = 500;

/** Limite de uso por IP (memória da instância, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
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

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'GET') {
    const list = [...rooms.values()].sort((a, b) => b.createdAt - a.createdAt);
    res.status(200).json({ rooms: list });
    return;
  }

  if (req.method === 'POST') {
    const body = (req.body ?? {}) as Partial<RoomInfo>;
    if (!body.code || !body.name) {
      res.status(400).json({ error: 'code e name são obrigatórios' });
      return;
    }
    const code = String(body.code).toUpperCase();
    if (!ROOM_CODE_RE.test(code)) {
      res.status(400).json({ error: 'code inválido' });
      return;
    }
    if (body.hostUid !== undefined && body.hostUid !== '' && !UID_RE.test(String(body.hostUid))) {
      res.status(400).json({ error: 'hostUid inválido' });
      return;
    }
    if (rateLimited(clientIp(req))) {
      res.status(429).json({ error: 'muitas tentativas, tente de novo em um minuto' });
      return;
    }
    const room: RoomInfo = {
      code,
      name: String(body.name).slice(0, 60),
      topic: String(body.topic ?? 'Bate-papo').slice(0, 30),
      color: String(body.color ?? '#a855f7').slice(0, 7),
      isPrivate: Boolean(body.isPrivate),
      hostName: String(body.hostName ?? 'Host').slice(0, 30),
      hostUid: String(body.hostUid ?? '').slice(0, 20) || undefined,
      createdAt: Number(body.createdAt) || Date.now(),
      language: ['pt-BR', 'en', 'es'].includes(String(body.language)) ? (body.language as RoomInfo['language']) : 'pt-BR',
      vibe: String(body.vibe ?? 'Descontraída').slice(0, 20),
    };
    rooms.set(room.code, room);
    // Registro leve: no máximo 500 salas; as mais antigas saem.
    while (rooms.size > MAX_ROOMS) {
      const oldest = rooms.keys().next().value;
      if (oldest === undefined) break;
      rooms.delete(oldest);
    }
    res.status(201).json({ ok: true, room });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
