// Loja de presentes Refinado A (2026-12-17, local): prévia grande fiel
// antes da grade, arte sem quadrado sobre pedestal/luz, destinatários
// nas cadeiras, cartão de combo com barra+segundos+preço por toque e
// acentos violeta/ciano sem laranja/dourado. Regras mantidas: Popular
// primeiro, saldo/recarregar/quantidade/total, fecha ao enviar, combo
// só sem vídeo, vídeo em tela cheia limpa, sem selo Vídeo/raridade/
// emoji, presente voa.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const sheet = read('src/components/GiftShopSheet.tsx');
const combo = read('src/components/GiftComboCard.tsx');
const fly = read('src/components/GiftFly.tsx');
const css = read('src/components/gift-refinado.css');
const room = read('src/components/RoomView.tsx');

// Popular primeiro (primeira aba) e ordem das abas mantida.
assert.match(sheet, /const TABS[\s\S]*?\{ id: 'popular', label: 'Popular'/, 'Popular é a primeira aba');
assert.match(sheet, /sortByPopularity\(inTab/, 'Popular ordena por mais mandados');

// Prévia grande fiel ANTES da grade, com nome, descrição e preço.
const previewAt = sheet.indexOf('gift-preview-card');
const gridAt = sheet.indexOf('grid-cols-3');
assert.ok(previewAt > 0 && gridAt > previewAt, 'prévia grande vem antes da grade');
assert.doesNotMatch(sheet, /h-\[68px\]|Mini Prévia \(Silenciosa\)/, 'mini prévia de 68px saiu');
assert.match(sheet, /previewDesc/, 'descrição fiel na prévia');
assert.match(sheet, /Voa de você até \$\{destLabel\} com luz e impacto na cadeira/, 'descrição do voo');
assert.match(sheet, /abre em tela cheia na sala, com o som original completo/, 'descrição fiel do vídeo do topo (999+)');
assert.match(sheet, /abre numa mini-cena na sala/, 'descrição fiel do vídeo barato (mini-cena)');
assert.match(sheet, /gift\.price\.toLocaleString\('pt-BR'\)[\s\S]*?cristais/, 'preço na prévia');
assert.match(sheet, /poster=\{GIFT_ART\[gift\.id\]\}/, 'prévia de vídeo com pôster (nunca preta)');
assert.match(sheet, /h-\[116px\] w-\[116px\]/, 'palco grande da prévia');

// Arte sem quadrado sobre pedestal/luz (loja, combo e voo).
assert.match(css, /\.gift-art-dissolve[\s\S]*?mask-image: radial-gradient/, 'máscara dissolve o quadrado');
assert.match(css, /\.gift-pedestal::after/, 'pedestal elíptico');
assert.match(sheet, /gift-pedestal h-\[84px\]/, 'pedestal na grade');
assert.match(combo, /gift-pedestal/, 'pedestal no cartão de combo');
assert.match(fly, /gift-art-dissolve/, 'presente voando sem quadrado');
// Arte da grade continua sem recorte quadrado; object-cover só no
// vídeo da prévia fiel em miniatura (forma da faixa, 2026-12-26).
assert.match(sheet, /h-\[80px\] w-\[80px\] object-contain/, 'arte da grade sem recorte');

// Destinatários nas cadeiras.
assert.match(sheet, /Para quem\?/, 'rótulo Para quem?');
assert.match(sheet, /recebendo/, 'quem recebe marcado na cadeira');
assert.match(sheet, /ring-voicecyan/, 'cadeira selecionada com anel ciano');
assert.match(sheet, /size=\{42\}/, 'foto grande da cadeira');

// Acentos violeta/ciano, sem laranja/dourado na loja/combo/voo.
for (const [name, src] of [['loja', sheet], ['combo', combo], ['voo', fly], ['css', css]]) {
  assert.doesNotMatch(src, /solargold|amber-|orange-|#f59e0b|245,158,11|251,191,36/, `${name} sem dourado/laranja`);
}
assert.match(sheet, /from-brand to-voicecyan/, 'gradiente violeta→ciano na loja');
assert.match(combo, /bg-voicecyan/, 'barra do combo ciano');
assert.match(combo, /bg-brand/, 'botão Combo! violeta');

// Cartão de combo: barra + segundos + preço por toque + contador.
assert.match(combo, /role="progressbar"/, 'barra de tempo do combo');
assert.match(combo, /\{seconds\}s/, 'segundos restantes');
assert.match(combo, /por toque/, 'preço por toque');
assert.match(combo, /×\{count\}/, 'contador do combo');
assert.match(combo, /Combo!/, 'botão Combo!');
assert.match(room, /pricePerTap=\{[\s\S]*?floatCombo\.qty[\s\S]*?recipientUids\.length/, 'preço por toque = preço × qtd × pessoas');
assert.match(room, /nowMs=\{comboNow\}/, 'barra lê do relógio real do prazo');

// Regras mantidas.
// Mochila fantasma removida (2026-12-26): envio sempre pago (fromBag=false).
assert.match(sheet, /onSend\(gift\.id, qty, false, false\)[\s\S]*?if \(ok\) \{[\s\S]*?onClose\(\);/, 'fecha ao enviar');
assert.doesNotMatch(sheet, /fromBag \? 1/, 'sem envio de bolsa na loja');
assert.match(room, /if \(!comboTap && !gift\.video\) \{\s*setFloatCombo\(/, 'combo só sem vídeo');
assert.match(room, /else if \(!comboTap && gift\.video\) \{\s*setFloatCombo\(null\);/, 'vídeo limpa combo (tela cheia limpa)');
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'combo proibido em vídeo');
assert.match(sheet, /Recarregar/, 'recarregar mantido');
assert.match(sheet, /QUANTITIES = \[1, 10, 100\]/, 'quantidades mantidas');
assert.match(sheet, /Total antes de enviar:/, 'total antes de enviar mantido');
assert.match(sheet, /crystals\.toLocaleString\('pt-BR'\)/, 'saldo mantido');
assert.doesNotMatch(sheet + combo, /épico|raro|lendário/i, 'sem raridade');
assert.doesNotMatch(sheet, /badge.*Vídeo|'Vídeo'|"Vídeo"/, 'sem selo Vídeo');
assert.doesNotMatch(sheet + combo, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'sem emoji na loja/combo');

console.log('loja-presentes-refinado-a: OK');
