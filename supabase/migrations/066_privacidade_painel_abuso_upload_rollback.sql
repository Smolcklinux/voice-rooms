-- Rollback da 066 (privacidade, painel, abuso, upload).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este é o PRIMEIRO rollback: antes do da 065 (o trigger de
-- rate limit daqui referencia direct_messages.kind da 065).
-- AVISO HONESTO: reabre SELECT social público, uid_promotions
-- público (e-mail de staff volta a vazar), busca do painel para
-- staff 1–50 e verificadores antigos de sala/oficial/painel
-- (V22/V24/V31); rate limit e cota de upload somem (V25/V26).
-- Tabelas de rate limit/assinaturas/push_deliveries são apagadas
-- (push volta a repetir o mesmo fato; foto de cadastro volta ao
-- deadlock B1 sem a reserva nova). O trigger de identidade novo
-- (e-mail/room_code/coins/terms congelados) FICA — é mais seguro
-- que o anterior e não é o estado pré-066, dito aqui. Cliente que
-- usa people_search/upload_sign_reserve quebra: voltar antes.
begin;

set local check_function_bodies = off;

drop trigger if exists falou_rate_dm on public.direct_messages;
drop trigger if exists falou_rate_moment on public.moments_posts;
drop trigger if exists falou_rate_comment on public.moment_comments;
drop trigger if exists falou_rate_follow on public.follows;
drop trigger if exists falou_rate_report on public.reports;
drop trigger if exists falou_rate_visit on public.profile_visits;
drop function if exists public.falou_rate_limit_trigger();
drop function if exists public.falou_rate_limit(bigint, text, integer, interval);
drop table if exists public.rate_limit_events;
drop function if exists public.upload_sign_reserve(text, text);
drop table if exists public.upload_signatures;
drop table if exists public.push_deliveries;
drop function if exists public.people_search(text);
drop function if exists public.profile_social_counts(bigint);
drop function if exists public.my_pending_promotion();
drop function if exists public.adopt_my_promotion();
drop function if exists public.falou_like_escape(text);

drop policy if exists "follows select" on public.follows;
create policy "follows select" on public.follows for select using (true);
drop policy if exists "moment_likes select" on public.moment_likes;
create policy "moment_likes select" on public.moment_likes for select using (true);
drop policy if exists "profile_visits select" on public.profile_visits;
create policy "profile_visits select" on public.profile_visits for select using (true);
drop policy if exists "daily_tasks select" on public.daily_tasks;
create policy "daily_tasks select" on public.daily_tasks for select using (true);

grant select, insert, update, delete on public.uid_promotions
  to anon, authenticated;
drop policy if exists "uid_promotions select" on public.uid_promotions;
create policy "uid_promotions select" on public.uid_promotions
  for select using (true);
drop policy if exists "uid_promotions update" on public.uid_promotions;
create policy "uid_promotions update" on public.uid_promotions
  for update using (true) with check (true);

