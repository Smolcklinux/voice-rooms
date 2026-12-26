import type { Profile, RoomInfo } from './types';
import { KEYS, store } from './store';
import { loadMyRoom, saveMyRoom } from './profile';
import * as db from './db';
import { applyExtras, saveRoomExtras, type RoomExtras } from './roomExtras';
import {
  OFFICIAL_SEAT_COUNT,
  blockedByClosedOfficialRoom,
  canEnterClosedOfficialRoom,
  isClosedOfficialRoom,
  visibleRooms as filterVisibleRooms,
} from './officialRooms';
import { getSupabase } from './supabase';
import { fetchWithTimeout, withTimeout } from './withTimeout';
import { entryInfoRoom } from './roomPassword';

/**
 * Chamada autenticada às rotas /api (rooms): o servidor exige sessão
 * (Authorization: Bearer, nunca query string) e responde 401 sem ela
 * — chamar sem token era rota morta, e sem timeout a lista de salas
 * podia ficar pendurada numa rede ruim. Sem sessão, nem dispara:
 * devolve null e quem chamou segue pelo caminho local.
 */
async function authedApiFetch(path: string): Promise<Response | null> {
  const sb = getSupabase();
  if (!sb) return null;
  let token: string | undefined;
  try {
    const { data } = await withTimeout(sb.auth.getSession(), 5000);
    token = data.session?.access_token ?? undefined;
  } catch {
    return null;
  }
  if (!token) return null;
  return fetchWithTimeout(
    path,
    { headers: { Authorization: `Bearer ${token}` } },
    8000,
  );
}

/** Salas antigas sem idioma/vibe ganham os valores padrão. */
export function normalizeRoom(r: RoomInfo): RoomInfo {
  const base = applyExtras({
    ...r,
    language: r.language ?? 'pt-BR',
    vibe: r.vibe ?? 'Descontraída',
  });
  // Oficial normalizada em qualquer fonte (banco/API/local):
  // pública, sem senha, 15 cadeiras, sem host de usuário.
  if (!base.officialKind) return base;
  return {
    ...base,
    isPrivate: false,
    hasPassword: false,
    seatCount: OFFICIAL_SEAT_COUNT,
    hostUid: undefined,
    hostName: 'Fallou Oficial',
  };
}

/**
 * Lista visível da Festa: sala comum SEMPRE permanece; oficial só
 * quando aberta pelo comando (fechada some, não é fixada).
 * Helper puro exportado p/ teste de comportamento do fetchRooms.
 */
export function visibleRooms(rooms: RoomInfo[]): RoomInfo[] {
  return filterVisibleRooms(rooms.map(normalizeRoom));
}

function localRooms(): RoomInfo[] {
  return store.getJson<RoomInfo[]>(KEYS.localRooms, []).map(normalizeRoom);
}

function saveLocalRooms(rooms: RoomInfo[]): void {
  store.setJson(KEYS.localRooms, rooms);
}

/**
 * Salas só-locais que podem aparecer: com Supabase configurado, só a
 * MINHA (aguardando reparo para a nuvem) — sala local de outra conta
 * neste aparelho é fantasma (não existe no banco, entrar dá "não
 * encontrada"). Sem Supabase, o modo local é o próprio produto e a
 * lista local inteira vale. Vale para TODOS os caminhos de
 * fetchRooms, inclusive fallback de falha: antes o caminho de erro
 * ressuscitava as fantasmas que o caminho bom já escondia.
 */
function visibleLocalRooms(local: RoomInfo[]): RoomInfo[] {
  if (!db.isSupabaseConfigured()) return local;
  const myCode = loadMyRoom();
  return local.filter((r) => r.code === myCode);
}

/** Remove a sala do registro local (usado ao excluir a própria sala). */
export function deleteLocalRoom(code: string): void {
  saveLocalRooms(localRooms().filter((r) => r.code !== code));
}

/**
 * Lista salas: com Supabase configurado, a lista vem do banco (a mesma em
 * todos os aparelhos); sem ele, tenta a API da Vercel e completa com as
 * salas criadas neste navegador.
 */
