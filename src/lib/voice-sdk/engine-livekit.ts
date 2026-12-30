import { ParticipantEvent, Room, RoomEvent, Track } from 'livekit-client';
import { withTimeout } from '../withTimeout';
import { captureVoiceError } from '../errorMonitoring/monitor';
import type { Participant, RemoteParticipant } from 'livekit-client';
import type { ChatMessage, GiftEvent, Profile, RoomCustomMessage, WireMessage } from '../types';
import { avatarInitial, randomUid } from '../types';
import { levelFromXp } from '../level';
import { loadAccessories } from '../social';
import { canModerateRoom, canModerateTarget, isOfficialOwnerUid, type RoomAuthority } from '../roomModeration';
import { isAppOwner, OWNER_UID } from '../staff';
import { GiftComboAggregator, GiftWireGuard, isValidUid, safeColor, safeDisplayName, safeImageUrl, sanitizeChatMessage, sanitizeCustomMessage, sanitizeGiftEvent, sanitizeLook, sanitizeReaction } from '../wireGuard';
import { sanitizeFrameForUid, sanitizeRemoteFrameForUid } from '../accessories';
import { verifyGiftEventOnServer } from '../serverRpc';
import type { LeaderboardEntry, PeerState } from '../voice';
import { fetchLiveKitToken, requestStagePermission } from './tokens';
import type { TokenFailureReason } from './tokens';
import { closeAudioContext, playTestTone as playTone, unlockAudioContext } from './audio';
import type { MediaEngine, MediaEngineCallbacks, SeatSignal } from './types';

/**
 * Motor LiveKit (único motor de voz, SFU). O app nunca importa
 * `livekit-client` direto: só este arquivo conhece o LiveKit.
 * Se a conexão cair, o SDK reconecta aqui mesmo, sem tocar na
 * tela da sala e sem caminho alternativo sem identidade.
 *
 * Como funciona:
 * - Token JWT vem de /api/livekit-token (Fase 0) — o segredo nunca passa
 *   por aqui. Identidade: `fallou-<uid>`; sala: `fallou-<código>`.
 * - Entrada como ouvinte: nada publicado. Quem sobe no palco publica
 *   microfone (sala só de voz; Cinema é só YouTube sincronizado).
 * - Assento é regra de negócio do Fallou (SeatStore/Supabase) — aqui o
 *   assento só viaja nos sinais do canal de dados e no mapa local
 *   `seatByUid`, para salas sem Supabase.
 * - Chat e presentes, em salas sem Supabase, trafegam pelo canal de
 *   dados do LiveKit (tópico `fallou-wire`). Em salas com Supabase,
 *   o chat vai pelo banco (como hoje).
 * - Quem fala vem de `isSpeaking` do LiveKit (sem AnalyserNode manual).
 * - O som vem do MediaStream de áudio que a sala usa na cadeira;
 *   track de câmera (cliente antigo/modificado) é ignorada.
 *
 * - O efeito de entrada (item 9) viaja na mensagem 'look' do canal de
 *   dados (como moldura e balão): quem sobe no palco com efeito equipado
 *   dispara a animação na tela de todo mundo (RoomView lê
 *   meta.entryEffect). O token dura 1h; se a sala passar disso e a
 *   conexão cair, o SDK pede um token novo só na próxima entrada (o
 *   LiveKit renova a sessão sozinho enquanto estiver conectado).
 */

const WIRE_TOPIC = 'fallou-wire';

interface LiveKitMeta {
  uid?: string;
  avatarUrl?: string | null;
  color?: string | null;
  /** Moldura de avatar vestida (loja, migração 015) — vai no token. */
  frame?: string | null;
}

export interface LiveKitEngineOptions {
  /** UID do host da sala (para marcar o trono/coroa nos outros). Sem ele, ninguém aparece como host. */
  hostUid?: string;
}

export class LiveKitEngine implements MediaEngine {
  private roomCode: string;
  private profile: Profile;
  private isHost: boolean;
  private cb: MediaEngineCallbacks;
  private hostUid?: string;
  private adminUids = new Set<string>();
  private adminsKnown = false;
  private revokedUids = new Set<string>();
  setRevokedUids(uids: string[]): void {
    this.revokedUids = new Set(uids.filter((u) => u !== '1'));
  }
  private forceMuted = false;
  private startMuted = true;
  private selfMuted = false;
  setSelfMuted(on: boolean): void {
    this.selfMuted = on;
  }
  private officialRoom = false;
  setOfficialRoom(on: boolean): void {
    this.officialRoom = on;
    if (on) {
      // Oficial não tem hostUid aprendido/declarado.
      this.hostUid = undefined;
      this.adminUids = new Set(); // oficial não tem admin nomeado
    }
  }
  setAdminUids(uids: string[], known = true): void {
    // UID 1 nunca entra como admin da sala (ele está acima da sala);
    // na oficial UID 1–3 são donos, nunca admin nomeado.
    this.adminUids = this.officialRoom
      ? new Set()
      : new Set(uids.filter((u) => u !== '1'));
    if (known) this.adminsKnown = true;
  }
  setForceMuted(on: boolean): void {
    this.forceMuted = on && !isAppOwner(this.profile.uid)
      && !(this.officialRoom && isOfficialOwnerUid(this.profile.uid));
    if (this.forceMuted) this.setMic(false);
  }
  setStartMuted(on: boolean): void {
    this.startMuted = on && !isAppOwner(this.profile.uid)
      && !(this.officialRoom && isOfficialOwnerUid(this.profile.uid));
  }
  setHostUid(uid: string): void {
    if (this.officialRoom) return;
    if (!this.hostUid) this.hostUid = uid;
  }

  private authority(): RoomAuthority {
    return {
      hostUid: this.officialRoom ? undefined : this.hostUid ?? (this.isHost ? this.profile.uid : undefined),
      adminUids: this.officialRoom ? [] : [...this.adminUids],
      adminsKnown: this.adminsKnown,
      official: this.officialRoom,
      revokedUids: [...this.revokedUids],
    };
  }

  /** Quem mandou pode moderar a sala? (dono, admin nomeado ou UID 1) */
  private senderCanModerate(senderUid: string): boolean {
    if (this.isHost && !this.officialRoom && senderUid === this.profile.uid) return true;
    return canModerateRoom(senderUid, this.authority());
  }

