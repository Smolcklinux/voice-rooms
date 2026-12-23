// _obs.ts — observabilidade das rotas api/** (integração A+B).
// Arquivo prefixado com "_" não vira rota na Vercel. Zero dependência.
//
// LGPD allowlist FECHADA. Correção do desconto do fiscal sobre o
// Criador B: REMOVIDOS actor (hash de UID) e ip_hash opcionais —
// pseudônimo em log não era necessário p/ diagnosticar rota/5xx e
// com base pequena de testadores hash estável reidentifica.
// Também sai errMsg: log zero-mensagem, igual ao cliente. Fica:
// ts, level, svc, env, region, event, request_id, rota-modelo,
// method, status, dur_ms, code fechado, dep, errName (enum),
// errCode fechado e fingerprint (hash de nome+código+rota).
// Nunca: corpo, headers, token, e-mail, nome, foto, IP, UID,
// conteúdo de mensagem/voz, query string.
import { createHash, randomUUID } from 'node:crypto';

export type LogLevel = 'info' | 'warn' | 'error';

export interface ObsFields {
  route: string;
  method?: string;
  status?: number;
  durMs?: number;
  code?: string;
  dep?: 'supabase' | 'livekit' | 'cloudinary' | 'push';
  err?: unknown;
}

const ERR_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError',
  'URIError', 'EvalError', 'AggregateError', 'DOMException', 'AbortError',
  'NotAllowedError', 'NotFoundError', 'NotSupportedError',
  'InvalidStateError', 'NetworkError',
]);

/** Rota-modelo: só /api/<slug>; qualquer outra coisa vira /api/other. */
export function closedRoute(raw: unknown): string {
  return typeof raw === 'string' && /^\/api\/[a-z][a-z0-9-]{0,40}$/.test(raw)
    ? raw
    : '/api/other';
}

/** Código fechado (token_failed, 42501...); texto livre não passa. */
export function closedCode(raw: unknown): string | undefined {
  return typeof raw === 'string' && /^[A-Za-z0-9_.:-]{1,60}$/.test(raw)
    ? raw
    : undefined;
}

/** Erro seguro p/ log, zero-mensagem: classe + código + fingerprint. */
export function safeError(err: unknown, route: string): {
  errName: string; errCode?: string; fingerprint: string;
} {
  const e = (err ?? {}) as { name?: unknown; code?: unknown };
  const errName = typeof e.name === 'string' && ERR_NAMES.has(e.name)
    ? e.name
    : 'Error';
  const errCode = closedCode(
    typeof e.code === 'number' ? String(e.code) : e.code);
  const fingerprint = createHash('sha256')
    .update(`${errName}|${errCode ?? ''}|${closedRoute(route)}`)
    .digest('hex').slice(0, 12);
  return { errName, errCode, fingerprint };
}

export function validRequestId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return /^[A-Za-z0-9-]{8,64}$/.test(s) ? s : randomUUID();
}

type Sink = (line: string) => void;
let sink: Sink = (line) => console.log(line);
/** Só para testes. */
export function __setSinkForTests(fn: Sink | null): void {
  sink = fn ?? ((line) => console.log(line));
}

export function logEvent(
  level: LogLevel, event: string, requestId: string, f: ObsFields,
): void {
  const route = closedRoute(f.route);
  const rec: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    svc: 'fallou-api',
    env: process.env.VERCEL_ENV ?? 'local',
    region: process.env.VERCEL_REGION ?? undefined,
    event: /^[a-z][a-z0-9_]{0,40}$/.test(event) ? event : 'event',
    request_id: requestId,
    route,
  };
  if (f.method && /^[A-Z]{3,7}$/.test(f.method)) rec.method = f.method;
  if (f.status != null) rec.status = f.status;
  if (f.durMs != null) rec.dur_ms = Math.round(f.durMs);
  const code = closedCode(f.code);
  if (code) rec.code = code;
  if (f.dep) rec.dep = f.dep;
  if (f.err != null) Object.assign(rec, safeError(f.err, route));
  for (const k of Object.keys(rec)) if (rec[k] === undefined) delete rec[k];
  try { sink(JSON.stringify(rec)); } catch { /* log nunca derruba a rota */ }
}

interface ReqLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}
interface ResLike {
  statusCode?: number;
  headersSent?: boolean;
  setHeader(name: string, value: string): unknown;
  status(code: number): ResLike;
  json(body: unknown): unknown;
  end(...args: unknown[]): unknown;
}
type Handler = (req: never, res: never) => Promise<void> | void;

/**
 * Envolve handler existente sem mudar comportamento: X-Request-Id,
 * 1 linha JSON/requisição, exceção vira 500 genérico + log
 * zero-mensagem. OPTIONS e /api/health não geram linha (ruído).
 */
export function withObs(route: string, handler: Handler): Handler {
  return async (req: never, res: never) => {
    const r = req as unknown as ReqLike;
    const s = res as unknown as ResLike;
    const requestId = validRequestId(r.headers['x-request-id']);
    try { s.setHeader('X-Request-Id', requestId); } catch { /* noop */ }
    const skip = r.method === 'OPTIONS' || route === '/api/health';
    const t0 = Date.now();
    let status = 200;
    const origStatus = s.status.bind(s);
    s.status = (code: number) => { status = code; return origStatus(code); };
    try {
      await handler(req, res);
      if (!skip) {
        const final = s.statusCode && s.statusCode !== 200 ? s.statusCode : status;
        logEvent(final >= 500 ? 'error' : final === 429 ? 'warn' : 'info',
          'http_request', requestId,
          { route, method: r.method, status: final, durMs: Date.now() - t0 });
      }
    } catch (err) {
      logEvent('error', 'unhandled_exception', requestId,
        { route, method: r.method, status: 500, durMs: Date.now() - t0, err });
      if (!s.headersSent) {
        origStatus(500);
        s.json({ ok: false, code: 'internal', error: 'Algo deu errado. Tente de novo.', requestId });
      }
    }
  };
}

/** Cronometra dependência; loga só falha/lentidão, relança o erro. */
export async function timed<T>(
  dep: NonNullable<ObsFields['dep']>, route: string, requestId: string,
  fn: () => Promise<T>, slowMs = 1500,
): Promise<T> {
  const t0 = Date.now();
  try {
    const out = await fn();
    const dur = Date.now() - t0;
    if (dur > slowMs) {
      logEvent('warn', 'dep_slow', requestId, { route, dep, durMs: dur });
    }
    return out;
  } catch (err) {
    logEvent('error', 'dep_error', requestId,
      { route, dep, durMs: Date.now() - t0, err });
    throw err;
  }
}
