// Regressão 2026-12-14 (economia/tarefas/convide/push/legal/painel):
// gasto de cristais conta, check-in dentro do teto, extrato/teto/
// check-in por conta, toast do convite visível, push dos 27 presentes,
// sem [PREENCHER] visível e painel alinhado ao ID permanente.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const eco = await import('../src/lib/economy.ts');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Conta A: gasto de cristais pelo extrato soma na tarefa.
store.set('fallou.auth.session.v1', '10000001');
eco.recordLedger('crystal', -500, 'Presente: Super Foguete');
assert.equal(eco.crystalsSpentTodayCount(), 500, 'gastar cristais conta de verdade');
assert.equal(eco.loadLedger().length, 1);

// Troca de conta no mesmo aparelho: nada herdado.
store.set('fallou.auth.session.v1', '10000002');
assert.equal(eco.crystalsSpentTodayCount(), 0, 'gasto não vaza para outra conta');
assert.equal(eco.loadLedger().length, 0, 'extrato não vaza para outra conta');
assert.equal(eco.goldEarnRemaining(), 300, 'teto não vaza para outra conta');
assert.equal(eco.checkinStatus().claimedToday, false, 'check-in não vaza');

// Check-in dentro do teto de 300: enche o teto e o check-in não marca.
assert.equal(eco.cappedGoldReward(290), 290);
const capped = eco.claimCheckinCapped();
assert.equal(capped.status, 'claimed');
assert.equal(capped.gold, 10, 'check-in só entra o que cabe no teto');
assert.equal(capped.requested, 20);
assert.equal(eco.goldEarnRemaining(), 0);

// Conta nova com teto cheio antes do check-in: fica guardado.
store.set('fallou.auth.session.v1', '10000003');
assert.equal(eco.cappedGoldReward(300), 300);
const held = eco.claimCheckinCapped();
assert.equal(held.status, 'capped');
assert.equal(eco.checkinStatus().claimedToday, false, 'check-in não se perde pelo teto');

// Limpeza da exclusão de conta.
eco.clearEconomyForUid('10000001');
store.set('fallou.auth.session.v1', '10000001');
assert.equal(eco.loadLedger().length, 0, 'extrato apagado na exclusão');
assert.equal(eco.crystalsSpentTodayCount(), 0);

