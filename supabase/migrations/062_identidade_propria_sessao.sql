-- Fallou Chat Voice — migração 062 (fechar a identidade transitória)
-- — RESTRITIVA. Rode DEPOIS da 061 E DEPOIS de o cliente publicar:
-- cadastro pela register_profile, tela de vincular conta antiga
-- (e-mail/Google) e leitura de perfil sem as colunas fechadas aqui.
-- NÃO aplicar junto com o rollback. Idempotente e transacional.
--
-- Fecha V01/V02 e a parte de banco de V21/V22/V31:
-- 1. INSERT direto em profiles revogado; next_user_uid sem grant.
--    Cadastro só pela register_profile da 061.
-- 2. falou_can_act_for vira "só a própria sessão" — a exceção
--    transitória das 029/030/048 (auth_id null = qualquer um age)
--    sai de todas as políticas e RPCs que a usam (push, apelidos,
--    bloqueios). Conta não vinculada vira somente-leitura pública
--    até vincular; DM/denúncia/perfil dela não são mais de todos.
-- 3. Escrita social exige sessão própria + cadastro completo
--    (rascunho da 061 não posta, não segue, não entra em sala).
-- 4. profiles: age/auth_id/peer_id/room_code/motivos de ban e de
--    painel saem do grant público (idade oculta volta a ser oculta;
--    código de sala privada não vaza pelo perfil). Idade pública só
--    por profile_public_age; peer só por get_peer_id com sessão;
--    banimento próprio só por my_ban_status.
-- 5. Oráculos: claimable_admin_uid sem grant, profile_uid_collision
--    só com sessão e resposta genérica, is_blocked só para o par,
--    falou_uid_linked interno.
-- 6. rooms.has_password/code/dono só mudam por RPC/SQL Editor.
--
-- PRÉ-REQUISITO (inventário com o Gabriel, somente leitura):
--   select provider, count(*) filter (where auth_id is null)
--     as sem_vinculo, count(*) as total
--     from public.profiles group by provider;
--   select count(*) from public.profiles
--    where auth_id is null and uid between 2 and 50;
--   select count(*) from public.profiles
--    where auth_id is null and coalesce(email, '') = '';
-- Sem inventário, fechar a exceção pode trancar gente real fora —
-- por isso esta migração é a última do lote de identidade.
-- Rollback: 062_..._rollback.sql reabre a exceção transitória
-- (documentado lá: é voltar a V01, só em emergência).

begin;

set local check_function_bodies = off;

