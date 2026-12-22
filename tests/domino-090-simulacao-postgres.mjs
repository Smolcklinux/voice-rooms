// 090 Dominó em duplas — simulação PGlite (reconciliada pós-091/092).
// Fixture FIEL à produção (fingerprint 2026-12-22 noite): profiles
// SEM coins/diamonds (saldo local; 091 sem economia) e COM
// provider/vibe/tags/equipped_bubble/display_tag/last_seen_at/
// photo_removed_at/panel_revoked_by/reason (colunas legítimas que
// NÃO abortam a 090); SEM wallets/wallet_ledger/
// economy_* nem falou_wallet_* (nenhuma carteira sintética).
// falou_today_sp() da 055 EXISTE em produção e coexiste na
// assinatura exata; forma divergente aborta nomeando.
// Aplica de verdade, nesta ordem: 091 real -> 092 real -> 090,
// e exercita RPCs, redação de mão, sala banida, UID 1 impostor,
// ouro REGISTRADO pendente (teto 40/dia + idempotência), variantes
// fail-closed nomeando a coluna e rollback de contenção.
// NÃO prova produção: fingerprint read-only continua obrigatório.
// Nada aqui publica/aplica em produção.
// Como rodar (PGlite não é dependência do app):
//   mkdir -p /tmp/pglite090 && cd /tmp/pglite090
//   npm init -y && npm install @electric-sql/pglite
//   PGLITE_MODULE=/tmp/pglite090/node_modules/@electric-sql/pglite/dist/index.js \
//     node ~/workspace/fallou-domino-lote/sql/090_simulacao_pglite.mjs
import { readFileSync } from 'node:fs';
let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite'));
} catch {
  console.error('PGlite ausente: instale em /tmp e aponte PGLITE_MODULE (ver cabeçalho). Simulação NÃO rodou.');
  process.exit(2);
}
const aqui = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const sql090 = aqui('090_domino_duplas.sql');
const rollback = aqui('090_domino_duplas_rollback.sql');
const fingerprint = aqui('090_fingerprint_producao_somente_leitura.sql');
const sql091 = readFileSync(new URL(
  '../../fallou-painel-pn-lote/sql/091_ponte_painel_pn.sql',
  import.meta.url), 'utf8');
const sql092 = readFileSync(new URL(
  '../../fallou-momentos-reacoes/sql/092_ponte_momentos_reacoes_pet.sql',
  import.meta.url), 'utf8');

// Base pós-087/086/089 como no fingerprint real (sem 061-079).
const BASE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text,
  email_confirmed_at timestamptz);
grant usage on schema public, auth to anon, authenticated, service_role;
-- sessão simulada: test.uid = UID vinculado; test.owner = prova do dono
create function public.falou_confirmed_auth_email() returns text
language sql stable security definer set search_path = public, auth as $$
  select case when nullif(current_setting('test.uid', true), '') is null
              then null else 'sessao@exemplo' end $$;
create function public.falou_my_uid() returns bigint
language plpgsql stable security definer set search_path = public, auth as $$
declare v bigint := nullif(current_setting('test.uid', true), '')::bigint;
begin
  if v is not null and exists (
    select 1 from public.profiles p where p.uid = v and p.auth_id is not null)
  then return v; end if;
  return null;
end $$;
create function public.falou_is_verified_owner() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(current_setting('test.owner', true), '')::boolean, false)
     and public.falou_confirmed_auth_email() is not null
     and nullif(current_setting('test.uid', true), '')::bigint = 1 $$;
create function public.falou_verified_actor_uid(p_max_uid bigint)
returns bigint language plpgsql stable security definer
set search_path = public, auth as $$
declare v bigint := public.falou_my_uid();
        e text := public.falou_confirmed_auth_email();
begin
  if v is null or e is null or v > p_max_uid then return null; end if;
  if v = 1 and not public.falou_is_verified_owner() then return null; end if;
  if exists (select 1 from public.profiles p where p.uid = v
              and (p.panel_revoked_at is not null
                or (p.banned_at is not null
                    and (p.banned_until is null or p.banned_until > now()))))
  then return null; end if;
  return v;
