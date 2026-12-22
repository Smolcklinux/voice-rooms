// Painel refinado aprovado (84/100, Gabriel 2026-12-16 23:17) +
// checklist do validador separado + aviso global (23:21).
// Nada aqui envia/pune de verdade: é conferência de código e migração.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const css = read('src/admin-panel.css');
const db = read('src/lib/db.ts');
const app = read('src/App.tsx');
const bubble = read('src/components/GlobalAnnouncementBubble.tsx');
const announcements = read('src/lib/announcements.ts');
const sql = read('supabase/migrations/069_painel_refinado_enviar.sql');
const rollback = read('supabase/migrations/069_painel_refinado_enviar_rollback.sql');

/* navegação inferior + Enviar central elevado com diamante */
for (const label of ['Hoje', 'Denúncias', 'Enviar', 'Pessoas', 'Registro']) {
  assert.match(panel, new RegExp(`<span>${label}</span>`), `nav inferior tem ${label}`);
}
assert.match(panel, /pn-nav-send-circle[\s\S]{0,120}name="gem"/, 'Enviar central com diamante');
assert.match(css, /\.pn-nav-send-circle \{[^}]*margin-top: -30px/, 'Enviar elevado');
assert.match(panel, /Começar um envio/, 'cartão Enviar no Hoje');
assert.match(css, /\.pn-main \{ padding-bottom: 118px; \}/, 'respiro inferior: nada sob a barra');

