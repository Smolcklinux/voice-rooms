// Fallou — contrato SERVIDOR do monitoramento (integração A+B).
//
// ZERO-MENSAGEM (condição 1 do fiscal): nenhum texto livre atravessa.
// Não guardamos message, stack cru, nome de função, nome de componente,
// rota livre nem slug livre — qualquer string livre é canal para PII
// (ex.: context="maria-silva-gmail-com"). Só enums fechados, números
// limitados, rota-modelo de segmentos conhecidos e frame
// "arquivo-com-hash.js:linha:coluna". O fingerprint é RECALCULADO no
// servidor; o do cliente é ignorado.
//
// Este arquivo é puro e compartilhável: o cliente importa os enums
// para classificar (logDbError/voz/toast) e o servidor revalida tudo.
// Sintaxe TS apagável apenas (roda direto no Node dos testes).

export const ERROR_KINDS = [
  'window', 'unhandledrejection', 'react', 'db', 'voice', 'toast', 'manual',
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

/** Causa classificada (modelo classifyMomentCloudError/authFailureLog). */
export const ERROR_CAUSES = [
  'none', 'network', 'timeout', 'rls-session', 'auth', 'server-rule', 'invalid-media',
  'invalid-uid', 'permission', 'not-found', 'conflict', 'mic-permission', 'mic-device',
  'voice-connect', 'voice-drop', 'unknown', 'not-configured', 'hidden', 'not-connected',
  'rate-limited', 'session-invalid',
] as const;
export type ErrorCause = (typeof ERROR_CAUSES)[number];

/** Contexto fechado: ponto do produto, nunca frase/slug do cliente. */
export const ERROR_CONTEXTS = [
  'db.ban-reason-not-checked', 'db.block-not-synced', 'db.contact-pet-not-loaded',
  'db.contacts-not-loaded', 'db.daily-progress-not-synced', 'db.dm-delete-all-refused',
  'db.dm-delete-refused', 'db.dm-read-not-marked', 'db.follow-not-synced', 'db.gold-xp-invalid',
  'db.gold-xp-not-synced', 'db.joined-rooms-not-loaded', 'db.look-not-synced',
  'db.message-refused', 'db.moment-authors-not-loaded', 'db.moment-delete-refused',
  'db.moment-hide-refused', 'db.moment-insert-refused', 'db.moment-likes-not-loaded',
  'db.moment-pending-check-failed', 'db.moment-pending-truncated', 'db.nickname-not-removed',
  'db.nickname-not-synced', 'db.notif-prefs-not-synced', 'db.official-channel-clear-failed',
  'db.other', 'db.own-profile-not-checked', 'db.owner-presence-not-loaded',
  'db.panel-room-delete-failed', 'db.panel-search-refused', 'db.pet-look-not-synced',
  'db.presence-not-loaded', 'db.presence-not-updated', 'db.profile-age-not-synced',
  'db.profile-basic-not-synced', 'db.profile-cover-not-synced', 'db.profile-existence-not-checked',
  'db.profile-gender-not-synced', 'db.profile-insert-refused', 'db.profile-look-not-synced',
  'db.profile-pet-not-synced', 'db.profile-photo-cleanup-not-synced',
  'db.profile-register-no-answer', 'db.profile-register-refused', 'db.profile-tag-not-synced',
  'db.profile-update-age-refused', 'db.profile-update-cover-refused',
  'db.profile-update-gender-refused', 'db.profile-update-look-refused',
  'db.profile-update-pet-refused', 'db.profile-update-refused', 'db.profile-update-terms-refused',
  'db.push-sub-not-deleted', 'db.push-sub-not-saved', 'db.report-status-not-updated',
  'db.room-admin-refused', 'db.room-blacklist-refused', 'db.room-chat-clear-failed',
  'db.room-code-generate-failed', 'db.room-code-lookup-refused', 'db.room-code-not-bound',
  'db.room-code-not-checked', 'db.room-config-refused', 'db.room-create-not-saved',
  'db.room-effects-not-synced', 'db.room-join-refused', 'db.room-leave-not-registered',
  'db.room-leave-refused', 'db.room-list-refused', 'db.room-mute-refused',
  'db.room-presence-not-registered', 'db.rooms-presence-not-loaded', 'db.seat-lock-refused',
  'db.stage-presence-not-updated', 'db.story-insert-refused', 'db.supporter-names-not-loaded',
  'db.terms-accept-not-synced', 'db.uid-adoption-not-marked', 'db.uid-alloc-owner-boundary',
  'db.uid-alloc-refused', 'db.uid-alloc-unverified', 'db.unblock-not-synced',
  'db.unfollow-not-synced', 'db.user-search-failed', 'db.verified-session-not-confirmed',
  'global.render', 'global.unhandledrejection', 'global.window', 'toast.error',
  'toast.error-update', 'voice.broadcast-look-failed', 'voice.engine-switch-failed',
  'voice.fallback-failed', 'voice.livekit-force-mute-failed', 'voice.livekit-mic-toggle-failed',
  'voice.livekit-no-room', 'voice.livekit-publish-failed', 'voice.livekit-unpublish-camera',
  'voice.livekit-unpublish-mic', 'voice.other', 'voice.peerjs-invite-no-host',
  'voice.peerjs-invite-unknown-sender', 'voice.peerjs-seat-no-recipient',
  'voice.peerjs-seat-signal-failed', 'voice.peerjs-send-chat', 'voice.peerjs-send-gift',
  'voice.peerjs-send-host-kick', 'voice.peerjs-send-host-mute', 'voice.peerjs-send-look',
  'voice.peerjs-send-other', 'voice.peerjs-send-reaction', 'voice.peerjs-send-room-state',
  'voice.peerjs-send-stage-remove', 'voice.peerjs-send-voice-message', 'voice.seat-rpc-refused',
  'voice.send-failed', 'voice.send-failed-chat', 'voice.send-failed-gift',
  'voice.send-failed-host-kick', 'voice.send-failed-host-mute', 'voice.send-failed-look',
  'voice.send-failed-other', 'voice.send-failed-reaction', 'voice.send-failed-room-state',
  'voice.send-failed-stage-remove', 'voice.send-failed-voice-message', 'voice.send-no-engine',
  'outro',
] as const;
export type ErrorContext = (typeof ERROR_CONTEXTS)[number];

const ERROR_NAMES = [
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError',
  'AggregateError', 'DOMException', 'AbortError', 'NotAllowedError', 'NotFoundError',
  'NotSupportedError', 'InvalidStateError', 'NetworkError', 'ChunkLoadError', 'SecurityError',
  'QuotaExceededError',
  'TimeoutError', 'NonErrorRejection', 'PostgrestError', 'AuthError', 'LiveKitError',
] as const;

const ROUTE_SEGMENTS = new Set([
  'planeta', 'festa', 'momentos', 'mensagens', 'eu', 'sala', 'login',
  'cadastro', 'pn', 'perfil', 'loja', 'carteira', 'familia', 'ranking',
  'cinema', 'jogo', 'privacidade', 'convite', 'api',
]);

const UA_BROWSERS = new Set(['chrome', 'safari', 'firefox', 'edge', 'opera', 'other', 'unknown']);
const UA_OSES = new Set(['android', 'ios', 'windows', 'macos', 'linux', 'other', 'unknown']);
const UA_FORMS = new Set(['mobile', 'tablet', 'desktop', 'unknown']);

export interface ServerFrame { file: string; line: number; col: number }

export interface StoredClientError {
  fingerprint: string;
  kind: ErrorKind;
  name: string;
  cause: ErrorCause;
  context: ErrorContext;
  /** Código fechado (ex.: 42501, PGRST116) ou ''. Nunca texto. */
  code: string;
  frames: ServerFrame[];
  route: string;
  release: string;
  uaClass: string;
  viewportBucket: 'small' | 'medium' | 'large' | 'unknown';
  online: boolean;
  count: number;
}

/** Tetos (espelhados no SQL — mudar aqui exige mudar lá). */
export const CAPS = {
  maxBodyBytes: 32_768,
  maxEventsPerRequest: 10,
  maxFrames: 5,
  maxCountPerEvent: 100, // contribuição máxima p/ occurrences
  ipPerMinute: 60, // eventos/min por hash de IP (banco + pré-filtro memória)
  ipPerDay: 1_000,
  globalPerMinute: 600, // teto global persistente (banco, atômico)
  globalPerDay: 20_000,
  newFingerprintsPerDay: 2_000, // linhas novas/dia na tabela agregada
  distinctIpHashesPerDay: 5_000, // linhas de orçamento por IP/dia
  retentionDays: 14,
  budgetRetentionDays: 2,
} as const;

// Chaves aceitas no evento. O cliente atual envia só o payload wire
// v2 (toWireEvent: sem fingerprint/components/fn/minutos). Por
// compatibilidade, evento v1/v2 com `message`/`stack`/`components`/
// `fingerprint`/`firstSeenMinute`/`lastSeenMinute` é ACEITO e esses
// campos são DESCARTADOS sem leitura de conteúdo, nunca
// gravados/logados (contrato em docs/CONTRATO-SERVIDOR.md). Qualquer
// outra chave = schema fechado violado = requisição recusada (400).
const ALLOWED_EVENT_KEYS = new Set([
  'v', 'kind', 'name', 'cause', 'context', 'code', 'frames', 'route',
  'release', 'uaClass', 'viewportBucket', 'online', 'count',
  'firstSeenMinute', 'lastSeenMinute',
  'message', 'stack', 'components', 'fingerprint', // descartados
]);

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function closedName(raw: unknown): string {
  return typeof raw === 'string' && (ERROR_NAMES as readonly string[]).includes(raw)
    ? raw
    : 'Error';
}

function closedCode(raw: unknown): string {
  // Código de banco/API: alfanumérico curto. Sem espaço, sem @, sem ponto
  // de e-mail — não vira canal de texto.
  return typeof raw === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(raw) ? raw : '';
}

function closedFrames(raw: unknown): ServerFrame[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 10) return null;
  const out: ServerFrame[] = [];
  for (const f of raw.slice(0, CAPS.maxFrames)) {
    if (!isRecord(f)) return null;
    const keys = Object.keys(f);
    // Frame legado tinha `fn`: aceito e descartado. Outra chave = recusar.
    if (keys.some((k) => !['fn', 'file', 'line', 'col'].includes(k))) return null;
    const file = typeof f.file === 'string' ? f.file : '';
    // Só asset com hash do build (index-a1b2c3d4.js). Nome livre de
    // arquivo seria canal de texto; fora do padrão, frame cai.
    if (!/^[A-Za-z0-9_-]{1,40}-[A-Za-z0-9_-]{6,16}\.(?:js|mjs)$/.test(file)) continue;
    const line = f.line; const col = f.col;
    if (!Number.isInteger(line) || !Number.isInteger(col)) return null;
    if ((line as number) < 0 || (line as number) > 9_999_999) return null;
    if ((col as number) < 0 || (col as number) > 9_999_999) return null;
    out.push({ file, line: line as number, col: col as number });
  }
  return out;
}

