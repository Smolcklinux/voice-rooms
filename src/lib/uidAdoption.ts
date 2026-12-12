import { KEYS, moveScopedUserData, store } from './store';

/**
 * Adoção local do UID novo depois de uma promoção para ID administrativo
 * (painel /pn, migração 020).
 *
 * A nuvem já foi atualizada de forma atômica pela função SQL; aqui só
 * remapeamos as referências ao UID antigo guardadas NESTE aparelho
 * (DMs enviadas, posts/comentários do Momento, contatos, bloqueios,
 * apelidos, denúncias, visitantes, seguidores de sala, sala local),
 * para a pessoa não "perder" o próprio histórico ao virar staff.
 * Carteira/acessórios são por conta (chave com sufixo do UID) e migram junto.
 */

const UID_FIELDS = new Set([
  'uid',
  'fromUid',
  'toUid',
  'reporterUid',
  'targetUid',
  'visitorUid',
  'visitedUid',
  'hostUid',
  'ownerUid',
  'blockedUid',
  'blockerUid',
  'followerUid',
  'followingUid',
]);

function remapValue(value: unknown, oldUid: string, newUid: string): unknown {
  if (Array.isArray(value)) return value.map((v) => remapValue(v, oldUid, newUid));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] =
        UID_FIELDS.has(key) && String(v) === oldUid ? newUid : remapValue(v, oldUid, newUid);
    }
    return out;
  }
  return value;
}

/** Renomeia a chave oldUid -> newUid num registro (contatos, DMs, não lidas...). */
function remapRecordKey(
  value: unknown,
  oldUid: string,
  newUid: string,
): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!(oldUid in record)) return null;
  const out: Record<string, unknown> = { ...record };
  const moved = out[oldUid];
  delete out[oldUid];
  // Se já existir algo no UID novo, mantém o existente e descarta o velho
  // só quando forem listas de mensagens: junta as duas, em ordem de tempo.
  if (Array.isArray(moved) && Array.isArray(out[newUid])) {
    const merged = [...(out[newUid] as unknown[]), ...moved] as { at?: number }[];
    merged.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    out[newUid] = merged;
  } else if (!(newUid in out)) {
    out[newUid] = moved;
  }
  return out;
}

const RECORD_KEYS = [
  KEYS.contacts,
  KEYS.dmThreads,
  KEYS.unread,
  KEYS.remarks,
  KEYS.visitors,
  KEYS.roomFollowers,
] as const;

const VALUE_KEYS = [
  KEYS.contacts,
  KEYS.follows,
  KEYS.blocked,
  KEYS.remarks,
  KEYS.reports,
  KEYS.moments,
  KEYS.dmThreads,
  KEYS.visitors,
  KEYS.roomFollowers,
  KEYS.localRooms,
] as const;

export function remapLocalUid(oldUid: string, newUid: string): void {
  if (!oldUid || !newUid || oldUid === newUid) return;
  for (const key of RECORD_KEYS) {
    const raw = store.getJson<unknown>(key, null);
    const renamed = remapRecordKey(raw, oldUid, newUid);
    if (renamed) store.setJson(key, renamed);
  }
  for (const key of VALUE_KEYS) {
    const raw = store.getJson<unknown>(key, null);
    if (raw == null) continue;
    store.setJson(key, remapValue(raw, oldUid, newUid));
  }
  moveScopedUserData(oldUid, newUid);
  const used = new Set<string>(store.getJson<string[]>(KEYS.usedUids, []));
  used.add(oldUid);
  used.add(newUid);
  store.setJson(KEYS.usedUids, [...used]);
}
