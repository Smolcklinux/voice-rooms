import type { RoomInfo } from './types';

const LOCAL_ROOMS_KEY = 'fallou.rooms.local.v1';

/** Salas antigas sem idioma/vibe ganham os valores padrão. */
export function normalizeRoom(r: RoomInfo): RoomInfo {
  return {
    ...r,
    language: r.language ?? 'pt-BR',
    vibe: r.vibe ?? 'Descontraída',
  };
}

function localRooms(): RoomInfo[] {
  try {
    return (JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY) ?? '[]') as RoomInfo[]).map(normalizeRoom);
  } catch {
    return [];
  }
}

function saveLocalRooms(rooms: RoomInfo[]): void {
  localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(rooms));
}

/** Remove a sala do registro local (usado ao excluir a própria sala). */
export function deleteLocalRoom(code: string): void {
  saveLocalRooms(localRooms().filter((r) => r.code !== code));
}

/** Lista salas: tenta a API da Vercel e completa com as salas criadas neste navegador. */
export async function fetchRooms(): Promise<RoomInfo[]> {
  const local = localRooms();
  try {
    const res = await fetch('/api/rooms');
    if (!res.ok) throw new Error('api ' + res.status);
    const data = (await res.json()) as { rooms: RoomInfo[] };
    const apiRooms = (Array.isArray(data.rooms) ? data.rooms : []).map(normalizeRoom);
    const seen = new Set(apiRooms.map((r) => r.code));
    return [...apiRooms, ...local.filter((r) => !seen.has(r.code))].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  } catch {
    return [...local].sort((a, b) => b.createdAt - a.createdAt);
  }
}

/** Registra a sala na API da Vercel (e sempre no fallback local). */
export async function registerRoom(room: RoomInfo): Promise<void> {
  saveLocalRooms([room, ...localRooms().filter((r) => r.code !== room.code)]);
  try {
    await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(room),
    });
  } catch {
    // API indisponível (ex.: dev local sem vercel dev) — o fallback local já salvou.
  }
}

export async function fetchGiftCatalog(): Promise<unknown> {
  try {
    const res = await fetch('/api/gifts');
    if (!res.ok) throw new Error('api ' + res.status);
    return await res.json();
  } catch {
    return null;
  }
}

export async function reportGift(payload: {
  roomCode: string;
  giftId: string;
  fromName: string;
  toName: string;
  price: number;
}): Promise<void> {
  try {
    await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // ranking local continua funcionando mesmo sem a API
  }
}
