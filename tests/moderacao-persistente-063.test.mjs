// Moderação persistente da sala (063): cliente chama
// room_admin_set / room_mute_set / room_blacklist_set com fallback
// pré-063 (fio/local), sincroniza admins/mutados/lista negra ao
// entrar e pelo Realtime, UID 1 imune em toda camada e silenciar
// é só o microfone (não desce da cadeira). Teste estático de
// contrato, no padrão do projeto (sem banco de produção).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const db = read('src/lib/db.ts');
const roomView = read('src/components/RoomView.tsx');
const token = read('api/livekit-token.ts');
const m063 = read('supabase/migrations/063_sala_rpc_moderacao_persistida.sql');
const rollback = read('supabase/migrations/063_sala_rpc_moderacao_persistida_rollback.sql');
const m065 = read('supabase/migrations/065_economia_com_prova.sql');
const m073 = read('supabase/migrations/073_pk_servidor_presente_por_destinatario.sql');

// --- cliente chama as três RPCs, com os argumentos do contrato ---
for (const [fn, rpc] of [
  ['roomAdminSet', 'room_admin_set'],
  ['roomMuteSet', 'room_mute_set'],
  ['roomBlacklistSet', 'room_blacklist_set'],
]) {
  assert.match(db, new RegExp(`export async function ${fn}\\(`), `db exporta ${fn}`);
  assert.match(db, new RegExp(`roomModerationRpc\\('${rpc}'`), `${fn} chama ${rpc}`);
}
assert.match(db, /p_admin: admin/);
assert.match(db, /p_minutes: muted \? 0 : null/, 'mute até desmutar; null desmuta');
assert.match(db, /p_hours: banned \?/, 'banimento leva o prazo da tela ao servidor');

// Fallback pré-063: missing/unverified = 'legacy' (fio/local de
// hoje, sem erro); recusa de regra = 'refused', nunca fingir sucesso.
assert.match(db, /export type RoomModerationPersistResult = 'server' \| 'legacy' \| 'refused'/);
const rpcHelper = db.slice(db.indexOf('async function roomModerationRpc'), db.indexOf('export async function roomAdminSet'));
assert.match(rpcHelper, /rpc\.status === 'ok'\) return 'server'/);
assert.match(rpcHelper, /rpc\.status === 'refused'/);
assert.match(rpcHelper, /return 'legacy'/);

// UID 1 imune já no cliente: nenhuma das três chama o servidor.
for (const fn of ['roomAdminSet', 'roomMuteSet', 'roomBlacklistSet']) {
  const body = db.slice(db.indexOf(`export async function ${fn}(`));
  assert.match(body.slice(0, 600), /if \(isAppOwner\(targetUid\)\) return 'refused'/, `${fn} barra UID 1`);
}

// --- tela liga cada ação ao espelho persistido ---
assert.match(roomView, /db\.roomAdminSet\(room\.code, uid, makingAdmin\)/);
assert.match(roomView, /db\.roomBlacklistSet\(room\.code, uid, true, hours\)/);
assert.match(roomView, /db\.roomBlacklistSet\(room\.code, uid, false\)/);
assert.match(roomView, /db\.roomMuteSet\(room\.code, p\.meta\.uid, true\)/, 'mutar todos persiste');
assert.match(roomView, /db\.roomMuteSet\(room\.code, target\.meta\.uid, muted\)/, 'silenciar/desmutar persiste');
// Recusa do servidor avisa; legado pré-063 não assusta ninguém.
assert.match(roomView, /r === 'refused'/);
assert.match(roomView, /não foi salvo no servidor/);
// Nomear admin: UID 1 e o próprio dono fora da lista nomeada.
assert.match(roomView, /if \(isAppOwner\(uid\) \|\| uid === profile\.uid\)/);

