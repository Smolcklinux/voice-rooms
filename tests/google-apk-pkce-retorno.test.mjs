// Retorno automático do login Google ao APK (PKCE + deep link) e
// seletor de e-mail duplicado (Gabriel, Redmi, 2026-12-20).
//
// Comportamento executado de verdade: empacota src/lib/oauthReturn.ts
// com esbuild e roda as funções com cliente falso — detecção APK x
// navegador, redirectTo nos dois, UM disparo com cliques repetidos,
// exchange uma vez só, erro sem tela preta e recuperação de senha não
// confundida com Google. No fim, asserções de fiação no código real
// (flowType, botão travado, sem prompt forçado).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

const tmp = mkdtempSync(join(tmpdir(), 'google-apk-'));
let m;
try {
  const entry = join(root, 'google-apk-entry.tmp.ts');
  writeFileSync(entry, `export * from './src/lib/oauthReturn.ts';\n`);
  try {
    execFileSync(join(root, 'node_modules/.bin/esbuild'), [
      entry, '--bundle', '--platform=node', '--format=esm',
      `--outfile=${join(tmp, 'bundle.mjs')}`, '--log-level=error',
    ], { cwd: root });
  } finally {
    rmSync(entry, { force: true });
  }
  m = await import(pathToFileURL(join(tmp, 'bundle.mjs')).href);
} finally {
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
}

const ORIGIN = 'https://voice-rooms-nine.vercel.app';
const APK_UA =
  'Mozilla/5.0 (Linux; Android 14; Redmi 15C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 FallouAndroid/0.1.2';
const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Redmi 15C) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

/* ---------- detecção APK x navegador e redirectTo ---------- */
assert.equal(m.isFallouAndroidApp(APK_UA), true, 'UA da casca = APK');
assert.equal(m.isFallouAndroidApp(CHROME_UA), false, 'Chrome comum não é APK');
assert.equal(m.isFallouAndroidApp(''), false);
assert.equal(m.isFallouAndroidApp(null), false);
assert.equal(
  m.googleOAuthRedirectTo(ORIGIN, APK_UA),
  'fallou://auth-callback',
  'dentro do APK a volta é o deep link que reabre o app',
);
assert.equal(
  m.googleOAuthRedirectTo(ORIGIN, CHROME_UA),
  ORIGIN,
  'no navegador comum a volta continua sendo a origem',
);

/* ---------- UM disparo só com cliques repetidos ---------- */
{
  const guard = new m.GoogleLaunchGuard(60_000);
  let dispatches = 0;
  const dispatch = async () => {
    dispatches += 1;
    return { ok: true };
  };
  const t0 = 1_000_000;
  // Cinco toques (o segundo já depois do resolve, como no APK em que a
  // página não descarrega): um único signInWithOAuth.
  const results = [];
  for (let i = 0; i < 5; i += 1) {
    results.push(await m.runGoogleLaunchOnce(guard, dispatch, t0 + i * 1000));
  }
  assert.equal(dispatches, 1, 'cliques repetidos = um disparo só');
  assert.equal(results[0].ok, true);
  assert.equal(results[1].alreadyStarted, true, 'repetido avisa que já começou');
  // Depois do timeout a pessoa pode tentar de novo (abandonou no Chrome).
  await m.runGoogleLaunchOnce(guard, dispatch, t0 + 60_001);
  assert.equal(dispatches, 2, 'timeout libera nova tentativa');
}
{
  // Erro de disparo (provedor desligado etc.) libera na hora.
  const guard = new m.GoogleLaunchGuard(60_000);
  let dispatches = 0;
  const failing = async () => {
    dispatches += 1;
    return { ok: false, reason: 'error' };
  };
  await m.runGoogleLaunchOnce(guard, failing, 0);
  await m.runGoogleLaunchOnce(guard, failing, 1000);
  assert.equal(dispatches, 2, 'falha não trava o botão por 60s');
}

