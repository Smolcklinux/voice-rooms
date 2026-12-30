/**
 * Push híbrido Fallou (web + UnifiedPush no APK) — contrato puro,
 * sem imports, compartilhado por cliente (push.ts), servidor
 * (api/push.ts) e espelhado no service worker (public/sw.js, que
 * não importa módulos). Testável direto no Node.
 *
 * Regras que este módulo garante:
 * - Payload leva tipo/pet/url/tag + título/corpo GENÉRICOS do
 *   servidor. Texto de DM nunca entra na notificação (privacidade
 *   na tela bloqueada e no distribuidor UnifiedPush).
 * - Botão da notificação (Entrar/Responder) só aponta para URL
 *   INTERNA validada aqui — push nunca vira link externo/phishing.
 * - Lote 1 é SÓ FCM: normalize, entrega e SQL 104 só aceitam
 *   fcm.googleapis.com no canal unifiedpush (https, sem
 *   credencial na URL, porta vazia/443). Distribuidor externo
 *   (ntfy etc.) é recusado já no normalize — nada pendente
 *   fingindo que um dia salva sem desenho anti-SSRF próprio.
 * - Entrega web idem: host conhecido, sem credencial/porta
 *   arbitrária (linha legada não vira POST para porta estranha).
 */

export type PushChannel = 'web' | 'unifiedpush';
export type PushKind = 'follow' | 'gift' | 'invite' | 'message' | 'room-entry' | 'reward';
export type PushActionId = 'entrar' | 'responder';

/** Os 6 pets oficiais — nunca inventar pet novo no payload. */
export const PUSH_PET_IDS = [
  'astuto',
  'carismatico',
  'apaixonado',
  'energetico',
  'misterioso',
  'ousado',
] as const;
export type PushPetId = (typeof PUSH_PET_IDS)[number];

export function validPetId(raw: unknown): PushPetId | null {
  return typeof raw === 'string' &&
    (PUSH_PET_IDS as readonly string[]).includes(raw)
    ? (raw as PushPetId)
    : null;
}

const UID_RE = /^[1-9]\d{0,11}$/;
const ROOM_CODE_RE = /^[A-Za-z0-9]{6}$/;

/**
 * URL interna segura do toque/botão da notificação. Aceita só:
 *   /                      (início)
 *   /?sala=ABC123          (sala por código de convite)
 *   /?conversa=<uid>       (DM com a pessoa — botão Responder)
 *   /?dm=<uid>             (legado do servidor antigo -> conversa)
 *   /?perfil=<uid>         (perfil de quem seguiu)
 *   /?carteira=1           (Minha carteira — recompensa do painel)
 * Qualquer outra coisa (externa, //host, javascript:, parâmetro
 * extra, uid inválido) cai para '/'.
 */
export function safeInternalUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  if (raw === '/') return '/';
  let m = raw.match(/^\/?\?sala=([A-Za-z0-9]{6})$/);
  if (m) return `/?sala=${m[1].toUpperCase()}`;
  m = raw.match(/^\/?\?(?:conversa|dm)=([1-9]\d{0,11})$/);
  if (m) return `/?conversa=${m[1]}`;
  m = raw.match(/^\/?\?perfil=([1-9]\d{0,11})$/);
  if (m) return `/?perfil=${m[1]}`;
  if (/^\/?\?carteira=1$/.test(raw)) return '/?carteira=1';
  return '/';
}