// --- sincronização: carga ao entrar + Realtime, mesclando ---
assert.match(db, /export async function fetchRoomModeration\(/);
assert.match(db, /from\('room_admins'\)\.select\('uid'\)/);
assert.match(db, /from\('room_mutes'\)\.select\('uid,muted_until'\)/);
assert.match(db, /from\('room_blacklist'\)\.select\('uid,banned_until'\)/);
assert.match(db, /export function subscribeRoomModeration\(/);
for (const table of ['room_admins', 'room_mutes', 'room_blacklist']) {
  assert.ok(db.includes(`'${table}'`), `realtime escuta ${table}`);
}
assert.match(roomView, /db\.fetchRoomModeration\(roomId\)/);
assert.match(roomView, /db\.subscribeRoomModeration\(roomId/);
// União, nunca substituição: vazio pré-064 não apaga estado conhecido.
assert.match(roomView, /mergeBlacklist\(blacklistRef\.current, mod\.blacklist, false, Date\.now\(\), Boolean\(room\.officialKind\)\)/); // porte 101: parâmetro official
assert.match(roomView, /mergeMutedUids\(mutedRef\.current, mod\.mutedUids, false, Boolean\(room\.officialKind\)\)/); // porte 101
assert.match(roomView, /\[\.\.\.new Set\(\[\.\.\.cur, \.\.\.mod\.adminUids\]\)\]/);
// Banido no servidor é barrado ao sincronizar (outro aparelho/sem dono).
assert.match(roomView, /isBlacklisted\(next, profile\.uid, Date\.now\(\), Boolean\(room\.officialKind\)\)\s+&& !isRoomOwnerRef\.current && !isAppOwner\(profile\.uid\)/); // porte 101

// --- semântica do silenciar: só microfone, sem derrubar ---
const muteSet = m063.slice(m063.indexOf('create or replace function public.room_mute_set'), m063.indexOf('create or replace function public.room_blacklist_set'));
assert.doesNotMatch(muteSet, /seat = null/, 'room_mute_set não desce ninguém');
assert.match(muteSet, /p_minutes = 0 then null/, '0 = até desmutar');
assert.match(muteSet, /p_target_uid = 1/, 'UID 1 não pode ser silenciado');
assert.match(m063, /SEMÂNTICA DO SILENCIAR/);
// Mutado pode sentar e escrever: seat_take/chat não barram mute
// (quem trava a publicação é o token: sentado e não mutado).
assert.doesNotMatch(m063, /Você está silenciado nesta sala/);
assert.match(token, /entry\.seated && !entry\.muted/, 'token trava mic de mutado sentado');

// --- lista negra com prazo, coerente em toda camada ---
assert.match(m063, /banned_until timestamptz/);
assert.match(m063, /p_hours integer default null/);
assert.match(m063, /room_blacklist_set\(text, bigint, boolean, integer\)/);
assert.match(rollback, /drop function if exists public\.room_blacklist_set\(text, bigint, boolean, integer\)/);
const canEnter = m063.slice(m063.indexOf('falou_room_can_enter'), m063.indexOf('falou_room_can_read'));
assert.match(canEnter, /b\.banned_until is null/, 'can_enter respeita o prazo');
assert.match(token, /select\('uid,banned_until'\)/, 'token respeita o prazo');
assert.match(token, /blackError/, 'token tem fallback pré-063');
for (const [name, sql] of [['065', m065], ['073', m073]]) {
  assert.match(sql, /bl\.banned_until is null or bl\.banned_until > now\(\)/, `${name} ignora banimento vencido`);
}
// UID 1 e dono fora da lista negra no servidor.
const blacklistSet = m063.slice(m063.indexOf('create or replace function public.room_blacklist_set'), m063.indexOf('create or replace function public.room_admin_set'));
assert.match(blacklistSet, /p_target_uid = 1 or r\.owner_uid = p_target_uid/);
// Admin nomeado: UID 1 não entra; só dono/UID 1 nomeia.
const adminSet = m063.slice(m063.indexOf('create or replace function public.room_admin_set'), m063.indexOf('create or replace function public.room_settings_set'));
assert.match(adminSet, /p_target_uid = 1/);
assert.match(adminSet, /r\.owner_uid <> me and me <> 1/);

// Realtime das tabelas de moderação entra na 063.
assert.match(m063, /alter publication supabase_realtime add table public\.%I/);
assert.match(m063, /'room_admins', 'room_mutes', 'room_blacklist', 'room_seat_locks'/);

console.log('moderacao-persistente-063: OK');
