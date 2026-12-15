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

// Versão já aplicada uma vez nunca avisa de novo neste aparelho,
// mesmo se o HTML velho voltar do cache depois do reload.
const shouldNotify = (current, published, applied) =>
  Boolean(published) && published !== current && published !== applied;
assert.equal(shouldNotify('index-AAA.js', 'index-CCC.js', ''), true, 'versão nova avisa');
assert.equal(shouldNotify('index-CCC.js', 'index-CCC.js', ''), false, 'já rodando não avisa');
assert.equal(
  shouldNotify('index-AAA.js', 'index-CCC.js', 'index-CCC.js'),
  false,
  'já aplicada uma vez não avisa de novo (sem loop)',
);
assert.equal(shouldNotify('index-AAA.js', '', ''), false, 'sem saber a publicada, não avisa');

const lib = read('src/lib/appUpdate.ts');
assert.match(lib, /index-\[\\w-\]/, 'assinatura só dos arquivos de entrada');
assert.match(lib, /fallou\.updateAppliedSignature/, 'versão aplicada guardada no aparelho');
assert.match(lib, /localStorage\.setItem\(APPLIED_KEY/, 'guarda a versão aplicada');
assert.match(lib, /shouldNotifyUpdate/, 'regra de avisar uma vez só');
assert.match(lib, /cache: 'no-store'/, 'verificação fura o cache');
assert.match(lib, /fallou-versao=/, 'verificação usa parâmetro único');
assert.match(lib, /autoReloadAllowed/, 'trava anti-loop de recarregamento existe');

const watcher = read('src/components/AppUpdateWatcher.tsx');
assert.match(watcher, /5 \* 60 \* 1000/, 'confere a cada 5 minutos');
assert.match(watcher, /visibilitychange/, 'confere ao voltar para o app');
assert.match(watcher, /fallouBusy/, 'na sala/chamada, espera sair');
assert.match(watcher, /Atualizar agora/, 'botão de atualizar na hora');
assert.match(watcher, /shouldNotifyUpdate\(current, published, appliedSignature\(\)\)/, 'não avisa versão já aplicada');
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

const app = read('src/App.tsx');
assert.match(app, /fallouBusy/, 'App avisa quando está em sala/chamada');

// Novidade nenhuma escondida por UID: presente travado por nível
// aparece para todos com cadeado e explicação de como desbloquear.
const sheet = read('src/components/GiftShopSheet.tsx');
assert.match(sheet, /ele aparece para todo mundo, só o envio é travado/, 'cadeado explicado');
assert.match(sheet, /você está no nível/, 'mostra o nível atual da pessoa');
assert.doesNotMatch(sheet, /uid === '1'/, 'galeria sem trava por UID');

console.log('app-update: OK');