end $$;
create function public.falou_valid_uid(p_uid bigint) returns boolean
language sql immutable as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 100000) $$;
create sequence public.user_uid_seq start 100004;
-- profiles REAL: SEM coins/diamonds; COM last_seen+last_seen_at,
-- panel_revoked_at/by/reason, provider, vibe, tags,
-- equipped_bubble, display_tag, photo_removed_at.
create table public.profiles (
  uid bigint primary key, email text, auth_id uuid, display_name text,
  avatar_color text, avatar_url text, xp bigint default 0, gender text,
  language text, interests text[], created_at timestamptz default now(),
  cover_photos text[], bio text, is_admin boolean default false,
  equipped_frame text, last_seen timestamptz, banned_at timestamptz,
  banned_until timestamptz, panel_revoked_at timestamptz, pet_id text,
  provider text, vibe text, tags text[], equipped_bubble text,
  display_tag text, last_seen_at timestamptz,
  photo_removed_at timestamptz, panel_revoked_by bigint,
  panel_revoked_reason text,
  room_code text, registration_complete boolean default true);
create table public.rooms (
  id uuid primary key default gen_random_uuid(), code text,
  owner_uid bigint unique, is_public boolean default true,
  legacy_code text, has_password boolean default false);
create table public.room_members (
  room_id uuid, uid bigint, primary key (room_id, uid));
create table public.admin_grants (
  id uuid primary key default gen_random_uuid(), to_uid bigint,
  kind text, item_id text, amount integer, duration_days integer,
  created_by bigint, created_at timestamptz default now(),
  claimed_at timestamptz);
create table public.reports (
  id uuid primary key default gen_random_uuid(), reporter_uid bigint,
  target_uid bigint, target_type text default 'user', target_name text,
  reason text, details text, status text default 'pendente',
  created_at timestamptz default now());
create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(), actor_uid bigint not null,
  action text not null, target_uid bigint, summary text not null,
  reason text, created_at timestamptz not null default now());
alter table public.admin_audit_log enable row level security;
grant all on public.admin_audit_log to anon, authenticated;
create table public.owned_items (
  uid bigint, kind text, item_id text, permanent boolean,
  expires_at timestamptz);
create table public.welcome_claims (uid bigint primary key, frame_id text);
create table public.direct_messages (id uuid primary key default gen_random_uuid());
alter table public.direct_messages enable row level security;
create table public.moments_posts (
  id uuid primary key, uid bigint not null, kind text, body text,
  hidden_at timestamptz, hidden_by bigint, expires_at timestamptz,
  created_at timestamptz default now());
create table public.moment_comments (id uuid primary key, post_id uuid, uid bigint);
alter table public.profiles enable row level security;
alter table public.moments_posts enable row level security;
grant select on public.moments_posts to authenticated;
create policy "moments_posts select" on public.moments_posts
  for select to authenticated using (true);
create publication supabase_realtime;
alter publication supabase_realtime add table public.moments_posts;
alter publication supabase_realtime add table public.moment_comments;
create function public.admin_set_ban(
  p_target_uid bigint, p_reason text, p_duration_days integer)
returns table (ban_protocol text)
language plpgsql security definer set search_path = public, auth as $$
declare actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then raise exception 'Sessão verificada necessária'
    using errcode = '42501'; end if;
  if p_target_uid = 1 then raise exception 'UID 1 imune'
    using errcode = '42501'; end if;
  if actor <> 1 and p_target_uid <= 3 then raise exception 'Só UID 1'
    using errcode = '42501'; end if;
  update public.profiles set banned_at = now(),
    banned_until = case when p_duration_days is null then null
      else now() + make_interval(days => p_duration_days) end
   where uid = p_target_uid;
  return query select 'PROTO-' || p_target_uid::text;
end $$;
create function public.admin_create_grant(
  p_to_uid bigint, p_kind text, p_item_id text, p_amount integer,
  p_duration_days integer)
returns setof public.admin_grants
language plpgsql security definer set search_path = public, auth as $$
declare actor bigint := public.falou_verified_actor_uid(3);
        r public.admin_grants;
begin
  if actor is null then raise exception 'Sessão verificada necessária'
    using errcode = '42501'; end if;
  insert into public.admin_grants
    (to_uid, kind, item_id, amount, duration_days, created_by)
  values (p_to_uid, p_kind, p_item_id, p_amount, p_duration_days, actor)
  returning * into r;
  return next r;
