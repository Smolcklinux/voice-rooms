// Diamantes do painel como recompensa — Fase A (30/12/2026), sem
// migração: detecção pelo extrato celebra uma vez, DM com motivo e
// estado real, rótulo honesto, push de recompensa provado no banco,
// carteira aberta relê. Sem banco, sem rede, nada publicado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const reward = await import('../src/lib/panelReward.ts');
const {
  isPanelRewardEntry,
  displayLedgerLabel,
  detectNewPanelRewards,
  panelRewardDmText,
  panelRewardSentNote,
  panelRewardWalletState,
} = reward;
const bridge = await import('../src/lib/pushBridge.ts');

const entry = (id, amount, label = 'Cristais do Fallou Oficial', kind = 'crystal') =>
  ({ id, amount, label, kind });

/* ---------- o que é recompensa no extrato ---------- */
assert.equal(isPanelRewardEntry(entry('a', 500)), true);
assert.equal(isPanelRewardEntry(entry('a', 500, 'Recompensa do Fallou Oficial — Evento')), true,
  'rótulo da Fase B (com motivo) já é reconhecido');
assert.equal(isPanelRewardEntry(entry('a', -500)), false, 'débito não celebra');
assert.equal(isPanelRewardEntry(entry('a', 0)), false);
assert.equal(isPanelRewardEntry(entry('a', 500, 'Cristais do Fallou Oficial', 'gold')), false);
assert.equal(isPanelRewardEntry(entry('a', 500, 'Recarga de teste')), false);
assert.equal(isPanelRewardEntry(entry('a', 500, 'Cristais do Fallou Oficial forjado')), false,
  'rótulo parecido não passa');
assert.equal(displayLedgerLabel('Cristais do Fallou Oficial'), 'Recompensa do Fallou Oficial');
assert.equal(displayLedgerLabel('Presente enviado'), 'Presente enviado');
assert.equal(displayLedgerLabel('Recompensa do Fallou Oficial — Evento'),
  'Recompensa do Fallou Oficial — Evento', 'Fase B não é reescrita na tela');

/* ---------- celebra uma vez só; base não celebra o passado ---------- */
const past = [entry('old-1', 100), entry('old-2', 200), entry('x', 50, 'Recarga de teste')];
const baseline = detectNewPanelRewards(past, null);
assert.equal(baseline.baseline, true);
assert.deepEqual(baseline.fresh, [], 'primeira leitura não celebra o passado');
assert.deepEqual(baseline.seen, ['old-1', 'old-2']);

const replay = detectNewPanelRewards(past, baseline.seen);
assert.deepEqual(replay.fresh, [], 'replay/reabrir não repete');
assert.equal(replay.freshTotal, 0);

const withNew = [entry('new-1', 1000), ...past];
const fresh = detectNewPanelRewards(withNew, baseline.seen);
assert.equal(fresh.baseline, false);
assert.deepEqual(fresh.fresh.map((e) => e.id), ['new-1']);
assert.equal(fresh.freshTotal, 1000);
assert.deepEqual(detectNewPanelRewards(withNew, fresh.seen).fresh, [],
  'depois de celebrar, o mesmo extrato não celebra de novo');

// Duas recompensas novas no mesmo ciclo somam uma celebração só.
const two = detectNewPanelRewards(
  [entry('n2', 300), entry('n1', 700), ...past],
  baseline.seen,
);
assert.equal(two.freshTotal, 1000);
assert.equal(two.fresh.length, 2);

// Duplicata no extrato conta uma vez; conta trocada tem base própria
// (seen é por UID no armazenamento — aqui, conjunto vazio celebra só
// o que a base daquela conta ainda não viu, nunca mistura contas).
const dup = detectNewPanelRewards([entry('d', 10), entry('d', 10)], []);
assert.equal(dup.freshTotal, 10);

/* ---------- DM com motivo e estado real ---------- */
const migrated = panelRewardDmText({ amount: 1000, reason: 'Recompensa', state: 'migrated' });
assert.match(migrated, /1\.000 cristais de recompensa/);
assert.match(migrated, /já estão no seu saldo/);
assert.match(migrated, /Motivo: Recompensa\./);
assert.match(migrated, /Eu → Minha carteira → Extrato/);
assert.doesNotMatch(migrated, /quando você abrir o app/);

const notMigrated = panelRewardDmText({ amount: 500, reason: 'Evento de sábado', state: 'not-migrated' });
assert.match(notMigrated, /Motivo: Evento de sábado\./);
assert.match(notMigrated, /quando você abrir o app e sua carteira sincronizar/);

const overCap = panelRewardDmText({ amount: 500, reason: 'Correção', state: 'over-cap' });
assert.match(overCap, /teto/);
assert.match(overCap, /nada é cortado/);
assert.doesNotMatch(overCap, /já estão no seu saldo/);

const unknown = panelRewardDmText({ amount: 500, state: 'unknown' });
assert.doesNotMatch(unknown, /já estão no seu saldo|Motivo:/,
  'sem snapshot confirmado, não promete nem inventa motivo');

assert.match(panelRewardSentNote('migrated'), /Já entrou no saldo/);
assert.match(panelRewardSentNote('not-migrated'), /abrir o app/);
assert.match(panelRewardSentNote('unknown'), /não foi confirmado/);

