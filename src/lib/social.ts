import { KEYS, store } from './store';
import { randomUid, type Gender, type Language } from './types';
import { bubbleTransitionExpiry, findAccessory, isNeverExpiringBubble, isTimedCategory, LEVEL_TIMED_DAYS, petItemsByIds, sanitizeFrameForUid } from './accessories';
import * as db from './db';
import { loadSessionProfile } from './auth';
import { notifyUser } from './push';
import { isAppOwner } from './staff';
import { MAX_WALLET_BALANCE, crystalsSpentTodayCount, recordLedger } from './economy';
import {
  isInvalidPendingStory,
  isMomentClientId,
  isOtherAccountPending,
  isPendingDuplicatedInCloud,
  isPendingMoment,
  isPermanentMomentFailureKind,
  isValidPendingMomentDelete,
  newMomentClientId,
  pendingMomentDeleteKey,
  upsertPendingMomentDelete,
  type MomentCloudFailureKind,
  type PendingMomentDelete,
} from './momentSync';
import { safeAudioUrl, safeImageUrl, safeMomentMediaUrl, safeStoryPhotoUrl, safeVideoUrl } from './wireGuard';

export { momentCloudFailureMessage, type MomentCloudFailureKind } from './momentSync';

/**
 * Camada social local do Fallou Chat Voice (Parte 3).
 *
 * Tudo aqui é local-first: funciona sem Supabase (localStorage) e, quando
 * o Supabase está configurado, espelha o que dá para a nuvem em
 * best-effort (ver src/lib/db.ts) sem nunca quebrar o app.
 *
 * REGRA DE OURO: nenhum usuário falso. Contatos só existem quando o
 * usuário realmente os encontrou (numa sala, seguindo, presente ou
 * busca no Supabase). Listas vazias mostram estado vazio honesto.
 */

/* ---------------- contatos conhecidos ---------------- */

export interface Contact {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  /** XP conhecido (quando veio do Supabase ou do perfil). */
  xp?: number;
  /** Gênero (só quando o usuário informou). */
  gender?: Gender;
  language?: Language;
  interests?: string[];
  vibe?: string;
  /** Criação da conta (para a aba Novatos do Planeta). */
  createdAt?: number;
  /** Fotos de capa do perfil (até 3). */
  coverPhotos?: string[];
  /** Assinatura do perfil. */
  bio?: string;
  petId?: string;
  /** Itens vestidos no pet dela (Estúdio, migração 040). */
  petEquipped?: string[];
  /** Aura/humor do pet dela (Estúdio, migração 040). */
  petAura?: string;
  petDisplayId?: string;
  age?: number;
  hideAge?: boolean;
  country?: string;
  /** Tags do perfil. */
  tags?: string[];
  /** Administrador (UID 1–50). */
  isAdmin?: boolean;
  /** Moldura de avatar vestida (migração 015 — vem da nuvem). */
  frameId?: string;
  /** Balão de chat vestido (migração 015 — vem da nuvem). */
  bubbleId?: string;
  /** TAG escolhida para exibir (migração 016 — vem da nuvem). null = automática. */
  displayTag?: string | null;
  /** Selo Fallou Star válido até (epoch ms, migração 042) — visível para os outros. */
  starUntil?: number;
  /** Última remoção de foto pela staff (epoch ms, migração 020). Com
   * avatar ausente, é a ordem de limpar a foto do cache local. */
  photoRemovedAt?: number;
  /** Banimento ativo conhecido da nuvem: fora do Planeta. */
  banned?: boolean;
  /** Aceite de termos conhecido da nuvem (completude do cadastro). */
  termsAcceptedAt?: number;
  /** Sala onde a pessoa está agora (quando conhecida) — para entrar nela. */
  roomCode?: string;
  roomName?: string;
  roomTopic?: string;
}

function allContacts(): Record<string, Contact> {
  return store.getJson<Record<string, Contact>>(KEYS.contacts, {});
}

export function listKnownContacts(): Contact[] {
  return Object.values(allContacts()).sort((a, b) =>
    a.name.localeCompare(b.name, 'pt-BR'),
  );
}

export function getContact(uid: string): Contact | null {
  return allContacts()[uid] ?? null;
}

/**
 * Registra alguém que o usuário encontrou de verdade (sala, presente, busca).
 * Foto: por padrão, campo ausente = "não sei" e o cache fica. Mas foto
 * REMOVIDA (photoRemovedAt sem avatar) e contato vindo da nuvem
 * (authoritativePhoto) mandam limpar: antes o merge `?? prev` fazia a
 * foto removida pela staff viver para sempre no cache deste aparelho
 * (Planeta/DM mostravam a foto que o painel tinha tirado).
 */
export function recordContact(
  c: Contact,
  opts?: { authoritativePhoto?: boolean },
): Contact | null {
  if (!c.uid || !c.name) return null;
  const all = allContacts();
  const prev = all[c.uid];
  const photoRemoved = Boolean(c.photoRemovedAt) && !c.avatarUrl;
  const clearPhoto = photoRemoved || opts?.authoritativePhoto === true;
  all[c.uid] = {
    uid: c.uid,
    name: c.name,
    color: c.color || prev?.color || '#8b5cf6',
    avatarUrl: clearPhoto ? c.avatarUrl : (c.avatarUrl ?? prev?.avatarUrl),
    xp: c.xp ?? prev?.xp,
    gender: c.gender ?? prev?.gender,
    language: c.language ?? prev?.language,
    interests: c.interests ?? prev?.interests,
    vibe: c.vibe ?? prev?.vibe,
    createdAt: c.createdAt ?? prev?.createdAt,
    // Estes campos eram descartados aqui: a moldura e o balão que vieram
    // da nuvem sumiam do contato local — e a DM do outro lado nunca
    // mostrava o balão dele (Mensagem usa contact.bubbleId), nem a lista
    // mostrava a moldura. Preservar quando vierem, manter o anterior
    // quando não vierem.
    coverPhotos: clearPhoto ? (c.coverPhotos ?? []) : (c.coverPhotos ?? prev?.coverPhotos),
    bio: c.bio ?? prev?.bio,
    // Pet/idade/país também precisam sobreviver ao contato local: sem o
    // petId, o filtro "Mesmo Pet" do Planeta nunca encontrava ninguém
    // fora da consulta ao vivo da nuvem.
    petId: c.petId ?? prev?.petId,
    petEquipped: c.petEquipped ?? prev?.petEquipped,
    petAura: c.petAura ?? prev?.petAura,
    petDisplayId: c.petDisplayId ?? prev?.petDisplayId,
    age: c.age ?? prev?.age,
    hideAge: c.hideAge ?? prev?.hideAge,
    country: c.country ?? prev?.country,
    tags: c.tags ?? prev?.tags,
    isAdmin: c.isAdmin ?? prev?.isAdmin,
    frameId: sanitizeFrameForUid(c.uid, c.frameId ?? prev?.frameId, { petId: c.petId ?? prev?.petId }),
    bubbleId: c.bubbleId ?? prev?.bubbleId,
    displayTag: c.displayTag ?? prev?.displayTag,
    // Fallou Star acompanha o contato (A5): antes era descartado aqui e
    // a estrela sumia de DM/listas. Contato da nuvem (authoritative)
    // sem estrela = expirada/inexistente e limpa o cache; contato de
    // sala sem o dado preserva a estrela ainda válida que já tínhamos.
    starUntil:
      c.starUntil !== undefined
        ? c.starUntil > Date.now()
          ? c.starUntil
          : undefined
        : opts?.authoritativePhoto === true
          ? undefined
          : prev?.starUntil && prev.starUntil > Date.now()
            ? prev.starUntil
            : undefined,
    photoRemovedAt: c.photoRemovedAt ?? prev?.photoRemovedAt,
    banned: c.banned ?? prev?.banned,
    termsAcceptedAt: c.termsAcceptedAt ?? prev?.termsAcceptedAt,
    roomCode: c.roomCode ?? prev?.roomCode,
    roomName: c.roomName ?? prev?.roomName,
    roomTopic: c.roomTopic ?? prev?.roomTopic,
  };
  store.setJson(KEYS.contacts, all);
  return all[c.uid];
}

/** Contato lido da nuvem (profiles): a foto da nuvem é a verdade,
 * inclusive quando é "sem foto" — limpa o cache local na hora. */
export function recordCloudContact(c: Contact): Contact | null {
  return recordContact(c, { authoritativePhoto: true });
}

/**
 * Apaga do cache local contatos fantasma: UID comum que a nuvem
 * confirmou não existir em profiles (ex.: PUDIM UID100001 gravado
 * por alocação local antiga; o dono real é o UID 1). Sem a purga,
 * o fantasma voltava por Mensagem/Festa/busca mesmo fora do
 * Planeta. Só UID comum (>=100000): staff 1–50 nunca é purgado por
 * esta conferência. Histórico de DM/follows não é tocado.
 */
export function purgeGhostContacts(uids: string[]): void {
  const ghosts = uids.filter((uid) => Number(uid) >= 100000);
  if (ghosts.length === 0) return;
  const all = allContacts();
  let changed = false;
  for (const uid of ghosts) {
    if (all[uid]) {
      delete all[uid];
      changed = true;
    }
  }
  if (changed) store.setJson(KEYS.contacts, all);
}

/**
 * Apaga a foto de um usuário de TODOS os caches locais deste aparelho
 * (contatos, seguindo/seguidores, bloqueados). Chamado pelo
 * painel /pn logo depois de remover: sem isto, a foto continuava na
 * DM/Planeta de quem removeu, mesmo com a nuvem já zerada.
 */
export function purgeContactPhoto(uid: string): void {
  const all = allContacts();
  if (all[uid]) {
    all[uid] = { ...all[uid], avatarUrl: undefined, coverPhotos: [], photoRemovedAt: Date.now() };
    store.setJson(KEYS.contacts, all);
  }
  const follows = loadFollows();
  const strip = (list: Contact[]) =>
    list.map((c) => (c.uid === uid ? { ...c, avatarUrl: undefined, coverPhotos: [] } : c));
  saveFollows({ ...follows, following: strip(follows.following), followers: strip(follows.followers) });
  saveBlocked(
    loadBlocked().map((b) => (b.uid === uid ? { ...b, avatarUrl: undefined } : b)),
  );
  // Visitantes removidos: apaga espelho antigo deste aparelho.
  store.remove(KEYS.visitors);
}

/* ---------------- follows ---------------- */

export interface FollowState {
  following: Contact[];
  followers: Contact[];
  /** Lápides de unfollow/bloqueio (uid -> quando): a nuvem atrasada
   * (delete que falhou) não ressuscita quem a pessoa deixou de seguir.
   * A lápide sai quando a nuvem confirma a ausência ou ao seguir de novo. */
  unfollowed?: Record<string, number>;
  /** Follows locais ainda sem confirmação da nuvem (uid -> quando):
   * sobrevivem ao refresh; follow local antigo sem pendência e fora
   * da nuvem foi desfeito (neste ou noutro aparelho) e não volta. */
  pendingFollowing?: Record<string, number>;
}

export function loadFollows(): FollowState {
  const raw = store.getJson<FollowState>(KEYS.follows, { following: [], followers: [] });
  const cleanMap = (v: unknown): Record<string, number> => {
    if (!v || typeof v !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
    }
    return out;
  };
  return {
    following: Array.isArray(raw.following) ? raw.following : [],
    followers: Array.isArray(raw.followers) ? raw.followers : [],
    unfollowed: cleanMap(raw.unfollowed),
    pendingFollowing: cleanMap(raw.pendingFollowing),
  };
}

function saveFollows(s: FollowState): void {
  store.setJson(KEYS.follows, s);
}

export function isFollowing(uid: string): boolean {
  return loadFollows().following.some((c) => c.uid === uid);
}

export function isFollower(uid: string): boolean {
  return loadFollows().followers.some((c) => c.uid === uid);
}

export function isFriend(uid: string): boolean {
  return isFollowing(uid) && isFollower(uid);
}

/** Segue alguém: registra local na hora e espelha no Supabase quando configurado. */
export async function followUser(c: Contact, myUid: string): Promise<void> {
  if (isFollowing(c.uid)) return; // já segue: sem push repetido (S16)
  const clean = recordContact(c) ?? c;
  const s = loadFollows();
  // Seguir de novo apaga a lápide do unfollow anterior.
  if (s.unfollowed) delete s.unfollowed[c.uid];
  s.pendingFollowing = { ...(s.pendingFollowing ?? {}), [c.uid]: Date.now() };
  if (!s.following.some((x) => x.uid === c.uid)) {
    s.following = [...s.following, clean];
  }
  saveFollows(s);
  const confirmed = await db.followOnCloud(myUid, c.uid);
  if (confirmed) {
    const after = loadFollows();
    if (after.pendingFollowing) {
      delete after.pendingFollowing[c.uid];
      saveFollows(after);
    }
  }
  // Push (item 10): avisa quem foi seguido (best-effort, nunca trava o seguir).
  const myName = loadSessionProfile()?.name ?? 'Alguém';
  void notifyUser(c.uid, myUid, 'follow', { actorName: myName });
}

/** Deixa de seguir: atualiza local na hora e espelha no Supabase quando configurado. */
export async function unfollowUser(uid: string, myUid: string): Promise<void> {
  const s = loadFollows();
  s.following = s.following.filter((x) => x.uid !== uid);
  if (s.pendingFollowing) delete s.pendingFollowing[uid];
  // Lápide: mesmo se o delete na nuvem falhar/atrasar, o refresh não
  // ressuscita este follow. Sai quando a nuvem confirmar a ausência.
  s.unfollowed = { ...(s.unfollowed ?? {}), [uid]: Date.now() };
  saveFollows(s);
  await db.unfollowOnCloud(myUid, uid);
}