-- ============ A. Só a própria sessão ============
create or replace function public.falou_can_act_for(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid is not null and public.falou_my_uid() = p_uid;
$$;

revoke all on function public.falou_can_act_for(bigint)
  from public, anon, authenticated;
revoke all on function public.falou_uid_linked(bigint)
  from public, anon, authenticated;

-- Cadastro fechado: só register_profile (security definer) insere.
revoke insert on public.profiles from anon, authenticated;
drop policy if exists "profiles insert" on public.profiles;
create policy "profiles insert" on public.profiles
  for insert with check (false);
revoke all on function public.next_user_uid()
  from public, anon, authenticated;

-- Perfil: lê quem está completo (ou o próprio rascunho, ou staff);
-- edita só o dono com sessão.
drop policy if exists "profiles select" on public.profiles;
create policy "profiles select" on public.profiles
  for select
  using (
    registration_complete
    or auth_id = auth.uid()
    or public.falou_is_verified_staff(50)
  );

drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles
  for update
  using (auth_id is not null and auth_id = auth.uid())
  with check (auth_id is not null and auth_id = auth.uid());

-- Colunas públicas sem idade crua, vínculo, peer, código de sala
-- nem motivos internos (V22).
revoke select on public.profiles from anon, authenticated;
grant select (
  uid, display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, xp, level, is_admin, provider, created_at, gender,
  cover_photos, bio, tags, equipped_frame, equipped_bubble,
  display_tag, last_seen_at, banned_at, banned_until,
  photo_removed_at, panel_revoked_at,
  pet_id, country, hide_age, pet_equipped, pet_aura, pet_display,
  fallou_star_until, terms_accepted_at, registration_complete
) on public.profiles to anon, authenticated;

drop view if exists public.profiles_public;
create view public.profiles_public as
select
  p.uid, p.display_name, p.avatar_color, p.avatar_url, p.age_range,
  p.interests, p.language, p.vibe, p.xp, p.level, p.is_admin,
  p.provider, p.created_at, p.gender, p.cover_photos, p.bio, p.tags,
  p.equipped_frame, p.equipped_bubble, p.display_tag, p.last_seen_at,
  p.banned_at, p.banned_until, p.photo_removed_at,
  p.pet_id, p.country, p.hide_age, p.pet_equipped, p.pet_aura,
  p.pet_display, p.fallou_star_until, p.registration_complete,
  case
    when p.birth_date is null or coalesce(p.hide_age, false) then null
    when extract(year from age(current_date, p.birth_date))::int
         between 18 and 100
      then extract(year from age(current_date, p.birth_date))::int
    else null
  end as age_years
from public.profiles p
where p.registration_complete;

revoke all on public.profiles_public from public;
grant select on public.profiles_public to anon, authenticated;

-- ============ B. RPCs estreitas que substituem coluna pública ============
create or replace function public.profile_public_age(p_uid bigint)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
           when not p.registration_complete
             or p.birth_date is null
             or coalesce(p.hide_age, false) then null
           when extract(year from age(current_date, p.birth_date))::int
                between 18 and 100
             then extract(year from age(current_date, p.birth_date))::int
           else null
         end
    from public.profiles p
   where p.uid = p_uid;
$$;

revoke all on function public.profile_public_age(bigint) from public;
grant execute on function public.profile_public_age(bigint)
  to anon, authenticated;

-- Meu perfil completo (inclui o que saiu do grant: nascimento, idade,
-- código da minha sala, vínculo e completude). Só o dono da sessão.
drop function if exists public.my_cloud_profile();
create function public.my_cloud_profile()
returns table (
  uid bigint, display_name text, avatar_color text, avatar_url text,
  provider text, gender text, age integer, birth_date date,
  country text, hide_age boolean, bio text, pet_id text,
  interests text[], language text, vibe text, cover_photos text[],
  tags text[], equipped_frame text, equipped_bubble text, xp integer,
  terms_accepted_at timestamptz, terms_version text, room_code text,
  auth_linked boolean, registration_complete boolean, missing text[]
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  prof public.profiles%rowtype;
begin
  select * into prof from public.profiles p
   where p.auth_id = auth.uid()
      or (public.falou_confirmed_auth_email() is not null
          and lower(coalesce(p.email, ''))
              = public.falou_confirmed_auth_email()
          and (p.auth_id is null or p.auth_id = auth.uid()))
   order by (p.auth_id = auth.uid()) desc, p.uid
   limit 1;
  if not found then
    return;
  end if;
  return query select
    prof.uid, prof.display_name, prof.avatar_color, prof.avatar_url,
    prof.provider, prof.gender, prof.age, prof.birth_date,
    prof.country, prof.hide_age, prof.bio, prof.pet_id,
    prof.interests, prof.language, prof.vibe, prof.cover_photos,
    prof.tags, prof.equipped_frame, prof.equipped_bubble, prof.xp,
    prof.terms_accepted_at, prof.terms_version, prof.room_code,
    prof.auth_id is not null, prof.registration_complete,
    public.falou_profile_missing(prof);
end;
$$;

revoke all on function public.my_cloud_profile() from public, anon;
grant execute on function public.my_cloud_profile() to authenticated;

create or replace function public.profile_by_session_email()
returns table (uid bigint, display_name text, avatar_url text)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.uid, p.display_name, p.avatar_url
    from public.profiles p
   where public.falou_confirmed_auth_email() is not null
     and lower(coalesce(p.email, ''))
         = public.falou_confirmed_auth_email()
     and (p.auth_id is null or p.auth_id = auth.uid())
   limit 1;
$$;

revoke all on function public.profile_by_session_email() from public, anon;
grant execute on function public.profile_by_session_email()
  to authenticated;

-- Meu banimento (motivo/protocolo só para mim e para o painel).
create or replace function public.my_ban_status()
returns table (
  banned_at timestamptz, banned_until timestamptz,
  ban_reason text, ban_protocol text
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.banned_at, p.banned_until, p.ban_reason, p.ban_protocol
    from public.profiles p
   where p.uid = public.falou_my_uid();
$$;

revoke all on function public.my_ban_status() from public, anon;
grant execute on function public.my_ban_status() to authenticated;

-- Peer de chamada 1 a 1: só com sessão completa, alvo completo e
-- sem bloqueio em nenhum sentido (V15, metade do banco).
create or replace function public.get_peer_id(p_uid bigint)
returns text
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  v_peer text;
begin
  if me is null or not public.falou_is_complete(me)
     or not public.falou_is_complete(p_uid) then
    return null;
  end if;
  if p_uid <> 1 and exists (
    select 1 from public.blocked_users b
     where (b.blocker_uid = p_uid and b.blocked_uid = me)
        or (b.blocker_uid = me and b.blocked_uid = p_uid)
  ) then
    return null;
  end if;
  select p.peer_id into v_peer from public.profiles p where p.uid = p_uid;
  return v_peer;
end;
$$;

revoke all on function public.get_peer_id(bigint) from public, anon;
grant execute on function public.get_peer_id(bigint) to authenticated;

-- ============ C. Oráculos fechados (V31) ============
revoke all on function public.claimable_admin_uid()
  from public, anon, authenticated;

create or replace function public.profile_uid_collision(
  p_uid bigint,
  p_email text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  -- Resposta genérica: sem sessão confirmada, nada se confirma.
  -- Com sessão, só diz se o UID é de outra pessoa (cadastro novo
  -- nem precisa mais disto: register_profile aloca o UID).
  if public.falou_confirmed_auth_email() is null then
    return false;
  end if;
  return exists (
    select 1 from public.profiles p
     where p.uid = p_uid
       and lower(coalesce(p.email, ''))
           <> public.falou_confirmed_auth_email()
  );
end;
$$;

revoke all on function public.profile_uid_collision(bigint, text)
  from public, anon;
grant execute on function public.profile_uid_collision(bigint, text)
  to authenticated;

create or replace function public.is_blocked(
  p_blocker_uid bigint,
  p_target_uid bigint
)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select p_target_uid <> 1
     and public.falou_my_uid() in (p_blocker_uid, p_target_uid)
     and exists (
       select 1 from public.blocked_users
        where blocker_uid = p_blocker_uid
          and blocked_uid = p_target_uid
     );
$$;

revoke all on function public.is_blocked(bigint, bigint) from public, anon;
grant execute on function public.is_blocked(bigint, bigint)
  to authenticated;

-- Convite: landing pública continua (nome/foto/pet de quem convidou),
-- mas só de cadastro completo.
create or replace function public.invite_lookup(p_code text)
returns table (display_name text, avatar_url text, pet_id text)
language sql
stable
security definer
set search_path = public
as $$
  select p.display_name, p.avatar_url, p.pet_id
    from public.invite_codes c
    join public.profiles p on p.uid = c.uid
   where c.code = upper(trim(coalesce(p_code, '')))
     and p.registration_complete
   limit 1;
$$;

revoke all on function public.invite_lookup(text) from public;
grant execute on function public.invite_lookup(text)
  to anon, authenticated;

-- ============ D. DM/denúncia só participante/staff ============
drop policy if exists "direct_messages select" on public.direct_messages;
create policy "direct_messages select" on public.direct_messages
  for select
  using (public.falou_my_uid() in (from_uid, to_uid));

drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert
  with check (
    public.falou_my_uid() = from_uid
    and public.falou_is_complete(from_uid)
    and public.falou_is_complete(to_uid)
    and not exists (
      select 1 from public.blocked_users b
       where b.blocker_uid = to_uid and b.blocked_uid = from_uid
    )
  );
-- Transmissão oficial (from_uid 0) continua só pela RPC/trigger do
-- UID 1 verificado (025/053): insert direto com from_uid 0 não passa
-- na política acima porque falou_my_uid() nunca é 0.

drop policy if exists "direct_messages update" on public.direct_messages;
create policy "direct_messages update" on public.direct_messages
  for update
  using (public.falou_my_uid() = to_uid)
  with check (public.falou_my_uid() = to_uid);

drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete
  using (public.falou_my_uid() in (from_uid, to_uid));

drop policy if exists "reports select" on public.reports;
create policy "reports select" on public.reports
  for select
  using (
    public.falou_is_verified_staff(50)
    or public.falou_my_uid() = reporter_uid
  );

drop policy if exists "reports insert" on public.reports;
create policy "reports insert" on public.reports
  for insert
  with check (
    public.falou_my_uid() = reporter_uid
    and public.falou_is_complete(reporter_uid)
  );

-- ============ E. Escrita social: sessão própria + completo ============
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
  );
-- Passe de senha/ban/lista negra do chat fecham na 064 (sala).

drop policy if exists "moments_posts insert" on public.moments_posts;
create policy "moments_posts insert" on public.moments_posts
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
  );

drop policy if exists "moment_comments insert" on public.moment_comments;
create policy "moment_comments insert" on public.moment_comments
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
    and exists (
      select 1 from public.moments_posts p
       where p.id = post_id and p.hidden_at is null
         and (p.kind <> 'story' or p.expires_at > now())
    )
  );

drop policy if exists "moment_likes insert" on public.moment_likes;
create policy "moment_likes insert" on public.moment_likes
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
  );

