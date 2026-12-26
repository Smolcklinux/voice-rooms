import { findAccessory, sanitizeFrameForUid } from './accessories';
import { GIFT_CATALOG } from './gifts';
import { canModerateTarget, isOfficialOwnerUid, isRoomStateSenderAuthorized, type RoomAuthority } from './roomModeration';
import { appCloudinaryCloudName } from './cloudinary';
import { decodeUrlForMediaGate, hasDangerousMediaTransform, isAudioUrlString, isStoryPhotoUrlString, isVideoUrlString } from './momentSync';
import { avatarInitial, randomUid, type ChatMessage, type CinemaState, type GiftEvent, type PeerMeta, type PkState, type RoomCustomMessage } from './types';
import { GIFT_EVENT_MAX_AGE_MS, GIFT_EVENT_MAX_TOTAL, isOfficialName, safeDisplayName } from './giftGuard';
export { GiftComboAggregator, GiftWireGuard, GIFT_EVENT_MAX_AGE_MS, GIFT_EVENT_MAX_TOTAL, GIFT_HARD_CAP_PER_WINDOW, GIFT_RATE_WINDOW_MS, GIFT_VISUAL_BUDGET, isOfficialName, safeDisplayName } from './giftGuard';

/**
 * Validação de tudo que chega pelo wire da sala (PeerJS/LiveKit) ou da
 * nuvem e vai para a tela de outra pessoa.
 *
 * Teste de invasão 2026-12-12: antes as mensagens eram aceitas como
 * vieram (`JSON.parse(...) as WireMessage`) — dava para forjar remetente
 * (inclusive UID 1), preço de presente gigante/negativo (placar/PK),
 * TAG/moldura oficial, URL de imagem/áudio qualquer e texto gigante que
 * quebrava a sala da vítima. Aqui cada campo é conferido, cortado e,
 * quando possível, derivado do catálogo/remetente real da conexão.
 *
 * LOTE 3 (2026-12-14) — presente/PK/balão sem prova de pagamento:
 * o cliente honesto agora confere catálogo, quantidade inteira, total
 * (preço x qty), destinatário presente e diferente do remetente,
 * janela de tempo do evento, anti-replay por id de evento e taxa por
 * remetente com AGREGAÇÃO do combo rápido (excedente pago não some:
 * vira um evento somado). LIMITE FASE 2 (honesto): sem prova de
 * débito no servidor, cliente modificado ainda forja presente/PK/
 * balão sem pagar — o teto por evento e a taxa só limitam o estrago
 * visual/placar. Fechar de verdade exige o servidor debitar e emitir
 * o evento assinado (RPC transacional no Supabase: débito + registro
 * + broadcast, com idempotência por id de evento). Nada disso foi
 * inventado aqui: nenhum servidor novo neste lote.
 */

const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ANIMATED_EMOJI_IDS = new Set([
  '2764', '1f44d', '1f602', '1f62d', '1f621',
  '1f60d', '1f62e', '1f389', '1f525', '1f44f',
  '1f618', '1f917', '1f923', '1f973', '1f929', '1f60e', '1f631', '1f634',
  // Catálogo ampliado (2026-12-22): Animated Noto Emoji © Google, CC BY 4.0
  // — Dança/Festa/Risos/Amor/Reações, JSONs em public/animated-emoji/.
  '1f483', '1faa9', '1f3b6', '2728', '1f3b8', '1f941', '1f3ba', '1f3b7',
  '1f38a', '1f388', '1f942', '1f382',
  '1f604', '1f606', '1f609', '1f61c', '1f92a', '1f643',
  '1f496', '1f498', '1f970', '1f48b',
  '1f44e', '1f64c', '1f4aa', '1f914', '1f4af',
  // Enxerto Criador A (mesma licença CC BY 4.0).
  '1fa70', '1f381', '1f386', '1f31f', '1f308', '1f680', '1f37b', '1f600', '1f601', '1f60b', '1f644', '1f62c', '1f92d', '1f60a', '1f495', '1f493', '1f49e', '1f44c', '1f64f', '1f44b', '270c', '1f91f', '1f918', '1f91d', '2b50',
  // GIFs personalizados dos pets oficiais (RoomEmojis.tsx).
  'pet:beijinho-esquerda', 'pet:beijinho-direita',
  'pet:abraco-esquerda', 'pet:abraco-direita',
  'pet:dancando', 'pet:rindo', 'pet:apaixonado', 'pet:bravo',
  'pet:aplaudindo', 'pet:chorando-rindo', 'pet:surpreso', 'pet:dormindo',
  // Variantes do Fallou: arte oficial + movimento próprio, ID novo.
  'pet:dancando-giro', 'pet:dancando-pulo', 'pet:apaixonado-coracao',
  'pet:rindo-pulo', 'pet:aplaudindo-pulo', 'pet:surpreso-pulo',
  'pet:bravo-treme', 'pet:dormindo-balanco',
  'pet:chorando-rindo-giro', 'pet:apaixonado-giro',
  'pet:beijinho-coracao', 'pet:abraco-pulo',
]);
const DISPLAY_TAGS = new Set(['oficial', 'admin', 'staff', 'moderador', 'none']);

