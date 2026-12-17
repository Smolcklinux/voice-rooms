-- Fallou Chat Voice — migração 064 (sala: leitura mínima)
-- — RESTRITIVA. Rode DEPOIS da 063 E DEPOIS de o cliente publicar
-- usando room_list_public/room_get_by_code/room_join/room_chat_send
-- e as RPCs de cadeira/convite. NÃO aplicar junto com o rollback.
-- Idempotente e transacional.
--
-- Fecha V03/V17: sala privada/com senha deixa de ser pública de
-- leitura. Listagem não enumera privada; chat/presença/presentes só
-- para quem pode ler a sala (dono, membro, convidado, passe válido,
-- pública sem senha para cadastro completo); escrita direta de
-- presença/chat/convite fecha — só pelas RPCs da 063, que conferem
-- passe, ban, bloqueio, lista negra, mute, tranca e só-convidados.
-- DELETE de chat velho por qualquer um acaba: autor/dono/admin/
-- staff, e a limpeza de 15 min é do servidor (063).
--
-- CONTRATO DO CLIENTE: nada de select direto em messages/
-- room_members/gifts_log/seat_*/room_invites fora da sala; contagem
-- do lobby vem de room_list_public; totais de presente de
-- room_gift_totals_public. Realtime continua para quem pode ler
-- (RLS vale para postgres_changes): testar com duas contas, uma
-- dentro e uma fora, antes de considerar pronto.
-- Rollback: 064_..._rollback.sql reabre leitura/escrita pública
-- (volta V03/V17; só em emergência).

begin;

set local check_function_bodies = off;

-- B4: política RLS usa SOMENTE os wrappers falou_my_room_* da 063
-- (sem parâmetro de UID, respondem sobre a própria sessão). Os
-- ajudantes com p_uid arbitrário NÃO ganham EXECUTE aqui — com
-- grant, virariam oráculo para anon ("X tem passe/convite/admin?").
revoke all on function public.falou_room_is_admin(uuid, bigint)
  from public, anon, authenticated;
revoke all on function public.falou_room_invited(bigint, text)
  from public, anon, authenticated;
revoke all on function public.falou_room_pass_valid(bigint, text)
  from public, anon, authenticated;
revoke all on function public.falou_room_can_read(bigint, uuid)
  from public, anon, authenticated;

-- Salas: pública lista; privada só dono/membro/convidado/passe/staff.
drop policy if exists "rooms select" on public.rooms;
create policy "rooms select" on public.rooms
  for select
  using (
    is_public
    or owner_uid = public.falou_my_uid()
    or public.falou_my_uid() = 1
    or public.falou_is_verified_staff(3)
    or public.falou_my_room_invited(code)
    or public.falou_my_room_pass_valid(code)
    or exists (select 1 from public.room_members m
                where m.room_id = rooms.id
                  and m.uid = public.falou_my_uid()
                  and m.last_seen_at
                      > now() - interval '5 minutes')
  );

-- Chat: lê quem pode ler a sala; escreve só room_chat_send.
drop policy if exists "messages select" on public.messages;
create policy "messages select" on public.messages
  for select
  using (public.falou_my_room_can_read(room_id));

revoke insert on public.messages from anon, authenticated;
drop policy if exists "messages insert" on public.messages;
create policy "messages insert" on public.messages
  for insert with check (false);

drop policy if exists "messages delete old" on public.messages;
drop policy if exists "messages delete" on public.messages;
create policy "messages delete" on public.messages
  for delete
  using (
    public.falou_my_uid() = uid
    or public.falou_my_room_is_admin(room_id)
    or public.falou_is_verified_staff(3)
  );

-- Presença/cadeiras: lê quem pode ler a sala; escreve só RPC.
drop policy if exists "room_members select" on public.room_members;
create policy "room_members select" on public.room_members
  for select
  using (public.falou_my_room_can_read(room_id));

revoke insert, update, delete on public.room_members
  from anon, authenticated;
drop policy if exists "room_members insert" on public.room_members;
create policy "room_members insert" on public.room_members
  for insert with check (false);
drop policy if exists "room_members update" on public.room_members;
create policy "room_members update" on public.room_members
  for update using (false) with check (false);
drop policy if exists "room_members delete" on public.room_members;
create policy "room_members delete" on public.room_members
  for delete using (false);

