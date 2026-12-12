import { findAccessory, sanitizeFrameForUid } from './accessories';
import { GIFT_CATALOG } from './gifts';
import { avatarInitial, randomUid, type ChatMessage, type GiftEvent, type PeerMeta } from './types';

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