export function isValidUid(raw: unknown): raw is string {
  return typeof raw === 'string' && UID_RE.test(raw);
}

/** Texto seguro p/ exibição: sem controle/bidi, cortado no limite. */
export function cleanText(raw: unknown, max: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim()
    .slice(0, max);
  return clean || fallback;
}

export function safeColor(raw: unknown, fallback = '#8b5cf6'): string {
  return typeof raw === 'string' && COLOR_RE.test(raw.trim()) ? raw.trim() : fallback;
}

/**
 * URL de mídia só da cloud DO APP (V32): host res.cloudinary.com não
 * basta — outra cloud com `fetch` para terceiro virava proxy/pixel
 * de rastreio e `.svg` entrava fora da moderação. Exige caminho
 * /<cloud-do-app>/(image|video)/upload/<mídia>, sem segmento
 * `fetch`, sem extensão .svg/.svgz em nenhum segmento
 * (`foto.svg/extra` também cai), sem transformação
 * `f_svg`/`l_fetch:`/`fetch:` (SVG convertido e proxy de mídia de
 * terceiro), sem credencial, porta estranha, espaço/controle/
 * barra invertida nem encoding residual escondendo separador
 * (espelho do `falou_media_url_ok` da ponte 087). Esquema que não
 * é https (`data:`/`javascript:`/`blob:`...) nunca passa: o
 * parser + o protocolo conferido recusam. Foto do Google: só
 * *.googleusercontent.com, com as mesmas recusas. Quem decide o
 * TIPO é o gate de cada uso abaixo — foto, vídeo e áudio têm
 * gate próprio e nenhum empresta o do outro.
 */
function hasResidualMediaEncoding(pathname: string): boolean {
  // Depois de decodificar até estabilizar, ainda sobrar %XX de
  // separador/letra é encoding empilhado tentando esconder
  // extensão/transformação do gate (mesma lista do SQL 087).
  return /%(?:25|2c|2f|3a|5f|3b|3[0-9]|4[1-9a-f]|5[0-9a]|6[1-9a-f]|7[0-9a])/i
    .test(decodeUrlForMediaGate(pathname));
}

function isCleanMediaUrlString(raw: unknown): raw is string {
  return typeof raw === 'string'
    && raw.length > 0
    && raw.length <= 500
    && !/[\s\\\u0000-\u001F\u007F]/.test(raw);
}

