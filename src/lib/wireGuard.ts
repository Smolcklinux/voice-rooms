import { findAccessory, sanitizeFrameForUid } from './accessories';
import { GIFT_CATALOG } from './gifts';
import { isRoomStateSenderAuthorized, type RoomAuthority } from './roomModeration';
import { appCloudinaryCloudName } from './cloudinary';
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
 * /<cloud-do-app>/(image|video)/upload/..., sem segmento `fetch`,
 * sem extensão .svg/.svgz, sem credencial nem porta estranha.
 * Foto do Google: só *.googleusercontent.com, também sem .svg.
 */
function safeCloudinaryUrl(raw: unknown, kinds: string[]): string | undefined {
  if (typeof raw !== 'string' || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    if (u.port && u.port !== '443') return undefined;
    if (u.hostname.toLowerCase() !== 'res.cloudinary.com') return undefined;
    const segments = u.pathname.split('/').filter(Boolean).map((x) => {
      try { return decodeURIComponent(x).toLowerCase(); } catch { return x.toLowerCase(); }
    });
    if (segments[0] !== appCloudinaryCloudName().toLowerCase()) return undefined;
    if (!kinds.includes(segments[1] ?? '') || segments[2] !== 'upload') return undefined;
    if (segments.some((x) => x === 'fetch' || x.startsWith('fetch:'))) return undefined;
    const last = segments[segments.length - 1] ?? '';
    if (/\.svgz?$/.test(last)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

export function safeImageUrl(raw: unknown): string | undefined {
  const cloud = safeCloudinaryUrl(raw, ['image', 'video']);
  if (cloud) return cloud;
  if (typeof raw !== 'string' || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    if (u.port && u.port !== '443') return undefined;
    const host = u.hostname.toLowerCase();
    if (host !== 'googleusercontent.com' && !host.endsWith('.googleusercontent.com')) return undefined;
    if (/\.svgz?$/i.test(u.pathname)) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

/** Áudio de mensagem de voz: só a cloud do app (onde o app grava). */
export function safeAudioUrl(raw: unknown): string | undefined {
  return safeCloudinaryUrl(raw, ['video']);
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
    (auth.hostUid || auth.adminsKnown) &&
    typeof m.kind === 'string' &&
    !isRoomStateSenderAuthorized(m.kind, senderUid, auth)
  ) {
    return null;
  }
  // Dono da sala protegido: admin não muta/bane o dono (só UID 1).
  const hostProtected = (uid: unknown): boolean =>
    Boolean(auth?.hostUid) && uid === String(auth?.hostUid) && senderUid !== '1';
  switch (m.kind) {
    case 'room-admins': {
      if (!Array.isArray(m.uids)) return null;
      // UID 1 nunca é "admin da sala": ele é o dono do app, acima da
      // sala — entrar na lista o rebaixaria a admin comum e abriria
      // caminho para mutar/descer o UID 1 pela lista.
      const uids = [...new Set(m.uids.filter((u): u is string => isValidUid(u) && u !== '1'))].slice(0, 20);
      return { kind: 'room-admins', uids };
    }
    case 'seat-count': {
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
        .filter((b) => isValidUid(b.uid) && b.uid !== '1' && !hostProtected(b.uid))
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
      return isValidUid(m.uid) && m.uid !== '1' ? { kind: 'room-unban', uid: m.uid } : null;
    case 'room-mute':
      return isValidUid(m.uid) && m.uid !== '1' && !hostProtected(m.uid) && typeof m.muted === 'boolean'
        ? { kind: 'room-mute', uid: m.uid, muted: m.muted }
        : null;
    case 'room-mutes': {
      if (!Array.isArray(m.uids)) return null;
      const uids = [...new Set(m.uids.filter((u): u is string => isValidUid(u) && u !== '1' && !hostProtected(u)))].slice(0, 100);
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
