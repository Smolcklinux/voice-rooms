import { findAccessory, sanitizeFrameForUid } from './accessories';
import { GIFT_CATALOG } from './gifts';
import { avatarInitial, randomUid, type ChatMessage, type CinemaState, type GiftEvent, type PeerMeta, type PkState, type RoomCustomMessage } from './types';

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
 */

const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{7})$/;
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

export function safeColor(raw: unknown, fallback = '#a855f7'): string {
  return typeof raw === 'string' && COLOR_RE.test(raw.trim()) ? raw.trim() : fallback;
}

/** Imagem só dos hosts esperados (Cloudinary do app / foto do Google). */
export function safeImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return undefined;
    const host = u.hostname.toLowerCase();
    if (host === 'res.cloudinary.com' || host.endsWith('.googleusercontent.com')) return u.toString();
    return undefined;
  } catch {
    return undefined;
  }
}

/** Áudio de mensagem de voz: só Cloudinary (onde o app grava). */
export function safeAudioUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 500) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== 'res.cloudinary.com') return undefined;
    return u.toString();
  } catch {
    return undefined;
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
  const name = cleanText(m.name, 20, 'Usuário');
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
    camOn: false,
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
  const levelRaw = Number(m.level);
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
    level: Number.isInteger(levelRaw) ? Math.min(100, Math.max(1, levelRaw)) : undefined,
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
): GiftEvent | null {
  if (!sender || !target || !raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const def = GIFT_CATALOG.find((g) => g.id === e.giftId);
  if (!def) return null;
  return {
    id: cleanId(e.id),
    giftId: def.id,
    icon: def.icon,
    giftName: def.name,
    price: def.price,
    fromName: sender.name,
    fromAvatar: sender.avatar,
    fromPeerId: senderPeerId,
    toName: target.name,
    toPeerId: target.peerId,
    at: clampAt(e.at),
    qty: Math.max(1, Math.min(100, Math.floor(Number(e.qty)) || 1)),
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
    return isValidUid(t.uid) ? { uid: t.uid, name: cleanText(t.name, 20, 'Usuário') } : null;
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
          name: cleanText(c.name, 20, 'Usuário'),
          team: c.team as 'a' | 'b',
          points: boundedInt(c.points, 0, 100_000_000) ?? 0,
        }))
        .slice(0, 20)
    : [];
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
    finished: m.finished === true,
    winner: m.winner === 'a' || m.winner === 'b' || m.winner === 'draw' ? m.winner : null,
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
): RoomCustomMessage | null {
  if (!raw || typeof raw !== 'object' || !isValidUid(senderUid)) return null;
  const m = raw as Record<string, unknown>;
  const name = cleanText(senderName, 20, 'Usuário');
  switch (m.kind) {
    case 'room-admins': {
      if (!Array.isArray(m.uids)) return null;
      const uids = [...new Set(m.uids.filter((u): u is string => isValidUid(u)))].slice(0, 20);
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
      const names = m.names.map((n) => cleanText(n, 20)).filter(Boolean).slice(0, 30);
      const winner = cleanText(m.winner, 20);
      return names.length > 0 && winner ? { kind: 'wheel', names, winner } : null;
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
        .filter((b) => isValidUid(b.uid) && b.uid !== '1')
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
    case 'room-mute':
      return isValidUid(m.uid) && m.uid !== '1' && typeof m.muted === 'boolean'
        ? { kind: 'room-mute', uid: m.uid, muted: m.muted }
        : null;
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
      const total = boundedInt(m.total, 1, 100_000);
      const parts = boundedInt(m.parts, 1, 100);
      if (total === null || parts === null || parts > total) return null;
      return { kind: 'lucky-bag', id: cleanId(m.id), fromUid: senderUid, fromName: name, total, parts };
    }
    case 'lucky-grab':
      return { kind: 'lucky-grab', bagId: cleanId(m.bagId), uid: senderUid, name };
    case 'lucky-result': {
      const amount = boundedInt(m.amount, 1, 100_000);
      if (amount === null || !isValidUid(m.uid)) return null;
      return { kind: 'lucky-result', bagId: cleanId(m.bagId), uid: m.uid, amount };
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