end $$;
grant execute on function public.admin_create_grant(bigint,text,text,integer,integer)
  to authenticated;
create function public.admin_set_report_status(p_report_id uuid, p_status text)
returns boolean language plpgsql security definer
set search_path = public, auth as $$
declare actor bigint := public.falou_verified_actor_uid(50);
begin
  if actor is null then raise exception 'Sessão verificada necessária'
    using errcode = '42501'; end if;
  update public.reports set status = p_status where id = p_report_id;
  return found;
end $$;
grant execute on function public.admin_set_report_status(uuid, text)
  to authenticated;
create function public.admin_new_room_code(p_owner_uid bigint)
returns text language sql as $$ select '123456' $$;
create function public.admin_room_state(p_owner_uid bigint)
returns jsonb language sql as $$ select '{"exists":false}'::jsonb $$;
grant execute on function public.admin_room_state(bigint) to authenticated;
create function public.admin_clear_official() returns integer
language plpgsql as $$
begin
  if public.falou_verified_actor_uid(1) is null then
    raise exception 'só UID 1'; end if;
  return 0;
end $$;
create function public.falou_protect_room_legacy_code() returns trigger
language plpgsql as $$ begin return NEW; end $$;
create trigger falou_protect_room_legacy_code
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room_legacy_code();
insert into public.profiles (uid, email, auth_id, display_name, pet_id) values
  (1, 'dono@exemplo', '11111111-1111-4111-8111-111111111111', 'PUDIM', 'misterioso'),
  (2, 'a2@exemplo', '22222222-2222-4222-8222-222222222222', 'Super2', 'astuto'),
  (100000, 'lago@exemplo', '66666666-6666-4666-8666-666666666666', 'Lago', 'carismatico'),
  (100001, 'comum@exemplo', '77777777-7777-4777-8777-777777777777', 'Comum', 'energetico'),
  (100002, 'banido@exemplo', '88888888-8888-4888-8888-888888888888', 'Banido', 'ousado'),
  (100003, 'novo@exemplo', '99999999-9999-4999-8999-999999999999', 'Novo', 'apaixonado');
update public.profiles set registration_complete = false where uid = 100003;
update public.profiles set banned_at = now() where uid = 100002;
insert into public.rooms (code, owner_uid, legacy_code) values
  ('100001', 1, 'V2KZNM'), ('100002', 2, null), ('100003', 100000, null);
insert into public.room_members (room_id, uid)
  select id, 100001 from public.rooms where owner_uid = 100000;
insert into public.room_members (room_id, uid)
  select id, 100002 from public.rooms where owner_uid = 100000;
insert into public.room_members (room_id, uid)
  select id, 1 from public.rooms where owner_uid = 100000;