-- Presentes: lê quem pode ler a sala ou participou; insert já era
-- só gift_send_server (054), agora também sem privilégio direto.
drop policy if exists "gifts_log select" on public.gifts_log;
create policy "gifts_log select" on public.gifts_log
  for select
  using (
    public.falou_my_uid() in (from_uid, to_uid)
    or public.falou_my_room_can_read(room_id)
  );
revoke insert, update, delete on public.gifts_log
  from anon, authenticated;

-- Convites/pedidos: só participantes; escrita só RPC (V17).
drop policy if exists "seat_invites select" on public.seat_invites;
create policy "seat_invites select" on public.seat_invites
  for select
  using (
    public.falou_my_uid() in (uid, invited_by_uid)
    or public.falou_my_room_is_admin(room_id)
  );
revoke insert, update, delete on public.seat_invites
  from anon, authenticated;
drop policy if exists "seat_invites insert" on public.seat_invites;
create policy "seat_invites insert" on public.seat_invites
  for insert with check (false);
drop policy if exists "seat_invites delete" on public.seat_invites;
create policy "seat_invites delete" on public.seat_invites
  for delete using (false);

drop policy if exists "seat_requests select" on public.seat_requests;
create policy "seat_requests select" on public.seat_requests
  for select
  using (
    public.falou_my_uid() = uid
    or public.falou_my_room_is_admin(room_id)
  );
revoke insert, update, delete on public.seat_requests
  from anon, authenticated;
drop policy if exists "seat_requests insert" on public.seat_requests;
create policy "seat_requests insert" on public.seat_requests
  for insert with check (false);
drop policy if exists "seat_requests delete" on public.seat_requests;
create policy "seat_requests delete" on public.seat_requests
  for delete using (false);

drop policy if exists "room_invites select" on public.room_invites;
create policy "room_invites select" on public.room_invites
  for select
  using (public.falou_my_uid() in (from_uid, to_uid));
revoke insert, update, delete on public.room_invites
  from anon, authenticated;
drop policy if exists "room_invites insert" on public.room_invites;
create policy "room_invites insert" on public.room_invites
  for insert with check (false);
drop policy if exists "room_invites update" on public.room_invites;
create policy "room_invites update" on public.room_invites
  for update using (false) with check (false);
drop policy if exists "room_invites delete" on public.room_invites;
create policy "room_invites delete" on public.room_invites
  for delete using (false);

-- Seguidores da sala: eu e o dono veem; seguir continua direto.
drop policy if exists "room_followers select" on public.room_followers;
create policy "room_followers select" on public.room_followers
  for select
  using (
    public.falou_my_uid() = uid
    or exists (select 1 from public.rooms r
                where r.id = room_id
                  and r.owner_uid = public.falou_my_uid())
  );

-- Moderação persistida: leitura de quem está na sala (admin/mute/
-- tranca são a cara da sala); lista negra só admin/dono e o próprio.
drop policy if exists "room_admins select" on public.room_admins;
create policy "room_admins select" on public.room_admins
  for select
  using (public.falou_my_room_can_read(room_id));
revoke insert, update, delete on public.room_admins
  from anon, authenticated;

drop policy if exists "room_mutes select" on public.room_mutes;
create policy "room_mutes select" on public.room_mutes
  for select
  using (public.falou_my_room_can_read(room_id));
revoke insert, update, delete on public.room_mutes
  from anon, authenticated;

drop policy if exists "room_seat_locks select" on public.room_seat_locks;
create policy "room_seat_locks select" on public.room_seat_locks
  for select
  using (public.falou_my_room_can_read(room_id));
revoke insert, update, delete on public.room_seat_locks
  from anon, authenticated;

drop policy if exists "room_blacklist select" on public.room_blacklist;
create policy "room_blacklist select" on public.room_blacklist
  for select
  using (
    public.falou_my_uid() = uid
    or public.falou_my_room_is_admin(room_id)
  );
revoke insert, update, delete on public.room_blacklist
  from anon, authenticated;

drop policy if exists "room_presence_daily select"
  on public.room_presence_daily;
create policy "room_presence_daily select"
  on public.room_presence_daily
  for select using (public.falou_my_uid() = uid);
revoke insert, update, delete on public.room_presence_daily
  from anon, authenticated;

commit;