/* Voltar ao app em todas + voltar do celular + folha sair sem enviar */
assert.match(panel, /data-testid="pn-exit"[\s\S]{0,200}Voltar ao app/, 'Voltar ao app rotulado no topo');
assert.match(panel, /useBackClose\(\s*true,/, 'voltar do celular fecha pela pilha única');
assert.match(panel, /'painel-pn'/, 'painel é camada da pilha única do voltar');
assert.match(panel, /Sair sem enviar\?/, 'folha sair sem enviar');
assert.match(panel, /Nada foi enviado ainda/, 'folha diz que nada saiu');
assert.doesNotMatch(panel, /Ir para o Planeta|Ir para a minha sala/,
  'sem tela intermediária de saída');

/* passos 1-2-3 + aba Moldura/Cristais */
assert.match(panel, /1 Pessoa · 2 Escolher · 3 Conferir/, 'passos numerados visíveis');
assert.match(panel, /data-testid="pn-kind-frame"/, 'aba Moldura');
assert.match(panel, /data-testid="pn-kind-crystals"/, 'aba Cristais sem perder a pessoa');

/* busca: chips, pet/saldo, ID exato, banido travado, imune, autoenvio */
for (const mode of ['id', 'name', 'email', 'recent']) {
  assert.match(panel, new RegExp(`id: '${mode}'`), `chip de busca ${mode}`);
}
assert.match(panel, /pet \{petName\(c\.petId\)\}/, 'resultado mostra o pet');
assert.match(panel, /saldo \$\{fmtNum\(snap\.crystalsBalance\)\} cristais/, 'resultado mostra saldo');
assert.match(panel, /visible = visible\.filter\(\(c\) => c\.uid === q\)/, 'ID exato só aquela pessoa');
assert.match(panel, /Banido — envio travado até desbanir/, 'banido marcado e travado');
assert.match(panel, /Imune — ninguém pune, silencia ou bloqueia/, 'cartão UID 1 imune');
assert.match(panel, /Autoenvio recusado/, 'autoenvio recusado na tela');
assert.match(sql, /Autoenvio recusado/, 'autoenvio recusado no servidor');
assert.match(sql, /envio fica travado até desbanir/, 'banido travado no servidor');
assert.match(panel, /nome parecido não é a mesma pessoa/, 'aviso anti-troca');

/* grade agrupada, Oficial trancada p/ 2/3, Já possui, outro pet, prazo */
for (const group of ['Constelações do Pet', 'Só do painel', 'Oficial', 'Outras molduras do catálogo']) {
  assert.match(panel, new RegExp(`title: '${group}'`), `grupo ${group}`);
}
assert.match(panel, /officialLocked = \(item\.id === 'frame-oficial' \|\| item\.id === 'frame-selo-oficial'\) && me\.uid !== '1'/,
  'Oficial visível e trancada para UID 2/3');
assert.match(panel, /'Já possui'/, 'estado Já possui');
assert.match(panel, /ownedFrameIds\.includes\(item\.id\)/, 'posse vem do snapshot do servidor');
assert.match(panel, /é de outro pet/, 'alerta Constelação de outro pet');
assert.match(panel, /useState<number \| undefined>\(31\)/, 'prazo padrão 31 dias (30 recusado na v1 058)');
assert.match(panel, /permanente por regra — sem seletor de prazo/, 'Única/Oficial sem seletor');
assert.match(sql, /effective_days not in \(1, 3, 7, 30, 31\)/, 'servidor aceita 30 dias');
assert.match(panel, /Dar recompensa de primeiro usuário/, 'recompensa com botão próprio');

/* cristais: saldo antes/depois, motivo, dupla confirmação, idempotência */
assert.match(panel, /Saldo dela agora/, 'saldo antes');
assert.match(panel, /Saldo dela depois/, 'saldo depois');
assert.match(panel, /No extrato dela aparece[\s\S]{0,80}Fallou/, 'extrato como Fallou');
assert.match(panel, /SEND_REASONS = \['Recompensa', 'Evento', 'Correção', 'Outro'\]/, 'motivo em chips');
assert.match(panel, /Confirmação dupla/, 'dupla confirmação');
assert.match(panel, /confere ✓/, 'digitar o valor confere');
assert.match(panel, /\(now - startRef\.current\) \/ 2000/, 'segurar 2 segundos');
assert.match(panel, /pn-hold-fill/, 'progresso do segurar visível');
assert.match(panel, /idempotencyKey: grantKey\(/, 'chave de idempotência no envio');
assert.match(sql, /on conflict \(idempotency_key\)/, 'servidor não duplica com a mesma chave');
assert.match(sql, /admin_create_grant_v2/, 'RPC de envio v2');
assert.match(db, /admin_create_grant_v2/, 'cliente liga na RPC v2');
assert.match(panel, /Não foi aplicado/, 'erro em tela própria');
assert.match(panel, /Conferir o Registro/, 'erro manda conferir o Registro');

/* permissões desenhadas trancadas */
assert.match(panel, /Enviar trancado para a staff/, 'staff vê Enviar trancado');
assert.match(panel, /Denúncias trancadas para a staff/, 'staff vê Denúncias trancadas');
assert.match(panel, /Registro trancado para a staff/, 'staff vê Registro trancado');
assert.match(panel, /Cristais trancados para UID 2 e 3/, 'UID 2/3 veem cristais trancados');
assert.match(sql, /falou_verified_actor_uid\(3\)/, 'servidor: painel completo 1-3');
assert.match(sql, /actor_uid <> 1[\s\S]{0,120}Distribuir diamantes é só do UID 1/,
  'servidor: cristais só UID 1');

/* denúncias dentro do painel com punição de verdade */
assert.match(panel, /data-testid="pn-report-punish"/, 'botão Punir na fila');
assert.match(panel, /data-testid="pn-report-dismiss"/, 'botão Descartar na fila');
assert.match(panel, /Motivo da decisão \(obrigatório\)/, 'motivo da decisão obrigatório');
assert.match(panel, /Prova/, 'prova da denúncia na tela');
assert.match(db, /admin_decide_report/, 'cliente liga na decisão do servidor');
assert.match(sql, /admin_set_ban\(/, 'punir é ban de verdade na mesma transação');
assert.match(sql, /decision_reason = clean_reason/, 'motivo da decisão gravado');
assert.match(sql, /UID 1 é imune/, 'denúncia não pune o UID 1');

/* Registro/auditoria */
assert.match(panel, /Quem fez o quê, com motivo\. Nada se apaga\./, 'Registro em linguagem do dono');
assert.match(sql, /create table if not exists public\.admin_audit_log/, 'tabela de auditoria');
assert.match(sql, /admin_panel_audit/, 'RPC do Registro');
assert.match(sql, /union all[\s\S]{0,900}from public.admin_grants g/, 'envios entram no Registro');
assert.match(panel, /auditNote\('ban'/, 'ban grava no Registro');
assert.match(panel, /auditNote\('photo_remove'/, 'remoção de foto grava no Registro');

/* snapshot saldo/posse */
assert.match(sql, /admin_panel_snapshots/, 'RPC de snapshot');
assert.match(sql, /case when actor_uid = 1[\s\S]{0,120}w\.crystals/,
  'saldo só sai para o UID 1');
assert.match(db, /getAdminUserSnapshots/, 'cliente lê snapshot');

/* aviso global: painel com prévia/horário/duração/confirmação */
assert.match(panel, /Aviso global/, 'aviso global no painel');
assert.match(panel, /Prévia — é assim que todo mundo vê/, 'prévia do aviso');
assert.match(panel, /Agendar horário/, 'horário agendado');
assert.match(panel, /Duração da bolha/, 'duração do aviso');
assert.match(panel, /Confirmar aviso para todo o app\?/, 'confirmação antes de enviar');
assert.match(panel, /Cancelar aviso/, 'cancelar aviso');
assert.match(sql, /create table if not exists public\.global_announcements/, 'tabela de avisos');
assert.match(sql, /admin_create_announcement/, 'RPC criar aviso');
assert.match(sql, /active_announcements/, 'RPC avisos ativos');
assert.match(sql, /admin_cancel_announcement/, 'RPC cancelar aviso');
assert.match(sql, /announcement_create/, 'quem enviou fica no Registro');
assert.match(db, /createGlobalAnnouncement/, 'cliente cria aviso pelo servidor');

/* bolha global em todas as telas/salas, fechar local, expiração */
assert.equal((app.match(/<GlobalAnnouncementBubble/g) ?? []).length, 2,
  'bolha montada na sala e no lobby');
assert.match(bubble, /data-testid="global-announcement-bubble"/, 'bolha global');
assert.match(bubble, /Fechar aqui não apaga para os outros/, 'fechar é só neste aparelho');
assert.match(announcements, /dismissed/, 'fechamento guardado por usuário/aparelho');
assert.match(bubble, /current\.expiresAt - Date\.now\(\)/, 'expiração automática na hora');
assert.match(announcements, /subscribeAnnouncementPings/, 'ping Realtime manda reconferir');
assert.match(bubble, /30_000/, 'polling de reserva a cada 30s');

assert.match(rollback, /drop table if exists public\.global_announcements/, 'rollback do aviso');
assert.match(rollback, /drop table if exists public\.admin_audit_log/, 'rollback da auditoria');

console.log('painel-refinado-enviar-aviso-global OK');
