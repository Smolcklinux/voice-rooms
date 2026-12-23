-- Fallou — fingerprint de produção para a 099 (monitoramento de
-- erros do cliente). SOMENTE LEITURA: transação read only, só
-- nomes/contagens/booleanos. Sem e-mail, sem saldo, sem PIN, sem
-- conteúdo de mensagem/erro, sem segredo.
--
-- QUANDO RODAR: na mesma sessão da janela da 099, IMEDIATAMENTE
-- ANTES do loader (e uma leitura-base antes, para comparar).
-- Qualquer *_ok false ABORTA a 099 até reconciliar com prova —
-- nunca afrouxar allowlist na hora. *_info é só registro.
--
-- RECONCILIAÇÃO DE PRODUÇÃO (2026-12-22): 090 (Dominó), 091
-- (painel), 092 (reações) e 093 (PIN de sala) aplicados — os
-- marcadores abaixo são os mesmos do fingerprint da 094. A 094
-- (carteira) está EM ANDAMENTO em frente separada: a 099 não
-- depende dela, então carteira presente ou ausente é *_info, não
-- bloqueio — mas se a 094 estiver no meio da janela dela, não
-- rodar a 099 em paralelo; uma janela de cada vez.
-- ESPERADO pré-099: monitoramento AUSENTE (nenhuma tabela/função
-- client_error_*), identidade verificada presente, UID 1 único,
-- UID 0 nenhum. pg_cron presente ou não é *_info: sem ele, a
-- purga exige o fallback externo provado antes de ligar a env.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Veredito rápido: todos os *_ok true.
select
  -- identidade (dependência real da 099: 025/087)
  to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null
    as verified_actor_ok,
  to_regprocedure('public.falou_is_verified_owner()') is not null
    as verified_owner_ok,
  (select count(*) from public.profiles where uid = 1) = 1 as uid1_unico_ok,
  (select count(*) from public.profiles where uid = 0) = 0 as sem_uid0_ok,
  -- 090 Dominó de pé
  (select count(*) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relrowsecurity
      and c.relname in ('domino_matches','domino_actions',
                        'domino_gold_credits')) = 3
    as tabelas_domino_090_ok,
  (to_regprocedure('public.domino_state(text)') is not null
   and to_regprocedure('public.domino_create(text,integer,text)') is not null
   and to_regprocedure('public.domino_act(text,text,jsonb,text,bigint)') is not null
   and to_regprocedure('public.domino_festa_list()') is not null)
    as rpcs_domino_090_ok,
  -- 091 painel de pé
  to_regclass('public.admin_audit_log') is not null as obj_091_audit_ok,
  to_regprocedure('public.admin_ban_room(bigint,integer,text)') is not null
    as rpc_091_ban_sala_ok,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'admin_grants'
             and column_name = 'idempotency_key')
    as admin_grants_idempotency_091_ok,
  -- 092 reações de pé
  to_regclass('public.moment_reactions') is not null as obj_092_reacoes_ok,
  -- 093 PIN de sala de pé
  (select count(*) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in
      ('room_password_set','room_password_verify','admin_room_pin_clear',
       'profile_party_status','room_entry_info')) = 5
    as rpcs_pin_093_ok,
  (select count(*) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relrowsecurity
      and c.relname in ('room_passwords','room_password_grants',
                        'room_pin_attempts')) = 3
    as tabelas_pin_093_ok,
  -- monitoramento ainda AUSENTE (099 é quem cria; prévio = abortar
  -- e reconciliar, mesmo que pareça igual)
  to_regclass('public.client_error_events') is null
    as sem_client_error_events_ok,
  to_regclass('public.client_error_fingerprint_state') is null
    as sem_client_error_state_ok,
  to_regclass('public.client_error_budget') is null
    as sem_client_error_budget_ok,
  not exists (select 1 from pg_proc p
                join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname in
                 ('fallou_client_error_budget_take',
                  'fallou_ingest_client_errors',
                  'fallou_require_owner_uid1',
                  'fallou_client_errors_list',
                  'fallou_client_error_set_state',
                  'fallou_purge_client_errors'))
    as sem_rpcs_monitoramento_ok,
  not exists (select 1 from pg_publication_tables
               where schemaname = 'public'
                 and tablename like 'client\_error\_%')
    as sem_realtime_monitoramento_ok,
  -- *_info: registro, não bloqueia
  exists (select 1 from pg_extension where extname = 'pg_cron')
    as pg_cron_presente_info,
  exists (select 1 from pg_extension where extname = 'pg_net')
    as pg_net_presente_info,
  to_regclass('public.wallets') is not null as carteira_094_presente_info,
  (select count(*) from public.profiles) as perfis_total_info;

-- 2. Detalhe só se algo divergir: objetos client_error_* existentes
--    (esperado: 0 linhas) e job de purga prévio (esperado: 0 linhas
--    ou erro de schema cron ausente = pg_cron não instalado).
select c.relname as objeto_client_error_previo
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname like 'client\_error\_%'
 order by 1;
select p.proname as funcao_client_error_previa,
       pg_get_function_identity_arguments(p.oid) as argumentos
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (p.proname like 'fallou\_client\_error%' 
        or p.proname = 'fallou_purge_client_errors'
        or p.proname = 'fallou_require_owner_uid1')
 order by 1, 2;

rollback;
