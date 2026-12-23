// Fallou — monitoramento de erros ZERO-MENSAGEM (integrado A+B, cliente).
//
// Condição 1 do fiscal: a mensagem do erro NÃO existe neste desenho —
// nem no payload, nem na tabela, nem no alerta. Não é "mensagem
// limpa": o campo não existe no tipo, no JSON, no SQL nem no contrato
// de alerta. Um nome solto, uma DM ou um token dentro de error.message
// não têm onde pousar, porque ninguém lê error.message para montar o
// evento (só, quando muito, para classificar a causa aqui dentro e
// descartar — mesmo padrão de classifyMomentCloudError/authFailureLog).
//
// O que sai do aparelho (payload WIRE, ver toWireEvent) é só lista
// fechada: v + kind + context (código fechado) + cause (enum fechado)
// + code sanitizado + classe do erro (allowlist) + frames
// arquivo:linha:coluna + rota-modelo fechada + release + classe do
// aparelho (uaClass) + faixa de tela + online + count.
// Nunca sai: mensagem, nome de função/componente React, minuto do
// cliente, fingerprint (só dedupe local; servidor recalcula), nome,
// e-mail, UID, foto, texto do usuário, token, URL/query, IP, UA
// completo, breadcrumb, console, corpo de rede, DOM.
//
// Arquivo PURO (sem DOM/rede). A ingestão do servidor revalida com
// serverContract.ts (cliente nunca é confiável); rescrubEvent aqui
// é a re-limpeza estrita v2 para uso local/teste.
// Sintaxe TS apagável: roda direto no Node nos testes.

export type ErrorKind =
  | 'window'
  | 'unhandledrejection'
  | 'react'
  | 'db'
  | 'voice'
  | 'toast';

/** Causa classificada — enum fechado, nunca texto livre. */
export type ErrorCause =
  | 'network'
  | 'rls-session'
  | 'server-rule'
  | 'invalid-uid'
  | 'invalid-media'
  | 'not-configured'
  | 'hidden'
  | 'permission'
  | 'not-connected'
  | 'rate-limited'
  | 'session-invalid'
  | 'unknown';

const CAUSES: ReadonlySet<string> = new Set<ErrorCause>([
  'network', 'rls-session', 'server-rule', 'invalid-uid', 'invalid-media',
  'not-configured', 'hidden', 'permission', 'not-connected', 'rate-limited',
  'session-invalid', 'unknown',
]);

export interface StackFrame {
  file: string;
  line: number;
  col: number;
}

/**
 * Evento v2 LOCAL. Repare: NÃO há `message`, `components`, `fn` nem
 * minuto do cliente — nem local, nem na fila, nem na rede. Se um dia
 * alguém quiser diagnóstico por mensagem/componente, isso é decisão
 * nova do Gabriel/fiscal com revisão de privacidade — não um campo a
 * mais neste tipo. `fingerprint` existe só para dedupe/fila locais;
 * quem atravessa a rede é o WireErrorEvent (sem fingerprint).
 */
export interface ScrubbedErrorEvent {
  v: 2;
  kind: ErrorKind;
  /** Código fechado do ponto de captura (ver mapas abaixo). */
  context: string;
  cause: ErrorCause;
  /** Código do servidor sanitizado ([A-Za-z0-9_]{1,16}) ou ''. */
  code: string;
  /** Classe do erro, só da allowlist KNOWN_ERROR_NAMES. */
  name: string;
  frames: StackFrame[];
  /** Rota-modelo fechada: '/', '/pn' ou '/outra'. */
  route: string;
  release: string;
  uaClass: string;
  viewportBucket: 'small' | 'medium' | 'large' | 'unknown';
  online: boolean;
  /** Só local (dedupe/fila). Nunca enviado: servidor recalcula. */
  fingerprint: string;
  count: number;
}

/** Payload que atravessa a rede: allowlist explícita, sem fingerprint. */
export type WireErrorEvent = Omit<ScrubbedErrorEvent, 'fingerprint'>;

/**
 * Único caminho local -> rede. Constrói campo a campo (nunca spread
 * do evento local): campo novo no tipo local não vaza por acidente.
 */
