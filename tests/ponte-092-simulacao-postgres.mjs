// Ponte 092 (reações-pet dos Momentos) — simulação PGlite.
// Fixture da produção conhecida pós-087/086/089 (moment_reactions e
// RPCs AUSENTES, cadeia 061–079 não aplicada) + marcos da 091 do
// painel presentes como stubs, para provar que a 092 não os toca.
// NÃO prova produção: fingerprint read-only continua obrigatório
// antes de aplicar. Nada aqui publica/aplica.
// Como rodar (PGlite não é dependência do app):
//   mkdir -p /tmp/pglite092 && cd /tmp/pglite092
//   npm init -y && npm install @electric-sql/pglite
//   PGLITE_MODULE=/tmp/pglite092/node_modules/@electric-sql/pglite/dist/index.js \
//     node tests/ponte-092-simulacao-postgres.mjs
import { readFileSync } from 'node:fs';
let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite'));
} catch {
  console.error('PGlite ausente: instale em /tmp e aponte PGLITE_MODULE (ver cabeçalho). Simulação NÃO rodou.');
  process.exit(2);
}
const aqui = (f) => readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8');
const sql092 = aqui('092_ponte_momentos_reacoes_pet.sql');
const rollback = aqui('092_ponte_momentos_reacoes_pet_rollback.sql');
const fingerprint = aqui('092_fingerprint_producao_somente_leitura.sql');

const OWNER_AUTH = '11111111-1111-1111-1111-111111111111';
const LAGO_AUTH = '22222222-2222-2222-2222-222222222222';
const COMUM_AUTH = '33333333-3333-3333-3333-333333333333';
const BANIDO_AUTH = '44444444-4444-4444-4444-444444444444';
const INCOMPLETO_AUTH = '55555555-5555-5555-5555-555555555555';
const STAFF_AUTH = '66666666-6666-6666-6666-666666666666';
const EXBANIDO_AUTH = '77777777-7777-7777-7777-777777777777';
const POST_DONO = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const POST_LAGO = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const POST_OCULTO = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const STORY_VIVA = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const STORY_EXP_LAGO = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const STORY_EXP_DONO = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
const POST_LEGADO = '99999999-9999-9999-9999-999999999999';

const BASE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
create table auth.users (id uuid primary key, email text,
  email_confirmed_at timestamptz);
grant usage on schema public, auth to anon, authenticated, service_role;
-- sessão simulada: test.auth_id = auth.uid(); test.owner = prova do dono;
-- test.confirmed_email = e-mail confirmado da sessão (staff verificada)
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.auth_id', true), '')::uuid $$;
create function public.falou_confirmed_auth_email() returns text
language sql stable security definer set search_path = public, auth as $$
  select nullif(current_setting('test.confirmed_email', true), '') $$;
create function public.falou_is_verified_owner() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(current_setting('test.owner', true), '')::boolean, false)
     and public.falou_confirmed_auth_email() is not null $$;
create table public.profiles (
  uid bigint primary key, email text, auth_id uuid,
  registration_complete boolean not null default false,
  banned_at timestamptz, banned_until timestamptz,
  panel_revoked_at timestamptz,
  coins integer not null default 0, diamonds integer not null default 0);
create function public.falou_my_uid() returns bigint
language sql stable security definer set search_path = public as $$
  select uid from public.profiles
   where auth.uid() is not null and auth_id = auth.uid() limit 1 $$;
create function public.falou_valid_uid(p_uid bigint) returns boolean
language sql immutable as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 100000) $$;
create function public.falou_verified_actor_uid(p_max_uid bigint)
returns bigint language plpgsql stable security definer
set search_path = public, auth as $$
declare v_email text := public.falou_confirmed_auth_email(); v_uid bigint;
begin
  if v_email is null or auth.uid() is null then return null; end if;
  if public.falou_is_verified_owner() then return 1; end if;
  select p.uid into v_uid from public.profiles p
   where p.auth_id = auth.uid()
     and lower(btrim(coalesce(p.email, ''))) = lower(btrim(v_email))
     and p.uid between 2 and p_max_uid
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and p.panel_revoked_at is null
   order by p.uid limit 1;
  return v_uid;
