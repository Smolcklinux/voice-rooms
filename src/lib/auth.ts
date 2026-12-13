import type { AuthProvider, Profile } from './types';
import { AVATAR_COLORS, avatarInitial } from './types';
import { KEYS, moveScopedUserData, store } from './store';
import {
  allocateUidOnline,
  ensureProfile,
  findUidPromotion,
  getPhotoRemovalStatus,
  getProfileByEmail,
  getProfileOnCloud,
  markUidPromotionAdopted,
  photoRemovalAcknowledged,
} from './db';
import { remapLocalUid } from './uidAdoption';
import { getSupabase } from './supabase';
import { LEGAL_VERSION } from './legalVersion';
import { syncTermsAcceptance } from './db';

/**
 * Autenticação LOCAL de demonstração — não há servidor de contas.
 * Contas de e-mail + senha ficam guardadas neste aparelho (localStorage),
 * com a senha armazenada apenas como hash SHA-256 com salt (nunca em texto
 * claro). Login com Google REAL via OAuth do Supabase (quando configurado):
 * o botão Google redireciona para o Google e volta com a sessão; o nome e
 * a foto vêm do Google. O login com Apple continua local — o OAuth da Apple
 * exige conta paga de desenvolvedor e não está nesta versão.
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
  /** Aceite dos Termos/Política: quando (epoch ms) e qual versão
   * (LEGAL_VERSION em legal.ts). Ausente em contas antigas — a folha de
   * aceite aparece na próxima abertura e registra então. */
  termsAcceptedAt?: number;
  termsVersion?: string;
}

const FIRST_USER_UID = 10000000;
const ADMIN_UID_MIN = 1;
const ADMIN_UID_MAX = 50;

/** E-mail do Gabriel (primeiro administrador, UID 1). */
export const ADMIN_EMAIL = 'gabrieln0661@gmail.com';

/** E-mail reservado ao login Google verificado (nunca cadastro por senha). */
export function isReservedAdminEmail(email: string): boolean {
  return email.trim().toLowerCase() === ADMIN_EMAIL;
}

/**
 * A foto do Google vem como `https://lh3.googleusercontent.com/a/...=s96-c`:
 * o `-c` corta a foto em quadrado NO SERVIDOR — uma selfie em retrato perde
 * a testa e o queixo antes mesmo de chegar no app (por isso a foto do perfil
 * continuava cortada mesmo com o avatar exibindo a foto inteira). Sem o `-c`
 * e com tamanho maior (`=s512`), a foto vem inteira, sem corte.
 */
