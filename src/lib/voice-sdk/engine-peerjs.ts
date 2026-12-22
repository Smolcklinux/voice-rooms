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
  setAdminUids(uids: string[], known = true): void {
    // UID 1 nunca entra como admin da sala (ele está acima da sala).
    this.engine.setAdminUids(uids.filter((u) => u !== '1'), known);
  }
  setForceMuted(on: boolean): void { this.engine.setForceMuted(on); }
  setHostUid(uid: string): void { this.engine.setHostUid(uid); }

  constructor(roomCode: string, profile: Profile, isHost: boolean, cb: MediaEngineCallbacks, hostUid?: string) {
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
          // O convidado sou eu; quem convidou pode ser dono ou admin —
          // o UID real vem do peer que mandou, nunca presumido host
          // (item 72). Remetente desconhecido = convite descartado,
          // nunca atribuído ao dono da sala por fallback.
          const inviter = this.lastSnap?.peers.find((x) => x.meta.peerId === msg.peerId);
          if (!inviter) {
            console.warn('[Fallou] convite de cadeira de remetente desconhecido descartado');
            return;
          }
          this.cb.onSeatSignal?.({
            type: 'seat-invite',
            uid: this.profile.uid,
            name: this.profile.name,
            avatarUrl: this.profile.avatarUrl,
            color: this.profile.color,
            seat: msg.seat,
            senderUid: inviter.meta.uid,
            fromUid: inviter.meta.uid,
            fromName: inviter.meta.name,
          });
          return;
        }
        if (msg.kind === 'invite-reply') {
          // Só o host recebe: acha o UID do convidado pelo peerId.
          const peer = this.lastSnap?.peers.find((p) => p.meta.peerId === msg.peerId);
          if (!peer) return;
          if (msg.accepted) {
            this.cb.onSeatSignal?.({ type: 'seat-invite-accepted', uid: peer.meta.uid, seat: null, senderUid: peer.meta.uid });
          } else {
            this.cb.onSeatSignal?.({ type: 'seat-invite-declined', uid: peer.meta.uid, senderUid: peer.meta.uid });
          }
          return;
        }
        // invite-cancel: o convidado sou eu.
        this.cb.onSeatSignal?.({ type: 'seat-invite-cancelled', uid: this.profile.uid });
      },
    }, hostUid);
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

  /** Envio que falha fica registrado — nunca engolido em silêncio. */
  private sendOrLog(label: string, fn: () => void): void {
    try {
      fn();
    } catch (e) {
      console.warn(`[Fallou] envio PeerJS (${label}) falhou:`, e instanceof Error ? e.message : e);
    }
  }

  sendChat(text: string): void {
    this.sendOrLog('chat', () => this.engine.sendChat(text));
  }

  sendVoiceMessage(audioUrl: string, duration: number): void {
    this.sendOrLog('voz', () => this.engine.sendVoiceMessage(audioUrl, duration));
  }

  sendGift(event: GiftEvent): void {
    this.sendOrLog('presente', () => this.engine.sendGift(event));
  }

  sendReaction(emoji: string, animId?: string): void {
    this.sendOrLog('reação', () => this.engine.sendReaction(emoji, animId));
  }

  sendCustom(msg: import('../types').RoomCustomMessage): void {
    this.sendOrLog('estado da sala', () => this.engine.sendCustom(msg));
  }

  broadcastLook(): void {
    this.sendOrLog('visual', () => this.engine.broadcastLook());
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

  async setMic(on: boolean): Promise<boolean> {
    return this.engine.setMic(on);
  }

  hostMute(peerId: string): void {
    this.sendOrLog('mutar', () => this.engine.hostMute(peerId));
  }

  hostKick(peerId: string): void {
    this.sendOrLog('expulsar', () => this.engine.hostKick(peerId));
  }

  removeFromStage(peerId: string): void {
    this.sendOrLog('descer do palco', () => this.engine.removeFromStage(peerId));
  }

  unlockAudio(): void {
    this.engine.unlockAudio();
  }

  playTestTone(): void {
    this.engine.playTestTone();
  }

  /** Sinais de assento pelo transporte PeerJS (salas só locais). */
  sendSeatSignal(msg: SeatSignal): void {
    try {
      this.sendSeatSignalInner(msg);
    } catch (e) {
      console.warn('[Fallou] sinal de cadeira PeerJS falhou:', e instanceof Error ? e.message : e);
    }
  }

  private sendSeatSignalInner(msg: SeatSignal): void {
    if (msg.type === 'seat-request') {
      // O pedido vai como 'stage-request' para o host (que roteia p/ a lista).
      // O requestStage usa o hostId interno do engine.
      this.engine.requestStage();
      return;
    }
    if (msg.type === 'seat-invite') {
      const peerId = this.peerIdForUid(msg.uid);
      if (!peerId) {
        console.warn('[Fallou] sinal de cadeira sem destinatário na sala:', msg.type);
        return;
      }
      this.engine.sendSeatInvite(peerId, msg.seat ?? null, msg.fromName);
      return;
    }
    if (msg.type === 'seat-invite-accepted' || msg.type === 'seat-invite-declined') {
      const hostId = this.lastSnap?.hostId;
      if (!hostId) {
        console.warn('[Fallou] resposta de convite sem dono da sala conhecido');
        return;
      }
      this.engine.sendSeatInviteReply(hostId, msg.type === 'seat-invite-accepted');
      return;
    }
    if (msg.type === 'seat-invite-cancelled') {
      const peerId = this.peerIdForUid(msg.uid);
      if (!peerId) {
        console.warn('[Fallou] sinal de cadeira sem destinatário na sala:', msg.type);
        return;
      }
      this.engine.cancelSeatInvite(peerId);
      return;
    }
    if (msg.type === 'seat-cleared') {
      const peerId = this.peerIdForUid(msg.uid);
      if (peerId) this.engine.broadcastSeatCleared(peerId);
      return;
    }
    const peerId = this.peerIdForUid(msg.uid);
    if (!peerId) {
      console.warn('[Fallou] sinal de cadeira sem destinatário na sala:', msg.type);
      return;
    }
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
