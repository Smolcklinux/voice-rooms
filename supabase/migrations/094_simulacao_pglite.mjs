// Ponte 094 (carteira no servidor) — simulação PGlite, artefato do lote.
// Base mínima pós-091+090 SEM wallets/economy_*/profiles.coins, COM
// gold_claims pré-existente no formato exato de produção (RLS,
// policies=0) e ouro pendente do Dominó espelhado nela. NÃO prova
// produção: fingerprint real
// continua obrigatório antes de aplicar. Nada aqui publica/aplica.
// Como rodar (PGlite não é dependência do app):
//   mkdir -p /tmp/pglite092 && cd /tmp/pglite092
//   npm init -y && npm install @electric-sql/pglite
//   PGLITE_MODULE=/tmp/pglite092/node_modules/@electric-sql/pglite/dist/index.js \
//     node ~/workspace/fallou-carteira-servidor/sql/094_simulacao_pglite.mjs
import { readFileSync } from 'node:fs';
let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite'));
} catch {
  console.error('PGlite ausente: instale em /tmp e aponte PGLITE_MODULE (ver cabeçalho). Simulação NÃO rodou.');
  process.exit(2);
}
const aqui = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const sql094 = aqui('094_ponte_carteira_servidor.sql');
const rollback = aqui('094_ponte_carteira_servidor_rollback.sql');
const fingerprint = aqui('094_fingerprint_somente_leitura.sql');

const BASE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
create function public.falou_confirmed_auth_email() returns text language sql stable as $$ select 'x@x' $$;
create function public.falou_my_uid() returns bigint language plpgsql stable security definer set search_path=public,auth as $$
declare v bigint := nullif(current_setting('test.uid',true),'')::bigint;
begin
  if v is not null and exists(select 1 from public.profiles p where p.uid=v and p.auth_id is not null) then return v; end if;
  return null;
end $$;
grant execute on function public.falou_my_uid() to authenticated;
create function public.falou_is_verified_owner() returns boolean language sql stable as $$
  select nullif(current_setting('test.uid',true),'')::bigint = 1 $$;
revoke all on function public.falou_is_verified_owner() from public, anon, authenticated;
create function public.falou_verified_actor_uid(p_max_uid bigint) returns bigint language plpgsql stable security definer set search_path=public,auth as $$
declare v bigint := public.falou_my_uid(); e text := public.falou_confirmed_auth_email();
begin
  if v is null or e is null or v > p_max_uid then return null; end if;
  if v = 1 and not public.falou_is_verified_owner() then return null; end if;
  if exists(select 1 from public.profiles p where p.uid=v and (p.panel_revoked_at is not null
     or (p.banned_at is not null and (p.banned_until is null or p.banned_until > now())))) then return null; end if;
  return v;
end $$;
create function public.falou_valid_uid(p_uid bigint) returns boolean language sql immutable as $$
  select p_uid between 1 and 50 or p_uid >= 100000 $$;
create table public.profiles (
  uid bigint primary key, email text, auth_id uuid, display_name text,
  created_at timestamptz default now(), equipped_frame text,
  banned_at timestamptz, banned_until timestamptz,
  panel_revoked_at timestamptz, pet_id text);
-- triggers reais de profiles (051 photo before update; 053/055 merit
-- before insert/update) — stubs de corpo, forma exata pinada na 094
create function public.falou_photo_removal_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger falou_photo_removal_guard before update on public.profiles
  for each row execute function public.falou_photo_removal_guard();
create function public.falou_protect_merit_columns() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger falou_protect_merit_columns before insert or update on public.profiles
  for each row execute function public.falou_protect_merit_columns();
create table public.admin_grants (
  id uuid primary key default gen_random_uuid(), to_uid bigint, kind text,
  item_id text, amount integer, duration_days integer, created_by bigint,
  created_at timestamptz default now(), claimed_at timestamptz,
  reason text, idempotency_key text);
create unique index admin_grants_idempotency_uidx on public.admin_grants(idempotency_key) where idempotency_key is not null;
alter table public.admin_grants enable row level security;
create policy "admin_grants select" on public.admin_grants for select using (true);
create policy "admin_grants insert" on public.admin_grants for insert with check (true);
create policy "admin_grants update" on public.admin_grants for update using (true) with check (true);
grant all on public.admin_grants to anon, authenticated;
create table public.owned_items (uid bigint, kind text, item_id text, permanent boolean, expires_at timestamptz);
create table public.welcome_claims (uid bigint primary key, frame_id text);
alter table public.welcome_claims enable row level security;
create table public.admin_audit_log (id uuid primary key default gen_random_uuid(),
  actor_uid bigint not null, action text not null, target_uid bigint,
  summary text not null, reason text, created_at timestamptz not null default now());
alter table public.admin_audit_log enable row level security;
create function public.falou_admin_audit(p_actor bigint,p_action text,p_target bigint,p_summary text,p_reason text default null)
returns void language sql security definer set search_path=public,auth as $$
  insert into public.admin_audit_log(actor_uid,action,target_uid,summary,reason)
  values(p_actor,p_action,p_target,left(p_summary,300),p_reason) $$;
create function public.admin_create_grant_v2(p_to_uid bigint,p_kind text,p_item_id text default null,
  p_amount integer default null,p_duration_days integer default null,p_reason text default null,
  p_idempotency_key text default null) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(3); g public.admin_grants;
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  if p_kind='crystals' and actor<>1 then raise exception 'Distribuir diamantes é só do UID 1.' using errcode='42501'; end if;
  insert into public.admin_grants(to_uid,kind,item_id,amount,duration_days,created_by,reason,idempotency_key)
  values(p_to_uid,p_kind,p_item_id,p_amount,p_duration_days,actor,p_reason,p_idempotency_key)
  on conflict (idempotency_key) where idempotency_key is not null do nothing returning * into g;
  if g.id is null then select * into g from public.admin_grants where idempotency_key=p_idempotency_key;
    return jsonb_build_object('already',true,'grant',to_jsonb(g)); end if;
  return jsonb_build_object('already',false,'grant',to_jsonb(g));
end $$;
grant execute on function public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text) to authenticated;
create function public.admin_panel_snapshots(p_uids bigint[])
returns table(uid bigint,crystals_balance bigint,coins_balance bigint,pending_crystals bigint,owned_frame_ids text[],welcome_claimed boolean)
language plpgsql stable security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  return query select p.uid,null::bigint,null::bigint,0::bigint,array[]::text[],false
    from public.profiles p where p.uid=any(p_uids);
end $$;
grant execute on function public.admin_panel_snapshots(bigint[]) to authenticated;
create table public.rooms (id uuid primary key default gen_random_uuid(), code text, owner_uid bigint,
  banned_until timestamptz, ban_reason text, banned_by bigint);
create table public.gifts_log (id uuid primary key default gen_random_uuid(),
  room_id uuid not null, from_uid bigint not null, to_uid bigint not null,
  gift_id text not null, amount integer not null, created_at timestamptz default now());
alter table public.gifts_log enable row level security;
create policy "gifts_log select" on public.gifts_log for select using (true);
create policy "gifts_log insert" on public.gifts_log for insert with check (true);
grant all on public.gifts_log to anon, authenticated;
create table public.invites (inviter_uid bigint, invitee_uid bigint, code text);
create table public.invite_chests (uid bigint, chest integer, primary key(uid,chest));
alter table public.invites enable row level security;
alter table public.invite_chests enable row level security;
insert into public.profiles(uid,email,auth_id,created_at,pet_id) values
 (1,'dono@x',gen_random_uuid(),now()-interval '30 days','misterioso'),
 (2,'dois@x',gen_random_uuid(),now()-interval '30 days','astuto'),
 (3,'tres@x',gen_random_uuid(),now()-interval '30 days','ousado'),
 (4,'staff@x',gen_random_uuid(),now()-interval '30 days','fofo'),
 (100000,'lago@x',gen_random_uuid(),now()-interval '20 days','carismatico'),
 (100001,'novo@x',gen_random_uuid(),now()-interval '20 days','energetico'),
 (100002,'absurdo@x',gen_random_uuid(),now()-interval '20 days','apaixonado'),
 (100003,'mesmoaparelho@x',gen_random_uuid(),now()-interval '20 days','astuto');
insert into public.welcome_claims values (100000,'frame-constelacao-carismatico');
insert into public.invites values (100001,100000,'COD');
insert into public.invite_chests values (100000,1);
-- entrega pendente do painel para o Lago (não estava no saldo local)
insert into public.admin_grants(to_uid,kind,amount,created_by,reason,idempotency_key)
values (100000,'crystals',700,1,'teste','grant-pendente-1');
insert into public.rooms(code,owner_uid) values ('SALA1',1);
create table public.room_members (id uuid primary key default gen_random_uuid(),
  room_id uuid not null, uid bigint not null, unique(room_id,uid));
insert into public.room_members(room_id,uid)
  select id, u from public.rooms, unnest(array[1,100000,100001]) as u;
create table public.retired_uids (uid bigint primary key, reason text);
-- Dominó 090 de pé (formato exato) + gold_claims de produção com
-- espelho source='domino'. Pendente NÃO está em saldo nenhum.
create table public.domino_matches (id uuid primary key, room_id uuid,
  state jsonb not null default '{}'::jsonb, status text not null default 'finished');
create table public.domino_gold_credits (
  match_id uuid not null references public.domino_matches(id) on delete cascade,
  match_epoch int not null check (match_epoch >= 1),
  uid bigint not null,
  wanted int not null check (wanted >= 0),
  credited int not null check (credited >= 0),
  manual_moves int not null check (manual_moves >= 0),
  claim_day date not null,
  wallet_status text not null default 'pending'
    check (wallet_status in ('pending','paid','void')),
  wallet_paid_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (match_id, match_epoch, uid),
  check ((wallet_status = 'paid') = (wallet_paid_at is not null)));