export function normalizeGooglePhotoUrl(url: string): string {
  const u = url.trim();
  if (!u || !u.includes('googleusercontent.com')) return u;
  return u
    .replace(/=s\d+-c(?=[&#]|$)/, '=s512')
    .replace(/=s\d+(?=[&#]|$)/, '=s512')
    .replace(/([?&])sz=\d+(?=[&#]|$)/, '$1sz=512');
}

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

const PBKDF2_ITERATIONS = 150_000;

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Hash de senha local com PBKDF2-HMAC-SHA256 (150 mil iterações).
 * Contas antigas (SHA-256 de 1 rodada / fallback) continuam entrando:
 * `verifyPassword` reconhece o formato antigo e faz upgrade transparente.
 * Sem WebCrypto (contexto não seguro) não criamos hash fraco novo.
 */
export async function hashPassword(password: string, salt: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('crypto-unavailable');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(salt) as BufferSource,
      iterations: PBKDF2_ITERATIONS,
    },
    key,
    256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(new Uint8Array(bits))}`;
}

async function legacyHashPassword(password: string, salt: string): Promise<string> {
  try {
    const data = new TextEncoder().encode(salt + ':' + password);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest));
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

/**
 * Fase 2 Fatia A (auditoria 2026-12-12, P0): sessão verificada no
 * Supabase Auth para contas de e-mail/senha + vínculo profiles.auth_id
 * (migração 028). A conta local continua existindo (offline e contas
 * antigas); a sessão verificada é o que o banco usa para saber quem é
 * o dono de verdade (base do RLS por dono da Fatia B).
 *
 * - Cadastro novo: signUp no Auth (com confirmação de e-mail ligada no
 *   painel, a sessão só vem depois de confirmar; o vínculo acontece no
 *   primeiro login confirmado).
 * - Conta antiga: no login com a senha certa, tenta signIn; se ainda
 *   não existe no Auth, signUp com a mesma senha — migração transparente.
 * - Qualquer falha aqui NÃO bloqueia o login local (comportamento
 *   preservado); só adia o vínculo.
 */
export async function ensureVerifiedEmailSession(
  email: string,
  password: string,
  uid: string,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !email || !password) return false;
  try {
    let session = (await sb.auth.signInWithPassword({ email, password })).data.session;
    if (!session) {
      session = (await sb.auth.signUp({ email, password })).data.session;
      if (!session) {
        // Confirmação de e-mail pendente: tenta entrar (se a confirmação
        // estiver desligada no painel, o signUp já devolve sessão).
        session = (await sb.auth.signInWithPassword({ email, password })).data.session;
      }
    }
    if (!session) return false;
    return linkAuthId(uid);
  } catch {
    return false;
  }
}

/** Vincula profiles.auth_id à sessão atual (migração 028). */
export async function linkAuthId(uid: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.rpc('link_my_auth_id', { p_uid: Number(uid) });
    return !error;
  } catch {
    return false;
  }
}

export async function createEmailAccount(
  email: string,
  password: string,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  const normEmail = email.trim().toLowerCase();
  // SEGURANÇA (teste de invasão 2026-12-12): e-mail digitado NÃO prova
  // identidade. Antes, digitar o e-mail do dono aqui criava conta local
  // UID 1/admin em qualquer aparelho. O e-mail do dono é reservado ao
  // login Google verificado; cadastro por e-mail nunca concede UID 1–50.
  if (normEmail === ADMIN_EMAIL) throw new Error('reserved-admin-email');
  const isAdmin = false;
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
    termsAcceptedAt: Date.now(),
    termsVersion: LEGAL_VERSION,
    profile: {
      ...profile,
      uid,
      provider: 'email',
      email: normEmail,
      isAdmin: isAdmin || undefined,
    },
  };
  saveAccounts([...listAccounts(), account]);
  mirrorTermsAcceptance(account);
  const synced = await syncAccountToCloud(account);
  // Fase 2 Fatia A: cria a sessão verificada e vincula o auth_id.
  await ensureVerifiedEmailSession(normEmail, password, synced.uid);
  return synced;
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
    termsAcceptedAt: Date.now(),
    termsVersion: LEGAL_VERSION,
    profile: { ...profile, uid, provider, isAdmin: undefined },
  };
  saveAccounts([...listAccounts(), account]);
  mirrorTermsAcceptance(account);
  return syncAccountToCloud(account);
}

/**
 * Garante a linha do perfil no Supabase (quando configurado). Se o UID
 * local colidiu com o de outro usuário na nuvem, a conta ganha o UID novo
 * do servidor (conta, sessão e perfil local são corrigidos juntos).
 * Sem Supabase ou sem rede, devolve a conta como está.
 */
/**
 * Adoção de promoção para ID administrativo (painel /pn, migração 020):
 * se o dono trocou o UID desta conta na nuvem, o aparelho adota o UID
 * novo na próxima abertura — conta, sessão, perfil e referências locais
 * (DMs, Momento, contatos...) são remapeados sem perder nada. Roda ANTES
 * do ensureProfile, senão o sync tentaria recriar o perfil no UID antigo.
 * Sem mapa de promoção (ou com e-mail divergente), não mexe em nada.
 */
async function adoptUidPromotion(account: LocalAccount): Promise<LocalAccount> {
  try {
    const promotion = await findUidPromotion(account.uid, account.email);
    if (!promotion) return account;
    const cloud = await getProfileOnCloud(promotion.newUid);
    if (!cloud) return account;
    if (
      account.email &&
      cloud.email &&
      cloud.email.trim().toLowerCase() !== account.email.trim().toLowerCase()
    ) {
      return account;
    }
    remapLocalUid(account.uid, promotion.newUid);
    const next: LocalAccount = {
      ...account,
      uid: promotion.newUid,
      profile: {
        ...account.profile,
        uid: promotion.newUid,
        isAdmin: true,
        // TAG/moldura exclusivas do UID 1 não acompanham a promoção.
        displayTag: undefined,
        frameId: account.profile.frameId === 'frame-oficial' ? undefined : account.profile.frameId,
      },
    };
    const accounts = listAccounts();
    const idx = accounts.findIndex((a) => a.uid === account.uid);
    if (idx >= 0) {
      accounts[idx] = next;
      saveAccounts(accounts);
    }
    if (getSessionUid() === account.uid) setSession(next.uid);
    void markUidPromotionAdopted(promotion.ids);
    return next;
  } catch {
    return account;
  }
}

async function syncAccountToCloud(input: LocalAccount): Promise<LocalAccount> {
  const account = await adoptUidPromotion(input);
  const ensured = await ensureProfile({
    uid: account.uid,
    email: account.email,
    provider: account.provider,
    name: account.profile.name,
    avatarColor: account.profile.color,
    avatarUrl: account.profile.avatarUrl,
    ageRange: account.profile.ageRange,
    interests: account.profile.interests,
    language: account.profile.language,
    vibe: account.profile.vibe,
    gender: account.profile.gender,
    isAdmin: account.profile.isAdmin,
  });
  if (!ensured?.uidChanged) return account;
  moveScopedUserData(account.uid, ensured.uidChanged);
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
  // Fase 2 Fatia A: quem já estava logado (sessão Google/Auth ativa)
  // vincula o auth_id na abertura do app, sem precisar relogar. Só
  // vincula se o e-mail da sessão confere com o da conta — a função
  // do banco confere de novo (migração 028).
  const sb = getSupabase();
  if (sb && next.email) {
    try {
      const { data } = await sb.auth.getSession();
      const sessionEmail = (data.session?.user?.email ?? '').trim().toLowerCase();
      if (sessionEmail && sessionEmail === next.email.trim().toLowerCase()) {
        await linkAuthId(next.uid);
      }
    } catch {
      // vínculo tenta de novo na próxima abertura
    }
  }
  return next.uid !== profile.uid ? next.profile : null;
}

/**
 * Relogin forçado único (pedido do Gabriel, 2026-12-12): quem ainda não
 * vinculou a conta (profiles.auth_id nulo) é deslogado uma vez na abertura
 * do app, para entrar de novo — e o login vincula a conta (Fatia A).
 * A flag local garante uma vez só por conta/aparelho: quem logar e ainda
 * estiver confirmando o e-mail não fica preso em loop de logout.
 * UID 1 e quem já vinculou nunca são deslogados por isto.
 */
export async function needsForcedRelogin(profile: Profile): Promise<boolean> {
  if (profile.uid === '1') return false;
  const account = listAccounts().find((a) => a.uid === profile.uid);
  if (!account?.email) return false;
  // Conta criada depois do reset (2026-12-13) já nasceu no fluxo novo:
  // nunca é deslogada por isto (auth_id pode estar pendente de confirmação).
  if (account.createdAt >= Date.parse('2026-12-13T00:00:00-03:00')) return false;
  const flag = `fallou.forcedRelogin.v1.${profile.uid}`;
  try {
    if (localStorage.getItem(flag)) return false;
  } catch {
    return false;
  }
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { data, error } = await sb
      .from('profiles')
      .select('auth_id')
      .eq('uid', Number(profile.uid))
      .maybeSingle();
    if (error || !data) return false;
    if (data.auth_id) return false;
    localStorage.setItem(flag, new Date().toISOString());
    localStorage.setItem(
      'fallou.reloginNotice',
      'Atualizamos a segurança do Fallou. Entre de novo com seu e-mail e senha (ou Google) para vincular sua conta — é rapidinho e só desta vez.',
    );
    return true;
  } catch {
    return false;
  }
}

export async function verifyPassword(account: LocalAccount, password: string): Promise<boolean> {
  if (!account.passwordHash) return false;
  if (account.passwordHash.startsWith('pbkdf2$')) {
    return (await hashPassword(password, account.salt)) === account.passwordHash;
  }
  // Formato antigo: confere e, se a senha estiver certa, troca o hash
  // guardado pelo PBKDF2 novo (upgrade transparente no login).
  const legacy = await legacyHashPassword(password, account.salt);
  const fallback = fallbackHash(account.salt + ':' + password);
  if (legacy !== account.passwordHash && fallback !== account.passwordHash) return false;
  try {
    const upgraded = await hashPassword(password, account.salt);
    saveAccounts(
      listAccounts().map((a) =>
        a.uid === account.uid && a.email === account.email ? { ...a, passwordHash: upgraded } : a,
      ),
    );
  } catch {
    // Sem WebCrypto: mantém o hash antigo; o login em si já foi provado.
  }
  return true;
}

export function updateAccountProfile(uid: string, profile: Profile): void {
  const accounts = listAccounts();
  const idx = accounts.findIndex((a) => a.uid === uid);
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], profile };
    saveAccounts(accounts);
  }
}

/* ---------------- login com Google (OAuth real via Supabase) ---------------- */

/**
 * Inicia o login com Google de verdade: redireciona para o Google e volta
 * para o app (window.location.origin). Só funciona quando o Supabase está
 * configurado E o provedor Google está habilitado no painel do Supabase
 * (Auth > Providers > Google, com Client ID/Secret) — sem isso o Supabase
 * devolve erro e o botão mostra que o login ainda não foi habilitado.
 * Sem Supabase, devolve { ok: false, reason: 'not-configured' } e quem
 * chama cai para o comportamento local atual.
 */
export async function signInWithGoogle(): Promise<
  { ok: true } | { ok: false; reason: 'not-configured' | 'provider-disabled' | 'error'; detail?: string }
> {
  const sb = getSupabase();
  if (!sb) return { ok: false, reason: 'not-configured' };
  try {
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      const msg = error.message ?? '';
      if (/provider (is not|not) enabled/i.test(msg) || /unsupported provider/i.test(msg)) {
        return { ok: false, reason: 'provider-disabled', detail: msg };
      }
      return { ok: false, reason: 'error', detail: msg };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'error', detail: String(e) };
  }
}

/**
 * Ao carregar o app: verifica se há sessão do Supabase (volta do OAuth do
 * Google) e transforma o usuário do Google num perfil do app.
 *
 * - Nome e foto vêm do user_metadata do Google (a foto vai para avatarUrl).
 * - O UID continua numérico de 8 dígitos: reutiliza o UID do perfil que já
 *   existir na nuvem para este e-mail; se for conta nova, aloca via rpc
 *   next_user_uid() (admin 1–50; Gabriel = 1) e espelha o perfil na tabela
 *   profiles, corrigindo colisão de UID como nas contas de e-mail.
 * - Sem sessão ou sem Supabase, devolve null e o app segue o fluxo normal.
 */
export async function loadGoogleSessionProfile(): Promise<Profile | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    const email = (user.email ?? '').trim().toLowerCase();
    if (!email) return null;
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    // Nome de usuário é o digitado no cadastro (tela Complete seu
    // cadastro), nunca o nome da conta Google. Foto do Google só como
    // reserva, se o usuário não selecionar uma foto própria.
    let avatarUrl = normalizeGooglePhotoUrl(String(meta.avatar_url ?? meta.picture ?? '').trim()) || undefined;
    const isGabriel = email === ADMIN_EMAIL;

    // Conta local Google com este e-mail (do fluxo antigo ou de login anterior).
    let account = listAccounts().find((a) => a.provider === 'google' && a.email === email);
    // Perfil na nuvem com este e-mail: o UID dele é o que vale (inclusive
    // depois de uma promoção para ID administrativo pelo painel /pn).
    const cloud = await getProfileByEmail(email);
    let uid = cloud?.uid ?? account?.uid ?? null;
    if (!uid) {
      uid = (await allocateUidOnline(isGabriel, email)) ?? allocateUid(isGabriel);
    }
    const uidNum = Number(uid);
    const isAdmin = isGabriel || (uidNum >= 1 && uidNum <= 50);
    // Foto removida pela staff não volta pelo login Google.
    const removal = await getPhotoRemovalStatus(uid);
    const photoRemoved =
      removal !== null &&
      !removal.avatarUrl &&
      removal.coverPhotos.length === 0 &&
      !photoRemovalAcknowledged(uid, removal.removedAt);
    if (photoRemoved) avatarUrl = undefined;
    const color = account?.profile.color ?? AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    if (account) {
      // Conta existente: nome e foto escolhidos pelo usuário ficam;
      // foto do Google só entra se ele nunca selecionou uma.
      const name = account.profile.name;
      const next: LocalAccount = {
        ...account,
        uid,
        profile: {
          ...account.profile,
          uid,
          name,
          avatar: avatarInitial(name),
          color,
          email,
          avatarUrl: photoRemoved ? undefined : (account.profile.avatarUrl ?? avatarUrl),
          coverPhotos: photoRemoved ? [] : account.profile.coverPhotos,
          isAdmin: isAdmin || undefined,
        },
      };
      if (account.uid !== uid) moveScopedUserData(account.uid, uid);
      const accounts = listAccounts();
      const idx = accounts.findIndex((a) => a.uid === account!.uid);
      if (idx >= 0) {
        accounts[idx] = next;
        saveAccounts(accounts);
      }
      if (getSessionUid() === account.uid) setSession(uid);
      account = next;
    } else {
      // Conta nova via Google: nome vazio até o cadastro (Complete seu
      // cadastro pede o nome de usuário); foto do Google como reserva.
      const name = cloud?.name && cloud.name.trim().length >= 2 ? cloud.name : '';
      account = {
        uid,
        email,
        passwordHash: '',
        salt: '',
        provider: 'google',
        createdAt: Date.now(),
        profile: {
          uid,
          name,
          avatar: avatarInitial(name || 'U'),
          color,
          email,
          provider: 'google',
          avatarUrl,
          isAdmin: isAdmin || undefined,
        },
      };
      saveAccounts([...listAccounts(), account]);
    }
    // Espelha na nuvem (cria a linha ou atualiza nome/foto; corrige colisão de UID).
    const synced = await syncAccountToCloud(account);
    await linkAuthId(synced.uid);
    setSession(synced.uid);
    setLastMethod('google');
    return synced.profile;
  } catch {
    return null;
  }
}

/**
 * Atualiza a foto do perfil de uma conta Google já logada (roda a cada
 * abertura do app, quando há sessão local).
 *
 * Causa raiz da foto sumida: `loadGoogleSessionProfile` só roda quando não
 * há sessão local — quem já tinha conta local (criada antes do OAuth real)
 * nunca teve a foto do Google buscada. E o `ensureProfile` do boot
 * sobrescrevia `avatar_url` na nuvem com null quando o perfil local não
 * tinha foto (agora preservado em db.ts).
 *
 * - Foto no Google (user_metadata.avatar_url/picture) → vira o avatar
 *   local e da nuvem (só quando mudou).
 * - Sem foto no Google, mas com foto na nuvem → adota a da nuvem.
 * - Sem foto em lugar nenhum → null (o usuário pode enviar uma foto pelo
 *   AvatarPicker, na aba Eu).
 */
export async function refreshGoogleProfilePhoto(profile: Profile): Promise<Profile | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const account = listAccounts().find((a) => a.uid === profile.uid);
    if (!account || account.provider !== 'google') return null;
    // Foto removida pela staff (migração 020) não volta pela foto do Google.
    const removal = await getPhotoRemovalStatus(profile.uid);
    if (
      removal !== null &&
      !removal.avatarUrl &&
      removal.coverPhotos.length === 0 &&
      !photoRemovalAcknowledged(profile.uid, removal.removedAt)
    ) {
      return null;
    }
    let photo: string | undefined;
    const { data } = await sb.auth.getSession();
    const user = data.session?.user;
    if (user) {
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      photo = normalizeGooglePhotoUrl(String(meta.avatar_url ?? meta.picture ?? '').trim()) || undefined;
    }
    if (!photo) {
      // Sem foto no Google: adota a foto que já estiver na nuvem (também
      // normalizada — ela pode ser a URL antiga do Google, com o corte).
      const cloud = await getProfileByEmail(account.email);
      photo = cloud?.avatarUrl ? normalizeGooglePhotoUrl(cloud.avatarUrl) : undefined;
    }
    if (!photo || photo === account.profile.avatarUrl) return null;
    // Foto personalizada (ex.: enviada pelo AvatarPicker para o
    // Cloudinary) nunca é sobrescrita pela foto do Google — era isso
    // que fazia a foto do usuário "voltar" a cada abertura do app: o
    // boot buscava a foto do Google e ela era diferente da personalizada.
    // Só adota a foto do Google quando ainda não há foto ou quando a
    // foto atual já é a do Google.
    const current = account.profile.avatarUrl ?? '';
    if (current && !current.includes('googleusercontent.com')) return null;
    const next: LocalAccount = {
      ...account,
      profile: { ...account.profile, avatarUrl: photo },
    };
    const accounts = listAccounts();
    const idx = accounts.findIndex((a) => a.uid === account.uid);
    if (idx >= 0) {
      accounts[idx] = next;
      saveAccounts(accounts);
    }
    const synced = await syncAccountToCloud(next);
    return synced.profile;
  } catch {
    return null;
  }
}

/** Encerra a sessão do Supabase (logout do Google) — best-effort. */
export async function signOutFromCloud(): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  try {
    await sb.auth.signOut();
  } catch {
    // ignora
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
export const SESSION_VERSION = 3;

/** Atualização 2026-12-13: desconecta todos uma vez para forçar o registro
 * novo. Sessão antiga é encerrada e contas locais antigas são limpas;
 * a versão gravada garante que não desloga em loop após registrar de novo. */
/** Apaga o token de sessão do Supabase guardado no aparelho (chaves
 * `sb-...-auth-token`). Sem isto, o `signOut()` assíncrono podia perder a
 * corrida com a abertura do app: `loadGoogleSessionProfile` lia o token
 * antigo e recriava a conta do Google sozinho, furando a desconexão
 * forçada do reset. Apagar a chave é síncrono e acontece antes de
 * qualquer leitura de sessão na abertura. */
function clearSupabaseTokenKeys(): void {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('sb-')) localStorage.removeItem(key);
  }
}

export function enforceSessionVersion(): void {
  try {
    if (localStorage.getItem('fallou.sessionVersion') !== String(SESSION_VERSION)) {
      const hadSession = Boolean(getSessionUid()) || listAccounts().length > 0;
      clearSession();
      store.setJson(KEYS.accounts, []);
      // Limpeza completa do reset: mochila, moedas, cristais, presentes e
      // caches locais dos usuários antigos somem junto — e o token do
      // Supabase/Google também, para a conta antiga não voltar sozinha.
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('fallou.') && key !== 'fallou.sessionVersion') localStorage.removeItem(key);
      }
      clearSupabaseTokenKeys();
      localStorage.setItem('fallou.sessionVersion', String(SESSION_VERSION));
      if (hadSession) {
        localStorage.setItem(
          'fallou.reloginNotice',
          'Sessão expirada: sua conta foi resetada. Crie sua conta novamente para continuar.',
        );
        const sb = getSupabase();
        if (sb) void sb.auth.signOut().catch(() => undefined);
      }
    }
    // Varredura única para aparelhos que já abriram a versão do reset
    // antes desta correção: se não há sessão nem conta local, um token
    // do Supabase sobrando é órfão da conta antiga e sai. Quem já se
    // recadastrou tem sessão local e não é tocado; a volta do login
    // Google (código na URL) também não é tocada.
    if (!localStorage.getItem('fallou.resetOrphanSweep.v1')) {
      const oauthReturn = /[?&#](code|access_token)=/.test(window.location.href);
      if (!oauthReturn) {
        if (!getSessionUid() && listAccounts().length === 0) clearSupabaseTokenKeys();
        localStorage.setItem('fallou.resetOrphanSweep.v1', '1');
      }
    }
  } catch { /* sem storage, segue */ }
}

export function loadSessionProfile(): Profile | null {
  enforceSessionVersion();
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


/* ---------------- aceite dos Termos/Política (LGPD/CDC) ---------------- */

/** true se a conta ainda não aceitou a versão vigente dos Termos. */
export function needsTermsAcceptance(uid: string): boolean {
  const account = listAccounts().find((a) => a.uid === uid);
  if (!account) return false;
  return account.termsVersion !== LEGAL_VERSION || !account.termsAcceptedAt;
}

/**
 * Registra o aceite dos Termos/Política (data, hora e versão) na conta
 * local e espelha na nuvem (profiles.terms_*, migração 022; best-effort —
 * sem a migração, fica só local e tenta de novo no próximo aceite/boot).
 */
export function recordTermsAcceptance(uid: string): void {
  const now = Date.now();
  const accounts = listAccounts().map((a) =>
    a.uid === uid ? { ...a, termsAcceptedAt: now, termsVersion: LEGAL_VERSION } : a,
  );
  saveAccounts(accounts);
  void syncTermsAcceptance(uid, new Date(now).toISOString(), LEGAL_VERSION);
}

/** Espelha na nuvem um aceite já registrado localmente (ex.: cadastro). */
export function mirrorTermsAcceptance(account: LocalAccount): void {
  if (account.termsAcceptedAt && account.termsVersion) {
    void syncTermsAcceptance(
      account.uid,
      new Date(account.termsAcceptedAt).toISOString(),
      account.termsVersion,
    );
  }
}