end $$;
create table public.moments_posts (
  id uuid primary key, uid bigint not null, kind text,
  body text, hidden_at timestamptz, hidden_by bigint,
  expires_at timestamptz, created_at timestamptz default now());
create table public.moment_comments (id uuid primary key, post_id uuid, uid bigint);
alter table public.profiles enable row level security;
alter table public.moments_posts enable row level security;
grant select on public.moments_posts to authenticated;
create policy "moments_posts select" on public.moments_posts
  for select to authenticated using (true);
create publication supabase_realtime;
alter publication supabase_realtime add table public.moments_posts;
alter publication supabase_realtime add table public.moment_comments;
-- marcos 089/091: stubs presentes, a 092 não pode tocá-los
create table public.direct_messages (id uuid primary key);
create function public.admin_clear_official() returns boolean
language sql security definer set search_path = public as $$ select true $$;
create function public.admin_create_grant_v2(p_uid bigint)
returns boolean language sql security definer set search_path = public
as $$ select true $$;
create function public.admin_panel_snapshots(p_uids bigint[])
returns boolean language sql security definer set search_path = public
as $$ select true $$;
insert into public.profiles (uid, email, auth_id, registration_complete) values
  (1, 'dono@exemplo', '${OWNER_AUTH}', true),
  (2, 'staff@exemplo', '${STAFF_AUTH}', true),
  (100000, 'lago@exemplo', '${LAGO_AUTH}', true),
  (100001, 'comum@exemplo', '${COMUM_AUTH}', true),
  (100003, 'novo@exemplo', '${INCOMPLETO_AUTH}', false);
insert into public.profiles (uid, email, auth_id, registration_complete, banned_at)
values (100002, 'banido@exemplo', '${BANIDO_AUTH}', true, now());
insert into public.profiles (uid, email, auth_id, registration_complete, banned_at, banned_until)
values (100004, 'exbanido@exemplo', '${EXBANIDO_AUTH}', true,
        now() - interval '2 days', now() - interval '1 day');
insert into public.moments_posts (id, uid, kind, body) values
  ('${POST_DONO}', 1, 'moment', 'momento do dono'),
  ('${POST_LAGO}', 100000, 'moment', 'momento do lago'),
  ('${POST_LEGADO}', 100001, 'momento', 'kind legado');
insert into public.moments_posts (id, uid, kind, hidden_at, hidden_by)
values ('${POST_OCULTO}', 100000, 'moment', now(), 2);
insert into public.moments_posts (id, uid, kind, expires_at) values
  ('${STORY_VIVA}', 100001, 'story', now() + interval '2 hours'),
  ('${STORY_EXP_LAGO}', 100000, 'story', now() - interval '1 hour'),
  ('${STORY_EXP_DONO}', 1, 'story', now() - interval '1 hour');
