// Descartar visível no /pn + moderação da engrenagem só staff
// (Gabriel, 2026-12-22): na engrenagem o Dispensar fica no cartão;
// no /pn ele só existia dentro do cartão expandido (sem dica de
// toque) e a fila só carregava ao abrir o painel — "não aparece".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const eu = read('src/components/EuTab.tsx');
const moderation = read('src/components/ModerationPanel.tsx');
const sql = read('supabase/migrations/100_denuncias_so_staff.sql');
const rollback = read('supabase/migrations/100_denuncias_so_staff_rollback.sql');
const fingerprint = read('supabase/migrations/100_fingerprint_somente_leitura.sql');

/* 1) /pn: Punir/Descartar visíveis no cartão pendente fechado */
assert.match(panel, /pn-report-dismiss-open-\$\{r\.id\}/,
  'Descartar visível no cartão fechado da fila do /pn');
assert.match(panel, /pn-report-punish-open-\$\{r\.id\}/,
  'Punir visível no cartão fechado da fila do /pn');
assert.match(panel, /\{!selected && r\.status === 'pendente' && \(/,
  'botões do cartão fechado só em denúncia pendente');
assert.match(panel, /Punir e Descartar ficam no cartão/,
  'texto da fila diz onde os botões ficam');
// Abrir pelo botão cai no mesmo fluxo: prova + motivo + confirmar.
assert.match(panel, /data-testid="pn-report-dismiss"/,
  'Descartar de confirmar continua no cartão aberto');
assert.match(panel, /data-testid="pn-report-reason"/,
  'motivo obrigatório continua no cartão aberto');

/* 2) /pn: fila recarrega ao entrar em Denúncias (não só ao abrir) */
assert.match(panel, /if \(view !== 'reports' \|\| access !== 'full'\) return;\s*void loadReports\(\);/,
  'entrar em Denúncias recarrega a fila');

/* 3) Engrenagem: só oficiais/staff, nunca comum (cliente) */
assert.match(eu, /adminPanelAccess\(profile\.uid\)/,
  'engrenagem decide staff pelo UID, não pela flag isAdmin');
assert.doesNotMatch(eu, /profile\.isAdmin && panelAccess\.access/,
  'flag isAdmin não libera nem esconde a Moderação');
assert.match(eu, /\{panelAccess\.access && \(\s*<button\s*onClick=\{\(\) => openPanelFrom\('settings', 'moderation'\)\}/,
  'item Moderação só com painel ativo conferido');
assert.match(eu, /data-testid="eu-moderation-btn"/, 'item identificável');
assert.match(eu, /panel === 'moderation' && panelAccess\.access/,
  'tela de moderação só monta com acesso');
assert.match(moderation, /if \(!panelAccess\.access\) return;/,
  'comum/painel retirado nem busca a fila na nuvem');
assert.match(moderation, /useState<Report\[\]>\(\[\]\)/,
  'fila não nasce da cópia local antes de confirmar staff');
assert.match(moderation, /const canDecide = panelAccess\.access === 'full'/,
  'decidir continua só do painel completo (staff 4–50 lê)');

/* 4) Servidor (ponte 100, não aplicada): leitura e decisão */
assert.match(sql, /falou_is_verified_staff\(50\)[\s\S]{0,120}falou_my_uid\(\) = reporter_uid/,
  'leitura só staff verificada ou o próprio denunciante');
const policy = sql.slice(sql.indexOf('create policy "reports select"'),
  sql.indexOf('-- Status continua'));
assert.doesNotMatch(policy, /falou_uid_linked/,
  'cláusula que vazava para comum/anônimo saiu da política');
assert.match(sql, /falou_verified_actor_uid\(3\)/,
  'decidir pelo caminho antigo é só painel completo');
assert.match(sql, /p_status not in \('analisada', 'dispensada'\)/,
  'nunca reabre denúncia decidida');
assert.match(sql, /report\.target_uid = actor_uid/,
  'ninguém decide a própria denúncia no servidor');
assert.match(sql, /actor_uid <> 1 and report\.target_uid <= 3/,
  'contra UID 1–3 só o UID 1 decide no servidor');
assert.match(sql, /report\.status <> 'pendente'/,
  'só sai de pendente no servidor');
assert.match(sql, /decision_reason[\s\S]{0,200}intocada/,
  'com a 091 aplicada, a RPC auditada não é rebaixada');
assert.match(rollback, /contenção/i, 'rollback nomeado como contenção');
assert.match(fingerprint, /SOMENTE LEITURA/, 'fingerprint é só leitura');
assert.doesNotMatch(fingerprint, /\b(insert|update|delete|drop|create|alter)\b/i,
  'fingerprint não altera nada');

console.log('painel-descartar-visivel-moderacao-staff: ok');
