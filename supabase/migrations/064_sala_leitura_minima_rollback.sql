-- Rollback da 064 (sala: leitura mínima).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este passo: DEPOIS dos rollbacks 066–065 e ANTES do da 063
-- (as políticas restauradas aqui não usam os wrappers da 063,
-- que só podem sair no rollback seguinte).
-- AVISO HONESTO: reabre leitura pública de sala/chat/presença/
-- presentes/convites e escrita direta (volta V03/V17). Só em
-- emergência, com o Gabriel ciente. As RPCs/tabelas da 063 ficam.
begin;

set local check_function_bodies = off;

drop policy if exists "rooms select" on public.rooms;
create policy "rooms select" on public.rooms for select using (true);

drop policy if exists "messages select" on public.messages;
create policy "messages select" on public.messages for select using (true);
grant insert on public.messages to anon, authenticated;
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages
  for insert with check (
    public.falou_my_uid() = uid and public.falou_is_complete(uid));
drop policy if exists "messages delete" on public.messages;
create policy "messages delete old" on public.messages
  for delete using (created_at <= now() - interval '15 minutes');

drop policy if exists "room_members select" on public.room_members;
create policy "room_members select" on public.room_members
  for select using (true);
grant insert, update, delete on public.room_members
  to anon, authenticated;
drop policy if exists "room_members insert" on public.room_members;
create policy "room_members insert" on public.room_members
  for insert with check (
    public.falou_can_write_room_member(room_id, uid));
drop policy if exists "room_members update" on public.room_members;
create policy "room_members update" on public.room_members
  for update
  using (public.falou_can_write_room_member(room_id, uid))
  with check (public.falou_can_write_room_member(room_id, uid));
drop policy if exists "room_members delete" on public.room_members;
create policy "room_members delete" on public.room_members
  for delete using (public.falou_can_write_room_member(room_id, uid));

drop policy if exists "gifts_log select" on public.gifts_log;
create policy "gifts_log select" on public.gifts_log
  for select using (true);

drop policy if exists "seat_invites select" on public.seat_invites;
create policy "seat_invites select" on public.seat_invites
  for select using (true);
grant insert, update, delete on public.seat_invites
  to anon, authenticated;
drop policy if exists "seat_invites insert" on public.seat_invites;
create policy "seat_invites insert" on public.seat_invites
  for insert with check (true);
drop policy if exists "seat_invites delete" on public.seat_invites;
create policy "seat_invites delete" on public.seat_invites
  for delete using (true);

drop policy if exists "seat_requests select" on public.seat_requests;
create policy "seat_requests select" on public.seat_requests
  for select using (true);
grant insert, update, delete on public.seat_requests
  to anon, authenticated;
drop policy if exists "seat_requests insert" on public.seat_requests;
create policy "seat_requests insert" on public.seat_requests
  for insert with check (true);
drop policy if exists "seat_requests delete" on public.seat_requests;
create policy "seat_requests delete" on public.seat_requests
  for delete using (true);

drop policy if exists "room_invites select" on public.room_invites;
create policy "room_invites select" on public.room_invites
  for select using (true);
grant insert, update, delete on public.room_invites
  to anon, authenticated;
drop policy if exists "room_invites insert" on public.room_invites;
create policy "room_invites insert" on public.room_invites
  for insert with check (true);
drop policy if exists "room_invites update" on public.room_invites;
create policy "room_invites update" on public.room_invites
  for update using (true) with check (true);
drop policy if exists "room_invites delete" on public.room_invites;
create policy "room_invites delete" on public.room_invites
  for delete using (true);

drop policy if exists "room_followers select" on public.room_followers;
create policy "room_followers select" on public.room_followers
  for select using (true);

drop policy if exists "room_admins select" on public.room_admins;
drop policy if exists "room_mutes select" on public.room_mutes;
drop policy if exists "room_seat_locks select" on public.room_seat_locks;
drop policy if exists "room_blacklist select" on public.room_blacklist;
drop policy if exists "room_presence_daily select"
  on public.room_presence_daily;

commit;