/** Puxa as relações da nuvem (quando configurado) e mescla com as locais. */
export async function refreshFollowsFromCloud(myUid: string): Promise<FollowState | null> {
  const cloud = await db.listFollowsOnCloud(myUid);
  if (!cloud) return null;
  const local = loadFollows();
  const blocked = loadBlockedUids();
  // A nuvem manda (item 74): a união local+nuvem ressuscitava unfollow
  // feito aqui (delete atrasado) e em outro aparelho. Local só entra
  // se for follow pendente de confirmação; lápide de unfollow e
  // bloqueio sempre vencem a nuvem atrasada.
  const cloudFollowingUids = new Set(cloud.following.map((c) => c.uid));
  const unfollowed = { ...(local.unfollowed ?? {}) };
  for (const uid of Object.keys(unfollowed)) {
    if (!cloudFollowingUids.has(uid)) delete unfollowed[uid];
  }
  const pendingFollowing = { ...(local.pendingFollowing ?? {}) };
  for (const uid of Object.keys(pendingFollowing)) {
    if (cloudFollowingUids.has(uid) || unfollowed[uid] || blocked.has(uid)) {
      delete pendingFollowing[uid];
    }
  }
  const followingMap = new Map<string, Contact>();
  for (const c of cloud.following) {
    if (!blocked.has(c.uid) && !unfollowed[c.uid]) followingMap.set(c.uid, c);
  }
  for (const c of local.following) {
    if (pendingFollowing[c.uid] && !blocked.has(c.uid) && !unfollowed[c.uid]) {
      followingMap.set(c.uid, c);
    }
  }
  const followersMap = new Map<string, Contact>();
  for (const c of cloud.followers) {
    if (!blocked.has(c.uid)) followersMap.set(c.uid, c);
  }
  const next: FollowState = {
    following: [...followingMap.values()],
    followers: [...followersMap.values()],
    unfollowed,
    pendingFollowing,
  };
  saveFollows(next);
  for (const c of [...next.following, ...next.followers]) recordCloudContact(c);
  return next;
}

/**
 * Contagens de seguindo/seguidores de um usuário.
 * - Nuvem (quando configurado): contagens reais da tabela follows.
 * - Local: só conhecemos as NOSSAS relações — para o próprio usuário,
 *   devolve os tamanhos das listas locais; para outro usuário, devolve
 *   null (o perfil mostra "—" com a nota de que faltam os dados).
 */
export async function getFollowCounts(
  uid: string,
  myUid?: string,
): Promise<{ following: number; followers: number } | null> {
  const cloud = await db.followCountsOnCloud(uid);
  if (cloud) return cloud;
  if (myUid && uid === myUid) {
    const s = loadFollows();
    return { following: s.following.length, followers: s.followers.length };
  }
  return null;
}

/* ---------------- bloqueio (Parte 5) ---------------- */

export interface BlockedUser {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  at: number;
}

export function loadBlocked(): BlockedUser[] {
  const list = store.getJson<BlockedUser[]>(KEYS.blocked, []);
  // Imunidade do UID 1: bloqueio antigo contra o dono do app é ignorado
  // (ele nunca some da sala/chat de quem o bloqueou antes da regra).
  return (Array.isArray(list) ? list : []).filter((b) => !isAppOwner(b.uid));
}

function saveBlocked(list: BlockedUser[]): void {
  store.setJson(KEYS.blocked, list);
}

export function loadBlockedUids(): Set<string> {
  return new Set(loadBlocked().map((b) => b.uid));
}

export function isBlocked(uid: string): boolean {
  if (isAppOwner(uid)) return false; // o dono do app não pode ser bloqueado
  return loadBlockedUids().has(uid);
}

/**
 * Bloqueia alguém: some das bolhas do Planeta, da busca, das listas, do
 * feed Momento e das mensagens; não pode entrar na minha sala nem ver
 * meus posts. Bloquear também desfaz o seguir (nos dois sentidos, na
 * visão local). Espelha na nuvem quando configurado (best-effort).
 */
export async function blockUser(c: Contact, myUid: string): Promise<void> {
  // Imunidade do UID 1: bloquear o dono do app não faz nada (nem local,
  // nem na nuvem) — ele não some da sala nem é barrado na porta dela.
  if (isAppOwner(c.uid)) return;
  recordContact(c);
  const list = loadBlocked();
  if (!list.some((b) => b.uid === c.uid)) {
    saveBlocked([
      ...list,
      { uid: c.uid, name: c.name, color: c.color, avatarUrl: c.avatarUrl, at: Date.now() },
    ]);
  }
  // Desfaz o seguir nos dois sentidos (visão local) + lápide, para o
  // refresh não ressuscitar o follow se o delete na nuvem atrasar.
  const s = loadFollows();
  s.following = s.following.filter((x) => x.uid !== c.uid);
  s.followers = s.followers.filter((x) => x.uid !== c.uid);
  if (s.pendingFollowing) delete s.pendingFollowing[c.uid];
  s.unfollowed = { ...(s.unfollowed ?? {}), [c.uid]: Date.now() };
  saveFollows(s);
  await db.unfollowOnCloud(myUid, c.uid);
  await db.blockOnCloud(myUid, c.uid);
}

/** Desbloqueia alguém (local + nuvem). */
export async function unblockUser(uid: string, myUid: string): Promise<void> {
  saveBlocked(loadBlocked().filter((b) => b.uid !== uid));
  await db.unblockOnCloud(myUid, uid);
}

/** Puxa os bloqueios da nuvem e mescla com os locais. */
export async function refreshBlockedFromCloud(myUid: string): Promise<BlockedUser[] | null> {
  const cloud = await db.listBlockedOnCloud(myUid);
  if (!cloud) return null;
  const map = new Map<string, BlockedUser>();
  for (const b of loadBlocked()) map.set(b.uid, b);
  for (const c of cloud) {
    if (isAppOwner(c.uid)) continue; // bloqueio contra o UID 1 não volta da nuvem
    const prev = map.get(c.uid);
    // Atualiza também quem já estava: foto removida pela staff (ou
    // trocada) não fica congelada no retrato do bloqueio.
    map.set(c.uid, {
      uid: c.uid,
      name: c.name,
      color: c.color,
      avatarUrl: c.avatarUrl,
      at: prev?.at ?? Date.now(),
    });
    recordCloudContact(c);
  }
  const next = [...map.values()].sort((a, b) => b.at - a.at);
  saveBlocked(next);
  return next;
}

/* ---------------- busca por nome ou UID ---------------- */

/**
 * Busca usuários reais por nome ou UID numérico (campo único "Search Name/UID").
 * - Supabase configurado: busca na tabela profiles (nome parcial ou UID exato).
 * - Sem ele: busca só nos contatos conhecidos neste aparelho.
 * Nunca inventa usuários: sem resultado, devolve lista vazia.
 */
export async function searchUsers(query: string, myUid: string): Promise<Contact[]> {
  const q = query.trim();
  if (!q) return [];
  const blocked = loadBlockedUids();
  const cloud = await db.searchProfilesOnCloud(q);
  if (cloud) {
    const mine = cloud.filter((c) => c.uid !== myUid && !blocked.has(c.uid));
    for (const c of mine) recordCloudContact(c);
    return mine;
  }
  const lower = q.toLowerCase();
  const numeric = /^\d+$/.test(q);
  const local = listKnownContacts()
    .map((c) =>
      c.uid !== '1' && c.name.trim().toLowerCase() === 'fallou oficial'
        ? { ...c, name: 'Usuário' }
        : c,
    )
    .filter((c) => {
      if (c.uid === myUid) return false;
      if (blocked.has(c.uid)) return false;
      if (numeric) return c.uid === q || c.uid.startsWith(q);
      return c.name.toLowerCase().includes(lower);
    });
  // Fantasma local também não volta pela busca: se a nuvem
  // responde a conferência, só fica quem tem linha em profiles.
  // Offline/sem resposta, a busca local segue como antes.
  if (local.length > 0) {
    const verified = await db.getProfilesOnCloud(local.map((c) => c.uid));
    if (verified) {
      purgeGhostContacts(local.filter((c) => !verified.has(c.uid)).map((c) => c.uid));
      // Staff 1–50 isenta: RLS esconde staff incompleta, não é fantasma.
      return local.filter(
        (c) => verified.has(c.uid) || (Number(c.uid) >= 1 && Number(c.uid) <= 50),
      );
    }
  }
  return local;
}

/**
 * Perfil pelo UID com veredito anti-fantasma: `ghost: true` só
 * quando a nuvem respondeu e o UID não tem linha em profiles
 * (contato local inventado neste aparelho). Offline/sem resposta
 * nunca é ghost — quem chama não confunde falha de rede com
 * pessoa inexistente.
 */
export async function getUserProfileChecked(
  uid: string,
): Promise<{ contact: Contact | null; ghost: boolean }> {
  // Próprio perfil sempre abre; o de outra pessoa só depois do
  // cadastro completo (nome/gênero/18+/pet/termos).
  const allowIncomplete = loadSessionProfile()?.uid === uid;
  let cloud = await db.getProfileOnCloud(uid, { allowIncomplete });
  if (!cloud) {
    // ID trocado no painel: o UID antigo resolve para o atual.
    const resolved = await db.resolvePromotedUid(uid);
    if (resolved !== uid) cloud = await db.getProfileOnCloud(resolved, { allowIncomplete });
  }
  if (cloud) {
    recordCloudContact(cloud);
    return { contact: cloud, ghost: false };
  }
  // Fantasma local (2026-12-19): contato deste aparelho com UID sem
  // linha na nuvem (ex.: PUDIM UID100001; o dono real é o UID 1) não
  // abre perfil como se fosse pessoa. Só barra com a nuvem
  // respondendo que o UID não existe; offline/sem resposta, o
  // contato local continua abrindo como antes. O próprio perfil
  // nunca é barrado por esta conferência.
  // Staff 1–50 nunca é fantasma aqui: a RLS pós-087 esconde staff
  // incompleta do usuário comum; ausência visível não prova nada.
  if (loadSessionProfile()?.uid !== uid && Number(uid) >= 100000) {
    const verified = await db.getProfilesOnCloud([uid]);
    if (verified && !verified.has(uid)) {
      purgeGhostContacts([uid]);
      return { contact: null, ghost: true };
    }
  }
  return { contact: getContact(uid), ghost: false };
}

/** Perfil de um usuário pelo UID (nuvem quando configurado, contato local se não). */
export async function getUserProfile(uid: string): Promise<Contact | null> {
  return (await getUserProfileChecked(uid)).contact;
}

/* ---------------- momentos ---------------- */

export interface MomentComment {
  id: string;
  uid: string;
  name: string;
  text: string;
  at: number;
}

export interface MomentPost {
  id: string;
  uid: string;
  authorName: string;
  authorColor: string;
  authorAvatarUrl?: string;
  text: string;
  imageUrl?: string;
  at: number;
  likes: number;
  likedByMe: boolean;
  views: number;
  comments: MomentComment[];
  /** A nuvem confirmou a publicação (false = só neste aparelho).
   * Persistido: pendente sobrevive ao reload com selo e retry. */
  cloudSaved?: boolean;
  /** UUID da intenção de publicar (PK do insert): retry idempotente. */
  clientId?: string;
  /** Última causa classificada da recusa (toast honesto, sem bruto). */
  cloudErrorKind?: MomentCloudFailureKind;
  /** Removido pela staff (soft-delete, migração 020): some do feed. */
  hidden?: boolean;
  /** 'story' = some em 24h (migração 059); ausente = Momento normal. */
  kind?: 'moment' | 'story';
  mediaType?: 'image' | 'video' | 'audio' | 'text';
  expiresAt?: number;
  authorPetId?: string;
  authorFrameId?: string;
  hiddenAt?: number;
  hiddenBy?: string;
}

/** Mídia do espelho local despacha pelo tipo DECLARADO (ponte
 * 087): image = foto estrita, video = vídeo, audio = voz, text =
 * sem mídia, story = só foto. Nenhum fallback entre gates —
 * video+jpg, audio+jpg/mp4, image+mp4 e text+foto não
 * ressuscitam na leitura, no retry nem no retrato do delete.
 * Legado sem mediaType infere pelo gate que a URL passa (webm
 * ambíguo é vídeo, como na leitura da nuvem) para o pendente
 * válido antigo não perder a mídia; sem gate válido, sem mídia. */
function sanitizeStoredMoment(p: MomentPost): MomentPost {
  if (!p || typeof p !== 'object') return p;
  let mediaType = p.mediaType;
  let imageUrl: string | undefined;
  if (p.kind === 'story') {
    // Story declarado de outro tipo não vira foto; legado sem
    // tipo com foto válida é o story de foto de sempre.
    if (mediaType === 'image' || mediaType === undefined) {
      imageUrl = safeStoryPhotoUrl(p.imageUrl);
      if (imageUrl) mediaType = 'image';
    }
  } else if (mediaType !== undefined) {
    imageUrl = safeMomentMediaUrl(p.imageUrl, mediaType);
  } else if (p.imageUrl) {
    const videoUrl = safeVideoUrl(p.imageUrl);
    const audioUrl = safeAudioUrl(p.imageUrl);
    const photoUrl = safeStoryPhotoUrl(p.imageUrl);
    if (audioUrl && !videoUrl) {
      mediaType = 'audio';
      imageUrl = audioUrl;
    } else if (videoUrl) {
      mediaType = 'video';
      imageUrl = videoUrl;
    } else if (photoUrl) {
      mediaType = 'image';
      imageUrl = photoUrl;
    } else {
      // Mídia legada que nenhum gate aceita não fica pendurada
      // num tipo inventado: o que sobra é o texto, se houver.
      mediaType = 'text';
    }
  }
  return { ...p, mediaType, imageUrl, authorAvatarUrl: safeImageUrl(p.authorAvatarUrl) };
}

export function loadMomentsLocal(): MomentPost[] {
  const list = store.getJson<MomentPost[]>(KEYS.moments, []);
  return Array.isArray(list) ? list.map(sanitizeStoredMoment) : [];
}

function saveMomentsLocal(list: MomentPost[]): void {
  // O espelho nunca grava mídia incoerente com o tipo, mesmo se
  // quem chamou montou o post a partir de um retrato velho da
  // tela: gravar já persiste a versão despachada pelo tipo.
  store.setJson(KEYS.moments, list.map(sanitizeStoredMoment));
}

