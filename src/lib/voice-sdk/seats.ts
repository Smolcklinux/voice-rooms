import { getSupabase, uniqueChannelTopic } from '../supabase';
import { isAppOwner } from '../staff';
import type { Profile } from '../types';
import type { SeatInvite, SeatSignal } from './types';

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
 * O motor (LiveKit ou PeerJS) só carrega áudio/vídeo; quem decide o assento
 * é este módulo. A tela lê os pedidos do snapshot do SDK.
 */

export interface SeatRequest {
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
  /** Assentos 0-7 ocupados agora (para escolher o primeiro livre). */
  occupiedSeats: () => number[];
  /** Assentos 0-7 trancados pelo host. */
  lockedSeats: () => number[];
  /** Dono/admin da sala (ou UID 1) pode convidar — não só o dono. */
  canInvite?: () => boolean;
}

interface SeatRequestRow {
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

export function firstFreeSeat(occupied: number[], locked: number[]): number | null {
  // Cadeira 0 é a do dono: nunca entra na escolha automática.
  for (let seat = 1; seat < 15; seat++) {
    if (!occupied.includes(seat) && !locked.includes(seat)) return seat;
  }
  return null;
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
  /** Limpeza externa de cadeira alheia aguardando confirmação (carência). */
  private pendingSeatClears = new Map<string, number>();
  private stopped = false;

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

  async start(): Promise<void> {
    if (!this.useSupabase) return;
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      const [{ data: reqs }, { data: members }, { data: invs }] = await Promise.all([
        sb.from('seat_requests').select('uid,display_name,requested_seat,created_at').eq('room_id', roomId),
        sb.from('room_members').select('uid,seat').eq('room_id', roomId),
        sb.from('seat_invites').select('id,uid,display_name,seat,invited_by_uid,invited_by_name,created_at').eq('room_id', roomId).eq('status', 'pending'),
      ]);
      for (const r of (reqs ?? []) as SeatRequestRow[]) {
        this.requests.push({
          uid: String(r.uid),
          name: r.display_name,
          color: '#a855f7',
          seat: r.requested_seat,
          at: new Date(r.created_at).getTime(),
        });
      }
      for (const m of (members ?? []) as MemberRow[]) {
        this.seatByUid.set(String(m.uid), m.seat);
      }
      for (const v of (invs ?? []) as SeatInviteRow[]) {
        const inv: SeatInvite = {
          id: v.id,
          uid: String(v.uid),
          name: v.display_name,
          color: '#a855f7',
          seat: v.seat,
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
      this.mySeat = null;
      this.seatByUid.set(this.opts.profile.uid, null);
      if (myRow && myRow.seat !== null) {
        void this.clearMySeatRow();
      }
      this.opts.onChange();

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
        .subscribe();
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
    // Sair da sala limpa minha cadeira/convites/pedido na origem: nada
    // de presença fantasma nem cadeira velha esperando na próxima sala.
    void this.clearMySeatRow();
    if (this.useSupabase) {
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
            requested_seat: seat ?? null,
          });
          if (error) throw error;
          return;
        } catch {
          this.useSupabase = false;
        }
      }
    }
    this.opts.sendSignal({
      type: 'seat-request',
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
  async approve(uid: string, seatHint?: number): Promise<void> {
    if (!this.opts.isHost) return;
    const seat = (seatHint && seatHint > 0 ? seatHint : null) ?? firstFreeSeat(this.opts.occupiedSeats(), this.opts.lockedSeats());
    if (seat === null) {
      await this.reject(uid);
      return;
    }
    const req = this.requests.find((r) => r.uid === uid);
    this.requests = this.requests.filter((r) => r.uid !== uid);
    this.seatByUid.set(uid, seat);
    this.opts.onChange();
    if (this.useSupabase) {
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
    // Confirmação também pelo canal de dados do motor (o Realtime pode
    // entregar a exclusão do pedido antes da escrita do assento; sem este
    // sinal, o convidado ficava esperando e nunca subia).
    this.opts.sendSignal({ type: 'seat-approved', uid, seat });
  }

  /** O host recusa o pedido. */
  async reject(uid: string): Promise<void> {
    if (!this.opts.isHost) return;
    if (isAppOwner(uid)) return; // pedido do UID 1 nunca é recusado (imunidade)
    this.requests = this.requests.filter((r) => r.uid !== uid);
    this.opts.onChange();
    if (this.useSupabase) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        try {
          await sb.from('seat_requests').delete().eq('room_id', roomId).eq('uid', Number(uid));
          return;
        } catch {
          this.useSupabase = false;
        }
      }
    }
    this.opts.sendSignal({ type: 'seat-denied', uid });
  }

  // ---------- convite do host para a cadeira ----------

  /** O host convida alguém da plateia para uma cadeira (o convidado decide). */
  async invite(
    target: { uid: string; name: string; avatarUrl?: string; color: string },
    seat?: number,
  ): Promise<void> {
    if (!this.opts.isHost && !this.opts.canInvite?.()) return;
    if (this.sentInvites.some((v) => v.uid === target.uid)) return;
    const inv: SeatInvite = {
      id: `local-${Date.now()}`,
      uid: target.uid,
      name: target.name,
      avatarUrl: target.avatarUrl,
      color: target.color,
      seat: seat ?? null,
      fromUid: this.opts.profile.uid,
      fromName: this.opts.profile.name,
      at: Date.now(),
    };
    if (this.useSupabase) {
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
              seat: seat ?? null,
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
    this.sentInvites.push(inv);
    this.opts.onChange();
    // Salas só locais (ou Supabase fora): o convite viaja pelo motor.
    this.opts.sendSignal({
      type: 'seat-invite',
      uid: target.uid,
      name: target.name,
      avatarUrl: target.avatarUrl,
      color: target.color,
      seat: seat ?? null,
      fromUid: this.opts.profile.uid,
      fromName: this.opts.profile.name,
    });
  }

  /**
   * Aceito o convite do host: subo na cadeira oferecida (ou na primeira
   * livre, se ela já foi ocupada). null = palco cheio, não deu para subir.
   */
  async acceptInvite(id: string): Promise<number | null> {
    const inv = this.invites.find((v) => v.id === id);
    if (!inv) return null;
    const occupied = this.opts.occupiedSeats();
    const locked = this.opts.lockedSeats();
    // Cadeira convidada vale mesmo trancada ou sendo a do dono: quem
    // convidou foi o dono/admin. Só não vale se já ocuparam.
    let seat = inv.seat !== null && !occupied.includes(inv.seat) ? inv.seat : null;
    if (seat === null) seat = firstFreeSeat(occupied, locked);
    if (seat === null) return null;
    this.invites = this.invites.filter((v) => v.id !== id);
    this.opts.onChange();
    if (this.useSupabase) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        try {
          await sb.from('seat_invites').delete().eq('id', id);
        } catch {
          // presença é secundária
        }
      }
    }
    this.opts.sendSignal({ type: 'seat-invite-accepted', uid: this.opts.profile.uid, seat });
    await this.setMySeat(seat);
    // setMySeat só chama onGranted quando havia um pedido pendente; no
    // convite, subo direto aqui (o motor pede o microfone neste momento).
    this.opts.onGranted(seat);
    return seat;
  }

