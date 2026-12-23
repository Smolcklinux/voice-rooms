-- Fallou — fingerprint de produção para a 094 (carteira no servidor)
-- SOMENTE LEITURA: transação read only, só nomes/contagens/hashes de
-- definição. Sem e-mail, sem saldo por pessoa, sem PIN/hash de PIN,
-- sem conteúdo de mensagem, sem segredo.
--
-- QUANDO RODAR: na janela 090 -> 093 -> 094, DEPOIS da 090 (Dominó)
-- e da 093 (PIN) aplicadas e com smoke verde, IMEDIATAMENTE ANTES da
-- 094; e uma leitura-base antes da janela para comparar. Qualquer
-- *_ok false ou divergência entre as leituras ABORTA a 094 até
-- reconciliar com prova — nunca afrouxar allowlist na hora.
-- (091 painel e 092 reações já estão de pé; são pré-requisito.)
--
-- ESPERADO neste ponto (pós-090/093, pré-094):
--   * gold_claims PRESENTE no formato REAL de produção, nesta ordem:
--     uid,claim_day,source,ref,amount,requested,created_at
--     (bigint,date,text,text,bigint,bigint,timestamptz; todos NOT
--     NULL; PK uid,claim_day,source,ref), RLS=true, policies=0,
--     triggers não-internos=0, sem grant p/ anon/authenticated/PUBLIC.
--     Espelho source='domino' da 090 convive com as demais fontes.
--   * Dominó 090 de pé: tabelas domino_matches/domino_actions/
--     domino_gold_credits com RLS e policies=0; RPCs domino_state/
--     domino_create/domino_act/domino_festa_list só authenticated;
--     helpers domino_* fechados; nada domino_* no Realtime.
--     domino_gold_credits.wallet_status em pending/paid/void —
--     pending é o ouro registrado que a 094 paga 1x (contagens na
--     seção 8 são a base do pós-check, guardar o resultado).
--   * PIN 093 de pé: room_passwords/room_password_grants/
--     room_pin_attempts com RLS e policies=0; 5 RPCs da 093.
--   * Carteira AUSENTE: wallets, wallet_ledger, wallet_migrations,
--     wallet_config, wallet_uid_blocks, economy_wallets,
--     economy_ledger e demais RPCs wallet_* NÃO existem ainda; as 4
--     legadas REAIS gift_send_server jsonb/wallet_apply_server
--     órfãs pré-054 + exchange/gold_claim/gold_daily_get 055 só na
--     forma exata pinada por md5 do dump 2026-12-19
--     (rpcs_legadas_094_ok), substituídas/dropadas; profiles SEM
--     coins/diamonds (saldo ainda local no aparelho).
--   * UID 1 único, UID 0 nenhum, sala do UID 1 não banida.
--   * Triggers de profiles photo/merit de pé na forma exata
--     (profiles_triggers_photo_merit_ok): photo_removal_guard 051
--     before update + protect_merit_columns 053/055 before
--     insert/update, função homônima, habilitados.
--   * Tabelas-prova welcome_claims/invites/invite_chests (fiscal
--     80): RLS ligada, NENHUMA policy de escrita (INSERT/UPDATE/
--     DELETE/ALL) p/ public/anon/authenticated e nenhum grant de
--     COLUNA de escrita p/ cliente — são os *_ok da seção 1 e a
--     pré-condição da 094 aborta se divergir (cliente forjaria a
--     prova que cunha welcome/invite/baú). Grant de TABELA de
--     escrita (default do Supabase) é *_info/seção 4: com RLS sem
--     policy de escrita ele não escreve, e a 094 revoga + prova
--     na pós-condição.
--   * 091: admin_grants com idempotency_key, admin_create_grant_v2,
--     admin_panel_snapshots (return type exato), helpers de
--     identidade pós-087 presentes.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Veredito rápido: todos os *_ok true; *_info é só registro.
select
  -- identidade / 091 / 092
  to_regprocedure('public.falou_my_uid()') is not null as falou_my_uid_ok,
  to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null as verified_actor_ok,
  -- nome REAL do argumento pós-087: p_max_uid (allowlist da 094 já
  -- errou p_max e abortava com o helper certo; identity_arguments
  -- inclui o nome). Único overload, exatamente essa assinatura.
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_verified_actor_uid'
      and pg_get_function_identity_arguments(p.oid)='p_max_uid bigint') = 1
   and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_verified_actor_uid') = 1
    as verified_actor_p_max_uid_ok,
  -- triggers reais de profiles pinados (051 photo before update
  -- tgtype=19; 053/055 merit before insert/update tgtype=23):
  -- faltavam na allowlist da 094 e abortavam com os certos de pé.
  (select count(*) from pg_trigger t
     join pg_class c on c.oid=t.tgrelid
     join pg_namespace n on n.oid=c.relnamespace
     join pg_proc p on p.oid=t.tgfoid
     join pg_namespace pn on pn.oid=p.pronamespace
    where n.nspname='public' and c.relname='profiles'
      and pn.nspname='public' and not t.tgisinternal
      and t.tgenabled='O'
      and (t.tgname, p.proname, t.tgtype) in (
        ('falou_photo_removal_guard','falou_photo_removal_guard',19),
        ('falou_protect_merit_columns','falou_protect_merit_columns',23))) = 2
    as profiles_triggers_photo_merit_ok,
  to_regprocedure('public.falou_is_verified_owner()') is not null as verified_owner_ok,
  to_regprocedure('public.falou_valid_uid(bigint)') is not null as valid_uid_ok,
  to_regclass('public.admin_audit_log') is not null as obj_091_audit_ok,
  to_regclass('public.retired_uids') is not null as obj_091_retired_ok,
  to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') is not null as rpc_091_grant_ok,
  to_regprocedure('public.admin_ban_room(bigint,integer,text)') is not null as rpc_091_ban_sala_ok,
  exists (select 1 from information_schema.columns
           where table_schema='public' and table_name='admin_grants'
             and column_name='idempotency_key') as admin_grants_idempotency_ok,
  (to_regprocedure('public.admin_panel_snapshots(bigint[])') is not null
   and pg_get_function_result('public.admin_panel_snapshots(bigint[])'::regprocedure)
       = 'TABLE(uid bigint, crystals_balance bigint, coins_balance bigint, pending_crystals bigint, owned_frame_ids text[], welcome_claimed boolean)')
    as snapshot_091_return_ok,
  to_regclass('public.moment_reactions') is not null as obj_092_reacoes_ok,
  -- 093 PIN
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('room_password_set','room_password_verify','admin_room_pin_clear',
       'profile_party_status','room_entry_info')) = 5 as rpcs_093_ok,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relname in
      ('room_passwords','room_password_grants','room_pin_attempts')) = 3
    as tabelas_pin_rls_ok,
  (select count(*) from pg_policies where schemaname='public'
     and tablename in ('room_passwords','room_password_grants',
       'room_pin_attempts')) = 0 as policies_pin_0_ok,
  -- 090 Dominó: tabelas, RLS, policies, RPCs exatas, helpers fechados
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relrowsecurity and c.relname in
      ('domino_matches','domino_actions','domino_gold_credits')) = 3
    as tabelas_domino_rls_ok,
  (select count(*) from pg_policies where schemaname='public'
     and tablename in ('domino_matches','domino_actions',
       'domino_gold_credits')) = 0 as policies_domino_0_ok,
  (to_regprocedure('public.domino_state(text)') is not null
   and to_regprocedure('public.domino_create(text,integer,text)') is not null
   and to_regprocedure('public.domino_act(text,text,jsonb,text,bigint)') is not null
   and to_regprocedure('public.domino_festa_list()') is not null
   and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname in
           ('domino_state','domino_create','domino_act','domino_festa_list')) = 4)
    as rpcs_domino_4_ok,
  not exists (select 1 from unnest(array[
      'public.domino_state(text)','public.domino_create(text,integer,text)',
      'public.domino_act(text,text,jsonb,text,bigint)',
      'public.domino_festa_list()']) as sig
    where has_function_privilege('anon', sig, 'execute')
       or not has_function_privilege('authenticated', sig, 'execute'))
    as grants_rpc_domino_ok,
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'domino\_%'
      and p.proname not in ('domino_state','domino_create','domino_act',
        'domino_festa_list')
      and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute')))
    as helpers_domino_fechados_ok,
  not exists (select 1 from pg_publication_tables
    where schemaname='public'
      and (tablename like 'domino\_%' or tablename in
        ('gold_claims','wallets','wallet_ledger','room_passwords')))
    as sem_realtime_sensivel_ok,
  -- gold_claims formato REAL exato (ordem, tipos, NOT NULL, PK, RLS,
  -- policies, triggers, grants) — divergência aqui aborta a 094
  to_regclass('public.gold_claims') is not null as gold_claims_presente_ok,
  ((select string_agg(c.column_name,',' order by c.ordinal_position)
      from information_schema.columns c
     where c.table_schema='public' and c.table_name='gold_claims')
     = 'uid,claim_day,source,ref,amount,requested,created_at'
   and (select count(*) from information_schema.columns c
         where c.table_schema='public' and c.table_name='gold_claims'
           and c.is_nullable='NO'
           and ((c.column_name='uid' and c.data_type='bigint')
             or (c.column_name='claim_day' and c.data_type='date')
             or (c.column_name='source' and c.data_type='text')
             or (c.column_name='ref' and c.data_type='text')
             or (c.column_name='amount' and c.data_type='bigint')
             or (c.column_name='requested' and c.data_type='bigint')
             or (c.column_name='created_at'
                 and c.data_type='timestamp with time zone'))) = 7
   and exists (select 1 from pg_index i
                 join pg_class t on t.oid=i.indrelid
                 join pg_namespace n on n.oid=t.relnamespace
                where n.nspname='public' and t.relname='gold_claims'
                  and i.indisprimary
                  and (select string_agg(a.attname,',' order by k.ord)
                         from unnest(i.indkey)
                           with ordinality as k(attnum,ord)
                         join pg_attribute a
                           on a.attrelid=t.oid and a.attnum=k.attnum)
                      = 'uid,claim_day,source,ref')
   and exists (select 1 from pg_class t
                 join pg_namespace n on n.oid=t.relnamespace
                where n.nspname='public' and t.relname='gold_claims'
                  and t.relrowsecurity)
   and not exists (select 1 from pg_policies
                    where schemaname='public' and tablename='gold_claims')
   and not exists (select 1 from pg_trigger
                    where tgrelid=to_regclass('public.gold_claims')
                      and not tgisinternal)
   and not exists (select 1 from information_schema.role_table_grants
                    where table_schema='public' and table_name='gold_claims'
                      and upper(grantee) in ('ANON','AUTHENTICATED','PUBLIC')))
    as gold_claims_formato_real_ok,
  -- carteira ainda AUSENTE (094 é quem cria; variante prévia aborta)
  to_regclass('public.wallets') is null as sem_wallets_ok,
  to_regclass('public.wallet_ledger') is null as sem_wallet_ledger_ok,
  to_regclass('public.wallet_migrations') is null as sem_wallet_migrations_ok,
  to_regclass('public.wallet_config') is null as sem_wallet_config_ok,
  to_regclass('public.wallet_uid_blocks') is null as sem_wallet_uid_blocks_ok,
  to_regclass('public.economy_wallets') is null as sem_economy_wallets_ok,
  to_regclass('public.economy_ledger') is null as sem_economy_ledger_ok,
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('wallet_get','wallet_migration_challenge','wallet_migration_claim',
       'wallet_spend','wallet_credit_server',
       'admin_wallet_snapshots',
       'admin_wallet_quarantine_list','admin_wallet_quarantine_release',
       'admin_wallet_quarantine_reject','admin_grant_claim',
       'admin_domino_gold_void','falou_wallet_apply',
       'falou_wallet_ensure')) as sem_outras_rpcs_carteira_ok,
  -- RPCs legadas REAIS (dump produção 2026-12-19, md5 pinados):
  -- exchange/gold_claim/gold_daily_get 055 + gift/wallet_apply
  -- órfãs pré-054; wallet_statement ausente. Ok só na tupla+md5
  -- exatos (ou próprias da 094 em reaplicação). Detalhe seção 5.
  -- NUNCA transcrever assinatura/md5 da tela: baixar CSV/JSON.
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang
    where n.nspname='public' and p.proname in
      ('exchange_crystal_gold','gold_claim','gift_send_server',
       'wallet_statement','gold_daily_get','wallet_apply_server')
      and not (
        l.lanname='plpgsql' and p.prosecdef and p.prokind='f'
        and pg_get_userbyid(p.proowner) in ('postgres','supabase_admin')
        and not has_function_privilege('anon', p.oid, 'execute')
        and not exists (select 1 from aclexplode(p.proacl) x
                         left join pg_roles ro on ro.oid=x.grantee
                         where x.privilege_type='EXECUTE'
                           and (x.grantee=0 or x.is_grantable
                             or ro.rolname not in ('postgres','supabase_admin','authenticated','service_role')))
        and (
          (p.proconfig = array['search_path=public, auth']
           and has_function_privilege('authenticated', p.oid, 'execute')
           and (p.proname, pg_get_function_identity_arguments(p.oid),
                pg_get_function_result(p.oid), p.provolatile,
                md5(pg_get_functiondef(p.oid))) in (
             ('exchange_crystal_gold','p_key text',
              'TABLE(crystals bigint, gold bigint, exchanged_today bigint, duplicate boolean)','v',
              'da75eae4cde303d33a46cc5a89382137'),
             ('gold_claim','p_source text, p_ref text',
              'TABLE(status text, credited bigint, requested bigint, streak integer, crystals bigint, gold bigint, earned_today bigint, duplicate boolean)','v',
              'b31612512bc28ba7d7946ba4432b72ad'),
             ('gold_daily_get','','jsonb','v',
              '0cd185bc3ab7c160f5e892f94784c0c2')))
          or
          (p.proconfig = array['search_path=public']
           and not has_function_privilege('authenticated', p.oid, 'execute')
           and (p.proname, pg_get_function_identity_arguments(p.oid),
                pg_get_function_arguments(p.oid),
                pg_get_function_result(p.oid), p.provolatile,
                md5(pg_get_functiondef(p.oid))) in (
             ('gift_send_server','p_sender uuid, p_recipient uuid, p_gift_id text, p_room uuid',
              'p_sender uuid, p_recipient uuid, p_gift_id text, p_room uuid DEFAULT NULL::uuid',
              'jsonb','v','bc98f27f3b69dec76189c83412071f49'),
             ('wallet_apply_server','p_user uuid, p_currency text, p_amount integer, p_kind text, p_reference text, p_idempotency_key text',
              'p_user uuid, p_currency text, p_amount integer, p_kind text, p_reference text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text',
              'jsonb','v','833d3cbd075c072c0a54e3d19a4cbd23')))
          or
          (p.proconfig = array['search_path=public, auth']
           and to_regclass('public.wallets') is not null
           and (p.proname, pg_get_function_identity_arguments(p.oid),
                pg_get_function_result(p.oid), p.provolatile) in (
             ('wallet_statement','p_limit integer',
              'TABLE(id uuid, currency text, delta bigint, reason text, balance_after bigint, created_at timestamp with time zone)','s'),
             ('gold_claim','p_source text, p_ref text',
              'TABLE(status text, credited bigint, requested bigint, streak integer, crystals bigint, gold bigint, earned_today bigint, duplicate boolean)','v'),
             ('exchange_crystal_gold','p_key text',
              'TABLE(crystals bigint, gold bigint, duplicate boolean)','v'),
             ('gold_daily_get','','jsonb','s'),
             ('gift_send_server','p_room_id uuid, p_gift_id text, p_qty integer, p_to_uids bigint[], p_key text',
              'TABLE(total bigint, crystals bigint, lucky_paid bigint, lucky_pending bigint, lucky_milestone integer, duplicate boolean)','v'))))))
    as rpcs_legadas_094_ok,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('exchange_crystal_gold','gold_claim','gift_send_server',
       'wallet_statement','gold_daily_get','wallet_apply_server'))
    as rpcs_legadas_094_info,
  to_regclass('public.wallet_transactions') is null
    as sem_wallet_transactions_ok,
  not exists (select 1 from information_schema.columns
    where table_schema='public' and table_name='profiles'
      and column_name in ('coins','diamonds')) as sem_coins_diamonds_ok,
  -- tabelas-prova sem escrita do cliente (fiscal 80); invites/
  -- invite_chests ausentes = ok (opcionais), welcome é obrigatória
  (to_regclass('public.welcome_claims') is not null
   and (select relrowsecurity from pg_class
         where oid='public.welcome_claims'::regclass)
   and not exists (select 1 from pg_policies
                    where schemaname='public'
                      and tablename='welcome_claims'
                      and cmd in ('INSERT','UPDATE','DELETE','ALL')
                      and roles && array['public','anon','authenticated']::name[])
   and not exists (select 1 from pg_attribute a cross join lateral aclexplode(a.attacl) x left join pg_roles ro on ro.oid=x.grantee where a.attrelid='public.welcome_claims'::regclass and a.attnum>0 and not a.attisdropped and x.privilege_type in ('INSERT','UPDATE','REFERENCES') and (x.grantee=0 or ro.rolname in ('anon','authenticated'))))
    as welcome_claims_sem_escrita_cliente_ok,
  (to_regclass('public.invites') is null
   or ((select relrowsecurity from pg_class
         where oid='public.invites'::regclass)
   and not exists (select 1 from pg_policies
                    where schemaname='public' and tablename='invites'
                      and cmd in ('INSERT','UPDATE','DELETE','ALL')
                      and roles && array['public','anon','authenticated']::name[])
   and not exists (select 1 from pg_attribute a cross join lateral aclexplode(a.attacl) x left join pg_roles ro on ro.oid=x.grantee where a.attrelid='public.invites'::regclass and a.attnum>0 and not a.attisdropped and x.privilege_type in ('INSERT','UPDATE','REFERENCES') and (x.grantee=0 or ro.rolname in ('anon','authenticated')))))
    as invites_sem_escrita_cliente_ok,
  (to_regclass('public.invite_chests') is null
   or ((select relrowsecurity from pg_class
         where oid='public.invite_chests'::regclass)
   and not exists (select 1 from pg_policies
                    where schemaname='public'
                      and tablename='invite_chests'
                      and cmd in ('INSERT','UPDATE','DELETE','ALL')
                      and roles && array['public','anon','authenticated']::name[])
   and not exists (select 1 from pg_attribute a cross join lateral aclexplode(a.attacl) x left join pg_roles ro on ro.oid=x.grantee where a.attrelid='public.invite_chests'::regclass and a.attnum>0 and not a.attisdropped and x.privilege_type in ('INSERT','UPDATE','REFERENCES') and (x.grantee=0 or ro.rolname in ('anon','authenticated')))))
    as invite_chests_sem_escrita_cliente_ok,
  (select count(*) from information_schema.role_table_grants
    where table_schema='public'
      and table_name in ('welcome_claims','invites','invite_chests')
      and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')
      and upper(grantee) in ('PUBLIC','ANON','AUTHENTICATED'))
    as prova_grants_escrita_tabela_info,
  -- dono
  (select count(*) from public.profiles where uid=1) as uid1_esperado_1,
  (select count(*) from public.profiles where uid=0) as uid0_esperado_0,
  (select count(*) from public.rooms
    where owner_uid=1 and banned_until is not null
      and banned_until > now()) as sala_uid1_banida_esperado_0,
  exists (select 1 from pg_extension where extname='pg_net')
    as pg_net_presente_info;

