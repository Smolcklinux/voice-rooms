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
import { SeatStore, firstFreeSeat, isStageSeat } from './seats';
import { markQuotaWarned, quotaShouldWarn, recordLiveKitMinutes } from './quota';
import { clearLiveKitToken } from './tokens';
import {
  isTerminalVoiceReason,
  voiceTokenErrorMessage,
} from '../voiceIdentity';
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
 * compõe o motor LiveKit + o SeatStore (assentos estilo ZEGOCLOUD, no
 * Supabase quando a sala está no banco).
 *
 * PeerJS aposentado (2026-12-22): não existe mais modo compatível.
 * A identidade da voz é sempre a do token assinado pelo servidor
 * (`fallou-<uid>`, api/livekit-token confere sessão, sala, senha/PIN,
 * blacklist, privado, ban e cadeira antes de assinar). Falha
 * transitória ou queda no meio da sala reconecta no próprio LiveKit
 * com backoff e teto (20s/60s/180s, sem loop), preservando cadeira
 * e mute; esgotadas as tentativas, o erro final é mostrado — nunca
 * uma sala paralela sem identidade, que dividia quem ouve quem.
 * Recusa terminal (senha/ban/bloqueio/sessão/sala inexistente)
 * mostra a causa real e não reconecta.
 *
 * Cota: a contagem local de minutos é só estimativa para o aviso de
 * 80% — ela NÃO barra a entrada (é por aparelho e não sabe o total
 * da conta). Quem barra de verdade é o teto do plano no LiveKit
 * Cloud; acompanhar o consumo é no painel do Cloud.
 *
 * Assentos: o SeatStore é a fonte de verdade quando sabe o assento do
 * usuário (Supabase ou sinais locais). Quando não sabe, vale o assento
 * do motor.
 *
 * Preparado para celular: nada aqui importa API só de web na lógica de
 * negócio — voz, assentos, token e cota passam por esta camada, que é
 * a mesma que um app React Native usaria depois (só o motor por baixo
 * muda de `livekit-client` web para o SDK do LiveKit para React Native).
 */

// Troca de sala: a saída do motor anterior termina antes de a próxima
// sala conectar (mesma identidade = presença fantasma
// e cadeiras da sala anterior vazando para a nova).
let lastLeave: Promise<void> = Promise.resolve();

export function createVoiceSdk(opts: VoiceSdkOptions): VoiceSdk {
  return new FallouVoiceSdk(opts);
}

export type { EngineKind, SdkSnapshot, SeatRequest, VoiceSdk, VoiceSdkOptions } from './types';

class FallouVoiceSdk implements VoiceSdk {
  engine: EngineKind = 'livekit';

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
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private switchingEngine = false;
  /** Mute próprio (F2): sobrevive à queda/reconexão do SDK. Quem se
   * mutou na cadeira volta mutado (motor nasce desligado); quem
   * estava falando volta falando. Descer da cadeira zera. */
  private selfMuted = false;
  /** Subida pedida sem motor (backoff/conexão inicial, F3): cadeira
   * fica pendente e completa quando a voz voltar — sem limpar a
   * cadeira nem culpar o microfone. */
  private pendingSeatClimb = false;
  /** Tentativa inicial de conexão em andamento (sem motor ainda). */
  private voiceAttemptInFlight = false;
  /** Motor vigente: callback de motor velho (já desligado) é ignorado. */
  private activeEngine: MediaEngine | null = null;
  /** Queda percebida durante a troca/conexão: tratada ao assentar. */
  private disconnectDuringSwitch = false;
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

  /** Mute do dono/admin e mute próprio não furam ao subir/reconectar. */
  private applyForceMute(): void {
    // Lote sala: quem sobe nasce mutado; dono da sala (oficial: UID
    // 1-3) e UID 1 falam direto. Troca de cadeira não reentra, então
    // o estado do mic se preserva na troca.
    const ownerDirect = isAppOwner(this.opts.profile.uid)
      || (this.opts.official
        ? isOfficialOwnerUid(this.opts.profile.uid) && !this.selfRevokedOfficial
        : this.opts.isHost);
    // Quem já estava falando (snapshot: no palco, mic aberto) volta
    // falando na reconexão/recuperação (F2) — o "nasce mutado" é só
    // para subida nova. Snapshot velho da queda serve justamente
    // para lembrar esse estado; subida pendente da plateia tem
    // onStage=false e nasce mutada como manda o lote sala.
    const snapSelf = (this.lastMerged ?? this.lastEngineSnap)?.peers.find(
      (peer) => peer.meta.peerId === (this.lastMerged ?? this.lastEngineSnap)?.selfId,
    );
    const wasSpeaking = Boolean(snapSelf?.meta.onStage && snapSelf.meta.micOn)
      && this.seats.mySeat !== null && !this.selfMuted;
    this.media?.setStartMuted?.(!ownerDirect && !wasSpeaking);
    this.media?.setForceMuted?.(this.selfForceMuted);
    this.media?.setSelfMuted?.(this.selfMuted);
    if (this.selfForceMuted || this.selfMuted) {
      void this.media?.setMic(false).catch(() => false);
    }
  }

