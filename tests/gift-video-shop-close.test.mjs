// Regressão 2026-12-15: (1) presente de vídeo tudo preto ao mandar;
// (2) loja de presentes não fechava sozinha ao enviar (só tocando fora).
//
// Causa raiz do (1): vídeos embutidos como data:video/mp4;base64 e a
// CSP de produção (vercel.json) com media-src sem data: — o navegador
// bloqueava o <video> e o overlay ficava preto até o teto fechar. A
// correção converte para URL blob: no loader (blob: a CSP permite),
// sem afrouxar a CSP. Overlay mostra a arte enquanto carrega e erro
// escrito se falhar — nunca preto silencioso.
//
// Causa raiz do (2): a loja só recolhia em vídeo ou 499+ e o combo
// morava dentro dela; presente comum ficava aberto. Agora enviar
// fecha a loja sempre e o combo (só sem vídeo) fica no botão
// flutuante da sala, para qualquer preço.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

// --- (1) CSP x formato do vídeo -------------------------------------
const vercel = JSON.parse(read('vercel.json'));
const csp = vercel.headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
const mediaSrc = /media-src ([^;]+)/.exec(csp)?.[1] ?? '';
assert.ok(mediaSrc.includes('blob:'), 'CSP permite blob: em media-src');
assert.ok(!mediaSrc.includes('data:'), 'CSP continua sem data: em media-src (não afrouxou)');

const loader = read('src/lib/giftVideo.ts');
assert.match(loader, /URL\.createObjectURL\(new Blob\(/, 'loader converte base64 para Blob');
assert.match(loader, /src\.startsWith\('data:'\) \? dataUriToBlobUrl\(src\) : src/, 'data: nunca vai direto para o <video>');
assert.match(loader, /cache\.delete\(giftId\)/, 'falha sai do cache para poder tentar de novo');
for (const id of ['castle', 'diamond', 'kiss', 'beer']) {
  assert.ok(loader.includes(`${id}:`), `loader tem ${id}`);
}
// Os 4 vídeos embutidos são MP4 de verdade (ftyp + moov), não arquivo
// corrompido: o preto era bloqueio de CSP, não asset quebrado.
for (const mod of ['casteloVideo', 'aliancasVideo', 'buqueVideo', 'petDjVideo']) {
  const src = read(`src/assets/${mod}.ts`);
  const b64 = /base64,([A-Za-z0-9+/=]+)'/.exec(src)?.[1] ?? '';
  const bytes = Buffer.from(b64, 'base64');
  assert.equal(bytes.subarray(4, 8).toString(), 'ftyp', `${mod} é MP4 (ftyp)`);
  assert.ok(bytes.includes(Buffer.from('moov')), `${mod} tem moov`);
  assert.ok(bytes.length > 500_000, `${mod} tem o vídeo inteiro`);
}

// Overlay: arte/pôster enquanto carrega, erro visível, teto só depois
// de começar a tocar (vídeo completo), som original mantido.
const overlay = read('src/components/GiftOverlay.tsx');
const giftPart = overlay.slice(0, overlay.indexOf('export interface EntryFx'));
assert.match(giftPart, /poster=\{GIFT_ART\[gift\.event\.giftId\]\}/, 'pôster com a arte enquanto carrega');
assert.match(giftPart, /<img[\s\S]*?GIFT_ART\[gift\.event\.giftId\]/, 'arte atrás do vídeo, sem tela preta');
assert.match(giftPart, /\.catch\(\(\) => \{\s*if \(alive\) setVideoError\(true\);/, 'falha do loader vira erro, não preto silencioso');
assert.match(giftPart, /onError=\{\(\) => setVideoError\(true\)\}/, 'erro de decodificação vira erro visível');
assert.match(giftPart, /Não consegui carregar o vídeo de/, 'erro escrito na tela');
assert.match(giftPart, /role="alert"/, 'erro anunciado');
assert.match(giftPart, /VIDEO_START_TIMEOUT_MS/, 'vídeo que nunca começa vira erro visível');
assert.match(giftPart, /v\.duration - v\.currentTime/, 'teto conta da duração real depois de começar');
assert.match(giftPart, /onEnded=\{plan\.fullscreenVideo \? onClose : undefined\}/, 'vídeo do topo fecha no fim completo; mini-cena fecha pela duração');
assert.match(giftPart, /v\.muted = false;/, 'som original do vídeo');
assert.doesNotMatch(giftPart, /épico|raro|lendário/i, 'sem raridade');
assert.doesNotMatch(giftPart, /badge.*Vídeo|'Vídeo'/, 'sem selo Vídeo');

// Prévia da loja também não pode ficar preta.
const sheet = read('src/components/GiftShopSheet.tsx');
assert.match(sheet, /poster=\{GIFT_ART\[gift\.id\]\}/, 'prévia com pôster');
assert.match(sheet, /onError=\{\(\) => setPreviewVideo\(''\)\}/, 'prévia que falha volta para a arte');

// Sala aquece o vídeo na chegada do evento (durante o voo).
const room = read('src/components/RoomView.tsx');
assert.match(room, /if \(def\?\.video\) void loadGiftVideo\(event\.giftId\)/, 'vídeo aquecido na chegada');

// --- (2) Loja fecha ao enviar + combo flutuante ---------------------
assert.match(sheet, /onSend\(gift\.id, qty, false, false\)[\s\S]*?if \(ok\) \{[\s\S]*?onClose\(\);/, 'enviou com sucesso, a loja fecha sozinha');
assert.doesNotMatch(sheet, /gift\.video \|\| gift\.price/, 'fechamento não depende mais de vídeo/preço');
assert.doesNotMatch(sheet, /COMBO_WINDOW_MS|gift-combo-btn/, 'combo não mora mais dentro da loja');
assert.match(room, /if \(!comboTap && !gift\.video\) \{\s*setFloatCombo\(/, 'combo flutuante para todo presente sem vídeo');
assert.doesNotMatch(room, /!gift\.video && gift\.price \* count >= 499/, 'combo flutuante sem trava de 499');
assert.match(room, /else if \(!comboTap && gift\.video\) \{\s*setFloatCombo\(null\);/, 'vídeo enviado limpa combo anterior (nada por cima)');
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'combo continua proibido em vídeo');
const comboCard = read('src/components/GiftComboCard.tsx');
assert.match(room, /<GiftComboCard/, 'cartão de combo na sala (Refinado A)');
assert.match(comboCard, /aria-label=\{`Combo x\$\{count\} — tocar para mandar mais`\}/, 'botão Combo! do cartão');
assert.match(comboCard, /\{seconds\}s/, 'segundos do prazo no cartão de combo');

console.log('gift-video-shop-close: OK');
