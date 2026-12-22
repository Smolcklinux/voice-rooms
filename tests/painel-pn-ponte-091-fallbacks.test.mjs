// Painel /pn contra a produção real (auditoria 2026-12-22): sem
// 061–079/081/084. O que já existe (058/025) funciona por fallback;
// o que só entra na ponte 091 diz "aguardando a ponte 091", sem
// fantasma nem toast de sucesso falso. Conferência de código.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const moderation = read('src/components/ModerationPanel.tsx');
const queue = read('src/components/AdminFeedbackQueue.tsx');
const eu = read('src/components/EuTab.tsx');
const db = read('src/lib/db.ts');
const reports = read('src/lib/reports.ts');
const feedback = read('src/lib/feedback.ts');
const roomRules = read('src/lib/roomPanelRules.ts');
const section = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));

/* 1) moldura/cristal: v2 ausente cai para o v1 (058), prazo 30→31 */
const grant = section(db, 'export async function createAdminGrant(', '/** Recompensa de primeiro usuário');
assert.match(grant, /admin_create_grant_v2/, 'tenta o v2 primeiro');
assert.match(grant, /rpcMissing\(rpc\.error\)[\s\S]{0,120}markRpcMissing\('admin_create_grant_v2'\)[\s\S]{0,80}return createGrantV1\(\)/,
  'v2 ausente cai para o v1, sem travar o envio');
