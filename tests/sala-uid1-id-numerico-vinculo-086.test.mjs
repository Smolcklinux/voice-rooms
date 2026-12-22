import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  classifyPanelRpcError,
  isNumericRoomCode,
  panelRpcErrorMessage,
  roomPanelDecision,
} from '../src/lib/roomPanelRules.ts';
import {
  identityPreflight,
  isTerminalVoiceReason,
  voiceReasonForCode,
  voiceTokenErrorMessage,
} from '../src/lib/voiceIdentity.ts';
import {
  linkRepairDecision,
  unconfirmedTestActorAllowed,
} from '../api/_server.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const m086 = read('supabase/migrations/086_ponte_id_sala_numerico_uid1.sql');
const m086rb = read('supabase/migrations/086_ponte_id_sala_numerico_uid1_rollback.sql');
const m063 = read('supabase/migrations/063_sala_rpc_moderacao_persistida.sql');
const m066 = read('supabase/migrations/066_privacidade_painel_abuso_upload.sql');
const m066rb = read('supabase/migrations/066_privacidade_painel_abuso_upload_rollback.sql');
const m074 = read('supabase/migrations/074_id_sala_numerico_banir_sala.sql');
const m074rb = read('supabase/migrations/074_id_sala_numerico_banir_sala_rollback.sql');
const roteiro = read('docs/roteiro-publicacao-cliente-migracoes-061-079.md');
const panel = read('src/components/AdminPanel.tsx');
const db = read('src/lib/db.ts');
const app = read('src/App.tsx');
const eu = read('src/components/EuTab.tsx');
const roomsApi = read('src/lib/roomsApi.ts');
const tokens = read('src/lib/voice-sdk/tokens.ts');
const sdk = read('src/lib/voice-sdk/index.ts');
const auth = read('src/lib/auth.ts');
const server = read('api/_server.ts');
const livekit = read('api/livekit-token.ts');

const ctx = (meUid, targetUid, extra = {}) => ({
  meUid,
  targetUid,
  numericIdReady: true,
  roomBanReady: true,
  targetRoomBanned: false,
  targetRoomExists: true,
  ...extra,
});

// ---------- matriz cliente (espelho do servidor 086) ----------

test('reset ID: alvo 1 só ele mesmo; alvo 2/3 só UID 1; comum 1-3', () => {
  assert.equal(roomPanelDecision('reset-id', ctx('1', '1')).allowed, true);
  assert.equal(roomPanelDecision('reset-id', ctx('2', '1')).allowed, false);
  assert.equal(roomPanelDecision('reset-id', ctx('3', '1')).allowed, false);
  assert.equal(roomPanelDecision('reset-id', ctx('1', '2')).allowed, true);
  assert.equal(roomPanelDecision('reset-id', ctx('2', '3')).allowed, false);
  assert.equal(roomPanelDecision('reset-id', ctx('3', '2')).allowed, false);
  assert.equal(roomPanelDecision('reset-id', ctx('2', '100000')).allowed, true);
  assert.equal(roomPanelDecision('reset-id', ctx('4', '100000')).allowed, false);
});

test('reset ID sem ponte 086 fica desabilitado explicado (nunca letras)', () => {
  const d = roomPanelDecision('reset-id', ctx('1', '1', { numericIdReady: false }));
  assert.equal(d.allowed, false);
  assert.match(d.reason, /ponte 086/);
  assert.match(d.reason, /letras/);
  const pending = roomPanelDecision('reset-id', ctx('1', '1', { numericIdReady: null }));
  assert.equal(pending.allowed, false);
});

test('apagar sala: alvo 1 ninguém; alvo 2/3 só UID 1; comum 1-3', () => {
  assert.equal(roomPanelDecision('delete-room', ctx('1', '1')).allowed, false);
  assert.equal(roomPanelDecision('delete-room', ctx('1', '2')).allowed, true);
  assert.equal(roomPanelDecision('delete-room', ctx('2', '3')).allowed, false);
  assert.equal(roomPanelDecision('delete-room', ctx('3', '100000')).allowed, true);
});

