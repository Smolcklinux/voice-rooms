// Ponte 087 v6 — simulação Postgres/PGlite dos estados, sem dado
// real: (1) real do dump 2026-12-18 (body/image_url/snapshot,
// kind moment, last_seen_at, assinaturas legadas p_moment_id,
// profiles_public gravável, story_views no Realtime, sequência
// 100000 já chamada), (2) anterior da premissa antiga
// (media_url/caption/media, kind momento, last_seen, assinaturas
// canônicas) e (3) SNAPSHOT REAL v4 com as variantes que
// derrubaram a v3 juntas e isoladas: next_user_uid invoker de
// corpo exato, clamp falou_clamp_profile citando NEW.coins,
// legadas falou_account_link_state/falou_frame_allowed(3 args)/
// falou_promotion_panel_guard em uid_promotions/
// falou_session_owner_uid/falou_session_uid/delete_my_account
// preservadas com destino de execute fechado (frame_allowed
// preserva o authenticated; dependente interno de mérito
// invoker continua funcionando) e (4) FRESCO v5 de 2026-12-19:
// frame integer 3 args delegando + overload 4 args (secdef/
// invoker nos dois sentidos), execute aberto em link/delete/
// account/session/next/frame, policies do escopo 15, Realtime
// com likes e sem profiles/story_views, sequência aberta e
// colunas extras CONHECIDAS (caption/id/viewed_at) — as
// contagens medidas 15/13/6/6 com nomes desconhecidos ABORTAM
// no inventário de colunas listando nome/tipo (caso próprio).
// Aplica a 087 de verdade, testa
// Lago 100000, nova 100001, UID 1, staff, brecha/oráculos
// fechados, Momentos/story/delete/comments/likes/views,
// reaplicação sem queimar sequência, rollback/reaplicar e
// abortos (clamp não-clamp, next corpo divergente, legada
// divergente/overload, frame 5 args/tipo errado, coluna
// desconhecida, secdef desconhecida). Nada toca produção.
//
// PGlite não é dependência do repo: aponte PGLITE_MODULE para o
// módulo instalado fora do repo, ex.:
//   mkdir -p /tmp/ponte087-pglite && cd /tmp/ponte087-pglite
//   npm init -y && npm install @electric-sql/pglite
//   PGLITE_MODULE=/tmp/ponte087-pglite/node_modules/@electric-sql/pglite/dist/index.js \
//     node tests/ponte-087-simulacao-postgres.mjs
// Sem PGlite o script declara a ausência e sai 0 (a conferência
// estática continua em ponte-087-reconcilia-perfil-momentos).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/087_reconcilia_perfil_momentos_producao.sql');
const rollback = read('supabase/migrations/087_reconcilia_perfil_momentos_producao_rollback.sql');

let PGlite = null;
const candidates = [
  process.env.PGLITE_MODULE,
  '@electric-sql/pglite',
  '/tmp/ponte087-pglite/node_modules/@electric-sql/pglite/dist/index.js',
].filter(Boolean);
for (const candidate of candidates) {
  try {
    if (candidate.startsWith('/') && !existsSync(candidate)) continue;
    ({ PGlite } = await import(candidate));
    if (PGlite) break;
  } catch { /* tenta o próximo */ }
}
if (!PGlite) {
  console.log('ponte-087-simulacao-postgres: PGlite indisponível, simulação NÃO executada (instale fora do repo e aponte PGLITE_MODULE).');
  process.exit(0);
}

const OWNER = '11111111-1111-4111-8111-111111111111';
const LAGO = '22222222-2222-4222-8222-222222222222';
const STAFF = '33333333-3333-4333-8333-333333333333';
const NOVO = '44444444-4444-4444-8444-444444444444';
const FOTO = 'https://res.cloudinary.com/dz6aer3tp/image/upload/v1/foto.jpg';

function bootstrap(state) {
  const real = state === 'real';
  return `
create role anon;
create role authenticated;
create role service_role;
create role supabase_admin;
create schema auth;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz,
  created_at timestamptz, raw_app_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.auth_uid', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('email',
    nullif(current_setting('test.jwt_email', true), '')) $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.jwt()
  to anon, authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at, created_at, raw_app_meta_data) values
  ('${OWNER}', 'gabrieln0661@gmail.com', now() - interval '30 days',
   now() - interval '30 days', '{"provider":"google"}'),
  ('${LAGO}', 'lago@exemplo.com', now() - interval '2 days',
   now() - interval '2 days', '{"provider":"email"}'),
  ('${STAFF}', 'staff@exemplo.com', now() - interval '20 days',
   now() - interval '20 days', '{"provider":"email"}'),
  ('${NOVO}', 'novo@exemplo.com', now(), now(), '{"provider":"email"}');

create table public.profiles (
  uid bigint primary key, email text, auth_id uuid,
  display_name text, provider text, birth_date date,
  gender text check (gender in ('Masculino','Feminino','Outro','Prefiro não dizer')),
  country text, avatar_url text, avatar_color text, pet_id text,
  bio text, interests text[], language text, vibe text,
  hide_age boolean, age integer, age_range text, xp integer,
  level integer, is_admin boolean, terms_accepted_at timestamptz,
  terms_version text, created_at timestamptz,
  ${real ? 'last_seen_at timestamptz' : 'last_seen timestamptz'},
  cover_photos text[], tags text[], equipped_frame text,
  equipped_bubble text, display_tag text, room_code text,
  peer_id text, room_fx jsonb, notif_prefs jsonb,
  pet_equipped text[], pet_aura text, pet_display text,
  fallou_star_until timestamptz, photo_removed_at timestamptz,
  photo_removed_by bigint, photo_removed_avatar_url text,
  photo_removed_cover_photos text[], banned_at timestamptz,
  banned_until timestamptz, ban_reason text, banned_by bigint,
  ban_protocol text, panel_revoked_at timestamptz,
  panel_revoked_by bigint, panel_revoked_reason text);
insert into public.profiles
  (uid, email, auth_id, display_name, provider, birth_date, gender,
   country, avatar_url, avatar_color, pet_id, language, vibe,
   hide_age, xp, level, is_admin, terms_accepted_at, terms_version,
   created_at, ${real ? 'last_seen_at' : 'last_seen'})
values (1, 'gabrieln0661@gmail.com', '${OWNER}', 'PUDIM', 'google',
  date '1990-01-01', 'Masculino', 'Brasil', '${FOTO}', '#7C5CFF',
  'misterioso', 'Português', 'Descontraída', false, 0, 1, true,
  now(), '2026-12-14', now() - interval '30 days', now());

${real ? `
create table public.moments_posts (
  id uuid primary key default gen_random_uuid(), uid bigint,
  display_name text, avatar_color text, avatar_url text,
  body text, image_url text,
  kind text check (kind in ('moment','story')),
  media_type text, expires_at timestamptz, hidden_at timestamptz,
  hidden_by bigint, hidden_reason text,
  created_at timestamptz default now());` : `
create table public.moments_posts (
  id uuid primary key default gen_random_uuid(), uid bigint,
  media_url text, caption text,
  kind text check (kind in ('momento','story')),
  media_type text, media text, expires_at timestamptz,
  hidden_at timestamptz, created_at timestamptz default now());
insert into public.moments_posts (uid, media_url, caption, kind, media_type, media)
values (1, '${FOTO}', 'legado', 'momento', 'image', 'image');`}

create table public.moment_comments (
  id uuid primary key default gen_random_uuid(), post_id uuid,
  uid bigint, display_name text, body text,
  created_at timestamptz default now());
create table public.moment_likes (
  post_id uuid, uid bigint, created_at timestamptz default now(),
  reaction text);
create table public.story_views (
  post_id uuid, uid bigint, created_at timestamptz default now());

${real ? `
create view public.profiles_public as
  select uid, display_name, avatar_color, avatar_url, provider,
    gender, age, birth_date, country, hide_age, bio, pet_id,
    interests, language, vibe, cover_photos, tags, equipped_frame,
    equipped_bubble, xp, level, is_admin, terms_accepted_at,
    terms_version, created_at, last_seen_at, banned_at,
    banned_until, photo_removed_at, panel_revoked_at, room_code,
    email from public.profiles;` : ''}

-- Policies/grants da brecha (estado pré-087).
alter table public.profiles enable row level security;
alter table public.moments_posts enable row level security;
alter table public.moment_comments enable row level security;
alter table public.moment_likes enable row level security;
alter table public.story_views enable row level security;
create policy p_ins on public.profiles for insert with check (true);
create policy p_sel on public.profiles for select using (true);
create policy p_upd on public.profiles for update
  using (auth_id is null or auth_id = auth.uid())
  with check (auth_id is null or auth_id = auth.uid());
create policy m_ins on public.moments_posts for insert with check (true);
create policy m_sel on public.moments_posts for select using (true);
create policy m_upd on public.moments_posts for update using (true) with check (true);
create policy m_del on public.moments_posts for delete using (true);
create policy c_all on public.moment_comments using (true) with check (true);
create policy l_all on public.moment_likes using (true) with check (true);
create policy v_all on public.story_views using (true) with check (true);
grant all on public.profiles, public.moments_posts,
  public.moment_comments, public.moment_likes, public.story_views
  to anon, authenticated;
${real ? `grant all on public.profiles_public to anon, authenticated;` : ''}

-- Sequência: 100000 já chamado (Lago), próximo 100001.
create sequence public.user_uid_seq start with 100000 increment by 1;
select nextval('public.user_uid_seq');
grant all on sequence public.user_uid_seq to anon, authenticated;

-- Funções legadas/canônicas pré-087.
create function public.link_my_auth_id(p_uid bigint)
returns boolean language sql security definer
set search_path = public, auth as $$ select true $$;
create function public.next_user_uid() returns bigint
language sql security definer set search_path = public as $$
  select nextval('public.user_uid_seq') $$;
${real ? `
create function public.profile_uid_collision(p_uid bigint)
returns boolean language sql security definer
set search_path = public as $$
  select exists (select 1 from public.profiles where uid = p_uid) $$;
create function public.admin_set_moment_hidden(
  p_moment_id uuid, p_hidden boolean, p_reason text)
returns boolean language sql security definer
set search_path = public as $$ select true $$;
create function public.delete_own_moment(p_moment_id uuid)
returns boolean language sql security definer
set search_path = public as $$ select true $$;
create function public.my_cloud_profile()
returns table (uid bigint, email text, birth_date date)
language sql security definer set search_path = public as $$
  select uid, email, birth_date from public.profiles $$;` : `
create function public.profile_uid_collision(p_uid bigint, p_email text)
returns boolean language sql security definer
set search_path = public as $$ select false $$;
create function public.admin_set_moment_hidden(
  p_post_id uuid, p_hidden boolean, p_reason text)
returns boolean language sql security definer
set search_path = public as $$ select true $$;
create function public.delete_own_moment(p_post_id uuid)
returns boolean language sql security definer
set search_path = public as $$ select true $$;`}
create function public.delete_own_moment_comment(p_comment_id uuid)
returns boolean language sql security definer
set search_path = public as $$ select true $$;
grant execute on all functions in schema public to anon, authenticated;

-- Triggers legados conhecidos (corpo substituído/dropado na 087).
create function public.protect_clamp_profile() returns trigger
language plpgsql as $$ begin
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  return NEW; end $$;
create trigger trg_clamp_legacy before insert or update
  on public.profiles for each row
  execute function public.protect_clamp_profile();
create function public.protect_moment_insert() returns trigger
language plpgsql as $$ begin return NEW; end $$;
create function public.protect_moment_post() returns trigger
language plpgsql as $$ begin return NEW; end $$;
create function public.photo_snapshot_guard() returns trigger
language plpgsql as $$ begin return NEW; end $$;
create trigger trg_protect_insert before insert
  on public.moments_posts for each row
  execute function public.protect_moment_insert();
create trigger trg_protect_post before update
  on public.moments_posts for each row
  execute function public.protect_moment_post();
${real ? `
create trigger trg_photo_snapshot before insert or update
  on public.moments_posts for each row
  execute function public.photo_snapshot_guard();` : ''}
create function public.legacy_protect_moment_comment()
returns trigger language plpgsql as $$ begin return NEW; end $$;
create trigger trg_comment_legacy before insert
  on public.moment_comments for each row
  execute function public.legacy_protect_moment_comment();

-- Realtime pré-087 + tabelas fora do escopo intocadas.
create table public.admin_grants (id integer primary key);
create table public.rooms (id integer primary key);
create publication supabase_realtime;
alter publication supabase_realtime add table
  public.admin_grants, public.rooms, public.profiles,
  public.moments_posts, public.moment_comments, public.story_views
  ${real ? '' : ', public.moment_likes'};
`;
}

