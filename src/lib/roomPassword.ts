import type { RoomInfo } from './types';

/**
 * Senha de sala de 4 dígitos (pedido do Gabriel, 2026-12-16): se o dono
 * colocar senha, outro usuário só entra com a senha que o dono criou.
 * A senha nunca vive no cliente: o hash fica no servidor (migração 057)
 * e a conferência é por RPC. Aqui só a regra pura de quem precisa digitar.
 */
export function sanitizeRoomPin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function isValidRoomPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

/** Dono da sala e UID 1 (imunidade) entram direto; os demais digitam. */
export function needsRoomPassword(
  room: Pick<RoomInfo, 'hasPassword' | 'hostUid'>,
  uid: string | undefined,
): boolean {
  if (!room.hasPassword) return false;
  if (uid === '1') return false;
  if (uid && room.hostUid && uid === room.hostUid) return false;
  return true;
}

/**
 * Balão de presente nunca anuncia nem abre sala privada/com senha
 * (lote 1, 2026-12-16): anunciar vazaria quem está onde e o código
 * clicável ofereceria a tela de senha de sala fechada a qualquer um.
 * Dono e UID 1 (imunidade) continuam entrando direto pelo balão.
 */
export function isRoomAnnounceable(
  room: Pick<RoomInfo, 'isPrivate' | 'hasPassword'>,
): boolean {
  return !room.isPrivate && !room.hasPassword;
}

export function canOpenRoomFromBalloon(
  room: Pick<RoomInfo, 'isPrivate' | 'hasPassword' | 'hostUid'>,
  uid: string | undefined,
): boolean {
  if (uid === '1') return true;
  if (uid && room.hostUid && uid === room.hostUid) return true;
  return isRoomAnnounceable(room);
}