test('banir sala: alvo 1 ninguém, própria sala ninguém, pré-074 indisponível', () => {
  assert.equal(roomPanelDecision('ban-room', ctx('1', '1')).allowed, false);
  assert.equal(roomPanelDecision('ban-room', ctx('2', '2')).allowed, false);
  assert.equal(roomPanelDecision('ban-room', ctx('1', '2')).allowed, true);
  assert.equal(roomPanelDecision('ban-room', ctx('2', '3')).allowed, false);
  assert.equal(roomPanelDecision('ban-room', ctx('2', '100000')).allowed, true);
  const pre = roomPanelDecision('ban-room', ctx('1', '100000', { roomBanReady: false }));
  assert.equal(pre.allowed, false);
  assert.match(pre.reason, /ponte 091/);
  const already = roomPanelDecision('ban-room', ctx('1', '100000', { targetRoomBanned: true }));
  assert.equal(already.allowed, false);
  const unknown = roomPanelDecision('ban-room', ctx('1', '100000', { targetRoomBanned: null }));
  assert.equal(unknown.allowed, false);
});

test('desbanir: alvo 1 nunca; só sala sabidamente banida; pré-074 explicado', () => {
  const banned = { targetRoomBanned: true };
  assert.equal(roomPanelDecision('unban-room', ctx('1', '1', banned)).allowed, false);
  assert.equal(roomPanelDecision('unban-room', ctx('1', '2', banned)).allowed, true);
  assert.equal(roomPanelDecision('unban-room', ctx('2', '3', banned)).allowed, false);
  assert.equal(roomPanelDecision('unban-room', ctx('2', '100000', banned)).allowed, true);
  assert.equal(roomPanelDecision('unban-room', ctx('1', '100000')).allowed, false);
  assert.equal(
    roomPanelDecision('unban-room', ctx('1', '100000', { targetRoomBanned: null })).allowed,
    false,
  );
  const pre = roomPanelDecision('unban-room', ctx('1', '1', { roomBanReady: false, ...banned }));
  assert.equal(pre.allowed, false);
  assert.match(pre.reason, /ponte 091/);
});

test('ID numérico e classificação de erro RPC sem achatar', () => {
  assert.equal(isNumericRoomCode('123456'), true);
  assert.equal(isNumericRoomCode('V2KZNM'), false);
  assert.equal(isNumericRoomCode('12345'), false);
  assert.equal(
    classifyPanelRpcError('Could not find the function public.admin_ban_room in the schema cache'),
    'missing-migration',
  );
  assert.equal(classifyPanelRpcError('Sessão verificada necessária'), 'session-link');
  assert.equal(
    classifyPanelRpcError('Só o próprio UID 1, com a sessão confirmada do dono, reseta'),
    'hierarchy',
  );
  assert.equal(classifyPanelRpcError('Este usuário não tem sala.'), 'no-room');
  assert.match(panelRpcErrorMessage('function x does not exist', 'fallback'), /migração pendente/);
  assert.match(panelRpcErrorMessage('Sessão verificada necessária', 'fallback'), /aba Vínculo/);
});

// ---------- ponte 086 SQL ----------

test('086: legacy protegido, gerador numérico conferindo tudo', () => {
  assert.match(m086, /add column if not exists legacy_code text/);
  assert.match(m086, /rooms_legacy_code_key[\s\S]*where legacy_code is not null/);
  assert.match(m086, /falou_protect_room_legacy_code/);
  assert.match(m086, /NEW\.legacy_code := null/);
  assert.match(m086, /NEW\.legacy_code := OLD\.legacy_code/);
  assert.match(m086, /100000 \+ floor\(random\(\) \* 900000\)/);
  assert.match(m086, /exists \(select 1 from public\.rooms where legacy_code = v\)/);
  assert.match(m086, /exists \(select 1 from public\.profiles where room_code = v\)/);
  assert.doesNotMatch(m086, /ABCDEFGHJKLMNPQRSTUVWXYZ/);
});

