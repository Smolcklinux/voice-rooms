// Lote 1 — 3 críticos do pente fino da sala (2026-12-14):
// 1) presente de graça no toque rápido; 2) cadeira 8+ zerada pelo
// banco; 3) saco da sorte forjado cunhando ouros.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const room = read('src/components/RoomView.tsx');
const ecoSrc = read('src/lib/economy.ts');
const guard = read('src/lib/wireGuard.ts');
const seats = read('src/lib/voice-sdk/seats.ts');
const sdk = read('src/lib/voice-sdk/index.ts');

/* ---------- 1) presente de graça no toque rápido ---------- */

// Trava central: ref trava antes de qualquer await; estado desabilita UI.
assert.match(room, /giftSendingRef = useRef\(false\)/, 'trava de envio por ref');
assert.match(room, /if \(giftSendingRef\.current\) return false;/, 'toque durante envio é ignorado');
assert.match(room, /return await sendGiftLocked\(giftId, qty, fromBag, recipientIds, comboTap\)/, 'porta única chama o envio travado');
assert.match(room, /\} finally \{\s*giftSendingRef\.current = false;/, 'trava libera no fim (combo sequencial volta a enviar)');
// Combo flutuante e aba Presentes respeitam a trava na tela.
assert.match(room, /<GiftComboCard[\s\S]*?disabled=\{giftSending\}/, 'cartão de combo desabilita enviando');
assert.match(read('src/components/GiftComboCard.tsx'), /disabled=\{disabled\}[\s\S]*?aria-label=\{`Combo x/, 'botão Combo! desabilita enviando');
assert.match(room, /disabled=\{!targetPeer \|\| giftSending\}/, 'aba Presentes desabilita enviando');
// Saldo fresco na checagem e no débito — nunca a prop velha do render.
assert.match(room, /if \(!serverProof && loadWallet\(\)\.crystals < total\)/, 'checagem com saldo fresco no fallback local');
assert.match(room, /const balanceNow = loadWallet\(\)\.crystals;\s*\n\s*if \(!serverProof && balanceNow < total\)/, 'reconferência fresca depois do banco, antes do débito');
assert.match(room, /onCrystalsChange\(serverProof \? serverProof\.crystals : balanceNow - total \+ luckyPaid\)/, 'débito sobre saldo fresco ou prova do servidor');
assert.doesNotMatch(room, /onCrystalsChange\(crystals - total/, 'débito não usa mais a prop velha');
assert.doesNotMatch(room, /if \(crystals < total\)/, 'checagem não usa mais a prop velha');
// Total cobre multi-destinatário e x10/x100 (quantidade limitada a 100).
assert.match(room, /const total = fromBag \? 0 : gift\.price \* count \* recipients\.length;/, 'total = preço x qtd x destinatários');
assert.match(room, /Math\.max\(1, Math\.min\(100, Math\.floor\(qty\) \|\| 1\)\)/, 'quantidade limitada a 100');
// Registro no banco continua ANTES do débito.
const logAt = room.indexOf('db.logGift(');
const debitAt = room.indexOf('onCrystalsChange(serverProof');
assert.ok(logAt > 0 && debitAt > logAt, 'registro no banco antes do débito');
// Combo só sem vídeo e balão global preservados.
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'combo continua proibido em vídeo');
assert.match(room, /announceBigGift\(/, 'balão global preservado');

/* ---------- 2) cadeira 8+ zerada pelo banco ---------- */

// Migração 047 preparada (não aplicada): teto 14, dono no 0, rollback 7.
const mig = read('supabase/migrations/047_cadeiras_ate_15.sql');
const migRollback = read('supabase/migrations/047_cadeiras_ate_15_rollback.sql');
assert.ok(mig.length > 0, 'migração 047 existe');
assert.match(mig, /NÃO aplicada/, '047 marcada como não aplicada');
assert.match(mig, /NEW\.seat < 0 or NEW\.seat > 14/, 'banco aceita cadeira 0..14 (15 no total, dono no 0)');
assert.doesNotMatch(mig, /NEW\.seat > 7/, '047 não mantém o teto antigo');
assert.match(mig, /falou_valid_uid\(NEW\.uid\)/, '047 preserva o resto da trava da 025');
assert.match(migRollback, /NEW\.seat < 0 or NEW\.seat > 7/, 'rollback volta ao teto da 025');
// Cliente: índice máximo único e validações em todas as portas.
assert.match(seats, /export const MAX_SEAT_INDEX = 14;/, 'índice máximo 14');
assert.match(seats, /Math\.min\(MAX_SEAT_INDEX, maxSeat\)/, 'firstFreeSeat até 14 (lote 2: também respeita o nº de cadeiras)');
assert.match(seats, /if \(seat !== null && !isStageSeat\(seat\)\) return;/, 'setMySeat/setSeatRemote validam faixa');
assert.match(sdk, /if \(!isStageSeat\(seat\)\) return;/, 'takeSeat valida faixa');
assert.match(room, /length: cinemaMode \? 5 : seatCount \}/, 'grade desenha o total de cadeiras, sem cadeira fantasma');
// Reparo com teto e backoff, sem loop contra banco que zera.
assert.match(seats, /SEAT_REPAIR_MAX_ATTEMPTS = 6/, 'teto de tentativas de reparo');
assert.match(seats, /SEAT_REPAIR_BACKOFF_MS = \[5_000, 15_000, 45_000, 120_000, 300_000\]/, 'backoff do reparo');
assert.match(seats, /if \(this\.repairAttempts >= SEAT_REPAIR_MAX_ATTEMPTS\) return;/, 'reparo para no teto');
assert.match(seats, /if \(now < this\.repairNextAt\) return;/, 'reparo respeita o backoff');
assert.match(seats, /rowSeat === this\.mySeat\) this\.resetSeatRepair\(\)/, 'confirmação do banco zera o reparo');
// Cadeira trancada e convite preservados.
assert.match(seats, /Cadeira convidada vale mesmo trancada/, 'convite preservado');
assert.match(sdk, /this\.locked\.has\(seat\) && !this\.canBypassStageGate/, 'cadeira trancada preservada (porte 101)');

/* ---------- 3) saco da sorte forjado ---------- */

// wireGuard: teto da interface no saco e no resultado.
assert.match(guard, /const total = boundedInt\(m\.total, 1, 1000\);/, 'saco no wire até 1.000');
assert.match(guard, /const parts = boundedInt\(m\.parts, 1, 10\);/, 'partes do saco até 10');
assert.match(guard, /const amount = boundedInt\(m\.amount, 1, 1000\);/, 'resultado no wire até 1.000');
assert.doesNotMatch(guard, /lucky-(bag|result)[\s\S]{0,400}100_000/, 'sem teto de 100 mil no saco');
assert.match(guard, /Prova de débito do\s*\n?\s*\/\/ remetente no servidor é Fase 2|prova de débito/i, 'limite Fase 2 documentado no wireGuard');
// Tela: só saco vigente, de outra pessoa, que eu peguei, até o total.
assert.match(room, /owner\.id !== msg\.bagId \|\| owner\.fromUid !== senderUid/, 'resultado só do saco vigente e do dono dele');
assert.match(room, /senderUid === profile\.uid \|\| owner\.fromUid === profile\.uid/, 'nunca credita o próprio remetente');
assert.match(room, /luckyBagGrabbedRef\.current\.has\(msg\.bagId\)/, 'resultado sem pegar não credita');
assert.match(room, /msg\.amount > owner\.total/, 'resultado maior que o saco não credita');
assert.match(room, /claimLuckyBagCredit\(profile\.uid, msg\.bagId, msg\.amount\)/, 'dedupe + teto diário no crédito');
assert.match(room, /total > LUCKY_BAG_MAX_TOTAL/, 'quem manda respeita o teto da interface');
assert.match(ecoSrc, /prova de débito \(saco nasce\s*\n?\s*\* no banco|Fase 2/, 'limite Fase 2 documentado na economia');

// Conta do crédito: dedupe por saco, teto diário, valor inválido.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const eco = await import('../src/lib/economy.ts');
const { claimLuckyBagCredit, LUCKY_BAG_MAX_TOTAL, LUCKY_BAG_DAILY_CREDIT_CAP } = eco;
assert.equal(LUCKY_BAG_MAX_TOTAL, 1000, 'teto do saco é o da interface');
assert.equal(LUCKY_BAG_DAILY_CREDIT_CAP, 1000, 'teto diário de crédito do saco');

const uid = '10000007';
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-1', 400), { credited: 400, duplicate: false, capped: false });
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-1', 400), { credited: 0, duplicate: true, capped: false }, 'mesmo saco não credita duas vezes');
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-2', 900), { credited: 600, duplicate: false, capped: true }, 'teto diário corta o excedente');
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-3', 100), { credited: 0, duplicate: false, capped: true }, 'teto cheio não credita');
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-4', 1001), { credited: 0, duplicate: false, capped: false }, 'acima do teto da interface não credita');
assert.deepEqual(claimLuckyBagCredit(uid, 'saco-5', 0), { credited: 0, duplicate: false, capped: false });
assert.deepEqual(claimLuckyBagCredit(uid, '', 100), { credited: 0, duplicate: false, capped: false });
// Outro usuário tem teto próprio; virar o dia renova o teto, não o dedupe.
assert.equal(claimLuckyBagCredit('10000008', 'saco-1', 1000).credited, 1000);
const key = 'fallou.luckyBagCredit.v1';
const all = JSON.parse(store.get(key));
all[uid].date = '2000-01-01';
store.set(key, JSON.stringify(all));
assert.equal(claimLuckyBagCredit(uid, 'saco-1', 400).duplicate, true, 'dedupe continua no dia seguinte');
assert.equal(claimLuckyBagCredit(uid, 'saco-9', 250).credited, 250, 'teto diário renova no dia seguinte');

console.log('room-criticals-lote1: OK');
