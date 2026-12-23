-- 095 fingerprint SOMENTE LEITURA (uma consulta, tolerante a
-- tabela/RPC ausente; nao escreve nada). Rodar fresco na janela,
-- antes do backup/aplicacao. Vereditos que liberam a ponte:
-- ESPERADO_POS091_APLICAR_095, GAP_RPCS_AUSENTES_APLICAR_095_REPOE,
-- JA_095 (reaplicar idempotente). Qualquer DESCONHECIDO = parar e
-- reconciliar nomeando o motivo, nunca aplicar no escuro.
-- wallets/gold_claims sao so informativos: a 095 nao depende da 094.
with base as (
  select
    to_regclass('public.global_announcements') is not null as tem_tabela,
    to_regprocedure('public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)') as rpc_create,
    to_regprocedure('public.active_announcements()') as rpc_active,
    to_regprocedure('public.admin_list_announcements(integer)') as rpc_list,
    to_regprocedure('public.admin_cancel_announcement(uuid)') as rpc_cancel,
    to_regprocedure('public.falou_my_uid()') as helper_my,
    to_regprocedure('public.falou_verified_actor_uid(bigint)') as helper_verified,
    to_regprocedure('public.falou_admin_audit(bigint,text,bigint,text,text)') as helper_audit
),
checks as (
  select base.*,
    (select array_agg(column_name::text order by column_name)
       from information_schema.columns
      where table_schema = 'public'
        and table_name = 'global_announcements') as colunas,
    case when base.tem_tabela then
      (select relrowsecurity from pg_class
        where oid = 'public.global_announcements'::regclass)
    end as rls,
    (select string_agg(policyname, ', ' order by policyname)
       from pg_policies
      where schemaname = 'public'
        and tablename = 'global_announcements') as politicas,
    (select string_agg(conname, ', ' order by conname)
       from pg_constraint
      where conrelid = to_regclass('public.global_announcements')) as constraints,
    (select string_agg(indexname, ', ' order by indexname)
       from pg_indexes
      where schemaname = 'public'
        and tablename = 'global_announcements') as indices,
    (select string_agg(tgname, ', ' order by tgname)
       from pg_trigger
      where tgrelid = to_regclass('public.global_announcements')
        and not tgisinternal) as triggers,
    case when base.rpc_create is not null then
      position('falou_verified_actor_uid(3)' in pg_get_functiondef(base.rpc_create)) > 0
      and position('fallou-announcements' in pg_get_functiondef(base.rpc_create)) > 0
    end as create_marcador_091,
    case when base.rpc_active is not null then
      position('global_announcements' in pg_get_functiondef(base.rpc_active)) > 0
      and position('falou_my_uid' in pg_get_functiondef(base.rpc_active)) > 0
      and position('signature' in pg_get_function_result(base.rpc_active)) > 0
    end as active_assinatura_095,
    case when base.helper_my is not null then
      position('auth_id' in pg_get_functiondef(base.helper_my)) > 0
    end as my_uid_vinculo,
    case when base.helper_verified is not null then
      position('falou_confirmed_auth_email' in pg_get_functiondef(base.helper_verified)) > 0
    end as verified_email_confirmado,
    (select count(*) from pg_proc
      where oid in (base.rpc_create, base.rpc_active, base.rpc_list, base.rpc_cancel)
        and prosecdef) as rpcs_secdef,
    case when base.tem_tabela then
      has_table_privilege('anon', 'public.global_announcements', 'select')
      or has_table_privilege('authenticated', 'public.global_announcements', 'select')
    end as tabela_leitura_direta,
    case when base.rpc_active is not null then
      has_function_privilege('anon', base.rpc_active, 'execute')
    end as anon_executa_active
  from base
)
select
  case
    when not tem_tabela then 'DESCONHECIDO_SEM_TABELA_091_NAO_APLICADA'
    when colunas is distinct from array['body','cancelled_at','cancelled_by',
        'created_at','created_by','expires_at','id','idempotency_key',
        'kind','starts_at','title']
      then 'DESCONHECIDO_COLUNAS_DIVERGEM'
    when politicas is not null then 'DESCONHECIDO_POLITICA_PRESENTE'
    when rls is not true then 'DESCONHECIDO_RLS_DESLIGADA'
    when helper_my is null or helper_verified is null or helper_audit is null
      then 'DESCONHECIDO_HELPERS_AUSENTES'
    when my_uid_vinculo is not true or verified_email_confirmado is not true
      then 'DESCONHECIDO_HELPER_VARIANTE'
    when rpc_create is not null and create_marcador_091 is not true
      then 'DESCONHECIDO_CREATE_VARIANTE'
    when triggers is not null
         and triggers <> 'falou_announcement_guard_trg'
      then 'DESCONHECIDO_TRIGGER_PRESENTE'
    when triggers = 'falou_announcement_guard_trg'
         and active_assinatura_095 is true
      then 'JA_095'
    when rpc_create is not null and rpc_active is not null
         and rpc_list is not null and rpc_cancel is not null
      then 'ESPERADO_POS091_APLICAR_095'
    else 'GAP_RPCS_AUSENTES_APLICAR_095_REPOE'
  end as veredito_095,
  tem_tabela as tabela_existe,
  colunas,
  rls as rls_ligada,
  politicas,
  constraints,
  indices,
  triggers,
  rpc_create is not null as rpc_create_existe,
  rpc_active is not null as rpc_active_existe,
  rpc_list is not null as rpc_list_existe,
  rpc_cancel is not null as rpc_cancel_existe,
  create_marcador_091,
  active_assinatura_095,
  rpcs_secdef,
  tabela_leitura_direta,
  anon_executa_active,
  helper_my is not null as helper_my_uid,
  my_uid_vinculo,
  helper_verified is not null as helper_verified,
  verified_email_confirmado,
  helper_audit is not null as helper_audit,
  (select count(*) from public.profiles where uid = 1) as uid1_linhas,
  (select count(*) from public.profiles where uid = 0) as uid0_linhas,
  to_regclass('public.economy_wallets') is not null
    or to_regclass('public.wallets') is not null as carteira_094_presente_info,
  to_regclass('public.gold_claims') is not null as gold_claims_presente_info,
  (select count(*) from pg_policies where schemaname = 'realtime')
    as politicas_realtime_info
from checks;