-- 2. Colunas de todas as superfícies que a 094 toca/observa +
--    qualquer coluna de saldo em qualquer tabela (esperado: saldo
--    só dentro de gold_claims.amount/requested e domino wanted/
--    credited, que não casam o padrão; linha fora disso = abortar).
select table_name, column_name, data_type, is_nullable, ordinal_position
  from information_schema.columns
 where table_schema='public'
   and (table_name in ('profiles','admin_grants','owned_items',
          'welcome_claims','gifts_log','invites','invite_chests',
          'rooms','room_members','retired_uids','gold_claims',
          'domino_matches','domino_actions','domino_gold_credits',
          'room_passwords','room_password_grants','room_pin_attempts')
        or table_name ~* 'wallet|economy|ledger|balance'
        or column_name ~* '^(coins|diamonds|crystals|gold|balance|saldo)$')
 order by table_name, ordinal_position;

-- 3. Policies de TODAS as superfícies (esperado: nenhuma em
--    gold_claims/domino_*/pin; admin_grants/gifts_log só as
--    conhecidas da allowlist da 094; welcome_claims/invites/
--    invite_chests NENHUMA de escrita p/ cliente — fiscal 80).
select tablename, policyname, permissive, roles, cmd
  from pg_policies
 where schemaname='public'
   and tablename in ('profiles','admin_grants','gifts_log','gold_claims',
     'domino_matches','domino_actions','domino_gold_credits',
     'room_passwords','room_password_grants','room_pin_attempts',
     'wallets','wallet_ledger','wallet_migrations','wallet_config',
     'wallet_uid_blocks','rooms','room_members','welcome_claims',
     'invites','invite_chests','moment_reactions')
 order by tablename, policyname;

