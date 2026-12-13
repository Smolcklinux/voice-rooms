-- /clear no canal oficial: apaga o histórico oficial de todos (UID 1-3).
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
