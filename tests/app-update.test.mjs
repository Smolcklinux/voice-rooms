// Atualização para todos (Gabriel, 2026-12-14): nenhuma versão nova
// pode ficar presa só no aparelho de quem fecha e reabre o app.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

// Assinatura estável: só arquivos de entrada index-*.js/css.
// Regressão do loop (2026-12-15): a página rodando ganha links dos
// pedaços preguiçosos (Festa, Eu...) que o index.html publicado não
// tem — contando todos os /assets, as assinaturas nunca batiam e o
// banner voltava depois de cada recarregamento.
const signature = (text) =>
  [...new Set([...text.matchAll(/\/assets\/(index-[\w-]+\.(?:js|css))/g)].map((m) => m[1]))]
    .sort()
    .join('|');
const htmlPublished =
  '<script src="/assets/index-AAA.js"></script><link href="/assets/index-BBB.css">' +
  '<link rel="modulepreload" href="/assets/vendor-XXX.js">';
const domRunning =
  htmlPublished +
  '<link rel="modulepreload" href="/assets/Festa-YYY.js">' +
  '<link rel="stylesheet" href="/assets/Festa-ZZZ.css">' +
  '<link rel="modulepreload" href="/assets/EuTab-WWW.js">';
assert.equal(
  signature(domRunning),
  signature(htmlPublished),
  'pedaços preguiçosos na página não mudam a assinatura (sem loop)',
);
const htmlNew = '<script src="/assets/index-CCC.js"></script><link href="/assets/index-BBB.css">';
assert.notEqual(signature(htmlPublished), signature(htmlNew), 'deploy novo muda a assinatura');
const htmlReordered = '<link href="/assets/index-BBB.css"><script src="/assets/index-AAA.js"></script>';
assert.equal(signature(htmlPublished), signature(htmlReordered), 'ordem não muda a assinatura');

// Auditoria 2026-12-17: "applied" gravado ANTES do reload
// silenciava a versão para sempre quando o reload servia HTML
// velho (applied == publicada != rodando). Agora applied só nasce
// no boot confirmado e nunca silencia: publicada diferente da
// rodando sempre avisa; quem segura o loop é o teto de tentativas.
const shouldNotify = (current, published) => Boolean(published) && published !== current;
assert.equal(shouldNotify('index-AAA.js', 'index-CCC.js'), true, 'versão nova avisa');
assert.equal(shouldNotify('index-CCC.js', 'index-CCC.js'), false, 'já rodando não avisa');
assert.equal(
  shouldNotify('index-AAA.js', 'index-CCC.js'),
  true,
  'aparelho envenenado (applied==publicada, rodando velha) volta a avisar',
);
assert.equal(shouldNotify('index-AAA.js', ''), false, 'sem saber a publicada, não avisa');

// Teto anti-loop do automático: 3 tentativas por versão em 30min;
// estourou, para de recarregar sozinho (banner manual fica);
// janela vencida ou versão nova rearma — nunca silencia para sempre.
const ATTEMPT_MAX = 3;
const ATTEMPT_WINDOW = 30 * 60 * 1000;
const autoAllowed = (attempt, signature, now) => {
  if (!attempt || attempt.signature !== signature) return true;
  const elapsed = now - attempt.lastAt;
  if (elapsed < 0 || elapsed >= ATTEMPT_WINDOW) return true;
  return attempt.count < ATTEMPT_MAX;
};
const t0 = 1_000_000;
assert.equal(autoAllowed(null, 'index-CCC.js', t0), true, 'sem tentativa, automático livre');
assert.equal(
  autoAllowed({ signature: 'index-CCC.js', count: 2, lastAt: t0 }, 'index-CCC.js', t0 + 1000),
  true,
  'abaixo do teto, automático livre',
);
assert.equal(
  autoAllowed({ signature: 'index-CCC.js', count: 3, lastAt: t0 }, 'index-CCC.js', t0 + 1000),
  false,
  'teto estourado na janela: sem reload automático (sem loop)',
);
assert.equal(
  autoAllowed(
    { signature: 'index-CCC.js', count: 3, lastAt: t0 },
    'index-CCC.js',
    t0 + ATTEMPT_WINDOW,
  ),
  true,
  'janela vencida rearma o automático (não silencia para sempre)',
);
assert.equal(
  autoAllowed({ signature: 'index-CCC.js', count: 3, lastAt: t0 }, 'index-DDD.js', t0 + 1000),
  true,
  'versão nova não herda o teto da anterior',
);