-- 4. Grants diretos de tabela (esperado: nenhum anon/authenticated/
--    PUBLIC em gold_claims/domino_*/pin; PUBLIC vem MAIÚSCULO.
--    welcome_claims/invites/invite_chests: grant de escrita aqui é
--    o default do Supabase — a 094 revoga; o que aborta é policy
--    de escrita/RLS desligada, ver *_ok da seção 1).
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema='public'
   and table_name in ('admin_grants','gifts_log','gold_claims',
     'domino_matches','domino_actions','domino_gold_credits',
     'room_passwords','room_password_grants','room_pin_attempts',
     'wallets','wallet_ledger','profiles','welcome_claims','invites',
     'invite_chests')
 order by table_name, grantee, privilege_type;

-- 5. Funções: Dominó (todas), PIN, painel e candidatas a carteira
--    (legadas 054/055/065: só as 4 conhecidas). Assinatura, definer,
--    hash da definição e ACL — sem texto da definição.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_arguments(p.oid) as args_completos,
       pg_get_function_result(p.oid) as return_type,
       p.prosecdef, p.provolatile, p.prokind,
       pg_get_userbyid(p.proowner) as owner_name,
       (select lanname from pg_language where oid=p.prolang) as linguagem,
       p.proconfig,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       p.proacl is null as acl_default_public,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
       has_function_privilege('service_role', p.oid, 'execute') as service_exec
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public'
   and (p.proname like 'domino\_%'
     or p.proname in ('room_password_set','room_password_verify',
       'admin_room_pin_clear','profile_party_status','room_entry_info',
       'falou_my_uid','falou_valid_uid','falou_is_verified_owner',
       'falou_verified_actor_uid','admin_create_grant_v2',
       'admin_panel_snapshots','admin_ban_room','falou_today_sp')
     or p.proname ~* 'wallet|gold_claim|exchange_crystal|gift_send'
     or p.proname in ('admin_domino_gold_void','admin_grant_claim'))
 order by p.proname, args;

