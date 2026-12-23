import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const room = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
const domino = readFileSync(new URL('../src/components/RoomDomino.tsx', import.meta.url), 'utf8');
test('Dominó real dentro do GamePopup, minimizar vira bolinha', () => {
  assert.ok(room.includes('<GamePopup') && room.includes('title="Dominó em duplas"'));
  assert.ok(room.includes('dominoMinimized'));
  assert.ok(!room.includes('bottom-24 z-40 flex justify-center'), 'sem folha embaixo da sala');
});
test('bots do Dominó só ofertados após 10s, com recusa', () => {
  assert.ok(domino.includes('nextBotOffer'));
  assert.ok(domino.includes("botOffer.phase === 'offer'"));
  assert.ok(domino.includes('Quer jogar com bots?'));
  assert.ok(domino.includes('Esperar gente'));
  assert.ok(domino.includes('declineBotOffer'));
});
test('avisos de cadeira suprimidos também no Dominó', () => {
  assert.ok(room.includes('|| showDomino || dominoLive'));
});
