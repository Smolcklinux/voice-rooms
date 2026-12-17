-- Rollback da 062 (identidade própria sessão).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este passo: DEPOIS dos rollbacks 066–063 e ANTES do da 061.
-- AVISO HONESTO: isto REABRE a exceção transitória (V01/V02):
-- conta não vinculada volta a ser editável/legível por qualquer um
-- com a anon key e o INSERT direto em profiles volta. Só em
-- emergência, com o Gabriel ciente, e reaplicar a 062 assim que o
-- cliente/vínculo estiverem prontos. As RPCs novas (my_ban_status,
-- get_peer_id) ficam inertes; registration_complete (061) fica.
begin;

set local check_function_bodies = off;

create or replace function public.falou_can_act_for(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not public.falou_uid_linked(p_uid)
      or public.falou_my_uid() = p_uid;
$$;

revoke all on function public.falou_can_act_for(bigint)
  from public, anon, authenticated;
grant execute on function public.falou_uid_linked(bigint)
  to anon, authenticated;

grant insert on public.profiles to anon, authenticated;
drop policy if exists "profiles insert" on public.profiles;
create policy "profiles insert" on public.profiles
  for insert with check (true);
grant execute on function public.next_user_uid() to anon, authenticated;

drop policy if exists "profiles select" on public.profiles;
create policy "profiles select" on public.profiles
  for select using (true);
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles
  for update
  using (auth_id is null or auth_id = auth.uid())
  with check (auth_id is null or auth_id = auth.uid());

revoke select on public.profiles from anon, authenticated;
grant select (
  uid, display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, xp, level, is_admin, provider, created_at, gender,
  age, cover_photos, bio, tags, equipped_frame, equipped_bubble,
  display_tag, last_seen_at, auth_id, peer_id, room_code,
  banned_at, banned_until, ban_reason, banned_by, ban_protocol,
  photo_removed_at, photo_removed_by,
  panel_revoked_at, panel_revoked_by, panel_revoked_reason,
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
         between 0 and 120
      then extract(year from age(current_date, p.birth_date))::int
    else null
  end as age_years
from public.profiles p;
revoke all on public.profiles_public from public;
grant select on public.profiles_public to anon, authenticated;

grant execute on function public.claimable_admin_uid() to authenticated;
grant execute on function public.profile_uid_collision(bigint, text)
  to anon, authenticated;
grant execute on function public.is_blocked(bigint, bigint)
  to anon, authenticated;

-- Políticas transitórias de volta (029/030/048).
drop policy if exists "direct_messages select" on public.direct_messages;
create policy "direct_messages select" on public.direct_messages
  for select using (
    public.falou_my_uid() in (from_uid, to_uid)
    or not (public.falou_uid_linked(from_uid)
            and public.falou_uid_linked(to_uid)));
drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert with check (
    from_uid = 0
    or not public.falou_uid_linked(from_uid)
    or public.falou_my_uid() = from_uid);
drop policy if exists "direct_messages update" on public.direct_messages;
create policy "direct_messages update" on public.direct_messages
  for update
  using (not public.falou_uid_linked(to_uid)
         or public.falou_my_uid() = to_uid)
  with check (not public.falou_uid_linked(to_uid)
              or public.falou_my_uid() = to_uid);
drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete using (
    public.falou_my_uid() in (from_uid, to_uid)
    or not (public.falou_uid_linked(from_uid)
            and public.falou_uid_linked(to_uid)));

drop policy if exists "reports select" on public.reports;
create policy "reports select" on public.reports
  for select using (
    public.falou_is_verified_staff(50)
    or public.falou_my_uid() = reporter_uid
    or not public.falou_uid_linked(reporter_uid));
drop policy if exists "reports insert" on public.reports;
create policy "reports insert" on public.reports
  for insert with check (
    not public.falou_uid_linked(reporter_uid)
    or public.falou_my_uid() = reporter_uid);

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('messages', 'insert', 'uid'),
      ('moments_posts', 'insert', 'uid'),
      ('moment_comments', 'insert', 'uid'),
      ('moment_likes', 'insert', 'uid'),
      ('follows', 'insert', 'follower_uid'),
      ('blocked_users', 'insert', 'blocker_uid'),
      ('daily_tasks', 'insert', 'uid'),
      ('room_followers', 'insert', 'uid'),
      ('profile_visits', 'insert', 'visitor_uid')
    ) as v(tbl, cmd, col)
  loop
    execute format('drop policy if exists %I on public.%I',
      spec.tbl || ' ' || spec.cmd, spec.tbl);
    execute format(
      'create policy %I on public.%I for insert with check (
         not public.falou_uid_linked(%I)
         or public.falou_my_uid() = %I)',
      spec.tbl || ' ' || spec.cmd, spec.tbl, spec.col, spec.col);
  end loop;
end;
$$;

drop policy if exists "moment_likes delete" on public.moment_likes;
create policy "moment_likes delete" on public.moment_likes
  for delete using (
    not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);
drop policy if exists "follows delete" on public.follows;
create policy "follows delete" on public.follows
  for delete using (
    not public.falou_uid_linked(follower_uid)
    or public.falou_my_uid() = follower_uid);
drop policy if exists "daily_tasks update" on public.daily_tasks;
create policy "daily_tasks update" on public.daily_tasks
  for update
  using (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid)
  with check (not public.falou_uid_linked(uid)
              or public.falou_my_uid() = uid);
drop policy if exists "room_followers delete" on public.room_followers;
create policy "room_followers delete" on public.room_followers
  for delete using (
    not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);
drop policy if exists "profile_visits update" on public.profile_visits;
create policy "profile_visits update" on public.profile_visits
  for update
  using (not public.falou_uid_linked(visitor_uid)
         or public.falou_my_uid() = visitor_uid)
  with check (not public.falou_uid_linked(visitor_uid)
              or public.falou_my_uid() = visitor_uid);

drop policy if exists "rooms insert" on public.rooms;
create policy "rooms insert" on public.rooms
  for insert with check (
    not public.falou_uid_linked(owner_uid)
    or public.falou_my_uid() = owner_uid);
drop policy if exists "rooms update" on public.rooms;
create policy "rooms update" on public.rooms
  for update
  using (not public.falou_uid_linked(owner_uid)
         or public.falou_my_uid() = owner_uid)
  with check (not public.falou_uid_linked(owner_uid)
              or public.falou_my_uid() = owner_uid);
drop policy if exists "rooms delete" on public.rooms;
create policy "rooms delete" on public.rooms
  for delete using (
    not public.falou_uid_linked(owner_uid)
    or public.falou_my_uid() = owner_uid);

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
    (p_uid <> 1
      or not public.falou_uid_linked(1)
      or public.falou_my_uid() = 1)
    and (
      public.falou_can_act_for(p_uid)
      or public.falou_my_uid() = (
        select r.owner_uid from public.rooms r where r.id = p_room_id
      )
      or public.falou_is_verified_staff(3)
    );
$$;

grant execute on function public.save_push_subscription(
  bigint, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.delete_push_subscription(bigint, text)
  to anon, authenticated;

commit;
