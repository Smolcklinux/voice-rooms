import type { AuthProvider, Profile } from './types';
import { AVATAR_COLORS, avatarInitial } from './types';
import { KEYS, store } from './store';
import { allocateUidOnline, ensureProfile } from './db';

/**
 * Autenticação LOCAL de demonstração — não há servidor de contas.
 * Contas de e-mail + senha ficam guardadas neste aparelho (localStorage),
 * com a senha armazenada apenas como hash SHA-256 com salt (nunca em texto
 * claro). Login social REAL via OAuth não existe aqui: os botões Google/Apple
 * criam um perfil local e registram o provedor escolhido; o código está
 * preparado para receber credenciais OAuth depois (ver README).
 *
 * Com o Supabase configurado (ver src/lib/db.ts), o UID passa a ser alocado
 * no servidor (rpc next_user_uid) e o perfil é espelhado na tabela profiles
 * — a conta em si continua local; só o UID e o perfil viajam para a nuvem.
 */

export interface LocalAccount {
  uid: string; // UID numérico (8 dígitos; 1–50 reservados p/ admins)
  email: string; // vazio p/ contas sociais locais
  passwordHash: string; // '' p/ contas sociais locais
  salt: string;
  provider: AuthProvider;
  createdAt: number;
  profile: Profile;
}

const FIRST_USER_UID = 10000000;
const ADMIN_UID_MIN = 1;
const ADMIN_UID_MAX = 50;

/** E-mail do Gabriel (primeiro administrador, UID 1). */
export const ADMIN_EMAIL = 'gabrieln0661@gmail.com';

/* ---------------- UID ---------------- */

/** Aloca o próximo UID livre. IDs 1–50 são reservados p/ administradores. */
export function allocateUid(isAdmin: boolean): string {
  const used = new Set<string>(store.getJson<string[]>(KEYS.usedUids, []));
  let uid: string;
  if (isAdmin) {
    uid = String(ADMIN_UID_MIN);
    while (used.has(uid) && Number(uid) <= ADMIN_UID_MAX) uid = String(Number(uid) + 1);
    if (Number(uid) > ADMIN_UID_MAX) throw new Error('Sem UID de administrador livre (1–50).');
  } else {
    let next = Number(store.getString(KEYS.nextUid) ?? FIRST_USER_UID);
    if (!Number.isFinite(next) || next < FIRST_USER_UID) next = FIRST_USER_UID;
    uid = String(next);
    while (used.has(uid)) {
      next += 1;
      uid = String(next);
    }
    store.setString(KEYS.nextUid, String(next + 1));
  }
  used.add(uid);
  store.setJson(KEYS.usedUids, [...used]);
  return uid;
}

/* ---------------- hash da senha ---------------- */