drop policy if exists "moment_likes delete" on public.moment_likes;
create policy "moment_likes delete" on public.moment_likes
  for delete using (public.falou_my_uid() = uid);

drop policy if exists "follows insert" on public.follows;
create policy "follows insert" on public.follows
  for insert
  with check (
    public.falou_my_uid() = follower_uid
    and public.falou_is_complete(follower_uid)
    and public.falou_is_complete(following_uid)
    and follower_uid <> following_uid
    and not exists (
      select 1 from public.blocked_users b
       where b.blocker_uid = following_uid
         and b.blocked_uid = follower_uid
    )
  );

drop policy if exists "follows delete" on public.follows;
create policy "follows delete" on public.follows
  for delete using (public.falou_my_uid() = follower_uid);

drop policy if exists "blocked_users insert" on public.blocked_users;
create policy "blocked_users insert" on public.blocked_users
  for insert
  with check (
    public.falou_my_uid() = blocker_uid
    and blocked_uid <> 1
    and blocker_uid <> blocked_uid
  );

drop policy if exists "daily_tasks insert" on public.daily_tasks;
create policy "daily_tasks insert" on public.daily_tasks
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
  );

drop policy if exists "daily_tasks update" on public.daily_tasks;
create policy "daily_tasks update" on public.daily_tasks
  for update
  using (public.falou_my_uid() = uid)
  with check (public.falou_my_uid() = uid);

