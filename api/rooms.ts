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
const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{7})$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const VIBES = new Set(['Descontraída', 'Romântica', 'Festa', 'Calma']);
const MAX_ROOMS = 500;

/** Limite de uso por IP (memória da instância, best-effort). */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;
const rateLimitHits = new Map<string, number[]>();

function cleanLabel(raw: unknown, max: number, fallback: string): string {
  const clean = String(raw ?? '')
    .replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
  return clean || fallback;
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

export default function handler(req: VercelRequest, res: VercelResponse) {
  // Sem CORS aberto: o app chama same-origin (auditoria 2026-12-13).
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'GET') {
    // Busca por código exato (convite): devolve também sala privada.
    // Lista geral: só salas públicas — privada não é enumerável aqui.
    const codeParam = typeof req.query?.code === 'string' ? req.query.code.trim().toUpperCase() : '';
    if (codeParam) {
      const room = ROOM_CODE_RE.test(codeParam) ? rooms.get(codeParam) : undefined;
      res.status(200).json({ rooms: room ? [room] : [] });
      return;
    }
    const list = [...rooms.values()]
      .filter((r) => !r.isPrivate)
      .sort((a, b) => b.createdAt - a.createdAt);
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
    if (!body.hostUid || !UID_RE.test(String(body.hostUid))) {
      res.status(400).json({ error: 'hostUid inválido' });
      return;
    }
    // Registro é create-only nesta memória: código já registrado não é
    // sobrescrito por outro pedido (antes qualquer um trocava nome/host
    // da sala alheia no fallback). Atualização legítima vai ao Supabase.
    const existing = rooms.get(code);
    if (existing) {
      res.status(200).json({ ok: true, room: existing, existing: true });
      return;
    }
    if (rateLimited(clientIp(req))) {
      res.status(429).json({ error: 'muitas tentativas, tente de novo em um minuto' });
      return;
    }
    const room: RoomInfo = {
      code,
      name: cleanLabel(body.name, 60, 'Sala'),
      topic: cleanLabel(body.topic, 30, 'Bate-papo'),
      color: COLOR_RE.test(String(body.color ?? '')) ? String(body.color) : '#a855f7',
      isPrivate: Boolean(body.isPrivate),
      hostName: cleanLabel(body.hostName, 20, 'Host'),
      hostUid: String(body.hostUid),
      // Data do servidor: createdAt futuro não fura o topo da lista.
      createdAt: Date.now(),
      language: ['pt-BR', 'en', 'es'].includes(String(body.language)) ? (body.language as RoomInfo['language']) : 'pt-BR',
      vibe: VIBES.has(String(body.vibe)) ? String(body.vibe) : 'Descontraída',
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
