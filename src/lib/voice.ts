import Peer from 'peerjs';
import type { DataConnection, MediaConnection } from 'peerjs';
import type { ChatMessage, GiftEvent, PeerMeta, Profile, WireMessage } from './types';
import { randomUid } from './types';

export interface PeerState {
  meta: PeerMeta;
  stream: MediaStream | null;
  speaking: boolean;
}

export interface LeaderboardEntry {
  name: string;
  avatar: string;
  color: string;
  total: number;
  count: number;
}

export interface RoomSnapshot {
  selfId: string;
  hostId: string;
  peers: PeerState[];
  chat: ChatMessage[];
  gifts: GiftEvent[];
  leaderboard: LeaderboardEntry[];
}

interface EngineCallbacks {
  onSnapshot: (snap: RoomSnapshot) => void;
  onError: (msg: string) => void;
  onKicked: () => void;
  onGift: (event: GiftEvent) => void;
}

const HOST_SUFFIX = 'host';

export function hostPeerId(roomCode: string): string {
  return `fallou-${roomCode}-${HOST_SUFFIX}`;
}

function makePeerId(roomCode: string, uid: string): string {
  return `fallou-${roomCode}-${uid}`;
}

export class VoiceEngine {
  private roomCode: string;
  private profile: Profile;
  private isHost: boolean;
  private cb: EngineCallbacks;
  private peer: Peer | null = null;
  private localStream: MediaStream | null = null;
  private selfId = '';
  private hostId = '';
  private facingMode: 'user' | 'environment' = 'user';

  private conns = new Map<string, DataConnection>();
  private calls = new Map<string, MediaConnection>();
  private peers = new Map<string, PeerState>();
  private chat: ChatMessage[] = [];
  private giftTotals = new Map<string, LeaderboardEntry>();
  private giftFeed: GiftEvent[] = [];

  private audioCtx: AudioContext | null = null;
  private analysers = new Map<string, AnalyserNode>();
  private analyserData = new Uint8Array(256);
  private speakTimer: number | null = null;
  private connectTimer: number | null = null;
  private destroyed = false;

  constructor(roomCode: string, profile: Profile, isHost: boolean, cb: EngineCallbacks) {
    this.roomCode = roomCode;
    this.profile = profile;
    this.isHost = isHost;
    this.cb = cb;
  }

  get myPeerId(): string {
    return this.selfId;
  }

  get stream(): MediaStream | null {
    return this.localStream;
  }