assert.match(grant, /sb\.rpc\('admin_create_grant',/, 'fallback é o admin_create_grant v1 da 058');
assert.match(grant, /input\.durationDays === 30 \? 31/, 'prazo 30 vira 31 no v1 (1/3/7/31)');
assert.doesNotMatch(grant, /envio seguro ainda não está ativo/, 'sem falha fechada esperando a 069');
assert.match(panel, /useState<number \| undefined>\(31\)/, 'prazo padrão 31 dias');
assert.doesNotMatch(panel, /\{ label: '30 dias', days: 30 \},\n  \{ label: '31 dias'/,
  'chip de 30 dias saiu das molduras (30 só no ban)');
assert.match(panel, /result\.fallback[\s\S]{0,200}Registro e trava anti-duplicação aguardando a ponte 091/,
  'sucesso pelo v1 não finge Registro nem anti-duplicação');

/* 1b) cristal destrava sem snapshot, com confirmação explícita */
assert.match(db, /missing: true, error: ponte091Message\('Saldo e posse'/,
  'snapshot ausente é estado próprio, não erro genérico');
assert.match(panel, /snapshotError && !snapshotMissing && access === 'full'/,
  'snapshot ausente não vira erro permanente no cartão de busca');
assert.match(panel, /data-testid="pn-crystals-unknown-ack"/, 'confirmação explícita do saldo desconhecido');
assert.match(panel, /Entendi: vou enviar sem saber o saldo atual dela\./, 'texto explícito da confirmação');
assert.match(panel, /\(balanceBefore === null && !crystalUnknownAck\)/,
  'continuar/segurar só travam sem saldo E sem confirmação');
assert.doesNotMatch(panel, /sem saldo conferido, o envio fica travado/,
  'cristal não fica mais travado esperando snapshot');

/* 2) denúncia: fallback ban+status, hierarquia UID 1/2–3 no cliente */
const decide = section(db, 'export async function decideReportOnCloud(', '/**\n * Busca usuários reais');
assert.match(decide, /admin_decide_report/, 'tenta a decisão da 069 primeiro');
assert.match(decide, /rpcMissing\(rpc\.error\)[\s\S]{0,160}return decideFallback\(\)/,
  '069 ausente cai para o caminho antigo');
assert.match(decide, /sb\.rpc\('admin_set_ban',/, 'punir no fallback é ban de verdade');
assert.match(decide, /p_status: 'analisada'/, 'punir marca a denúncia como analisada');
assert.match(decide, /p_status: 'dispensada'/, 'descartar marca como dispensada');
assert.match(decide, /actorHasPanelAccess\(input\.byUid, 'full'\)/, 'só painel completo decide');
assert.match(decide, /Só o UID 1 decide denúncia contra UID 1, 2 ou 3/,
  'contra UID 1–3 só o UID 1 decide (punir ou descartar)');
assert.match(decide, /Você não decide denúncia contra você mesmo/, 'ninguém decide a própria denúncia');
assert.match(decide, /O UID 1 é imune: ninguém pune/, 'UID 1 nunca é punido');
assert.match(panel, /decideReportShared\(\{\s*report,/,
  'painel decide pelo caminho compartilhado');
assert.match(reports, /targetUid: input\.report\.targetUid,\s*targetType: input\.report\.targetType/,
  'caminho compartilhado passa alvo/tipo para a hierarquia conferir');
assert.match(panel, /me\.uid !== '1' && Number\(r\.targetUid\) <= 3/,
  'botões de punir/descartar travados para UID 2/3 contra UID 1–3');
assert.doesNotMatch(db, /export async function updateReportStatusOnCloud/,
  'sem caminho cliente que só troca status furando motivo/Registro');
assert.match(db, /Decidir denúncia é SÓ por decideReportOnCloud/,
  'decisão só pelo caminho com motivo (decide quando presente)');

/* 3) Eu → Moderação: 4–50 não decide, sem toast de sucesso falso */
assert.match(moderation, /const canDecide = panelAccess\.access === 'full'/,
  'decidir é só do painel completo');
assert.match(moderation, /r\.status === 'pendente' && canDecideReport\(r\) && \(/,
  'botões de decidir somem para staff 4–50');
assert.match(moderation, /decisão é do painel completo|Decidir \(dispensar ou punir\) é só do painel completo/,
  'staff limitada lê que a decisão não é dela');
assert.match(reports, /const result = await db\.decideReportOnCloud\([\s\S]{0,400}if \(!result\.ok\) return result;/,
  'servidor primeiro: local só marca com decisão confirmada');
assert.match(moderation, /decideReport\(\{[\s\S]{0,200}decision,/,
  'Eu -> Moderação decide pelo mesmo caminho do painel (admin_decide_report quando presente)');
assert.doesNotMatch(moderation, /setReportStatus/,
  'Eu não troca só o status');
assert.match(moderation, /Digite o motivo da decisão — ele é obrigatório/,
  'motivo obrigatório também no Eu');
assert.match(moderation, /if \(!result\.ok\) \{[\s\S]{0,300}showToast\(result\.error/,
  'decisão sem confirmação não comemora');
assert.match(moderation, /decision === 'punish'[\s\S]{0,120}await blockUser/,
  'bloqueio local só depois da punição confirmada');
assert.match(moderation, /canDecideReport/, 'Eu também respeita hierarquia contra UID 1–3');
assert.match(eu, /Ver denúncias — decisão é do painel completo/,
  'atalho no Eu avisa a staff limitada');

/* 4) banner Google também para o painel limitado */
assert.match(panel, /\{needsGoogle && \(/, 'banner Google não exige mais painel completo');
assert.doesNotMatch(panel, /needsGoogle && access === 'full'/, 'limitado não fica sem banner');
assert.match(panel, /Remover foto e remover Momentos só funcionam com ela/,
  'texto do banner para a staff limitada');
assert.match(panel, /data-testid="pn-google-banner"/, 'banner identificável');

/* 5) pickTarget limpa a sala anterior; preflight não trava; Eu mesmo avisa */
const pick = section(panel, 'const pickTarget = (c: CloudContact) => {', 'const needTarget');
assert.match(pick, /setTargetRoom\(null\)/, 'sala da pessoa anterior limpa ao trocar de alvo');
assert.match(pick, /roomSeqRef\.current \+= 1/, 'leitura de sala em andamento invalidada');
assert.doesNotMatch(panel, /Vínculo do UID 1 precisa de reparo antes do reset/,
  'diagnóstico de vínculo não trava mais o reset da sala do UID 1');
assert.match(panel, /diagnóstico de vínculo NÃO trava o\s*\n?\s*\/\/ reset da sala/,
  'preflight só confere a sessão Google; servidor decide');
assert.match(panel, /data-testid="pn-pick-self-error"/, 'erro do Eu mesmo é visível');
assert.match(panel, /Não consegui carregar seu perfil \(UID 1\) agora/,
  'Eu mesmo sem perfil avisa em vez de silenciar');

/* 6) aguardando a ponte 091, sem fantasma */
for (const [src, label] of [
  [db, 'db'], [feedback, 'feedback'], [roomRules, 'roomRules'],
]) {
  assert.match(src, /aguardando a ponte 091/, `${label} nomeia a ponte 091`);
}
assert.match(db, /ponte091Message\('O aviso global', 'Nada foi enviado\.'\)/, 'anúncio sem ponte não envia');
assert.match(db, /ponte091Message\('O Registro'/, 'Registro sem ponte diz que aguarda');
assert.match(db, /ponte091Message\('O reset de UID', 'Nada foi alterado\.'\)/, 'reset de UID sem ponte não altera');
assert.match(db, /ponte091Message\('Banir só a sala', 'Nada foi banido\.'\)/, 'ban de sala sem ponte não bane');
assert.match(roomRules, /Banir só a sala aguardando a ponte 091/, 'botão de banir sala explica a ponte');
assert.match(feedback, /A fila de feedback aguardando a ponte 091/, 'feedback sem ponte nomeia a ponte');
assert.match(panel, /data-testid="pn-announce-unavailable"/, 'anúncio sem ponte não mostra formulário fantasma');
assert.match(panel, /Sem formulário fantasma: nenhum aviso é enviado/, 'anúncio indisponível é honesto');
assert.match(queue, /unavailable \? \(/, 'fila de feedback sem ponte esconde formulário/fila fantasma');
assert.match(panel, /Registro aguardando a ponte 091: a ação valeu, mas não ficou registrada/,
  'ação sem Registro avisa que não registrou');

console.log('painel-pn-ponte-091-fallbacks OK');