-- 6. Triggers não-internos nas superfícies (esperado: nenhum em
--    gold_claims/domino_*/pin; profiles/admin_grants/gifts_log só
--    os da allowlist da 094).
select c.relname as table_name, t.tgname as trigger_name,
       p.proname as function_name, t.tgenabled,
       md5(pg_get_triggerdef(t.oid)) as trigger_def_md5
  from pg_trigger t
  join pg_class c on c.oid=t.tgrelid
  join pg_namespace n on n.oid=c.relnamespace
  join pg_proc p on p.oid=t.tgfoid
 where n.nspname='public' and not t.tgisinternal
   and c.relname in ('profiles','admin_grants','gifts_log','gold_claims',
     'domino_matches','domino_actions','domino_gold_credits',
     'room_passwords','room_password_grants','room_pin_attempts',
     'rooms','room_members','wallets','wallet_ledger','welcome_claims',
     'invites','invite_chests')
 order by c.relname, t.tgname;

-- 7. Existência + RLS das tabelas do escopo (ausência de wallets/
--    economy_* aqui é o esperado; presença = abortar).
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced,
       pg_get_userbyid(c.relowner) as owner_name
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r'
   and c.relname in ('profiles','admin_grants','owned_items',
     'welcome_claims','gifts_log','invites','invite_chests','rooms',
     'room_members','retired_uids','gold_claims','domino_matches',
     'domino_actions','domino_gold_credits','room_passwords',
     'room_password_grants','room_pin_attempts','wallets',
     'wallet_ledger','wallet_migrations','wallet_config',
     'wallet_uid_blocks','economy_wallets','economy_ledger',
     'moment_reactions','admin_audit_log')
 order by c.relname;

