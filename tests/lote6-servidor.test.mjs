// Testes estáticos de contrato do Lote 6 (servidor).
// Sem banco de produção: conferem presença/ausência das travas nas
// migrações 060–066, rollbacks e APIs. Não substituem teste com
// duas contas reais antes de aplicar.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const migrations = [
  '060_stories_momentos_endurecimento',
  '061_cadastro_rpc_uids_aposentados',
  '062_identidade_propria_sessao',
  '063_sala_rpc_moderacao_persistida',
  '064_sala_leitura_minima',
  '065_economia_com_prova',
  '066_privacidade_painel_abuso_upload',
];
for (const name of migrations) {
  assert.ok(existsSync(join(root, `supabase/migrations/${name}.sql`)), name);
  assert.ok(
    existsSync(join(root, `supabase/migrations/${name}_rollback.sql`)),
    `${name} rollback`,
  );
  const sql = read(`supabase/migrations/${name}.sql`);
  assert.match(sql, /begin;/);
  assert.match(sql, /commit;/);
}

const m060 = read('supabase/migrations/060_stories_momentos_endurecimento.sql');
assert.match(m060, /kind/);
assert.match(m060, /expires_at/);
assert.match(m060, /story_views/);
assert.match(m060, /cleanup_expired_stories/);

const m061 = read('supabase/migrations/061_cadastro_rpc_uids_aposentados.sql');
assert.match(m061, /register_profile/);
assert.match(m061, /retired_uids/);
assert.match(m061, /registration_complete/);
assert.match(m061, /140/); // bio limite único
assert.doesNotMatch(m061, /left\(trim\(p_bio\), 160\)/);

const m062 = read('supabase/migrations/062_identidade_propria_sessao.sql');
assert.match(m062, /revoke insert on public\.profiles/i);
assert.match(m062, /falou_can_act_for/);
assert.match(m062, /NEW.title.*40/);

const m063 = read('supabase/migrations/063_sala_rpc_moderacao_persistida.sql');
for (const fn of [
  'room_join', 'room_seat_take', 'room_chat_send', 'room_mute_set',
  'room_blacklist_set', 'room_password_verify', 'room_invite_create',
]) assert.match(m063, new RegExp(fn), fn);
assert.match(m063, /pg_advisory_xact_lock/);

const m064 = read('supabase/migrations/064_sala_leitura_minima.sql');
assert.match(m064, /falou_room_can_read/);
assert.match(m064, /revoke insert, update, delete on public\.room_members/i);

const m065 = read('supabase/migrations/065_economia_com_prova.sql');
// Recarga gratuita de teste é decisão do Gabriel: ramo existe e
// NÃO é tratado como vulnerabilidade fechada.
assert.match(m065, /test_recharge/);
assert.match(m065, /Recarga gratuita de teste/);
assert.match(m065, /task_cycle/);
assert.match(m065, /capped_attempt_day/);
assert.match(m065, /owned\.expires_at > now\(\)/);
assert.match(m065, /megaphone-refund/);
assert.match(m065, /gift_event_verify/);
assert.match(m065, /xp_claim/);
assert.match(m065, /frame-constelacao-/);
assert.match(m065, /Ouros no limite máximo/);

const m066 = read('supabase/migrations/066_privacidade_painel_abuso_upload.sql');
assert.match(m066, /falou_verified_actor_uid\(3\)/);
assert.match(m066, /falou_like_escape/);
assert.match(m066, /upload_sign_reserve/);
assert.match(m066, /rate_limit_events/);
assert.match(m066, /promoted_email/);

const server = read('api/_server.ts');
assert.match(server, /requireActor/);
assert.doesNotMatch(server, /VITE_SUPABASE_ANON_KEY[\s\S]{0,80}serviceClient/);

const livekit = read('api/livekit-token.ts');
assert.match(livekit, /requireActor/);
assert.match(livekit, /expiresIn: 600/);
assert.match(livekit, /remove-participant/);
assert.match(livekit, /terminal: true/);
assert.doesNotMatch(livekit, /body\.name|body\.avatarUrl|body\.frame/);

const push = read('api/push.ts');
assert.match(push, /requireActor/);
assert.match(push, /blocked_users/); // lote4 S21 / lote5 #23
assert.match(push, /actor\.uid !== 1/); // UID 1 imune
assert.doesNotMatch(push, /body\.actorName|event\.actorName/);

const upload = read('api/upload-sign.ts');
assert.match(upload, /upload_sign_reserve/);
assert.match(upload, /allowed_formats/);
assert.match(upload, /configured: false/);

const rooms = read('api/rooms.ts');
assert.match(rooms, /requireActor/);
assert.match(rooms, /hasPassword/);
assert.doesNotMatch(rooms, /new Map/);

