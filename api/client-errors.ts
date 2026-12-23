// POST /api/client-errors — ingestão de erros do cliente (A+B).
//
// Zero-mensagem + schema fechado + re-scrub no servidor
// (serverContract.ts): cliente adulterado não grava texto livre,
// e-mail, token, UID nem slug inventado. Sem auth/cookie (erro
// pré-login chega; servidor não sabe quem é). IP nunca gravado/
// logado: vira HMAC(sal, dia+IP) truncado só p/ orçamento no banco
// (hash muda todo dia, linhas de orçamento purgadas em 2 dias).
//
// Anti-abuso em camadas, fail-closed:
//  1. env desligada -> 404; sem sal/serviço -> 503 (nada grava);
//  2. corpo <= 32 KB (CAPS.maxBodyBytes=32768), <= 10 eventos,
//     schema fechado -> 400/413;
//  3. pré-filtro em memória 30 req/min por hash (barato, por
//     instância — NÃO é a defesa principal);
//  4. teto PERSISTENTE atômico no banco via RPC (global 600/min,
//     20.000/dia; por hash 60/min, 1.000/dia; 2.000 fingerprints
//     novos/dia). Estouro -> 429 com rollback total no banco.
//     Erro de RPC -> 503, nada gravado (cliente guarda na fila
//     limitada dele; 429/400 ele descarta sem reenfileirar).
import { createHmac } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { clientIp, serviceClient } from './_server.js';
import { withObs } from './_obs.js';
import {
  CAPS, parseClientErrorBody, type StoredClientError,
} from '../src/lib/errorMonitoring/serverContract.js';

export interface IngestDeps {
  ingest: (ipHash: string, events: StoredClientError[]) =>
    Promise<{ errorCode: string | null }>;
  ipOf: (req: VercelRequest) => string;
}

const realDeps: IngestDeps = {
  ingest: async (ipHash, events) => {
    const admin = serviceClient();
    if (!admin) return { errorCode: 'not_configured' };
    const { error } = await admin.rpc('fallou_ingest_client_errors', {
      p_ip_hash: ipHash,
      p_events: events,
    });
    return { errorCode: error ? (error.code ?? 'rpc_failed') : null };
  },
  ipOf: clientIp,
};

// Pré-filtro em memória (requisições/min por hash). O teto que vale
// entre instâncias é o do banco; este só economiza RPC em rajada.
const MEM_MAX_REQ_PER_MIN = 30;
const memHits = new Map<string, number[]>();
export function __resetMemRateForTests(): void { memHits.clear(); }
function memRateLimited(key: string, now: number): boolean {
  if (memHits.size > 10_000) {
    for (const [k, ts] of memHits) {
      if (ts.every((t) => now - t >= 60_000)) memHits.delete(k);
    }
  }
  const recent = (memHits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= MEM_MAX_REQ_PER_MIN) {
    memHits.set(key, recent);
    return true;
  }
  recent.push(now);
  memHits.set(key, recent);
  return false;
}

export function ipHashFor(ip: string, salt: string, dayIso: string): string {
  return createHmac('sha256', salt).update(`${dayIso}:${ip}`)
    .digest('hex').slice(0, 32);
}

export function createClientErrorsHandler(deps: IngestDeps = realDeps) {
  return async (req: VercelRequest, res: VercelResponse): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    if (process.env.FALLOU_ERROR_MONITORING !== 'on') {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }
    const salt = process.env.FALLOU_ERROR_MONITOR_SALT ?? '';
    if (salt.length < 16) { // sem sal não há hash seguro: fail-closed
      res.status(503).json({ error: 'unavailable' });
      return;
    }
    const contentLength = Number(req.headers['content-length'] ?? 0);
    if (contentLength > CAPS.maxBodyBytes) {
      res.status(413).json({ error: 'payload_too_large' });
      return;
    }
    let bodyBytes = 0;
    try { bodyBytes = JSON.stringify(req.body ?? null).length; }
    catch { bodyBytes = CAPS.maxBodyBytes + 1; }
    if (bodyBytes > CAPS.maxBodyBytes) {
      res.status(413).json({ error: 'payload_too_large' });
      return;
    }
    const events = parseClientErrorBody(req.body);
    if (events === null) {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }
    const now = new Date();
    const ipHash = ipHashFor(deps.ipOf(req), salt, now.toISOString().slice(0, 10));
    if (memRateLimited(ipHash, now.getTime())) {
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    const { errorCode } = await deps.ingest(ipHash, events);
    if (errorCode === '54000') { // teto persistente do banco
      res.setHeader('Retry-After', '60');
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    if (errorCode !== null) { // fail-closed: nada foi gravado
      res.status(503).json({ error: 'unavailable' });
      return;
    }
    res.status(202).json({ accepted: events.length });
  };
}

export default withObs('/api/client-errors', createClientErrorsHandler());