function likedIds(): Record<string, boolean> {
  return store.getJson<Record<string, boolean>>(KEYS.momentLikes, {});
}

/**
 * Lápides de posts/comentários que o autor apagou. Enquanto a nuvem
 * não confirma a exclusão (RPC delete_own_moment da migração 049,
 * sessão verificada; antes de aplicar, ou sem sessão verificada, ela
 * recusa), a lápide impede o post de "ressuscitar" neste aparelho a
 * cada recarga do feed.
 */
const MOMENT_DELETED_KEY = 'fallou.moments.deleted.v1';
function loadMomentTombstones(): { posts: string[]; comments: string[] } {
  try {
    const raw = JSON.parse(localStorage.getItem(MOMENT_DELETED_KEY) ?? '{}') as {
      posts?: unknown;
      comments?: unknown;
    };
    return {
      posts: Array.isArray(raw.posts) ? raw.posts.filter((x): x is string => typeof x === 'string') : [],
      comments: Array.isArray(raw.comments)
        ? raw.comments.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { posts: [], comments: [] };
  }
}
function addMomentTombstone(kind: 'posts' | 'comments', id: string): void {
  const t = loadMomentTombstones();
  if (!t[kind].includes(id)) t[kind] = [...t[kind], id].slice(-500);
  try {
    localStorage.setItem(MOMENT_DELETED_KEY, JSON.stringify(t));
  } catch {
    // sem storage, o post some só nesta sessão
  }
}

/**
 * Deletes que a nuvem ainda não confirmou, escopados por UID
 * (`fallou.moments.pendingDeletes.v1.<uid>`): delete durante o
 * envio, sem sessão provada, sem rede ou legado ambíguo entra aqui
 * e é retentado ao voltar/vincular/reconciliar (retryPendingMoments
 * drena a fila antes dos envios). Sem isto o resultado do delete em
 * voo era ignorado e a cópia que pousou ficava para todo mundo.
 * A RPC delete_own_moment prova a sessão do autor no servidor:
 * fila de outra conta neste aparelho nunca apaga post alheio, e a
 * lápide impede o post de ressuscitar neste aparelho enquanto isso.
 */
const pendingDeletesKey = (uid: string) => `fallou.moments.pendingDeletes.v1.${uid}`;

function loadPendingMomentDeletes(uid: string): PendingMomentDelete[] {
  const raw = store.getJson<unknown[]>(pendingDeletesKey(uid), []);
  return (Array.isArray(raw) ? raw : []).filter(
    (e): e is PendingMomentDelete => isValidPendingMomentDelete(e, uid),
  );
}

function savePendingMomentDeletes(uid: string, list: PendingMomentDelete[]): void {
  store.setJson(pendingDeletesKey(uid), list.slice(-200));
}

function queuePendingMomentDelete(entry: PendingMomentDelete): void {
  savePendingMomentDeletes(
    entry.uid,
    upsertPendingMomentDelete(loadPendingMomentDeletes(entry.uid), entry),
  );
}

function pendingDeleteEntryFor(post: MomentPost, cloudId?: string): PendingMomentDelete {
  const clean = sanitizeStoredMoment(post);
  return {
    uid: post.uid,
    localId: post.id,
    cloudId: cloudId ?? (isMomentClientId(post.clientId)
      ? post.clientId
      : isMomentClientId(post.id) ? post.id : undefined),
    kind: post.kind === 'story' ? 'story' : 'moment',
    imageUrl: clean.imageUrl,
    text: post.text,
    at: post.at,
    queuedAt: Date.now(),
  };
}

/**
 * Tenta confirmar UM delete pendente na nuvem. True só com prova:
 * RPC do autor confirmou, ou legado sem UUID conferido pelo match
 * único e apagado, ou match conferido e a cópia não existe. Erro,
 * ambiguidade (2+ cópias idênticas — apagar as duas poderia apagar
 * post legítimo), sem sessão desta conta ou sem nuvem = false e a
 * entrada continua na fila para a próxima volta/vínculo.
 */
async function confirmPendingMomentDelete(entry: PendingMomentDelete): Promise<boolean> {
  if (loadSessionProfile()?.uid !== entry.uid) return false;
  if (!db.isSupabaseConfigured()) return false;
  if (entry.cloudId) return db.deleteOwnMomentOnCloud(entry.cloudId);
  // Legado sem nada conferível (mídia inválida sem texto/UUID): não
  // há como provar que a cópia não existe — não confirma no escuro.
  if (!entry.imageUrl && !(entry.text ?? '').trim()) return false;
  const match = await db.findMomentOnCloudMatch(entry.uid, {
    kind: entry.kind,
    imageUrl: entry.imageUrl,
    text: entry.text,
    at: entry.at,
  });
  if (loadSessionProfile()?.uid !== entry.uid) return false;
  if (match.status === 'found') {
    // Lapida também o id da cópia: ela não ressuscita neste aparelho
    // nem se o delete da RPC ainda não confirmar.
    addMomentTombstone('posts', match.id);
    const deleted = await db.deleteOwnMomentOnCloud(match.id);
    if (!deleted) {
      // Troca o retrato legado pelo UUID achado, sem duplicar fila.
      savePendingMomentDeletes(
        entry.uid,
        loadPendingMomentDeletes(entry.uid).filter(
          (e) => pendingMomentDeleteKey(e) !== pendingMomentDeleteKey(entry),
        ),
      );
      queuePendingMomentDelete({ ...entry, cloudId: match.id, queuedAt: Date.now() });
    }
    return deleted;
  }
  // not-found conferido (count exato, sem truncar): a cópia não
  // existe para todo mundo. ambiguous/error: não confirma.
  return match.status === 'not-found';
}

/** Drena a fila de deletes pendentes DESTA conta (sessão conferida
 * antes de cada um; troca de conta/logout para na hora). */
export async function retryPendingMomentDeletes(uid: string): Promise<number> {
  if (loadSessionProfile()?.uid !== uid) return 0;
  let confirmed = 0;
  for (const entry of loadPendingMomentDeletes(uid)) {
    if (loadSessionProfile()?.uid !== uid) break;
    if (await confirmPendingMomentDelete(entry).catch(() => false)) {
      confirmed += 1;
      savePendingMomentDeletes(
        uid,
        loadPendingMomentDeletes(uid).filter(
          (e) => pendingMomentDeleteKey(e) !== pendingMomentDeleteKey(entry),
        ),
      );
    }
  }
  return confirmed;
}

/**
 * Apagado durante o envio/retry: a cópia pode ter pousado mesmo com
 * resposta perdida. Enfileira o delete pelo UUID e tenta confirmar
 * já; se a nuvem não confirmar (sessão/rede), fica pendente
 * escopado por UID para voltar/vincular/reconciliar — o resultado
 * nunca mais é ignorado.
 */
async function queueAndConfirmInFlightDelete(
  post: MomentPost,
  cloudId?: string,
): Promise<void> {
  const entry = pendingDeleteEntryFor(post, cloudId);
  queuePendingMomentDelete(entry);
  if (await confirmPendingMomentDelete(entry).catch(() => false)) {
    savePendingMomentDeletes(
      entry.uid,
      loadPendingMomentDeletes(entry.uid).filter(
        (e) => pendingMomentDeleteKey(e) !== pendingMomentDeleteKey(entry),
      ),
    );
  }
}

/**
 * O envio inicial pousou, mas o mundo mudou durante o voo: apagado
 * (lápide do id local ou do UUID) ou sessão trocada/logout. Quem
 * chama confere isto ANTES de gravar/exibir sucesso — apagado apaga a
 * cópia da nuvem pelo UUID; conta trocada não vê sucesso alheio.
 */
function momentSendSuperseded(
  post: MomentPost,
  authorUid: string,
): 'deleted' | 'session-changed' | null {
  const tomb = loadMomentTombstones().posts;
  if (tomb.includes(post.id)
      || (isMomentClientId(post.clientId) && tomb.includes(post.clientId))) {
    return 'deleted';
  }
  if (loadSessionProfile()?.uid !== authorUid) return 'session-changed';
  return null;
}

/** Junta comentários da nuvem com os locais, sem duplicar: primeiro pelo
 * id, depois por conteúdo (mesmo autor + mesmo texto + horário próximo —
 * o comentário que eu acabei de enviar existe local com id aleatório e na
 * nuvem com o id do banco). */
export function mergeMomentComments(a: MomentComment[], b: MomentComment[]): MomentComment[] {
  const out: MomentComment[] = [...a];
  const sameContent = (x: MomentComment, y: MomentComment) =>
    x.uid === y.uid && x.text === y.text && Math.abs(x.at - y.at) < 15000;
  for (const c of b) {
    if (out.some((x) => x.id === c.id || sameContent(x, c))) continue;
    out.push(c);
  }
  out.sort((x, y) => x.at - y.at);
  return out.slice(-50);
}

/** Feed: posts da nuvem (quando configurado) + posts locais, mais recentes primeiro. Posts de quem eu bloqueei não aparecem. */
export async function listMoments(myUid: string, limit = 100): Promise<MomentPost[]> {
  return (await listMomentsResult(myUid, limit)).posts;
}

/** Feed + honestidade de rede: cloudOk=false distingue falha de "nenhum momento" (S11). */
export async function listMomentsResult(myUid: string, limit = 100): Promise<{ posts: MomentPost[]; cloudOk: boolean }> {
  const local = loadMomentsLocal();
  const cloud = await db.listMomentsOnCloud(myUid, limit);
  // Posts removidos pela staff (soft-delete, migração 020) somem do feed
  // mesmo se ainda estiverem no espelho local deste aparelho — junto com
  // curtidas e comentários, que só aparecem dentro do post.
  const hiddenIds = new Set(await db.listHiddenMomentIdsOnCloud());
  const tomb = loadMomentTombstones();
  const deletedPosts = new Set(tomb.posts);
  const deletedComments = new Set(tomb.comments);
  const liked = likedIds();
  const blocked = loadBlockedUids();
  const map = new Map<string, MomentPost>();
  const usable = (p: MomentPost) =>
    p.kind !== 'story' && !blocked.has(p.uid) && !p.hidden && !hiddenIds.has(p.id) && !deletedPosts.has(p.id)
    // Pendente só-local de outra conta neste aparelho não vaza no feed.
    && !isOtherAccountPending(p, myUid);
  const stripDeletedComments = (list: MomentComment[]) =>
    list.filter((c) => !deletedComments.has(c.id));
  // Leitura da nuvem passa pelo mesmo dispatch do espelho:
  // mídia incoerente com o mediaType não exibe nem dedupa como
  // se fosse a cópia válida do pendente.
  const cloudClean = (cloud ?? []).map(sanitizeStoredMoment);
  // Pendente meu que já pousou na nuvem (UUID = PK, ou legado único)
  // não aparece duplicado ao lado da cópia até o retry reconciliar.
  const cloudForDedupe = cloudClean.filter((c) => usable(c));
  const duplicatedPending = (p: MomentPost) =>
    p.uid === myUid
    && (p.cloudSaved === false || (p.cloudSaved === undefined && p.id.startsWith('local-')))
    && isPendingDuplicatedInCloud(p, cloudForDedupe);
  // Local primeiro (base), nuvem por cima: curtidas e "curti" são os da
  // nuvem — descurtir em outro aparelho reflete aqui, sem mapa local
  // velho ressuscitando a curtida.
  for (const p of local) {
    if (!usable(p) || duplicatedPending(p)) continue;
    map.set(p.id, {
      ...p,
      likedByMe: liked[p.id] ?? p.likedByMe ?? false,
      comments: stripDeletedComments(p.comments ?? []),
    });
  }
  for (const p of cloudClean) {
    if (!usable(p)) continue;
    const prev = map.get(p.id);
    map.set(p.id, {
      ...p,
      cloudSaved: true,
      views: 0,
      comments: stripDeletedComments(
        mergeMomentComments(prev?.comments ?? [], p.comments ?? []),
      ),
    });
  }
  return { posts: [...map.values()].sort((a, b) => b.at - a.at), cloudOk: cloud !== null || !db.isSupabaseConfigured() };
}

export async function createMoment(
  author: { uid: string; name: string; color: string; avatarUrl?: string; petId?: string; frameId?: string },
  text: string,
  imageUrl?: string,
  opts?: { mediaType?: 'image' | 'video' | 'audio' | 'text' },
): Promise<MomentPost> {
  const mediaType = opts?.mediaType ?? (imageUrl ? 'image' : 'text');
  if (mediaType !== 'image' || !imageUrl) throw new Error('momento-so-foto');
  // Dispatch pelo tipo declarado ANTES de nascer o pendente
  // (ponte 087): image = foto estrita, video = vídeo, audio =
  // voz, text = sem mídia — sem fallback entre gates. Vídeo,
  // voz ou texto com mídia incoerente recusa sem persistir
  // nada; foto inválida com texto vira Momento de texto, sem
  // a URL, como antes.
  const safeUrl = safeMomentMediaUrl(imageUrl, mediaType);
  if (imageUrl && !safeUrl && mediaType !== 'image') throw new Error('midia-invalida');
  // Momento só-foto com upload falho NÃO vira post vazio (S6): sem texto
  // de verdade e sem imagem, recusa — a tela avisa e mantém a foto.
  if (!text.trim() && !safeUrl) throw new Error('momento-vazio');
  const post: MomentPost = {
    id: `local-${randomUid()}`,
    clientId: newMomentClientId(),
    uid: author.uid,
    authorName: author.name,
    authorColor: author.color,
    authorAvatarUrl: safeImageUrl(author.avatarUrl),
    authorPetId: author.petId,
    authorFrameId: author.frameId,
    text: text.trim().slice(0, 500),
    imageUrl: safeUrl,
    at: Date.now(),
    likes: 0,
    likedByMe: false,
    views: 0,
    comments: [],
    kind: 'moment',
    mediaType: safeUrl ? mediaType : 'text',
    // Pendente nasce persistido: se a nuvem recusar (ou o app fechar
    // no meio), ele volta do reload com selo e "Tentar enviar".
    cloudSaved: false,
  };
  saveMomentsLocal([post, ...loadMomentsLocal()]);
  const result = await db.createMomentOnCloud(author, post.text, safeUrl, {
    clientId: post.clientId,
    mediaType: post.mediaType,
  });
  const superseded = momentSendSuperseded(post, author.uid);
  if (superseded === 'deleted') {
    // Apagado durante o envio: a cópia que pousou sai da nuvem pelo
    // UUID (ou fica delete pendente confirmado depois) e nada
    // ressuscita neste aparelho nem como sucesso na tela. Mesmo com
    // resposta perdida (result não-ok), o UUID pode ter pousado.
    await queueAndConfirmInFlightDelete(post, result.ok ? result.id : post.clientId);
    saveMomentsLocal(loadMomentsLocal().filter((p) => p.id !== post.id));
    post.hidden = true;
    post.cloudSaved = false;
    return post;
  }
  if (result.ok) {
    saveMomentsLocal(
      loadMomentsLocal().map((p) => (p.id === post.id
        ? { ...p, id: result.id, cloudSaved: true, cloudErrorKind: undefined }
        : p)),
    );
    post.id = result.id;
    if (superseded === 'session-changed') {
      // Pousou na conta do autor (guardado confirmado para ele não
      // duplicar), mas a conta agora na tela não vê sucesso alheio.
      post.cloudSaved = false;
      post.cloudErrorKind = 'rls-session';
    } else {
      post.cloudSaved = true;
    }
  } else {
    post.cloudErrorKind = result.kind;
    saveMomentsLocal(
      loadMomentsLocal().map((p) => (p.id === post.id
        ? { ...p, cloudSaved: false, cloudErrorKind: result.kind }
        : p)),
    );
  }
  return post;
}

export async function toggleMomentLike(
  post: MomentPost,
  myUid: string,
): Promise<MomentPost & { likeSynced: boolean }> {
  const liked = likedIds();
  const nextLiked = !post.likedByMe;
  liked[post.id] = nextLiked;
  store.setJson(KEYS.momentLikes, liked);
  const next: MomentPost = {
    ...post,
    likedByMe: nextLiked,
    likes: Math.max(0, post.likes + (nextLiked ? 1 : -1)),
  };
  saveMomentsLocal(loadMomentsLocal().map((p) => (p.id === post.id ? next : p)));
  const synced = await db.likeMomentOnCloud(post.id, myUid, nextLiked);
  if (!synced && db.isSupabaseConfigured() && !post.id.startsWith('local-')) {
    // Nuvem recusou: desfaz o otimismo para a tela não mostrar curtida
    // que não existe para ninguém.
    const reverted = { ...post };
    const likedNow = likedIds();
    likedNow[post.id] = post.likedByMe;
    store.setJson(KEYS.momentLikes, likedNow);
    saveMomentsLocal(loadMomentsLocal().map((p) => (p.id === post.id ? reverted : p)));
    return { ...reverted, likeSynced: false };
  }
  return { ...next, likeSynced: true };
}

/**
 * Autor apaga o próprio post: some do aparelho na hora (com lápide) e
 * tenta apagar na nuvem pela RPC delete_own_moment (migração 049,
 * sessão verificada do dono). `cloudDeleted` false = a nuvem ainda não
 * confirmou e a tela avisa sem fingir.
 */
export async function deleteOwnMoment(
  post: MomentPost,
  myUid: string,
): Promise<{ cloudDeleted: boolean }> {
  if (post.uid !== myUid) return { cloudDeleted: false };
  addMomentTombstone('posts', post.id);
  // Lapida também o UUID da intenção: retry em voo não ressuscita, e a
  // cópia que pousou na nuvem sem resposta é apagada pelo mesmo id.
  if (isMomentClientId(post.clientId)) addMomentTombstone('posts', post.clientId);
  saveMomentsLocal(loadMomentsLocal().filter((p) => p.id !== post.id));
  // SEMPRE confere a nuvem antes de dizer que apagou para todo
  // mundo: com UUID, pela RPC idempotente do autor; legado sem UUID,
  // pelo match único conferido (findMomentOnCloudMatch) antes do
  // delete — nunca cloudDeleted true no escuro. Sem confirmação
  // (sessão não provada, rede, ambiguidade), o delete fica pendente
  // escopado por UID e retenta ao voltar/vincular/reconciliar.
  const entry = pendingDeleteEntryFor(post);
  queuePendingMomentDelete(entry);
  const cloudDeleted = await confirmPendingMomentDelete(entry).catch(() => false);
  if (cloudDeleted) {
    savePendingMomentDeletes(
      myUid,
      loadPendingMomentDeletes(myUid).filter(
        (e) => pendingMomentDeleteKey(e) !== pendingMomentDeleteKey(entry),
      ),
    );
  }
  return { cloudDeleted };
}

/** Autor apaga o próprio comentário (mesma regra do post). */
export async function deleteOwnMomentComment(
  postId: string,
  comment: MomentComment,
  myUid: string,
): Promise<{ cloudDeleted: boolean }> {
  if (comment.uid !== myUid) return { cloudDeleted: false };
  addMomentTombstone('comments', comment.id);
  saveMomentsLocal(
    loadMomentsLocal().map((p) =>
      p.id === postId ? { ...p, comments: p.comments.filter((c) => c.id !== comment.id) } : p,
    ),
  );
  // Comentário em post só-local nunca foi para a nuvem: nada a confirmar.
  if (postId.startsWith('local-')) return { cloudDeleted: true };
  const cloudDeleted = await db.deleteOwnMomentCommentOnCloud(comment.id);
  return { cloudDeleted };
}

export async function addMomentComment(
  postId: string,
  comment: MomentComment,
): Promise<{ post: MomentPost | null; cloudSaved: boolean }> {
  const list = loadMomentsLocal();
  const post = list.find((p) => p.id === postId);
  if (!post) return { post: null, cloudSaved: false };
  const next = { ...post, comments: [...post.comments, comment].slice(-50) };
  saveMomentsLocal(list.map((p) => (p.id === postId ? next : p)));
  if (postId.startsWith('local-') || !db.isSupabaseConfigured()) {
    return { post: next, cloudSaved: postId.startsWith('local-') };
  }
  // Nuvem (migração 017): espelha o comentário para todo mundo ver.
  // Falha aqui é avisada na tela — comentário só-local não finge que subiu.
  const saved = await db.addMomentCommentOnCloud(postId, comment.uid, comment.name, comment.text);
  if (!saved) return { post: next, cloudSaved: false };
  const withCloudId = {
    ...next,
    comments: next.comments.map((c) => (c.id === comment.id ? saved : c)),
  };
  saveMomentsLocal(loadMomentsLocal().map((p) => (p.id === postId ? withCloudId : p)));
  return { post: withCloudId, cloudSaved: true };
}

/**
 * Garante que o post exista no espelho local antes de comentar/curtir:
 * posts que vieram só da nuvem não estavam na lista local e o comentário
 * sumia em silêncio (addMomentComment devolvia null). O post é guardado
 * como está (com os comentários que já tem) para o comentário persistir.
 */
export function ensureMomentLocal(post: MomentPost): void {
  const list = loadMomentsLocal();
  if (list.some((p) => p.id === post.id)) return;
  // Nunca persiste cru: URL fora da allowlist (e story não-foto)
  // sai na sanitização, igual ao espelho lido do storage.
  saveMomentsLocal([sanitizeStoredMoment(post), ...list]);
}


/* ---------------- stories (24h, migração 059) ---------------- */

const STORIES_KEY = 'fallou.social.stories.v1';
const STORY_SEEN_KEY = 'fallou.social.stories.seen.v1';
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Fila pendente de stories escopada por UID: a chave global antiga
 * misturava contas no mesmo aparelho (story só-local de uma conta
 * aparecia na outra). Confirmados seguem na chave global (espelho);
 * pendente meu mora em `...pending.v2.<uid>`; legado global é lido
 * com filtro (pendente de outra conta não aparece nem é reenviado) e
 * o meu migra para a chave própria na primeira gravação.
 */
const storiesPendingKey = (uid: string) => `fallou.social.stories.pending.v2.${uid}`;
const isPendingStoryShape = (p: MomentPost) =>
  p.cloudSaved === false || (p.cloudSaved === undefined && p.id.startsWith('local-'));
const aliveStory = (p: MomentPost, now: number) =>
  Boolean(p) && p.kind === 'story' && p.mediaType === 'image'
  && Boolean(safeStoryPhotoUrl(p.imageUrl))
  && (p.expiresAt ?? p.at + STORY_TTL_MS) > now;
/** Pendente meu com mídia que não é foto válida: não é story vivo
 * (não exibe a mídia, não reenvia), mas aparece marcado
 * invalid-media, sem imageUrl, para a tela mostrar o banner com
 * "Apagar pendente" — antes o aliveStory o escondia e o banner
 * ficava inalcançável. */
const invalidPendingStory = (p: MomentPost, myUid: string, now: number) =>
  isInvalidPendingStory(p, myUid, now, (url) => Boolean(safeStoryPhotoUrl(url)));
const markInvalidPendingStory = (p: MomentPost): MomentPost => ({
  ...p, imageUrl: undefined, cloudSaved: false, cloudErrorKind: 'invalid-media',
});

export function loadStoriesLocal(myUid?: string): MomentPost[] {
  const now = Date.now();
  const global = store.getJson<MomentPost[]>(STORIES_KEY, []);
  const out = new Map<string, MomentPost>();
  for (const raw of Array.isArray(global) ? global : []) {
    // URL fora da allowlist não exibe nem reenvia como story. Se é
    // pendente MEU inválido, ele volta só marcado invalid-media e
    // sem mídia, para o banner/Apagar pendente ser alcançável;
    // pendente inválido de outra conta continua invisível aqui.
    const p = sanitizeStoredMoment(raw);
    if (aliveStory(p, now)) {
      if (myUid && isOtherAccountPending(p, myUid)) continue;
      out.set(p.id, p);
    } else if (myUid && invalidPendingStory(p, myUid, now)) {
      out.set(p.id, markInvalidPendingStory(p));
    }
  }
  if (myUid) {
    const pending = store.getJson<MomentPost[]>(storiesPendingKey(myUid), []);
    for (const raw of Array.isArray(pending) ? pending : []) {
      const p = sanitizeStoredMoment(raw);
      if (p.uid !== myUid) continue;
      if (aliveStory(p, now)) out.set(p.id, p);
      else if (invalidPendingStory(p, myUid, now)) out.set(p.id, markInvalidPendingStory(p));
    }
  }
  return [...out.values()];
}

function saveStoriesLocal(list: MomentPost[], myUid?: string): void {
  const now = Date.now();
  // Story vivo + pendente inválido (de qualquer dono, para preservar
  // a fila alheia): gravar um story novo nunca apaga em silêncio o
  // pendente inválido que espera o "Apagar pendente" do dono.
  const keepable = list
    .map(sanitizeStoredMoment)
    .filter((p) => aliveStory(p, now) || invalidPendingStory(p, p.uid, now))
    .map((p) => (aliveStory(p, now) ? p : markInvalidPendingStory(p)));
  if (!myUid) {
    store.setJson(STORIES_KEY, keepable.slice(0, 200));
    return;
  }
  const pendingMine = keepable.filter((p) => p.uid === myUid && isPendingStoryShape(p));
  const rest = keepable.filter((p) => !(p.uid === myUid && isPendingStoryShape(p))
    && !isOtherAccountPending(p, myUid));
  // Pendente legado de outra conta fica preservado na chave global
  // (vivo ou inválido, já sanitizado/marcado): gravar a minha fila
  // nunca apaga a fila de quem voltar depois.
  const globalCurrent = store.getJson<MomentPost[]>(STORIES_KEY, []);
  const preserved = (Array.isArray(globalCurrent) ? globalCurrent : [])
    .map(sanitizeStoredMoment)
    .filter((p) => isOtherAccountPending(p, myUid)
      && (aliveStory(p, now) || invalidPendingStory(p, p.uid, now)))
    .map((p) => (aliveStory(p, now) ? p : markInvalidPendingStory(p)));
  const merged = new Map<string, MomentPost>();
  for (const p of [...rest, ...preserved]) merged.set(p.id, p);
  store.setJson(STORIES_KEY, [...merged.values()].slice(0, 200));
  store.setJson(storiesPendingKey(myUid), pendingMine.slice(0, 200));
}
export function loadSeenStoryIds(): Set<string> {
  const list = store.getJson<string[]>(STORY_SEEN_KEY, []);
  return new Set(Array.isArray(list) ? list : []);
}
export function markStorySeenLocal(id: string): void {
  const seen = loadSeenStoryIds();
  seen.add(id);
  store.setJson(STORY_SEEN_KEY, [...seen].slice(-500));
}

/** Stories vivos: nuvem (059) + locais, sem bloqueados/ocultos/
 * expirados — mais o meu pendente inválido marcado invalid-media
 * e sem mídia, só para o banner/Apagar pendente (nunca como story
 * normal: groupStories exige foto e o exclui do anel/viewer). */
export async function listStories(myUid: string): Promise<MomentPost[]> {
  const local = loadStoriesLocal(myUid);
  const cloud = await db.listStoriesOnCloud(myUid).catch(() => null);
  const hiddenIds = new Set(await db.listHiddenMomentIdsOnCloud().catch(() => []));
  const blocked = loadBlockedUids();
  const tomb = new Set(loadMomentTombstones().posts);
  const now = Date.now();
  const map = new Map<string, MomentPost>();
  for (const p of [...local, ...(cloud ?? [])]) {
    const invalidMine = invalidPendingStory(p, myUid, now);
    if (!invalidMine && (p.mediaType !== 'image' || !safeStoryPhotoUrl(p.imageUrl))) continue;
    if (blocked.has(p.uid) || p.hidden || hiddenIds.has(p.id) || tomb.has(p.id)) continue;
    if (isOtherAccountPending(p, myUid)) continue;
    // Pendente meu já pousado não duplica ao lado da cópia da nuvem.
    if (p.uid === myUid
        && (p.cloudSaved === false || (p.cloudSaved === undefined && p.id.startsWith('local-')))
        && isPendingDuplicatedInCloud(p, cloud ?? [], now)) continue;
    if ((p.expiresAt ?? p.at + STORY_TTL_MS) <= now) continue;
    map.set(p.id, invalidMine
      ? markInvalidPendingStory(p)
      : cloud?.some((c) => c.id === p.id) ? { ...p, cloudSaved: true } : p);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

export async function createStory(
  author: { uid: string; name: string; color: string; avatarUrl?: string; petId?: string; frameId?: string },
  _text: string,
  mediaUrl: string | undefined,
  mediaType: 'image',
): Promise<MomentPost> {
  // Só foto de verdade e só URL da allowlist, antes de persistir o
  // pendente: vídeo/áudio/gif/svg disfarçado (image/upload/clip.mp4,
  // voz.mp3, f_svg, l_fetch:, foto.svg/extra) nem nasce na fila.
  const safeUrl = safeStoryPhotoUrl(mediaUrl);
  if (mediaType !== 'image' || !safeUrl) {
    throw new Error('Story é só foto.');
  }
  const now = Date.now();
  const post: MomentPost = {
    id: `local-${randomUid()}`, clientId: newMomentClientId(),
    uid: author.uid, authorName: author.name,
    authorColor: author.color, authorAvatarUrl: safeImageUrl(author.avatarUrl),
    text: '', imageUrl: safeUrl, at: now,
    likes: 0, likedByMe: false, views: 0, comments: [],
    kind: 'story', mediaType, expiresAt: now + STORY_TTL_MS,
    authorPetId: author.petId, authorFrameId: author.frameId,
    cloudSaved: false,
  };
  saveStoriesLocal([post, ...loadStoriesLocal(author.uid)], author.uid);
  const result = await db.createStoryOnCloud(author, post.text, safeUrl, mediaType, {
    clientId: post.clientId,
    expiresAt: post.expiresAt,
  });
  const superseded = momentSendSuperseded(post, author.uid);
  if (superseded === 'deleted') {
    await queueAndConfirmInFlightDelete(post, result.ok ? result.id : post.clientId);
    saveStoriesLocal(loadStoriesLocal(author.uid).filter((p) => p.id !== post.id), author.uid);
    post.hidden = true;
    post.cloudSaved = false;
    return post;
  }
  if (result.ok) {
    saveStoriesLocal(
      loadStoriesLocal(author.uid).map((p) => (p.id === post.id
        ? { ...p, id: result.id, cloudSaved: true, cloudErrorKind: undefined }
        : p)),
      author.uid,
    );
    post.id = result.id;
    if (superseded === 'session-changed') {
      post.cloudSaved = false;
      post.cloudErrorKind = 'rls-session';
    } else {
      post.cloudSaved = true;
    }
  } else {
    post.cloudErrorKind = result.kind;
    saveStoriesLocal(
      loadStoriesLocal(author.uid).map((p) => (p.id === post.id
        ? { ...p, cloudSaved: false, cloudErrorKind: result.kind }
        : p)),
      author.uid,
    );
  }
  return post;
}

export async function deleteOwnStory(post: MomentPost, myUid: string): Promise<{ cloudDeleted: boolean }> {
  if (post.uid !== myUid) return { cloudDeleted: false };
  addMomentTombstone('posts', post.id);
  if (isMomentClientId(post.clientId)) addMomentTombstone('posts', post.clientId);
  saveStoriesLocal(loadStoriesLocal(myUid).filter((p) => p.id !== post.id), myUid);
  // Mesma regra do Momento: SEMPRE confere a nuvem (UUID pela RPC,
  // legado pelo match único) antes de cloudDeleted true; sem
  // confirmação, delete pendente escopado por UID retenta depois.
  const entry = pendingDeleteEntryFor(post);
  queuePendingMomentDelete(entry);
  const cloudDeleted = await confirmPendingMomentDelete(entry).catch(() => false);
  if (cloudDeleted) {
    savePendingMomentDeletes(
      myUid,
      loadPendingMomentDeletes(myUid).filter(
        (e) => pendingMomentDeleteKey(e) !== pendingMomentDeleteKey(entry),
      ),
    );
  }
  return { cloudDeleted };
}

/* ---------------- fila pendente: retry/reconciliação ---------------- */

export interface PendingRetryResult {
  sent: number;
  adopted: number;
  failed: number;
  lastKind?: MomentCloudFailureKind;
}

const pendingRetryInFlight = new Map<string, Promise<PendingRetryResult>>();

function updateStoredMoment(postId: string, patch: Partial<MomentPost>): void {
  saveMomentsLocal(loadMomentsLocal().map((p) => (p.id === postId ? { ...p, ...patch } : p)));
}
function updateStoredStory(postId: string, uid: string, patch: Partial<MomentPost>): void {
  saveStoriesLocal(
    loadStoriesLocal(uid).map((p) => (p.id === postId ? { ...p, ...patch } : p)),
    uid,
  );
}

/**
 * Reenvia os MEUS Momentos/stories pendentes (abrir Momentos, sync de
 * perfil confirmado e botão "Tentar enviar" passam por aqui).
 *
 * - Lock ÚNICO por conta: automático, manual (onlyId) e todos nunca
 *   rodam em paralelo na mesma conta. Manual durante uma rodada
 *   espera ela acabar e roda a sua (o post dele pode ter nascido
 *   depois do retrato da rodada em voo).
 * - Só próprios, não lapidados, não ocultos, story foto viva; logout
 *   ou troca de conta para a fila (sessão conferida antes de cada
 *   envio, entre o match legado e o insert, e depois que pousa).
 * - Com UUID: insert pela PK, conflito adota. Legado sem UUID:
 *   confere candidato único (UID+tipo+texto+imagem+janela) na nuvem
 *   antes de reenviar; sem conseguir conferir, não reenvia no escuro.
 * - Falha permanente não trava a cabeça da fila: pula para o próximo
 *   e, na ordenação, quem já falhou permanente vai depois dos novos.
 * - Apagado durante o envio: a lápide manda — a cópia que pousou é
 *   apagada na nuvem e nada volta para a lista.
 * - Foto removida: o avatar passa pela trava do db.ts em todo envio.
 */
export function retryPendingMoments(
  author: { uid: string; name: string; color: string; avatarUrl?: string },
  opts?: { onlyId?: string },
): Promise<PendingRetryResult> {
  const running = pendingRetryInFlight.get(author.uid);
  if (running) {
    return opts?.onlyId
      ? running.then(() => retryPendingMoments(author, opts))
      : running;
  }
  const run = retryPendingMomentsInner(author, opts).finally(() => {
    pendingRetryInFlight.delete(author.uid);
  });
  pendingRetryInFlight.set(author.uid, run);
  return run;
}

async function retryPendingMomentsInner(
  author: { uid: string; name: string; color: string; avatarUrl?: string },
  opts?: { onlyId?: string },
): Promise<PendingRetryResult> {
  const result: PendingRetryResult = { sent: 0, adopted: 0, failed: 0 };
  if (!db.isSupabaseConfigured()) return { ...result, lastKind: 'not-configured' };
  // Deletes pendentes primeiro (voltar/vincular/reconciliar passa
  // por aqui): cópia apagada em voo sai da nuvem antes de qualquer
  // reenvio, e a lápide segue impedindo ressurreição neste aparelho.
  if (loadSessionProfile()?.uid === author.uid) {
    await retryPendingMomentDeletes(author.uid).catch(() => 0);
  }
  const hiddenIds = new Set(await db.listHiddenMomentIdsOnCloud().catch(() => []));
  const tomb = new Set(loadMomentTombstones().posts);
  const now = Date.now();
  const pending = [
    ...loadMomentsLocal().filter((p) => p.kind !== 'story'),
    ...loadStoriesLocal(author.uid),
  ]
    .filter((p) => isPendingMoment(p, author.uid, { now, tombstones: tomb, hiddenIds }))
    .filter((p) => !opts?.onlyId || p.id === opts.onlyId)
    // Quem já falhou permanente vai depois dos novos: 20 pendentes
    // velhos recusados pelo servidor não escondem o post novo da fila.
    .sort((a, b) => {
      const pa = a.cloudErrorKind && isPermanentMomentFailureKind(a.cloudErrorKind) ? 1 : 0;
      const pb = b.cloudErrorKind && isPermanentMomentFailureKind(b.cloudErrorKind) ? 1 : 0;
      return pa - pb || a.at - b.at;
    })
    .slice(0, 20);

  for (const post of pending) {
    // Logout (sem sessão) ou troca de conta: a fila desta conta para.
    if (loadSessionProfile()?.uid !== author.uid) {
      result.lastKind = result.lastKind ?? 'rls-session';
      break;
    }
    if (loadMomentTombstones().posts.includes(post.id)) continue;
    const isStory = post.kind === 'story';
    const update = (patch: Partial<MomentPost>) =>
      (isStory ? updateStoredStory(post.id, author.uid, patch) : updateStoredMoment(post.id, patch));

    // Pendente que o dispatch do espelho esvaziou (mídia
    // incoerente com o tipo e nenhum texto) não ressuscita como
    // Momento de texto vazio na nuvem: fica marcado
    // invalid-media, com "Apagar pendente" alcançável. Com
    // texto, quem decide é o gate do tipo no envio abaixo
    // (text só-texto sobe; image/video/audio sem mídia válida
    // volta invalid-media do db, sem trocar de tipo em silêncio).
    if (!isStory && !post.text.trim() && !post.imageUrl) {
      update({ cloudSaved: false, cloudErrorKind: 'invalid-media' });
      result.failed += 1;
      result.lastKind = 'invalid-media';
      continue;
    }

    let clientId = isMomentClientId(post.clientId) ? post.clientId : undefined;
    if (!clientId) {
      const match = await db.findMomentOnCloudMatch(author.uid, {
        kind: isStory ? 'story' : 'moment',
        imageUrl: post.imageUrl,
        text: post.text,
        at: post.at,
        mediaType: post.mediaType,
      });
      // Sessão/lápide reconferidas depois do match, antes de adotar
      // ou inserir: logout/troca/apagar no meio não adota nem envia.
      const superseded = momentSendSuperseded(post, author.uid);
      if (superseded === 'session-changed') {
        result.lastKind = result.lastKind ?? 'rls-session';
        break;
      }
      if (superseded === 'deleted') {
        await queueAndConfirmInFlightDelete(post);
        continue;
      }
      if (match.status === 'found') {
        update({ id: match.id, cloudSaved: true, cloudErrorKind: undefined });
        result.adopted += 1;
        continue;
      }
      if (match.status === 'error') {
        update({ cloudSaved: false, cloudErrorKind: match.kind });
        result.failed += 1;
        result.lastKind = match.kind;
        if (!isPermanentMomentFailureKind(match.kind)) break;
        continue;
      }
      // not-found ou ambiguous (2+ cópias idênticas): insere com
      // UUID novo, sem adotar nem apagar cópia que pode ser legítima.
      clientId = newMomentClientId();
      update({ clientId, cloudSaved: false });
    }

    // Avatar original do post (a trava de foto removida do db.ts
    // continua valendo: removida não volta pelo retry).
    const postAuthor = { ...author, avatarUrl: post.authorAvatarUrl };
    const sent = isStory
      ? await db.createStoryOnCloud(postAuthor, '', post.imageUrl, 'image', {
          clientId,
          expiresAt: post.expiresAt ?? post.at + STORY_TTL_MS,
        })
      : await db.createMomentOnCloud(postAuthor, post.text, post.imageUrl, {
          clientId,
          mediaType: post.mediaType ?? (post.imageUrl ? 'image' : 'text'),
        });

    if (sent.ok) {
      if (loadMomentTombstones().posts.includes(post.id)
          || loadMomentTombstones().posts.includes(clientId)) {
        // Apagado enquanto enviava: não ressuscita neste aparelho e a
        // cópia da nuvem é removida pelo mesmo caminho do autor — ou
        // fica delete pendente se a nuvem não confirmar agora.
        await queueAndConfirmInFlightDelete(post, sent.id);
        continue;
      }
      if (loadSessionProfile()?.uid !== author.uid) {
        // Pousou, mas a sessão trocou/saiu durante o voo: não conta
        // nem exibe sucesso na conta errada. O pendente fica para o
        // autor reconciliar pelo UUID (conflito de PK adota) ao voltar.
        result.lastKind = result.lastKind ?? 'rls-session';
        break;
      }
      update({ id: sent.id, cloudSaved: true, cloudErrorKind: undefined });
      if (sent.adopted) result.adopted += 1;
      else result.sent += 1;
    } else if (sent.kind === 'hidden') {
      // Removido pela staff: some da fila e da tela, nunca reenvia.
      update({ hidden: true, cloudSaved: false, cloudErrorKind: 'hidden' });
      result.failed += 1;
      result.lastKind = 'hidden';
    } else {
      // Apagado/trocou durante o voo: não grava falha por cima da
      // lápide nem continua a fila da conta que saiu.
      const superseded = momentSendSuperseded(post, author.uid);
      if (superseded === 'deleted') {
        await queueAndConfirmInFlightDelete(post, clientId);
        continue;
      }
      update({ cloudSaved: false, cloudErrorKind: sent.kind });
      result.failed += 1;
      result.lastKind = sent.kind;
      if (superseded === 'session-changed') break;
      // Permanente pula para o próximo; rede/sessão param a rodada
      // (todos falhariam igual e o pendente fica guardado).
      if (!isPermanentMomentFailureKind(sent.kind)) break;
    }
  }
  return result;
}

export function bumpMomentViews(postId: string): void {
  const list = loadMomentsLocal();
  const post = list.find((p) => p.id === postId);
  if (!post) return;
  saveMomentsLocal(
    list.map((p) => (p.id === postId ? { ...p, views: p.views + 1 } : p)),
  );
}

/* ---------------- carteira ---------------- */

export interface WalletState {
  crystals: number;
  gold: number;
  /** Valor total já gasto em presentes (base do Nível de Riqueza). */
  totalGiftSpent: number;
  /** Cristais já gastos (dá exp no Upgrade Tips). */
  totalCrystalsSpent: number;
  /** Bônus de primeira recarga já usado. */
  firstRechargeDone: boolean;
  /** Vales de Match de Voz ganhos nas tarefas. */
  voiceMatchVouchers: number;
  /** Ouros iniciais já concedidos (uma vez por conta). */
  goldStarted?: boolean;
}

function clampBalance(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(MAX_WALLET_BALANCE, Math.max(0, Math.floor(n))) : 0;
}

/**
 * Valor de carteira válido: inteiro positivo, nada além disso.
 * Fracionário/NaN/negativo/zero/infinito é RECUSADO (check-up
 * 2026-12-16, item 67) — antes 0,5 virava floor 0, debitava nada e
 * retornava sucesso, e NaN zerava total acumulado ao gravar.
 */
function isWalletAmount(n: number): boolean {
  return Number.isInteger(n) && n > 0;
}

export function loadWallet(): WalletState {
  const raw = store.getJson<WalletState>(KEYS.wallet, {
    crystals: 0,
    gold: 0,
    totalGiftSpent: 0,
    totalCrystalsSpent: 0,
    firstRechargeDone: false,
    voiceMatchVouchers: 0,
  });
  return {
    crystals: clampBalance(raw.crystals),
    gold: clampBalance(raw.gold),
    totalGiftSpent: clampBalance(raw.totalGiftSpent),
    totalCrystalsSpent: clampBalance(raw.totalCrystalsSpent),
    firstRechargeDone: raw.firstRechargeDone === true,
    voiceMatchVouchers: clampBalance(raw.voiceMatchVouchers),
    goldStarted: raw.goldStarted === true,
  };
}

/**
 * Sinal de saldo: toda gravação da carteira avisa o app na hora
 * (`fallou:wallet-changed`), para o saldo da sala acompanhar o que
 * mudou na aba Eu (carteira, loja, tarefas, convite) sem polling e
 * sem a sala precisar reler a carteira a cada render.
 */
export const WALLET_CHANGED_EVENT = 'fallou:wallet-changed';

export function saveWallet(w: WalletState): void {
  const saved: WalletState = {
    ...w,
    crystals: clampBalance(w.crystals),
    gold: clampBalance(w.gold),
    totalGiftSpent: clampBalance(w.totalGiftSpent),
    totalCrystalsSpent: clampBalance(w.totalCrystalsSpent),
    voiceMatchVouchers: clampBalance(w.voiceMatchVouchers),
  };
  store.setJson(KEYS.wallet, saved);
  try {
    window.dispatchEvent(
      new CustomEvent(WALLET_CHANGED_EVENT, {
        detail: { crystals: saved.crystals, gold: saved.gold },
      }),
    );
  } catch {
    // fora do navegador (testes) — o saldo já está gravado
  }
}

/** Registra um presente enviado (soma no Nível de Riqueza).
 * Preço inválido (fracionário/NaN/negativo) não soma nada. */
export function recordGiftSent(price: number): boolean {
  if (!isWalletAmount(price)) return false;
  const w = loadWallet();
  w.totalGiftSpent += price;
  saveWallet(w);
  return true;
}

/** Gasta cristais (registra para o exp diário do Upgrade Tips).
 * Só inteiro positivo debita; o resto retorna false sem tocar no saldo. */
export function spendCrystals(n: number, label = 'Gasto em cristais'): boolean {
  if (!isWalletAmount(n)) return false;
  const w = loadWallet();
  if (w.crystals < n) return false;
  w.crystals -= n;
  w.totalCrystalsSpent += n;
  saveWallet(w);
  recordLedger('crystal', -n, label);
  return true;
}

/** Gasta ouros (loja do pet e renovação de moldura expirada — Gabriel, 2026-12-14). */
export function spendGold(n: number, label = 'Gasto em ouros'): boolean {
  if (!isWalletAmount(n)) return false;
  const w = loadWallet();
  if (w.gold < n) return false;
  w.gold -= n;
  saveWallet(w);
  recordLedger('gold', -n, label);
  return true;
}

/**
 * Soma cristais e devolve quanto ENTROU de verdade (0 = recusado ou
 * carteira já no teto). O extrato registra só o que entrou — nunca o
 * valor pedido cortado pelo teto em silêncio.
 */
export function addCrystals(n: number, label = 'Cristais recebidos'): number {
  if (!isWalletAmount(n)) return 0;
  const w = loadWallet();
  const credited = Math.min(n, MAX_WALLET_BALANCE - w.crystals);
  if (credited <= 0) return 0;
  w.crystals += credited;
  saveWallet(w);
  recordLedger('crystal', credited, label);
  return credited;
}

/** Soma ouros (recompensa de jogo/tarefa, já com teto aplicado fora).
 * Devolve quanto entrou de verdade, igual a addCrystals. */
export function addGold(n: number, label = 'Ouros ganhos'): number {
  if (!isWalletAmount(n)) return 0;
  const w = loadWallet();
  const credited = Math.min(n, MAX_WALLET_BALANCE - w.gold);
  if (credited <= 0) return 0;
  w.gold += credited;
  saveWallet(w);
  recordLedger('gold', credited, label);
  return credited;
}

/* ---------------- tarefas diárias ---------------- */

export interface DayProgress {
  date: string; // YYYY-MM-DD
  messagesSent: number;
  stageSeconds: number;
  ludoGames: number;
  appOpens: number;
  liveSeconds: number;
  crystalsSpentToday: number;
  /** Corações ganhos no ciclo atual (meta 60 em 3 dias). */
  hearts: number;
  cycleStart: string; // YYYY-MM-DD do início do ciclo de 3 dias
  rewardsGranted: boolean;
  claimed: Record<string, boolean>;
}

/** UID dono do progresso de tarefas (definido pelo App ao logar). */
let tasksOwner = '';

export function setTasksOwner(uid: string): void {
  tasksOwner = uid;
}

export const HEARTS_GOAL = 60;
export const HEARTS_CYCLE_DAYS = 3;

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyDay(date: string): DayProgress {
  return {
    date,
    messagesSent: 0,
    stageSeconds: 0,
    ludoGames: 0,
    appOpens: 0,
    liveSeconds: 0,
    crystalsSpentToday: 0,
    hearts: 0,
    cycleStart: date,
    rewardsGranted: false,
    claimed: {},
  };
}

export function loadDayProgress(): DayProgress {
  const today = todayKey();
  const raw = store.getJson<DayProgress | null>(KEYS.tasks, null);
  if (!raw || raw.date !== today) {
    // Novo dia: mantém o ciclo de corações se ainda estiver dentro dos 3 dias.
    const prev = raw && raw.cycleStart ? raw : null;
    const next = emptyDay(today);
    if (prev) {
      const start = Date.parse(prev.cycleStart);
      const ageDays = Math.floor((Date.parse(today) - start) / 86400000);
      if (ageDays < HEARTS_CYCLE_DAYS) {
        next.cycleStart = prev.cycleStart;
        next.hearts = prev.hearts;
        next.rewardsGranted = prev.rewardsGranted;
      }
    }
    store.setJson(KEYS.tasks, next);
    return next;
  }
  return raw;
}

function saveDay(p: DayProgress): void {
  store.setJson(KEYS.tasks, p);
  if (tasksOwner) void db.saveDayProgressOnCloud(tasksOwner, p);
}

export function markAppOpen(): void {
  const p = loadDayProgress();
  p.appOpens += 1;
  saveDay(p);
}

export function recordMessageSent(): void {
  const p = loadDayProgress();
  p.messagesSent += 1;
  saveDay(p);
}

export function recordStageSeconds(n: number): void {
  if (n <= 0) return;
  const p = loadDayProgress();
  p.stageSeconds += Math.round(n);
  saveDay(p);
}

export function recordLiveSeconds(n: number): void {
  if (n <= 0) return;
  const p = loadDayProgress();
  p.liveSeconds += Math.round(n);
  saveDay(p);
}

export function recordLudoGame(): void {
  const p = loadDayProgress();
  p.ludoGames += 1;
  saveDay(p);
}

/** Soma corações ao ciclo (recompensa de tarefa) e concede o prêmio ao bater a meta. */
export function addHearts(n: number): DayProgress {
  const p = loadDayProgress();
  if (!isWalletAmount(n)) return p;
  p.hearts += n;
  if (p.hearts >= HEARTS_GOAL && !p.rewardsGranted) {
    // P1: ciclo paga só os 50 cristais (creditados por quem chama,
    // via fonte provada no servidor). Match de Voz não existe:
    // nenhum vale novo é creditado e o saldo antigo de vales fica
    // guardado como está, sem promessa na tela.
    p.rewardsGranted = true;
  }
  saveDay(p);
  return p;
}

const TASK_GOALS: Record<string, (p: DayProgress) => boolean> = {
  friends: (p) => p.messagesSent >= 5,
  party: (p) => p.stageSeconds >= 60,
  ludo: (p) => p.ludoGames >= 1,
  'tip-open': (p) => p.appOpens >= 1,
  'tip-live': (p) => p.liveSeconds >= 300,
  // Gasto real de hoje vem do extrato (economy.ts): presente, loja e
  // troca debitam por caminhos diferentes e todos registram lá.
  'tip-spend': (p) => Math.max(p.crystalsSpentToday, crystalsSpentTodayCount()) >= 500,
};

export function claimTask(id: string): boolean {
  const p = loadDayProgress();
  if (p.claimed[id]) return false;
  // A meta é conferida aqui, não só na tela (antes qualquer chamada
  // resgatava sem cumprir). Progresso continua local — Fase 2 o torna
  // autoritativo no servidor.
  const goal = TASK_GOALS[id];
  if (!goal || !goal(p)) return false;
  p.claimed[id] = true;
  saveDay(p);
  return true;
}

/* ---------------- acessórios ---------------- */

export interface AccessoriesState {
  owned: Record<string, string[]>;
  equipped: Record<string, string>;
  /** Estúdio do Pet: itens vestidos no pet ao mesmo tempo (um por lugar
   * do corpo). `equipped.pet` guarda o primeiro, por compatibilidade. */
  petEquipped?: string[];
  /** Validade por item (`categoria:id` -> época em ms). Sem entrada =
   * permanente (exceções: Oficial do UID 1, Constelação do baú, painel
   * sem prazo, bolha padrão e categorias sem prazo). */
  expires?: Record<string, number>;
}

export const FRAME_WIPE_FLAG = 'fallou.frames.wipe.v1';

/** Chave da validade de um item (`categoria:id`). */
export function expiryKey(category: string, id: string): string {
  return `${category}:${id}`;
}

/** Remove itens vencidos (e desequipa se estiver vestido). */
export function pruneAccessories(s: AccessoriesState, now = Date.now()): AccessoriesState {
  const expires = s.expires ?? {};
  let changed = false;
  const owned: Record<string, string[]> = { ...s.owned };
  const nextExpires: Record<string, number> = { ...expires };
  const equipped: Record<string, string> = { ...s.equipped };
  for (const key of Object.keys(expires)) {
    if (expires[key] > now) continue;
    const [category, id] = key.split(':');
    if (!category || !id) continue;
    // Moldura, entrada e bolha expiradas FICAM na mochila: só
    // desequipa e pode ser renovada com ouro. O resto vencido sai.
    if (!isTimedCategory(category)) {
      const list = owned[category] ?? [];
      if (list.includes(id)) {
        owned[category] = list.filter((x) => x !== id);
        changed = true;
      }
      delete nextExpires[key];
      changed = true;
    }
    if (equipped[category] === id) {
      delete equipped[category];
      changed = true;
      // O item expirado some também para os outros: a nuvem guarda
      // moldura/bolha vestidas (profiles.equipped_*), e o App limpa
      // lá na próxima abertura quando vê esta marca.
      if (category === 'frame' || category === 'bubble') {
        try {
          localStorage.setItem('fallou.frames.prunedEquipped.v1', '1');
        } catch {
          // ignora
        }
      }
    }
  }
  const petEquipped = (s.petEquipped ?? []).filter((id) => (owned['pet'] ?? []).includes(id));
  if (petEquipped.length !== (s.petEquipped ?? []).length) changed = true;
  return changed ? { owned, equipped, expires: nextExpires, petEquipped } : s;
}

export function loadAccessories(): AccessoriesState {
  const raw = store.getJson<AccessoriesState>(KEYS.accessories, { owned: {}, equipped: {} });
  const uid = loadSessionProfile()?.uid;
  const owned: Record<string, string[]> = {};
  for (const [category, ids] of Object.entries(raw.owned ?? {})) {
    if (!Array.isArray(ids)) continue;
    owned[category] = [...new Set(ids.filter((id) => {
      const item = typeof id === 'string' ? findAccessory(category, id) : null;
      if (!item) return false;
      // A Moldura Oficial entra na mochila do UID 1 sozinha e na de quem
      // ele enviar pelo painel (2026-12-12) — posse registrada fica.
      void uid;
      return true;
    }))];
  }
  const equipped: Record<string, string> = {};
  for (const [category, id] of Object.entries(raw.equipped ?? {})) {
    const item = typeof id === 'string' ? findAccessory(category, id) : null;
    if (!item) continue;
    const canWear =
      (owned[category] ?? []).includes(id) ||
      item.unlock.type === 'free' ||
      (item.unlock.type === 'exclusive' && item.unlock.uid === uid);
    if (canWear) equipped[category] = id;
  }
  const expires: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw.expires ?? {})) {
    if (Number.isFinite(value) && value > 0) expires[key] = value;
  }
  const petRaw = Array.isArray(raw.petEquipped) && raw.petEquipped.length
    ? raw.petEquipped
    : equipped['pet'] ? [equipped['pet']] : [];
  const petEquipped = petItemsByIds(petRaw.filter((id) => (owned['pet'] ?? []).includes(id))).map((i) => i.id);
  if (petEquipped.length) equipped['pet'] = petEquipped[0];
  else delete equipped['pet'];
  const s: AccessoriesState = { owned, equipped, expires, petEquipped };
  const pruned = pruneAccessories(s);
  if (JSON.stringify(pruned) !== JSON.stringify(raw)) saveAccessories(pruned);
  return pruned;
}

export function saveAccessories(s: AccessoriesState): void {
  store.setJson(KEYS.accessories, s);
  // Avisa quem está ouvindo (a sala aberta) que o visual vestido mudou,
  // para o novo visual viajar na hora sem polling (otimização, fatia B).
  // O evento `storage` do navegador só dispara em OUTRA aba — este cobre
  // a troca feita nesta mesma aba.
  try {
    window.dispatchEvent(new CustomEvent('fallou:equipped-changed'));
  } catch {
    // ignora
  }
}

/** Veste ou remove (tocar de novo remove) — um por categoria por vez.
 * No pet combina vários itens (um por lugar do corpo): vestir um fone
 * novo troca só o fone, o resto continua. */
export function toggleEquip(category: string, id: string): AccessoriesState {
  const s = loadAccessories();
  if (category === 'pet') {
    const current = s.petEquipped ?? [];
    if (current.includes(id)) return savePetEquipped(current.filter((x) => x !== id));
    const item = findAccessory('pet', id);
    if (!item || !(s.owned['pet'] ?? []).includes(id)) return s;
    const next = current.filter((x) => findAccessory('pet', x)?.petSlot !== item.petSlot);
    return savePetEquipped([...next, id]);
  }
  if (s.equipped[category] === id) {
    delete s.equipped[category];
  } else {
    const item = findAccessory(category, id);
    const uid = loadSessionProfile()?.uid;
    const expired =
      isTimedCategory(category) &&
      s.expires?.[expiryKey(category, id)] !== undefined &&
      s.expires[expiryKey(category, id)] <= Date.now();
    const canWear =
      item !== null && !expired &&
      ((s.owned[category] ?? []).includes(id) ||
        item.unlock.type === 'free' ||
        (item.unlock.type === 'exclusive' && item.unlock.uid === uid));
    if (!canWear) return s;
    s.equipped[category] = id;
  }
  saveAccessories(s);
  return s;
}

/** Salva a combinação vestida no pet (Estúdio do Pet). Só itens que o
 * usuário tem; um por lugar do corpo. */
export function savePetEquipped(ids: readonly string[]): AccessoriesState {
  const s = loadAccessories();
  const valid = petItemsByIds(ids.filter((id) => (s.owned['pet'] ?? []).includes(id))).map((i) => i.id);
  const equipped = { ...s.equipped };
  if (valid.length) equipped['pet'] = valid[0];
  else delete equipped['pet'];
  const next: AccessoriesState = { ...s, equipped, petEquipped: valid };
  saveAccessories(next);
  return next;
}

export interface OwnAccessoryOptions {
  /** Validade até esta época (ms). Entrega com prazo. */
  expiresAt?: number;
  /** Posse permanente — SÓ quando quem entrega diz isso explicitamente
   * (baú de boas-vindas, painel sem prazo, item do pet comprado). */
  permanent?: boolean;
}

/**
 * Dá a posse de um item. Permanente é decisão explícita de quem entrega
 * (check-up 2026-12-16, item 67): chamada sem `expiresAt` e sem
 * `permanent: true` NÃO torna item novo permanente nem apaga a validade
 * de quem já tinha — item novo sem prazo nem permanente é recusado
 * (retorna false, nada muda); quem já tinha mantém a validade exata.
 * `expiresAt` inválido (NaN/passado) e prazo+permanente juntos também
 * são recusados sem mudar nada.
 */
export function ownAccessory(
  category: string,
  id: string,
  options: OwnAccessoryOptions = {},
): boolean {
  const item = findAccessory(category, id);
  if (!item) return false;
  const { expiresAt, permanent } = options;
  if (permanent && expiresAt !== undefined) return false;
  if (expiresAt !== undefined && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
    return false;
  }
  // Sem trava de exclusividade aqui: a Oficial só chega a outro UID como
  // entrega do painel do UID 1 (ou posse do próprio dono).
  const s = loadAccessories();
  const list = s.owned[category] ?? [];
  const alreadyOwned = list.includes(id);
  if (!alreadyOwned && expiresAt === undefined && !permanent) return false;
  if (!alreadyOwned) {
    s.owned[category] = [...list, id];
  }
  const expires = { ...(s.expires ?? {}) };
  const key = expiryKey(category, id);
  if (permanent) {
    // Entrega permanente explícita: some a validade.
    delete expires[key];
  } else if (expiresAt === undefined) {
    // Sem intenção declarada: a validade de quem já tinha fica intacta.
  } else if (alreadyOwned && expires[key] === undefined) {
    // Já era permanente: uma entrega com prazo (baú, painel) nunca
    // transforma item permanente em item que vence.
  } else {
    // Nunca encurta uma validade maior que a pessoa já tinha
    // (ex.: comprou 31 dias e o baú entrega 7).
    expires[key] = Math.max(expires[key] ?? 0, expiresAt);
  }
  saveAccessories({ ...s, expires });
  return true;
}

/** Coleta um item de nível na aba de Nível (só quando o nível permite e
 * ainda não tem). Moldura coletada vale LEVEL_FRAME_DAYS dias; o resto é
 * permanente. Retorna false quando não pode coletar. */
export function collectLevelItem(category: string, id: string, level: number): boolean {
  const item = findAccessory(category, id);
  if (!item || item.unlock.type !== 'level') return false;
  if (level < item.unlock.level) return false;
  if (isOwned(category, id)) return false;
  // Moldura e bolha de nível têm prazo de 7 dias (renovável com
  // ouros); o resto coletado é permanente explícito. Quem já tinha
  // bolha de nível permanente cai na transição de 31 dias, não aqui:
  // collectLevelItem recusa quem já tem (isOwned acima).
  return isTimedCategory(category)
    ? ownAccessory(category, id, { expiresAt: Date.now() + LEVEL_TIMED_DAYS * 86_400_000 })
    : ownAccessory(category, id, { permanent: true });
}

/** Transição da bolha com prazo (Gabriel, 2026-12-16, Opção B):
 * bolha de loja/nível que estava permanente neste aparelho (sem
 * validade) vira 31 dias sem custo a partir de agora — ninguém perde
 * de repente o que já tinha pago/coletado, e a data aparece na
 * mochila. A bolha padrão nunca expira. Idempotente: bolha que já
 * tem validade (inclusive vencida) não é tocada, então não renova
 * sozinha a cada abertura. No servidor, a mesma transição é a
 * migração 071 sobre owned_items; posse de loja sem prova no
 * servidor continua saindo no merge (regra 055), sem virar posse
 * nova por esta função. Retorna os ids convertidos. */
export function migrateLegacyBubbleOwnership(now = Date.now()): string[] {
  const s = loadAccessories();
  const expires = { ...(s.expires ?? {}) };
  const converted: string[] = [];
  for (const id of s.owned['bubble'] ?? []) {
    const item = findAccessory('bubble', id);
    if (!item || isNeverExpiringBubble(item)) continue;
    if (item.unlock.type !== 'shop' && item.unlock.type !== 'level') continue;
    if (expires[expiryKey('bubble', id)] !== undefined) continue;
    expires[expiryKey('bubble', id)] = bubbleTransitionExpiry(now);
    converted.push(id);
  }
  if (converted.length) saveAccessories({ ...s, expires });
  return converted;
}

/** Migração única: remove TODAS as molduras de todo mundo, exceto a
 * Moldura Fallou Oficial do UID 1 (a única permanente do app). Roda uma
 * vez por aparelho na abertura do app — a posse é local, então cada
 * aparelho limpa a sua na primeira abertura da nova versão. */
export function migrateFramesWipe(uid: string): boolean {
  try {
    if (localStorage.getItem(FRAME_WIPE_FLAG)) return false;
  } catch {
    return false;
  }
  const s = loadAccessories();
  const keepOficial = String(uid) === '1';
  const ownedFrame = (s.owned['frame'] ?? []).filter((id) => keepOficial && id === 'frame-oficial');
  const next: AccessoriesState = {
    owned: { ...s.owned, frame: ownedFrame },
    equipped: { ...s.equipped },
    expires: { ...(s.expires ?? {}) },
  };
  if (next.equipped['frame'] && !(keepOficial && next.equipped['frame'] === 'frame-oficial')) {
    delete next.equipped['frame'];
  }
  for (const key of Object.keys(next.expires ?? {})) {
    if (key.startsWith('frame:') && !(keepOficial && key === 'frame:frame-oficial')) {
      delete next.expires![key];
    }
  }
  saveAccessories(next);
  try {
    localStorage.setItem(FRAME_WIPE_FLAG, '1');
  } catch {
    // ignora
  }
  return true;
}

export function isOwned(category: string, id: string): boolean {
  return (loadAccessories().owned[category] ?? []).includes(id);
}

export const ENTRY_WIPE_FLAG = 'fallou.entry.wipe.v1';

/** Efeitos de entrada antigos, removidos do catálogo em 2026-12-12 quando
 * os 10 efeitos VIP novos entraram. */
const OLD_ENTRY_IDS = ['entry-glow', 'entry-stars', 'entry-confetti', 'entry-wave'];

/** Migração única: tira os efeitos de entrada antigos da mochila e do
 * vestido de todo mundo (eles saíram do catálogo; quem tinha um equipado
 * fica sem efeito até comprar um novo na loja). Roda uma vez por aparelho
 * na abertura do app, igual à migração das molduras. */
export function migrateOldEntryEffects(): boolean {
  try {
    if (localStorage.getItem(ENTRY_WIPE_FLAG)) return false;
  } catch {
    return false;
  }
  const s = loadAccessories();
  const ownedEntry = (s.owned['entry'] ?? []).filter((id) => !OLD_ENTRY_IDS.includes(id));
  const next: AccessoriesState = {
    owned: { ...s.owned, entry: ownedEntry },
    equipped: { ...s.equipped },
    expires: { ...(s.expires ?? {}) },
  };
  if (next.equipped['entry'] && OLD_ENTRY_IDS.includes(next.equipped['entry'])) {
    delete next.equipped['entry'];
  }
  for (const id of OLD_ENTRY_IDS) {
    delete next.expires![expiryKey('entry', id)];
  }
  saveAccessories(next);
  try {
    localStorage.setItem(ENTRY_WIPE_FLAG, '1');
  } catch {
    // ignora
  }
  return true;
}

/* ---------------- família ---------------- */

export interface Family {
  name: string;
  createdAt: number;
}

export function loadFamily(): Family | null {
  return store.getJson<Family | null>(KEYS.family, null);
}

export function createFamily(name: string): Family {
  const f: Family = { name: name.trim().slice(0, 30), createdAt: Date.now() };
  store.setJson(KEYS.family, f);
  return f;
}

/** Rank da família a partir de membros (só o dono por enquanto) e presentes recebidos. */
export function familyRank(members: number, giftsValue: number): string {
  const score = members * 10 + Math.floor(giftsValue / 100);
  if (score >= 100) return 'Diamante';
  if (score >= 50) return 'Ouro';
  if (score >= 20) return 'Prata';
  return 'Bronze';
}

/* ---------------- presentes recebidos (galeria do perfil) ---------------- */

export interface ReceivedGift {
  giftId: string;
  giftName: string;
  icon: string;
  color: string;
  price: number;
  fromName: string;
  at: number;
}

export function loadReceivedGifts(): ReceivedGift[] {
  const list = store.getJson<ReceivedGift[]>(KEYS.receivedGifts, []);
  return Array.isArray(list) ? list : [];
}

export function recordGiftReceived(g: ReceivedGift): void {
  const list = loadReceivedGifts();
  store.setJson(KEYS.receivedGifts, [g, ...list].slice(0, 100));
}

/* ---------------- mensagens diretas (locais) ---------------- */

export interface DmMessage {
  id: string;
  fromUid: string;
  text: string;
  /** Só nas minhas: enviando / enviado (nuvem confirmou) / falhou. */
  status?: 'sending' | 'sent' | 'failed';
  /** URL do áudio (Cloudinary) quando a mensagem é de voz. */
  audioUrl?: string;
  /** Duração do áudio em segundos (arredondada). */
  audioDuration?: number;
  at: number;
  /** Lida pela outra pessoa (read_at da nuvem) — tick azul honesto. */
  readAt?: number;
}

export function loadDmThread(uid: string): DmMessage[] {
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  return all[uid] ?? [];
}

/**
 * Todos os históricos locais de uma vez (lista de conversas): chamar
 * loadDmThread por contato relê e reparseia o JSON inteiro a cada vez.
 */
/** Apaga só o espelho local de uma thread (ex.: /clear do canal oficial:
 * sem isto as mensagens "limpas" voltavam ao reabrir, vindas do aparelho). */
export function clearLocalDmThread(uid: string): void {
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  if (!(uid in all)) return;
  delete all[uid];
  store.setJson(KEYS.dmThreads, all);
}

export function loadAllDmThreads(): Record<string, DmMessage[]> {
  return store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
}

/** Atualiza status/id de uma DM local e avisa a conversa aberta. */
function updateLocalDm(
  uid: string,
  localId: string,
  patch: Partial<Pick<DmMessage, 'id' | 'status'>>,
): void {
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  const list = all[uid] ?? [];
  const msg = list.find((m) => m.id === localId);
  if (!msg) return;
  Object.assign(msg, patch);
  store.setJson(KEYS.dmThreads, all);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid } }));
  }
}

