export interface Profile {
  uid: string;
  name: string;
  avatar: string; // emoji
  color: string; // hex da cor do avatar
}

export interface RoomInfo {
  code: string;
  name: string;
  topic: string;
  emoji: string;
  isPrivate: boolean;
  hostName: string;
  createdAt: number;
  participants?: number;
}

export interface PeerMeta {
  peerId: string;
  uid: string;
  name: string;
  avatar: string;
  color: string;
  isHost: boolean;
  seat: number; // 0-7 palco, 8+ plateia
  micOn: boolean;
  camOn: boolean;
}

export interface ChatMessage {
  id: string;
  from: string;
  avatar: string;
  color: string;
  text: string;
  at: number;
  system?: boolean;
}

export interface GiftDef {
  id: string;
  name: string;
  emoji: string;
  price: number;
  color: string;
}

export interface GiftEvent {
  id: string;
  giftId: string;
  emoji: string;
  giftName: string;
  price: number;
  fromName: string;
  fromAvatar: string;
  toName: string;
  toPeerId: string;
  at: number;
}

export type WireMessage =
  | { type: 'hello'; meta: PeerMeta }
  | { type: 'roster'; peers: PeerMeta[]; hostId: string }
  | { type: 'peer-joined'; meta: PeerMeta }
  | { type: 'peer-left'; peerId: string }
  | { type: 'peer-state'; peerId: string; micOn: boolean; camOn: boolean }
  | { type: 'chat'; msg: ChatMessage }
  | { type: 'gift'; event: GiftEvent }
  | { type: 'mute'; targetId: string }
  | { type: 'kick'; targetId: string }
  | { type: 'seat'; peerId: string; seat: number };

export const AVATARS = ['🦊', '🐼', '🦁', '🐯', '🦄', '🐸', '🦉', '🐺', '🦋', '🔥', '🌙', '⭐', '🎭', '👑', '💎', '🍓'];

export const AVATAR_COLORS = ['#a855f7', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#14b8a6', '#f97316'];

export const ROOM_THEMES = [
  { topic: 'Música', emoji: '🎵' },
  { topic: 'Bate-papo', emoji: '💬' },
  { topic: 'Jogos', emoji: '🎮' },
  { topic: 'Namoro', emoji: '💘' },
  { topic: 'Karaokê', emoji: '🎤' },
  { topic: 'Festa', emoji: '🎉' },
  { topic: 'Estudo', emoji: '📚' },
  { topic: 'Filmes', emoji: '🎬' },
];

export function randomUid(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function randomRoomCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}
