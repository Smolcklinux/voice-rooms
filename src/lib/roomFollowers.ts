import { KEYS, store } from './store';
import * as db from './db';
import type { Contact } from './social';

/**
 * Seguir a sala / membros da sala (migração 014).
 * Item 53 (check-up 2026-12-16): sala com nuvem confirma lá primeiro e só
 * depois grava o espelho local — a tela nunca mostra sucesso antes da
 * hora. Sala só local (sem dbId) tem o registro local como o oficial.
 */

type RoomFollowersState = Record<string, Contact[]>;

function loadAll(): RoomFollowersState {
  return store.getJson<RoomFollowersState>(KEYS.roomFollowers, {});
}

function saveAll(state: RoomFollowersState): void {
  store.setJson(KEYS.roomFollowers, state);
}

export function loadRoomFollowersLocal(roomCode: string): Contact[] {
  return loadAll()[roomCode] ?? [];
}

export function isFollowingRoom(roomCode: string, myUid: string): boolean {
  return loadRoomFollowersLocal(roomCode).some((c) => c.uid === myUid);
}

/** Segue a sala: true só depois de confirmar (nuvem quando há dbId). */
export async function followRoom(
  roomCode: string,
  roomDbId: string | undefined,
  me: Contact,
): Promise<boolean> {
  if (roomDbId && !(await db.followRoomOnCloud(roomDbId, me.uid))) return false;
  const all = loadAll();
  const list = all[roomCode] ?? [];
  if (!list.some((c) => c.uid === me.uid)) {
    all[roomCode] = [...list, me];
    saveAll(all);
  }
  return true;
}

/** Deixa de seguir a sala: true só depois de confirmar (nuvem quando há dbId). */
export async function unfollowRoom(
  roomCode: string,
  roomDbId: string | undefined,
  myUid: string,
): Promise<boolean> {
  if (roomDbId && !(await db.unfollowRoomOnCloud(roomDbId, myUid))) return false;
  const all = loadAll();
  all[roomCode] = (all[roomCode] ?? []).filter((c) => c.uid !== myUid);
  saveAll(all);
  return true;
}

/** Puxa os membros da nuvem (quando configurada) e mescla com os locais. */
export async function refreshRoomFollowersFromCloud(
  roomCode: string,
  roomDbId: string | undefined,
): Promise<Contact[] | null> {
  if (!roomDbId) return null;
  const cloud = await db.listRoomFollowersOnCloud(roomDbId);
  if (!cloud) return null;
  const local = loadRoomFollowersLocal(roomCode);
  const map = new Map<string, Contact>();
  for (const c of [...local, ...cloud]) map.set(c.uid, c);
  const merged = [...map.values()];
  const all = loadAll();
  all[roomCode] = merged;
  saveAll(all);
  return merged;
}