export async function fetchRooms(): Promise<RoomInfo[]> {
  const local = localRooms();
  if (db.isSupabaseConfigured()) {
    const online = await db.listRooms();
    if (online) {
      const seen = new Set(online.map((r) => r.code));
      // Sala só-local de outra conta neste aparelho é fantasma: aparece
      // na lista mas não existe no banco e entrar dá "não encontrada"
      // (teste real 2026-12-17, sala Admin). Só a MINHA sala local
      // (aguardando reparo para a nuvem) continua visível.
      return visibleRooms([...online, ...visibleLocalRooms(local).filter((r) => !seen.has(r.code))]).sort(
        (a, b) => b.createdAt - a.createdAt,
      );
    }
    // Supabase falhou — cai para o caminho antigo.
  }
  try {
    const res = await authedApiFetch('/api/rooms');
    if (!res || !res.ok) throw new Error('api ' + (res?.status ?? 'sem sessão'));
    const data = (await res.json()) as { rooms: RoomInfo[] };
    const apiRooms = (Array.isArray(data.rooms) ? data.rooms : []).map(normalizeRoom);
    const seen = new Set(apiRooms.map((r) => r.code));
    return visibleRooms([...apiRooms, ...visibleLocalRooms(local).filter((r) => !seen.has(r.code))]).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  } catch {
    return visibleRooms(visibleLocalRooms(local)).sort((a, b) => b.createdAt - a.createdAt);
  }
}

/** Busca uma sala pelo código (no Supabase quando configurado). */
export async function fetchRoomByCode(
  code: string,
  viewerUid?: string,
): Promise<RoomInfo | null> {
  if (db.isSupabaseConfigured()) {
    const result = await db.getRoomByCodeDetailed(code, viewerUid);
    if (result.status === 'found') return result.room;
    // not-found da RPC (063/064) é definitivo — sala privada
    // alheia ou código inexistente. Cair para API/lista local
    // aqui ressuscitaria sala privada que o servidor escondeu.
    // Só `unavailable` (rede/recusa) segue para o fallback.
    if (result.status === 'not-found') return null;
  }
  const wanted = code.trim().toUpperCase();
  // Fallback sem Supabase: busca por código exato (sala privada não
  // aparece na lista geral da API, só quem tem o código encontra).
  try {
    const res = await authedApiFetch(`/api/rooms?code=${encodeURIComponent(wanted)}`);
    if (res?.ok) {
      const data = (await res.json()) as { rooms: RoomInfo[] };
      const hit = (Array.isArray(data.rooms) ? data.rooms : []).map(normalizeRoom)[0];
      if (hit && !blockedByClosedOfficialRoom(hit, viewerUid)) return hit;
      if (hit) return null;
    }
  } catch {
    // segue para a lista local
  }
  const all = await fetchRooms();
  const local = all.find((r) => r.code.toUpperCase() === wanted) ?? null;
  return local && !blockedByClosedOfficialRoom(local, viewerUid) ? local : null;
}

/**
 * Código/convite/deep-link: sala privada (com ou sem PIN) some da
 * busca comum, mas a porta mínima (room_entry_info) devolve o stub
 * sanitizado para a tela do PIN abrir — ou a sala autorizada
 * completa com dbId (passe, seguidor/convite sem PIN; convite
 * não fura PIN). Sem entry_info, null como antes.
 */
export async function fetchRoomOrEntryStub(
  code: string,
  viewerUid?: string,
): Promise<RoomInfo | null> {
  const found = await fetchRoomByCode(code, viewerUid).catch(() => null);
  if (found) return found;
  const entry = await db.getRoomEntryInfo(code).catch(() => null);
  if (!entry) return null;
  // Stub não ressuscita oficial fechada: código reservado com
  // dono plataforma (0/sem dono) só volta p/ UID 1–3. Sala de
  // usuário pré-101 com dono conhecido segue o caminho do PIN.
  const reserved = ['101', '102', '103'].includes(entry.code.toUpperCase());
  if (reserved && (entry.hostUid === '0' || entry.hostUid === null)
      && !canEnterClosedOfficialRoom(viewerUid)) {
    return null;
  }
  return entryInfoRoom(entry);
}

/** Sala que este usuário já tem (limite de 1 sala por usuário). */
export async function fetchMyRoom(uid: string): Promise<RoomInfo | null> {
  if (db.isSupabaseConfigured()) {
    const mine = await db.getMyRoom(uid);
    if (mine) {
      // A sala da nuvem manda: se o aparelho ainda aponta para outro
      // código (ex.: a "Pudim" 49HBYS, sala fantasma só-local que nunca
      // chegou ao banco), o registro local velho é descartado e a sala
      // fantasma some da lista — sem isso, o celular continuava entrando
      // na sala só-local em vez da sala da nuvem.
      const localCode = store.getString(KEYS.myRoom);
      if (localCode && localCode !== mine.code) {
        deleteLocalRoom(localCode);
        saveMyRoom(mine.code);
      } else if (!localCode) {
        saveMyRoom(mine.code);
      }
      return mine;
    }
  }
  const code = store.getString(KEYS.myRoom);
  if (!code) return null;
  const all = await fetchRooms();
  return all.find((r) => r.code === code) ?? null;
}

/**
 * Conferência fresca da sala antes de entrar (dono/UID 1 também,
 * 2026-12-18): sala só-local/sem dbId não entra direto no erro de
 * voz — tenta reparar para a nuvem aguardado e, se não der,
 * devolve o erro real. Sala conhecida no banco mas leitura
 * indisponível (rede) entra com o objeto atual: quem decide é o
 * token de voz, com código próprio.
 */
