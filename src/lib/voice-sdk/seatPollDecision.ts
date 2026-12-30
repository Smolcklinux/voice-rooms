/** Decisão pura do poll de cadeiras (correção sala de voz 30/12):
 * funde linhas de room_members no observador quando o Realtime não
 * entrega a troca alheia. Linha ausente só vira descida se o poll
 * provou que lê linhas dos outros (veio pelo menos um outro UID) —
 * poll vazio/só-minha-linha pode ser RLS e não derruba ninguém. */

export interface SeatPollRow {
  uid: number | string;
  seat: number | null;
}

export interface SeatPollUpdate {
  uid: string;
  seat: number | null;
}

function stageSeat(seat: unknown): number | null {
  return typeof seat === 'number' && Number.isInteger(seat) && seat >= 0 && seat <= 14
    ? seat
    : null;
}

export function planSeatPollMerge(
  myUid: string,
  knownSeats: ReadonlyMap<string, number | null>,
  rows: SeatPollRow[],
): SeatPollUpdate[] {
  const updates: SeatPollUpdate[] = [];
  const seenOthers = new Set<string>();
  for (const row of rows) {
    const uid = String(row.uid);
    if (uid === myUid) continue;
    seenOthers.add(uid);
    const seat = stageSeat(row.seat);
    if (!knownSeats.has(uid) || knownSeats.get(uid) !== seat) {
      updates.push({ uid, seat });
    }
  }
  // Descida/saída alheia (linha apagada): só com prova de leitura
  // dos outros; a carência de 8s do SeatStore ainda vale por cima.
  if (seenOthers.size > 0) {
    for (const [uid, seat] of knownSeats) {
      if (uid === myUid || seat === null || seenOthers.has(uid)) continue;
      updates.push({ uid, seat: null });
    }
  }
  return updates;
}
