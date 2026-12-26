// Frente presentes (2026-12-26): escada cena x preço, fila sem
// descartar pago, prévia fiel, pré-download, DM real, mochila
// fail-closed, reduced-motion e ponte 107 anti-forja (não aplicada).
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const {
  giftScenePlan,
  giftSceneDurationMs,
  giftSceneQueued,
  enqueueGiftScene,
  queuedSceneCount,
  GIFT_SCENE_QUEUE_MAX,
} = await import('../src/lib/giftScene.ts');

// --- escada: vídeo barato sem tela cheia/som longo; topo com vídeo cheio
const buque = giftScenePlan({ price: 40, video: true });
assert.equal(buque.tier, 'voo');
assert.equal(buque.fullscreen, false, 'Buquê 40 não toma tela cheia');
assert.equal(buque.fullscreenVideo, false);
assert.equal(buque.miniVideo, true, 'vídeo barato é mini-cena muda');
assert.equal(buque.announce, false, 'vídeo barato não anuncia no balão');
assert.equal(buque.comboAllowed, false, 'sem combo em vídeo');

const dj = giftScenePlan({ price: 60, video: true });
assert.equal(dj.fullscreen, false, 'Pet DJ 60 não toma tela cheia');

const aliancas = giftScenePlan({ price: 999, video: true });
assert.equal(aliancas.tier, 'topo');
assert.equal(aliancas.fullscreenVideo, true, 'Alianças 999: vídeo tela cheia');
assert.equal(aliancas.announce, true);

const planeta = giftScenePlan({ price: 4999 });
assert.equal(planeta.tier, 'topo');
assert.equal(planeta.fullscreen, true);
assert.ok(
  planeta.durationMs > giftScenePlan({ price: 499 }).durationMs,
  'duração cresce com o preço',
);
assert.ok(giftSceneDurationMs(99) < giftSceneDurationMs(499));
assert.ok(giftSceneDurationMs(499) < giftSceneDurationMs(4999));
assert.ok(giftSceneDurationMs(4999) < 15000, 'sem cena de 15-75s');

assert.equal(giftScenePlan({ price: 149 }).tier, 'palco');
assert.equal(giftScenePlan({ price: 499 }).tier, 'grande');
assert.equal(giftScenePlan({ price: 10, qty: 100 }).total, 1000, 'quantidade conta na faixa');
assert.equal(giftScenePlan({ price: 10, qty: 100 }).tier, 'topo');
assert.equal(giftSceneQueued(giftScenePlan({ price: 10 })), false, 'voo não enfileira');
assert.equal(giftSceneQueued(buque), true, 'mini-cena enfileira');
assert.equal(giftScenePlan({ price: 10 }).comboAllowed, true, 'combo sem vídeo');

// --- fila: fusão, prioridade e nada pago descartado em silêncio
const ev = (giftId, price, from = 'A', to = 'p2', qty = 1) => ({
  giftId, price, qty, total: price * qty, fromName: from, fromPeerId: from, toPeerId: to,
});
const entry = (event, key) => ({
  event, combo: 1, key, mergedScenes: 1, mergedTotal: event.total,
});
let q = [];
q = enqueueGiftScene(q, entry(ev('rose', 10), 1));
q = enqueueGiftScene(q, entry(ev('rose', 10), 2));
assert.equal(q.length, 1, 'mesma cena funde');
assert.equal(q[0].mergedScenes, 2, 'contador de fusão honesto');
assert.equal(q[0].mergedTotal, 20);
assert.equal(q[0].event.qty, 2, 'quantidade soma na fusão');

q = enqueueGiftScene(q, entry(ev('fallou-planet', 4999, 'B'), 3));
assert.equal(q[0].event.giftId, 'fallou-planet', 'topo passa na frente do menor que espera');
assert.equal(queuedSceneCount(q), 3, 'nenhuma cena paga some');

// Enxurrada acima do teto: funde as menores, contagem preservada
let big = [];
for (let i = 0; i < GIFT_SCENE_QUEUE_MAX + 10; i += 1) {
  big = enqueueGiftScene(big, entry(ev(`g${i}`, 100 + i, `u${i}`), i));
}
assert.ok(big.length <= GIFT_SCENE_QUEUE_MAX, 'teto de entradas distintas');
assert.equal(queuedSceneCount(big), GIFT_SCENE_QUEUE_MAX + 10, 'excedente funde, não cai');

