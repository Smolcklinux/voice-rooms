// Efeitos de entrada em vídeo do Gemini (Gabriel, 2026-12-15):
// Meteoro do Pet e Tapete Real do Pet na loja de Entradas, com prazo
// 1/3/7/31 dias, prévia silenciosa e vídeo completo na sala com o som
// original. Sem selo escrito "Vídeo", sem épico/raro/lendário.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const catalog = read('src/lib/accessories.ts');
for (const [id, name, price] of [
  ['entry-meteoro-pet', 'Meteoro do Pet', 120],
  ['entry-tapete-real-pet', 'Tapete Real do Pet', 110],
  ['entry-portal-galactico-pet', 'Portal Galáctico do Pet', 130],
]) {
  const line = catalog.split('\n').find((l) => l.includes(`id: '${id}'`)) ?? '';
  assert.ok(line.includes(`name: '${name}'`), `${id} no catálogo com nome certo`);
  assert.ok(line.includes(`unlock: { type: 'shop', price: ${price} }`), `${id} preço ${price} cristais`);
  assert.ok(!/épico|raro|lendário/i.test(line), `${id} sem raridade`);
  assert.ok(!/badge: 'Vídeo'/.test(line), `${id} sem selo Vídeo`);
}
assert.match(catalog, /TIMED_CATEGORIES.*'entry'/, 'entrada continua com prazo 1/3/7/31');

const loader = read('src/lib/entryVideo.ts');
assert.match(loader, /import\('\.\.\/assets\/entradaMeteoroPetVideo'\)/, 'vídeo meteoro preguiçoso');
assert.match(loader, /import\('\.\.\/assets\/entradaTapeteRealVideo'\)/, 'vídeo tapete preguiçoso');
assert.match(loader, /import\('\.\.\/assets\/entradaPortalGalacticoVideo'\)/, 'vídeo portal preguiçoso');
for (const mod of ['src/assets/entradaMeteoroPetVideo.ts', 'src/assets/entradaTapeteRealVideo.ts', 'src/assets/entradaPortalGalacticoVideo.ts']) {
  const head = read(mod).slice(0, 400);
  assert.match(head, /data:video\/mp4;base64,/, `${mod} embutido em base64`);
}

const entry = read('src/components/EntryEffect.tsx');
assert.match(entry, /'entry-meteoro-pet': \{[^}]*video: true/s, 'meta meteoro em vídeo');
assert.match(entry, /'entry-tapete-real-pet': \{[^}]*video: true/s, 'meta tapete em vídeo');
assert.match(entry, /'entry-portal-galactico-pet': \{[^}]*video: true/s, 'meta portal em vídeo');
assert.match(entry, /muted\s*\n\s*loop/, 'prévia da loja silenciosa em loop');
assert.match(entry, /poster=\{ENTRY_EFFECT_META\[effectId\]\?\.poster\}/, 'prévia sem tela preta enquanto o vídeo carrega');

const overlay = read('src/components/GiftOverlay.tsx');
assert.match(overlay, /isEntryVideoEffect\(entry\.effectId\)/, 'overlay reconhece entrada em vídeo');
assert.match(overlay, /onEnded=\{onClose\}/, 'vídeo de entrada fecha ao terminar');
assert.match(overlay, /loadRoomFx\(\)\.entrySound/, 'som original respeita a chave de som');
assert.match(overlay, /prefers-reduced-motion/, 'movimento reduzido só faixa');
assert.match(overlay, /poster=\{ENTRY_EFFECT_META\[entry\.effectId\]\?\.poster\}/, 'pôster enquanto o vídeo carrega, sem tela preta');
assert.match(overlay, /\[entry\.key, videoSrc, videoError\]/, 'teto de fechamento recomeça quando o vídeo chega (e no erro)');

const room = read('src/components/RoomView.tsx');
assert.match(room, /entryQueueRef\.current\.length < 3/, 'fila de entradas mantida');
assert.match(room, /isEntryEffect\(p\.meta\.entryEffect\)/, 'entrada toca para todos na sala');

console.log('entry-video.test.mjs OK');
