-- Rollback de CONTENÇÃO da 090 (Dominó em duplas pós-091/092).
-- Revoga as RPCs do cliente e fecha as tabelas: o cliente volta à
-- degradação honesta (sem mesa), PRESERVANDO mesas, histórico de
-- ações e o ouro registrado pendente em domino_gold_credits
-- (pagar/anular é da carteira 094, decisão separada — nunca aqui).
-- Não toca painel (091), reações (092), perfil, sala nem DM.
-- Rodar só com backup cifrado, restore testado e aprovação de
-- Gabriel. Reativar depois = reaplicar os grants da seção G da 090
-- (as tabelas continuam lá; a 090 inteira aborta se domino_* já
-- existir, de propósito).
-- Apagar de vez (drop das tabelas/funções domino_*) NÃO é este
-- arquivo: é operação destrutiva separada, com backup e aprovação
-- próprios, e perde mesas/histórico/auditoria em andamento.

begin;
set local lock_timeout = '15s';
set local statement_timeout = '60s';

-- Cliente perde as RPCs na hora (authenticated e anon/public).
revoke all on function public.domino_state(text)
  from public, anon, authenticated;
revoke all on function public.domino_create(text, int, text)
  from public, anon, authenticated;
revoke all on function public.domino_act(text, text, jsonb, text, bigint)
  from public, anon, authenticated;
revoke all on function public.domino_festa_list()
  from public, anon, authenticated;

-- Tabelas continuam fechadas (RLS sem política, sem grant direto).
revoke all on table public.domino_matches from public, anon, authenticated;
revoke all on table public.domino_actions from public, anon, authenticated;
revoke all on table public.domino_gold_credits from public, anon, authenticated;
alter table public.domino_matches enable row level security;
alter table public.domino_actions enable row level security;
alter table public.domino_gold_credits enable row level security;

-- Pós-condição da contenção: ninguém do cliente executa nem lê.
do $$
declare v_bad text;
begin
  select string_agg(sig, ', ' order by sig) into v_bad
    from unnest(array[
      'public.domino_state(text)',
      'public.domino_create(text,integer,text)',
      'public.domino_act(text,text,jsonb,text,bigint)',
      'public.domino_festa_list()']) as sig
   where to_regprocedure(sig) is not null
     and (has_function_privilege('authenticated',
                                 to_regprocedure(sig), 'execute')
       or has_function_privilege('anon', to_regprocedure(sig), 'execute'));
  if v_bad is not null then
    raise exception 'rollback 090: RPC ainda executável pelo cliente: %.', v_bad;
  end if;
  select string_agg(t, ', ' order by t) into v_bad
    from unnest(array['domino_matches','domino_actions',
      'domino_gold_credits']) as t
   where to_regclass('public.' || t) is not null
     and (has_table_privilege('authenticated', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'select'));
  if v_bad is not null then
    raise exception 'rollback 090: tabela ainda legível pelo cliente: %.', v_bad;
  end if;
end;
$$;

commit;
