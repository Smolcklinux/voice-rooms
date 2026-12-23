-- Fallou — rollback da ponte 103 (cadeira do usuário comum).
-- NÃO aplicar junto com a 103. Restaura EXATAMENTE o estado da 093:
-- policies chamando falou_pin_actor() direto e wrapper removido.
-- ATENÇÃO: isso REINTRODUZ o bug (comum não sobe na cadeira, chat
-- direto morre). Só usar se o wrapper causar problema maior que o
-- bug, como contenção até reaplicar a 103 corrigida. Não toca PIN,
-- passe, presença, cadeira gravada nem nenhuma outra policy.

begin;
set local statement_timeout = '60s';

drop policy if exists "room_members select 093" on public.room_members;
create policy "room_members select 093" on public.room_members
  for select using (
    uid = public.falou_pin_actor()
    or exists (select 1 from public.rooms r
                where r.id = room_id and r.is_public)
    or public.falou_pin_can_access_room(room_id));

drop policy if exists "messages insert 093" on public.messages;
create policy "messages insert 093" on public.messages
  for insert with check (
    exists (select 1 from public.rooms r
             where r.id = room_id and r.is_public
               and not r.has_password)
    or (uid = public.falou_pin_actor()
        and public.falou_pin_can_access_room(room_id)));

drop function if exists public.falou_pin_actor_self();

commit;