  async start(): Promise<void> {
    this.selfId = this.isHost ? hostPeerId(this.roomCode) : makePeerId(this.roomCode, this.profile.uid);
    this.hostId = hostPeerId(this.roomCode);

    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
    });

    const selfMeta = this.makeMeta(0);
    this.peers.set(this.selfId, { meta: selfMeta, stream: this.localStream, speaking: false });

    this.peer = new Peer(this.selfId, {
      host: '0.peerjs.com',
      port: 443,
      path: '/',
      secure: true,
      debug: 0,
    });

    this.peer.on('open', () => {
      if (this.isHost) {
        this.pushSystem(`${this.profile.name} criou a sala`);
      } else {
        this.connectTo(this.hostId);
        this.connectTimer = window.setTimeout(() => {
          if (!this.conns.has(this.hostId)) {
            this.cb.onError('Não consegui entrar na sala. O host pode estar offline ou o código está errado.');
          }
        }, 12000);
      }
      this.emit();
    });

    this.peer.on('connection', (conn) => this.registerConn(conn));
    this.peer.on('call', (call) => {
      call.answer(this.localStream ?? undefined);
      this.registerCall(call);
    });
    this.peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') {
        this.cb.onError('Sala não encontrada. Verifique o código e tente de novo.');
      } else if (err.type === 'network' || err.type === 'server-error') {
        this.cb.onError('Falha de conexão com o servidor de sinalização. Verifique sua internet.');
      }
    });

    this.startSpeakingDetection();
  }

  // ---------- metadados ----------

  private makeMeta(seat: number): PeerMeta {
    return {
      peerId: this.selfId,
      uid: this.profile.uid,
      name: this.profile.name,
      avatar: this.profile.avatar,
      color: this.profile.color,
      isHost: this.isHost,
      seat,
      micOn: true,
      camOn: true,
    };
  }

  private nextSeat(): number {
    return this.peers.size;
  }

  // ---------- conexões ----------

  private connectTo(peerId: string): void {
    if (!this.peer || peerId === this.selfId || this.conns.has(peerId)) return;
    const conn = this.peer.connect(peerId, { reliable: true });
    this.registerConn(conn);
  }

  private registerConn(conn: DataConnection): void {
    if (this.conns.has(conn.peer)) return;
    this.conns.set(conn.peer, conn);
    conn.on('open', () => {
      conn.send({ type: 'hello', meta: this.makeMeta(this.peers.get(this.selfId)?.meta.seat ?? 0) } satisfies WireMessage);
      if (conn.peer !== this.hostId) {
        // garante o canal de mídia com esse peer
        this.callPeer(conn.peer);
      }
    });
    conn.on('data', (raw) => this.handleMessage(conn.peer, raw as WireMessage));
    conn.on('close', () => this.handlePeerGone(conn.peer));
    conn.on('error', () => this.handlePeerGone(conn.peer));
  }

  private callPeer(peerId: string): void {
    if (!this.peer || !this.localStream || peerId === this.selfId || this.calls.has(peerId)) return;
    const call = this.peer.call(peerId, this.localStream);
    if (call) this.registerCall(call);
  }

  private registerCall(call: MediaConnection): void {
    if (this.calls.has(call.peer)) return;
    this.calls.set(call.peer, call);
    call.on('stream', (stream) => {
      const state = this.peers.get(call.peer);
      if (state) {
        state.stream = stream;
        this.attachAnalyser(call.peer, stream);
        this.emit();
      }
    });
    call.on('close', () => {
      this.calls.delete(call.peer);
    });
    call.on('error', () => {
      this.calls.delete(call.peer);
    });
  }

  // ---------- mensagens ----------

  private broadcast(msg: WireMessage, except?: string): void {
    for (const [id, conn] of this.conns) {
      if (id === except) continue;
      try {
        conn.send(msg);
      } catch {
        // conexão instável — ignora
      }
    }
  }

  private sendTo(peerId: string, msg: WireMessage): void {
    try {
      this.conns.get(peerId)?.send(msg);
    } catch {
      // ignora
    }
  }

  private handleMessage(fromId: string, msg: WireMessage): void {
    if (this.destroyed) return;
    switch (msg.type) {
      case 'hello': {
        const meta = { ...msg.meta, peerId: fromId };
        if (!this.peers.has(fromId)) {
          if (this.isHost) {
            meta.seat = this.nextSeat();
            this.peers.set(fromId, { meta, stream: null, speaking: false });
            this.pushSystem(`${meta.name} entrou na sala`);
            this.broadcast({ type: 'peer-joined', meta });
            this.broadcastRoster();
          } else {
            this.peers.set(fromId, { meta, stream: null, speaking: false });
            this.emit();
          }
        }
        // responde com hello de volta quando quem recebeu não é o host
        if (!this.isHost && fromId === this.hostId) {
          // host já responde com roster; nada a fazer
        }
        break;
      }
      case 'roster': {
        this.hostId = msg.hostId;
        for (const meta of msg.peers) {
          if (meta.peerId === this.selfId) continue;
          if (!this.peers.has(meta.peerId)) {
            this.peers.set(meta.peerId, { meta, stream: null, speaking: false });
            this.connectTo(meta.peerId);
            this.callPeer(meta.peerId);
          }
        }
        this.emit();
        break;
      }
      case 'peer-joined': {
        if (msg.meta.peerId === this.selfId) break;
        if (!this.peers.has(msg.meta.peerId)) {
          this.peers.set(msg.meta.peerId, { meta: msg.meta, stream: null, speaking: false });
          this.pushSystem(`${msg.meta.name} entrou na sala`);
          this.connectTo(msg.meta.peerId);
          this.callPeer(msg.meta.peerId);
          this.emit();
        }
        break;
      }
      case 'peer-left': {
        this.removePeer(msg.peerId);
        break;
      }
      case 'peer-state': {
        const p = this.peers.get(msg.peerId);
        if (p) {
          p.meta.micOn = msg.micOn;
          p.meta.camOn = msg.camOn;
          this.emit();
        }
        break;
      }
      case 'chat': {
        this.chat.push(msg.msg);
        if (this.chat.length > 200) this.chat = this.chat.slice(-200);
        this.emit();
        break;
      }
      case 'gift': {
        this.applyGift(msg.event);
        this.cb.onGift(msg.event);
        break;
      }
      case 'mute': {
        if (msg.targetId === this.selfId) this.setMic(false, true);
        break;
      }
      case 'kick': {
        if (msg.targetId === this.selfId) {
          this.cb.onKicked();
        }
        break;
      }
      case 'seat': {
        const p = this.peers.get(msg.peerId);
        if (p) {
          p.meta.seat = msg.seat;
          this.emit();
        }
        break;
      }
    }
  }

  private broadcastRoster(): void {
    const peers = [...this.peers.values()].map((p) => p.meta);
    this.broadcast({ type: 'roster', peers, hostId: this.hostId });
  }

  private removePeer(peerId: string): void {
    const p = this.peers.get(peerId);
    if (!p) return;
    this.peers.delete(peerId);
    this.conns.get(peerId)?.close();
    this.conns.delete(peerId);
    this.calls.get(peerId)?.close();
    this.calls.delete(peerId);
    this.analysers.delete(peerId);
    this.pushSystem(`${p.meta.name} saiu da sala`);
    if (this.isHost) this.broadcastRoster();
    this.emit();
  }

  private handlePeerGone(peerId: string): void {
    if (peerId === this.hostId && !this.isHost) {
      this.cb.onError('O host saiu — a sala foi encerrada.');
      return;
    }
    if (this.peers.has(peerId)) this.removePeer(peerId);
  }

  // ---------- ações do usuário ----------

  sendChat(text: string): void {
    const msg: ChatMessage = {
      id: randomUid(),
      from: this.profile.name,
      avatar: this.profile.avatar,
      color: this.profile.color,
      text,
      at: Date.now(),
    };
    this.chat.push(msg);
    this.broadcast({ type: 'chat', msg });
    this.emit();
  }

  sendGift(event: GiftEvent): void {
    this.applyGift(event);
    this.broadcast({ type: 'gift', event });
    this.cb.onGift(event);
  }

  private applyGift(event: GiftEvent): void {
    this.giftFeed.push(event);
    if (this.giftFeed.length > 50) this.giftFeed = this.giftFeed.slice(-50);
    const key = event.toPeerId;
    const cur = this.giftTotals.get(key) ?? {
      name: event.toName,
      avatar: this.peers.get(key)?.meta.avatar ?? event.toName.charAt(0).toUpperCase(),
      color: this.peers.get(key)?.meta.color ?? '#a855f7',
      total: 0,
      count: 0,
    };
    cur.total += event.price;
    cur.count += 1;
    this.giftTotals.set(key, cur);
    this.emit();
  }

  setMic(on: boolean, fromHost = false): void {
    const track = this.localStream?.getAudioTracks()[0];
    if (track) track.enabled = on;
    const self = this.peers.get(this.selfId);
    if (self) {
      self.meta.micOn = on;
      this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: on, camOn: self.meta.camOn });
      if (fromHost) this.pushSystem('O host te mutou');
      this.emit();
    }
  }

  setCam(on: boolean): void {
    const track = this.localStream?.getVideoTracks()[0];
    if (track) track.enabled = on;
    const self = this.peers.get(this.selfId);
    if (self) {
      self.meta.camOn = on;
      this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: self.meta.micOn, camOn: on });
      this.emit();
    }
  }

  async switchCamera(): Promise<void> {
    if (!this.localStream) return;
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facingMode },
      });
      const newTrack = newStream.getVideoTracks()[0];
      const oldTrack = this.localStream.getVideoTracks()[0];
      if (oldTrack) {
        this.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      this.localStream.addTrack(newTrack);
      for (const call of this.calls.values()) {
        const pc = (call as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
        const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(newTrack);
      }
      this.emit();
    } catch {
      this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    }
  }

  hostMute(targetId: string): void {
    if (!this.isHost) return;
    this.sendTo(targetId, { type: 'mute', targetId });
  }

  hostKick(targetId: string): void {
    if (!this.isHost || targetId === this.selfId) return;
    this.sendTo(targetId, { type: 'kick', targetId });
    window.setTimeout(() => this.removePeer(targetId), 400);
  }

  // ---------- detecção de fala ----------

  /**
   * Desbloqueia a saída de áudio: deve ser chamado a partir de um gesto do
   * usuário (toque/clique). No Android/Chrome, um AudioContext criado sem
   * gesto fica "suspended" e o autoplay com som de elementos criados depois
   * é bloqueado — é por isso que o áudio remoto podia ficar mudo.
   */
  unlockAudio(): void {
    try {
      this.audioCtx ??= new AudioContext();
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    } catch {
      // sem áudio de análise — a reprodução pelos elementos continua
    }
  }

  /** Toca um tom curto (880 Hz, 0,5 s) para confirmar que a saída de áudio do aparelho funciona. */
  playTestTone(): void {
    try {
      this.unlockAudio();
      const ctx = this.audioCtx;
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.25, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.55);
    } catch {
      // ignora — o botão apenas não toca o tom
    }
  }

  private attachAnalyser(peerId: string, stream: MediaStream): void {
    try {
      this.audioCtx ??= new AudioContext();
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
      const src = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      this.analysers.set(peerId, analyser);
    } catch {
      // áudio continua funcionando mesmo sem o analisador
    }
  }

  private startSpeakingDetection(): void {
    this.speakTimer = window.setInterval(() => {
      if (this.destroyed) return;
      let changed = false;
      const check = (id: string, stream: MediaStream | null) => {
        const state = this.peers.get(id);
        if (!state) return;
        let speaking = false;
        if (stream && state.meta.micOn) {
          if (!this.analysers.has(id)) this.attachAnalyser(id, stream);
          const analyser = this.analysers.get(id);
          if (analyser) {
            analyser.getByteTimeDomainData(this.analyserData);
            let sum = 0;
            for (let i = 0; i < this.analyserData.length; i++) {
              sum += Math.abs(this.analyserData[i] - 128);
            }
            speaking = sum / this.analyserData.length > 4;
          }
        }
        if (state.speaking !== speaking) {
          state.speaking = speaking;
          changed = true;
        }
      };
      for (const [id, p] of this.peers) check(id, p.stream);
      if (changed) this.emit();
    }, 180);
  }

  // ---------- snapshot / saída ----------

  private pushSystem(text: string): void {
    this.chat.push({
      id: randomUid(),
      from: 'Fallou',
      avatar: '',
      color: '#a855f7',
      text,
      at: Date.now(),
      system: true,
    });
    this.emit();
  }

  private emit(): void {
    const peers = [...this.peers.values()].sort((a, b) => a.meta.seat - b.meta.seat);
    const leaderboard = [...this.giftTotals.values()].sort((a, b) => b.total - a.total);
    this.cb.onSnapshot({
      selfId: this.selfId,
      hostId: this.hostId,
      peers,
      chat: [...this.chat],
      gifts: [...this.giftFeed],
      leaderboard,
    });
  }

  leave(): void {
    this.destroyed = true;
    if (this.speakTimer !== null) window.clearInterval(this.speakTimer);
    if (this.connectTimer !== null) window.clearTimeout(this.connectTimer);
    this.broadcast({ type: 'peer-left', peerId: this.selfId });
    for (const conn of this.conns.values()) conn.close();
    for (const call of this.calls.values()) call.close();
    this.conns.clear();
    this.calls.clear();
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.audioCtx?.close().catch(() => undefined);
    this.peer?.destroy();
    this.peer = null;
  }
}