/** Falha de envio por sessão sem vínculo ganha explicação honesta
 * na tela (089 final), em vez de só "Não enviado" genérico. */
function announceDmUnlinkedIfNeeded(myUid: string): void {
  if (typeof window === 'undefined' || myUid === '1') return;
  void db.checkDmCloudSession(myUid).then((linked) => {
    if (linked === false) {
      window.dispatchEvent(new CustomEvent('fallou:dm-unlinked', { detail: { message: db.DM_UNLINKED_MESSAGE } }));
    }
  }).catch(() => undefined);
}

/** Envia (ou reenvia) uma DM já gravada localmente, marcando o status. */
function deliverDm(uid: string, msg: DmMessage, myUid: string): Promise<boolean> {
  if (!db.isSupabaseConfigured()) {
    updateLocalDm(uid, msg.id, { status: 'failed' });
    return Promise.resolve(false);
  }
  updateLocalDm(uid, msg.id, { status: 'sending' });
  const audio = msg.audioUrl ? { url: msg.audioUrl, duration: msg.audioDuration ?? 0 } : undefined;
  return db
    .sendDirectMessage(myUid, uid, msg.text, audio)
    .then((cloud) => {
      if (cloud) {
        updateLocalDm(uid, msg.id, { id: cloud.id, status: 'sent' });
        return true;
      }
      updateLocalDm(uid, msg.id, { status: 'failed' });
      announceDmUnlinkedIfNeeded(myUid);
      return false;
    })
    .catch(() => {
      updateLocalDm(uid, msg.id, { status: 'failed' });
      announceDmUnlinkedIfNeeded(myUid);
      return false;
    });
}

