/**
 * Retorno do login Google (OAuth/PKCE) — APK Android e navegador comum.
 *
 * Por que este módulo existe (2026-12-20, teste do Gabriel no Redmi):
 * o Google não aceita OAuth dentro de WebView, então a casca Android
 * (com.fallou.chatvoice) intercepta a navegação para o Supabase/Google e
 * abre o navegador do sistema. Para a pessoa voltar LOGADA para dentro do
 * APK, o fluxo é PKCE + deep link:
 *
 *   1. No WebView, signInWithOAuth (flowType 'pkce') grava o code_verifier
 *      no localStorage da origem de produção e navega para o Supabase;
 *      a casca abre essa URL no Chrome.
 *   2. No Chrome a pessoa escolhe a conta UMA vez; o Supabase redireciona
 *      para `fallou://auth-callback?code=...` (redirectTo só no APK).
 *   3. O Android reabre o APK; a casca valida o code e carrega
 *      `https://voice-rooms-nine.vercel.app/?code=...` no WebView — a
 *      MESMA origem onde o verifier ficou gravado.
 *   4. Aqui o `?code=` é trocado pela sessão (exchangeCodeForSession)
 *      uma única vez, a URL é limpa sem reload e o boot segue logado.
 *
 * No navegador comum nada muda de endereço: redirectTo continua sendo a
 * origem e a volta é `origem/?code=...`, trocada do mesmo jeito.
 *
 * Decisão detectSessionInUrl x exchange explícito: o cliente usa
 * `detectSessionInUrl: false` e ESTE módulo faz o exchange explícito.
 * Com a detecção automática do supabase-js, um `?error=` na volta ou um
 * code sem verifier (link aberto em outro aparelho/navegador) era
 * engolido em silêncio no initialize() — a pessoa caía na tela de acesso
 * sem explicação e o code ficava na URL para falhar de novo a cada
 * reload. O exchange explícito permite: deduplicar (um code, uma troca),
 * limpar a URL mesmo em erro, mostrar mensagem em português simples e
 * não confundir recuperação de senha com login Google.
 */

/** Marca que a casca Android acrescenta ao User-Agent do WebView. */
export const FALLOU_ANDROID_UA_MARKER = 'FallouAndroid/';

/** Deep link de retorno do OAuth dentro do APK (host auth-callback). */
export const APK_AUTH_CALLBACK_URL = 'fallou://auth-callback';

/**
 * Tempo que o botão do Google fica travado depois do disparo.
 * No APK a página do WebView NÃO descarrega quando o Chrome abre por
 * fora, então liberar o botão quando signInWithOAuth resolve permitia um
 * segundo toque e um segundo seletor de e-mail (sintoma do Gabriel).
 * A trava só cai no retorno (a página recarrega com ?code= e o estado
 * nasce limpo), em erro de disparo, ou neste timeout com mensagem.
 */
export const GOOGLE_LAUNCH_LOCK_MS = 60_000;

/**
 * Boot com volta de auth na URL (?code=/?error=): a tela de espera NÃO
 * libera para a tela de acesso enquanto o exchange estiver voando.
 * Liberar aos 7s (regra da abertura normal) deixava tocar em Google com
 * a troca ainda pendente — um segundo OAuth nascia e a limpeza do
 * verifier do exchange antigo podia apagar o verifier novo (chave fixa
 * do auth-js, sem flowId). O fetch do Supabase tem teto de 15s, então a
 * troca sempre assenta; o teto abaixo é só a última saída para nunca
 * travar a pessoa numa espera sem fim (a tela avisa que está lento).
 */
export const AUTH_RETURN_BOOT_WAIT_CAP_MS = 60_000;

/** A espera do boot pode liberar para a tela de acesso agora? */
export function shouldReleaseBootWait(input: {
  /** A URL de abertura é uma volta de login/link de e-mail. */
  authReturn: boolean;
  /** Exchange + leitura da sessão da volta já concluíram. */
  authReturnSettled: boolean;
  /** Tempo desde o início da espera do boot. */
  elapsedMs: number;
}): boolean {
  if (!input.authReturn || input.authReturnSettled) return true;
  return input.elapsedMs >= AUTH_RETURN_BOOT_WAIT_CAP_MS;
}

/** Está rodando dentro da casca Android do Fallou? */
export function isFallouAndroidApp(userAgent?: string | null): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return typeof ua === 'string' && ua.includes(FALLOU_ANDROID_UA_MARKER);
}

/**
 * Para onde o Supabase deve mandar a pessoa depois do Google:
 * dentro do APK, o deep link que reabre o app; no navegador comum,
 * a própria origem (comportamento de sempre).
 */