alter table public.domino_gold_credits enable row level security;
revoke all on public.domino_gold_credits from public, anon, authenticated;
create table public.gold_claims (
  uid bigint not null, claim_day date not null, source text not null,
  ref text not null default '', amount bigint not null check (amount >= 0),
  requested bigint not null check (requested >= 0),
  created_at timestamptz not null default now(),
  primary key (uid, claim_day, source, ref));
alter table public.gold_claims enable row level security;
revoke all on public.gold_claims from public, anon, authenticated;
create function public.domino_credit_gold(p_match_id uuid) returns void
language plpgsql security definer set search_path=public as $$ begin end $$;
revoke all on function public.domino_credit_gold(uuid) from public, anon, authenticated;
-- RPCs do Dominó (stubs: fingerprint confere existência/grants)
create function public.domino_state(p_code text) returns jsonb language sql security definer set search_path=public as $$ select '{}'::jsonb $$;
create function public.domino_create(p_code text, p_target integer, p_key text) returns jsonb language sql security definer set search_path=public as $$ select '{}'::jsonb $$;
create function public.domino_act(p_code text, p_action text, p_payload jsonb, p_key text, p_version bigint) returns jsonb language sql security definer set search_path=public as $$ select '{}'::jsonb $$;
create function public.domino_festa_list() returns jsonb language sql security definer set search_path=public as $$ select '[]'::jsonb $$;
revoke all on function public.domino_state(text), public.domino_create(text,integer,text),
  public.domino_act(text,text,jsonb,text,bigint), public.domino_festa_list() from public, anon;
grant execute on function public.domino_state(text), public.domino_create(text,integer,text),
  public.domino_act(text,text,jsonb,text,bigint), public.domino_festa_list() to authenticated;
insert into public.domino_matches(id) select ('11111111-1111-4111-8111-' || lpad(g::text,12,'0'))::uuid
  from generate_series(1,30) g;
-- seeds: (match n, uid, dias atrás, wanted, credited, espelho amount ou null=sem espelho)
insert into public.domino_gold_credits(match_id,match_epoch,uid,wanted,credited,manual_moves,claim_day)
select ('11111111-1111-4111-8111-' || lpad(n::text,12,'0'))::uuid, 1, uid, wanted, credited, 10,
       (now() at time zone 'America/Sao_Paulo')::date - dias
  from (values
    (1,100000,2,15,15),(2,100000,1,25,25),(3,100000,1,0,0),
    (4,100001,3,15,15),(5,100002,1,15,15),
    (6,100003,1,15,15),(7,100003,1,10,10),
    (8,10000001,2,15,15),(9,1,1,15,15)) as t(n,uid,dias,wanted,credited);
insert into public.gold_claims(uid,claim_day,source,ref,amount,requested)
select uid, (now() at time zone 'America/Sao_Paulo')::date - dias, 'domino',
       '11111111-1111-4111-8111-' || lpad(n::text,12,'0') || ':1', amount, wanted
  from (values
    (1,100000,2,15,15),(2,100000,1,25,25),(3,100000,1,0,0),
    (4,100001,3,15,15),(5,100002,1,15,15),
    (6,100003,1,15,14),
    (8,10000001,2,15,15),(9,1,1,15,15)) as t(n,uid,dias,wanted,amount);
