// Lote 2 — dinheiro/recompensas: testes de comportamento (executam a
// lógica, não só leem texto) + travas estáticas dos fluxos de tela.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// localStorage mínimo para economy.ts (check-in/ciclo/extrato).
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
storage.set('fallou.auth.session.v1', '10000010');

const {
  mergeServerOwned,
  validateGoldClaimProof,
  exchangeFitsGoldCap,
  parseExchangeProof,
} = await import('../src/lib/walletDecision.ts');
const {
  checkGiftRecipients,
  giftSendFingerprint,
  giftSendFailureNotice,
  normalizeGiftSendOutcome,
} = await import('../src/lib/giftGuard.ts');
const { decideWelcomeBirthOpen, welcomeClaimPresentation } = await import(
  '../src/lib/welcomeClaim.ts'
);
const eco = await import('../src/lib/economy.ts');

const now = Date.parse('2026-12-16T15:00:00-03:00');
const day = 86_400_000;

/* A3 — item de baú/painel com prova não some nem desequipa no merge */
{
  const local = {
    owned: { frame: ['frame-pulso-neon', 'frame-fofo'] },
    equipped: { frame: 'frame-pulso-neon' },
    expires: { 'frame:frame-pulso-neon': now + 7 * day, 'frame:frame-fofo': now + 7 * day },
  };
  const proven = [
    { kind: 'frame', itemId: 'frame-pulso-neon', expiresAt: now + 7 * day, permanent: false },
  ];
  const merged = mergeServerOwned(local, [], () => true, now, proven);
  assert.deepEqual(merged.owned.frame, ['frame-pulso-neon'], 'item provado fica; sem prova sai');
  assert.equal(merged.equipped.frame, 'frame-pulso-neon', 'vestido provado não desequipa');
  assert.equal(merged.expires['frame:frame-pulso-neon'], now + 7 * day);

  // Servidor com prazo menor não encurta o que a prova/compras garantem.
  const merged2 = mergeServerOwned(
    local,
    [{ kind: 'frame', itemId: 'frame-pulso-neon', expiresAt: now + day, permanent: false }],
    () => true,
    now,
    proven,
  );
  assert.equal(merged2.expires['frame:frame-pulso-neon'], now + 7 * day, 'melhor validade vence');

  // Prova vencida: item fica para renovar, mas desequipa.
  const merged3 = mergeServerOwned(local, [], () => true, now, [
    { kind: 'frame', itemId: 'frame-pulso-neon', expiresAt: now - day, permanent: false },
  ]);
  assert.deepEqual(merged3.owned.frame, ['frame-pulso-neon']);
  assert.equal(merged3.equipped.frame, undefined, 'vencido desequipa');
  console.log('A3 posse provada OK');
}

/* B2 — baú nasce por link de e-mail/Google, nunca para antiga/UID 1 */
{
  const base = { uid: '10000010', state: null, legacy: null, now };
  assert.equal(decideWelcomeBirthOpen({ ...base, accountCreatedAt: now - 60_000 }), 'show');
  assert.equal(decideWelcomeBirthOpen({ ...base, accountCreatedAt: now - 6 * day }), 'show');
  assert.equal(decideWelcomeBirthOpen({ ...base, accountCreatedAt: now - 8 * day }), 'hide', 'antiga não vê');
  assert.equal(decideWelcomeBirthOpen({ ...base, uid: '1', accountCreatedAt: now }), 'hide', 'UID 1 nunca');
  assert.equal(
    decideWelcomeBirthOpen({ ...base, state: 'resolved', accountCreatedAt: now }),
    'hide',
    'resolvido não reabre',
  );
  assert.equal(
    decideWelcomeBirthOpen({ ...base, state: 'claimed', accountCreatedAt: now }),
    'hide',
    'resgatado não reabre',
  );
  assert.equal(decideWelcomeBirthOpen({ ...base, accountCreatedAt: null }), 'hide', 'sem prova de nascimento não abre');
  assert.equal(decideWelcomeBirthOpen({ ...base, legacy: 'pending', accountCreatedAt: now }), 'dismiss-legacy');
  console.log('B2 nascimento do baú OK');
}

/* B9 — já resgatado não comemora como recebido */
{
  assert.equal(welcomeClaimPresentation('already').celebrate, false);
  assert.equal(welcomeClaimPresentation('already').received, false);
  assert.equal(welcomeClaimPresentation('claimed').celebrate, true);
  assert.equal(welcomeClaimPresentation('failed').celebrate, false);
  const chest = read('../src/components/WelcomeChest.tsx');
  assert.match(chest, /consumeLastWelcomeClaimOutcome/, 'tela lê o resultado real');
  assert.match(chest, /Fechar mesmo assim/, 'fechar sem resgatar avisa a consequência');
  console.log('B9 já resgatado OK');
}