  /** Eu posso moderar este alvo? (UID 1 nunca; dono só pelo UID 1) */
  private canModerateUid(targetUid: string): boolean {
    if (this.isHost && !this.officialRoom && !isAppOwner(targetUid) && targetUid !== this.profile.uid) return true;
    return canModerateTarget(this.profile.uid, targetUid, this.authority());
  }

  /**
   * Aprende cadeado/tamanho da sala só de quem pode moderar (ou da
   * minha própria ação moderando localmente), para conferir
   * concessão de palco contra o estado local conhecido.
   */
  private trackRoomState(msg: RoomCustomMessage, senderUid?: string): void {
    const mine = senderUid === undefined;
    const authorized = mine
      ? canModerateRoom(this.profile.uid, this.authority())
        || (this.isHost && !this.officialRoom)
      : this.senderCanModerate(senderUid);
    if (!authorized) return;
    // Cadeado/tamanho na oficial é configuração de dono UID 1–3:
    // staff não ensina estado de configuração a este aparelho.
    if (this.officialRoom && (msg.kind === 'locked-seats' || msg.kind === 'seat-count')) {
      const actor = mine ? this.profile.uid : senderUid;
      if (!actor || !isOfficialOwnerUid(actor) || this.revokedUids.has(actor)) return;
      if (msg.kind === 'seat-count') { this.knownSeatCount = 15; return; }
    }
    if (msg.kind === 'locked-seats') {
      this.knownLockedSeats = new Set(msg.seats.filter((s) => s >= 0 && s <= 14));
    } else if (msg.kind === 'seat-count') {
      const fromHost = mine
        ? this.isHost || (this.officialRoom && isOfficialOwnerUid(this.profile.uid))
        : senderUid === this.hostUid || (this.officialRoom && isOfficialOwnerUid(senderUid));
      if (fromHost && [4, 8, 12, 15].includes(msg.count)) this.knownSeatCount = msg.count;
    }
  }

