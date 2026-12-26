import { isLegacyDefaultLockedSeats, loadLockedSeats, saveLockedSeats } from '../roomExtras';
import { captureVoiceError } from '../errorMonitoring/monitor';
import { mapVoiceSendLabel } from '../errorMonitoring/scrub';
import {
  canModerateRoom,
  canModerateTarget,
  isOfficialOwnerUid,
  fallbackRetryDelay,
  seatRaceLoser,
  type RoomAuthority,
} from '../roomModeration';
import { isAppOwner } from '../staff';
import type { GiftEvent } from '../types';
import type { RoomSnapshot } from '../voice';
import { LiveKitEngine } from './engine-livekit';
import { PeerJSEngine } from './engine-peerjs';
import { SeatStore, firstFreeSeat, isStageSeat } from './seats';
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
 * 1. Tenta o LiveKit (token de /api/livekit-token). Falha de sessão
 *    mostra o erro (nunca divide a sala). Falha transitória, falta de
 *    configuração ou cota acabada cai para o PeerJS COM aviso — nunca
 *    em silêncio — e a falha transitória programa volta ao LiveKit
 *    com backoff e teto (20s/60s/180s, sem loop).
 * 2. Se o LiveKit cair depois de conectado, avisa, usa o compatível
 *    e tenta voltar com o mesmo backoff, preservando cadeira e mute.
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
  /** Geração da sessão: sair durante a conexão invalida a entrada. */
  private generation = 0;
  private adminUids: string[] = [];
  private adminsKnown = false;
  private revokedUids: string[] = [];
  private learnedHostUid: string | undefined;
  private seatCount = 15;
  private roomMuted = new Set<string>();
  private fallbackTimer: number | null = null;
  private fallbackAttempt = 0;
  private switchingEngine = false;
  private seatClaimInFlight = false;
  private resolvingSeatRace = false;
  /** Carga inicial das cadeiras (banco) rodando em paralelo à voz. */
  private seatsReady: Promise<void> | null = null;

  constructor(opts: VoiceSdkOptions) {
    this.opts = opts;
    if (opts.profile.panelRevokedAt && !isAppOwner(opts.profile.uid)) {
      this.revokedUids = [opts.profile.uid];
    }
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
      hostUid: opts.hostUid,
      official: opts.official,
      roomAdminUids: () => this.adminUids,
      adminsKnown: () => this.adminsKnown,
      revokedUids: () => this.revokedUids,
      seatCount: () => this.seatCount,
      canModerate: () => this.canModerate,
      // Trancas persistidas (063) fundem com as do fio/local:
      // entrar numa sala com cadeira trancada já mostra o cadeado,
      // mesmo sem o dono online para retransmitir.
      onServerLocks: (seats) => {
        // Servidor sem nenhuma tranca + local idêntico ao padrão
        // legado [2..7]: era padrão do aparelho, não tranca do
        // dono — limpa e salva, senão comum segue barrado nas
        // cadeiras 2–7 de sala aberta. Tranca real (servidor ou
        // fio) continua fundindo como antes.
        if (seats.length === 0 && isLegacyDefaultLockedSeats([...this.locked])) {
          this.locked = new Set();
          saveLockedSeats(opts.roomCode, []);
          this.emit();
          return;
        }
        const next = new Set([...this.locked, ...seats]);
        if (next.size === this.locked.size) return;
        this.locked = next;
        saveLockedSeats(opts.roomCode, [...this.locked]);
        this.emit();
      },
      onServerUnlock: (seat) => {
        if (!this.locked.delete(seat)) return;
        saveLockedSeats(opts.roomCode, [...this.locked]);
        this.emit();
      },
    });
  }

  get myPeerId(): string {
    return this.media?.myPeerId ?? '';
  }

  get stream(): MediaStream | null {
    return this.media?.stream ?? null;
  }

  private authority(): RoomAuthority {
    return {
      // Oficial não tem hostUid: dono é a plataforma, UID 1–3 agem
      // como donos. Host aprendido de snapshot nunca vira dono dela.
      hostUid: this.opts.official ? undefined : this.opts.hostUid ?? this.learnedHostUid,
      adminUids: this.opts.official ? [] : this.adminUids,
      adminsKnown: this.adminsKnown,
      official: this.opts.official,
      revokedUids: this.revokedUids,
    };
  }

  private get selfForceMuted(): boolean {
    return this.roomMuted.has(this.opts.profile.uid) && !isAppOwner(this.opts.profile.uid)
      && !(this.opts.official && isOfficialOwnerUid(this.opts.profile.uid));
  }

  /** Mute do dono/admin não fura ao subir/reconectar/trocar de motor. */
  private applyForceMute(): void {
    // Lote sala: quem sobe nasce mutado; dono da sala (oficial: UID
    // 1-3) e UID 1 falam direto. Troca de cadeira não reentra, então
    // o estado do mic se preserva na troca.
    const ownerDirect = isAppOwner(this.opts.profile.uid)
      || (this.opts.official
        ? isOfficialOwnerUid(this.opts.profile.uid) && !this.selfRevokedOfficial
        : this.opts.isHost);
    this.media?.setStartMuted?.(!ownerDirect);
    this.media?.setForceMuted?.(this.selfForceMuted);
    if (this.selfForceMuted) void this.media?.setMic(false).catch(() => false);
  }

  async start(): Promise<void> {
    const gen = ++this.generation;
    await lastLeave;
    if (this.destroyed || gen !== this.generation) return;
    // Entrada rápida (Gabriel, 2026-12-17): cadeiras do banco e voz
    // ligam EM PARALELO — a sala aparece assim que a voz responde, sem
    // esperar as consultas do banco em fila. Quem tocar numa cadeira
    // nos primeiros instantes espera só a carga das cadeiras terminar
    // (silencioso, sem aviso), para a carga não apagar a subida nova.
    this.seatsReady = this.seats.start().catch(() => undefined);
    void this.seatsReady.then(() => { if (!this.destroyed) this.emit(); });
    // Sala com senha + visitante: PeerJS nunca é fallback (V27) —
    // nem por cota, nem por falha transitória. Só o token do
    // servidor (que confere o passe) abre a voz. Dono/UID 1 livres.
    const passwordLocked =
      this.opts.hasPassword === true && !this.opts.isHost && this.opts.profile.uid !== '1';
    // Sala oficial também NUNCA cai para o PeerJS (como senha): o
    // peer do host é previsível e a identidade lá é autodeclarada —
    // dono/staff oficial só com token assinado do LiveKit. Sem
    // LiveKit, erro honesto, sem dividir a sala num mundo forjável.
    const officialLocked = this.opts.official === true;
    const noPeerJsFallback = passwordLocked || officialLocked;
    // 1) LiveKit primeiro (salvo se a cota gratuita acabou).
    if (!quotaExhausted() || noPeerJsFallback) {
      const result = await this.tryLiveKit(gen);
      if (result === 'connected' || result === 'aborted') return;
      if (result === 'auth-error') return;
      // Falha transitória ou LiveKit não configurado: modo compatível
      // COM aviso (nunca divide a sala em silêncio) e, sendo
      // transitória, volta programada com backoff e teto.
      // Falha transitória: compatível + volta programada em SILÊNCIO
      // (Gabriel, 2026-12-17: nada de aviso de conectando/aguardando;
      // só o estado final, se a volta falhar de vez, é avisado).
      // Sem aviso de modo: compatível entra em silêncio e a volta
      // ao principal é programada (Gabriel, 2026-12-17).
      if (noPeerJsFallback) {
        this.opts.cb.onError(
          officialLocked
            ? 'Não consegui ligar a voz segura desta sala oficial agora. Confira a internet, saia e entre de novo.'
            : 'Não consegui ligar a voz desta sala protegida por senha agora. Confira a internet, saia e entre de novo digitando a senha.',
        );
        return;
      }
      await this.startPeerJs(gen);
      if (result === 'transient' || result === 'not-configured') this.scheduleFallbackRetry(gen);
      return;
    }
    this.opts.cb.onNotice?.(
      'Os minutos gratuitos de voz deste mês acabaram — usando o modo compatível. Quem estiver no modo principal pode não te ouvir.',
    );
    await this.startPeerJs(gen);
  }

  /**
   * Tenta o LiveKit (2 tentativas curtas). 'auth-error' não cai para
   * o PeerJS: sessão inválida no compatível dividia a sala em dois
   * mundos — mostra o erro de verdade.
   */
  private async tryLiveKit(
    gen: number,
  ): Promise<'connected' | 'transient' | 'not-configured' | 'auth-error' | 'aborted'> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const lk = new LiveKitEngine(
        this.opts.roomCode,
        this.opts.profile,
        this.opts.isHost,
        this.mediaCallbacks(),
        { hostUid: this.opts.official ? undefined : this.opts.hostUid ?? this.learnedHostUid },
      );
      lk.setOfficialRoom(Boolean(this.opts.official));
      lk.setAdminUids(this.adminUids, this.adminsKnown);
      lk.setRevokedUids(this.revokedUids);
      try {
        await lk.start();
        if (this.destroyed || gen !== this.generation) {
          // Saiu durante a conexão: desconecta o motor que acabou de
          // ligar — nada de presença fantasma nem canal vazando.
          try { lk.leave(); } catch { /* ignora */ }
          return 'aborted';
        }
        this.media = lk;
        this.engine = 'livekit';
        this.fallbackAttempt = 0;
        this.startQuotaTimer();
        this.applyForceMute();
        this.emit();
        return 'connected';
      } catch {
        const reason = lk.lastTokenReason;
        try {
          lk.leave();
        } catch {
          // ignora
        }
        if (this.destroyed || gen !== this.generation) return 'aborted';
        if (reason === 'password-required') {
          // Terminal (V27): sem passe de senha não há voz nem
          // fallback PeerJS — o portão de senha é o caminho.
          this.opts.cb.onError(
            'Esta sala é protegida por senha. Saia e entre de novo digitando o PIN do dono da sala.',
          );
          return 'auth-error';
        }
        // Cada recusa terminal com o texto dela: antes sala não
        // encontrada, sala privada/suspensa e bloqueio mostravam
        // "sessão expirou" e a pessoa relogava em loop sem mudar
        // nada (sala Admin/Lago pós-087, 2026-12-19). Nenhuma
        // destas cai para o PeerJS.
        if (reason === 'invalid') {
          this.opts.cb.onError(
            'Não consegui ligar a voz: esta sala não foi encontrada no servidor. Saia e entre de novo pela lista de salas.',
          );
          return 'auth-error';
        }
        if (reason === 'blocked') {
          this.opts.cb.onError(
            'Não consegui ligar a voz: o servidor recusou sua entrada nesta sala (sala privada, suspensa, bloqueio ou falha ao conferir). Tente de novo em instantes.',
          );
          return 'auth-error';
        }
        if (reason === 'incomplete') {
          this.opts.cb.onError(
            'Complete seu cadastro para entrar nas salas de voz.',
          );
          return 'auth-error';
        }
        if (reason === 'unauthorized') {
          this.opts.cb.onError(
            'Não consegui ligar a voz da sala: sua sessão expirou ou não vale para este usuário. Saia da conta e entre de novo, depois tente outra vez.',
          );
          return 'auth-error';
        }
        if (reason === 'not-configured') return 'not-configured';
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 800));
          if (this.destroyed || gen !== this.generation) return 'aborted';
          continue;
        }
        return 'transient';
      }
    }
    return 'transient';
  }

  private async startPeerJs(gen: number): Promise<boolean> {
    // Trava central: oficial nunca instancia o motor PeerJS, nem
    // por cota, queda ou retry — quem chamou mostra o erro honesto.
    if (this.opts.official) return false;
    const engine = new PeerJSEngine(
      this.opts.roomCode,
      this.opts.profile,
      this.opts.isHost,
      this.mediaCallbacks(),
      this.opts.hostUid ?? this.learnedHostUid,
    );
    engine.setOfficialRoom(Boolean(this.opts.official));
    engine.setAdminUids(this.adminUids, this.adminsKnown);
    engine.setRevokedUids(this.revokedUids);
    await engine.start();
    if (this.destroyed || gen !== this.generation) {
      try { engine.leave(); } catch { /* ignora */ }
      return false;
    }
    this.media = engine;
    this.engine = 'peerjs';
    this.applyForceMute();
    this.emit();
    return true;
  }

  /**
   * No modo compatível por falha transitória: tenta voltar ao
   * LiveKit com backoff (20s/60s/180s) e para — sem loop. A troca
   * preserva a cadeira (SeatStore) e o mute do dono/admin; a tela é
   * avisada antes e depois, nunca é troca silenciosa.
   */
  private scheduleFallbackRetry(gen: number): void {
    const delay = fallbackRetryDelay(this.fallbackAttempt);
    if (delay === null) return; // fica no compatível em silêncio
    if (this.fallbackTimer !== null) window.clearTimeout(this.fallbackTimer);
    this.fallbackTimer = window.setTimeout(() => {
      this.fallbackTimer = null;
      void this.retryLiveKit(gen);
    }, delay);
  }

  private async retryLiveKit(gen: number): Promise<void> {
    if (this.destroyed || gen !== this.generation || this.engine !== 'peerjs' || this.switchingEngine) return;
    this.switchingEngine = true;
    // Troca de motor sempre libera a trava no finally (item 72):
    // exceção no meio não deixa o SDK preso em "trocando" para sempre.
    try {
      this.fallbackAttempt += 1;
      const wasOnStage = this.seats.mySeat !== null;
      const old = this.media;
      this.media = null;
      try { old?.leave(); } catch { /* ignora */ }
      await new Promise((r) => window.setTimeout(r, 350));
      const result = this.destroyed || gen !== this.generation ? 'aborted' : await this.tryLiveKit(gen);
      if (result === 'connected') {
        if (wasOnStage && this.seats.mySeat !== null) {
          await (this.media as MediaEngine | null)?.enterStage().catch(() => false);
          // Cadeira fica: microfone recupera em silêncio (guardMySeat).
          this.applyForceMute();
        }
        return;
      }
      if (result === 'aborted' || this.destroyed || gen !== this.generation) return;
      if (result === 'auth-error') return;
      const back = await this.startPeerJs(gen);
      if (!back) {
        if (this.opts.official && !this.destroyed && gen === this.generation) {
          this.opts.cb.onError('A voz segura desta sala oficial caiu. Saia e entre de novo.');
        }
        return;
      }
      if (wasOnStage && this.seats.mySeat !== null) {
        await (this.media as MediaEngine | null)?.enterStage().catch(() => false);
        this.applyForceMute();
      }
      this.scheduleFallbackRetry(gen);
    } catch (e) {
      console.warn(captureVoiceError('voice.engine-switch-failed', e));
      if (!this.destroyed && gen === this.generation && !this.media) {
        this.opts.cb.onNotice?.('A troca do modo de voz falhou. Saia e entre de novo na sala para tentar outra vez.');
      }
    } finally {
      this.switchingEngine = false;
    }
  }

  leave(): void {
    this.destroyed = true;
    this.generation += 1;
    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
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

  private get maxSeat(): number {
    return Math.min(14, Math.max(1, this.seatCount) - 1);
  }

  /** Carga das cadeiras com teto curto: banco pendurado não trava a subida. */
  private async waitSeatsReady(): Promise<void> {
    if (!this.seatsReady) return;
    await Promise.race([
      this.seatsReady,
      new Promise((r) => window.setTimeout(r, 2500)),
    ]);
  }

  /** Sobe no palco com a mídia; sem microfone, volta para a plateia. */
  private async enterStageOrRollback(): Promise<void> {
    let ok = false;
    // Tentativas silenciosas com respiro crescente: motor trocando,
    // permissão propagando ou microfone piscando não derrubam a
    // subida nem viram erro — só o esgotamento avisa e desce.
    // Troca de motor em andamento não queima tentativa: espera ela
    // assentar (teto ~25s) antes de contar falha de microfone.
    for (let waited = 0; this.switchingEngine && waited < 25_000 && !this.destroyed && this.seats.mySeat !== null; waited += 500) {
      await new Promise((r) => window.setTimeout(r, 500));
    }
    for (const delay of [0, 700, 1500, 3000, 5000]) {
      if (delay > 0) await new Promise((r) => window.setTimeout(r, delay));
      if (this.destroyed || this.seats.mySeat === null) return;
      if (!this.media || this.switchingEngine) continue;
      // Re-espelha ANTES DE CADA tentativa, sem depender de
      // lastMirrorRefused: o espelho pode ter "dado certo" e a
      // cadeira ter sido apagada depois (joinRoom atrasado de
      // cliente antigo, limpeza de sessão anterior) sem nenhuma
      // recusa registrada — aí o stage-grant não acha cadeira no
      // banco e o mic não publica. Espelho confirmado de novo é
      // barato (uma RPC) e fecha a corrida em qualquer ordem.
      await this.seats.retryMirror().catch(() => false);
      if (this.destroyed || this.seats.mySeat === null || !this.media) return;
      ok = await this.media.enterStage().catch(() => false);
      if (ok) break;
    }
    if (!ok) {
      this.opts.cb.onNotice?.(
        this.seats.lastMirrorRefused
          ? 'O servidor não confirmou sua cadeira nesta sala, então o microfone não foi liberado. Saia e entre de novo na sala para tentar outra vez.'
          : 'Não consegui acessar o microfone. Permita o acesso e tente de novo.',
      );
      void this.seats.leaveSeat();
      this.media?.leaveStage();
      return;
    }
    this.applyForceMute();
  }

  /**
   * Pede para subir no palco. Sala aberta: qualquer um sobe direto na
   * primeira cadeira livre destrancada; só-convidados: comum espera
   * convite. Toque duplo durante a subida é ignorado (uma reivindicação
   * por vez neste aparelho; entre aparelhos, quem perde a corrida da
   * mesma cadeira é movido com aviso — ver resolveSeatRace).
   */
  async requestSeat(): Promise<void> {
    if (this.seatClaimInFlight) return;
    this.seatClaimInFlight = true;
    try {
      await this.waitSeatsReady();
      // Imunidade do UID 1: sobe direto em qualquer sala, sem aprovação
      // e sem trava de cadeira (só não tira ninguém de cadeira ocupada).
      if ((this.opts.isHost && !this.opts.official) || isAppOwner(this.opts.profile.uid)
        || (this.opts.official && isOfficialOwnerUid(this.opts.profile.uid)
          && !this.selfRevokedOfficial)) {
        // Cadeira 0 ocupada (primeiro dono sentado fica): o outro
        // dono senta em cadeira comum e publica do mesmo jeito.
        const seat = !this.stageSeats().includes(0)
          ? 0
          : firstFreeSeat(
              this.stageSeats(),
              this.canBypassStageGate ? [] : [...this.locked],
              this.maxSeat,
            );
        if (seat === null) {
          this.opts.cb.onStageDenied();
          return;
        }
        await this.seats.setMySeat(seat);
        await this.enterStageOrRollback();
        return;
      }
      if (this.inviteOnly && !this.canBypassStageGate) {
        this.opts.cb.onNotice?.('Nesta sala só sobe quem for convidado pelo dono ou admin.');
        return;
      }
      const seat = firstFreeSeat(
        this.stageSeats(),
        this.canBypassStageGate ? [] : [...this.locked],
        this.maxSeat,
      );
      if (seat === null) { this.opts.cb.onStageDenied(); return; }
      await this.seats.setMySeat(seat);
      await this.enterStageOrRollback();
    } finally {
      this.seatClaimInFlight = false;
    }
  }

  /**
   * Senta numa cadeira específica dentro do tamanho da sala. Cadeira
   * do dono só do dono/UID 1 (ou convite explícito deles); trancada
   * barra comum; ocupada não é tomada. Quem já está no palco troca
   * direto; plateia em sala só-convidados não sobe sem convite.
   */
  async takeSeat(seat: number): Promise<void> {
    if (!isStageSeat(seat)) return;
    if (seat > this.maxSeat) {
      this.opts.cb.onNotice?.('Esta cadeira não existe nesta sala.');
      return;
    }
    if (this.seats.mySeat === seat) return;
    if (this.stageSeats().includes(seat)) {
      // Ocupada só por linha velha de quem não está no snapshot:
      // a tela mostra a cadeira vazia e o toque morria em
      // silêncio. Poda o fantasma e segue; ocupante presente
      // avisa na hora (toast honesto, sem função fantasma).
      const snap = this.lastMerged ?? this.lastEngineSnap;
      const present = new Set((snap?.peers ?? []).map((p) => p.meta.uid));
      const occupantPresent = (snap?.peers ?? []).some(
        (p) => p.meta.onStage && p.meta.seat === seat && p.meta.uid !== this.opts.profile.uid,
      );
      if (occupantPresent || !this.seats.pruneStaleSeat(seat, present)) {
        this.opts.cb.onNotice?.('Esta cadeira já está ocupada. Escolha outra cadeira livre.');
        return;
      }
    }
    if (seat === 0 && !(this.opts.isHost && !this.opts.official) && !isAppOwner(this.opts.profile.uid)
      && !(this.opts.official && isOfficialOwnerUid(this.opts.profile.uid) && !this.selfRevokedOfficial)) {
      this.opts.cb.onNotice?.('A cadeira do dono é só do dono da sala.');
      return;
    }
    if (this.locked.has(seat) && !this.canBypassStageGate) {
      this.opts.cb.onNotice?.('Este assento está trancado pelo dono ou admin da sala.');
      return;
    }
    if (this.seatClaimInFlight) return;
    this.seatClaimInFlight = true;
    try {
      await this.waitSeatsReady();
      // Conferência fresca depois da trava: outro toque/aparelho pode
      // ter sentado nesta cadeira enquanto eu decidia.
      if (this.stageSeats().includes(seat) && this.seats.mySeat !== seat) {
        const alt = firstFreeSeat(this.stageSeats(), this.canBypassStageGate ? [] : [...this.locked], this.maxSeat);
        if (alt === null) {
          this.opts.cb.onNotice?.('Alguém sentou nessa cadeira e o palco encheu. Você ficou na plateia.');
          return;
        }
        this.opts.cb.onNotice?.(`Alguém sentou nessa cadeira antes — você subiu na cadeira Nº${alt + 1}.`);
        seat = alt;
      }
      const wasOnStage = this.seats.mySeat !== null;
      if (!wasOnStage && this.inviteOnly && !this.canBypassStageGate) {
        this.opts.cb.onNotice?.('Nesta sala só sobe quem for convidado pelo dono ou admin.');
        return;
      }
      await this.seats.setMySeat(seat);
      if (!wasOnStage) await this.enterStageOrRollback();
      else this.applyForceMute();
    } finally {
      this.seatClaimInFlight = false;
    }
  }

  approveSeat(uid: string): Promise<boolean> {
    return this.seats.approve(uid);
  }

  rejectSeat(uid: string): Promise<boolean> {
    // Pedido do UID 1 não pode ser recusado (imunidade): recusar vira aprovar.
    if (isAppOwner(uid)) return this.seats.approve(uid);
    return this.seats.reject(uid);
  }

  /**
   * Dono/admin convida alguém da plateia para uma cadeira (o convidado
   * decide). Cadeira do dono só o dono/UID 1 convidam para ela — a
   * trava vale aqui, no SeatStore e de novo no aceite do convidado.
   */
  inviteToSeat(
    target: { uid: string; name: string; avatarUrl?: string; color: string },
    seat?: number,
  ): Promise<boolean> {
    if (seat === 0 && !(this.opts.isHost && !this.opts.official) && !isAppOwner(this.opts.profile.uid)
      && !(this.opts.official && isOfficialOwnerUid(this.opts.profile.uid) && !this.selfRevokedOfficial)) {
      this.opts.cb.onNotice?.('A cadeira do dono só o dono da sala pode oferecer.');
      return Promise.resolve(false);
    }
    if (this.opts.official && seat === 0 && !isOfficialOwnerUid(target.uid)) {
      this.opts.cb.onNotice?.('Na sala oficial, a cadeira do dono é só para UID 1, 2 ou 3.');
      return Promise.resolve(false);
    }
    return this.seats.invite(target, seat);
  }

  /** Aceito o convite (conferido no SeatStore: poder, validade, cadeira). */
  async acceptSeatInvite(id: string): Promise<boolean> {
    const result = await this.seats.acceptInvite(id);
    if (!result.ok) {
      this.opts.cb.onNotice?.(
        result.reason === 'full'
          ? 'O palco está cheio no momento. Tente de novo mais tarde.'
          : 'Este convite não vale mais. Peça um novo convite ao dono ou admin.',
      );
      return false;
    }
    if (result.moved) {
      this.opts.cb.onNotice?.(`A cadeira do convite já foi ocupada — você subiu na cadeira Nº${result.seat + 1}.`);
    }
    return true;
  }

  declineSeatInvite(id: string): Promise<boolean> {
    return this.seats.declineInvite(id);
  }

  cancelSeatInvite(uid: string): Promise<boolean> {
    return this.seats.cancelInvite(uid);
  }

  async leaveSeat(): Promise<boolean> {
    const ok = await this.seats.leaveSeat();
    this.media?.leaveStage();
    return ok;
  }

  private explicitModerator = false;
  setModerator(on: boolean): void { this.explicitModerator = on; }
  setRoomAdmins(uids: string[], known = true): void {
    // UID 1 nunca é admin da sala (ele está acima da sala); na
    // oficial, UID 1–3 são donos, nunca "admin nomeado".
    // Oficial não tem admin nomeado: lista sempre vazia.
    this.adminUids = this.opts.official
      ? []
      : uids.filter((u) => !isAppOwner(u));
    if (known) this.adminsKnown = true;
    // NÃO apaga o moderator explícito: staff oficial modera pelo
    // papel (RoomView setModerator), mesmo sem estar na lista de
    // admins nomeados — a lista nova não rebaixa a staff.
    this.media?.setAdminUids?.(this.adminUids, this.adminsKnown);
  }
  setRevokedUids(uids: string[]): void {
    const next = new Set(uids.filter((u) => !isAppOwner(u)));
    if (this.opts.profile.panelRevokedAt && !isAppOwner(this.opts.profile.uid)) {
      next.add(this.opts.profile.uid);
    }
    this.revokedUids = [...next];
    this.media?.setRevokedUids?.(this.revokedUids);
  }
  private get moderator(): boolean {
    return this.explicitModerator || this.adminUids.includes(this.opts.profile.uid);
  }
  private inviteOnly = false;
  setInviteOnly(on: boolean): void { this.inviteOnly = on; }
  setSeatCount(count: number): void {
    // Oficial é sempre 15 cadeiras, venha o que vier da tela/fio.
    if (this.opts.official) { this.seatCount = 15; return; }
    if ([4, 8, 12, 15].includes(count)) this.seatCount = count;
  }
  setRoomMuted(uids: string[]): void {
    this.roomMuted = new Set(uids.filter((u) => !isAppOwner(u)
      && !(this.opts.official && isOfficialOwnerUid(u))));
    this.applyForceMute();
  }
  private get selfRevokedOfficial(): boolean {
    return Boolean(this.opts.official)
      && !isAppOwner(this.opts.profile.uid)
      && this.revokedUids.includes(this.opts.profile.uid);
  }

  private get canModerate(): boolean {
    if (this.selfRevokedOfficial) return false;
    return (this.opts.isHost && !this.opts.official) || this.moderator
      || isAppOwner(this.opts.profile.uid)
      || canModerateRoom(this.opts.profile.uid, this.authority());
  }

  /**
   * Fura só-convidados/cadeado sem convite: só dono/configuração
   * (host, UID 1, dono oficial UID 1–3, admin nomeado da sala
   * comum). Staff oficial UID 4–50 modera, mas NÃO fura o palco
   * por canModerate — sobe por convite/aprovação como os demais.
   */
  private get canBypassStageGate(): boolean {
    if (isAppOwner(this.opts.profile.uid)) return true;
    if (this.opts.official) {
      return isOfficialOwnerUid(this.opts.profile.uid) && !this.selfRevokedOfficial;
    }
    return this.opts.isHost || this.moderator;
  }

  /** Cadeiras trancadas vindas do dono/admin (estado compartilhado). */
  setLockedSeats(seats: number[]): void {
    const filtered = seats.filter((s) => isStageSeat(s));
    // Cliente velho (APK/cache) de dono/admin/UID 1 retransmite o
    // padrão legado [2..7] a cada 8 s: aceitar/salvar aqui religava
    // a tranca nas cadeiras 2–7 do comum já atualizado. Legado exato
    // pelo fio é tratado como [] (mesmo tradeoff do load). Tranca
    // real [2..7] persistida no servidor continua entrando pelo
    // onServerLocks (room_seat_locks) na entrada de cada aparelho.
    const next = isLegacyDefaultLockedSeats([...new Set(filtered)])
      ? new Set<number>()
      : new Set(filtered);
    if (next.size === this.locked.size && [...next].every((s) => this.locked.has(s))) return;
    this.locked = next;
    saveLockedSeats(this.opts.roomCode, [...this.locked]);
    this.emit();
  }

  lockSeat(seat: number, locked: boolean): void {
    if (!this.canModerate || !isStageSeat(seat)) return;
    // Trancar cadeira na oficial é configuração: só dono UID 1–3.
    if (this.opts.official && !isOfficialOwnerUid(this.opts.profile.uid)) return;
    if (locked) {
      // Trancar cadeira ocupada desce o ocupante de verdade (exceto
      // UID 1, dono protegido e eu mesmo trancando minha cadeira).
      const occupant = this.lastMerged?.peers.find(
        (p) => p.meta.onStage && p.meta.seat === seat && p.meta.uid !== this.opts.profile.uid,
      );
      if (occupant && canModerateTarget(this.opts.profile.uid, occupant.meta.uid, this.authority())) {
        this.removeFromStage(occupant.meta.peerId);
      }
      this.locked.add(seat);
    } else {
      this.locked.delete(seat);
    }
    saveLockedSeats(this.opts.roomCode, [...this.locked]);
    this.emit();
  }

  // ---------- mídia ----------

  async setMic(on: boolean): Promise<boolean> {
    // Mute do dono/admin não fura por aqui: só dono/admin desmuta
    // (a tela avisa; aqui o microfone simplesmente continua desligado
    // e o retorno false faz o ícone voltar ao estado real).
    if (on && this.selfForceMuted) {
      await this.media?.setMic(false).catch(() => false);
      return false;
    }
    if (!this.media) return false;
    return this.media.setMic(on).catch(() => false);
  }

  // Sala só de voz (lote 3): sem setCam/switchCamera no SDK — o
  // telão de câmera de usuário foi aposentado; Cinema é só YouTube.

  private targetUid(peerId: string): string | undefined {
    const peer =
      this.lastMerged?.peers.find((p) => p.meta.peerId === peerId) ??
      this.lastEngineSnap?.peers.find((p) => p.meta.peerId === peerId);
    if (peer) return peer.meta.uid;
    if (peerId === 'fallou-1') return '1';
    const m = /^fallou-(\d+)$/.exec(peerId);
    return m?.[1];
  }

  /**
   * Posso moderar este alvo? UID 1 nunca; dono da sala só pelo UID 1;
   * admin modera comum (e outro admin), dono modera todos menos UID 1.
   */
  private canModeratePeer(peerId: string): boolean {
    const uid = this.targetUid(peerId);
    if (!uid) return false;
    if (this.opts.isHost && !this.opts.official && !isAppOwner(uid) && uid !== this.opts.profile.uid) return true;
    return canModerateTarget(this.opts.profile.uid, uid, this.authority());
  }

  hostMute(peerId: string): void {
    if (!this.canModeratePeer(peerId)) return;
    this.media?.hostMute(peerId);
  }

  hostKick(peerId: string): void {
    if (!this.canModeratePeer(peerId)) return;
    const uid = this.targetUid(peerId);
    this.media?.hostKick(peerId);
    if (uid) this.clearSeatOf(uid, true);
  }

  removeFromStage(peerId: string): void {
    if (!this.canModeratePeer(peerId)) return;
    const uid = this.targetUid(peerId);
    this.media?.removeFromStage(peerId);
    if (uid) this.clearSeatOf(uid);
  }

  /**
   * Limpa a cadeira de quem desceu/foi expulso para todo mundo: sinal
   * imediato (salas só locais) + banco com respiro, para a própria
   * pessoa limpar a linha dela primeiro e o reparo dela não brigar
   * com a limpeza do moderador.
   */
  private clearSeatOf(uid: string, expel = false): void {
    this.media?.sendSeatSignal({ type: 'seat-cleared', uid });
    window.setTimeout(() => {
      if (!this.destroyed) void this.seats.setSeatRemote(uid, null, expel);
    }, 600);
  }

  /** Envio sem motor ou quebrado avisa a pessoa — nunca some (item 72). */
  private lastSendNoticeAt = 0;
  private sendOrWarn(label: string, fn: (media: MediaEngine) => void): void {
    const warn = (msg: string) => {
      const now = Date.now();
      if (now - this.lastSendNoticeAt < 10_000) return;
      this.lastSendNoticeAt = now;
      this.opts.cb.onNotice?.(msg);
    };
    if (!this.media) {
      console.warn(captureVoiceError('voice.send-no-engine', undefined, 'not-connected'));
      warn('A sala ainda não respondeu. Tente de novo em instantes.');
      return;
    }
    try {
      fn(this.media);
    } catch (e) {
      console.warn(captureVoiceError(`voice.send-failed-${mapVoiceSendLabel(label)}`, e));
      warn('Não consegui enviar agora. Confira a conexão e tente de novo.');
    }
  }

  sendChat(text: string): void {
    this.sendOrWarn('chat', (m) => m.sendChat(text));
  }

  sendVoiceMessage(audioUrl: string, duration: number): void {
    this.sendOrWarn('voz', (m) => m.sendVoiceMessage(audioUrl, duration));
  }

  sendGift(event: GiftEvent): void {
    this.sendOrWarn('presente', (m) => m.sendGift(event));
  }

  sendReaction(emoji: string, animId?: string): void {
    this.sendOrWarn('reação', (m) => m.sendReaction(emoji, animId));
  }

  sendCustom(msg: import('../types').RoomCustomMessage): void {
    this.sendOrWarn('estado da sala', (m) => m.sendCustom(msg));
  }

  /**
   * Transmite meu visual equipado (moldura + balão) para todo mundo na
   * sala, na hora — sem reentrar. O motor (LiveKit ou PeerJS) decide o
   * transporte; a tela só chama quando o visual muda com a sala aberta.
   */
  broadcastLook(): void {
    // Visual é automático: falha fica no log, sem toast a cada troca.
    try {
      this.media?.broadcastLook();
    } catch (e) {
      console.warn(captureVoiceError('voice.broadcast-look-failed', e));
    }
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
        if (this.destroyed) return;
        this.lastEngineSnap = snap;
        const hostPeer = snap.peers.find((p) => p.meta.isHost);
        if (hostPeer && !this.learnedHostUid && !this.opts.official) {
          this.learnedHostUid = hostPeer.meta.uid;
          this.media?.setHostUid?.(hostPeer.meta.uid);
        }
        this.seats.pruneToPresent(new Set(snap.peers.map((p) => p.meta.uid)));
        this.syncSeatsFromEngine(snap);
        this.guardMySeat(snap);
        this.emit();
        this.resolveSeatRace();
      },
      onError: (msg) => this.opts.cb.onError(msg),
      onKicked: () => {
        if (isAppOwner(this.opts.profile.uid)) return;
        // Expulso sai de verdade: motor desconecta e a cadeira/presença
        // limpa na origem antes de a tela mostrar o aviso — nada de
        // continuar ouvindo/falando por trás da tela de erro.
        const media = this.media;
        this.media = null;
        this.destroyed = true;
        this.generation += 1;
        if (this.fallbackTimer !== null) window.clearTimeout(this.fallbackTimer);
        try { this.seats.stop(); } catch { /* ignora */ }
        try { media?.leave(); } catch { /* ignora */ }
        this.stopQuotaTimer();
        clearLiveKitToken(this.opts.roomCode);
        this.opts.cb.onKicked();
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
        // LiveKit caiu no meio da sala: cai para o compatível COM aviso
        // e volta programada com backoff — nunca divide em silêncio.
        if (this.destroyed || this.switchingEngine || this.engine !== 'livekit') return;
        // Sala com senha: sem fallback PeerJS nem na queda (V27).
        if (this.opts.official) {
          this.opts.cb.onError('A voz segura desta sala oficial caiu. Saia e entre de novo.');
          return;
        }
        if (this.opts.hasPassword === true && !this.opts.isHost && this.opts.profile.uid !== '1') {
          this.opts.cb.onError('A voz desta sala protegida por senha caiu. Saia e entre de novo digitando a senha.');
          return;
        }
        const gen = this.generation;
        // Queda no meio da sala: troca e volta em silêncio; só a
        // falha final de todas as voltas vira aviso.
        void (async () => {
          this.switchingEngine = true;
          try {
            const wasOnStage = this.seats.mySeat !== null;
            const old = this.media;
            this.media = null;
            try { old?.leave(); } catch { /* ignora */ }
            this.stopQuotaTimer();
            const ok = await this.startPeerJs(gen);
            if (!ok || this.destroyed || gen !== this.generation) return;
            if (wasOnStage && this.seats.mySeat !== null) {
              await (this.media as MediaEngine | null)?.enterStage().catch(() => false);
              this.applyForceMute();
            }
            this.scheduleFallbackRetry(gen);
          } catch (e) {
            console.warn(captureVoiceError('voice.fallback-failed', e));
            if (!this.destroyed && gen === this.generation) {
              this.opts.cb.onNotice?.('Não consegui ligar o modo compatível. Saia e entre de novo na sala.');
            }
          } finally {
            this.switchingEngine = false;
          }
        })();
      },
    };
  }

  /**
   * Meu pedido foi aprovado: subo no palco (o motor pede microfone e
   * câmera neste momento). Sem mídia, volto para a plateia.
   */
  private async enterStageAfterGrant(): Promise<void> {
    // Sem motor ainda: cadeira fica e o guardMySeat sobe a mídia
    // quando o primeiro snapshot chegar (nada de descer por isso).
    if (!this.media) return;
    // Mesmo caminho da subida direta: re-espelha a cadeira antes de
    // cada tentativa e só desce/avisa no esgotamento — aprovação do
    // dono não pode cair numa tentativa única sem espelho.
    await this.enterStageOrRollback();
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
    // Re-espelha antes de republicar: se a cadeira sumiu do banco,
    // o stage-grant recusaria a recuperação em silêncio a cada 5 s.
    void this.seats
      .retryMirror()
      .catch(() => false)
      .then(() => this.media?.enterStage() ?? false)
      .catch(() => false)
      .then(() => this.applyForceMute())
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
    const fromSnap = snap
      ? snap.peers.filter((p) => p.meta.onStage && isStageSeat(p.meta.seat)).map((p) => p.meta.seat)
      : [];
    // União com o SeatStore (banco/sinais): snapshot atrasado não
    // libera cadeira que o banco já sabe ocupada.
    return [...new Set([...fromSnap, ...this.seats.occupiedSeatList()])];
  }

  /**
   * Dois toques simultâneos na mesma cadeira: os dois aparelhos veem
   * a duplicidade no snapshot e calculam o mesmo perdedor (UID maior;
   * UID 1 e dono na cadeira dele nunca perdem). Quem perde vai para
   * outra cadeira livre ou para a plateia, com aviso — nunca os dois
   * sentados na mesma cadeira.
   */
  private resolveSeatRace(): void {
    if (this.destroyed || this.resolvingSeatRace || this.seats.mySeat === null) return;
    const snap = this.lastMerged;
    if (!snap) return;
    const mySeat = this.seats.mySeat;
    const rival = snap.peers.find(
      (p) => p.meta.uid !== this.opts.profile.uid && p.meta.onStage && p.meta.seat === mySeat,
    );
    if (!rival) return;
    const loser = seatRaceLoser(
      this.opts.profile.uid,
      rival.meta.uid,
      mySeat,
      this.authority().hostUid,
      Boolean(this.opts.official),
    );
    if (loser !== this.opts.profile.uid) return;
    this.resolvingSeatRace = true;
    void (async () => {
      try {
        const occupied = this.stageSeats().filter((seat) => seat !== mySeat);
        const alt = firstFreeSeat(
          [...occupied, mySeat],
          this.canBypassStageGate ? [] : [...this.locked],
          this.maxSeat,
        );
        if (alt === null) {
          this.opts.cb.onNotice?.('Alguém sentou na sua cadeira ao mesmo tempo e o palco encheu. Você voltou para a plateia.');
          void this.leaveSeat();
          return;
        }
        await this.seats.setMySeat(alt);
        this.applyForceMute();
        this.opts.cb.onNotice?.(`Alguém sentou na sua cadeira ao mesmo tempo — você foi para a cadeira Nº${alt + 1}.`);
      } finally {
        window.setTimeout(() => { this.resolvingSeatRace = false; }, 1500);
      }
    })();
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
    const peers = [...byUid.values()].map((p) => ({ ...p, meta: { ...p.meta } }));
    // 1ª passada: cadeira conhecida do SeatStore (banco/sinais) manda.
    const taken = new Set<number>();
    for (const copy of peers) {
      if (!this.seats.hasSeatEntry(copy.meta.uid)) {
        if (copy.meta.onStage && isStageSeat(copy.meta.seat)) taken.add(copy.meta.seat);
        continue;
      }
      const seat = this.seats.seatFor(copy.meta.uid);
      if (seat !== null) {
        copy.meta.onStage = true;
        copy.meta.seat = seat;
        taken.add(seat);
      }
    }
    // 2ª passada: linha null no SeatStore NÃO rebaixa quem tem áudio
    // publicado no motor (LiveKit: onStage = publication de microfone
    // existe, mesmo mutada; PeerJS: estado de palco do peer). A linha
    // pode estar atrasada/apagada (joinRoom de cliente antigo, espelho
    // que ainda não pousou) — quem está falando continua na cadeira
    // para todo mundo. Descida/remoção de verdade despublica o mic,
    // aí sim a plateia vale. Sem cadeira do motor livre, ganha a
    // primeira livre destrancada só para exibição.
    for (const copy of peers) {
      if (!this.seats.hasSeatEntry(copy.meta.uid)) continue;
      if (this.seats.seatFor(copy.meta.uid) !== null) continue;
      if (!copy.meta.onStage) {
        copy.meta.seat = 100;
        continue;
      }
      if (!(isStageSeat(copy.meta.seat) && !taken.has(copy.meta.seat))) {
        const isRoomOwner = copy.meta.uid === (this.opts.hostUid ?? this.learnedHostUid);
        const free = isRoomOwner && !taken.has(0)
          ? 0
          : firstFreeSeat([...taken], [...this.locked], this.maxSeat) ??
            firstFreeSeat([...taken], [], this.maxSeat);
        if (free !== null) copy.meta.seat = free;
        // Palco cheio no papel: mantém o assento do motor (corrida
        // de cadeira resolve e move o perdedor) em vez de plateia.
      }
      if (isStageSeat(copy.meta.seat)) taken.add(copy.meta.seat);
    }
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