`;

const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`ok - ${name}`); }
  else { fail++; console.log(`FALHOU - ${name} ${extra}`); }
};
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const asUid = async (uid) => { await db.query(`select set_config('test.uid','${uid}',false)`); };
const throws = async (name, sql, params, re) => {
  try { await db.query(sql, params ?? undefined); ok(name, false, '(não lançou)'); }
  catch (e) { ok(name, !re || re.test(e.message), e.message); }
};
const dev = (c) => c.repeat(64);

await db.exec(BASE);
// fingerprint somente leitura roda inteiro sem erro na base
// pós-091+090 (transação read only própria, com commit no fim)
await db.exec(fingerprint);
ok('fingerprint somente leitura roda', true);

await db.exec(sql094);
ok('094 aplica na base pós-091+090 sem carteira', true);
ok('zero do Dominó terminalizou no backfill (espelho conferindo)',
  (await one(`select wallet_status from public.domino_gold_credits where uid=100000 and credited=0`)).wallet_status === 'paid');
ok('pendente >0 sem carteira continua pending (nada criado)',
  Number((await one(`select coalesce(sum(credited),0) s from public.domino_gold_credits where uid=100000 and wallet_status='pending'`)).s) === 40 &&
  Number((await one(`select count(*) c from public.wallets`)).c) === 0);
await db.exec(sql094);
ok('094 reaplica idempotente', true);

// wallet_get antes da migração: null honesto, nunca 0
await asUid(100000);
let w = await one(`select * from public.wallet_get()`);
ok('not_migrated com saldo null', w.status === 'not_migrated' && w.crystals === null && w.gold === null, JSON.stringify(w));
ok('pendente do painel visível (700)', Number(w.pending_crystals) === 700);
ok('wallet_get sem carteira não cria wallets nem paga Dominó',
  Number((await one(`select count(*) c from public.wallets where uid=100000`)).c) === 0 &&
  Number((await one(`select count(*) c from public.domino_gold_credits where uid=100000 and wallet_status='pending' and credited>0`)).c) === 2);

// migração normal: declarado 2500/1300 + pendente 700 reconcilia
let ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('a')]);
let mig = await one(`select * from public.wallet_migration_claim($1,2500,1300,$2,$3)`, [ch.nonce, dev('a'), dev('f')]);
ok('migração aceita credita declarado', mig.status === 'accepted' && Number(mig.credited_crystals) === 2500 && Number(mig.credited_gold) === 1300, JSON.stringify(mig));
ok('pendente reconcilia na migração (+700)', Number(mig.pending_credited) === 700 && Number(mig.crystals) === 3200);
ok('recibo assinado presente', typeof mig.receipt_hash === 'string' && mig.receipt_hash.length === 64);
ok('migração liquidou backlog Dominó 15+25 (gold 1300+40)', Number(mig.gold) === 1340, JSON.stringify(mig));
ok('backlog Dominó pago 1x, espelho intacto (sem reinserir)',
  Number((await one(`select count(*) c from public.domino_gold_credits where uid=100000 and wallet_status='paid' and credited>0`)).c) === 2 &&
  Number((await one(`select count(*) c from public.gold_claims where uid=100000 and source='domino'`)).c) === 3 &&
  Number((await one(`select sum(amount) s from public.gold_claims where uid=100000 and source='domino'`)).s) === 40);
ok('chaves ledger do Dominó no namespace gold-claim:<uid>:domino:<match>:<epoch>',
  Number((await one(`select count(*) c from public.wallet_ledger where uid=100000 and reason_code='domino_gold'
    and idempotency_key like 'gold-claim:100000:domino:11111111-1111-4111-8111-%:1'`)).c) === 2);
w = await one(`select * from public.wallet_get()`);
ok('wallet_get migrated saldo real', w.status === 'migrated' && Number(w.crystals) === 3200 && Number(w.gold) === 1340);
ok('reconciliar de novo paga 0 (idempotente)',
  Number((await one(`select public.falou_domino_gold_reconcile(100000) v`)).v) === 0 &&
  Number((await one(`select gold from public.wallets where uid=100000`)).gold) === 1340);

// repetir migração (outro aparelho, valor maior) não credita de novo
mig = await one(`select * from public.wallet_migration_claim('nonce-qualquer',999999,999999,$1,null)`, [dev('b')]);
ok('segunda migração é duplicate sem crédito', mig.duplicate === true && Number(mig.crystals) === 3200);

// fontes absorvidas não creditam de novo
let credit = await one(`select * from public.wallet_credit_server('welcome',null)`);
ok('welcome absorvido credita 0 duplicate', Number(credit.credited) === 0 && credit.duplicate === true);
credit = await one(`select * from public.wallet_credit_server('invite',null)`);
ok('invite absorvido credita 0', Number(credit.credited) === 0);
credit = await one(`select * from public.wallet_credit_server('invite_chest','1')`);
ok('baú absorvido credita 0', Number(credit.credited) === 0);

// débito idempotente + reuso de chave
let spend = await one(`select * from public.wallet_spend('crystal',200,'Loja','spend-key-0001')`);
ok('débito 200', Number(spend.spent) === 200 && Number(spend.balance) === 3000 && spend.duplicate === false);
spend = await one(`select * from public.wallet_spend('crystal',200,'Loja','spend-key-0001')`);
ok('replay mesma chave não debita', spend.duplicate === true && Number(spend.balance) === 3000);
await throws('chave reusada com outro valor recusa',
  `select * from public.wallet_spend('crystal',201,'Loja','spend-key-0001')`, null, /reutilizada/);
await throws('saldo insuficiente',
  `select * from public.wallet_spend('crystal',999999,'Loja','spend-key-0002')`, null, /Saldo insuficiente/);

// presente atômico + replay + catálogo do servidor
const room = await one(`select id from public.rooms limit 1`);
let gift = await one(`select * from public.gift_send_server($1,'rose',2,array[100001],'gift-key-00001')`, [room.id]);
ok('presente debita preço*qtd', Number(gift.total) === 20 && Number(gift.crystals) === 2980);
gift = await one(`select * from public.gift_send_server($1,'rose',2,array[100001],'gift-key-00001')`, [room.id]);
ok('presente replay não debita', gift.duplicate === true && Number(gift.crystals) === 2980);
ok('gifts_log registrou 1x', Number((await one(`select count(*) c from public.gifts_log`)).c) === 1);
await throws('presente fora do catálogo recusa',
  `select * from public.gift_send_server(null,'nao-existe',1,array[100001],'gift-key-00002')`, null, /catálogo/);
await throws('presente para si mesmo recusa',
  `select * from public.gift_send_server(null,'rose',1,array[100000],'gift-key-00003')`, null, /Destinatário inválido/);

// troca + teto diário
let ex = await one(`select * from public.exchange_crystal_gold('exchange-key-01')`);
ok('troca 100->70', Number(ex.crystals) === 2880 && Number(ex.gold) === 1410);
ex = await one(`select * from public.exchange_crystal_gold('exchange-key-01')`);
ok('troca replay duplicate', ex.duplicate === true && Number(ex.crystals) === 2880);

// gold_claim checkin + already + teto
let gc = await one(`select * from public.gold_claim('checkin','')`);
ok('checkin credita 20', gc.status === 'claimed' && Number(gc.credited) === 20);
gc = await one(`select * from public.gold_claim('checkin','')`);
ok('checkin repetido already', gc.status === 'already' && gc.duplicate === true);
gc = await one(`select * from public.gold_claim('room_daily','SALA1')`);
ok('meta sala credita 100', Number(gc.credited) === 100 && Number(gc.earned_today) === 120);

// recarga teste com bônus + replay + pacote inválido
credit = await one(`select * from public.wallet_credit_server('test_recharge','500:123e4567-e89b-42d3-a456-426614174000')`);
ok('recarga teste 500+20% bônus', Number(credit.credited) === 600);
credit = await one(`select * from public.wallet_credit_server('test_recharge','500:123e4567-e89b-42d3-a456-426614174000')`);
ok('recarga replay duplicate 0', Number(credit.credited) === 0 && credit.duplicate === true);
await throws('pacote inválido recusa',
  `select * from public.wallet_credit_server('test_recharge','777:123e4567-e89b-42d3-a456-426614174001')`, null, /inválido/);

// valor absurdo: credita até o teto, resto quarentena
await asUid(100002);
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('c')]);
mig = await one(`select * from public.wallet_migration_claim($1,10000000,10000000,$2,null)`, [ch.nonce, dev('c')]);
ok('absurdo credita só teto plausível 10k/5k (sem hash local)', Number(mig.credited_crystals) === 10000 && Number(mig.credited_gold) === 5000, JSON.stringify(mig));
ok('Dominó do absurdo liquidou na migração (gold 5000+15)', Number(mig.gold) === 5015);
ok('excesso em quarentena', mig.status === 'quarantined_partial' && Number(mig.quarantined_crystals) === 9990000 && Number(mig.quarantined_gold) === 9995000);

// mesmo aparelho, outra conta: tudo quarentena
await asUid(100003);
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('a')]);
mig = await one(`select * from public.wallet_migration_claim($1,5000,5000,$2,null)`, [ch.nonce, dev('a')]);
ok('mesmo aparelho outra conta quarentena total',
  mig.status === 'quarantined_device' && Number(mig.credited_crystals) === 0 && Number(mig.quarantined_crystals) === 5000);

// desafio vencido/reusado
await asUid(100001);
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('d')]);
await throws('nonce errado recusa',
  `select * from public.wallet_migration_claim('errado',100,100,$1,null)`, [dev('d')], /Desafio/);
mig = await one(`select * from public.wallet_migration_claim($1,100,100,$2,null)`, [ch.nonce, dev('d')]);
ok('migração pequena aceita', mig.status === 'accepted' && Number(mig.crystals) === 100);
ok('Dominó da migração pequena liquidou (gold 100+15)', Number(mig.gold) === 115);

// UID 1 isento de teto
await asUid(1);
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('e')]);
mig = await one(`select * from public.wallet_migration_claim($1,5000000,5000000,$2,null)`, [ch.nonce, dev('e')]);
ok('UID1 migra sem teto', mig.status === 'accepted' && Number(mig.credited_crystals) === 5000000);
ok('Dominó do UID1 liquidou igual (gold 5000000+15)', Number(mig.gold) === 5000015);

// painel: UID1 vê saldo real, UID2 não, staff 4 não entra
let snap = await q(`select * from public.admin_panel_snapshots(array[100000,100001])`);
ok('snapshot UID1 saldo real', Number(snap.find((s) => Number(s.uid) === 100000).crystals_balance) > 0);
await asUid(2);
snap = await q(`select * from public.admin_panel_snapshots(array[100000])`);
ok('snapshot UID2 saldo null (privacidade)', snap[0].crystals_balance === null);
let rich = await q(`select * from public.admin_wallet_snapshots(array[100002,100003])`);
ok('snapshot rico UID2 status sem valores', rich[0].status === 'quarantined_partial' && rich[0].quarantined_crystals === null);
await asUid(4);
await throws('staff 4 sem snapshot', `select * from public.admin_panel_snapshots(array[100000])`, null, /Sessão verificada/);
await throws('staff 4 sem quarentena', `select * from public.admin_wallet_quarantine_list(10)`, null, /só do UID 1/);
await asUid(2);
await throws('UID2 não libera quarentena',
  `select * from public.admin_wallet_quarantine_release(100003,5000,5000,'x','release-key-01')`, null, /só do UID 1/);

// quarentena: listar, liberar parcial idempotente, recusar resto
await asUid(1);
let fila = await q(`select * from public.admin_wallet_quarantine_list(10)`);
ok('fila quarentena tem 100002 e 100003', fila.length === 2, JSON.stringify(fila.map((f) => f.uid)));
let rel = await one(`select * from public.admin_wallet_quarantine_release(100003,5000,5000,'conta de teste do Gabriel','release-key-01')`);
ok('liberação credita quarentena', Number(rel.crystals) === 5000 && Number(rel.quarantined_crystals) === 0);
ok('Dominó divergente/sem espelho NÃO pagou (gold só quarentena 5000)',
  Number(rel.gold) === 5000 &&
  Number((await one(`select count(*) c from public.domino_gold_credits where uid=100003 and wallet_status='pending'`)).c) === 2 &&
  Number((await one(`select count(*) c from public.gold_claims where uid=100003 and source='domino'`)).c) === 1);
rel = await one(`select * from public.admin_wallet_quarantine_release(100003,5000,5000,'conta de teste do Gabriel','release-key-01')`);
ok('liberação replay duplicate', rel.duplicate === true && Number(rel.crystals) === 5000);
let rej = await one(`select public.admin_wallet_quarantine_reject(100002,'valor absurdo sem prova') as r`);
ok('recusa excesso', rej.r === true);
fila = await q(`select * from public.admin_wallet_quarantine_list(10)`);
ok('fila vazia depois das decisões', fila.length === 0);
ok('auditoria registrou decisões',
  Number((await one(`select count(*) c from public.admin_audit_log where action like 'wallet_quarantine%'`)).c) === 2);

// entrega nova p/ conta migrada credita na hora (trigger)
await asUid(1);
await one(`select public.admin_create_grant_v2(100001,'crystals',null,333,null,'presente painel','grant-novo-0001') as r`);
await asUid(100001);
w = await one(`select * from public.wallet_get()`);
ok('grant novo creditou na hora (100+333)', Number(w.crystals) === 433 && Number(w.pending_crystals) === 0);

// ledger imutável + acesso direto fechado
await throws('ledger update barrado',
  `update public.wallet_ledger set delta = 999999 where uid = 100000`, null, /imutável/);
await throws('ledger delete barrado',
  `delete from public.wallet_ledger where uid = 100000`, null, /imutável/);
await db.query(`set role authenticated`);
await throws('authenticated sem select direto em wallets',
  `select * from public.wallets`, null, /permission denied/);
await throws('authenticated sem update em admin_grants',
  `update public.admin_grants set claimed_at = now()`, null, /permission denied/);
await db.query(`reset role`);
await db.query(`set role anon`);
await throws('anon sem execute wallet_get', `select * from public.wallet_get()`, null, /permission denied/);
await db.query(`reset role`);

// extrato só do dono
await asUid(100000);
const st = await q(`select * from public.wallet_statement(50)`);
ok('extrato tem migração+pendente+débito+presente+troca+recarga', st.length >= 6, String(st.length));
ok('extrato balance_after coerente no topo', Number(st[0].balance_after) >= 0);

// conta nova pós-ativação nasce no servidor
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100010,'nova@x',gen_random_uuid(),now()+interval '1 minute','astuto')`);
await asUid(100010);
w = await one(`select * from public.wallet_get()`);
ok('conta nova new_server 0/1000', w.status === 'new_server' && Number(w.crystals) === 0 && Number(w.gold) === 1000, JSON.stringify(w));

// ===== Importador Dominó (090 -> 094) =====
const matchUuid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const seedDomino = async (n, uid, wanted, credited, espelho, dias = 0) => {
  await db.query(`insert into public.domino_gold_credits(match_id,match_epoch,uid,wanted,credited,manual_moves,claim_day)
    values ($1,1,$2,$3,$4,10,(now() at time zone 'America/Sao_Paulo')::date - $5::int)`,
    [matchUuid(n), uid, wanted, credited, dias]);
  if (espelho !== null) await db.query(
    `insert into public.gold_claims(uid,claim_day,source,ref,amount,requested)
     values ($1,(now() at time zone 'America/Sao_Paulo')::date - $2::int,'domino',$3,$4,$5)`,
    [uid, dias, `${matchUuid(n)}:1`, espelho, wanted]);
};
// trigger no espelho: crédito+espelho (ordem da 090) paga na hora
await seedDomino(10, 100001, 12, 12, 12);
ok('trigger do espelho pagou na hora (gold 115+12)',
  Number((await one(`select gold from public.wallets where uid=100001`)).gold) === 127 &&
  (await one(`select wallet_status from public.domino_gold_credits where match_id=$1`, [matchUuid(10)])).wallet_status === 'paid');
// crédito sem espelho não paga; espelho depois dispara e paga
await seedDomino(11, 100001, 10, 10, null);
ok('crédito sem espelho fica pending, gold intacto',
  Number((await one(`select gold from public.wallets where uid=100001`)).gold) === 127 &&
  (await one(`select wallet_status from public.domino_gold_credits where match_id=$1`, [matchUuid(11)])).wallet_status === 'pending');