export function toWireEvent(event: ScrubbedErrorEvent): WireErrorEvent {
  return {
    v: event.v,
    kind: event.kind,
    context: event.context,
    cause: event.cause,
    code: event.code,
    name: event.name,
    frames: event.frames.map((f) => ({ file: f.file, line: f.line, col: f.col })),
    route: event.route,
    release: event.release,
    uaClass: event.uaClass,
    viewportBucket: event.viewportBucket,
    online: event.online,
    count: event.count,
  };
}

/* ------------------------------------------------------------------ */
/* Contextos fechados                                                  */
/* ------------------------------------------------------------------ */

/**
 * logDbError (src/lib/db.ts): o contexto já é frase fixa do código,
 * mas frase em português não vai para fora — vai o código fechado.
 * Mapa conferido contra a base por scripts/check-context-coverage.mjs:
 * todo literal de logDbError + labels dinâmicos conhecidos têm código;
 * contexto fora do mapa vira 'db.other' (nunca a frase crua).
 */
export const DB_CONTEXT_MAP: Readonly<Record<string, string>> = {
  'DMs não marcadas como lidas': 'db.dm-read-not-marked',
  'ID permanente da sala não conferido': 'db.room-code-not-checked',
  'ID permanente da sala não vinculado': 'db.room-code-not-bound',
  'aceite dos Termos não sincronizado': 'db.terms-accept-not-synced',
  'adoção de ID não marcada na nuvem': 'db.uid-adoption-not-marked',
  'alocação de UID recusada pela fronteira do UID 1': 'db.uid-alloc-owner-boundary',
  'alocação de UID recusada pelo servidor': 'db.uid-alloc-refused',
  'alocação de UID sem sessão verificada recusada': 'db.uid-alloc-unverified',
  'apagar Momento recusado': 'db.moment-delete-refused',
  'apagar sala pelo painel falhou': 'db.panel-room-delete-failed',
  'apelido não removido na nuvem': 'db.nickname-not-removed',
  'apelido não sincronizado': 'db.nickname-not-synced',
  'autores dos Momentos não carregaram': 'db.moment-authors-not-loaded',
  'bloqueio não sincronizado': 'db.block-not-synced',
  'busca de sala por código recusada pelo servidor': 'db.room-code-lookup-refused',
  'busca de usuários falhou': 'db.user-search-failed',
  'busca do painel recusada': 'db.panel-search-refused',
  'configuração da sala recusada pelo servidor': 'db.room-config-refused',
  'contatos não carregaram': 'db.contacts-not-loaded',
  'curtidas dos Momentos não carregaram': 'db.moment-likes-not-loaded',
  'desbloqueio não sincronizado': 'db.unblock-not-synced',
  'efeitos da sala não sincronizados': 'db.room-effects-not-synced',
  'ensureProfile: insert do perfil recusado': 'db.profile-insert-refused',
  'ensureProfile: register_profile recusado': 'db.profile-register-refused',
  'ensureProfile: register_profile sem resposta': 'db.profile-register-no-answer',
  'ensureProfile: update do perfil recusado': 'db.profile-update-refused',
  'ensureProfile: update de gênero recusado': 'db.profile-update-gender-refused',
  'ensureProfile: update de idade recusado': 'db.profile-update-age-refused',
  'ensureProfile: update de capa/assinatura/tags recusado': 'db.profile-update-cover-refused',
  'ensureProfile: update de pet/nascimento/país recusado': 'db.profile-update-pet-refused',
  'ensureProfile: update de aceite dos termos recusado': 'db.profile-update-terms-refused',
  'ensureProfile: update de visual vestido recusado': 'db.profile-update-look-refused',
  'entrada na sala recusada pelo servidor': 'db.room-join-refused',
  'estado de palco na presença não atualizado': 'db.stage-presence-not-updated',
  'exclusão da conversa recusada': 'db.dm-delete-refused',
  'exclusão de todas as DMs recusada': 'db.dm-delete-all-refused',
  'existência do perfil não conferida': 'db.profile-existence-not-checked',
  'follow não sincronizado': 'db.follow-not-synced',
  'gerar ID da sala falhou': 'db.room-code-generate-failed',
  'inscrição push não apagada': 'db.push-sub-not-deleted',
  'inscrição push não salva': 'db.push-sub-not-saved',
  'limpar canal oficial falhou': 'db.official-channel-clear-failed',
  'limpeza do chat da sala falhou': 'db.room-chat-clear-failed',
  'lista de salas recusada pelo servidor': 'db.room-list-refused',
  'mensagem recusada pelo servidor': 'db.message-refused',
  'motivo do banimento não conferido': 'db.ban-reason-not-checked',
  'nomes dos apoiadores não carregaram': 'db.supporter-names-not-loaded',
  'nomes/presença dos donos não carregaram': 'db.owner-presence-not-loaded',
  'ocultar/restaurar Momento recusado': 'db.moment-hide-refused',
  'ouro/XP não sincronizados': 'db.gold-xp-not-synced',
  'perfil próprio não conferido': 'db.own-profile-not-checked',
  'perfil: capa/assinatura/tags não sincronizado': 'db.profile-cover-not-synced',
  'perfil: pet/nascimento/país não sincronizado': 'db.profile-pet-not-synced',
  'perfil: visual vestido não sincronizado': 'db.profile-look-not-synced',
  'perfil: dados básicos não sincronizado': 'db.profile-basic-not-synced',
  'perfil: limpeza da remoção de foto não sincronizado': 'db.profile-photo-cleanup-not-synced',
  'perfil: gênero não sincronizado': 'db.profile-gender-not-synced',
  'perfil: idade não sincronizado': 'db.profile-age-not-synced',
  'perfil: TAG não sincronizado': 'db.profile-tag-not-synced',
  'pet/estrela dos contatos não carregaram': 'db.contact-pet-not-loaded',
  'preferências de notificação não sincronizadas': 'db.notif-prefs-not-synced',
  'presença das salas não carregou': 'db.rooms-presence-not-loaded',
  'presença na sala não registrada': 'db.room-presence-not-registered',
  'presença não atualizada': 'db.presence-not-updated',
  'presença não carregou': 'db.presence-not-loaded',
  'progresso do dia não sincronizado': 'db.daily-progress-not-synced',
  'salas participadas não carregaram': 'db.joined-rooms-not-loaded',
  'saída da sala não registrada': 'db.room-leave-not-registered',
  'saída da sala recusada pelo servidor': 'db.room-leave-refused',
  'sessão verificada não confirmada': 'db.verified-session-not-confirmed',
  'status da denúncia não atualizado': 'db.report-status-not-updated',
  'tranca de cadeira recusada pelo servidor': 'db.seat-lock-refused',
  'unfollow não sincronizado': 'db.unfollow-not-synced',
  'visual do pet não sincronizado': 'db.pet-look-not-synced',
  'visual vestido não sincronizado': 'db.look-not-synced',
  // roomModerationRpc: contexto chega por parâmetro, literais nos chamadores.
  'admin da sala recusado pelo servidor': 'db.room-admin-refused',
  'silêncio da sala recusado pelo servidor': 'db.room-mute-refused',
  'lista negra da sala recusada pelo servidor': 'db.room-blacklist-refused',
  // Pontos classificados fora de logDbError, mesma família (db.ts).
  'momento recusado pela nuvem': 'db.moment-insert-refused',
  'story recusado pela nuvem': 'db.story-insert-refused',
  'conferência de momento pendente truncada': 'db.moment-pending-truncated',
  'conferência de momento pendente falhou': 'db.moment-pending-check-failed',
  'criação da sala não gravada': 'db.room-create-not-saved',
  'ouro/XP inválido recusado': 'db.gold-xp-invalid',
};