const DM_UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;

/** DM só para pessoa de verdade: nada de vazio, auto-DM, UID 0
 * (Fallou Oficial não recebe DM comum por esta porta), UID inválido
 * ou contato bloqueado por mim. */
function dmTargetOk(uid: string, myUid: string): boolean {
  return (
    DM_UID_RE.test(uid) &&
    DM_UID_RE.test(myUid) &&
    uid !== myUid &&
    !isBlocked(uid)
  );
}

function failedDm(myUid: string, text: string, audioUrl?: string, duration?: number): DmMessage {
  // Inválida não grava thread, não entrega e não manda push; volta
  // como 'failed' para a tela mostrar a falha em vez de fingir envio.
  return {
    id: randomUid(),
    fromUid: myUid,
    text: text.slice(0, 500),
    audioUrl,
    audioDuration: duration,
    at: Date.now(),
    status: 'failed',
  };
}

/** Reenvia uma DM que falhou (botão Reenviar na conversa). */
export function retryDm(uid: string, msgId: string, myUid: string): void {
  const msg = loadDmThread(uid).find((m) => m.id === msgId);
  if (!msg || msg.fromUid !== myUid) return;
  void deliverDm(uid, msg, myUid);
}

/**
 * Junta o histórico local com o da nuvem, sem duplicar: primeiro pelo id
 * (a DM enviada já espelhada ganha o id da nuvem), depois por conteúdo
 * (mesmo autor + mesmo texto/áudio + horário próximo).
 */
