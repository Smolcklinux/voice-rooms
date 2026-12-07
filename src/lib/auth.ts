import type { AuthProvider, Profile } from './types';
import { AVATAR_COLORS, avatarInitial } from './types';

/**
 * Autenticação LOCAL de demonstração — não há servidor de contas.
 * Contas de e-mail + senha ficam guardadas neste aparelho (localStorage),
 * com a senha armazenada apenas como hash SHA-256 com salt (nunca em texto
 * claro). Login social REAL via OAuth não existe aqui: os botões Google/Apple
 * criam um perfil local e registram o provedor escolhido; o código está
 * preparado para receber credenciais OAuth depois (ver README).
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

const ACCOUNTS_KEY = 'fallou.auth.accounts.v1';
const SESSION_KEY = 'fallou.auth.session.v1';
const LAST_METHOD_KEY = 'fallou.auth.lastMethod.v1';
const NEXT_UID_KEY = 'fallou.auth.nextUid.v1';
const USED_UIDS_KEY = 'fallou.auth.usedUids.v1';
const LEGACY_PROFILE_KEY = 'fallou.profile.v1';

const FIRST_USER_UID = 10000000;
const ADMIN_UID_MIN = 1;
const ADMIN_UID_MAX = 50;

/** E-mail do Gabriel (primeiro administrador, UID 1). */
export const ADMIN_EMAIL = 'gabrieln0661@gmail.com';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

/* ---------------- UID ---------------- */

/** Aloca o próximo UID livre. IDs 1–50 são reservados p/ administradores. */
export function allocateUid(isAdmin: boolean): string {
  const used = new Set<string>(readJson<string[]>(USED_UIDS_KEY, []));
  let uid: string;
  if (isAdmin) {
    uid = String(ADMIN_UID_MIN);
    while (used.has(uid) && Number(uid) <= ADMIN_UID_MAX) uid = String(Number(uid) + 1);
    if (Number(uid) > ADMIN_UID_MAX) throw new Error('Sem UID de administrador livre (1–50).');
  } else {
    let next = Number(localStorage.getItem(NEXT_UID_KEY) ?? FIRST_USER_UID);
    if (!Number.isFinite(next) || next < FIRST_USER_UID) next = FIRST_USER_UID;
    uid = String(next);
    while (used.has(uid)) {
      next += 1;
      uid = String(next);
    }
    localStorage.setItem(NEXT_UID_KEY, String(next + 1));
  }
  used.add(uid);
  writeJson(USED_UIDS_KEY, [...used]);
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
  return readJson<LocalAccount[]>(ACCOUNTS_KEY, []);
}

function saveAccounts(accounts: LocalAccount[]): void {
  writeJson(ACCOUNTS_KEY, accounts);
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
  const uid = allocateUid(isAdmin);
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
  return account;
}

export function createSocialAccount(
  provider: AuthProvider,
  profile: Omit<Profile, 'uid' | 'provider'>,
): LocalAccount {
  // Login social local: sem OAuth real, o provedor é apenas registrado no perfil.
  const uid = allocateUid(false);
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
  return account;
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
  return localStorage.getItem(SESSION_KEY);
}

export function setSession(uid: string): void {
  localStorage.setItem(SESSION_KEY, uid);
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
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
  const v = localStorage.getItem(LAST_METHOD_KEY);
  return v === 'google' || v === 'apple' || v === 'email' ? v : null;
}

export function setLastMethod(method: AuthProvider): void {
  localStorage.setItem(LAST_METHOD_KEY, method);
}

/* ---------------- migração do perfil antigo ---------------- */

/**
 * Nome do perfil local antigo ("Convidado-xxxx" ou nome editado), para
 * pré-preencher o cadastro. Nomes gerados "Convidado-..." não são nomes
 * reais, então retornam null.
 */
export function getLegacyGuestName(): string | null {
  try {
    const raw = localStorage.getItem(LEGACY_PROFILE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { name?: string };
    const name = (p.name ?? '').trim();
    if (!name || name.startsWith('Convidado-')) return null;
    return name.slice(0, 20);
  } catch {
    return null;
  }
}