await db.query(`insert into public.gold_claims(uid,claim_day,source,ref,amount,requested)
  values (100001,(now() at time zone 'America/Sao_Paulo')::date,'domino',$1,10,10)`, [`${matchUuid(11)}:1`]);
ok('espelho tardio dispara pagamento (gold 137)',
  Number((await one(`select gold from public.wallets where uid=100001`)).gold) === 137);
// teto 300 do dia original: outras fontes 285 + espelho Dominó 15 = 300
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100070,'teto300@x',gen_random_uuid(),now()-interval '20 days','astuto')`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100070,0,0,'migrated')`);
await db.query(`insert into public.gold_claims(uid,claim_day,source,ref,amount,requested)
  values (100070,(now() at time zone 'America/Sao_Paulo')::date,'task','party',285,285)`);
await seedDomino(12, 100070, 15, 15, 15);
ok('Dominó pagou credited inteiro (teto já aplicado na 090)',
  Number((await one(`select gold from public.wallets where uid=100070`)).gold) === 15);
await asUid(100070);
gc = await one(`select * from public.gold_claim('task','friends')`);
ok('gold_claim soma espelho: dia fecha em 300, credita 0',
  Number(gc.credited) === 0 && Number(gc.earned_today) === 300, JSON.stringify(gc));
// sem carteira: espera, migração paga
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100050,'semcarteira@x',gen_random_uuid(),now()-interval '20 days','astuto')`);
await seedDomino(13, 100050, 15, 15, 15, 1);
await asUid(100050);
w = await one(`select * from public.wallet_get()`);
ok('sem carteira: not_migrated, nenhuma wallets criada, pendente espera',
  w.status === 'not_migrated' &&
  Number((await one(`select count(*) c from public.wallets where uid=100050`)).c) === 0 &&
  (await one(`select wallet_status from public.domino_gold_credits where match_id=$1`, [matchUuid(13)])).wallet_status === 'pending');
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('1')]);
mig = await one(`select * from public.wallet_migration_claim($1,100,100,$2,$3)`, [ch.nonce, dev('1'), dev('2')]);
ok('migração paga pendente antigo (gold 100+15)', Number(mig.gold) === 115);
// banido: segura; desbanido: paga no wallet_get
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id,banned_at)
  values (100040,'banido@x',gen_random_uuid(),now()-interval '20 days','astuto',now())`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100040,0,0,'migrated')`);
await seedDomino(14, 100040, 15, 15, 15, 1);
ok('banido não recebe (pending, gold 0)',
  Number((await one(`select gold from public.wallets where uid=100040`)).gold) === 0 &&
  (await one(`select wallet_status from public.domino_gold_credits where match_id=$1`, [matchUuid(14)])).wallet_status === 'pending');
await db.query(`update public.profiles set banned_at=null where uid=100040`);
await asUid(100040);
w = await one(`select * from public.wallet_get()`);
ok('desbanido recebe no wallet_get (gold 15)', Number(w.gold) === 15);
// saldo no teto: adia inteiro; gastou, paga inteiro
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100060,'saldoteto@x',gen_random_uuid(),now()-interval '20 days','astuto')`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100060,0,9999990,'migrated')`);
await seedDomino(15, 100060, 15, 15, 15, 1);
ok('saldo no teto adia linha inteira (sem corte parcial)',
  Number((await one(`select gold from public.wallets where uid=100060`)).gold) === 9999990 &&
  (await one(`select wallet_status from public.domino_gold_credits where match_id=$1`, [matchUuid(15)])).wallet_status === 'pending');
await asUid(100060);
await one(`select * from public.wallet_spend('gold',10,'Loja','spend-gold-teto1')`);
w = await one(`select * from public.wallet_get()`);
ok('após gastar, paga inteiro (9999980+15)', Number(w.gold) === 9999995);
// gold_daily expõe pendente sem mentir earned_today
await asUid(100003);
const gd = await one(`select public.gold_daily_get() as g`);
ok('gold_daily domino_pending_gold=25 (divergente+sem espelho)',
  Number(gd.g.domino_pending_gold) === 25 && Number(gd.g.domino_today) === 0, JSON.stringify(gd.g));
// void manual UID1: zera espelho, audita; pago/recusado e não-dono recusam
await asUid(2);
await throws('void por não-dono recusa',
  `select public.admin_domino_gold_void($1,1,100003,'teste void')`, [matchUuid(6)], /Só o UID 1/);
await asUid(1);
ok('void divergente ok', (await one(
  `select public.admin_domino_gold_void($1,1,100003,'espelho divergente confirmado') as r`, [matchUuid(6)])).r === true);
ok('void zerou espelho e auditou',
  Number((await one(`select amount from public.gold_claims where uid=100003 and source='domino'`)).amount) === 0 &&
  Number((await one(`select count(*) c from public.admin_audit_log where action='domino_gold_void'`)).c) === 1);
ok('void de novo/pago retorna false',
  (await one(`select public.admin_domino_gold_void($1,1,100003,'de novo') as r`, [matchUuid(6)])).r === false &&
  (await one(`select public.admin_domino_gold_void($1,1,100000,'pago nao') as r`, [matchUuid(1)])).r === false);
// varredura administrativa paga quem ganhou carteira depois
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100080,'varredura@x',gen_random_uuid(),now()-interval '20 days','astuto')`);
await seedDomino(16, 100080, 15, 15, 15, 2);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100080,0,0,'migrated')`);
const sweep = await q(`select * from public.falou_domino_gold_reconcile_all(50)`);
ok('varredura pagou 100080 (15)', Number(sweep.find((r) => Number(r.uid) === 100080)?.paid) === 15,
  JSON.stringify(sweep));
await db.query(`set role authenticated`);
await throws('authenticated sem execute no importador',
  `select public.falou_domino_gold_reconcile(100000)`, null, /permission denied/);
await throws('authenticated sem select em domino_gold_credits',
  `select * from public.domino_gold_credits`, null, /permission denied/);
await db.query(`reset role`);


// ===== Fiscal 80: tabelas-prova fechadas + banimento =====
await db.query(`set role authenticated`);
await throws('authenticated sem insert em welcome_claims (prova não forjável)',
  `insert into public.welcome_claims values (100000,'frame-forjado')`, null, /permission denied/);
await throws('authenticated sem insert em invites',
  `insert into public.invites values (100000,100001,'FORJA')`, null, /permission denied/);
await throws('authenticated sem insert em invite_chests',
  `insert into public.invite_chests values (100000,7)`, null, /permission denied/);
await throws('authenticated sem update em welcome_claims',
  `update public.welcome_claims set frame_id='x' where uid=100000`, null, /permission denied/);
await db.query(`reset role`);
ok('grants de escrita das tabelas-prova revogados (anon+authenticated)',
  !(await one(`select has_table_privilege('authenticated','public.welcome_claims','insert') a,
    has_table_privilege('anon','public.invites','insert') b,
    has_table_privilege('authenticated','public.invite_chests','delete') c`)).a);
// banido não credita por wallet_credit_server; prova não consumida
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id,banned_at)
  values (100090,'banidocrédito@x',gen_random_uuid(),now()-interval '20 days','astuto',now())
  on conflict (uid) do update set banned_at=now()`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100090,0,0,'migrated')
  on conflict (uid) do nothing`);
await db.query(`insert into public.welcome_claims values (100090,'frame-x') on conflict do nothing`);
await asUid(100090);
await throws('banido: wallet_credit_server welcome recusa',
  `select * from public.wallet_credit_server('welcome',null)`, null, /suspensa/);
await throws('banido: wallet_credit_server test_recharge recusa',
  `select * from public.wallet_credit_server('test_recharge','100:123e4567-e89b-42d3-a456-426614174090')`, null, /suspensa/);
ok('banido não creditou nada',
  Number((await one(`select crystals from public.wallets where uid=100090`)).crystals) === 0);
await db.query(`update public.profiles set banned_at=null where uid=100090`);
credit = await one(`select * from public.wallet_credit_server('welcome',null)`);
ok('desbanido resgata welcome (prova não consumida no ban)', Number(credit.credited) === 1000);
// UID 1 isento mesmo com banned_at gravado
await db.query(`update public.profiles set banned_at=now() where uid=1`);
ok('falou_wallet_banned(1)=false mesmo com banned_at',
  (await one(`select public.falou_wallet_banned(1) b`)).b === false);
await asUid(1);
credit = await one(`select * from public.wallet_credit_server('test_recharge','100:123e4567-e89b-42d3-a456-426614174001')`);
ok('UID1 com banned_at credita igual (isento)', Number(credit.credited) > 0);
await db.query(`update public.profiles set banned_at=null where uid=1`);

// ===== Bloqueadores 1-8 (094) =====
// 1) task_cycle sem prova não cunha, repetindo datas
await asUid(100000);
const balAntesTask = Number((await one(`select crystals from public.wallets where uid=100000`)).crystals);
for (const d of ['2026-12-01','2026-12-02','2020-01-01']) {
  await throws(`task_cycle desabilitado ${d}`,
    `select * from public.wallet_credit_server('task_cycle','${d}')`, null, /desabilitado/);
}
ok('task_cycle não cunhou nada',
  Number((await one(`select crystals from public.wallets where uid=100000`)).crystals) === balAntesTask);

// 2) namespace: chave de cliente não envenena interna nem outra conta
await db.query(`insert into public.welcome_claims values (100001,'frame-x') on conflict do nothing`);
let spendPoison = await one(`select * from public.wallet_spend('crystal',10,'Loja','welcome:100001')`);
ok('gasto com chave welcome:<vítima> vira composta própria', Number(spendPoison.spent) === 10);
await asUid(100001);
credit = await one(`select * from public.wallet_credit_server('welcome',null)`);
ok('welcome da vítima credita apesar do envenenamento', Number(credit.credited) === 1000, JSON.stringify(credit));
await asUid(100000);
await one(`select * from public.wallet_spend('crystal',10,'Loja','migration:100001:crystal')`);
ok('chave migration:<vítima> isolada no namespace do atacante',
  Number((await one(`select count(*) c from public.wallet_ledger where uid=100000 and idempotency_key='c:100000:spend:migration:100001:crystal'`)).c) === 1);
// replay valida motivo (parâmetro) do gasto
await throws('replay gasto com outro motivo recusa',
  `select * from public.wallet_spend('crystal',200,'Outra loja','spend-key-0001')`, null, /reutilizada/);
await throws('replay recarga outro pacote mesmo nonce recusa',
  `select * from public.wallet_credit_server('test_recharge','1000:123e4567-e89b-42d3-a456-426614174000')`, null, /reutilizada/);
await throws('panel_grant de outra conta recusa',
  `select * from public.wallet_credit_server('panel_grant','123e4567-e89b-42d3-a456-426614174099')`, null, /Entrega inválida/);

// 3) teto por idade: conta recém-criada declara alto, credita pouco
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100020,'jovem@x',gen_random_uuid(),now()-interval '1 hour','astuto')`);
await asUid(100020);
ch = await one(`select * from public.wallet_migration_challenge($1)`, [dev('9')]);
mig = await one(`select * from public.wallet_migration_claim($1,100000,100000,$2,$3)`, [ch.nonce, dev('9'), dev('8')]);
ok('conta jovem teto 5k cristal/1k ouro', Number(mig.credited_crystals) === 5000 && Number(mig.credited_gold) === 1000, JSON.stringify(mig));
ok('resto da jovem em quarentena', Number(mig.quarantined_crystals) === 95000 && Number(mig.quarantined_gold) === 99000);