function closedRoute(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 200) return '/';
  let path = raw;
  try { path = new URL(raw, 'https://fallou.invalid').pathname; }
  catch { path = raw.split(/[?#]/)[0]; }
  const segs = path.split('/').filter(Boolean).slice(0, 4).map((s) =>
    ROUTE_SEGMENTS.has(s) ? s : ':id');
  return '/' + segs.join('/');
}

function closedRelease(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown';
  const v = raw.trim();
  // Versão semver-ish ou commit hex curto. Nada de texto livre.
  if (/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]{1,20})?$/.test(v)) return v;
  if (/^[0-9a-f]{7,40}$/.test(v)) return v;
  return 'unknown';
}

function closedUaClass(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown/unknown/unknown';
  const [b, o, f] = raw.split('/');
  return UA_BROWSERS.has(b) && UA_OSES.has(o) && UA_FORMS.has(f)
    ? `${b}/${o}/${f}`
    : 'unknown/unknown/unknown';
}

/** cyrb53 (mesmo agrupamento do cliente, mas sobre campos fechados). */
export function fingerprintOf(parts: string[]): string {
  const input = parts.join('|');
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * Re-scrub zero-mensagem de UM evento. Retorna null se o schema
 * fechado for violado (tipo errado, chave extra, enum inválido em
 * kind). Enum secundário desconhecido degrada p/ valor neutro
 * (cause=unknown, context=outro) em vez de perder o erro.
 * Minutos do cliente são ignorados: o servidor usa o relógio dele
 * (first/last_seen = now() no banco) — sem correlação fina forjável.
 */
export function rescrubZeroMessage(raw: unknown): StoredClientError | null {
  if (!isRecord(raw)) return null;
  if (Object.keys(raw).some((k) => !ALLOWED_EVENT_KEYS.has(k))) return null;
  if (raw.v !== 1 && raw.v !== 2) return null;
  if (!(ERROR_KINDS as readonly string[]).includes(raw.kind as string)) return null;
  const kind = raw.kind as ErrorKind;
  const cause = (ERROR_CAUSES as readonly string[]).includes(raw.cause as string)
    ? (raw.cause as ErrorCause) : 'unknown';
  const context = (ERROR_CONTEXTS as readonly string[]).includes(raw.context as string)
    ? (raw.context as ErrorContext)
    : kind === 'db' ? 'db.other' as ErrorContext
    : kind === 'voice' ? 'voice.other' as ErrorContext
    : kind === 'toast' ? 'toast.error' as ErrorContext
    : kind === 'react' ? 'global.render' as ErrorContext
    : kind === 'unhandledrejection' ? 'global.unhandledrejection' as ErrorContext
    : 'global.window' as ErrorContext;
  if (raw.count !== undefined &&
      (!Number.isInteger(raw.count) || (raw.count as number) < 1 || (raw.count as number) > 1000)) {
    return null;
  }
  if (raw.online !== undefined && typeof raw.online !== 'boolean') return null;
  const frames = closedFrames(raw.frames);
  if (frames === null) return null;
  const name = closedName(raw.name);
  const code = closedCode(raw.code);
  const route = closedRoute(raw.route);
  const top = frames.slice(0, 3).map((f) => `${f.file}:${f.line}`).join(',');
  return {
    fingerprint: fingerprintOf([kind, name, cause, context, code, route, top]),
    kind, name, cause, context, code, frames, route,
    release: closedRelease(raw.release),
    uaClass: closedUaClass(raw.uaClass),
    viewportBucket:
      raw.viewportBucket === 'small' || raw.viewportBucket === 'medium' ||
      raw.viewportBucket === 'large' ? raw.viewportBucket : 'unknown',
    online: raw.online === true,
    count: Math.min((raw.count as number | undefined) ?? 1, CAPS.maxCountPerEvent),
  };
}

/** Corpo fechado: exatamente { events: [...] }, 1..10 eventos válidos. */
export function parseClientErrorBody(body: unknown): StoredClientError[] | null {
  if (!isRecord(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'events') return null;
  if (!Array.isArray(body.events) || body.events.length === 0 ||
      body.events.length > CAPS.maxEventsPerRequest) return null;
  const out: StoredClientError[] = [];
  for (const raw of body.events) {
    const ev = rescrubZeroMessage(raw);
    if (ev === null) return null; // um inválido derruba o lote (schema fechado)
    out.push(ev);
  }
  return out;
}

/** Predicado de purga (espelho do SQL, p/ teste de simulação). */
export function isPurgeable(lastSeenMs: number, nowMs: number): boolean {
  return lastSeenMs < nowMs - CAPS.retentionDays * 24 * 3600_000;
}
