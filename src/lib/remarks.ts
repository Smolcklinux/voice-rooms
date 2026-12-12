import { KEYS, store } from './store';
import * as db from './db';

/**
 * Apelidos (observações) que EU dou para outros usuários — visíveis só
 * para mim. O apelido aparece no lugar do nome nas listas, no chat, nas
 * bolhas do Planeta e no perfil, com o nome original pequeno embaixo.
 *
 * Persistência: local na hora + tabela Supabase `user_remarks`
 * (owner_uid, target_uid, remark) quando configurado (best-effort).
 * Sem a migração, funciona só neste aparelho sem quebrar nada.
 */

export interface Remark {
  uid: string;
  remark: string;
  at: number;
}

const MAX_REMARK = 20;

function loadAll(): Record<string, Remark> {
  return store.getJson<Record<string, Remark>>(KEYS.remarks, {});
}

/** Todos os apelidos de uma vez (listas: evita reparsear o JSON por item). */
export function loadRemarks(): Record<string, Remark> {
  return loadAll();
}

export function getRemark(uid: string): string | null {
  const r = loadAll()[uid];
  const clean = (r?.remark ?? '').trim();
  return clean ? clean : null;
}

/** Nome a exibir: apelido quando definido, senão o nome original. */
export function displayName(uid: string, name: string): string {
  return getRemark(uid) ?? name;
}

/** Nome original (só quando há apelido — para mostrar pequeno embaixo). */
export function originalName(uid: string, name: string): string | null {
  return getRemark(uid) ? name : null;
}

/** Salva o apelido (vazio = remove). Local na hora + nuvem best-effort. */
export async function setRemark(uid: string, remark: string, myUid: string): Promise<void> {
  const clean = remark.trim().slice(0, MAX_REMARK);
  const all = loadAll();
  if (!clean) delete all[uid];
  else all[uid] = { uid, remark: clean, at: Date.now() };
  store.setJson(KEYS.remarks, all);
  if (clean) await db.setRemarkOnCloud(myUid, uid, clean);
  else await db.removeRemarkOnCloud(myUid, uid);
}

/** Remove o apelido (local + nuvem). */
export async function removeRemark(uid: string, myUid: string): Promise<void> {
  const all = loadAll();
  delete all[uid];
  store.setJson(KEYS.remarks, all);
  await db.removeRemarkOnCloud(myUid, uid);
}

/** Puxa os apelidos da nuvem e mescla com os locais. */
export async function refreshRemarksFromCloud(myUid: string): Promise<void> {
  const cloud = await db.listRemarksOnCloud(myUid);
  if (!cloud) return;
  const all = loadAll();
  for (const r of cloud) {
    const clean = r.remark.trim().slice(0, MAX_REMARK);
    if (clean) all[r.uid] = { uid: r.uid, remark: clean, at: Date.now() };
  }
  store.setJson(KEYS.remarks, all);
}