// Convide: toast renderizado (não descartado) + diário recuperável.
const invitePanel = read('src/components/InvitePanel.tsx');
// Toast profissional (2026-12-19): o toast é o global (viewport único);
// o painel só dispara, sem render local duplicado.
assert.match(invitePanel, /showToast\(msg, \{ kind \}\)/, 'toast classificado disparado para o viewport global');
assert.doesNotMatch(invitePanel, /\{toast && \(/, 'sem render local duplicado');
assert.match(invitePanel, /role="status"/, 'feedback fixo visível');
assert.match(invitePanel, /trocando de celular/, 'aviso de troca de aparelho');
const invite = read('src/lib/invite.ts');
assert.match(invite, /creditJournal/, 'diário de crédito do baú');
assert.match(invite, /recoveredChest/, 'crédito recuperado na abertura');
assert.match(invite, /já foi aberto/, 'resposta perdida recupera pelo diário');

// Push autenticado (lote 6): sem lista de nomes nem título/corpo
// livres — o presente é provado em gifts_log (ator→alvo, recente) e o
// texto é genérico do servidor. Qualquer presente do catálogo que
// virou fato gravado anuncia; nome inventado pelo cliente, nunca.
const gifts = read('src/lib/gifts.ts');
const names = [...gifts.matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
assert.equal(names.length, 27, 'catálogo com 27 presentes');
const apiPush = read('api/push.ts');
assert.match(apiPush, /requireActor\(body\.accessToken\)/, 'push exige sessão verificada');
assert.match(apiPush, /from\('gifts_log'\)[\s\S]{0,200}eq\('from_uid', actor\.uid\)\.eq\('to_uid', targetUid\)/,
  'push de presente só com fato gravado ator→alvo');
assert.match(apiPush, /event_unproven/, 'sem prova no servidor, push recusado');
assert.doesNotMatch(apiPush, /body\.(title|text|body|giftName)/, 'cliente não manda título/texto/nome do presente');
const push = read('src/lib/push.ts');
assert.match(push, /export async function notifyUsers/, 'push para todos os destinatários');

// Manifest PWA com ícones existentes.
assert.ok(existsSync(new URL('../public/manifest.webmanifest', import.meta.url)));
assert.ok(existsSync(new URL('../public/icons/icon-192.png', import.meta.url)));
assert.ok(existsSync(new URL('../public/icons/icon-512.png', import.meta.url)));
assert.match(read('index.html'), /rel="manifest"/);

// Legal: sem [PREENCHER] visível, sem "só áudio", com Cinema/YouTube.
const legal = read('src/lib/legal.ts');
assert.doesNotMatch(legal, /\[PREENCHER/, 'sem PREENCHER nos textos legais');
assert.match(legal, /sem câmera de usuário/, 'Cinema só YouTube, sem câmera de usuário');
assert.match(legal, /Modo Cinema/, 'Cinema nos termos');
assert.match(legal, /YouTube/, 'YouTube nos termos');
assert.doesNotMatch(read('src/components/PrivacyPanel.tsx'), /\[PREENCHER\]/);
const banned = read('src/components/BannedScreen.tsx');
assert.match(banned, /Copiar texto da apelação/, 'apelação honesta sem canal');
assert.doesNotMatch(banned, /suporte a configurar/, 'sem botão morto de apelação');

// Painel alinhado ao ID permanente.
const admin = read('src/components/AdminPanel.tsx');
assert.doesNotMatch(admin, /Gerar novo ID de sala/, 'painel não gera ID novo');
assert.match(admin, /ID permanente/, 'texto do ID permanente');
assert.match(admin, /Resetar sala do usuário \(mantém o ID\)/);

// SVIP/Riqueza sem privilégio inventado; família honesta; loja renova.
const euPanels = read('src/components/EuPanels.tsx');
assert.doesNotMatch(euPanels, /trono dourado|selo SVIP 1 no perfil/, 'SVIP sem promessa falsa');
assert.match(euPanels, /Baú da família|baú de 30 ouros/, 'baú da família paga');
assert.match(euPanels, /shop-renew-/, 'loja renova item com prazo');
assert.match(euPanels, /Math\.max\(Date\.now\(\), currentExpiry\)/, 'renovação soma na validade');
const wealth = read('src/components/WealthLevel.tsx');
assert.doesNotMatch(wealth, /Sala invisível|Selo de parceiro/, 'riqueza sem privilégio falso');
assert.match(wealth, /Presentes exclusivos/, 'marco real Lv.3');

// Celebração reutilizável com reduced-motion e coração pronto p/ Momento.
const celebration = read('src/components/Celebration.tsx');
assert.match(celebration, /'heart'/, 'coração explodindo reutilizável');
assert.match(read('src/celebracao.css'), /prefers-reduced-motion/);
assert.match(read('src/celebracao.css'), /transform/, 'só transform/opacity');

// Exclusão/exportação mais completos.
const account = read('src/lib/account.ts');
assert.match(account, /clearInviteLocalData/, 'exclusão limpa Convide local');
assert.match(account, /clearEconomyForUid/, 'exclusão limpa economia local');
assert.match(account, /Cloudinary/, 'limite Cloudinary documentado');
const exportData = read('src/lib/exportData.ts');
assert.match(exportData, /dadosNaNuvem/, 'baixar dados inclui nuvem');
assert.match(exportData, /columns: 'types,created_at'/, 'push exportado sem endpoint/chaves');

console.log('economia-convide-push-legal.test.mjs OK');