// 5) Aristocracia só ledger + sala/membros
await asUid(100001);
await db.query(`insert into public.gifts_log(room_id,from_uid,to_uid,gift_id,amount)
  select id,100001,100000,'castle',999999 from public.rooms limit 1`);
await throws('gifts_log forjado não libera Aristocracia',
  `select * from public.gift_send_server(null,'rocket',1,array[100000],'gift-lock-0001')`, null, /Aristocracia/);
await asUid(100000);
await throws('presente sala p/ quem está fora recusa',
  `select * from public.gift_send_server($1,'rose',1,array[100002],'gift-room-0001')`, [room.id], /fora da sala/);
await throws('presente sala inexistente recusa',
  `select * from public.gift_send_server('123e4567-e89b-42d3-a456-426614174000','rose',1,array[100001],'gift-room-0002')`, null, /fora da sala|sala inexistente/);
gift = await one(`select * from public.gift_send_server($1,'rose',1,array[100001],'gift-room-0003')`, [room.id]);
ok('presente sala com membros ok', Number(gift.total) === 10);
await throws('replay presente outros destinatários recusa',
  `select * from public.gift_send_server($1,'rose',1,array[100000],'gift-room-0003')`, [room.id], /reutilizada|Destinatário/);
await throws('replay presente outra sala recusa',
  `select * from public.gift_send_server(null,'rose',1,array[100001],'gift-room-0003')`, null, /reutilizada/);
await throws('replay presente outra qtd recusa',
  `select * from public.gift_send_server($1,'rose',2,array[100001],'gift-room-0003')`, [room.id], /reutilizada/);

// 8) Lucky no teto diário pendura sem desfazer o presente
await asUid(100002); // saldo 10k migrado
await db.query(`insert into public.lucky_state(uid,pending,returned_day,returned_today)
  values (100002,0,(now() at time zone 'America/Sao_Paulo')::date,3000)
  on conflict (uid) do update set pending=0, returned_today=3000,
    returned_day=(now() at time zone 'America/Sao_Paulo')::date`);
const balAntesLucky = Number((await one(`select crystals from public.wallets where uid=100002`)).crystals);
gift = await one(`select * from public.gift_send_server(null,'lucky-clover',10,array[100000],'gift-lucky-001')`);
ok('presente Lucky no teto NÃO desfaz', Number(gift.total) === 100 && gift.duplicate === false, JSON.stringify(gift));
ok('retorno Lucky pendurou (20)', Number(gift.lucky_pending) === 20 && Number(gift.lucky_paid) === 0, JSON.stringify(gift));
ok('saldo só debitou o presente',
  Number((await one(`select crystals from public.wallets where uid=100002`)).crystals) === balAntesLucky - 100);
// dia seguinte (simula virada): pending paga
await db.query(`update public.lucky_state set returned_today=0,
  returned_day=(now() at time zone 'America/Sao_Paulo')::date - 1 where uid=100002`);
credit = await one(`select * from public.wallet_credit_server('lucky',null)`);
ok('Lucky pendente paga depois', Number(credit.credited) === 20, JSON.stringify(credit));

// 7) crédito cortado a zero no teto recusa sem consumir a fonte
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (100021,'teto@x',gen_random_uuid(),now()-interval '30 days','astuto')`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (100021,10000000,0,'migrated')`);
await db.query(`insert into public.welcome_claims values (100021,'frame-y')`);
await asUid(100021);
await throws('welcome no teto de saldo recusa (não grava prova falsa)',
  `select * from public.wallet_credit_server('welcome',null)`, null, /teto/);
ok('fonte não consumida no corte',
  Number((await one(`select count(*) c from public.wallet_ledger where uid=100021`)).c) === 0);
await db.query(`update public.wallets set crystals=9999500 where uid=100021`);
credit = await one(`select * from public.wallet_credit_server('welcome',null)`);
ok('crédito parcial registra só o que entrou (500)', Number(credit.credited) === 500);
credit = await one(`select * from public.wallet_credit_server('welcome',null)`);
ok('replay parcial duplicate sem creditar', Number(credit.credited) === 0 && credit.duplicate === true);

// 7) quarentena replay valida valores/motivo
await asUid(1);
await throws('replay quarentena outro valor recusa',
  `select * from public.admin_wallet_quarantine_release(100003,4000,5000,'conta de teste do Gabriel','release-key-01')`, null, /reutilizada/);
await throws('replay quarentena outro motivo recusa',
  `select * from public.admin_wallet_quarantine_release(100003,5000,5000,'outro motivo','release-key-01')`, null, /reutilizada/);

// 6) reset de UID: move carteira, bloqueia herança, ledger validado
await db.query(`insert into public.profiles(uid,email,auth_id,created_at,pet_id)
  values (10000001,'antigo@x',gen_random_uuid(),now()-interval '60 days','astuto')`);
await db.query(`insert into public.wallets(uid,crystals,gold,origin) values (10000001,777,88,'migrated')`);
await db.query(`insert into public.wallet_migrations(uid,device_hash,declared_crystals,declared_gold,credited_crystals,credited_gold,quarantined_crystals,quarantined_gold,status,receipt_hash)
  values (10000001,$1,777,88,777,88,0,0,'accepted',$2)`, [dev('7'), dev('6')]);
await db.query(`insert into public.wallet_absorbed_sources(uid,source,ref) values (10000001,'welcome','')`);
await db.query(`insert into public.wallet_ledger(idempotency_key,uid,currency,delta,balance_after,reason_code,reason_label,ref,actor_uid,requested_delta)
  values ('welcome:10000001',10000001,'crystal',777,777,'welcome','Baú','',10000001,777)`);
await db.query(`insert into public.wallet_ledger(idempotency_key,uid,currency,delta,balance_after,reason_code,reason_label,ref,actor_uid,requested_delta,meta)
  values ('c:10000001:spend:spend-key-reset1',10000001,'crystal',-7,770,'spend','Loja','spend',10000001,-7,'{"currency":"crystal","amount":7,"reason":"Loja"}'::jsonb)`);
await throws('ledger troca uid arbitrária recusa',
  `update public.wallet_ledger set uid=100001 where uid=10000001`, null, /reset|imutável/);
await throws('ledger troca chave arbitrária recusa',
  `update public.wallet_ledger set idempotency_key='welcome:999' where idempotency_key='welcome:10000001'`, null, /reset|imutável/);
// reset genérico simulado: só troca o perfil (trigger move o resto)
await db.query(`update public.profiles set uid=100030 where uid=10000001`);
ok('carteira moveu no reset', Number((await one(`select crystals from public.wallets where uid=100030`)).crystals) === 777);
ok('migração/absorvida moveram',
  Number((await one(`select count(*) c from public.wallet_migrations where uid=100030`)).c) === 1 &&
  Number((await one(`select count(*) c from public.wallet_absorbed_sources where uid=100030`)).c) === 1);
ok('ledger uid+chaves reescritos',
  Number((await one(`select count(*) c from public.wallet_ledger where uid=100030 and idempotency_key in ('welcome:100030','c:100030:spend:spend-key-reset1')`)).c) === 2);
ok('UID antigo bloqueado', Number((await one(`select count(*) c from public.wallet_uid_blocks where uid=10000001 and new_uid=100030`)).c) === 1);
await throws('perfil novo reusando UID antigo recusa (sem herança)',
  `insert into public.profiles(uid,email,auth_id,pet_id) values (10000001,'herdeiro@x',gen_random_uuid(),'astuto')`, null, /aposentado|bloqueado/);
await asUid(100030);
w = await one(`select * from public.wallet_get()`);
ok('conta resetada mantém saldo', w.status === 'migrated' && Number(w.crystals) === 777);
ok('pendente Dominó moveu no reset e pagou no UID novo (gold 88+15)',
  Number(w.gold) === 103 &&
  (await one(`select wallet_status from public.domino_gold_credits where uid=100030`)).wallet_status === 'paid' &&
  Number((await one(`select count(*) c from public.wallet_ledger where uid=100030
    and idempotency_key like 'gold-claim:100030:domino:%'`)).c) === 1);
