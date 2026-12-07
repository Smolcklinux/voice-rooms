import type { Profile } from './types';
import { AVATAR_COLORS, avatarInitial, randomUid } from './types';
import { STARTING_COINS } from './gifts';

const PROFILE_KEY = 'fallou.profile.v1';
const COINS_KEY = 'fallou.coins.v1';
const MY_ROOMS_KEY = 'fallou.myrooms.v1';

/** O avatar é a inicial do nome (1 letra). Perfis antigos com emoji são migrados. */
function normalizeProfile(p: Partial<Profile> & { name?: string }): Profile | null {
  if (!p.uid || !p.name) return null;
  const name = p.name.slice(0, 20);
  return {
    uid: p.uid,
    name,
    avatar: avatarInitial(name),
    color: p.color ?? AVATAR_COLORS[0],
  };
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const p = normalizeProfile(JSON.parse(raw) as Profile);
      if (p) {
        saveProfile(p);
        return p;
      }
    }
  } catch {
    // ignora e cria um novo
  }
  const name = 'Convidado-' + randomUid().slice(0, 4);
  const profile: Profile = {
    uid: randomUid(),
    name,
    avatar: avatarInitial(name),
    color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
  };
  saveProfile(profile);
  return profile;
}

export function saveProfile(p: Profile): void {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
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

export function loadMyRooms(): string[] {
  try {
    return JSON.parse(localStorage.getItem(MY_ROOMS_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export function saveMyRoom(code: string): void {
  const list = loadMyRooms();
  if (!list.includes(code)) {
    list.push(code);
    localStorage.setItem(MY_ROOMS_KEY, JSON.stringify(list));
  }
}
