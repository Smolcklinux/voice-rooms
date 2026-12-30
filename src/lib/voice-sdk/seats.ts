import { getSupabase, uniqueChannelTopic } from '../supabase';
import { callServerRpc, isRpcKnownPresent, isUuid } from '../serverRpc';
import { canInviteTargetToSeat, canInviteToSeat, canModerateRoom, canModerateTarget, inviteAuthorityOk, isOfficialOwnerUid, resolveSeatChoice, type RoomAuthority } from '../roomModeration';
import { isAppOwner } from '../staff';
import { captureVoiceError } from '../errorMonitoring/monitor';
import type { Profile } from '../types';
import type { SeatInvite, SeatSignal } from './types';
import { planSeatPollMerge } from './seatPollDecision';

/**
 * Assentos — regra de negócio do Fallou (não do motor de voz).
 *
 * Estilo ZEGOCLOUD: a plateia pede para subir, o host aprova ou recusa a
 * partir de uma lista. O assento vive no Supabase quando a sala está no
 * banco (`room_members.seat` + `seat_requests`, migração 009) e em memória
 * + sinais do motor quando a sala é só local. Se o Supabase falhar (ou a
 * migração 009 ainda não tiver sido aplicada), o SeatStore cai para o modo
 * local sozinho e a sala continua funcionando.
 *
 * Escrita no banco é pelas RPCs da 063 (room_seat_take/leave,
 * seat_request_create/respond, seat_invite_create/respond,
 * room_stage_remove): pós-064 a escrita direta em
 * room_members/seat_requests/seat_invites está revogada. Fallback
 * para a escrita direta de hoje SÓ quando a função não existe
 * (pré-063) ou a sessão ainda não está vinculada (transição);
 * recusa de regra do servidor novo não cai para escrita direta —
 * o estado local/sinal continua (ninguém cai da cadeira nem fica
 * "aguardando servidor": a cadeira vale na hora neste aparelho e o
 * espelho tenta em segundo plano).
 *
 * O motor (LiveKit ou PeerJS) só carrega áudio/vídeo; quem decide o assento
 * é este módulo. A tela lê os pedidos do snapshot do SDK.
 */

export interface SeatRequest {
  /** Id da linha em seat_requests (seat_request_respond, 063). */
  id?: string;
  uid: string;
  name: string;
  avatarUrl?: string;
  color: string;
  seat: number | null;
  at: number;
}

export interface SeatStoreOptions {
  roomCode: string;
  roomDbId?: string;
  profile: Profile;
  isHost: boolean;
  onChange: () => void;
  /** Meu pedido foi aprovado — hora de subir no palco com o assento dado. */
  onGranted: (seat: number) => void;
  /** Meu pedido foi recusado pelo host. */
  onDenied: () => void;
  /** Alguém recusou meu convite para a cadeira (só o host recebe). */
  onInviteDeclined?: (uid: string, name: string) => void;
  /** Envia um sinal de assento pelo motor (salas só locais). */
  sendSignal: (msg: SeatSignal) => void;
  /** Assentos 0-14 ocupados agora (para escolher o primeiro livre). */
  occupiedSeats: () => number[];
  /** Assentos 0-14 trancados pelo host. */
  lockedSeats: () => number[];
  /** Dono/admin da sala (ou UID 1) pode convidar — não só o dono. */
  canInvite?: () => boolean;
  /** UID do dono da sala (cadeira 0 e proteção do dono). */
  hostUid?: string;
  /** Admins nomeados conhecidos agora (conferência do convite). */
  roomAdminUids?: () => string[];
  /** A lista de admins já chegou nesta sessão? */
  adminsKnown?: () => boolean;
  /** Nº de cadeiras da sala agora (4/8/12/15). */
  seatCount?: () => number;
  /** Eu posso moderar (dono/admin/UID 1)? Aprovar/recusar/convite. */
  canModerate?: () => boolean;
  /** Sala oficial: cadeira 0 e convite dela só UID 1–3. */
  official?: boolean;
  /** Revogados conhecidos (panel_revoked_at): sem poder oficial. */
  revokedUids?: () => string[];
  /** Trancas persistidas no servidor (room_seat_locks, 063) chegaram:
   * o SDK funde com as trancas do fio/local. */
  onServerLocks?: (seats: number[]) => void;
  /** Tranca persistida foi removida no servidor (destrancou). */
  onServerUnlock?: (seat: number) => void;
}

interface SeatRequestRow {
  id?: string;
  uid: number;
  display_name: string;
  requested_seat: number | null;
  created_at: string;
}

interface SeatInviteRow {
  id: string;
  uid: number;
  display_name: string;
  seat: number | null;
  invited_by_uid: number;
  invited_by_name: string;
  created_at: string;
}

interface MemberRow {
  uid: number;
  seat: number | null;
}

/**
 * Índices de cadeira da sala: 0 = dono, 1..14 = demais. Sala de até
 * 15 cadeiras NO TOTAL (opções 4/8/12/15), então o índice máximo é
 * 14 — mesmo limite do cadeado/convite no wire e do firstFreeSeat.
 * A migração 025 limitava o banco a 0..7 e zerava cadeira 8+; a 047
 * (preparada, aguardando aprovação) sobe o banco para 0..14.
 */
export const MAX_SEAT_INDEX = 14;

export function isStageSeat(seat: unknown): seat is number {
  return Number.isInteger(seat) && (seat as number) >= 0 && (seat as number) <= MAX_SEAT_INDEX;
}

/** Teto de reparos da cadeira sem confirmação do banco (sem loop). */
export const SEAT_REPAIR_MAX_ATTEMPTS = 6;
/** Espera entre reparos: 5s, 15s, 45s, 2min, 5min (depois para). */
export const SEAT_REPAIR_BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

export function firstFreeSeat(
  occupied: number[],
  locked: number[],
  maxSeat: number = MAX_SEAT_INDEX,
): number | null {
  // Cadeira 0 é a do dono: nunca entra na escolha automática.
  const top = Math.min(MAX_SEAT_INDEX, maxSeat);
  for (let seat = 1; seat <= top; seat++) {
    if (!occupied.includes(seat) && !locked.includes(seat)) return seat;
  }
  return null;
}

/**
 * Corrida sair/reentrar rápido: a limpeza da cadeira da sessão
 * anterior é assíncrona e podia pousar DEPOIS de a sessão nova já
 * ter sentado, apagando a presença nova no banco. Cada subida marca
 * a reivindicação (sala+uid -> instante); a limpeza atrasada só
 * apaga se nenhuma reivindicação mais nova apareceu.
 */
const seatClaims = new Map<string, number>();

export function markSeatClaim(roomKey: string, uid: string): void {
  seatClaims.set(`${roomKey}:${uid}`, Date.now());
}

export function seatClaimIsNewer(roomKey: string, uid: string, since: number): boolean {
  return (seatClaims.get(`${roomKey}:${uid}`) ?? 0) > since;
}

export class SeatStore {
  requests: SeatRequest[] = [];
  /** Convites do host para eu subir numa cadeira (eu decido). */
  invites: SeatInvite[] = [];
  /** Convites que eu (host) enviei e aguardam resposta. */
  sentInvites: SeatInvite[] = [];
  mySeat: number | null = null;
  myPending = false;

  private opts: SeatStoreOptions;
  private seatByUid = new Map<string, number | null>();
  private useSupabase: boolean;
  private channel: { unsubscribe: () => void } | null = null;
  private deniedTimer: number | null = null;
  private repairTimer: number | null = null;
  private inviteTimer: number | null = null;
  private seatPollTimer: number | null = null;
  private seatPollInFlight = false;
  /** Limpeza externa de cadeira alheia aguardando confirmação (carência). */
  private pendingSeatClears = new Map<string, number>();
  private stopped = false;
  /**
   * Reparo da minha cadeira com teto e backoff (crítico 2026-12-14):
   * com o banco zerando cadeira 8+ (migração 025), cada reparo gerava
   * um UPDATE que o banco zerava de novo, o Realtime devolvia null e
   * disparava outro reparo — loop de escrita. Agora são no máximo
   * SEAT_REPAIR_MAX_ATTEMPTS tentativas sem confirmação, espaçadas
   * por SEAT_REPAIR_BACKOFF_MS; confirmação do banco (eco com minha cadeira)
   * ou troca de cadeira zera a contagem. A cadeira local continua
   * valendo na tela/áudio mesmo se o banco recusar.
   */
  private repairAttempts = 0;
  private repairNextAt = 0;
  private repairInFlight = false;
  private mirrorGeneration = 0;
  /** Último espelho da minha cadeira foi recusado pelo servidor:
   * a tela avisa a causa real em vez de culpar o microfone. */
  lastMirrorRefused = false;

