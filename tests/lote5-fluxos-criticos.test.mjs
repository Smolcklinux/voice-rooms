// Lote 5 — fluxos críticos puros executados de verdade (sem rede/conta):
// carteira do servidor, baú de boas-vindas, moderação/imunidade do UID 1,
// timeout de rede, nível e cargo. É o tipo de teste que teria pegado os
// graves que a suíte estática de texto deixou passar.
import assert from 'node:assert/strict';
import { decideAdoption, mergeServerOwned, parseServerWallet, classifyWalletError } from '../src/lib/walletDecision.ts';
import {
  decideWelcomeBirthOpen,
  decideWelcomeChestOpen,
  decideWelcomeClaim,
  welcomeChestCanClaim,
  welcomeChestCloseState,
  welcomeClaimPresentation,
} from '../src/lib/welcomeClaim.ts';
import { canInviteToSeat, canModerateTarget, isProtectedTarget } from '../src/lib/roomModeration.ts';
import { withTimeout } from '../src/lib/withTimeout.ts';
import { levelFromXp } from '../src/lib/level.ts';
import { isAppOwner, roleForUid } from '../src/lib/staff.ts';

// Carteira: saldo do servidor é a verdade; linha inválida não adota nada.
assert.deepEqual(parseServerWallet({ crystals: 1000, gold: 1020 }), { crystals: 1000, gold: 1020 });
assert.equal(parseServerWallet({ crystals: -5, gold: 0 }), null, 'saldo negativo do servidor é recusado');
assert.equal(parseServerWallet({ crystals: 1.5, gold: 0 }), null, 'saldo fracionário é recusado');
assert.equal(parseServerWallet(null), null);
assert.deepEqual(
  decideAdoption({ crystals: 9999, gold: 500 }, { crystals: 1000, gold: 1020 }, true, true),
  { crystals: 1000, gold: 1020 },
  'cristal local inventado some na adoção do servidor',
);
assert.equal(classifyWalletError('saldo insuficiente'), 'insufficient');
assert.equal(classifyWalletError('function claim_gold does not exist'), 'missing');
assert.equal(classifyWalletError('network timeout'), 'failed');

// Posse: item de loja sem linha no servidor sai e desequipa; item que não
// é de loja (baú/painel provado) fica.
const merged = mergeServerOwned(
  { owned: { frame: ['frame-loja', 'frame-bau'] }, equipped: { frame: 'frame-loja' }, expires: {} },
  [],
  (kind, id) => id === 'frame-loja',
  Date.now(),
  [{ kind: 'frame', itemId: 'frame-bau', permanent: true, expiresAt: null }],
);
assert.deepEqual(merged.owned.frame, ['frame-bau'], 'só o item provado fica');
assert.notEqual(merged.equipped?.frame, 'frame-loja', 'item removido não continua vestido');

// Baú: só pessoa nova, uma vez; 'already' não comemora como recebido.
assert.equal(decideWelcomeChestOpen('pending', null), 'show');
assert.equal(decideWelcomeChestOpen('resolved', null), 'hide');
assert.equal(decideWelcomeChestOpen(null, 'pending'), 'dismiss-legacy', 'marca antiga não abre baú de conta velha');
assert.equal(welcomeChestCanClaim('seen'), true);
assert.equal(welcomeChestCanClaim('claimed'), false);
assert.equal(welcomeChestCloseState('seen'), 'resolved', 'fechar sem resgatar resolve para sempre');
assert.equal(decideWelcomeClaim({ claimed: true, crystals: 1000 }, false), 'credit');
assert.equal(decideWelcomeClaim({ claimed: false, crystals: 0 }, false), 'already');
assert.equal(decideWelcomeClaim({ claimed: true, crystals: 500 }, false), 'failed', 'valor errado não credita');
assert.equal(decideWelcomeClaim(null, false), 'failed');
const jaResgatado = welcomeClaimPresentation('already');
assert.equal(jaResgatado.celebrate, false, 'já resgatado não celebra');
assert.equal(jaResgatado.received, false);
assert.equal(welcomeClaimPresentation('claimed').celebrate, true);
const agora = Date.now();
assert.equal(
  decideWelcomeBirthOpen({ uid: '10000010', state: null, legacy: null, accountCreatedAt: agora - 3600e3, now: agora }),
  'show',
  'conta nova por qualquer caminho vê o baú',
);
assert.equal(
  decideWelcomeBirthOpen({ uid: '1', state: null, legacy: null, accountCreatedAt: agora - 3600e3, now: agora }),
  'hide',
  'UID 1 nunca vê baú de pessoa nova',
);
assert.equal(
  decideWelcomeBirthOpen({ uid: '10000010', state: null, legacy: null, accountCreatedAt: agora - 30 * 86400e3, now: agora }),
  'hide',
  'conta antiga não reabre baú',
);

// Moderação: UID 1 imune em qualquer via; dono só pelo UID 1; cadeira do
// dono só dono/UID 1 convidam.
const auth = { hostUid: '10000020', adminUids: ['10000021'] };
assert.equal(canModerateTarget('10000020', '1', auth), false, 'dono não modera o UID 1');
assert.equal(canModerateTarget('1', '10000020', auth), true, 'UID 1 modera o dono');
assert.equal(canModerateTarget('10000021', '10000020', auth), false, 'admin não modera o dono');
assert.equal(canModerateTarget('10000021', '10000022', auth), true, 'admin modera usuário comum');
assert.equal(canModerateTarget('10000022', '10000023', auth), false, 'comum não modera ninguém');
assert.equal(isProtectedTarget('10000021', '1', auth), true);
assert.equal(canInviteToSeat('10000021', 0, auth), false, 'admin não convida para a cadeira do dono');
assert.equal(canInviteToSeat('10000020', 0, auth), true);
assert.equal(canInviteToSeat('10000021', 3, auth), true);

// Timeout: promessa pendurada rejeita no prazo; promessa rápida passa.
await assert.rejects(withTimeout(new Promise(() => {}), 30), /tempo|demorou|limite/i);
assert.equal(await withTimeout(Promise.resolve(42), 1000), 42);

// Nível/cargo: fronteiras exatas, sem nível inventado.
assert.equal(levelFromXp(0).level, 1);
assert.ok(levelFromXp(100000).level > levelFromXp(0).level);
assert.equal(isAppOwner('1'), true);
assert.equal(isAppOwner('10000001'), false);
assert.equal(roleForUid('10000001'), null, 'usuário comum não ganha cargo');

console.log('lote5-fluxos-criticos OK');