test('086: matriz servidor, mesma linha, legacy preservado, pós-condição', () => {
  assert.match(m086, /actor bigint := public\.falou_verified_actor_uid\(3\)/);
  assert.match(m086, /falou_confirmed_auth_email\(\) is distinct from\s*'gabrieln0661@gmail\.com'/);
  assert.match(m086, /p_owner_uid <= 3 and actor <> 1/);
  assert.match(m086, /where owner_uid = p_owner_uid for update/);
  assert.match(m086, /update public\.rooms\s+set code = v_code, legacy_code = v_legacy/);
  // Reset seguinte preserva legacy de letras já existente.
  assert.match(m086, /v_room\.legacy_code !~ '\^\[0-9\]\{6\}\$'/);
  assert.match(m086, /update public\.profiles set room_code = v_code/);
  assert.match(m086, /v_check_room is distinct from v_code/);
  assert.match(m086, /v_check_profile is distinct from v_code/);
  assert.match(m086, /falou_room_code_audit/);
});

test('086: estado migra com guardas; saco só vivo; sala UID 1 recria privada', () => {
  for (const t of [
    'room_passwords', 'room_password_grants', 'room_password_attempts',
    'room_password_room_attempts', 'room_invites', 'lucky_bags',
  ]) {
    assert.ok(m086.includes(`'${t}'`), t);
  }
  assert.match(m086, /to_regclass\('public\.' \|\| t\) is not null/);
  assert.match(m086, /expires_at > now\(\)/);
  assert.match(m086, /refunded is not true/);
  assert.match(m086, /if not v_room_found and p_owner_uid <> 1 then\s+raise exception 'Este usuário não tem sala\.'/);
  assert.match(m086, /insert into public\.rooms \([\s\S]*?false\s*\);/);
  assert.match(m086, /v_profile_code ~ '\^\[A-Z0-9\]\{6\}\$'/);
});

test('086: apagar sala com matriz e sem ID permanente falso', () => {
  const del = m086.slice(m086.indexOf('create or replace function public.admin_delete_room'));
  assert.match(del, /p_owner_uid = 1[\s\S]*nunca é apagada/);
  assert.match(del, /p_owner_uid <= 3 and actor <> 1/);
  assert.match(del, /update public\.profiles set room_code = null/);
  assert.match(del, /delete from public\.rooms where owner_uid = p_owner_uid/);
});

test('086: link sem retorno cego da 082', () => {
  const link = m086.slice(m086.indexOf('create or replace function public.link_my_auth_id'));
  const early = link.indexOf('v_profile_auth_id is not distinct from v_auth');
  const emailCheck = link.indexOf('v_profile_email = v_confirmed_email');
  assert.ok(early >= 0 && emailCheck > early, 'confere e-mail depois do auth_id igual');
  assert.match(link, /fill_email_from_linked_auth/);
  assert.match(link, /Sessão já vinculada a outro perfil/);
  assert.match(link, /interval '7 days'/);
});

test('rollback 086 fail-closed: sem letras, sem apagar legacy, UID 1 recusado', () => {
  assert.match(m086rb, /falou_admin_new_room_code_impl\(p_owner_uid, false\)/);
  assert.doesNotMatch(m086rb, /ABCDEFGHJKLMNPQRSTUVWXYZ/);
  assert.doesNotMatch(m086rb, /drop column.*legacy_code/);
  assert.match(m086, /p_allow_uid1 boolean/);
  assert.match(m086, /ponte 086 revertida/);
});

// ---------- futuras 063/066/074 sem regressão ----------

