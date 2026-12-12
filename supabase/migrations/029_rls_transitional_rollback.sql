-- Rollback da 029: volta profiles/direct_messages às políticas da 019.
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles
  for update using (true) with check (true);

drop policy if exists "direct_messages select" on public.direct_messages;
create policy "direct_messages select" on public.direct_messages
  for select using (true);
drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert with check (true);
drop policy if exists "direct_messages update" on public.direct_messages;
create policy "direct_messages update" on public.direct_messages
  for update using (true) with check (true);
drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete using (true);

drop function if exists public.falou_my_uid();
drop function if exists public.falou_uid_linked(bigint);