export function mergeDmThreads(local: DmMessage[], cloud: DmMessage[]): DmMessage[] {
  const out: DmMessage[] = [...local];
  const sameContent = (a: DmMessage, b: DmMessage) =>
    a.fromUid === b.fromUid &&
    a.text === b.text &&
    (a.audioUrl ?? '') === (b.audioUrl ?? '') &&
    Math.abs(a.at - b.at) < 15000;
  for (const m of cloud) {
    const localCopy = out.find((x) => x.id === m.id || sameContent(x, m));
    if (localCopy) {
      // A nuvem tem a mensagem: o envio foi confirmado, mesmo se a
      // resposta se perdeu e o status local ficou enviando/falhou.
      localCopy.id = m.id;
      localCopy.status = 'sent';
      if (m.readAt) localCopy.readAt = m.readAt;
      continue;
    }
    out.push({ ...m, status: 'sent' });
  }
  out.sort((a, b) => a.at - b.at);
  return out.slice(-200);
}

/** Texto de prévia da DM (lista/toast): sticker vira rótulo, nunca código cru. */
export function dmPreviewText(text: string): string {
  if (/^\[pet-sticker:(astuto|carismatico|apaixonado|energetico|misterioso|ousado)\]$/.test(text.trim())) {
    return 'Sticker do pet';
  }
  return text;
}

