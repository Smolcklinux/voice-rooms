import type { RoomInfo } from './types';
import { dominoCountsForFesta, dominoFestaLabel } from './dominoEngine.ts';

/**
 * Aba Jogos da Festa (Gabriel, 2026-12-17): ao lado de Popularidade,
 * uma LISTA rolável só com salas onde jogo ou Cinema está rolando —
 * nunca uma tela de Ludo contra parceiro. Tocar numa sala entra nela.
 *
 * "Rolando" é só o sinal de atividade ao vivo fresco da sala
 * (migração 079: dono/admin reporta Ludo/Cinema/PK a cada 30 s),
 * com gente na sala agora. Tema da sala (Jogos/Filmes) NÃO entra:
 * tema é intenção do dono, não prova de jogo/filme acontecendo.
 * Sem sinal fresco a lista fica vazia, sem fingir confirmação.
 */

/** Janela do sinal de atividade: heartbeat de 30 s, tolera 3 batidas. */
export const ROOM_LIVE_ACTIVITY_FRESH_MS = 90_000;

export type RoomLiveActivity = NonNullable<RoomInfo['liveActivity']>;

export interface RoomGameCinemaKind {
  key: RoomLiveActivity | 'domino';
  /** Selo curto do cartão: "Ludo rolando", "Cinema rolando"... */
  label: string;
  /** Sempre true: só entra atividade confirmada pelo sinal fresco. */
  live: true;
}

const LIVE_LABELS: Record<RoomLiveActivity, string> = {
  ludo: 'Ludo rolando',
  cinema: 'Cinema rolando',
  pk: 'PK rolando',
};

/** Sinal de atividade fresco e válido, ou null (velho/inventado cai). */
export function freshRoomLiveActivity(
  room: Pick<RoomInfo, 'liveActivity' | 'liveActivityAt'>,
  now = Date.now(),
): RoomLiveActivity | null {
  const activity = room.liveActivity;
  if (activity !== 'ludo' && activity !== 'cinema' && activity !== 'pk') return null;
  const at = room.liveActivityAt;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  // Futuro além de 1 min de relógio torto não é frescor.
  if (at - now > 60_000 || now - at > ROOM_LIVE_ACTIVITY_FRESH_MS) return null;
  return activity;
}

/**
 * Esta sala entra na aba Jogos? Só com gente agora E atividade ao
 * vivo fresca. O tema da sala nunca substitui o sinal.
 */
export function roomGameCinemaKind(
  room: Pick<RoomInfo, 'participants' | 'liveActivity' | 'liveActivityAt' | 'domino'>,
  now = Date.now(),
): RoomGameCinemaKind | null {
  // Dominó (090): a verdade vem de domino_festa_list (mesa fresca no
  // servidor), não do sinal 079 — rolando e lobby "Falta 1" entram.
  // Sem a 090, room.domino é null e nada é fingido.
  if (dominoCountsForFesta(room.domino)) {
    const label = dominoFestaLabel(room.domino);
    if (label) return { key: 'domino', label, live: true };
  }
  const people = room.participants;
  if (typeof people !== 'number' || !Number.isFinite(people) || people <= 0) return null;
  const live = freshRoomLiveActivity(room, now);
  if (!live) return null;
  return { key: live, label: LIVE_LABELS[live], live: true };
}

/**
 * Sala suspensa pela moderação (migração 074: banned_until no futuro
 * ou 'infinity')? Mesma regra do portão de entrada do App. Prazo
 * vencido não suspende mais.
 */
export function isRoomSuspended(
  room: Pick<RoomInfo, 'roomBannedUntil'>,
  now = Date.now(),
): boolean {
  return (
    room.roomBannedUntil === 'infinity' ||
    Boolean(room.roomBannedUntil && Date.parse(room.roomBannedUntil) > now)
  );
}

/** Lista da aba Jogos: só jogo/Cinema, mais gente primeiro. */
export function filterGameCinemaRooms<T extends RoomInfo>(rooms: T[], now = Date.now()): T[] {
  return rooms
    .filter((room) => !isRoomSuspended(room, now) && roomGameCinemaKind(room, now) !== null)
    .sort(
      (a, b) =>
        (b.participants ?? 0) - (a.participants ?? 0) || b.createdAt - a.createdAt,
    );
}