/* A5/A6 — gold_claim só com conclusão real; meta é do dia */
{
  const dates = ['2026-12-16'];
  assert.equal(validateGoldClaimProof('task', 'friends', undefined, dates).ok, false, 'sem prova não paga');
  assert.equal(
    validateGoldClaimProof('task', 'friends', { kind: 'task', taskId: 'friends', progress: 3, goal: 5, date: '2026-12-16' }, dates).ok,
    false,
    'tarefa incompleta não paga',
  );
  assert.equal(
    validateGoldClaimProof('task', 'friends', { kind: 'task', taskId: 'friends', progress: 5, goal: 5, date: '2026-12-16' }, dates).ok,
    true,
  );
  assert.equal(
    validateGoldClaimProof('room_daily', 'ABC123', { kind: 'room_daily', roomCode: 'ABC123', giftsToday: 0, goal: 100, present: true, date: '2026-12-16' }, dates).ok,
    false,
    'histórico não conta: hoje zerado não paga',
  );
  assert.equal(
    validateGoldClaimProof('room_daily', 'ABC123', { kind: 'room_daily', roomCode: 'ABC123', giftsToday: 100, goal: 100, present: true, date: '2026-12-16' }, dates).ok,
    true,
  );
  assert.equal(
    validateGoldClaimProof('treasure', 'ABC123', { kind: 'treasure', roomCode: 'ABC123', heat: 100, goal: 100, present: false, date: '2026-12-16' }, dates).ok,
    false,
    'fora da sala não abre baú',
  );
  assert.equal(
    validateGoldClaimProof('family_chest', '', { kind: 'family_chest', tasksDone: 2, tasksTotal: 3, date: '2026-12-16' }, dates).ok,
    false,
  );
  // Soma do dia em America/Sao_Paulo, ignorando histórico e outra sala.
  const entries = [
    { roomCode: 'ABC123', amount: 60, at: Date.parse('2026-12-16T12:00:00-03:00') },
    { roomCode: 'ABC123', amount: 40, at: Date.parse('2026-12-16T23:30:00-03:00') },
    { roomCode: 'ABC123', amount: 500, at: Date.parse('2026-12-15T12:00:00-03:00') },
    { roomCode: 'OUTRA1', amount: 500, at: Date.parse('2026-12-16T12:00:00-03:00') },
  ];
  assert.equal(eco.roomGiftsOnDate(entries, { roomCode: 'abc123' }, '2026-12-16'), 100);
  assert.equal(eco.roomDailyGoalMet(100, 100), true);
  assert.equal(eco.roomDailyGoalMet(99, 100), false);
  console.log('A5/A6 prova e meta do dia OK');
}

/* Presente: quem saiu barra; chave estável; timeout honesto */
{
  const check = checkGiftRecipients(['a', 'b'], ['a']);
  assert.equal(check.ok, false);
  assert.deepEqual(check.missingIds, ['b']);
  assert.equal(checkGiftRecipients(['a'], ['a', 'b']).ok, true);
  assert.equal(checkGiftRecipients([], ['a']).ok, false);
  assert.equal(
    giftSendFingerprint('rose', 10, ['10000002', '10000001']),
    giftSendFingerprint('rose', 10, ['10000001', '10000002']),
    'mesma tentativa = mesma chave',
  );
  assert.notEqual(
    giftSendFingerprint('rose', 10, ['10000001']),
    giftSendFingerprint('rose', 100, ['10000001']),
  );
  assert.doesNotMatch(giftSendFailureNotice(true), /nada foi debitado/, 'incerto nunca promete');
  assert.match(giftSendFailureNotice(false), /nada foi debitado/);
  assert.deepEqual(normalizeGiftSendOutcome(false), { ok: false, uncertain: false });
  const sheet = read('../src/components/GiftShopSheet.tsx');
  assert.doesNotMatch(sheet, /Promise\.race/, 'timeout não abandona o envio');
  assert.match(sheet, /GIFT_SEND_SLOW_NOTICE/);
  assert.match(sheet, /saiu da sala/);
  const walletServer = read('../src/lib/walletServer.ts');
  assert.match(walletServer, /loadUncertainGiftAttempt/, 'tentativa incerta guardada');
  assert.match(walletServer, /expectedTotal !== gift\.price \* qty \* toUids\.length/, 'total conferido antes do débito');
  console.log('presente presença/timeout OK');
}

