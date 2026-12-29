// Cliente 107: presente recebido pela sala LiveKit só toca cena/PK
// com prova do servidor (gift_event_verify). Regressão do gap em que
// o motor LiveKit fazia applyGift/onGift direto após o GiftWireGuard.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const engine = readFileSync('src/lib/voice-sdk/engine-livekit.ts', 'utf8');
const rpc = readFileSync('src/lib/serverRpc.ts', 'utf8');

assert.ok(
  engine.includes("import { verifyGiftEventOnServer } from '../serverRpc';"),
  'engine-livekit importa verifyGiftEventOnServer',
);

const giftCase = engine.slice(engine.indexOf("case 'gift':"));
const verifyAt = giftCase.indexOf('verifyGiftEventOnServer(clean.serverEventId');
assert.ok(verifyAt > -1, "case 'gift' chama verifyGiftEventOnServer com serverEventId");
for (const needle of ['this.applyGift(clean, false)', 'this.applyGift(clean);', 'this.cb.onGift(clean)']) {
  const at = giftCase.indexOf(needle);
  assert.ok(at > verifyAt, `${needle} só depois da verificação da prova`);
}
assert.ok(
  giftCase.includes("if (verdict === 'unproven' || this.destroyed) return;"),
  "'unproven' (e motor destruído) retorna sem tocar cena/PK/feed",
);
for (const field of [
  'fromUid: senderUid',
  'toUid: targetUid',
  'giftId: clean.giftId',
  'amount: clean.price * (clean.qty ?? 1)',
  'roomCode: this.roomCode',
]) {
  assert.ok(giftCase.includes(field), `expectativa da prova inclui ${field}`);
}

// Fail-closed no RPC: com gift_event_verify presente, sem prova = unproven.
assert.ok(rpc.includes("'gift_event_verify'"), 'serverRpc chama gift_event_verify');
assert.ok(
  rpc.includes("if (isRpcKnownPresent('gift_event_verify')) return 'unproven';"),
  'sem serverEventId e RPC presente = unproven',
);

console.log('presente-prova-107-livekit ok');