async function makeDb(state, mutate = '') {
  const db = new PGlite();
  await db.exec(bootstrap(state));
  if (mutate) await db.exec(mutate);
  return db;
}
const q = async (db, sql, params) => (await db.query(sql, params)).rows;
const one = async (db, sql, params) => (await q(db, sql, params))[0];
async function asUser(db, uid, email, fn) {
  await db.exec(`select set_config('test.auth_uid', '${uid}', false);
    select set_config('test.jwt_email', '${email}', false);
    set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
async function expectError(promise, pattern, label) {
  try { await promise; } catch (e) {
    assert.match(String(e.message ?? e), pattern, label);
    return;
  }
  assert.fail(`${label}: deveria recusar`);
}
const registerParams = (name, requested, birth = '1995-05-05',
  gender = 'masculino') => [
  name, birth, gender, 'Brasil', FOTO, 'astuto', null,
  '2026-12-14', '{}', 'Português', 'Descontraída', '#7C5CFF', false,
  requested,
];
const registerSql = `select * from public.register_profile(
  $1, $2::date, $3, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12,
  $13, $14)`;

// Variantes do snapshot real v4 (gate vermelho da v3), como
// mutação sobre o bootstrap 'real'. Cada uma isolada e todas
// juntas têm de passar; forma divergente aborta (expectAbort).
const LEGACY = {
  clampCoins: `
    drop trigger trg_clamp_legacy on public.profiles;
    drop function public.protect_clamp_profile();
    create function public.falou_clamp_profile() returns trigger
    language plpgsql as $$ begin
      NEW.xp := coalesce(NEW.coins, 0);
      if NEW.is_staff then NEW.is_admin := true; end if;
      return NEW; end $$;
    create trigger falou_clamp_profile before insert or update
      on public.profiles for each row
      execute function public.falou_clamp_profile();
    grant execute on function public.falou_clamp_profile()
      to anon, authenticated;`,
  nextInvoker: `
    create or replace function public.next_user_uid() returns bigint
    language sql set search_path = public as $$
      select nextval('public.user_uid_seq') $$;
    grant execute on function public.next_user_uid()
      to anon, authenticated;`,
  accountLink: `
    create function public.falou_account_link_state(
      p_uid bigint, p_lock boolean) returns jsonb
    language sql security definer set search_path = public as $$
      select jsonb_build_object('uid', p_uid, 'lock', p_lock,
        'existe', exists (select 1 from public.profiles
                           where uid = p_uid)) $$;
    grant execute on function
      public.falou_account_link_state(bigint, boolean)
      to anon, authenticated;`,
  frame: `
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_pet_id text) returns boolean
    language sql security definer set search_path = public as $$
      select p_frame is null or exists (
        select 1 from public.profiles where uid = p_uid) $$;
    grant execute on function
      public.falou_frame_allowed(bigint, text, text)
      to anon, authenticated;
    -- Dependente interno: trigger de mérito INVOKER em profiles
    -- chama frame_allowed como quem escreve (authenticated).
    create function public.falou_merit_frame_guard() returns trigger
    language plpgsql as $$ begin
      if not public.falou_frame_allowed(
           NEW.uid, NEW.equipped_frame, NEW.pet_id) then
        NEW.equipped_frame := null;
      end if;
      return NEW; end $$;
    create trigger trg_merit_frame before update on public.profiles
      for each row execute function public.falou_merit_frame_guard();`,
  promotion: `
    create table public.uid_promotions (
      uid bigint primary key, promoted_by bigint);
    create function public.falou_promotion_panel_guard()
    returns trigger language plpgsql as $$ begin
      if NEW.uid between 1 and 50 then
        raise exception 'promoção de equipe só pelo painel';
      end if;
      if not exists (select 1 from public.profiles
                      where uid = NEW.uid) then
        raise exception 'promoção sem perfil';
      end if;
      return NEW; end $$;
    create trigger trg_promotion_guard before insert
      on public.uid_promotions for each row
      execute function public.falou_promotion_panel_guard();
    grant execute on function public.falou_promotion_panel_guard()
      to anon, authenticated;`,
  session: `
    create function public.falou_session_owner_uid() returns bigint
    language sql security definer set search_path = public, auth as $$
      select uid from public.profiles where auth_id = auth.uid() $$;
    create function public.falou_session_uid() returns bigint
    language sql security definer set search_path = public, auth as $$
      select uid from public.profiles where auth_id = auth.uid() $$;
    grant execute on function public.falou_session_owner_uid(),
      public.falou_session_uid() to anon, authenticated;`,
  deleteAccount: `
    create function public.delete_my_account(p_uid bigint)
    returns boolean language sql security definer
    set search_path = public as $$
      select case when p_uid between 1 and 50 then false
        else not exists (select 1 from public.profiles
                          where uid = p_uid) end $$;
    grant execute on function public.delete_my_account(bigint)
      to anon, authenticated;`,
};
const SNAPSHOT_V4 = Object.values(LEGACY).join('\n');

// Frame integer do fingerprint fresco: 3 args INVOKER delegando
// ao overload 4 args SECDEF (secdef não fornecido pelo
// fingerprint; a variante trocada também é testada abaixo).
// Trigger de mérito invoker chama a forma de 3 args com
// NEW.level: depende do execute de authenticated preservado.
const FRAME_INT = `
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_level integer, p_xp integer)
    returns boolean language sql security definer
    set search_path = public as $$
      select p_frame is null or exists (
        select 1 from public.profiles where uid = p_uid) $$;
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_level integer)
    returns boolean language sql
    set search_path = public as $$
      select public.falou_frame_allowed(p_uid, p_frame, p_level, 0) $$;
    grant execute on function
      public.falou_frame_allowed(bigint, text, integer),
      public.falou_frame_allowed(bigint, text, integer, integer)
      to anon, authenticated;
    create function public.falou_merit_frame_guard() returns trigger
    language plpgsql as $$ begin
      if not public.falou_frame_allowed(
           NEW.uid, NEW.equipped_frame, NEW.level) then
        NEW.equipped_frame := null;
      end if;
      return NEW; end $$;
    create trigger trg_merit_frame before update on public.profiles
      for each row execute function public.falou_merit_frame_guard();`;

// Estado fresco v5 sobre o bootstrap 'real': legadas do snapshot
// com o frame integer no lugar do text, execute aberto, policies
// do escopo 10+5=15, Realtime likes dentro/profiles+story_views
// fora, sequência aberta também para public (pior caso; o
// fingerprint mediu anon+authenticated) e colunas extras só
// CONHECIDAS (moments 14+caption=15, likes +id, views
// +viewed_at; comments segue 6 — as 13 medidas sem nome abortam
// no caso de contagens abaixo).
const FRESH_V5 = [
  LEGACY.clampCoins, LEGACY.nextInvoker, LEGACY.accountLink,
  FRAME_INT, LEGACY.promotion, LEGACY.session, LEGACY.deleteAccount,
  `
    alter table public.moments_posts add column caption text;
    alter table public.moment_likes
      add column id uuid default gen_random_uuid();
    alter table public.story_views
      add column viewed_at timestamptz default now();
    create policy extra_p on public.profiles for select using (true);
    create policy extra_m on public.moments_posts for select using (true);
    create policy extra_c on public.moment_comments for select using (true);
    create policy extra_l on public.moment_likes for select using (true);
    create policy extra_v on public.story_views for select using (true);
    alter publication supabase_realtime drop table public.profiles;
    alter publication supabase_realtime drop table public.story_views;
    alter publication supabase_realtime add table public.moment_likes;
    grant all on sequence public.user_uid_seq to public;
    grant execute on function
      public.link_my_auth_id(bigint),
      public.delete_my_account(bigint),
      public.falou_account_link_state(bigint, boolean),
      public.falou_session_owner_uid(),
      public.falou_session_uid(),
      public.next_user_uid(),
      public.falou_frame_allowed(bigint, text, integer),
      public.falou_frame_allowed(bigint, text, integer, integer)
      to anon, authenticated, public;`,
].join('\n');


// Estado fresco v6 (dump 2026-12-19 12:30–12:38 UTC) sobre o
// bootstrap 'real', exato no escopo: colunas profiles 51,
// moments 14, comments 6, likes 4 (id gen_random_uuid), views 3
// (viewed_at now), profiles_public 32; display_name default
// 'Convidado', body NOT NULL sem default; policies 13 com os
// nomes do dump; triggers 14 (comment sem _insert, moments 3,
// profiles 8 com mérito invoker chamando clean_tags + frame
// text/bigint fechados, uid_promotions 2); frame text3 +
// text/bigint4 secdef search_path=public execute fechado;
// next_user_uid invoker corpo não qualificado execute aberto;
// canônicas admin/delete/comment/link/collision/my_cloud 22;
// Realtime com profiles/moments/comments, sem likes/views;
// grants tabela 162 / coluna 1738; sequência rwU anon/auth.
const FRESH_V6 = [
  LEGACY.clampCoins, LEGACY.accountLink, LEGACY.promotion,
  LEGACY.session, LEGACY.deleteAccount,
  `
    -- next invoker corpo exato não qualificado, execute aberto.
    create or replace function public.next_user_uid() returns bigint
    language sql as $$ select nextval('user_uid_seq') $$;
    grant execute on function public.next_user_uid()
      to anon, authenticated, public;
    grant usage, select, update on sequence public.user_uid_seq
      to anon, authenticated;
    -- frame text3 + text/bigint4 secdef, execute fechado.
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_pet_id text, p_xp bigint)
    returns boolean language plpgsql stable security definer
    set search_path = public as $$ begin
      return p_frame is null or btrim(p_frame) = ''
        or p_frame = 'constelacao'
        or (p_frame = 'frame-oficial' and p_uid = 1)
        or exists (select 1 from public.profiles p
                    where p.uid = p_uid and p_xp >= 100000);
    end $$;
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_pet_id text)
    returns boolean language plpgsql stable security definer
    set search_path = public as $$ declare my_xp bigint; begin
      select p.xp into my_xp from public.profiles p
       where p.uid = p_uid;
      return public.falou_frame_allowed(p_uid, p_frame, p_pet_id, my_xp);
    end $$;
    revoke all on function
      public.falou_frame_allowed(bigint, text, text),
      public.falou_frame_allowed(bigint, text, text, bigint)
      from public, anon, authenticated;
    -- clean_tags pura fechada + mérito invoker (dump exato).
    create function public.falou_clean_tags(p_tags text[])
    returns text[] language sql immutable as $$
      select coalesce(array_agg(t order by ord), '{}'::text[])
        from unnest(coalesce(p_tags, '{}'::text[]))
          with ordinality as u(t, ord)
       where lower(t) not in ('admin', 'oficial', 'staff') $$;
    revoke all on function public.falou_clean_tags(text[])
      from public, anon, authenticated;
    create function public.falou_protect_merit_columns()
    returns trigger language plpgsql as $$ begin
      if current_user in ('postgres', 'service_role') then
        return NEW;
      end if;
      if TG_OP = 'INSERT' then
        NEW.fallou_star_until := null;
        NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 200);
        NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
      else
        NEW.fallou_star_until := OLD.fallou_star_until;
        NEW.xp := least(
          greatest(coalesce(NEW.xp, 0), coalesce(OLD.xp, 0)),
          coalesce(OLD.xp, 0) + 200, 100000000);
        NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
      end if;
      NEW.tags := public.falou_clean_tags(NEW.tags);
      if not public.falou_frame_allowed(
           NEW.uid, NEW.equipped_frame, NEW.pet_id, NEW.xp) then
        NEW.equipped_frame := null;
      end if;
      return NEW;
    end $$;
    create trigger falou_protect_merit_columns
      before insert or update on public.profiles
      for each row execute function public.falou_protect_merit_columns();
    -- profiles 51 colunas + profiles_public 32 do dump.
    alter table public.profiles
      add column id uuid not null default gen_random_uuid();
    drop view public.profiles_public;
    create view public.profiles_public as
      select uid, display_name, avatar_color, avatar_url, age_range,
        interests, language, vibe, xp, level, is_admin, provider,
        created_at, gender, cover_photos, bio, tags, equipped_frame,
        equipped_bubble, display_tag, last_seen_at, banned_at,
        banned_until, photo_removed_at, pet_id, country, hide_age,
        pet_equipped, pet_aura, pet_display, fallou_star_until,
        case when birth_date is null or coalesce(hide_age, false)
             then null
             else extract(year from age(current_date, birth_date))::int
        end as age_years
        from public.profiles;
    -- moments/comments/likes/views exatos do dump.
    alter table public.moments_posts
      alter column uid set not null,
      alter column display_name set default 'Convidado',
      alter column display_name set not null,
      alter column body set not null,
      alter column kind set default 'moment',
      alter column kind set not null,
      alter column created_at set not null;
    alter table public.moment_comments
      alter column post_id set not null,
      alter column uid set not null,
      alter column display_name set default 'Convidado',
      alter column display_name set not null,
      alter column body set not null,
      alter column created_at set not null;
    alter table public.moment_likes drop column reaction;
    alter table public.moment_likes
      add column id uuid not null default gen_random_uuid(),
      alter column post_id set not null,
      alter column uid set not null,
      alter column created_at set not null;
    alter table public.story_views
      rename column created_at to viewed_at;
    alter table public.story_views
      alter column post_id set not null,
      alter column uid set not null,
      alter column viewed_at set default now(),
      alter column viewed_at set not null;
    -- canônicas do dump (admin/delete/collision/my_cloud 22).
    drop function public.admin_set_moment_hidden(uuid, boolean, text);
    create function public.admin_set_moment_hidden(
      p_post_id uuid, p_hidden boolean, p_reason text default null)
    returns boolean language sql security definer
    set search_path = public as $$ select true $$;
    drop function public.delete_own_moment(uuid);
    create function public.delete_own_moment(p_post_id uuid)
    returns boolean language sql security definer
    set search_path = public as $$ select true $$;
    drop function public.profile_uid_collision(bigint);
    create function public.profile_uid_collision(
      p_uid bigint, p_email text)
    returns boolean language sql security definer
    set search_path = public as $$
      select exists (select 1 from public.profiles
                      where uid = p_uid) $$;
    drop function public.my_cloud_profile();
    create function public.my_cloud_profile()
    returns table (uid bigint, display_name text, avatar_color text,
      avatar_url text, provider text, gender text, age integer,
      birth_date date, country text, hide_age boolean, bio text,
      pet_id text, interests text[], language text, vibe text,
      cover_photos text[], tags text[], equipped_frame text,
      equipped_bubble text, xp integer,
      terms_accepted_at timestamptz, terms_version text)
    language sql security definer set search_path = public as $$
      select uid, display_name, avatar_color, avatar_url, provider,
        gender, age, birth_date, country, hide_age, bio, pet_id,
        interests, language, vibe, cover_photos, tags,
        equipped_frame, equipped_bubble, xp, terms_accepted_at,
        terms_version from public.profiles limit 1 $$;
    revoke all on function
      public.admin_set_moment_hidden(uuid, boolean, text),
      public.delete_own_moment(uuid),
      public.delete_own_moment_comment(uuid),
      public.link_my_auth_id(bigint),
      public.my_cloud_profile()
      from public, anon;
    grant execute on function
      public.admin_set_moment_hidden(uuid, boolean, text),
      public.delete_own_moment(uuid),
      public.delete_own_moment_comment(uuid),
      public.link_my_auth_id(bigint),
      public.my_cloud_profile()
      to authenticated;
    revoke all on function
      public.profile_uid_collision(bigint, text) from public;
    grant execute on function
      public.profile_uid_collision(bigint, text)
      to anon, authenticated;
    revoke all on function
      public.falou_account_link_state(bigint, boolean),
      public.falou_session_owner_uid(),
      public.falou_session_uid()
      from public, anon, authenticated;
    revoke all on function public.delete_my_account(bigint)
      from public, anon;
    grant execute on function public.delete_my_account(bigint)
      to authenticated;
    -- policies 13 exatas (nomes/cmd do dump).
    drop policy p_ins on public.profiles;
    drop policy p_sel on public.profiles;
    drop policy p_upd on public.profiles;
    drop policy m_ins on public.moments_posts;
    drop policy m_sel on public.moments_posts;
    drop policy m_upd on public.moments_posts;
    drop policy m_del on public.moments_posts;
    drop policy c_all on public.moment_comments;
    drop policy l_all on public.moment_likes;
    drop policy v_all on public.story_views;
    create policy "profiles insert" on public.profiles
      for insert with check (true);
    create policy "profiles select" on public.profiles
      for select using (true);
    create policy "profiles update" on public.profiles
      for update using (auth_id is null or auth_id = auth.uid())
      with check (auth_id is null or auth_id = auth.uid());
    create policy "moments_posts insert" on public.moments_posts
      for insert with check (true);
    create policy "moments_posts select" on public.moments_posts
      for select using (true);
    create policy "moments_posts update" on public.moments_posts
      for update using (true) with check (true);
    create policy "moment_comments insert" on public.moment_comments
      for insert with check (true);
    create policy "moment_comments select" on public.moment_comments
      for select using (true);
    create policy "moment_likes delete" on public.moment_likes
      for delete using (true);
    create policy "moment_likes insert" on public.moment_likes
      for insert with check (true);
    create policy "moment_likes select" on public.moment_likes
      for select using (true);
    create policy "story_views insert" on public.story_views
      for insert with check (true);
    create policy "story_views select" on public.story_views
      for select using (true);
    -- triggers 14: comment sem _insert, moments falou_*,
    -- profiles 8, uid_promotions 2.
    drop trigger trg_comment_legacy on public.moment_comments;
    drop function public.legacy_protect_moment_comment();
    create function public.falou_protect_moment_comment()
    returns trigger language plpgsql as $$
      begin return NEW; end $$;
    create trigger falou_protect_moment_comment
      before insert on public.moment_comments
      for each row
      execute function public.falou_protect_moment_comment();
    alter trigger trg_protect_insert on public.moments_posts
      rename to falou_protect_moment_insert;
    alter trigger trg_protect_post on public.moments_posts
      rename to falou_protect_moment_post;
    alter trigger trg_photo_snapshot on public.moments_posts
      rename to falou_photo_snapshot_guard;
    create function public.falou_owner_no_ban() returns trigger
    language plpgsql as $$ begin return NEW; end $$;
    create function public.falou_photo_removal_guard()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create function public.falou_protect_owner_profile()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create function public.falou_protect_panel_revocation()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create function public.falou_protect_profile_identity()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create function public.falou_protect_staff_columns()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create trigger falou_owner_no_ban before insert or update
      on public.profiles for each row
      execute function public.falou_owner_no_ban();
    create trigger falou_photo_removal_guard before update
      on public.profiles for each row
      execute function public.falou_photo_removal_guard();
    create trigger falou_protect_owner_profile before update
      on public.profiles for each row
      execute function public.falou_protect_owner_profile();
    create trigger falou_protect_panel_revocation
      before insert or update on public.profiles for each row
      execute function public.falou_protect_panel_revocation();
    create trigger falou_protect_profile_identity
      before insert or update on public.profiles for each row
      execute function public.falou_protect_profile_identity();
    create trigger falou_protect_staff_columns
      before insert or update on public.profiles for each row
      execute function public.falou_protect_staff_columns();
    create function public.falou_protect_uid_promotion()
    returns trigger language plpgsql as $$ begin return NEW; end $$;
    create trigger falou_protect_uid_promotion before update
      on public.uid_promotions for each row
      execute function public.falou_protect_uid_promotion();
    -- Realtime: profiles/moments/comments dentro, likes/views fora.
    alter publication supabase_realtime
      drop table public.story_views;
    -- grants tabela 162 / coluna 1738 do dump.
    revoke all on public.profiles, public.moments_posts,
      public.moment_comments, public.moment_likes,
      public.story_views, public.profiles_public
      from public, anon, authenticated, service_role;
    grant all on public.moments_posts, public.moment_comments,
      public.moment_likes, public.profiles_public
      to anon, authenticated, service_role;
    grant insert, update, delete, truncate, references, trigger
      on public.profiles to anon, authenticated;
    grant all on public.profiles to service_role;
    grant insert, select, truncate, references, trigger
      on public.story_views to anon, authenticated;
    grant all on public.story_views to service_role;
    do $grants$
    declare r record; g text; priv text;
    begin
      for r in
        select table_name, column_name
          from information_schema.columns
         where table_schema = 'public'
           and table_name in ('profiles','moments_posts',
             'moment_comments','moment_likes','story_views',
             'profiles_public')
      loop
        foreach g in array array['anon','authenticated','service_role']
        loop
          foreach priv in array array[
            'insert','references','select','update']
          loop
            if r.table_name = 'profiles' and priv = 'select'
               and g in ('anon','authenticated')
               and r.column_name in ('id','email','room_fx',
                 'notif_prefs','terms_version','birth_date',
                 'photo_removed_avatar_url',
                 'photo_removed_cover_photos') then
              continue;
            end if;
            if r.table_name = 'story_views' and priv = 'update'
               and g in ('anon','authenticated') then
              continue;
            end if;
            execute format('grant %s (%I) on public.%I to %I',
              priv, r.column_name, r.table_name, g);
          end loop;
        end loop;
      end loop;
    end $grants$;`,
].join('\n');


async function scenario(state, mutate = '', afterMigration = null) {
  const db = await makeDb(state, mutate);
  const seqBefore = await one(db,
    'select last_value, is_called from public.user_uid_seq');
  assert.equal(Number(seqBefore.last_value), 100000, `${state}: seq 100000`);
  assert.equal(seqBefore.is_called, true, `${state}: seq chamada`);

  await db.exec(migration);
  // Reaplicação/migração não queima sequência: 100000 chamado,
  // próximo continua 100001 (provado no cadastro novo abaixo).
  const seqAfter = await one(db,
    'select last_value, is_called from public.user_uid_seq');
  assert.equal(Number(seqAfter.last_value), 100000,
    `${state}: sequência não queimada pela 087`);
  if (afterMigration) await afterMigration(db);

  // Assinaturas únicas canônicas, legada/oráculo fora.
  const fns = await q(db, `select proname,
      pg_get_function_identity_arguments(oid) as args
    from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('profile_uid_collision','admin_set_moment_hidden',
        'delete_own_moment','delete_own_moment_comment','my_cloud_profile')
    order by 1`);
  assert.deepEqual(fns.map((r) => `${r.proname}(${r.args})`), [
    'admin_set_moment_hidden(p_post_id uuid, p_hidden boolean, p_reason text)',
    'delete_own_moment(p_post_id uuid)',
    'delete_own_moment_comment(p_comment_id uuid)',
    'my_cloud_profile()',
    'profile_uid_collision(p_uid bigint, p_email text)',
  ], `${state}: função única canônica sem overload`);

  // Realtime exato no escopo; fora do escopo intocado.
  const rt = (await q(db, `select tablename from pg_publication_tables
    where pubname = 'supabase_realtime' order by 1`)).map((r) => r.tablename);
  assert.deepEqual(rt, ['admin_grants', 'moment_comments',
    'moments_posts', 'rooms'], `${state}: realtime exato`);

  // Brecha fechada: sem policy true, sem truncate, sem e-mail direto,
  // profiles_public só select authenticated.
  assert.equal(Number((await one(db, `select count(*) as n from pg_policies
    where schemaname = 'public' and (qual = 'true' or with_check = 'true')
      and tablename in ('profiles','moments_posts','moment_comments',
        'moment_likes','story_views')`)).n), 0, `${state}: sem policy true`);
  const priv = await one(db, `select
    has_table_privilege('authenticated','public.profiles','truncate') as trunc,
    has_column_privilege('authenticated','public.profiles','email','select') as email_sel,
    has_table_privilege('anon','public.profiles_public','select') as anon_view,
    has_table_privilege('authenticated','public.profiles_public','insert') as auth_view_ins,
    has_table_privilege('authenticated','public.profiles_public','select') as auth_view_sel`);
  assert.deepEqual([priv.trunc, priv.email_sel, priv.anon_view,
    priv.auth_view_ins, priv.auth_view_sel],
  [false, false, false, false, true], `${state}: grants fechados`);

  // Triggers canônicos únicos, legado duplicado fora.
  const trg = await q(db, `select tgname from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where not t.tgisinternal and c.relname in
      ('profiles','moments_posts','moment_comments')
      and (tgname like '%clamp%' or tgname like '%protect%'
        or tgname like '%guard%' or tgname like '%photo%')
    order by 1`);
  // Canônicos presentes 1x; triggers conhecidos de profiles
  // (mérito/owner/photo/panel/identity/staff do dump v6) são
  // preservados, legado duplicado não.
  for (const nome of ['falou_clamp_profile',
    'falou_moment_guard_insert', 'falou_moment_guard_update',
    'falou_photo_snapshot_guard', 'falou_protect_moment_comment']) {
    assert.equal(trg.filter((r) => r.tgname === nome).length, 1,
      `${state}: trigger canônico único ${nome}`);
  }
  assert.ok(trg.every((r) => !/legacy|protect_moment_insert|protect_moment_post/.test(r.tgname)),
    `${state}: sem trigger legado duplicado`);

  if (state === 'anterior') {
    const legacy = await one(db, `select body, caption, image_url,
      media_url, kind from public.moments_posts where uid = 1`);
    assert.equal(legacy.body, 'legado', 'anterior: caption vira body');
    assert.equal(legacy.image_url, FOTO, 'anterior: media_url vira image_url');
    assert.equal(legacy.caption, 'legado', 'anterior: alias preservado');
  }

  // Lago preserva 100000; UID 1 continua 1; novo comum 100001.
  const lago = await asUser(db, LAGO, 'lago@exemplo.com', () =>
    one(db, registerSql, registerParams('Lago', 100000)));
  assert.equal(Number(lago.uid), 100000, `${state}: Lago 100000`);
  assert.equal(lago.complete, true, `${state}: Lago completo`);
  const dono = await asUser(db, OWNER, 'gabrieln0661@gmail.com', () =>
    one(db, registerSql, registerParams('PUDIM', 1, '1990-01-01')));
  assert.equal(Number(dono.uid), 1, `${state}: dono UID 1`);
  const novo = await asUser(db, NOVO, 'novo@exemplo.com', () =>
    one(db, registerSql, registerParams('Novo', 100000)));
  assert.equal(Number(novo.uid), 100001, `${state}: novo 100001 sem squat`);

  // Staff existente próprio completa; impostor não nasce staff.
  await db.exec(`insert into public.profiles
    (uid, email, auth_id, display_name, provider, birth_date, gender,
     country, avatar_url, pet_id, terms_version, created_at)
    values (2, 'staff@exemplo.com', '${STAFF}', 'Equipe Dois', 'email',
     date '1992-02-02', 'feminino', 'Brasil', '${FOTO}',
     'carismatico', '2026-12-14', now())`);
  const staff = await asUser(db, STAFF, 'staff@exemplo.com', () =>
    one(db, registerSql, registerParams('Equipe Dois', 2, '1992-02-02', 'feminino')));
  assert.equal(Number(staff.uid), 2, `${state}: staff existente idempotente`);
  await expectError(asUser(db, NOVO, 'novo@exemplo.com', () =>
    one(db, registerSql, registerParams('Novo', 3))),
  /equipe|staff/i, `${state}: staff novo recusado`);

  // Escrita direta como outro UID / leitura sensível: recusado.
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    await expectError(db.query(
      `insert into public.profiles (uid, display_name) values (100999, 'X')`),
    /permission denied|row-level security/i, `${state}: insert direto fechado`);
    await expectError(db.query('select email from public.profiles'),
      /permission denied/i, `${state}: e-mail direto fechado`);
    await expectError(db.query(
      `insert into public.moments_posts (uid, body, image_url, kind, media_type)
       values (1, 'forjado', '${FOTO}', 'moment', 'image')`),
    /row-level security|dono|autor/i, `${state}: Momento como UID 1 recusado`);
  });

  // Momento/story/comentário/curtida/view do próprio Lago.
  const postId = await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    const post = await one(db, state === 'real'
      ? `insert into public.moments_posts
           (uid, body, image_url, kind, media_type)
         values (100000, 'oi', '${FOTO}', 'moment', 'image')
         returning id, caption, media_url`
      : `insert into public.moments_posts
           (uid, caption, media_url, kind, media_type)
         values (100000, 'oi', '${FOTO}', 'momento', 'image')
         returning id, body, image_url`);
    if (state === 'real') {
      assert.equal(post.caption, 'oi', 'real: alias caption sincronizado');
      assert.equal(post.media_url, FOTO, 'real: alias media_url sincronizado');
    } else {
      assert.equal(post.body, 'oi', 'anterior: body sincronizado');
      assert.equal(post.image_url, FOTO, 'anterior: image_url sincronizado');
    }
    const story = await one(db, `insert into public.moments_posts
        (uid, body, image_url, kind, media_type, expires_at)
      values (100000, '', '${FOTO}', 'story', 'image',
        now() + interval '1 hour') returning id`);
    await expectError(db.query(`insert into public.moments_posts
        (uid, body, image_url, kind, media_type, expires_at)
      values (100000, '', 'https://res.cloudinary.com/dz6aer3tp/video/upload/v1/clipe.mp4',
        'story', 'video', now() + interval '1 hour')`),
    /story é só foto/i, `${state}: story vídeo recusado`);
    const comment = await one(db, `insert into public.moment_comments
        (post_id, uid, body) values ($1, 100000, 'legal') returning id`,
    [post.id]);
    await db.query(`insert into public.moment_likes (post_id, uid)
      values ($1, 100000)`, [post.id]);
    await db.query(`insert into public.story_views (post_id, uid)
      values ($1, 100000)`, [story.id]);
    const delComment = await one(db,
      'select public.delete_own_moment_comment($1) as ok', [comment.id]);
    assert.equal(delComment.ok, true, `${state}: apaga comentário próprio`);
    return post.id;
  });

  // Staff oculta; autor não restaura moderação; staff restaura.
  await asUser(db, STAFF, 'staff@exemplo.com', async () => {
    const hidden = await one(db,
      'select public.admin_set_moment_hidden($1, true, $2) as ok',
      [postId, 'teste']);
    assert.equal(hidden.ok, true, `${state}: staff oculta`);
  });
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    await expectError(db.query(
      'select public.admin_set_moment_hidden($1, false, null)', [postId]),
    /equipe|hierarquia/i, `${state}: autor não restaura moderação`);
  });
  await asUser(db, STAFF, 'staff@exemplo.com', async () => {
    const restored = await one(db,
      'select public.admin_set_moment_hidden($1, false, null) as ok',
      [postId]);
    assert.equal(restored.ok, true, `${state}: staff restaura`);
  });
  // Autor apaga o próprio; staff não apaga Momento do UID 1.
  const donoPost = await asUser(db, OWNER, 'gabrieln0661@gmail.com', () =>
    one(db, `insert into public.moments_posts
        (uid, body, image_url, kind, media_type)
      values (1, 'dono', '${FOTO}', 'moment', 'image') returning id`));
  await asUser(db, STAFF, 'staff@exemplo.com', async () => {
    await expectError(db.query(
      'select public.delete_own_moment($1)', [donoPost.id]),
    /dono|UID 1/i, `${state}: staff não apaga Momento do UID 1`);
  });
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    const deleted = await one(db,
      'select public.delete_own_moment($1) as ok', [postId]);
    assert.equal(deleted.ok, true, `${state}: autor apaga próprio`);
  });

  // Reaplicação idempotente preserva applied_at e sequência.
  const applied1 = (await one(db,
    'select applied_at from public.falou_bridge_087_state')).applied_at;
  await db.exec(migration);
  const applied2 = (await one(db,
    'select applied_at from public.falou_bridge_087_state')).applied_at;
  assert.equal(String(applied2), String(applied1),
    `${state}: reaplicação preserva applied_at`);
  assert.equal(Number((await one(db,
    'select count(*) as n from public.profiles where uid = 100000')).n),
  1, `${state}: Lago continua após reaplicação`);

  // Rollback de contenção: register/link recusam, brecha não reabre,
  // dado fica; reaplicar a 087 restaura o register.
  await db.exec(rollback);
  await expectError(asUser(db, NOVO, 'novo@exemplo.com', () =>
    one(db, registerSql, registerParams('Novo', null))),
  /temporariamente indisponível|ponte 087 revertida/i,
  `${state}: rollback recusa cadastro`);
  const rtAfter = (await q(db, `select tablename from pg_publication_tables
    where pubname = 'supabase_realtime' order by 1`)).map((r) => r.tablename);
  assert.deepEqual(rtAfter, ['admin_grants', 'moment_comments',
    'moments_posts', 'rooms'], `${state}: rollback realtime fechado`);
  assert.equal(Number((await one(db,
    'select count(*) as n from public.profiles')).n) >= 4, true,
  `${state}: rollback não apaga perfil`);
  await db.exec(migration);
  const lagoAgain = await asUser(db, LAGO, 'lago@exemplo.com', () =>
    one(db, registerSql, registerParams('Lago', 100000)));
  assert.equal(Number(lagoAgain.uid), 100000,
    `${state}: 087 reaplicada após rollback volta a funcionar`);
  await db.close();
}

async function expectAbort(label, mutate) {
  const db = await makeDb('real', mutate);
  await expectError(db.exec(migration),
    /087|inventário|divergente|insegura|núcleo|legada|coins|uid_promotions|coluna/i,
    label);
  await db.exec('rollback;').catch(() => {});
  // Nada aplicado: legada continua lá, estado da ponte não nasceu.
  assert.equal((await one(db, `select to_regclass(
    'public.falou_bridge_087_state') as t`)).t, null,
  `${label}: abort limpo sem estado`);
  await db.close();
}

async function expectAbortMsg(label, mutate, pattern) {
  const db = await makeDb('real', mutate);
  await expectError(db.exec(migration), pattern, label);
  await db.exec('rollback;').catch(() => {});
  assert.equal((await one(db, `select to_regclass(
    'public.falou_bridge_087_state') as t`)).t, null,
  `${label}: abort limpo sem estado`);
  await db.close();
}

await scenario('real');
await scenario('anterior');
// Snapshot real v4: variantes juntas, fluxo completo (Lago,
// nova 100001, UID 1/staff, Momentos, reaplicação, rollback).
await scenario('real', SNAPSHOT_V4, async (db) => {
  const exec = await one(db, `select
    has_function_privilege('anon','public.next_user_uid()','execute') as next_anon,
    has_function_privilege('authenticated','public.next_user_uid()','execute') as next_auth,
    (select prosecdef from pg_proc where pronamespace='public'::regnamespace
       and proname='next_user_uid') as next_secdef,
    has_function_privilege('authenticated',
      'public.falou_account_link_state(bigint,boolean)','execute') as link_auth,
    has_function_privilege('anon',
      'public.falou_session_uid()','execute') as sess_anon,
    has_function_privilege('authenticated',
      'public.falou_session_owner_uid()','execute') as owner_auth,
    has_function_privilege('authenticated',
      'public.falou_promotion_panel_guard()','execute') as promo_auth,
    has_function_privilege('anon',
      'public.falou_frame_allowed(bigint,text,text)','execute') as frame_anon,
    has_function_privilege('public',
      'public.falou_frame_allowed(bigint,text,text)','execute') as frame_public,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,text)','execute') as frame_auth,
    has_function_privilege('anon',
      'public.delete_my_account(bigint)','execute') as del_anon,
    has_function_privilege('authenticated',
      'public.delete_my_account(bigint)','execute') as del_auth`);
  assert.deepEqual(
    [exec.next_anon, exec.next_auth, exec.next_secdef, exec.link_auth,
     exec.sess_anon, exec.owner_auth, exec.promo_auth, exec.frame_anon,
     exec.frame_public, exec.frame_auth, exec.del_anon, exec.del_auth],
    [false, false, true, false, false, false, false, false, false,
     false, false, true],
    'snapshot v4: execute fechado inclusive frame (mérito via wrapper)');
  // Clamp substituído: corpo novo sem coins, trigger único.
  const clampBody = (await one(db, `select prosrc from pg_proc
    where pronamespace='public'::regnamespace
      and proname='falou_clamp_profile'`)).prosrc;
  assert.doesNotMatch(clampBody, /\bcoins\b|\bis_staff\b/,
    'snapshot v4: clamp sem coins/is_staff após a 087');
  // Oráculos fechados para o cliente; delete só authenticated.
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    await expectError(db.query('select public.next_user_uid()'),
      /permission denied/i, 'snapshot v4: next_user_uid oráculo fechado');
    await expectError(db.query(
      'select public.falou_account_link_state(1, false)'),
      /permission denied/i, 'snapshot v4: account_link_state fechado');
    await expectError(db.query('select public.falou_session_uid()'),
      /permission denied/i, 'snapshot v4: session_uid fechado');
  });
  await db.exec('set role anon;');
  try {
    await expectError(db.query('select public.delete_my_account(100999)'),
      /permission denied/i, 'snapshot v4: delete_my_account anon fechado');
  } finally { await db.exec('reset role;'); }
});
// Dependente interno preservado + trigger de promoção vivo:
// conferidos depois do cadastro do Lago num cenário próprio
// curto (snapshot juntas já provou destino; aqui o mérito).
{
  const db = await makeDb('real', SNAPSHOT_V4);
  await db.exec(migration);
  const lago = await asUser(db, LAGO, 'lago@exemplo.com', () =>
    one(db, registerSql, registerParams('Lago', 100000)));
  assert.equal(Number(lago.uid), 100000, 'mérito: Lago 100000');
  // Update próprio dispara o trigger invoker reescrito para o
  // wrapper self-only: frame direto segue fechado.
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    const upd = await one(db, `update public.profiles
      set equipped_frame = 'constelacao' where uid = 100000
      returning equipped_frame`);
    assert.equal(upd.equipped_frame, 'constelacao',
      'mérito: trigger invoker + wrapper self-only preservados');
    const del = await one(db,
      'select public.delete_my_account(100999) as ok');
    assert.equal(del.ok, true,
      'delete_my_account authenticated responde boolean');
    const delStaff = await one(db,
      'select public.delete_my_account(1) as ok');
    assert.equal(delStaff.ok, false,
      'delete_my_account recusa UID 1 (data!==true no cliente)');
  });
  // Promotion guard preservado e vivo em uid_promotions.
  await db.query(
    'insert into public.uid_promotions (uid, promoted_by) values (100000, 1)');
  await expectError(db.query(
    'insert into public.uid_promotions (uid, promoted_by) values (2, 1)'),
  /promoção de equipe/i, 'promotion guard continua barrando equipe');
  await db.close();
}
// Fresco v5 juntas: fluxo completo (Lago, nova 100001, UID 1/
// staff, Momentos, reaplicação, rollback) com execute aberto,
// policies 15, Realtime likes/sem profiles e sequência aberta —
// tudo fecha no destino canônico.
await scenario('real', FRESH_V5, async (db) => {
  const exec = await one(db, `select
    has_function_privilege('anon','public.link_my_auth_id(bigint)','execute') as link_anon,
    has_function_privilege('public','public.link_my_auth_id(bigint)','execute') as link_pub,
    has_function_privilege('authenticated','public.link_my_auth_id(bigint)','execute') as link_auth,
    has_function_privilege('anon','public.delete_my_account(bigint)','execute') as del_anon,
    has_function_privilege('public','public.delete_my_account(bigint)','execute') as del_pub,
    has_function_privilege('authenticated','public.delete_my_account(bigint)','execute') as del_auth,
    has_function_privilege('anon','public.falou_account_link_state(bigint,boolean)','execute') as acc_anon,
    has_function_privilege('authenticated','public.falou_account_link_state(bigint,boolean)','execute') as acc_auth,
    has_function_privilege('public','public.falou_account_link_state(bigint,boolean)','execute') as acc_pub,
    has_function_privilege('anon','public.falou_session_owner_uid()','execute') as owner_anon,
    has_function_privilege('authenticated','public.falou_session_owner_uid()','execute') as owner_auth,
    has_function_privilege('anon','public.falou_session_uid()','execute') as sess_anon,
    has_function_privilege('authenticated','public.falou_session_uid()','execute') as sess_auth,
    has_function_privilege('anon','public.next_user_uid()','execute') as next_anon,
    has_function_privilege('authenticated','public.next_user_uid()','execute') as next_auth,
    has_function_privilege('public','public.next_user_uid()','execute') as next_pub,
    has_function_privilege('anon','public.falou_frame_allowed(bigint,text,integer)','execute') as f3_anon,
    has_function_privilege('public','public.falou_frame_allowed(bigint,text,integer)','execute') as f3_pub,
    has_function_privilege('authenticated','public.falou_frame_allowed(bigint,text,integer)','execute') as f3_auth,
    has_function_privilege('anon','public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4_anon,
    has_function_privilege('public','public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4_pub,
    has_function_privilege('authenticated','public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4_auth,
    has_sequence_privilege('anon','public.user_uid_seq','usage') as seq_anon_u,
    has_sequence_privilege('anon','public.user_uid_seq','select') as seq_anon_s,
    has_sequence_privilege('anon','public.user_uid_seq','update') as seq_anon_up,
    has_sequence_privilege('authenticated','public.user_uid_seq','usage') as seq_auth_u,
    has_sequence_privilege('authenticated','public.user_uid_seq','select') as seq_auth_s,
    has_sequence_privilege('authenticated','public.user_uid_seq','update') as seq_auth_up,
    has_sequence_privilege('public','public.user_uid_seq','usage') as seq_pub_u,
    has_sequence_privilege('public','public.user_uid_seq','select') as seq_pub_s,
    has_sequence_privilege('public','public.user_uid_seq','update') as seq_pub_up,
    (select count(*) from pg_policies where schemaname = 'public'
       and tablename in ('profiles','moments_posts','moment_comments',
         'moment_likes','story_views')) as policies`);
  assert.deepEqual(
    [exec.link_anon, exec.link_pub, exec.link_auth,
     exec.del_anon, exec.del_pub, exec.del_auth,
     exec.acc_anon, exec.acc_auth, exec.acc_pub,
     exec.owner_anon, exec.owner_auth, exec.sess_anon, exec.sess_auth,
     exec.next_anon, exec.next_auth, exec.next_pub,
     exec.f3_anon, exec.f3_pub, exec.f3_auth,
     exec.f4_anon, exec.f4_pub, exec.f4_auth,
     exec.seq_anon_u, exec.seq_anon_s, exec.seq_anon_up,
     exec.seq_auth_u, exec.seq_auth_s, exec.seq_auth_up,
     exec.seq_pub_u, exec.seq_pub_s, exec.seq_pub_up,
     Number(exec.policies)],
    [false, false, true, false, false, true,
     false, false, false, false, false, false, false,
     false, false, false, false, false, false,
     false, false, false,
     false, false, false, false, false, false,
     false, false, false, 21],
    'fresco v5: execute/sequência fechados inclusive frame, policies canônicas');
});
// Mérito integer: trigger invoker chama frame 3 args com
// NEW.level delegando ao 4 args — reescrito p/ wrapper
// self-only, frame direto fechado. Contagens frescas conferidas
// antes (policies 15, realtime likes/sem profiles).
{
  const db = await makeDb('real', FRESH_V5);
  assert.equal(Number((await one(db, `select count(*) as n
    from pg_policies where schemaname = 'public'
      and tablename in ('profiles','moments_posts','moment_comments',
        'moment_likes','story_views')`)).n), 15,
  'fresco v5: policies do escopo 15 antes');
  const rtBefore = (await q(db, `select tablename
    from pg_publication_tables where pubname = 'supabase_realtime'
      and tablename in ('profiles','moments_posts','moment_comments',
        'moment_likes','story_views') order by 1`))
    .map((r) => r.tablename);
  assert.deepEqual(rtBefore,
    ['moment_comments', 'moment_likes', 'moments_posts'],
    'fresco v5: realtime antes com likes, sem profiles/story_views');
  await db.exec(migration);
  const lago = await asUser(db, LAGO, 'lago@exemplo.com', () =>
    one(db, registerSql, registerParams('Lago', 100000)));
  assert.equal(Number(lago.uid), 100000, 'mérito v5: Lago 100000');
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    const upd = await one(db, `update public.profiles
      set equipped_frame = 'constelacao' where uid = 100000
      returning equipped_frame`);
    assert.equal(upd.equipped_frame, 'constelacao',
      'mérito v5: trigger invoker + wrapper integer 3->4 preservados');
  });
  await db.close();
}
// Frame integer com secdef/invoker TROCADOS (3 secdef delegando
// ao 4 invoker) também passa: o fingerprint não forneceu secdef.
{
  const db = await makeDb('real', `
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_level integer, p_xp integer)
    returns boolean language sql set search_path = public as $$
      select p_frame is null or exists (
        select 1 from public.profiles where uid = p_uid) $$;
    create function public.falou_frame_allowed(
      p_uid bigint, p_frame text, p_level integer)
    returns boolean language sql security definer
    set search_path = public as $$
      select public.falou_frame_allowed(p_uid, p_frame, p_level, 0) $$;
    grant execute on function
      public.falou_frame_allowed(bigint, text, integer),
      public.falou_frame_allowed(bigint, text, integer, integer)
      to anon, authenticated;`);
  await db.exec(migration);
  const r = await one(db, `select
    has_function_privilege('anon',
      'public.falou_frame_allowed(bigint,text,integer)','execute') as f3_anon,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,integer)','execute') as f3_auth,
    has_function_privilege('anon',
      'public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4_anon,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4_auth`);
  assert.deepEqual([r.f3_anon, r.f3_auth, r.f4_anon, r.f4_auth],
    [false, false, false, false],
    'frame integer secdef/invoker trocados: aceito e fechado');
  await db.close();
}
// Frame integer sem authenticated segue fechado (wrapper é o
// único caminho do mérito).
{
  const db = await makeDb('real', FRAME_INT + `
    revoke execute on function
      public.falou_frame_allowed(bigint, text, integer),
      public.falou_frame_allowed(bigint, text, integer, integer)
      from public, anon, authenticated;`);
  await db.exec(migration);
  const r = await one(db, `select
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,integer)','execute') as f3,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,integer,integer)','execute') as f4`);
  assert.deepEqual([r.f3, r.f4], [false, false],
    'frame integer sem authenticated: 087 não concede');
  await db.close();
}
// Variantes isoladas: cada uma sozinha passa e fecha o destino.
for (const [nome, mutate] of Object.entries(LEGACY)) {
  const db = await makeDb('real', mutate);
  await db.exec(migration);
  const seq = await one(db,
    'select last_value from public.user_uid_seq');
  assert.equal(Number(seq.last_value), 100000,
    `isolada ${nome}: sequência intacta`);
  await db.close();
}
// frame_allowed: authenticated ausente ou só via public segue
// fechado p/ todos (sem oráculo; mérito via wrapper).
{
  const db = await makeDb('real', LEGACY.frame + `
    revoke execute on function
      public.falou_frame_allowed(bigint, text, text)
      from public, anon, authenticated;`);
  await db.exec(migration);
  assert.equal((await one(db, `select has_function_privilege(
    'authenticated','public.falou_frame_allowed(bigint,text,text)',
    'execute') as ok`)).ok, false,
  'frame sem authenticated: 087 não concede');
  await db.close();
}
{
  const db = await makeDb('real', LEGACY.frame + `
    revoke execute on function
      public.falou_frame_allowed(bigint, text, text)
      from anon, authenticated;
    grant execute on function
      public.falou_frame_allowed(bigint, text, text) to public;`);
  await db.exec(migration);
  const r = await one(db, `select
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,text)','execute') as auth,
    has_function_privilege('anon',
      'public.falou_frame_allowed(bigint,text,text)','execute') as anon,
    has_function_privilege('public',
      'public.falou_frame_allowed(bigint,text,text)','execute') as pub`);
  assert.deepEqual([r.auth, r.anon, r.pub], [false, false, false],
    'frame via public: fechado p/ authenticated/anon/public');
  await db.close();
}
await expectAbort('função secdef desconhecida sobre o escopo', `
  create function public.rouba_perfis() returns setof public.profiles
  language sql security definer set search_path = public as $$
    select * from public.profiles $$;
  grant execute on function public.rouba_perfis() to authenticated;`);
await expectAbort('view desconhecida sobre o escopo', `
  create view public.perfis_abertos as select * from public.profiles;
  grant select on public.perfis_abertos to authenticated;`);
await expectAbort('trigger desconhecido em likes', `
  create function public.conta_like() returns trigger
  language plpgsql as $$ begin return NEW; end $$;
  create trigger trg_like before insert on public.moment_likes
    for each row execute function public.conta_like();`);
await expectAbort('my_cloud_profile como relação', `
  drop function public.my_cloud_profile();
  create view public.my_cloud_profile as
    select uid, email from public.profiles;`);
await expectAbort('replica identity full', `
  alter table public.profiles replica identity full;`);
await expectAbort('gender fora do núcleo', `
  alter table public.profiles drop constraint profiles_gender_check;
  update public.profiles set gender = 'outro-valor' where uid = 1;`);

await expectAbort('clamp não-clamp citando coins', `
  create function public.outro_clamp_profile() returns trigger
  language plpgsql as $$ begin
    NEW.xp := coalesce(NEW.coins, 0); return NEW; end $$;
  create trigger trg_outro_clamp before insert or update
    on public.profiles for each row
    execute function public.outro_clamp_profile();`);
await expectAbort('clamp exato fora de profiles citando coins', `
  create function public.falou_clamp_profile() returns trigger
  language plpgsql as $$ begin
    NEW.likes_count := coalesce(NEW.coins, 0); return NEW; end $$;
  create trigger trg_clamp_moments before insert or update
    on public.moments_posts for each row
    execute function public.falou_clamp_profile();`);
await expectAbort('next_user_uid invoker corpo divergente', `
  create or replace function public.next_user_uid() returns bigint
  language sql set search_path = public as $$
    select nextval('public.user_uid_seq') + 0 $$;`);
await expectAbort('next_user_uid secdef corpo divergente', `
  create or replace function public.next_user_uid() returns bigint
  language sql security definer set search_path = public as $$
    select 100000::bigint $$;`);
await expectAbort('legada session_uid invoker divergente', `
  create function public.falou_session_uid() returns bigint
  language sql set search_path = public as $$
    select uid from public.profiles limit 1 $$;`);
await expectAbort('frame_allowed 4 args divergente',
  LEGACY.frame + `
  create function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_pet_id text, p_extra text)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;`);
await expectAbort('delete_my_account overload divergente',
  LEGACY.deleteAccount + `
  create function public.delete_my_account(p_uid bigint, p_force boolean)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;`);
await expectAbort('account_link_state retorno divergente', `
  create function public.falou_account_link_state(
    p_uid bigint, p_lock boolean) returns boolean
  language sql security definer set search_path = public as $$
    select exists (select 1 from public.profiles where uid = p_uid) $$;`);
await expectAbort('promotion guard secdef divergente', `
  create table public.uid_promotions (uid bigint primary key);
  create function public.falou_promotion_panel_guard()
  returns trigger language plpgsql security definer as $$ begin
    return NEW; end $$;
  create trigger trg_promo before insert on public.uid_promotions
    for each row execute function public.falou_promotion_panel_guard();`);
await expectAbort('promotion guard sem trigger em uid_promotions', `
  create function public.falou_promotion_panel_guard()
  returns trigger language plpgsql as $$ begin
    if exists (select 1 from public.profiles where uid = NEW.uid) then
      return NEW;
    end if;
    return NEW; end $$;`);

await expectAbortMsg('frame_allowed integer 5 args divergente',
  FRAME_INT + `
  create function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_level integer, p_xp integer,
    p_extra integer)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;`,
  /falou_frame_allowed\(p_uid bigint, p_frame text, p_level integer, p_xp integer, p_extra integer\)/);
await expectAbortMsg('frame_allowed p_xp text divergente',
  FRAME_INT + `
  create function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_pet_id text, p_xp text)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;`,
  /falou_frame_allowed\(p_uid bigint, p_frame text, p_pet_id text, p_xp text\)/);
await expectAbortMsg('frame_allowed p_level text divergente', `
  create function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_level text)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;`,
  /falou_frame_allowed\(p_uid bigint, p_frame text, p_level text\)/);
await expectAbortMsg('coluna desconhecida em moment_comments', `
  alter table public.moment_comments add column segredo_extra text;`,
  /coluna desconhecida[\s\S]*moment_comments\.segredo_extra:text/);
// Contagens medidas no fingerprint fresco (15/13/6/6) com nomes
// desconhecidos: aborta listando TODAS, nada aplicado — é o gate
// pedindo nome/tipo ao dump revisado, não aceitação cega.
await expectAbortMsg('contagens frescas 15/13/6/6 sem nome abortam', `
  alter table public.moments_posts add column extra_m1 text;
  alter table public.moment_comments
    add column extra_c1 text, add column extra_c2 text,
    add column extra_c3 text, add column extra_c4 text,
    add column extra_c5 text, add column extra_c6 text,
    add column extra_c7 text;
  alter table public.moment_likes
    add column extra_l1 text, add column extra_l2 text;
  alter table public.story_views
    add column extra_v1 text, add column extra_v2 text,
    add column extra_v3 text;`,
  /coluna desconhecida[\s\S]*moment_comments\.extra_c1:text[\s\S]*moment_likes\.extra_l1:text[\s\S]*moments_posts\.extra_m1:text[\s\S]*story_views\.extra_v1:text/);

// Fresco v6 juntas: fluxo completo + destino fechado.
await scenario('real', FRESH_V6, async (db) => {
  const exec = await one(db, `select
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,text)','execute') as f3_auth,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed(bigint,text,text,bigint)','execute') as f4_auth,
    has_function_privilege('anon',
      'public.falou_frame_allowed(bigint,text,text,bigint)','execute') as f4_anon,
    has_function_privilege('authenticated',
      'public.falou_frame_allowed_self(bigint,text,text,bigint)','execute') as self_auth,
    has_function_privilege('anon',
      'public.falou_frame_allowed_self(bigint,text,text,bigint)','execute') as self_anon,
    has_function_privilege('authenticated',
      'public.falou_clean_tags(text[])','execute') as tags_auth,
    has_function_privilege('anon',
      'public.falou_clean_tags(text[])','execute') as tags_anon,
    has_function_privilege('anon','public.next_user_uid()','execute') as next_anon,
    has_function_privilege('anon',
      'public.profile_uid_collision(bigint,text)','execute') as coll_anon,
    has_table_privilege('authenticated','public.moment_likes','select') as likes_tbl_sel,
    has_column_privilege('authenticated','public.moment_likes','id','select') as likes_id_sel,
    has_column_privilege('authenticated','public.moment_likes','id','insert') as likes_id_ins,
    has_table_privilege('authenticated','public.story_views','insert') as views_tbl_ins,
    has_column_privilege('authenticated','public.story_views','viewed_at','select') as views_at_sel,
    has_column_privilege('authenticated','public.story_views','viewed_at','insert') as views_at_ins`);
  assert.deepEqual(
    [exec.f3_auth, exec.f4_auth, exec.f4_anon, exec.self_auth,
     exec.self_anon, exec.tags_auth, exec.tags_anon, exec.next_anon,
     exec.coll_anon, exec.likes_tbl_sel, exec.likes_id_sel,
     exec.likes_id_ins, exec.views_tbl_ins, exec.views_at_sel,
     exec.views_at_ins],
    [false, false, false, true, false, true, false, false,
     false, false, true, false, false, true, false],
    'fresco v6: frame fechado, wrapper/clean_tags só authenticated, likes/views coluna');
});
// Fresco v6 exato antes + mérito vivo depois (update direto).
{
  const db = await makeDb('real', FRESH_V6);
  const pre = await one(db, `select
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='profiles') as profiles_cols,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='moments_posts') as moments_cols,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='moment_comments') as comments_cols,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='moment_likes') as likes_cols,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='story_views') as views_cols,
    (select count(*) from information_schema.columns
      where table_schema='public' and table_name='profiles_public') as public_cols,
    (select count(*) from pg_policies where schemaname='public'
      and tablename in ('profiles','moments_posts','moment_comments',
        'moment_likes','story_views')) as policies,
    (select count(*) from pg_trigger t
       join pg_class c on c.oid=t.tgrelid
      where not t.tgisinternal and c.relname in
        ('profiles','moments_posts','moment_comments','uid_promotions')) as triggers,
    (select count(*) from information_schema.role_table_grants
      where table_schema='public' and table_name in
        ('profiles','moments_posts','moment_comments','moment_likes',
         'story_views','profiles_public')) as table_grants,
    (select count(*) from information_schema.column_privileges
      where table_schema='public' and table_name in
        ('profiles','moments_posts','moment_comments','moment_likes',
         'story_views','profiles_public')) as column_grants`);
  assert.deepEqual(
    [pre.profiles_cols, pre.moments_cols, pre.comments_cols,
     pre.likes_cols, pre.views_cols, pre.public_cols,
     pre.policies, pre.triggers, pre.table_grants,
     pre.column_grants].map(Number),
    [51, 14, 6, 4, 3, 32, 13, 14, 162, 1738],
    'fresco v6: estado exato do dump antes da 087');
  const rtBefore = (await q(db, `select tablename
    from pg_publication_tables where pubname = 'supabase_realtime'
      and tablename in ('profiles','moments_posts','moment_comments',
        'moment_likes','story_views') order by 1`))
    .map((r) => r.tablename);
  assert.deepEqual(rtBefore,
    ['moment_comments', 'moments_posts', 'profiles'],
    'fresco v6: realtime com profiles, sem likes/views');
  await db.exec(migration);
  const lago = await asUser(db, LAGO, 'lago@exemplo.com', () =>
    one(db, registerSql, registerParams('Lago', 100000)));
  assert.equal(Number(lago.uid), 100000, 'mérito v6: Lago 100000');
  await asUser(db, LAGO, 'lago@exemplo.com', async () => {
    const upd = await one(db, `update public.profiles
      set equipped_frame = 'constelacao', tags = array['admin','oi']
      where uid = 100000 returning equipped_frame, tags`);
    assert.equal(upd.equipped_frame, 'constelacao',
      'mérito v6: update direto passa via wrapper self-only');
    assert.deepEqual(upd.tags, ['oi'],
      'mérito v6: clean_tags limpa tag reservada');
    const bad = await one(db, `update public.profiles
      set equipped_frame = 'frame-inventada' where uid = 100000
      returning equipped_frame`);
    assert.equal(bad.equipped_frame, null,
      'mérito v6: moldura não permitida vira null');
    await expectError(db.query(
      `select public.falou_frame_allowed(1, 'frame-oficial', 'misterioso', 0)`),
    /permission denied/i, 'mérito v6: frame direto é oráculo fechado');
    const selfOther = await one(db,
      `select public.falou_frame_allowed_self(
         1, 'frame-oficial', 'misterioso', 0) as ok`);
    assert.equal(selfOther.ok, false,
      'mérito v6: wrapper não responde de outro UID');
    const selfOwn = await one(db,
      `select public.falou_frame_allowed_self(
         100000, 'constelacao', 'astuto', 0) as ok`);
    assert.equal(selfOwn.ok, true,
      'mérito v6: wrapper responde do próprio UID');
  });
  await db.close();
}
// Abortos v6: variante desconhecida não entra.
await expectAbortMsg('frame text/bigint invoker divergente',
  FRESH_V6 + `
  create or replace function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_pet_id text, p_xp bigint)
  returns boolean language sql set search_path = public as $$
    select true $$;`,
  /falou_frame_allowed\(p_uid bigint, p_frame text, p_pet_id text, p_xp bigint\) -> boolean invoker/);
await expectAbortMsg('next_user_uid não qualificado divergente', `
  create or replace function public.next_user_uid() returns bigint
  language sql as $$ select nextval('user_uid_seq') + 0 $$;`,
  /RPC divergente/);
await expectAbortMsg('chamador de frame desconhecido', `
  create function public.falou_frame_allowed(
    p_uid bigint, p_frame text, p_pet_id text, p_xp bigint)
  returns boolean language sql security definer
  set search_path = public as $$ select true $$;
  create function public.oraculo_moldura(p_uid bigint)
  returns boolean language sql security definer
  set search_path = public as $$
    select public.falou_frame_allowed(p_uid, 'x', 'astuto', 0) $$;
  grant execute on function public.oraculo_moldura(bigint)
    to authenticated;`,
  /Chamador de falou_frame_allowed fora do conhecido/);
await expectAbortMsg('moment_likes.id NOT NULL sem default', `
  alter table public.moment_likes
    add column id uuid not null default gen_random_uuid();
  alter table public.moment_likes alter column id drop default;`,
  /NOT NULL sem default[\s\S]*moment_likes\.id/);
await expectAbortMsg('story_views.viewed_at NOT NULL sem default', `
  alter table public.story_views
    add column viewed_at timestamptz not null default now();
  alter table public.story_views alter column viewed_at drop default;`,
  /NOT NULL sem default[\s\S]*story_views\.viewed_at/);
await expectAbortMsg('moment_likes.id default constante', `
  alter table public.moment_likes
    add column id uuid not null
    default '11111111-1111-4111-8111-111111111111'::uuid;`,
  /NOT NULL sem default gerador[\s\S]*moment_likes\.id/);
await expectAbortMsg('clean_tags divergente', `
  create function public.falou_clean_tags(p_tags text)
  returns text language sql immutable as $$ select p_tags $$;`,
  /falou_clean_tags divergente/);

console.log('ponte-087-simulacao-postgres ok (real + anterior + snapshot v4 + fresco v5 + fresco v6 exato juntas/isoladas + abortos)');