  /** Há reconexão/conexão a caminho? Sem motor, mas não é o fim. */
  private get voiceReconnectPending(): boolean {
    return (
      this.reconnectTimer !== null ||
      this.switchingEngine ||
      this.voiceAttemptInFlight
    );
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
    // Voz é só LiveKit, para toda sala (com ou sem senha): só o
    // token do servidor abre a voz. A cota local não barra aqui.
    this.voiceAttemptInFlight = true;
    const result = await this.tryLiveKit(gen);
    this.voiceAttemptInFlight = false;
    if (result === 'connected') {
      // Caiu durante a própria conexão: não fica preso num motor morto.
      if (this.disconnectDuringSwitch) { this.handleDisconnect(gen); return; }
      this.reconnectAttempt = 0;
      // F3: cadeira pedida durante a conexão inicial completa agora.
      if (this.pendingSeatClimb && this.seats.mySeat !== null) {
        this.pendingSeatClimb = false;
        await this.enterStageOrRollback();
        if (this.disconnectDuringSwitch) this.handleDisconnect(gen);
      }
      return;
    }
    this.disconnectDuringSwitch = false;
    if (result === 'aborted') return;
    if (result === 'auth-error') { this.pendingSeatClimb = false; return; }
    if (result === 'not-configured') {
      this.pendingSeatClimb = false;
      // Servidor sem LiveKit configurado é incidente de configuração,
      // não falha da pessoa: erro honesto, sem reconexão em loop e
      // sem sala paralela sem identidade.
      this.opts.cb.onError(
        'A voz não está configurada no servidor agora. Avise a equipe do Fallou e tente de novo mais tarde.',
      );
      return;
    }
    // Falha transitória: reconexão automática com backoff e teto.
    // Um aviso curto, porque sem voz a pessoa precisa saber que é
    // temporário; o erro final só aparece se as voltas esgotarem.
    this.opts.cb.onNotice?.(
      'Não consegui ligar a voz agora — tentando de novo automaticamente.',
    );
    this.scheduleLiveKitRetry(gen);
  }

