import { loadLockedSeats, saveLockedSeats } from '../roomExtras';
import { isAppOwner } from '../staff';
import type { GiftEvent } from '../types';
import type { RoomSnapshot } from '../voice';
import { LiveKitEngine } from './engine-livekit';
import { PeerJSEngine } from './engine-peerjs';
import { SeatStore, firstFreeSeat } from './seats';
import { markQuotaWarned, quotaExhausted, quotaShouldWarn, recordLiveKitMinutes } from './quota';
import { clearLiveKitToken } from './tokens';
import { playTestTone as playTone, unlockAudioContext } from './audio';
import type {
  EngineKind,
  MediaEngine,
  MediaEngineCallbacks,
  SdkSnapshot,
  SeatSignal,
  VoiceSdk,
  VoiceSdkOptions,
} from './types';

/**
 * SDK de voz próprio do Fallou Chat Voice — composição.
 *
 * O app (RoomView) só fala com `createVoiceSdk()`. Por dentro, o SDK
 * compõe um motor de mídia (LiveKit ou PeerJS) + o SeatStore (assentos
 * estilo ZEGOCLOUD, no Supabase quando a sala está no banco).
 *
 * Ordem de entrada:
 * 1. Tenta o LiveKit (token de /api/livekit-token). Se o token falhar
 *    por falta de configuração, cai em silêncio para o PeerJS (é o
 *    esperado em dev local). Se falhar por outro motivo, avisa com um
 *    toast e usa o PeerJS. Se a cota gratuita acabou, nem tenta.
 * 2. Se o LiveKit cair depois de conectado, o SDK mostra o erro (a
 *    tela pede para entrar de novo; na próxima entrada, se o LiveKit
 *    continuar fora, o fallback acontece sozinho).
 * 3. O PeerJS nunca é removido — é o modo compatível e o motor de
 *    emergência (Fase 3 do plano só o tira depois de 1 semana estável).
 *
 * Assentos: o SeatStore é a fonte de verdade quando sabe o assento do
 * usuário (Supabase ou sinais locais). Quando não sabe, vale o assento
 * do motor. No modo PeerJS, o motor é a fonte e o SeatStore espelha
 * (para a nuvem); no modo LiveKit, o SeatStore manda.
 *
 * Preparado para celular: nada aqui importa API só de web na lógica de
 * negócio — voz, assentos, token e cota passam por esta camada, que é
 * a mesma que um app React Native usaria depois (só o motor por baixo
 * muda de `livekit-client` web para o SDK do LiveKit para React Native).
 */

// Troca de sala: a saída do motor anterior termina antes de a próxima
// sala conectar (mesma identidade nos dois motores = presença fantasma
// e cadeiras da sala anterior vazando para a nova).
let lastLeave: Promise<void> = Promise.resolve();

export function createVoiceSdk(opts: VoiceSdkOptions): VoiceSdk {
  return new FallouVoiceSdk(opts);
}

export type { EngineKind, SdkSnapshot, SeatRequest, VoiceSdk, VoiceSdkOptions } from './types';

class FallouVoiceSdk implements VoiceSdk {
  engine: EngineKind = 'peerjs';

  private opts: VoiceSdkOptions;
  private media: MediaEngine | null = null;
  private seats: SeatStore;
  private locked = new Set<number>();
  private lastEngineSnap: RoomSnapshot | null = null;
  private lastMerged: SdkSnapshot | null = null;
  private quotaTimer: number | null = null;
  private destroyed = false;

  constructor(opts: VoiceSdkOptions) {
    this.opts = opts;
    this.locked = new Set(loadLockedSeats(opts.roomCode));
    this.seats = new SeatStore({
      roomCode: opts.roomCode,
      roomDbId: opts.roomDbId,
      profile: opts.profile,
      isHost: opts.isHost,
      onChange: () => this.emit(),
      onGranted: () => {
        void this.enterStageAfterGrant();
      },
      onDenied: () => {
        if (!isAppOwner(this.opts.profile.uid)) this.opts.cb.onStageDenied();
      },
      onInviteDeclined: (_uid, name) => {
        this.opts.cb.onNotice?.(`${name} recusou o convite para a cadeira.`);
      },
      sendSignal: (msg: SeatSignal) => {
        this.media?.sendSeatSignal(msg);
      },
      occupiedSeats: () => this.stageSeats(),
      lockedSeats: () => [...this.locked],
      canInvite: () => this.canModerate,
    });
  }

