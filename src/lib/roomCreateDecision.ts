/** Decisão pura do preflight de criação de sala (correção sala de
 * voz 30/12): só sessão comprovadamente de OUTRO UID barra antes do
 * insert. Sessão null/anônima/sem vínculo (falou_my_uid -> null),
 * erro de rede/RPC ou resposta estranha NÃO barram — quem decide é
 * a RLS do insert, como antes do preflight (usuário novo comum,
 * entrada aberta, não pode regredir). */

export type RoomCreateSession = 'linked' | 'mismatch' | 'unknown';

export function classifyRoomCreateSession(
  myUid: string,
  serverUid: unknown,
  hasError: boolean,
): RoomCreateSession {
  if (hasError) return 'unknown';
  if (serverUid === null || serverUid === undefined || serverUid === '') {
    return 'unknown';
  }
  return String(serverUid) === myUid ? 'linked' : 'mismatch';
}

/** Barra a criação antes do insert só no mismatch comprovado que
 * continua mismatch depois da tentativa de vínculo. */
export function roomCreateBlocked(session: RoomCreateSession): boolean {
  return session === 'mismatch';
}