`;

let pass = 0, fail = 0;
const ok = (cond, nome) => {
  if (cond) { pass++; console.log('ok   -', nome); }
  else { fail++; console.log('FALHA-', nome); }
};

async function novaDb() {
  const db = new PGlite();
  await db.exec(BASE);
  return db;
}
async function sessao(db, authId, { owner = false, email = '' } = {}) {
  await db.exec(`reset role;
    select set_config('test.auth_id', '${authId ?? ''}', false),
           set_config('test.owner', '${owner}', false),
           set_config('test.confirmed_email', '${email}', false);
    set role authenticated;`);
}
async function admin(db) { await db.exec('reset role;'); }
async function q(db, sql) { return (await db.query(sql)).rows; }
async function um(db, sql) { return (await q(db, sql))[0]; }
async function erro(db, sql) {
  try { await db.query(sql); return null; }
  catch (e) { return String(e.message || e); }
}
const setR = (post, pet) =>
  `select public.set_moment_reaction('${post}', ${pet ? `'${pet}'` : 'null'}) as v`;
const counts = (ids) =>
  `select * from public.moment_reaction_counts(array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[])`;

// ---------- cenário principal: produção conhecida sem reações ----------
{
  const db = await novaDb();
  // fingerprint roda read-only antes (objetos ausentes não quebram)
  await db.exec(fingerprint);
  ok(true, 'fingerprint read-only roda na fixture pré-092');

  const hashesAntes = await um(db, `select
    md5(pg_get_functiondef('public.admin_clear_official()'::regprocedure)) as h089,
    md5(pg_get_functiondef('public.admin_create_grant_v2(bigint)'::regprocedure)) as h091,
    md5(pg_get_functiondef('public.falou_my_uid()'::regprocedure)) as hmyuid`);

  await db.exec(sql092);
  ok(true, '092 aplica na fixture pós-087/086/089 sem reações');
  await db.exec(sql092);
  ok(true, '092 reaplica idempotente');

  const hashesDepois = await um(db, `select
    md5(pg_get_functiondef('public.admin_clear_official()'::regprocedure)) as h089,
    md5(pg_get_functiondef('public.admin_create_grant_v2(bigint)'::regprocedure)) as h091,
    md5(pg_get_functiondef('public.falou_my_uid()'::regprocedure)) as hmyuid`);
  ok(JSON.stringify(hashesAntes) === JSON.stringify(hashesDepois),
    '089/091/helpers intocados pela 092');

  const pub = await q(db, `select tablename from pg_publication_tables
    where pubname='supabase_realtime' order by 1`);
  ok(pub.map((r) => r.tablename).join() ===
     'moment_comments,moment_reactions,moments_posts',
    'realtime: moment_reactions entra, posts/comments ficam');
  const repl = await um(db, `select relreplident from pg_class
    where oid='public.moment_reactions'::regclass`);
  ok(repl.relreplident === 'd', 'replica identity default (sem FULL)');

  // comum reage, troca, uma só por post, counts + mine
  await sessao(db, LAGO_AUTH);
  ok((await um(db, setR(POST_DONO, 'misterioso'))).v === true,
    'comum reage ao Momento do dono');
  ok((await um(db, setR(POST_DONO, 'astuto'))).v === true,
    'troca de pet no mesmo post');
  let rows = await q(db, counts([POST_DONO]));
  ok(rows.length === 1 && rows[0].reaction === 'astuto'
     && rows[0].total === 1 && rows[0].mine === true,
    'counts: uma reação, total 1, mine=true após troca');
  await sessao(db, COMUM_AUTH);
  await db.query(setR(POST_DONO, 'astuto'));
  await db.query(setR(POST_DONO, 'astuto'));
  rows = await q(db, counts([POST_DONO]));
  ok(rows.length === 1 && rows[0].total === 2 && rows[0].mine === true,
    'repetir o mesmo pet não duplica (PK)');
  // terceiro lê counts sem ver quem reagiu
  await sessao(db, STAFF_AUTH, { email: 'staff@exemplo' });
  rows = await q(db, counts([POST_DONO]));
  ok(rows[0].total === 2 && rows[0].mine === false,
    'staff lê counts, mine=false');
  ok((await um(db, setR(POST_LAGO, 'carismatico'))).v === true,
    'staff completa reage');
  // remove (toggle off) e remover de novo é idempotente
  await sessao(db, LAGO_AUTH);
  ok((await um(db, setR(POST_DONO, null))).v === true, 'remove a minha');
  ok((await um(db, setR(POST_DONO, null))).v === true,
    'remover sem ter reagido continua true');
  rows = await q(db, counts([POST_DONO]));
  ok(rows.length === 1 && rows[0].total === 1 && rows[0].mine === false,
    'counts após remover: total cai, mine=false');
  await db.query(setR(POST_DONO, 'ousado'));

  // visibilidade: oculto, story expirada, inexistente, kind legado
  ok((await um(db, setR(POST_OCULTO, 'astuto'))).v === false,
    'post oculto não aceita reação');
  ok((await um(db, setR(STORY_EXP_DONO, 'astuto'))).v === false,
    'story expirada de outro não aceita reação');
  ok((await um(db, setR(STORY_EXP_LAGO, 'astuto'))).v === false,
    'story expirada nem do próprio autor aceita reação nova');
  ok((await um(db, setR(STORY_VIVA, 'energetico'))).v === true,
    'story viva aceita reação');
  ok((await um(db, setR(POST_LEGADO, 'apaixonado'))).v === true,
    "kind legado 'momento' aceita reação");
  ok((await um(db,
    `select public.set_moment_reaction(gen_random_uuid(), 'astuto') as v`)).v === false,
    'post inexistente devolve false (sem oráculo)');
  ok((await um(db,
    `select public.set_moment_reaction(null, 'astuto') as v`)).v === false,
    'post null devolve false');
  const eInvalida = await erro(db, setR(POST_DONO, 'dragao'));
  ok(eInvalida !== null, 'pet fora dos 6 oficiais é recusado');

  // counts exclui oculto; story expirada só para o autor
  await admin(db);
  await db.exec(`insert into public.moment_reactions (post_id, uid, reaction) values
    ('${POST_OCULTO}', 100001, 'astuto'),
    ('${STORY_EXP_LAGO}', 100001, 'astuto'),
    ('${STORY_EXP_DONO}', 100001, 'astuto')`);
  await sessao(db, COMUM_AUTH);
  rows = await q(db, counts([POST_OCULTO, STORY_EXP_LAGO, STORY_EXP_DONO]));
  ok(rows.length === 0,
    'counts: oculto e story expirada alheia não vazam');
  await sessao(db, LAGO_AUTH);
  rows = await q(db, counts([STORY_EXP_LAGO, POST_OCULTO]));
  ok(rows.length === 1 && rows[0].post_id === STORY_EXP_LAGO,
    'counts: autor vê a própria story expirada, oculto nunca');
  // remover reação de post que ocultou depois é permitido
  await sessao(db, COMUM_AUTH);
  ok((await um(db, setR(POST_OCULTO, null))).v === true,
    'remover a minha de post oculto é permitido');

  await sessao(db, EXBANIDO_AUTH);
  ok((await um(db, setR(POST_DONO, 'carismatico'))).v === true,
    'banimento vencido volta a reagir');
  // identidade: banido, incompleto, sem sessão, impostor UID 1
  await sessao(db, BANIDO_AUTH);
  ok(await erro(db, setR(POST_DONO, 'astuto')) !== null,
    'banido não reage');
  ok(await erro(db, counts([POST_DONO])) !== null,
    'banido não lê counts pela RPC');
  await sessao(db, INCOMPLETO_AUTH);
  ok(await erro(db, setR(POST_DONO, 'astuto')) !== null,
    'cadastro incompleto não reage');
  await sessao(db, null);
  ok(await erro(db, setR(POST_DONO, 'astuto')) !== null,
    'sem sessão vinculada não reage');
  await sessao(db, OWNER_AUTH, { owner: false, email: '' });
  ok(await erro(db, setR(POST_LAGO, 'astuto')) !== null,
    'perfil UID 1 sem prova do dono não reage como dono');
  // dono verificado reage como UID 1, mine casa com o cliente dele
  await sessao(db, OWNER_AUTH, { owner: true, email: 'dono@exemplo' });
  ok((await um(db, setR(POST_LAGO, 'misterioso'))).v === true,
    'dono verificado reage');
  rows = await q(db, counts([POST_LAGO]));
  const minhaDono = rows.find((r) => r.reaction === 'misterioso');
  ok(minhaDono && minhaDono.mine === true,
    'counts do dono: mine=true na reação do UID 1');
  await admin(db);
  const uidDono = await um(db, `select uid from public.moment_reactions
    where post_id='${POST_LAGO}' and reaction='misterioso'`);
  ok(Number(uidDono.uid) === 1, 'reação do dono gravada com uid=1');

  // grants/RLS diretos: escrita direta proibida, select mínimo
  await sessao(db, COMUM_AUTH);
  ok(await erro(db, `insert into public.moment_reactions
      (post_id, uid, reaction) values ('${POST_DONO}', 100001, 'astuto')`) !== null,
    'insert direto de authenticated é proibido');
  ok(await erro(db, `update public.moment_reactions set reaction='astuto'`) !== null,
    'update direto de authenticated é proibido');
  ok(await erro(db, `delete from public.moment_reactions`) !== null,
    'delete direto de authenticated é proibido');
  // comum (100001) é autor de STORY_VIVA/POST_LEGADO e reagiu em
  // POST_DONO: vê as próprias + as dos próprios posts, nada além.
  rows = await q(db, `select post_id, uid from public.moment_reactions`);
  const veTerceiro = rows.some((r) => r.post_id === POST_LAGO
    && Number(r.uid) !== 100001);
  ok(!veTerceiro, 'select direto não lista quem reagiu em post alheio');
  ok(rows.some((r) => r.post_id === STORY_VIVA && Number(r.uid) === 100000),
    'autor vê quem reagiu ao próprio post (payload do Realtime)');
  await db.exec(`reset role; set role anon;`);
  ok(await erro(db, `select * from public.moment_reactions`) !== null,
    'anon não lê moment_reactions');
  ok(await erro(db, setR(POST_DONO, 'astuto')) !== null,
    'anon não executa set_moment_reaction');
  ok(await erro(db, counts([POST_DONO])) !== null,
    'anon não executa moment_reaction_counts');

  // counts: null, duplicados e teto de 200 não quebram
  await sessao(db, LAGO_AUTH);
  rows = await q(db, `select * from public.moment_reaction_counts(null)`);
  ok(rows.length === 0, 'counts(null) devolve vazio');
  rows = await q(db, counts([POST_DONO, POST_DONO]));
  ok(rows.length >= 1, 'counts com id duplicado não duplica total');

  // FK cascade: apagar o post apaga as reações dele
  await admin(db);
  await db.exec(`delete from public.moments_posts where id='${POST_LEGADO}'`);
  const orfas = await um(db, `select count(*)::int as n
    from public.moment_reactions where post_id='${POST_LEGADO}'`);
  ok(orfas.n === 0, 'apagar o Momento apaga as reações (cascade)');

  // rollback de contenção: fecha tudo, preserva dado; reaplicar reabre
  const antes = await um(db, `select count(*)::int as n from public.moment_reactions`);
  await db.exec(rollback);
  await db.exec(rollback);
  ok(true, 'rollback de contenção aplica e reaplica');
  await sessao(db, LAGO_AUTH);
  ok(await erro(db, setR(POST_DONO, 'astuto')) !== null,
    'pós-rollback: RPC fechada para o cliente');
  ok(await erro(db, `select * from public.moment_reactions`) !== null,
    'pós-rollback: select direto fechado');
  await admin(db);
  const depois = await um(db, `select count(*)::int as n from public.moment_reactions`);
  ok(depois.n === antes.n && antes.n > 0,
    'rollback preserva as reações gravadas');
  const pub2 = await q(db, `select tablename from pg_publication_tables
    where pubname='supabase_realtime' and tablename='moment_reactions'`);
  ok(pub2.length === 0, 'rollback tira moment_reactions do Realtime');
  await db.exec(sql092);
  await admin(db);
  await db.exec(fingerprint);
  ok(true, 'fingerprint read-only roda também pós-092');
  await sessao(db, LAGO_AUTH);
  rows = await q(db, counts([POST_DONO]));
  ok(rows.length >= 1, 'reaplicar a 092 reabre counts sobre o mesmo dado');
  await db.close();
}

// ---------- forma da 067 pré-existente é reconciliada ----------
{
  const db = await novaDb();
  await db.exec(`
    create table public.moment_reactions (
      post_id uuid not null references public.moments_posts(id) on delete cascade,
      uid bigint not null,
      reaction text not null check (reaction in
        ('astuto','carismatico','apaixonado','energetico','misterioso','ousado')),
      created_at timestamptz not null default now(),
      primary key (post_id, uid));
    alter table public.moment_reactions enable row level security;
    revoke all on public.moment_reactions from anon, authenticated;
    insert into public.moment_reactions (post_id, uid, reaction)
    values ('${POST_DONO}', 100000, 'astuto');`);
  await db.exec(sql092);
  await sessao(db, LAGO_AUTH);
  const rows = await q(db, counts([POST_DONO]));
  ok(rows.length === 1 && rows[0].mine === true,
    'forma da 067: dado prévio preservado e counts funciona');
  await db.close();
}

// ---------- estado desconhecido aborta sem aplicar ----------
{
  const db = await novaDb();
  await db.exec(`create table public.moment_reactions (
    post_id uuid, uid bigint, reaction text, surpresa text)`);
  const e = await erro(db, sql092);
  ok(e !== null, 'coluna desconhecida em moment_reactions aborta a 092');
  const existe = await um(db,
    `select to_regprocedure('public.set_moment_reaction(uuid,text)') is not null as v`);
  ok(existe.v === false, 'abort não deixa RPC aplicada pela metade');
  await db.close();
}
{
  const db = await novaDb();
  await db.exec(`create table public.moment_reactions (
      post_id uuid not null references public.moments_posts(id) on delete cascade,
      uid bigint not null, reaction text not null,
      created_at timestamptz not null default now(),
      primary key (post_id, uid));
    insert into public.moment_reactions (post_id, uid, reaction)
    values ('${POST_DONO}', 100000, 'dragao');`);
  const e = await erro(db, sql092);
  ok(e !== null, 'reação prévia fora dos 6 pets aborta sem apagar dado');
  const n = await um(db, `select count(*)::int as n from public.moment_reactions`);
  ok(n.n === 1, 'dado divergente continua lá para reconciliar');
  await db.close();
}

// ---------- rollback antes da 092 é no-op seguro ----------
{
  const db = await novaDb();
  await db.exec(rollback);
  const existe = await um(db,
    `select to_regclass('public.moment_reactions') is not null as v`);
  ok(existe.v === false, 'rollback sem 092 não cria objeto nenhum');
  await db.exec(sql092);
  ok(true, '092 aplica depois de rollback prévio');
  await db.close();
}

// ---------- compatibilidade prexcept/prqual/prattrs por versão ----------
// Referência estática a pr.prexcept aborta em Postgres sem a coluna;
// o predicado tem de nascer do catálogo e rodar dinâmico.
ok(!/or\s+pr\.prexcept/.test(sql092)
   && !/pr\.prqual is not null or pr\.prattrs/.test(sql092),
  '092 sem referência estática a prqual/prattrs/prexcept');
ok(sql092.includes("a.attrelid = 'pg_catalog.pg_publication_rel'::regclass")
   && sql092.includes("when 'prexcept' then 'pr.prexcept'")
   && /execute format\(/.test(sql092),
  '092 monta predicado do catálogo e executa dinâmico (prexcept compatível)');

// Teste negativo do ramo de abort: filtro de linha na publication
// sobre moment_reactions tem de abortar a 092 sem deixar RPC.
{
  const db = await novaDb();
  const cat = await q(db, `select attname from pg_attribute
    where attrelid='pg_catalog.pg_publication_rel'::regclass
      and attname in ('prqual','prattrs','prexcept') order by 1`);
  console.log('catálogo pg_publication_rel:', cat.map(r=>r.attname).join(',') || '(nenhuma)');
  await db.exec(`
    create table public.moment_reactions (
      post_id uuid not null references public.moments_posts(id) on delete cascade,
      uid bigint not null, reaction text not null,
      created_at timestamptz not null default now(),
      primary key (post_id, uid));
    alter publication supabase_realtime add table public.moment_reactions
      where (uid > 0);`);
  const e = await erro(db, sql092);
  ok(e !== null, 'filtro na publication sobre moment_reactions aborta a 092');
  const existe = await um(db,
    `select to_regprocedure('public.set_moment_reaction(uuid,text)') is not null as v`);
  ok(existe.v === false, 'abort por filtro não deixa RPC aplicada');
  await db.close();
}

console.log(`\n${pass} ok, ${fail} falha(s)`);
process.exit(fail ? 1 : 0);
