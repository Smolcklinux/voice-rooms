import type { ChatMessage, GiftEvent, PeerMeta } from './types';

/**
 * Tipos do snapshot da sala (PeerJS aposentado, 2026-12-22; porte
 * sobre o head de 2026-12-24).
 *
 * Antes este arquivo era o motor PeerJS inteiro: identidade
 * autodeclarada no peerId, sinalização na nuvem pública e mesh P2P.
 * A voz agora é só LiveKit, com identidade assinada pelo servidor
 * (api/livekit-token confere sessão, sala, senha/PIN, blacklist,
 * privado, ban e cadeira antes de assinar). Ficam só os tipos que
 * a tela e o motor LiveKit compartilham; os nomes
 * PeerState/RoomSnapshot ficam para não tocar na tela neste lote.
 */
export interface PeerState {
  meta: PeerMeta;
  stream: MediaStream | null;
  speaking: boolean;
  /** Nível de áudio ao vivo (0–1): a onda sonora segue a voz. */
  audioLevel: number;
}

export interface LeaderboardEntry {
  name: string;
  avatar: string;
  /** Foto de perfil de quem recebeu os presentes (quando houver). */
  avatarUrl?: string;
  color: string;
  total: number;
  count: number;
}

export interface RoomSnapshot {
  selfId: string;
  hostId: string;
  /** true quando o usuário local está no palco (com microfone). */
  onStage: boolean;
  peers: PeerState[];
  chat: ChatMessage[];
  gifts: GiftEvent[];
  leaderboard: LeaderboardEntry[];
}