export function isPetStickerText(text: string): boolean {
  return /^\[pet-sticker:(astuto|carismatico|apaixonado|energetico|misterioso|ousado)\]$/.test(text.trim());
}

/** Aplica read_at numa DM minha já guardada e avisa a conversa aberta (S4). */
export function applyDmReadReceipt(otherUid: string, msgId: string, readAt: number): boolean {
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  const msg = (all[otherUid] ?? []).find((m) => m.id === msgId);
  if (!msg || msg.readAt) return false;
  msg.readAt = readAt;
  msg.status = 'sent';
  store.setJson(KEYS.dmThreads, all);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: otherUid } }));
  }
  return true;
}

// db.ts assina UPDATE de read_at e anuncia aqui (sem ciclo de import):
// o tick azul atualiza com a conversa aberta, sem reabrir (S4).
if (typeof window !== 'undefined') {
  window.addEventListener('fallou:dm-read', (e: Event) => {
    const d = (e as CustomEvent<{ otherUid?: string; id?: string; readAt?: number }>).detail;
    if (d?.otherUid && d.id && d.readAt) applyDmReadReceipt(d.otherUid, d.id, d.readAt);
  });
}

/** DM que chegou da nuvem (Realtime): guarda no espelho local e avisa a tela. */
export function receiveDm(uid: string, msg: DmMessage): void {
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  const list = all[uid] ?? [];
  if (list.some((m) => m.id === msg.id)) return;
  all[uid] = [...list, msg].slice(-200);
  store.setJson(KEYS.dmThreads, all);
  // DM de desconhecido não some da lista (S15): registra contato na hora
  // (nome provisório pelo UID) e troca pelo perfil real quando chegar.
  if (uid !== '0' && !getContact(uid) && !isBlocked(uid)) {
    recordContact({ uid, name: `UID ${uid}`, color: '#8b5cf6' });
    void getUserProfile(uid).then((p) => {
      if (p) {
        recordCloudContact(p);
        window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid } }));
      }
    }).catch(() => undefined);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid } }));
  }
}

