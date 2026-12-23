// Worker da fila de exclusão de conta (ponte 098). Quem chama:
// 1) cron nativo da Vercel (vercel.json, diário): GET com
//    Authorization: Bearer $CRON_SECRET (a Vercel injeta);
// 2) cron externo de hora em hora (recomendado): POST com header
//    x-worker-secret = ACCOUNT_DELETION_WORKER_SECRET (>=32 chars).
// Valores nunca em chat.
// Drena mídia/Auth pendentes com retry e espera crescente; item que
// estoura o teto vira 'dead' e fica visível na tabela.
import { timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { serviceClient } from './_server.js';
import { processDeletionQueue } from './_deletion-queue.js';

function secretEq(expected: string, given: string): boolean {
  if (!expected || expected.length < 32 || expected.length !== given.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

function secretOk(req: VercelRequest): boolean {
  if (req.method === 'GET') {
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    return secretEq(process.env.CRON_SECRET ?? '', bearer);
  }
  return secretEq(
    process.env.ACCOUNT_DELETION_WORKER_SECRET ?? '',
    String(req.headers['x-worker-secret'] ?? ''),
  );
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method-not-allowed' });
    return;
  }
  if (!secretOk(req)) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return;
  }
  const admin = serviceClient();
  if (!admin) {
    res.status(503).json({ ok: false, error: 'server_not_configured' });
    return;
  }
  const result = await processDeletionQueue(admin, 100);
  res.status(200).json({ ok: true, ...result });
}
