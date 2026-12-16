-- Fallou Chat Voice — migração 056 (baú só para pessoa nova)
-- Rode DEPOIS da 055, no SQL Editor do Supabase. NÃO aplicar junto
-- com o rollback. Idempotente e transacional.
--
-- Regra do Gabriel (2026-12-16): o baú de boas-vindas é SÓ para
-- pessoa nova e aparece SOMENTE na primeira entrada. O cliente já
-- garante isso (pendente só nasce no cadastro; fechar resolve).
-- Esta migração é a trava do servidor:
-- 1. welcome_dismissals: dispensa registrada (fechou sem resgatar ou
--    conta antiga com pendente velho) — nunca credita nada. Tabela
--    separada de welcome_claims de propósito: wallet_credit_server
--    (054) credita quem tem linha em welcome_claims, então dispensa
--    NÃO pode morar lá.
-- 2. claim_welcome_chest: conta com dispensa ou criada há mais de
--    7 dias NÃO resgata e NÃO dá erro — devolve claimed=false,
--    crystals=0 e registra a dispensa. Pessoa nova resgata como
--    antes: uma vez por conta, 1.000 + moldura do pet vestida.
-- 3. welcome_chest_dismiss: registra a dispensa da própria conta,
--    sem creditar; quem já resgatou continua resgatado.
--
-- Ninguém perde conta, saldo ou moldura já resgatada.
-- ROLLBACK: 056_bau_so_pessoa_nova_rollback.sql (não aplicar junto).

begin;

set local check_function_bodies = off;

create table if not exists public.welcome_dismissals (
  uid bigint primary key,
  dismissed_at timestamptz not null default now()
);
alter table public.welcome_dismissals enable row level security;
-- Sem políticas: só as RPCs security definer abaixo acessam.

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
  my_created timestamptz;
  inserted integer;
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar o baú.'
      using errcode = '42501';
  end if;
  -- Já resgatou: devolve a marca, sem creditar de novo.
  select w.frame_id into my_frame from public.welcome_claims w where w.uid = me;
  if found then
    return query select false, 0, my_frame;
    return;
  end if;
  -- Dispensado (fechou sem resgatar / conta antiga): sem erro, sem crédito.
  if exists (select 1 from public.welcome_dismissals d where d.uid = me) then
    return query select false, 0, null::text;
    return;
  end if;
  select p.pet_id, p.created_at into my_pet, my_created
    from public.profiles p where p.uid = me;
  -- Conta antiga (criada há mais de 7 dias) não é pessoa nova:
  -- registra a dispensa e devolve sem erro e sem creditar.
  if my_created is null or my_created < now() - interval '7 days' then
    insert into public.welcome_dismissals (uid) values (me)
    on conflict (uid) do nothing;
    return query select false, 0, null::text;
    return;
  end if;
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

-- Dispensa do baú pela própria conta: nunca credita, nunca apaga
-- resgate já feito.
create or replace function public.welcome_chest_dismiss()
returns table (dismissed boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  if exists (select 1 from public.welcome_claims w where w.uid = me) then
    return query select false;
    return;
  end if;
  insert into public.welcome_dismissals (uid) values (me)
  on conflict (uid) do nothing;
  return query select true;
end;
$$;
revoke all on function public.welcome_chest_dismiss() from public;
revoke all on function public.welcome_chest_dismiss() from anon;
grant execute on function public.welcome_chest_dismiss() to authenticated;

commit;
