-- Fallou — rollback de CONTENÇÃO da ponte 092 (reações-pet)
-- NÃO aplicar junto com a 092. Rodar só com aprovação de Gabriel.
--
-- Honesto sobre o limite: este rollback NÃO apaga tabela, reação,
-- post nem perfil, e NÃO volta a nenhuma forma anterior de RPC
-- (antes da 092 não havia RPC de reação no servidor). Ele só fecha
-- a porta nova: revoga execute das RPCs/helper para o cliente,
-- revoga o select direto, troca a policy de select por false e
-- tira moment_reactions do Realtime. O cliente volta ao estado
-- conhecido de hoje: reação guardada só no aparelho, com aviso
-- visível, e counts pelo espelho local/polling sem confirmação.
-- As reações já gravadas ficam preservadas (contagem congelada,
-- sem perda): reaplicar a 092 (idempotente) reabre RPCs, policy e
-- Realtime sobre o mesmo dado, sem recriar nada.
-- Nada de painel (091), DM oficial (089), salas (086) ou
-- perfil/Momentos (087) é tocado aqui.
-- Idempotente e transacional; sem a 092 aplicada, é no-op seguro
-- nos objetos que não existirem (mas ainda fecha grant/policy de
-- moment_reactions se a tabela existir de outra forma conhecida).

begin;

set local lock_timeout = '15s';
set local statement_timeout = '60s';

do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'public.set_moment_reaction(uuid,text)',
      'public.moment_reaction_counts(uuid[])',
      'public.falou_moment_reaction_actor()'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      execute format(
        'revoke all on function %s from public, anon, authenticated',
        r.sig);
    end if;
  end loop;

  if to_regclass('public.moment_reactions') is not null then
    if exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = 'moment_reactions'
    ) then
      alter publication supabase_realtime
        drop table public.moment_reactions;
    end if;

    -- Select direto fecha (tabela e coluna a coluna).
    for r in
      select a.attname as col
        from pg_attribute a
       where a.attrelid = 'public.moment_reactions'::regclass
         and a.attnum > 0 and not a.attisdropped
    loop
      execute format(
        'revoke select (%I), insert (%I), update (%I), references (%I) '
        || 'on public.moment_reactions from public, anon, authenticated',
        r.col, r.col, r.col, r.col);
    end loop;
    revoke all on public.moment_reactions
      from public, anon, authenticated;

    -- Policy de select vira false; insert/update/delete já nascem
    -- false na 092 e ficam. Policy desconhecida não é tocada aqui
    -- (contenção não apaga semântica alheia em silêncio) — mas sem
    -- grant de select ela não entrega linha a cliente nenhum.
    drop policy if exists "moment_reactions select 092"
      on public.moment_reactions;
    create policy "moment_reactions select 092"
      on public.moment_reactions
      for select to authenticated
      using (false);
  end if;
end;
$$;

commit;