assert.equal(panelRewardWalletState(
  { crystalsBalance: 100, walletStatus: 'migrated', amount: 500, maxBalance: 10_000_000 },
), 'migrated');
assert.equal(panelRewardWalletState(
  { crystalsBalance: 9_999_900, walletStatus: 'migrated', amount: 500, maxBalance: 10_000_000 },
), 'over-cap', 'não cabe no teto: guardado, sem prometer saldo');
assert.equal(panelRewardWalletState(
  { crystalsBalance: null, walletStatus: 'not_migrated', amount: 500, maxBalance: 10_000_000 },
), 'not-migrated');
assert.equal(panelRewardWalletState(
  { crystalsBalance: null, walletStatus: null, amount: 500, maxBalance: 10_000_000 },
), 'unknown');
assert.equal(panelRewardWalletState(
  { crystalsBalance: undefined, walletStatus: undefined, amount: 500, maxBalance: 10_000_000 },
), 'unknown', 'snapshot ausente nunca vira "já entrou"');

/* ---------- push: URL da carteira e payload ---------- */
assert.equal(bridge.safeInternalUrl('/?carteira=1'), '/?carteira=1');
assert.equal(bridge.safeInternalUrl('/?carteira=2'), '/');
assert.equal(bridge.safeInternalUrl('/?carteira=1&next=https://evil.example'), '/');
const payload = bridge.buildPushPayload({
  type: 'reward',
  pet: 'astuto',
  title: 'Recompensa recebida',
  body: '+1.000 cristais de recompensa do Fallou Oficial.',
  url: '/?carteira=1',
  tag: 'fallou-reward-abc',
});
assert.equal(payload.type, 'reward');
assert.equal(payload.url, '/?carteira=1');
assert.deepEqual(payload.actions, [{ action: 'entrar', title: 'Entrar', url: '/?carteira=1' }]);

/* ---------- contratos estáticos: App/carteira/painel/push ---------- */
const app = read('src/App.tsx');
assert.match(app, /detectNewPanelRewards\(/,
  'App detecta recompensa pelo extrato, não só pela pendência');
assert.match(app, /fetchServerStatement\(profile\.uid\)/);
assert.match(app, /loadSeenPanelRewardIds\(profile\.uid\)/,
  'ids vistos por conta');
assert.match(app, /detection\.baseline\s*\n?\s*\? received\.serverCrystals/,
  'base inicial celebra só o resgate deste ciclo, sem duplicar');
assert.match(app, /syncWalletFromServer\(profile\.uid\)/,
  'saldo espelhado acompanha sem reabrir');
assert.match(app, /PANEL_REWARD_EVENT/, 'carteira aberta é avisada');
assert.match(app, /get\('carteira'\) === '1'/, 'toque no push trata ?carteira=1');
assert.match(app, /requestOpenWallet\(profile\.uid\)/);

const adminLib = read('src/lib/admin.ts');
assert.match(adminLib, /serverCrystals/, 'resgate separa servidor de local');
assert.match(adminLib, /localCrystals/);

const wallet = read('src/components/WalletPanel.tsx');
assert.match(wallet, /displayLedgerLabel\(e\.label\)/, 'extrato com rótulo honesto');
assert.match(wallet, /PANEL_REWARD_EVENT/, 'carteira aberta relê na recompensa');
assert.match(wallet, /visibilitychange/, 'carteira aberta relê ao voltar o foco');

const eu = read('src/components/EuTab.tsx');
assert.match(eu, /consumeOpenWalletRequest\(profile\.uid\)/);
assert.match(eu, /setPanel\('wallet'\)/, 'push abre Minha carteira');

const panel = read('src/components/AdminPanel.tsx');
assert.match(panel, /panelRewardDmText\(\{ amount, reason, state: walletState \}\)/,
  'DM com motivo e estado real');
assert.match(panel, /notifyUser\(t\.uid, me\.uid, 'reward', \{ grantId: result\.grant\.id \}\)/,
  'painel dispara push da entrega criada');
assert.doesNotMatch(panel, /Eles entram no seu saldo quando você abrir o app/,
  'texto antigo que prometia o futuro saiu');

const pushClient = read('src/lib/push.ts');
assert.match(pushClient, /'reward'/);
assert.match(pushClient, /label: 'Recompensas'/, 'preferência própria de recompensas');
assert.match(pushClient, /reward: true/, 'ligada por padrão (chave mestra manda)');
assert.match(pushClient, /grantId: event\.grantId/);

const api = read('api/push.ts');
assert.match(api, /type === 'reward'/);
assert.match(api, /actor\.uid === 1/, 'push de recompensa só nasce do UID 1');
assert.match(api, /from\('admin_grants'\)/, 'fato provado na entrega do banco');
assert.match(api, /\.eq\('to_uid', targetUid\)\.eq\('kind', 'crystals'\)/,
  'entrega alheia não prova push para este alvo');
assert.match(api, /\.eq\('created_by', 1\)/);
assert.match(api, /\.gt\('created_at', since\)/, 'entrega velha não prova');
assert.match(api, /factKey = `reward:\$\{grant\.id\}`/, 'dedupe por entrega');
assert.match(api, /amount\.toLocaleString\('pt-BR'\)\} cristais de recompensa/,
  'valor do banco no texto fechado');
assert.doesNotMatch(api, /body\.amount/, 'valor nunca vem do cliente');
assert.match(api, /url = '\/\?carteira=1'/, 'toque abre a carteira');

const sw = read('public/sw.js');
assert.match(sw, /carteira=1/, 'service worker espelha a URL da carteira');

const walletServer = read('src/lib/walletServer.ts');
assert.match(walletServer, /isRpcKnownMissing\('wallet_statement'\)/,
  'polling não martela servidor sem a RPC do extrato');

console.log('diamantes-painel-fase-a: OK');
