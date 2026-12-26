import Peer from 'peerjs';
import type { DataConnection, MediaConnection } from 'peerjs';
import type { ChatMessage, GiftEvent, PeerMeta, Profile, RoomCustomMessage, WireMessage } from './types';
import { randomEventId, randomUid } from './types';
import { levelFromXp } from './level';
import { loadAccessories } from './social';
import { canModerateTarget, isOfficialOwnerUid, isOfficialStaffUid, type RoomAuthority } from './roomModeration';
import { isAppOwner } from './staff';
import { sanitizeRemoteFrameForUid } from './accessories';
import { GiftComboAggregator, GiftWireGuard, safeDisplayName, sanitizeChatMessage, sanitizeGiftEvent, sanitizeLook, sanitizePeerMeta, sanitizeReaction, sanitizeCustomMessage } from './wireGuard';
import { verifyGiftEventOnServer } from './serverRpc';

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

interface EngineCallbacks {
  onSnapshot: (snap: RoomSnapshot) => void;
  onError: (msg: string) => void;
  onKicked: () => void;
  onGift: (event: GiftEvent) => void;
  /** Reação com emoji recebida de alguém na sala. */
  onReaction?: (event: { emoji: string; fromName: string; fromPeerId: string; animId?: string }) => void;
  onCustom?: (msg: RoomCustomMessage, senderUid: string) => void;
  /** O host negou a subida ao palco (palco cheio). */
  onStageDenied: () => void;
  /** O host me tirou do palco (voltei para a plateia). */
  onRemovedFromStage?: () => void;
  /** (modo manual) Um ouvinte pediu para subir — o host aprova/recusa. */
  onStageRequest?: (peerId: string) => void;
  /** (modo manual) O host aprovou minha subida; o assento é o número dado. */
  onSeatGranted?: (seat: number) => void;
  /** Convite do host para a cadeira (modo manual): convite, resposta ou cancelamento. */
  onSeatInvite?: (
    msg:
      | { kind: 'invite'; peerId: string; seat: number | null; fromName: string }
      | { kind: 'invite-reply'; peerId: string; accepted: boolean }
      | { kind: 'invite-cancel'; peerId: string },
  ) => void;
}

const HOST_SUFFIX = 'host';

/**
 * Identidade PeerJS (lote 3): o peerId do CONVIDADO tem sufixo
 * aleatório por sessão (fallou-<sala>-<uid>-<aleatório>) — ninguém
 * prevê nem ocupa antes o id de outra pessoa para bloquear/forjar a
 * entrada dela; a descoberta continua pelo roster do host. O peerId
 * do HOST continua determinístico (fallou-<sala>-host) porque é ele
 * que o convidado procura para entrar sem registro no servidor;
 * contra ocupação desse id, o convidado confere o UID do host
 * (room.hostUid) no hello e recusa host com UID diferente, e o host
 * de verdade recebe erro claro se o id já estiver ocupado.
 * LIMITE FASE 2: sem autenticação no PeerJS, cliente modificado
 * ainda pode gerar um peerId com o UID de outra pessoa e se passar
 * por ela para quem nunca viu a pessoa de verdade na sala (a trava
 * aqui é: UID duplicado na mesma sala é recusado, nome oficial é
 * barrado e toda mensagem é amarrada ao peer da conexão). Fechar
 * exige token assinado pelo servidor também no fallback (como o
 * LiveKit já faz) ou aposentar o PeerJS.
 */
export function hostPeerId(roomCode: string): string {
  return `fallou-${roomCode}-${HOST_SUFFIX}`;
}

function makePeerId(roomCode: string, uid: string): string {
  return `fallou-${roomCode}-${uid}-${randomEventId().replace(/-/g, '').slice(0, 24)}`;
}

/** UID embutido num peerId de convidado desta sala, ou null. Aceita
 * também o formato antigo sem sufixo (cliente desatualizado). */