spend = await one(`select * from public.wallet_spend('crystal',7,'Loja','spend-key-reset1')`);
ok('replay pós-reset não debita de novo', spend.duplicate === true && Number(spend.balance) === 777);

// 4) fail-closed: poison em instâncias separadas aborta sem criar carteira
const poisonCases = [
  ['policy desconhecida', `create policy "aberta" on public.admin_grants for select using (true)`],
  ['overload desconhecido', `create function public.wallet_spend(p_x text) returns bigint language sql as $$ select 0::bigint $$`],
  ['trigger desconhecido', `create function public.poison_trg() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger poison_trg before insert on public.profiles for each row execute function public.poison_trg()`],
  ['trigger photo nome certo função errada', `drop trigger falou_photo_removal_guard on public.profiles;
    create function public.poison_trg() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger falou_photo_removal_guard before update on public.profiles for each row execute function public.poison_trg()`],
  ['coluna de saldo desconhecida', `alter table public.profiles add column balance bigint`],
  ['return type snapshot divergente', `drop function public.admin_panel_snapshots(bigint[]);
    create function public.admin_panel_snapshots(p_uids bigint[]) returns table(uid bigint, x bigint)
    language sql as $$ select uid, 0::bigint from public.profiles $$`],
  ['gifts_log formato desconhecido', `alter table public.gifts_log drop column amount`],
  ['gold_claims coluna extra', `alter table public.gold_claims add column extra text`],
  ['gold_claims policy aberta', `create policy "aberta" on public.gold_claims for select using (true)`],
  ['gold_claims ausente pós-090', `drop table public.gold_claims`],
  ['Dominó ausente (ordem 090->094)', `drop table public.domino_gold_credits`],
  ['domino_gold_credits formato divergente', `alter table public.domino_gold_credits alter column credited type bigint`],
  ['policy escrita welcome_claims', `create policy "forja" on public.welcome_claims for insert to authenticated with check (true)`],
  ['policy escrita invites', `create policy "forja" on public.invites for all to authenticated using (true) with check (true)`],
  ['policy escrita invite_chests', `create policy "forja" on public.invite_chests for update to public using (true) with check (true)`],
  ['RLS desligada welcome_claims', `alter table public.welcome_claims disable row level security`],
  ['RPC legada return desconhecido', `create function public.exchange_crystal_gold(p_key text) returns table(x bigint) language plpgsql security definer set search_path=public,auth as $$ begin return; end $$; revoke all on function public.exchange_crystal_gold(text) from public,anon; grant execute on function public.exchange_crystal_gold(text) to authenticated`],
  ['RPC legada anon execute', `create function public.gold_claim(p_source text,p_ref text default '') returns table(status text,credited bigint,requested bigint,streak integer,crystals bigint,gold bigint,earned_today bigint,duplicate boolean) language plpgsql security definer set search_path=public,auth as $$ begin return; end $$; grant execute on function public.gold_claim(text,text) to anon, authenticated`],
  ['RPC legada return cruzado', `create function public.wallet_statement(p_limit integer default 50) returns table(crystals bigint,gold bigint,exchanged_today bigint,duplicate boolean) language plpgsql security definer set search_path=public,auth as $$ begin return; end $$; revoke all on function public.wallet_statement(integer) from public,anon; grant execute on function public.wallet_statement(integer) to authenticated`],
  ['RPC legada search_path extra', `create function public.exchange_crystal_gold(p_key text) returns table(crystals bigint,gold bigint,exchanged_today bigint,duplicate boolean) language plpgsql security definer set search_path=public,auth,pg_temp as $$ begin return; end $$; revoke all on function public.exchange_crystal_gold(text) from public,anon; grant execute on function public.exchange_crystal_gold(text) to authenticated`],
  ['RPC legada grantable', `create function public.exchange_crystal_gold(p_key text) returns table(crystals bigint,gold bigint,exchanged_today bigint,duplicate boolean) language plpgsql security definer set search_path=public,auth as $$ begin return; end $$; revoke all on function public.exchange_crystal_gold(text) from public,anon; grant execute on function public.exchange_crystal_gold(text) to authenticated with grant option`],
  ['wallet_apply_server anon execute', `create function public.wallet_apply_server(p_user uuid,p_currency text,p_amount integer,p_kind text,p_reference text default null,p_idempotency_key text default null) returns jsonb language plpgsql security definer set search_path=public as $$ begin return '{}'::jsonb; end $$; grant execute on function public.wallet_apply_server(uuid,text,integer,text,text,text) to anon`],
  ['wallet_apply_server md5 divergente', `create function public.wallet_apply_server(p_user uuid,p_currency text,p_amount integer,p_kind text,p_reference text default null,p_idempotency_key text default null) returns jsonb language plpgsql security definer set search_path=public as $$ begin return '{}'::jsonb; end $$; revoke all on function public.wallet_apply_server(uuid,text,integer,text,text,text) from public,anon,authenticated; grant execute on function public.wallet_apply_server(uuid,text,integer,text,text,text) to service_role`],
  ['wallet_transactions presente', `create table public.wallet_transactions(id uuid primary key)`],
  ['grant coluna escrita welcome_claims', `grant insert (uid) on public.welcome_claims to authenticated`],
];
for (const [nome, poison] of poisonCases) {
  const db2 = new PGlite();
  await db2.exec(BASE);
  await db2.exec(poison);
  let aborted = false;
  try { await db2.exec(sql094); } catch { aborted = true; try { await db2.exec('rollback'); } catch {} }
  const semCarteira = (await db2.query(`select to_regclass('public.wallets') as w`)).rows[0].w === null;
  ok(`fail-closed: ${nome}`, aborted && semCarteira);
  await db2.close();
}
// sem rooms/room_members: presente de sala recusa, DM ok
{
  const db3 = new PGlite();
  await db3.exec(BASE.replace(/create table public\.rooms[\s\S]*?create table public\.gifts_log/, 'create table public.gifts_log')
    .replace(/insert into public\.rooms[\s\S]*?create table public\.retired_uids/, 'create table public.retired_uids'));
  await db3.exec(sql094);
  await db3.query(`select set_config('test.uid','100000',false)`);
  const ch3 = (await db3.query(`select * from public.wallet_migration_challenge($1)`, [dev('a')])).rows[0];
  await db3.query(`select * from public.wallet_migration_claim($1,1000,100,$2,$3)`, [ch3.nonce, dev('a'), dev('f')]);
  let recusou = false;
  try { await db3.query(`select * from public.gift_send_server('123e4567-e89b-42d3-a456-426614174000','rose',1,array[100001],'gift-noroom-01')`); }
  catch (e) { recusou = /não verificável/.test(e.message); }
  ok('sem tabelas de sala: presente de sala recusa', recusou);
  const dm = (await db3.query(`select * from public.gift_send_server(null,'rose',1,array[100001],'gift-dm-00001')`)).rows[0];
  ok('sem tabelas de sala: presente DM ok', Number(dm.total) === 10);
  await db3.close();
}


