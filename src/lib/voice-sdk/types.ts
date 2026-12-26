import type { ChatMessage, GiftEvent, Profile, RoomCustomMessage } from '../types';
import type { LeaderboardEntry, PeerState, RoomSnapshot } from '../voice';

/**
 * SDK de voz próprio do Fallou Chat Voice — tipos e contrato.
 *
 * O app (RoomView) só fala com esta interface. Por dentro, o único
 * motor é o LiveKit (SFU, identidade assinada pelo servidor) —
 * o PeerJS foi aposentado em 2026-12-22.
 *
 * Arquitetura preparada para celular: nada aqui importa API só de web na
 * lógica de negócio — voz, assentos e token passam por esta camada, que é
 * a mesma que um app React Native usaria depois (só o motor por baixo
 * muda de `livekit-client` web para o SDK do LiveKit para React Native).
 */

export type EngineKind = 'livekit';

/** Pedido de um ouvinte para subir no palco (lista do host). */
export interface SeatRequest {
  /** Id da linha em seat_requests (063: seat_request_respond usa).
   * Ausente em pedido que chegou só pelo sinal do motor. */
  id?: string;
  uid: string;
  name: string;
  avatarUrl?: string;
  color: string;
  /** Assento pedido (null = qualquer assento livre). */
  seat: number | null;
  at: number;
}

/** Convite do host para alguém da plateia subir numa cadeira. */
export interface SeatInvite {
  id: string;
  /** UID do convidado. */
  uid: string;
  name: string;
  avatarUrl?: string;
  color: string;
  /** Assento oferecido (null = primeiro livre na hora de aceitar). */
  seat: number | null;
  fromUid: string;
  fromName: string;
  at: number;
}

/** Reação com emoji — viaja pelo canal de dados do motor para todo mundo na sala. */
export interface ReactionEvent {
  emoji: string;
  fromName: string;
  fromPeerId: string;
  /** Emoji animado (id em ANIMATED_EMOJIS) — sem ele, é reação de texto. */
  animId?: string;
}

/**
 * Snapshot da sala para a tela: o RoomSnapshot do motor
 * (peers com stream, chat, presentes, ranking) + o estado do SDK
 * (motor ativo, pedidos de palco, pedido próprio pendente, assentos
 * trancados pelo host).
 */
export interface SdkSnapshot extends RoomSnapshot {
  engine: EngineKind;
  seatRequests: SeatRequest[];
  /** Meu pedido para subir está aguardando o host. */
  seatPending: boolean;
  lockedSeats: number[];
  /** Convites do host para eu subir numa cadeira (eu decido aceitar ou recusar). */
  seatInvites: SeatInvite[];
  /** Convites que eu (host) enviei e ainda aguardam resposta. */
  sentSeatInvites: SeatInvite[];
}

export interface SdkCallbacks {
  onSnapshot: (snap: SdkSnapshot) => void;
  onError: (msg: string) => void;
  onKicked: () => void;
  onGift: (event: GiftEvent) => void;
  /** Reação com emoji recebida de alguém na sala (inclusive eu mesmo). */
  onReaction?: (event: ReactionEvent) => void;
  /** Mensagem extra da sala (admins, saco da sorte). */
  onCustom?: (msg: RoomCustomMessage, senderUid: string) => void;
  /** O host negou minha subida ao palco. */
  onStageDenied: () => void;
  /** Aviso leve (toast) — ex.: voz reconectando. */
  onNotice?: (msg: string) => void;
}

export interface VoiceSdk {
  readonly engine: EngineKind;
  /** Identidade do usuário local na sala (fallou-<uid>, do token do servidor). */
  readonly myPeerId: string;
  /** Stream local (microfone) — null quando ouvinte. */
  readonly stream: MediaStream | null;

  /** Entra na sala como ouvinte (sem microfone). */
  start(): Promise<void>;
  leave(): void;

