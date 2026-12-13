-- ID da sala só muda pelo painel (UID 1-3 com sessão verificada).
-- Cada usuário tem no máximo uma sala (unique owner_uid já existe).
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
