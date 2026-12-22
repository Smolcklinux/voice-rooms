import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const room = read('../src/components/RoomView.tsx');
const emojis = read('../src/components/RoomEmojis.tsx');
const animated = read('../src/components/AnimatedEmoji.tsx');
const guard = read('../src/lib/roomEmojiGuard.ts');
const wire = read('../src/lib/wireGuard.ts');
const sdk = read('../src/lib/voice-sdk/index.ts');
const peerjs = read('../src/lib/voice-sdk/engine-peerjs.ts');

// 12 GIFs dos pets, com direção beijo/abraço.
const petIds = [...emojis.matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => m[1]);
assert.equal(petIds.length, 12, petIds.join(','));
for (const id of ['beijinho-esquerda', 'beijinho-direita', 'abraco-esquerda', 'abraco-direita', 'dancando']) {
  assert.ok(petIds.includes(id), id);
  assert.match(wire, new RegExp(`pet:${id}`));
}
// Arquivos GIF + pôster presentes e leves.
for (const m of emojis.matchAll(/file: '([a-z_]+)'/g)) {
  // GIF/pôster embutidos em .svg texto (snapshot-push não aceita binário).
  for (const ext of ['.svg', '-poster.svg']) {
    const path = new URL(`../public/pet-emojis/${m[1]}${ext}`, import.meta.url);
    assert.ok(existsSync(path), `${m[1]}${ext}`);
    assert.ok(statSync(path).size < 220_000, `${m[1]}${ext} pesado`);
    assert.match(readFileSync(path, 'utf8'), /data:image\/(gif|webp);base64,/);
  }
}
// Emojis normais: 18 Noto (10 + 8), arquivo de cada um, crédito CC BY.
const notoIds = [...animated.matchAll(/\{ id: '([0-9a-f]+)', label:/g)].map((m) => m[1]);
assert.equal(notoIds.length, 18, notoIds.join(','));
for (const id of notoIds) {
  assert.ok(existsSync(new URL(`../public/animated-emoji/${id}.json`, import.meta.url)), id);
  assert.match(wire, new RegExp(`'${id}'`));
}
assert.match(room, /Animated Noto Emoji © Google, licenciado CC BY 4\.0/);

// Sobre a cadeira ~1,8s, some; plateia voa; realtime pelo canal do motor.
assert.match(guard, /SEAT_EMOJI_MS = 1800/);
assert.match(room, /seatEmojis\[p\.meta\.peerId\]/);
assert.match(room, /sender\?\.meta\.onStage/);
assert.match(room, /sendReaction\(def\.emoji, `pet:\$\{def\.id\}`\)/);
// animId atravessa SDK e PeerJS (antes caía e virava texto).
assert.match(sdk, /sendReaction\(emoji: string, animId\?: string\)/);
assert.match(peerjs, /sendReaction\(emoji: string, animId\?: string\)/);
// Cooldown envio 1,2s + anti-spam recepção 0,9s por remetente.
assert.match(guard, /EMOJI_SEND_COOLDOWN_MS = 1200/);
assert.match(guard, /EMOJI_RECEIVE_MIN_INTERVAL_MS = 900/);
assert.match(room, /acceptReceivedEmoji\(emojiSeenRef\.current, event\.fromPeerId/);
assert.match(room, /disabled=\{emojiCooldown\}/);
// Grade: pôster parado, GIF só hover/foco; reduced-motion respeitado.
assert.match(emojis, /showGif \? '\.svg' : '-poster\.svg'/);
assert.match(emojis, /prefers-reduced-motion/);

console.log('room-emojis.test.mjs OK');