export function googleOAuthRedirectTo(
  origin: string,
  userAgent?: string | null,
): string {
  return isFallouAndroidApp(userAgent) ? APK_AUTH_CALLBACK_URL : origin;
}

/* ---------------- leitura da URL de retorno ---------------- */

export type AuthCallback =
  | { kind: 'none' }
  | { kind: 'code'; code: string }
  | {
      kind: 'error';
      error: string;
      errorCode: string;
    }
  | {
      kind: 'implicit';
      accessToken: string;
      refreshToken: string;
      type: string;
    };

function paramsFrom(href: string): URLSearchParams {
  // Query e fragmento juntos: PKCE volta na query (?code=), o implicit
  // antigo voltava no fragmento (#access_token=) e erro pode vir nos dois.
  const merged = new URLSearchParams();
  try {
    const url = new URL(href);
    url.searchParams.forEach((value, key) => merged.set(key, value));
    const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
    if (hash.includes('=')) {
      new URLSearchParams(hash).forEach((value, key) => {
        if (!merged.has(key)) merged.set(key, value);
      });
    }
  } catch {
    /* URL inválida = sem retorno de auth */
  }
  return merged;
}

export function parseAuthCallback(href: string): AuthCallback {
  const params = paramsFrom(href);
  const error = params.get('error') ?? '';
  const errorCode = params.get('error_code') ?? '';
  if (error || errorCode) return { kind: 'error', error, errorCode };
  const code = (params.get('code') ?? '').trim();
  if (code) return { kind: 'code', code };
  const accessToken = params.get('access_token') ?? '';
  const refreshToken = params.get('refresh_token') ?? '';
  if (accessToken && refreshToken) {
    return {
      kind: 'implicit',
      accessToken,
      refreshToken,
      type: params.get('type') ?? '',
    };
  }
  return { kind: 'none' };
}

/** A URL atual é uma volta de login/link de e-mail (sucesso ou erro)? */
export function isAuthCallbackReturn(href: string): boolean {
  return parseAuthCallback(href).kind !== 'none';
}

const AUTH_CALLBACK_PARAMS = [
  'code',
  'sb_flow_id',
  'error',
  'error_code',
  'error_description',
  'access_token',
  'refresh_token',
  'expires_in',
  'expires_at',
  'token_type',
  'provider_token',
  'provider_refresh_token',
];

/**
 * URL sem os parâmetros de auth (code é de uso único e token nunca fica
 * na barra de endereço), preservando o resto (?sala=, ?convite=, hash
 * de navegação). Quem chama aplica com history.replaceState — sem reload.
 */
export function cleanedAuthCallbackUrl(href: string): string {
  try {
    const url = new URL(href);
    for (const key of AUTH_CALLBACK_PARAMS) url.searchParams.delete(key);
    const hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
    if (hash.includes('=')) {
      const hashParams = new URLSearchParams(hash);
      let touched = false;
      for (const key of [...AUTH_CALLBACK_PARAMS, 'type']) {
        if (hashParams.has(key)) {
          hashParams.delete(key);
          touched = true;
        }
      }
      if (touched) {
        const rest = hashParams.toString();
        url.hash = rest ? `#${rest}` : '';
      }
    }
    return url.toString();
  } catch {
    return href;
  }
}

/* ---------------- trava de um disparo só (Google) ---------------- */

/**
 * Garante UM disparo de signInWithOAuth por janela: clique repetido,
 * handler duplicado ou botão de outra tela (painel) devolvem
 * "já começou" sem abrir um segundo seletor de e-mail. Erro de disparo
 * libera na hora (nada abriu); sucesso mantém a trava até o timeout —
 * no navegador a página descarrega antes, no APK é ela que impede o
 * segundo toque enquanto o Chrome está por cima.
 */
export class GoogleLaunchGuard {
  private lockedUntil = 0;
  private readonly lockMs: number;

  constructor(lockMs: number = GOOGLE_LAUNCH_LOCK_MS) {
    this.lockMs = lockMs;
  }

  tryBegin(now: number = Date.now()): boolean {
    if (now < this.lockedUntil) return false;
    this.lockedUntil = now + this.lockMs;
    return true;
  }

  /** Disparo falhou antes de abrir qualquer tela: libera para tentar já. */
  release(): void {
    this.lockedUntil = 0;
  }

  isLocked(now: number = Date.now()): boolean {
    return now < this.lockedUntil;
  }
}

export type GoogleLaunchOutcome<R> =
  | R
  | { ok: true; alreadyStarted: true };

/**
 * Executa o disparo do Google no máximo uma vez por janela da trava.
 * `dispatch` é o signInWithOAuth de verdade; cliques repetidos nem
 * chegam nele.
 */