-- 8. Contagens agregadas (sem valor por pessoa). Guardadas por
--    to_regclass: se 090/093 ainda não aplicadas, avisa em vez de
--    quebrar — mas aí o veredito da seção 1 já reprova a 094.
--    GUARDAR este resultado: é a base do pós-check da 094
--    (pending do Dominó pago 1x, espelho gold_claims intacto).
select
  (select count(*) from public.profiles) as profiles_total,
  (select count(*) from public.profiles where uid between 2 and 50) as staff_2_50,
  (select count(*) from public.profiles where uid >= 10000000) as uid_antigo_resetavel,
  (select min(created_at) from public.profiles) as perfil_mais_antigo,
  (select count(*) from public.rooms) as salas_total,
  (select count(*) from public.rooms
    where banned_until is not null and banned_until > now()) as salas_banidas_agora,
  (select count(*) from public.admin_grants
    where kind='crystals' and claimed_at is null) as grants_crystals_pending,
  (select coalesce(sum(amount),0) from public.admin_grants
    where kind='crystals' and claimed_at is null) as grants_crystals_pending_total,
  (select count(*) from public.admin_grants
    where kind='frame' and claimed_at is null) as grants_frame_pending,
  (select count(*) from public.welcome_claims) as welcome_claims_total;

do $$
declare r record;
begin
  if to_regclass('public.gold_claims') is not null then
    for r in execute
      'select source, count(*) as linhas, coalesce(sum(amount),0) as amount_total, '
      || 'coalesce(sum(requested),0) as requested_total, count(distinct uid) as uids '
      || 'from public.gold_claims group by source order by source'
    loop
      raise notice 'gold_claims fonte=% linhas=% amount=% requested=% uids=%',
        r.source, r.linhas, r.amount_total, r.requested_total, r.uids;
    end loop;
  else
    raise notice 'gold_claims AUSENTE (inesperado pós-090: abortar 094)';
  end if;
  if to_regclass('public.domino_gold_credits') is not null then
    for r in execute
      'select wallet_status, count(*) as linhas, '
      || 'coalesce(sum(credited),0) as credited_total, '
      || 'coalesce(sum(wanted),0) as wanted_total, count(distinct uid) as uids '
      || 'from public.domino_gold_credits group by wallet_status '
      || 'order by wallet_status'
    loop
      raise notice 'domino_gold_credits status=% linhas=% credited=% wanted=% uids=%',
        r.wallet_status, r.linhas, r.credited_total, r.wanted_total, r.uids;
    end loop;
    for r in execute
      'select status, count(*) as mesas from public.domino_matches '
      || 'group by status order by status'
    loop
      raise notice 'domino_matches status=% mesas=%', r.status, r.mesas;
    end loop;
  else
    raise notice 'domino_* AUSENTE (090 ainda nao aplicada: nao rodar 094)';
  end if;
  if to_regclass('public.room_passwords') is not null then
    for r in execute
      'select (select count(*) from public.room_passwords) as senhas, '
      || '(select count(*) from public.room_password_grants) as passes, '
      || '(select count(*) from public.room_pin_attempts) as tentativas'
    loop
      raise notice 'pin093 senhas=% passes=% tentativas=% (so contagens)',
        r.senhas, r.passes, r.tentativas;
    end loop;
  else
    raise notice 'tabelas PIN AUSENTES (093 ainda nao aplicada: nao rodar 094)';
  end if;
end;
$$;

commit;
