// Correção sala de voz 30/12 — três bloqueios do fiscal:
// 1) presente: recusa de presença renova presença e repete 1x com a
//    MESMA chave idempotente (nunca débito duplo, nunca trava geral).
// 2) criar sala: sessão null/anônima não barra no preflight; só UID
//    de outra conta (mismatch comprovado) barra.
// 3) cadeira: poll funde troca/descida alheia no observador sem
//    derrubar ninguém quando a leitura vem vazia (RLS).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 1) Presença do presente.
const { isGiftPresenceRefusal, classifyWalletError } =
  await import('../src/lib/walletDecision.ts');
for (const msg of [
  'Você não está nesta sala.',
  'Entre na sala antes de enviar presente.',
  'Destinatário precisa estar na sala agora.',
]) {
  assert.equal(isGiftPresenceRefusal(msg), true, msg);
  assert.equal(classifyWalletError(msg), 'definitive', msg);
}
for (const msg of ['Saldo insuficiente.', 'Presente exclusivo.', 'Failed to fetch']) {
  assert.equal(isGiftPresenceRefusal(msg), false, msg);
}
const walletServer = read('src/lib/walletServer.ts');
const giftFn = walletServer.slice(
  walletServer.indexOf('export async function sendGiftOnServer'),
  walletServer.indexOf('/* ---------------- extrato do servidor'),
);
assert.match(giftFn, /const key = pendingKey\(uid, effectiveFingerprint\);/, 'chave nasce uma vez');
assert.equal((giftFn.match(/p_key: key/g) ?? []).length, 1, 'retry reusa a mesma chave (um só p_key no loop)');
assert.match(giftFn, /!presenceRetried[\s\S]*isGiftPresenceRefusal\(error\.message/, 'retry só em recusa de presença');
assert.match(giftFn, /presenceRetried = true;\s*await args\.refreshPresence\(\)/, 'renova presença antes de repetir');
assert.match(giftFn, /continue;/, 'repete o envio após renovar');
const roomView = read('src/components/RoomView.tsx');
assert.match(roomView, /refreshPresence: room\.dbId[\s\S]*db\.joinRoom\(room\.dbId[\s\S]*db\.heartbeatRoom\(room\.dbId/, 'sala renova join+heartbeat no retry');

// 2) Criar sala com sessão null.
const { classifyRoomCreateSession, roomCreateBlocked } =
  await import('../src/lib/roomCreateDecision.ts');
assert.equal(classifyRoomCreateSession('100001', null, false), 'unknown', 'sessão null não barra');
assert.equal(classifyRoomCreateSession('100001', undefined, false), 'unknown');
assert.equal(classifyRoomCreateSession('100001', null, true), 'unknown', 'erro de rede não barra');
assert.equal(classifyRoomCreateSession('100001', 100001, false), 'linked');
assert.equal(classifyRoomCreateSession('100001', 100002, false), 'mismatch', 'outra conta barra');
assert.equal(roomCreateBlocked('unknown'), false);
assert.equal(roomCreateBlocked('linked'), false);
assert.equal(roomCreateBlocked('mismatch'), true);
const db = read('src/lib/db.ts');
const createRoom = db.slice(
  db.indexOf('export async function createRoom'),
  db.indexOf('/** Exclui a sala do dono'),
);
assert.match(createRoom, /roomCreateBlocked\(await checkRoomCreateSession\(profile\.uid\)\)/, 'preflight novo');
assert.doesNotMatch(createRoom, /checkDmCloudSession/, 'preflight antigo (null=false) fora da criação');
assert.match(createRoom, /link_my_auth_id/, 'mismatch tenta vínculo antes de barrar');
assert.match(createRoom, /error\?\.code === '42501'/, 'recusa da RLS vira texto honesto');

// 3) Poll de cadeira do observador.
const { planSeatPollMerge } =
  await import('../src/lib/voice-sdk/seatPollDecision.ts');
const known = new Map([['1', 0], ['100001', 3], ['100002', 5], ['100003', null]]);
// Troca alheia 3 -> 4 aparece; quem não mudou não gera update.
assert.deepEqual(
  planSeatPollMerge('1', known, [
    { uid: 1, seat: 0 }, { uid: 100001, seat: 4 },
    { uid: 100002, seat: 5 }, { uid: 100003, seat: null },
  ]),
  [{ uid: '100001', seat: 4 }],
  'troca de cadeira alheia funde sem refresh',
);
// Descida (seat null) e saída (linha apagada, com outro presente).
assert.deepEqual(
  planSeatPollMerge('1', known, [{ uid: 100001, seat: null }, { uid: 100003, seat: null }]),
  [{ uid: '100001', seat: null }, { uid: '100002', seat: null }],
  'descida e linha apagada descem (carência vale no SeatStore)',
);
// Poll vazio ou só minha linha (RLS): ninguém cai.
assert.deepEqual(planSeatPollMerge('1', known, []), [], 'poll vazio não derruba');
assert.deepEqual(planSeatPollMerge('1', known, [{ uid: 1, seat: 0 }]), [], 'só minha linha não derruba');
// Cadeira fora de 0..14 vira plateia, nunca palco inventado.
assert.deepEqual(
  planSeatPollMerge('1', new Map(), [{ uid: 100009, seat: 99 }]),
  [{ uid: '100009', seat: null }],
);
const seats = read('src/lib/voice-sdk/seats.ts');
assert.match(seats, /planSeatPollMerge\(/, 'poll usa a decisão pura');
assert.match(seats, /seatPollInFlight \|\| document\.hidden/, 'sem poll sobreposto nem com tela oculta');
assert.match(seats, /clearInterval\(this\.seatPollTimer\)/, 'poll limpo no stop');

console.log('bloqueios-sala-voz-3012: OK');
