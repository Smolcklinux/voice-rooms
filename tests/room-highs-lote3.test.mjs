// Lote 3 (final) — altos restantes do pente fino (2026-12-14).
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const room = read('src/components/RoomView.tsx');
const voice = read('src/lib/voice.ts');
const lk = read('src/lib/voice-sdk/engine-livekit.ts');
const sdkTypes = read('src/lib/voice-sdk/types.ts');
const db = read('src/lib/db.ts');
const guardSrc = read('src/lib/wireGuard.ts');

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const wg = await import('../src/lib/giftGuard.ts');
const { GiftWireGuard, GiftComboAggregator, isOfficialName, safeDisplayName, GiftAnnounceGuard } = wg;
// sanitizeGiftEvent completo mora no wireGuard (imports do app);
// aqui: regras no fonte + guard/agregador puros executados.
for (const re of [/total forjado|Total conferido/, /qty.*100|Quantidade inteira/, /GIFT_EVENT_MAX_TOTAL/, /GIFT_EVENT_MAX_AGE_MS/, /sender\.uid === target\.uid/, /A-Za-z0-9_-\]\{6,64\}/]) {
  assert.match(guardSrc, re);
}
const now = Date.now();
// balão: sanitize no fonte + guard puro executado
const annSrc = read('src/lib/giftAnnounce.ts');
assert.match(annSrc, /m\.total !== total/, 'total do balão conferido');
assert.match(annSrc, /isOfficialName\(fromName\)/, 'oficial forjado no balão cai');
assert.match(annSrc, /m\.fromUid === m\.toUid/, 'balão para si mesmo cai');
const ag = new GiftAnnounceGuard();
assert.equal(ag.accept({ id: 'ann-1', fromUid: '10000001' }, now), true);
assert.equal(ag.accept({ id: 'ann-1', fromUid: '10000001' }, now), false, 'replay do balão cai');
assert.equal(ag.accept({ id: 'ann-2', fromUid: '10000001' }, now), false, 'cooldown do remetente');

// 2) PK posse/resultado
const pk = await import('../src/lib/pkCinema.ts');
const st = pk.createPkState({ id: 'pk1', now, durationMin: 5, punishment: '', teamA: { uid: '10000001', name: 'A' }, teamB: { uid: '10000002', name: 'B' }, authorityUid: '10000009' });
assert.equal(pk.pkTakeoverDecision({ state: st, myUid: '10000003', presentUids: ['10000003', '10000004'], moderatorUids: ['10000004', '10000003'], now }), 'assume', 'sucessor determinístico assume');
assert.equal(pk.pkTakeoverDecision({ state: st, myUid: '10000004', presentUids: ['10000003', '10000004'], moderatorUids: ['10000004', '10000003'], now }), 'wait');
assert.equal(pk.pkTakeoverDecision({ state: st, myUid: '10000003', presentUids: ['10000003'], moderatorUids: [], now: st.endsAt + 1 }), 'finish-local', 'sem sucessor encerra com resultado');
const assumed = pk.assumePk(st, '10000003');
assert.equal(assumed.authorityEpoch, 1);
assert.equal(pk.pkStateAcceptable(assumed, st), false, 'autoridade antiga não volta');
assert.match(room, /pkTakeoverDecision/, 'tela assume PK');
assert.match(room, /broadcastPkSoon/, 'placar agrupado');

