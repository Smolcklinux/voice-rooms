import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const eco = readFileSync(new URL('../src/lib/economy.ts', import.meta.url), 'utf8');
const wallet = readFileSync(new URL('../src/components/WalletPanel.tsx', import.meta.url), 'utf8');
const tasks = readFileSync(new URL('../src/components/TasksPanel.tsx', import.meta.url), 'utf8');
const social = readFileSync(new URL('../src/lib/social.ts', import.meta.url), 'utf8');

// Papéis e troca desfavorável com teto; ouro nunca vira cristal.
assert.match(eco, /DAILY_GOLD_EARN_CAP = 300/);
assert.match(eco, /EXCHANGE_CRYSTALS = 100/);
assert.match(eco, /EXCHANGE_GOLD = 70/);
assert.match(eco, /EXCHANGE_DAILY_CRYSTAL_CAP = 500/);
assert.doesNotMatch(eco + wallet, /goldToCrystal|exchangeGold/);
assert.match(eco, /Ouro nunca vira cristal/);
// Extrato ligado a gasto/ganho e visível na carteira.
assert.match(social, /recordLedger\('crystal', -n/);
assert.match(social, /recordLedger\('gold', -n/);
assert.match(wallet, /Extrato/);
assert.match(wallet, /Como ganhar mais/);
assert.match(wallet, /wallet-checkin/);
assert.match(wallet, /wallet-exchange/);
// Tarefas pagam ouro com teto anti-farm.
assert.match(tasks, /cappedGoldReward\(goldWanted\)/);
assert.match(tasks, /TASK_GOLD\[t\.id\]/);
assert.match(eco, /friends: 20/);
// Simulação não fabrica cristal jogando.
assert.match(eco, /crystalEarnFree: 0/);
console.log('economy.test.mjs OK');

// Revisão 2026-12-14 (tarde): dia vira à meia-noite local, baú sem farm,
// celebração Lucky mesmo com retorno pendente pelo teto.
const room = readFileSync(new URL('../src/components/RoomView.tsx', import.meta.url), 'utf8');
assert.match(eco, /export function localDateKey/);
assert.doesNotMatch(eco, /toISOString\(\)\.slice\(0, 10\)/);
assert.doesNotMatch(social, /function todayKey\(\)[^}]*toISOString/);
assert.match(eco, /treasureClaimedToday/);
assert.match(room, /cappedGoldReward\(50\)/);
assert.match(room, /markTreasureClaimed\(profile\.uid, room\.code\)/);
assert.doesNotMatch(room, /Baú já aberto nesta sessão/);
assert.match(room, /luckyMilestone > 0 && \(luckyPaid > 0 \|\| luckyPending > 0\)/);
console.log('economy revisao OK');