export function mapDbContext(context: unknown): string {
  if (typeof context !== 'string') return 'db.other';
  return DB_CONTEXT_MAP[context] ?? 'db.other';
}

/** Voz: cada console.warn de voice-sdk vira um código fechado. */
export const VOICE_CONTEXTS: ReadonlySet<string> = new Set([
  'voice.seat-rpc-refused',
  'voice.peerjs-invite-unknown-sender',
  'voice.peerjs-seat-signal-failed',
  'voice.peerjs-seat-no-recipient',
  'voice.peerjs-invite-no-host',
  'voice.livekit-force-mute-failed',
  'voice.livekit-unpublish-mic',
  'voice.livekit-unpublish-camera',
  'voice.livekit-mic-toggle-failed',
  'voice.livekit-no-room',
  'voice.livekit-publish-failed',
  'voice.engine-switch-failed',
  'voice.send-no-engine',
  'voice.send-failed',
  'voice.broadcast-look-failed',
  'voice.fallback-failed',
  'voice.other',
  // Envio por label fechado (mapVoiceSendLabel): peerjs e motor geral.
  'voice.peerjs-send-chat', 'voice.peerjs-send-voice-message',
  'voice.peerjs-send-gift', 'voice.peerjs-send-reaction',
  'voice.peerjs-send-room-state', 'voice.peerjs-send-look',
  'voice.peerjs-send-host-mute', 'voice.peerjs-send-host-kick',
  'voice.peerjs-send-stage-remove', 'voice.peerjs-send-other',
  'voice.send-failed-chat', 'voice.send-failed-voice-message',
  'voice.send-failed-gift', 'voice.send-failed-reaction',
  'voice.send-failed-room-state', 'voice.send-failed-look',
  'voice.send-failed-host-mute', 'voice.send-failed-host-kick',
  'voice.send-failed-stage-remove', 'voice.send-failed-other',
]);

