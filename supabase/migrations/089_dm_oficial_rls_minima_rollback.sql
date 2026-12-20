-- Fallou Chat Voice — contenção da 089 (NÃO é volta ao estado anterior)
-- Este arquivo NÃO restaura as políticas transitórias da 029, o
-- trigger da 034 (oficial para UID 1-3) nem o admin_clear_official
-- da 035: isso reabriria a brecha de ler/apagar/forjar DM oficial.
--
-- Contenção de emergência, se a 089 quebrar escrita legítima em
-- produção: congela escrita direta de DM (insert/update) mantendo
-- leitura só de participante, delete direto fechado e /clear só do
-- UID 1 verificado. Histórico continua legível por quem participa;
-- ninguém ganha acesso novo. Para descongelar, corrigir a causa e
-- rodar de novo a 089_dm_oficial_rls_minima.sql (idempotente nas
-- variantes conhecidas, incluindo o estado pós-089).
--
-- Rodar só com aprovação de Gabriel e fingerprint fresco. Transacional.

begin;
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('public.direct_messages') is null then
    raise exception 'Contenção 089 aborta: direct_messages ausente.';
  end if;
  if to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_verified_actor_uid(bigint)') is null then
    raise exception 'Contenção 089 aborta: helpers pós-087 ausentes.';
  end if;
end;
$$;

revoke all on table public.direct_messages from public, anon, authenticated;
do $$
declare r record;
begin
  for r in
    select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'direct_messages'
  loop
    execute format(
      'revoke all (%I) on table public.direct_messages from public, anon, authenticated',
      r.column_name);
  end loop;
end;
$$;
-- Só leitura de participante durante a contenção, nas mesmas
-- colunas mínimas da 089 final (kind/megaphone_key fora).
grant select (id, from_uid, to_uid, text, audio_url,
              audio_duration, created_at, read_at)
  on table public.direct_messages to authenticated;

drop policy if exists "public all direct_messages" on public.direct_messages;
drop policy if exists "direct_messages select" on public.direct_messages;
drop policy if exists "direct_messages insert" on public.direct_messages;
drop policy if exists "direct_messages update" on public.direct_messages;
drop policy if exists "direct_messages delete" on public.direct_messages;

create policy "direct_messages select" on public.direct_messages
  for select
  to authenticated
  using (
    (select public.falou_my_uid()) in (from_uid, to_uid)
    or (from_uid = 0
        and (select public.falou_verified_actor_uid(1)) = 1)
  );
create policy "direct_messages insert" on public.direct_messages
  for insert
  to authenticated
  with check (false);
create policy "direct_messages update" on public.direct_messages
  for update
  to authenticated
  using (false)
  with check (false);
create policy "direct_messages delete" on public.direct_messages
  for delete
  to authenticated
  using (false);

-- /clear continua só do UID 1 verificado mesmo na contenção.
create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_count integer;
begin
  -- 089 contenção
  if public.falou_verified_actor_uid(1) is distinct from 1 then
    raise exception 'Só o UID 1 pode usar o /clear no canal oficial.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official() to authenticated;

commit;