drop policy if exists "room_followers insert" on public.room_followers;
create policy "room_followers insert" on public.room_followers
  for insert
  with check (
    public.falou_my_uid() = uid
    and public.falou_is_complete(uid)
  );

drop policy if exists "room_followers delete" on public.room_followers;
create policy "room_followers delete" on public.room_followers
  for delete using (public.falou_my_uid() = uid);

drop policy if exists "profile_visits insert" on public.profile_visits;
create policy "profile_visits insert" on public.profile_visits
  for insert
  with check (
    public.falou_my_uid() = visitor_uid
    and public.falou_is_complete(visitor_uid)
    and public.falou_is_complete(visited_uid)
    and visitor_uid <> visited_uid
  );

drop policy if exists "profile_visits update" on public.profile_visits;
create policy "profile_visits update" on public.profile_visits
  for update
  using (public.falou_my_uid() = visitor_uid)
  with check (public.falou_my_uid() = visitor_uid);

-- ============ F. Sala: dono com sessão; senha só por RPC ============
drop policy if exists "rooms insert" on public.rooms;
create policy "rooms insert" on public.rooms
  for insert
  with check (
    public.falou_my_uid() = owner_uid
    and public.falou_is_complete(owner_uid)
  );

drop policy if exists "rooms update" on public.rooms;
create policy "rooms update" on public.rooms
  for update
  using (public.falou_my_uid() = owner_uid)
  with check (public.falou_my_uid() = owner_uid);

