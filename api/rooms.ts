import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { RoomInfo } from '../src/lib/types';

// Store em memória por instância serverless. Como funções serverless não
// guardam estado entre invocações, a lista autoritativa de salas ao vivo
// vive nos peers (PeerJS) e no fallback local do navegador; esta rota serve
// como registro leve e compartilhado enquanto a instância estiver quente.
const rooms = new Map<string, RoomInfo>();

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
    const room: RoomInfo = {
      code: String(body.code).toUpperCase(),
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
    res.status(201).json({ ok: true, room });
    return;
  }

  res.status(405).json({ error: 'Método não permitido' });
}