  /** Ouvinte pede para subir no palco (vai para a lista do host). */
  requestSeat(): Promise<void>;
  /** Senta numa cadeira específica (host senta direto; plateia pede aquele assento). */
  takeSeat(seat: number): Promise<void>;
  /** O host aprova o pedido (o assento é o primeiro livre). */
  approveSeat(uid: string): Promise<boolean>;
  /** O host recusa o pedido. */
  rejectSeat(uid: string): Promise<boolean>;
  /** O host convida alguém da plateia para uma cadeira (o convidado decide). `seat` = cadeira oferecida (null = primeira livre). */
  inviteToSeat(
    target: { uid: string; name: string; avatarUrl?: string; color: string },
    seat?: number,
  ): Promise<boolean>;
  /** Aceito o convite do host para a cadeira (false = palco cheio). */
  acceptSeatInvite(id: string): Promise<boolean>;
  /** Recuso o convite do host para a cadeira. */
  declineSeatInvite(id: string): Promise<boolean>;
  /** O host cancela um convite enviado que ainda aguarda resposta. */
  cancelSeatInvite(uid: string): Promise<boolean>;
  /** Desce do palco para a plateia. */
  leaveSeat(): Promise<boolean>;

  /** Liga/desliga o mic; resolve true só se o motor confirmou o estado
   * pedido — false = ícone volta ao estado real (nunca mente). */
  setMic(on: boolean): Promise<boolean>;
  /** O host muta alguém do palco. */
  hostMute(peerId: string): void;
  /** O host expulsa alguém da sala. */
  hostKick(peerId: string): void;
  /** O host desce alguém do palco (volta para a plateia). */
  removeFromStage(peerId: string): void;
  /** O host tranca/destranca um assento numerado (0-7). */
  lockSeat(seat: number, locked: boolean): void;
  setLockedSeats(seats: number[]): void;
  setModerator(on: boolean): void;
  setOfficialRoom?(on: boolean): void;
  setRoomAdmins(uids: string[], known?: boolean): void;
  /** UIDs revogados conhecidos (panel_revoked_at): sem poder oficial. */
  setRevokedUids(uids: string[]): void;
  setInviteOnly(on: boolean): void;
  /** Nº de cadeiras da sala (4/8/12/15) — trava toque/convite fora dela. */
  setSeatCount(count: number): void;
  /** Mutados pelo dono/admin: subir/descer/reentrar não fura o mute. */
  setRoomMuted(uids: string[]): void;

  sendChat(text: string): void;
  sendVoiceMessage(audioUrl: string, duration: number): void;
  sendGift(event: GiftEvent): void;
  /** Envia uma reação com emoji para todo mundo na sala. */
  sendReaction(emoji: string, animId?: string): void;
  /** Mensagem extra da sala para todo mundo (admins, saco da sorte). */
  sendCustom(msg: RoomCustomMessage): void;
  /**
   * Transmite meu visual equipado (moldura + balão) pelo canal de dados
   * para todo mundo na sala, na hora — sem reentrar. Usado quando visto/
   * troco um acessório com a sala aberta e ao entrar na sala.
   */
  broadcastLook(): void;

  /** Gesto do usuário: desbloqueia a saída de áudio do aparelho. */
  unlockAudio(): void;
  /** Tom curto de teste (880 Hz). */
  playTestTone(): void;
}

export interface VoiceSdkOptions {
  roomCode: string;
  /** id (uuid) da sala no Supabase — sem ele, a sala é só local. */
  roomDbId?: string;
  /** UID do host da sala (para o motor LiveKit marcar o trono/coroa). */
  hostUid?: string;
  /** Sala protegida por senha. Mantido para compatibilidade da tela;
   * a conferência do passe é sempre no token do servidor. */
  hasPassword?: boolean;
  /** Sala oficial 101–103: UID 1–3 agem como donos. */
  official?: boolean;
  profile: Profile;
  isHost: boolean;
  cb: SdkCallbacks;
}

/**
 * Sinais de assento pelo canal de dados do motor (salas só locais).
 * `senderUid` é a identidade de quem mandou o sinal, derivada pelo
 * motor da conexão/token — nunca do corpo da mensagem. O SeatStore
 * recusa sinal com poder (aprovado/negado/limpo/cancelado/aceito/
 * recusado) sem `senderUid` ou com remetente sem autoridade/pedido
 * correspondente (check-up 2026-12-16 item 36). O campo é opcional
 * no tipo só porque motores antigos montavam o sinal sem ele; sem
 * ele, o sinal não concede nada.
 */
