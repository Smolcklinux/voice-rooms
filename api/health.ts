// health.ts — GET /api/health (integração A+B, base Criador B).
//
// Dois níveis, sem vazar segredo nem estrutura interna:
// - Raso (público): só { ok, service, version, ts }. Serve para
//   uptime check externo e para o APK saber se a API responde.
//   Não diz quais dependências existem, nem nomes de env.
// - Profundo (header X-Health-Token == HEALTH_TOKEN, comparação
//   em tempo constante): testa Supabase/LiveKit/Cloudinary com
//   timeout curto e devolve só ok/degraded/down + latência.
//   Sem HEALTH_TOKEN configurado, o nível profundo não existe
//   (responde igual ao raso — nada para sondar).
// Nunca devolve: URL de projeto, chave, erro bruto, contagem de
// usuários, nome de variável de ambiente.
import { timingSafeEqual } from 'node:crypto';
import { logEvent, validRequestId } from './_obs.js';

type DepStatus = 'ok' | 'degraded' | 'down' | 'not_configured';
interface DepResult { status: DepStatus; latency_ms: number }

const TIMEOUT_MS = 1500;
const SLOW_MS = 800;

async function withTimeout<T>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

async function probe(fn: () => Promise<boolean>): Promise<DepResult> {
  const t0 = Date.now();
  try {
    const ok = await withTimeout(fn());
    const latency_ms = Date.now() - t0;
    if (!ok) return { status: 'down', latency_ms };
    return { status: latency_ms > SLOW_MS ? 'degraded' : 'ok', latency_ms };
  } catch {
    return { status: 'down', latency_ms: Date.now() - t0 };
  }
}

export interface HealthDeps {
  supabase: () => Promise<DepResult>;
  livekit: () => Promise<DepResult>;
  cloudinary: () => Promise<DepResult>;
}

export const realDeps: HealthDeps = {
  // Leitura mínima com service role; nenhum dado sai da função.
  supabase: () => probe(async () => {
    const { serviceClient } = await import('./_server.js');
    const admin = serviceClient();
    if (!admin) return false;
    const { error } = await admin.from('profiles').select('uid').limit(1);
    return !error;
  }),
  // Só presença de configuração + alcance HTTPS do host.
  // Não gera token, não lista sala, não consome cota de mídia.
  livekit: async () => {
    const url = process.env.LIVEKIT_URL;
    if (!url || !process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET) {
      return { status: 'not_configured', latency_ms: 0 };
    }
    return probe(async () => {
      const httpsUrl = url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
      const res = await fetch(httpsUrl, { method: 'HEAD' });
      return res.status < 500;
    });
  },
  // Presença de configuração apenas: chamada assinada gastaria
  // cota e provaria pouco (upload real é testado no smoke).
  cloudinary: async () => ({
    status: process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
      ? 'ok' : 'not_configured',
    latency_ms: 0,
  }),
};

function tokenOk(provided: unknown): boolean {
  const expected = process.env.HEALTH_TOKEN;
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createHealthHandler(deps: HealthDeps = realDeps) {
  return async (req: {
    method?: string;
    headers: Record<string, string | string[] | undefined>;
  }, res: {
    setHeader(n: string, v: string): void;
    status(c: number): { json(b: unknown): void };
  }) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.status(405).json({ ok: false, code: 'method_not_allowed' });
      return;
    }
    const version = (process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7);
    if (!tokenOk(req.headers['x-health-token'])) {
      res.status(200).json({
        ok: true, service: 'fallou-api', version,
        ts: new Date().toISOString(),
      });
      return;
    }
    const [supabase, livekit, cloudinary] = await Promise.all([
      deps.supabase(), deps.livekit(), deps.cloudinary(),
    ]);
    // Supabase fora = app fora (503 p/ o monitor alertar).
    // LiveKit/Cloudinary degradados = 200 com flag (voz/upload
    // sofrem, mas login/salas seguem) — alerta separado no runbook.
    const down = supabase.status === 'down';
    const degraded = [supabase, livekit, cloudinary]
      .some((d) => d.status === 'degraded' || d.status === 'down');
    if (degraded) {
      logEvent(down ? 'error' : 'warn', 'health_degraded',
        validRequestId(req.headers['x-request-id']),
        { route: '/api/health', status: down ? 503 : 200,
          code: `sb:${supabase.status},lk:${livekit.status},cl:${cloudinary.status}` });
    }
    res.status(down ? 503 : 200).json({
      ok: !down, degraded, service: 'fallou-api', version,
      ts: new Date().toISOString(),
      deps: { supabase, livekit, cloudinary },
    });
  };
}

export default createHealthHandler();