  /** Recuso o convite do host para a cadeira (fico na plateia). */
  async declineInvite(id: string): Promise<void> {
    const inv = this.invites.find((v) => v.id === id);
    if (!inv) return;
    this.invites = this.invites.filter((v) => v.id !== id);
    this.opts.onChange();
    if (this.useSupabase) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        try {
          await sb.from('seat_invites').delete().eq('id', id);
        } catch {
          // ignora
        }
      }
    }
    this.opts.sendSignal({ type: 'seat-invite-declined', uid: this.opts.profile.uid });
  }

  /** O host cancela um convite enviado que ainda aguarda resposta. */
  async cancelInvite(uid: string): Promise<void> {
    if (!this.opts.isHost && !this.opts.canInvite?.()) return;
    const inv = this.sentInvites.find((v) => v.uid === uid);
    if (!inv) return;
    this.sentInvites = this.sentInvites.filter((v) => v.uid !== uid);
    this.opts.onChange();
    if (this.useSupabase) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        try {
          await sb.from('seat_invites').delete().eq('id', inv.id);
        } catch {
          // ignora
        }
      }
    }
    this.opts.sendSignal({ type: 'seat-invite-cancelled', uid });
  }

  /** Eu desço do palco (meu assento volta a ficar livre). */
  async leaveSeat(): Promise<void> {
    if (this.mySeat === null) return;
    this.mySeat = null;
    this.opts.onChange();
    if (this.useSupabase) {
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

  /** Meu assento, vindo do motor (PeerJS): espelha no Supabase. */
  async setMySeat(seat: number | null): Promise<void> {
    if (this.mySeat === seat) return;
    const wasPending = this.myPending;
    this.mySeat = seat;
    this.myPending = false;
    this.seatByUid.set(this.opts.profile.uid, seat);
    this.opts.onChange();
    if (this.useSupabase) {
      const sb = getSupabase();
      const roomId = this.opts.roomDbId;
      if (sb && roomId) {
        try {
          await sb
            .from('room_members')
            .update({ seat, is_speaker: seat !== null })
            .eq('room_id', roomId)
            .eq('uid', Number(this.opts.profile.uid));
        } catch {
          // ignora
        }
      }
    }
    if (seat !== null && wasPending) this.opts.onGranted(seat);
  }

  /** Reescreve meu assento na linha (reparo da imunidade do UID 1). */
  private async repairMySeatRow(): Promise<void> {
    if (!this.useSupabase || this.mySeat === null) return;
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      await sb
        .from('room_members')
        .update({ seat: this.mySeat, is_speaker: true })
        .eq('room_id', roomId)
        .eq('uid', Number(this.opts.profile.uid));
    } catch {
      // ignora — o assento local continua valendo na tela e no áudio
    }
  }

  /** Assento de outro participante, vindo do motor (PeerJS): espelha na nuvem. */
  async setSeatRemote(uid: string, seat: number | null): Promise<void> {
    // O assento do UID 1 só é escrito pelo aparelho dele: espelho de
    // terceiro nunca rebaixa/move o dono do app no banco.
    if (isAppOwner(uid)) return;
    if (this.seatByUid.get(uid) === seat) return;
    this.seatByUid.set(uid, seat);
    this.opts.onChange();
    if (!this.useSupabase) return;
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
        this.seatByUid.delete(uid);
        changed = true;
      }
    }
    if (changed) this.opts.onChange();
  }

  /** Sinal de assento recebido pelo motor (salas só locais). */
  handleSignal(msg: SeatSignal): void {
    if (msg.type === 'seat-request') {
      if (!this.opts.isHost) return;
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
      // O mesmo convite pode chegar pelo Realtime e pelo motor: 1 só por host.
      if (this.invites.some((v) => v.fromUid === msg.fromUid)) return;
      this.invites.push({
        id: `sig-${msg.fromUid}-${Date.now()}`,
        uid: msg.uid,
        name: msg.name,
        avatarUrl: msg.avatarUrl,
        color: msg.color,
        seat: msg.seat,
        fromUid: msg.fromUid,
        fromName: msg.fromName,
        at: Date.now(),
      });
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite-accepted') {
      // Só o host recebe: o convidado aceitou (e já subiu ou vai subir).
      if (!this.opts.isHost) return;
      this.sentInvites = this.sentInvites.filter((v) => v.uid !== msg.uid);
      if (msg.seat !== null && msg.seat !== undefined) {
        this.seatByUid.set(msg.uid, msg.seat);
      }
      this.opts.onChange();
      return;
    }
    if (msg.type === 'seat-invite-declined') {
      if (!this.opts.isHost) return;
      const inv = this.sentInvites.find((v) => v.uid === msg.uid);
      this.sentInvites = this.sentInvites.filter((v) => v.uid !== msg.uid);
      this.opts.onChange();
      if (inv) this.opts.onInviteDeclined?.(inv.uid, inv.name);
      return;
    }
    if (msg.type === 'seat-invite-cancelled') {
      if (msg.uid !== this.opts.profile.uid) return;
      this.invites = this.invites.filter((v) => v.uid !== msg.uid);
      this.opts.onChange();
      return;
    }
    if (msg.uid !== this.opts.profile.uid) return;
    if (msg.type === 'seat-approved') {
      this.mySeat = msg.seat;
      this.myPending = false;
      this.seatByUid.set(msg.uid, msg.seat);
      this.opts.onChange();
      this.opts.onGranted(msg.seat);
      return;
    }
    // seat-denied (o UID 1 ignora: ele sobe direto, sem aprovação)
    if (isAppOwner(this.opts.profile.uid)) return;
    this.myPending = false;
    this.opts.onChange();
    this.opts.onDenied();
  }

  private handleInviteChange(payload: { eventType: string; new: unknown; old: unknown }): void {
    if (this.stopped) return;
    if (payload.eventType === 'INSERT') {
      const row = payload.new as SeatInviteRow;
      const inv: SeatInvite = {
        id: row.id,
        uid: String(row.uid),
        name: row.display_name,
        color: '#a855f7',
        seat: row.seat,
        fromUid: String(row.invited_by_uid),
        fromName: row.invited_by_name,
        at: new Date(row.created_at).getTime(),
      };
      // O mesmo convite pode ter chegado antes pelo motor (id sig-...):
      // troca o id pelo da linha, em vez de duplicar.
      const dup = this.invites.findIndex((v) => v.uid === inv.uid && v.fromUid === inv.fromUid);
      if (inv.uid === this.opts.profile.uid) {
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
    if (payload.eventType === 'INSERT') {
      const row = payload.new as SeatRequestRow & { display_name: string };
      if (!this.requests.some((r) => r.uid === String(row.uid))) {
        this.requests.push({
          uid: String(row.uid),
          name: row.display_name,
          color: '#a855f7',
          seat: row.requested_seat ?? null,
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
      // Meu pedido sumiu sem assento: foi recusado (a aprovação escreve
      // o assento em room_members antes de apagar o pedido; se o assento
      // chegar em até 3 s, não é recusa — o Realtime pode entregar a
      // exclusão antes da escrita do assento numa rede lenta).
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
      if (row.seat === null && prev !== null) {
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
      this.seatByUid.set(uid, row.seat);
      if (prev !== row.seat) this.opts.onChange();
      return;
    }
    this.seatByUid.set(uid, row.seat);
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
    if (this.mySeat !== null && row.seat !== this.mySeat) {
      this.seatByUid.set(uid, this.mySeat);
      void this.repairMySeatRow();
      return;
    }
    const wasPending = this.myPending;
    if (row.seat !== null && !wasPending && this.mySeat === null) {
      this.seatByUid.set(uid, null);
      void this.clearMySeatRow();
      if (prev !== null) this.opts.onChange();
      return;
    }
    this.mySeat = row.seat;
    if (row.seat !== null) this.myPending = false;
    if (prev !== row.seat) this.opts.onChange();
    // Assento chegou: subo no palco (com microfone) — mesmo que o pedido
    // já tenha sido dado como negado por uma entrega fora de ordem do
    // Realtime, ou que a aprovação tenha vindo de outro caminho.
    if (row.seat !== null && prev !== row.seat && wasPending) this.opts.onGranted(row.seat);
  }
}
