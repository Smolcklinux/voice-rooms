// GET /api/cron-purge-client-errors — fallback externo da purga
// de 14 dias quando pg_cron não existe no Supabase.
// Chamado 1x/dia pelo Vercel Cron (Authorization: Bearer
// $CRON_SECRET, injetado pela plataforma) ou GitHub Actions com o
// mesmo segredo. Fail-closed: sem CRON_SECRET configurado, 404;
// segredo errado, 401. Resposta só com contagens da purga.
// Se pg_cron estiver agendado, esta rota é redundante inofensiva
// (purga idempotente) — mas não ligar os dois sem necessidade.
import { timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { serviceClient } from './_server.js';
import { logEvent, validRequestId, withObs } from './_obs.js';

export interface PurgeDeps {
  purge: () => Promise<{ data: unknown; errorCode: string | null }>;
}

const realDeps: PurgeDeps = {
  purge: async () => {
    const admin = serviceClient();
    if (!admin) return { data: null, errorCode: 'not_configured' };
    const { data, error } = await admin.rpc('fallou_purge_client_errors');
    return { data, errorCode: error ? (error.code ?? 'rpc_failed') : null };
  },
};

function secretOk(header: unknown): boolean {
  const expected = process.env.CRON_SECRET ?? '';
  if (expected.length < 16 || typeof header !== 'string') return false;
  const provided = header.replace(/^Bearer\s+/i, '');
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createPurgeHandler(deps: PurgeDeps = realDeps) {
  return async (req: VercelRequest, res: VercelResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    if (!process.env.CRON_SECRET) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }
    if (!secretOk(req.headers.authorization)) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const { data, errorCode } = await deps.purge();
    const requestId = validRequestId(req.headers['x-request-id']);
    if (errorCode !== null) {
      logEvent('error', 'purge_failed', requestId,
        { route: '/api/cron-purge-client-errors', status: 503, code: errorCode });
      res.status(503).json({ error: 'unavailable' });
      return;
    }
    logEvent('info', 'purge_done', requestId,
      { route: '/api/cron-purge-client-errors', status: 200 });
    res.status(200).json({ ok: true, purged: data });
  };
}

export default withObs('/api/cron-purge-client-errors', createPurgeHandler());