// --- cliente: overlay, loja, DM, mochila, pré-download, reduced-motion
const overlay = read('src/components/GiftOverlay.tsx');
assert.match(overlay, /giftScenePlan\(/, 'overlay decide pela escada');
assert.match(overlay, /plan\.fullscreenVideo/, 'som original só no topo');
assert.match(overlay, /muted=\{!plan\.fullscreenVideo\}/, 'mini-cena muda');
assert.match(overlay, /prefers-reduced-motion: reduce/, 'reduced-motion no vídeo');
assert.match(overlay, /Tocar cena/, 'reduced-motion: vídeo só com toque');
assert.match(overlay, /mergedScenes/, 'contador de fusão na cena');
assert.match(overlay, /cenas esperando/, 'contador honesto da fila');
assert.doesNotMatch(overlay, /épico|raro|lendário/i, 'sem raridade');
assert.doesNotMatch(overlay, />\s*Vídeo\s*</, 'sem selo Vídeo');

const room = read('src/components/RoomView.tsx');
assert.match(room, /enqueueGiftScene\(/, 'fila com fusão/prioridade na sala');
assert.doesNotMatch(room, /slice\(-9\)/, 'fila não descarta o mais antigo em silêncio');
assert.match(room, /if \(fromBag\) \{[\s\S]*?fail-closed|mochila ainda não existe no servidor/, 'mochila bloqueada na porta única');
assert.match(room, /queuedCount=\{bigGiftQueued\}/, 'contador da fila chega à cena');

const sheet = read('src/components/GiftShopSheet.tsx');
assert.doesNotMatch(sheet, /id: 'mochila'/, 'aba Mochila saiu da loja');
assert.match(sheet, /preloadGiftVideos\(\)/, 'pré-download ao abrir o painel');
assert.match(sheet, /<GiftAnimation giftId=\{gift\.id\} preview \/>/, 'prévia fiel: cena animada em miniatura');
assert.match(sheet, /previewPlan\?\.fullscreenVideo/, 'prévia na forma da faixa');
assert.match(sheet, /mini-cena na sala, sem tomar a tela/, 'descrição honesta do vídeo barato');

const video = read('src/lib/giftVideo.ts');
assert.match(video, /export function preloadGiftVideos/, 'pré-download exportado');
assert.match(video, /requestIdleCallback/, 'aquecimento fora do toque');

const msg = read('src/components/Mensagem.tsx');
assert.match(msg, /data-testid="dm-gift-join-room"/, 'DM: botão real para a sala');
assert.match(msg, /onJoinRoom\(dmGiftRoom\.room/, 'DM entra na sala para presentear');
assert.doesNotMatch(msg, /DmGiftSceneCard/, 'DM sem prévia fantasma');
assert.match(msg, /!r\.isPrivate/, 'sala privada não vaza pela DM');

const announce = read('src/lib/giftAnnounce.ts');
assert.doesNotMatch(announce, /if \(def\.video\) return true/, 'balão só 499+');
const balloon = read('src/components/GiftAnnounceBalloon.tsx');
assert.match(balloon, /overflow/, 'balão com contador honesto de excedente');

// Preços não mudaram (exclusivos seguem proposta não confirmada)
const gifts = read('src/lib/gifts.ts');
for (const [id, price] of [['kiss', 40], ['beer', 60], ['diamond', 999], ['castle', 1999], ['fallou-planet', 4999]]) {
  assert.match(gifts, new RegExp(`id: '${id}'[^}]*price: ${price}`), `preço de ${id} intacto`);
}

// --- ponte 107: preparada, não aplicada (105=expulsar, 106=Dominó)
const sql = read('supabase/migrations/107_ponte_presente_prova.sql');
assert.match(sql, /create or replace function public\.gift_event_verify\(p_event_id uuid\)/, 'verify na ponte');
assert.match(sql, /gift_key/, 'linha amarrada à chave do débito');
assert.match(sql, /l\.idempotency_key = g\.gift_key/, 'prova exige débito correspondente');
assert.match(sql, /event_ids jsonb/, 'prova por destinatário');
assert.match(sql, /revoke insert, update, delete on public\.gifts_log/, 'escrita direta fechada');
assert.match(sql, /107 aborta/, 'pré-condição aborta fora do schema real');
const rollback = read('supabase/migrations/107_ponte_presente_prova_rollback.sql');
assert.match(rollback, /drop function if exists public\.gift_event_verify/, 'rollback apaga a prova');
assert.match(rollback, /drop column if exists gift_key/, 'rollback apaga a coluna');
const finger = read('supabase/migrations/107_fingerprint_somente_leitura.sql');
assert.match(finger, /SOMENTE LEITURA/, 'fingerprint somente-leitura');
assert.doesNotMatch(finger, /^\s*(insert|update|delete|alter|drop|create)\b/im, 'fingerprint não escreve');

console.log('presentes-2612: ok');
