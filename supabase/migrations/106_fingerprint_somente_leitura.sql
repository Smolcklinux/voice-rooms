-- Fingerprint SOMENTE LEITURA antes/depois da 106 (pai, Supabase).
-- 106 = Dominó: bot nunca joga sozinho (renumerada de 105 em
-- 2026-12-26; 105 = expulsar/cooldown, 107 = presente anti-forja).
-- A 106 só recria public.domino_advance(jsonb) da 090 com a trava
-- "sem humano presente a mesa espera": nenhuma tabela, coluna,
-- policy ou regra de economia muda.
--
-- ESPERADO ANTES: domino_advance(jsonb) -> jsonb existe (090),
-- helpers domino_now_ms/domino_ends/domino_bot_pick/
-- domino_apply_move existem, trava_106_presente = false e
-- anon/authenticated SEM execute em domino_advance. Se a trava já
-- estiver presente, a 106 já entrou: não reaplicar sem reconciliar.
-- ESPERADO DEPOIS: trava_106_presente = true, mesma assinatura e
-- mesmos grants (anon/authenticated sem execute), def_md5 novo.
-- Qualquer outra divergência = reconciliar, não aplicar a 106 crua.
-- Nada aqui escreve: transação read only, termina em rollback.

begin transaction read only;
set local statement_timeout = '30s';

select now() as tirado_em,
       current_setting('transaction_read_only') as somente_leitura;

-- 1) Assinatura, hash da definição e trava (gate principal).
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef as security_definer,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       (position('bot NUNCA joga sozinho' in p.prosrc) > 0)
         as trava_106_presente
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'domino_advance'
 order by args;

-- 2) Helpers que o corpo da 106 chama: todos têm de existir.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('domino_now_ms', 'domino_ends',
                     'domino_bot_pick', 'domino_apply_move')
 order by p.proname, args;

-- 3) Grants: avanço é interno do servidor, ninguém chama direto.
select has_function_privilege('anon',
         'public.domino_advance(jsonb)', 'execute') as anon_exec,
       has_function_privilege('authenticated',
         'public.domino_advance(jsonb)', 'execute') as auth_exec;

rollback;