/** Labels fixos de envio (sendOrLog/sendOrWarn): label cru nunca sai. */
const VOICE_SEND_LABEL_MAP: Readonly<Record<string, string>> = {
  chat: 'chat',
  voz: 'voice-message',
  presente: 'gift',
  'reação': 'reaction',
  'estado da sala': 'room-state',
  visual: 'look',
  mutar: 'host-mute',
  expulsar: 'host-kick',
  'descer do palco': 'stage-remove',
};

export function mapVoiceSendLabel(label: unknown): string {
  if (typeof label !== 'string') return 'other';
  return VOICE_SEND_LABEL_MAP[label] ?? 'other';
}

export const TOAST_CONTEXTS: ReadonlySet<string> = new Set([
  'toast.error',
  'toast.error-update',
]);

const ALL_CONTEXTS: ReadonlySet<string> = new Set([
  'global.window',
  'global.unhandledrejection',
  'global.render',
  'db.other',
  ...Object.values(DB_CONTEXT_MAP),
  ...VOICE_CONTEXTS,
  ...TOAST_CONTEXTS,
]);

/** Contexto fora da lista fechada degrada para o genérico do kind. */
export function scrubContext(kind: ErrorKind, raw: unknown): string {
  if (typeof raw === 'string' && ALL_CONTEXTS.has(raw)) return raw;
  if (kind === 'db') return 'db.other';
  if (kind === 'voice') return 'voice.other';
  if (kind === 'toast') return 'toast.error';
  if (kind === 'react') return 'global.render';
  if (kind === 'unhandledrejection') return 'global.unhandledrejection';
  return 'global.window';
}

export function scrubCause(raw: unknown): ErrorCause {
  return typeof raw === 'string' && CAUSES.has(raw) ? (raw as ErrorCause) : 'unknown';
}

/** Mesmo critério de sanitizeMomentCloudCode: código de verdade ou nada. */
export function scrubCode(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) raw = String(Math.trunc(raw));
  return typeof raw === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(raw) ? raw : '';
}

/**
 * Classe do erro: allowlist, não identificador livre. Um erro com
 * name='MariaSilva' (nome solto) vira 'Error' — zero-mensagem também
 * vale para o nome da classe.
 */
const KNOWN_ERROR_NAMES: ReadonlySet<string> = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError',
  'URIError', 'EvalError', 'AggregateError', 'DOMException', 'AbortError',
  'NetworkError', 'NotAllowedError', 'NotFoundError', 'NotSupportedError',
  'InvalidStateError', 'SecurityError', 'QuotaExceededError', 'TimeoutError',
  'NonErrorRejection', 'PostgrestError', 'AuthError', 'LiveKitError',
]);

export function scrubErrorName(raw: unknown): string {
  return typeof raw === 'string' && KNOWN_ERROR_NAMES.has(raw) ? raw : 'Error';
}

/**
 * Classifica a causa a partir do erro SEM deixar a mensagem atravessar:
 * a mensagem só é lida aqui dentro (regex fechada) e descartada.
 * Para db, quem chama já passa a causa de classifyMomentCloudError —
 * esta função é para voz/global, onde não há classificador da casa.
 */