const lib = read('src/lib/appUpdate.ts');
assert.match(lib, /index-\[\\w-\]/, 'assinatura só dos arquivos de entrada');
assert.match(lib, /fallou\.updateAppliedSignature/, 'versão aplicada guardada no aparelho');
assert.match(lib, /localStorage\.setItem\(APPLIED_KEY/, 'guarda a versão aplicada');
assert.match(lib, /shouldNotifyUpdate/, 'regra de avisar versão diferente da rodando');
assert.match(lib, /cache: 'no-store'/, 'verificação fura o cache');
assert.match(lib, /fallou-versao=/, 'verificação usa parâmetro único');
assert.match(lib, /autoReloadAllowed/, 'trava anti-loop de recarregamento existe');
// Applied só após confirmar boot na assinatura publicada; tentativa
// é registro separado e applied divergente é limpo.
assert.match(
  lib,
  /export function confirmBootSignature\(current: string, published: string\)/,
  'confirmação de boot existe',
);
assert.match(
  lib,
  /current !== published\) return false;[\s\S]*markAppliedSignature\(published\)/,
  'applied só gravado com rodando == publicada',
);
assert.match(lib, /export function clearDivergentAppliedSignature/, 'limpa applied divergente');
assert.match(lib, /applied === current\) return false/, 'applied igual ao rodando fica');
assert.match(lib, /fallou\.updateAttempt/, 'tentativa guardada separada do applied');
assert.match(lib, /export function recordUpdateAttempt/, 'registra tentativa antes do reload');
assert.match(lib, /UPDATE_ATTEMPT_MAX = 3/, 'teto de tentativas automáticas');
assert.match(lib, /UPDATE_ATTEMPT_WINDOW_MS = 30 \* 60 \* 1000/, 'janela do teto anti-loop');
assert.doesNotMatch(lib, /markAutoReload/, 'sem marcar applied ao tentar atualizar');

