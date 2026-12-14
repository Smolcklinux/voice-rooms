import { VoiceEngine } from '../voice';
import type { RoomSnapshot } from '../voice';
import type { GiftEvent, Profile } from '../types';
import type { MediaEngine, MediaEngineCallbacks, SeatSignal } from './types';

/**
 * Motor PeerJS (fallback) — embrulha o VoiceEngine atual atrás da mesma
 * interface do SDK. O motor continua P2P (mesh) como antes; o que muda é
 * que os assentos passam a ser manuais (o host aprova da lista) e o SDK
 * decide o assento — o VoiceEngine não auto-aprova mais quando usado aqui.
 *
 * Nunca remover este motor enquanto o LiveKit não provar estabilidade
 * (Fase 3 do plano). Ele é também o motor usado quando o LiveKit não está
 * configurado ou falha ao conectar.
 */

export class PeerJSEngine implements MediaEngine {
  private engine: VoiceEngine;
  private cb: MediaEngineCallbacks;
  private profile: Profile;
  private lastSnap: RoomSnapshot | null = null;
  setAdminUids(uids: string[]): void { this.engine.setAdminUids(uids); }

  constructor(roomCode: string, profile: Profile, isHost: boolean, cb: MediaEngineCallbacks) {
    this.cb = cb;
    this.profile = profile;
    this.engine = new VoiceEngine(roomCode, profile, isHost, {
      onSnapshot: (s) => {
        this.lastSnap = s;
        this.cb.onSnapshot(s);
      },
      onError: (msg) => this.cb.onError(msg),
      onKicked: () => this.cb.onKicked(),
      onGift: (event) => this.cb.onGift(event),
      onReaction: (event) => this.cb.onReaction?.(event),
      onCustom: (msg, senderUid) => this.cb.onCustom?.(msg, senderUid),
      onStageDenied: () => this.cb.onStageDenied(),
      onRemovedFromStage: () => this.cb.onRemovedFromStage?.(),
      onStageRequest: (peerId) => this.cb.onStageRequest?.(peerId),
      onSeatGranted: (seat) => this.cb.onSeatGranted?.(seat),
      onSeatInvite: (msg) => {
        if (msg.kind === 'invite') {
          // O convidado sou eu.
          this.cb.onSeatSignal?.({
            type: 'seat-invite',
            uid: this.profile.uid,
            name: this.profile.name,
            avatarUrl: this.profile.avatarUrl,
            color: this.profile.color,
            seat: msg.seat,
            fromUid: this.hostUid(),
            fromName: msg.fromName,
          });
          return;
        }
        if (msg.kind === 'invite-reply') {
          // Só o host recebe: acha o UID do convidado pelo peerId.
          const peer = this.lastSnap?.peers.find((p) => p.meta.peerId === msg.peerId);
          if (!peer) return;
          if (msg.accepted) {
            this.cb.onSeatSignal?.({ type: 'seat-invite-accepted', uid: peer.meta.uid, seat: null });
          } else {
            this.cb.onSeatSignal?.({ type: 'seat-invite-declined', uid: peer.meta.uid });
          }
          return;
        }
        // invite-cancel: o convidado sou eu.
        this.cb.onSeatSignal?.({ type: 'seat-invite-cancelled', uid: this.profile.uid });
      },
    });
    this.engine.setManualSeats(true);
  }

  get myPeerId(): string {
    return this.engine.myPeerId;
  }

  get stream(): MediaStream | null {
    return this.engine.stream;
  }

  async start(): Promise<void> {
    await this.engine.start();
  }

  leave(): void {
    this.engine.leave();
  }

  sendChat(text: string): void {
    this.engine.sendChat(text);
  }

  sendVoiceMessage(audioUrl: string, duration: number): void {
    this.engine.sendVoiceMessage(audioUrl, duration);
  }

  sendGift(event: GiftEvent): void {
    this.engine.sendGift(event);
  }

  sendReaction(emoji: string): void {
    this.engine.sendReaction(emoji);
  }

  sendCustom(msg: import('../types').RoomCustomMessage): void {
    this.engine.sendCustom(msg);
  }

  broadcastLook(): void {
    this.engine.broadcastLook();
  }

  goOnStage(): Promise<boolean> {
    return this.engine.goOnStage();
  }

  /** Depois de aprovado: adquire a mídia e entra no palco (sem pedir de novo). */
  async enterStage(): Promise<boolean> {
    if (this.lastSnap?.onStage) return true;
    const ok = await this.engine.acquireStageMedia();
    if (!ok) return false;
    this.engine.enterStage();
    return true;
  }

  leaveStage(): void {
    this.engine.leaveStage();
  }

  setMic(on: boolean): void {
    this.engine.setMic(on);
  }

  setCam(on: boolean): void {
    this.engine.setCam(on);
  }

  switchCamera(): Promise<void> {
    return this.engine.switchCamera();
  }

  hostMute(peerId: string): void {
    this.engine.hostMute(peerId);
  }

  hostKick(peerId: string): void {
    this.engine.hostKick(peerId);
  }

  removeFromStage(peerId: string): void {
    this.engine.removeFromStage(peerId);
  }

  unlockAudio(): void {
    this.engine.unlockAudio();
  }

  playTestTone(): void {
    this.engine.playTestTone();
  }

  /** Sinais de assento pelo transporte PeerJS (salas só locais). */
  sendSeatSignal(msg: SeatSignal): void {
    if (msg.type === 'seat-request') {
      // O pedido vai como 'stage-request' para o host (que roteia p/ a lista).
      // O requestStage usa o hostId interno do engine.
      this.engine.requestStage();
      return;
    }
    if (msg.type === 'seat-invite') {
      const peerId = this.peerIdForUid(msg.uid);
      if (!peerId) return;
      this.engine.sendSeatInvite(peerId, msg.seat ?? null, msg.fromName);
      return;
    }
    if (msg.type === 'seat-invite-accepted' || msg.type === 'seat-invite-declined') {
      const hostId = this.lastSnap?.hostId;
      if (!hostId) return;
      this.engine.sendSeatInviteReply(hostId, msg.type === 'seat-invite-accepted');
      return;
    }
    if (msg.type === 'seat-invite-cancelled') {
      const peerId = this.peerIdForUid(msg.uid);
      if (!peerId) return;
      this.engine.cancelSeatInvite(peerId);
      return;
    }
    const peerId = this.peerIdForUid(msg.uid);
    if (!peerId) return;
    if (msg.type === 'seat-approved') {
      this.engine.assignSeatTo(peerId, msg.seat);
      return;
    }
    this.engine.denyStageRequest(peerId);
  }

  private hostUid(): string {
    const hostId = this.lastSnap?.hostId;
    if (!hostId) return '';
    return this.lastSnap?.peers.find((p) => p.meta.peerId === hostId)?.meta.uid ?? '';
  }

  private peerIdForUid(uid: string): string | null {
    const peer = this.lastSnap?.peers.find((p) => p.meta.uid === uid);
    return peer ? peer.meta.peerId : null;
  }
}