  /**
   * Tenta o LiveKit (2 tentativas curtas). 'auth-error' é recusa
   * terminal do servidor: mostra o erro de verdade, sem reconectar
   * e sem caminho alternativo sem identidade.
   */
  private async tryLiveKit(
    gen: number,
  ): Promise<'connected' | 'transient' | 'not-configured' | 'auth-error' | 'aborted'> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let lkRef: LiveKitEngine | null = null;
      const lk = new LiveKitEngine(
        this.opts.roomCode,
        this.opts.profile,
        this.opts.isHost,
        this.mediaCallbacks(() => lkRef),
        // Oficial não tem hostUid: dono é a plataforma (UID 1–3).
        { hostUid: this.opts.official ? undefined : this.opts.hostUid ?? this.learnedHostUid },
      );
      lkRef = lk;
      lk.setOfficialRoom(Boolean(this.opts.official));
      lk.setAdminUids(this.adminUids, this.adminsKnown);
      lk.setRevokedUids(this.revokedUids);
      // F2: motor novo já sabe o mute próprio antes de qualquer
      // subida — na reconexão o mic nasce como estava.
      lk.setSelfMuted(this.selfMuted);
      lk.setForceMuted(this.selfForceMuted);
      this.activeEngine = lk;
      try {
        await lk.start();
        if (this.destroyed || gen !== this.generation) {
          // Saiu durante a conexão: desconecta o motor que acabou de
          // ligar — nada de presença fantasma nem canal vazando.
          if (this.activeEngine === lk) this.activeEngine = null;
          try { lk.leave(); } catch { /* ignora */ }
          return 'aborted';
        }
        this.media = lk;
        this.engine = 'livekit';
        this.startQuotaTimer();
        this.applyForceMute();
        this.emit();
        return 'connected';
      } catch {
        const reason = lk.lastTokenReason;
        if (this.activeEngine === lk) this.activeEngine = null;
        try {
          lk.leave();
        } catch {
          // ignora
        }
        if (this.destroyed || gen !== this.generation) return 'aborted';
        if (reason && isTerminalVoiceReason(reason)) {
          // Terminal (V27): senha/PIN, ban, bloqueio, sala inexistente
          // e vínculo/sessão recusados não reconectam — e cada causa
          // mostra a mensagem real dela, sem o genérico que mandava
          // sair e entrar de novo para tudo (relato Gabriel,
          // 2026-12-18; sala Admin/Lago pós-087). O reparo de vínculo
          // já foi tentado antes do token (tokens.ts).
          this.opts.cb.onError(
            voiceTokenErrorMessage(reason, lk.lastTokenDetail ?? undefined),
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

  /**
   * Reconexão no próprio LiveKit após falha transitória ou queda:
   * backoff 20s/60s/180s e para — sem loop. Preserva a cadeira
   * (SeatStore) e o mute do dono/admin. Esgotadas as tentativas,
   * erro final honesto (sair e entrar de novo recomeça o ciclo).
   */
  private scheduleLiveKitRetry(gen: number): void {
    const delay = fallbackRetryDelay(this.reconnectAttempt);
    if (delay === null) {
      this.pendingSeatClimb = false;
      if (!this.destroyed && gen === this.generation && !this.media) {
        this.opts.cb.onError(
          'Não consegui ligar a voz desta sala. Confira sua internet, saia e entre de novo.',
        );
      }
      return;
    }
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.retryLiveKit(gen);
    }, delay);
  }

  private async retryLiveKit(gen: number): Promise<void> {
    if (this.destroyed || gen !== this.generation || this.media || this.switchingEngine) return;
    this.switchingEngine = true;
    // A trava sempre libera no finally (item 72): exceção no meio
    // não deixa o SDK preso em "reconectando" para sempre.
    try {
      this.reconnectAttempt += 1;
      const wasOnStage = this.seats.mySeat !== null;
      await new Promise((r) => window.setTimeout(r, 350));
      const result = this.destroyed || gen !== this.generation ? 'aborted' : await this.tryLiveKit(gen);
      if (result === 'connected') {
        if (this.disconnectDuringSwitch) {
          // Caiu de novo durante a troca: agenda a próxima volta em
          // vez de ficar num motor morto sem aviso (F4).
          this.handleDisconnect(gen);
          return;
        }
        if (this.pendingSeatClimb && this.seats.mySeat !== null) {
          // F3: subida pedida durante o backoff completa agora, com
          // as tentativas/avisos honestos de microfone de uma subida
          // normal (só agora há motor para culpar, se for o caso).
          this.pendingSeatClimb = false;
          await this.enterStageOrRollback();
        } else if (wasOnStage && this.seats.mySeat !== null) {
          await (this.media as MediaEngine | null)?.enterStage().catch(() => false);
          // Cadeira fica: microfone recupera em silêncio (guardMySeat).
          // Mute próprio/forçado reaplicado: volta como estava (F2).
          this.applyForceMute();
        }
        if (this.disconnectDuringSwitch) { this.handleDisconnect(gen); return; }
        // Assentou conectado: próximo ciclo de queda recomeça o teto.
        // Queda imediata na troca não zera — o teto continua valendo.
        this.reconnectAttempt = 0;
        return;
      }
      this.disconnectDuringSwitch = false;
      if (result === 'aborted' || this.destroyed || gen !== this.generation) return;
      if (result === 'auth-error') { this.pendingSeatClimb = false; return; }
      if (result === 'not-configured') {
        // F4: descoberto só na reconexão também avisa — silêncio aqui
        // deixava a pessoa esperando uma voz que não vem.
        this.pendingSeatClimb = false;
        this.opts.cb.onError(
          'A voz não está configurada no servidor agora. Avise a equipe do Fallou e tente de novo mais tarde.',
        );
        return;
      }
      this.scheduleLiveKitRetry(gen);
    } catch (e) {
      console.warn(captureVoiceError('voice.engine-switch-failed', e));
      if (!this.destroyed && gen === this.generation && !this.media) {
        this.scheduleLiveKitRetry(gen);
      }
    } finally {
      this.switchingEngine = false;
    }
  }

  /** Queda do motor vigente: preserva cadeira/mute e agenda a volta. */
  private handleDisconnect(gen: number): void {
    this.disconnectDuringSwitch = false;
    // Guarda o mute próprio como estava no último snapshot (F2),
    // além do que o setMic já registrou.
    const snap = this.lastMerged ?? this.lastEngineSnap;
    const self = snap?.peers.find((peer) => peer.meta.peerId === snap.selfId);
    if (self?.meta.onStage && this.seats.mySeat !== null) this.selfMuted = !self.meta.micOn;
    const old = this.media;
    this.media = null;
    this.activeEngine = null;
    try { old?.leave(); } catch { /* ignora */ }
    this.stopQuotaTimer();
    this.opts.cb.onNotice?.('A voz caiu — reconectando automaticamente.');
    this.scheduleLiveKitRetry(gen);
  }

  leave(): void {
    this.destroyed = true;
    this.activeEngine = null;
    this.pendingSeatClimb = false;
    this.generation += 1;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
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
    if (this.destroyed || this.seats.mySeat === null) return;
    // R2 (fiscal 24/12): queda dupla — desconectou de novo durante
    // a conclusão da subida pendente (retryLiveKit/start). O motor
    // em this.media já morreu: não tentar nele, não culpar o
    // microfone, não limpar a cadeira. Fica pendente e completa na
    // próxima reconexão (quem chamou trata o disconnect em seguida).
    if (this.disconnectDuringSwitch) { this.pendingSeatClimb = true; return; }
    if (!this.media) {
      // F3: sem motor não é falha de microfone. Com reconexão/
      // conexão a caminho, a subida fica pendente na cadeira e
      // completa no retryLiveKit; sem volta prevista (recusa
      // terminal/esgotado), o erro honesto já foi mostrado. Nos
      // dois casos: cadeira fica, nada de culpar o microfone.
      if (this.voiceReconnectPending) this.pendingSeatClimb = true;
      return;
    }
    let ok = false;
    // Tentativas silenciosas com respiro crescente: permissão
    // propagando ou microfone piscando não derrubam a subida nem
    // viram erro — só o esgotamento avisa e desce.
    for (const delay of [0, 700, 1500, 3000, 5000]) {
      if (delay > 0) await new Promise((r) => window.setTimeout(r, delay));
      if (this.destroyed || this.seats.mySeat === null) return;
      // R2: caiu de novo no meio das tentativas (motor ainda em
      // this.media, mas morto) — volta a pendente, sem aviso de mic.
      if (this.disconnectDuringSwitch) { this.pendingSeatClimb = true; return; }
      if (!this.media) {
        // Caiu no meio das tentativas: volta a ser subida pendente
        // (F3), não falha de microfone.
        if (this.voiceReconnectPending) this.pendingSeatClimb = true;
        return;
      }
      if (this.switchingEngine) continue;
      // Re-espelha ANTES DE CADA tentativa, sem depender de
      // lastMirrorRefused: o espelho pode ter "dado certo" e a
      // cadeira ter sido apagada depois (joinRoom atrasado de
      // cliente antigo, limpeza de sessão anterior) sem nenhuma
      // recusa registrada — aí o stage-grant não acha cadeira no
      // banco e o mic não publica. Espelho confirmado de novo é
      // barato (uma RPC) e fecha a corrida em qualquer ordem.
      await this.seats.retryMirror().catch(() => false);
      if (this.destroyed || this.seats.mySeat === null) return;
      if (this.disconnectDuringSwitch) { this.pendingSeatClimb = true; return; }
      if (!this.media) {
        if (this.voiceReconnectPending) this.pendingSeatClimb = true;
        return;
      }
      ok = await this.media.enterStage().catch(() => false);
      if (ok) break;
    }
    if (!ok) {
      // R2: a queda dupla pode ter chegado durante a última
      // tentativa, com this.media ainda não nulo — pendente, sem
      // limpar cadeira nem culpar microfone.
      if (this.disconnectDuringSwitch) { this.pendingSeatClimb = true; return; }
      if (!this.media && this.voiceReconnectPending) {
        this.pendingSeatClimb = true;
        return;
      }
      this.opts.cb.onNotice?.(
        this.seats.lastMirrorRefused
          ? 'O servidor não confirmou sua cadeira nesta sala, então o microfone não foi liberado. Saia e entre de novo na sala para tentar outra vez.'
          : 'Não consegui acessar o microfone. Permita o acesso e tente de novo.',
      );
      this.pendingSeatClimb = false;
      this.selfMuted = false;
      void this.seats.leaveSeat();
      this.media?.leaveStage();
      return;
    }
    this.pendingSeatClimb = false;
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
    this.pendingSeatClimb = false;
    this.selfMuted = false;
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
    if (!this.media) {
      // Na cadeira esperando a voz voltar (F2/F3): guarda a intenção
      // e ela vale quando o motor nascer — ícone não mente, é o
      // estado que a reconexão vai aplicar.
      if (this.seats.mySeat !== null && this.voiceReconnectPending) {
        this.selfMuted = !on;
        return true;
      }
      return false;
    }
    const ok = await this.media.setMic(on).catch(() => false);
    if (ok) {
      this.selfMuted = !on;
      this.media.setSelfMuted?.(this.selfMuted);
    }
    return ok;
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
   * sala, na hora — sem reentrar. O motor LiveKit decide o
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

  private mediaCallbacks(owner: () => MediaEngine | null): MediaEngineCallbacks {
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
        this.activeEngine = null;
        this.pendingSeatClimb = false;
        this.destroyed = true;
        this.generation += 1;
        if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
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
        this.pendingSeatClimb = false;
        this.selfMuted = false;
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
        // Callback de motor velho já desligado não derruba o novo.
        if (owner() !== this.activeEngine) return;
        if (this.destroyed) return;
        // LiveKit caiu no meio da sala: reconecta no próprio LiveKit
        // com backoff, preservando cadeira e mute (próprio e do
        // dono). Sem sala paralela: quem cai volta para a mesma sala
        // de todo mundo ou recebe o erro final.
        if (this.switchingEngine || this.voiceAttemptInFlight || !this.media) {
          // F4: queda durante a troca/conexão não é ignorada — é
          // tratada assim que a tentativa assentar (start/retry),
          // para não ficar preso num motor morto sem reconexão.
          this.disconnectDuringSwitch = true;
          return;
        }
        this.handleDisconnect(this.generation);
      },
    };
  }