const watcher = read('src/components/AppUpdateWatcher.tsx');
assert.match(watcher, /5 \* 60 \* 1000/, 'confere a cada 5 minutos');
assert.match(watcher, /setTimeout\(\(\) => void check\(\), 3_000\)/, 'primeira checagem ~3s após abrir');
assert.doesNotMatch(watcher, /15_000/, 'sem espera de 15s na primeira checagem');
assert.match(watcher, /visibilitychange/, 'confere ao voltar para o app');
assert.match(watcher, /addEventListener\('pageshow'/, 'confere ao restaurar do bfcache');
assert.match(watcher, /event\.persisted/, 'pageshow só quando restaurado (persisted)');
assert.match(watcher, /fallouBusy/, 'na sala/chamada, espera sair');
assert.match(watcher, /Atualizar agora/, 'botão de atualizar na hora');
assert.match(watcher, /confirmBootSignature\(current, published\)/, 'applied só no boot confirmado');
assert.match(watcher, /clearDivergentAppliedSignature\(current\)/, 'limpa applied divergente na checagem');
assert.match(watcher, /shouldNotifyUpdate\(current, published\)/, 'avisa publicada diferente da rodando');
assert.match(watcher, /recordUpdateAttempt\(signature\)/, 'tentativa registrada antes de navegar');
assert.doesNotMatch(watcher, /markApplied|markAutoReload/, 'vigia nunca marca applied antes do reload');
assert.match(watcher, /applyUpdate\(newSignature, true\)/, 'toque manual ignora o teto anti-loop');
assert.doesNotMatch(watcher, /if \(signatureRef\.current\) return;/, 'verificação não trava com banner antigo');
assert.match(watcher, /applyingRef/, 'atualizar é uma vez só, sem clique duplo');
assert.match(watcher, /location\.replace\(/, 'atualiza furando o cache do HTML');
assert.doesNotMatch(watcher, /location\.reload\(\)/, 'reload simples voltava o HTML velho e o banner');

const main = read('src/main.tsx');
assert.match(main, /AppUpdateWatcher/, 'vigia montado para todo mundo, até no login');
assert.match(main, /serviceWorker[\s\S]*register\('\/sw\.js'\)/, 'SW registrado para todos');
assert.match(main, /reg\.update\(\)/, 'SW procura versão nova sozinho');

const sw = read('public/sw.js');
assert.match(sw, /skipWaiting\(\)/, 'SW novo assume sem esperar fechar abas');
assert.match(sw, /clients\.claim\(\)/, 'SW novo controla as abas abertas');
assert.doesNotMatch(sw, /addEventListener\('fetch'/, 'SW não guarda cache de página');

const vercel = JSON.parse(read('vercel.json'));
const headerFor = (source) =>
  vercel.headers.find((h) => h.source === source)?.headers?.[0]?.value ?? '';
assert.match(headerFor('/index.html'), /no-cache/, 'index.html sem cache');
assert.match(headerFor('/sw.js'), /no-cache/, 'sw.js sem cache');
const spa = vercel.headers.find((h) => h.source.includes('?!assets/'));
assert.ok(spa, 'raiz/rotas do app têm regra de cache própria');
assert.match(spa.headers[0].value, /no-cache/, 'raiz/rotas sem cache (HTML velho não prende ninguém)');
assert.match(headerFor('/assets/(.*)'), /immutable/, 'assets com hash seguem imutáveis');

// Rewrite da SPA não pode engolir arquivo estático inexistente:
// asset faltando devolvia index.html com cache imutável (auditoria
// 2026-12-17). api/, assets/ e extensões estáticas ficam fora do
// rewrite para dar 404 real; rota do app continua caindo no index.
const rewrite = vercel.rewrites.find((r) => r.destination === '/index.html');
assert.ok(rewrite, 'rewrite da SPA existe');
const rewriteRe = new RegExp(`^${rewrite.source}$`);
for (const route of ['/', '/pn', '/sala/abc123', '/perfil/joao.silva', '/apiary', '/assetsfoo']) {
  assert.equal(rewriteRe.test(route), true, `rota do app cai no index: ${route}`);
}
for (const missing of [
  '/api',
  '/api/livekit-token',
  '/assets',
  '/assets/index-XXXX.js',
  '/assets/index-XXXX.css',
  '/sw.js',
  '/manifest.webmanifest',
  '/favicon-pet.webp',
  '/frames/constelacao-astuto-pintada.webp',
  '/fallou2026/presente-castelo.mp4',
  '/icons/icon-512.png',
  '/animated-emoji/1f389.json',
  '/robots.txt',
]) {
  assert.equal(rewriteRe.test(missing), false, `estático/api fora do rewrite (404 real): ${missing}`);
}

const app = read('src/App.tsx');
assert.match(app, /fallouBusy/, 'App avisa quando está em sala/chamada');

// Novidade nenhuma escondida por UID: presente travado por nível
// aparece para todos com cadeado e explicação de como desbloquear.
const sheet = read('src/components/GiftShopSheet.tsx');
assert.match(sheet, /ele aparece para todo mundo, só o envio é travado/, 'cadeado explicado');
assert.match(sheet, /você está no nível/, 'mostra o nível atual da pessoa');
assert.doesNotMatch(sheet, /uid === '1'/, 'galeria sem trava por UID');

console.log('app-update: OK');