  get myPeerId(): string {
    return this.media?.myPeerId ?? '';
  }

  get stream(): MediaStream | null {
    return this.media?.stream ?? null;
  }

  async start(): Promise<void> {
    await lastLeave;
    if (this.destroyed) return;
    await this.seats.start();
    // 1) LiveKit primeiro (salvo se a cota gratuita acabou).
    if (!quotaExhausted()) {
      let notConfigured = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const lk = new LiveKitEngine(
          this.opts.roomCode,
          this.opts.profile,
          this.opts.isHost,
          this.mediaCallbacks(),
          { hostUid: this.opts.hostUid },
        );
        try {
          await lk.start();
          this.media = lk;
          this.engine = 'livekit';
          this.startQuotaTimer();
          this.emit();
          return;
        } catch {
          const reason = lk.lastTokenReason;
          try {
            lk.leave();
          } catch {
            // ignora
          }
          // Falha de autenticação do token (sessão inválida/expirada,
          // código/UID inválido ou bloqueio): cair em silêncio para o
          // PeerJS dividia a sala em dois mundos (host no LiveKit,
          // convidado no PeerJS) e ninguém se via nem se ouvia — o
          // "áudio de um lado só" e o "código dando erro". Agora mostra
          // o erro de verdade em vez de entrar numa sala quebrada.
          if (reason === 'invalid' || reason === 'unauthorized' || reason === 'blocked') {
            this.opts.cb.onError(
              'Não consegui ligar a voz da sala: sua sessão expirou ou não vale para este usuário. Saia da conta e entre de novo, depois tente outra vez.',
            );
            return;
          }
          if (reason === 'not-configured') {
            notConfigured = true;
            break;
          }
          // Falha de rede ou do servidor: uma nova tentativa antes de
          // cair para o modo compatível.
          if (attempt === 0) {
            await new Promise((r) => window.setTimeout(r, 800));
            continue;
          }
          break;
        }
      }
      if (!notConfigured) {
        this.opts.cb.onNotice?.(
          'Não consegui ligar o modo de voz novo — usando o modo compatível.',
        );
      }
    } else {
      this.opts.cb.onNotice?.(
        'Os minutos gratuitos de voz deste mês acabaram — usando o modo compatível.',
      );
    }
    // 2) Fallback PeerJS (modo compatível).
    const engine = new PeerJSEngine(
      this.opts.roomCode,
      this.opts.profile,
      this.opts.isHost,
      this.mediaCallbacks(),
    );
    await engine.start();
    this.media = engine;
    this.engine = 'peerjs';
    this.emit();
  }

  leave(): void {
    this.destroyed = true;
    const media = this.media;
    lastLeave = (async () => {
      try { this.seats.stop(); } catch { /* ignora */ }
      try { media?.leave(); } catch { /* ignora */ }
      // Respiro para o disconnect assíncrono do motor assentar.
      await new Promise((r) => window.setTimeout(r, 350));
    })();
    this.stopQuotaTimer();
    this.media = null;
    clearLiveKitToken(this.opts.roomCode);
  }

  // ---------- assentos ----------

  /**
   * Pede para subir no palco. O host sobe direto (primeiro assento
   * livre); a plateia entra na lista de pedidos do host.
   */
  async requestSeat(): Promise<void> {
    // Imunidade do UID 1: o dono do app sobe direto em qualquer sala,
    // sem aprovação do host e sem trava de cadeira (só não tira ninguém
    // de uma cadeira ocupada — palco cheio continua palco cheio).
    if (this.opts.isHost || isAppOwner(this.opts.profile.uid)) {
      const seat = !this.stageSeats().includes(0)
        ? 0
        : firstFreeSeat(
            this.stageSeats(),
            isAppOwner(this.opts.profile.uid) ? [] : [...this.locked],
          );
      if (seat === null) {
        this.opts.cb.onStageDenied();
        return;
      }
      await this.seats.setMySeat(seat);
      const ok = (await this.media?.enterStage()) ?? false;
      if (!ok) {
        this.opts.cb.onNotice?.(
          'Não consegui acessar o microfone. Permita o acesso e tente de novo.',
        );
        void this.seats.leaveSeat();
      }
      return;
    }
    if (this.inviteOnly && !this.canModerate) {
      this.opts.cb.onNotice?.('Nesta sala só sobe quem for convidado pelo dono ou admin.');
      return;
    }
    // Sala aberta: qualquer um sobe direto, sem ordem nem aprovação.
    const seat = firstFreeSeat(this.stageSeats(), this.canModerate ? [] : [...this.locked]);
    if (seat === null) { this.opts.cb.onStageDenied(); return; }
    await this.seats.setMySeat(seat);
    const ok = (await this.media?.enterStage()) ?? false;
    if (!ok) {
      this.opts.cb.onNotice?.('Não consegui acessar o microfone. Permita o acesso e tente de novo.');
      void this.seats.leaveSeat();
    }
  }

  /**
   * Senta numa cadeira específica (0-7). O host senta direto; quem já
   * está no palco troca de cadeira direto; quem está na plateia pede
   * aquele assento ao host (requested_seat). Tocar na própria cadeira
   * desce do palco (leaveSeat).
   */
  async takeSeat(seat: number): Promise<void> {
    if (this.stageSeats().includes(seat)) return;
    if (seat === 0 && !this.opts.isHost && !isAppOwner(this.opts.profile.uid)) {
      this.opts.cb.onNotice?.('A cadeira do dono é só do dono da sala.');
      return;
    }
    if (this.locked.has(seat) && !this.canModerate) {
      this.opts.cb.onNotice?.('Este assento está trancado pelo host.');
      return;
    }
    if (this.opts.isHost || isAppOwner(this.opts.profile.uid)) {
      const wasOnStage = this.lastMerged?.onStage ?? false;
      await this.seats.setMySeat(seat);
      if (!wasOnStage) {
        const ok = (await this.media?.enterStage()) ?? false;
        if (!ok) {
          this.opts.cb.onNotice?.(
            'Não consegui acessar o microfone. Permita o acesso e tente de novo.',
          );
          void this.seats.leaveSeat();
        }
      }
      return;
    }
    // Já estou no palco: troco de cadeira direto (já fui aprovado).
    if (this.seats.mySeat !== null) {
      await this.seats.setMySeat(seat);
      return;
    }
    if (this.inviteOnly && !this.canModerate) {
      this.opts.cb.onNotice?.('Nesta sala só sobe quem for convidado pelo dono ou admin.');
      return;
    }
    // Sala aberta: sobe direto na cadeira tocada.
    await this.seats.setMySeat(seat);
    const ok = (await this.media?.enterStage()) ?? false;
    if (!ok) {
      this.opts.cb.onNotice?.('Não consegui acessar o microfone. Permita o acesso e tente de novo.');
      void this.seats.leaveSeat();
    }
  }

  approveSeat(uid: string): Promise<void> {
    return this.seats.approve(uid);
  }

  rejectSeat(uid: string): Promise<void> {
    // Pedido do UID 1 não pode ser recusado (imunidade): recusar vira aprovar.
    if (isAppOwner(uid)) return this.seats.approve(uid);
    return this.seats.reject(uid);
  }

  /**
   * O host convida alguém da plateia para uma cadeira. O convidado
   * decide aceitar ou recusar (o convite chega pelo Supabase e/ou pelo
   * canal de dados do motor). `seat` = cadeira oferecida (null = primeira
   * livre na hora de aceitar — vale também para a cadeira Nº1, do host).
   */
  inviteToSeat(
    target: { uid: string; name: string; avatarUrl?: string; color: string },
    seat?: number,
  ): Promise<void> {
    return this.seats.invite(target, seat);
  }

  /** Aceito o convite do host (false = palco cheio, não deu para subir). */
  async acceptSeatInvite(id: string): Promise<boolean> {
    const seat = await this.seats.acceptInvite(id);
    if (seat === null) {
      this.opts.cb.onNotice?.('O palco está cheio no momento. Tente de novo mais tarde.');
      return false;
    }
    return true;
  }

  declineSeatInvite(id: string): void {
    void this.seats.declineInvite(id);
  }

  cancelSeatInvite(uid: string): void {
    void this.seats.cancelInvite(uid);
  }

  leaveSeat(): void {
    void this.seats.leaveSeat();
    this.media?.leaveStage();
  }

  private moderator = false;
  setModerator(on: boolean): void { this.moderator = on; }
  setRoomAdmins(uids: string[]): void {
    this.moderator = uids.includes(this.opts.profile.uid);
    this.media?.setAdminUids?.(uids);
  }
  private inviteOnly = false;
  setInviteOnly(on: boolean): void { this.inviteOnly = on; }
  private get canModerate(): boolean { return this.opts.isHost || this.moderator || isAppOwner(this.opts.profile.uid); }

  /** Cadeiras trancadas vindas do dono/admin (estado compartilhado). */
  setLockedSeats(seats: number[]): void {
    const next = new Set(seats.filter((s) => Number.isInteger(s) && s >= 0 && s <= 14));
    if (next.size === this.locked.size && [...next].every((s) => this.locked.has(s))) return;
    this.locked = next;
    saveLockedSeats(this.opts.roomCode, [...this.locked]);
    this.emit();
  }

  lockSeat(seat: number, locked: boolean): void {
    if (!this.canModerate) return;
    if (locked) this.locked.add(seat);
    else this.locked.delete(seat);
    saveLockedSeats(this.opts.roomCode, [...this.locked]);
    this.emit();
  }

  // ---------- mídia ----------

  setMic(on: boolean): void {
    this.media?.setMic(on);
  }

  setCam(on: boolean): void {
    this.media?.setCam(on);
  }

  switchCamera(): Promise<void> {
    return this.media?.switchCamera() ?? Promise.resolve();
  }

  /** O alvo é o dono do app? (imunidade do UID 1, camada do SDK) */
  private targetIsOwner(peerId: string): boolean {
    const peer =
      this.lastMerged?.peers.find((p) => p.meta.peerId === peerId) ??
      this.lastEngineSnap?.peers.find((p) => p.meta.peerId === peerId);
    return isAppOwner(peer?.meta.uid) || peerId === 'fallou-1';
  }

  hostMute(peerId: string): void {
    if (!this.canModerate || this.targetIsOwner(peerId)) return;
    this.media?.hostMute(peerId);
  }

  hostKick(peerId: string): void {
    if (!this.canModerate || this.targetIsOwner(peerId)) return;
    this.media?.hostKick(peerId);
  }

  removeFromStage(peerId: string): void {
    if (!this.canModerate || this.targetIsOwner(peerId)) return;
    this.media?.removeFromStage(peerId);
  }

  sendChat(text: string): void {
    this.media?.sendChat(text);
  }

  sendVoiceMessage(audioUrl: string, duration: number): void {
    this.media?.sendVoiceMessage(audioUrl, duration);
  }

  sendGift(event: GiftEvent): void {
    this.media?.sendGift(event);
  }

  sendReaction(emoji: string): void {
    this.media?.sendReaction(emoji);
  }

  sendCustom(msg: import('../types').RoomCustomMessage): void {
    this.media?.sendCustom(msg);
  }

  /**
   * Transmite meu visual equipado (moldura + balão) para todo mundo na
   * sala, na hora — sem reentrar. O motor (LiveKit ou PeerJS) decide o
   * transporte; a tela só chama quando o visual muda com a sala aberta.
   */
  broadcastLook(): void {
    this.media?.broadcastLook();
  }

  unlockAudio(): void {
    if (this.media) this.media.unlockAudio();
    else unlockAudioContext();
  }

  playTestTone(): void {
    if (this.media) this.media.playTestTone();
    else playTone();
  }

  // ---------- internos ----------

  private mediaCallbacks(): MediaEngineCallbacks {
    return {
      onSnapshot: (snap) => {
        this.lastEngineSnap = snap;
        this.seats.pruneToPresent(new Set(snap.peers.map((p) => p.meta.uid)));
        this.syncSeatsFromEngine(snap);
        this.guardMySeat(snap);
        this.emit();
      },
      onError: (msg) => this.opts.cb.onError(msg),
      onKicked: () => {
        if (!isAppOwner(this.opts.profile.uid)) this.opts.cb.onKicked();
      },
      onGift: (event) => this.opts.cb.onGift(event),
      onReaction: (event) => this.opts.cb.onReaction?.(event),
      onCustom: (msg, senderUid) => this.opts.cb.onCustom?.(msg, senderUid),
      onStageDenied: () => {
        if (!isAppOwner(this.opts.profile.uid)) this.opts.cb.onStageDenied();
      },
      onRemovedFromStage: () => {
        if (isAppOwner(this.opts.profile.uid)) return;
        void this.seats.setMySeat(null);
      },
      onStageRequest: (peerId) => {
        const peer = this.lastEngineSnap?.peers.find((p) => p.meta.peerId === peerId);
        if (!peer) return;
        this.seats.handleSignal({
          type: 'seat-request',
          uid: peer.meta.uid,
          name: peer.meta.name,
          avatarUrl: peer.meta.avatarUrl,
          color: peer.meta.color,
        });
      },
      onSeatGranted: (seat) => {
        void this.seats.setMySeat(seat);
      },
      onSeatSignal: (msg) => {
        this.seats.handleSignal(msg);
      },
      onDisconnected: () => {
        this.opts.cb.onError(
          'A conexão de voz caiu. Entre na sala de novo — se o problema continuar, o app usa o modo compatível.',
        );
      },
    };
  }

  /**
   * Meu pedido foi aprovado: subo no palco (o motor pede microfone e
   * câmera neste momento). Sem mídia, volto para a plateia.
   */
  private async enterStageAfterGrant(): Promise<void> {
    if (!this.media) return;
    const ok = await this.media.enterStage();
    if (!ok) {
      this.opts.cb.onNotice?.(
        'Não consegui acessar o microfone. Permita o acesso e tente de novo.',
      );
      void this.seats.leaveSeat();
    }
  }

  private seatRecoveryAt = 0;
  private seatRecovering = false;

  /**
   * Guarda da cadeira (Gabriel, 2026-12-14): quem está sentado não cai
   * porque o motor piscou. Durante um presente em vídeo (tela cheia com
   * som, decodificador pesado), o microfone pode sumir por um instante
   * do snapshot do motor (foco de áudio do Android, track encerrada,
   * roster transitório). Antes, esse snapshot era espelhado no banco
   * como "desceu" e a pessoa caía da cadeira ao receber o presente.
   * Agora snapshot NUNCA derruba: só descida explícita (leaveSeat,
   * remoção pelo dono/admin, Cinema) limpa a cadeira. Se estou sentado
   * e o motor diz que saí do palco, recupero a mídia na mesma cadeira.
   */
  private guardMySeat(snap: RoomSnapshot): void {
    if (this.destroyed || this.seats.mySeat === null || !this.media) return;
    const self = snap.peers.find((p) => p.meta.peerId === snap.selfId);
    if (!self || self.meta.onStage) return;
    const now = Date.now();
    if (this.seatRecovering || now - this.seatRecoveryAt < 5000) return;
    this.seatRecovering = true;
    this.seatRecoveryAt = now;
    void this.media
      .enterStage()
      .catch(() => false)
      .finally(() => {
        this.seatRecovering = false;
      });
  }

  /**
   * No modo PeerJS, espelha no SeatStore (que persiste na nuvem) só os
   * assentos POSITIVOS do motor. Snapshot dizendo "plateia" não limpa
   * cadeira de ninguém — nem a minha, nem a dos outros: descida de
   * verdade chega pelo caminho explícito (a própria pessoa escreve
   * seat null ao descer; remoção idem). No modo LiveKit, o SeatStore
   * manda — aqui não se faz nada.
   */
  private syncSeatsFromEngine(snap: RoomSnapshot): void {
    if (this.engine !== 'peerjs') return;
    const self = snap.peers.find((p) => p.meta.peerId === snap.selfId);
    if (self?.meta.onStage) {
      void this.seats.setMySeat(self.meta.seat);
    }
    for (const p of snap.peers) {
      if (p.meta.peerId === snap.selfId || !p.meta.onStage) continue;
      void this.seats.setSeatRemote(p.meta.uid, p.meta.seat);
    }
  }

  private stageSeats(): number[] {
    const snap = this.lastMerged ?? this.lastEngineSnap;
    if (!snap) return [];
    return snap.peers.filter((p) => p.meta.seat < 15).map((p) => p.meta.seat);
  }

  private startQuotaTimer(): void {
    this.stopQuotaTimer();
    this.quotaTimer = window.setInterval(() => {
      if (this.destroyed) return;
      recordLiveKitMinutes(1);
      if (quotaShouldWarn()) {
        markQuotaWarned();
        this.opts.cb.onNotice?.(
          'Você já usou 80% dos minutos gratuitos de voz deste mês. Quando acabar, o app usa o modo compatível.',
        );
      }
    }, 60_000);
  }

  private stopQuotaTimer(): void {
    if (this.quotaTimer !== null) {
      window.clearInterval(this.quotaTimer);
      this.quotaTimer = null;
    }
  }

  /**
   * Monta o snapshot da tela: o snapshot do motor + assentos do
   * SeatStore (quando ele sabe) + pedidos de palco + assentos trancados.
   */
  private emit(): void {
    const base = this.lastEngineSnap;
    if (!base || !this.media || this.destroyed) return;

    // Sessão duplicada do mesmo usuário (ex.: celular + navegador):
    // fica uma só, preferindo quem está no palco / eu mesmo — sem isso
    // a pessoa pisca subindo e descendo para os outros.
    const byUid = new Map<string, (typeof base.peers)[number]>();
    for (const p of base.peers) {
      const cur = byUid.get(p.meta.uid);
      if (!cur) { byUid.set(p.meta.uid, p); continue; }
      const score = (x: typeof p) => (x.meta.peerId === base.selfId ? 2 : 0) + (x.meta.onStage ? 1 : 0);
      if (score(p) > score(cur)) byUid.set(p.meta.uid, p);
    }
    const peers = [...byUid.values()].map((p) => {
      const copy = { ...p, meta: { ...p.meta } };
      if (!this.seats.hasSeatEntry(copy.meta.uid)) return copy;
      const seat = this.seats.seatFor(copy.meta.uid);
      if (seat === null) {
        copy.meta.onStage = false;
        copy.meta.seat = 100;
      } else {
        copy.meta.onStage = true;
        copy.meta.seat = seat;
      }
      return copy;
    });
    // Renumera a plateia (8+) e ordena por assento.
    let audienceSeat = 100;
    for (const p of peers) {
      if (!p.meta.onStage) p.meta.seat = audienceSeat++;
    }
    peers.sort((a, b) => a.meta.seat - b.meta.seat);
    const self = peers.find((p) => p.meta.peerId === base.selfId);

    this.lastMerged = {
      ...base,
      peers,
      onStage: self?.meta.onStage ?? base.onStage,
      engine: this.engine,
      seatRequests: [...this.seats.requests],
      seatPending: this.seats.myPending && !(self?.meta.onStage ?? false),
      lockedSeats: [...this.locked],
      seatInvites: [...this.seats.invites],
      sentSeatInvites: [...this.seats.sentInvites],
    };
    this.opts.cb.onSnapshot(this.lastMerged);
  }
}
