// LOTE 5 (painel/social) do check-up 2026-12-16: itens 66, 67, 68,
// 69 parcial (chat recente) e 73.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const social = read('src/lib/social.ts');
const invite = read('src/lib/invite.ts');
const db = read('src/lib/db.ts');
const admin = read('src/lib/admin.ts');
const welcome = read('src/lib/welcome.ts');
const economy = read('src/lib/economy.ts');
const accessories = read('src/lib/accessories.ts');

/* 66 — painel oferece as Constelações únicas do Pet (Gabriel, 2026-12-16) */
assert.equal((accessories.match(/unlock: \{ type: 'welcome' \}/g) ?? []).length, 6,
  'existem 6 Constelações do baú (uma por pet)');
assert.match(panel, /title: 'Constelações do Pet'/,
  'grade agrupada inclui as molduras únicas do Pet');
assert.match(panel, /unlock\.type === 'welcome'/, 'grupo das Únicas vem do catálogo');
assert.match(panel, /'Única'/, 'selo de moldura única na grade');
assert.doesNotMatch(admin, /item\.unlock\.type === 'welcome'\) continue/,
  'resgate de entrega com Constelação do Pet entra na mochila');

/* 66 — aviso oficial aguardado, sem antecipar crédito */
assert.doesNotMatch(panel, /(?<!await )notifyOfficial\(/,
  'nenhum aviso oficial disparado sem aguardar');
assert.equal((panel.match(/const notified = await notifyOfficial\(/g) ?? []).length, 10,
  'as 10 ações (incl. punição de denúncia) aguardam o aviso e conferem se gravou');
assert.doesNotMatch(panel, /já está na sua mochila|saldo já foi atualizado/,
  'aviso não antecipa crédito que só entra ao abrir o app');
assert.match(panel, /entra na sua mochila quando você abrir o app/);
// Fase A diamantes (30/12): DM de cristais diz o estado real do
// crédito e o motivo (panelRewardDmText) — não promete mais
// "quando você abrir o app" para conta migrada, que já creditou.
assert.match(panel, /panelRewardDmText\(\{ amount, reason, state: walletState \}\)/,
  'DM de cristais com motivo e estado real da carteira');
assert.match(panel, /O aviso no canal oficial não foi gravado/,
  'falha do aviso é dita, não vira sucesso completo');

/* 66 — cristais do painel com teto/validação da carteira */
assert.match(economy, /MAX_WALLET_BALANCE = 10_000_000/, 'teto único da carteira');
assert.match(social, /Math\.min\(MAX_WALLET_BALANCE/, 'carteira grava com o mesmo teto');
assert.match(panel, /amount > MAX_WALLET_BALANCE/, 'painel recusa acima do teto');
assert.match(panel, /slice\(0, 8\)/, 'campo não aceita 9 dígitos acima do teto');
assert.match(db, /amount > MAX_WALLET_BALANCE[\s\S]{0,160}teto da carteira/,
  'createAdminGrant recusa acima do teto');
assert.match(db, /Distribuir diamantes é só do UID 1/, 'diamantes continuam só do UID 1');
assert.match(db, /frame-oficial' \|\| input\.itemId === 'frame-selo-oficial'\) &&\s*\n\s*input\.createdBy !== '1'/,
  'Moldura Oficial continua só do UID 1');

/* 66 — ban com duração inválida recusado, nunca permanente por erro */
assert.match(db, /durationDays != null && \(!Number\.isInteger\(durationDays\) \|\| durationDays <= 0\)/,
  'duração 0/negativa/fracionária/NaN é recusada');
assert.match(db, /Duração do banimento inválida[\s\S]{0,60}nada foi feito/);
assert.doesNotMatch(db, /p_duration_days: durationDays != null && durationDays > 0 \? Math\.floor/,
  'sem o caminho que convertia duração inválida em permanente (null)');
assert.match(db, /p_duration_days: durationDays \?\? null/,
  'permanente só quando null explícito');
assert.match(db, /nunca pode ser banido/, 'UID 1 intocável');

/* 67 — gasto fracionário/NaN/negativo recusado sem sucesso falso */
assert.match(social, /function isWalletAmount\(n: number\): boolean \{\s*return Number\.isInteger\(n\) && n > 0;/,
  'valor de carteira: só inteiro positivo');
for (const fn of ['spendCrystals', 'spendGold', 'addCrystals', 'addGold', 'recordGiftSent']) {
  assert.match(social, new RegExp(`export function ${fn}\\([^)]*\\)[^{]*\\{\\s*if \\(!isWalletAmount\\(`),
    `${fn} recusa valor inválido antes de tocar no saldo`);
}
assert.doesNotMatch(social, /n = Math\.floor\(n\);/, 'gasto não arredonda fracionário para sucesso');
assert.match(social, /const credited = Math\.min\(n, MAX_WALLET_BALANCE - w\.crystals\)/,
  'crédito devolve/registra só o que entrou (teto)');
assert.match(social, /if \(!isWalletAmount\(n\)\) return p;/, 'corações inválidos não somam');

/* 67 — posse permanente só explícita */
assert.match(social, /permanent\?: boolean/, 'parâmetro explícito de permanente');
assert.match(social, /if \(!alreadyOwned && expiresAt === undefined && !permanent\) return false;/,
  'item novo sem prazo nem permanente é recusado');
assert.match(social, /Entrega permanente explícita: some a validade/,
  'só permanente explícito apaga validade');
assert.match(social, /Sem intenção declarada: a validade de quem já tinha fica intacta/,
  'chamada sem intenção não apaga validade');
assert.match(social, /Já era permanente/, 'entrega com prazo não vence item permanente');
assert.match(welcome, /ownAccessory\('frame', frameId, \{ permanent: true \}\)/,
  'baú de boas-vindas continua permanente legítimo');
assert.match(admin, /ownAccessory\('frame', grant\.itemId, \{ permanent: true \}\)/,
  'painel sem prazo continua permanente legítimo');
assert.match(invite, /ownAccessory\(chest\.item\.category, chest\.item\.id, \{ expiresAt \}\)/,
  'item do baú de convite entra com prazo');
assert.match(invite, /recordProvenOwnedItem\([\s\S]{0,200}expiresAt, permanent: false/,
  'prova do item do baú no servidor também com prazo, nunca permanente');

/* 68 — convite valida o valor creditado */
assert.match(invite, /if \(crystals !== INVITE_CRYSTALS\) \{/,
  'só os 1.000 fixos creditam; zero/arbitrário recusado');
assert.match(invite, /crystals !== INVITE_CRYSTALS[\s\S]{0,400}retry: true/,
  'valor inválido não conclui: fica pendente para recuperar');
assert.match(invite, /parsedStar > Date\.now\(\) \+ \(STAR_DAYS \+ 2\)/,
  'selo com validade absurda não conclui o baú');

/* 69 parcial — chat da sala carrega as mensagens recentes */
const listMessages = db.slice(db.indexOf('export async function listMessages'), db.indexOf('deleteOldRoomMessages'));
assert.match(listMessages, /\.order\('created_at', \{ ascending: false \}\)\s*\.limit\(safeLimit\)/,
  'busca desc com limite (recentes)');
assert.match(listMessages, /\.reverse\(\)/, 'devolve em ordem de leitura');
assert.doesNotMatch(listMessages, /ascending: true/, 'sem asc+limite (mais antigas)');

/* 73 — painel: erro visível, sem texto técnico/migração/bruto */
assert.doesNotMatch(panel, /sem a migração|aplicada no Supabase|migração 024 ainda/,
  'nenhum texto de migração/Supabase na tela do painel');
assert.match(db, /function friendlyPanelError\(/, 'erro do painel passa pelo filtro simples');
assert.doesNotMatch(db.slice(db.indexOf('setAdminPanelRevokedOnCloud')), /error: msg \|\|/,
  'nenhum error.message bruto nas ações do painel');
assert.doesNotMatch(db.slice(db.indexOf('setAdminPanelRevokedOnCloud')), /Supabase não configurado/,
  'sem nome técnico de fornecedor no erro do painel');
assert.match(panel, /Não consegui buscar agora/, 'falha de busca não vira "nenhum usuário"');
assert.match(panel, /bannedFailed/, 'banidos: falha separada de carregando/vazio');
assert.match(panel, /Não consegui carregar os banidos/);
assert.match(panel, /slotsFailed/, 'IDs/ADMs: falha separada de carregando/vazio');
assert.match(panel, /disabled=\{Boolean\(slot\) \|\| adminSlots === null\}/,
  'ID não é clicável sem a lista de ocupados carregada');
assert.match(panel, /Não consegui carregar os momentos\. Confira a internet/,
  'momentos: erro simples com nova tentativa');
assert.match(invite, /function friendlyInviteError\(/, 'convite também sem erro bruto');

/* Regras de hierarquia preservadas */
assert.match(panel, /Cristais trancados para UID 2 e 3/,
  'aba de cristais visível e trancada para UID 2/3; painel completo 1–3');
assert.match(panel, /sendKind === 'crystals' && me\.uid === '1'/,
  'envio de cristais só renderiza para o UID 1');
assert.match(panel, /const LIMITED_TABS[\s\S]{0,200}id: 'photo'[\s\S]{0,120}id: 'moments'/,
  'staff 4–50 só foto e momentos');

console.log('checkup-lote5-painel-social: OK');