export function uidFromRoomPeerId(roomCode: string, peerId: string): string | null {
  const prefix = `fallou-${roomCode}-`;
  if (!peerId.startsWith(prefix)) return null;
  const rest = peerId.slice(prefix.length);
  const m = rest.match(/^([1-9]|[1-4]\d|50|[1-9]\d{5,})(?:-[A-Za-z0-9]{8,32})?$/);
  return m ? m[1] : null;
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
  private adminUids = new Set<string>();
  private adminsKnown = false;
  private revokedUids = new Set<string>();
  setRevokedUids(uids: string[]): void {
    this.revokedUids = new Set(uids.filter((u) => u !== '1'));
  }
  private hostUid: string | undefined;
  private forceMuted = false;
  private startMuted = true;
  private officialRoom = false;
  setOfficialRoom(on: boolean): void {
    this.officialRoom = on;
    if (on) {
      // Oficial no PeerJS é só fail-safe (o SDK nem cai para cá):
      // sem hostUid aprendido, sem dono na lista de admins, 15 cadeiras.
      this.hostUid = undefined;
      this.adminUids = new Set(); // oficial não tem admin nomeado
      this.knownSeatCount = 15;
    }
  }
  /**
   * Estado local conhecido da sala (check-up 2026-12-16 item 4):
   * cadeiras trancadas, nº de cadeiras e só-convidados aprendidos das
   * mensagens de estado de quem tem autoridade conhecida (ou da minha
   * própria ação como dono/admin local). É contra isto que palco
   * declarado por peer remoto é conferido; sem estado conhecido, o
   * padrão é sala de 15, sem cadeado e aberta — e mesmo assim
   * autodeclaração de palco não concede cadeira (ver peer-state/seat).
   */
  private knownLockedSeats = new Set<number>();
  private knownSeatCount = 15;
  private knownInviteOnly = false;
  /** Eu pedi palco (requestStage) e aguardo aprovação do dono/admin. */
  private mySeatRequestPending = false;
  setAdminUids(uids: string[], known = true): void {
    this.adminUids = this.officialRoom
      ? new Set()
      : new Set(uids.filter((u) => !isAppOwner(u)));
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
    const hostPeer = this.peers.get(this.hostId);
    return {
      hostUid: this.officialRoom
        ? undefined
        : this.hostUid ?? hostPeer?.meta.uid ?? (this.isHost ? this.profile.uid : undefined),
      adminUids: this.officialRoom ? [] : [...this.adminUids],
      adminsKnown: this.adminsKnown,
      official: this.officialRoom,
      revokedUids: [...this.revokedUids],
    };
  }

  private senderUid(fromId: string): string {
    return this.peers.get(fromId)?.meta.uid ?? '';
  }

  /**
   * Identidade autodeclarada no PeerJS (check-up 2026-12-16 item 2):
   * o UID vem do peerId/meta que o próprio cliente gerou, sem prova.
   * UID 1-50 declarado por peer REMOTO não concede autoridade de
   * staff/moderação nem exibição oficial (nome "Fallou Oficial",
   * TAG escolhida, moldura Oficial): é tratado como usuário comum.
   * Autoridade remota só nasce de papel conhecido localmente: ser o
   * peer do host da sala (com UID fechando com o dono conhecido,
   * quando ele é conhecido) ou estar na lista de admins nomeados
   * conhecida neste aparelho. O usuário LOCAL mantém a autoridade
   * verdadeira dele na própria tela (dono local modera, UID 1 local
   * é intocável e sobe direto).
   * LIMITE HONESTO: papel conhecido também é impersonável no PeerJS
   * (cliente modificado gera peerId com o UID do dono/admin e, se o
   * dono de verdade não estiver na sala, passa pelo papel). Só
   * assinatura do servidor fecha de vez — token assinado também no
   * fallback, como o LiveKit já faz, ou aposentar o PeerJS. A TAG
   * visual derivada do UID declarado na tela também só some com
   * essa prova; aqui cortamos autoridade, nome oficial, TAG
   * escolhida e moldura restrita.
   */
  private isUnprovenStaffClaim(peerId: string, uid: string): boolean {
    if (peerId === this.selfId) return false;
    const n = Number(uid);
    return Number.isInteger(n) && n >= 1 && n <= 50;
  }

  /** Remetente tem papel de dono/admin conhecido localmente? */
  private hasKnownRoomAuthority(fromId: string): boolean {
    const uid = this.senderUid(fromId);
    if (!uid) return false;
    if (this.officialRoom) {
      // Oficial não tem admin nomeado e PeerJS não prova staff:
      // ninguém modera pelo fio PeerJS na oficial. Dono/staff de
      // verdade age pelo LiveKit (token assinado), não por aqui.
      return false;
    }
    if (fromId === this.hostId) {
      // Peer do host: autoridade de dono da sala, não de staff. Com
      // dono conhecido, o UID declarado precisa fechar com ele.
      return !this.hostUid || uid === this.hostUid;
    }
    // Admin nomeado conhecido: a autoridade é do papel na sala, não
    // da faixa 1-50. UID 1 declarado fora do peer do host nunca
    // modera por autodeclaração (sem prova, é usuário comum).
    if (isAppOwner(uid)) return false;
    return this.adminUids.has(uid);
  }

  /** Quem mandou pode moderar? Só papel conhecido localmente. */
  private senderCanModerate(fromId: string): boolean {
    return this.hasKnownRoomAuthority(fromId);
  }

  /**
   * Quem mandou pode moderar ESTE alvo? UID 1 nunca é alvo; dono da
   * sala só é alvo do peer do host dele mesmo (nunca de admin nem de
   * UID 1 autodeclarado); ninguém modera a si mesmo por esta via.
   */
  private senderCanModerateTarget(fromId: string, targetUid: string): boolean {
    const uid = this.senderUid(fromId);
    if (!uid || !targetUid || uid === targetUid) return false;
    if (isAppOwner(targetUid)) return false;
    if (!this.senderCanModerate(fromId)) return false;
    if (this.officialRoom && isOfficialOwnerUid(targetUid) && !isAppOwner(uid)) return false;
    if (!canModerateTarget(uid, targetUid, this.authority())
      && !(fromId === this.hostId && !this.officialRoom)) return false;
    const hostUid = this.authority().hostUid;
    if (hostUid && targetUid === hostUid && fromId !== this.hostId) return false;
    return true;
  }

  /**
   * UID que vale para autorização no wire (mensagens custom/estado):
   * comum e papel conhecido mantêm o UID; staff autodeclarado sem
   * papel conhecido vira um UID comum neutro, para o wireGuard/tela
   * nunca autorizarem estado de dono/admin/UID 1 a partir dele.
   */
  private effectiveWireUid(fromId: string): string {
    const uid = this.senderUid(fromId);
    if (!this.isUnprovenStaffClaim(fromId, uid)) return uid;
    if (this.hasKnownRoomAuthority(fromId) && !isAppOwner(uid)) return uid;
    if (fromId === this.hostId && this.hasKnownRoomAuthority(fromId)) return uid;
    return '99999999';
  }

  /**
   * Meta remota neutralizada para exibição: nome oficial só com
   * prova (nunca no PeerJS remoto), TAG escolhida e moldura restrita
   * (Oficial/painel/boas-vindas) não aparecem de autodeclaração.
   * Participante comum e dono local não são afetados.
   */
  private neutralizeRemoteMeta(meta: PeerMeta, peerId: string): PeerMeta {
    if (peerId === this.selfId) return meta;
    const staffClaim = this.isUnprovenStaffClaim(peerId, meta.uid);
    return {
      ...meta,
      name: safeDisplayName(meta.name, staffClaim ? '99999999' : meta.uid, 20),
      frame: sanitizeRemoteFrameForUid(staffClaim ? '99999999' : meta.uid, meta.frame),
      displayTag: staffClaim ? undefined : meta.displayTag,
    };
  }

  /** Cadeira de palco livre segundo o estado local conhecido? */
  private stageSeatFree(seat: number, exceptPeerId?: string): boolean {
    for (const p of this.peers.values()) {
      if (p.meta.peerId === exceptPeerId) continue;
      if (p.meta.onStage && p.meta.seat === seat) return false;
    }
    return true;
  }

  /**
   * Concessão de palco a peer remoto conferida contra o estado
   * local conhecido (item 4): cadeira existe no tamanho da sala,
   * está livre, não está trancada e a cadeira do dono (0) só vai
   * para o peer do host. Quem concede precisa ter autoridade
   * conhecida — autodeclaração do próprio peer nunca passa aqui.
   */
  private stageGrantOk(seat: number, targetPeerId: string): boolean {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.knownSeatCount) return false;
    if (seat === 0 && this.officialRoom) {
      const target = this.peers.get(targetPeerId);
      if (!target || !isOfficialOwnerUid(target.meta.uid)) return false;
    } else if (seat === 0 && targetPeerId !== this.hostId) return false;
    if (this.knownLockedSeats.has(seat)) return false;
    if (!this.stageSeatFree(seat, targetPeerId)) return false;
    const target = this.peers.get(targetPeerId);
    if (!target?.meta.onStage && this.stageCount() >= this.knownSeatCount) return false;
    return true;
  }

  /**
   * Aprende o estado local conhecido da sala (cadeado, tamanho,
   * só-convidados) só de quem tem autoridade conhecida — ou da
   * minha própria ação quando eu modero localmente. Estado forjado
   * por comum/staff autodeclarado não muda a conferência de palco.
   */
  private trackRoomState(msg: RoomCustomMessage, fromId?: string): void {
    const mine = fromId === undefined;
    if (!mine && !this.senderCanModerate(fromId)) return;
    if (mine && !this.iCanModerate) return;
    if (this.officialRoom
      && (msg.kind === 'locked-seats' || msg.kind === 'stage-mode' || msg.kind === 'seat-count')) {
      // Configuração oficial só do dono local UID 1–3; remoto
      // autodeclarado nunca ensina cadeado/palco/tamanho aqui.
      if (!mine || !isOfficialOwnerUid(this.profile.uid)) return;
      if (msg.kind === 'seat-count') { this.knownSeatCount = 15; return; }
    }
    if (msg.kind === 'locked-seats') {
      this.knownLockedSeats = new Set(msg.seats.filter((s) => s >= 0 && s <= 14));
    } else if (msg.kind === 'stage-mode') {
      this.knownInviteOnly = msg.inviteOnly;
    } else if (msg.kind === 'seat-count') {
      // Tamanho da sala é só do dono: peer do host ou eu sendo dono.
      if (mine ? this.isHost : fromId === this.hostId) {
        if ([4, 8, 12, 15].includes(msg.count)) this.knownSeatCount = msg.count;
      }
    }
  }

  private canModerateUid(targetUid: string | undefined): boolean {
    if (!targetUid) return false;
    if (this.isHost && !this.officialRoom && !isAppOwner(targetUid) && targetUid !== this.profile.uid) return true;
    return canModerateTarget(this.profile.uid, targetUid, this.authority());
  }

  private get iCanModerate(): boolean {
    if (this.officialRoom) {
      // Autoridade LOCAL coerente: dono UID 1–3 e staff UID 4–50
      // moderam na própria tela; ser o peer previsível do host não
      // dá poder a conta comum.
      return isOfficialOwnerUid(this.profile.uid)
        || isOfficialStaffUid(this.profile.uid)
        || this.adminUids.has(this.profile.uid);
    }
    return this.isHost || this.adminUids.has(this.profile.uid) || isAppOwner(this.profile.uid);
  }
  /**
   * Assentos manuais (SDK de voz, estilo ZEGOCLOUD): quando true, o host
   * NÃO aprova subidas sozinho — o pedido vai para onStageRequest e a
   * aprovação vem de approveStageRequest/assignSeatTo; reseat() não
   * renumera ninguém (o assento é regra de negócio, não do motor).
   */
  private manualSeats = false;
  /** Anti-replay/taxa de presente com agregação do combo (lote 3). */
  private giftGuard = new GiftWireGuard();
  private giftAggregator = new GiftComboAggregator();
  private giftFlushTimer: number | null = null;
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

  /** Liga/desliga o modo de assentos manuais (antes de start()). */
  setManualSeats(v: boolean): void {
    this.manualSeats = v;
  }

  constructor(roomCode: string, profile: Profile, isHost: boolean, cb: EngineCallbacks, hostUid?: string) {
    this.roomCode = roomCode;
    this.profile = profile;
    this.isHost = isHost;
    this.cb = cb;
    this.hostUid = hostUid;
  }

  get myPeerId(): string {
    return this.selfId;
  }

  get stream(): MediaStream | null {
    return this.localStream;
  }

  /**
   * Entrada na sala: NINGUÉM precisa de microfone para entrar.
   * Todo mundo entra como ouvinte (só escuta e usa o chat) — inclusive o
   * host (correção do bug do host duplicado: antes o host subia no palco
   * na hora e aparecia no destaque E na cadeira Nº1). O microfone
   * só é pedido quando o usuário decide subir no palco (ver goOnStage).
   */
  async start(): Promise<void> {
    this.selfId = this.isHost && !this.officialRoom
      ? hostPeerId(this.roomCode)
      : makePeerId(this.roomCode, this.profile.uid);
    this.hostId = hostPeerId(this.roomCode);

    const selfMeta = this.makeMeta(8, false);
    this.peers.set(this.selfId, { meta: selfMeta, stream: null, speaking: false, audioLevel: 0 });

    // Servidor de sinalização: nuvem pública do PeerJS por padrão.
    // Para testes locais ou auto-hospedagem, dá para apontar outro
    // servidor com VITE_PEER_HOST / VITE_PEER_PORT / VITE_PEER_PATH /
    // VITE_PEER_SECURE (sem essas variáveis, nada muda).
    this.peer = new Peer(this.selfId, {
      host: import.meta.env.VITE_PEER_HOST ?? '0.peerjs.com',
      port: Number(import.meta.env.VITE_PEER_PORT ?? 443),
      path: import.meta.env.VITE_PEER_PATH ?? '/',
      secure: import.meta.env.VITE_PEER_SECURE !== 'false',
      debug: 0,
    });

    this.peer.on('open', () => {
      if (this.destroyed) return;
      if (this.isHost && !this.officialRoom) {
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

    this.peer.on('connection', (conn) => { if (!this.destroyed) this.registerConn(conn); });
    this.peer.on('call', (call) => {
      if (this.destroyed) { call.close(); return; }
      // Só atendo mídia de quem já se apresentou (hello/roster) ou do
      // host da sala: atender qualquer um que disque o peerId
      // previsível do host vazava o microfone para fora da sala.
      // A chamada pode chegar um instante antes do hello: espero um
      // pouco pela apresentação e só então atendo ou fecho.
      const answerWhenKnown = (attempt: number) => {
        if (this.destroyed) { call.close(); return; }
        if (call.peer === this.hostId || this.peers.has(call.peer)) {
          call.answer(this.localStream ?? undefined);
          this.registerCall(call);
          return;
        }
        if (attempt >= 10) { call.close(); return; }
        window.setTimeout(() => answerWhenKnown(attempt + 1), 300);
      };
      answerWhenKnown(0);
    });
    // Reconexão silenciosa (Gabriel, 2026-12-17): queda da sinalização
    // tenta voltar sozinha com respiro, sem aviso na tela; erro só se
    // a volta falhar de vez.
    let reconnectTries = 0;
    let reconnectTimer: number | null = null;
    const tryReconnect = () => {
      if (this.destroyed || !this.peer || this.peer.destroyed || reconnectTimer !== null) return;
      if (reconnectTries >= 4) {
        this.cb.onError('Falha de conexão com a sala. Verifique sua internet, saia e entre de novo.');
        return;
      }
      reconnectTries += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (this.destroyed || !this.peer || this.peer.destroyed) return;
        try { this.peer.reconnect(); } catch { /* confere abaixo */ }
        // Sem evento novo depois da tentativa: tenta de novo ou erra final.
        window.setTimeout(() => {
          if (!this.destroyed && this.peer && !this.peer.destroyed && this.peer.disconnected) tryReconnect();
        }, 3000);
      }, 800 * reconnectTries);
    };
    this.peer.on('disconnected', () => { tryReconnect(); });
    this.peer.on('open', () => { reconnectTries = 0; });
    this.peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        this.cb.onError(this.isHost
          ? 'O endereço desta sala já está ocupado por outra conexão. Feche outras abas do Fallou e entre de novo.'
          : 'Sua conexão com a sala foi recusada (endereço ocupado). Entre de novo.');
      } else if (err.type === 'peer-unavailable') {
        this.cb.onError('Sala não encontrada. Verifique o código e tente de novo.');
      } else if (err.type === 'network' || err.type === 'server-error') {
        tryReconnect();
      }
    });

    this.startSpeakingDetection();
  }

  // ---------- metadados ----------

  private makeMeta(seat: number, onStage: boolean): PeerMeta {
    return {
      peerId: this.selfId,
      uid: this.profile.uid,
      name: this.profile.name,
      avatar: this.profile.avatar,
      avatarUrl: this.profile.avatarUrl,
      color: this.profile.color,
      isHost: this.isHost && !this.officialRoom,
      seat,
      onStage,
      micOn: onStage,
      // Efeito de entrada equipado (item 9) — viaja no hello/roster p/ todos.
      entryEffect: loadAccessories().equipped['entry'],
      // Moldura de avatar vestida (loja, migração 015) — viaja junto.
      frame: loadAccessories().equipped['frame'],
      // Balão de chat vestido (loja, migração 015) — viaja junto.
      bubble: loadAccessories().equipped['bubble'],
      // Onda sonora vestida (loja) — viaja junto.
      wave: loadAccessories().equipped['wave'],
      // TAG escolhida para exibir (só o UID 1 escolhe) — viaja junto.
      displayTag: this.profile.displayTag ?? undefined,
    };
  }

  /** Quantos participantes estão no palco agora. */
  private stageCount(): number {
    let n = 0;
    for (const p of this.peers.values()) if (p.meta.onStage) n++;
    return n;
  }

  /** Assento para quem está chegando (palco: 0-7; plateia: 8+). */
  private assignSeat(onStage: boolean): number {
    if (onStage) return this.stageCount();
    let n = 0;
    for (const p of this.peers.values()) if (!p.meta.onStage) n++;
    return 8 + n;
  }

  /**
   * Reatribui os assentos mantendo a ordem atual (só o host faz isso):
   * palco 0-7 por ordem de chegada, plateia 8+ por ordem de chegada.
   * Chamado quando alguém entra, sai ou sobe no palco.
   * No modo manual (SDK), não renumera ninguém: o assento é decidido
   * pelo SDK (aprovação do host), não pelo motor.
   */
  private reseat(): void {
    if (this.manualSeats) return;
    const stage = [...this.peers.values()]
      .filter((p) => p.meta.onStage)
      .sort((a, b) => a.meta.seat - b.meta.seat);
    const audience = [...this.peers.values()]
      .filter((p) => !p.meta.onStage)
      .sort((a, b) => a.meta.seat - b.meta.seat);
    stage.forEach((p, i) => {
      p.meta.seat = i;
    });
    audience.forEach((p, i) => {
      p.meta.seat = 100 + i;
    });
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
      conn.send({ type: 'hello', meta: this.makeMeta(this.peers.get(this.selfId)?.meta.seat ?? 0, this.peers.get(this.selfId)?.meta.onStage ?? false) } satisfies WireMessage);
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
    // Uma nova chamada do mesmo peer substitui a anterior: quando um
    // ouvinte sobe no palco, ele reabre as chamadas com o stream — a
    // chamada antiga (respondida sem mídia) não pode ficar no lugar.
    const prev = this.calls.get(call.peer);
    if (prev && prev !== call) prev.close();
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

  private handleMessage(fromId: string, rawMsg: WireMessage): void {
    if (this.destroyed) return;
    if (!rawMsg || typeof rawMsg !== 'object' || typeof (rawMsg as { type?: unknown }).type !== 'string') return;
    const msg = rawMsg as WireMessage & Record<string, unknown>;
    switch (msg.type) {
      case 'hello': {
        const clean = sanitizePeerMeta(msg.meta, fromId);
        if (!clean) break;
        // UID amarrado ao peerId da conexão (fallou-<sala>-<uid>-<aleatório>);
        // o host usa o peerId determinístico da sala e o UID dele precisa
        // fechar com o dono conhecido da sala. Alegar outro UID na meta
        // não passa; UID já presente na sala (outro peer) também não —
        // é a trava contra se passar por quem já está aqui.
        if (fromId !== this.hostId && uidFromRoomPeerId(this.roomCode, fromId) !== clean.uid) break;
        if (fromId === this.hostId && this.hostUid && clean.uid !== this.hostUid) {
          this.cb.onError('A identidade do dono desta sala não confere. Saia e entre de novo.');
          this.conns.get(fromId)?.close();
          break;
        }
        const duplicate = [...this.peers.values()].some(
          (p) => p.meta.uid === clean.uid && p.meta.peerId !== fromId,
        );
        if (duplicate) break;
        // Palco não nasce de hello autodeclarado (item 4): quem entra
        // entra como ouvinte neste motor. Subida legítima chega pela
        // aprovação do dono/admin conhecido, pelo convite aceito ou
        // pelo assento conferido do SeatStore/banco na tela.
        const meta = {
          ...this.neutralizeRemoteMeta(clean, fromId),
          isHost: !this.officialRoom && fromId === this.hostId,
          onStage: false,
          micOn: false,
        };
        if (!this.officialRoom && fromId === this.hostId && !this.hostUid) this.hostUid = meta.uid;
        if (!this.peers.has(fromId)) {
          if (this.isHost && !this.officialRoom) {
            meta.seat = this.assignSeat(false);
            this.peers.set(fromId, { meta, stream: null, speaking: false, audioLevel: 0 });
            this.pushSystem(`${meta.name} entrou na sala`);
            this.broadcast({ type: 'peer-joined', meta });
            this.broadcastRoster();
          } else {
            meta.seat = this.assignSeat(false);
            this.peers.set(fromId, { meta, stream: null, speaking: false, audioLevel: 0 });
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
        // Roster do peer previsível não é autoridade na oficial.
        if (this.officialRoom) break;
        if (fromId !== this.hostId) break;
        if (!Array.isArray(msg.peers)) break;
        // Roster de host com UID diferente do dono conhecido não vale.
        if (this.hostUid) {
          const hostRaw = msg.peers.find(
            (r) => (r as { peerId?: unknown })?.peerId === this.hostId,
          ) as { uid?: unknown } | undefined;
          if (hostRaw && hostRaw.uid !== this.hostUid) break;
        }
        for (const rawMeta of msg.peers.slice(0, 100)) {
          const peerId = (rawMeta as { peerId?: unknown })?.peerId;
          if (typeof peerId !== 'string') continue;
          const clean = sanitizePeerMeta(rawMeta, peerId);
          if (!clean) continue;
          if (peerId !== this.hostId && uidFromRoomPeerId(this.roomCode, peerId) !== clean.uid) continue;
          const meta = this.neutralizeRemoteMeta(clean, peerId);
          meta.isHost = peerId === this.hostId;
          if (meta.peerId === this.selfId) {
            // Roster não senta nem desce o usuário local: minha subida
            // nasce da minha ação local aprovada (SeatStore/convite/
            // aprovação conferida) e minha descida, da minha ação ou
            // de ordem de moderação conferida — nunca da lista do host.
            continue;
          }
          const dupUid = [...this.peers.values()].some(
            (p) => p.meta.uid === meta.uid && p.meta.peerId !== meta.peerId,
          );
          if (dupUid) continue;
          // Palco no roster é concessão do host, conferida contra o
          // estado local: cadeira no tamanho da sala, livre e
          // destrancada; cadeira do dono só para o peer do host.
          // Fora disso, a pessoa aparece na plateia neste motor
          // (assento legítimo do SeatStore/banco continua valendo
          // na tela por cima disto).
          if (meta.onStage && !this.stageGrantOk(meta.seat, peerId)) {
            meta.onStage = false;
            meta.micOn = false;
            meta.seat = 100 + this.peers.size;
          }
          if (!meta.onStage) meta.micOn = false;
          const existing = this.peers.get(meta.peerId);
          if (existing) {
            // Atualiza os dados conferidos. Exceção: quem declara
            // UID 1 não é rebaixado/silenciado por roster do host —
            // palco/assento/mic dele só mudam pelas mensagens dele
            // (e palco novo ele também não ganha por roster: a
            // entrada dele já nasceu na plateia neste motor).
            if (isAppOwner(existing.meta.uid)) {
              const { seat: _s, onStage: _o, micOn: _m, ...rest } = meta;
              existing.meta = { ...existing.meta, ...rest };
            } else {
              existing.meta = { ...existing.meta, ...meta };
            }
          } else {
            this.peers.set(meta.peerId, { meta, stream: null, speaking: false, audioLevel: 0 });
            this.connectTo(meta.peerId);
            this.callPeer(meta.peerId);
          }
        }
        this.emit();
        break;
      }
      case 'peer-joined': {
        if (this.officialRoom) break;
        if (fromId !== this.hostId) break;
        const peerId = (msg.meta as { peerId?: unknown })?.peerId;
        if (typeof peerId !== 'string' || peerId === this.selfId) break;
        const clean = sanitizePeerMeta(msg.meta, peerId);
        if (!clean) break;
        if (peerId !== this.hostId && uidFromRoomPeerId(this.roomCode, peerId) !== clean.uid) break;
        // Quem acabou de entrar entra como ouvinte neste motor,
        // mesmo que o meta relayado declare palco.
        const meta = {
          ...this.neutralizeRemoteMeta(clean, peerId),
          isHost: peerId === this.hostId,
          onStage: false,
          micOn: false,
          seat: this.assignSeat(false),
        };
        if (!this.peers.has(peerId)) {
          this.peers.set(peerId, { meta, stream: null, speaking: false, audioLevel: 0 });
          this.pushSystem(`${meta.name} entrou na sala`);
          this.connectTo(peerId);
          this.callPeer(peerId);
          this.emit();
        }
        break;
      }
      case 'peer-left': {
        // Só o próprio peer anuncia a própria saída. Sem isto, qualquer um
        // forjaria um 'peer-left' do UID 1 e ele sumiria da tela dos outros.
        if (fromId === msg.peerId) this.removePeer(msg.peerId);
        break;
      }
      case 'peer-state': {
        // Estado (mic/palco) só vale dito pelo próprio dono — terceiro
        // forjando peer-state silenciaria/removeria o UID 1 na tela alheia.
        if (fromId !== msg.peerId) break;
        const p = this.peers.get(msg.peerId);
        if (p) {
          // Autodeclaração não sobe ninguém (item 4): peer-state só
          // mantém quem já está no palco neste motor (concessão
          // conferida antes) ou desce. Subida legítima direta é
          // conferida no aparelho de quem sobe e chega aos outros
          // pelo assento do SeatStore/banco, convite aceito ou
          // aprovação do dono/admin conhecido — não por esta
          // mensagem. Mic só aparece ligado com palco concedido.
          if (msg.onStage === false) {
            p.meta.onStage = false;
            p.meta.micOn = false;
          } else if (p.meta.onStage) {
            p.meta.micOn = msg.micOn === true;
          }
          this.emit();
        }
        break;
      }
      case 'chat': {
        if (!this.wireRateOk(fromId, 'chat', 20, 10_000)) break;
        const clean = sanitizeChatMessage(msg.msg, this.peers.get(fromId)?.meta);
        if (!clean) break;
        this.chat.push(clean);
        if (this.chat.length > 200) this.chat = this.chat.slice(-200);
        this.emit();
        break;
      }
      case 'look': {
        // Visual equipado de alguém mudou no meio da sessão: atualiza o
        // participante na hora, sem reentrar na sala.
        if (msg.peerId === this.selfId || fromId !== msg.peerId) break;
        const p = this.peers.get(msg.peerId);
        if (p) {
          const staffClaim = this.isUnprovenStaffClaim(fromId, p.meta.uid);
          const look = sanitizeLook(msg, staffClaim ? '99999999' : p.meta.uid);
          // Moldura restrita de autodeclaração não aparece (item 37).
          p.meta.frame = sanitizeRemoteFrameForUid(
            staffClaim ? '99999999' : p.meta.uid,
            look.frame,
          );
          p.meta.bubble = look.bubble;
          p.meta.displayTag = staffClaim ? undefined : look.displayTag;
          p.meta.wave = look.wave;
          p.meta.entryEffect = look.entryEffect;
          this.emit();
        }
        break;
      }
      case 'gift': {
        const targetId = (msg.event as { toPeerId?: unknown })?.toPeerId;
        const clean = sanitizeGiftEvent(
          msg.event,
          fromId,
          this.peers.get(fromId)?.meta,
          typeof targetId === 'string' ? this.peers.get(targetId)?.meta : undefined,
        );
        if (!clean) break;
        // Combo rápido não some (lote 3): dentro do orçamento visual
        // mostra um a um; o excedente pago é agregado num evento
        // somado (contabilizado já, exibido junto); replay e abuso
        // absurdo caem no GiftWireGuard.
        const decision = this.giftGuard.accept(clean.id, fromId, Date.now(), clean.serverEventId);
        if (decision.action === 'duplicate' || decision.action === 'drop') break;
        // Lote 6 (065, V19): cena/PK/rank só com evento que o servidor
        // confirma (gift_event_verify). No servidor de hoje (RPC
        // ausente) é 'legacy' e o fluxo atual continua; no servidor
        // novo, presente forjado no fio — ou de cliente antigo sem
        // prova — não toca cena nem pontua.
        const senderUid = this.peers.get(fromId)?.meta.uid ?? '';
        const targetUid =
          typeof targetId === 'string'
            ? (this.peers.get(targetId)?.meta.uid ?? '')
            : '';
        void verifyGiftEventOnServer(clean.serverEventId, {
          fromUid: senderUid,
          toUid: targetUid,
          giftId: clean.giftId,
          amount: clean.price * (clean.qty ?? 1),
          // Prova de outra sala não toca cena/PK aqui; sala
          // privada devolve room_code null e continua valendo.
          roomCode: this.roomCode,
        }).then((verdict) => {
          if (verdict === 'unproven') return;
          if (decision.action === 'aggregate') {
            this.applyGift(clean, false);
            this.giftAggregator.add(clean);
            if (this.giftFlushTimer === null) {
              this.giftFlushTimer = window.setTimeout(() => {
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
        if (!this.wireRateOk(fromId, 'reaction', 30, 10_000)) break;
        const clean = sanitizeReaction(msg, fromId, this.peers.get(fromId)?.meta);
        if (clean) this.cb.onReaction?.(clean);
        break;
      }
      case 'custom': {
        // Estado idempotente (PK/Ludo/Cinema) retransmite e atualiza
        // com o combo: orçamento maior, senão o placar/estado sumia
        // no limite. O resto continua no teto anti-spam comum.
        const kind = (msg.data as { kind?: unknown })?.kind;
        const stateKind = kind === 'pk-state' || kind === 'ludo-state' || kind === 'ludo-lobby-state' || kind === 'cinema-state';
        if (!this.wireRateOk(fromId, stateKind ? 'custom-state' : 'custom', stateKind ? 120 : 30, 10_000)) break;
        const senderMeta = this.peers.get(fromId)?.meta;
        if (!senderMeta) break;
        // Staff autodeclarado sem papel conhecido não autoriza
        // estado de sala: o UID que vale aqui é o efetivo.
        const wireUid = this.effectiveWireUid(fromId);
        const cleanCustom = sanitizeCustomMessage(msg.data, wireUid, senderMeta.name, this.authority());
        if (cleanCustom) {
          this.trackRoomState(cleanCustom, fromId);
          this.cb.onCustom?.(cleanCustom, wireUid);
        }
        break;
      }
      case 'mute': {
        // Dono, admin nomeado ou UID 1 muta — antes admin era ignorado
        // aqui e a ordem dele não valia nada no PeerJS. Alvo protegido:
        // UID 1 nunca; dono da sala só pelo UID 1.
        if (!this.senderCanModerate(fromId)) break;
        if (!this.senderCanModerateTarget(fromId, this.profile.uid)) break;
        if (msg.targetId === this.selfId && !isAppOwner(this.profile.uid)) {
          this.setForceMuted(true);
          this.setMic(false, true);
        }
        break;
      }
      case 'kick': {
        if (!this.senderCanModerate(fromId)) break;
        if (!this.senderCanModerateTarget(fromId, this.profile.uid)) break;
        if (msg.targetId === this.selfId && !isAppOwner(this.profile.uid)) {
          this.cb.onKicked();
        }
        break;
      }
      case 'stage-remove': {
        if (!this.senderCanModerate(fromId)) break;
        if (!this.senderCanModerateTarget(fromId, this.profile.uid)) break;
        if (msg.peerId === this.selfId && !isAppOwner(this.profile.uid)) {
          this.leaveStage();
          this.cb.onRemovedFromStage?.();
        }
        break;
      }
      case 'seat': {
        if (!Number.isInteger(msg.seat) || msg.seat < -2 || msg.seat > 100) break;
        const p = this.peers.get(msg.peerId);
        if (!p) break;
        const fromSelf = fromId === msg.peerId;
        if (msg.seat === -2) {
          // Cadeira limpa: só a própria pessoa ou moderador com
          // autoridade conhecida sobre o alvo. UID 1 e dono da sala
          // nunca são limpos por terceiro.
          if (!fromSelf && !this.senderCanModerateTarget(fromId, p.meta.uid)) break;
          if (isAppOwner(p.meta.uid) && !fromSelf) break;
          p.meta.onStage = false;
          p.meta.micOn = false;
          if (msg.peerId === this.selfId && !fromSelf && !isAppOwner(this.profile.uid)) {
            this.leaveStage();
            this.cb.onRemovedFromStage?.();
          }
          this.emit();
          break;
        }
        if (msg.seat === -1) {
          // Negação só vale de dono/admin conhecido e com pedido meu
          // correspondente aguardando. O UID 1 local nunca é negado.
          if (msg.peerId !== this.selfId || isAppOwner(this.profile.uid)) break;
          if (!this.mySeatRequestPending || !this.senderCanModerate(fromId)) break;
          this.mySeatRequestPending = false;
          p.meta.onStage = false;
          p.meta.micOn = false;
          this.emit();
          this.cb.onStageDenied();
          break;
        }
        if (msg.seat >= 15) {
          // Descida anunciada pela própria pessoa ou por moderador
          // conhecido sobre o alvo. Terceiro não joga UID 1 nem o
          // dono para a plateia.
          if (!fromSelf && !this.senderCanModerateTarget(fromId, p.meta.uid)) break;
          if (!fromSelf && isAppOwner(p.meta.uid)) break;
          p.meta.seat = msg.seat;
          p.meta.onStage = false;
          p.meta.micOn = false;
          this.emit();
          break;
        }
        // Cadeira de palco (0-14): autodeclaração não senta ninguém
        // (item 4). Exceções conferidas: quem já está sentado nesta
        // cadeira neste motor (continuação) e o peer do host na
        // cadeira do dono (0) livre. O resto só com aprovação de
        // dono/admin com autoridade conhecida, cadeira livre,
        // destrancada e dentro do tamanho da sala; para mim, ainda
        // exige pedido meu correspondente aguardando aprovação.
        if (fromSelf) {
          const hostOwnChair =
            fromId === this.hostId &&
            msg.seat === 0 &&
            this.stageSeatFree(0, fromId) &&
            this.knownSeatCount > 0;
          if (!hostOwnChair && !(p.meta.onStage && p.meta.seat === msg.seat)) break;
          p.meta.seat = msg.seat;
          p.meta.onStage = true;
          this.emit();
          break;
        }
        if (!this.senderCanModerate(fromId)) break;
        if (isAppOwner(p.meta.uid)) break;
        const hostUid = this.authority().hostUid;
        if (hostUid && p.meta.uid === hostUid) break;
        if (!this.stageGrantOk(msg.seat, msg.peerId)) break;
        if (msg.peerId === this.selfId) {
          if (!this.mySeatRequestPending) break;
          this.mySeatRequestPending = false;
        }
        p.meta.seat = msg.seat;
        p.meta.onStage = true;
        if (msg.peerId === this.selfId) this.cb.onSeatGranted?.(msg.seat);
        this.emit();
        break;
      }
      case 'seat-invite': {
        if (!this.senderCanModerate(fromId)) break;
        // Cadeira do dono só o peer do dono oferece (UID 1
        // autodeclarado fora dele não oferece nada).
        if (msg.seat === 0 && fromId !== this.hostId
          && !(this.officialRoom && isOfficialOwnerUid(this.profile.uid))) break;
        if (this.officialRoom && msg.seat === 0 && !isOfficialOwnerUid(this.profile.uid)) break;
        if (msg.seat !== null && (!Number.isInteger(msg.seat) || msg.seat < 0 || msg.seat >= this.knownSeatCount)) break;
        // O host me convidou para uma cadeira — eu decido se subo ou não.
        if (msg.peerId === this.selfId) {
          this.cb.onSeatInvite?.({ kind: 'invite', peerId: fromId, seat: msg.seat, fromName: this.peers.get(fromId)?.meta.name ?? 'Host' });
        }
        break;
      }
      case 'seat-invite-reply': {
        // Quem convidou recebe a resposta — dono, admin nomeado ou
        // UID 1 (caça-bugs B12: a resposta é broadcast e só moderador
        // processa; antes o UID 1 convidando nunca recebia, porque
        // ele não é host nem entra na lista de admins). Só vale dita
        // pelo próprio convidado; o SeatStore confere se o convite
        // era meu antes de mexer em qualquer estado.
        if (!this.iCanModerate || fromId !== msg.peerId) break;
        this.cb.onSeatInvite?.({ kind: 'invite-reply', peerId: msg.peerId, accepted: msg.accepted });
        break;
      }
      case 'seat-invite-cancel': {
        if (!this.senderCanModerate(fromId)) break;
        if (msg.peerId === this.selfId) {
          this.cb.onSeatInvite?.({ kind: 'invite-cancel', peerId: fromId });
        }
        break;
      }
      case 'stage-request': {
        // Dono/admin recebe o pedido (lista do SDK); pedido só pelo
        // próprio peer. Sem modo manual, só o host concede sozinho.
        if (fromId !== msg.peerId) break;
        if (this.manualSeats ? !this.iCanModerate : !this.isHost) break;
        const p = this.peers.get(msg.peerId);
        if (!p || p.meta.onStage) break;
        if (this.manualSeats) {
          // o pedido vai para a lista do host (SDK aprova/recusa)
          this.cb.onStageRequest?.(msg.peerId);
          break;
        }
        // Sem modo manual, o host local concede sozinho só com
        // cadeira livre e destrancada dentro do tamanho da sala
        // (nunca a do dono) e fora do modo só-convidados para quem
        // não tem autoridade conhecida.
        let freeSeat: number | null = null;
        if (!this.knownInviteOnly || this.hasKnownRoomAuthority(fromId)) {
          for (let s = 1; s < this.knownSeatCount; s++) {
            if (this.stageGrantOk(s, msg.peerId)) {
              freeSeat = s;
              break;
            }
          }
        }
        if (freeSeat === null) {
          this.sendTo(msg.peerId, { type: 'seat', peerId: msg.peerId, seat: -1 });
          break;
        }
        p.meta.seat = freeSeat;
        p.meta.onStage = true;
        this.sendTo(msg.peerId, { type: 'seat', peerId: msg.peerId, seat: freeSeat });
        this.broadcastRoster();
        this.emit();
        break;
      }
    }
  }

  private broadcastRoster(): void {
    if (this.officialRoom) return;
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
    if (this.isHost && !this.officialRoom) {
      this.reseat();
      this.broadcastRoster();
    }
    this.emit();
  }

  private handlePeerGone(peerId: string): void {
    if (peerId === this.hostId && !this.isHost && !this.officialRoom) {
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
      uid: this.profile.uid,
      // Nível de quem fala (exibido no chat da sala).
      level: levelFromXp(this.profile.xp ?? 0).level,
      // Balão de chat vestido (loja, migração 015) — viaja no wire.
      bubble: loadAccessories().equipped['bubble'],
    };
    this.chat.push(msg);
    this.broadcast({ type: 'chat', msg });
    this.emit();
  }

  /** Mensagem de voz (item 7): o áudio já subiu p/ o Cloudinary — aqui só o link trafega. */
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
    this.broadcast({ type: 'chat', msg });
    this.emit();
  }

  sendGift(event: GiftEvent): void {
    this.giftGuard.noteOwn(event.id);
    this.applyGift(event);
    this.broadcast({ type: 'gift', event });
    this.cb.onGift(event);
  }

  /** Reação com emoji: voa na tela de todo mundo na sala (inclusive na minha). */
  sendReaction(emoji: string, animId?: string): void {
    const event = { emoji, fromName: this.profile.name, fromPeerId: this.selfId, animId };
    this.broadcast({ type: 'reaction', ...event });
    this.cb.onReaction?.(event);
  }

  sendCustom(data: RoomCustomMessage): void {
    this.trackRoomState(data);
    this.broadcast({ type: 'custom', data });
    this.cb.onCustom?.(data, this.profile.uid);
  }

  /**
   * Visual equipado ao vivo: lê moldura + balão na hora e transmite para
   * todo mundo na sala (mensagem 'look'). Quem recebe atualiza o avatar
   * (moldura) e o balão das mensagens sem reentrar. A TAG escolhida viaja
   * junto no 'look' (só o UID 1 escolhe).
   */
  broadcastLook(): void {
    const self = this.peers.get(this.selfId);
    if (self) {
      const equipped = loadAccessories().equipped;
      self.meta.frame = equipped['frame'];
      self.meta.bubble = equipped['bubble'];
      self.meta.wave = equipped['wave'];
      self.meta.displayTag = this.profile.displayTag ?? undefined;
      self.meta.entryEffect = equipped['entry'];
    }
    const equipped = loadAccessories().equipped;
    this.broadcast({ type: 'look', peerId: this.selfId, frame: equipped['frame'], bubble: equipped['bubble'], wave: equipped['wave'], displayTag: this.profile.displayTag ?? undefined, entryEffect: equipped['entry'] });
    this.emit();
  }

  private applyGift(event: GiftEvent, emit = true): void {
    this.giftFeed.push(event);
    if (this.giftFeed.length > 50) this.giftFeed = this.giftFeed.slice(-50);
    const key = event.toPeerId;
    const cur = this.giftTotals.get(key) ?? {
      name: event.toName,
      avatar: this.peers.get(key)?.meta.avatar ?? event.toName.charAt(0).toUpperCase(),
      avatarUrl: this.peers.get(key)?.meta.avatarUrl,
      color: this.peers.get(key)?.meta.color ?? '#8b5cf6',
      total: 0,
      count: 0,
    };
    cur.total += event.price * (event.qty ?? 1);
    cur.count += event.qty ?? 1;
    this.giftTotals.set(key, cur);
    if (emit) this.emit();
  }

  /**
   * Sobe no palco ("subir na cadeira") pela primeira vez: é AQUI que o
   * app pede microfone — nunca na entrada da sala.
   * Otimista: o usuário aparece no palco na hora; se a permissão for
   * negada ou o aparelho não tiver mídia, volta para a plateia e o
   * retorno é false (a tela mostra o aviso).
   */
  async goOnStage(): Promise<boolean> {
    const self = this.peers.get(this.selfId);
    if (!self || self.meta.onStage) return true;
    self.meta.onStage = true;
    self.meta.micOn = !this.forceMuted && !this.startMuted;
    // Efeito de entrada pode ter sido equipado depois de entrar na sala.
    self.meta.entryEffect = loadAccessories().equipped['entry'];
    // Moldura também pode ter sido trocada depois de entrar na sala.
    self.meta.frame = loadAccessories().equipped['frame'];
    self.meta.bubble = loadAccessories().equipped['bubble'];
    this.emit();
    if (!(await this.acquireStageMedia())) {
      self.meta.onStage = false;
      self.meta.micOn = false;
      this.emit();
      return false;
    }
    self.stream = this.localStream;
    const track = this.localStream?.getAudioTracks()[0];
    if (track) track.enabled = !this.forceMuted && !this.startMuted;
    this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: !this.forceMuted && !this.startMuted, onStage: true });
    if (this.isHost && !this.officialRoom) {
      this.reseat();
      this.broadcastRoster();
    } else {
      this.mySeatRequestPending = true;
      this.sendTo(this.hostId, { type: 'stage-request', peerId: this.selfId });
    }
    // Reabre as chamadas de mídia com o stream: as antigas foram
    // respondidas sem mídia quando o usuário era só ouvinte.
    for (const call of this.calls.values()) call.close();
    this.calls.clear();
    await new Promise((r) => window.setTimeout(r, 150));
    if (this.destroyed) return true;
    for (const peerId of [...this.conns.keys()]) this.callPeer(peerId);
    this.emit();
    return true;
  }

  /** Devolve se o estado pedido vale de verdade (track presente e
   * sem mute forçado): a tela reverte o ícone quando é false. */
  setMic(on: boolean, fromHost = false): boolean {
    const wanted = on;
    if (on && this.forceMuted) on = false;
    const track = this.localStream?.getAudioTracks()[0];
    if (on && (!track || track.readyState !== 'live')) on = false;
    if (track) track.enabled = on;
    const self = this.peers.get(this.selfId);
    if (!self) return false;
    self.meta.micOn = on;
    this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: on });
    if (fromHost) this.pushSystem('O host te mutou');
    this.emit();
    return on === wanted;
  }

  hostMute(targetId: string): void {
    if (!this.canModerateUid(this.peers.get(targetId)?.meta.uid)) return;
    this.sendTo(targetId, { type: 'mute', targetId });
  }

  hostKick(targetId: string): void {
    if (targetId === this.selfId) return;
    if (!this.canModerateUid(this.peers.get(targetId)?.meta.uid)) return;
    this.sendTo(targetId, { type: 'kick', targetId });
    window.setTimeout(() => this.removePeer(targetId), 400);
  }

  // ---------- assentos manuais (SDK, estilo ZEGOCLOUD) ----------

  /** (modo manual) O host aprova o pedido: o pedido sobe no palco. */
  approveStageRequest(peerId: string): void {
    if (!this.iCanModerate) return;
    const p = this.peers.get(peerId);
    if (!p || p.meta.onStage) return;
    if (this.officialRoom && isOfficialOwnerUid(p.meta.uid)
      && p.meta.uid !== this.profile.uid && !isAppOwner(this.profile.uid)) return;
    if (this.stageCount() >= 15) {
      this.denyStageRequest(peerId);
      return;
    }
    p.meta.onStage = true;
    this.reseat();
    this.broadcastRoster();
  }

  /** (modo manual) O host recusa o pedido: o pedido volta a ser ouvinte. */
  denyStageRequest(peerId: string): void {
    if (!this.iCanModerate) return;
    if (isAppOwner(this.peers.get(peerId)?.meta.uid)) return; // UID 1 nunca é negado
    if (this.officialRoom && isOfficialOwnerUid(this.peers.get(peerId)?.meta.uid)
      && !isAppOwner(this.profile.uid)) return;
    this.sendTo(peerId, { type: 'seat', peerId, seat: -1 });
  }

  /** (modo manual) O host convida alguém da plateia para uma cadeira. */
  sendSeatInvite(peerId: string, seat: number | null, fromName: string): void {
    if (!this.iCanModerate) return;
    // Cadeira do dono só o dono/UID 1 oferece.
    if (seat === 0 && !this.isHost && !isAppOwner(this.profile.uid) && !(this.officialRoom && isOfficialOwnerUid(this.profile.uid))) seat = null;
    if (this.officialRoom && seat === 0
      && !isOfficialOwnerUid(this.peers.get(peerId)?.meta.uid)) return;
    this.sendTo(peerId, { type: 'seat-invite', peerId, seat, fromName });
  }

  /** (modo manual) O convidado responde ao convite do host. */
  sendSeatInviteReply(peerId: string, accepted: boolean): void {
    // Para dono e admins (quem convidou pode ser admin): só moderador
    // processa a resposta; comum ignora no recebimento.
    void peerId;
    this.broadcast({ type: 'seat-invite-reply', peerId: this.selfId, accepted });
  }

  /** (modo manual) O host cancela um convite para a cadeira. */
  cancelSeatInvite(peerId: string): void {
    if (!this.iCanModerate) return;
    this.sendTo(peerId, { type: 'seat-invite-cancel', peerId });
  }

  /**
   * (modo manual) O host dá um assento numerado a alguém: avisa o dono do
   * assento com a mensagem 'seat' e atualiza o roster para todo mundo.
   */
  assignSeatTo(peerId: string, seat: number): void {
    if (!this.iCanModerate) return;
    if (seat === 0 && !this.isHost && !isAppOwner(this.profile.uid) && !(this.officialRoom && isOfficialOwnerUid(this.profile.uid))) return;
    const p = this.peers.get(peerId);
    if (!p) return;
    if (this.officialRoom && seat === 0 && !isOfficialOwnerUid(p.meta.uid)) return;
    if (this.officialRoom && isOfficialOwnerUid(p.meta.uid)
      && p.meta.uid !== this.profile.uid && !isAppOwner(this.profile.uid)) return;
    // Dar cadeira de palco ao UID 1 pode; jogá-lo para a plateia, nunca.
    if (isAppOwner(p.meta.uid) && (seat < 0 || seat >= 15)) return;
    p.meta.seat = seat;
    p.meta.onStage = true;
    this.sendTo(peerId, { type: 'seat', peerId, seat });
    this.broadcastRoster();
  }

  /**
   * Pede só o microfone (só quando o usuário decide subir no palco).
   * Sala só de voz: nunca pede câmera. false = permissão negada
   * ou aparelho sem microfone.
   */
  async acquireStageMedia(): Promise<boolean> {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Entra no palco depois de aprovado: liga mic, avisa todo mundo
   * e reabre as chamadas de mídia com o stream. Não pede permissão — a
   * mídia já foi adquirida por acquireStageMedia().
   */
  enterStage(): void {
    const self = this.peers.get(this.selfId);
    if (!self || self.meta.onStage) return;
    this.mySeatRequestPending = false;
    self.meta.onStage = true;
    self.meta.micOn = !this.forceMuted && !this.startMuted;
    self.meta.entryEffect = loadAccessories().equipped['entry'];
    self.meta.frame = loadAccessories().equipped['frame'];
    self.meta.bubble = loadAccessories().equipped['bubble'];
    self.stream = this.localStream;
    const audioTrack = this.localStream?.getAudioTracks()[0];
    if (audioTrack) audioTrack.enabled = !this.forceMuted && !this.startMuted;
    this.emit();
    this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: !this.forceMuted && !this.startMuted, onStage: true });
    // Reabre as chamadas de mídia com o stream: as antigas foram
    // respondidas sem mídia quando o usuário era só ouvinte.
    for (const call of this.calls.values()) call.close();
    this.calls.clear();
    void (async () => {
      await new Promise((r) => window.setTimeout(r, 150));
      if (this.destroyed) return;
      for (const peerId of [...this.conns.keys()]) this.callPeer(peerId);
      this.emit();
    })();
  }

  /** Desce do palco para a plateia: desliga mic e libera a mídia. */
  leaveStage(): void {
    this.mySeatRequestPending = false;
    const self = this.peers.get(this.selfId);
    if (!self || !self.meta.onStage) return;
    self.meta.onStage = false;
    self.meta.micOn = false;
    // Assento de plateia (8+ por ordem): o palco fica com o número livre.
    const audienceCount = [...this.peers.values()].filter(
      (p) => !p.meta.onStage && p.meta.peerId !== this.selfId,
    ).length;
    self.meta.seat = 100 + audienceCount;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    self.stream = null;
    this.emit();
    this.broadcast({ type: 'peer-state', peerId: this.selfId, micOn: false, onStage: false });
    this.broadcast({ type: 'seat', peerId: this.selfId, seat: self.meta.seat });
    if (this.isHost && !this.officialRoom) {
      this.reseat();
      this.broadcastRoster();
    }
  }

  /** O host tira alguém do palco (volta para a plateia; não expulsa da sala). */
  removeFromStage(peerId: string): void {
    if (!this.iCanModerate || peerId === this.selfId) return;
    if (!this.canModerateUid(this.peers.get(peerId)?.meta.uid)) return;
    const p = this.peers.get(peerId);
    if (!p) return;
    p.meta.onStage = false;
    p.meta.micOn = false;
    this.sendTo(peerId, { type: 'stage-remove', peerId });
    // Cadeira limpa para todo mundo, não só para o alvo.
    this.broadcast({ type: 'seat', peerId, seat: -2 });
    if (this.isHost) this.broadcastRoster();
    this.emit();
  }

  /** Avisa todo mundo que a cadeira de alguém limpou (desceu/expulso). */
  broadcastSeatCleared(peerId: string): void {
    const p = this.peers.get(peerId);
    if (p && peerId !== this.selfId && !this.canModerateUid(p.meta.uid)) return;
    if (p) {
      p.meta.onStage = false;
      p.meta.micOn = false;
    }
    this.broadcast({ type: 'seat', peerId, seat: -2 });
    this.emit();
  }

  /**
   * (modo manual) Envia meu pedido de palco para o host — sem subir ainda.
   * O host aprova/recusa pela lista do SDK.
   */
  requestStage(): void {
    this.mySeatRequestPending = true;
    // Dono e admins recebem o pedido; comum ignora no recebimento.
    this.broadcast({ type: 'stage-request', peerId: this.selfId });
  }

  /** (modo manual) Define meu assento (decidido pelo SDK). */
  setSelfSeat(seat: number): void {
    const self = this.peers.get(this.selfId);
    if (self) {
      self.meta.seat = seat;
      this.emit();
    }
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
        let level = 0;
        if (stream && state.meta.micOn) {
          if (!this.analysers.has(id)) this.attachAnalyser(id, stream);
          const analyser = this.analysers.get(id);
          if (analyser) {
            analyser.getByteTimeDomainData(this.analyserData);
            let sum = 0;
            for (let i = 0; i < this.analyserData.length; i++) {
              sum += Math.abs(this.analyserData[i] - 128);
            }
            const avg = sum / this.analyserData.length;
            speaking = avg > 4;
            // Nível 0–1 para a onda seguir a voz (em degraus de 0.25 para
            // não redesenhar a tela a cada 150 ms sem necessidade).
            level = speaking ? Math.min(1, avg / 24) : 0;
          }
        }
        const bucket = Math.round(level * 4) / 4;
        if (state.speaking !== speaking || state.audioLevel !== bucket) {
          state.speaking = speaking;
          state.audioLevel = bucket;
          changed = true;
        }
      };
      for (const [id, p] of this.peers) check(id, p.stream);
      if (changed) this.emit();
    }, 150);
  }

  // ---------- snapshot / saída ----------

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
    this.emit();
  }

  private emit(): void {
    const peers = [...this.peers.values()].sort((a, b) => a.meta.seat - b.meta.seat);
    const leaderboard = [...this.giftTotals.values()].sort((a, b) => b.total - a.total);
    this.cb.onSnapshot({
      selfId: this.selfId,
      hostId: this.hostId,
      onStage: this.peers.get(this.selfId)?.meta.onStage ?? false,
      peers,
      chat: [...this.chat],
      gifts: [...this.giftFeed],
      leaderboard,
    });
  }

  leave(): void {
    this.destroyed = true;
    if (this.giftFlushTimer !== null) window.clearTimeout(this.giftFlushTimer);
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