export async function fetchRoomFreshForEntry(
  room: RoomInfo,
  profile: Profile,
): Promise<{ room: RoomInfo | null; error?: string }> {
  if (!db.isSupabaseConfigured()) return { room };
  const result = await db.getRoomByCodeDetailed(room.code, profile.uid).catch(
    () => ({ status: 'unavailable' as const }),
  );
  if (result.status === 'found') {
    if (blockedByClosedOfficialRoom(result.room, profile.uid, profile.panelRevokedAt)) {
      return { room: null, error: 'Esta sala oficial está fechada agora.' };
    }
    return { room: result.room };
  }
  // Fechada conhecida não cai p/ entry_info/reparo: comum barra
  // aqui, dono UID 1–3 já voltou no found acima.
  if (isClosedOfficialRoom(room)
      && blockedByClosedOfficialRoom(room, profile.uid, profile.panelRevokedAt)) {
    return { room: null, error: 'Esta sala oficial está fechada agora.' };
  }
  // Ponte 093: autorizado, a porta mínima devolve a sala
  // completa (nome/dono/id) mesmo quando a leitura comum
  // esconde a privada. Sem id fresco nem id conhecido da mesma
  // sala, não finge sala completa: cai para reparo/erro abaixo.
  const entry = await db.getRoomEntryInfo(room.code).catch(() => null);
  if (entry?.authorized && entry.name && (entry.roomId || room.dbId)) {
    return {
      room: normalizeRoom({
        ...room,
        code: entry.code,
        name: entry.name,
        hostUid: entry.hostUid ?? room.hostUid,
        hostName: entry.hostName ?? room.hostName,
        isPrivate: entry.isPrivate,
        hasPassword: entry.hasPassword,
        dbId: entry.roomId ?? room.dbId,
      }),
    };
  }
  const ownRoom = room.hostUid === profile.uid;
  if (result.status === 'not-found') {
    if (ownRoom) {
      const repaired = await repairMyRoom(profile.uid).catch(() => null);
      if (repaired) return { room: repaired };
      return {
        room: null,
        error: 'Sua sala existe só neste aparelho e não consegui gravá-la no servidor agora. Confira a internet e tente de novo; se continuar, resete o ID da sala no painel.',
      };
    }
    return {
      room: null,
      error: 'Esta sala não existe no servidor. Ela pode ter sido apagada ou o ID pode ter mudado; confira na Festa.',
    };
  }
  if (!room.dbId && ownRoom) {
    const repaired = await repairMyRoom(profile.uid).catch(() => null);
    if (repaired) return { room: repaired };
    return {
      room: null,
      error: 'Não consegui conferir nem reparar sua sala no servidor agora. Confira a internet e tente de novo.',
    };
  }
  return { room };
}

/**
 * Registra a sala. Com Supabase, a sala nasce no banco (e volta a sala
 * existente se o usuário já tiver uma). Sem ele, usa a API da Vercel +
 * fallback local como antes.
 * `cloudSaved` diz se a sala está de fato na nuvem: quando o Supabase está
 * configurado mas a gravação falha, a sala fica só neste aparelho — o
 * chamador precisa avisar o usuário em vez de fingir que deu tudo certo.
 * (O POST /api/rooms antigo foi removido: o servidor só validava
 * existência/dono sem gravar nada, a resposta era ignorada e, neste
 * caminho, a sala não estava no banco — chamada morta.)
 */
export async function registerRoom(
  room: RoomInfo,
  profile: Profile,
): Promise<{ room: RoomInfo; existing: boolean; cloudSaved: boolean }> {
  if (db.isSupabaseConfigured()) {
    const created = await db.createRoom(room, profile);
    if (created) {
      saveLocalRooms([created.room, ...localRooms().filter((r) => r.code !== created.room.code)]);
      return { ...created, cloudSaved: true };
    }
    // Supabase falhou — cai para o caminho antigo (só local).
  }
  saveLocalRooms([room, ...localRooms().filter((r) => r.code !== room.code)]);
  return { room, existing: false, cloudSaved: !db.isSupabaseConfigured() };
}

/**
 * Recupera uma sala criada só neste aparelho (localStorage) e grava na nuvem
 * com o MESMO código — é o que salva salas antigas como a "Pudim" 49HBYS do
 * Gabriel, criada quando a gravação no Supabase falhou em silêncio: no
 * aparelho dela a sala existe, em qualquer outro ela não existe.
 * Só repara a sala do próprio usuário (hostUid === uid) e só quando ele não
 * tem nenhuma sala na nuvem. Devolve a sala recuperada ou null.
 */