  private resetSeatRepair(): void {
    this.repairAttempts = 0;
    this.repairNextAt = 0;
  }

  constructor(opts: SeatStoreOptions) {
    this.opts = opts;
    this.useSupabase = Boolean(opts.roomDbId && getSupabase());
    // Reparo periódico: se outra sessão/conexão zerou minha cadeira no
    // banco, reescrevo — ninguém cai da cadeira por falha de conexão.
    this.repairTimer = window.setInterval(() => {
      if (!this.stopped && this.mySeat !== null) void this.repairMySeatRow();
    }, 20_000);
    // Convite para cadeira expira em 60 s: some da tela sozinho.
    this.inviteTimer = window.setInterval(() => this.pruneExpiredInvites(), 5_000);
  }

  private authority(): RoomAuthority {
    return {
      hostUid: this.opts.official ? undefined : this.opts.hostUid,
      // Oficial não tem admin nomeado.
      adminUids: this.opts.official ? [] : this.opts.roomAdminUids?.() ?? [],
      adminsKnown: this.opts.adminsKnown?.() ?? false,
      official: this.opts.official,
      revokedUids: this.opts.revokedUids?.() ?? [],
    };
  }

  private get selfRevokedOfficial(): boolean {
    return Boolean(this.opts.official)
      && !isAppOwner(this.opts.profile.uid)
      && (Boolean(this.opts.profile.panelRevokedAt)
        || (this.opts.revokedUids?.() ?? []).includes(this.opts.profile.uid));
  }

  private canModerateNow(): boolean {
    if (this.selfRevokedOfficial) return false;
    return (this.opts.isHost && !this.opts.official)
      || (this.opts.canModerate?.() ?? false)
      || isAppOwner(this.opts.profile.uid)
      || canModerateRoom(this.opts.profile.uid, this.authority());
  }

