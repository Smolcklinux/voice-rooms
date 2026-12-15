-- Rollback da migração 048 (dados pessoais).
-- NÃO aplicar junto com a 048. Restaura privilégios e políticas como estavam
-- depois das migrações 019/029/030 (leitura pública de email/birth_date,
-- SELECT aberto em push_subscriptions/reports/user_remarks/blocked_users e
-- escrita aberta em room_members). Não apaga dados. As RPCs e a view
-- profiles_public criadas na 048 ficam (inertes para o cliente antigo;
-- o cliente novo continua funcionando com elas).
-- Use só se a 048 quebrar algo em produção — ela reabre os dados pessoais.

-- profiles: volta o SELECT de tabela inteira para anon/authenticated.
grant select on public.profiles to anon, authenticated;

-- push_subscriptions / user_remarks: privilégios diretos de volta
-- (as políticas por operação da 019/030 continuam existindo).
grant select, insert, update, delete
  on public.push_subscriptions to anon, authenticated;
grant select, insert, update, delete
  on public.user_remarks to anon, authenticated;

-- blocked_users: SELECT/DELETE diretos de volta.
grant select, delete on public.blocked_users to anon, authenticated;

-- reports: SELECT aberto e UPDATE direto como na 019.
drop policy if exists "reports select" on public.reports;
create policy "reports select" on public.reports for select using (true);
drop policy if exists "reports update" on public.reports;
create policy "reports update" on public.reports
  for update using (true) with check (true);
grant update, delete on public.reports to anon, authenticated;

-- room_members: escrita aberta como na 019 (SELECT já era público).
drop policy if exists "room_members insert" on public.room_members;
create policy "room_members insert" on public.room_members
  for insert with check (true);
drop policy if exists "room_members update" on public.room_members;
create policy "room_members update" on public.room_members
  for update using (true) with check (true);
drop policy if exists "room_members delete" on public.room_members;
create policy "room_members delete" on public.room_members
  for delete using (true);