  /**
   * Meu pedido foi aprovado: subo no palco (o motor pede microfone e
   * câmera neste momento). Sem mídia, volto para a plateia.
   */
  private async enterStageAfterGrant(): Promise<void> {
    // R2 (fiscal 24/12): queda dupla durante a subida — motor em
    // this.media já morto; pendente na cadeira, sem culpar o mic.
    if (this.disconnectDuringSwitch && this.seats.mySeat !== null) {
      this.pendingSeatClimb = true;
      return;
    }
    if (!this.media) {
      // F3: aprovado durante o backoff — cadeira fica pendente e a
      // subida completa quando a voz voltar; sem culpar microfone.
      // Sem reconexão a caminho, cadeira fica e o guardMySeat sobe
      // a mídia quando o primeiro snapshot chegar.
      if (this.voiceReconnectPending && this.seats.mySeat !== null) {
        this.pendingSeatClimb = true;
      }
      return;
    }
    // Mesmo caminho da subida direta: re-espelha a cadeira antes de
    // cada tentativa e só desce/avisa no esgotamento — aprovação do
    // dono não pode cair numa tentativa única sem espelho. O R2/F3
    // dentro dele cobre a queda durante as tentativas.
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
          'Você já usou 80% dos minutos gratuitos de voz deste mês neste aparelho.',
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
    const claimedVisual = new Set<number>();
    for (const copy of peers) {
      // Sem entrada = null (30/12): quem está no palco sem cadeira
      // conhecida ganha a primeira livre visível, nunca a faixa
      // "Também no palco" com cadeiras vazias.
      if (this.seats.hasSeatEntry(copy.meta.uid) && this.seats.seatFor(copy.meta.uid) !== null) continue;
      if (!copy.meta.onStage) {
        copy.meta.seat = 100;
        continue;
      }
      const seatUsable = isStageSeat(copy.meta.seat) && copy.meta.seat <= this.maxSeat
        && !claimedVisual.has(copy.meta.seat)
        && (!taken.has(copy.meta.seat)
          || (!this.seats.hasSeatEntry(copy.meta.uid) && copy.meta.seat !== 100))
        && (copy.meta.seat !== 0 || copy.meta.uid === (this.opts.hostUid ?? this.learnedHostUid));
      if (!seatUsable) {
        const isRoomOwner = copy.meta.uid === (this.opts.hostUid ?? this.learnedHostUid);
        const free = isRoomOwner && !taken.has(0)
          ? 0
          : firstFreeSeat([...taken], [...this.locked], this.maxSeat) ??
            firstFreeSeat([...taken], [], this.maxSeat);
        if (free !== null) copy.meta.seat = free;
        // Palco cheio no papel: mantém o assento do motor (corrida
        // de cadeira resolve e move o perdedor) em vez de plateia.
      }
      if (isStageSeat(copy.meta.seat)) { taken.add(copy.meta.seat); claimedVisual.add(copy.meta.seat); }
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