export type SeatSignal =
  | { type: 'seat-request'; uid: string; name: string; avatarUrl?: string; color: string; senderUid?: string }
  | { type: 'seat-approved'; uid: string; seat: number; senderUid?: string }
  | { type: 'seat-denied'; uid: string; senderUid?: string }
  | { type: 'seat-invite'; uid: string; name: string; avatarUrl?: string; color: string; seat: number | null; fromUid: string; fromName: string; senderUid?: string }
  | { type: 'seat-invite-accepted'; uid: string; seat: number | null; senderUid?: string }
  | { type: 'seat-invite-declined'; uid: string; senderUid?: string }
  | { type: 'seat-invite-cancelled'; uid: string; senderUid?: string }
  | { type: 'seat-cleared'; uid: string; senderUid?: string };

/** Callbacks que um motor de mídia entrega ao SDK. */
export interface MediaEngineCallbacks {
  onSnapshot: (snap: RoomSnapshot) => void;
  onError: (msg: string) => void;
  onKicked: () => void;
  onGift: (event: GiftEvent) => void;
  /** Reação com emoji recebida de alguém na sala. */
  onReaction?: (event: ReactionEvent) => void;
  onCustom?: (msg: RoomCustomMessage, senderUid: string) => void;
  onStageDenied: () => void;
  /** O host me tirou do palco (voltei para a plateia). */
  onRemovedFromStage?: () => void;
  /** A sala LiveKit caiu depois de conectada (o SDK mostra o erro). */
  onDisconnected?: () => void;
  /** Um ouvinte pediu para subir — o host aprova/recusa. */
  onStageRequest?: (peerId: string) => void;
  /** O host aprovou minha subida; o assento é o número dado. */
  onSeatGranted?: (seat: number) => void;
  /** Sinal de assento recebido pelo canal de dados do motor. */
  onSeatSignal?: (msg: SeatSignal) => void;
}

/**
 * Motor de mídia (voz/vídeo/chat/presentes dentro da sala). O SDK compõe
 * um motor + o SeatStore; a tela nunca vê o motor direto.
 */
export interface MediaEngine {
  readonly myPeerId: string;
  readonly stream: MediaStream | null;
  start(): Promise<void>;
  leave(): void;
  sendChat(text: string): void;
  sendVoiceMessage(audioUrl: string, duration: number): void;
  sendGift(event: GiftEvent): void;
  /** Reação com emoji (canal de dados do motor, para todo mundo na sala). */
  sendReaction(emoji: string, animId?: string): void;
  sendCustom(msg: RoomCustomMessage): void;
  /** Transmite meu visual equipado (moldura + balão) pelo canal de dados. */
  broadcastLook(): void;
  /** Host: sobe no palco na hora. Ouvinte: comportamento do motor (o SDK usa requestSeat). */
  goOnStage(): Promise<boolean>;
  /** Entra no palco depois de aprovado (adquire mídia, sem pedir de novo). */
  enterStage(): Promise<boolean>;
  leaveStage(): void;
  /** Resolve true só com o estado confirmado pelo motor. */
  setMic(on: boolean): Promise<boolean>;
  hostMute(peerId: string): void;
  hostKick(peerId: string): void;
  removeFromStage(peerId: string): void;
  unlockAudio(): void;
  playTestTone(): void;
  /** Envia um sinal de assento pelo transporte do motor (salas só locais). */
  sendSeatSignal(msg: SeatSignal): void;
  setAdminUids?(uids: string[], known?: boolean): void;
  setRevokedUids?(uids: string[]): void;
  /** Mute do dono/admin neste aparelho: setMic(true) não fura. */
  setForceMuted?(on: boolean): void;
  /** Mic nasce mutado ao subir (dono direto é exceção no SDK). */
  setStartMuted?(on: boolean): void;
  /** Mute próprio guardado pelo SDK: ao reconectar, o mic volta
   * como estava antes da queda (F2) — falando se estava falando. */
  setSelfMuted?(on: boolean): void;
  /** Sala oficial 101: UID 1–3 donos, sem hostUid/admin nomeado. */
  setOfficialRoom?(on: boolean): void;
  /** Dono da sala aprendido pelo snapshot (salas sem hostUid inicial). */
  setHostUid?(uid: string): void;
}

export type { ChatMessage, GiftEvent, LeaderboardEntry, PeerState, Profile, RoomCustomMessage, RoomSnapshot };