  /** Cadeira concedida está livre, destrancada e dentro da sala? */
  private stageSeatGrantOk(seat: number, targetIdentity: string): boolean {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.knownSeatCount) return false;
    if (this.knownLockedSeats.has(seat)) return false;
    for (const [identity, taken] of this.seatByUid) {
      if (identity !== targetIdentity && taken === seat) return false;
    }
    return true;
  }

  private room: Room | null = null;
  private selfIdentity = '';
  private destroyed = false;

  /** Motivo da última falha ao buscar o token (para o SDK decidir o aviso). */
  lastTokenReason: TokenFailureReason | null = null;
  /** Código estável e motivo do servidor da última falha de token. */
  lastTokenCode: string | null = null;
  lastTokenDetail: string | null = null;

  private chat: ChatMessage[] = [];
  private giftTotals = new Map<string, LeaderboardEntry>();
  private giftFeed: GiftEvent[] = [];
  private seatByUid = new Map<string, number>();
  /** Visual equipado ao vivo (moldura + balão) por participante — vem da
   * mensagem 'look' do canal de dados e vale mais que o meta do token
   * (que fica em cache ~55 min). Sem ele, a troca de moldura/balão no
   * meio da sessão só aparecia na próxima entrada. O efeito de entrada
   * equipado viaja junto no 'look' (entryEffect). */
  private lookByPeerId = new Map<string, { frame?: string; bubble?: string; displayTag?: string; wave?: string; entryEffect?: string }>();
  /** MediaStream de áudio por participante — estável, só troca as trilhas. */
  private streams = new Map<string, MediaStream>();
  private speakingHandlers = new Map<string, () => void>();
  private levelTimer: ReturnType<typeof setInterval> | null = null;
  /** Estado local conhecido (cadeado/tamanho) p/ conferir concessão de palco. */
  private knownLockedSeats = new Set<number>();
  private knownSeatCount = 15;
  private giftGuard = new GiftWireGuard();
  private giftAggregator = new GiftComboAggregator();
  private giftFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private wireWindows = new Map<string, number[]>();

  private wireRateOk(peerId: string, kind: string, max: number, windowMs: number): boolean {
    const key = `${kind}:${peerId}`;
    const now = Date.now();
    const hits = (this.wireWindows.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= max) {
      this.wireWindows.set(key, hits);
      return false;
    }
    hits.push(now);
    this.wireWindows.set(key, hits);
    if (this.wireWindows.size > 1000) this.wireWindows.clear();
    return true;
  }

  private hostIdentity(): string | null {
    if (this.hostUid && isValidUid(this.hostUid)) return `fallou-${this.hostUid}`;
    return this.isHost ? this.selfIdentity : null;
  }
  private lastLevelKey = '';
  private stageIntent = 0;

  constructor(
    roomCode: string,
    profile: Profile,
    isHost: boolean,
    cb: MediaEngineCallbacks,
    opts?: LiveKitEngineOptions,
  ) {
    this.roomCode = roomCode;
    this.profile = profile;
    this.isHost = isHost;
    this.cb = cb;
    this.hostUid = opts?.hostUid;
  }

  get myPeerId(): string {
    return this.selfIdentity;
  }

  get stream(): MediaStream | null {
    return this.streams.get(this.selfIdentity) ?? null;
  }

  async start(): Promise<void> {
    const res = await fetchLiveKitToken(this.roomCode, this.profile);
    if (!res.ok || !res.token) {
      this.lastTokenReason = res.reason ?? 'error';
      this.lastTokenCode = res.code ?? null;
      this.lastTokenDetail = res.detail ?? null;
      throw new Error(`livekit-token:${this.lastTokenReason}`);
    }
    this.lastTokenReason = null;
    this.lastTokenCode = null;
    this.lastTokenDetail = null;
    if (this.destroyed) throw new Error('livekit-aborted');
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    this.attachRoomEvents(room);
    await withTimeout(room.connect(res.token.url, res.token.token), 12000);
    if (this.destroyed) {
      void room.disconnect(true).catch(() => undefined);
      throw new Error('livekit-aborted');
    }
    this.selfIdentity = room.localParticipant.identity;
    this.attachSpeaking(room.localParticipant);
    // Visual equipado ao vivo: o meta do token pode estar em cache (~55 min)
    // com a moldura antiga — o 'look' lido na hora corrige para todo mundo.
    this.publishLook();
    this.pushSystem(`${this.profile.name} entrou na sala`);
    // Todo mundo entra como ouvinte — NINGUÉM sobe no palco sozinho na
    // entrada, nem o host (correção do bug do host duplicado: antes o host
    // publicava o microfone na hora e aparecia no destaque E na cadeira
    // Nº1). Quem quiser falar sobe pelo botão ou tocando numa cadeira.
    this.emit();
    this.startLevelPolling();
  }

  /**
   * Onda sonora sincronizada com a voz: o LiveKit só avisa quando falar
   * começa/termina (IsSpeakingChanged), mas o nível de áudio muda o tempo
   * todo. A cada 150 ms, se o nível (em degraus de 0.25) de alguém mudou,
   * reemite — a onda na cadeira cresce e diminui junto com a voz.
   */
  private startLevelPolling(): void {
    if (this.levelTimer !== null) return;
    this.levelTimer = setInterval(() => {
      const room = this.room;
      if (!room || this.destroyed) return;
      const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
      const key = all
        .map((p) => `${p.identity}:${p.isSpeaking ? Math.round((p.audioLevel ?? 0) * 4) / 4 : 0}`)
        .join('|');
      if (key !== this.lastLevelKey) {
        this.lastLevelKey = key;
        this.emit();
      }
    }, 150);
  }

  leave(): void {
    this.destroyed = true;
    if (this.giftFlushTimer !== null) clearTimeout(this.giftFlushTimer);
    if (this.levelTimer !== null) {
      clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
    const room = this.room;
    this.room = null;
    if (room) {
      void room.disconnect(true).catch(() => undefined);
    }
    // Os listeners de fala morrem com a sala descartada; aqui só limpo o mapa.
    this.speakingHandlers.clear();
    this.streams.clear();
    this.lookByPeerId.clear();
    closeAudioContext();
  }

  // ---------- mídia local ----------

  /**
   * Publica só o microfone (obrigatório). Sala só de voz: nunca pede
   * nem publica câmera. false = sem microfone — o usuário fica na plateia.
   */
  private async acquireStageMedia(): Promise<boolean> {
    const room = this.room;
    if (!room) return false;
    try {
      const pub = await room.localParticipant.setMicrophoneEnabled(true, {
        echoCancellation: true,
        noiseSuppression: true,
      });
      if (!pub) return false;
      // Mute do dono/admin, mic mutado ao subir (lote sala) OU mute
      // próprio guardado (F2, reconexão): sobe na cadeira, mas o
      // microfone já nasce desligado. Na reconexão de quem estava
      // falando o SDK desliga o startMuted (applyForceMute) e o
      // selfMuted=false preserva a voz como estava.
      if (this.forceMuted || this.startMuted || this.selfMuted) {
        await room.localParticipant.setMicrophoneEnabled(false).catch((e) => {
          console.warn(captureVoiceError('voice.livekit-force-mute-failed', e));
        });
      }
    } catch {
      return false;
    }
    this.rebuildStream(room.localParticipant);
    return true;
  }

  async goOnStage(): Promise<boolean> {
    const intent = ++this.stageIntent;
    if (this.isOnStage()) return true;
    // Token de ouvinte nasce sem canPublish (sala conhecida): pede ao
    // servidor para liberar a publicação conferindo a cadeira no banco.
    // A cadeira pode demorar um instante para ficar visível — tenta
    // algumas vezes; se não confirmar, tenta publicar mesmo assim
    // (servidor antigo/sala local já liberam no token).
    const room = this.room;
    if (room && room.localParticipant.permissions?.canPublish === false) {
      // A cadeira vale na hora no aparelho e o espelho no banco pousa
      // em segundo plano: pede a liberação em silêncio com intervalos
      // curtos crescentes (~5 s no total) — sem aviso de "aguardando"
      // e sem erro antes da última tentativa (Gabriel, 2026-12-17).
      const delays = [0, 250, 500, 900, 1400, 2200];
      for (const delay of delays) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (this.destroyed || this.room !== room || intent !== this.stageIntent) return false;
        if (room.localParticipant.permissions?.canPublish) break;
        if (await requestStagePermission(this.roomCode, this.profile, true)) break;
      }
    }
    if (intent !== this.stageIntent) return false;
    let ok = await this.acquireStageMedia();
    if (ok && intent !== this.stageIntent) { this.leaveStage(); return false; }
    if (!ok && !this.destroyed && this.room === room && intent === this.stageIntent) {
      // Uma segunda tentativa silenciosa: permissão propagando ou
      // microfone piscando não vira erro na cara do usuário.
      await new Promise((r) => setTimeout(r, 600));
      if (!this.destroyed && this.room === room && intent === this.stageIntent) ok = await this.acquireStageMedia();
      if (ok && intent !== this.stageIntent) { this.leaveStage(); return false; }
    }
    if (ok) this.emit();
    return ok;
  }

  async enterStage(): Promise<boolean> {
    return this.goOnStage();
  }

  leaveStage(): void {
    this.stageIntent += 1;
    const room = this.room;
    if (!room) return;
    // Desceu do palco: servidor tira o canPublish (dono/admin mantém).
    // Best-effort — a track local já é despublicada abaixo de qualquer jeito.
    if (this.isOnStage()) {
      void requestStagePermission(this.roomCode, this.profile, false);
    }
    const lp = room.localParticipant;
    const mic = lp.getTrackPublication(Track.Source.Microphone);
    const cam = lp.getTrackPublication(Track.Source.Camera);
    const stops: Promise<unknown>[] = [];
    const stopLog = (label: string) => (e: unknown) => {
      console.warn(captureVoiceError(label === 'microfone' ? 'voice.livekit-unpublish-mic' : 'voice.livekit-unpublish-camera', e));
    };
    if (mic?.track) stops.push(lp.unpublishTrack(mic.track, true).catch(stopLog('microfone')));
    if (cam?.track) stops.push(lp.unpublishTrack(cam.track, true).catch(stopLog('câmera')));
    void Promise.all(stops).then(() => {
      if (!this.destroyed) {
        this.rebuildStream(lp);
        this.emit();
      }
    });
    this.rebuildStream(lp);
    this.emit();
  }

  private isOnStage(): boolean {
    const room = this.room;
    if (!room) return false;
    return room.localParticipant.getTrackPublication(Track.Source.Microphone) !== undefined;
  }

  private micIntent = 0;

  /**
   * Liga/desliga o mic e devolve o resultado REAL: se o
   * setMicrophoneEnabled rejeitar (permissão, aparelho, rede), o
   * snapshot reemite o estado verdadeiro da track e o retorno é
   * false — quem chamou reverte o ícone otimista em vez de mostrar
   * mic ligado com a voz desligada (ou o contrário).
   */
  async setMic(on: boolean): Promise<boolean> {
    const room = this.room;
    if (!room) return false;
    const wanted = on;
    if (on && this.forceMuted) on = false;
    const intent = ++this.micIntent;
    try {
      await room.localParticipant.setMicrophoneEnabled(on);
    } catch (e) {
      console.warn(captureVoiceError('voice.livekit-mic-toggle-failed', e));
      if (!this.destroyed) {
        // Estado real de volta para a tela antes do aviso.
        this.emit();
        this.pushSystem('Não consegui mudar o microfone agora. Toque de novo para tentar outra vez.');
      }
      return false;
    }
    if (this.destroyed) return false;
    this.emit();
    // Toque mais novo já mandou outro estado: este resultado não
    // pode reverter o ícone do toque seguinte.
    if (intent !== this.micIntent) return false;
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const realOn = !!pub && !pub.isMuted;
    if (realOn === on && on === wanted) {
      this.selfMuted = !on;
      // Abertura explícita do mic vence o "nasce mutado": uma
      // republicação do guard não pode calar quem já estava falando.
      if (on) this.startMuted = false;
    }
    return realOn === on && on === wanted;
  }

  // ---------- ações do host ----------

  hostMute(peerId: string): void {
    const targetUid = peerId.replace(/^fallou-/, '');
    if (!this.canModerateUid(targetUid)) return;
    void this.publishWire({ type: 'mute', targetId: peerId }, [peerId]);
  }

  hostKick(peerId: string): void {
    if (peerId === this.selfIdentity) return;
    const targetUid = peerId.replace(/^fallou-/, '');
    if (!this.canModerateUid(targetUid)) return;
    void this.publishWire({ type: 'kick', targetId: peerId }, [peerId]);
  }

  removeFromStage(peerId: string): void {
    if (peerId === this.selfIdentity) return;
    const targetUid = peerId.replace(/^fallou-/, '');
    if (!this.canModerateUid(targetUid)) return;
    void this.publishWire({ type: 'stage-remove', peerId }, [peerId]);
  }

  // ---------- chat / presentes ----------

  sendChat(text: string): void {
    const msg: ChatMessage = {
      id: randomUid(),
      from: this.profile.name,
      avatar: this.profile.avatar,
      color: this.profile.color,
      text,
      at: Date.now(),
      uid: this.profile.uid,
      level: levelFromXp(this.profile.xp ?? 0).level,
      // Balão de chat vestido (loja, migração 015) — viaja no wire.
      bubble: loadAccessories().equipped['bubble'],
    };
    this.chat.push(msg);
    if (this.chat.length > 200) this.chat = this.chat.slice(-200);
    void this.publishWire({ type: 'chat', msg }, undefined, 'Sua mensagem pode não ter chegado para a sala. Confira a conexão e envie de novo.');
    this.emit();
  }

  sendVoiceMessage(audioUrl: string, duration: number): void {
    const msg: ChatMessage = {
      id: randomUid(),
      from: this.profile.name,
      avatar: this.profile.avatar,
      color: this.profile.color,
      text: '',
      audioUrl,
      audioDuration: duration,
      at: Date.now(),
      uid: this.profile.uid,
      level: levelFromXp(this.profile.xp ?? 0).level,
      // Balão de chat vestido (loja, migração 015) — viaja no wire.
      bubble: loadAccessories().equipped['bubble'],
    };
    this.chat.push(msg);
    if (this.chat.length > 200) this.chat = this.chat.slice(-200);
    void this.publishWire({ type: 'chat', msg }, undefined, 'Sua mensagem de voz pode não ter chegado para a sala. Confira a conexão e envie de novo.');
    this.emit();
  }

  sendGift(event: GiftEvent): void {
    this.giftGuard.noteOwn(event.id);
    this.applyGift(event);
    void this.publishWire(
      { type: 'gift', event },
      undefined,
      'O presente pode não ter chegado para a sala. Confira a conexão antes de enviar outro.',
    );
    this.cb.onGift(event);
  }

  /** Reação com emoji: voa na tela de todo mundo na sala (inclusive na minha). */
  sendReaction(emoji: string, animId?: string): void {
    const event = { emoji, fromName: this.profile.name, fromPeerId: this.selfIdentity, animId };
    void this.publishWire({ type: 'reaction', ...event });
    this.cb.onReaction?.(event);
  }

  sendCustom(data: RoomCustomMessage): void {
    this.trackRoomState(data);
    void this.publishWire(
      { type: 'custom', data },
      undefined,
      'A mudança na sala pode não ter chegado para todo mundo. Confira a conexão e tente de novo.',
    );
    this.cb.onCustom?.(data, this.profile.uid);
  }

  /**
   * Visual equipado ao vivo: lê moldura + balão na hora e transmite para
   * todo mundo na sala (mensagem 'look'). Quem recebe atualiza o avatar
   * (moldura) e o balão das mensagens sem reentrar. Também atualiza o
   * meu próprio snapshot na hora (meu meta já é lido ao vivo).
   */
  broadcastLook(): void {
    this.publishLook();
    this.emit();
  }

  /** Publica meu visual atual no canal de dados (sem mexer no snapshot). */
  private publishLook(): void {
    if (!this.room || !this.selfIdentity) return;
    const equipped = loadAccessories().equipped;
    void this.publishWire({
      type: 'look',
      peerId: this.selfIdentity,
      frame: equipped['frame'],
      bubble: equipped['bubble'],
      wave: equipped['wave'],
      displayTag: this.profile.displayTag ?? undefined,
      // Efeito de entrada equipado: viaja junto para todo mundo ver a
      // animação quando eu subir no palco (RoomView lê meta.entryEffect).
      entryEffect: equipped['entry'],
    });
  }

  private applyGift(event: GiftEvent, emit = true): void {
    this.giftFeed.push(event);
    if (this.giftFeed.length > 50) this.giftFeed = this.giftFeed.slice(-50);
    const key = event.toPeerId;
    const peer = this.findPeerMeta(key);
    const cur = this.giftTotals.get(key) ?? {
      name: event.toName,
      avatar: event.toName.charAt(0).toUpperCase(),
      avatarUrl: peer?.avatarUrl,
      color: peer?.color ?? '#8b5cf6',
      total: 0,
      count: 0,
    };
    cur.total += event.price * (event.qty ?? 1);
    cur.count += event.qty ?? 1;
    this.giftTotals.set(key, cur);
    if (emit) this.emit();
  }

  // ---------- sinais de assento (canal de dados) ----------

  sendSeatSignal(msg: SeatSignal): void {
    if (msg.type === 'seat-request') {
      void this.publishWire({ type: 'stage-request', peerId: this.selfIdentity });
      return;
    }
    if (msg.type === 'seat-invite') {
      const peerId = this.identityForUid(msg.uid);
      if (!peerId) return;
      void this.publishWire(
        { type: 'seat-invite', peerId, seat: msg.seat ?? null, fromName: msg.fromName ?? '' },
        [peerId],
      );
      return;
    }
    if (msg.type === 'seat-invite-accepted' || msg.type === 'seat-invite-declined') {
      void this.publishWire({
        type: 'seat-invite-reply',
        peerId: this.selfIdentity,
        accepted: msg.type === 'seat-invite-accepted',
      });
      return;
    }
    if (msg.type === 'seat-invite-cancelled') {
      const peerId = this.identityForUid(msg.uid);
      if (!peerId) return;
      void this.publishWire({ type: 'seat-invite-cancel', peerId }, [peerId]);
      return;
    }
    if (msg.type === 'seat-cleared') {
      const peerId = this.identityForUid(msg.uid);
      if (!peerId) return;
      // Para todo mundo: a cadeira limpa na tela de todos na hora.
      void this.publishWire({ type: 'seat', peerId, seat: -2 });
      return;
    }
    const peerId = this.identityForUid(msg.uid);
    if (!peerId) return;
    if (msg.type === 'seat-approved') {
      void this.publishWire({ type: 'seat', peerId, seat: msg.seat });
      return;
    }
    void this.publishWire({ type: 'seat', peerId, seat: -1 });
  }

  private identityForUid(uid: string): string | null {
    const room = this.room;
    if (!room) return null;
    const target = `fallou-${uid}`;
    if (room.localParticipant.identity === target) return target;
    for (const p of room.remoteParticipants.values()) {
      if (p.identity === target) return target;
    }
    return null;
  }

  /**
   * Publica no canal de dados e devolve se confirmou. Falha nunca é
   * engolida (item 72): fica no log e, para envio da pessoa
   * (chat/presente/estado), aparece aviso no chat da sala — o local
   * já aplicado não finge que chegou para os outros.
   */
  private async publishWire(
    msg: WireMessage,
    destinationIdentities?: string[],
    notice?: string,
  ): Promise<boolean> {
    const room = this.room;
    if (!room) {
      console.warn(captureVoiceError('voice.livekit-no-room', undefined, 'not-connected'));
      this.noticeSendFailure(notice);
      return false;
    }
    try {
      await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(msg)), {
        reliable: true,
        topic: WIRE_TOPIC,
        destinationIdentities,
      });
      return true;
    } catch (e) {
      console.warn(captureVoiceError('voice.livekit-publish-failed', e));
      this.noticeSendFailure(notice);
      return false;
    }
  }

  private lastSendNoticeAt = 0;
  /** Aviso de falha com respiro: estado da sala retransmite e não
   * pode inundar o chat com o mesmo aviso a cada tentativa. */
  private noticeSendFailure(notice?: string): void {
    if (!notice || this.destroyed) return;
    const now = Date.now();
    if (now - this.lastSendNoticeAt < 15_000) return;
    this.lastSendNoticeAt = now;
    this.pushSystem(notice);
  }

  private handleData(payload: Uint8Array, sender: Participant | undefined, topic?: string): void {
    if (this.destroyed || topic !== WIRE_TOPIC || !sender) return;
    if (payload.byteLength > 16_384) return;
    const senderUid = sender.identity.replace(/^fallou-/, '');
    if (!isValidUid(senderUid) || sender.identity !== `fallou-${senderUid}`) return;
    let msg: WireMessage & Record<string, unknown>;
    try {
      const parsed = JSON.parse(new TextDecoder().decode(payload)) as unknown;
      if (!parsed || typeof parsed !== 'object') return;
      msg = parsed as WireMessage & Record<string, unknown>;
    } catch {
      return;
    }
    const senderMeta = this.metaFromParticipant(sender);
    const fromHost = sender.identity === this.hostIdentity();
    switch (msg.type) {
      case 'chat': {
        if (!this.wireRateOk(sender.identity, 'chat', 20, 10_000)) break;
        const clean = sanitizeChatMessage(msg.msg, { ...senderMeta, bubble: this.lookByPeerId.get(sender.identity)?.bubble ?? senderMeta.bubble });
        if (!clean) break;
        this.chat.push(clean);
        if (this.chat.length > 200) this.chat = this.chat.slice(-200);
        this.emit();
        break;
      }
      case 'look': {
        // Visual equipado de alguém mudou (ou acabou de entrar): atualiza
        // o participante na hora, sem reentrar na sala.
        if (msg.peerId === this.selfIdentity) break;
        if (sender.identity !== msg.peerId) break; // visual só dito pelo dono
        this.lookByPeerId.set(msg.peerId, sanitizeLook(msg, senderUid));
        this.emit();
        break;
      }
      case 'gift': {
        const targetId = (msg.event as { toPeerId?: unknown })?.toPeerId;
        const target = typeof targetId === 'string' ? this.participantByIdentity(targetId) : undefined;
        const clean = sanitizeGiftEvent(
          msg.event,
          sender.identity,
          senderMeta,
          target ? this.metaFromParticipant(target) : undefined,
        );
        if (!clean) break;
        // Combo rápido não some (lote 3): excedente pago é agregado
        // num evento somado; replay/abuso caem no GiftWireGuard.
        const decision = this.giftGuard.accept(clean.id, sender.identity, Date.now(), clean.serverEventId);
        if (decision.action === 'duplicate' || decision.action === 'drop') break;
        // Prova do servidor (065, V19): cena/PK/total só com
        // evento que o servidor confirma (gift_event_verify). Sem
        // prova, presente forjado no canal de dados do LiveKit não
        // toca cena, não pontua no PK e não entra no total. Servidor
        // antigo sem a RPC devolve 'legacy' e o fluxo atual continua.
        const targetUid = target ? this.metaFromParticipant(target).uid : '';
        void verifyGiftEventOnServer(clean.serverEventId, {
          fromUid: senderUid,
          toUid: targetUid,
          giftId: clean.giftId,
          amount: clean.price * (clean.qty ?? 1),
          // Prova de outra sala não toca cena/PK aqui; sala
          // privada devolve room_code null e continua valendo.
          roomCode: this.roomCode,
        }).then((verdict) => {
          if (verdict === 'unproven' || this.destroyed) return;
          if (decision.action === 'aggregate') {
            this.applyGift(clean, false);
            this.giftAggregator.add(clean);
            if (this.giftFlushTimer === null) {
              this.giftFlushTimer = setTimeout(() => {
                this.giftFlushTimer = null;
                for (const agg of this.giftAggregator.take()) this.cb.onGift(agg);
                this.emit();
              }, 800);
            }
            return;
          }
          this.applyGift(clean);
          this.cb.onGift(clean);
        });
        break;
      }
      case 'reaction': {
        if (!this.wireRateOk(sender.identity, 'reaction', 30, 10_000)) break;
        const clean = sanitizeReaction(msg, sender.identity, senderMeta);
        if (clean) this.cb.onReaction?.(clean);
        break;
      }
      case 'custom': {
        const kind = (msg.data as { kind?: unknown })?.kind;
        const stateKind = kind === 'pk-state' || kind === 'ludo-state' || kind === 'ludo-lobby-state' || kind === 'cinema-state';
        if (!this.wireRateOk(sender.identity, stateKind ? 'custom-state' : 'custom', stateKind ? 120 : 30, 10_000)) break;
        const cleanCustom = sanitizeCustomMessage(msg.data, senderUid, senderMeta.name, this.authority());
        if (cleanCustom) {
          this.trackRoomState(cleanCustom, senderUid);
          this.cb.onCustom?.(cleanCustom, senderUid);
        }
        break;
      }
      case 'mute': {
        // Dono, admin nomeado ou UID 1 muta — antes admin era ignorado
        // aqui e a ordem dele não valia nada no LiveKit. Alvo protegido:
        // UID 1 nunca; dono da sala só pelo UID 1.
        if (!this.senderCanModerate(senderUid)) break;
        if (!canModerateTarget(senderUid, this.profile.uid, this.authority())) break;
        if (msg.targetId === this.selfIdentity && !isAppOwner(this.profile.uid)) {
          this.setForceMuted(true);
          this.setMic(false);
          this.pushSystem('Você foi mutado pelo dono ou admin da sala');
        }
        break;
      }
      case 'kick': {
        if (!this.senderCanModerate(senderUid)) break;
        if (!canModerateTarget(senderUid, this.profile.uid, this.authority())) break;
        if (msg.targetId === this.selfIdentity && !isAppOwner(this.profile.uid)) this.cb.onKicked();
        break;
      }
      case 'stage-remove': {
        if (!this.senderCanModerate(senderUid)) break;
        if (!canModerateTarget(senderUid, this.profile.uid, this.authority())) break;
        if (msg.peerId === this.selfIdentity && !isAppOwner(this.profile.uid)) {
          this.leaveStage();
          this.cb.onRemovedFromStage?.();
        }
        break;
      }
      case 'seat': {
        // Identidade LiveKit vem do token assinado: dono/admin/UID 1
        // aqui são de verdade. Mesmo assim a concessão é conferida
        // contra o estado local e, para mim, quem senta de verdade
        // é o SeatStore (pedido correspondente + remetente +
        // cadeira livre/destrancada — item 36).
        if (!this.senderCanModerate(senderUid)) break;
        if (!Number.isInteger(msg.seat) || msg.seat < -2 || msg.seat > 14) break;
        const targetUid = String(msg.peerId).replace(/^fallou-/, '');
        if (!isValidUid(targetUid) || msg.peerId !== `fallou-${targetUid}`) break;
        if (msg.seat === -2) {
          // Cadeira limpa pelo moderador (desceu/expulso/trancou a
          // cadeira ocupada): some do palco na tela de todo mundo.
          // UID 1 e dono protegido nunca são limpos por terceiro.
          if (isAppOwner(targetUid)) break;
          // Staff/par não desce dono oficial; só UID 1 acima de 2/3.
          if (this.officialRoom && isOfficialOwnerUid(targetUid) && senderUid !== OWNER_UID) break;
          if (!canModerateTarget(senderUid, targetUid, this.authority())
            && !(this.isHost && !this.officialRoom && senderUid === this.profile.uid)) break;
          if (this.hostUid && targetUid === this.hostUid && senderUid !== OWNER_UID) break;
          this.seatByUid.delete(msg.peerId);
          this.cb.onSeatSignal?.({ type: 'seat-cleared', uid: targetUid, senderUid });
          if (msg.peerId === this.selfIdentity && !isAppOwner(this.profile.uid)) {
            this.leaveStage();
            this.cb.onRemovedFromStage?.();
          }
          this.emit();
          break;
        }
        if (msg.seat === -1) {
          // Negação vai ao SeatStore: só vira aviso com pedido meu
          // correspondente e remetente com autoridade conhecida.
          // O UID 1 nunca é negado — ele sobe direto, sem aprovação.
          if (msg.peerId === this.selfIdentity && !isAppOwner(this.profile.uid)) {
            this.cb.onSeatSignal?.({ type: 'seat-denied', uid: this.profile.uid, senderUid });
          }
          break;
        }
        // Ninguém move o UID 1 nem o dono da sala de cadeira por
        // mensagem (só o UID 1 mexe no dono; o dono senta sozinho).
        if (isAppOwner(targetUid) && senderUid !== OWNER_UID) break;
        if (this.officialRoom && isOfficialOwnerUid(targetUid)
            && senderUid !== OWNER_UID && senderUid !== targetUid) break;
        if (this.hostUid && targetUid === this.hostUid && senderUid !== OWNER_UID && senderUid !== targetUid) break;
        // Cadeira do dono só para o dono; na oficial, UID 1–3.
        if (msg.seat === 0 && targetUid !== this.hostUid
            && !(this.officialRoom && isOfficialOwnerUid(targetUid))) break;
        if (!this.stageSeatGrantOk(msg.seat, msg.peerId)) break;
        this.seatByUid.set(msg.peerId, msg.seat);
        if (msg.peerId === this.selfIdentity) {
          this.cb.onSeatSignal?.({
            type: 'seat-approved',
            uid: this.profile.uid,
            seat: msg.seat,
            senderUid,
          });
        }
        this.emit();
        break;
      }
      case 'stage-request': {
        // Pedido de palco chega a dono UID 1–3 e staff UID 4–50 na
        // oficial (e admin nomeado), não só ao host.
        if ((!this.isHost && !canModerateRoom(this.profile.uid, this.authority()))
            || msg.peerId !== sender.identity) break;
        const meta = this.metaFromParticipant(sender);
        this.cb.onSeatSignal?.({
          type: 'seat-request',
          senderUid: meta.uid,
          uid: meta.uid,
          name: meta.name,
          avatarUrl: meta.avatarUrl,
          color: meta.color,
        });
        break;
      }
      case 'seat-invite': {
        if (!this.senderCanModerate(senderUid)) break;
        // Cadeira do dono só o dono/UID 1 oferece.
        if (msg.seat === 0 && !fromHost && senderUid !== '1'
            && !(this.officialRoom && isOfficialOwnerUid(senderUid))) break;
        if (this.officialRoom && msg.seat === 0 && (!isOfficialOwnerUid(this.profile.uid) || this.revokedUids.has(this.profile.uid))) break;
        // O host me convidou para uma cadeira — eu decido se subo ou não.
        if (msg.peerId !== this.selfIdentity) break;
        if (msg.seat !== null && (!Number.isInteger(msg.seat) || msg.seat < 0 || msg.seat >= this.knownSeatCount)) break;
        const hostMeta = this.metaFromParticipant(sender);
        this.cb.onSeatSignal?.({
          type: 'seat-invite',
          senderUid,
          uid: this.profile.uid,
          name: this.profile.name,
          avatarUrl: this.profile.avatarUrl,
          color: this.profile.color,
          seat: msg.seat,
          fromUid: hostMeta.uid,
          fromName: hostMeta.name,
        });
        break;
      }
      case 'seat-invite-reply': {
        // Dono/admin/staff oficial recebe a resposta do convidado,
        // dita por ele mesmo (SeatStore confere convite meu).
        if ((!this.isHost && !canModerateRoom(this.profile.uid, this.authority()))
            || msg.peerId !== sender.identity) break;
        const meta = this.metaFromParticipant(sender);
        if (msg.accepted) {
          this.cb.onSeatSignal?.({ type: 'seat-invite-accepted', uid: meta.uid, seat: null, senderUid: meta.uid });
        } else {
          this.cb.onSeatSignal?.({ type: 'seat-invite-declined', uid: meta.uid, senderUid: meta.uid });
        }
        break;
      }
      case 'seat-invite-cancel': {
        if (!this.senderCanModerate(senderUid)) break;
        if (msg.peerId !== this.selfIdentity) break;
        this.cb.onSeatSignal?.({
          type: 'seat-invite-cancelled',
          uid: this.profile.uid,
          senderUid,
        });
        break;
      }
      default:
        break;
    }
  }

  // ---------- participantes / snapshot ----------

  private participantByIdentity(identity: string): Participant | undefined {
    const room = this.room;
    if (!room) return undefined;
    if (room.localParticipant.identity === identity) return room.localParticipant;
    return room.remoteParticipants.get(identity);
  }

  private parseMeta(p: Participant): LiveKitMeta {
    try {
      return JSON.parse(p.metadata ?? '{}') as LiveKitMeta;
    } catch {
      return {};
    }
  }

  private metaFromParticipant(p: Participant): {
    peerId: string;
    uid: string;
    name: string;
    avatar: string;
    avatarUrl?: string;
    color: string;
    isHost: boolean;
    seat: number;
    onStage: boolean;
    micOn: boolean;
    entryEffect?: string;
    frame?: string;
    bubble?: string;
    displayTag?: string;
    wave?: string;
  } {
    const meta = this.parseMeta(p);
    // UID vem da identidade do token, nunca do metadata alegado.
    const uid = p.identity.replace(/^fallou-/, '');
    // Nome "Fallou Oficial" só do UID 0/1 (item 37): usuário comum
    // com esse nome no token aparece como "Usuário", nunca oficial.
    const name = safeDisplayName(p.name, uid, 20);
    const micPub = p.getTrackPublication(Track.Source.Microphone);
    const onStage = micPub !== undefined;
    const assigned = this.seatByUid.get(p.identity);
    const liveLook =
      p.identity === this.selfIdentity
        ? undefined
        : this.lookByPeerId.get(p.identity);
    const hasLiveLook = liveLook !== undefined;
    return {
      peerId: p.identity,
      uid,
      name,
      avatar: avatarInitial(name),
      avatarUrl: safeImageUrl(meta.avatarUrl),
      color: safeColor(meta.color),
      isHost: this.hostUid !== undefined ? uid === this.hostUid : p.identity === this.selfIdentity && this.isHost,
      seat: assigned ?? 100, // sem cadeira conhecida: plateia, nunca seat 8 inventado (30/12)
      onStage,
      micOn: micPub !== undefined && !micPub.isMuted,
      entryEffect:
        p.identity === this.selfIdentity
          ? loadAccessories().equipped['entry']
          : liveLook?.entryEffect,
      // Moldura/balão de avatar vestidos (loja, migração 015): o meu é lido
      // na hora; o dos outros vem do 'look' ao vivo (vale na hora, sem
      // reentrar) e só cai para o meta do token quando ainda não chegou
      // nenhum 'look' (ex.: participante que entrou antes de mim). Um
      // 'look' sem moldura significa "removeu a moldura" — não volta
      // para o meta do token.
      // Minha moldura é a equipada neste aparelho (posse local);
      // a dos outros é declaração remota sem prova: só moldura
      // comum, Oficial só no UID 1, painel/boas-vindas recusadas
      // na exibição (sanitizeRemoteFrameForUid, item 37).
      frame:
        p.identity === this.selfIdentity
          ? sanitizeFrameForUid(uid, loadAccessories().equipped['frame'])
          : sanitizeRemoteFrameForUid(
              uid,
              hasLiveLook ? liveLook.frame : (meta.frame ?? undefined),
            ),
      bubble:
        p.identity === this.selfIdentity
          ? loadAccessories().equipped['bubble']
          : liveLook?.bubble,
      // TAG escolhida (só o UID 1 escolhe): a minha é lida na hora; a dos
      // outros vem do 'look' ao vivo (vale na hora, sem reentrar).
      displayTag:
        uid !== OWNER_UID
          ? undefined
          : p.identity === this.selfIdentity
            ? (this.profile.displayTag ?? undefined)
            : liveLook?.displayTag,
      // Onda sonora vestida: a minha é lida na hora; a dos outros vem do
      // 'look' ao vivo, como a moldura e o balão.
      wave:
        p.identity === this.selfIdentity
          ? loadAccessories().equipped['wave']
          : liveLook?.wave,
    };
  }

  private findPeerMeta(peerId: string): { avatarUrl?: string; color: string } | null {
    const room = this.room;
    if (!room) return null;
    const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
    const p = all.find((x) => x.identity === peerId);
    if (!p) return null;
    const meta = this.parseMeta(p);
    return { avatarUrl: safeImageUrl(meta.avatarUrl), color: meta.color ?? '#8b5cf6' };
  }

  /** Reconstrói o MediaStream do participante (só áudio). */
  private rebuildStream(p: Participant): void {
    let stream = this.streams.get(p.identity);
    if (!stream) {
      stream = new MediaStream();
      this.streams.set(p.identity, stream);
    }
    const wanted = new Set<MediaStreamTrack>();
    const audio = p.getTrackPublication(Track.Source.Microphone)?.track;
    if (audio?.mediaStreamTrack) wanted.add(audio.mediaStreamTrack);
    // Sala só de voz (lote 3): track de câmera de cliente antigo ou
    // modificado é IGNORADA — nunca entra no stream nem na tela.
    // Cinema é só YouTube sincronizado, nunca câmera de usuário.
    for (const t of stream.getTracks()) {
      if (!wanted.has(t)) stream.removeTrack(t);
    }
    for (const t of wanted) {
      if (!stream.getTracks().includes(t)) stream.addTrack(t);
    }
  }

  private attachSpeaking(p: Participant): void {
    if (this.speakingHandlers.has(p.identity)) return;
    const handler = () => {
      if (!this.destroyed) this.emit();
    };
    this.speakingHandlers.set(p.identity, handler);
    p.on(ParticipantEvent.IsSpeakingChanged, handler);
  }

  private detachSpeaking(p: Participant): void {
    const handler = this.speakingHandlers.get(p.identity);
    if (handler) {
      p.off(ParticipantEvent.IsSpeakingChanged, handler);
      this.speakingHandlers.delete(p.identity);
    }
  }

  private attachRoomEvents(room: Room): void {
    room.on(RoomEvent.ParticipantConnected, (p: RemoteParticipant) => {
      this.attachSpeaking(p);
      this.rebuildStream(p);
      // Quem acabou de entrar não viu meus 'look' anteriores — reenvio meu
      // visual atual para ele (e ele faz o mesmo comigo ao conectar).
      this.publishLook();
      this.pushSystem(`${safeDisplayName(p.name, p.identity.replace(/^fallou-/, ''), 20)} entrou na sala`);
      this.emit();
    });
    room.on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
      this.detachSpeaking(p);
      this.streams.delete(p.identity);
      this.lookByPeerId.delete(p.identity);
      this.pushSystem(`${safeDisplayName(p.name, p.identity.replace(/^fallou-/, ''), 20)} saiu da sala`);
      this.emit();
    });
    room.on(RoomEvent.TrackSubscribed, (_track, _pub, p: Participant) => {
      this.rebuildStream(p);
      this.emit();
    });
    room.on(RoomEvent.TrackUnsubscribed, (_track, _pub, p: Participant) => {
      this.rebuildStream(p);
      this.emit();
    });
    room.on(RoomEvent.TrackMuted, (_pub, p: Participant) => {
      this.rebuildStream(p);
      this.emit();
    });
    room.on(RoomEvent.TrackUnmuted, (_pub, p: Participant) => {
      this.rebuildStream(p);
      this.emit();
    });
    room.on(RoomEvent.LocalTrackPublished, () => {
      this.rebuildStream(room.localParticipant);
      this.emit();
    });
    room.on(RoomEvent.LocalTrackUnpublished, () => {
      this.rebuildStream(room.localParticipant);
      this.emit();
    });
    room.on(RoomEvent.DataReceived, (payload, sender, _kind, topic) => {
      this.handleData(payload, sender, topic);
    });
    room.on(RoomEvent.Reconnected, () => {
      // Depois de uma queda e volta, os outros podem ter descartado meu
      // visual — reenvio para valer na hora, sem reentrar.
      this.publishLook();
      this.emit();
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!this.destroyed) this.cb.onDisconnected?.();
    });
  }

  private pushSystem(text: string): void {
    this.chat.push({
      id: randomUid(),
      from: 'Fallou',
      avatar: '',
      color: '#8b5cf6',
      text,
      at: Date.now(),
      system: true,
    });
    if (this.chat.length > 200) this.chat = this.chat.slice(-200);
    this.emit();
  }

  private emit(): void {
    const room = this.room;
    if (!room || this.destroyed) return;
    const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
    const peers: PeerState[] = all.map((p) => {
      this.rebuildStream(p);
      return {
        meta: this.metaFromParticipant(p),
        stream: this.streams.get(p.identity) ?? null,
        speaking: p.isSpeaking,
        // Nível de áudio em degraus de 0.25: a onda segue a voz sem
        // redesenhar a tela a cada tick do analisador.
        audioLevel: p.isSpeaking ? Math.round((p.audioLevel ?? 0) * 4) / 4 : 0,
      };
    });
    // Assentos de palco: quem tem assento atribuído usa ele; quem está no
    // palco sem assento (só LiveKit, sem Supabase) ganha o primeiro livre
    // para exibição. A plateia é renumerada 8+ por ordem.
    const taken = new Set<number>();
    for (const p of peers) {
      if (p.meta.seat < 15) taken.add(p.meta.seat);
    }
    for (const p of peers) {
      if (p.meta.onStage && p.meta.seat >= 15) {
        let free: number | null = null;
        for (let s = 0; s < 15; s++) {
          if (!taken.has(s)) {
            free = s;
            break;
          }
        }
        if (free !== null) {
          p.meta.seat = free;
          taken.add(free);
        }
      }
    }
    let audienceSeat = 100;
    for (const p of peers) {
      if (!p.meta.onStage) p.meta.seat = audienceSeat++;
    }
    peers.sort((a, b) => a.meta.seat - b.meta.seat);
    const leaderboard = [...this.giftTotals.values()].sort((a, b) => b.total - a.total);
    const self = peers.find((p) => p.meta.peerId === this.selfIdentity);
    const hostIdentity = this.hostUid !== undefined ? `fallou-${this.hostUid}` : this.selfIdentity;
    this.cb.onSnapshot({
      selfId: this.selfIdentity,
      hostId: hostIdentity,
      onStage: self?.meta.onStage ?? false,
      peers,
      chat: [...this.chat],
      gifts: [...this.giftFeed],
      leaderboard,
    });
  }

  // ---------- áudio de saída ----------

  unlockAudio(): void {
    unlockAudioContext();
  }

  playTestTone(): void {
    playTone();
  }
}