function safeCloudinaryUrl(raw: unknown, kinds: string[]): string | undefined {
  if (!isCleanMediaUrlString(raw)) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    if (u.port && u.port !== '443') return undefined;
    if (u.hostname.toLowerCase() !== 'res.cloudinary.com') return undefined;
    if (hasResidualMediaEncoding(u.pathname)) return undefined;
    // Decode repetido por segmento: double encoding não esconde
    // fetch/svg (`%252ffetch%252f`, `foto%252esvg`, `foto.svg;.jpg`).
    const segments = u.pathname.split('/').filter(Boolean).map(
      (x) => decodeUrlForMediaGate(x).toLowerCase(),
    );
    if (segments[0] !== appCloudinaryCloudName().toLowerCase()) return undefined;
    if (!kinds.includes(segments[1] ?? '') || segments[2] !== 'upload') return undefined;
    // Upload sem mídia depois (`.../image/upload/`) não é mídia.
    if (segments.length < 4) return undefined;
    if (segments.some((x) => /(?:^|\/)fetch(?:[/:;?#]|$)/.test(x))) return undefined;
    if (segments.some((x) => /\.svgz?(?:[;?&]|$)/.test(x))) return undefined;
    if (hasDangerousMediaTransform(u.pathname)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

/**
 * FOTO estrita (avatar, capa, snapshot do Momento, story e
 * Momento `image`): só Cloudinary `image/upload` da cloud do app
 * ou foto do Google, e só foto de verdade
 * (`isStoryPhotoUrlString`): `video/upload` em qualquer forma,
 * `image/upload/clip.mp4`, `.mov`/`.webm` de vídeo, voz `.mp3`,
 * gif/svg, conversão `f_<não-foto>` (`f_mp4`/`f_gif`/`f_svg`),
 * `fetch`/`l_fetch:`, `data:`/`javascript:` e double encoding
 * não nascem, não persistem e não exibem como foto. Foto
 * legítima continua: `image/upload/w_800,c_limit/.../foto.jpg`
 * (com `f_auto`) e Google `.../a/foto=s512` passam.
 */
export function safeImageUrl(raw: unknown): string | undefined {
  const cloud = safeCloudinaryUrl(raw, ['image']);
  if (cloud) return isStoryPhotoUrlString(cloud) ? cloud : undefined;
  if (!isCleanMediaUrlString(raw)) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    if (u.port && u.port !== '443') return undefined;
    const host = u.hostname.toLowerCase();
    if (host !== 'googleusercontent.com' && !host.endsWith('.googleusercontent.com')) return undefined;
    if (u.pathname.length < 2) return undefined;
    if (hasResidualMediaEncoding(u.pathname)) return undefined;
    const safe = u.toString();
    return isStoryPhotoUrlString(safe) ? safe : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Foto de story: o mesmo gate de foto estrita acima — story,
 * avatar e capa compartilham a regra (espelho do
 * `falou_safe_image_url`/`falou_story_photo_ok` da ponte 087).
 */
export function safeStoryPhotoUrl(raw: unknown): string | undefined {
  return safeImageUrl(raw);
}

/**
 * Vídeo de Momento: só Cloudinary `video/upload` da cloud do app
 * com extensão de vídeo ou conversão `f_<vídeo>`
 * (`isVideoUrlString`, espelho do `falou_video_url_ok`).
 * Foto `image/upload`/`.jpg` e voz `.mp3`/`f_mp3` disfarçadas de
 * `media_type='video'` não passam; `webm` ambíguo vale aqui
 * porque o tipo declarado é vídeo.
 */
export function safeVideoUrl(raw: unknown): string | undefined {
  const safe = safeCloudinaryUrl(raw, ['video']);
  return safe && isVideoUrlString(safe) ? safe : undefined;
}

/**
 * Áudio de voz (Momento `audio` e mensagem de voz): só
 * Cloudinary `video/upload` da cloud do app com extensão de
 * áudio ou conversão `f_<áudio>` (`isAudioUrlString`, espelho do
 * `falou_audio_url_ok`). Sem fallback para foto nem para mp4:
 * `.mp4`/`.mov`/`f_mp4` e `.jpg` não passam como áudio; `webm`
 * ambíguo vale aqui porque o tipo declarado é áudio.
 */
export function safeAudioUrl(raw: unknown): string | undefined {
  const safe = safeCloudinaryUrl(raw, ['video']);
  return safe && isAudioUrlString(safe) ? safe : undefined;
}

/**
 * Dispatch único da mídia do Momento pelo tipo DECLARADO
 * (espelho do `falou_moment_media_ok` da ponte 087): image =
 * foto estrita, video = vídeo, audio = voz, text = sem mídia.
 * Criação, espelho local e leitura usam este helper — nenhum
 * caminho empresta o gate de outro tipo nem faz fallback.
 */
export function safeMomentMediaUrl(
  raw: unknown,
  mediaType: 'image' | 'video' | 'audio' | 'text' | undefined,
): string | undefined {
  switch (mediaType) {
    case 'image': return safeStoryPhotoUrl(raw);
    case 'video': return safeVideoUrl(raw);
    case 'audio': return safeAudioUrl(raw);
    default: return undefined;
  }
}

function accessoryId(category: string, raw: unknown): string | undefined {
  return typeof raw === 'string' && findAccessory(category, raw) ? raw : undefined;
}

function clampAt(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  const now = Date.now();
  if (!Number.isFinite(n) || n <= 0 || n > now + 5 * 60_000) return now;
  return n;
}

function cleanId(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : randomUid();
}

/** Meta de participante vinda do wire: null = descartar a mensagem. */
export function sanitizePeerMeta(raw: unknown, peerId: string): PeerMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!isValidUid(m.uid)) return null;
  const uid = m.uid;
  const name = safeDisplayName(m.name, uid, 20);
  const seatRaw = Number(m.seat);
  return {
    peerId,
    uid,
    name,
    avatar: avatarInitial(name),
    avatarUrl: safeImageUrl(m.avatarUrl),
    color: safeColor(m.color),
    isHost: m.isHost === true,
    seat: Number.isInteger(seatRaw) ? Math.min(100, Math.max(0, seatRaw)) : 8,
    onStage: m.onStage === true,
    micOn: m.micOn === true,
    entryEffect: accessoryId('entry', m.entryEffect),
    frame: sanitizeFrameForUid(uid, typeof m.frame === 'string' ? m.frame : undefined),
    bubble: accessoryId('bubble', m.bubble),
    displayTag:
      uid === '1' && typeof m.displayTag === 'string' && DISPLAY_TAGS.has(m.displayTag)
        ? m.displayTag
        : undefined,
    wave: accessoryId('wave', m.wave),
  };
}

/** Visual equipado ('look') conferido contra o catálogo e o UID dono. */
export function sanitizeLook(
  raw: Record<string, unknown>,
  uid: string,
): { frame?: string; bubble?: string; displayTag?: string; wave?: string; entryEffect?: string } {
  return {
    frame: sanitizeFrameForUid(uid, typeof raw.frame === 'string' ? raw.frame : undefined),
    bubble: accessoryId('bubble', raw.bubble),
    displayTag:
      uid === '1' && typeof raw.displayTag === 'string' && DISPLAY_TAGS.has(raw.displayTag)
        ? raw.displayTag
        : undefined,
    wave: accessoryId('wave', raw.wave),
    entryEffect: accessoryId('entry', raw.entryEffect),
  };
}

/**
 * Mensagem de chat do wire: remetente, nome, cor e UID vêm do participante
 * real da conexão — nunca do que a mensagem alega. Sem remetente conhecido,
 * descarta (null).
 */
export function sanitizeChatMessage(raw: unknown, sender: PeerMeta | undefined): ChatMessage | null {
  if (!sender || !raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const audioUrl = safeAudioUrl(m.audioUrl);
  const text = cleanText(m.text, 200);
  if (!text && !audioUrl) return null;
  // Nível declarado no wire: só inteiro de verdade dentro da faixa
  // exibível (1–100). Fora da faixa/tipo não vira teto em silêncio —
  // some o selo. Prova de nível é do servidor (Fase 2); aqui só a faixa.
  const level =
    typeof m.level === 'number' && Number.isInteger(m.level) && m.level >= 1 && m.level <= 100
      ? m.level
      : undefined;
  const durationRaw = Number(m.audioDuration);
  return {
    id: cleanId(m.id),
    from: sender.name,
    avatar: sender.avatar,
    color: sender.color,
    text,
    at: clampAt(m.at),
    audioUrl,
    audioDuration:
      audioUrl && Number.isFinite(durationRaw)
        ? Math.min(120, Math.max(0, Math.round(durationRaw)))
        : undefined,
    uid: sender.uid,
    level,
    bubble: accessoryId('bubble', m.bubble) ?? sender.bubble,
  };
}

/**
 * Presente do wire: nome/ícone/preço vêm do catálogo pelo giftId; remetente
 * é o participante real da conexão; destinatário precisa estar na sala.
 * Preço forjado, giftId inventado ou destinatário fantasma = descarte.
 */
export function sanitizeGiftEvent(
  raw: unknown,
  senderPeerId: string,
  sender: PeerMeta | undefined,
  target: PeerMeta | undefined,
  now = Date.now(),
): GiftEvent | null {
  if (!sender || !target || !raw || typeof raw !== 'object') return null;
  // Presente para si mesmo não existe na interface; forjado, cai.
  if (sender.uid === target.uid || senderPeerId === target.peerId) return null;
  const e = raw as Record<string, unknown>;
  const def = GIFT_CATALOG.find((g) => g.id === e.giftId);
  if (!def) return null;
  // Trava de nível (Aristocracia) quando o dado viaja no evento/meta:
  // presente exclusivo com nível declarado abaixo do exigido (ou nível
  // malformado) cai. Sem o dado, o cliente honesto atual não o envia —
  // não inventamos prova aqui; a trava com prova é do servidor (Fase 2,
  // débito + nível conferidos na RPC do presente).
  const lockLevel = def.minWealthLevel ?? 0;
  if (lockLevel > 0) {
    const declared =
      e.wealthLevel ?? e.fromWealthLevel ?? e.aristocracyLevel ??
      (sender as unknown as Record<string, unknown>).wealthLevel;
    if (
      declared !== undefined &&
      (typeof declared !== 'number' ||
        !Number.isInteger(declared) ||
        declared < lockLevel ||
        declared > 100)
    ) {
      return null;
    }
  }
  // Id de evento obrigatório e bem-formado: sem ele não há anti-replay
  // (antes cleanId inventava um id novo e o replay passava como novo).
  if (typeof e.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(e.id)) return null;
  // Quantidade inteira de verdade (1..100, as opções da galeria):
  // 10000, 1.5 ou "10" não viram 100/1 em silêncio.
  if (typeof e.qty !== 'undefined' && (!Number.isInteger(e.qty) || (e.qty as number) < 1 || (e.qty as number) > 100)) return null;
  const qty = typeof e.qty === 'number' ? e.qty : 1;
  // Total conferido contra o catálogo: preço forjado ou total que não
  // fecha (preço x qty) descarta o evento inteiro.
  const total = def.price * qty;
  if (typeof e.price !== 'undefined' && e.price !== def.price) return null;
  if (typeof e.total !== 'undefined' && e.total !== total) return null;
  if (total > GIFT_EVENT_MAX_TOTAL) return null;
  // Janela de tempo: evento velho (replay de ontem) ou do futuro cai.
  const at = typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : 0;
  if (!at || now - at > GIFT_EVENT_MAX_AGE_MS || at - now > 30_000) return null;
  return {
    id: e.id,
    giftId: def.id,
    icon: def.icon,
    giftName: def.name,
    price: def.price,
    fromName: sender.name,
    fromAvatar: sender.avatar,
    fromPeerId: senderPeerId,
    toName: target.name,
    toPeerId: target.peerId,
    at,
    qty,
    total,
    // Prova do servidor (065) só viaja se for UUID de verdade; a
    // conferência é do gift_event_verify em quem recebe (voice.ts).
    serverEventId:
      typeof e.serverEventId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        e.serverEventId,
      )
        ? e.serverEventId
        : undefined,
  };
}

/** Reação: emoji curto, animação só do catálogo, remetente real. */
export function sanitizeReaction(
  raw: Record<string, unknown>,
  senderPeerId: string,
  sender: PeerMeta | undefined,
): { emoji: string; fromName: string; fromPeerId: string; animId?: string } | null {
  if (!sender) return null;
  const emoji = cleanText(raw.emoji, 16);
  if (!emoji) return null;
  const animId = typeof raw.animId === 'string' && ANIMATED_EMOJI_IDS.has(raw.animId) ? raw.animId : undefined;
  return { emoji, fromName: sender.name, fromPeerId: senderPeerId, animId };
}

const SEAT_THEMES = new Set(['padrao', 'ouro', 'neon', 'rosa']);
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

function boundedInt(raw: unknown, min: number, max: number): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}


function boundedNum(raw: unknown, min: number, max: number): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** Estado do PK vindo do wire: tudo limitado; placar absurdo é descartado. */
function sanitizePkState(raw: unknown): PkState | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const team = (v: unknown) => {
    if (!v || typeof v !== 'object') return null;
    const t = v as Record<string, unknown>;
    return isValidUid(t.uid) ? { uid: t.uid, name: safeDisplayName(t.name, t.uid, 20) } : null;
  };
  const teamA = team(m.teamA);
  const teamB = team(m.teamB);
  const durationMin = boundedInt(m.durationMin, 1, 30);
  const scoreA = boundedInt(m.scoreA, 0, 100_000_000);
  const scoreB = boundedInt(m.scoreB, 0, 100_000_000);
  if (!teamA || !teamB || teamA.uid === teamB.uid || durationMin === null || ![5, 10, 20, 30].includes(durationMin)) return null;
  if (scoreA === null || scoreB === null || typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(m.id)) return null;
  const now = Date.now();
  const startedAt = boundedNum(m.startedAt, now - 2 * 3600_000, now + 5 * 60_000);
  const endsAt = boundedNum(m.endsAt, now - 2 * 3600_000, now + 35 * 60_000);
  const luckyStartsAt = boundedNum(m.luckyStartsAt, now - 2 * 3600_000, now + 35 * 60_000);
  const luckyEndsAt = boundedNum(m.luckyEndsAt, now - 2 * 3600_000, now + 35 * 60_000);
  if (startedAt === null || endsAt === null || luckyStartsAt === null || luckyEndsAt === null || endsAt <= startedAt) return null;
  const contributors = Array.isArray(m.contributors)
    ? m.contributors
        .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
        .filter((c) => isValidUid(c.uid) && (c.team === 'a' || c.team === 'b'))
        .map((c) => ({
          uid: c.uid as string,
          name: safeDisplayName(c.name, c.uid as string, 20),
          team: c.team as 'a' | 'b',
          points: boundedInt(c.points, 0, 100_000_000) ?? 0,
        }))
        .slice(0, 20)
    : [];
  const finished = m.finished === true;
  const winner = !finished
    ? null
    : m.winner === 'a' || m.winner === 'b' || m.winner === 'draw'
      ? m.winner
      : scoreA === scoreB ? 'draw' : scoreA > scoreB ? 'a' : 'b';
  return {
    id: m.id,
    startedAt,
    endsAt,
    durationMin,
    punishment: cleanText(m.punishment, 80),
    teamA,
    teamB,
    scoreA,
    scoreB,
    contributors,
    luckyStartsAt,
    luckyEndsAt,
    finished,
    winner,
    authorityUid: isValidUid(m.authorityUid) ? m.authorityUid : undefined,
    authorityEpoch: boundedInt(m.authorityEpoch, 0, 1000) ?? 0,
    // PK do servidor (073): só o id viaja como referência; placar e
    // vencedor são buscados no room_pk_score, nunca aceitos do fio.
    serverPkId:
      typeof m.serverPkId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.serverPkId)
        ? m.serverPkId
        : undefined,
  };
}

/** Estado do cinema vindo do wire: vídeo/fila só com IDs válidos do YouTube. */
function sanitizeCinemaState(raw: unknown): CinemaState | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.videoId !== 'string' || !YOUTUBE_ID_RE.test(m.videoId)) return null;
  const positionSec = boundedNum(m.positionSec, 0, 12 * 3600);
  if (positionSec === null || typeof m.playing !== 'boolean' || !isValidUid(m.controllerUid)) return null;
  const queue = Array.isArray(m.queue)
    ? m.queue
        .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
        .filter((v) => typeof v.videoId === 'string' && YOUTUBE_ID_RE.test(v.videoId))
        .map((v) => ({ videoId: v.videoId as string, title: cleanText(v.title, 80, 'Vídeo da fila') }))
        .slice(0, 20)
    : [];
  return {
    videoId: m.videoId,
    title: cleanText(m.title, 80, 'Vídeo da sala'),
    playing: m.playing,
    positionSec,
    updatedAt: clampAt(m.updatedAt),
    queue,
    controllerUid: m.controllerUid,
  };
}