/* ---------- exchange do ?code= uma vez só ---------- */
function fakeDeps({ exchange, recoveryPending = '' } = {}) {
  const state = {
    exchanges: [],
    setSessions: [],
    replaced: [],
    notices: [],
    recoveryPending,
    clearedRecovery: 0,
  };
  const deps = {
    getClient: () => ({
      exchangeCodeForSession: async (code) => {
        state.exchanges.push(code);
        return exchange
          ? exchange(code)
          : {
              data: {
                session: { user: { email: 'pessoa@exemplo.com' } },
                user: { email: 'pessoa@exemplo.com' },
                redirectType: null,
              },
              error: null,
            };
      },
      setSession: async (tokens) => {
        state.setSessions.push(tokens);
        return {
          data: { session: { user: { email: 'pessoa@exemplo.com' } } },
          error: null,
        };
      },
    }),
    replaceUrl: (url) => state.replaced.push(url),
    notifyError: (msg) => state.notices.push(msg),
    recoveryPendingEmail: () => state.recoveryPending,
    clearRecoveryPending: () => {
      state.clearedRecovery += 1;
      state.recoveryPending = '';
    },
  };
  return { deps, state };
}

{
  // Boot do App + tela de acesso + currentAuthEmail pedem ao mesmo tempo
  // e de novo depois: code de uso único é trocado UMA vez.
  const { deps, state } = fakeDeps();
  const handle = m.createAuthCallbackHandler(deps);
  const href = `${ORIGIN}/?code=codigo-unico-123&sala=ABC123`;
  const [a, b] = await Promise.all([handle(href), handle(href)]);
  const c = await handle(href);
  assert.equal(state.exchanges.length, 1, 'exchange chamado uma vez só');
  assert.deepEqual(state.exchanges, ['codigo-unico-123']);
  assert.equal(a.ok && b.ok && c.ok, true);
  assert.equal(a.isRecovery, false, 'volta do Google não é recuperação');
  assert.equal(state.notices.length, 0);
  // URL limpa sem reload, preservando o resto (?sala=).
  assert.equal(state.replaced.length, 1);
  assert.ok(!state.replaced[0].includes('code='), 'code sai da URL');
  assert.ok(state.replaced[0].includes('sala=ABC123'), 'resto da URL fica');
}

