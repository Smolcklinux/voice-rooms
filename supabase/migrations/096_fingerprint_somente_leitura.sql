-- Fallou — fingerprint de produção para a ponte 096 (upload
-- assinado). SOMENTE LEITURA: transação read only, sem e-mail, sem
-- public_id, sem conteúdo. Rodar no SQL Editor antes de aprovar e
-- de novo, na mesma sessão, imediatamente antes de aplicar a 096.
-- Qualquer diferença entre as duas leituras aborta até reconciliar.
-- Variantes conhecidas: (a) sem objetos de upload (produção pós-
-- 090/091/092/093, 066 não aplicada) = caminho esperado;
-- (b) objetos de upload da 066 parcial na forma exata das seções
-- 2-4 = ponte completa/revoga; (c) qualquer outra forma (helper
-- ausente, coluna faltante, policy/grant aberto, RPC divergente)
-- = variante desconhecida, ABORTA nomeando. 094/095 presentes ou
-- ausentes são tolerados (seção 7); gold_claims presente tolerado.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Helpers de identidade exigidos (esperado: 5 linhas, secdef
--    onde aplicável; ausência de qualquer um aborta a 096).
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_my_uid','falou_confirmed_auth_email',
     'falou_is_complete','falou_today_sp','falou_verified_actor_uid',
     'upload_sign_reserve','falou_rate_limit')
 order by p.proname, args;

-- 2. Colunas tocadas: profiles (esperado uid/email/banned_at/
--    banned_until/registration_complete) e, se existirem, as
--    tabelas de upload na forma conhecida.
select table_name, column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'profiles'
         and column_name in ('uid','email','banned_at',
           'banned_until','registration_complete'))
     or table_name in ('upload_signatures','rate_limit_events'))
 order by table_name, ordinal_position;

-- 3. Tabelas de upload: existência + RLS (esperado pré-096:
--    ausentes; se presentes, RLS ligado).
select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('profiles','upload_signatures',
     'rate_limit_events')
 order by c.relname;

-- 4. Policies e grants diretos nas tabelas de upload (esperado:
--    nenhuma policy, nenhum grant anon/authenticated/PUBLIC).
select tablename, policyname, roles, cmd
  from pg_policies
 where schemaname = 'public'
   and tablename in ('upload_signatures','rate_limit_events')
 order by tablename, policyname;
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('upload_signatures','rate_limit_events')
   and upper(grantee) in ('ANON','AUTHENTICATED','PUBLIC')
 order by table_name, grantee, privilege_type;

-- 5. Quem executa a RPC se ela já existir (esperado pré-096:
--    ausente; se presente da 066, anon_execute deve ser false,
--    senão variante desconhecida aborta).
select
  to_regprocedure('public.upload_sign_reserve(text,text)')
    is not null as reserve_existe,
  case when to_regprocedure('public.upload_sign_reserve(text,text)')
            is not null
       then has_function_privilege('anon',
              'public.upload_sign_reserve(text,text)', 'execute')
       end as anon_execute,
  case when to_regprocedure('public.upload_sign_reserve(text,text)')
            is not null
       then has_function_privilege('authenticated',
              'public.upload_sign_reserve(text,text)', 'execute')
       end as authenticated_execute;

-- 6. Contagens sem dado pessoal + UID 1 de pé.
select
  (select count(*) from public.profiles where uid = 1) as uid1,
  (select count(*) from public.profiles where uid = 0) as uid0,
  to_regclass('public.upload_signatures') is not null
    as upload_signatures_existe,
  to_regclass('public.rate_limit_events') is not null
    as rate_limit_events_existe;

-- 7. Paralelas toleradas (registrar, nunca abortar por elas):
--    090 gold_claims, 094 carteira, 095 anúncio — presentes ou
--    ausentes, a 096 não lê nem altera esses objetos.
select c.relname as objeto_paralelo_tolerado
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and (c.relname in ('gold_claims','domino_matches')
        or c.relname like '%wallet%'
        or c.relname like '%announcement%'
        or c.relname like '%anuncio%')
 order by c.relname;

-- 8. Extensões relevantes (pg_net só entra no loader e sai após
--    smoke; pgcrypto não é exigido pela 096).
select e.extname, n.nspname as schema_name
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
 where e.extname in ('pg_net','pgcrypto')
 order by e.extname;

-- 9. Realtime alcançando tabela de upload (esperado: nenhuma).
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and tablename in ('upload_signatures','rate_limit_events')
 order by pubname, tablename;

commit;