export function classifyCause(error: unknown): { cause: ErrorCause; code: string } {
  const e = (error ?? {}) as { code?: unknown; status?: unknown; message?: unknown; name?: unknown };
  const code = scrubCode(e.code) || scrubCode(e.status);
  const msg = `${typeof error === 'string' ? error : typeof e.message === 'string' ? e.message : ''} ${
    typeof e.name === 'string' ? e.name : ''
  }`.toLowerCase();
  if (/notallowed|permission|denied|not allowed|mic.*(negad|bloquead)/.test(msg)) {
    return { cause: 'permission', code };
  }
  if (/rate limit|too many/.test(msg) || code === '429') return { cause: 'rate-limited', code };
  if (/jwt|session|not authenticated|sessão|sessao/.test(msg)) {
    return { cause: 'session-invalid', code };
  }
  if (/failed to fetch|network|timeout|timed out|abort|offline|connection|load failed|websocket|disconnected|not connected|no room/.test(msg)) {
    return { cause: 'network', code };
  }
  if (code === '42501' || /row-level security|permission denied/.test(msg)) {
    return { cause: 'rls-session', code };
  }
  if (/^[0-9]{5}$/.test(code) || /^PGRST/.test(code)) return { cause: 'server-rule', code };
  return { cause: 'unknown', code };
}

/* ------------------------------------------------------------------ */
/* Frames / rota / release / aparelho                                  */
/* ------------------------------------------------------------------ */

const MAX_FRAMES = 10;

const FRAME_RE =
  /(?:at\s+)?(?:([A-Za-z_$][\w$.<> ]{0,80}?)\s+\()?([^\s()]+):(\d{1,7}):(\d{1,7})\)?/;