/** UID da conversa pedida na URL (?conversa=UID, legado ?dm=UID). */
export function parseConversaUid(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('conversa') ?? params.get('dm');
    return raw && UID_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export interface PushAction {
  action: PushActionId;
  title: string;
  url: string;
}

/**
 * Botões conceituais da notificação: mensagem -> Responder (abre a
 * conversa); convite/entrada/presente/seguidor -> Entrar (abre a
 * sala/perfil/início da URL interna). A URL passa pela mesma
 * validação do toque — botão nunca aponta para fora do app.
 */
export function actionsForPush(type: PushKind, url: string): PushAction[] {
  const safe = safeInternalUrl(url);
  return type === 'message'
    ? [{ action: 'responder', title: 'Responder', url: safe }]
    : [{ action: 'entrar', title: 'Entrar', url: safe }];
}

export interface FallouPushPayload {
  title: string;
  body: string;
  /** Tipo do evento (follow|gift|invite|message|room-entry|reward). */
  type: PushKind;
  /** Mesmo valor em português, para o lado nativo/APK. */
  tipo: PushKind;
  /** Pet oficial de quem gerou o evento (ou null se desconhecido). */
  pet: PushPetId | null;
  url: string;
  tag: string;
  actions: PushAction[];
}

/**
 * Monta o payload final. Título/corpo são modelos fechados do
 * servidor (quem chama); aqui só entram validados e cortados.
 * Nenhum campo de texto livre do remetente atravessa.
 */
export function buildPushPayload(input: {
  type: PushKind;
  pet?: unknown;
  title: string;
  body: string;
  url: string;
  tag: string;
}): FallouPushPayload {
  const url = safeInternalUrl(input.url);
  return {
    title: String(input.title || 'Fallou').slice(0, 80),
    body: String(input.body || '').slice(0, 200),
    type: input.type,
    tipo: input.type,
    pet: validPetId(input.pet),
    url,
    tag: String(input.tag || `fallou-${input.type}`).slice(0, 60),
    actions: actionsForPush(input.type, url),
  };
}

/** Hosts Web Push conhecidos (navegador) — espelho da RPC 048/062. */
const WEB_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

function strictHttpsUrl(endpoint: unknown): URL | null {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return null;
  try {
    const u = new URL(endpoint);
    // Sem credencial embutida e sem porta arbitrária: só https
    // padrão (porta vazia ou 443 explícita).
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (u.port !== '' && u.port !== '443') return null;
    return u;
  } catch {
    return null;
  }
}

export function isKnownWebPushEndpoint(endpoint: unknown): boolean {
  const u = strictHttpsUrl(endpoint);
  if (!u) return false;
  const host = u.hostname.toLowerCase();
  return WEB_PUSH_HOSTS.has(host) || host.endsWith('.notify.windows.com');
}

/** Endpoint FCM (distribuidor embutido do APK / Web Push Chrome). */
export function isFcmPushEndpoint(endpoint: unknown): boolean {
  const u = strictHttpsUrl(endpoint);
  return u !== null && u.hostname.toLowerCase() === 'fcm.googleapis.com';
}

/**
 * O servidor pode entregar nesta inscrição? Lote 1: web só host
 * conhecido; unifiedpush só fcm.googleapis.com (distribuidor FCM
 * embutido). Distribuidor externo só com desenho anti-SSRF próprio.
 * Canal ausente/desconhecido = web (inscrições antigas).
 */
export function isDeliverablePushEndpoint(
  endpoint: unknown,
  channel: unknown,
): boolean {
  if (channel === 'unifiedpush') return isFcmPushEndpoint(endpoint);
  return isKnownWebPushEndpoint(endpoint);
}

export interface PushRegistration {
  endpoint: string;
  p256dh: string;
  auth: string;
  channel: PushChannel;
}

/**
 * Normaliza o registro que o lado nativo entrega à ponte React.
 * Aceita objeto {endpoint,p256dh,auth,channel?} ou posicional
 * (endpoint,p256dh,auth). Chaves nos mesmos limites da RPC
 * (p256dh 10–200, auth 5–100). Endpoint: unifiedpush SÓ
 * fcm.googleapis.com; web só host conhecido — os dois https,
 * sem credencial, porta vazia/443 (mesma regra da entrega e
 * do SQL 104). Inválido -> null (nada é salvo nem pendente).
 */
export function normalizeRegistration(
  input: unknown,
  p256dhArg?: unknown,
  authArg?: unknown,
): PushRegistration | null {
  const obj =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : { endpoint: input, p256dh: p256dhArg, auth: authArg };
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  const p256dh = typeof obj.p256dh === 'string' ? obj.p256dh.trim() : '';
  const auth = typeof obj.auth === 'string' ? obj.auth.trim() : '';
  const channel: PushChannel =
    obj.channel === 'web' ? 'web' : 'unifiedpush';
  const endpointOk =
    channel === 'unifiedpush'
      ? isFcmPushEndpoint(endpoint)
      : isKnownWebPushEndpoint(endpoint);
  if (!endpointOk) return null;
  if (p256dh.length < 10 || p256dh.length > 200) return null;
  if (auth.length < 5 || auth.length > 100) return null;
  return { endpoint, p256dh, auth, channel };
}

/**
 * URL de convite com código SÓ se a sala for pública e sem
 * senha (fiscal item 5): sala privada/com senha não entrega o
 * código de forma persistente no payload — cai para '/'.
 * Sala desconhecida/erro de leitura também cai para '/'.
 */
export function inviteRoomUrl(
  room: { is_public?: unknown; has_password?: unknown } | null | undefined,
  roomCode: unknown,
): string {
  const code = validRoomCode(roomCode);
  if (!code || !room) return '/';
  if (room.is_public !== true || room.has_password === true) return '/';
  return `/?sala=${code}`;
}

/** Código de sala válido para URL de convite (ou null). */
export function validRoomCode(raw: unknown): string | null {
  return typeof raw === 'string' && ROOM_CODE_RE.test(raw.trim())
    ? raw.trim().toUpperCase()
    : null;
}