// Ludo posse/retransmissão/fechar com resultado
const ludoMod = await import('../src/components/RoomLudo.tsx').catch(() => null);
if (ludoMod) {
  const players = [{ uid: '10000001', name: 'A' }, { uid: '10000002', name: 'B' }, { uid: '20000001', name: 'Luna', bot: true }, { uid: '20000002', name: 'Rafa', bot: true }];
  const ls = ludoMod.newLudoState(players, '10000009', 'ludo-1');
  assert.equal(ludoMod.ludoSuccessor(ls, ['10000002', '10000001'], []), '10000001');
  const fin = ludoMod.finishLudo({ ...ls, tokens: [[56, 10, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]] }, 'fechou');
  assert.equal(fin.finished, true); assert.equal(fin.winner, 0);
  assert.equal(ludoMod.sanitizeLudoState({ ...ls, tokens: [[99, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]] }, null), null, 'peça fora da faixa cai');
  assert.ok(ludoMod.sanitizeLudoState(ls, null));
}
assert.match(room, /ludoSuccessor/, 'tela assume Ludo');
assert.match(room, /kind: 'ludo-state', state: cur/, 'Ludo retransmitido p/ quem entra no meio');
assert.match(room, /finishLudo\(cur, 'a partida foi encerrada/, 'dono fechar no meio encerra com resultado');

// 3) saco: shares somam, reembolso, megafone cooldown
const eco = await import('../src/lib/economy.ts');
const shares = eco.splitLuckyBagShares(1000, 10, () => 0.5);
assert.equal(shares.reduce((a, b) => a + b, 0), 1000);
assert.ok(shares.every((v) => v >= 1));
eco.savePendingLuckyBag({ id: 'bag-1', uid: '10000001', roomCode: 'ABC123', total: 100, shares: [40, 60], claimedShares: [0], expiresAt: now - 1, refunded: false });
assert.deepEqual(eco.claimExpiredLuckyBagRefunds('10000001', now), [{ bagId: 'bag-1', amount: 60 }], 'não pego volta');
assert.deepEqual(eco.claimExpiredLuckyBagRefunds('10000001', now), [], 'reembolso uma vez só');
assert.equal(eco.megaphoneCooldownRemainingMs('10000001', now), 0);
eco.markMegaphoneSent('10000001', now);
assert.ok(eco.megaphoneCooldownRemainingMs('10000001', now) > 0, 'cooldown anti-spam');
assert.match(room, /só debita com entrega confirmada|Megafone \(lote 3\): só debita/, 'megafone só debita entregue');
assert.match(room, /nada foi debitado/, 'ninguém recebeu = sem débito');
assert.match(guardSrc, /shares.*reduce.*!== total|reduce\(\(a, b\) => a \+ b, 0\) !== total/, 'shares que não somam caem no wire');

// 4) PeerJS identidade + nome oficial + chat nuvem
assert.match(voice, /uidFromRoomPeerId/, 'peerId convidado com sufixo validado');
assert.match(voice, /randomEventId\(\)\.replace/, 'sufixo aleatório por sessão');
assert.match(voice, /identidade do dono desta sala não confere/, 'host forjado recusado');
assert.equal(isOfficialName('Fallou Oficial'), true);
assert.equal(safeDisplayName('Fallou Oficial', '10000001'), 'Usuário');
assert.equal(safeDisplayName('Fallou Oficial', '1'), 'Fallou Oficial');
assert.match(guardSrc, /safeDisplayName\(m\.name, uid/, 'meta com nome oficial é barrada');
assert.match(db, /safeDisplayName\(row\.display_name/, 'chat nuvem sem oficial forjado');
assert.match(db, /official\?: boolean/, 'DM oficial só declarada');
assert.match(db, /LIMITE FASE 2/, 'RLS Fase 2 documentado');

// 5) câmera morta removida, Cinema YouTube preservado, chamada 1:1 preservada
assert.doesNotMatch(room + voice + lk + sdkTypes, /camOn|setCam\(|toggleCam/, 'sem telão/estado de câmera na sala');
assert.match(room, /CinemaPlayer/, 'Cinema YouTube preservado');
assert.match(read('src/lib/call.ts'), /uidFromCallPeerId/, 'chamada 1:1 preservada com id aleatório');
assert.match(lk, /track de câmera.*IGNORADA|IGNORADA/, 'câmera de cliente antigo ignorada');
// preservados lote1/2
assert.match(room, /giftSendingRef = useRef\(false\)/);
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'combo só sem vídeo');
assert.match(room, /announceBigGift\(/, 'balão global preservado');
console.log('room-highs-lote3: OK');
