-- Rollback da 056: volta claim_welcome_chest da 053 e apaga as
-- dispensas. ATENÇÃO: apagar welcome_dismissals faz conta antiga
-- poder resgatar de novo pela RPC antiga. Resgates e saldos ficam.

begin;

set local check_function_bodies = off;

drop function if exists public.welcome_chest_dismiss();

create or replace function public.claim_welcome_chest()
returns table (claimed boolean, crystals integer, frame_id text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  my_pet text;
  my_frame text;
  inserted integer;
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar o baú.'
      using errcode = '42501';
  end if;
  select p.pet_id into my_pet from public.profiles p where p.uid = me;
  if my_pet is not null
     and my_pet in ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    my_frame := 'frame-constelacao-' || my_pet;
  end if;
  insert into public.welcome_claims (uid, pet_id, frame_id)
  values (me, my_pet, my_frame)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    if my_frame is not null then
      update public.profiles set equipped_frame = my_frame where uid = me;
    end if;
    return query select true, 1000, my_frame;
  else
    select w.frame_id into my_frame from public.welcome_claims w where w.uid = me;
    return query select false, 0, my_frame;
  end if;
end;
$$;
revoke all on function public.claim_welcome_chest() from public;
revoke all on function public.claim_welcome_chest() from anon;
grant execute on function public.claim_welcome_chest() to authenticated;

drop table if exists public.welcome_dismissals;

commit;
