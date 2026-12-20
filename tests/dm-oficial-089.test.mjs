import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/089_dm_oficial_rls_minima.sql', 'utf8');
const contencao = readFileSync('supabase/migrations/089_dm_oficial_rls_minima_rollback.sql', 'utf8');
const fingerprint = readFileSync('supabase/migrations/089_fingerprint_producao_somente_leitura.sql', 'utf8');
const db = readFileSync('src/lib/db.ts', 'utf8');
const msg = readFileSync('src/components/Mensagem.tsx', 'utf8');
const panel = readFileSync('src/components/AdminPanel.tsx', 'utf8');
const exportData = readFileSync('src/lib/exportData.ts', 'utf8');
const social = readFileSync('src/lib/social.ts', 'utf8');

for (const [name, content] of [['089', sql], ['contenção', contencao], ['fingerprint', fingerprint]]) {
  assert.ok(!content.includes('\\'), `${name} sem backslash`);
  assert.doesNotMatch(content, /(^|[^A-Za-z])E'/, `${name} sem E'' desnecessário`);
}

// Servidor: oficial só UID 1 verificado, participante lê, delete fechado.
assert.match(sql, /falou_verified_actor_uid\(1\)\) = 1/, 'oficial só UID1 verificado');
assert.doesNotMatch(sql, /falou_my_uid\(\) > 3/, 'sem oficial/clear para UID 1-3 por my_uid');
assert.match(sql, /falou_verified_actor_uid\(3\) is distinct from NEW\.from_uid/,
  'anúncio/painel assinado 2-3 só com verified actor (nunca oficial/clear)');
assert.match(sql, /falou_my_uid\(\)\) in \(from_uid, to_uid\)/, 'select só participante');
assert.match(sql, /"direct_messages delete"[\s\S]*?using \(false\)/, 'delete direto fechado');
assert.match(sql, /revoke all on table public\.direct_messages from public, anon, authenticated/,
  'grants revogados antes do grant estreito');
assert.match(sql, /grant select \(id, from_uid, to_uid, text, audio_url,/,
  'grant select por coluna');
assert.match(sql, /grant update \(read_at\)/, 'update só read_at');
assert.doesNotMatch(sql, /grant select, insert, update on table/,
  'sem grant amplo de tabela para cliente');
assert.match(sql, /falou_dm_sender_banned/, 'banido vigente não envia (helper)');
assert.match(sql, /Conta banida não envia mensagem/, 'banido não envia DM');
assert.match(sql, /falou_protect_dm_kind/, 'kind/megaphone_key congelados');
assert.match(sql, /grant de coluna divergente/, 'pós-condição de grants exatos');
assert.match(sql, /delete_dm_conversation[\s\S]*?p_other_uid = 0/, 'RPC apagar recusa oficial');
assert.match(sql, /admin_clear_official[\s\S]*?falou_verified_actor_uid\(1\) is distinct from 1/,
  '/clear só UID1 verificado');
assert.match(sql, /variante desconhecida|colunas desconhecidas|política desconhecida/,
  'fingerprint aborta em variante desconhecida');
assert.match(contencao, /with check \(false\)/, 'contenção congela escrita');
assert.doesNotMatch(contencao, /using \(true\)/, 'contenção não reabre leitura');
assert.match(fingerprint, /begin transaction read only/, 'fingerprint somente-leitura');
assert.doesNotMatch(fingerprint, /select \* from public\.direct_messages|p\.email|profiles\.email/,
  'fingerprint sem conteúdo de mensagem nem e-mail');

// Cliente mínimo: oficial só UID 1; UID 2-3 assinado como ele mesmo.
assert.match(db, /resolveActorUid\(opts\.actorUid\) !== '1'/, 'db oficial só UID1');
assert.doesNotMatch(db, /officialActorCache/, 'cache de painel 1-3 removido do oficial');
assert.match(msg, /asOfficial \? OFFICIAL_UID : profile\.uid/, 'anúncio 2-3 como próprio UID');
assert.doesNotMatch(msg, /sendDirectMessage\(OFFICIAL_UID, u, announcement/,
  'fan-out assinado não usa from_uid 0');
assert.match(panel, /me\.uid === '1'[\s\S]*?sendDirectMessage\(OFFICIAL_UID/,
  'painel oficial só UID1');
assert.match(panel, /sendDirectMessage\(me\.uid, toUid/, 'painel 2-3 avisa assinado');


// Enxertos finais no cliente: sem fallback direto, export próprio,
// anúncio/painel 2-3 verificado, mensagem honesta sem vínculo.
assert.doesNotMatch(db, /dmDeleteRpcMissing/, 'sem fallback de delete direto');
assert.doesNotMatch(db, /from\('direct_messages'\)\s*\.delete\(\)/,
  'cliente nunca deleta direto na tabela');
assert.match(db, /canSendSignedStaffMessage/, 'gate cliente anúncio/painel 2-3');
assert.match(db, /DM_UNLINKED_MESSAGE/, 'mensagem honesta sem vínculo');
assert.match(db, /Vincule sua conta para usar mensagens na nuvem/,
  'texto honesto sem vínculo');
assert.match(msg, /canSendSignedStaffMessage\(profile\.uid\)/,
  'anúncio assinado confere verified actor');
assert.match(msg, /checkDmCloudSession/, 'conversa avisa sessão sem vínculo');
assert.match(panel, /canSendSignedStaffMessage\(me\.uid\)/,
  'aviso de painel 2-3 confere verified actor');
assert.match(social, /fallou:dm-unlinked/, 'falha sem vínculo anunciada à tela');
assert.match(exportData, /canalFallouOficialRecebido/, 'export oficial recebido próprio');
assert.match(exportData, /canalFallouOficialEnviado/, 'export oficial enviado do UID1');
assert.match(exportData, /n === 1/, 'export oficial enviado só busca para UID1');
assert.doesNotMatch(exportData, /direct_messages'\)\.select\('\*'\)/,
  'export sem select * em DM (grants por coluna)');

console.log('dm-oficial-089: ok');