export async function runGoogleLaunchOnce<R extends { ok: boolean }>(
  guard: GoogleLaunchGuard,
  dispatch: () => Promise<R>,
  now: number = Date.now(),
): Promise<GoogleLaunchOutcome<R>> {
  if (!guard.tryBegin(now)) return { ok: true, alreadyStarted: true };
  try {
    const result = await dispatch();
    if (!result.ok) guard.release();
    return result;
  } catch (error) {
    guard.release();
    throw error;
  }
}

/* ---------------- exchange do retorno (uma vez só) ---------------- */

export interface AuthCallbackSessionLike {
  user?: {
    email?: string | null;
    app_metadata?: { provider?: string; providers?: string[] } | null;
  } | null;
}

function isGoogleSession(session: AuthCallbackSessionLike | null): boolean {
  const meta = session?.user?.app_metadata;
  return meta?.provider === 'google' || (meta?.providers ?? []).includes('google');
}

export interface AuthCallbackClient {
  exchangeCodeForSession(code: string): Promise<{
    data: {
      session: AuthCallbackSessionLike | null;
      user?: { email?: string | null } | null;
      redirectType?: string | null;
    } | null;
    error: { message?: string; name?: string; code?: string } | null;
  }>;
  setSession(tokens: {
    access_token: string;
    refresh_token: string;
  }): Promise<{
    data: { session: AuthCallbackSessionLike | null } | null;
    error: { message?: string; name?: string; code?: string } | null;
  }>;
}

export interface AuthCallbackDeps {
  getClient: () => AuthCallbackClient | null;
  /** Aplica a URL limpa sem reload (history.replaceState). */
  replaceUrl: (url: string) => void;
  /** Aviso visível na tela de acesso (fallou.reloginNotice). */
  notifyError: (message: string) => void;
  /** E-mail aguardando recuperação de senha neste aparelho, se houver. */
  recoveryPendingEmail: () => string;
  clearRecoveryPending: () => void;
}

export interface AuthCallbackOutcome {
  kind: AuthCallback['kind'];
  ok: boolean;
  /** True quando a sessão criada é de recuperação de senha, não Google. */
  isRecovery: boolean;
  message?: string;
}

const MSG_CANCELLED =
  'O login com o Google foi cancelado. Toque em "Continuar com o Google" para tentar de novo.';
const MSG_EXPIRED_LINK =
  'Este link expirou ou já foi usado. Peça um novo em "Esqueci minha senha" e abra o link neste mesmo aparelho.';
const MSG_WRONG_DEVICE =
  'Não consegui concluir neste aparelho porque o login começou em outro lugar. Toque em "Continuar com o Google" e faça tudo aqui, sem trocar de aparelho no meio.';
const MSG_WRONG_DEVICE_RECOVERY =
  'Este link de recuperação precisa ser aberto no mesmo aparelho e navegador onde você pediu a troca de senha. Peça um novo link aqui e abra neste aparelho.';
const MSG_GENERIC =
  'Não consegui concluir o login agora. Confira a conexão e toque em "Continuar com o Google" para tentar de novo.';
const MSG_NOT_CONFIGURED =
  'O login com o Google não está disponível agora. Tente de novo mais tarde ou use o e-mail.';

function isVerifierMissing(error: {
  message?: string;
  name?: string;
  code?: string;
}): boolean {
  const text = `${error.name ?? ''} ${error.code ?? ''} ${error.message ?? ''}`;
  return /code.?verifier|verifier.*missing|pkce/i.test(text);
}

function isExpiredOrUsed(error: {
  message?: string;
  name?: string;
  code?: string;
}): boolean {
  const text = `${error.name ?? ''} ${error.code ?? ''} ${error.message ?? ''}`;
  return /expired|already.*used|invalid.*code|flow_state/i.test(text);
}

/**
 * Cria o tratador de retorno com deduplicação: a mesma volta (mesmo
 * code/token/erro) é processada UMA vez, mesmo se boot do App, tela de
 * acesso e currentAuthEmail pedirem ao mesmo tempo — code PKCE é de uso
 * único e a segunda troca falharia com "já usado" por cima do sucesso.
 */
