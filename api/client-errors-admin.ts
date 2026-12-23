// /api/client-errors-admin — leitura/estado do monitoramento.
// SÓ UID 1 (condição 7 do fiscal), dupla trava:
//  1. API: requireActor(expectedUid=1) + conferência actor.uid===1
//     (UID 2/3 do painel completo NÃO leem monitoramento);
//  2. banco: RPC security definer exige falou_verified_actor_uid(1)=1
//     E falou_is_verified_owner(), chamada com o JWT do próprio
//     usuário (userClient) — service_role não é usado aqui, então
//     nem um bug nesta rota lê sem a prova do banco.
// GET ?days=14&limit=100 -> { rows } (agregado zero-mensagem)
// POST { fingerprint, action: open|resolved|silenced, silenceHours? }
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { bearerToken, requireActor, userClient } from './_server.js';
import { withObs } from './_obs.js';

export interface AdminDeps {
  actorUid: (token: string) => Promise<number | null>;
  rpc: (token: string, fn: string, args: Record<string, unknown>) =>
    Promise<{ data: unknown; errorCode: string | null }>;
}

const realDeps: AdminDeps = {
  actorUid: async (token) => {
    const result = await requireActor(token, { expectedUid: 1 });
    return result.ok ? result.actor.uid : null;
  },
  rpc: async (token, fn, args) => {
    const client = userClient(token);
    if (!client) return { data: null, errorCode: 'not_configured' };
    const { data, error } = await client.rpc(fn, args);
    return { data, errorCode: error ? (error.code ?? 'rpc_failed') : null };
  },
};

export function createAdminHandler(deps: AdminDeps = realDeps) {
  return async (req: VercelRequest, res: VercelResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.FALLOU_ERROR_MONITORING !== 'on') {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const token = bearerToken(req);
    const uid = token ? await deps.actorUid(token) : null;
    if (uid !== 1) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    if (req.method === 'GET') {
      const days = Math.min(Math.max(Number(req.query?.days ?? 14) || 14, 1), 14);
      const limit = Math.min(Math.max(Number(req.query?.limit ?? 100) || 100, 1), 200);
      const { data, errorCode } = await deps.rpc(
        token, 'fallou_client_errors_list', { p_days: days, p_limit: limit });
      if (errorCode === '42501') {
        res.status(403).json({ error: 'forbidden' });
        return;
      }
      if (errorCode !== null) {
        res.status(503).json({ error: 'unavailable' });
        return;
      }
      res.status(200).json({ rows: data ?? [] });
      return;
    }
    if (req.method === 'POST') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const fingerprint = body.fingerprint;
      const action = body.action;
      if (typeof fingerprint !== 'string' || !/^[0-9a-f]{14}$/.test(fingerprint) ||
          (action !== 'open' && action !== 'resolved' && action !== 'silenced')) {
        res.status(400).json({ error: 'invalid_payload' });
        return;
      }
      const silenceHours = Math.min(
        Math.max(Number(body.silenceHours ?? 24) || 24, 1), 720);
      const { data, errorCode } = await deps.rpc(
        token, 'fallou_client_error_set_state', {
          p_fingerprint: fingerprint,
          p_action: action,
          p_silence_hours: silenceHours,
        });
      if (errorCode === '42501') {
        res.status(403).json({ error: 'forbidden' });
        return;
      }
      if (errorCode !== null) {
        res.status(503).json({ error: 'unavailable' });
        return;
      }
      res.status(200).json({ fingerprint, status: data });
      return;
    }
    res.status(405).json({ error: 'method_not_allowed' });
  };
}

export default withObs('/api/client-errors-admin', createAdminHandler());