// RPCs legadas REAIS de produção (dump 2026-12-19, md5 pinados na
// 094): exchange/gold_claim/gold_daily_get 055 órfãs + gift jsonb e
// wallet_apply_server pré-054. Definições exatas do dump/migração
// 055 (md5 conferido em PGlite = md5 de produção).
const LEGADAS_REAIS = {"gift_send_server": "CREATE OR REPLACE FUNCTION public.gift_send_server(p_sender uuid, p_recipient uuid, p_gift_id text, p_room uuid DEFAULT NULL::uuid)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\n                                                                                                                                                                            declare v_price int; v_diamonds int; v_bal int; v_tx uuid; v_name text; v_emoji text;\n                                                                                                                                                                            begin\n                                                                                                                                                                              if p_sender = p_recipient then raise exception 'cannot_gift_self'; end if;\n                                                                                                                                                                                select price, diamond_value, name, emoji into v_price, v_diamonds, v_name, v_emoji\n                                                                                                                                                                                    from public.gift_catalog where id = p_gift_id and active;\n                                                                                                                                                                                      if not found then raise exception 'invalid_gift'; end if;\n                                                                                                                                                                                        perform 1 from public.profiles where id in (p_sender, p_recipient) order by id for update;\n                                                                                                                                                                                          if (select count(*) from public.profiles where id in (p_sender, p_recipient)) < 2 then\n                                                                                                                                                                                              raise exception 'user_not_found'; end if;\n                                                                                                                                                                                                select coalesce(sum(amount),0) into v_bal from public.wallet_transactions\n                                                                                                                                                                                                    where user_id = p_sender and currency = 'coins';\n                                                                                                                                                                                                      if v_bal < v_price then raise exception 'insufficient_coins'; end if;\n                                                                                                                                                                                                        insert into public.wallet_transactions(user_id, currency, amount, kind, reference)\n                                                                                                                                                                                                            values (p_sender, 'coins', -v_price, 'gift_sent', p_gift_id);\n                                                                                                                                                                                                              insert into public.wallet_transactions(user_id, currency, amount, kind, reference)\n                                                                                                                                                                                                                  values (p_recipient, 'diamonds', v_diamonds, 'gift_received', p_gift_id);\n                                                                                                                                                                                                                    insert into public.gift_transactions(sender_id, recipient_id, gift_id, gift_name,\n                                                                                                                                                                                                                          gift_emoji, coins_spent, diamonds_received, room_id)\n                                                                                                                                                                                                                              values (p_sender, p_recipient, p_gift_id, v_name, v_emoji, v_price, v_diamonds, p_room)\n                                                                                                                                                                                                                                  returning id into v_tx;\n                                                                                                                                                                                                                                    return jsonb_build_object('id', v_tx, 'gift_id', p_gift_id, 'name', v_name,\n                                                                                                                                                                                                                                        'emoji', v_emoji, 'coins_spent', v_price, 'diamonds_received', v_diamonds,\n                                                                                                                                                                                                                                            'sender_coins', v_bal - v_price);\n                                                                                                                                                                                                                                            end $function$\n", "wallet_apply_server": "CREATE OR REPLACE FUNCTION public.wallet_apply_server(p_user uuid, p_currency text, p_amount integer, p_kind text, p_reference text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\nAS $function$\n                                                                                            declare v_bal int; v_existing int;\n                                                                                            begin\n                                                                                              if p_currency not in ('coins','diamonds') then raise exception 'invalid_currency'; end if;\n                                                                                                if p_amount = 0 then raise exception 'invalid_amount'; end if;\n                                                                                                  perform 1 from public.profiles where id = p_user for update;\n                                                                                                    if not found then raise exception 'user_not_found'; end if;\n                                                                                                      if p_idempotency_key is not null then\n                                                                                                          select amount into v_existing from public.wallet_transactions\n                                                                                                                where user_id = p_user and reference = p_idempotency_key limit 1;\n                                                                                                                    if found then\n                                                                                                                          select coalesce(sum(amount),0) into v_bal from public.wallet_transactions\n                                                                                                                                  where user_id = p_user and currency = p_currency;\n                                                                                                                                        return jsonb_build_object('balance', v_bal, 'duplicate', true);\n                                                                                                                                            end if;\n                                                                                                                                              end if;\n                                                                                                                                                select coalesce(sum(amount),0) into v_bal from public.wallet_transactions\n                                                                                                                                                    where user_id = p_user and currency = p_currency;\n                                                                                                                                                      if v_bal + p_amount < 0 then raise exception 'insufficient_balance'; end if;\n                                                                                                                                                        insert into public.wallet_transactions(user_id, currency, amount, kind, reference)\n                                                                                                                                                            values (p_user, p_currency, p_amount, p_kind,\n                                                                                                                                                                        coalesce(p_idempotency_key, p_reference));\n                                                                                                                                                                          return jsonb_build_object('balance', v_bal + p_amount, 'duplicate', false);\n                                                                                                                                                                          end $function$\n", "gold_claim": "create or replace function public.gold_claim(p_source text, p_ref text default '')\nreturns table (\n  status text, credited bigint, requested bigint, streak integer,\n  crystals bigint, gold bigint, earned_today bigint, duplicate boolean\n)\nlanguage plpgsql\nsecurity definer\nset search_path = public, auth\nas $$\ndeclare\n  me bigint := public.falou_wallet_uid();\n  today date := public.falou_today_sp();\n  w public.wallets%rowtype;\n  existing public.gold_claims%rowtype;\n  cs public.checkin_state%rowtype;\n  ref_norm text := coalesce(trim(p_ref), '');\n  wanted bigint;\n  allowed bigint;\n  earned bigint;\n  label text;\n  new_streak integer := 0;\n  r record;\n  checkin_gold constant integer[] := array[20, 25, 30, 35, 40, 50, 80];\nbegin\n  if me is null then\n    raise exception 'Sess\u00e3o verificada necess\u00e1ria: entre na sua conta para resgatar ouros.'\n      using errcode = '42501';\n  end if;\n\n  -- Valor e r\u00f3tulo pelo cat\u00e1logo do servidor; cliente s\u00f3 diz a fonte.\n  if p_source = 'checkin' then\n    ref_norm := '';\n    label := 'Check-in di\u00e1rio';\n  elsif p_source = 'task' then\n    wanted := case ref_norm\n      when 'friends' then 20\n      when 'party' then 30\n      when 'ludo' then 25\n      when 'tip-live' then 20\n    end;\n    if wanted is null then\n      raise exception 'Tarefa inv\u00e1lida.';\n    end if;\n    label := 'Tarefa: ' || ref_norm;\n  elsif p_source = 'treasure' then\n    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then\n      raise exception 'Sala inv\u00e1lida.';\n    end if;\n    ref_norm := upper(ref_norm);\n    wanted := 50;\n    label := 'Ba\u00fa do tesouro da sala';\n  elsif p_source = 'family_chest' then\n    ref_norm := '';\n    wanted := 30;\n    label := 'Ba\u00fa da fam\u00edlia';\n  elsif p_source = 'room_daily' then\n    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then\n      raise exception 'Sala inv\u00e1lida.';\n    end if;\n    ref_norm := upper(ref_norm);\n    wanted := 100;\n    label := 'Meta di\u00e1ria da sala';\n  else\n    raise exception 'Fonte de ouro inv\u00e1lida.';\n  end if;\n\n  -- Trava da carteira serializa claims do mesmo usu\u00e1rio (teto).\n  w := public.falou_wallet_ensure(me);\n\n  select * into existing from public.gold_claims gc\n   where gc.uid = me and gc.claim_day = today\n     and gc.source = p_source and gc.ref = ref_norm;\n  if existing.uid is not null then\n    select coalesce(sum(gc.amount), 0) into earned\n      from public.gold_claims gc\n     where gc.uid = me and gc.claim_day = today;\n    if p_source = 'checkin' then\n      select c.streak into new_streak from public.checkin_state c where c.uid = me;\n    end if;\n    return query select 'already'::text, existing.amount, existing.requested,\n                        coalesce(new_streak, 0), w.crystals, w.gold,\n                        earned, true;\n    return;\n  end if;\n  select coalesce(sum(gc.amount), 0) into earned\n    from public.gold_claims gc\n   where gc.uid = me and gc.claim_day = today;\n\n  if p_source = 'checkin' then\n    insert into public.checkin_state (uid) values (me)\n    on conflict (uid) do nothing;\n    select * into cs from public.checkin_state c where c.uid = me for update;\n    if cs.last_day = today then\n      -- Sequ\u00eancia marcada sem claim (n\u00e3o deveria acontecer): trata\n      -- como j\u00e1 feito, sem creditar de novo.\n      return query select 'already'::text, 0::bigint, 0::bigint,\n                          cs.streak, w.crystals, w.gold, earned, true;\n      return;\n    end if;\n    new_streak := case when cs.last_day = today - 1 then cs.streak + 1 else 1 end;\n    wanted := checkin_gold[((new_streak - 1) % 7) + 1];\n  end if;\n\n  allowed := least(wanted, greatest(0, 300 - earned));\n  if allowed <= 0 and p_source <> 'task' then\n    -- Teto cheio: check-in/ba\u00fa N\u00c3O marca \u2014 fica para amanh\u00e3 sem\n    -- perder a sequ\u00eancia (regra atual do cliente).\n    return query select 'capped'::text, 0::bigint, wanted,\n                        case when p_source = 'checkin'\n                             then coalesce(cs.streak, 0) else 0 end,\n                        w.crystals, w.gold, earned, false;\n    return;\n  end if;\n\n  insert into public.gold_claims (uid, claim_day, source, ref, amount, requested)\n  values (me, today, p_source, ref_norm, allowed, wanted);\n  if p_source = 'checkin' then\n    update public.checkin_state\n       set last_day = today, streak = new_streak\n     where uid = me;\n  end if;\n  if allowed > 0 then\n    select * into r from public.falou_wallet_apply(\n      me, 'gold', allowed, label,\n      'gold-claim:' || me::text || ':' || today::text || ':' ||\n        p_source || ':' || ref_norm,\n      p_source);\n    -- Teto de saldo pode cortar: o claim registra o que entrou.\n    if r.amount <> allowed then\n      update public.gold_claims set amount = greatest(0, r.amount)\n       where uid = me and claim_day = today\n         and source = p_source and ref = ref_norm;\n      allowed := greatest(0, r.amount);\n    end if;\n  end if;\n  select * into w from public.wallets where uid = me;\n  return query select 'claimed'::text, allowed, wanted, new_streak,\n                      w.crystals, w.gold, earned + allowed, false;\nend;\n$$;", "gold_daily_get": "create or replace function public.gold_daily_get()\nreturns jsonb\nlanguage plpgsql\nsecurity definer\nset search_path = public, auth\nas $$\ndeclare\n  me bigint := public.falou_wallet_uid();\n  today date := public.falou_today_sp();\n  w public.wallets%rowtype;\n  cs public.checkin_state%rowtype;\n  earned bigint;\n  exchanged bigint;\n  bag_credited bigint;\n  mega_last timestamptz;\n  next_streak integer;\n  checkin_gold constant integer[] := array[20, 25, 30, 35, 40, 50, 80];\nbegin\n  if me is null then\n    raise exception 'Sess\u00e3o verificada necess\u00e1ria: entre na sua conta.'\n      using errcode = '42501';\n  end if;\n  w := public.falou_wallet_ensure(me);\n  select coalesce(sum(gc.amount), 0) into earned\n    from public.gold_claims gc\n   where gc.uid = me and gc.claim_day = today;\n  select coalesce(-sum(l.delta), 0) into exchanged\n    from public.wallet_ledger l\n   where l.uid = me and l.currency = 'crystal' and l.ref = 'exchange'\n     and (l.created_at at time zone 'America/Sao_Paulo')::date = today;\n  select coalesce(sum(bc.credited), 0) into bag_credited\n    from public.lucky_bag_claims bc\n   where bc.uid = me and bc.claim_day = today;\n  select * into cs from public.checkin_state c where c.uid = me;\n  next_streak := case\n    when cs.last_day = today then cs.streak\n    when cs.last_day = today - 1 then cs.streak + 1\n    else 1 end;\n  select max(ms.confirmed_at) into mega_last\n    from public.megaphone_sends ms\n   where ms.uid = me and ms.status = 'confirmed';\n  return jsonb_build_object(\n    'day', today,\n    'crystals', w.crystals,\n    'gold', w.gold,\n    'earned_today', earned,\n    'earn_cap', 300,\n    'exchanged_crystals_today', exchanged,\n    'exchange_cap', 500,\n    'lucky_bag_credited_today', bag_credited,\n    'checkin', jsonb_build_object(\n      'claimed_today', cs.last_day = today,\n      'streak', case when cs.last_day in (today, today - 1)\n                     then coalesce(cs.streak, 0) else 0 end,\n      'next_gold', checkin_gold[((greatest(next_streak, 1) - 1) % 7) + 1]\n    ),\n    'megaphone_cooldown_seconds', case\n      when mega_last is null then 0\n      else greatest(0, ceil(extract(epoch from\n        (mega_last + interval '10 minutes' - now())))::integer) end,\n    'claims', coalesce((\n      select jsonb_agg(jsonb_build_object(\n               'source', gc.source, 'ref', gc.ref, 'amount', gc.amount)\n             order by gc.created_at)\n        from public.gold_claims gc\n       where gc.uid = me and gc.claim_day = today\n    ), '[]'::jsonb)\n  );\nend;\n$$;", "exchange_crystal_gold": "create or replace function public.exchange_crystal_gold(p_key text)\nreturns table (\n  crystals bigint, gold bigint, exchanged_today bigint, duplicate boolean\n)\nlanguage plpgsql\nsecurity definer\nset search_path = public, auth\nas $$\ndeclare\n  me bigint := public.falou_wallet_uid();\n  today date := public.falou_today_sp();\n  w public.wallets%rowtype;\n  existing public.wallet_ledger%rowtype;\n  exchanged bigint;\n  r record;\nbegin\n  if me is null then\n    raise exception 'Sess\u00e3o verificada necess\u00e1ria: entre na sua conta para trocar.'\n      using errcode = '42501';\n  end if;\n  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then\n    raise exception 'Chave de idempot\u00eancia inv\u00e1lida.';\n  end if;\n  w := public.falou_wallet_ensure(me);\n  select * into existing from public.wallet_ledger l\n   where l.idempotency_key = p_key;\n  select coalesce(-sum(l.delta), 0) into exchanged\n    from public.wallet_ledger l\n   where l.uid = me and l.currency = 'crystal' and l.ref = 'exchange'\n     and (l.created_at at time zone 'America/Sao_Paulo')::date = today;\n  if existing.id is not null then\n    if existing.uid <> me or existing.currency <> 'crystal'\n       or existing.ref is distinct from 'exchange'\n       or existing.delta <> -100 then\n      raise exception 'Chave de idempot\u00eancia reutilizada com outra movimenta\u00e7\u00e3o.';\n    end if;\n    return query select w.crystals, w.gold, exchanged, true;\n    return;\n  end if;\n  if exchanged + 100 > 500 then\n    raise exception 'Limite de troca de hoje atingido (500 cristais por dia).';\n  end if;\n  select * into r from public.falou_wallet_apply(\n    me, 'crystal', -100, 'Troca de cristais por ouros', p_key, 'exchange');\n  select * into r from public.falou_wallet_apply(\n    me, 'gold', 70, 'Troca de cristais', p_key || ':gold', 'exchange');\n  select * into w from public.wallets where uid = me;\n  return query select w.crystals, w.gold, exchanged + 100, false;\nend;\n$$;"};
{
  const db4 = new PGlite();
  await db4.exec(BASE);
  await db4.exec('set check_function_bodies=off');
  for (const def of Object.values(LEGADAS_REAIS)) await db4.exec(def);
  await db4.exec(`
revoke all on function public.exchange_crystal_gold(text),
  public.gold_claim(text,text), public.gold_daily_get(),
  public.gift_send_server(uuid,uuid,text,uuid),
  public.wallet_apply_server(uuid,text,integer,text,text,text)
  from public, anon, authenticated;
grant execute on function public.exchange_crystal_gold(text),
  public.gold_claim(text,text), public.gold_daily_get()
  to authenticated, service_role;
grant execute on function public.gift_send_server(uuid,uuid,text,uuid),
  public.wallet_apply_server(uuid,text,integer,text,text,text)
  to service_role;`);
  const fp = await db4.query(fingerprint.replace(/begin transaction read only;|set local statement_timeout = '30s';|commit;/g,'').split(';\n\n-- 2.')[0]);
  ok('fingerprint legadas reais ok', fp.rows[0].rpcs_legadas_094_ok === true && fp.rows[0].sem_outras_rpcs_carteira_ok === true && fp.rows[0].sem_wallet_transactions_ok === true, JSON.stringify(fp.rows[0]));
  ok('fingerprint verified_actor p_max_uid ok (nome real pós-087)',
    fp.rows[0].verified_actor_p_max_uid_ok === true, JSON.stringify(fp.rows[0]));
  ok('fingerprint triggers profiles photo/merit ok (051/053-055)',
    fp.rows[0].profiles_triggers_photo_merit_ok === true, JSON.stringify(fp.rows[0]));
  await db4.exec(sql094);
  const rets = (await db4.query(`select proname, pg_get_function_result(oid) r from pg_proc
    where pronamespace='public'::regnamespace and proname in
    ('exchange_crystal_gold','gift_send_server') order by proname`)).rows;
  ok('legadas substituídas: exchange 3 colunas, gift 6 colunas',
    rets[0].r === 'TABLE(crystals bigint, gold bigint, duplicate boolean)' &&
    rets[1].r === 'TABLE(total bigint, crystals bigint, lucky_paid bigint, lucky_pending bigint, lucky_milestone integer, duplicate boolean)',
    JSON.stringify(rets));
  const orfa = (await db4.query(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname='wallet_apply_server'`)).rows[0].n;
  ok('wallet_apply_server órfã dropada', orfa === 0);
  await db4.exec(sql094);
  ok('094 reaplica sobre as próprias RPCs', true);
  await db4.close();
}

// regressão p_max_uid: helper com argumento p_max (nome errado, como
// a allowlist antiga esperava) NÃO é a forma de produção — fingerprint
// reprova e a 094 aborta nomeando o overload, sem criar carteira.
{
  const db5 = new PGlite();
  await db5.exec(BASE.replaceAll('p_max_uid', 'p_max'));
  const fp5 = await db5.query(fingerprint.replace(/begin transaction read only;|set local statement_timeout = '30s';|commit;/g,'').split(';\n\n-- 2.')[0]);
  ok('fingerprint reprova verified_actor(p_max) sem _uid',
    fp5.rows[0].verified_actor_p_max_uid_ok === false, JSON.stringify(fp5.rows[0]));
  let msg5 = '';
  try { await db5.exec(sql094); } catch (e) { msg5 = e.message; try { await db5.exec('rollback'); } catch {} }
  ok('094 aborta overload falou_verified_actor_uid(p_max bigint)',
    /overload desconhecido/.test(msg5) && /falou_verified_actor_uid\(p_max bigint\)/.test(msg5), msg5);
  ok('p_max errado: nenhuma carteira criada',
    (await db5.query(`select to_regclass('public.wallets') as w`)).rows[0].w === null);
  await db5.close();
}

// regressão triggers photo/merit: merit com timing divergente
// (só before update, sem insert) NÃO é a forma de produção —
// fingerprint reprova e a 094 aborta nomeando, sem criar carteira.
{
  const db6 = new PGlite();
  await db6.exec(BASE);
  await db6.exec(`drop trigger falou_protect_merit_columns on public.profiles;
    create trigger falou_protect_merit_columns before update on public.profiles
      for each row execute function public.falou_protect_merit_columns()`);
  const fp6 = await db6.query(fingerprint.replace(/begin transaction read only;|set local statement_timeout = '30s';|commit;/g,'').split(';\n\n-- 2.')[0]);
  ok('fingerprint reprova merit sem insert (timing divergente)',
    fp6.rows[0].profiles_triggers_photo_merit_ok === false, JSON.stringify(fp6.rows[0]));
  let msg6 = '';
  try { await db6.exec(sql094); } catch (e) { msg6 = e.message; try { await db6.exec('rollback'); } catch {} }
  ok('094 aborta trigger profiles photo/merit divergente',
    /trigger profiles photo\/merit ausente ou divergente/.test(msg6) &&
    /falou_protect_merit_columns/.test(msg6), msg6);
  ok('merit divergente: nenhuma carteira criada',
    (await db6.query(`select to_regclass('public.wallets') as w`)).rows[0].w === null);
  await db6.close();
}

// rollback de contenção: RPCs revogadas, dados intactos
await db.exec(rollback);
await db.query(`set role authenticated`);
await throws('rollback revoga wallet_get', `select * from public.wallet_get()`, null, /permission denied/);
await db.query(`reset role`);
ok('rollback mantém saldo/ledger',
  Number((await one(`select crystals from public.wallets where uid=100000`)).crystals) > 0);
const goldAntesRollback = Number((await one(`select gold from public.wallets where uid=100000`)).gold);
await db.query(`insert into public.domino_gold_credits(match_id,match_epoch,uid,wanted,credited,manual_moves,claim_day)
  values ('11111111-1111-4111-8111-000000000020',1,100000,5,5,10,(now() at time zone 'America/Sao_Paulo')::date)`);
await db.query(`insert into public.gold_claims(uid,claim_day,source,ref,amount,requested)
  values (100000,(now() at time zone 'America/Sao_Paulo')::date,'domino',
          '11111111-1111-4111-8111-000000000020:1',5,5)`);
ok('rollback contém importador (pendente não paga)',
  Number((await one(`select gold from public.wallets where uid=100000`)).gold) === goldAntesRollback);
await db.exec(sql094);
await asUid(100000);
w = await one(`select * from public.wallet_get()`);
ok('reaplicar 094 reativa com saldo intacto', w.status === 'migrated' && Number(w.crystals) > 0);
ok('reaplicar + wallet_get paga pendente contido (+5)',
  Number(w.gold) === goldAntesRollback + 5);

console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
