-- Rollback 074: remove banimento de sala e legacy; IDs já resetados
-- para números CONTINUAM numéricos (voltar ao código antigo quebraria
-- links já compartilhados). admin_new_room_code volta à versão 066.
begin;
set local check_function_bodies = off;
drop trigger if exists falou_protect_room_moderation on public.rooms;
drop function if exists public.falou_protect_room_moderation();
drop trigger if exists room_members_block_banned on public.room_members;
drop function if exists public.falou_block_banned_room_member();
drop function if exists public.admin_ban_room(bigint, integer, text);
drop function if exists public.admin_unban_room(bigint);
drop function if exists public.falou_next_room_numeric_id();
alter table public.rooms
  drop column if exists banned_until,
  drop column if exists ban_reason,
  drop column if exists banned_by;
-- legacy_code fica: é a compatibilidade do código antigo. Por isso
-- room_get_by_code/room_join redefinidas na 074 (resolvendo
-- legacy_code) também FICAM: derrubá-las quebraria o link antigo
-- que este rollback promete manter.
create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode gerar novo ID de sala.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid for update;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_chars,
        1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.rooms where code = v_code);
  end loop;
  update public.rooms set code = v_code where owner_uid = p_owner_uid;
  -- Estado chaveado por código acompanha a troca.
  update public.room_passwords set room_code = v_code
   where room_code = old_code;
  update public.room_password_grants set room_code = v_code
   where room_code = old_code;
  update public.room_password_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_password_room_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_invites set room_code = v_code
   where room_code = old_code;
  update public.profiles set room_code = v_code
   where uid = p_owner_uid;
  return v_code;
end;
$$;

revoke all on function public.admin_new_room_code(bigint)
  from public, anon;
grant execute on function public.admin_new_room_code(bigint)
  to authenticated;

create or replace function public.admin_delete_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode deletar sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono não pode ser deletada.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  delete from public.room_password_grants where room_code = old_code;
  delete from public.room_password_attempts where room_code = old_code;
  delete from public.room_password_room_attempts
   where room_code = old_code;
  delete from public.room_passwords where room_code = old_code;
  delete from public.room_invites where room_code = old_code;
  delete from public.rooms where owner_uid = p_owner_uid;
  update public.profiles set room_code = null where uid = p_owner_uid;
end;
$$;

revoke all on function public.admin_delete_room(bigint)
  from public, anon;
grant execute on function public.admin_delete_room(bigint)
  to authenticated;

commit;
