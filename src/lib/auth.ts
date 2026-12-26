import type { AuthProvider, Profile } from './types';
import { AVATAR_COLORS, avatarInitial } from './types';
import { KEYS, moveScopedUserData, store } from './store';
import {
  allocateUidOnline,
  ensureProfile,
  findUidPromotion,
  getPhotoRemovalStatus,
  getOwnCloudProfile,
  getProfileByEmail,
  getProfileOnCloud,
  isPhotoRemovalActive,
  markUidPromotionAdopted,
} from './db';
import { remapLocalUid } from './uidAdoption';
import {
  FIRST_USER_UID as FIRST_USER_UID_VALUE,
  OWNER_EMAIL,
  RESERVED_OWNER_MESSAGE,
  decideRegistrationUid,
  isOwnerEmail,
  normalizeGender,
  registrationMissingFields,
} from './registrationDecision';
import { isValidCountry } from './countries';
import { getSupabase } from './supabase';
import {
  APK_AUTH_CALLBACK_URL,
  GoogleLaunchGuard,
  createAuthCallbackHandler,
  googleOAuthRedirectTo,
  isAuthCallbackReturn,
  isFallouAndroidApp,
  runGoogleLaunchOnce,
  type AuthCallbackOutcome,
} from './oauthReturn';
import { LEGAL_VERSION } from './legalVersion';
import { syncProfileFields, syncTermsAcceptance } from './db';
import { ageFromBirthDate } from './personality';
import { sanitizeMomentCloudCode } from './momentSync';
import { safeImageUrl } from './wireGuard';
import { isRpcMissingError } from './serverRpc';

/**
 * Autenticação LOCAL de demonstração — não há servidor de contas.
 * Contas de e-mail + senha ficam guardadas neste aparelho (localStorage),
 * com a senha armazenada apenas como hash SHA-256 com salt (nunca em texto
 * claro). Login com Google REAL via OAuth do Supabase (quando configurado):
 * o botão Google redireciona para o Google e volta com a sessão; o nome e
 * a foto vêm do Google. O botão Apple SAIU das telas (Gabriel,
 * 2026-12-16): não existe login Apple de verdade e a conta antiga
 * só-local era um toque para entrar na conta anterior (V06). Quem já
 * tem conta Apple neste aparelho vincula um e-mail mantendo o UID
 * (linkLegacyAppleAccount); Apple só volta com OAuth real.
 *
 * Com o Supabase configurado (ver src/lib/db.ts), o UID passa a ser alocado
 * no servidor pelo register_profile (ponte 087: next_user_uid vira
 * interno do servidor, sem execute do cliente) e o perfil é
 * espelhado na tabela profiles
 * — a conta em si continua local; só o UID e o perfil viajam para a nuvem.
 */

export interface LocalAccount {
  uid: string; // UID numérico (comum a partir de 100000; 1–50 reservados p/ admins)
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
  /** Aviso transitório (não gravado): sessão verificada falhou e a tela
   * precisa mostrar, em vez de falhar em silêncio. */
  authWarning?: string;
}

export type AuthErrorCode =
  | 'reserved-admin-email'
  | 'email-already-registered'
  | 'email-confirmation-required'
  | 'wrong-password'
  | 'network'
  | 'not-configured'
  | 'link-failed'
  | 'weak-password'
  | 'rate-limited';

export class AuthFlowError extends Error {
  code: AuthErrorCode;
  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function authErrorMessage(e: unknown): string {
  if (e instanceof AuthFlowError) return e.message;
  if (e instanceof Error && e.message === 'reserved-admin-email') {
    return RESERVED_OWNER_MESSAGE;
  }
  return 'Não consegui concluir agora. Confira a conexão e tente de novo.';
}

/** Piso do UID comum (reset aprovado por Gabriel em 2026-12-16):
 * comum a partir de 100000; 1–50 reservados p/ admins (Gabriel = 1). */
export const FIRST_USER_UID = FIRST_USER_UID_VALUE;
const ADMIN_UID_MIN = 1;
const ADMIN_UID_MAX = 50;

/** E-mail do Gabriel (dono, UID 1) — definição única em
 * registrationDecision.ts, compartilhada com db.ts sem ciclo. */
export const ADMIN_EMAIL = OWNER_EMAIL;
export { RESERVED_OWNER_MESSAGE };

/* -------- retorno OAuth/link de e-mail (PKCE, APK e web) -------- */

/**
 * Tratador único da volta de login: troca o ?code= pela sessão uma só
 * vez, limpa a URL e avisa erro na tela de acesso. Quem lê sessão no
 * boot (loadGoogleSessionProfile, currentAuthEmail) espera ele antes —
 * getSession() antes do exchange terminar enxergaria "sem sessão" e a
 * pessoa cairia na tela de acesso mesmo tendo voltado logada do Google.
 */
const handleAuthCallback = createAuthCallbackHandler({
  getClient: () => {
    const sb = getSupabase();
    if (!sb) return null;
    return {
      exchangeCodeForSession: (code) => sb.auth.exchangeCodeForSession(code),
      setSession: (tokens) => sb.auth.setSession(tokens),
    };
  },
  replaceUrl: (url) => {
    window.history.replaceState(window.history.state, '', url);
  },
  notifyError: (message) => {
    try {
      localStorage.setItem('fallou.reloginNotice', message);
    } catch { /* ignora */ }
  },
  recoveryPendingEmail: () => {
    try {
      return (localStorage.getItem('fallou.passwordRecoveryPending') ?? '')
        .trim()
        .toLowerCase();
    } catch {
      return '';
    }
  },
  clearRecoveryPending: () => {
    try {
      localStorage.removeItem('fallou.passwordRecoveryPending');
    } catch { /* ignora */ }
  },
});

export function ensureAuthCallbackHandled(): Promise<AuthCallbackOutcome> {
  try {
    return handleAuthCallback(window.location.href);
  } catch {
    return Promise.resolve({ kind: 'none', ok: true, isRecovery: false });
  }
}

/**
 * Para onde link de e-mail (recuperação/confirmação) deve voltar.
 * Com PKCE o code_verifier fica neste aparelho/navegador: pedido dentro
 * do APK, o link precisa reabrir o APK (deep link), senão abre no Chrome
 * onde não há verifier e a troca falha. No navegador comum, origem.
 */
function emailLinkRedirectTo(): string {
  return isFallouAndroidApp() ? APK_AUTH_CALLBACK_URL : window.location.origin;
}

/** signUp: web segue sem emailRedirectTo (Site URL, como sempre); só o
 * APK aponta o link de confirmação de volta para dentro do app. */
function signUpEmailRedirectOptions():
  | { emailRedirectTo: string }
  | undefined {
  return isFallouAndroidApp()
    ? { emailRedirectTo: APK_AUTH_CALLBACK_URL }
    : undefined;
}

/** E-mail reservado ao login Google verificado (nunca cadastro por senha). */
export function isReservedAdminEmail(email: string): boolean {
  return isOwnerEmail(email);
}

/**
 * A foto do Google vem como `https://lh3.googleusercontent.com/a/...=s96-c`:
 * o `-c` corta a foto em quadrado NO SERVIDOR — uma selfie em retrato perde
 * a testa e o queixo antes mesmo de chegar no app (por isso a foto do perfil
 * continuava cortada mesmo com o avatar exibindo a foto inteira). Sem o `-c`
 * e com tamanho maior (`=s512`), a foto vem inteira, sem corte.
 */
/** Completude do cadastro com foto de verdade: avatar que não
 * passa no gate de foto estrita (vídeo/voz/gif/svg/terceiro) não
 * conta como foto, igual ao servidor da ponte 087. */
const registrationHelpers = {
  ageFromBirthDate,
  isValidCountry,
  isValidPhotoUrl: (url: string | null | undefined) => Boolean(safeImageUrl(url)),
};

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
 * Conta de e-mail com Supabase Auth REAL (correção 2026-12-14): a
 * identidade mora no Auth, não neste aparelho. Login em outro aparelho
 * restaura o mesmo UID/perfil da nuvem; cadastro duplicado é recusado
 * ANTES de alocar UID; "esqueci minha senha" usa o e-mail de
 * recuperação do Auth; e nenhuma falha de sessão verificada é
 * silenciosa — tudo volta como código + mensagem para a tela mostrar.
 * A conta local continua como espelho (hash PBKDF2) para o aparelho.
 */
export interface VerifiedSessionResult {
  ok: boolean;
  code?: AuthErrorCode;
  message?: string;
}

function classifyAuthError(message: string): AuthErrorCode {
  const m = message.toLowerCase();
  if (/email not confirmed|not confirmed|confirm your email/.test(m)) return 'email-confirmation-required';
  if (/already registered|already exists|user already/.test(m)) return 'email-already-registered';
  if (/invalid login credentials|invalid credentials|wrong password/.test(m)) return 'wrong-password';
  if (/password should|weak password|at least 6/.test(m)) return 'weak-password';
  if (/rate limit|too many|only request this after/.test(m)) return 'rate-limited';
  if (/fetch|network|failed to fetch|timeout/.test(m)) return 'network';
  return 'network';
}


/** Log de falha de sessão só com causa classificada + código
 * sanitizado: a mensagem bruta do Auth pode carregar e-mail, URL ou
 * detalhe interno e nunca vai para o console. */
function authFailureLog(context: string, error: unknown): string {
  const e = (error ?? {}) as { code?: unknown; status?: unknown; message?: unknown };
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  const cause = /fetch|network|timeout|offline|load failed/.test(msg)
    ? 'network'
    : /expired|invalid.*session|session.*missing|refresh token|jwt/.test(msg)
      ? 'sessao-invalida'
      : /rate limit|too many/.test(msg)
        ? 'rate-limited'
        : 'unknown';
  const code = sanitizeMomentCloudCode(e.code)
    ?? (typeof e.status === 'number' ? sanitizeMomentCloudCode(String(e.status)) : undefined);
  return `[Fallou] ${context}: causa=${cause}${code ? ` codigo=${code}` : ''}`;
}

const AUTH_MESSAGES: Record<AuthErrorCode, string> = {
  'reserved-admin-email': RESERVED_OWNER_MESSAGE,
  'email-already-registered':
    'Este e-mail já tem conta no Fallou. Entre com sua senha ou use "Esqueci minha senha".',
  'email-confirmation-required':
    'Confirme seu e-mail pelo link que enviamos e depois entre de novo. Se não chegou, toque em reenviar confirmação.',
  'wrong-password': 'Senha incorreta para este e-mail. Confira ou use "Esqueci minha senha".',
  network: 'Sem conexão para verificar sua conta agora. Confira a internet e tente de novo.',
  'not-configured': 'Login por e-mail indisponível neste momento. Tente o Google ou tente mais tarde.',
  'link-failed':
    'Você entrou, mas não consegui vincular esta sessão à conta. Você continua usando o app; toque em tentar sincronizar de novo e, se continuar, avise o suporte.',
  'weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
  'rate-limited': 'Muitas tentativas seguidas. Espere um minuto e tente de novo.',
};

/** Aviso de vínculo guardado de uma abertura anterior não pode
 * reaparecer depois que o vínculo deu certo. */
function clearStaleLinkNotice(): void {
  try {
    const notice = localStorage.getItem('fallou.reloginNotice') ?? '';
    if (/vincular|vinculada|vínculo/i.test(notice)) {
      localStorage.removeItem('fallou.reloginNotice');
    }
  } catch { /* ignora */ }
}

/** Vincula profiles.auth_id à sessão atual (migrações 028/080/082),
 * com a causa real na tela — nunca o genérico que mandava sair e
 * entrar de novo em loop (Gabriel, 2026-12-17: aviso também na
 * conta dele, mesmo depois da 080). */
export async function linkAuthIdDetailed(uid: string): Promise<VerifiedSessionResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, code: 'not-configured', message: AUTH_MESSAGES['not-configured'] };
  try {
    const { data, error } = await sb.rpc('link_my_auth_id', { p_uid: Number(uid) });
    // link_my_auth_id devolve BOOLEAN (produção/ponte 087): false
    // SEM erro não é vínculo — sucesso só com data === true
    // confirmado. Tratar false como sucesso marcava linkProven,
    // limpava o aviso e disparava a fila de Momentos pendentes
    // sem autor provado pela sessão.
    if (!error && data !== true) {
      return { ok: false, code: 'link-failed', message: 'O servidor não confirmou o vínculo desta sessão à conta. Você continua usando o app normalmente; toque em tentar sincronizar de novo e, se continuar, avise o suporte.' };
    }
    if (error) {
      const msg = error.message ?? '';
      // Confirm email desligado no teste (082): conta comum nova do
      // mesmo e-mail vincula sem confirmação; quem cai aqui é perfil
      // antigo/equipe sem e-mail confirmado — sair/entrar não muda.
      if (/não confirmado/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Esta sessão ainda não tem o e-mail confirmado, então não vinculei à conta. Você continua usando o app normalmente; o vínculo entra quando o e-mail for confirmado.' };
      }
      if (/não confere com o perfil/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'O e-mail desta sessão não confere com o e-mail cadastrado na conta, então não vinculei. Entre com o e-mail da conta para vincular; você continua usando o app normalmente.' };
      }
      // Sessão presa em perfil de equipe (ponte 087): só o painel
      // diagnostica — sair/entrar de novo não solta o vínculo.
      if (/sessão vinculada a perfil de equipe|sessao vinculada a perfil de equipe/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Esta sessão está vinculada a perfil de equipe, então não vinculei de novo. Você continua usando o app normalmente; o vínculo precisa de diagnóstico do painel — avise o suporte, sair e entrar de novo não resolve.' };
      }
      // Rollback da 087: vínculo indisponível no servidor, não
      // sessão inválida — esperar o servidor voltar, sem loop.
      if (/vínculo de sessão temporariamente indisponível|vinculo de sessao temporariamente indisponivel|ponte 087 revertida/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Vínculo de sessão temporariamente indisponível no servidor (ponte 087 revertida). Você continua usando o app normalmente; nenhum dado foi apagado e o vínculo entra quando o servidor voltar — sair e entrar de novo não resolve agora.' };
      }
      // auth_id único preso em outro perfil (duplicate key da 019):
      // a 082 solta duplicado do mesmo e-mail; outro e-mail é trava.
      if (/já vinculada a outro perfil|profiles_auth_id|duplicate key/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Esta sessão já está vinculada a outro perfil, então não vinculei de novo. Você continua usando o app normalmente; avise o suporte se este perfil é o seu.' };
      }
      if (/vínculo de sessão não gravou|vinculo de sessao nao gravou/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'O servidor não confirmou a gravação do vínculo desta sessão. Você continua usando o app normalmente; toque em tentar sincronizar de novo.' };
      }
      if (/sessão verificada necessária|sessao verificada necessaria|sessão sem e-mail|sessao sem e-mail/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Falta a sessão verificada para vincular esta conta. Entre de novo com o e-mail da conta; você continua usando o app normalmente.' };
      }
      if (/perfil não encontrado/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Seu perfil ainda não chegou à nuvem, então a sessão não vinculou agora. Toque em tentar sincronizar de novo.' };
      }
      // Servidor ainda sem a 080/082: sessão antiga vinculada não
      // resolve saindo e entrando — mensagem honesta, sem loop.
      if (/já vinculado a outra sessão/i.test(msg)) {
        return { ok: false, code: 'link-failed', message: 'Sua conta ainda está vinculada a uma sessão antiga. O vínculo novo entra na próxima atualização do servidor; você continua usando o app normalmente.' };
      }
      return { ok: false, code: 'link-failed', message: AUTH_MESSAGES['link-failed'] };
    }
    clearStaleLinkNotice();
    return { ok: true };
  } catch {
    return { ok: false, code: 'network', message: AUTH_MESSAGES.network };
  }
}

