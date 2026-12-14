// Atualização para todos (Gabriel, 2026-12-14): nenhuma versão nova
// pode ficar presa só no aparelho de quem fecha e reabre o app.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

// Assinatura de versão: mesmos arquivos = mesma assinatura, em
// qualquer ordem; arquivo novo = assinatura diferente.
const signature = (text) =>
  [...new Set([...text.matchAll(/\/assets\/([\w.-]+\.(?:js|css))/g)].map((m) => m[1]))]
    .sort()
    .join('|');
const htmlA = '<script src="/assets/index-AAA.js"></script><link href="/assets/index-BBB.css">';
const htmlB = '<link href="/assets/index-BBB.css"><script src="/assets/index-AAA.js"></script>';
const htmlNew = '<script src="/assets/index-CCC.js"></script><link href="/assets/index-BBB.css">';
assert.equal(signature(htmlA), signature(htmlB), 'ordem não muda a assinatura');
assert.notEqual(signature(htmlA), signature(htmlNew), 'deploy novo muda a assinatura');

const lib = read('src/lib/appUpdate.ts');
assert.match(lib, /cache: 'no-store'/, 'verificação fura o cache');
assert.match(lib, /fallou-versao=/, 'verificação usa parâmetro único');
assert.match(lib, /autoReloadAllowed/, 'trava anti-loop de recarregamento existe');

const watcher = read('src/components/AppUpdateWatcher.tsx');
assert.match(watcher, /5 \* 60 \* 1000/, 'confere a cada 5 minutos');
assert.match(watcher, /visibilitychange/, 'confere ao voltar para o app');
assert.match(watcher, /fallouBusy/, 'na sala/chamada, espera sair');
assert.match(watcher, /Atualizar agora/, 'botão de atualizar na hora');
assert.match(watcher, /location\.reload\(\)/, 'aplica a versão nova recarregando');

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