{
  // Sem retorno na URL: nada acontece (abertura normal do app).
  const { deps, state } = fakeDeps();
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/`);
  assert.equal(out.kind, 'none');
  assert.equal(state.exchanges.length, 0);
  assert.equal(state.replaced.length, 0);
}

/* ---------- erro tratado, sem tela preta nem loop ---------- */
{
  // Pessoa cancelou no Google (?error=access_denied): aviso claro,
  // URL limpa, nenhum exchange.
  const { deps, state } = fakeDeps();
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(
    `${ORIGIN}/?error=access_denied&error_code=access_denied&error_description=User+cancelled`,
  );
  assert.equal(out.ok, false);
  assert.equal(state.exchanges.length, 0);
  assert.match(state.notices[0], /cancelado/);
  assert.ok(!state.replaced[0].includes('error='), 'erro sai da URL');
}
{
  // Link de recuperação expirado volta error=access_denied com
  // error_code=otp_expired (a casca do APK repassa os dois): a mensagem
  // é de link expirado, NUNCA "login com o Google cancelado".
  const { deps, state } = fakeDeps();
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(
    `${ORIGIN}/?error=access_denied&error_code=otp_expired`,
  );
  assert.equal(out.ok, false);
  assert.equal(state.exchanges.length, 0);
  assert.match(state.notices[0], /expirou|já foi usado/);
  assert.doesNotMatch(state.notices[0], /Google foi cancelado/);
  assert.ok(!state.replaced[0].includes('error_code='), 'error_code sai da URL');
}

/* ---------- boot em rede lenta: não liberar com exchange voando ---------- */
{
  // Abertura normal: libera (regra dos 7s continua valendo fora da volta).
  assert.equal(
    m.shouldReleaseBootWait({ authReturn: false, authReturnSettled: false, elapsedMs: 7000 }),
    true,
    'sem volta de auth, a espera libera',
  );
  // Volta pendente aos 7s e depois do teto de fetch (15s): NÃO libera
  // para a tela de acesso — tocar em Google aí nasceria um 2º OAuth e a
  // limpeza do verifier antigo poderia apagar o novo.
  for (const elapsedMs of [7000, 15000, 30000]) {
    assert.equal(
      m.shouldReleaseBootWait({ authReturn: true, authReturnSettled: false, elapsedMs }),
      false,
      `volta pendente aos ${elapsedMs}ms não libera login/Google`,
    );
  }
  // Volta assentou (exchange + sessão lidos): libera na hora.
  assert.equal(
    m.shouldReleaseBootWait({ authReturn: true, authReturnSettled: true, elapsedMs: 8000 }),
    true,
    'volta concluída libera',
  );
  // Teto de segurança maior que o teto de fetch: nunca espera sem fim.
  assert.ok(m.AUTH_RETURN_BOOT_WAIT_CAP_MS > 15000, 'teto do boot acima do teto de fetch');
  assert.equal(
    m.shouldReleaseBootWait({
      authReturn: true,
      authReturnSettled: false,
      elapsedMs: m.AUTH_RETURN_BOOT_WAIT_CAP_MS,
    }),
    true,
    'teto libera com aviso, sem tela travada para sempre',
  );
}
{
  // Code sem verifier (começou em outro aparelho/navegador, ou storage
  // limpo): mensagem que manda refazer aqui, URL limpa mesmo em erro.
  const { deps, state } = fakeDeps({
    exchange: () => ({
      data: { session: null },
      error: { name: 'AuthPKCECodeVerifierMissingError', message: 'code verifier missing' },
    }),
  });
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/?code=sem-verifier-1`);
  assert.equal(out.ok, false);
  assert.match(state.notices[0], /outro lugar|neste aparelho/);
  assert.ok(!state.replaced[0].includes('code='));
}
{
  // Code já usado/expirado.
  const { deps, state } = fakeDeps({
    exchange: () => ({
      data: { session: null },
      error: { code: 'flow_state_expired', message: 'flow state expired' },
    }),
  });
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/?code=expirado-1`);
  assert.equal(out.ok, false);
  assert.match(state.notices[0], /expirou|já foi usado/);
}
{
  // Rede caiu no exchange (exceção): aviso genérico, nunca exceção solta.
  const { deps, state } = fakeDeps({
    exchange: () => {
      throw new Error('network down');
    },
  });
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/?code=rede-1`);
  assert.equal(out.ok, false);
  assert.match(state.notices[0], /Não consegui concluir/);
}

/* ---------- recuperação de senha não confundida com Google ---------- */
{
  // Volta de recuperação (redirectType recovery + marca pendente do
  // mesmo e-mail): é recuperação, marca NÃO é apagada (a tela de troca
  // de senha depende dela).
  const { deps, state } = fakeDeps({
    recoveryPending: 'pessoa@exemplo.com',
    exchange: () => ({
      data: {
        session: { user: { email: 'pessoa@exemplo.com' } },
        user: { email: 'pessoa@exemplo.com' },
        redirectType: 'recovery',
      },
      error: null,
    }),
  });
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/?code=recuperacao-1`);
  assert.equal(out.ok, true);
  assert.equal(out.isRecovery, true);
  assert.equal(state.clearedRecovery, 0, 'marca de recuperação fica');
}
{
  // Login Google com marca antiga de recuperação do mesmo e-mail:
  // NÃO vira troca de senha; a marca velha é limpa.
  const { deps, state } = fakeDeps({
    recoveryPending: 'pessoa@exemplo.com',
    exchange: () => ({
      data: {
        session: {
          user: {
            email: 'pessoa@exemplo.com',
            app_metadata: { provider: 'google', providers: ['google'] },
          },
        },
        user: { email: 'pessoa@exemplo.com' },
        redirectType: null,
      },
      error: null,
    }),
  });
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(`${ORIGIN}/?code=google-1`);
  assert.equal(out.ok, true);
  assert.equal(out.isRecovery, false, 'Google não é recuperação');
  assert.equal(state.clearedRecovery, 1, 'marca velha sai no login Google');
}
{
  // Link antigo implicit (#access_token=, emitido antes do PKCE) ainda
  // entra uma vez e o token sai da URL; type=recovery é recuperação.
  const { deps, state } = fakeDeps();
  const handle = m.createAuthCallbackHandler(deps);
  const out = await handle(
    `${ORIGIN}/#access_token=tok-a&refresh_token=tok-r&type=recovery`,
  );
  assert.equal(out.ok, true);
  assert.equal(out.isRecovery, true);
  assert.equal(state.setSessions.length, 1);
  assert.ok(!state.replaced[0].includes('access_token'));
}