/** Compatibilidade: true só quando vinculou de verdade. */
export async function linkAuthId(uid: string): Promise<boolean> {
  return (await linkAuthIdDetailed(uid)).ok;
}

/**
 * Garante sessão verificada para uma conta que JÁ provou a senha neste
 * aparelho (conta antiga local): signIn no Auth; se ainda não existe
 * lá, signUp com a mesma senha (migração). Resultado detalhado — a
 * tela mostra o erro em vez de entrar sem vínculo em silêncio.
 */
export async function ensureVerifiedEmailSession(
  email: string,
  password: string,
  uid: string,
): Promise<VerifiedSessionResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, code: 'not-configured', message: AUTH_MESSAGES['not-configured'] };
  try {
    const signIn = await sb.auth.signInWithPassword({ email, password });
    if (signIn.data.session) return linkAuthIdDetailed(uid);
    const signInCode = classifyAuthError(signIn.error?.message ?? '');
    if (signInCode === 'email-confirmation-required') {
      return { ok: false, code: signInCode, message: AUTH_MESSAGES[signInCode] };
    }
    if (signInCode === 'network' && !/invalid/.test((signIn.error?.message ?? '').toLowerCase())) {
      return { ok: false, code: 'network', message: AUTH_MESSAGES.network };
    }
    // Sem usuário no Auth ainda (conta antiga): cria com a mesma senha
    // já provada localmente. Se o e-mail já existir no Auth com outra
    // senha, o signUp acusa e a tela mostra senha incorreta.
    const signUp = await sb.auth.signUp({ email, password, options: signUpEmailRedirectOptions() });
    if (signUp.error) {
      const code = classifyAuthError(signUp.error.message);
      const shown = code === 'email-already-registered' ? 'wrong-password' : code;
      return { ok: false, code: shown, message: AUTH_MESSAGES[shown] };
    }
    if (!signUp.data.session) {
      // identities vazio = e-mail já cadastrado no Auth (proteção
      // anti-enumeração do Supabase); com identities = aguardando
      // confirmação do e-mail.
      const identities = signUp.data.user?.identities ?? [];
      if (identities.length === 0) {
        return { ok: false, code: 'wrong-password', message: AUTH_MESSAGES['wrong-password'] };
      }
      return {
        ok: false,
        code: 'email-confirmation-required',
        message: AUTH_MESSAGES['email-confirmation-required'],
      };
    }
    return linkAuthIdDetailed(uid);
  } catch {
    return { ok: false, code: 'network', message: AUTH_MESSAGES.network };
  }
}

/* -------- cadastro pendente de confirmação de e-mail -------- */

const PENDING_REGISTRATION_KEY = 'fallou.pendingRegistration.v1';

interface PendingRegistration {
  email: string;
  createdAt: number;
  profile: Omit<Profile, 'uid' | 'provider'>;
}

/** Guarda o cadastro (sem senha) enquanto o e-mail não é confirmado,
 * para concluir com o mesmo perfil depois do clique no link. */
export function savePendingRegistration(
  email: string,
  profile: Omit<Profile, 'uid' | 'provider'>,
): void {
  try {
    localStorage.setItem(
      PENDING_REGISTRATION_KEY,
      JSON.stringify({ email: email.trim().toLowerCase(), createdAt: Date.now(), profile }),
    );
  } catch { /* ignora */ }
}

