import type { Profile } from './types';
import { STARTING_COINS } from './gifts';
import { updateAccountProfile } from './auth';

const COINS_KEY = 'fallou.coins.v1';
const MY_ROOM_KEY = 'fallou.myroom.v1';

/** Salva o perfil editado (nome/cor) na conta da sessão. */
export function saveProfile(p: Profile): void {
  updateAccountProfile(p.uid, p);
}

export function loadCoins(): number {
  const raw = localStorage.getItem(COINS_KEY);
  if (raw === null) {
    localStorage.setItem(COINS_KEY, String(STARTING_COINS));
    return STARTING_COINS;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : STARTING_COINS;
}

export function saveCoins(n: number): void {
  localStorage.setItem(COINS_KEY, String(Math.max(0, Math.floor(n))));
}

/* ---------------- limite de 1 sala por usuário ---------------- */

/** Código da única sala que este usuário pode ter (null = nenhuma). */
export function loadMyRoom(): string | null {
  return localStorage.getItem(MY_ROOM_KEY);
}

export function saveMyRoom(code: string): void {
  localStorage.setItem(MY_ROOM_KEY, code);
}

export function clearMyRoom(): void {
  localStorage.removeItem(MY_ROOM_KEY);
}

/** Migração: o formato antigo guardava uma lista de salas. */
export function migrateLegacyMyRooms(): void {
  try {
    const raw = localStorage.getItem('fallou.myrooms.v1');
    if (!raw) return;
    const list = JSON.parse(raw) as string[];
    if (Array.isArray(list) && list.length > 0 && !loadMyRoom()) {
      saveMyRoom(list[list.length - 1]);
    }
    localStorage.removeItem('fallou.myrooms.v1');
  } catch {
    // ignora
  }
}