export function createAuthCallbackHandler(deps: AuthCallbackDeps) {
  const handled = new Map<string, Promise<AuthCallbackOutcome>>();

  const process = async (
    href: string,
    callback: AuthCallback,
  ): Promise<AuthCallbackOutcome> => {
    if (callback.kind === 'none') {
      return { kind: 'none', ok: true, isRecovery: false };
    }
    try {
      if (callback.kind === 'error') {
        // Link de e-mail expirado também volta error=access_denied; quem
        // distingue é o error_code (otp_expired). Expirado vem primeiro:
        // senão quem só pediu troca de senha lia "login com o Google
        // cancelado". Cancelamento de verdade traz
        // error_code=access_denied (ou nenhum).
        const expired = /expired|otp/i.test(
          `${callback.error} ${callback.errorCode}`,
        );
        const cancelled =
          !expired &&
          (callback.error === 'access_denied' ||
            callback.errorCode === 'access_denied');
        const message = expired
          ? MSG_EXPIRED_LINK
          : cancelled
            ? MSG_CANCELLED
            : MSG_GENERIC;
        deps.notifyError(message);
        return { kind: 'error', ok: false, isRecovery: false, message };
      }

      const client = deps.getClient();
      if (!client) {
        deps.notifyError(MSG_NOT_CONFIGURED);
        return {
          kind: callback.kind,
          ok: false,
          isRecovery: false,
          message: MSG_NOT_CONFIGURED,
        };
      }

      if (callback.kind === 'code') {
        const { data, error } = await client.exchangeCodeForSession(
          callback.code,
        );
        if (error || !data?.session) {
          const pending = deps.recoveryPendingEmail();
          const message =
            error && isVerifierMissing(error)
              ? pending
                ? MSG_WRONG_DEVICE_RECOVERY
                : MSG_WRONG_DEVICE
              : error && isExpiredOrUsed(error)
                ? MSG_EXPIRED_LINK
                : MSG_GENERIC;
          deps.notifyError(message);
          return { kind: 'code', ok: false, isRecovery: false, message };
        }
        const sessionEmail = (
          data.session.user?.email ??
          data.user?.email ??
          ''
        )
          .trim()
          .toLowerCase();
        const pending = deps.recoveryPendingEmail();
        // Sessão Google nunca é recuperação, mesmo com marca antiga do
        // mesmo e-mail; sem redirectType, a marca só vale para sessão
        // de e-mail (link de recuperação).
        const isRecovery =
          data.redirectType === 'recovery' ||
          (pending !== '' &&
            pending === sessionEmail &&
            !isGoogleSession(data.session));
        // Login Google (ou confirmação) concluído não é recuperação:
        // uma marca antiga de "esqueci minha senha" não pode transformar
        // esta sessão em troca de senha na tela de acesso.
        if (!isRecovery && pending) deps.clearRecoveryPending();
        return { kind: 'code', ok: true, isRecovery };
      }

      // Implicit antigo (#access_token=): link de e-mail emitido antes da
      // troca para PKCE, ou volta já em andamento no dia da publicação.
      // A sessão salva é a mesma; aceitar aqui evita quebrar quem estava
      // no meio do caminho. Fluxo novo nunca gera token na URL.
      const { data, error } = await client.setSession({
        access_token: callback.accessToken,
        refresh_token: callback.refreshToken,
      });
      if (error || !data?.session) {
        deps.notifyError(MSG_EXPIRED_LINK);
        return {
          kind: 'implicit',
          ok: false,
          isRecovery: false,
          message: MSG_EXPIRED_LINK,
        };
      }
      const sessionEmail = (data.session.user?.email ?? '')
        .trim()
        .toLowerCase();
      const pending = deps.recoveryPendingEmail();
      const isRecovery =
        callback.type === 'recovery' ||
        (pending !== '' &&
          pending === sessionEmail &&
          !isGoogleSession(data.session));
      if (!isRecovery && pending) deps.clearRecoveryPending();
      return { kind: 'implicit', ok: true, isRecovery };
    } catch {
      deps.notifyError(MSG_GENERIC);
      return {
        kind: callback.kind,
        ok: false,
        isRecovery: false,
        message: MSG_GENERIC,
      };
    } finally {
      // Code/token/erro nunca ficam na URL: reload não repete a troca,
      // o code consumido não vaza em histórico/print e a tela de acesso
      // não mostra o mesmo erro para sempre.
      try {
        deps.replaceUrl(cleanedAuthCallbackUrl(href));
      } catch {
        /* sem history, segue */
      }
    }
  };

  return (href: string): Promise<AuthCallbackOutcome> => {
    const callback = parseAuthCallback(href);
    if (callback.kind === 'none') {
      return Promise.resolve({ kind: 'none', ok: true, isRecovery: false });
    }
    const key =
      callback.kind === 'code'
        ? `code:${callback.code}`
        : callback.kind === 'implicit'
          ? `implicit:${callback.accessToken}`
          : `error:${callback.error}:${callback.errorCode}`;
    const existing = handled.get(key);
    if (existing) return existing;
    const promise = process(href, callback);
    handled.set(key, promise);
    return promise;
  };
}