function randomSalt(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fallback simples (não criptográfico) p/ contextos sem crypto.subtle. */
function fallbackHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export async function hashPassword(password: string, salt: string): Promise<string> {
  try {
    const data = new TextEncoder().encode(salt + ':' + password);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return fallbackHash(salt + ':' + password);
  }
}

export function newSalt(): string {
  return randomSalt();
}

/* ---------------- contas ---------------- */

export function listAccounts(): LocalAccount[] {
  return store.getJson<LocalAccount[]>(KEYS.accounts, []);
}

function saveAccounts(accounts: LocalAccount[]): void {
  store.setJson(KEYS.accounts, accounts);
}

export function findAccountByEmail(email: string): LocalAccount | undefined {
  const norm = email.trim().toLowerCase();
  return listAccounts().find((a) => a.email === norm && a.provider === 'email');
}

export function findAccountByProvider(provider: AuthProvider): LocalAccount | undefined {
  return listAccounts().find((a) => a.provider === provider);
}

export async function createEmailAccount(
  email: string,
  password: string,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  const normEmail = email.trim().toLowerCase();
  const isAdmin = normEmail === ADMIN_EMAIL;
  // Com Supabase configurado, o UID vem do servidor (sem colisão entre aparelhos).
  const onlineUid = await allocateUidOnline(isAdmin, normEmail);
  const uid = onlineUid ?? allocateUid(isAdmin);
  const salt = newSalt();
  const account: LocalAccount = {
    uid,
    email: normEmail,
    passwordHash: await hashPassword(password, salt),
    salt,
    provider: 'email',
    createdAt: Date.now(),
    profile: {
      ...profile,
      uid,
      provider: 'email',
      email: normEmail,
      isAdmin: isAdmin || undefined,
    },
  };
  saveAccounts([...listAccounts(), account]);
  return syncAccountToCloud(account);
}

export async function createSocialAccount(
  provider: AuthProvider,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  // Login social local: sem OAuth real, o provedor é apenas registrado no perfil.
  const onlineUid = await allocateUidOnline(false, '');
  const uid = onlineUid ?? allocateUid(false);
  const account: LocalAccount = {
    uid,
    email: '',
    passwordHash: '',
    salt: '',
    provider,
    createdAt: Date.now(),
    profile: { ...profile, uid, provider, isAdmin: undefined },
  };
  saveAccounts([...listAccounts(), account]);
  return syncAccountToCloud(account);
}

/**
 * Garante a linha do perfil no Supabase (quando configurado). Se o UID
 * local colidiu com o de outro usuário na nuvem, a conta ganha o UID novo
 * do servidor (conta, sessão e perfil local são corrigidos juntos).
 * Sem Supabase ou sem rede, devolve a conta como está.
 */
async function syncAccountToCloud(account: LocalAccount): Promise<LocalAccount> {
  const ensured = await ensureProfile({
    uid: account.uid,
    email: account.email,
    provider: account.provider,
    name: account.profile.name,
    avatarColor: account.profile.color,
    ageRange: account.profile.ageRange,
    interests: account.profile.interests,
    language: account.profile.language,
    vibe: account.profile.vibe,
    isAdmin: account.profile.isAdmin,
  });
  if (!ensured?.uidChanged) return account;
  const used = new Set<string>(store.getJson<string[]>(KEYS.usedUids, []));
  used.add(ensured.uidChanged);
  store.setJson(KEYS.usedUids, [...used]);
  const next: LocalAccount = {
    ...account,
    uid: ensured.uidChanged,
    profile: { ...account.profile, uid: ensured.uidChanged },
  };
  const accounts = listAccounts();
  const idx = accounts.findIndex((a) => a.uid === account.uid);
  if (idx >= 0) {
    accounts[idx] = next;
    saveAccounts(accounts);
  }
  if (getSessionUid() === account.uid) setSession(next.uid);
  return next;
}

/**
 * Sincroniza o perfil da sessão com o Supabase (contas criadas antes de o
 * Supabase existir, ou offline). Devolve o perfil corrigido quando o UID
 * mudou, ou null quando nada mudou / sem Supabase / sem rede.
 */
export async function syncSessionProfileToCloud(profile: Profile): Promise<Profile | null> {
  const account = listAccounts().find((a) => a.uid === profile.uid);
  if (!account) return null;
  const next = await syncAccountToCloud(account);
  return next.uid !== profile.uid ? next.profile : null;
}

export async function verifyPassword(account: LocalAccount, password: string): Promise<boolean> {
  if (!account.passwordHash) return false;
  const hash = await hashPassword(password, account.salt);
  return hash === account.passwordHash;
}

export function updateAccountProfile(uid: string, profile: Profile): void {
  const accounts = listAccounts();
  const idx = accounts.findIndex((a) => a.uid === uid);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], profile };
    saveAccounts(accounts);
  }
}

/* ---------------- sessão ---------------- */

export function getSessionUid(): string | null {
  return store.getString(KEYS.session);
}

export function setSession(uid: string): void {
  store.setString(KEYS.session, uid);
}

export function clearSession(): void {
  store.remove(KEYS.session);
}

/** Perfil da sessão atual (null = ninguém logado). */
export function loadSessionProfile(): Profile | null {
  const uid = getSessionUid();
  if (!uid) return null;
  const account = listAccounts().find((a) => a.uid === uid);
  if (!account) return null;
  return normalizeStoredProfile(account.profile);
}

function normalizeStoredProfile(p: Profile): Profile {
  const name = (p.name || 'Usuário').slice(0, 20);
  return {
    ...p,
    name,
    avatar: avatarInitial(name),
    color: p.color ?? AVATAR_COLORS[0],
    interests: p.interests ?? [],
    language: p.language ?? 'pt-BR',
    vibe: p.vibe ?? 'Descontraída',
  };
}

/* ---------------- último método usado ---------------- */

export function getLastMethod(): AuthProvider | null {
  const v = store.getString(KEYS.lastMethod);
  return v === 'google' || v === 'apple' || v === 'email' ? v : null;
}

export function setLastMethod(method: AuthProvider): void {
  store.setString(KEYS.lastMethod, method);
}

/* ---------------- migração do perfil antigo ---------------- */

/**
 * Nome do perfil local antigo ("Convidado-xxxx" ou nome editado), para
 * pré-preencher o cadastro. Nomes gerados "Convidado-..." não são nomes
 * reais, então retornam null.
 */
export function getLegacyGuestName(): string | null {
  const p = store.getJson<{ name?: string } | null>(KEYS.legacyProfile, null);
  if (!p) return null;
  const name = (p.name ?? '').trim();
  if (!name || name.startsWith('Convidado-')) return null;
  return name.slice(0, 20);
}