/* ---------- fiação no código real ---------- */
const supabase = read('src/lib/supabase.ts');
assert.match(supabase, /flowType: 'pkce'/, 'cliente em PKCE');
assert.match(
  supabase,
  /detectSessionInUrl: false/,
  'exchange explícito, sem detecção automática silenciosa',
);

const auth = read('src/lib/auth.ts');
assert.match(auth, /googleOAuthRedirectTo\(window\.location\.origin\)/);
assert.match(auth, /runGoogleLaunchOnce\(googleLaunchGuard/);
assert.ok(
  !/prompt:\s*'select_account'|select_account/.test(
    auth.replace(/Sem prompt=select_account[^\n]*/, ''),
  ),
  'sem prompt forçado de reescolha de e-mail',
);
assert.match(
  auth,
  /export async function loadGoogleSessionProfile[\s\S]{0,400}await ensureAuthCallbackHandled\(\)/,
  'boot espera o exchange antes de ler a sessão',
);
assert.match(
  auth,
  /redirectTo: emailLinkRedirectTo\(\)/,
  'recuperação pedida no APK volta para o APK',
);

const authScreen = read('src/components/AuthScreen.tsx');
const social = authScreen.slice(
  authScreen.indexOf('const continueWithSocial'),
  authScreen.indexOf('const submitLinkApple'),
);
assert.ok(
  !/const res = await signInWithGoogle\(\);\s*endBusy\(\)/.test(social),
  'sucesso do Google NÃO libera o botão no resolve (causa do seletor duplicado)',
);
assert.match(social, /setGooglePending\(true\)/);
assert.match(social, /GOOGLE_LAUNCH_LOCK_MS/, 'timeout libera com mensagem');
assert.match(authScreen, /Aguardando o Google\.\.\./);

const app = read('src/App.tsx');
assert.match(app, /ensureAuthCallbackHandled\(\)/);
assert.match(
  app,
  /if \(freshLogin\) clearIntentionalLogout\(\)/,
  'logout intencional só cai com volta concluída, não com erro/cancelamento',
);
// Rede lenta: o timer do boot consulta shouldReleaseBootWait (não
// libera com volta pendente) e a espera avisa que a conexão está lenta.
assert.match(app, /shouldReleaseBootWait\(\{/, 'timer do boot respeita volta pendente');
assert.match(app, /authReturnSettled = true/, 'volta assentada marca o fim da espera');
assert.match(app, /A conexão está lenta/, 'espera longa avisa, sem tela muda');
// AuthScreen relê a marca de recuperação DEPOIS do await que espera o
// exchange (currentAuthEmail): marca antiga limpa pelo login Google
// não joga a sessão na tela de troca de senha.
{
  const emailLinkEffect = authScreen.slice(
    authScreen.indexOf('// Volta de link de e-mail'),
    authScreen.indexOf('const continueWithEmail'),
  );
  const awaitAt = emailLinkEffect.indexOf('await currentAuthEmail()');
  const markAt = emailLinkEffect.indexOf("localStorage.getItem('fallou.passwordRecoveryPending')");
  assert.ok(awaitAt >= 0 && markAt > awaitAt, 'marca de recuperação relida após o exchange');
}

console.log('google-apk-pkce-retorno: ok');