/** Stack -> frames mínimos: só arquivo:linha:coluna (fn nunca é lido). */
export function scrubStack(raw: unknown): StackFrame[] {
  if (typeof raw !== 'string') return [];
  const frames: StackFrame[] = [];
  for (const line of raw.split('\n').slice(0, 40)) {
    const m = FRAME_RE.exec(line.trim());
    if (!m) continue;
    const base = (m[2].split(/[?#]/)[0].split('/').pop() ?? '');
    if (!/^[\w.-]{1,80}\.(?:js|mjs|ts|tsx|jsx)$/.test(base)) continue;
    frames.push({
      file: base,
      line: Math.min(Number(m[3]) || 0, 9999999),
      col: Math.min(Number(m[4]) || 0, 9999999),
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames;
}

/**
 * Rota fechada: o Fallou é SPA de rota única (+ /pn). Qualquer outro
 * caminho vira '/outra' — segmento livre poderia ser @handle/código.
 */
export function scrubRoute(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return '/';
  let path = raw;
  try {
    path = new URL(raw, 'https://fallou.invalid').pathname;
  } catch {
    path = raw.split(/[?#]/)[0];
  }
  if (path === '/' || path === '') return '/';
  if (path === '/pn' || path.startsWith('/pn/')) return '/pn';
  return '/outra';
}

export function scrubRelease(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown';
  const v = raw.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(v) ? v : 'unknown';
}

export function uaClass(raw: unknown): string {
  if (typeof raw !== 'string' || raw === '') return 'unknown';
  const ua = raw.toLowerCase();
  const browser = ua.includes('edg/')
    ? 'edge'
    : ua.includes('opr/') || ua.includes('opera')
      ? 'opera'
      : ua.includes('firefox')
        ? 'firefox'
        : ua.includes('chrome') || ua.includes('chromium') || ua.includes('crios')
          ? 'chrome'
          : ua.includes('safari')
            ? 'safari'
            : 'other';
  const os = ua.includes('android')
    ? 'android'
    : ua.includes('iphone') || ua.includes('ipad') || ua.includes('ios')
      ? 'ios'
      : ua.includes('windows')
        ? 'windows'
        : ua.includes('mac os') || ua.includes('macintosh')
          ? 'macos'
          : ua.includes('linux')
            ? 'linux'
            : 'other';
  const form = /mobile|iphone|android.*mobile/.test(ua)
    ? 'mobile'
    : ua.includes('ipad') || ua.includes('tablet')
      ? 'tablet'
      : 'desktop';
  return `${browser}/${os}/${form}`;
}

export function viewportBucket(width: unknown): ScrubbedErrorEvent['viewportBucket'] {
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return 'unknown';
  if (width < 480) return 'small';
  if (width < 1024) return 'medium';
  return 'large';
}

/** cyrb53: hash rápido não-criptográfico, só agrupamento/dedupe. */
export function fingerprintOf(parts: string[]): string {
  const input = parts.join('|');
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

/* ------------------------------------------------------------------ */
/* Construção / re-limpeza                                             */
/* ------------------------------------------------------------------ */

export interface ClassifiedErrorInput {
  kind: ErrorKind;
  context?: unknown;
  cause?: unknown;
  code?: unknown;
  /** Classe do erro (allowlist). NUNCA a mensagem. */
  name?: unknown;
  stack?: unknown;
  route?: unknown;
  release?: unknown;
  userAgent?: unknown;
  viewportWidth?: unknown;
  online?: unknown;
}

const KINDS: ReadonlySet<string> = new Set<ErrorKind>([
  'window', 'unhandledrejection', 'react', 'db', 'voice', 'toast',
]);

/**
 * Ponto único de construção. Cliente e servidor passam por aqui.
 * Não existe parâmetro de mensagem: nem quem chama por engano
 * consegue mandar texto — o tipo não aceita e o runtime ignora.
 */
export function buildScrubbedEvent(input: ClassifiedErrorInput): ScrubbedErrorEvent {
  const kind: ErrorKind = KINDS.has(input.kind) ? input.kind : 'window';
  const context = scrubContext(kind, input.context);
  const cause = scrubCause(input.cause);
  const code = scrubCode(input.code);
  const name = scrubErrorName(input.name);
  const frames = scrubStack(input.stack);
  const route = scrubRoute(input.route);
  const release = scrubRelease(input.release);
  const topFrames = frames.slice(0, 3).map((f) => `${f.file}:${f.line}`).join(',');
  const fingerprint = fingerprintOf([kind, context, cause, code, name, topFrames, route]);
  return {
    v: 2,
    kind,
    context,
    cause,
    code,
    name,
    frames,
    route,
    release,
    uaClass: uaClass(input.userAgent),
    viewportBucket: viewportBucket(input.viewportWidth),
    online: input.online === true,
    fingerprint,
    count: 1,
  };
}

/**
 * Re-limpeza estrita de evento v2 (uso local/teste): reconstrói do
 * zero. Campo extra (inclusive `message`/`components`/`fn`/minutos
 * injetados por cliente adulterado) simplesmente não é lido.
 * v!=2 é recusado AQUI; a ingestão do servidor
 * (serverContract.rescrubZeroMessage, contrato autoritativo) aceita
 * v1/v2 e descarta os campos legados sem ler — ver
 * docs/CONTRATO-SERVIDOR.md. Nos dois caminhos nada disso é gravado.
 */
export function rescrubEvent(raw: unknown): ScrubbedErrorEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 2) return null;
  const framesText = Array.isArray(r.frames)
    ? r.frames
        .slice(0, MAX_FRAMES)
        .map((f) => {
          if (!f || typeof f !== 'object') return '';
          const fr = f as Record<string, unknown>;
          const file = typeof fr.file === 'string' ? fr.file : '';
          const line = typeof fr.line === 'number' ? fr.line : 0;
          const col = typeof fr.col === 'number' ? fr.col : 0;
          return `at (${file}:${line}:${col})`;
        })
        .join('\n')
    : '';
  const event = buildScrubbedEvent({
    kind: r.kind as ErrorKind,
    context: r.context,
    cause: r.cause,
    code: r.code,
    name: r.name,
    stack: framesText,
    route: r.route,
    release: r.release,
    userAgent: '',
    viewportWidth: undefined,
    online: r.online,
  });
  if (typeof r.uaClass === 'string' && /^[a-z]+\/[a-z]+\/(mobile|tablet|desktop)$/.test(r.uaClass)) {
    event.uaClass = r.uaClass;
  }
  if (r.viewportBucket === 'small' || r.viewportBucket === 'medium' || r.viewportBucket === 'large') {
    event.viewportBucket = r.viewportBucket;
  }
  const count = typeof r.count === 'number' && Number.isFinite(r.count) ? Math.floor(r.count) : 1;
  event.count = Math.min(Math.max(count, 1), 1000);
  return event;
}

/** Linha de console local segura (substitui e.message cru na voz/db). */
export function classifiedLogLine(context: string, cause: ErrorCause, code?: string): string {
  const c = scrubCode(code);
  return `[Fallou] ${context} causa=${cause}${c ? ` codigo=${c}` : ''}`;
}