export function loadPendingRegistration(email: string): PendingRegistration | null {
  try {
    const raw = localStorage.getItem(PENDING_REGISTRATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingRegistration;
    if (parsed.email !== email.trim().toLowerCase()) return null;
    if (Date.now() - parsed.createdAt > 7 * 86_400_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingRegistration(): void {
  try {
    localStorage.removeItem(PENDING_REGISTRATION_KEY);
  } catch { /* ignora */ }
}

/** E-mail da sessão Auth atual neste aparelho (ou null). */
export async function currentAuthEmail(): Promise<string | null> {
  // Volta de link/Google ainda não trocada vira sessão antes da leitura.
  await ensureAuthCallbackHandled();
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) console.warn(authFailureLog('sessão Auth não confirmada', error));
    return data.session?.user?.email?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Restaura a conta de e-mail da nuvem neste aparelho (outro celular,
 * volta da confirmação ou da recuperação): mesmo UID, mesmo perfil,
 * sem criar conta nova. Null = ainda não há perfil na nuvem PARA ESTA
 * SESSÃO: a restauração só vale se a sessão autenticada for a do mesmo
 * e-mail informado — e-mail digitado de outra pessoa nunca é colado no
 * perfil/UID da sessão atual (check-up 33).
 */
export async function restoreEmailAccountFromCloud(
  email: string,
  password?: string,
): Promise<LocalAccount | null> {
  const norm = email.trim().toLowerCase();
  if ((await currentAuthEmail()) !== norm) return null;
  const cloud = await getOwnCloudProfile(norm);
  if (!cloud) return null;
  // UID 1 é só do login Google do dono: restauração por e-mail nunca
  // entrega o UID 1, mesmo se a linha na nuvem estiver inconsistente.
  if (cloud.uid === '1') return null;
  // Conta local com o mesmo e-mail mas OUTRO UID não é base nem
  // fallback desta restauração: misturaria campos de duas contas.
  const localByEmail = findAccountByEmail(norm);
  const existing = localByEmail && localByEmail.uid === cloud.uid ? localByEmail : undefined;
  // Foto removida pela staff não volta pela restauração: a nuvem está
  // sem foto (lápide ativa) e o fallback para a foto local antiga era
  // um dos caminhos de "remove e a foto volta".
  const photoRemoved = isPhotoRemovalActive(await getPhotoRemovalStatus(cloud.uid));
  const name = cloud.name.trim().length >= 2 ? cloud.name : (existing?.profile.name ?? '');
  const profile: Profile = {
    ...(existing?.profile ?? ({} as Profile)),
    uid: cloud.uid,
    name,
    avatar: avatarInitial(name || 'U'),
    color: cloud.color ?? existing?.profile.color ?? AVATAR_COLORS[0],
    email: norm,
    provider: 'email',
    avatarUrl: photoRemoved ? undefined : (cloud.avatarUrl ?? existing?.profile.avatarUrl),
    gender: normalizeGender(cloud.gender ?? existing?.profile.gender),
    age: cloud.age ?? ageFromBirthDate(cloud.birthDate) ?? existing?.profile.age,
    birthDate: cloud.birthDate ?? existing?.profile.birthDate,
    country: cloud.country ?? existing?.profile.country,
    hideAge: cloud.hideAge ?? existing?.profile.hideAge,
    bio: cloud.bio ?? existing?.profile.bio,
    petId: cloud.petId ?? existing?.profile.petId,
    interests: cloud.interests ?? existing?.profile.interests ?? [],
    language: cloud.language ?? existing?.profile.language ?? 'pt-BR',
    vibe: cloud.vibe ?? existing?.profile.vibe ?? 'Descontraída',
    coverPhotos: photoRemoved ? [] : (cloud.coverPhotos ?? existing?.profile.coverPhotos),
    tags: cloud.tags ?? existing?.profile.tags,
    frameId: cloud.frameId,
    bubbleId: cloud.bubbleId,
    xp: cloud.xp ?? existing?.profile.xp,
    // Revogação vem da nuvem quando conhecida; sem dado, mantém o
    // conhecido local (nunca inventa nem apaga por ausência).
    panelRevokedAt: cloud.panelRevokedAt ?? existing?.profile.panelRevokedAt,
    isAdmin: Number(cloud.uid) >= 1 && Number(cloud.uid) <= 50 ? true : undefined,
  };
  let passwordHash = existing?.passwordHash ?? '';
  let salt = existing?.salt ?? '';
  if (password) {
    salt = newSalt();
    passwordHash = await hashPassword(password, salt);
  }
  const account: LocalAccount = {
    uid: cloud.uid,
    email: norm,
    passwordHash,
    salt,
    provider: 'email',
    createdAt: existing?.createdAt ?? Date.now(),
    termsAcceptedAt: cloud.termsAcceptedAt ?? existing?.termsAcceptedAt,
    termsVersion: cloud.termsVersion ?? existing?.termsVersion,
    profile,
  };
  const accounts = listAccounts().filter((a) => !(a.provider === 'email' && a.email === norm));
  saveAccounts([...accounts, account]);
  const linked = await linkAuthIdDetailed(cloud.uid);
  if (!linked.ok && linked.code !== 'not-configured') account.authWarning = linked.message;
  return account;
}

/**
 * Conclui um cadastro que estava aguardando confirmação de e-mail,
 * depois que a sessão verificada existe. Reusa o perfil guardado;
 * se o perfil já estiver na nuvem, só restaura.
 */
export async function completePendingEmailRegistration(
  email: string,
  password?: string,
): Promise<LocalAccount | null> {
  const norm = email.trim().toLowerCase();
  // Sem sessão autenticada deste e-mail, não conclui nem restaura:
  // tratar como sem perfil desta sessão, nunca misturar com a sessão
  // de outra pessoa que esteja aberta no aparelho.
  if ((await currentAuthEmail()) !== norm) return null;
  const restored = await restoreEmailAccountFromCloud(norm, password);
  if (restored) {
    clearPendingRegistration();
    return restored;
  }
  const pending = loadPendingRegistration(norm);
  if (!pending) return null;
  // Cadastro pendente SEM foto (confirmação de e-mail ligada: a foto
  // só sobe assinada depois da conta confirmada) não conclui sem
  // foto: volta para o onboarding com a sessão já existente, onde a
  // foto sobe assinada e o cadastro completa no mesmo caminho.
  if (!pending.profile.avatarUrl) return null;
  const account = await createEmailAccount(norm, password ?? '', pending.profile);
  clearPendingRegistration();
  return account;
}

export type EmailLoginResult =
  | { kind: 'account'; account: LocalAccount }
  | { kind: 'needs-onboarding' };

/**
 * Login/cadastro por e-mail em um fluxo só, sem duplicar conta:
 * 1. Auth real primeiro: acertou, restaura o mesmo UID da nuvem
 *    (outro aparelho inclusive) ou conclui cadastro pendente.
 * 2. Senha errada com conta existente na nuvem: erro visível, nunca
 *    cai no cadastro criando UID novo.
 * 3. Conta antiga só local com senha certa neste aparelho: migra
 *    para o Auth; falha de vínculo/confirmação aparece na tela.
 * 4. Sem conta em lugar nenhum: needs-onboarding (cadastro novo).
 */
export async function loginWithEmail(email: string, password: string): Promise<EmailLoginResult> {
  const norm = email.trim().toLowerCase();
  if (norm === ADMIN_EMAIL) {
    throw new AuthFlowError('reserved-admin-email', AUTH_MESSAGES['reserved-admin-email']);
  }
  const sb = getSupabase();
  const local = findAccountByEmail(norm);
  if (!sb) {
    // Sem Supabase configurado (dev): comportamento local antigo.
    if (!local) return { kind: 'needs-onboarding' };
    if (!(await verifyPassword(local, password))) {
      throw new AuthFlowError('wrong-password', AUTH_MESSAGES['wrong-password']);
    }
    return { kind: 'account', account: local };
  }
  let signInError = '';
  try {
    const signIn = await sb.auth.signInWithPassword({ email: norm, password });
    if (signIn.data.session) {
      const account = await completePendingEmailRegistration(norm, password);
      if (account) return { kind: 'account', account };
      // Usuário Auth existe, mas o perfil ainda não: completar cadastro
      // reaproveitando esta sessão (createEmailAccount não duplica).
      return { kind: 'needs-onboarding' };
    }
    signInError = signIn.error?.message ?? '';
  } catch {
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  const code = classifyAuthError(signInError);
  if (code === 'email-confirmation-required') {
    throw new AuthFlowError(code, AUTH_MESSAGES[code]);
  }
  if (code === 'network' && !/invalid/.test(signInError.toLowerCase())) {
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  // Senha não bateu no Auth. Conta antiga neste aparelho com a senha
  // certa migra para o Auth agora.
  if (local && (await verifyPassword(local, password))) {
    const ensured = await ensureVerifiedEmailSession(norm, password, local.uid);
    if (!ensured.ok) {
      throw new AuthFlowError(ensured.code ?? 'link-failed', ensured.message ?? AUTH_MESSAGES['link-failed']);
    }
    const synced = await syncAccountToCloud(local);
    return { kind: 'account', account: synced };
  }
  // Já existe perfil na nuvem com este e-mail: é login com senha
  // errada (ou conta antiga ainda não migrada) — nunca cadastro novo.
  const cloud = await getProfileByEmail(norm);
  if (cloud) {
    throw new AuthFlowError(
      'wrong-password',
      'Este e-mail já tem conta no Fallou, mas a senha não confere. Use "Esqueci minha senha" para recuperar o acesso.',
    );
  }
  if (local) {
    throw new AuthFlowError('wrong-password', AUTH_MESSAGES['wrong-password']);
  }
  return { kind: 'needs-onboarding' };
}

/** "Esqueci minha senha": envia o link de recuperação do Supabase Auth. */
export async function requestPasswordReset(email: string): Promise<void> {
  const norm = email.trim().toLowerCase();
  if (norm === ADMIN_EMAIL) {
    throw new AuthFlowError('reserved-admin-email', AUTH_MESSAGES['reserved-admin-email']);
  }
  const sb = getSupabase();
  if (!sb) throw new AuthFlowError('not-configured', AUTH_MESSAGES['not-configured']);
  const { error } = await sb.auth.resetPasswordForEmail(norm, {
    redirectTo: emailLinkRedirectTo(),
  });
  if (!error) {
    // Marca neste aparelho: a volta do link pode vir só com ?code=
    // (PKCE, sem type=recovery na URL) e a tela precisa saber que é
    // recuperação, não login comum.
    try {
      localStorage.setItem('fallou.passwordRecoveryPending', norm);
    } catch { /* ignora */ }
  }
  if (error) {
    const code = classifyAuthError(error.message);
    throw new AuthFlowError(code, AUTH_MESSAGES[code]);
  }
}

/** Reenvia o e-mail de confirmação de cadastro. */
export async function resendConfirmationEmail(email: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) throw new AuthFlowError('not-configured', AUTH_MESSAGES['not-configured']);
  const { error } = await sb.auth.resend({
    type: 'signup',
    email: email.trim().toLowerCase(),
    options: { emailRedirectTo: emailLinkRedirectTo() },
  });
  if (error) {
    const code = classifyAuthError(error.message);
    throw new AuthFlowError(code, AUTH_MESSAGES[code]);
  }
}

/** Troca a senha usando a sessão de recuperação (link do e-mail). */
export async function updatePasswordAfterRecovery(newPassword: string): Promise<string> {
  const sb = getSupabase();
  if (!sb) throw new AuthFlowError('not-configured', AUTH_MESSAGES['not-configured']);
  if (newPassword.length < 6) {
    throw new AuthFlowError('weak-password', AUTH_MESSAGES['weak-password']);
  }
  const email = await currentAuthEmail();
  if (!email) {
    throw new AuthFlowError(
      'network',
      'O link de recuperação expirou ou já foi usado. Peça um novo em "Esqueci minha senha".',
    );
  }
  const { error } = await sb.auth.updateUser({ password: newPassword });
  if (!error) {
    try {
      localStorage.removeItem('fallou.passwordRecoveryPending');
    } catch { /* ignora */ }
  }
  if (error) {
    const code = classifyAuthError(error.message);
    throw new AuthFlowError(code, AUTH_MESSAGES[code]);
  }
  return email;
}

/**
 * Garante a conta/sessão Auth do e-mail ANTES da foto do cadastro:
 * upload assinado exige sessão confirmada, e a foto é obrigatória
 * para criar o perfil — sem isto, cadastro por e-mail ficava em
 * deadlock (ou caía para preset unsigned). Não cria perfil/UID.
 * Confirmação de e-mail ligada: lança email-confirmation-required;
 * quem chama guarda o cadastro pendente sem foto e, depois do link,
 * a pessoa entra e envia a foto já com sessão.
 */
export async function ensureEmailAuthSession(
  email: string,
  password: string,
): Promise<void> {
  const norm = email.trim().toLowerCase();
  if (norm === ADMIN_EMAIL) {
    throw new AuthFlowError('reserved-admin-email', AUTH_MESSAGES['reserved-admin-email']);
  }
  const sb = getSupabase();
  if (!sb) throw new AuthFlowError('not-configured', AUTH_MESSAGES['not-configured']);
  if ((await currentAuthEmail()) === norm) return;
  if (!password || password.length < 6) {
    throw new AuthFlowError('weak-password', AUTH_MESSAGES['weak-password']);
  }
  let signIn;
  try {
    signIn = await sb.auth.signInWithPassword({ email: norm, password });
  } catch {
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  if (signIn.data.session) return;
  const signInCode = classifyAuthError(signIn.error?.message ?? '');
  if (signInCode === 'email-confirmation-required') {
    throw new AuthFlowError(signInCode, AUTH_MESSAGES[signInCode]);
  }
  if (signInCode === 'network' && !/invalid/.test((signIn.error?.message ?? '').toLowerCase())) {
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  let signUp;
  try {
    signUp = await sb.auth.signUp({ email: norm, password });
  } catch {
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  if (signUp.error) {
    const code = classifyAuthError(signUp.error.message);
    throw new AuthFlowError(code, AUTH_MESSAGES[code]);
  }
  if (signUp.data.session) return;
  if ((signUp.data.user?.identities ?? []).length === 0) {
    throw new AuthFlowError(
      'wrong-password',
      'Este e-mail já tem conta no Fallou, mas a senha não confere. Entre com a senha certa para completar o cadastro no mesmo ID, ou use "Esqueci minha senha".',
    );
  }
  throw new AuthFlowError(
    'email-confirmation-required',
    AUTH_MESSAGES['email-confirmation-required'],
  );
}

/** Toque duplo / chamada repetida com o mesmo e-mail reaproveita a
 * mesma criação: nunca nascem duas contas nem dois UIDs. */
const createEmailInFlight = new Map<string, Promise<LocalAccount>>();

export function createEmailAccount(
  email: string,
  password: string,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  const normEmail = email.trim().toLowerCase();
  const existing = createEmailInFlight.get(normEmail);
  if (existing) {
    // Memória só vale enquanto a conta criada continua existindo
    // neste aparelho: conta excluída e recadastrada na mesma abertura
    // do app NÃO recebe a conta antiga de volta (item 70).
    return existing.then((account) => {
      const stillThere = listAccounts().some(
        (a) => a.uid === account.uid && a.email === normEmail && a.provider === 'email',
      );
      if (stillThere) return account;
      if (createEmailInFlight.get(normEmail) === existing) {
        createEmailInFlight.delete(normEmail);
      }
      return createEmailAccount(email, password, profile);
    });
  }
  const promise = createEmailAccountOnce(normEmail, password, profile);
  createEmailInFlight.set(normEmail, promise);
  // Segundo toque no botão final devolve a mesma conta (validada
  // acima); falha libera para tentar de novo.
  promise.catch(() => {
    if (createEmailInFlight.get(normEmail) === promise) createEmailInFlight.delete(normEmail);
  });
  return promise;
}

async function createEmailAccountOnce(
  normEmail: string,
  password: string,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  // SEGURANÇA (teste de invasão 2026-12-12): e-mail digitado NÃO prova
  // identidade. O e-mail do dono é reservado ao login Google
  // verificado; cadastro por e-mail nunca concede UID 1-50.
  if (normEmail === ADMIN_EMAIL) {
    throw new AuthFlowError('reserved-admin-email', AUTH_MESSAGES['reserved-admin-email']);
  }
  // Conta existente NESTE aparelho não barra mais o cadastro
  // (2026-12-17): quem foi resetado/incompleto completa o MESMO UID
  // depois de provar a senha/sessão, em vez de bater em "já tem
  // conta" e ficar preso fora. A prova vem antes de completar:
  // sessão Auth do próprio e-mail (abaixo) ou senha local conferida.
  const localExisting = findAccountByEmail(normEmail);
  if (localExisting?.uid === '1') {
    throw new AuthFlowError(
      'reserved-admin-email',
      'Este aparelho tem uma conta com o ID 1 (dono do app), mas este e-mail não é o do dono. Saia e entre com a sua conta; nenhum dado foi apagado.',
    );
  }
  const sb = getSupabase();
  if (sb) {
    // Auth PRIMEIRO, antes de alocar UID: e-mail já cadastrado é
    // recusado aqui e nenhum UID é queimado nem duplicado.
    // authProvedExisting: a sessão prova a conta que JÁ existia
    // (sessão aberta ou signIn com a senha). SignUp recém-criado não
    // prova a conta local antiga deste aparelho — completar ela
    // exige também a senha local conferida (abaixo).
    let authProvedExisting = false;
    const sessionEmail = await currentAuthEmail();
    if (sessionEmail === normEmail) authProvedExisting = true;
    if (sessionEmail !== normEmail) {
      if (!password || password.length < 6) {
        throw new AuthFlowError('weak-password', AUTH_MESSAGES['weak-password']);
      }
      // Quem já confirmou o e-mail (ex.: clicou no link em outro
      // navegador) não tem sessão neste aparelho: entra com a senha
      // em vez de tentar signUp de novo, que o Auth recusa para
      // usuário já confirmado e virava erro de "sem conexão".
      let signIn;
      try {
        signIn = await sb.auth.signInWithPassword({ email: normEmail, password });
      } catch {
        throw new AuthFlowError('network', AUTH_MESSAGES.network);
      }
      if (signIn.data.session) {
        // Sessão verificada: segue para restaurar ou criar o perfil.
        authProvedExisting = true;
      } else {
        const signInCode = classifyAuthError(signIn.error?.message ?? '');
        if (signInCode === 'email-confirmation-required') {
          savePendingRegistration(normEmail, profile);
          throw new AuthFlowError(signInCode, AUTH_MESSAGES[signInCode]);
        }
        if (signInCode === 'network' && !/invalid/.test((signIn.error?.message ?? '').toLowerCase())) {
          throw new AuthFlowError('network', AUTH_MESSAGES.network);
        }
        let signUp;
        try {
          signUp = await sb.auth.signUp({ email: normEmail, password, options: signUpEmailRedirectOptions() });
        } catch {
          throw new AuthFlowError('network', AUTH_MESSAGES.network);
        }
        if (signUp.error) {
          const code = classifyAuthError(signUp.error.message);
          throw new AuthFlowError(code, AUTH_MESSAGES[code]);
        }
        if (!signUp.data.session) {
          const identities = signUp.data.user?.identities ?? [];
          if (identities.length === 0) {
            // Auth já existe e a senha digitada não entrou: é conta
            // existente com senha diferente, não cadastro novo.
            throw new AuthFlowError(
              'wrong-password',
              'Este e-mail já tem conta no Fallou, mas a senha não confere. Entre com a senha certa para completar o cadastro no mesmo ID, ou use "Esqueci minha senha".',
            );
          }
          // Confirmação ligada no painel: guarda o cadastro (sem senha)
          // e pede a confirmação. Nenhuma conta/UID nasce antes disso.
          savePendingRegistration(normEmail, profile);
          throw new AuthFlowError(
            'email-confirmation-required',
            AUTH_MESSAGES['email-confirmation-required'],
          );
        }
      }
    }
    // Perfil já existe na nuvem para este e-mail (ex.: cadastro feito
    // em outro aparelho): restaura o mesmo UID em vez de criar outro.
    const restored = await restoreEmailAccountFromCloud(normEmail, password || undefined);
    if (restored) {
      const missing = registrationMissingFields(restored.profile, registrationHelpers);
      if (missing.length === 0 && restored.profile.petId) return restored;
      // Perfil incompleto na nuvem: completa com os dados do cadastro,
      // no mesmo UID. Gênero já escolhido nunca é trocado aqui.
      const next: LocalAccount = {
        ...restored,
        termsAcceptedAt: restored.termsAcceptedAt ?? Date.now(),
        termsVersion: restored.termsVersion ?? LEGAL_VERSION,
        profile: {
          ...restored.profile,
          ...profile,
          uid: restored.uid,
          provider: 'email',
          email: normEmail,
          gender: normalizeGender(restored.profile.gender ?? profile.gender),
        },
      };
      saveAccounts(listAccounts().map((a) => (a.uid === next.uid ? next : a)));
      const syncedFields = await syncProfileFields(next.profile);
      // Termos DEPOIS da linha existir: antes eram 0 linhas sem erro e
      // a conta ficava invisível no Planeta pelo filtro de completude.
      mirrorTermsAcceptance(next);
      if (!syncedFields.ok) next.authWarning = syncedFields.error;
      return next;
    }
    if (localExisting) {
      if (!authProvedExisting && !(await verifyPassword(localExisting, password))) {
        throw new AuthFlowError(
          'wrong-password',
          'Este e-mail já tem conta neste aparelho, mas a senha não confere com a dela. Entre com a senha certa para completar o cadastro no mesmo ID.',
        );
      }
      // Sessão verificada existe (signIn/signUp acima), mas a nuvem
      // não tem perfil (reset apagou a linha, auth ficou): completa
      // a conta local existente no mesmo UID e recria a linha na
      // nuvem pelo sync — sem duplicar conta nem apagar dado local.
      const next: LocalAccount = {
        ...localExisting,
        termsAcceptedAt: localExisting.termsAcceptedAt ?? Date.now(),
        termsVersion: localExisting.termsVersion ?? LEGAL_VERSION,
        profile: {
          ...localExisting.profile,
          ...profile,
          uid: localExisting.uid,
          provider: 'email',
          email: normEmail,
          gender: normalizeGender(localExisting.profile.gender ?? profile.gender),
          isAdmin: localExisting.profile.isAdmin,
        },
      };
      saveAccounts(listAccounts().map((a) => (a.uid === next.uid ? next : a)));
      mirrorTermsAcceptance(next);
      const synced = await syncAccountToCloud(next);
      const linked = await linkAuthIdDetailed(synced.uid);
      if (!linked.ok && !synced.authWarning) synced.authWarning = linked.message;
      return synced;
    }
  } else if (localExisting) {
    // Sem nuvem (dev): completar a conta local exige a senha dela.
    if (password && !(await verifyPassword(localExisting, password))) {
      throw new AuthFlowError('wrong-password', AUTH_MESSAGES['wrong-password']);
    }
    const next: LocalAccount = {
      ...localExisting,
      termsAcceptedAt: localExisting.termsAcceptedAt ?? Date.now(),
      termsVersion: localExisting.termsVersion ?? LEGAL_VERSION,
      profile: {
        ...localExisting.profile,
        ...profile,
        uid: localExisting.uid,
        provider: 'email',
        email: normEmail,
        gender: normalizeGender(localExisting.profile.gender ?? profile.gender),
        isAdmin: localExisting.profile.isAdmin,
      },
    };
    saveAccounts(listAccounts().map((a) => (a.uid === next.uid ? next : a)));
    return next;
  }
  const onlineUid = sb ? await allocateUidOnline(false, normEmail) : null;
  if (sb && !onlineUid) {
    // Sem UID do servidor não cria conta local divergente: seria a
    // duplicidade entre aparelhos de volta.
    throw new AuthFlowError(
      'network',
      'Não consegui reservar seu ID no servidor agora. Confira a conexão e toque em concluir de novo — sua conta não foi duplicada e os dados do cadastro continuam aqui.',
    );
  }
  if (onlineUid === '1') {
    throw new AuthFlowError(
      'link-failed',
      'O servidor tentou entregar o ID 1 (dono do app) para uma conta comum. O cadastro foi interrompido por segurança; tente de novo e avise o suporte se continuar.',
    );
  }
  const uid = onlineUid ?? allocateUid(false);
  const salt = newSalt();
  const account: LocalAccount = {
    uid,
    email: normEmail,
    passwordHash: password ? await hashPassword(password, salt) : '',
    salt: password ? salt : '',
    provider: 'email',
    createdAt: Date.now(),
    termsAcceptedAt: Date.now(),
    termsVersion: LEGAL_VERSION,
    profile: {
      ...profile,
      uid,
      provider: 'email',
      email: normEmail,
      age: profile.age ?? ageFromBirthDate(profile.birthDate) ?? undefined,
      isAdmin: undefined,
    },
  };
  saveAccounts([...listAccounts(), account]);
  mirrorTermsAcceptance(account);
  const synced = await syncAccountToCloud(account);
  if (sb) {
    const linked = await linkAuthIdDetailed(synced.uid);
    if (!linked.ok) synced.authWarning = linked.message;
  }
  return synced;
}

export async function createSocialAccount(
  provider: AuthProvider,
  profile: Omit<Profile, 'uid' | 'provider'>,
): Promise<LocalAccount> {
  // Apple não cria mais conta (botão fora das telas, V06): defesa em
  // profundidade para nenhum caminho voltar a fabricar conta sem prova.
  if (provider === 'apple') {
    throw new AuthFlowError(
      'not-configured',
      'O login com Apple não está disponível. Entre com Google ou e-mail.',
    );
  }
  // Login social: com nuvem configurada, o UID nasce no servidor
  // (register_profile da ponte 087, pela sessão). Sem UID do
  // servidor não inventa UID local divergente — seria duplicidade
  // entre aparelhos e o ensureProfile recusaria depois.
  const onlineUid = await allocateUidOnline(false, '');
  if (getSupabase() && !onlineUid) {
    throw new AuthFlowError(
      'network',
      'Não consegui reservar seu ID no servidor agora. Confira a conexão, entre de novo com a sua conta e toque em concluir outra vez — sua conta não foi duplicada e os dados do cadastro continuam aqui.',
    );
  }
  if (onlineUid === '1') {
    throw new AuthFlowError(
      'link-failed',
      'O servidor tentou entregar o ID 1 (dono do app) para uma conta comum. O cadastro foi interrompido por segurança; tente de novo e avise o suporte se continuar.',
    );
  }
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

/** Conta Apple antiga (só neste aparelho, sem prova) aguardando vínculo. */
export function findLegacyAppleAccount(): LocalAccount | undefined {
  return listAccounts().find((a) => a.provider === 'apple');
}

/**
 * Vincula a conta Apple antiga a um e-mail + senha de verdade,
 * MANTENDO o mesmo UID e perfil (V06, lote 1). A conta local só vira
 * conta de e-mail depois que a sessão Auth existe (ou que o cadastro
 * no Auth foi criado aguardando confirmação): e-mail de outra pessoa
 * ou senha errada não trancam o dono fora da conta antiga.
 * E-mail que já pertence a outro UID (local ou nuvem) é recusado —
 * vínculo nunca funde duas contas.
 */
export async function linkLegacyAppleAccount(
  email: string,
  password: string,
): Promise<LocalAccount> {
  const norm = email.trim().toLowerCase();
  if (norm === ADMIN_EMAIL) {
    throw new AuthFlowError('reserved-admin-email', AUTH_MESSAGES['reserved-admin-email']);
  }
  if (!password || password.length < 6) {
    throw new AuthFlowError('weak-password', AUTH_MESSAGES['weak-password']);
  }
  const legacy = findLegacyAppleAccount();
  if (!legacy) {
    throw new AuthFlowError('not-configured', 'Não há conta antiga neste aparelho para vincular.');
  }
  const localByEmail = findAccountByEmail(norm);
  if (localByEmail && localByEmail.uid !== legacy.uid) {
    throw new AuthFlowError('email-already-registered', AUTH_MESSAGES['email-already-registered']);
  }
  const sb = getSupabase();
  if (!sb) {
    throw new AuthFlowError('not-configured', AUTH_MESSAGES['not-configured']);
  }
  const cloudOwner = await getProfileByEmail(norm).catch(() => null);
  if (cloudOwner && cloudOwner.uid !== legacy.uid) {
    throw new AuthFlowError('email-already-registered', AUTH_MESSAGES['email-already-registered']);
  }
  // Prova primeiro: entra no Auth com a senha escolhida ou cria o
  // usuário Auth. Sem sessão e sem cadastro novo, nada muda localmente.
  let sessionReady = false;
  let confirmationPending = false;
  try {
    const signIn = await sb.auth.signInWithPassword({ email: norm, password });
    if (signIn.data.session) {
      sessionReady = true;
    } else {
      const code = classifyAuthError(signIn.error?.message ?? '');
      if (code === 'email-confirmation-required') {
        // Usuário Auth existe aguardando confirmação: pode ser o
        // vínculo começado antes — segue e pede a confirmação.
        confirmationPending = true;
      } else if (code === 'network' && !/invalid/.test((signIn.error?.message ?? '').toLowerCase())) {
        throw new AuthFlowError('network', AUTH_MESSAGES.network);
      } else {
        const signUp = await sb.auth.signUp({ email: norm, password, options: signUpEmailRedirectOptions() });
        if (signUp.error) {
          const upCode = classifyAuthError(signUp.error.message);
          const shown = upCode === 'email-already-registered' ? 'wrong-password' : upCode;
          throw new AuthFlowError(shown, AUTH_MESSAGES[shown]);
        }
        if (signUp.data.session) {
          sessionReady = true;
        } else if ((signUp.data.user?.identities ?? []).length === 0) {
          // E-mail já existe no Auth com outra senha.
          throw new AuthFlowError('wrong-password', AUTH_MESSAGES['wrong-password']);
        } else {
          confirmationPending = true;
        }
      }
    }
  } catch (e) {
    if (e instanceof AuthFlowError) throw e;
    throw new AuthFlowError('network', AUTH_MESSAGES.network);
  }
  // Agora sim: a MESMA conta (mesmo UID) vira conta de e-mail.
  const salt = newSalt();
  const next: LocalAccount = {
    ...legacy,
    email: norm,
    passwordHash: await hashPassword(password, salt),
    salt,
    provider: 'email',
    profile: { ...legacy.profile, uid: legacy.uid, provider: 'email', email: norm },
  };
  saveAccounts(listAccounts().map((a) => (a.uid === legacy.uid ? next : a)));
  const synced = await syncAccountToCloud(next);
  if (synced.uid !== legacy.uid) {
    // Colisão de UID na nuvem trocaria o UID: desfaz o vínculo local
    // em vez de perder a identidade da conta antiga em silêncio.
    saveAccounts(listAccounts().map((a) => (a.uid === synced.uid ? legacy : a)));
    throw new AuthFlowError(
      'link-failed',
      'Não consegui vincular mantendo seu ID. Sua conta antiga continua neste aparelho; tente de novo ou avise o suporte.',
    );
  }
  if (confirmationPending) {
    throw new AuthFlowError(
      'email-confirmation-required',
      'Conta vinculada ao seu e-mail. Confirme pelo link que enviamos e depois entre com e-mail e senha — seu ID continua o mesmo.',
    );
  }
  if (sessionReady) {
    const linked = await linkAuthIdDetailed(legacy.uid);
    if (!linked.ok && linked.code !== 'not-configured') synced.authWarning = linked.message;
  }
  return synced;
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
    // Adoção nunca entrega o UID 1 e nunca move o UID 1 (item 70):
    // promoção para o dono do app só existe pelo login Google dele.
    if (account.uid === '1') return account;
    const promotion = await findUidPromotion(account.uid, account.email);
    if (!promotion) return account;
    const newUidNum = Number(promotion.newUid);
    if (
      promotion.newUid === '1' ||
      !Number.isInteger(newUidNum) ||
      newUidNum < 2 ||
      newUidNum > 50 ||
      promotion.newUid === account.uid
    ) {
      return account;
    }
    // allowIncomplete: promoção pode ser de conta ainda completando.
    // O e-mail já foi conferido em findUidPromotion (promoted_email);
    // o cliente não busca e-mail de terceiros aqui.
    const cloud = await getProfileOnCloud(promotion.newUid, { allowIncomplete: true });
    if (!cloud) return account;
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
    gender: normalizeGender(account.profile.gender),
    isAdmin: account.profile.isAdmin,
    // Cadastro completo sobe igual nos dois fluxos (e-mail e Google):
    // pet, bio, país, nascimento, idade e capa não ficam só no aparelho.
    age: account.profile.age ?? ageFromBirthDate(account.profile.birthDate) ?? undefined,
    coverPhotos: account.profile.coverPhotos,
    bio: account.profile.bio,
    tags: account.profile.tags,
    petId: account.profile.petId,
    birthDate: account.profile.birthDate,
    country: account.profile.country,
    hideAge: account.profile.hideAge,
    // register_profile (061) só completa o cadastro com os termos;
    // sem a versão aceita a conta nasce rascunho no servidor novo.
    termsVersion: account.termsVersion,
    termsAcceptedAt: account.termsAcceptedAt,
  });
  if (!ensured || 'error' in ensured) {
    // ensureProfile não finge mais sucesso: null com nuvem configurada
    // é falha de sincronização de verdade, e { error } é recusa de
    // regra com mensagem específica (UID 1 ocupado/aposentado,
    // vinculado...). A conta local continua valendo, mas a tela
    // mostra o aviso (authWarning) em vez de a pessoa achar que o
    // perfil já está na nuvem.
    if (ensured && 'error' in ensured) {
      account.authWarning = ensured.error;
    } else if (getSupabase()) {
      account.authWarning =
        'Não consegui sincronizar seu perfil com a nuvem agora. Confira a conexão e abra o app de novo para tentar outra vez.';
    }
    return account;
  }
  // Sucesso confirmado limpa o aviso antigo também na conta guardada:
  // aviso de sync só some quando a nuvem confirmou de verdade.
  if (account.authWarning) {
    account.authWarning = undefined;
    saveAccounts(listAccounts().map((a) => (a.uid === account.uid ? { ...a, authWarning: undefined } : a)));
  }
  if (!ensured.uidChanged) return account;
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

export interface ProfileSyncDetailedResult {
  status: 'success' | 'failed' | 'throttled' | 'skipped' | 'uid-changed';
  /** Perfil corrigido quando o UID mudou no servidor. */
  profile: Profile | null;
  message?: string;
}

/** Aviso de sync/vínculo guardado só sai com sucesso confirmado —
 * throttle, remontagem e caixa postal consumida não apagam nada. */
function clearConfirmedSyncNotice(): void {
  try {
    const notice = localStorage.getItem('fallou.reloginNotice') ?? '';
    if (/sincronizar seu perfil|perfil ainda não chegou|vincular|vinculada|vínculo|sessão aberta neste aparelho/i.test(notice)) {
      localStorage.removeItem('fallou.reloginNotice');
    }
  } catch { /* ignora */ }
}

/**
 * Sincroniza o perfil da sessão com o Supabase (contas criadas antes de o
 * Supabase existir, ou offline), com resultado discriminado: sucesso
 * confirmado, falha com causa, throttle (nem rodou) e cadastro
 * incompleto são coisas diferentes — a tela nunca trata "não rodou"
 * como "deu certo" nem apaga o aviso por isso.
 */
async function syncSessionProfileToCloudInner(
  profile: Profile,
): Promise<ProfileSyncDetailedResult> {
  const account = listAccounts().find((a) => a.uid === profile.uid);
  if (!account) return { status: 'skipped', profile: null };
  // Cadastro incompleto (Google ainda no Complete seu cadastro/teste)
  // não cria linha na nuvem: nada de aparecer como UID cru para os
  // outros. A linha nasce ao salvar o cadastro completo. UID 1 sem
  // isenção (2026-12-17): dono resetado completa o cadastro antes de
  // a linha nascer, igual a qualquer conta.
  if (
    registrationMissingFields(profile, registrationHelpers).length > 0
  ) {
    return { status: 'skipped', profile: null };
  }
  const next = await syncAccountToCloud(account);
  let failure = next.authWarning ?? '';
  if (failure) {
    try {
      localStorage.setItem('fallou.reloginNotice', failure);
    } catch { /* ignora */ }
  }
  // Fase 2 Fatia A: quem já estava logado (sessão Google/Auth ativa)
  // vincula o auth_id na abertura do app, sem precisar relogar. Só
  // vincula se o e-mail da sessão confere com o da conta — a função
  // do banco confere de novo (migração 028).
  const sb = getSupabase();
  // Prova de vínculo desta rodada: só o link_my_auth_id (082) OK com
  // sessão Auth do mesmo e-mail conta. Sem sessão Auth, e-mail de
  // outra conta ou link recusado, o perfil pode ter subido, mas o
  // aviso NÃO limpa e a fila de Momentos NÃO dispara — o insert de
  // Momentos exige autor provado pela sessão (ponte 085) e o
  // pendente fica guardado até relogar/vincular.
  let linkProven = false;
  if (sb && next.email) {
    try {
      let { data, error } = await sb.auth.getSession();
      if (error) console.warn(authFailureLog('sessão Auth não confirmada', error));
      // Sessão vencida/ausente no aparelho ganha UMA tentativa de
      // refresh antes de concluir que não há vínculo: sair e
      // entrar não era caminho confiável (conta local persiste).
      if (!data.session || (data.session.expires_at ?? 0) * 1000 <= Date.now() + 30_000) {
        const refreshed = await sb.auth.refreshSession().catch(() => null);
        if (refreshed?.data.session) data = refreshed.data;
      }
      const sessionEmail = (data.session?.user?.email ?? '').trim().toLowerCase();
      if (sessionEmail && sessionEmail === next.email.trim().toLowerCase()) {
        const linked = await linkAuthIdDetailed(next.uid);
        linkProven = linked.ok;
        if (!linked.ok && linked.message) {
          failure = failure || linked.message;
          try {
            localStorage.setItem('fallou.reloginNotice', linked.message);
          } catch { /* ignora */ }
        }
      } else if (
        sessionEmail &&
        (next.uid === '1' || next.provider === 'google')
      ) {
        // Conta Google/dono com sessão de OUTRO e-mail aberta no
        // aparelho: antes o vínculo simplesmente não tentava e o
        // aviso antigo voltava sem explicação.
        const message =
          'A sessão aberta neste aparelho é de outro e-mail, então não vinculei à sua conta. Entre com o Google da sua conta para vincular; você continua usando o app normalmente.';
        failure = failure || message;
        try {
          localStorage.setItem('fallou.reloginNotice', message);
        } catch { /* ignora */ }
      }
    } catch {
      // vínculo tenta de novo na próxima abertura
    }
  }
  if (sb && !linkProven && !failure) {
    // Sem sessão Auth provando o vínculo (conta antiga não vinculada,
    // sessão de outro e-mail ou sem e-mail na conta): aviso honesto,
    // sem limpar o aviso anterior e sem disparar a fila no escuro.
    failure = 'Seu perfil chegou à nuvem, mas esta sessão ainda não provou o vínculo da conta, então Momentos e stories pendentes continuam guardados neste aparelho. Entre de novo na sua conta para vincular e enviar.';
    try {
      localStorage.setItem('fallou.reloginNotice', failure);
    } catch { /* ignora */ }
  }
  const changedProfile = next.uid !== profile.uid ? next.profile : null;
  if (failure) return { status: 'failed', profile: changedProfile, message: failure };
  if (!getSupabase()) return { status: 'skipped', profile: changedProfile };
  clearConfirmedSyncNotice();
  // Perfil confirmado E vínculo provado destravam a fila de
  // Momentos/stories pendentes (import dinâmico: social importa auth).
  void import('./social')
    .then(({ retryPendingMoments }) => retryPendingMoments({
      uid: next.uid,
      name: next.profile.name,
      color: next.profile.color,
      avatarUrl: next.profile.avatarUrl,
    }))
    .catch(() => undefined);
  return changedProfile
    ? { status: 'uid-changed', profile: changedProfile }
    : { status: 'success', profile: null };
}

const sessionSyncInFlight = new Map<string, Promise<ProfileSyncDetailedResult>>();
const sessionSyncLastAt = new Map<string, number>();

/**
 * Boot e Planeta pedem o mesmo sync: uma escrita só por vez e no
 * máximo 1x a cada 30s por conta (retry manual força). Sem isto,
 * abrir o app disparava dois INSERT/UPDATE iguais em paralelo.
 * Throttle devolve 'throttled' — quem mostra aviso mantém o aviso.
 */
export function syncSessionProfileToCloudDetailed(
  profile: Profile,
  opts?: { force?: boolean },
): Promise<ProfileSyncDetailedResult> {
  const running = sessionSyncInFlight.get(profile.uid);
  if (running) return running;
  if (!opts?.force && Date.now() - (sessionSyncLastAt.get(profile.uid) ?? 0) < 30000) {
    return Promise.resolve({ status: 'throttled', profile: null });
  }
  const run = syncSessionProfileToCloudInner(profile).finally(() => {
    sessionSyncInFlight.delete(profile.uid);
    sessionSyncLastAt.set(profile.uid, Date.now());
  });
  sessionSyncInFlight.set(profile.uid, run);
  return run;
}

export function syncSessionProfileToCloud(
  profile: Profile,
  opts?: { force?: boolean },
): Promise<Profile | null> {
  return syncSessionProfileToCloudDetailed(profile, opts).then((r) => r.profile);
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
    // Ponte 087: auth_id sai do grant do cliente. Quem diz se a
    // conta já vinculou é my_cloud_profile().auth_linked (perfil
    // da própria sessão); leitura direta de auth_id só no
    // servidor pré-087 comprovado (RPC ausente ou resposta antiga
    // sem o campo auth_linked).
    let linked: boolean | null = null;
    const rpc = await sb.rpc('my_cloud_profile');
    if (!rpc.error) {
      const row = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as
        | { uid?: unknown; auth_linked?: unknown }
        | null
        | undefined;
      if (!row || Number(row.uid) !== Number(profile.uid)) return false;
      if ('auth_linked' in row) linked = row.auth_linked === true;
    } else if (!isRpcMissingError(rpc.error)) {
      return false;
    }
    if (linked === null) {
      const { data, error } = await sb
        .from('profiles')
        .select('auth_id')
        .eq('uid', Number(profile.uid))
        .maybeSingle();
      if (error || !data) return false;
      linked = Boolean(data.auth_id);
    }
    if (linked) return false;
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
    const current = accounts[idx];
    // Identidade travada (item 70): editar perfil nunca troca UID,
    // e-mail, provedor nem isAdmin — mesmo que a tela monte um
    // Profile com outros valores. Gênero do cadastro também é travado.
    accounts[idx] = {
      ...current,
      profile: {
        ...profile,
        uid: current.uid,
        email: current.profile.email ?? current.email,
        provider: current.provider,
        isAdmin: current.profile.isAdmin,
        gender: normalizeGender(current.profile.gender ?? profile.gender),
      },
    };
    saveAccounts(accounts);
  }
}

/** Quando a conta local foi criada (convite só vale para conta nova). */
export function accountCreatedAt(uid: string): number | null {
  return listAccounts().find((a) => a.uid === uid)?.createdAt ?? null;
}

/* ---------------- login com Google (OAuth real via Supabase) ---------------- */

/**
 * Inicia o login com Google de verdade (PKCE): no navegador redireciona
 * para o Google e volta para a origem com ?code=; dentro do APK a casca
 * abre o navegador do sistema e a volta é o deep link
 * fallou://auth-callback?code=, que reabre o app já logado. Só funciona
 * quando o Supabase está
 * configurado E o provedor Google está habilitado no painel do Supabase
 * (Auth > Providers > Google, com Client ID/Secret) — sem isso o Supabase
 * devolve erro e o botão mostra que o login ainda não foi habilitado.
 * Sem Supabase, devolve { ok: false, reason: 'not-configured' } e quem
 * chama cai para o comportamento local atual.
 */
/** Trava de um disparo só do Google (ver oauthReturn.ts): clique
 * repetido, handler duplicado e o botão do painel não abrem um segundo
 * seletor de e-mail enquanto o primeiro login está em andamento. */
const googleLaunchGuard = new GoogleLaunchGuard();

/** signOut ainda voando: o cliente apaga o code_verifier PKCE ao
 * concluir, então um login Google disparado nesse intervalo perderia o
 * verifier e a volta falharia. O disparo espera ele assentar (teto 3s). */
let pendingCloudSignOut: Promise<void> | null = null;

export async function signInWithGoogle(): Promise<
  | { ok: true; alreadyStarted?: boolean }
  | { ok: false; reason: 'not-configured' | 'provider-disabled' | 'error'; detail?: string }
> {
  const sb = getSupabase();
  if (!sb) return { ok: false, reason: 'not-configured' };
  return runGoogleLaunchOnce(googleLaunchGuard, async () => {
    try {
      if (pendingCloudSignOut) {
        await Promise.race([
          pendingCloudSignOut.catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      }
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        // Sem prompt=select_account: quem já tem conta no navegador do
        // sistema entra direto, sem reescolher e-mail à toa.
        // Dentro do APK a volta é o deep link que reabre o app já com
        // ?code= (PKCE); no navegador comum, a origem de sempre.
        options: {
          redirectTo: googleOAuthRedirectTo(window.location.origin),
        },
      });
      if (error) {
        const msg = error.message ?? '';
        if (/provider (is not|not) enabled/i.test(msg) || /unsupported provider/i.test(msg)) {
          return { ok: false as const, reason: 'provider-disabled' as const, detail: msg };
        }
        return { ok: false as const, reason: 'error' as const, detail: msg };
      }
      // Sucesso aqui só quer dizer "navegação disparada": no navegador a
      // página descarrega; no APK a casca abre o Chrome por fora e esta
      // página continua viva — a trava segue até o retorno/timeout.
      return { ok: true as const };
    } catch (e) {
      return { ok: false as const, reason: 'error' as const, detail: String(e) };
    }
  });
}

/**
 * Ao carregar o app: verifica se há sessão do Supabase (volta do OAuth do
 * Google) e transforma o usuário do Google num perfil do app.
 *
 * - Nome e foto vêm do user_metadata do Google (a foto vai para avatarUrl).
 * - O UID continua numérico (comum a partir de 100000): reutiliza o UID do perfil que já
 *   existir na nuvem para este e-mail; se for conta nova, aloca pelo
 *   register_profile do servidor (admin 1–50; Gabriel = 1; ponte 087
 *   fecha o next_user_uid direto ao cliente) e espelha o perfil na tabela
 *   profiles, corrigindo colisão de UID como nas contas de e-mail.
 * - Sem sessão ou sem Supabase, devolve null e o app segue o fluxo normal.
 */
/**
 * Lápide local de foto removida (B5, integração lote 4): foto que a
 * pessoa removeu não volta pela foto automática do Google ao reabrir.
 * Import dinâmico porque profile.ts importa auth.ts (sem ciclo).
 */
async function photoRemovedLocally(uid: string): Promise<boolean> {
  try {
    const { isPhotoRemovedLocally } = await import('./profile');
    return isPhotoRemovedLocally(uid);
  } catch {
    return false;
  }
}

export async function loadGoogleSessionProfile(): Promise<Profile | null> {
  // Troca o ?code= da volta (Google ou link de e-mail) pela sessão antes
  // de ler: sem isto o getSession abaixo corre na frente do exchange.
  // Sessão de recuperação/confirmação cai no filtro de provedor abaixo
  // e nunca vira perfil Google.
  await ensureAuthCallbackHandled();
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.auth.getSession();
    if (error) console.warn(authFailureLog('sessão Auth não confirmada', error));
    const user = data.session?.user;
    if (!user) return null;
    // Só sessão Google de verdade entra por aqui. Sessão de e-mail
    // (confirmação de cadastro / recuperação de senha) é tratada na
    // tela de acesso — antes ela era confundida com login Google e a
    // troca de senha era pulada.
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
    const providers = Array.isArray(appMeta.providers) ? appMeta.providers : [];
    if (appMeta.provider !== 'google' && !providers.includes('google')) return null;
    const email = (user.email ?? '').trim().toLowerCase();
    if (!email) return null;
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    // Nome de usuário é o digitado no cadastro (tela Complete seu
    // cadastro), nunca o nome da conta Google. Foto do Google só como
    // reserva, se o usuário não selecionar uma foto própria.
    let avatarUrl = safeImageUrl(normalizeGooglePhotoUrl(String(meta.avatar_url ?? meta.picture ?? '').trim()));
    const isGabriel = email === ADMIN_EMAIL;

    // Conta local Google com este e-mail (do fluxo antigo ou de login anterior).
    let account = listAccounts().find((a) => a.provider === 'google' && a.email === email);
    // Perfil na nuvem com este e-mail: o UID dele é o que vale (inclusive
    // depois de uma promoção para ID administrativo pelo painel /pn).
    // Perfil completo do próprio dono: em outro aparelho, gênero,
    // idade, pet, bio etc. voltam da nuvem e o cadastro não recomeça.
    const cloud = await getOwnCloudProfile(email);
    // Decisão de UID (registrationDecision.ts, 2026-12-17): dono
    // verificado recria/completa SEMPRE como UID 1, mesmo se a nuvem
    // ou este aparelho apontarem outro UID (reset/conta comum criada
    // por engano não rebaixa o dono); usuário comum nunca vira UID 1
    // e inconsistência vira erro específico na tela de acesso, nunca
    // null mudo em loop. Alocação só para comum sem nuvem/local.
    let allocatedUid: string | null = null;
    if (!isGabriel && !cloud?.uid && !account?.uid) {
      allocatedUid = await allocateUidOnline(false, email);
    }
    const decision = decideRegistrationUid({
      verifiedEmail: email,
      cloudUid: cloud?.uid ?? null,
      localUid: account?.uid ?? null,
      allocatedUid,
    });
    if (!decision.ok) {
      try {
        localStorage.setItem('fallou.reloginNotice', decision.message);
      } catch { /* ignora */ }
      return null;
    }
    const uid = decision.uid;
    if (decision.staleUid && account && account.uid === decision.staleUid) {
      // Dados locais da conta divergente do dono acompanham para o
      // UID 1 (remapeia, não apaga).
      remapLocalUid(decision.staleUid, uid);
    }
    const uidNum = Number(uid);
    const isAdmin = isGabriel || (uidNum >= 1 && uidNum <= 50);
    // Foto removida pela staff não volta pelo login Google — nem depois
    // do ack deste aparelho: o ack só registra que a foto local foi
    // limpa, e era ele que liberava a foto automática do Google de
    // voltar no login seguinte. Foto nova só pela escolha da pessoa.
    const photoRemoved =
      isPhotoRemovalActive(await getPhotoRemovalStatus(uid)) ||
      (await photoRemovedLocally(uid));
    if (photoRemoved) avatarUrl = undefined;
    const color = account?.profile.color ?? AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    if (account) {
      // Conta existente: nome e foto escolhidos pelo usuário ficam;
      // foto do Google só entra se ele nunca selecionou uma.
      const name =
        account.profile.name.trim().length >= 2 ? account.profile.name : (cloud?.name ?? account.profile.name);
      const next: LocalAccount = {
        ...account,
        uid,
        termsAcceptedAt: account.termsAcceptedAt ?? cloud?.termsAcceptedAt,
        termsVersion: account.termsVersion ?? cloud?.termsVersion,
        profile: {
          ...account.profile,
          uid,
          name,
          avatar: avatarInitial(name || 'U'),
          color: cloud?.color ?? color,
          email,
          gender: normalizeGender(account.profile.gender ?? cloud?.gender),
          age: account.profile.age ?? cloud?.age ?? ageFromBirthDate(cloud?.birthDate) ?? undefined,
          birthDate: account.profile.birthDate ?? cloud?.birthDate,
          country: account.profile.country ?? cloud?.country,
          hideAge: account.profile.hideAge ?? cloud?.hideAge,
          bio: account.profile.bio ?? cloud?.bio,
          petId: account.profile.petId ?? cloud?.petId,
          interests: account.profile.interests?.length ? account.profile.interests : (cloud?.interests ?? []),
          language: account.profile.language ?? cloud?.language,
          vibe: account.profile.vibe ?? cloud?.vibe,
          avatarUrl: photoRemoved ? undefined : (account.profile.avatarUrl ?? cloud?.avatarUrl ?? avatarUrl),
          coverPhotos: photoRemoved ? [] : (account.profile.coverPhotos ?? cloud?.coverPhotos),
          panelRevokedAt: cloud?.panelRevokedAt ?? account.profile.panelRevokedAt,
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
        termsAcceptedAt: cloud?.termsAcceptedAt,
        termsVersion: cloud?.termsVersion,
        profile: {
          uid,
          name,
          avatar: avatarInitial(name || 'U'),
          color: cloud?.color ?? color,
          email,
          provider: 'google',
          avatarUrl: photoRemoved ? undefined : (cloud?.avatarUrl ?? avatarUrl),
          gender: normalizeGender(cloud?.gender),
          age: cloud?.age ?? ageFromBirthDate(cloud?.birthDate) ?? undefined,
          birthDate: cloud?.birthDate,
          country: cloud?.country,
          hideAge: cloud?.hideAge,
          bio: cloud?.bio,
          petId: cloud?.petId,
          interests: cloud?.interests ?? [],
          language: cloud?.language ?? 'pt-BR',
          vibe: cloud?.vibe ?? 'Descontraída',
          coverPhotos: photoRemoved ? [] : cloud?.coverPhotos,
          tags: cloud?.tags,
          xp: cloud?.xp,
          panelRevokedAt: cloud?.panelRevokedAt,
          isAdmin: isAdmin || undefined,
        },
      };
      saveAccounts([...listAccounts(), account]);
    }
    // Cadastro incompleto não cria linha na nuvem (não aparece para
    // os outros como UID cru); a linha nasce ao completar o cadastro
    // na tela "Complete seu cadastro" (App). UID 1 sem isenção
    // (2026-12-17): dono resetado completa nome/gênero/nascimento/
    // país/foto como qualquer conta, já como UID 1 — antes ele
    // pulava o cadastro e entrava com nome vazio.
    const incomplete =
      registrationMissingFields(account.profile, registrationHelpers).length > 0;
    if (incomplete) {
      setSession(account.uid);
      setLastMethod('google');
      return account.profile;
    }
    const synced = await syncAccountToCloud(account);
    if (synced.authWarning) {
      try {
        localStorage.setItem('fallou.reloginNotice', synced.authWarning);
      } catch { /* ignora */ }
    }
    // Resultado do vínculo nunca descartado: falha aqui era a
    // conta "logada com Google" que o token de voz recusava
    // depois sem explicação. O aviso mostra a causa real.
    const linked = await linkAuthIdDetailed(synced.uid);
    if (!linked.ok && linked.message) {
      try {
        localStorage.setItem('fallou.reloginNotice', linked.message);
      } catch { /* ignora */ }
    }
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
    // Foto removida pela staff não volta pela foto automática do
    // Google — mesmo depois do ack (era a causa raiz: o App limpava a
    // foto, gravava o ack, e este refresh readotava a foto do Google
    // na abertura seguinte e o sync a gravava de volta na nuvem).
    if (isPhotoRemovalActive(await getPhotoRemovalStatus(profile.uid))) {
      return null;
    }
    // B5: remoção feita pela própria pessoa (lápide local) também
    // barra a readocão da foto do Google/nuvem ao reabrir.
    if (await photoRemovedLocally(profile.uid)) {
      return null;
    }
    let photo: string | undefined;
    const { data, error } = await sb.auth.getSession();
    if (error) console.warn(authFailureLog('sessão Auth não confirmada', error));
    const user = data.session?.user;
    // Sessão de outra pessoa aberta no aparelho não empresta foto nem
    // perfil para esta conta: só a sessão do mesmo e-mail vale.
    if (!user || (user.email ?? '').trim().toLowerCase() !== account.email.trim().toLowerCase()) {
      return null;
    }
    if (user) {
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      photo = safeImageUrl(normalizeGooglePhotoUrl(String(meta.avatar_url ?? meta.picture ?? '').trim()));
    }
    if (!photo) {
      // Sem foto no Google: adota a foto que já estiver na nuvem (também
      // normalizada — ela pode ser a URL antiga do Google, com o corte).
      const cloud = await getProfileByEmail(account.email);
      photo = cloud?.avatarUrl ? safeImageUrl(normalizeGooglePhotoUrl(cloud.avatarUrl)) : undefined;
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

/** Encerra a sessão do Supabase (logout do Google) — best-effort.
 * As chaves sb-* saem de forma síncrona antes e depois: sem rede, o
 * token antigo não fica no aparelho esperando relogar sozinho (V16).
 * A limpeza final só apaga o que continua igual ao retrato de antes:
 * login novo feito enquanto o signOut voava escreve chaves novas, e
 * apagá-las por baixo derrubava a sessão recém-criada. */
export async function signOutFromCloud(): Promise<void> {
  const run = signOutFromCloudOnce();
  pendingCloudSignOut = run;
  try {
    await run;
  } finally {
    if (pendingCloudSignOut === run) pendingCloudSignOut = null;
  }
}

async function signOutFromCloudOnce(): Promise<void> {
  const before = snapshotSupabaseTokenKeys();
  clearSupabaseTokenKeys();
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb.auth.signOut();
    if (error) console.warn(authFailureLog('signOut da nuvem falhou', error));
  } catch (e) {
    console.warn(authFailureLog('signOut da nuvem falhou', e));
  } finally {
    clearSupabaseTokenKeysIfUnchanged(before);
  }
}

/* -------- logout intencional: sair é sair (V16) -------- */

const INTENTIONAL_LOGOUT_KEY = 'fallou.intentionalLogout.v1';

/** Marca que a pessoa saiu de propósito: boot/tela de acesso não
 * restauram sessão antiga até um login explícito novo. */
export function hasIntentionalLogout(): boolean {
  try {
    return Boolean(localStorage.getItem(INTENTIONAL_LOGOUT_KEY));
  } catch {
    return false;
  }
}

export function clearIntentionalLogout(): void {
  try {
    localStorage.removeItem(INTENTIONAL_LOGOUT_KEY);
  } catch { /* ignora */ }
}

/**
 * Logout de verdade, síncrono no que importa: marca a intenção,
 * apaga a sessão local e TODAS as chaves sb-* na hora (antes de a
 * tela de acesso aparecer) e só então avisa o servidor, com prazo
 * curto. Fechar/reabrir sem rede cai na tela de acesso.
 */
export function logoutEverywhere(): void {
  // Ticket/config fantasma do modelo local antigo das salas oficiais
  // nunca fica no aparelho depois do logout (fusão 101).
  try {
    localStorage.removeItem('fallou.officialRooms.config.v1');
    localStorage.removeItem('fallou.supportTickets.v1');
  } catch { /* ignora */ }
  try {
    localStorage.setItem(INTENTIONAL_LOGOUT_KEY, new Date().toISOString());
  } catch { /* ignora */ }
  clearSession();
  // Retrato das chaves da sessão que está saindo: a limpeza do finally
  // (até 3 s depois) só apaga chave que continuar com o MESMO valor.
  // Login novo nesse intervalo escreve valores novos — ou chave que
  // nem existia — e não perde a sessão recém-criada por baixo.
  const before = snapshotSupabaseTokenKeys();
  clearSupabaseTokenKeys();
  const sb = getSupabase();
  if (sb) {
    const run = Promise.race([
      sb.auth.signOut().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ])
      .finally(() => clearSupabaseTokenKeysIfUnchanged(before))
      .then(() => undefined);
    pendingCloudSignOut = run;
    void run.finally(() => {
      if (pendingCloudSignOut === run) pendingCloudSignOut = null;
    });
  }
}

/* ---------------- sessão ---------------- */

export function getSessionUid(): string | null {
  return store.getString(KEYS.session);
}

export function setSession(uid: string): void {
  // Login explícito encerra o estado de logout intencional.
  clearIntentionalLogout();
  store.setString(KEYS.session, uid);
}

export function clearSession(): void {
  store.remove(KEYS.session);
}

/** Perfil da sessão atual (null = ninguém logado). */
export const SESSION_VERSION = 5;

/** Reset completo aprovado por Gabriel em 2026-12-16 (versão 5; a 4 foi o
 * reset de 2026-12-13): desconecta todos uma vez para forçar o registro
 * novo, com UID comum a partir de 100000. Sessão antiga é encerrada e
 * contas locais antigas são limpas; a versão gravada garante que não
 * desloga em loop após registrar de novo. */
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

/** Retrato (chave → valor) das chaves sb-* num instante. */
function snapshotSupabaseTokenKeys(): Map<string, string | null> {
  const snap = new Map<string, string | null>();
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('sb-')) snap.set(key, localStorage.getItem(key));
    }
  } catch { /* sem storage, retrato vazio */ }
  return snap;
}

/**
 * Limpeza tardia do signOut: apaga só a chave sb-* que ainda tiver o
 * valor do retrato (a sessão antiga reescrita pelo cliente durante o
 * signOut). Valor diferente — ou chave que não existia no retrato —
 * é sessão de login novo feito no intervalo e fica intacta.
 */
function clearSupabaseTokenKeysIfUnchanged(before: Map<string, string | null>): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('sb-')) continue;
      if (before.has(key) && before.get(key) === localStorage.getItem(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch { /* sem storage, nada a limpar */ }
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
      const oauthReturn = isAuthCallbackReturn(window.location.href);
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
  // Sessão velha divergente da fronteira do UID 1 (2026-12-17):
  // encerra SÓ a sessão (conta/dados locais ficam) e a tela de
  // acesso explica — UID 1 de outro e-mail nunca entra como dono, e
  // dono gravado como usuário comum volta pelo Google como UID 1.
  const accountEmail = account.email || account.profile.email || '';
  if (uid === '1' && !isOwnerEmail(accountEmail)) {
    clearSession();
    try {
      localStorage.setItem(
        'fallou.reloginNotice',
        'A sessão deste aparelho era do ID 1 (dono do app), mas a conta não é a do dono. Entre com a sua conta; nenhum dado foi apagado.',
      );
    } catch { /* ignora */ }
    return null;
  }
  if (uid !== '1' && isOwnerEmail(accountEmail)) {
    clearSession();
    try {
      localStorage.setItem(
        'fallou.reloginNotice',
        'Sua conta do dono estava gravada neste aparelho como usuário comum. Toque em "Continuar com o Google" para entrar e completar o cadastro como UID 1.',
      );
    } catch { /* ignora */ }
    return null;
  }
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