test('063 resolve código atual primeiro, legacy depois', () => {
  for (const fn of ['room_get_by_code', 'room_join']) {
    const start = m063.indexOf(`create or replace function public.${fn}(`);
    const slice = m063.slice(start, start + 1800);
    const codeAt = slice.indexOf('where code = upper');
    const legacyAt = slice.indexOf('where legacy_code = upper');
    assert.ok(codeAt >= 0 && legacyAt > codeAt, fn);
  }
  assert.match(m063, /legacy_code pode já existir antes daqui \(ponte 086/);
});

test('066/074 e rollbacks: mesma semântica, nunca letras, UID 2/3 fora do dono', () => {
  for (const [name, sql] of [
    ['066', m066], ['066rb', m066rb], ['074', m074], ['074rb', m074rb],
  ]) {
    assert.doesNotMatch(sql, /ABCDEFGHJKLMNPQRSTUVWXYZ/, name);
    assert.match(sql, /falou_admin_new_room_code_impl\(p_owner_uid, true\)/, name);
    assert.match(sql, /falou_confirmed_auth_email\(\) is distinct from/, name);
    assert.match(sql, /legacy_code = v_legacy/, name);
    assert.match(sql, /update public\.profiles set room_code = v_code/, name);
  }
  // 074: banir UID 1 proibido, desbanir alvo 1 recusado, hierarquia 2/3.
  assert.match(m074, /A sala do dono nunca é banida\./);
  assert.match(m074, /A sala do dono nunca é banida nem desbanida/);
  assert.match(m074, /Você não bane a própria sala pelo painel/);
  assert.match(roteiro, /Ponte 086/);
  assert.match(roteiro, /legacy_code` já\s+pode existir antes da 063/);
});

// ---------- identidade/voz: códigos distintos ----------

test('códigos do token viram motivos distintos, terminais sem PeerJS', () => {
  assert.equal(voiceReasonForCode('room_not_found', 404, true), 'room-not-found');
  assert.equal(voiceReasonForCode('session_required', 401, true), 'session-required');
  assert.equal(voiceReasonForCode('session_invalid', 401, true), 'session-invalid');
  assert.equal(voiceReasonForCode('profile_not_linked', 403, true), 'profile-not-linked');
  assert.equal(voiceReasonForCode('profile_link_conflict', 403, true), 'profile-not-linked');
  assert.equal(voiceReasonForCode('email_mismatch', 403, true), 'email-mismatch');
  assert.equal(voiceReasonForCode('uid_mismatch', 403, true), 'uid-mismatch');
  assert.equal(voiceReasonForCode('password_required', 403, true), 'password-required');
  assert.equal(voiceReasonForCode('room_banned', 403, true), 'blocked');
  assert.equal(voiceReasonForCode('blocked_by_owner', 403, true), 'blocked');
  for (const r of ['room-not-found', 'password-required', 'blocked', 'uid-mismatch']) {
    assert.equal(isTerminalVoiceReason(r), true, r);
  }
  assert.equal(isTerminalVoiceReason('network'), false);
  const messages = new Set([
    voiceTokenErrorMessage('room-not-found'),
    voiceTokenErrorMessage('session-required'),
    voiceTokenErrorMessage('profile-not-linked'),
    voiceTokenErrorMessage('uid-mismatch'),
    voiceTokenErrorMessage('blocked', 'Você foi removido desta sala.'),
  ]);
  assert.equal(messages.size, 5);
  assert.doesNotMatch(sdk, /sua sessão expirou ou não vale para este usuário/);
  assert.match(sdk, /isTerminalVoiceReason\(reason\)/);
  assert.match(sdk, /voiceTokenErrorMessage\(reason, lk\.lastTokenDetail/);
});

test('preflight: sem sessão não vincula; outro e-mail para; igual vincula', () => {
  assert.equal(
    identityPreflight({ uid: '1', accountEmail: 'a@x.com', sessionEmail: null }).kind,
    'no-session',
  );
  assert.equal(
    identityPreflight({ uid: '100000', accountEmail: 'a@x.com', sessionEmail: 'b@x.com' }).kind,
    'email-mismatch',
  );
  assert.equal(
    identityPreflight({ uid: '100000', accountEmail: 'a@x.com', sessionEmail: 'A@x.com' }).kind,
    'link',
  );
  assert.equal(
    identityPreflight({ uid: '1', accountEmail: '', sessionEmail: 'dono@x.com' }).kind,
    'link',
  );
  // F6: sem e-mail local quem decide é o servidor, não mismatch.
  assert.equal(
    identityPreflight({ uid: '100000', accountEmail: '', sessionEmail: 'a@x.com' }).kind,
    'link',
  );
});

test('cliente de token: preflight, link aguardado, um retry, código preservado', () => {
  assert.match(tokens, /refreshSession\(\)/);
  assert.match(tokens, /identityPreflight\(/);
  assert.match(tokens, /rpc\('link_my_auth_id'/);
  assert.match(tokens, /VOICE_REPAIRABLE_CODES\.has\(result\.code\)/);
  assert.match(tokens, /voiceReasonForCode\(code, res\.status/);
  assert.match(auth, /linkAuthIdDetailed\(synced\.uid\)/);
  assert.doesNotMatch(auth, /await linkAuthId\(synced\.uid\);/);
});

// ---------- auto-reparo servidor ----------

const repairBase = {
  sessionEmail: 'pessoa@exemplo.com',
  sessionConfirmed: true,
  target: { uid: 100000, email: 'pessoa@exemplo.com', authId: null },
  emailMatchCount: 1,
  holder: null,
  targetAuthEmail: null,
};

test('auto-reparo só com prova forte; conflito para com motivo', () => {
  assert.equal(linkRepairDecision(repairBase).repair, true);
  // UID 1 dono confirmado força e-mail gravado errado/vazio.
  assert.equal(linkRepairDecision({
    ...repairBase,
    sessionEmail: 'gabrieln0661@gmail.com',
    target: { uid: 1, email: 'errado@exemplo.com', authId: 'outro' },
    emailMatchCount: 0,
  }).repair, true);
  // Não confirmado nunca repara.
  assert.equal(linkRepairDecision({ ...repairBase, sessionConfirmed: false }).repair, false);
  // Duplicado de e-mail para.
  const dup = linkRepairDecision({ ...repairBase, emailMatchCount: 2 });
  assert.equal(dup.repair, false);
  assert.equal(dup.code, 'profile_link_conflict');
  // Outro e-mail no alvo para.
  assert.equal(linkRepairDecision({
    ...repairBase,
    target: { uid: 100000, email: 'outra@exemplo.com', authId: null },
  }).code, 'email_mismatch');
  // Sessão presa em perfil de outro e-mail para.
  assert.equal(linkRepairDecision({
    ...repairBase,
    holder: { uid: 100001, email: 'outra@exemplo.com' },
  }).code, 'uid_mismatch');
  // Duplicado do mesmo e-mail segurando a sessão: repara soltando.
  assert.equal(linkRepairDecision({
    ...repairBase,
    holder: { uid: 100001, email: 'pessoa@exemplo.com' },
  }).repair, true);
  // Alvo ligado a login vivo de outro e-mail: para.
  assert.equal(linkRepairDecision({
    ...repairBase, targetAuthEmail: 'outra@exemplo.com',
  }).repair, false);
  assert.match(server, /link_auto_repair/);
  assert.match(livekit, /expectedUid/);
});

test('não confirmado: só comum recente já vinculado; staff/UID 1 nunca', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const recent = new Date(now - 3600_000).toISOString();
  const old = new Date(now - 30 * 24 * 3600_000).toISOString();
  const base = {
    uid: 100000,
    profileEmail: 'pessoa@exemplo.com',
    sessionEmail: 'pessoa@exemplo.com',
    profileCreatedAt: recent,
    authCreatedAt: recent,
    now,
  };
  assert.equal(unconfirmedTestActorAllowed(base), true);
  assert.equal(unconfirmedTestActorAllowed({ ...base, uid: 1 }), false);
  assert.equal(unconfirmedTestActorAllowed({ ...base, uid: 3 }), false);
  assert.equal(unconfirmedTestActorAllowed({ ...base, profileCreatedAt: old }), false);
  assert.equal(unconfirmedTestActorAllowed({ ...base, profileEmail: 'outra@exemplo.com' }), false);
});

// ---------- cliente painel/sala fantasma ----------

test('painel mostra estado e explicações; preflight de vínculo não trava reset UID 1', () => {
  assert.match(panel, /getAdminTargetRoomState/);
  assert.match(panel, /getRoomPanelCapabilities/);
  assert.match(panel, /roomPanelDecision\('reset-id', roomCtx\)/);
  assert.doesNotMatch(panel, /diagnoseAccountLink\('1', me\.uid\)/);
  assert.match(panel, /diagnóstico de vínculo NÃO trava/);
  assert.match(panel, /ID atual/);
  assert.match(panel, /código antigo .* ainda acha a sala/);
  assert.doesNotMatch(panel, /target\.uid === '1' \|\| acting/);
  assert.doesNotMatch(panel, /ID permanente continua/);
});

test('db espelha matriz, confere numérico e atualiza cache da própria sala', () => {
  assert.match(db, /roomPanelGuard\('reset-id'/);
  assert.match(db, /roomPanelGuard\('unban-room'/);
  assert.match(db, /isNumericRoomCode\(code\)/);
  assert.match(db, /versão antiga \(sem a ponte 086\)/);
  assert.match(db, /updateOwnRoomCache\(code\)/);
  assert.match(db, /panelRpcErrorMessage\(/);
  assert.doesNotMatch(db, /A sala do UID 1 nunca é alterada pelo painel/);
});

test('entrada dono/UID 1 confere sala fresca; Eu sinaliza só-local', () => {
  assert.match(app, /fetchRoomFreshForEntry\(room, profile\)/);
  assert.match(roomsApi, /repairMyRoom\(profile\.uid\)/);
  assert.match(roomsApi, /existe só neste aparelho/);
  assert.match(eu, /só neste aparelho e ainda não existe no/);
  assert.match(eu, /Reparar sala/);
  // Token resolve legacy e canoniza para o código atual.
  assert.match(livekit, /eq\('legacy_code', roomCode\)/);
  assert.match(livekit, /canonicalCode/);
});

// ---------- correções do validador (F1-F9) ----------

test('F1: alvo UID 1 exige e-mail confirmado do dono direto em todas as cópias', () => {
  for (const sql of [m086, m066, m066rb, m074, m074rb]) {
    assert.match(sql, /falou_confirmed_auth_email\(\) is distinct from\s*'gabrieln0661@gmail\.com'/);
    assert.doesNotMatch(sql, /actor <> 1 or not public\.falou_is_verified_owner\(\)/);
  }
  // impl byte-idêntica nas cinco cópias
  const impl = (sql) => sql.match(
    /create or replace function public\.falou_admin_new_room_code_impl[\s\S]*?revoke all on function public\.falou_admin_new_room_code_impl/,
  )[0];
  const base = impl(m086);
  for (const sql of [m066, m066rb, m074, m074rb]) assert.equal(impl(sql), base);
});

test('F2: rate_limited e 4xx desconhecido são terminais, sem PeerJS', () => {
  assert.equal(voiceReasonForCode('rate_limited', 429, true), 'rate-limited');
  assert.equal(isTerminalVoiceReason('rate-limited'), true);
  assert.equal(voiceReasonForCode('codigo_novo', 403, false), 'blocked');
  assert.equal(voiceReasonForCode('codigo_novo', 401, false), 'blocked');
  assert.equal(voiceReasonForCode('codigo_novo', 500, false), 'error');
  assert.match(livekit, /code: 'rate_limited'[^}]*terminal: true/);
});

test('F3: sonda prova a impl numérica, não a coluna legacy_code', () => {
  const db = read('src/lib/db.ts');
  assert.match(db, /rpc\('falou_admin_new_room_code_impl'/);
  assert.match(db, /p_owner_uid: 0/);
  assert.doesNotMatch(db, /probe\('legacy_code'\)/);
});

test('F4: sem sala, só reset do UID 1 recria; resto desabilitado', () => {
  const semSala = { targetRoomExists: false };
  assert.equal(roomPanelDecision('reset-id', ctx('1', '1', semSala)).allowed, true);
  assert.equal(roomPanelDecision('reset-id', ctx('1', '100000', semSala)).allowed, false);
  assert.equal(roomPanelDecision('delete-room', ctx('1', '100000', semSala)).allowed, false);
  assert.equal(roomPanelDecision('ban-room', ctx('1', '100000', semSala)).allowed, false);
  assert.equal(
    roomPanelDecision('unban-room', ctx('1', '100000', { ...semSala, targetRoomBanned: true })).allowed,
    false,
  );
  const desconhecido = { targetRoomExists: null };
  assert.equal(roomPanelDecision('delete-room', ctx('1', '100000', desconhecido)).allowed, false);
  assert.match(read('src/lib/db.ts'), /rpc\('admin_room_state'/);
  assert.match(m086, /create or replace function public\.admin_room_state/);
});

test('F5: bannedUntil undefined preservado (pré-074 não inventa)', () => {
  const db = read('src/lib/db.ts');
  assert.match(db, /const bannedUntil = row\.banned_until;/);
  assert.doesNotMatch(db, /const bannedUntil = row\.banned_until \?\? null;/);
});

test('F6: preflight UID 1 sessão do dono vincula; comum sem e-mail local servidor decide', () => {
  assert.equal(identityPreflight({
    uid: '1', accountEmail: 'errado@exemplo.com',
    sessionEmail: 'gabrieln0661@gmail.com',
  }).kind, 'link');
  assert.equal(identityPreflight({
    uid: '100000', accountEmail: null, sessionEmail: 'a@exemplo.com',
  }).kind, 'link');
  assert.equal(identityPreflight({
    uid: '100000', accountEmail: 'a@exemplo.com',
    sessionEmail: 'b@exemplo.com',
  }).kind, 'email-mismatch');
});

test('F7: createRoom nunca grava letras como código atual', () => {
  const db = read('src/lib/db.ts');
  assert.match(db, /legacyCode = legacyCode \?\? String\(room\.code\)\.toUpperCase\(\)/);
  assert.match(db, /isNumericRoomCode\(String\(prof\.room_code\)\)/);
  assert.match(db, /payload\.legacy_code = legacyCode/);
  assert.doesNotMatch(db, /else if \(prof\?\.room_code\) \{\s*room = \{ \.\.\.room, code: String\(prof\.room_code\) \}/);
});

test('F8: pós-condição confere legacy_code e conferência de dono', () => {
  assert.match(m086, /v_check_legacy is distinct from v_legacy/);
  assert.match(m086, /pg_get_userbyid\(proowner\)/);
});

test('menores: rollback classifica, duplicados, senha legacy, auditoria, transitório', () => {
  assert.equal(
    classifyPanelRpcError('Reset de ID indisponível neste servidor: a ponte 086 foi revertida.'),
    'hierarchy',
  );
  assert.match(m086, /profiles\.room_code duplicados/);
  assert.match(m086, /rooms\.legacy_code duplicados/);
  assert.match(m063, /r\.legacy_code = code_norm/);
  assert.match(server, /auditError/);
  assert.match(server, /targetAuthLookupFailed/);
  // desbanir a própria sala: cliente e servidor alinhados —
  // hierarquia 2/3 vale também para a própria (só UID 1).
  assert.equal(
    roomPanelDecision('unban-room', ctx('2', '2', { targetRoomBanned: true })).allowed,
    false,
  );
  assert.equal(
    roomPanelDecision('unban-room', ctx('1', '2', { targetRoomBanned: true })).allowed,
    true,
  );
});