export async function repairMyRoom(uid: string): Promise<RoomInfo | null> {
  if (!db.isSupabaseConfigured()) return null;
  try {
    const mine = await db.getMyRoom(uid);
    if (mine) return mine;
    const code = loadMyRoom();
    if (!code) return null;
    const local = localRooms().find((r) => r.code === code && r.hostUid === uid);
    if (!local) return null;
    const created = await db.createRoom(local, { uid, name: local.hostName } as Profile);
    if (!created) return null;
    saveLocalRooms([created.room, ...localRooms().filter((r) => r.code !== created.room.code)]);
    return created.room;
  } catch {
    return null;
  }
}

/**
 * Reseta as configurações da sala do usuário: nome/tema/capa voltam ao
 * padrão, mas o ID (código) continua o mesmo para sempre e a
 * privacidade é mantida (sala privada não vira pública). O registro
 * local é atualizado no lugar — apagar o registro fazia a sala privada
 * sumir da lista do próprio dono. `cloudSaved` diz se a nuvem aceitou.
 */
export async function resetRoom(
  room: RoomInfo,
  uid: string,
): Promise<{ room: RoomInfo; cloudSaved: boolean }> {
  const reset: RoomInfo = {
    ...room,
    name: 'Minha sala',
    topic: 'Bate-papo',
    cover: undefined,
    coverUrl: undefined,
    welcomeMessage: undefined,
    participants: 0,
    // isPrivate e code ficam como estão — de propósito.
  };
  saveLocalRooms([reset, ...localRooms().filter((r) => r.code !== reset.code)]);
  if (db.isSupabaseConfigured()) {
    const ok = await db.deleteRoomByCode(room.code, uid);
    return { room: normalizeRoom(reset), cloudSaved: ok };
  }
  return { room: normalizeRoom(reset), cloudSaved: true };
}

/** @deprecated Use resetRoom — a sala nunca é excluída de verdade. */
export async function deleteRoom(code: string, uid: string): Promise<void> {
  const local = localRooms().find((r) => r.code === code);
  if (local) await resetRoom(local, uid);
  else if (db.isSupabaseConfigured()) await db.deleteRoomByCode(code, uid);
}

// Sem reportGift: o POST /api/leaderboard só validava a prova do
// presente sem gravar placar nenhum (o GET agrega gifts_log, que o
// gift_send_server já grava) e a chamada ia sem token, 401 sempre.
// Função fantasma removida junto com a chamada na sala.

/**
 * Sincroniza o perfil editado com o Supabase (quando configurado).
 * Devolve o resultado: quem chama decide avisar/reverter — antes o
 * retorno era descartado e "ocultar idade" afirmava sucesso sem nuvem.
 */
export async function syncProfile(profile: Profile): Promise<db.ProfileSyncResult> {
  try {
    return await db.syncProfileFields(profile);
  } catch (e) {
    // Contrato para quem chama (ex.: ocultar idade, B4): falha/sem rede
    // volta { ok: false }, nunca exceção nem sucesso presumido.
    return { ok: false, error: e instanceof Error ? e.message : 'falha de rede ao salvar na nuvem' };
  }
}

/**
 * Salva as informações da sala editada pelo host.
 * Título/tema/idioma/vibe/privacidade e capa vão para o Supabase quando
 * configurado; anúncio e etiquetas ficam no aparelho (sem coluna no banco).
 * Devolve a sala atualizada (com extras aplicados) e se a nuvem aceitou:
 * antes o retorno era ignorado e a tela mostrava "Salvo!" mesmo quando a
 * gravação na nuvem falhava — a capa "não atualizava" para ninguém.
 */
export async function updateRoomInfo(
  room: RoomInfo,
  uid: string,
  extras: RoomExtras,
): Promise<{ room: RoomInfo; cloudSaved: boolean; error?: string }> {
  saveRoomExtras(room.code, extras);
  if (db.isSupabaseConfigured()) {
    const result = await db.updateRoomDetailed(room, uid);
    if (!result.ok) return { room: normalizeRoom(room), cloudSaved: false, error: result.error };
    // Código certo da nuvem manda no aparelho (divergência era a causa
    // do salvar falhar para sempre).
    const saved = { ...room, code: result.code };
    saveRoomExtras(result.code, extras);
    saveMyRoom(result.code);
    saveLocalRooms([saved, ...localRooms().filter((r) => r.code !== saved.code && r.code !== room.code)]);
    return { room: normalizeRoom(saved), cloudSaved: true };
  }
  // Modo local: atualiza o registro local da sala.
  const local = store.getJson<RoomInfo[]>(KEYS.localRooms, []);
  store.setJson(
    KEYS.localRooms,
    local.map((r) => (r.code === room.code ? { ...r, ...room } : r)),
  );
  return { room: normalizeRoom(room), cloudSaved: true };
}
