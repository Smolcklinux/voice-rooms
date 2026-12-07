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
  private lastSnap: RoomSnapshot | null = null;

  constructor(roomCode: string, profile: Profile, isHost: boolean, cb: MediaEngineCallbacks) {
    this.cb = cb;
    this.engine = new VoiceEngine(roomCode, profile, isHost, {
      onSnapshot: (s) => {
        this.lastSnap = s;
        this.cb.onSnapshot(s);
      },
      onError: (msg) => this.cb.onError(msg),
      onKicked: () => this.cb.onKicked(),
      onGift: (event) => this.cb.onGift(event),
      onStageDenied: () => this.cb.onStageDenied(),
      onRemovedFromStage: () => this.cb.onRemovedFromStage?.(),
      onStageRequest: (peerId) => this.cb.onStageRequest?.(peerId),
      onSeatGranted: (seat) => this.cb.onSeatGranted?.(seat),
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
    const peerId = this.peerIdForUid(msg.uid);
    if (!peerId) return;
    if (msg.type === 'seat-approved') {
      this.engine.assignSeatTo(peerId, msg.seat);
      return;
    }
    this.engine.denyStageRequest(peerId);
  }

  private peerIdForUid(uid: string): string | null {
    const peer = this.lastSnap?.peers.find((p) => p.meta.uid === uid);
    return peer ? peer.meta.peerId : null;
  }
}
