// Bloqueios do validador do lote painel /pn (2026-12-22) — conferência
// de código/SQL, sem publicar nem aplicar nada:
// 1) 091 transacional de verdade (um begin, um commit no fim);
// 2) admin_set_report_status apertada na 091 + fingerprint, e o
//    Eu -> Moderação decide por admin_decide_report quando presente;
// 3) Registro aceita room_delete, sem auditoria dupla no ban de sala;
// 4) cache "RPC ausente" (v2) expira e reconfere;
// 5) Selo Oficial só o UID 1 envia, também no cliente.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lote = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const sql = lote('sql/091_ponte_painel_pn.sql');
const fingerprint = lote('sql/091_fingerprint_producao_somente_leitura.sql');
const rollback = lote('sql/091_ponte_painel_pn_rollback.sql');
const panel = read('src/components/AdminPanel.tsx');
const moderation = read('src/components/ModerationPanel.tsx');
const db = read('src/lib/db.ts');
const reports = read('src/lib/reports.ts');
const serverRpc = read('src/lib/serverRpc.ts');

/* 1) transação única */
assert.equal((sql.match(/^begin;$/gm) ?? []).length, 1, 'um begin só');
assert.equal((sql.match(/^commit;$/gm) ?? []).length, 1, 'um commit só, no fim');
assert.ok(sql.trimEnd().endsWith('commit;'), 'commit é a última linha');
assert.doesNotMatch(sql, /^rollback;$/m, 'sem rollback solto no meio');

/* 2) status antigo apertado + fingerprint + Eu via decide */
const statusFn = sql.slice(
  sql.indexOf('create or replace function public.admin_set_report_status'),
  sql.indexOf('-- ===== F. Registro'),
);
assert.match(statusFn, /falou_verified_actor_uid\(3\)/, 'só painel completo verificado');
assert.doesNotMatch(statusFn, /falou_verified_actor_uid\(50\)/, 'staff 4-50 fora');
assert.match(statusFn, /p_status not in \('analisada', 'dispensada'\)/, 'nunca reabre para pendente');
assert.match(statusFn, /report\.status <> 'pendente'/, 'nunca redecide');
assert.match(statusFn, /Só o UID 1 decide denúncia contra UID 1, 2 ou 3/, 'hierarquia 1-3');
assert.match(statusFn, /Você não decide denúncia contra você mesmo/, 'sem autodecisão');
assert.match(statusFn, /decided_by = actor_uid, decided_at = now\(\)/, 'grava quem/quando');
assert.match(statusFn, /falou_admin_audit\(\s*\n?\s*actor_uid, 'report_status'/, 'audita no Registro');
assert.match(fingerprint, /'admin_set_report_status'/, 'fingerprint lê a função antiga');
assert.match(sql, /\('public\.admin_set_report_status\(uuid,text\)', 'falou_verified_actor_uid\('\)/,
  'precondição conhece a variante antiga/apertada');
assert.match(rollback, /admin_set_report_status NÃO é revogada nem reaberta/,
  'contenção mantém a forma apertada, sem reabrir o furo');
assert.match(moderation, /decideReport\(\{/, 'Eu decide pelo caminho do painel');
assert.doesNotMatch(moderation, /setReportStatus|admin_set_report_status/,
  'Eu não troca só o status');
assert.match(reports, /db\.decideReportOnCloud\(/, 'reports liga no decide (091 quando presente)');
assert.match(db, /isRpcKnownMissing\('admin_decide_report'\)\) return decideFallback\(\)/,
  'sem a 091, fallback antigo continua');
assert.doesNotMatch(db, /export async function updateReportStatusOnCloud/,
  'sem função cliente de só-status');

/* 3) room_delete no Registro, sem auditoria dupla */
assert.match(sql, /when 'room_delete' then 'UID ' \|\| actor_uid \|\| ' apagou a sala de UID '/,
  'record_action aceita room_delete');
assert.match(panel, /auditNote\('room_delete', target\.uid\)/, 'cliente registra apagar sala');
assert.doesNotMatch(panel, /auditNote\('room_ban'|auditNote\('room_unban'/,
  'ban/desbanir sala não audita em dobro pelo cliente');
assert.match(sql, /actor, 'room_ban', p_owner_uid/, 'servidor audita ban de sala');
assert.match(sql, /actor, 'room_unban', p_owner_uid/, 'servidor audita desbanir sala');

/* 4) cache de ausência expira e reconfere */
assert.match(serverRpc, /export const RPC_MISSING_TTL_MS = 60_000/, 'validade de 60s');
assert.match(serverRpc, /const knownMissing = new Map<string, number>\(\)/, 'ausência com carimbo');
assert.match(serverRpc, /Date\.now\(\) - markedAt >= RPC_MISSING_TTL_MS[\s\S]{0,80}knownMissing\.delete\(name\);\s*\n\s*return false;/,
  'expirada, reconfere no servidor (v2 aplicada com app aberto vale)');
assert.doesNotMatch(serverRpc, /const knownMissing = new Set/, 'sem ausência eterna na sessão');

/* 5) Selo Oficial só UID 1 no cliente */
assert.match(db, /input\.itemId === 'frame-oficial' \|\| input\.itemId === 'frame-selo-oficial'[\s\S]{0,60}input\.createdBy !== '1'/,
  'createAdminGrant trava Oficial e Selo Oficial para UID 2/3');
assert.match(panel, /const officialLocked = \(item\.id === 'frame-oficial' \|\| item\.id === 'frame-selo-oficial'\) && me\.uid !== '1'/,
  'grade trava o Selo Oficial para UID 2/3');
assert.match(panel, /items: grantableFrames\.filter\(\(i\) => i\.id === 'frame-oficial' \|\| i\.id === 'frame-selo-oficial'\)/,
  'Selo Oficial mora no grupo Oficial (só UID 1 envia)');
assert.match(sql, /p_item_id in \('frame-oficial','frame-selo-oficial'\) and actor_uid <> 1/,
  'servidor já travava os dois (cliente agora igual)');

console.log('painel-pn-bloqueios-validador OK');
