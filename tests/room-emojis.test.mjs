import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const room = read('../src/components/RoomView.tsx');
const sheet = read('../src/components/RoomEmojiSheet.tsx');
const emojis = read('../src/components/RoomEmojis.tsx');
const animated = read('../src/components/AnimatedEmoji.tsx');
const css = read('../src/index.css');
const guard = read('../src/lib/roomEmojiGuard.ts');
const wire = read('../src/lib/wireGuard.ts');
const sdk = read('../src/lib/voice-sdk/index.ts');
const livekit = read('../src/lib/voice-sdk/engine-livekit.ts'); // PeerJS aposentado: reação vai pelo LiveKit

// 12 GIFs oficiais dos pets, com direção beijo/abraço.
const officialBlock = emojis.slice(emojis.indexOf('PET_GIF_EMOJIS'), emojis.indexOf('PET_GIF_VARIANT_EMOJIS'));
const petIds = [...officialBlock.matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => m[1]);
assert.equal(petIds.length, 12, petIds.join(','));
for (const id of ['beijinho-esquerda', 'beijinho-direita', 'abraco-esquerda', 'abraco-direita', 'dancando']) {
  assert.ok(petIds.includes(id), id);
  assert.match(wire, new RegExp(`pet:${id}`));
}
// 12 variantes (8 da variante B + 4 enxertadas da A) do Fallou: arte oficial reaproveitada + movimento + ID novo no fio.
const variantBlock = emojis.slice(emojis.indexOf('PET_GIF_VARIANT_EMOJIS'));
const variants = [...variantBlock.matchAll(/\{ id: '([a-z-]+)', label: '[^']+', emoji: '[^']+', file: '([a-z_]+)', motion: '([a-z]+)' \}/g)];
assert.equal(variants.length, 12, variants.map((v) => v[1]).join(','));
for (const [, id, file, motion] of variants) {
  assert.match(wire, new RegExp(`pet:${id}`), id);
  assert.ok(petIds.some((pid) => emojis.includes(`file: '${file}'`)), file);
  assert.match(css, new RegExp(`\\.fallou-emoji-${motion} \\{`), motion);
}
assert.match(emojis, /ALL_PET_GIF_EMOJIS/);
assert.match(css, /prefers-reduced-motion[\s\S]*fallou-emoji-giro/);
// Arquivos GIF + pôster presentes e leves.
for (const m of emojis.matchAll(/file: '([a-z_]+)'/g)) {
  for (const ext of ['.svg', '-poster.svg']) {
    const path = new URL(`../public/pet-emojis/${m[1]}${ext}`, import.meta.url);
    assert.ok(existsSync(path), `${m[1]}${ext}`);
    assert.ok(statSync(path).size < 220_000, `${m[1]}${ext} pesado`);
    assert.match(readFileSync(path, 'utf8'), /data:image\/(gif|webp);base64,/);
  }
}

// Noto ampliado: 70 no total (união A+B), categorizados, arquivo + allowlist + fallback.
const noto = [...animated.matchAll(/\{ id: '([0-9a-f]+)', label: '[^']+', emoji: '([^']+)', category: '([a-z]+)' \}/g)];
assert.equal(noto.length, 70, noto.map((n) => n[1]).join(','));
const byCategory = {};
for (const [, id, emoji, category] of noto) {
  byCategory[category] = (byCategory[category] ?? 0) + 1;
  assert.ok(emoji.length > 0, `fallback ${id}`);
  const path = new URL(`../public/animated-emoji/${id}.json`, import.meta.url);
  assert.ok(existsSync(path), id);
  const lottie = JSON.parse(readFileSync(path, 'utf8'));
  assert.ok(Array.isArray(lottie.layers) && lottie.layers.length > 0, `lottie ${id}`);
  assert.match(wire, new RegExp(`'${id}'`), `wire ${id}`);
}
assert.deepEqual(byCategory, { danca: 9, festa: 12, risos: 14, amor: 12, reacoes: 23 });
assert.match(sheet, /Animated Noto Emoji © Google, licenciado CC BY 4\.0/);
assert.ok(existsSync(new URL('../public/animated-emoji/ATRIBUICAO.txt', import.meta.url)));

// Quadrado categorizado: altura limitada, categorias arrastam p/ lado,
// grade rola p/ baixo, fundo fecha — nada sai da tela como antes.
assert.match(sheet, /h-\[min\(78dvh,600px\)\]/);
assert.match(sheet, /overflow-x-auto[^"]*\[touch-action:pan-x\]/);
assert.match(sheet, /overflow-y-auto[^"]*\[touch-action:pan-y\]/);
assert.match(sheet, /e\.target === e\.currentTarget/);
for (const label of ['Pets', 'Dança', 'Festa', 'Risos', 'Amor', 'Reações']) {
  assert.ok(sheet.includes(`label: '${label}'`), label);
}
assert.match(sheet, /grid-cols-4/);
assert.match(sheet, /grid-cols-5/);
const sheetReactions = sheet.slice(sheet.indexOf('SHEET_REACTION_EMOJIS'), sheet.indexOf('];', sheet.indexOf('SHEET_REACTION_EMOJIS')));
assert.equal([...sheetReactions.matchAll(/'[^']+'/g)].length, 29, 'reações que voam');
// Sem botão desabilitado na grade: clicar sempre fecha (cooldown = toast).
assert.doesNotMatch(sheet, /disabled=/);

// Clicar fecha sempre (1ª linha), botão alterna/reabre, voltar fecha.
assert.match(room, /const closeEmojiSheetForPick = \(\): boolean => \{\s*setShowEmojiSheet\(false\);/);
for (const handler of ['sendSheetReaction', 'sendAnimatedReaction', 'sendPetGifReaction', 'sendPetReaction']) {
  assert.match(room, new RegExp(`const ${handler}[\\s\\S]{0,120}closeEmojiSheetForPick\\(\\)`), handler);
}
// Final 96/100: um botão Emoji unificado (palco e plateia) + Dominó.
assert.equal([...room.matchAll(/setShowEmojiSheet\(\(v\) => !v\)/g)].length, 2, 'botão Emoji unificado + Dominó alternam');
assert.equal([...room.matchAll(/aria-expanded=\{showEmojiSheet\}/g)].length, 1);
assert.doesNotMatch(room, /setShowEmojiSheet\(true\)/);
assert.match(room, /useBackClose\(showEmojiSheet/);
assert.match(room, /<RoomEmojiSheet[\s\S]*open=\{showEmojiSheet\}/);

// Sobre a cadeira ~1,8s, some; realtime pelo canal do motor.
assert.match(guard, /SEAT_EMOJI_MS = 1800/);
assert.match(room, /seatEmojis\[p\.meta\.peerId\]/);
assert.match(room, /sendReaction\(def\.emoji, `pet:\$\{def\.id\}`\)/);
assert.match(sdk, /sendReaction\(emoji: string, animId\?: string\)/);
assert.match(livekit, /sendReaction\(emoji: string, animId\?: string\)/);
// Cooldown envio 1,2s + anti-spam recepção 0,9s por remetente.
assert.match(guard, /EMOJI_SEND_COOLDOWN_MS = 1200/);
assert.match(guard, /EMOJI_RECEIVE_MIN_INTERVAL_MS = 900/);
assert.match(room, /acceptReceivedEmoji\(emojiSeenRef\.current, event\.fromPeerId/);
// Grade: pôster parado, GIF só hover/foco; reduced-motion respeitado.
assert.match(emojis, /showGif \? '\.svg' : '-poster\.svg'/);
assert.match(emojis, /prefers-reduced-motion/);

console.log('room-emojis.test.mjs OK');
