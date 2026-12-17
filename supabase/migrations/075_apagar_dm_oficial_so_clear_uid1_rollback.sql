-- Rollback da 075: volta ao estado 062/066 (delete direto de
-- participante e /clear UID 1-3). ATENÇÃO: reabre apagar o Oficial
-- recebido direto na tabela — só usar se a 075 quebrar algo real.

begin;
set local check_function_bodies = off;

drop function if exists public.delete_dm_conversation(bigint);
drop function if exists public.delete_my_dm_conversations();

create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  v_count integer;
begin
  if actor is null then
    raise exception 'Só UID 1, 2 e 3 podem limpar o canal oficial.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official()
  to authenticated;

drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete
  using (public.falou_my_uid() in (from_uid, to_uid));

commit;