drop policy if exists "rooms delete" on public.rooms;
create policy "rooms delete" on public.rooms
  for delete using (public.falou_my_uid() = owner_uid);

create or replace function public.falou_protect_room()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.owner_uid := OLD.owner_uid;
    NEW.code := OLD.code;
    NEW.created_at := OLD.created_at;
    -- Bandeira de senha só muda pela room_password_set (057).
    NEW.has_password := OLD.has_password;
  end if;
  if NEW.owner_uid = 1 and TG_OP = 'INSERT'
     and not public.falou_is_verified_owner() then
    raise exception 'Sala do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.owner_uid) then
    raise exception 'UID de dono inválido.' using errcode = '42501';
  end if;
  NEW.title := left(coalesce(nullif(trim(NEW.title), ''), 'Sala'), 40);
  NEW.theme := left(coalesce(NEW.theme, 'Bate-papo'), 30);
  if NEW.language is not null
     and NEW.language not in ('Português', 'English', 'Español') then
    NEW.language := 'Português';
  end if;
  if NEW.vibe is not null
     and NEW.vibe not in ('Descontraída', 'Romântica', 'Festa', 'Calma') then
    NEW.vibe := 'Descontraída';
  end if;
  if NEW.cover_url is not null
     and NEW.cover_url not in (
       'preset:aurora','preset:galaxia','preset:neon','preset:dourado',
       'preset:menta','preset:coral','preset:violeta','preset:oceano',
       'preset:por-do-sol','preset:floresta','preset:rosa','preset:noite')
     and not public.falou_safe_image_url(NEW.cover_url) then
    raise exception 'Capa da sala inválida.' using errcode = '42501';
  end if;
  NEW.welcome_message :=
    nullif(left(coalesce(NEW.welcome_message, ''), 200), '');
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room on public.rooms;
create trigger falou_protect_room
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room();

-- Presença: minha linha, ou dono/staff removendo/descendo alguém.
-- Criar presença de terceiro e sentar por regra fecham na 063/064.
create or replace function public.falou_can_write_room_member(
  p_room_id uuid,
  p_uid bigint
)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    (p_uid <> 1 or public.falou_my_uid() = 1)
    and (
      public.falou_my_uid() = p_uid
      or public.falou_my_uid() = (
        select r.owner_uid from public.rooms r where r.id = p_room_id
      )
      or public.falou_is_verified_staff(3)
    );
$$;

revoke all on function public.falou_can_write_room_member(uuid, bigint)
  from public;
grant execute on function public.falou_can_write_room_member(uuid, bigint)
  to anon, authenticated;

-- ============ G. Push: inscrição só do dono completo ============
create or replace function public.save_push_subscription(
  p_uid bigint,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_types jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if public.falou_my_uid() is null
     or public.falou_my_uid() <> p_uid
     or not public.falou_is_complete(p_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  if p_endpoint is null or length(p_endpoint) > 1000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  if coalesce(length(p_p256dh), 0) not between 10 and 200
     or coalesce(length(p_auth), 0) not between 5 and 100 then
    raise exception 'Chaves de push inválidas.' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (uid, endpoint, p256dh, auth, types)
  values (
    p_uid, p_endpoint, p_p256dh, p_auth,
    coalesce(p_types, '{"follow":true,"gift":true,"invite":true,"message":true}'::jsonb)
  )
  on conflict (uid, endpoint) do update
    set p256dh = excluded.p256dh,
        auth = excluded.auth,
        types = excluded.types,
        updated_at = now();
  return true;
end;
$$;

revoke all on function public.save_push_subscription(
  bigint, text, text, text, jsonb) from public, anon;
grant execute on function public.save_push_subscription(
  bigint, text, text, text, jsonb) to authenticated;

create or replace function public.delete_push_subscription(
  p_uid bigint,
  p_endpoint text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_count integer;
begin
  if public.falou_my_uid() is null
     or public.falou_my_uid() <> p_uid then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  delete from public.push_subscriptions
   where uid = p_uid and endpoint = p_endpoint;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.delete_push_subscription(bigint, text)
  from public, anon;
grant execute on function public.delete_push_subscription(bigint, text)
  to authenticated;

commit;