  /**
   * RPC de cadeira/convite da 063 primeiro. `legacy` = função
   * ausente (pré-063) ou sessão não vinculada: aí, e só aí, o
   * chamador faz a escrita direta de hoje. `refused` = recusa de
   * regra/rede com a função presente: nada de escrita direta —
   * estado local e sinal do motor seguem valendo na tela.
   */
  private async seatRpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ status: 'ok'; data: unknown } | { status: 'legacy' } | { status: 'refused' }> {
    if (!this.useSupabase) return { status: 'legacy' };
    const res = await callServerRpc(name, args);
    if (res.status === 'ok') return { status: 'ok', data: res.data };
    if (res.status === 'refused') {
      console.warn(captureVoiceError('voice.seat-rpc-refused', res.error));
      return { status: 'refused' };
    }
    return { status: 'legacy' };
  }

  /** Escrita direta antiga ainda pode? Só sem a RPC conhecida. */
  private legacyWriteAllowed(rpcName: string): boolean {
    return this.useSupabase && !isRpcKnownPresent(rpcName);
  }

  /** Cadeiras ocupadas segundo o SeatStore (banco/sinais), sem snapshot. */
  occupiedSeatList(): number[] {
    return [...this.seatByUid.values()].filter((v): v is number => v !== null);
  }

  async start(): Promise<void> {
    if (!this.useSupabase) return;
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      const [{ data: reqs }, { data: members }, { data: invs }, locksRes] = await Promise.all([
        sb.from('seat_requests').select('id,uid,display_name,requested_seat,created_at').eq('room_id', roomId),
        sb.from('room_members').select('uid,seat').eq('room_id', roomId),
        sb.from('seat_invites').select('id,uid,display_name,seat,invited_by_uid,invited_by_name,created_at').eq('room_id', roomId).eq('status', 'pending'),
        // Trancas persistidas (063): pré-063 a tabela não existe e o
        // erro só significa "vale a tranca do fio/local de hoje".
        sb.from('room_seat_locks').select('seat').eq('room_id', roomId),
      ]);
      if (!locksRes.error && Array.isArray(locksRes.data)) {
        const seats = (locksRes.data as { seat: number }[])
          .map((r) => r.seat)
          .filter((s) => isStageSeat(s));
        // Lista vazia também é resposta do servidor: sem tranca
        // persistida, o padrão legado local [2..7] não pode
        // continuar trancando comum (ver roomExtras). Só com erro
        // (pré-063) vale fio/local sem esta chamada.
        this.opts.onServerLocks?.(seats);
      }
      // Saiu durante a conexão: nada de canal/estado fantasma.
      if (this.stopped) return;
      for (const r of (reqs ?? []) as SeatRequestRow[]) {
        this.requests.push({
          id: isUuid(r.id) ? r.id : undefined,
          uid: String(r.uid),
          name: r.display_name,
          color: '#8b5cf6',
          seat: isStageSeat(r.requested_seat) ? r.requested_seat : null,
          at: new Date(r.created_at).getTime(),
        });
      }
      for (const m of (members ?? []) as MemberRow[]) {
        this.seatByUid.set(String(m.uid), isStageSeat(m.seat) ? m.seat : null);
      }
      for (const v of (invs ?? []) as SeatInviteRow[]) {
        const inv: SeatInvite = {
          id: v.id,
          uid: String(v.uid),
          name: v.display_name,
          color: '#8b5cf6',
          seat: isStageSeat(v.seat) ? v.seat : null,
          fromUid: String(v.invited_by_uid),
          fromName: v.invited_by_name,
          at: new Date(v.created_at).getTime(),
        };
        if (inv.uid === this.opts.profile.uid) this.invites.push(inv);
        else if (inv.fromUid === this.opts.profile.uid) this.sentInvites.push(inv);
      }
      // Entrada sempre como ouvinte: meu assento começa vazio, mesmo que
      // uma sessão anterior tenha deixado um assento gravado no banco
      // (assento velho fazia o usuário aparecer no palco sem microfone e
      // travava o pedido de subida — o assento "já ocupado" bloqueava o
      // requestSeat em silêncio). Os outros mantêm os assentos deles.
      // Se a minha linha no banco tem assento velho, apago na origem:
      // sem isso, o Realtime devolve a linha depois e o assento volta.
      const myRow = (members ?? []).find((m) => String(m.uid) === this.opts.profile.uid);
      if (this.mySeat === null) {
        this.seatByUid.set(this.opts.profile.uid, null);
        if (myRow && myRow.seat !== null) {
          void this.clearMySeatRow();
        }
      } else {
        // Subiu durante a carga (entrada paralela): a cadeira nova
        // manda — a carga antiga não apaga ninguém.
        this.seatByUid.set(this.opts.profile.uid, this.mySeat);
        void this.mirrorMySeat(this.mySeat, 0, ++this.mirrorGeneration);
      }
      this.opts.onChange();
      if (this.stopped) return;

      this.channel = sb
        .channel(uniqueChannelTopic(`fallou-seats-${this.opts.roomCode}`))
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'seat_requests', filter: `room_id=eq.${roomId}` },
          (payload) => this.handleRequestChange(payload),
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'seat_invites', filter: `room_id=eq.${roomId}` },
          (payload) => this.handleInviteChange(payload),
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'room_members', filter: `room_id=eq.${roomId}` },
          (payload) => this.handleMemberChange(payload),
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'room_seat_locks', filter: `room_id=eq.${roomId}` },
          (payload) => this.handleLockChange(payload),
        )
        .subscribe();
      // Teste real 30/12: troca de cadeira alheia não chegava ao
      // observador (só recarregando) — evento Realtime de
      // room_members pode não ser entregue (RLS/publicação).
      // Conferência leve a cada 4s funde pelo mesmo caminho do
      // evento; sem mudança, nada redesenha.
      this.seatPollTimer = window.setInterval(() => {
        // Sem sobrepor polls nem gastar leitura com a tela oculta.
        if (this.stopped || this.seatPollInFlight || document.hidden) return;
        this.seatPollInFlight = true;
        void sb.from('room_members').select('uid,seat').eq('room_id', roomId)
          .then(({ data, error }) => {
            if (this.stopped || error || !Array.isArray(data)) return;
            // Troca/descida alheia pelo mesmo caminho do Realtime
            // (carência de descida vale); poll sem linhas dos
            // outros (RLS) não derruba cadeira conhecida.
            for (const u of planSeatPollMerge(
              this.opts.profile.uid,
              this.seatByUid,
              data as MemberRow[],
            )) {
              this.handleMemberChange({
                eventType: 'UPDATE',
                new: { uid: Number(u.uid), seat: u.seat },
              });
            }
          })
          .then(
            () => { this.seatPollInFlight = false; },
            () => { this.seatPollInFlight = false; },
          );
      }, 4000);
    } catch {
      // Supabase fora ou migração 009 ainda não aplicada: modo local.
      this.useSupabase = false;
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.deniedTimer !== null) window.clearTimeout(this.deniedTimer);
    if (this.repairTimer !== null) window.clearInterval(this.repairTimer);
    if (this.inviteTimer !== null) window.clearInterval(this.inviteTimer);
    if (this.seatPollTimer !== null) window.clearInterval(this.seatPollTimer);
    // Sair da sala limpa minha cadeira/convites/pedido na origem: nada
    // de presença fantasma nem cadeira velha esperando na próxima sala.
    // A limpeza espera um respiro e desiste se eu já reentrei e sentei
    // de novo (corrida sair/reentrar não apaga a presença nova).
    const leftAt = Date.now();
    const roomKey = this.opts.roomDbId ?? this.opts.roomCode;
    window.setTimeout(() => {
      if (!seatClaimIsNewer(roomKey, this.opts.profile.uid, leftAt)) {
        void this.clearMySeatRow();
      }
    }, 800);
    // Pós-063 não há RPC de cancelar o próprio pedido/convite
    // recebido e a 064 revoga o delete direto: a linha velha expira
    // sozinha (pedido some quando a pessoa senta/sai; convite vale
    // 1 dia no room_seat_take). Delete direto só no legado pré-063.
    if (this.legacyWriteAllowed('seat_request_create')) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        void sb.from('seat_invites').delete().eq('room_id', roomId).eq('uid', Number(this.opts.profile.uid));
        void sb.from('seat_requests').delete().eq('room_id', roomId).eq('uid', Number(this.opts.profile.uid));
      }
    }
    this.requests = [];
    this.invites = [];
    this.sentInvites = [];
    for (const t of this.pendingSeatClears.values()) window.clearTimeout(t);
    this.pendingSeatClears.clear();
    this.seatByUid.clear();
    this.mySeat = null;
    this.myPending = false;
    this.resetSeatRepair();
    try {
      this.channel?.unsubscribe();
    } catch {
      // ignora
    }
    this.channel = null;
  }

  /** Apaga meu assento velho na origem (room_members): sem isso, o
   * Realtime devolve a linha e o assento ressuscita a cada entrada. */
  private async clearMySeatRow(): Promise<void> {
    if (!this.useSupabase) return;
    const rpc = await this.seatRpc('room_seat_leave', { p_code: this.opts.roomCode });
    if (rpc.status !== 'legacy') return;
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      await sb
        .from('room_members')
        .update({ seat: null, is_speaker: false })
        .eq('room_id', roomId)
        .eq('uid', Number(this.opts.profile.uid));
    } catch {
      // presença é secundária
    }
  }

  seatFor(uid: string): number | null {
    return this.seatByUid.get(uid) ?? null;
  }

  /** O SeatStore já sabe o assento deste usuário (explícito, inclusive plateia)? */
  hasSeatEntry(uid: string): boolean {
    return this.seatByUid.has(uid);
  }

  /** Ouvinte pede para subir — vai para a lista do host. */
  async requestSeat(seat?: number): Promise<void> {
    if (this.mySeat !== null || this.myPending) return;
    this.myPending = true;
    this.opts.onChange();
    if (this.useSupabase) {
      // 063: pedido por RPC (confere entrada/lista negra no
      // servidor; upsert na linha, pedido velho não trava).
      const rpc = await this.seatRpc('seat_request_create', {
        p_code: this.opts.roomCode,
        p_seat: isStageSeat(seat) ? seat : null,
      });
      if (rpc.status === 'legacy') {
        const sb = getSupabase();
        const roomId = this.opts.roomDbId;
        if (sb && roomId) {
          try {
            // Pedido velho da sessão anterior trava o insert (unique
            // room_id+uid) e caía para o modo local em silêncio: apaga antes.
            await sb.from('seat_requests').delete().eq('room_id', roomId).eq('uid', Number(this.opts.profile.uid));
            const { error } = await sb.from('seat_requests').insert({
              room_id: roomId,
              uid: Number(this.opts.profile.uid),
              display_name: this.opts.profile.name,
              requested_seat: isStageSeat(seat) ? seat : null,
            });
            if (error) throw error;
          } catch {
            this.useSupabase = false;
          }
        }
      }
      // Recusa do servidor novo não vira escrita direta; o sinal
      // abaixo ainda mostra o pedido ao dono na hora (sem esperar
      // Realtime) e a aprovação gera convite pela RPC — quem está
      // silenciado/na lista negra é barrado no room_seat_take.
    }
    this.opts.sendSignal({
      type: 'seat-request',
      senderUid: this.opts.profile.uid,
      uid: this.opts.profile.uid,
      name: this.opts.profile.name,
      avatarUrl: this.opts.profile.avatarUrl,
      color: this.opts.profile.color,
    });
  }

  /**
   * O host aprova — o pedido ganha um assento. O assento pode vir pronto
   * (o SDK já escolheu o primeiro livre); sem ele, escolhe aqui.
   */
  async approve(uid: string, seatHint?: number): Promise<boolean> {
    if (!this.canModerateNow()) return false;
    // Aprovar pedido de palco NÃO é moderar o alvo: outro dono ou
    // staff pode aprovar o pedido de um dono (ele senta em cadeira
    // comum; a 0 ocupada fica com quem sentou primeiro).
    const maxSeat = Math.min(MAX_SEAT_INDEX, (this.opts.seatCount?.() ?? 15) - 1);
    const seat = (isStageSeat(seatHint) && seatHint > 0 && seatHint <= maxSeat ? seatHint : null) ?? firstFreeSeat(this.opts.occupiedSeats(), this.opts.lockedSeats(), maxSeat);
    if (seat === null) {
      await this.reject(uid);
      return false;
    }
    const req = this.requests.find((r) => r.uid === uid);
    this.requests = this.requests.filter((r) => r.uid !== uid);
    this.seatByUid.set(uid, seat);
    this.opts.onChange();
    if (this.useSupabase) {
      // 063: aprovar não senta outra pessoa direto (não há RPC
      // disso, de propósito) — gera convite de cadeira na cadeira
      // ESCOLHIDA e limpa o pedido; quem pediu senta na hora pelo
      // sinal abaixo e o room_seat_take dele confere o convite.
      // (seat_request_respond(true) convidaria para a cadeira
      // pedida, que pode não ser a livre escolhida aqui.)
      const rpc = await this.seatRpc('seat_invite_create', {
        p_code: this.opts.roomCode,
        p_to_uid: Number(uid),
        p_seat: seat,
      });
      if (rpc.status === 'ok') {
        if (isUuid(req?.id)) {
          await this.seatRpc('seat_request_respond', {
            p_request_id: req.id,
            p_accept: false,
          });
        }
      } else if (rpc.status === 'legacy') {
        const sb = getSupabase();
        const roomId = this.opts.roomDbId;
        if (sb && roomId) {
          try {
            await sb.from('room_members').upsert(
              {
                room_id: roomId,
                uid: Number(uid),
                display_name: req?.name ?? `UID ${uid}`,
                is_speaker: true,
                seat,
              },
              { onConflict: 'room_id,uid' },
            );
            await sb.from('seat_requests').delete().eq('room_id', roomId).eq('uid', Number(uid));
          } catch {
            this.useSupabase = false;
          }
        }
      }
      // Recusa (ex.: admin de fio ainda não persistido em
      // room_admins): sem escrita direta; o sinal senta na tela e
      // o espelho da pessoa tenta o take com retentativa.
    }
    // Confirmação também pelo canal de dados do motor (o Realtime pode
    // entregar a exclusão do pedido antes da escrita do assento; sem este
    // sinal, o convidado ficava esperando e nunca subia).
    this.opts.sendSignal({ type: 'seat-approved', uid, seat, senderUid: this.opts.profile.uid });
    return true;
  }

  /** O host recusa o pedido. */
  async reject(uid: string): Promise<boolean> {
    if (!this.canModerateNow()) return false;
    if (isAppOwner(uid)) return false; // pedido do UID 1 nunca é recusado (imunidade)
    if (this.opts.official && isOfficialOwnerUid(uid) && !isAppOwner(this.opts.profile.uid)) return false;
    const req = this.requests.find((r) => r.uid === uid);
    this.requests = this.requests.filter((r) => r.uid !== uid);
    this.opts.onChange();
    if (this.useSupabase && isUuid(req?.id)) {
      const rpc = await this.seatRpc('seat_request_respond', {
        p_request_id: req.id,
        p_accept: false,
      });
      if (rpc.status === 'legacy') await this.legacyDeleteSeatRequest(uid);
    } else if (this.legacyWriteAllowed('seat_request_respond')) {
      await this.legacyDeleteSeatRequest(uid);
    }
    // Sinal sempre: recusa aparece na hora, sem esperar o Realtime
    // entregar a exclusão do pedido (nada de aguardando).
    this.opts.sendSignal({ type: 'seat-denied', uid, senderUid: this.opts.profile.uid });
    return true;
  }

  private async legacyDeleteSeatRequest(uid: string): Promise<void> {
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      await sb.from('seat_requests').delete().eq('room_id', roomId).eq('uid', Number(uid));
    } catch {
      this.useSupabase = false;
    }
  }

  // ---------- convite do host para a cadeira ----------

  /** O host convida alguém da plateia para uma cadeira (o convidado decide). */
  async invite(
    target: { uid: string; name: string; avatarUrl?: string; color: string },
    seat?: number,
  ): Promise<boolean> {
    if (!this.opts.isHost && !this.opts.canInvite?.()) return false;
    if (this.sentInvites.some((v) => v.uid === target.uid)) return false;
    // Cadeira do dono só o dono/UID 1 convidam para ela; cadeira fora
    // do tamanho da sala não é oferecida (convite genérico no lugar).
    const maxSeat = Math.min(MAX_SEAT_INDEX, (this.opts.seatCount?.() ?? 15) - 1);
    let offeredSeat = isStageSeat(seat) && seat <= maxSeat ? seat : null;
    if (offeredSeat === 0 && this.opts.official
      && !canInviteTargetToSeat(this.opts.profile.uid, target.uid, 0, this.authority())) {
      // Cadeira 0 oficial: quem convida e quem é convidado são
      // UID 1–3. Staff/comum não recebe convite para ela.
      return false;
    }
    if (offeredSeat === 0 && !canInviteToSeat(this.opts.profile.uid, 0, this.authority()) && !this.opts.isHost) {
      offeredSeat = null;
    }
    const inv: SeatInvite = {
      id: `local-${Date.now()}`,
      uid: target.uid,
      name: target.name,
      avatarUrl: target.avatarUrl,
      color: target.color,
      seat: offeredSeat,
      fromUid: this.opts.profile.uid,
      fromName: this.opts.profile.name,
      at: Date.now(),
    };
    if (this.useSupabase) {
      // 063: convite por RPC (só dono/admin persistido convida;
      // upsert por sala+convidado, convite velho não duplica).
      const rpc = await this.seatRpc('seat_invite_create', {
        p_code: this.opts.roomCode,
        p_to_uid: Number(target.uid),
        p_seat: offeredSeat,
      });
      if (rpc.status === 'ok') {
        if (isUuid(rpc.data)) inv.id = rpc.data;
      } else if (rpc.status === 'legacy') {
        const sb = getSupabase();
        const roomId = this.opts.roomDbId;
        if (sb && roomId) {
          try {
            await sb.from('seat_invites').delete().eq('room_id', roomId).eq('uid', Number(target.uid));
            const { data, error } = await sb
              .from('seat_invites')
              .insert({
                room_id: roomId,
                uid: Number(target.uid),
                display_name: target.name,
                seat: offeredSeat,
                invited_by_uid: Number(this.opts.profile.uid),
                invited_by_name: this.opts.profile.name,
                status: 'pending',
              })
              .select('id')
              .single();
            if (error) throw error;
            if (data) inv.id = (data as { id: string }).id;
          } catch {
            this.useSupabase = false;
          }
        }
      }
      // Recusa: sem escrita direta; convite do fio continua (sala
      // aberta senta igual; só-convidados/tranca conferem no take).
    }
    this.sentInvites.push(inv);
    this.opts.onChange();
    // Salas só locais (ou Supabase fora): o convite viaja pelo motor.
    this.opts.sendSignal({
      type: 'seat-invite',
      senderUid: this.opts.profile.uid,
      uid: target.uid,
      name: target.name,
      avatarUrl: target.avatarUrl,
      color: target.color,
      seat: offeredSeat,
      fromUid: this.opts.profile.uid,
      fromName: this.opts.profile.name,
    });
    return true;
  }

  /**
   * Aceito o convite: conferido no aceite (lote 2) — quem convidou
   * tinha poder (dono/admin/UID 1; cadeira do dono só dono/UID 1),
   * convite não venceu e a cadeira é válida/livre dentro do tamanho
   * da sala. Cadeira convidada vale mesmo trancada (convite explícito
   * abre o cadeado dela); ocupada/inválida cai para outra livre com
   * `moved` para a tela avisar; sem cadeira livre, palco cheio.
   */
  async acceptInvite(
    id: string,
  ): Promise<{ ok: true; seat: number; moved: boolean } | { ok: false; reason: 'full' | 'invalid' }> {
    const inv = this.invites.find((v) => v.id === id);
    if (!inv) return { ok: false, reason: 'invalid' };
    if (Date.now() - inv.at >= 60_000) {
      this.invites = this.invites.filter((v) => v.id !== id);
      this.opts.onChange();
      return { ok: false, reason: 'invalid' };
    }
    if (!inviteAuthorityOk(inv.fromUid, inv.seat, this.authority(), this.opts.profile.uid) && !(this.opts.isHost && !this.opts.official && inv.fromUid === this.opts.profile.uid)) {
      // Convite sem poder (comum forjado, admin na cadeira do dono):
      // não sobe, e o convite some para não ficar tentando.
      this.invites = this.invites.filter((v) => v.id !== id);
      this.opts.onChange();
      return { ok: false, reason: 'invalid' };
    }
    const occupied = [...new Set([...this.opts.occupiedSeats(), ...this.occupiedSeatList()])];
    const { seat, moved } = resolveSeatChoice({
      wanted: inv.seat,
      occupied,
      locked: this.opts.lockedSeats(),
      seatCount: this.opts.seatCount?.() ?? 15,
      explicitInvite: inv.seat !== null,
      canUseLocked: isAppOwner(this.opts.profile.uid),
    });
    if (seat === null) return { ok: false, reason: 'full' };
    this.invites = this.invites.filter((v) => v.id !== id);
    this.opts.onChange();
    let finalSeat = seat;
    let finalMoved = moved;
    if (this.useSupabase && isUuid(id)) {
      // 063: aceitar pela RPC — com cadeira convidada, o servidor
      // já senta nela (room_seat_take dentro do respond); a
      // cadeira do servidor manda sobre a escolha local.
      const rpc = await this.seatRpc('seat_invite_respond', {
        p_invite_id: id,
        p_accept: true,
      });
      if (rpc.status === 'ok' && inv.seat !== null
        && !(this.opts.official && inv.seat === 0 && !isOfficialOwnerUid(this.opts.profile.uid))) {
        finalSeat = inv.seat;
        finalMoved = false;
      } else if (rpc.status === 'legacy') {
        await this.legacyDeleteSeatInvite(id);
      }
      // Recusa (cadeira ocupada na corrida, silenciado): sem
      // escrita direta e sem derrubar — sento na cadeira livre
      // local e o espelho tenta o take em segundo plano.
    } else if (this.legacyWriteAllowed('seat_invite_respond')) {
      await this.legacyDeleteSeatInvite(id);
    }
    this.opts.sendSignal({ type: 'seat-invite-accepted', uid: this.opts.profile.uid, seat: finalSeat, senderUid: this.opts.profile.uid });
    await this.setMySeat(finalSeat);
    // setMySeat só chama onGranted quando havia um pedido pendente; no
    // convite, subo direto aqui (o motor pede o microfone neste momento).
    this.opts.onGranted(finalSeat);
    return { ok: true, seat: finalSeat, moved: finalMoved };
  }

  /** Recuso o convite do host para a cadeira (fico na plateia). */
  async declineInvite(id: string): Promise<boolean> {
    const inv = this.invites.find((v) => v.id === id);
    if (!inv) return false;
    this.invites = this.invites.filter((v) => v.id !== id);
    this.opts.onChange();
    if (this.useSupabase && isUuid(id)) {
      const rpc = await this.seatRpc('seat_invite_respond', {
        p_invite_id: id,
        p_accept: false,
      });
      if (rpc.status === 'legacy') await this.legacyDeleteSeatInvite(id);
    } else if (this.legacyWriteAllowed('seat_invite_respond')) {
      await this.legacyDeleteSeatInvite(id);
    }
    this.opts.sendSignal({ type: 'seat-invite-declined', uid: this.opts.profile.uid, senderUid: this.opts.profile.uid });
    return true;
  }

  /** O host cancela um convite enviado que ainda aguarda resposta.
   * Pós-063 não há RPC de cancelar convite alheio: vale o sinal
   * (some da tela do convidado) e a linha expira em 1 dia no take;
   * delete direto só no legado pré-063. */
  async cancelInvite(uid: string): Promise<boolean> {
    if (!this.canModerateNow() && !this.opts.canInvite?.()) return false;
    const inv = this.sentInvites.find((v) => v.uid === uid);
    if (!inv) return false;
    this.sentInvites = this.sentInvites.filter((v) => v.uid !== uid);
    this.opts.onChange();
    if (this.legacyWriteAllowed('seat_invite_create')) {
      await this.legacyDeleteSeatInvite(inv.id);
    }
    this.opts.sendSignal({ type: 'seat-invite-cancelled', uid, senderUid: this.opts.profile.uid });
    return true;
  }

  private async legacyDeleteSeatInvite(id: string): Promise<void> {
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      await sb.from('seat_invites').delete().eq('id', id);
    } catch {
      // ignora
    }
  }

  /** Eu desço do palco (meu assento volta a ficar livre). */
  async leaveSeat(): Promise<boolean> {
    if (this.mySeat === null) return false;
    this.mySeat = null;
    this.seatByUid.set(this.opts.profile.uid, null);
    this.resetSeatRepair();
    this.opts.onChange();
    if (this.useSupabase) {
      const rpc = await this.seatRpc('room_seat_leave', { p_code: this.opts.roomCode });
      if (rpc.status === 'legacy') {
        const sb = getSupabase();
        const roomId = this.opts.roomDbId;
        if (sb && roomId) {
          try {
            await sb
              .from('room_members')
              .update({ seat: null, is_speaker: false })
              .eq('room_id', roomId)
              .eq('uid', Number(this.opts.profile.uid));
          } catch {
            // presença é secundária
          }
        }
      }
    }
    return true;
  }

  /**
   * Meu assento: vale NA HORA neste aparelho (tela + microfone não
   * esperam o servidor — Gabriel, 2026-12-17: nada de "aguardando
   * servidor" ao subir). O espelho no banco vai em segundo plano com
   * retentativas silenciosas; a liberação de publicação do LiveKit
   * confere a cadeira no banco e tenta de novo até o espelho pousar.
   */
  async setMySeat(seat: number | null): Promise<void> {
    if (seat !== null && !isStageSeat(seat)) return;
    // Comum/staff nunca senta localmente na cadeira 0 oficial,
    // venha o pedido de convite, aprovação, snapshot ou corrida.
    if (this.opts.official && seat === 0
      && (!isOfficialOwnerUid(this.opts.profile.uid) || this.selfRevokedOfficial)) return;
    if (this.mySeat === seat) return;
    const wasPending = this.myPending;
    this.mySeat = seat;
    if (seat !== null) markSeatClaim(this.opts.roomDbId ?? this.opts.roomCode, this.opts.profile.uid);
    this.resetSeatRepair();
    this.myPending = false;
    this.seatByUid.set(this.opts.profile.uid, seat);
    this.opts.onChange();
    void this.mirrorMySeat(seat, 0, ++this.mirrorGeneration);
    if (seat !== null && wasPending) this.opts.onGranted(seat);
  }

  /** Espelho silencioso da minha cadeira no banco, com retentativa.
   * 063: subir = room_seat_take, descer = room_seat_leave (o take
   * também renova last_seen_at, o frescor que libera o microfone e
   * segura a cadeira contra presença velha). Recusa não derruba a
   * cadeira local nem vira escrita direta: repete nos intervalos
   * abaixo (convite aprovando no meio do caminho pousa na
   * retentativa) e depois o reparo com teto assume. */
  /** Tenta espelhar minha cadeira agora (antes de pedir o
   * stage-grant): presença que pousou depois da entrada não pode
   * deixar o comum sentado na tela e sem publicação no LiveKit. */
  async retryMirror(): Promise<boolean> {
    if (this.mySeat === null) return false;
    return this.mirrorMySeat(this.mySeat, 0, ++this.mirrorGeneration);
  }

  private async mirrorMySeat(seat: number | null, attempt = 0, generation = this.mirrorGeneration): Promise<boolean> {
    if (!this.useSupabase || this.stopped) return false;
    const rpc = seat !== null
      ? await this.seatRpc('room_seat_take', { p_code: this.opts.roomCode, p_seat: seat })
      : await this.seatRpc('room_seat_leave', { p_code: this.opts.roomCode });
    if (rpc.status === 'ok') {
      if (generation === this.mirrorGeneration) this.lastMirrorRefused = false;
      return true;
    }
    let failed = rpc.status === 'refused';
    if (rpc.status === 'legacy') {
      failed = !(await this.legacyMirrorMySeat(seat));
    }
    // Só repete se a cadeira continua sendo esta (troca/descida nova
    // manda o próprio espelho e cancela a retentativa velha).
    const delays = [700, 1800, 4000];
    if (generation === this.mirrorGeneration) {
      this.lastMirrorRefused = failed;
    }
    if (failed && attempt < delays.length && !this.stopped && this.mySeat === seat && generation === this.mirrorGeneration) {
      window.setTimeout(() => void this.mirrorMySeat(seat, attempt + 1, generation), delays[attempt]);
    }
    return !failed;
  }

  /**
   * Espelho legado (pré-063) da minha cadeira: UPSERT + SELECT de
   * confirmação. O UPDATE antigo afetava 0 linhas SEM erro quando a
   * linha de presença ainda não existia (joinRoom atrasado/falho) —
   * a cadeira parecia espelhada, o stage-grant não achava assento no
   * banco e o microfone nunca publicava, em silêncio. Upsert cria a
   * linha se faltar; o select confirma que o banco gravou ESTA
   * cadeira (trigger que zera seat fora da faixa também vira falha
   * visível para a retentativa, não sucesso falso).
   */
  private async legacyMirrorMySeat(seat: number | null): Promise<boolean> {
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return false;
    const base = {
      room_id: roomId,
      uid: Number(this.opts.profile.uid),
      display_name: this.opts.profile.name,
      seat,
      is_speaker: seat !== null,
      joined_at: new Date().toISOString(),
    };
    try {
      // last_seen_at junto: é o frescor que o servidor confere para
      // liberar o microfone. Banco ainda sem a coluna (063 pendente)
      // recusa a escrita inteira — aí repete sem ela na hora.
      let res = await sb
        .from('room_members')
        .upsert({ ...base, last_seen_at: new Date().toISOString() }, { onConflict: 'room_id,uid' })
        .select('seat');
      if (res.error) {
        res = await sb
          .from('room_members')
          .upsert(base, { onConflict: 'room_id,uid' })
          .select('seat');
      }
      if (res.error) return false;
      const rows = res.data as { seat: number | null }[] | null;
      return rows?.length === 1 && rows[0].seat === seat;
    } catch {
      return false;
    }
  }

  /**
   * Reescreve meu assento na linha (reparo da imunidade do UID 1 e de
   * queda fantasma), com teto e backoff: sem confirmação do banco,
   * no máximo SEAT_REPAIR_MAX_ATTEMPTS tentativas espaçadas — nunca
   * loop de escrita contra um banco que zera a cadeira (025 até a
   * 047 ser aplicada). Confirmação/troca de cadeira zera a contagem.
   */
  private async repairMySeatRow(): Promise<void> {
    if (this.stopped || !this.useSupabase || this.mySeat === null || this.repairInFlight) return;
    if (this.repairAttempts >= SEAT_REPAIR_MAX_ATTEMPTS) return;
    const now = Date.now();
    if (now < this.repairNextAt) return;
    const seat = this.mySeat;
    this.repairInFlight = true;
    this.repairAttempts += 1;
    const backoff = SEAT_REPAIR_BACKOFF_MS[Math.min(this.repairAttempts - 1, SEAT_REPAIR_BACKOFF_MS.length - 1)];
    this.repairNextAt = now + backoff;
    try {
      const rpc = await this.seatRpc('room_seat_take', {
        p_code: this.opts.roomCode,
        p_seat: seat,
      });
      if (rpc.status === 'legacy') {
        // Mesmo upsert+confirmação do espelho: reparo em linha que
        // sumiu recria a presença em vez de update de 0 linhas.
        await this.legacyMirrorMySeat(seat);
      }
      // Recusa: cadeira local continua valendo; teto/backoff acima
      // impedem loop contra o servidor.
    } catch {
      // ignora — o assento local continua valendo na tela e no áudio
    } finally {
      this.repairInFlight = false;
    }
  }

  /** Assento de outro participante, vindo do motor (PeerJS).
   * Descer/expulsar = room_stage_remove (063, dono/admin confere no
   * servidor). Subida alheia pós-063 quem grava é o aparelho da
   * própria pessoa (room_seat_take dela) — aqui só o mapa local. */
  async setSeatRemote(uid: string, seat: number | null, expel = false): Promise<void> {
    // O assento do UID 1 só é escrito pelo aparelho dele: espelho de
    // terceiro nunca rebaixa/move o dono do app no banco.
    if (isAppOwner(uid)) return;
    // Dono oficial UID 2/3: staff/par não desce nem move a cadeira
    // dele; só o UID 1 (acima dos dois) ou ele mesmo.
    if (this.opts.official && isOfficialOwnerUid(uid)
      && uid !== this.opts.profile.uid && !isAppOwner(this.opts.profile.uid)) {
      return;
    }
    // Cadeira 0 oficial não é espelhada para comum/staff.
    if (this.opts.official && seat === 0 && !isOfficialOwnerUid(uid)) return;
    // Dono da sala protegido: admin não limpa/move a cadeira do dono
    // no banco (só o UID 1, ou o próprio dono pelo aparelho dele).
    if (
      this.opts.hostUid &&
      uid === this.opts.hostUid &&
      !this.opts.isHost &&
      !isAppOwner(this.opts.profile.uid)
    ) {
      return;
    }
    if (seat !== null && !isStageSeat(seat)) return;
    if (this.seatByUid.get(uid) === seat && !expel) return;
    this.seatByUid.set(uid, seat);
    this.opts.onChange();
    if (!this.useSupabase) return;
    if (seat === null) {
      const rpc = await this.seatRpc('room_stage_remove', {
        p_code: this.opts.roomCode,
        p_target_uid: Number(uid),
        p_expel: expel,
      });
      if (rpc.status !== 'legacy') return;
    } else if (!this.legacyWriteAllowed('room_seat_take')) {
      return;
    }
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      await sb
        .from('room_members')
        .update({ seat, is_speaker: seat !== null })
        .eq('room_id', roomId)
        .eq('uid', Number(uid));
    } catch {
      // ignora
    }
  }

  /** Remove convites vencidos (60 s) dos dois lados. */
  pruneExpiredInvites(now = Date.now()): void {
    const fresh = (v: SeatInvite) => now - v.at < 60_000;
    const before = this.invites.length + this.sentInvites.length;
    this.invites = this.invites.filter(fresh);
    this.sentInvites = this.sentInvites.filter(fresh);
    if (this.invites.length + this.sentInvites.length !== before) this.opts.onChange();
  }

  /** Assento de quem não está mais na sala não vale: poda fantasmas. */
  pruneToPresent(uids: Set<string>): void {
    let changed = false;
    for (const uid of [...this.seatByUid.keys()]) {
      if (uid !== this.opts.profile.uid && !uids.has(uid)) {
        // null, não delete: snapshot transitório não apaga o
        // conhecimento da pessoa (30/12, Maria no palco sem cadeira).
        if (this.seatByUid.get(uid) !== null) changed = true;
        this.seatByUid.set(uid, null);
      }
    }
    if (changed) this.opts.onChange();
  }

  /**
   * Cadeira ocupada só por linha velha de quem não está no snapshot
   * do motor (carga inicial do banco depois do primeiro snapshot,
   * app morto sem limpar a linha): a tela mostra vazia, então o
   * toque não pode morrer em silêncio no stageSeats. Remove só o
   * fantasma desta cadeira; quem está presente continua ocupando.
   * O room_seat_take do servidor libera presença velha (>90 s) e
   * recusa ocupante vivo — ele continua sendo a autoridade.
   */
  pruneStaleSeat(seat: number, presentUids: Set<string>): boolean {
    let changed = false;
    for (const [uid, value] of [...this.seatByUid.entries()]) {
      if (value === seat && uid !== this.opts.profile.uid && !presentUids.has(uid)) {
        this.seatByUid.delete(uid);
        changed = true;
      }
    }
    if (changed) this.opts.onChange();
    return changed;
  }

  /**
   * Remetente do sinal tem autoridade conhecida nesta sala?
   * (check-up 2026-12-16 item 36) Dono conhecido, admin nomeado
   * conhecido ou UID 1 — identidade derivada pelo motor da
   * conexão/token, nunca do corpo do sinal. Sem identidade do
   * remetente, ou com autoridade desconhecida neste aparelho, o
   * sinal com poder é recusado: preferimos não conceder palco a
   * conceder por autodeclaração. Eu mesmo nunca aprovo/nego/cancelo
   * o meu próprio pedido por sinal.
   */
  private senderHasKnownAuthority(senderUid: string | undefined): senderUid is string {
    if (!senderUid || senderUid === this.opts.profile.uid) return false;
    return canModerateRoom(senderUid, this.authority());
  }

  /** Cadeira concedida por sinal está livre, destrancada e na sala? */
  private signalSeatOk(
    seat: number,
    senderUid: string,
    opts?: { invitedSeat?: number | null; subjectUid?: string },
  ): boolean {
    if (!isStageSeat(seat)) return false;
    if (seat >= (this.opts.seatCount?.() ?? 15)) return false;
    // Cadeira do dono só com convite explícito para ela ou de quem
    // pode convidar para ela (dono/UID 1).
    if (seat === 0 && opts?.invitedSeat !== 0 && !canInviteToSeat(senderUid, 0, this.authority())) {
      return false;
    }
    if (this.opts.official && seat === 0 && opts?.subjectUid
      && !isOfficialOwnerUid(opts.subjectUid)) {
      return false;
    }
    // Trancada só com convite explícito para aquela cadeira.
    if (this.opts.lockedSeats().includes(seat) && opts?.invitedSeat !== seat) return false;
    const subjectSeat = opts?.subjectUid ? this.seatByUid.get(opts.subjectUid) : undefined;
    const occupied = new Set([...this.opts.occupiedSeats(), ...this.occupiedSeatList()]);
    if (subjectSeat !== null && subjectSeat !== undefined) occupied.delete(subjectSeat);
    if (occupied.has(seat)) return false;
    return true;
  }

  /** Sinal de assento recebido pelo motor (salas só locais). */
  handleSignal(msg: SeatSignal): void {
    if (msg.type === 'seat-request') {
      // Pedido chega a dono e staff oficial (moderação), não só ao
      // host: na oficial ninguém é host e UID 2/3/staff aprovam.
      if (!this.canModerateNow()) return;
      // Pedido é só pedido (quem decide é o dono), mas remetente
      // identificado diferente do pedinte é forja: descarta. Sem
      // senderUid, o motor montou o sinal a partir do peer da
      // conexão (PeerJS) e o uid é o desse peer.
      if (msg.senderUid && msg.senderUid !== msg.uid) return;
      if (msg.uid === this.opts.profile.uid) return;
      if (this.requests.some((r) => r.uid === msg.uid)) return;
      this.requests.push({
        uid: msg.uid,
        name: msg.name,
        avatarUrl: msg.avatarUrl,
        color: msg.color,
        seat: null,
        at: Date.now(),
      });
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite') {
      // O host me convidou para uma cadeira — decido aceitar ou recusar.
      if (msg.uid !== this.opts.profile.uid) return;
      if (msg.senderUid && msg.senderUid !== msg.fromUid) return;
      // Convite de quem comprovadamente não tem poder nem aparece
      // (a conferência final é no aceite, em acceptInvite).
      if (!inviteAuthorityOk(msg.fromUid, msg.seat, this.authority(), this.opts.profile.uid)) return;
      // O mesmo convite pode chegar pelo Realtime e pelo motor: 1 só por host.
      if (this.invites.some((v) => v.fromUid === msg.fromUid)) return;
      this.invites.push({
        id: `sig-${msg.fromUid}-${Date.now()}`,
        uid: msg.uid,
        name: msg.name,
        avatarUrl: msg.avatarUrl,
        color: msg.color,
        seat: isStageSeat(msg.seat) ? msg.seat : null,
        fromUid: msg.fromUid,
        fromName: msg.fromName,
        at: Date.now(),
      });
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite-accepted') {
      // Dono/admin recebe: o convidado aceitou (e já subiu ou vai
      // subir). Só vale dito pelo próprio convidado e com convite
      // meu correspondente aguardando resposta; cadeira declarada
      // ainda precisa estar livre/destrancada (ou ser a convidada).
      if (!this.canModerateNow()) return;
      if (!msg.senderUid || msg.senderUid !== msg.uid) return;
      const inv = this.sentInvites.find((v) => v.uid === msg.uid);
      if (!inv) return;
      if (
        msg.seat !== null &&
        !this.signalSeatOk(msg.seat, msg.senderUid, { invitedSeat: inv.seat, subjectUid: msg.uid })
      ) {
        return;
      }
      this.sentInvites = this.sentInvites.filter((v) => v.uid !== msg.uid);
      if (isStageSeat(msg.seat)) {
        this.seatByUid.set(msg.uid, msg.seat);
      }
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite-declined') {
      // Recusa só do próprio convidado e com convite correspondente.
      if (!this.canModerateNow()) return;
      if (!msg.senderUid || msg.senderUid !== msg.uid) return;
      const inv = this.sentInvites.find((v) => v.uid === msg.uid);
      if (!inv) return;
      this.sentInvites = this.sentInvites.filter((v) => v.uid !== msg.uid);
      this.opts.onChange();
      this.opts.onInviteDeclined?.(inv.uid, inv.name);
      return;
    }
    if (msg.type === 'seat-cleared') {
      // Descida/expulsão/lock de cadeira ocupada: a cadeira limpa
      // para todo mundo na hora (salas só locais; com banco, o
      // Realtime confirma). Só vale da própria pessoa (descida) ou
      // de dono/admin conhecido; sem remetente, ignora. UID 1 e
      // dono protegido nunca são limpos por sinal de terceiro.
      if (!msg.senderUid) return;
      const selfDescent = msg.senderUid === msg.uid;
      if (!selfDescent && !this.senderHasKnownAuthority(msg.senderUid)) return;
      if (isAppOwner(msg.uid) && !selfDescent) return;
      // Staff/par não desce dono oficial; só UID 1 acima de 2/3.
      if (this.opts.official && isOfficialOwnerUid(msg.uid) && !selfDescent
        && !isAppOwner(msg.senderUid)) return;
      if (!selfDescent && !canModerateTarget(msg.senderUid, msg.uid, this.authority())
        && !(this.opts.isHost && !this.opts.official)) return;
      if (
        this.opts.hostUid &&
        msg.uid === this.opts.hostUid &&
        !selfDescent &&
        !isAppOwner(msg.senderUid)
      ) {
        return;
      }
      if (msg.uid === this.opts.profile.uid) {
        // Minha descida de verdade chega pelo onRemovedFromStage do
        // motor; aqui só espelho o mapa para a tela não me manter sentado.
        this.seatByUid.set(msg.uid, null);
        this.opts.onChange();
        return;
      }
      this.seatByUid.set(msg.uid, null);
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite-cancelled') {
      // Cancelamento só de dono/admin conhecido e com convite dele
      // aguardando na minha tela.
      if (msg.uid !== this.opts.profile.uid) return;
      if (!this.senderHasKnownAuthority(msg.senderUid)) return;
      if (!this.invites.some((v) => v.fromUid === msg.senderUid)) return;
      this.invites = this.invites.filter((v) => v.fromUid !== msg.senderUid);
      this.opts.onChange();
      return;
    }
    if (msg.uid !== this.opts.profile.uid) return;
    if (msg.type === 'seat-approved') {
      // Aprovação só senta com pedido meu correspondente aguardando,
      // remetente com autoridade conhecida e cadeira livre,
      // destrancada e dentro do tamanho da sala. Sem isso, o sinal
      // é ignorado e continuo na plateia com o pedido de pé.
      if (!this.myPending || this.mySeat !== null) return;
      if (!this.senderHasKnownAuthority(msg.senderUid)) return;
      if (!this.signalSeatOk(msg.seat, msg.senderUid, { subjectUid: msg.uid })) return;
      this.mySeat = msg.seat;
      this.resetSeatRepair();
      this.myPending = false;
      this.seatByUid.set(msg.uid, msg.seat);
      this.opts.onChange();
      this.opts.onGranted(msg.seat);
      return;
    }
    // seat-denied: só de dono/admin conhecido e com pedido meu
    // correspondente (o UID 1 ignora: ele sobe direto, sem aprovação).
    if (isAppOwner(this.opts.profile.uid)) return;
    if (!this.myPending) return;
    if (!this.senderHasKnownAuthority(msg.senderUid)) return;
    this.myPending = false;
    this.opts.onChange();
    this.opts.onDenied();
  }

  /** Tranca persistida mudou no servidor: funde com o estado do SDK
   * (o dono tranca/destranca pelos dois caminhos, RPC + sinal). */
  private handleLockChange(payload: { eventType: string; new: unknown; old: unknown }): void {
    if (this.stopped) return;
    if (payload.eventType === 'INSERT') {
      const seat = (payload.new as { seat?: number }).seat;
      if (isStageSeat(seat)) this.opts.onServerLocks?.([seat]);
    } else if (payload.eventType === 'DELETE') {
      const seat = (payload.old as { seat?: number }).seat;
      if (isStageSeat(seat)) this.opts.onServerUnlock?.(seat);
    }
  }

  private handleInviteChange(payload: { eventType: string; new: unknown; old: unknown }): void {
    if (this.stopped) return;
    if (payload.eventType === 'INSERT') {
      const row = payload.new as SeatInviteRow;
      const inv: SeatInvite = {
        id: row.id,
        uid: String(row.uid),
        name: row.display_name,
        color: '#8b5cf6',
        seat: isStageSeat(row.seat) ? row.seat : null,
        fromUid: String(row.invited_by_uid),
        fromName: row.invited_by_name,
        at: new Date(row.created_at).getTime(),
      };
      // O mesmo convite pode ter chegado antes pelo motor (id sig-...):
      // troca o id pelo da linha, em vez de duplicar.
      const dup = this.invites.findIndex((v) => v.uid === inv.uid && v.fromUid === inv.fromUid);
      if (inv.uid === this.opts.profile.uid) {
        if (!inviteAuthorityOk(inv.fromUid, inv.seat, this.authority(), this.opts.profile.uid)) return;
        if (dup >= 0) this.invites[dup] = { ...this.invites[dup], id: inv.id, seat: inv.seat };
        else this.invites.push(inv);
        this.opts.onChange();
        return;
      }
      const dupSent = this.sentInvites.findIndex((v) => v.uid === inv.uid);
      if (inv.fromUid === this.opts.profile.uid) {
        if (dupSent >= 0) this.sentInvites[dupSent] = { ...this.sentInvites[dupSent], id: inv.id, seat: inv.seat };
        else this.sentInvites.push(inv);
        this.opts.onChange();
      }
      return;
    }
    if (payload.eventType === 'DELETE') {
      const row = payload.old as { id: string };
      const before = this.invites.length + this.sentInvites.length;
      this.invites = this.invites.filter((v) => v.id !== row.id);
      this.sentInvites = this.sentInvites.filter((v) => v.id !== row.id);
      if (this.invites.length + this.sentInvites.length !== before) this.opts.onChange();
    }
  }

  private handleRequestChange(payload: { eventType: string; new: unknown; old: unknown }): void {
    if (this.stopped) return;
    if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
      // UPDATE = seat_request_create repetido (upsert 063) ou o
      // pedido que chegou antes pelo sinal ganhando o id da linha.
      const row = payload.new as SeatRequestRow & { display_name: string };
      const existing = this.requests.find((r) => r.uid === String(row.uid));
      if (existing) {
        if (isUuid(row.id)) existing.id = row.id;
        existing.seat = isStageSeat(row.requested_seat) ? row.requested_seat : existing.seat;
      } else {
        this.requests.push({
          id: isUuid(row.id) ? row.id : undefined,
          uid: String(row.uid),
          name: row.display_name,
          color: '#8b5cf6',
          seat: isStageSeat(row.requested_seat) ? row.requested_seat : null,
          at: new Date(row.created_at).getTime(),
        });
        this.opts.onChange();
      }
      return;
    }
    if (payload.eventType === 'DELETE') {
      const row = payload.old as { uid: number };
      const uid = String(row.uid);
      this.requests = this.requests.filter((r) => r.uid !== uid);
      this.opts.onChange();
      // Meu pedido sumiu sem assento: foi recusado (na aprovação
      // 063 o pedido é limpo junto do convite e o sinal de aprovado
      // senta na hora; se o assento chegar em até 3 s, não é recusa
      // — o Realtime pode entregar a exclusão antes do sinal).
      if (
        uid === this.opts.profile.uid &&
        this.myPending &&
        this.mySeat === null &&
        !isAppOwner(this.opts.profile.uid)
      ) {
        if (this.deniedTimer !== null) window.clearTimeout(this.deniedTimer);
        this.deniedTimer = window.setTimeout(() => {
          if (this.stopped) return;
          if (this.mySeat === null && this.myPending) {
            this.myPending = false;
            this.opts.onChange();
            this.opts.onDenied();
          }
        }, 3000);
      }
    }
  }

  private handleMemberChange(payload: { eventType: string; new: unknown }): void {
    if (this.stopped) return;
    if (payload.eventType !== 'INSERT' && payload.eventType !== 'UPDATE') return;
    const row = payload.new as MemberRow;
    // Cadeira fora de 0..14 no banco não é palco: trata como plateia
    // (e, sendo a minha, dispara o reparo com teto/backoff abaixo).
    const rowSeat = isStageSeat(row.seat) ? row.seat : null;
    const uid = String(row.uid);
    const prev = this.seatByUid.get(uid) ?? null;
    if (uid !== this.opts.profile.uid) {
      // Carência contra queda fantasma (Gabriel, 2026-12-14): cliente
      // antigo/transitório pode zerar a cadeira de quem está sentado
      // (ex.: snapshot do motor piscando durante presente em vídeo).
      // O dono da cadeira repara a própria linha na hora; se o assento
      // voltar dentro da carência, a limpeza é cancelada e ninguém
      // vê a pessoa cair. Descida de verdade continua valendo — só
      // aparece alguns segundos depois.
      if (rowSeat === null && prev !== null) {
        if (!this.pendingSeatClears.has(uid)) {
          const timer = window.setTimeout(() => {
            this.pendingSeatClears.delete(uid);
            if (this.stopped) return;
            this.seatByUid.set(uid, null);
            this.opts.onChange();
          }, 8000);
          this.pendingSeatClears.set(uid, timer);
        }
        return;
      }
      const pending = this.pendingSeatClears.get(uid);
      if (pending !== undefined) {
        window.clearTimeout(pending);
        this.pendingSeatClears.delete(uid);
      }
      this.seatByUid.set(uid, rowSeat);
      if (prev !== rowSeat) this.opts.onChange();
      return;
    }
    this.seatByUid.set(uid, rowSeat);
    // Assento chegou para mim sem eu ter pedido para subir: é assento
    // velho de sessão anterior (o app fechado sem sair limpo deixa a
    // linha com seat no banco). Nunca me puxa para o palco sozinho —
    // apago na origem e continuo na plateia. Só vira subida de verdade
    // quando eu pedi (myPending) ou aceitei um convite (que já chama
    // onGranted pelo próprio caminho do convite/aprovação).
    // Imunidade do UID 1 no banco: se mexeram na minha linha por fora
    // (host ou cliente modificado zerando/movendo meu assento), ignoro e
    // escrevo meu assento de volta. Minhas próprias ações (descer/trocar)
    // mudam mySeat antes da escrita, então o eco do Realtime bate com
    // mySeat e não cai aqui. A migração 023 barra a escrita na origem;
    // isto protege enquanto ela não é aplicada.
    if (this.mySeat !== null && rowSeat !== this.mySeat) {
      this.seatByUid.set(uid, this.mySeat);
      void this.repairMySeatRow();
      return;
    }
    // Banco confirmou minha cadeira: reparo volta ao início.
    if (this.mySeat !== null && rowSeat === this.mySeat) this.resetSeatRepair();
    const wasPending = this.myPending;
    if (rowSeat !== null && !wasPending && this.mySeat === null) {
      this.seatByUid.set(uid, null);
      void this.clearMySeatRow();
      if (prev !== null) this.opts.onChange();
      return;
    }
    this.mySeat = rowSeat;
    if (rowSeat !== null) this.myPending = false;
    if (prev !== rowSeat) this.opts.onChange();
    // Assento chegou: subo no palco (com microfone) — mesmo que o pedido
    // já tenha sido dado como negado por uma entrega fora de ordem do
    // Realtime, ou que a aprovação tenha vindo de outro caminho.
    if (rowSeat !== null && prev !== rowSeat && wasPending) this.opts.onGranted(rowSeat);
  }
}