/* A13 — troca no teto de ouro não perde cristal */
{
  assert.equal(exchangeFitsGoldCap(10_000_000, 70), false);
  assert.equal(exchangeFitsGoldCap(10_000_000 - 69, 70), false, 'parcial também não');
  assert.equal(exchangeFitsGoldCap(10_000_000 - 70, 70), true);
  assert.equal(parseExchangeProof({ crystals: 10, gold: 80, duplicate: false })?.gold, 80);
  assert.equal(parseExchangeProof({ crystals: -1, gold: 80, duplicate: false }), null);
  assert.equal(parseExchangeProof({ crystals: 10.5, gold: 80, duplicate: false }), null);
  const wallet = read('../src/components/WalletPanel.tsx');
  assert.match(wallet, /loadWallet\(\)\.gold \+ EXCHANGE_GOLD > MAX_WALLET_BALANCE/);
  console.log('A13 troca no teto OK');
}

/* A4 — Lucky/ciclo em falha de rede sem cristal fantasma */
{
  const wallet = read('../src/components/WalletPanel.tsx');
  assert.match(wallet, /sync\.status === 'failed' \|\| isWalletServerMode/, 'failed não paga local');
  const tasks = read('../src/components/TasksPanel.tsx');
  assert.match(tasks, /markTaskCycleCrystalPending/, 'ciclo fica pendente de prova');
  assert.match(tasks, /creditProvenSource\(profile\.uid, 'task_cycle'/);
  eco.markTaskCycleCrystalPending('10000010', '2026-12-14');
  assert.equal(eco.loadTaskCycleCrystalPending('10000010')?.crystals, 50);
  eco.clearTaskCycleCrystalPending('10000010', '2026-12-14');
  assert.equal(eco.loadTaskCycleCrystalPending('10000010'), null);
  console.log('A4 fantasma ciclo/Lucky OK');
}

/* A8 — check-in com teto cheio preserva a sequência */
{
  const today = eco.localDateKey();
  const yesterday = eco.localDateKey(new Date(Date.now() - day));
  storage.set(
    'fallou.economy.earn.v1:10000010',
    JSON.stringify({ date: today, goldEarned: 300, exchangedCrystals: 0 }),
  );
  storage.set(
    'fallou.economy.checkin.v1:10000010',
    JSON.stringify({ lastDate: yesterday, streak: 3 }),
  );
  const capped = eco.claimCheckinCapped();
  assert.equal(capped.status, 'capped');
  assert.equal(capped.gold, 0);
  // Amanhã: tentativa de hoje vira "ontem", teto renova.
  const state = JSON.parse(storage.get('fallou.economy.checkin.v1:10000010'));
  assert.equal(state.cappedAttemptDate, today, 'tentativa registrada');
  storage.set(
    'fallou.economy.checkin.v1:10000010',
    JSON.stringify({ lastDate: eco.localDateKey(new Date(Date.now() - 2 * day)), streak: 3, cappedAttemptDate: yesterday }),
  );
  storage.set(
    'fallou.economy.earn.v1:10000010',
    JSON.stringify({ date: today, goldEarned: 0, exchangedCrystals: 0 }),
  );
  assert.equal(eco.checkinStatus().streak, 3, 'sequência preservada');
  const claimed = eco.claimCheckinCapped();
  assert.equal(claimed.status, 'claimed');
  assert.equal(claimed.streak, 4, 'continua do dia 4, não volta a 1');
  console.log('A8 sequência check-in OK');
}

/* A9 — extrato mescla só-locais marcados sem duplicar espelho */
{
  const server = [{ id: 's1', at: now, kind: 'gold', amount: 20, label: 'Check-in diário' }];
  const local = [
    { id: 'l1', at: now + 1000, kind: 'gold', amount: 20, label: 'Check-in diário' },
    { id: 'l2', at: now + 2000, kind: 'crystal', amount: 5000, label: 'Recarga simulada' },
  ];
  const merged = eco.mergeLedgerEntries(server, local);
  assert.equal(merged.length, 2, 'espelho não duplica');
  assert.equal(merged.find((e) => e.label === 'Recarga simulada')?.localOnly, true);
  console.log('A9 extrato mesclado OK');
}

/* Decisão do Gabriel: recarga gratuita de teste fica como está */
{
  const modal = read('../src/components/RechargeModal.tsx');
  assert.match(modal, /onRecharge\(amount\)/, 'recarga da sala intocada por decisão do Gabriel');
  const wallet = read('../src/components/WalletPanel.tsx');
  assert.match(wallet, /'test_recharge'/, 'recarga gratuita credita no servidor');
  assert.doesNotMatch(wallet, /Recarga de verdade ainda não está ativa/, 'sem recusa contra a decisão do Gabriel');
  assert.match(wallet, /Recarga gratuita da fase de teste — nenhum pagamento real é feito/);
  console.log('recarga decisão Gabriel OK');
}

console.log('lote2-dinheiro.test.mjs OK');