create or replace function public.admin_search_users(p_query text default '')
returns table (
  uid bigint, provider text, display_name text, avatar_color text,
  avatar_url text, xp bigint, gender text, language text,
  interests text[], vibe text, created_at timestamptz,
  cover_photos text[], bio text, tags text[], is_admin boolean,
  equipped_frame text, equipped_bubble text, display_tag text,
  last_seen_at timestamptz, banned_at timestamptz,
  banned_until timestamptz, photo_removed_at timestamptz,
  panel_revoked_at timestamptz, panel_revoked_by bigint,
  panel_revoked_reason text, pet_id text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(50);
  q text := lower(trim(coalesce(p_query, '')));
  q_plain text;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre na sua conta de staff para buscar usuários.'
      using errcode = '42501';
  end if;
  q_plain := translate(q,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
  return query
    select p.uid, p.provider, p.display_name, p.avatar_color,
           p.avatar_url, p.xp::bigint, p.gender, p.language, p.interests,
           p.vibe, p.created_at, p.cover_photos, p.bio, p.tags,
           p.is_admin, p.equipped_frame, p.equipped_bubble,
           p.display_tag, p.last_seen_at, p.banned_at, p.banned_until,
           p.photo_removed_at, p.panel_revoked_at, p.panel_revoked_by,
           p.panel_revoked_reason, p.pet_id
      from public.profiles p
     where p.uid <> 0
       and (q = ''
         or p.uid::text like '%' || q || '%'
         or translate(lower(coalesce(p.display_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüçñ',
              'aaaaaeeeeiiiiooooouuuucn') like '%' || q_plain || '%'
         or lower(coalesce(p.email, '')) like '%' || q || '%')
     order by (q <> '' and p.uid::text = q) desc,
              (q <> '' and lower(coalesce(p.email, '')) = q) desc,
              p.created_at desc
     limit 50;
end;
$$;
revoke all on function public.admin_search_users(text) from public;
revoke all on function public.admin_search_users(text) from anon;
grant execute on function public.admin_search_users(text) to authenticated;

create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
begin
  if public.falou_my_uid() is null or public.falou_my_uid() > 3 then
    raise exception 'Só o painel (UID 1-3) pode gerar novo ID de sala.' using errcode = '42501';
  end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.rooms where code = v_code);
  end loop;
  update public.rooms set code = v_code where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
  return v_code;
end;
$$;

create or replace function public.admin_delete_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.falou_my_uid() is null or public.falou_my_uid() > 3 then
    raise exception 'Só o painel (UID 1-3) pode deletar sala.' using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono não pode ser deletada.' using errcode = '42501';
  end if;
  delete from public.rooms where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
end;
$$;

revoke all on function public.admin_new_room_code(bigint) from public, anon;
revoke all on function public.admin_delete_room(bigint) from public, anon;
grant execute on function public.admin_new_room_code(bigint) to authenticated;
grant execute on function public.admin_delete_room(bigint) to authenticated;
create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_count integer;
begin
  if public.falou_my_uid() is null or public.falou_my_uid() > 3 then
    raise exception 'Só UID 1, 2 e 3 podem limpar o canal oficial.' using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official() to authenticated;
create or replace function public.set_admin_panel_revoked(
  p_target_uid bigint,
  p_revoked boolean,
  p_reason text default null
)
returns table (
  target_uid bigint,
  revoked boolean,
  revoked_at timestamptz,
  revoked_by bigint,
  reason text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_email text;
  actor_uid bigint;
  target public.profiles%rowtype;
begin
  actor_email := public.falou_confirmed_auth_email();
  if actor_email is null or actor_email = '' then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para tirar/devolver painel.'
      using errcode = '42501';
  end if;

  select p.uid into actor_uid
    from public.profiles p
   where lower(coalesce(p.email, '')) = actor_email
     and p.uid between 1 and 3
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and (p.uid = 1 or p.panel_revoked_at is null)
   order by p.uid
   limit 1;
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão Google do mesmo e-mail do perfil e painel ativo pode tirar/devolver painel.'
      using errcode = '42501';
  end if;

  -- O painel do UID 1 nunca pode ser retirado. Sem exceção.
  if p_target_uid = 1 then
    raise exception 'O painel do UID 1 nunca pode ser retirado.'
      using errcode = '42501';
  end if;
  if p_target_uid is null or p_target_uid < 2 or p_target_uid > 50 then
    raise exception 'Só dá para tirar/devolver painel de ADM (UID 2–50).';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode tirar o seu próprio painel.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'Só o UID 1 mexe no painel do UID 2 e do UID 3.';
  end if;

  select * into target from public.profiles where uid = p_target_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;

  if p_revoked then
    update public.profiles
       set panel_revoked_at = now(),
           panel_revoked_by = actor_uid,
           panel_revoked_reason = nullif(left(trim(coalesce(p_reason, '')), 500), '')
     where uid = p_target_uid
     returning * into target;
  else
    update public.profiles
       set panel_revoked_at = null,
           panel_revoked_by = null,
           panel_revoked_reason = null
     where uid = p_target_uid
     returning * into target;
  end if;

  return query select
    target.uid,
    target.panel_revoked_at is not null,
    target.panel_revoked_at,
    target.panel_revoked_by,
    target.panel_revoked_reason;
end;
$$;

-- 2. Escrita SÓ pela função set_admin_panel_revoked (SECURITY DEFINER):
--   where proname='set_admin_panel_revoked'; -> 1 linha, prosecdef=true
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from public;
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from anon;
grant execute on function public.set_admin_panel_revoked(bigint, boolean, text) to authenticated;

-- ============ D. Oficial vestida fora do UID 1 não é mais apagada ============

commit;