/* ---------------- abrir DM pelo perfil (Mandar mensagem) ---------------- */

/** Handler registrado pelo App: abre a aba Mensagem na conversa com o contato. */
let dmRequestHandler: ((c: Contact) => void) | null = null;

export function setDmRequestHandler(h: ((c: Contact) => void) | null): void {
  dmRequestHandler = h;
}

/** Pede para abrir a DM com o contato (botão "Mandar mensagem" do perfil). */
export function requestDm(c: Contact): void {
  recordContact(c);
  dmRequestHandler?.(c);
}

export function sendDm(uid: string, text: string, myUid: string): DmMessage {
  const body = typeof text === 'string' ? text.trim().slice(0, 500) : '';
  if (!body || !dmTargetOk(uid, myUid)) return failedDm(myUid, body);
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  const msg: DmMessage = {
    id: randomUid(),
    fromUid: myUid,
    text: body,
    at: Date.now(),
    status: 'sending',
  };
  all[uid] = [...(all[uid] ?? []), msg].slice(-200);
  store.setJson(KEYS.dmThreads, all);
  // Nuvem (migração 015): status vira enviado só com confirmação;
  // falhou fica visível com botão de reenviar, sem fingir entrega.
  // Push só DEPOIS da entrega confirmada — antes avisava mesmo quando
  // a DM nunca chegava.
  void deliverDm(uid, msg, myUid).then((delivered) => {
    if (!delivered) return;
    const myName = loadSessionProfile()?.name ?? 'Alguém';
    void notifyUser(uid, myUid, 'message', { actorName: myName });
  });
  return msg;
}

/** Mensagem de voz na DM (item 7): o áudio já subiu p/ o Cloudinary — aqui só o link é guardado. */
export function sendDmVoice(uid: string, audioUrl: string, duration: number, myUid: string): DmMessage {
  const safeDuration =
    Number.isFinite(duration) && duration > 0 ? Math.min(120, Math.round(duration)) : 0;
  let safeAudio = '';
  try {
    const u = new URL(audioUrl);
    if (u.protocol === 'https:' && u.hostname.toLowerCase() === 'res.cloudinary.com') {
      safeAudio = u.toString();
    }
  } catch {
    safeAudio = '';
  }
  if (!safeAudio || safeDuration <= 0 || !dmTargetOk(uid, myUid)) {
    return failedDm(myUid, '', safeAudio || undefined, safeDuration || undefined);
  }
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  const msg: DmMessage = {
    id: randomUid(),
    fromUid: myUid,
    text: '',
    audioUrl: safeAudio,
    audioDuration: safeDuration,
    at: Date.now(),
    status: 'sending',
  };
  all[uid] = [...(all[uid] ?? []), msg].slice(-200);
  store.setJson(KEYS.dmThreads, all);
  void deliverDm(uid, msg, myUid).then((delivered) => {
    if (!delivered) return;
    const myName = loadSessionProfile()?.name ?? 'Alguém';
    void notifyUser(uid, myUid, 'message', { actorName: myName });
  });
  return msg;
}


/**
 * Apaga TODAS as conversas diretas (DMs) do usuário: na nuvem
 * (tabela direct_messages, enviadas e recebidas) e no aparelho
 * (todas as threads locais + contadores de não lidas das DMs).
 * NÃO apaga mensagens da sala, presentes, Momentos, amigos, perfil
 * ou carteira — só DMs.
 */
export async function deleteAllMyDMs(uid: string): Promise<boolean> {
  // Nuvem primeiro e conferindo o resultado (item 74): se a nuvem
  // recusar, o local NÃO é limpo fingindo exclusão — as conversas
  // continuam visíveis e quem chama pode avisar. Sem nuvem
  // configurada, a exclusão local é a exclusão de verdade.
  const cloudOk = await db.deleteAllDirectMessagesOnCloud(uid);
  if (!cloudOk) {
    // Erro visível (S5): anuncia para a tela mostrar toast e manter o
    // modal — nunca fechar como se tivesse excluído.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fallou:dm-delete-failed', { detail: { uid: 'all' } }));
    return false;
  }
  // Local: threads de DM zeradas + não lidas de DM zeradas. O canal
  // oficial (thread do UID 0, Fallou Oficial) fica — excluir conversas
  // apaga DMs com pessoas, não os avisos do app.
  const officialThread = loadDmThread('0');
  store.setJson(KEYS.dmThreads, officialThread.length > 0 ? { '0': officialThread } : {});
  const unread = loadUnread();
  let changed = false;
  for (const key of Object.keys(unread)) {
    if (key.startsWith('dm:')) {
      delete unread[key];
      changed = true;
    }
  }
  if (changed) store.setJson(KEYS.unread, unread);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: 'all' } }));
  }
  return true;
}

/**
 * Apaga SÓ a conversa direta com um contato: na nuvem (tabela
 * direct_messages, só o par uid/otherUid, nos dois sentidos) e no
 * aparelho (só aquela thread local + o contador de não lidas dela).
 * Outras conversas não são tocadas.
 * NÃO apaga mensagens da sala, presentes, Momentos, amigos, perfil
 * ou carteira — só essa DM.
 */
export async function deleteDmWith(uid: string, otherUid: string): Promise<boolean> {
  // Oficial (UID 0) nunca por aqui: só o UID 1 limpa com /clear.
  // Recusa do guard e recusa da nuvem caem no MESMO anúncio de falha
  // abaixo (uma conversa = um evento): thread local fica intacta.
  let cloudOk: boolean;
  if (otherUid === '0' || otherUid === uid) {
    cloudOk = false;
  } else {
    // Nuvem primeiro, conferindo o resultado: recusa da nuvem mantém a
    // thread local (nada de fingir que excluiu e a conversa voltar).
    cloudOk = await db.deleteDirectMessagesOnCloud(uid, otherUid);
  }
  if (!cloudOk) {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fallou:dm-delete-failed', { detail: { uid: otherUid } }));
    return false;
  }
  // Local: só a thread com esse contato + a não lida dela.
  const all = store.getJson<Record<string, DmMessage[]>>(KEYS.dmThreads, {});
  delete all[otherUid];
  store.setJson(KEYS.dmThreads, all);
  const unread = loadUnread();
  if (unread[`dm:${otherUid}`] !== undefined) {
    delete unread[`dm:${otherUid}`];
    store.setJson(KEYS.unread, unread);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: otherUid } }));
  }
  return true;
}

/* ---------------- não lidas / salas participadas ---------------- */

export function loadUnread(): Record<string, number> {
  return store.getJson<Record<string, number>>(KEYS.unread, {});
}

export function setUnread(key: string, n: number): void {
  const all = loadUnread();
  if (n <= 0) delete all[key];
  else all[key] = n;
  store.setJson(KEYS.unread, all);
}

/** Conversa aberta agora (chave `dm:<uid>` ou `official`), se houver. */
let openDmThreadKey: string | null = null;
export function setOpenDmThread(key: string | null): void {
  openDmThreadKey = key;
  if (key) setUnread(key, 0);
}
export function isDmThreadOpen(key: string): boolean {
  return openDmThreadKey === key;
}

/** Soma 1 nas não lidas — exceto da conversa aberta na tela, que a
 * pessoa está lendo agora (antes o contador ressuscitava com a
 * conversa aberta, dependendo da ordem das assinaturas). */
export function bumpUnread(key: string): void {
  if (isDmThreadOpen(key)) return;
  const all = loadUnread();
  all[key] = (all[key] ?? 0) + 1;
  store.setJson(KEYS.unread, all);
}

/** Total de mensagens não lidas (todas as chaves). */
export function totalUnread(): number {
  return Object.values(loadUnread()).reduce((a, b) => a + b, 0);
}

export function recordJoinedRoom(code: string): void {
  const list = store.getJson<string[]>(KEYS.joinedRooms, []);
  if (!list.includes(code)) store.setJson(KEYS.joinedRooms, [...list, code].slice(-50));
}

export function loadJoinedRooms(): string[] {
  return store.getJson<string[]>(KEYS.joinedRooms, []);
}
