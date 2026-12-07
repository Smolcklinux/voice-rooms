import { getSupabase } from '../supabase';
import type { Profile } from '../types';
import type { SeatSignal } from './types';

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
  /** Envia um sinal de assento pelo motor (salas só locais). */
  sendSignal: (msg: SeatSignal) => void;
  /** Assentos 0-7 ocupados agora (para escolher o primeiro livre). */
  occupiedSeats: () => number[];
  /** Assentos 0-7 trancados pelo host. */
  lockedSeats: () => number[];
}

interface SeatRequestRow {
  uid: number;
  display_name: string;
  requested_seat: number | null;
  created_at: string;
}

interface MemberRow {
  uid: number;
  seat: number | null;
}

export function firstFreeSeat(occupied: number[], locked: number[]): number | null {
  for (let seat = 0; seat < 8; seat++) {
    if (!occupied.includes(seat) && !locked.includes(seat)) return seat;
  }
  return null;
}

export class SeatStore {
  requests: SeatRequest[] = [];
  mySeat: number | null = null;
  myPending = false;

  private opts: SeatStoreOptions;
  private seatByUid = new Map<string, number | null>();
  private useSupabase: boolean;
  private channel: { unsubscribe: () => void } | null = null;
  private deniedTimer: number | null = null;
  private stopped = false;

  constructor(opts: SeatStoreOptions) {
    this.opts = opts;
    this.useSupabase = Boolean(opts.roomDbId && getSupabase());
  }

  async start(): Promise<void> {
    if (!this.useSupabase) return;
    const sb = getSupabase();
    const roomId = this.opts.roomDbId;
    if (!sb || !roomId) return;
    try {
      const [{ data: reqs }, { data: members }] = await Promise.all([
        sb.from('seat_requests').select('uid,display_name,requested_seat,created_at').eq('room_id', roomId),
        sb.from('room_members').select('uid,seat').eq('room_id', roomId),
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
      // Entrada sempre como ouvinte: meu assento começa vazio, mesmo que
      // uma sessão anterior tenha deixado um assento gravado no banco
      // (assento velho fazia o usuário aparecer no palco sem microfone e
      // travava o pedido de subida — o assento "já ocupado" bloqueava o
      // requestSeat em silêncio). Os outros mantêm os assentos deles.
      this.mySeat = null;
      this.seatByUid.set(this.opts.profile.uid, null);
      this.opts.onChange();

      this.channel = sb
        .channel(`fallou-seats-${this.opts.roomCode}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'seat_requests', filter: `room_id=eq.${roomId}` },
          (payload) => this.handleRequestChange(payload),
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
    try {
      this.channel?.unsubscribe();
    } catch {
      // ignora
    }
    this.channel = null;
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
    const seat = seatHint ?? firstFreeSeat(this.opts.occupiedSeats(), this.opts.lockedSeats());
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

  /** Assento de outro participante, vindo do motor (PeerJS): espelha na nuvem. */
  async setSeatRemote(uid: string, seat: number | null): Promise<void> {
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
    if (msg.uid !== this.opts.profile.uid) return;
    if (msg.type === 'seat-approved') {
      this.mySeat = msg.seat;
      this.myPending = false;
      this.seatByUid.set(msg.uid, msg.seat);
      this.opts.onChange();
      this.opts.onGranted(msg.seat);
      return;
    }
    // seat-denied
    this.myPending = false;
    this.opts.onChange();
    this.opts.onDenied();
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
      if (uid === this.opts.profile.uid && this.myPending && this.mySeat === null) {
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
    this.seatByUid.set(uid, row.seat);
    if (uid !== this.opts.profile.uid) {
      if (prev !== row.seat) this.opts.onChange();
      return;
    }
    this.mySeat = row.seat;
    if (row.seat !== null) this.myPending = false;
    if (prev !== row.seat) this.opts.onChange();
    // Assento chegou: subo no palco (com microfone) — mesmo que o pedido
    // já tenha sido dado como negado por uma entrega fora de ordem do
    // Realtime, ou que a aprovação tenha vindo de outro caminho.
    if (row.seat !== null && prev !== row.seat) this.opts.onGranted(row.seat);
  }
}
