// Presentes Lucky de retorno FIXO garantido (Gabriel, 2026-12-14):
// gasto conhecido = retorno conhecido, sem nenhuma aleatoriedade.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// localStorage mínimo para o estado de progresso/teto.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const eco = await import('../src/lib/economy.ts');
const { calculateLuckyReturn, luckyEntitlement, registerLuckyGift, claimPendingLuckyReturn, luckyProgress } = eco;

// Tabela final: 20% a cada 10; acumulado 24% em 50, 27% em 100, 30% em 200.
assert.equal(calculateLuckyReturn(10, 0, 10).due, 20, 'Trevo 10x: gastou 100, voltam 20');
assert.equal(calculateLuckyReturn(10, 0, 50).due, 120, 'Trevo 50x: gastou 500, voltam 120 (24%)');
assert.equal(calculateLuckyReturn(50, 0, 100).due, 1350, 'Estrela 100x: gastou 5.000, voltam 1.350 (27%)');
assert.equal(calculateLuckyReturn(250, 0, 200).due, 15000, 'Baú 200x: gastou 50.000, voltam 15.000 (30%)');
assert.equal(calculateLuckyReturn(10, 0, 200).progressAfter, 0, 'fecha 200 e o ciclo recomeça');
// Determinístico: repetir a conta dá sempre o mesmo retorno.
for (let i = 0; i < 20; i++) assert.equal(calculateLuckyReturn(50, 37, 63).due, calculateLuckyReturn(50, 37, 63).due);
// Cruzando marco no meio: 190 -> 210 unidades do Baú.
const cross = calculateLuckyReturn(250, 190, 20);
assert.deepEqual(cross.milestonesReached, [200, 10]);
assert.equal(cross.due, 4250);
assert.equal(luckyEntitlement(10, 9), 0, 'antes do marco, nada cai');

// Teto diário de 3.000: paga até o teto, excedente fica pendente.
const uid = '10000001';
const big = registerLuckyGift(uid, 'lucky-chest', 250, 200);
assert.equal(big.due, 15000);
assert.equal(big.paid, 3000, 'teto diário paga 3.000 hoje');
assert.equal(big.pending, 12000, 'excedente guardado, não perdido');
assert.equal(claimPendingLuckyReturn(uid), 0, 'mesmo dia, teto já cheio');
// Vira o dia (mexe na data guardada): pendente paga dentro do novo teto.
const key = 'fallou.luckyReturn.v1';
const all = JSON.parse(store.get(key));
all[uid].date = '2000-01-01';
store.set(key, JSON.stringify(all));
assert.equal(claimPendingLuckyReturn(uid), 3000, 'dia seguinte paga mais 3.000 do pendente');
assert.equal(luckyProgress(uid, 'lucky-chest', 250).pending, 9000);

// Surpresa (Gabriel): progresso NÃO expõe quanto falta nem próximo retorno.
const uid2 = '10000002';
registerLuckyGift(uid2, 'lucky-clover', 10, 7);
const prog = luckyProgress(uid2, 'lucky-clover', 10);
assert.equal(prog.unitsLeft, undefined, 'sem contagem do que falta');
assert.equal(prog.nextReturn, undefined, 'sem próximo retorno exposto');

// Catálogo/aba/migração: 3 Lucky sem vídeo, com combo, na aba Sorte.
const gifts = readFileSync(new URL('../src/lib/gifts.ts', import.meta.url), 'utf8');
for (const [id, price] of [['lucky-clover', 10], ['lucky-star', 50], ['lucky-chest', 250]]) {
  assert.match(gifts, new RegExp(`id: '${id}'.*price: ${price}.*lucky: true`), `${id} no catálogo`);
}
assert.doesNotMatch(gifts.match(/lucky-clover.*/)?.[0] ?? '', /video/, 'Lucky sem vídeo (tem combo)');
const sheet = readFileSync(new URL('../src/components/GiftShopSheet.tsx', import.meta.url), 'utf8');
assert.match(sheet, /match: \(g\) => g\.lucky === true/, 'aba Sorte só com os Lucky');
assert.doesNotMatch(sheet, /faltam|unitsLeft|nextReturn/, 'nenhum progresso/contagem visível (surpresa)');
assert.match(sheet, /retorno cai de surpresa/, 'galeria promete a surpresa, sem contagem');
const room = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
assert.match(room, /registerLuckyGift\(profile\.uid, gift\.id, gift\.price, count \* recipients\.length\)/, 'retorno no envio pago');
assert.match(room, /Retorno fixo Lucky/, 'retorno entra no extrato');
assert.match(room, /kind: 'lucky-return'/, 'celebração avisa a sala inteira');
assert.match(room, /ganhou retorno de/, 'aviso celebrando na sala');
assert.match(room, /playLuckyReturnSound/, 'som de vitória na surpresa');
assert.match(room, /LuckyReturnBurst/, 'explosão com contador subindo e pet comemorando');
console.log('lucky-return.test.mjs OK');