const leaderboard = read('api/leaderboard.ts');
assert.match(leaderboard, /gift_unproven/);
assert.doesNotMatch(leaderboard, /records\.push/);

// Nenhum segredo/valor de variável nos arquivos novos.
for (const name of migrations) {
  const sql = read(`supabase/migrations/${name}.sql`);
  assert.doesNotMatch(sql, /service_role_key\s*=\s*['"][^'"]+['"]/i, name);
  assert.doesNotMatch(sql, /sk-[A-Za-z0-9]{20,}/, name);
}


// ===== Correções dos bloqueios do validador (Lote 6b: B1–B4, B7) =====

// B7 país: whitelist completa ISO + todo código usado pelo cliente.
const countriesTs = read('src/lib/countries.ts');
const clientCodes = [...countriesTs.matchAll(/code: '([A-Z]{2}|--)'/g)]
  .map((m) => m[1]);
assert.ok(clientCodes.length >= 26, 'códigos ISO do cliente');
for (const code of clientCodes) {
  assert.ok(m061.includes(`('${code}',`), `país do cliente na 061: ${code}`);
}
const isoRows = [...m061.matchAll(/\('[A-Z]{2}', '/g)].length;
assert.ok(isoRows >= 249, `whitelist ISO completa (${isoRows})`);
assert.match(m061, /\('AU', 'Austrália'\)/);
assert.match(m061, /\('--', 'Outro'\)/);

// B4: ajudante com p_uid sem EXECUTE; política só wrapper da sessão.
assert.match(m063, /falou_my_room_can_read\(p_room_id uuid\)/);
assert.match(m063, /falou_my_room_is_admin\(p_room_id uuid\)/);
assert.match(m063, /falou_my_room_invited\(p_code text\)/);
assert.match(m063, /falou_my_room_pass_valid\(p_code text\)/);
assert.match(
  m063,
  /revoke all on function public\.falou_room_can_read\(bigint, uuid\)\s+from public, anon, authenticated;/,
);
assert.doesNotMatch(
  m063 + m064,
  /grant execute on function public\.falou_room_(can_read|is_admin|invited|pass_valid)\(/,
);
assert.doesNotMatch(m064, /falou_room_can_read\(public\.falou_my_uid/);
assert.doesNotMatch(m064, /falou_room_is_admin\(room_id, public\.falou_my_uid/);
assert.match(m064, /falou_my_room_can_read\(room_id\)/);
assert.match(m064, /falou_my_room_invited\(code\)/);

// B7 presença velha expira na leitura (janela de 5 min, sem cron).
assert.ok(
  [...m063.matchAll(/interval '5 minutes'/g)].length >= 4,
  'janela de presença na 063',
);
assert.match(m064, /last_seen_at\s+> now\(\) - interval '5 minutes'/);
assert.match(livekit, /5 \* 60_000/);
assert.match(rooms, /5 \* 60_000/);

// B7 convite com validade única de 7 dias (banco e APIs).
assert.match(m063, /i\.created_at > now\(\) - interval '7 days'/);
assert.match(livekit, /7 \* 24 \* 3600_000/);
assert.match(rooms, /7 \* 24 \* 3600_000/);
assert.doesNotMatch(livekit, /24 \* 3600_000\)\.toISOString\(\)\);\s*\n\s*\.limit\(1\);\n\s*if \(!Array\.isArray\(invite\)/);

// B7 admin não desce/expulsa/silencia/blacklista o dono.
assert.match(m063, /O dono não pode ser descido nem expulso/);
assert.match(m063, /O dono não pode ser silenciado/);
assert.match(m063, /r\.owner_uid = p_target_uid/); // blacklist já protegia
assert.match(livekit, /owner_immune/);
assert.match(livekit, /targetUid === room\.owner_uid/);

// B7 presença paralela não infla prova de tarefa.
assert.match(m063, /fallou-heartbeat-/);
assert.match(m063, /last_credited_at/);
assert.match(m063, /last_stage_credited_at/);
assert.match(m063, /least\(86400, room_seconds \+ delta\)/);
assert.match(m065, /count\(distinct d\.to_uid\)/);
assert.doesNotMatch(m065, /count\(\*\) from public\.direct_messages d\s+where d\.from_uid = me and d\.to_uid <> me/);

// B3: retry do presente devolve a prova, sem lk.sum.
assert.doesNotMatch(m065, /lk\.sum/);
assert.match(m065, /lucky_paid_retry/);
assert.match(m065, /coalesce\(sum\(delta\), 0\)::bigint into lucky_paid_retry/);
assert.ok(
  m065.indexOf('Repetição ANTES da presença') <
    m065.indexOf('Presença e contexto (V29)'),
  'prova de repetição antes da presença',
);

// B7 seed idempotente por marcador.
assert.match(m065, /seed_lock_applied/);
assert.doesNotMatch(m065, /where w\.seed_gold_locked = 0/);
assert.match(m065, /seed_gold_locked, seed_lock_applied\)\s+values \(p_uid, 0, 1000, 1000, true\)/);

// B2: DM direta não forja megafone; megafone sem duplicar/banido.
assert.match(m065, /and kind = 'dm'\s+and megaphone_key is null/);
assert.match(m065, /direct_messages_megaphone_uidx/);
assert.match(m065, /fallou-megaphone-send-/);
assert.match(m065, /on conflict \(megaphone_key, to_uid\)/);
assert.ok(
  [...m065.matchAll(/falou_room_banned\(me\)/g)].length >= 2,
  'megafone barra banido (begin/send)',
);
assert.match(m065, /falou_protect_dm_kind/);

// B2: rate limit dispara (papel do JWT, não current_user do dono).
const rateFn = m066.slice(
  m066.indexOf('create or replace function public.falou_rate_limit_trigger'),
  m066.indexOf('drop trigger if exists falou_rate_dm'),
);
assert.doesNotMatch(rateFn, /if current_user in/);
assert.match(rateFn, /request\.jwt\.claims/);
assert.match(rateFn, /v_role = 'service_role'/);
assert.match(rateFn, /ms\.status = 'confirmed'/);
assert.match(rateFn, /ms\.uid = NEW\.from_uid/);

// B7 e-mail vazio sem squatting + campos do servidor congelados.
assert.match(m066, /NEW\.email := OLD\.email;/);
assert.doesNotMatch(m066, /elsif OLD\.uid >= 1 and OLD\.uid <= 50 then\s+NEW\.email/);
assert.match(m066, /NEW\.room_code := OLD\.room_code;/);
assert.match(m066, /NEW\.coins := OLD\.coins;/);
assert.match(m066, /NEW\.terms_accepted_at := OLD\.terms_accepted_at;/);

// B1: foto de cadastro sem perfil/incompleto, cota/pasta próprias.
assert.match(m066, /fallou\/registration\//);
assert.match(m066, /auth_id uuid/);
assert.match(m066, /p_purpose <> 'avatar'/);
assert.match(m066, /Limite de fotos de cadastro de hoje atingido/);
assert.match(m066, /falou_confirmed_auth_email\(\)/);
assert.match(server, /requireConfirmedSession/);
assert.match(server, /bearerToken/);
assert.match(upload, /allowIncomplete: isAvatar/);
assert.match(upload, /profile_not_linked/);
assert.match(upload, /requireConfirmedSession\(accessToken\)/); // token do cabeçalho (lote upload-final)

// B7 push: mesmo fato não repete, VAPID_SUBJECT obrigatório.
assert.match(m066, /create table if not exists public\.push_deliveries/);
assert.match(push, /push_deliveries/);
assert.match(push, /duplicate: true/);
assert.match(push, /factKey = `follow:/);
assert.match(push, /factKey = `room-entry:/);
assert.match(push, /VAPID_SUBJECT/);
assert.doesNotMatch(push, /suporte@fallou\.chat/);
assert.doesNotMatch(push, /VAPID_SUBJECT \?\?/);

// B7 token fora de query string.
assert.doesNotMatch(rooms, /query\?\.accessToken/);
assert.doesNotMatch(leaderboard, /query\?\.accessToken/);
assert.match(rooms, /bearerToken\(req\)/);
assert.match(leaderboard, /bearerToken\(req\)/);

// Rollbacks: ordem reversa explícita em todos + objetos novos.
for (const name of migrations) {
  const rb = read(`supabase/migrations/${name}_rollback.sql`);
  assert.match(rb, /ORDEM REVERSA OBRIGATÓRIA/, `${name} rollback ordem`);
  assert.match(rb, /066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060/, name);
}
const rb063 = read('supabase/migrations/063_sala_rpc_moderacao_persistida_rollback.sql');
assert.match(rb063, /drop function if exists public\.falou_my_room_can_read\(uuid\)/);
const rb065 = read('supabase/migrations/065_economia_com_prova_rollback.sql');
assert.match(rb065, /drop column if exists seed_lock_applied/);
assert.ok(
  rb065.indexOf('create policy "direct_messages insert"') <
    rb065.indexOf('drop column if exists kind'),
  'rollback 065 restaura política DM antes de dropar kind',
);
const rb066 = read('supabase/migrations/066_privacidade_painel_abuso_upload_rollback.sql');
assert.match(rb066, /drop table if exists public\.push_deliveries/);

console.log('lote6-servidor: OK');
