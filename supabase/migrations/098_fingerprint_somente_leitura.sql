-- Fingerprint SOMENTE LEITURA da ponte 098 (exclusão completa de
-- conta). Rodar na MESMA sessão/janela, antes do loader e depois
-- (pós-check). Nenhuma escrita: só catálogo + contagens de profiles.
-- ANTES esperado (pronto_098=true): UID1=1, UID0=0, base 027/087,
-- 090 Dominó + gold_claims formato exato, 091 painel, 092 reações,
-- 093 PIN, v2 nova/fila ausentes. 094 pode estar aplicada ou não:
-- wallets_presente_094/ledger_trigger_094 informam; se wallet_ledger
-- existe SEM o trigger imutável conhecido = variante desconhecida =
-- pronto_098=false (fail-closed, reconciliar antes).
-- DEPOIS esperado (aplicada_098=true): v2(bigint,uuid,text,text)
-- execute SÓ service_role, antiga/v2-antiga sem execute de cliente,
-- fila/audit/retired com RLS e zero grants de cliente, 090-093 de pé.
select
  (select count(*) from public.profiles where uid = 1) as uid1,
  (select count(*) from public.profiles where uid = 0) as uid0,
  exists (select 1 from information_schema.columns
           where table_schema='public' and table_name='profiles'
             and column_name='auth_id') as profiles_auth_id,
  exists (select 1 from information_schema.columns
           where table_schema='public' and table_name='profiles'
             and column_name='email') as profiles_email,
  to_regprocedure('public.falou_confirmed_auth_email()') is not null as helper_027_087,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('domino_state','domino_create','domino_act','domino_festa_list')) as rpcs_domino_090,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relname in
      ('domino_matches','domino_actions','domino_gold_credits')) as tabelas_domino_rls,
  (select string_agg(column_name,',' order by ordinal_position)
     from information_schema.columns
    where table_schema='public' and table_name='gold_claims')
    = 'uid,claim_day,source,ref,amount,requested,created_at' as gold_claims_formato_real,
  to_regprocedure('public.admin_ban_room(bigint,integer,text)') is not null as rpc_091_de_pe,
  to_regclass('public.moment_reactions') is not null
    and exists (select 1 from information_schema.columns
                 where table_schema='public' and table_name='moment_reactions'
                   and column_name='uid') as reacoes_092,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('room_password_set','room_password_verify','admin_room_pin_clear',
       'profile_party_status','room_entry_info')) as rpcs_pin_093,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relname in
      ('room_passwords','room_password_grants','room_pin_attempts')) as tabelas_pin_rls,
  to_regclass('public.wallets') is not null as wallets_presente_094,
  to_regclass('public.wallet_ledger') is not null as ledger_presente,
  exists (select 1 from pg_trigger t
           join pg_class c on c.oid = t.tgrelid
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname='public' and c.relname='wallet_ledger'
            and t.tgname='falou_wallet_ledger_immutable'
            and not t.tgisinternal and t.tgenabled <> 'D') as ledger_trigger_094,
  to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is not null as v2_nova,
  to_regprocedure('public.delete_my_account_v2(bigint)') is not null as v2_antiga,
  to_regclass('public.account_deletion_queue') is not null as fila,
  to_regclass('public.retired_uids') is not null as retired,
  to_regclass('public.account_deletion_audit') is not null as audit,
  case when to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is null then null
       else has_function_privilege('authenticated','public.delete_my_account_v2(bigint,uuid,text,text)','execute') end as v2_authenticated,
  case when to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is null then null
       else has_function_privilege('anon','public.delete_my_account_v2(bigint,uuid,text,text)','execute') end as v2_anon,
  case when to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is null then null
       else has_function_privilege('service_role','public.delete_my_account_v2(bigint,uuid,text,text)','execute') end as v2_service,
  case when to_regprocedure('public.delete_my_account(bigint)') is null then null
       else has_function_privilege('authenticated','public.delete_my_account(bigint)','execute') end as antiga_authenticated,
  case when to_regprocedure('public.delete_my_account(bigint)') is null then null
       else has_function_privilege('anon','public.delete_my_account(bigint)','execute') end as antiga_anon,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relname in
      ('account_deletion_queue','retired_uids','account_deletion_audit')) as tabelas_098_rls,
  (select count(*) from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('retired_uids','account_deletion_audit','account_deletion_queue')
      and grantee in ('anon','authenticated','PUBLIC')) as grants_cliente_098,
  ((select count(*) from public.profiles where uid = 1) = 1
   and (select count(*) from public.profiles where uid = 0) = 0
   and to_regprocedure('public.falou_confirmed_auth_email()') is not null
   and exists (select 1 from information_schema.columns
                where table_schema='public' and table_name='profiles'
                  and column_name in ('auth_id','email')
                group by table_name having count(*) = 2)
   and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname in
           ('domino_state','domino_create','domino_act','domino_festa_list')) = 4
   and (select string_agg(column_name,',' order by ordinal_position)
          from information_schema.columns
         where table_schema='public' and table_name='gold_claims')
       = 'uid,claim_day,source,ref,amount,requested,created_at'
   and to_regprocedure('public.admin_ban_room(bigint,integer,text)') is not null
   and to_regclass('public.moment_reactions') is not null
   and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname in
           ('room_password_set','room_password_verify','admin_room_pin_clear',
            'profile_party_status','room_entry_info')) = 5
   and (to_regclass('public.wallet_ledger') is null
        or exists (select 1 from pg_trigger t
                    join pg_class c on c.oid = t.tgrelid
                    join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname='public' and c.relname='wallet_ledger'
                     and t.tgname='falou_wallet_ledger_immutable'
                     and not t.tgisinternal and t.tgenabled <> 'D'))
   and to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is null
   and to_regclass('public.account_deletion_queue') is null
  ) as pronto_098,
  (to_regprocedure('public.delete_my_account_v2(bigint,uuid,text,text)') is not null
   and to_regprocedure('public.delete_my_account_v2(bigint)') is null
   and has_function_privilege('service_role','public.delete_my_account_v2(bigint,uuid,text,text)','execute')
   and not has_function_privilege('authenticated','public.delete_my_account_v2(bigint,uuid,text,text)','execute')
   and not has_function_privilege('anon','public.delete_my_account_v2(bigint,uuid,text,text)','execute')
   and (to_regprocedure('public.delete_my_account(bigint)') is null
        or (not has_function_privilege('authenticated','public.delete_my_account(bigint)','execute')
            and not has_function_privilege('anon','public.delete_my_account(bigint)','execute')))
   and (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
         where n.nspname='public' and c.relrowsecurity and c.relname in
           ('account_deletion_queue','retired_uids','account_deletion_audit')) = 3
   and (select count(*) from information_schema.role_table_grants
         where table_schema='public'
           and table_name in ('retired_uids','account_deletion_audit','account_deletion_queue')
           and grantee in ('anon','authenticated','PUBLIC')) = 0
   and (select count(*) from public.profiles where uid = 1) = 1
  ) as aplicada_098;
