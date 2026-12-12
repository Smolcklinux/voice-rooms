-- Fallou Chat Voice — migração 030: RLS progressivo estendido (Fase 2, Fatia B1.5)
-- Mesma regra da 029, agora nas outras tabelas de escrita do usuário:
-- quem já vinculou a conta (auth_id) só pode escrever como si mesmo;
-- quem ainda não vinculou continua como hoje (legado), sem quebrar ninguém.
-- room_members fica de fora de propósito: o dono da sala precisa mexer na
-- linha de outra pessoa (aprovar cadeira, descer do palco, expulsar).

-- helper inline repetido: (not falou_uid_linked(X) or falou_my_uid() = X)

drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "gifts_log insert" on public.gifts_log;
create policy "gifts_log insert" on public.gifts_log
  for insert
  with check (not public.falou_uid_linked(from_uid) or public.falou_my_uid() = from_uid);

drop policy if exists "moments_posts insert" on public.moments_posts;
create policy "moments_posts insert" on public.moments_posts
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "moment_comments insert" on public.moment_comments;
create policy "moment_comments insert" on public.moment_comments
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "moment_likes insert" on public.moment_likes;
create policy "moment_likes insert" on public.moment_likes
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "moment_likes delete" on public.moment_likes;
create policy "moment_likes delete" on public.moment_likes
  for delete
  using (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "follows insert" on public.follows;
create policy "follows insert" on public.follows
  for insert
  with check (not public.falou_uid_linked(follower_uid) or public.falou_my_uid() = follower_uid);

drop policy if exists "follows delete" on public.follows;
create policy "follows delete" on public.follows
  for delete
  using (not public.falou_uid_linked(follower_uid) or public.falou_my_uid() = follower_uid);

drop policy if exists "blocked_users insert" on public.blocked_users;
create policy "blocked_users insert" on public.blocked_users
  for insert
  with check (not public.falou_uid_linked(blocker_uid) or public.falou_my_uid() = blocker_uid);

drop policy if exists "blocked_users delete" on public.blocked_users;
create policy "blocked_users delete" on public.blocked_users
  for delete
  using (not public.falou_uid_linked(blocker_uid) or public.falou_my_uid() = blocker_uid);

drop policy if exists "reports insert" on public.reports;
create policy "reports insert" on public.reports
  for insert
  with check (not public.falou_uid_linked(reporter_uid) or public.falou_my_uid() = reporter_uid);

drop policy if exists "daily_tasks insert" on public.daily_tasks;
create policy "daily_tasks insert" on public.daily_tasks
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "daily_tasks update" on public.daily_tasks;
create policy "daily_tasks update" on public.daily_tasks
  for update
  using (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid)
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "rooms insert" on public.rooms;
create policy "rooms insert" on public.rooms
  for insert
  with check (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "rooms update" on public.rooms;
create policy "rooms update" on public.rooms
  for update
  using (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid)
  with check (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "rooms delete" on public.rooms;
create policy "rooms delete" on public.rooms
  for delete
  using (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "room_followers insert" on public.room_followers;
create policy "room_followers insert" on public.room_followers
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "room_followers delete" on public.room_followers;
create policy "room_followers delete" on public.room_followers
  for delete
  using (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "accessories_owned insert" on public.accessories_owned;
create policy "accessories_owned insert" on public.accessories_owned
  for insert
  with check (not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);

drop policy if exists "user_remarks insert" on public.user_remarks;
create policy "user_remarks insert" on public.user_remarks
  for insert
  with check (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "user_remarks update" on public.user_remarks;
create policy "user_remarks update" on public.user_remarks
  for update
  using (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid)
  with check (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "user_remarks delete" on public.user_remarks;
create policy "user_remarks delete" on public.user_remarks
  for delete
  using (not public.falou_uid_linked(owner_uid) or public.falou_my_uid() = owner_uid);

drop policy if exists "profile_visits insert" on public.profile_visits;
create policy "profile_visits insert" on public.profile_visits
  for insert
  with check (not public.falou_uid_linked(visitor_uid) or public.falou_my_uid() = visitor_uid);

drop policy if exists "profile_visits update" on public.profile_visits;
create policy "profile_visits update" on public.profile_visits
  for update
  using (not public.falou_uid_linked(visitor_uid) or public.falou_my_uid() = visitor_uid)
  with check (not public.falou_uid_linked(visitor_uid) or public.falou_my_uid() = visitor_uid);