insert into public.moments_posts (id, uid, kind, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1, 'moment', 'momento do dono'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 100000, 'moment', 'momento do lago');
`;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond) {
  if (cond) { pass++; console.log('OK  ', name); }
  else { fail++; fails.push(name); console.log('FAIL', name); }
}
async function as(db, uid, sql, owner = false) {
  await db.exec(`reset role;
    select set_config('test.uid', '${uid ?? ''}', false),
           set_config('test.owner', '${owner}', false);
    set role authenticated;`);
  try { return await db.query(sql); }
  finally { await db.exec('reset role;'); }
}
async function throws(db, uid, sql, owner = false) {
  try { await as(db, uid, sql, owner); return false; }
  catch (e) { return e.message; }
}
async function novaDb({ com091 = true, com092 = true, extra = '' } = {}) {
  const db = new PGlite();
  await db.exec(BASE);
  if (extra) await db.exec(extra);
  if (com091) await db.exec(sql091);
  if (com092) await db.exec(sql092);
  return db;
}

// ---------- cenário principal: 091 -> 092 -> 090 ----------
{
  const db = await novaDb();
  let r = await db.query(`select
    to_regclass('public.wallets') as w, to_regclass('public.gold_claims') as g,
    to_regclass('public.moment_reactions') as mr,
    to_regclass('public.global_announcements') as ga`);
  ok('fixture sem carteira sintética, com objetos 091/092',
    r.rows[0].w === null && r.rows[0].g === null
    && r.rows[0].mr !== null && r.rows[0].ga !== null);
  try { await db.exec(fingerprint); ok('fingerprint executa (read-only)', true); }
  catch (e) { ok('fingerprint executa: ' + e.message, false); }

  await db.exec(sql090);
  ok('090 aplica pós-091/092 sem wallets (gold_claims nasce fechada)', true);
  r = await db.query(`select
    to_regclass('public.wallets') as w, to_regclass('public.gold_claims') as g,
    (select count(*)::int from pg_policies where schemaname='public'
       and tablename like 'domino\\_%') as pol,
    has_function_privilege('anon','public.domino_create(text,integer,text)','execute') as anon_rpc,
    has_function_privilege('authenticated','public.domino_create(text,integer,text)','execute') as auth_rpc,
    has_function_privilege('authenticated','public.domino_credit_gold(uuid)','execute') as auth_helper,
    has_table_privilege('authenticated','public.domino_matches','select') as auth_tab`);
  ok('nenhuma carteira nasceu; gold_claims fechada; grants mínimos',
    r.rows[0].w === null && r.rows[0].g !== null && r.rows[0].pol === 0
    && r.rows[0].anon_rpc === false && r.rows[0].auth_rpc === true
    && r.rows[0].auth_helper === false && r.rows[0].auth_tab === false);

  // mesa: só dono abre, comum senta, dono começa (2 humanos + bots)
  ok('não-dono abrir mesa recusado',
    !!(await throws(db, 100001,
      `select public.domino_create('100003', 50, 'acao-teste-0001')`)));
  r = await as(db, 100000,
    `select public.domino_create('100003', 50, 'acao-teste-0002') as j`);
  ok('dono abre mesa meta 50', r.rows[0].j.status === 'lobby'
    && r.rows[0].j.meta === 50 && r.rows[0].j.mySeat === 0);
  r = await as(db, 100001,
    `select public.domino_act('100003','join','{}'::jsonb,'acao-teste-0003',null) as j`);
  ok('comum senta na mesa', r.rows[0].j.mySeat === 1);
  ok('banido não joga',
    !!(await throws(db, 100002,
      `select public.domino_state('100003')`)));
  ok('cadastro incompleto não joga',
    !!(await throws(db, 100003,
      `select public.domino_state('100003')`)));
  ok('UID 1 impostor (sem prova do dono) não joga',
    !!(await throws(db, 1, `select public.domino_state('100003')`, false)));
  r = await as(db, 1, `select public.domino_state('100003') as j`, true);
  ok('UID 1 verificado vê a mesa (plateia, sem mão)',
    r.rows[0].j.mySeat === null && r.rows[0].j.myHand.length === 0);
  r = await as(db, 100000,
    `select public.domino_act('100003','start','{}'::jsonb,'acao-teste-0004',null) as j`);
  ok('partida começa, minha mão vem, dorme = 4',
    r.rows[0].j.status === 'playing' && r.rows[0].j.sleepCount === 4
    && r.rows[0].j.myHand.length >= 5);
  const maoDono = JSON.stringify(r.rows[0].j.myHand);
  r = await as(db, 100001, `select public.domino_state('100003') as j`);
  ok('mão alheia não vaza (só contagem, revealed null)',
    r.rows[0].j.seats.every(s => s.revealed === null)
    && JSON.stringify(r.rows[0].j.myHand) !== maoDono);
  r = await as(db, 100000, `select public.domino_festa_list() as j`);
  ok('festa lista a mesa pública', Array.isArray(r.rows[0].j)
    && r.rows[0].j.some(x => x.roomCode === '100003'));

  // ouro: partida encerrada forjada no estado (postgres), crédito real
  const matchId = (await db.query(
    `select id from public.domino_matches limit 1`)).rows[0].id;
  await db.exec(`
    update public.domino_matches set status = 'finished',
      state = state || jsonb_build_object(
        'status','finished','winnerTeam','A','goldCredited',false,
        'manualMoves', jsonb_build_object('100000', 8, '100001', 7),
        'autoMoves', jsonb_build_object('100000', 1, '100001', 0))
     where id = '${matchId}';`);
  await db.query(`select public.domino_credit_gold('${matchId}')`);
  r = await db.query(`select uid, wanted, credited, wallet_status,
                             wallet_paid_at
                        from public.domino_gold_credits order by uid`);
  ok('ouro registrado pendente: vencedor 15, perdedor 10',
    r.rows.length === 2 && r.rows[0].credited === 15
    && r.rows[1].credited === 10
    && r.rows.every(x => x.wallet_status === 'pending'
                      && x.wallet_paid_at === null));
  r = await db.query(`select count(*)::int as n
                        from information_schema.columns
                       where table_schema='public'
                         and table_name='profiles'
                         and column_name in ('coins','diamonds')`);
  ok('nenhuma coluna de saldo nasceu em profiles', r.rows[0].n === 0);
  await db.exec(`update public.domino_matches
    set state = jsonb_set(state, '{goldCredited}', 'false')
    where id = '${matchId}';`);
  await db.query(`select public.domino_credit_gold('${matchId}')`);
  r = await db.query(`select coalesce(sum(credited),0)::int as s
                        from public.domino_gold_credits
                       where uid = 100000 and match_epoch = 1`);
  ok('replay do registro não duplica (idempotência PK)',
    r.rows[0].s === 15);
  r = await db.query(`select amount::int as a, requested::int as q
                        from public.gold_claims
                       where uid = 100000 and source = 'domino'`);
  ok('espelho gold_claims source=domino 15/15 sem duplicar no replay',
    r.rows.length === 1 && r.rows[0].a === 15 && r.rows[0].q === 15);

  // teto 40/dia: pré-semeia 35 hoje, nova época só credita 5
  await db.exec(`
    insert into public.domino_gold_credits
      (match_id, match_epoch, uid, wanted, credited, manual_moves, claim_day)
    values ('${matchId}', 90, 100000, 20, 20, 9,
            (now() at time zone 'America/Sao_Paulo')::date);
    update public.domino_matches set
      state = state || jsonb_build_object(
        'status','finished','winnerTeam','A','goldCredited',false,
        'matchEpoch', 2)
     where id = '${matchId}';`);
  await db.query(`select public.domino_credit_gold('${matchId}')`);
  r = await db.query(`select credited from public.domino_gold_credits
    where match_id = '${matchId}' and match_epoch = 2 and uid = 100000`);
  ok('teto 40/dia Dominó segura (15+20 já hoje, só +5 de 15)',
    r.rows[0].credited === 5);
  r = await db.query(`select coalesce(sum(credited),0)::int as s
                        from public.domino_gold_credits
                       where uid = 100000
                         and claim_day = (now() at time zone
                           'America/Sao_Paulo')::date`);
  ok('registrado no dia bate no teto 40', r.rows[0].s === 40);

  // anti-AFK: manual < 6 rende 0
  await db.exec(`
    update public.domino_matches set
      state = state || jsonb_build_object(
        'status','finished','winnerTeam','B','goldCredited',false,
        'matchEpoch', 3,
        'manualMoves', jsonb_build_object('100000', 2, '100001', 9),
        'autoMoves', jsonb_build_object('100000', 9, '100001', 0))
     where id = '${matchId}';`);
  await db.query(`select public.domino_credit_gold('${matchId}')`);
  r = await db.query(`select credited from public.domino_gold_credits
    where match_id = '${matchId}' and match_epoch = 3 and uid = 100000`);
  ok('anti-AFK: 2 manuais rende 0', r.rows[0].credited === 0);

  // sala banida pela 091 não joga nem lista
  await db.exec(`update public.rooms
    set banned_until = now() + interval '1 day', ban_reason = 'teste',
        banned_by = 1
    where owner_uid = 100000;`);
  ok('sala suspensa: dono não vê mesa',
    !!(await throws(db, 100000, `select public.domino_state('100003')`)));
  r = await as(db, 100001, `select public.domino_festa_list() as j`);
  ok('sala suspensa fora da Festa',
    !r.rows[0].j.some(x => x.roomCode === '100003'));
  await db.exec(`update public.rooms set banned_until = null,
    ban_reason = null, banned_by = null where owner_uid = 100000;`);

  // 091/092 intactos depois da 090
  r = await db.query(`select
    to_regclass('public.moment_reactions') as mr,
    to_regprocedure('public.admin_ban_room(bigint,integer,text)') as ban,
    (select count(*)::int from pg_trigger
      where tgname in ('falou_protect_room_moderation',
                       'room_members_block_banned')
        and not tgisinternal) as trig`);
  ok('objetos 091/092 intactos', r.rows[0].mr !== null
    && r.rows[0].ban !== null && r.rows[0].trig === 2);

  // rollback de contenção: RPC fora, dado preservado
  await db.exec(rollback);
  r = await db.query(`select
    has_function_privilege('authenticated','public.domino_create(text,integer,text)','execute') as rpc,
    (select count(*)::int from public.domino_gold_credits) as creditos,
    (select coalesce(sum(credited),0)::int from public.domino_gold_credits
      where uid = 100000 and wallet_status='pending') as pendente`);
  ok('contenção revoga RPC e preserva ledger pendente',
    r.rows[0].rpc === false && r.rows[0].creditos >= 4
    && r.rows[0].pendente === 40);
  await db.close();
}

// ---------- gold_claims pré-existente (produção 2026-12-22) ----------
{
  const db = await novaDb({ extra: `
    create function public.falou_today_sp() returns date
    language sql stable as $$
      select (now() at time zone 'America/Sao_Paulo')::date;
    $$;
    revoke all on function public.falou_today_sp()
      from public, anon, authenticated;
    create table public.gold_claims (
      uid bigint not null, claim_day date not null,
      source text not null, ref text not null default '',
      amount bigint not null check (amount >= 0),
      requested bigint not null check (requested >= 0),
      created_at timestamptz not null default now(),
      primary key (uid, claim_day, source, ref));
    alter table public.gold_claims enable row level security;
    grant select, insert on public.gold_claims to authenticated;
    insert into public.gold_claims (uid, claim_day, source, ref, amount, requested)
    values (100000, (now() at time zone 'America/Sao_Paulo')::date,
            'room_daily', 'SALA1', 290, 100),
           (100001, (now() at time zone 'America/Sao_Paulo')::date,
            'checkin', '', 300, 80);` });
  {
    const f = await db.query(`select
      (select string_agg(column_name, ',' order by ordinal_position)
         from information_schema.columns
        where table_schema='public' and table_name='gold_claims') as cols,
      (select relrowsecurity from pg_class
        where oid='public.gold_claims'::regclass) as rls,
      (select count(*)::int from pg_policies
        where schemaname='public' and tablename='gold_claims') as policies`);
    ok('gold_claims formato real produção uid,claim_day,source,ref,amount,requested,created_at RLS policies0',
      f.rows[0].cols === 'uid,claim_day,source,ref,amount,requested,created_at'
      && f.rows[0].rls === true && f.rows[0].policies === 0);
  }
  try { await db.exec(fingerprint); ok('fingerprint com gold_claims executa', true); }
  catch (e) { ok('fingerprint com gold_claims: ' + e.message, false); }
  await db.exec(sql090);
  ok('090 coexiste com gold_claims + falou_today_sp 055 (não aborta)', true);
  {
    const h = await db.query(`select
      public.falou_today_sp() = (now() at time zone 'America/Sao_Paulo')::date as dia_ok,
      pg_get_function_identity_arguments(
        'public.falou_today_sp()'::regprocedure) as args`);
    ok('falou_today_sp preservado () returns date America/Sao_Paulo',
      h.rows[0].dia_ok === true && h.rows[0].args === '');
  }
  let r = await db.query(`select
    has_table_privilege('authenticated','public.gold_claims','select') as sel,
    has_table_privilege('authenticated','public.gold_claims','insert') as ins`);
  ok('090 fecha grants abertos da gold_claims pré-existente',
    r.rows[0].sel === false && r.rows[0].ins === false);
  r = await as(db, 100000,
    `select public.domino_create('100003', 50, 'acao-gc-0001') as j`);
  await as(db, 100001,
    `select public.domino_act('100003','join','{}'::jsonb,'acao-gc-0002',null) as j`);
  const matchId = (await db.query(
    `select id from public.domino_matches limit 1`)).rows[0].id;
  await db.exec(`
    update public.domino_matches set status = 'finished',
      state = state || jsonb_build_object(
        'status','finished','winnerTeam','A','goldCredited',false,
        'manualMoves', jsonb_build_object('100000', 8, '100001', 7),
        'autoMoves', jsonb_build_object('100000', 0, '100001', 0))
     where id = '${matchId}';`);
  await db.query(`select public.domino_credit_gold('${matchId}')`);
  r = await db.query(`select uid, wanted, credited
                        from public.domino_gold_credits order by uid`);
  ok('teto geral 300: 290 de outra fonte -> Dominó só +10 de 15; 300 cheio -> 0',
    r.rows[0].credited === 10 && r.rows[1].credited === 0);
  r = await db.query(`select coalesce(sum(amount),0)::int as s
                        from public.gold_claims
                       where uid = 100000
                         and claim_day = (now() at time zone
                           'America/Sao_Paulo')::date`);
  ok('gold_claims do dia soma 300 exatos (290+10 espelhado)',
    r.rows[0].s === 300);
  await db.close();
}

// ---------- variantes fail-closed (nomeando a coluna/objeto) ----------
async function variante(nome, opts, trecho) {
  const db = await novaDb(opts);
  let msg = false;
  try { await db.exec(sql090); } catch (e) { msg = e.message; }
  try { await db.exec('rollback;'); } catch { /* sem transação aberta */ }
  ok(nome, !!msg && msg.includes(trecho));
  if (!msg || !msg.includes(trecho)) console.log('   msg:', msg);
  const r = await db.query(
    `select to_regclass('public.domino_matches') as m`);
  ok(nome + ' — nada aplicado', r.rows[0].m === null);
  await db.close();
}
await variante('sem 092 aborta nomeando moment_reactions',
  { com092: false }, 'moment_reactions');
await variante('sem 091 aborta nomeando objeto do painel',
  { com091: false }, 'global_announcements');
// photo_removed_at e as outras 8 colunas de perfil EXISTEM em
// produção e estão na fixture base: o cenário principal já prova
// que a 090 aplica com elas presentes (não aborta).
await variante('wallets presente aborta (crédito duplo)',
  { extra: 'create table public.wallets (uid bigint primary key, crystals int);' },
  'wallets');
await variante('coins presente aborta nomeando profiles.coins',
  { extra: 'alter table public.profiles add column coins integer;' },
  'profiles.coins');
await variante('gold_claims formato errado aborta nomeando',
  { extra: 'create table public.gold_claims (uid bigint primary key);' },
  'gold_claims');
await variante('gold_claims user_id/day_key aborta nomeando',
  { extra: `create table public.gold_claims (
      user_id bigint not null, day_key date not null,
      source text not null, ref text not null default '',
      amount bigint not null, requested bigint not null,
      created_at timestamptz not null default now(),
      primary key (user_id, day_key, source, ref));
    alter table public.gold_claims enable row level security;` },
  'gold_claims');
await variante('gold_claims sem RLS aborta nomeando',
  { extra: `create table public.gold_claims (
      uid bigint not null, claim_day date not null,
      source text not null, ref text not null default '',
      amount bigint not null, requested bigint not null,
      created_at timestamptz not null default now(),
      primary key (uid, claim_day, source, ref));` },
  'gold_claims sem RLS');
await variante('falou_today_sp corpo divergente aborta nomeando',
  { extra: `create function public.falou_today_sp() returns date
      language sql stable as $$ select current_date; $$;` },
  'falou_today_sp em assinatura desconhecida');
await variante('falou_today_sp retorno divergente aborta nomeando',
  { extra: `create function public.falou_today_sp() returns text
      language sql stable as $$
        select ((now() at time zone 'America/Sao_Paulo')::date)::text; $$;` },
  'falou_today_sp em assinatura desconhecida');
await variante('falou_today_sp overload aborta nomeando',
  { extra: `create function public.falou_today_sp() returns date
      language sql stable as $$
        select (now() at time zone 'America/Sao_Paulo')::date; $$;
    create function public.falou_today_sp(text) returns date
      language sql stable as $$
        select (now() at time zone 'America/Sao_Paulo')::date; $$;` },
  'falou_today_sp em assinatura desconhecida');
await variante('diamonds presente aborta nomeando profiles.diamonds',
  { extra: 'alter table public.profiles add column diamonds integer;' },
  'profiles.diamonds');

console.log(`\n${pass} ok, ${fail} falha(s)`);
if (fail) { console.log('FALHAS:', fails.join(' | ')); process.exit(1); }