/**
 * Mensagem "custom" da sala: antes era repassada crua para a tela —
 * qualquer participante mandava room-blacklist/room-mute/cinema/youtube
 * com valores absurdos (vídeo com ID forjado, blacklist gigante, saco da
 * sorte de 999999 ouros, resultado forjado). Aqui o formato é conferido,
 * os valores são limitados e a identidade (uid/nome) vem do remetente
 * real da conexão, nunca do que a mensagem alega. Quem pode mandar cada
 * tipo (dono/admin da sala) é conferido na tela com o senderUid.
 */
export function sanitizeCustomMessage(
  raw: unknown,
  senderUid: string,
  senderName: string,
  auth?: RoomAuthority,
): RoomCustomMessage | null {
  if (!raw || typeof raw !== 'object' || !isValidUid(senderUid)) return null;
  const m = raw as Record<string, unknown>;
  const name = cleanText(senderName, 20, 'Usuário');
  // Estado da sala só de quem tem poder sobre ele (dono/admin/UID 1),
  // quando a autoridade da sala já é conhecida neste aparelho. Sem
  // autoridade conhecida, a tela ainda confere no recebimento.
  if (
    auth &&
    (auth.hostUid || auth.adminsKnown || auth.official) &&
    typeof m.kind === 'string' &&
    !isRoomStateSenderAuthorized(m.kind, senderUid, auth)
  ) {
    return null;
  }
  // Dono da sala protegido: admin não muta/bane o dono (só UID 1).
  const hostProtected = (uid: unknown): boolean =>
    (Boolean(auth?.hostUid) && uid === String(auth?.hostUid) && senderUid !== '1')
    || Boolean(auth?.official && isOfficialOwnerUid(uid as string) && senderUid !== '1');
  // Oficial: mute/ban/desmute/desbanir só vale no alvo que o
  // remetente pode moderar pela hierarquia (4–10 alvo >=11;
  // 11–50 alvo >50; 2/3 nunca um no outro; revogado conhecido
  // já caiu em isRoomStateSenderAuthorized acima). Entrada fora
  // da hierarquia é descartada, o resto da lista continua.
  const targetOk = (uid: unknown): boolean =>
    !auth?.official
    || (typeof uid === 'string' && canModerateTarget(senderUid, uid, auth));
  switch (m.kind) {
    case 'room-admins': {
      // Sala oficial não tem admin nomeado: a mensagem não promete
      // admin nenhum e é descartada inteira.
      if (auth?.official) return null;
      if (!Array.isArray(m.uids)) return null;
      // UID 1 nunca é "admin da sala": ele é o dono do app, acima da
      // sala — entrar na lista o rebaixaria a admin comum e abriria
      // caminho para mutar/descer o UID 1 pela lista.
      const uids = [...new Set(m.uids.filter((u): u is string => isValidUid(u) && u !== '1' && !(auth?.official && isOfficialOwnerUid(u))))].slice(0, 20);
      return { kind: 'room-admins', uids };
    }
    case 'seat-count': {
      // Oficial é sempre 15: contagem menor vinda do fio não encolhe a sala.
      if (auth?.official) return { kind: 'seat-count', count: 15 };
      const count = boundedInt(m.count, 1, 15);
      return count !== null && [4, 8, 12, 15].includes(count) ? { kind: 'seat-count', count } : null;
    }
    case 'youtube': {
      if (typeof m.videoId !== 'string' || !YOUTUBE_ID_RE.test(m.videoId)) return null;
      return { kind: 'youtube', videoId: m.videoId, title: cleanText(m.title, 80, 'Vídeo da sala'), startedAt: clampAt(m.startedAt) };
    }
    case 'wheel': {
      if (!Array.isArray(m.names)) return null;
      const names = m.names.map((n) => (isOfficialName(n) ? 'Usuário' : cleanText(n, 20))).filter(Boolean).slice(0, 30);
      // Vencedor passa pelo mesmo filtro dos nomes: "Fallou Oficial"
      // forjado vira "Usuário" — e só vale se estiver na lista da
      // roleta (resultado inventado fora da lista cai).
      const winner = isOfficialName(m.winner) ? 'Usuário' : cleanText(m.winner, 20);
      // spinId do servidor (072): sem ele nao ha prova do sorteio e
      // a roleta nao abre — vencedor escolhido no aparelho nao vale.
      const spinId = typeof m.spinId === 'string'
        && /^[0-9a-fA-F-]{36}$/.test(m.spinId) ? m.spinId : null;
      return names.length > 0 && winner && names.includes(winner) && spinId
        ? { kind: 'wheel', names, winner, spinId }
        : null;
    }
    case 'bullet': {
      const text = cleanText(m.text, 60);
      return text ? { kind: 'bullet', text, name } : null;
    }
    case 'seat-theme':
      return typeof m.theme === 'string' && SEAT_THEMES.has(m.theme)
        ? { kind: 'seat-theme', theme: m.theme }
        : null;
    case 'cinema':
      return typeof m.on === 'boolean' ? { kind: 'cinema', on: m.on } : null;
    case 'pk-state': {
      if (m.state === null) return { kind: 'pk-state', state: null };
      const state = sanitizePkState(m.state);
      return state ? { kind: 'pk-state', state } : null;
    }
    case 'cinema-state': {
      if (m.state === null) return { kind: 'cinema-state', state: null };
      const state = sanitizeCinemaState(m.state);
      return state ? { kind: 'cinema-state', state } : null;
    }
    case 'room-blacklist': {
      if (!Array.isArray(m.list)) return null;
      const now = Date.now();
      const list = m.list
        .filter((b): b is Record<string, unknown> => !!b && typeof b === 'object')
        .filter((b) => isValidUid(b.uid) && b.uid !== '1' && !hostProtected(b.uid) && targetOk(b.uid))
        .map((b) => ({
          uid: b.uid as string,
          name: cleanText(b.name, 20, 'Usuário'),
          until: Math.min(Math.max(Number(b.until) || 0, 0), now + 31 * 86_400_000),
        }))
        .filter((b) => b.until > now)
        .slice(0, 100);
      return { kind: 'room-blacklist', list };
    }
    case 'locked-seats': {
      if (!Array.isArray(m.seats)) return null;
      const seats = [...new Set(m.seats.filter((s): s is number => Number.isInteger(s) && s >= 0 && s <= 14))].slice(0, 15);
      return { kind: 'locked-seats', seats };
    }
    case 'room-unban':
      return isValidUid(m.uid) && m.uid !== '1' && !hostProtected(m.uid) && targetOk(m.uid) ? { kind: 'room-unban', uid: m.uid } : null;
    case 'room-mute':
      return isValidUid(m.uid) && m.uid !== '1' && !hostProtected(m.uid) && targetOk(m.uid) && typeof m.muted === 'boolean'
        ? { kind: 'room-mute', uid: m.uid, muted: m.muted }
        : null;
    case 'room-mutes': {
      if (!Array.isArray(m.uids)) return null;
      const uids = [...new Set(m.uids.filter((u): u is string => isValidUid(u) && u !== '1' && !hostProtected(u) && targetOk(u)))].slice(0, 100);
      return { kind: 'room-mutes', uids };
    }
    case 'stage-mode':
      return typeof m.inviteOnly === 'boolean' ? { kind: 'stage-mode', inviteOnly: m.inviteOnly } : null;
    case 'ludo-state': {
      // Estado do jogo: objeto limitado (o motor já limita o payload);
      // a autorização (só o dono da sala) é conferida na tela.
      if (!m.state || typeof m.state !== 'object' || Array.isArray(m.state)) return null;
      try {
        if (JSON.stringify(m.state).length > 8192) return null;
      } catch { return null; }
      return { kind: 'ludo-state', state: m.state };
    }
    case 'ludo-lobby-state': {
      // Estado das cadeirinhas: objeto limitado; só o dono publica
      // (conferido na tela com hostUid do estado + remetente).
      if (m.state === null) return { kind: 'ludo-lobby-state', state: null };
      if (!m.state || typeof m.state !== 'object' || Array.isArray(m.state)) return null;
      try {
        if (JSON.stringify(m.state).length > 4096) return null;
      } catch { return null; }
      return { kind: 'ludo-lobby-state', state: m.state };
    }
    case 'ludo-lobby-sit': {
      const seat = boundedInt(m.seat, 0, 3);
      return seat === null ? null : { kind: 'ludo-lobby-sit', uid: senderUid, seat };
    }
    case 'ludo-lobby-leave':
      return { kind: 'ludo-lobby-leave', uid: senderUid };
    case 'ludo-lobby-invite':
      // uid aqui é o CONVIDADO; quem convida é o remetente real e a
      // tela só aceita convite vindo do dono da sala.
      return isValidUid(m.uid) ? { kind: 'ludo-lobby-invite', uid: m.uid } : null;
    case 'ludo-lobby-accept':
      return { kind: 'ludo-lobby-accept', uid: senderUid };
    case 'ludo-lobby-decline':
      return { kind: 'ludo-lobby-decline', uid: senderUid };
    case 'ludo-lobby-want':
      return { kind: 'ludo-lobby-want', uid: senderUid };
    case 'ludo-lobby-unwant':
      return { kind: 'ludo-lobby-unwant', uid: senderUid };
    case 'domino-ping': {
      // Ping sem dado: qualquer campo extra é descartado; o estado
      // de verdade é relido do servidor (redigido por pessoa).
      const event = m.event === 'start' || m.event === 'hand_end' ? m.event : 'action';
      return { kind: 'domino-ping', event };
    }
    case 'ludo-roll':
      return { kind: 'ludo-roll', uid: senderUid };
    case 'ludo-move': {
      const token = boundedInt(m.token, 0, 3);
      return token === null ? null : { kind: 'ludo-move', uid: senderUid, token };
    }
    case 'ludo-quit':
      return { kind: 'ludo-quit', uid: senderUid };
    case 'ludo-close':
      return { kind: 'ludo-close' };
    case 'lucky-bag': {
      // Teto da interface (opções da tela: 100/500/1.000 ouros, até
      // 10 partes). Antes aceitava 100.000 e o resultado forjado
      // cunhava ouro na conta de quem recebia. Prova de débito do
      // remetente no servidor é Fase 2; aqui só o teto, e na tela
      // dedupe por saco + teto diário + nunca o próprio remetente.
      const total = boundedInt(m.total, 1, 1000);
      const parts = boundedInt(m.parts, 1, 10);
      if (total === null || parts === null || parts > total) return null;
      if (typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.id)) return null;
      // Partes pré-comprometidas (lote 3): a divisão nasce com o saco e
      // soma exatamente o total. Se quem mandou sair, um sucessor
      // determinístico distribui ESTAS partes — resultado garantido
      // sem inventar valor. Saco de cliente antigo (sem shares) ainda
      // vale, distribuído só por quem mandou.
      let shares: number[] | undefined;
      if (typeof m.shares !== 'undefined') {
        if (!Array.isArray(m.shares) || m.shares.length !== parts) return null;
        if (!m.shares.every((v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= total)) return null;
        if ((m.shares as number[]).reduce((a, b) => a + b, 0) !== total) return null;
        shares = [...(m.shares as number[])];
      }
      const nowMs = Date.now();
      const expiresAt = boundedNum(m.expiresAt, nowMs - 5 * 60_000, nowMs + 10 * 60_000) ?? nowMs + 90_000;
      return { kind: 'lucky-bag', id: m.id, fromUid: senderUid, fromName: name, total, parts, shares, expiresAt };
    }
    case 'lucky-grab':
      return typeof m.bagId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(m.bagId)
        ? { kind: 'lucky-grab', bagId: m.bagId, uid: senderUid, name }
        : null;
    case 'lucky-result': {
      // Resultado nunca passa do maior saco da interface (1.000); a
      // tela ainda confere saco vigente, total do saco, remetente
      // diferente de quem credita e que a pessoa pegou o saco.
      const amount = boundedInt(m.amount, 1, 1000);
      if (amount === null || !isValidUid(m.uid)) return null;
      if (typeof m.bagId !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.bagId)) return null;
      const shareIndex = boundedInt(m.shareIndex, 0, 9);
      return { kind: 'lucky-result', bagId: m.bagId, uid: m.uid, amount, shareIndex: shareIndex ?? undefined };
    }
    case 'lucky-expired': {
      const refunded = boundedInt(m.refunded, 0, 1000);
      if (refunded === null || typeof m.bagId !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.bagId)) return null;
      return { kind: 'lucky-expired', bagId: m.bagId, refunded };
    }
    case 'lucky-return': {
      // Celebração do retorno fixo Lucky: só os 3 presentes, valor
      // dentro do teto diário e marco válido; nome vem do remetente.
      const amount = boundedInt(m.amount, 1, 3000);
      const milestone = boundedInt(m.milestone, 10, 200);
      const giftId = typeof m.giftId === 'string' ? m.giftId : '';
      if (amount === null || milestone === null || milestone % 10 !== 0) return null;
      if (!['lucky-clover', 'lucky-star', 'lucky-chest'].includes(giftId)) return null;
      return { kind: 'lucky-return', giftId, amount, milestone, name };
    }
    default:
      return null;
  }
}

/**
 * Autorização do estado da sala no recebimento (lote 2): formato
 * válido não basta — quem mandou precisa ter poder sobre aquele
 * estado. Só-convidados/mutados/lista negra/cadeiras trancadas/
 * cinema/PK: dono, admin ou UID 1. Nº de cadeiras/tema/admins/Ludo:
 * só dono ou UID 1. A regra mora em roomModeration (mesma para tela,
 * SDK e motores); aqui ela é aplicada junto da validação do wire.
 * Admin cuja lista ainda não chegou para o receptor é descartado
 * nesta rodada e aceito na retransmissão seguinte (8 s), quando a
 * lista de admins do dono já tiver chegado.
 */
export function isCustomSenderAuthorized(
  kind: string,
  senderUid: string,
  auth: RoomAuthority,
): boolean {
  return isRoomStateSenderAuthorized(kind, senderUid, auth);
}
