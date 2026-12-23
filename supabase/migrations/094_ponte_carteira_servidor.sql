-- Fallou — ponte 094 (carteira autoritativa no servidor, pós-091/092/093).
-- NÃO APLICADA. Renumerada da antiga 092 local (092 = reações dos
-- Momentos; 093 = PIN da sala). Aplicar/publicar é aprovação separada,
-- com fingerprint fresco + backup cifrado com restore testado na
-- mesma sessão + aprovação de Gabriel.
--
-- CORREÇÕES DOS 8 BLOQUEADORES DE SEGURANÇA (validador 61/100):
--  1. task_cycle DESABILITADO: sem prova no servidor não cunha cristal
--     (recusa honesta; volta só com janela/teto/prova no servidor).
--  2. Idempotência: chave do cliente é composta NO SERVIDOR
--     (c:<uid>:<op>:<chave>) e a unicidade do ledger é composta
--     (uid, idempotency_key): cliente não envenena chave interna
--     (welcome:/migration:/panel:...) nem a de outra conta.
--  3. Migração autodeclarada com teto plausível por idade da conta
--     (cristal <= 5.000 + 5.000/dia, teto 50.000; ouro <= 1.000 +
--     650/dia, teto 20.000); excesso em quarentena p/ UID 1, nunca
--     some. device_hash é heurística forjável, não prova.
--  4. Pré/pós-condições FAIL-CLOSED enumerando colunas+tipos,
--     policies, grants, triggers, overloads e return types reais;
--     desconhecido aborta a transação inteira (fingerprint 094).
--  5. Aristocracia conta SÓ o ledger (gifts_log histórico forjável
--     não conta). Presente em sala valida sala+membros; sem tabelas
--     de sala/membros verificáveis, presente de sala é recusado
--     (presente sem sala/DM continua).
--  6. Reset de UID: carteira/migração/absorvidas/Lucky/ouro movem
--     com o perfil (trigger), UID antigo fica bloqueado p/ herança
--     (reuso em perfil novo é recusado) e o ledger só aceita troca
--     de uid/actor/counterparty/chave com mapeamento de reset
--     válido (antigo >= 10.000.000 -> novo 100.000..9.999.999).
--  7. Concorrência: advisory lock por (uid,chave) + lock da carteira
--     + insert on conflict; crédito cortado a zero no teto RECUSA
--     (não grava prova falsa nem perde a fonte); replay valida
--     TODOS os parâmetros (requested_delta + meta no ledger).
--  8. Lucky no teto diário/de saldo PENDURA o retorno em pending
--     sem desfazer o presente (nunca apply de delta 0).
-- FISCAL 80/100: tabelas-prova welcome_claims/invites/invite_chests
-- fail-closed (RLS desligada ou policy de escrita p/ cliente aborta;
-- grant de escrita é revogado e provado na pós-condição — cliente
-- não forja a prova que cunha welcome/invite/baú); UID 1 isento de
-- banimento dentro de falou_wallet_banned; wallet_credit_server
-- recusa conta banida (antes creditava welcome/recarga/etc.).
--
-- CONTEXTO (fingerprint 2026-12-22, atualizado na janela 090->094):
-- produção SEM wallets/economy_* e SEM profiles.coins/diamonds;
-- saldo local no aparelho, servidor conhece admin_grants pendentes,
-- gold_claims PRÉ-EXISTENTE no formato exato (uid,claim_day,source,
-- ref,amount,requested,created_at; RLS ligada, policies=0) e o
-- Dominó 090 registrando ouro PENDENTE em domino_gold_credits com
-- ESPELHO em gold_claims (source='domino', ref='<match>:<epoch>',
-- amount=credited já cortado pelos tetos 40 Dominó + 300 geral do
-- claim_day ORIGINAL). Esta ponte MIGRA o saldo local declarado,
-- uma vez por conta, com teto e quarentena, e IMPORTA o pendente
-- do Dominó pagando 'credited' UMA vez pela chave de ledger
-- gold-claim:<uid>:domino:<match>:<epoch>, SEM inserir gold_claims
-- de novo (o espelho já conta no teto; reinserir duplicaria a
-- contagem e a PK acusaria). Sem carteira o pendente ESPERA (nunca
-- criar wallets: isso bloquearia a migração do saldo local).
-- ORDEM FORÇADA 090 -> 094: a 090 aborta diante de wallets, então
-- esta ponte ABORTA se o Dominó 090 não estiver de pé no formato
-- exato — aplicar a carteira antes trancaria o Dominó.
-- HONESTIDADE: declaração não prova que o valor era real; teto +
-- quarentena limitam o dano na fase de teste (recarga gratuita).
-- Antes de cobrar, Gabriel decide zerar/revisar.
--
-- FORA DE ESCOPO: posse de loja no servidor, saco/megafone/PK,
-- pagamento real, cliente (lote separado porta o diff p/ base atual).
-- Transação ÚNICA: um begin, um commit. Reaplicar a 094 é aceito
-- (marcador '094'); variante desconhecida aborta.

begin;
set local check_function_bodies = off;
set local statement_timeout = '120s';
set local lock_timeout = '15s';

-- ============ Precondições (fail-closed, enumeradas) ============
-- Qualquer tabela/coluna/policy/grant/trigger/overload/return
-- desconhecido nas superfícies que a 094 toca ABORTA tudo. O
-- fingerprint 094 enumera o mesmo p/ conferência antes de aprovar;
-- divergência = reconciliar a allowlist com prova, nunca afrouxar
-- em silêncio na hora de aplicar.
do $$
declare
  v_def text;
  v_bad text;
  r record;
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.admin_grants') is null
     or to_regclass('public.owned_items') is null
     or to_regclass('public.welcome_claims') is null
     or to_regclass('public.admin_audit_log') is null then
    raise exception '094 aborta: tabela base ausente (091 aplicada?).';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='admin_grants'
                    and column_name='idempotency_key')
     or to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') is null
     or to_regprocedure('public.admin_panel_snapshots(bigint[])') is null
     or to_regprocedure('public.falou_admin_audit(bigint,text,bigint,text,text)') is null then
    raise exception '094 aborta: ponte 091 não aplicada (painel v2/snapshot/auditoria ausentes). Aplicar a 091 antes.';
  end if;
  -- Dominó 090 tem de estar de pé ANTES (ordem 090 -> 094): a 090
  -- aborta diante de wallets/gold_claims-com-carteira, logo 094
  -- primeiro trancaria o Dominó para sempre. Fail-closed.
  if to_regclass('public.domino_gold_credits') is null
     or to_regclass('public.domino_matches') is null
     or to_regprocedure('public.domino_credit_gold(uuid)') is null then
    raise exception '094 aborta: Dominó 090 ausente (ordem é 090 -> 094; carteira antes tranca o Dominó).';
  end if;
  -- domino_gold_credits no formato exato da 090 (ordem/tipos/not
  -- null/PK/RLS/policies=0); divergência aborta, não adivinha.
  if (select string_agg(c.column_name || ':' || c.data_type, ','
                        order by c.ordinal_position)
        from information_schema.columns c
       where c.table_schema='public'
         and c.table_name='domino_gold_credits')
     <> 'match_id:uuid,match_epoch:integer,uid:bigint,wanted:integer,'
        || 'credited:integer,manual_moves:integer,claim_day:date,'
        || 'wallet_status:text,wallet_paid_at:timestamp with time zone,'
        || 'created_at:timestamp with time zone'
     or exists (select 1 from information_schema.columns c
                 where c.table_schema='public'
                   and c.table_name='domino_gold_credits'
                   and c.column_name <> 'wallet_paid_at'
                   and c.is_nullable='YES')
     or not exists (select 1 from pg_index i
                     join pg_class t on t.oid=i.indrelid
                     join pg_namespace n on n.oid=t.relnamespace
                    where n.nspname='public'
                      and t.relname='domino_gold_credits'
                      and i.indisprimary
                      and (select string_agg(a.attname,',' order by k.ord)
                             from unnest(i.indkey)
                               with ordinality as k(attnum,ord)
                             join pg_attribute a
                               on a.attrelid=t.oid and a.attnum=k.attnum)
                          = 'match_id,match_epoch,uid')
     or not (select relrowsecurity from pg_class
              where oid='public.domino_gold_credits'::regclass)
     or exists (select 1 from pg_policies where schemaname='public'
                 and tablename='domino_gold_credits') then
    raise exception '094 aborta: domino_gold_credits em formato desconhecido (esperado o exato da 090, RLS ligada, policies=0).';
  end if;
  -- gold_claims pré-existente (produção + espelho do Dominó) só no
  -- formato EXATO; ausente também aborta (pós-090 ela existe: a 090
  -- cria se faltar). Formato divergente = reconciliar com prova,
  -- nunca adaptar em silêncio nem reinserir espelho.
  if to_regclass('public.gold_claims') is null then
    raise exception '094 aborta: gold_claims ausente (pós-090 ela existe com o espelho do Dominó).';
  end if;
  if (select string_agg(c.column_name || ':' || c.data_type, ','
                        order by c.ordinal_position)
        from information_schema.columns c
       where c.table_schema='public' and c.table_name='gold_claims')
     <> 'uid:bigint,claim_day:date,source:text,ref:text,'
        || 'amount:bigint,requested:bigint,'
        || 'created_at:timestamp with time zone'
     or exists (select 1 from information_schema.columns c
                 where c.table_schema='public'
                   and c.table_name='gold_claims'
                   and c.is_nullable='YES')
     or not exists (select 1 from pg_index i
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
     or not (select relrowsecurity from pg_class
              where oid='public.gold_claims'::regclass)
     or exists (select 1 from pg_policies where schemaname='public'
                 and tablename='gold_claims') then
    raise exception '094 aborta: gold_claims em formato desconhecido (esperado uid,claim_day,source,ref,amount,requested,created_at; PK uid,claim_day,source,ref; RLS ligada; policies=0).';
  end if;
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null
     or to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_valid_uid(bigint)') is null then
    raise exception '094 aborta: helpers de identidade pós-087 ausentes.';
  end if;
  select pg_get_functiondef('public.falou_verified_actor_uid(bigint)'::regprocedure) into v_def;
  if position('falou_confirmed_auth_email' in v_def) = 0 then
    raise exception '094 aborta: falou_verified_actor_uid sem e-mail confirmado.';
  end if;
  select pg_get_functiondef('public.falou_valid_uid(bigint)'::regprocedure) into v_def;
  if position('100000' in v_def) = 0 then
    raise exception '094 aborta: falou_valid_uid fora do piso 100000.';
  end if;
  select pg_get_functiondef('public.falou_my_uid()'::regprocedure) into v_def;
  if position('auth_id' in v_def) = 0 then
    raise exception '094 aborta: falou_my_uid sem vínculo auth_id.';
  end if;
  -- Colunas base com TIPO esperado (nome certo + tipo errado aborta).
  select string_agg(need.tbl || '.' || need.col || ':' || need.typ, ', ')
    into v_bad
    from (values
      ('profiles','uid','bigint'),('profiles','auth_id','uuid'),
      ('profiles','created_at','timestamp with time zone'),
      ('profiles','banned_at','timestamp with time zone'),
      ('profiles','banned_until','timestamp with time zone'),
      ('profiles','equipped_frame','text'),('profiles','pet_id','text'),
      ('admin_grants','id','uuid'),('admin_grants','to_uid','bigint'),
      ('admin_grants','kind','text'),('admin_grants','item_id','text'),
      ('admin_grants','amount','integer'),
      ('admin_grants','created_by','bigint'),
      ('admin_grants','claimed_at','timestamp with time zone'),
      ('admin_grants','idempotency_key','text'),
      ('owned_items','uid','bigint'),('owned_items','kind','text'),
      ('owned_items','item_id','text'),
      ('owned_items','permanent','boolean'),
      ('owned_items','expires_at','timestamp with time zone'),
      ('welcome_claims','uid','bigint'),('welcome_claims','frame_id','text')
    ) as need(tbl, col, typ)
   where not exists (select 1 from information_schema.columns c
                      where c.table_schema='public' and c.table_name=need.tbl
                        and c.column_name=need.col and c.data_type=need.typ);
  if v_bad is not null then
    raise exception '094 aborta: coluna base ausente ou tipo divergente: %.', v_bad;
  end if;
  -- Tabelas opcionais que a 094 lê: se existem, colunas/tipos exatos;
  -- formato desconhecido aborta (não adivinhar gifts_log/invites/...).
  select string_agg(need.tbl || '.' || need.col || ':' || need.typ, ', ')
    into v_bad
    from (values
      ('gifts_log','room_id','uuid'),('gifts_log','from_uid','bigint'),
      ('gifts_log','to_uid','bigint'),('gifts_log','gift_id','text'),
      ('gifts_log','amount','integer'),
      ('invites','invitee_uid','bigint'),
      ('invite_chests','uid','bigint'),('invite_chests','chest','integer'),
      ('rooms','id','uuid'),('rooms','code','text'),
      ('rooms','owner_uid','bigint'),
      ('room_members','room_id','uuid'),('room_members','uid','bigint'),
      ('retired_uids','uid','bigint')
    ) as need(tbl, col, typ)
   where to_regclass('public.' || need.tbl) is not null
     and not exists (select 1 from information_schema.columns c
                      where c.table_schema='public' and c.table_name=need.tbl
                        and c.column_name=need.col and c.data_type=need.typ);
  if v_bad is not null then
    raise exception '094 aborta: tabela opcional em formato desconhecido: %.', v_bad;
  end if;
  if exists (select 1 from public.profiles where uid = 0) then
    raise exception '094 aborta: existe perfil UID 0.';
  end if;
  if (select count(*) from public.profiles where uid = 1) <> 1 then
    raise exception '094 aborta: perfil UID 1 ausente ou duplicado.';
  end if;
  -- Outra fonte de saldo em qualquer lugar: coluna de saldo fora das
  -- tabelas conhecidas da 094 aborta (não só profiles.coins).
  select string_agg(c.table_name || '.' || c.column_name, ', ') into v_bad
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema=c.table_schema and t.table_name=c.table_name
     and t.table_type='BASE TABLE'
   where c.table_schema='public'
     and c.column_name ~* '^(coins|diamonds|crystals|gold|balance|saldo)$'
     and c.table_name not in ('wallets','wallet_ledger','wallet_migrations',
       'wallet_migration_challenges','wallet_absorbed_sources',
       'wallet_config','wallet_uid_blocks','lucky_progress','lucky_state',
       'gold_claims','checkin_state');
  if v_bad is not null then
    raise exception '094 aborta: coluna de saldo em fonte desconhecida: %.', v_bad;
  end if;
  -- Tabela de carteira/economia desconhecida aborta.
  select string_agg(t.table_name, ', ') into v_bad
    from information_schema.tables t
   where t.table_schema='public' and t.table_type='BASE TABLE'
     and t.table_name ~* 'wallet|economy|ledger|balance'
     and t.table_name not in ('wallets','wallet_ledger','wallet_migrations',
       'wallet_migration_challenges','wallet_absorbed_sources',
       'wallet_config','wallet_uid_blocks');
  if v_bad is not null then
    raise exception '094 aborta: tabela de carteira em variante desconhecida: %.', v_bad;
  end if;
  -- Overloads: cada nome que a 094 cria/substitui só pode existir na
  -- assinatura esperada (overload extra seria rota de desvio do cliente).
  select string_agg(p.proname || '(' ||
           pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_bad
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public'
     and p.proname in ('wallet_get','wallet_migration_challenge',
       'wallet_migration_claim','wallet_spend','wallet_credit_server',
       'wallet_statement','gift_send_server','gold_claim',
       'exchange_crystal_gold','gold_daily_get','admin_wallet_snapshots',
       'admin_wallet_quarantine_list','admin_wallet_quarantine_release',
       'admin_wallet_quarantine_reject','admin_grant_claim',
       'admin_panel_snapshots','falou_wallet_apply','falou_wallet_uid','wallet_apply_server',
       'falou_wallet_lock','falou_wallet_banned','falou_lucky_register',
       'falou_lucky_pay_pending','falou_lucky_entitlement',
       'falou_wallet_reconcile_grants','falou_domino_gold_reconcile',
       'falou_domino_gold_reconcile_all','falou_domino_gold_import_trigger',
       'admin_domino_gold_void','falou_my_uid','falou_valid_uid',
       'falou_is_verified_owner','falou_verified_actor_uid')
     and (p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')')
         not in (
       'wallet_get()','wallet_migration_challenge(p_device_hash text)',
       'wallet_migration_claim(p_nonce text, p_declared_crystals bigint, p_declared_gold bigint, p_device_hash text, p_local_ledger_hash text)',
       'wallet_spend(p_currency text, p_amount integer, p_reason text, p_key text)',
       'wallet_credit_server(p_source text, p_ref text)',
       'wallet_statement(p_limit integer)',
       'gift_send_server(p_room_id uuid, p_gift_id text, p_qty integer, p_to_uids bigint[], p_key text)',
       'gift_send_server(p_sender uuid, p_recipient uuid, p_gift_id text, p_room uuid)',
       'wallet_apply_server(p_user uuid, p_currency text, p_amount integer, p_kind text, p_reference text, p_idempotency_key text)',
       'gold_claim(p_source text, p_ref text)',
       'exchange_crystal_gold(p_key text)','gold_daily_get()',
       'admin_wallet_snapshots(p_uids bigint[])',
       'admin_wallet_quarantine_list(p_limit integer)',
       'admin_wallet_quarantine_release(p_uid bigint, p_crystals bigint, p_gold bigint, p_reason text, p_key text)',
       'admin_wallet_quarantine_reject(p_uid bigint, p_reason text)',
       'admin_grant_claim(p_grant_id uuid)',
       'admin_panel_snapshots(p_uids bigint[])',
       'falou_wallet_apply(p_uid bigint, p_currency text, p_delta bigint, p_reason_code text, p_reason_label text, p_key text, p_ref text, p_actor bigint, p_counterparty bigint, p_meta jsonb)',
       'falou_wallet_uid()','falou_wallet_lock(p_uid bigint)',
       'falou_wallet_banned(p_uid bigint)',
       'falou_lucky_register(p_uid bigint, p_gift_id text, p_price integer, p_units integer, p_key text)',
       'falou_lucky_pay_pending(p_uid bigint, p_key text)',
       'falou_lucky_entitlement(p_price integer, p_units integer)',
       'falou_wallet_reconcile_grants(p_uid bigint)',
       'falou_domino_gold_reconcile(p_uid bigint, p_try boolean)',
       'falou_domino_gold_reconcile_all(p_limit integer)',
       'falou_domino_gold_import_trigger()',
       'admin_domino_gold_void(p_match_id uuid, p_epoch integer, p_uid bigint, p_reason text)',
       'falou_my_uid()','falou_valid_uid(p_uid bigint)',
       'falou_is_verified_owner()',
       -- nome REAL do argumento pós-087 é p_max_uid (não p_max):
       -- identity_arguments inclui o nome, allowlist errada abortava
       -- a 094 em produção mesmo com o helper certo de pé.
       'falou_verified_actor_uid(p_max_uid bigint)');
  if v_bad is not null then
    raise exception '094 aborta: overload desconhecido em função da carteira/painel: %.', v_bad;
  end if;
  -- Return types reais das funções substituídas/lidas.
  if pg_get_function_result('public.admin_panel_snapshots(bigint[])'::regprocedure)
       <> 'TABLE(uid bigint, crystals_balance bigint, coins_balance bigint, pending_crystals bigint, owned_frame_ids text[], welcome_claimed boolean)'
     or pg_get_function_result('public.falou_my_uid()'::regprocedure) <> 'bigint'
     or pg_get_function_result('public.falou_valid_uid(bigint)'::regprocedure) <> 'boolean'
     or pg_get_function_result('public.falou_is_verified_owner()'::regprocedure) <> 'boolean'
     or pg_get_function_result('public.falou_verified_actor_uid(bigint)'::regprocedure) <> 'bigint' then
    raise exception '094 aborta: return type divergente (snapshot/helpers). Fingerprint 094 confere.';
  end if;
  -- RPCs legadas REAIS de produção (dump 2026-12-19, md5 pinados):
  -- exchange/gold_claim/gold_daily_get da 055 (TABLE/jsonb, ACL com
  -- service_role — default Supabase), gift_send_server jsonb
  -- (p_sender uuid,...,p_room uuid) e wallet_apply_server jsonb
  -- órfãs pré-054 (search_path=public, ACL só postgres+service_role,
  -- wallet_transactions ausente). wallet_statement ausente.
  -- Só substituídas/dropadas se tupla+md5 forem EXATAMENTE os
  -- conhecidos (estado A) ou os da própria 094 (estado B,
  -- reaplicação). Variante fora disso aborta nomeando a função.
  -- Leitura de tela de assinatura/md5 NÃO é prova (2026-12-22/23:
  -- duas leituras divergentes, banco igual ao dump de 19/12).
  select string_agg(p.proname, ', ') into v_bad
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang
   where n.nspname='public'
     and p.proname in ('exchange_crystal_gold','gold_claim',
       'gift_send_server','wallet_statement','gold_daily_get',
       'wallet_apply_server')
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
         -- Estado A: forma real de produção, md5 pinado do dump 19/12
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
            ('gold_daily_get','',
             'jsonb','v','0cd185bc3ab7c160f5e892f94784c0c2')))
         or
         -- Estado A órfãs pré-054: search_path=public, sem authenticated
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
         -- Estado B: próprias RPCs da 094 (reaplicação/pós-contenção;
         -- authenticated pode estar revogado pelo rollback)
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
             'TABLE(total bigint, crystals bigint, lucky_paid bigint, lucky_pending bigint, lucky_milestone integer, duplicate boolean)','v')))));
  if v_bad is not null then
    raise exception '094 aborta: RPC legada em variante desconhecida (tupla/md5/definer/search_path/grants): %.', v_bad;
  end if;
  -- wallet_transactions é a tabela da órfã pré-054: ausente em
  -- produção; presente = variante desconhecida, aborta.
  if to_regclass('public.wallet_transactions') is not null then
    raise exception '094 aborta: wallet_transactions presente (variante pré-054 viva); reconciliar antes.';
  end if;
  -- Nenhuma outra função pública chama a órfã pelo corpo (pg_depend
  -- não rastreia corpo plpgsql): chamador = rota de cunhagem.
  select string_agg(p.proname, ', ') into v_bad
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname <> 'wallet_apply_server'
     and p.prosrc like '%wallet_apply_server%';
  if v_bad is not null then
    raise exception '094 aborta: função chama wallet_apply_server pelo corpo: %.', v_bad;
  end if;
  -- Dependência de objeto sobre RPC legada: DROP sem CASCADE tem de
  -- ser limpo; dependente desconhecido aborta antes de qualquer escrita.
  select string_agg(distinct p.proname, ', ') into v_bad
    from pg_depend d
    join pg_proc p on p.oid=d.refobjid
    join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and d.refclassid='pg_proc'::regclass
     and p.proname in ('exchange_crystal_gold','gold_claim',
       'gift_send_server','wallet_statement','gold_daily_get',
       'wallet_apply_server')
     and d.deptype in ('n','a')
     and not (d.classid='pg_proc'::regclass and d.objid=p.oid);
  if v_bad is not null then
    raise exception '094 aborta: objeto dependente de RPC legada: %.', v_bad;
  end if;
  -- Policies: só as conhecidas em admin_grants/gifts_log; nenhuma nas
  -- tabelas da carteira (reaplicação inclusive).
  select string_agg(tablename || ':' || policyname, ', ') into v_bad
    from pg_policies
   where schemaname='public'
     and ((tablename='admin_grants' and policyname not in
             ('admin_grants select','admin_grants insert',
              'admin_grants update','admin_grants own select'))
       or (tablename='gifts_log' and policyname not in
             ('gifts_log select','gifts_log insert','public all gifts_log',
              'gifts_log own select'))
       or tablename in ('wallets','wallet_ledger','wallet_migrations',
             'wallet_migration_challenges','wallet_absorbed_sources',
             'wallet_config','wallet_uid_blocks','lucky_progress',
             'lucky_state','gold_claims','checkin_state',
             'domino_gold_credits'));
  if v_bad is not null then
    raise exception '094 aborta: policy desconhecida em superfície da carteira: %.', v_bad;
  end if;
  -- Grants: grantee fora do conjunto conhecido nas tabelas sensíveis.
  select string_agg(distinct table_name || ':' || grantee, ', ') into v_bad
    from information_schema.role_table_grants
   where table_schema='public'
     and table_name in ('admin_grants','gifts_log','wallets','wallet_ledger',
       'wallet_migrations','wallet_config','wallet_uid_blocks',
       'gold_claims','domino_gold_credits','welcome_claims','invites',
       'invite_chests')
     and grantee not in ('anon','authenticated','service_role','postgres','PUBLIC');
  if v_bad is not null then
    raise exception '094 aborta: grant para papel desconhecido: %.', v_bad;
  end if;
  -- Tabelas-prova do crédito (fiscal 80): welcome_claims/invites/
  -- invite_chests são a PROVA que wallet_credit_server lê p/ cunhar
  -- 1.000/1.000/baús. Escrita do cliente nelas = forjar a prova.
  -- Fail-closed: RLS desligada ou policy de escrita (INSERT/UPDATE/
  -- DELETE/ALL) p/ public/anon/authenticated aborta; grant de
  -- COLUNA de escrita p/ cliente também (revoke de tabela não o
  -- alcança). Grant de TABELA de escrita não aborta sozinho: é o
  -- default do Supabase e, com RLS ligada e sem policy de escrita,
  -- já não escreve — a 094 revoga e a pós-condição prova que caiu.
  select string_agg(tbl, ', ') into v_bad
    from unnest(array['welcome_claims','invites','invite_chests']) as tbl
   where to_regclass('public.' || tbl) is not null
     and not (select relrowsecurity from pg_class
               where oid = ('public.' || tbl)::regclass);
  if v_bad is not null then
    raise exception '094 aborta: RLS desligada em tabela-prova de crédito: %.', v_bad;
  end if;
  select string_agg(tablename || ':' || policyname || ':' || cmd, ', ')
    into v_bad
    from pg_policies
   where schemaname='public'
     and tablename in ('welcome_claims','invites','invite_chests')
     and cmd in ('INSERT','UPDATE','DELETE','ALL')
     and roles && array['public','anon','authenticated']::name[];
  if v_bad is not null then
    raise exception '094 aborta: policy de escrita do cliente em tabela-prova de crédito: %.', v_bad;
  end if;
  -- (attacl/aclexplode: column_privileges expande grant de tabela
  -- e não distingue; aqui só grant de COLUNA de verdade)
  select string_agg(c.relname || '.' || a.attname || ':'
                    || coalesce(ro.rolname,'PUBLIC') || ':'
                    || x.privilege_type, ', ') into v_bad
    from pg_attribute a
    join pg_class c on c.oid=a.attrelid
    join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(a.attacl) x
    left join pg_roles ro on ro.oid=x.grantee
   where n.nspname='public' and a.attnum > 0 and not a.attisdropped
     and c.relname in ('welcome_claims','invites','invite_chests')
     and x.privilege_type in ('INSERT','UPDATE','REFERENCES')
     and (x.grantee = 0 or ro.rolname in ('anon','authenticated'));
  if v_bad is not null then
    raise exception '094 aborta: grant de coluna de escrita do cliente em tabela-prova de crédito: %.', v_bad;
  end if;
  -- Triggers: allowlist nas tabelas que a 094 toca/observa.
  select string_agg(c.relname || ':' || t.tgname, ', ') into v_bad
    from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and not t.tgisinternal
     and ((c.relname='profiles' and t.tgname not in
             ('falou_protect_profile_identity','falou_owner_no_ban',
              'falou_protect_panel_revocation','falou_protect_staff_columns',
              'falou_clamp_profile','falou_protect_owner_profile',
              'falou_photo_removal_guard','falou_protect_merit_columns',
              'falou_wallet_profile_uid_guard','falou_wallet_profile_uid_move'))
       or (c.relname='admin_grants' and t.tgname not in
             ('falou_protect_admin_grant','falou_grant_panel_guard',
              'falou_wallet_grant_trigger'))
       or (c.relname='gifts_log' and t.tgname not in ('falou_protect_gift'))
       or (c.relname='wallet_ledger' and t.tgname not in
             ('falou_wallet_ledger_immutable'))
       or (c.relname='gold_claims' and t.tgname not in
             ('falou_domino_gold_import'))
       or c.relname in ('wallets','wallet_migrations',
             'wallet_migration_challenges','wallet_absorbed_sources',
             'wallet_config','wallet_uid_blocks','lucky_progress',
             'lucky_state','checkin_state','domino_gold_credits'));
  if v_bad is not null then
    raise exception '094 aborta: trigger desconhecido em superfície da carteira: %.', v_bad;
  end if;
  -- Triggers reais de profiles alheios à carteira, pinados além do
  -- nome: falou_photo_removal_guard (051, foto removida não volta,
  -- before update, tgtype=19) e falou_protect_merit_columns
  -- (053/055, mérito/XP/moldura, before insert or update,
  -- tgtype=23). Regressão: faltavam na allowlist acima e a 094
  -- abortava com os triggers certos de pé em produção. Nome certo
  -- com função/timing divergente, desabilitado ou ausente aborta.
  select string_agg(need.tgname, ', ') into v_bad
    from (values
      ('falou_photo_removal_guard','falou_photo_removal_guard',19),
      ('falou_protect_merit_columns','falou_protect_merit_columns',23)
    ) as need(tgname, proname, tgtype)
   where not exists (
     select 1 from pg_trigger t
       join pg_class c on c.oid=t.tgrelid
       join pg_namespace n on n.oid=c.relnamespace
       join pg_proc p on p.oid=t.tgfoid
       join pg_namespace pn on pn.oid=p.pronamespace
      where n.nspname='public' and c.relname='profiles'
        and pn.nspname='public' and not t.tgisinternal
        and t.tgname=need.tgname and p.proname=need.proname
        and t.tgtype=need.tgtype and t.tgenabled='O');
  if v_bad is not null then
    raise exception '094 aborta: trigger profiles photo/merit ausente ou divergente: %.', v_bad;
  end if;
  -- Carteira pré-existente só se for a própria 094 (reaplicação).
  if to_regclass('public.wallets') is not null then
    if to_regprocedure('public.wallet_migration_claim(text,bigint,bigint,text,text)') is null then
      raise exception '094 aborta: wallets existe sem a 094 (variante 054/desconhecida) — não sobrescrever saldo.';
    end if;
    select pg_get_functiondef('public.wallet_migration_claim(text,bigint,bigint,text,text)'::regprocedure) into v_def;
    if position('094' in v_def) = 0 then
      raise exception '094 aborta: wallet_migration_claim em variante desconhecida.';
    end if;
    -- Colunas da própria carteira conferidas (reaplicação não mascara drift).
    select string_agg(need.tbl || '.' || need.col, ', ') into v_bad
      from (values
        ('wallets','uid'),('wallets','crystals'),('wallets','gold'),
        ('wallets','origin'),('wallet_ledger','idempotency_key'),
        ('wallet_ledger','requested_delta'),('wallet_ledger','meta'),
        ('wallet_migrations','quarantined_crystals'),
        ('wallet_uid_blocks','uid')
      ) as need(tbl, col)
     where not exists (select 1 from information_schema.columns c
                        where c.table_schema='public' and c.table_name=need.tbl
                          and c.column_name=need.col);
    if v_bad is not null then
      raise exception '094 aborta: carteira existente com drift de coluna: %.', v_bad;
    end if;
  end if;
end;
$$;

-- ============ A. Tabelas ============
create table if not exists public.wallet_config (
  id integer primary key check (id = 1),
  activated_at timestamptz not null default now(),
  migration_deadline timestamptz not null default (now() + interval '90 days'),
  receipt_secret text not null default encode(sha256(convert_to(gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex')
);
insert into public.wallet_config (id) values (1) on conflict (id) do nothing;
alter table public.wallet_config enable row level security;
revoke all on public.wallet_config from public, anon, authenticated;

-- UID antigo de reset: bloqueado para herança. Perfil novo reusando
-- o UID é recusado e RPC de carteira não opera nele (dono 1 nunca).
create table if not exists public.wallet_uid_blocks (
  uid bigint primary key,
  new_uid bigint,
  reason text not null default 'reset_uid',
  created_at timestamptz not null default now()
);
alter table public.wallet_uid_blocks enable row level security;
revoke all on public.wallet_uid_blocks from public, anon, authenticated;

create table if not exists public.wallets (
  uid bigint primary key check ((uid between 1 and 50) or uid >= 100000),
  crystals bigint not null default 0 check (crystals >= 0 and crystals <= 10000000),
  gold bigint not null default 0 check (gold >= 0 and gold <= 10000000),
  -- migrated = saldo veio da migração local; new_server = conta
  -- nasceu depois da ativação e o saldo já é do servidor.
  origin text not null check (origin in ('migrated', 'new_server')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.wallets enable row level security;
revoke all on public.wallets from public, anon, authenticated;

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  -- Unicidade COMPOSTA: a mesma string em outra conta não colide nem
  -- envenena; chave de cliente ainda é composta no servidor (c:<uid>:).
  idempotency_key text not null,
  uid bigint not null,
  currency text not null check (currency in ('crystal', 'gold')),
  delta bigint not null check (delta <> 0),
  balance_after bigint not null check (balance_after >= 0 and balance_after <= 10000000),
  reason_code text not null,
  reason_label text not null,
  ref text,
  actor_uid bigint,
  counterparty_uid bigint,
  -- Replay valida TODOS os parâmetros: valor pedido (antes do corte
  -- de teto) + meta da operação (sala/destinatários/pacote/...).
  requested_delta bigint,
  meta jsonb,
  created_at timestamptz not null default now(),
  unique (uid, idempotency_key)
);
create index if not exists wallet_ledger_uid_idx
  on public.wallet_ledger (uid, created_at desc);
create index if not exists wallet_ledger_daily_idx
  on public.wallet_ledger (uid, reason_code, created_at);
alter table public.wallet_ledger enable row level security;
revoke all on public.wallet_ledger from public, anon, authenticated;

-- Ledger imutável: update só troca uid (reset de UID da 091 move as
-- referências); delete nunca. Correção = lançamento compensatório.
create or replace function public.falou_wallet_ledger_immutable()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old bigint;
  v_new bigint;
  v_expected_key text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Extrato da carteira é imutável: correção é lançamento compensatório.'
      using errcode = '42501';
  end if;
  -- Campos econômicos nunca mudam.
  if new.id is distinct from old.id
     or new.currency is distinct from old.currency
     or new.delta is distinct from old.delta
     or new.balance_after is distinct from old.balance_after
     or new.reason_code is distinct from old.reason_code
     or new.reason_label is distinct from old.reason_label
     or new.ref is distinct from old.ref
     or new.requested_delta is distinct from old.requested_delta
     or new.meta is distinct from old.meta
     or new.created_at is distinct from old.created_at then
    raise exception 'Extrato da carteira é imutável: só o UID pode migrar no reset validado.'
      using errcode = '42501';
  end if;
  -- uid/actor/counterparty: só mapeamento de reset de UID antigo
  -- (>= 10.000.000, faixa elegível do painel) para UID novo livre
  -- (100.000..9.999.999), com o perfil antigo ainda presente e sem
  -- perfil/carteira já ocupando o destino por outra conta. Troca
  -- arbitrária (ex.: 100000 -> 100001) é recusada.
  if new.uid is distinct from old.uid then
    v_old := old.uid; v_new := new.uid;
    if v_old < 10000000 or v_new < 100000 or v_new > 9999999
       or exists (select 1 from public.wallet_uid_blocks b where b.uid = v_new)
       or not ((exists (select 1 from public.profiles p where p.uid = v_old)
                 and not exists (select 1 from public.profiles p where p.uid = v_new))
                or exists (select 1 from public.wallet_uid_blocks b
                            where b.uid = v_old and b.new_uid = v_new)) then
      raise exception 'Extrato da carteira é imutável: mapeamento de reset de UID inválido.'
        using errcode = '42501';
    end if;
  end if;
  if new.actor_uid is distinct from old.actor_uid then
    v_old := old.actor_uid; v_new := new.actor_uid;
    if v_old is null or v_new is null or v_old < 10000000
       or v_new < 100000 or v_new > 9999999
       or not ((exists (select 1 from public.profiles p where p.uid = v_old)
                 and not exists (select 1 from public.profiles p where p.uid = v_new))
                or exists (select 1 from public.wallet_uid_blocks b
                            where b.uid = v_old and b.new_uid = v_new)) then
      raise exception 'Extrato da carteira é imutável: mapeamento de reset de UID inválido.'
        using errcode = '42501';
    end if;
  end if;
  if new.counterparty_uid is distinct from old.counterparty_uid then
    v_old := old.counterparty_uid; v_new := new.counterparty_uid;
    if v_old is null or v_new is null or v_old < 10000000
       or v_new < 100000 or v_new > 9999999
       or not ((exists (select 1 from public.profiles p where p.uid = v_old)
                 and not exists (select 1 from public.profiles p where p.uid = v_new))
                or exists (select 1 from public.wallet_uid_blocks b
                            where b.uid = v_old and b.new_uid = v_new)) then
      raise exception 'Extrato da carteira é imutável: mapeamento de reset de UID inválido.'
        using errcode = '42501';
    end if;
  end if;
  -- Chave: só a reescrita exata do reset nas chaves internas com UID
  -- embutido (mesmos padrões do reset do painel), antigo -> novo.
  if new.idempotency_key is distinct from old.idempotency_key then
    v_old := null; v_new := null;
    select (regexp_match(old.idempotency_key,
      '^(?:seed-gold|welcome|invite|fallou-feedback):([0-9]+)$'))[1]::bigint
      into v_old;
    if v_old is null then
      select (regexp_match(old.idempotency_key,
        '^(?:invite-chest|gold-claim|lucky-pending|test-recharge|migration|task-cycle):([0-9]+):'))[1]::bigint
        into v_old;
    end if;
    if v_old is null then
      select (regexp_match(old.idempotency_key,
        '^c:([0-9]+):'))[1]::bigint into v_old;
    end if;
    if v_old is null or v_old < 10000000 then
      raise exception 'Extrato da carteira é imutável: chave só muda no reset validado.'
        using errcode = '42501';
    end if;
    v_expected_key := replace(old.idempotency_key,
                                ':' || v_old::text || ':',
                                ':' || new.uid::text || ':');
    if v_expected_key = old.idempotency_key then
      v_expected_key := regexp_replace(old.idempotency_key,
                                       ':' || v_old::text || '$',
                                       ':' || new.uid::text);
    end if;
    -- Chave composta de cliente: c:<antigo>: -> c:<novo>:
    if v_expected_key = old.idempotency_key then
      v_expected_key := 'c:' || new.uid::text || ':' ||
        substr(old.idempotency_key, length('c:' || v_old::text || ':') + 1);
    end if;
    if new.idempotency_key <> v_expected_key
       or new.uid < 100000 or new.uid > 9999999
       or not (exists (select 1 from public.profiles p where p.uid = v_old)
               or exists (select 1 from public.wallet_uid_blocks b
                           where b.uid = v_old and b.new_uid = new.uid)) then
      raise exception 'Extrato da carteira é imutável: reescrita de chave fora do reset validado.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.falou_wallet_ledger_immutable()
  from public, anon, authenticated;
drop trigger if exists falou_wallet_ledger_immutable on public.wallet_ledger;
create trigger falou_wallet_ledger_immutable
  before update or delete on public.wallet_ledger
  for each row execute function public.falou_wallet_ledger_immutable();

create table if not exists public.wallet_migrations (
  uid bigint primary key,
  device_hash text not null,
  declared_crystals bigint not null check (declared_crystals >= 0),
  declared_gold bigint not null check (declared_gold >= 0),
  credited_crystals bigint not null check (credited_crystals >= 0),
  credited_gold bigint not null check (credited_gold >= 0),
  quarantined_crystals bigint not null default 0 check (quarantined_crystals >= 0),
  quarantined_gold bigint not null default 0 check (quarantined_gold >= 0),
  status text not null check (status in
    ('accepted', 'quarantined_partial', 'quarantined_device',
     'quarantined_deadline', 'resolved')),
  local_ledger_hash text,
  receipt_hash text not null,
  claimed_at timestamptz not null default now(),
  decided_by bigint,
  decided_at timestamptz,
  decision_reason text
);
create index if not exists wallet_migrations_device_idx
  on public.wallet_migrations (device_hash);
alter table public.wallet_migrations enable row level security;
revoke all on public.wallet_migrations from public, anon, authenticated;

create table if not exists public.wallet_migration_challenges (
  id uuid primary key default gen_random_uuid(),
  uid bigint not null,
  device_hash text not null,
  nonce_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists wallet_migration_challenges_uid_idx
  on public.wallet_migration_challenges (uid, created_at desc);
alter table public.wallet_migration_challenges enable row level security;
revoke all on public.wallet_migration_challenges from public, anon, authenticated;

-- Fonte provada já dentro do saldo declarado (não creditar de novo).
create table if not exists public.wallet_absorbed_sources (
  uid bigint not null,
  source text not null,
  ref text not null default '',
  absorbed_at timestamptz not null default now(),
  primary key (uid, source, ref)
);
alter table public.wallet_absorbed_sources enable row level security;
revoke all on public.wallet_absorbed_sources from public, anon, authenticated;

create table if not exists public.lucky_progress (
  uid bigint not null,
  gift_id text not null,
  progress integer not null default 0 check (progress >= 0 and progress < 200),
  primary key (uid, gift_id)
);
alter table public.lucky_progress enable row level security;
revoke all on public.lucky_progress from public, anon, authenticated;

create table if not exists public.lucky_state (
  uid bigint primary key,
  pending bigint not null default 0 check (pending >= 0),
  returned_day date,
  returned_today bigint not null default 0 check (returned_today >= 0)
);
alter table public.lucky_state enable row level security;
revoke all on public.lucky_state from public, anon, authenticated;

-- Pré-existente em produção (formato exato conferido no pré-voo,
-- com o espelho source='domino' da 090): create-if-not-exists é só
-- rede de segurança; o importador NUNCA insere linha 'domino' aqui.
create table if not exists public.gold_claims (
  uid bigint not null,
  claim_day date not null,
  source text not null,
  ref text not null default '',
  amount bigint not null check (amount >= 0),
  requested bigint not null check (requested >= 0),
  created_at timestamptz not null default now(),
  primary key (uid, claim_day, source, ref)
);
alter table public.gold_claims enable row level security;
revoke all on public.gold_claims from public, anon, authenticated;
-- Fila do Dominó fechada p/ cliente + índice parcial da importação.
revoke all on public.domino_gold_credits from public, anon, authenticated;
create index if not exists domino_gold_credits_pending_idx
  on public.domino_gold_credits (uid, claim_day, created_at)
  where wallet_status = 'pending';

create table if not exists public.checkin_state (
  uid bigint primary key,
  streak integer not null default 0 check (streak >= 0),
  last_day date
);
alter table public.checkin_state enable row level security;
revoke all on public.checkin_state from public, anon, authenticated;

-- Reset de UID (painel): o genérico move colunas uid, mas a 094 não
-- confia nisso. Ao trocar profiles.uid: registra bloqueio do antigo,
-- move o que tiver sobrado da carteira e reescreve chaves com UID
-- embutido. Destino já ocupado por outra carteira = aborta o reset.
-- Perfil NOVO reusando UID bloqueado/retirado = recusado (herança).
create or replace function public.falou_wallet_profile_uid_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_retired boolean := false;
begin
  if to_regclass('public.retired_uids') is not null then
    execute 'select exists (select 1 from public.retired_uids where uid = $1)'
      into v_retired using new.uid;
  end if;
  if new.uid <> 1 and (v_retired
     or exists (select 1 from public.wallet_uid_blocks b
                 where b.uid = new.uid)) then
    raise exception 'UID % aposentado/bloqueado: não pode ser reusado por outra conta.', new.uid
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.falou_wallet_profile_uid_guard()
  from public, anon, authenticated;
drop trigger if exists falou_wallet_profile_uid_guard on public.profiles;
create trigger falou_wallet_profile_uid_guard
  before insert on public.profiles
  for each row execute function public.falou_wallet_profile_uid_guard();

create or replace function public.falou_wallet_profile_uid_move()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.uid = new.uid or old.uid = 1 then
    return new;
  end if;
  -- Mesmos advisories do Dominó/importador, UIDs em ordem crescente
  -- (domino-gold depois gold-claims por UID): reset espera a
  -- importação/partida em curso e move pendente+espelho+ledger
  -- juntos; importação posterior no UID antigo não acha pendente.
  perform pg_advisory_xact_lock(
    hashtextextended('domino-gold:' || least(old.uid, new.uid)::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('gold-claims:' || least(old.uid, new.uid)::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('domino-gold:' || greatest(old.uid, new.uid)::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('gold-claims:' || greatest(old.uid, new.uid)::text, 0));
  if exists (select 1 from public.wallets where uid = old.uid)
     and exists (select 1 from public.wallets where uid = new.uid) then
    raise exception 'Reset de UID abortado: destino já tem carteira de outra conta.';
  end if;
  insert into public.wallet_uid_blocks (uid, new_uid, reason)
  values (old.uid, new.uid, 'reset_uid')
  on conflict (uid) do update set new_uid = excluded.new_uid;
  update public.wallets set uid = new.uid where uid = old.uid;
  update public.wallet_migrations set uid = new.uid where uid = old.uid;
  update public.wallet_migration_challenges set uid = new.uid where uid = old.uid;
  update public.wallet_absorbed_sources set uid = new.uid where uid = old.uid;
  update public.lucky_progress set uid = new.uid where uid = old.uid;
  update public.lucky_state set uid = new.uid where uid = old.uid;
  update public.gold_claims set uid = new.uid where uid = old.uid;
  -- Ouro do Dominó acompanha: pendente paga no UID novo (chave do
  -- ledger nasce com o UID novo); pago casa com espelho/ledger já
  -- movidos e a chave gold-claim:<antigo>:domino:... é reescrita
  -- abaixo. Colisão de PK no destino aborta o reset (investigar),
  -- igual carteira ocupada. Se o movedor genérico da 091 já moveu,
  -- este update não acha linha — sem dupla movimentação.
  update public.domino_gold_credits set uid = new.uid where uid = old.uid;
  update public.checkin_state set uid = new.uid where uid = old.uid;
  update public.wallet_ledger set uid = new.uid where uid = old.uid;
  update public.wallet_ledger set actor_uid = new.uid where actor_uid = old.uid;
  update public.wallet_ledger set counterparty_uid = new.uid
   where counterparty_uid = old.uid;
  -- Chaves internas/compostas com UID embutido acompanham o reset,
  -- senão replay pós-reset creditaria/debitaria de novo.
  update public.wallet_ledger
     set idempotency_key = case
       when idempotency_key ~ ('^(seed-gold|welcome|invite|fallou-feedback):'
                                || old.uid::text || '$')
         then regexp_replace(idempotency_key,
                ':' || old.uid::text || '$', ':' || new.uid::text)
       when idempotency_key ~ ('^(invite-chest|gold-claim|lucky-pending|test-recharge|migration|task-cycle):'
                                || old.uid::text || ':')
         then regexp_replace(idempotency_key,
                '^([a-z-]+):' || old.uid::text || ':',
                '\1:' || new.uid::text || ':')
       when idempotency_key ~ ('^c:' || old.uid::text || ':')
         then 'c:' || new.uid::text || ':' ||
              substr(idempotency_key, length('c:' || old.uid::text || ':') + 1)
       else idempotency_key end
   where idempotency_key ~ ('^(seed-gold|welcome|invite|fallou-feedback):'
                             || old.uid::text || '$')
      or idempotency_key ~ ('^(invite-chest|gold-claim|lucky-pending|test-recharge|migration|task-cycle):'
                             || old.uid::text || ':')
      or idempotency_key ~ ('^c:' || old.uid::text || ':');
  return new;
end;
$$;
revoke all on function public.falou_wallet_profile_uid_move()
  from public, anon, authenticated;
drop trigger if exists falou_wallet_profile_uid_move on public.profiles;
create trigger falou_wallet_profile_uid_move
  after update of uid on public.profiles
  for each row execute function public.falou_wallet_profile_uid_move();

-- ============ B. Identidade e núcleo atômico ============
-- UID da sessão: dono verificado = 1; demais pelo vínculo auth_id.
-- Banido vigente não movimenta (migração de banido vai p/ quarentena
-- na RPC de claim, que usa o uid cru sem este bloqueio de gasto).
create or replace function public.falou_wallet_uid()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint;
begin
  if public.falou_is_verified_owner() then
    return 1;
  end if;
  me := public.falou_my_uid();
  if me is null or not public.falou_valid_uid(me) then
    return null;
  end if;
  if me <> 1 and exists (select 1 from public.wallet_uid_blocks b
                          where b.uid = me) then
    return null;
  end if;
  return me;
end;
$$;
revoke all on function public.falou_wallet_uid() from public, anon, authenticated;

-- Chave do cliente NUNCA entra crua no ledger: o servidor compõe
-- c:<uid>:<operação>:<chave>. Assim 'welcome:<vítima>' virando chave
-- de gasto não colide com a fonte interna nem com outra conta.
create or replace function public.falou_wallet_client_key(
  p_uid bigint, p_op text, p_key text)
returns text
language plpgsql
immutable
as $$
begin
  if p_key is null or length(p_key) < 8 or length(p_key) > 160
     or p_key ~ '[[:cntrl:]]' then
    raise exception 'Chave de idempotência inválida.';
  end if;
  return 'c:' || p_uid::text || ':' || p_op || ':' || p_key;
end;
$$;
revoke all on function public.falou_wallet_client_key(bigint, text, text)
  from public, anon, authenticated;

-- Banido vigente; UID 1 (dono) é ISENTO aqui dentro (fiscal 80):
-- ninguém bane o UID 1 em nenhuma camada, mesmo com banned_at
-- gravado por engano/ataque — nenhum chamador precisa lembrar.
create or replace function public.falou_wallet_banned(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid <> 1 and exists (select 1 from public.profiles p
                  where p.uid = p_uid and p.banned_at is not null
                    and (p.banned_until is null or p.banned_until > now()));
$$;
revoke all on function public.falou_wallet_banned(bigint) from public, anon, authenticated;

-- Trava e devolve a carteira; null = ainda não migrou/nasceu.
create or replace function public.falou_wallet_lock(p_uid bigint)
returns public.wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.wallets%rowtype;
begin
  select * into w from public.wallets where uid = p_uid for update;
  if not found then
    return null;
  end if;
  return w;
end;
$$;
revoke all on function public.falou_wallet_lock(bigint) from public, anon, authenticated;

-- Aplica delta com idempotência. Carteira já travada pelo chamador.
-- Crédito corta no teto de saldo registrando só o que entrou;
-- débito sem saldo levanta 'Saldo insuficiente.' (cliente trata).
-- Chave repetida com a MESMA movimentação devolve a prova antiga;
-- com outra movimentação, recusa (não é replay, é reuso).
create or replace function public.falou_wallet_apply(
  p_uid bigint, p_currency text, p_delta bigint,
  p_reason_code text, p_reason_label text, p_key text, p_ref text,
  p_actor bigint default null, p_counterparty bigint default null,
  p_meta jsonb default null
)
returns table (applied boolean, amount bigint, balance bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.wallets%rowtype;
  existing public.wallet_ledger%rowtype;
  current_balance bigint;
  real_delta bigint;
  v_inserted boolean;
begin
  if p_currency not in ('crystal', 'gold') or p_delta is null or p_delta = 0 then
    raise exception 'Movimentação inválida.';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 220 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  -- Namespace imposto: só chave composta de cliente (c:<uid>:...) ou
  -- chave interna conhecida do servidor. Chave crua de cliente nunca
  -- chega aqui (RPCs compõem antes); se chegar, recusa.
  if p_key !~ ('^c:' || p_uid::text || ':[a-z_]+:')
     and p_key !~ '^(welcome|invite|seed-gold|fallou-feedback):[0-9]+$'
     and p_key !~ '^(invite-chest|gold-claim|lucky-pending|test-recharge|migration|task-cycle):[0-9]+:'
     and p_key !~ '^panel:[0-9a-fA-F-]{36}$' then
    raise exception 'Chave de idempotência fora do namespace do servidor.';
  end if;
  -- Concorrência: mesma (conta,chave) serializa ANTES da leitura;
  -- replay concorrente espera e devolve a prova, sem estourar unique.
  perform pg_advisory_xact_lock(
    hashtext('wallet-apply:' || p_uid::text || ':' || p_key));
  select * into w from public.wallets where uid = p_uid for update;
  if not found then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  select * into existing from public.wallet_ledger
   where uid = p_uid and idempotency_key = p_key;
  if found then
    -- Replay valida TODOS os parâmetros, inclusive valor pedido
    -- antes de corte e meta (sala/destinatários/pacote/motivo...).
    if existing.currency <> p_currency
       or existing.reason_code <> p_reason_code
       or existing.reason_label <> left(p_reason_label, 120)
       or coalesce(existing.requested_delta, existing.delta) <> p_delta
       or coalesce(existing.ref, '') <> coalesce(p_ref, '')
       or existing.actor_uid is distinct from p_actor
       or existing.counterparty_uid is distinct from p_counterparty
       or coalesce(existing.meta, 'null'::jsonb)
            is distinct from coalesce(p_meta, 'null'::jsonb) then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    return query select false, existing.delta,
      case when p_currency = 'crystal' then w.crystals else w.gold end;
    return;
  end if;
  current_balance := case when p_currency = 'crystal' then w.crystals else w.gold end;
  if p_delta < 0 and current_balance < -p_delta then
    raise exception 'Saldo insuficiente.' using errcode = 'P0001';
  end if;
  real_delta := case when p_delta > 0
                     then least(p_delta, 10000000 - current_balance)
                     else p_delta end;
  if real_delta = 0 then
    -- Crédito cortado a zero NÃO grava prova nem consome a fonte:
    -- recusa p/ chamador pendurar/recusar sem perder o direito.
    raise exception 'Saldo no teto da carteira: crédito não coube, nada foi creditado.'
      using errcode = 'P0002';
  end if;
  -- Ledger primeiro com on conflict: corrida residual vira replay
  -- validado, nunca erro de unique nem débito duplicado.
  insert into public.wallet_ledger
    (idempotency_key, uid, currency, delta, balance_after,
     reason_code, reason_label, ref, actor_uid, counterparty_uid,
     requested_delta, meta)
  values (p_key, p_uid, p_currency, real_delta,
          current_balance + real_delta,
          p_reason_code, left(p_reason_label, 120), p_ref,
          p_actor, p_counterparty, p_delta, p_meta)
  on conflict (uid, idempotency_key) do nothing
  returning true into v_inserted;
  if v_inserted is null then
    select * into existing from public.wallet_ledger
     where uid = p_uid and idempotency_key = p_key;
    if existing.currency <> p_currency
       or existing.reason_code <> p_reason_code
       or coalesce(existing.requested_delta, existing.delta) <> p_delta
       or coalesce(existing.ref, '') <> coalesce(p_ref, '')
       or coalesce(existing.meta, 'null'::jsonb)
            is distinct from coalesce(p_meta, 'null'::jsonb) then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    return query select false, existing.delta, current_balance;
    return;
  end if;
  if p_currency = 'crystal' then
    update public.wallets
       set crystals = crystals + real_delta, updated_at = now()
     where uid = p_uid returning * into w;
    current_balance := w.crystals;
  else
    update public.wallets
       set gold = gold + real_delta, updated_at = now()
     where uid = p_uid returning * into w;
    current_balance := w.gold;
  end if;
  return query select true, real_delta, current_balance;
end;
$$;
revoke all on function public.falou_wallet_apply(bigint, text, bigint, text, text, text, text, bigint, bigint, jsonb)
  from public, anon, authenticated;

-- Reconcilia entregas pendentes de cristais de UMA conta já migrada.
-- Pendente não estava no saldo local declarado, então credita aqui,
-- uma vez por entrega (chave panel:<id> + claimed_at na mesma tx).
create or replace function public.falou_wallet_reconcile_grants(p_uid bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  r record;
  total bigint := 0;
begin
  if not exists (select 1 from public.wallets where uid = p_uid) then
    return 0;
  end if;
  perform public.falou_wallet_lock(p_uid);
  for g in
    select * from public.admin_grants
     where to_uid = p_uid and kind = 'crystals' and claimed_at is null
       and amount is not null and amount >= 1 and amount <= 10000000
     order by created_at
     for update
  loop
    -- Não cabe inteira no teto: fica pendente (visível no painel),
    -- nunca marca resgatada cortando o valor em silêncio.
    if (select crystals from public.wallets where uid = p_uid)
         + g.amount > 10000000 then
      continue;
    end if;
    select * into r from public.falou_wallet_apply(
      p_uid, 'crystal', g.amount::bigint, 'panel_grant',
      'Cristais do Fallou Oficial', 'panel:' || g.id::text,
      g.id::text, g.created_by, null,
      jsonb_build_object('grant_id', g.id::text, 'amount', g.amount));
    update public.admin_grants set claimed_at = now() where id = g.id;
    if r.applied then
      total := total + greatest(0, r.amount);
    end if;
  end loop;
  return total;
end;
$$;
revoke all on function public.falou_wallet_reconcile_grants(bigint)
  from public, anon, authenticated;

-- Entrega nova de cristais para conta já migrada credita na hora.
-- Para conta não migrada fica pendente (reconcilia na migração) —
-- nunca marca resgatada sem creditar.
create or replace function public.falou_wallet_grant_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'crystals' and new.claimed_at is null
     and exists (select 1 from public.wallets where uid = new.to_uid) then
    perform public.falou_wallet_reconcile_grants(new.to_uid);
  end if;
  return new;
end;
$$;
revoke all on function public.falou_wallet_grant_trigger()
  from public, anon, authenticated;
drop trigger if exists falou_wallet_grant_trigger on public.admin_grants;
create trigger falou_wallet_grant_trigger
  after insert on public.admin_grants
  for each row execute function public.falou_wallet_grant_trigger();

-- ============ B2. Importador do ouro pendente do Dominó (090) ============
-- A 090 já aplicou os tetos (40/dia Dominó + 300/dia geral) e já
-- ESPELHOU cada crédito em gold_claims (source='domino',
-- ref='<match_id>:<epoch>', amount=credited, requested=wanted, no
-- claim_day ORIGINAL). Importar é só LIQUIDAR: pagar 'credited' uma
-- vez na carteira e marcar wallet_status='paid' na MESMA transação.
-- NUNCA inserir gold_claims de novo (duplicaria a contagem do teto
-- do dia original) e NUNCA recortar de novo pelos 300 (o espelho já
-- foi cortado; pagar menos roubaria direito já registrado).
-- Sem carteira/banido/sem perfil/saldo no teto: linha continua
-- 'pending' — criar carteira aqui bloquearia a migração do saldo
-- local declarado ("Saldo já está no servidor") e o perderia.
-- credited=0 terminaliza 'paid' mesmo sem carteira (nada a pagar).
-- Espelho ausente/divergente: NÃO paga e NÃO inventa espelho —
-- fica 'pending' com warning p/ investigar (estado manual/legado).
-- Idempotência tripla na mesma transação: wallet_status='paid' +
-- PK do espelho (conferido, não inserido) + unique (uid,chave) do
-- ledger com chave gold-claim:<uid>:domino:<match_id>:<epoch>
-- (namespace já aceito pelo apply e já reescrito no reset de UID;
-- sem o dia na chave: replay em outro dia não credita de novo).
-- Ordem de locks única: advisory domino-gold:<uid> -> advisory
-- gold-claims:<uid> (os MESMOS hashtextextended da 090 e do
-- gold_claim) -> linha da carteira -> linhas pendentes
-- (FOR UPDATE SKIP LOCKED) -> advisory wallet-apply do apply.
create or replace function public.falou_domino_gold_reconcile(
  p_uid bigint, p_try boolean default false)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.wallets%rowtype;
  d record;
  r record;
  gc public.gold_claims%rowtype;
  v_total bigint := 0;
  v_banned boolean;
  v_profile boolean;
begin
  if p_uid is null then
    return 0;
  end if;
  if p_try then
    if not pg_try_advisory_xact_lock(
        hashtextextended('domino-gold:' || p_uid::text, 0))
       or not pg_try_advisory_xact_lock(
        hashtextextended('gold-claims:' || p_uid::text, 0)) then
      return -1;  -- conta ocupada: varredura pula, próximo lote pega
    end if;
  else
    perform pg_advisory_xact_lock(
      hashtextextended('domino-gold:' || p_uid::text, 0));
    perform pg_advisory_xact_lock(
      hashtextextended('gold-claims:' || p_uid::text, 0));
  end if;
  select * into w from public.wallets where uid = p_uid for update;
  v_profile := exists (select 1 from public.profiles where uid = p_uid);
  v_banned := p_uid <> 1 and public.falou_wallet_banned(p_uid);

  for d in
    select * from public.domino_gold_credits
     where uid = p_uid and wallet_status = 'pending'
     order by claim_day, created_at, match_id, match_epoch
     for update skip locked
  loop
    begin
      -- Espelho da 090 tem de existir e conferir EXATO; sem isso
      -- não paga (pagar sem espelho furaria o teto do dia original;
      -- inserir espelho aqui duplicaria se ele só estiver divergente).
      select * into gc from public.gold_claims
       where uid = p_uid and source = 'domino'
         and ref = d.match_id::text || ':' || d.match_epoch::text;
      if gc.uid is null or gc.claim_day <> d.claim_day
         or gc.amount <> d.credited or gc.requested <> d.wanted then
        raise warning 'domino gold divergente uid % partida % epoca %: espelho gold_claims ausente ou amount/requested/dia nao conferem (credited=% wanted=%); pendente mantido',
          p_uid, d.match_id, d.match_epoch, d.credited, d.wanted;
      elsif d.credited = 0 then
        update public.domino_gold_credits
           set wallet_status = 'paid', wallet_paid_at = now()
         where match_id = d.match_id and match_epoch = d.match_epoch
           and uid = p_uid and wallet_status = 'pending';
      elsif w.uid is null or v_banned or not v_profile then
        -- Sem carteira (não migrou/nasceu), banido vigente ou perfil
        -- sumido: espera. Nunca criar carteira, nunca void sozinho.
        null;
      elsif w.gold + d.credited > 10000000 then
        -- Teto de SALDO adia a linha inteira (não corta, não
        -- terminaliza): quando gastar ouro, a próxima reconciliação
        -- paga inteiro. Linhas menores seguintes ainda podem caber.
        null;
      else
        select * into r from public.falou_wallet_apply(
          p_uid, 'gold', d.credited::bigint, 'domino_gold',
          'Ouro do Dominó',
          'gold-claim:' || p_uid::text || ':domino:'
            || d.match_id::text || ':' || d.match_epoch::text,
          'domino:' || d.match_id::text || ':' || d.match_epoch::text,
          p_uid, null,
          jsonb_build_object('source', 'domino',
            'match_id', d.match_id::text, 'epoch', d.match_epoch,
            'claim_day', d.claim_day::text, 'wanted', d.wanted,
            'credited', d.credited, 'manual_moves', d.manual_moves));
        if r.amount <> d.credited then
          -- Replay de apply parcial antigo (chave já consumida com
          -- corte de saldo) ou corte residual: espelho passa a
          -- registrar só o que entrou (precedente do gold_claim) e
          -- a linha terminaliza — retry repetiria o mesmo replay.
          raise warning 'domino gold parcial uid % partida %: ledger pagou % de %; espelho ajustado',
            p_uid, d.match_id, r.amount, d.credited;
          update public.gold_claims
             set amount = greatest(0, r.amount)
           where uid = p_uid and claim_day = d.claim_day
             and source = 'domino'
             and ref = d.match_id::text || ':' || d.match_epoch::text;
        end if;
        update public.domino_gold_credits
           set wallet_status = 'paid', wallet_paid_at = now()
         where match_id = d.match_id and match_epoch = d.match_epoch
           and uid = p_uid and wallet_status = 'pending';
        if not found then
          raise exception 'domino gold: status mudou durante a importacao.';
        end if;
        if r.applied then
          w.gold := w.gold + r.amount;
          v_total := v_total + r.amount;
        end if;
      end if;
    exception when others then
      -- Uma linha ruim não derruba as outras nem o chamador
      -- (fim de partida/gold_claim/wallet_get): fica 'pending'.
      raise warning 'domino gold adiado uid % partida %: %',
        p_uid, d.match_id, sqlerrm;
      select * into w from public.wallets where uid = p_uid for update;
    end;
  end loop;
  return v_total;
end;
$$;
revoke all on function public.falou_domino_gold_reconcile(bigint, boolean)
  from public, anon, authenticated;

-- Varredura administrativa/oportunista (sem cron presumido): um
-- usuário por vez em ordem de UID, pulando conta ocupada (try-lock
-- evita ciclo com partida multi-jogador). Rodar fora da transação
-- de DDL; cada chamada é uma transação e os locks acumulam até o
-- commit — lotes curtos.
create or replace function public.falou_domino_gold_reconcile_all(
  p_limit integer default 200)
returns table (uid bigint, paid bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid bigint;
  v_paid bigint;
begin
  for v_uid in
    select distinct d.uid from public.domino_gold_credits d
     where d.wallet_status = 'pending' and d.credited > 0
       and exists (select 1 from public.wallets w where w.uid = d.uid)
       and exists (select 1 from public.profiles pf where pf.uid = d.uid)
       and (d.uid = 1 or not public.falou_wallet_banned(d.uid))
     order by d.uid
     limit greatest(1, least(coalesce(p_limit, 200), 1000))
  loop
    v_paid := public.falou_domino_gold_reconcile(v_uid, true);
    if v_paid >= 0 then
      uid := v_uid; paid := v_paid; return next;
    end if;
  end loop;
end;
$$;
revoke all on function public.falou_domino_gold_reconcile_all(integer)
  from public, anon, authenticated;

-- Pagamento imediato: a 090 insere o crédito pendente e DEPOIS o
-- espelho, na mesma transação — o gatilho é no espelho (insert em
-- gold_claims source='domino'), quando os dois já existem. Crédito
-- sem espelho (divergente) não dispara e fica p/ reconciliação.
-- Exceção NUNCA derruba o fim da partida: vira warning e a linha
-- fica 'pending' p/ wallet_get/migração/gold_claim/varredura.
-- Cada partida nova também drena o backlog antigo daquele usuário.
create or replace function public.falou_domino_gold_import_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform public.falou_domino_gold_reconcile(new.uid);
  exception when others then
    raise warning 'domino gold import adiado uid %: %', new.uid, sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.falou_domino_gold_import_trigger()
  from public, anon, authenticated;
drop trigger if exists falou_domino_gold_import on public.gold_claims;
create trigger falou_domino_gold_import
  after insert on public.gold_claims
  for each row when (new.source = 'domino')
  execute function public.falou_domino_gold_import_trigger();

-- Void é decisão manual do UID 1, auditada; pago nunca vira void.
-- Anular zera o amount do espelho na mesma transação (senão o teto
-- de 300 do dia contaria ouro que não existe nem vai existir).
create or replace function public.admin_domino_gold_void(
  p_match_id uuid, p_epoch integer, p_uid bigint, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  d public.domino_gold_credits%rowtype;
begin
  if not public.falou_is_verified_owner() then
    raise exception 'Só o UID 1 anula ouro do Dominó.' using errcode = '42501';
  end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'Motivo obrigatório para anular ouro do Dominó.';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('domino-gold:' || p_uid::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('gold-claims:' || p_uid::text, 0));
  select * into d from public.domino_gold_credits
   where match_id = p_match_id and match_epoch = p_epoch and uid = p_uid
   for update;
  if not found or d.wallet_status <> 'pending' then
    return false;
  end if;
  if exists (select 1 from public.wallet_ledger
              where uid = p_uid
                and idempotency_key = 'gold-claim:' || p_uid::text
                  || ':domino:' || p_match_id::text || ':'
                  || p_epoch::text) then
    raise exception 'Ouro já importado: void recusado (correção é lançamento compensatório).';
  end if;
  update public.domino_gold_credits set wallet_status = 'void'
   where match_id = p_match_id and match_epoch = p_epoch and uid = p_uid;
  update public.gold_claims set amount = 0
   where uid = p_uid and claim_day = d.claim_day and source = 'domino'
     and ref = p_match_id::text || ':' || p_epoch::text;
  perform public.falou_admin_audit(1, 'domino_gold_void', p_uid,
    'Ouro do Dominó anulado: ' || d.credited::text || ' (partida '
      || p_match_id::text || ' época ' || p_epoch::text || ')',
    left(trim(p_reason), 300));
  return true;
end;
$$;
revoke all on function public.admin_domino_gold_void(uuid, integer, bigint, text)
  from public, anon;
grant execute on function public.admin_domino_gold_void(uuid, integer, bigint, text)
  to authenticated;

-- Backfill único (reaplicação idempotente): pendente de reset de UID
-- anterior a esta ponte remapeia pelo bloqueio antigo->novo onde
-- não há colisão de PK (colisão fica p/ decisão manual); zeros
-- antigos com espelho conferindo terminalizam em lote. Pagos NÃO
-- rodam aqui dentro: na 1ª aplicação wallets nasce vazia e segurar
-- lock de todo mundo numa transação de DDL é o pior lugar — quem
-- paga é trigger/wallet_get/migração/gold_claim/varredura.
update public.domino_gold_credits d
   set uid = b.new_uid
  from public.wallet_uid_blocks b
 where d.uid = b.uid and b.new_uid is not null
   and not exists (select 1 from public.domino_gold_credits x
                    where x.match_id = d.match_id
                      and x.match_epoch = d.match_epoch
                      and x.uid = b.new_uid);
update public.domino_gold_credits d
   set wallet_status = 'paid', wallet_paid_at = now()
 where d.wallet_status = 'pending' and d.credited = 0
   and exists (select 1 from public.gold_claims gc
                where gc.uid = d.uid and gc.claim_day = d.claim_day
                  and gc.source = 'domino'
                  and gc.ref = d.match_id::text || ':'
                               || d.match_epoch::text
                  and gc.amount = 0 and gc.requested = d.wanted);

-- Fecha a escrita do cliente nas tabelas-prova (fiscal 80): a
-- pré-condição já abortou RLS desligada/policy de escrita; aqui cai
-- o grant de escrita (default do Supabase) e a pós-condição prova.
-- Leitura direta não muda (RLS sem policy de select já fecha; RPC
-- security definer é quem lê/escreve a prova).
alter table public.welcome_claims enable row level security;
revoke insert, update, delete, truncate, references, trigger
  on public.welcome_claims from public, anon, authenticated;
do $$
begin
  if to_regclass('public.invites') is not null then
    execute 'alter table public.invites enable row level security';
    execute 'revoke insert, update, delete, truncate, references, trigger '
         || 'on public.invites from public, anon, authenticated';
  end if;
  if to_regclass('public.invite_chests') is not null then
    execute 'alter table public.invite_chests enable row level security';
    execute 'revoke insert, update, delete, truncate, references, trigger '
         || 'on public.invite_chests from public, anon, authenticated';
  end if;
end;
$$;

-- Fecha o acesso direto a admin_grants: leitura só da própria
-- entrega (realtime do destinatário), escrita nenhuma pelo cliente.
-- Entrega nasce pela v2 da 091; resgate de cristal é do servidor;
-- moldura o cliente lê a própria e aplica posse local (claim de
-- moldura continua pela RPC abaixo, nunca UPDATE direto).
alter table public.admin_grants enable row level security;
drop policy if exists "admin_grants select" on public.admin_grants;
drop policy if exists "admin_grants insert" on public.admin_grants;
drop policy if exists "admin_grants update" on public.admin_grants;
drop policy if exists "admin_grants own select" on public.admin_grants;
create policy "admin_grants own select" on public.admin_grants
  for select to authenticated
  using (to_uid = public.falou_my_uid()
         or (to_uid = 1 and public.falou_is_verified_owner()));
revoke insert, update, delete on public.admin_grants from public, anon, authenticated;
revoke select on public.admin_grants from public, anon;
grant select on public.admin_grants to authenticated;
-- A policy acima roda como quem consulta: sem este grant a leitura
-- da própria entrega quebraria (helper só diz se o chamador é o dono).
grant execute on function public.falou_is_verified_owner() to authenticated;

-- Resgate de moldura pendente (posse continua local nesta ponte):
-- marca claimed_at uma vez, só o destinatário, só kind='frame'.
-- Cristal NÃO resgata por aqui (servidor credita; marcar sem
-- creditar perderia a entrega).
create or replace function public.admin_grant_claim(p_grant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  g public.admin_grants%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into g from public.admin_grants where id = p_grant_id for update;
  if not found or g.to_uid <> me then
    return false;
  end if;
  if g.kind = 'crystals' then
    -- Garante o crédito no servidor em vez de só marcar.
    perform public.falou_wallet_reconcile_grants(me);
    return exists (select 1 from public.admin_grants
                    where id = p_grant_id and claimed_at is not null);
  end if;
  if g.claimed_at is not null then
    return false;
  end if;
  update public.admin_grants set claimed_at = now() where id = p_grant_id;
  return true;
end;
$$;
revoke all on function public.admin_grant_claim(uuid) from public, anon;
grant execute on function public.admin_grant_claim(uuid) to authenticated;

-- ============ C. wallet_get: status honesto, nunca 0 inventado ============
-- not_migrated: conta antiga, saldo ainda no aparelho -> NULL.
-- migrated/new_server: saldo real do servidor (+ quarentena).
-- Conta criada depois da ativação nasce no servidor (1.000 ouros
-- iniciais, 0 cristais — baú de boas-vindas credita pela fonte).
create or replace function public.wallet_get()
returns table (
  status text, crystals bigint, gold bigint,
  quarantined_crystals bigint, quarantined_gold bigint,
  pending_crystals bigint
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  m public.wallet_migrations%rowtype;
  cfg public.wallet_config%rowtype;
  born timestamptz;
  pend bigint;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para ver a carteira.'
      using errcode = '42501';
  end if;
  -- Ouro do Dominó pendente liquida aqui se já há carteira (locks
  -- domino-gold/gold-claims ANTES de qualquer criação de carteira
  -- abaixo: sem ciclo com o trigger do fim de partida). Sem
  -- carteira, só zeros terminalizam — nenhum saldo é inventado e
  -- nenhuma carteira é criada por causa do Dominó.
  perform public.falou_domino_gold_reconcile(me);
  select coalesce(sum(amount), 0) into pend from public.admin_grants
   where to_uid = me and kind = 'crystals' and claimed_at is null;
  select * into w from public.wallets where uid = me;
  if not found then
    select * into cfg from public.wallet_config where id = 1;
    select created_at into born from public.profiles where uid = me;
    if born is not null and born >= cfg.activated_at and me <> 1 then
      insert into public.wallets (uid, crystals, gold, origin)
      values (me, 0, 1000, 'new_server')
      on conflict (uid) do nothing;
      if found then
        insert into public.wallet_ledger
          (idempotency_key, uid, currency, delta, balance_after,
           reason_code, reason_label, ref)
        values ('seed-gold:' || me::text, me, 'gold', 1000, 1000,
                'starting_gold', 'Ouros iniciais', 'seed')
        on conflict (uid, idempotency_key) do nothing;
      end if;
      perform public.falou_wallet_reconcile_grants(me);
      perform public.falou_domino_gold_reconcile(me);
      select * into w from public.wallets where uid = me;
      select coalesce(sum(amount), 0) into pend from public.admin_grants
       where to_uid = me and kind = 'crystals' and claimed_at is null;
    else
      return query select 'not_migrated'::text, null::bigint, null::bigint,
                          0::bigint, 0::bigint, pend;
      return;
    end if;
  end if;
  select * into m from public.wallet_migrations where uid = me;
  return query select
    case when w.origin = 'new_server' then 'new_server' else 'migrated' end,
    w.crystals, w.gold,
    coalesce(m.quarantined_crystals, 0), coalesce(m.quarantined_gold, 0),
    pend;
end;
$$;
revoke all on function public.wallet_get() from public, anon;
grant execute on function public.wallet_get() to authenticated;

-- ============ D. Migração local -> servidor (uma vez por conta) ============
-- Passo 1: desafio. Nonce de uso único (10 min) amarrado a
-- uid+hash do aparelho; só o hash fica no banco. Máx. 5/hora.
create or replace function public.wallet_migration_challenge(p_device_hash text)
returns table (challenge_id uuid, nonce text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  v_nonce text;
  v_id uuid;
  v_exp timestamptz := now() + interval '10 minutes';
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para migrar o saldo.'
      using errcode = '42501';
  end if;
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{32,128}$' then
    raise exception 'Aparelho inválido para a migração.';
  end if;
  if exists (select 1 from public.wallets where uid = me) then
    raise exception 'Saldo já está no servidor: nada para migrar.';
  end if;
  if (select count(*) from public.wallet_migration_challenges
       where uid = me and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Muitas tentativas de migração: espere um pouco e tente de novo.';
  end if;
  update public.wallet_migration_challenges
     set consumed_at = now()
   where uid = me and consumed_at is null;
  v_nonce := encode(sha256(convert_to(
    gen_random_uuid()::text || clock_timestamp()::text || me::text, 'UTF8')), 'hex');
  insert into public.wallet_migration_challenges
    (uid, device_hash, nonce_hash, expires_at)
  values (me, p_device_hash,
          encode(sha256(convert_to(v_nonce, 'UTF8')), 'hex'), v_exp)
  returning id into v_id;
  return query select v_id, v_nonce, v_exp;
end;
$$;
revoke all on function public.wallet_migration_challenge(text) from public, anon;
grant execute on function public.wallet_migration_challenge(text) to authenticated;

-- Passo 2: declaração. Credita até o teto plausível, quarentena o
-- resto, marca fontes provadas absorvidas, reconcilia entregas
-- pendentes e devolve recibo assinado pelo servidor. Repetir
-- depois de migrado devolve o estado atual sem creditar de novo
-- (idempotente por conta, não por chave do cliente).
create or replace function public.wallet_migration_claim(
  p_nonce text,
  p_declared_crystals bigint,
  p_declared_gold bigint,
  p_device_hash text,
  p_local_ledger_hash text default null
)
returns table (
  status text, crystals bigint, gold bigint,
  credited_crystals bigint, credited_gold bigint,
  quarantined_crystals bigint, quarantined_gold bigint,
  pending_credited bigint, receipt_hash text, duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  ch public.wallet_migration_challenges%rowtype;
  cfg public.wallet_config%rowtype;
  m public.wallet_migrations%rowtype;
  w public.wallets%rowtype;
  -- Teto plausível por idade (conservador, excesso em quarentena):
  -- cristal: 5.000 + 5.000/dia de conta, máximo 50.000 automáticos
  -- (recarga de teste no servidor é <= 25.000/dia; declarado acima
  -- disso sem prova espera o UID 1). Ouro: 1.000 iniciais +
  -- 650/dia (300 de ganho + ~350 de troca), máximo 20.000.
  cap_crystals bigint;
  cap_gold bigint;
  account_age_days bigint;
  credit_c bigint;
  credit_g bigint;
  quar_c bigint;
  quar_g bigint;
  st text;
  receipt text;
  pend_credited bigint := 0;
  r record;
begin
  -- Marcador de reaplicação: ponte 094.
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para migrar o saldo.'
      using errcode = '42501';
  end if;
  if p_declared_crystals is null or p_declared_gold is null
     or p_declared_crystals < 0 or p_declared_gold < 0
     or p_declared_crystals > 10000000 or p_declared_gold > 10000000 then
    raise exception 'Saldo declarado inválido (0 a 10.000.000 por moeda).';
  end if;
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{32,128}$' then
    raise exception 'Aparelho inválido para a migração.';
  end if;
  perform pg_advisory_xact_lock(hashtext('wallet-migration:' || me::text));
  -- Locks do Dominó ANTES de criar a carteira: partida terminando
  -- em paralelo ou espera aqui (e o trigger paga depois, com a
  -- carteira já commitada) ou já commitou pendente+espelho (e a
  -- reconciliação no fim desta migração paga). Sem isto: migração
  -- segurando a carteira nova querendo domino-gold x trigger
  -- segurando domino-gold querendo a carteira = deadlock.
  perform pg_advisory_xact_lock(
    hashtextextended('domino-gold:' || me::text, 0));
  perform pg_advisory_xact_lock(
    hashtextextended('gold-claims:' || me::text, 0));
  -- Já migrado: prova atual, sem creditar de novo (outro aparelho
  -- com saldo local divergente NÃO soma — o servidor já é a verdade).
  select * into m from public.wallet_migrations where uid = me;
  if found then
    select * into w from public.wallets where uid = me;
    return query select m.status, w.crystals, w.gold,
      m.credited_crystals, m.credited_gold,
      m.quarantined_crystals, m.quarantined_gold,
      0::bigint, m.receipt_hash, true;
    return;
  end if;
  if exists (select 1 from public.wallets where uid = me) then
    raise exception 'Saldo já está no servidor: nada para migrar.';
  end if;
  select * into ch from public.wallet_migration_challenges
   where uid = me and device_hash = p_device_hash
     and nonce_hash = encode(sha256(convert_to(coalesce(p_nonce, ''), 'UTF8')), 'hex')
     and consumed_at is null and expires_at > now()
   for update;
  if not found then
    raise exception 'Desafio de migração inválido ou vencido: tente de novo.';
  end if;
  update public.wallet_migration_challenges
     set consumed_at = now() where id = ch.id;
  select * into cfg from public.wallet_config where id = 1;
  select greatest(0, floor(extract(epoch from
           (now() - coalesce(p.created_at, now()))) / 86400)::bigint)
    into account_age_days
    from public.profiles p where p.uid = me;
  cap_crystals := least(50000, 5000 + 5000 * coalesce(account_age_days, 0));
  cap_gold := least(20000, 1000 + 650 * coalesce(account_age_days, 0));
  -- Sem hash do extrato local, declaração alta credita menos ainda:
  -- acima de 10.000 cristais/5.000 ouros o resto espera o UID 1.
  if coalesce(p_local_ledger_hash, '') !~ '^[0-9a-f]{64}$' then
    cap_crystals := least(cap_crystals, 10000);
    cap_gold := least(cap_gold, 5000);
  end if;

  if me = 1 and public.falou_is_verified_owner() then
    credit_c := p_declared_crystals;
    credit_g := p_declared_gold;
    st := 'accepted';
  elsif exists (select 1 from public.wallet_migrations
                 where device_hash = p_device_hash and uid <> me) then
    -- Mesmo aparelho já migrou outra conta: nada credita sozinho.
    credit_c := 0; credit_g := 0;
    st := 'quarantined_device';
  elsif now() > cfg.migration_deadline then
    credit_c := 0; credit_g := 0;
    st := 'quarantined_deadline';
  elsif public.falou_wallet_banned(me) then
    credit_c := 0; credit_g := 0;
    st := 'quarantined_device';
  else
    credit_c := least(p_declared_crystals, cap_crystals);
    credit_g := least(p_declared_gold, cap_gold);
    st := case when credit_c < p_declared_crystals
                 or credit_g < p_declared_gold
               then 'quarantined_partial' else 'accepted' end;
  end if;
  quar_c := p_declared_crystals - credit_c;
  quar_g := p_declared_gold - credit_g;

  insert into public.wallets (uid, crystals, gold, origin)
  values (me, 0, 0, 'migrated');
  if credit_c > 0 then
    select * into r from public.falou_wallet_apply(
      me, 'crystal', credit_c, 'migration', 'Saldo migrado do aparelho',
      'migration:' || me::text || ':crystal', p_device_hash, me, null,
      jsonb_build_object('declared_crystals', p_declared_crystals,
                         'declared_gold', p_declared_gold));
    credit_c := greatest(0, r.amount);
  end if;
  if credit_g > 0 then
    select * into r from public.falou_wallet_apply(
      me, 'gold', credit_g, 'migration', 'Saldo migrado do aparelho',
      'migration:' || me::text || ':gold', p_device_hash, me, null,
      jsonb_build_object('declared_crystals', p_declared_crystals,
                         'declared_gold', p_declared_gold));
    credit_g := greatest(0, r.amount);
  end if;
  -- O que o teto de saldo cortou volta para a quarentena declarada.
  quar_c := p_declared_crystals - credit_c;
  quar_g := p_declared_gold - credit_g;
  if st = 'accepted' and (quar_c > 0 or quar_g > 0) then
    st := 'quarantined_partial';
  end if;

  receipt := encode(sha256(convert_to(
    cfg.receipt_secret || '|' || me::text || '|' ||
    p_declared_crystals::text || '|' || p_declared_gold::text || '|' ||
    credit_c::text || '|' || credit_g::text || '|' ||
    quar_c::text || '|' || quar_g::text || '|' || p_device_hash,
    'UTF8')), 'hex');
  insert into public.wallet_migrations
    (uid, device_hash, declared_crystals, declared_gold,
     credited_crystals, credited_gold,
     quarantined_crystals, quarantined_gold, status,
     local_ledger_hash, receipt_hash)
  values (me, p_device_hash, p_declared_crystals, p_declared_gold,
          credit_c, credit_g, quar_c, quar_g, st,
          nullif(left(coalesce(p_local_ledger_hash, ''), 128), ''), receipt);

  -- Fontes provadas já dentro do declarado: absorvidas, sem
  -- crédito duplo depois. (Cliente resgata pendências locais
  -- ANTES de declarar; o que nascer depois credita normal.)
  if exists (select 1 from public.welcome_claims where uid = me) then
    insert into public.wallet_absorbed_sources (uid, source, ref)
    values (me, 'welcome', '') on conflict do nothing;
  end if;
  if to_regclass('public.invites') is not null then
    execute 'insert into public.wallet_absorbed_sources (uid, source, ref) '
         || 'select $1, ''invite'', '''' where exists '
         || '(select 1 from public.invites where invitee_uid = $1) '
         || 'on conflict do nothing' using me;
  end if;
  if to_regclass('public.invite_chests') is not null then
    execute 'insert into public.wallet_absorbed_sources (uid, source, ref) '
         || 'select uid, ''invite_chest'', chest::text '
         || 'from public.invite_chests where uid = $1 '
         || 'on conflict do nothing' using me;
  end if;

  -- Entregas pendentes do painel não estavam no declarado.
  pend_credited := public.falou_wallet_reconcile_grants(me);
  -- Ouro pendente do Dominó também não estava no declarado (saldo
  -- local não o inclui): liquida agora, sem somar em pend_credited
  -- (que é cristal de painel); aparece no gold retornado. Banido/
  -- quarentena de aparelho: carteira existe mas a reconciliação
  -- segura o ouro até desbanir/decidir — pendente não some.
  perform public.falou_domino_gold_reconcile(me);
  select * into w from public.wallets where uid = me;
  return query select st, w.crystals, w.gold, credit_c, credit_g,
    quar_c, quar_g, pend_credited, receipt, false;
end;
$$;
revoke all on function public.wallet_migration_claim(text, bigint, bigint, text, text)
  from public, anon;
grant execute on function public.wallet_migration_claim(text, bigint, bigint, text, text)
  to authenticated;

-- ============ E. Extrato, débito e crédito provado ============
drop function if exists public.wallet_statement(integer);
create or replace function public.wallet_statement(p_limit integer default 50)
returns table (
  id uuid, currency text, delta bigint, reason text,
  balance_after bigint, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para ver o extrato.'
      using errcode = '42501';
  end if;
  return query
    select l.id, l.currency, l.delta, l.reason_label,
           l.balance_after, l.created_at
      from public.wallet_ledger l
     where l.uid = me
     order by l.created_at desc, l.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke all on function public.wallet_statement(integer) from public, anon;
grant execute on function public.wallet_statement(integer) to authenticated;

-- Débito genérico da própria carteira (loja/troca/pet). Motivo do
-- cliente é só rótulo do extrato; valor/teto são validados aqui.
create or replace function public.wallet_spend(
  p_currency text, p_amount integer, p_reason text, p_key text
)
returns table (spent bigint, balance bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para gastar.'
      using errcode = '42501';
  end if;
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: gasto travado.' using errcode = '42501';
  end if;
  if p_currency not in ('crystal', 'gold')
     or p_amount is null or p_amount < 1 or p_amount > 10000000 then
    raise exception 'Valor de gasto inválido.';
  end if;
  perform public.falou_wallet_lock(me);
  select * into r from public.falou_wallet_apply(
    me, p_currency, -p_amount::bigint, 'spend',
    coalesce(nullif(trim(p_reason), ''), 'Gasto'),
    public.falou_wallet_client_key(me, 'spend', p_key), 'spend', me, null,
    jsonb_build_object('currency', p_currency, 'amount', p_amount,
                       'reason', coalesce(nullif(trim(p_reason), ''), 'Gasto')));
  return query select -r.amount, r.balance, not r.applied;
end;
$$;
revoke all on function public.wallet_spend(text, integer, text, text) from public, anon;
grant execute on function public.wallet_spend(text, integer, text, text) to authenticated;

-- Lucky: retorno fixo (mesma conta do cliente), teto 3.000/dia SP.
create or replace function public.falou_lucky_entitlement(p_price integer, p_units integer)
returns bigint
language sql
immutable
as $$
  select (least(greatest(p_units, 0), 200) / 10) * p_price::bigint * 2
       + case when p_units >= 50 then p_price::bigint * 2 else 0 end
       + case when p_units >= 100 then p_price::bigint * 5 else 0 end
       + case when p_units >= 200 then p_price::bigint * 13 else 0 end;
$$;
revoke all on function public.falou_lucky_entitlement(integer, integer)
  from public, anon, authenticated;

create or replace function public.falou_lucky_pay_pending(p_uid bigint, p_key text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.lucky_state%rowtype;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  paid bigint;
  r record;
begin
  perform pg_advisory_xact_lock(hashtext('lucky:' || p_uid::text));
  insert into public.lucky_state (uid) values (p_uid)
  on conflict (uid) do nothing;
  select * into st from public.lucky_state where uid = p_uid for update;
  if st.returned_day is distinct from today then
    st.returned_day := today;
    st.returned_today := 0;
  end if;
  paid := least(st.pending, greatest(0, 3000 - st.returned_today));
  if paid > 0 then
    begin
      select * into r from public.falou_wallet_apply(
        p_uid, 'crystal', paid, 'lucky', 'Retorno fixo Lucky pendente',
        p_key, 'lucky', p_uid, null,
        jsonb_build_object('pending_before', st.pending));
      paid := case when r.applied then greatest(0, r.amount) else 0 end;
    exception when sqlstate 'P0002' then
      paid := 0;  -- saldo no teto: pendura inteiro, não perde
    end;
    st.pending := st.pending - paid;
    st.returned_today := st.returned_today + paid;
  else
    paid := 0;
  end if;
  update public.lucky_state
     set pending = st.pending, returned_day = st.returned_day,
         returned_today = st.returned_today
   where uid = p_uid;
  return paid;
end;
$$;
revoke all on function public.falou_lucky_pay_pending(bigint, text)
  from public, anon, authenticated;

create or replace function public.falou_lucky_register(
  p_uid bigint, p_gift_id text, p_price integer, p_units integer, p_key text
)
returns table (paid bigint, pending bigint, milestone integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.lucky_state%rowtype;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_progress integer;
  left_units integer := p_units;
  step integer;
  due bigint := 0;
  paid_now bigint := 0;
  max_milestone integer := 0;
  m integer;
  r record;
begin
  perform pg_advisory_xact_lock(hashtext('lucky:' || p_uid::text));
  paid_now := public.falou_lucky_pay_pending(p_uid, p_key || ':pending');
  insert into public.lucky_progress (uid, gift_id, progress)
  values (p_uid, p_gift_id, 0) on conflict (uid, gift_id) do nothing;
  select lp.progress into v_progress from public.lucky_progress lp
   where lp.uid = p_uid and lp.gift_id = p_gift_id for update;
  while left_units > 0 loop
    step := least(left_units, 200 - v_progress);
    due := due + public.falou_lucky_entitlement(p_price, v_progress + step)
               - public.falou_lucky_entitlement(p_price, v_progress);
    m := (v_progress / 10) * 10 + 10;
    while m <= v_progress + step loop
      max_milestone := greatest(max_milestone, m);
      m := m + 10;
    end loop;
    v_progress := (v_progress + step) % 200;
    left_units := left_units - step;
  end loop;
  update public.lucky_progress set progress = v_progress
   where uid = p_uid and gift_id = p_gift_id;
  select * into st from public.lucky_state where uid = p_uid for update;
  if st.returned_day is distinct from today then
    st.returned_day := today;
    st.returned_today := 0;
  end if;
  if due > 0 then
    -- Teto diário cheio: NÃO chama apply(0) (desfazia o presente);
    -- o retorno inteiro pendura em pending p/ pagar outro dia.
    if least(due, greatest(0, 3000 - st.returned_today)) > 0 then
      begin
        select * into r from public.falou_wallet_apply(
          p_uid, 'crystal',
          least(due, greatest(0, 3000 - st.returned_today)),
          'lucky', 'Retorno fixo Lucky', p_key || ':lucky', 'lucky',
          p_uid, null,
          jsonb_build_object('gift_id', p_gift_id, 'units', p_units,
                             'due', due));
        paid_now := paid_now + greatest(0, r.amount);
        st.returned_today := st.returned_today + greatest(0, r.amount);
        due := due - greatest(0, r.amount);
      exception when sqlstate 'P0002' then
        null;  -- saldo no teto: pendura, presente fica de pé
      end;
    end if;
  end if;
  st.pending := st.pending + due;
  update public.lucky_state
     set pending = st.pending, returned_day = st.returned_day,
         returned_today = st.returned_today
   where uid = p_uid;
  return query select paid_now, st.pending, max_milestone;
end;
$$;
revoke all on function public.falou_lucky_register(bigint, text, integer, integer, text)
  from public, anon, authenticated;

-- Crédito SÓ de fonte provada no banco. Valor nunca vem do cliente.
-- Fonte absorvida na migração credita 0 (já estava no declarado).
create or replace function public.wallet_credit_server(
  p_source text, p_ref text default null
)
returns table (credited bigint, crystals bigint, gold bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  r record;
  amount bigint := 0;
  key text;
  reason text;
  chest_n integer;
  pack integer;
  nonce text;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  recharged_today bigint;
  first_done boolean;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  -- Banido não credita por nenhuma fonte (fiscal 80; UID 1 isento
  -- dentro de falou_wallet_banned). Prova/pendente não é consumido:
  -- desbanido resgata depois.
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: crédito travado.' using errcode = '42501';
  end if;
  w := public.falou_wallet_lock(me);
  if w.uid is null then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  if p_source in ('welcome', 'invite')
     and coalesce(p_ref, '') <> '' then
    raise exception 'Fonte de crédito com parâmetro inválido.';
  end if;
  if exists (select 1 from public.wallet_absorbed_sources
              where uid = me and source = p_source
                and ref = case when p_source = 'invite_chest'
                               then coalesce(p_ref, '') else '' end) then
    return query select 0::bigint, w.crystals, w.gold, true;
    return;
  end if;

  if p_source = 'welcome' then
    if not exists (select 1 from public.welcome_claims where uid = me) then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    amount := 1000; key := 'welcome:' || me::text;
    reason := 'Baú de boas-vindas';
  elsif p_source = 'invite' then
    if to_regclass('public.invites') is null then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    execute 'select exists (select 1 from public.invites where invitee_uid = $1)'
      into first_done using me;
    if not first_done then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    amount := 1000; key := 'invite:' || me::text;
    reason := 'Convide e Ganhe: convite aceito';
  elsif p_source = 'invite_chest' then
    chest_n := case when p_ref ~ '^[1-7]$' then p_ref::integer else null end;
    amount := case chest_n
      when 1 then 200 when 3 then 500 when 6 then 2000 when 7 then 3000
      else 0 end;
    if amount = 0 or to_regclass('public.invite_chests') is null then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    execute 'select exists (select 1 from public.invite_chests '
         || 'where uid = $1 and chest = $2)'
      into first_done using me, chest_n;
    if not first_done then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    key := 'invite-chest:' || me::text || ':' || chest_n::text;
    reason := 'Convide e Ganhe: baú ' || chest_n::text;
  elsif p_source = 'panel_grant' then
    if p_ref is null or p_ref !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'Entrega inválida.';
    end if;
    -- Replay valida o parâmetro: a entrega precisa existir, ser do
    -- chamador e ser de cristais (senão não é replay, é sondagem).
    if not exists (select 1 from public.admin_grants g
                    where g.id = p_ref::uuid and g.to_uid = me
                      and g.kind = 'crystals') then
      raise exception 'Entrega inválida para esta conta.' using errcode = '42501';
    end if;
    amount := public.falou_wallet_reconcile_grants(me);
    select * into w from public.wallets where uid = me;
    return query select amount, w.crystals, w.gold, amount = 0;
    return;
  elsif p_source = 'lucky' then
    amount := public.falou_lucky_pay_pending(
      me, 'lucky-pending:' || me::text || ':' ||
          floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text);
    select * into w from public.wallets where uid = me;
    return query select amount, w.crystals, w.gold, amount = 0;
    return;
  elsif p_source = 'task_cycle' then
    -- DESABILITADO (bloqueador 1): não há prova no servidor de que o
    -- ciclo foi cumprido; aceitar a data do cliente cunhava cristal
    -- repetindo datas. Volta só com janela do servidor + teto +
    -- prova registrada no banco. Recusa honesta, nada credita.
    raise exception 'Ciclo de tarefas ainda sem prova no servidor: crédito desabilitado por segurança.'
      using errcode = '42501';
  elsif p_source = 'test_recharge' then
    -- Recarga gratuita da fase de teste (Gabriel, 2026-12-16):
    -- pacote validado, bônus de 20% na primeira, teto diário de
    -- 25.000 cristais/dia para não virar fábrica infinita.
    pack := case when split_part(coalesce(p_ref, ''), ':', 1) ~ '^(100|500|1000|5000)$'
                 then split_part(p_ref, ':', 1)::integer else null end;
    nonce := split_part(coalesce(p_ref, ''), ':', 2);
    if pack is null or nonce !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'Pacote de recarga inválido.';
    end if;
    key := 'test-recharge:' || me::text || ':' || nonce;
    if exists (select 1 from public.wallet_ledger
                where idempotency_key = key and uid = me) then
      -- Replay com pacote diferente usando o mesmo nonce recusa.
      if not exists (select 1 from public.wallet_ledger
                      where idempotency_key = key and uid = me
                        and ref = p_ref
                        and (meta ->> 'pack')::integer = pack) then
        raise exception 'Chave de idempotência reutilizada com outra movimentação.';
      end if;
      return query select 0::bigint, w.crystals, w.gold, true;
      return;
    end if;
    select coalesce(sum(delta), 0) into recharged_today
      from public.wallet_ledger
     where uid = me and reason_code = 'test_recharge'
       and (created_at at time zone 'America/Sao_Paulo')::date = today;
    first_done := exists (select 1 from public.wallet_ledger
                           where uid = me and reason_code = 'test_recharge');
    amount := pack + case when first_done then 0 else floor(pack * 0.2)::bigint end;
    if recharged_today + amount > 25000 then
      raise exception 'Limite de recarga de teste de hoje atingido.';
    end if;
    reason := 'Recarga gratuita de teste';
  else
    raise exception 'Fonte de crédito inválida.';
  end if;

  select * into r from public.falou_wallet_apply(
    me, 'crystal', amount, p_source, reason, key, p_ref, me, null,
    jsonb_build_object('source', p_source, 'ref', p_ref,
                       'amount', amount, 'pack', pack));
  select * into w from public.wallets where uid = me;
  return query select case when r.applied then greatest(0, r.amount) else 0::bigint end,
                      w.crystals, w.gold, not r.applied;
end;
$$;
revoke all on function public.wallet_credit_server(text, text) from public, anon;
grant execute on function public.wallet_credit_server(text, text) to authenticated;

-- ============ F. Presente atômico (débito + registro + Lucky) ============
-- Catálogo/preço/trava são DO SERVIDOR (espelho de gifts.ts em
-- 2026-12-22; presente novo no cliente sem entrar aqui é recusado).
-- Destinatário não ganha cristal: presente é gasto (regra atual).
drop function if exists public.gift_send_server(uuid, uuid, text, uuid);
drop function if exists public.wallet_apply_server(uuid, text, integer, text, text, text);
drop function if exists public.gift_send_server(uuid, text, integer, bigint[], text);
create or replace function public.gift_send_server(
  p_room_id uuid, p_gift_id text, p_qty integer,
  p_to_uids bigint[], p_key text
)
returns table (
  total bigint, crystals bigint,
  lucky_paid bigint, lucky_pending bigint, lucky_milestone integer,
  duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  catalog jsonb := '{
    "rose": [10,0,false,"Rosa"], "heart": [25,0,false,"Coração"],
    "heart-balloon": [35,0,false,"Balão de Coração"],
    "kiss": [40,0,false,"Buquê Apaixonado"],
    "beer": [60,0,false,"Pet DJ da Festa"],
    "cake": [99,0,false,"Estrela do Pet"],
    "pet-cake": [149,0,false,"Bolo do Pet"],
    "crown": [199,0,false,"Diamante"],
    "shooting-star": [249,0,false,"Estrela Cadente"],
    "car": [299,0,false,"Foguete"],
    "crystal-flower": [399,0,false,"Flor de Cristal"],
    "rocket": [499,3,false,"Super Foguete"],
    "popcorn": [499,0,false,"Pipoca de Ouro"],
    "gold-trophy": [599,0,false,"Troféu de Ouro"],
    "diamond": [999,3,false,"Alianças do Pet"],
    "gold-plane": [1499,3,false,"Aviãozinho de Ouro"],
    "castle": [1999,3,false,"Castelo Fallou"],
    "royal-crown": [1999,3,false,"Coroa Real"],
    "lucky-clover": [10,0,true,"Trevo de Cristal"],
    "lucky-star": [50,0,true,"Estrela da Sorte"],
    "lucky-chest": [250,0,true,"Baú Soberano"],
    "pet-yacht": [799,3,false,"Iate do Pet"],
    "neon-limo": [1199,3,false,"Limousine Neon"],
    "gold-helicopter": [1599,3,false,"Helicóptero de Ouro"],
    "pet-island": [2499,3,false,"Ilha do Pet"],
    "sovereign-throne": [2999,5,false,"Trono do Soberano"],
    "fallou-planet": [4999,5,false,"Planeta Fallou"]
  }'::jsonb;
  entry jsonb;
  price integer;
  lock_level integer;
  is_lucky boolean;
  gift_name text;
  recipients bigint[];
  total_amount bigint;
  w public.wallets%rowtype;
  existing public.wallet_ledger%rowtype;
  r record;
  lk record;
  lucky_sum bigint;
  spent_basis bigint;
  wealth_level integer;
  to_uid bigint;
  v_key text;
  v_meta jsonb;
  v_room_ok boolean;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para enviar presente.'
      using errcode = '42501';
  end if;
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: presente travado.' using errcode = '42501';
  end if;
  entry := catalog -> p_gift_id;
  if entry is null then
    raise exception 'Presente fora do catálogo.' using errcode = '42501';
  end if;
  price := (entry ->> 0)::integer;
  lock_level := (entry ->> 1)::integer;
  is_lucky := (entry ->> 2)::boolean;
  gift_name := entry ->> 3;
  if p_qty is null or p_qty < 1 or p_qty > 100 then
    raise exception 'Quantidade inválida.';
  end if;
  select array_agg(distinct u) into recipients
    from unnest(coalesce(p_to_uids, '{}')) as u;
  if recipients is null or cardinality(recipients) < 1
     or cardinality(recipients) > 15
     or cardinality(recipients) <> cardinality(coalesce(p_to_uids, '{}')) then
    raise exception 'Destinatários inválidos.';
  end if;
  if exists (select 1 from unnest(recipients) as u
              where not public.falou_valid_uid(u) or u = me
                 or not exists (select 1 from public.profiles p where p.uid = u)) then
    raise exception 'Destinatário inválido.' using errcode = '42501';
  end if;
  v_key := public.falou_wallet_client_key(me, 'gift', p_key);
  total_amount := price::bigint * p_qty * cardinality(recipients);
  select jsonb_build_object(
           'room_id', p_room_id, 'gift_id', p_gift_id, 'qty', p_qty,
           'recipients', (select jsonb_agg(u order by u)
                            from unnest(recipients) as u),
           'total', total_amount) into v_meta;
  w := public.falou_wallet_lock(me);
  if w.uid is null then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  select * into existing from public.wallet_ledger
   where uid = me and idempotency_key = v_key;
  if found then
    if existing.currency <> 'crystal'
       or existing.reason_code <> 'gift'
       or existing.ref is distinct from p_gift_id
       or coalesce(existing.requested_delta, existing.delta) <> -total_amount
       or coalesce(existing.meta, 'null'::jsonb) is distinct from v_meta then
      raise exception 'Chave de idempotência reutilizada com outro presente.';
    end if;
    select coalesce(sum(delta), 0) into lucky_sum from public.wallet_ledger
     where uid = me
       and idempotency_key in (v_key || ':lucky', v_key || ':pending');
    return query select -existing.delta, w.crystals, lucky_sum,
      coalesce((select pending from public.lucky_state where uid = me), 0),
      0, true;
    return;
  end if;
  if lock_level > 0 then
    select coalesce(-sum(delta), 0) into spent_basis
      from public.wallet_ledger
     where uid = me and currency = 'crystal' and delta < 0
       and reason_code = 'gift';
    -- SÓ ledger: gifts_log histórico era forjável por insert direto
    -- e não prova gasto; não conta para Aristocracia (bloqueador 5).
    wealth_level := 1;
    while spent_basis >= 50 * (wealth_level + 1) * wealth_level loop
      wealth_level := wealth_level + 1;
    end loop;
    if wealth_level < lock_level then
      raise exception 'Presente exclusivo: libera na Aristocracia nível %.', lock_level
        using errcode = '42501';
    end if;
  end if;
  if p_room_id is not null then
    -- Presente de sala só com sala+membros verificáveis no servidor.
    if to_regclass('public.rooms') is null
       or to_regclass('public.room_members') is null then
      raise exception 'Sala não verificável no servidor: presente de sala recusado.'
        using errcode = '42501';
    end if;
    execute 'select exists (select 1 from public.rooms r where r.id = $1 '
         || 'and (r.owner_uid = $2 or exists (select 1 from public.room_members m '
         || 'where m.room_id = r.id and m.uid = $2)) '
         || 'and not exists (select 1 from unnest($3::bigint[]) as u '
         || 'where u <> r.owner_uid and not exists '
         || '(select 1 from public.room_members m2 '
         || 'where m2.room_id = r.id and m2.uid = u)))'
      into v_room_ok using p_room_id, me, recipients;
    if not coalesce(v_room_ok, false) then
      raise exception 'Presente de sala recusado: sala inexistente ou participante fora da sala.'
        using errcode = '42501';
    end if;
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'crystal', -total_amount, 'gift', 'Presente: ' || gift_name,
    v_key, p_gift_id, me, recipients[1], v_meta);
  if p_room_id is not null and to_regclass('public.gifts_log') is not null then
    foreach to_uid in array recipients loop
      execute 'insert into public.gifts_log '
           || '(room_id, from_uid, to_uid, gift_id, amount) '
           || 'values ($1, $2, $3, $4, $5)'
        using p_room_id, me, to_uid, p_gift_id, price * p_qty;
    end loop;
  end if;
  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), v_key);
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        lk.paid, lk.pending, lk.milestone, false;
  else
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        0::bigint, 0::bigint, 0, false;
  end if;
end;
$$;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text)
  from public, anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text)
  to authenticated;

-- Registro de presente sem débito fecha: placar nasce do débito.
-- (Leitura continua como está; só o INSERT direto sai.)
do $$
begin
  if to_regclass('public.gifts_log') is not null then
    execute 'alter table public.gifts_log enable row level security';
    execute 'drop policy if exists "gifts_log insert" on public.gifts_log';
    execute 'drop policy if exists "gifts_log select" on public.gifts_log';
    execute 'drop policy if exists "public all gifts_log" on public.gifts_log';
    execute 'drop policy if exists "gifts_log own select" on public.gifts_log';
    execute 'create policy "gifts_log own select" on public.gifts_log '
         || 'for select to authenticated using (from_uid = public.falou_my_uid() '
         || 'or to_uid = public.falou_my_uid() '
         || 'or (from_uid = 1 and public.falou_is_verified_owner()))';
    execute 'revoke insert, update, delete on public.gifts_log from public, anon, authenticated';
    execute 'revoke select on public.gifts_log from public, anon';
    execute 'grant select on public.gifts_log to authenticated';
  end if;
end;
$$;

-- ============ G. Ouro ganho, troca e dia ============
drop function if exists public.gold_claim(text, text);
create or replace function public.gold_claim(
  p_source text, p_ref text default ''
)
returns table (
  status text, credited bigint, requested bigint, streak integer,
  crystals bigint, gold bigint, earned_today bigint, duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  w public.wallets%rowtype;
  existing public.gold_claims%rowtype;
  cs public.checkin_state%rowtype;
  ref_norm text := coalesce(trim(p_ref), '');
  wanted bigint;
  allowed bigint;
  earned bigint;
  label text;
  new_streak integer := 0;
  r record;
  first_done boolean;
  checkin_gold constant integer[] := array[20, 25, 30, 35, 40, 50, 80];
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar ouros.'
      using errcode = '42501';
  end if;
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: resgate travado.' using errcode = '42501';
  end if;
  if p_source = 'checkin' then
    ref_norm := ''; label := 'Check-in diário';
  elsif p_source = 'task' then
    wanted := case ref_norm
      when 'friends' then 20 when 'party' then 30
      when 'ludo' then 25 when 'tip-live' then 20 end;
    if wanted is null then
      raise exception 'Tarefa inválida.';
    end if;
    label := 'Tarefa: ' || ref_norm;
  elsif p_source = 'treasure' then
    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then
      raise exception 'Sala inválida.';
    end if;
    ref_norm := upper(ref_norm); wanted := 50;
    label := 'Baú do tesouro da sala';
  elsif p_source = 'family_chest' then
    ref_norm := ''; wanted := 30; label := 'Baú da família';
  elsif p_source = 'room_daily' then
    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then
      raise exception 'Sala inválida.';
    end if;
    ref_norm := upper(ref_norm); wanted := 100;
    label := 'Meta diária da sala';
  else
    raise exception 'Fonte de ouro inválida.';
  end if;
  if p_source in ('treasure', 'room_daily') then
    if to_regclass('public.rooms') is null then
      raise exception 'Sala não verificável no servidor: resgate recusado.'
        using errcode = '42501';
    end if;
    execute 'select exists (select 1 from public.rooms where upper(code) = $1)'
      into first_done using ref_norm;
    if not coalesce(first_done, false) then
      raise exception 'Sala inexistente para resgate.' using errcode = '42501';
    end if;
  end if;
  -- Ouro do Dominó pendente liquida ANTES da soma do teto (pago já
  -- estava no espelho gold_claims do dia original; importar não
  -- muda a soma, só o saldo). A reconciliação toma os locks
  -- domino-gold -> gold-claims -> carteira; tomar a carteira antes
  -- inverteria a ordem contra o trigger do fim de partida.
  perform public.falou_domino_gold_reconcile(me);
  -- Lock comum com o Dominó (090): serializa teto geral 300/dia
  -- contra partida terminando ao mesmo tempo (reentrante aqui).
  perform pg_advisory_xact_lock(hashtextextended('gold-claims:' || me::text, 0));
  -- Dia do ganho é o de DEPOIS do lock (clock_timestamp), não o do
  -- início da transação: esperar lock atravessando a meia-noite SP
  -- não empresta teto de ontem.
  today := (clock_timestamp() at time zone 'America/Sao_Paulo')::date;
  w := public.falou_wallet_lock(me);
  if w.uid is null then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  select * into existing from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today
     and gc.source = p_source and gc.ref = ref_norm;
  select coalesce(sum(gc.amount), 0) into earned
    from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today;
  if existing.uid is not null then
    if p_source = 'checkin' then
      select c.streak into new_streak from public.checkin_state c where c.uid = me;
    end if;
    return query select 'already'::text, existing.amount, existing.requested,
      coalesce(new_streak, 0), w.crystals, w.gold, earned, true;
    return;
  end if;
  if p_source = 'checkin' then
    insert into public.checkin_state (uid) values (me)
    on conflict (uid) do nothing;
    select * into cs from public.checkin_state c where c.uid = me for update;
    if cs.last_day = today then
      return query select 'already'::text, 0::bigint, 0::bigint,
        cs.streak, w.crystals, w.gold, earned, true;
      return;
    end if;
    new_streak := case when cs.last_day = today - 1 then cs.streak + 1 else 1 end;
    wanted := checkin_gold[((new_streak - 1) % 7) + 1];
  end if;
  allowed := least(wanted, greatest(0, 300 - earned));
  if allowed <= 0 and p_source <> 'task' then
    return query select 'capped'::text, 0::bigint, wanted,
      case when p_source = 'checkin' then coalesce(cs.streak, 0) else 0 end,
      w.crystals, w.gold, earned, false;
    return;
  end if;
  insert into public.gold_claims (uid, claim_day, source, ref, amount, requested)
  values (me, today, p_source, ref_norm, allowed, wanted);
  if p_source = 'checkin' then
    update public.checkin_state
       set last_day = today, streak = new_streak where uid = me;
  end if;
  if allowed > 0 then
    begin
    select * into r from public.falou_wallet_apply(
      me, 'gold', allowed, 'gold_claim', label,
      'gold-claim:' || me::text || ':' || today::text || ':' ||
        p_source || ':' || ref_norm,
      p_source, me, null,
      jsonb_build_object('source', p_source, 'ref', ref_norm,
                         'day', today::text, 'requested', wanted));
    if r.amount <> allowed then
      update public.gold_claims set amount = greatest(0, r.amount)
       where uid = me and claim_day = today
         and source = p_source and ref = ref_norm;
      allowed := greatest(0, r.amount);
    end if;
    exception when sqlstate 'P0002' then
      update public.gold_claims set amount = 0
       where uid = me and claim_day = today
         and source = p_source and ref = ref_norm;
      allowed := 0;
    end;
  end if;
  select * into w from public.wallets where uid = me;
  return query select 'claimed'::text, allowed, wanted, new_streak,
    w.crystals, w.gold, earned + allowed, false;
end;
$$;
revoke all on function public.gold_claim(text, text) from public, anon;
grant execute on function public.gold_claim(text, text) to authenticated;

-- Troca cristal->ouro: 100 = 70, teto 500 cristais/dia (SP),
-- débito+crédito na mesma transação; ouro no teto recusa ANTES.
drop function if exists public.exchange_crystal_gold(text);
create or replace function public.exchange_crystal_gold(p_key text)
returns table (crystals bigint, gold bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  r record;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  exchanged_today bigint;
  v_key text;
  v_meta jsonb := jsonb_build_object('crystals', 100, 'gold', 70);
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para trocar.'
      using errcode = '42501';
  end if;
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: troca travada.' using errcode = '42501';
  end if;
  w := public.falou_wallet_lock(me);
  if w.uid is null then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  v_key := public.falou_wallet_client_key(me, 'exchange', p_key);
  perform pg_advisory_xact_lock(hashtext('wallet-apply:' || me::text || ':' || v_key));
  if exists (select 1 from public.wallet_ledger
              where uid = me and idempotency_key = v_key) then
    if not exists (select 1 from public.wallet_ledger
                    where uid = me and idempotency_key = v_key
                      and reason_code = 'exchange' and delta = -100
                      and coalesce(meta, 'null'::jsonb) = v_meta)
       or not exists (select 1 from public.wallet_ledger
                    where uid = me and idempotency_key = v_key || ':gold'
                      and reason_code = 'exchange' and delta = 70
                      and coalesce(meta, 'null'::jsonb) = v_meta) then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    return query select w.crystals, w.gold, true;
    return;
  end if;
  select coalesce(-sum(delta), 0) into exchanged_today
    from public.wallet_ledger
   where uid = me and reason_code = 'exchange' and currency = 'crystal'
     and (created_at at time zone 'America/Sao_Paulo')::date = today;
  if exchanged_today + 100 > 500 then
    raise exception 'Limite de troca de hoje atingido.';
  end if;
  if w.gold + 70 > 10000000 then
    raise exception 'Ouro no limite da carteira: troca não feita.';
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'crystal', -100, 'exchange', 'Troca de cristais por ouros',
    v_key, 'exchange', me, null, v_meta);
  select * into r from public.falou_wallet_apply(
    me, 'gold', 70, 'exchange', 'Troca de cristais',
    v_key || ':gold', 'exchange', me, null, v_meta);
  select * into w from public.wallets where uid = me;
  return query select w.crystals, w.gold, false;
end;
$$;
revoke all on function public.exchange_crystal_gold(text) from public, anon;
grant execute on function public.exchange_crystal_gold(text) to authenticated;

drop function if exists public.gold_daily_get();
create function public.gold_daily_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  w public.wallets%rowtype;
  cs public.checkin_state%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into w from public.wallets where uid = me;
  select * into cs from public.checkin_state where uid = me;
  return jsonb_build_object(
    'status', case when w.uid is null then 'not_migrated' else 'migrated' end,
    'gold', w.gold,
    'earned_today', coalesce((select sum(amount) from public.gold_claims
                               where uid = me and claim_day = today), 0),
    -- Dominó já pago está dentro de earned_today (espelho); o
    -- pendente é exposto p/ a UI não prometer saldo que ainda não
    -- caiu (sem carteira/banido/teto de saldo/divergente).
    'domino_pending_gold', coalesce((
      select sum(credited) from public.domino_gold_credits
       where uid = me and wallet_status = 'pending'), 0),
    'domino_today', coalesce((
      select sum(amount) from public.gold_claims
       where uid = me and claim_day = today and source = 'domino'), 0),
    'exchanged_crystals_today', coalesce((
      select -sum(delta) from public.wallet_ledger
       where uid = me and reason_code = 'exchange' and currency = 'crystal'
         and (created_at at time zone 'America/Sao_Paulo')::date = today), 0),
    'checkin', jsonb_build_object(
      'streak', coalesce(cs.streak, 0),
      'claimed_today', coalesce(cs.last_day = today, false))
  );
end;
$$;
revoke all on function public.gold_daily_get() from public, anon;
grant execute on function public.gold_daily_get() to authenticated;

-- ============ H. Painel: saldo real e quarentena (UID 1-3 / só UID 1) ============
-- Mesma assinatura da 091: saldo real quando migrado, NULL honesto
-- quando ainda está no aparelho. Saldo só sai para o UID 1; UID 2/3
-- veem posse, pendência e (na RPC rica) status da migração.
create or replace function public.admin_panel_snapshots(p_uids bigint[])
returns table (
  uid bigint,
  crystals_balance bigint,
  coins_balance bigint,
  pending_crystals bigint,
  owned_frame_ids text[],
  welcome_claimed boolean
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver saldo e posse.'
      using errcode = '42501';
  end if;
  if coalesce(cardinality(p_uids), 0) > 200 then
    raise exception 'Snapshot limitado a 200 UIDs por chamada.';
  end if;
  return query
    select p.uid,
           case when actor_uid = 1 then w.crystals else null end,
           case when actor_uid = 1 then w.gold else null end,
           coalesce((select sum(g.amount)::bigint from public.admin_grants g
                      where g.to_uid = p.uid and g.kind = 'crystals'
                        and g.claimed_at is null), 0),
           coalesce((
             select array_agg(distinct frame_id) from (
               select o.item_id as frame_id from public.owned_items o
                where o.uid = p.uid and o.kind = 'frame'
                  and (o.permanent or o.expires_at > now())
               union
               select g.item_id from public.admin_grants g
                where g.to_uid = p.uid and g.kind = 'frame'
                  and g.claimed_at is null and g.item_id is not null
               union
               select p.equipped_frame where p.equipped_frame is not null
               union
               select wc.frame_id from public.welcome_claims wc
                where wc.uid = p.uid and wc.frame_id is not null
             ) frames
           ), array[]::text[]),
           exists (select 1 from public.welcome_claims wc where wc.uid = p.uid)
      from public.profiles p
      left join public.wallets w on w.uid = p.uid
     where p.uid = any (coalesce(p_uids, array[]::bigint[]))
     limit 60;
end;
$$;
revoke all on function public.admin_panel_snapshots(bigint[]) from public, anon;
grant execute on function public.admin_panel_snapshots(bigint[]) to authenticated;

-- Snapshot rico da carteira para o painel (status/quarentena).
create or replace function public.admin_wallet_snapshots(p_uids bigint[])
returns table (
  uid bigint, status text,
  crystals_balance bigint, gold_balance bigint,
  quarantined_crystals bigint, quarantined_gold bigint,
  pending_crystals bigint, migrated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3).'
      using errcode = '42501';
  end if;
  if coalesce(cardinality(p_uids), 0) > 200 then
    raise exception 'Snapshot limitado a 200 UIDs por chamada.';
  end if;
  return query
    select p.uid,
           case when w.uid is null then 'not_migrated'
                when w.origin = 'new_server' then 'new_server'
                else coalesce(m.status, 'migrated') end,
           case when actor_uid = 1 then w.crystals else null end,
           case when actor_uid = 1 then w.gold else null end,
           case when actor_uid = 1 then coalesce(m.quarantined_crystals, 0) else null end,
           case when actor_uid = 1 then coalesce(m.quarantined_gold, 0) else null end,
           coalesce((select sum(g.amount)::bigint from public.admin_grants g
                      where g.to_uid = p.uid and g.kind = 'crystals'
                        and g.claimed_at is null), 0),
           m.claimed_at
      from public.profiles p
      left join public.wallets w on w.uid = p.uid
      left join public.wallet_migrations m on m.uid = p.uid
     where p.uid = any (coalesce(p_uids, array[]::bigint[]))
     limit 60;
end;
$$;
revoke all on function public.admin_wallet_snapshots(bigint[]) from public, anon;
grant execute on function public.admin_wallet_snapshots(bigint[]) to authenticated;

-- Fila de quarentena: só UID 1 (valores declarados são sensíveis).
create or replace function public.admin_wallet_quarantine_list(p_limit integer default 50)
returns table (
  uid bigint, status text,
  declared_crystals bigint, declared_gold bigint,
  credited_crystals bigint, credited_gold bigint,
  quarantined_crystals bigint, quarantined_gold bigint,
  claimed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
begin
  if actor_uid is null or actor_uid <> 1
     or not public.falou_is_verified_owner() then
    raise exception 'Quarentena da carteira é só do UID 1.' using errcode = '42501';
  end if;
  return query
    select m.uid, m.status, m.declared_crystals, m.declared_gold,
           m.credited_crystals, m.credited_gold,
           m.quarantined_crystals, m.quarantined_gold, m.claimed_at
      from public.wallet_migrations m
     where m.quarantined_crystals > 0 or m.quarantined_gold > 0
     order by m.claimed_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.admin_wallet_quarantine_list(integer) from public, anon;
grant execute on function public.admin_wallet_quarantine_list(integer) to authenticated;

-- Liberar quarentena (total ou parcial), só UID 1, com motivo e
-- chave de idempotência; ledger + auditoria na mesma transação.
create or replace function public.admin_wallet_quarantine_release(
  p_uid bigint, p_crystals bigint, p_gold bigint,
  p_reason text, p_key text
)
returns table (crystals bigint, gold bigint,
               quarantined_crystals bigint, quarantined_gold bigint,
               duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  m public.wallet_migrations%rowtype;
  w public.wallets%rowtype;
  r record;
  clean_reason text := left(trim(coalesce(p_reason, '')), 200);
  v_key text;
  v_meta jsonb;
begin
  if actor_uid is null or actor_uid <> 1
     or not public.falou_is_verified_owner() then
    raise exception 'Liberar quarentena é só do UID 1.' using errcode = '42501';
  end if;
  if clean_reason = '' then
    raise exception 'Motivo é obrigatório para liberar quarentena.';
  end if;
  if p_crystals is null or p_gold is null or p_crystals < 0 or p_gold < 0
     or (p_crystals = 0 and p_gold = 0) then
    raise exception 'Valor de liberação inválido.';
  end if;
  v_key := public.falou_wallet_client_key(p_uid, 'quarantine', p_key);
  v_meta := jsonb_build_object('uid', p_uid, 'crystals', p_crystals,
                               'gold', p_gold, 'reason', clean_reason);
  perform pg_advisory_xact_lock(
    hashtext('wallet-apply:' || p_uid::text || ':' || v_key));
  select * into m from public.wallet_migrations where uid = p_uid for update;
  if not found then
    raise exception 'Conta sem migração/quarentena.';
  end if;
  if exists (select 1 from public.wallet_ledger
              where uid = p_uid
                and idempotency_key in (v_key || ':crystal', v_key || ':gold')) then
    -- Replay só com os MESMOS valores e motivo nas duas pernas.
    if (p_crystals > 0 and not exists (
          select 1 from public.wallet_ledger
           where uid = p_uid and idempotency_key = v_key || ':crystal'
             and delta = p_crystals and ref = clean_reason
             and coalesce(meta, 'null'::jsonb) = v_meta))
       or (p_crystals = 0 and exists (
          select 1 from public.wallet_ledger
           where uid = p_uid and idempotency_key = v_key || ':crystal'))
       or (p_gold > 0 and not exists (
          select 1 from public.wallet_ledger
           where uid = p_uid and idempotency_key = v_key || ':gold'
             and delta = p_gold and ref = clean_reason
             and coalesce(meta, 'null'::jsonb) = v_meta))
       or (p_gold = 0 and exists (
          select 1 from public.wallet_ledger
           where uid = p_uid and idempotency_key = v_key || ':gold')) then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    select * into w from public.wallets where uid = p_uid;
    return query select w.crystals, w.gold,
      m.quarantined_crystals, m.quarantined_gold, true;
    return;
  end if;
  if p_crystals > m.quarantined_crystals or p_gold > m.quarantined_gold then
    raise exception 'Liberação maior que a quarentena.';
  end if;
  perform public.falou_wallet_lock(p_uid);
  if p_crystals > 0 then
    select * into r from public.falou_wallet_apply(
      p_uid, 'crystal', p_crystals, 'quarantine_release',
      'Quarentena liberada pelo Fallou Oficial',
      v_key || ':crystal', clean_reason, 1, null, v_meta);
    if r.amount <> p_crystals then
      raise exception 'Saldo no teto: liberação não coube inteira, nada liberado.';
    end if;
  end if;
  if p_gold > 0 then
    select * into r from public.falou_wallet_apply(
      p_uid, 'gold', p_gold, 'quarantine_release',
      'Quarentena liberada pelo Fallou Oficial',
      v_key || ':gold', clean_reason, 1, null, v_meta);
    if r.amount <> p_gold then
      raise exception 'Saldo no teto: liberação não coube inteira, nada liberado.';
    end if;
  end if;
  update public.wallet_migrations wm
     set quarantined_crystals = wm.quarantined_crystals - p_crystals,
         quarantined_gold = wm.quarantined_gold - p_gold,
         credited_crystals = wm.credited_crystals + p_crystals,
         credited_gold = wm.credited_gold + p_gold,
         status = case when wm.quarantined_crystals - p_crystals = 0
                         and wm.quarantined_gold - p_gold = 0
                       then 'resolved' else wm.status end,
         decided_by = 1, decided_at = now(), decision_reason = clean_reason
   where wm.uid = p_uid
   returning wm.* into m;
  perform public.falou_admin_audit(1, 'wallet_quarantine_release', p_uid,
    'Quarentena liberada: ' || p_crystals::text || ' cristais, ' ||
    p_gold::text || ' ouros', clean_reason);
  select * into w from public.wallets where uid = p_uid;
  return query select w.crystals, w.gold,
    m.quarantined_crystals, m.quarantined_gold, false;
end;
$$;
revoke all on function public.admin_wallet_quarantine_release(bigint, bigint, bigint, text, text)
  from public, anon;
grant execute on function public.admin_wallet_quarantine_release(bigint, bigint, bigint, text, text)
  to authenticated;

-- Recusar o excesso em quarentena (some da fila, fica no registro).
create or replace function public.admin_wallet_quarantine_reject(
  p_uid bigint, p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  m public.wallet_migrations%rowtype;
  clean_reason text := left(trim(coalesce(p_reason, '')), 200);
begin
  if actor_uid is null or actor_uid <> 1
     or not public.falou_is_verified_owner() then
    raise exception 'Recusar quarentena é só do UID 1.' using errcode = '42501';
  end if;
  if clean_reason = '' then
    raise exception 'Motivo é obrigatório para recusar quarentena.';
  end if;
  select * into m from public.wallet_migrations where uid = p_uid for update;
  if not found or (m.quarantined_crystals = 0 and m.quarantined_gold = 0) then
    return false;
  end if;
  update public.wallet_migrations
     set quarantined_crystals = 0, quarantined_gold = 0,
         status = 'resolved', decided_by = 1, decided_at = now(),
         decision_reason = clean_reason
   where uid = p_uid;
  perform public.falou_admin_audit(1, 'wallet_quarantine_reject', p_uid,
    'Quarentena recusada: ' || m.quarantined_crystals::text ||
    ' cristais, ' || m.quarantined_gold::text || ' ouros', clean_reason);
  return true;
end;
$$;
revoke all on function public.admin_wallet_quarantine_reject(bigint, text)
  from public, anon;
grant execute on function public.admin_wallet_quarantine_reject(bigint, text)
  to authenticated;

-- ============ Pós-condições (falha desfaz tudo) ============
do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'public.wallet_get()',
      'public.wallet_migration_challenge(text)',
      'public.wallet_migration_claim(text,bigint,bigint,text,text)',
      'public.wallet_spend(text,integer,text,text)',
      'public.wallet_credit_server(text,text)',
      'public.wallet_statement(integer)',
      'public.gift_send_server(uuid,text,integer,bigint[],text)',
      'public.gold_claim(text,text)',
      'public.exchange_crystal_gold(text)',
      'public.gold_daily_get()',
      'public.admin_wallet_snapshots(bigint[])',
      'public.admin_wallet_quarantine_list(integer)',
      'public.admin_wallet_quarantine_release(bigint,bigint,bigint,text,text)',
      'public.admin_wallet_quarantine_reject(bigint,text)',
      'public.admin_grant_claim(uuid)',
      'public.admin_domino_gold_void(uuid,integer,bigint,text)'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is null then
      raise exception '094 pós-condição: RPC ausente %.', r.sig;
    end if;
    if has_function_privilege('anon', r.sig, 'execute') then
      raise exception '094 pós-condição: anon executa %.', r.sig;
    end if;
    if not has_function_privilege('authenticated', r.sig, 'execute') then
      raise exception '094 pós-condição: authenticated não executa %.', r.sig;
    end if;
  end loop;
  for r in
    select unnest(array['wallets','wallet_ledger','wallet_migrations',
      'wallet_migration_challenges','wallet_absorbed_sources',
      'wallet_config','wallet_uid_blocks','lucky_progress','lucky_state',
      'gold_claims','checkin_state','domino_gold_credits']) as tbl
  loop
    if not (select relrowsecurity from pg_class
             where oid = ('public.' || r.tbl)::regclass) then
      raise exception '094 pós-condição: RLS desligada em %.', r.tbl;
    end if;
    if exists (select 1 from pg_policies
                where schemaname = 'public' and tablename = r.tbl) then
      raise exception '094 pós-condição: política inesperada em %.', r.tbl;
    end if;
    if has_table_privilege('anon', 'public.' || r.tbl, 'select')
       or has_table_privilege('authenticated', 'public.' || r.tbl, 'select') then
      raise exception '094 pós-condição: acesso direto a %.', r.tbl;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.admin_grants', 'update')
     or has_table_privilege('anon', 'public.admin_grants', 'select') then
    raise exception '094 pós-condição: admin_grants ainda aberta.';
  end if;
  -- Policies finais exatas nas superfícies fechadas.
  if exists (select 1 from pg_policies where schemaname='public'
              and tablename='admin_grants'
              and policyname <> 'admin_grants own select')
     or not exists (select 1 from pg_policies where schemaname='public'
              and tablename='admin_grants'
              and policyname='admin_grants own select') then
    raise exception '094 pós-condição: policies de admin_grants divergentes.';
  end if;
  if to_regclass('public.gifts_log') is not null and (
       exists (select 1 from pg_policies where schemaname='public'
                and tablename='gifts_log'
                and policyname <> 'gifts_log own select')
       or has_table_privilege('authenticated', 'public.gifts_log', 'insert')
       or has_table_privilege('anon', 'public.gifts_log', 'select')) then
    raise exception '094 pós-condição: gifts_log ainda aberta.';
  end if;
  -- Tabelas-prova sem escrita do cliente (fiscal 80): RLS ligada,
  -- nenhuma policy de escrita p/ cliente, nenhum privilégio de
  -- escrita (tabela ou via PUBLIC) p/ anon/authenticated.
  for r in
    select unnest(array['welcome_claims','invites','invite_chests']) as tbl
  loop
    if to_regclass('public.' || r.tbl) is not null then
      if not (select relrowsecurity from pg_class
               where oid = ('public.' || r.tbl)::regclass) then
        raise exception '094 pós-condição: RLS desligada em tabela-prova %.', r.tbl;
      end if;
      if exists (select 1 from pg_policies
                  where schemaname='public' and tablename=r.tbl
                    and cmd in ('INSERT','UPDATE','DELETE','ALL')
                    and roles && array['public','anon','authenticated']::name[]) then
        raise exception '094 pós-condição: policy de escrita do cliente em %.', r.tbl;
      end if;
      if has_table_privilege('anon', 'public.' || r.tbl, 'insert')
         or has_table_privilege('anon', 'public.' || r.tbl, 'update')
         or has_table_privilege('anon', 'public.' || r.tbl, 'delete')
         or has_table_privilege('anon', 'public.' || r.tbl, 'truncate')
         or has_table_privilege('authenticated', 'public.' || r.tbl, 'insert')
         or has_table_privilege('authenticated', 'public.' || r.tbl, 'update')
         or has_table_privilege('authenticated', 'public.' || r.tbl, 'delete')
         or has_table_privilege('authenticated', 'public.' || r.tbl, 'truncate') then
        raise exception '094 pós-condição: escrita do cliente ainda aberta em %.', r.tbl;
      end if;
      if exists (select 1 from pg_attribute a
                   cross join lateral aclexplode(a.attacl) x
                   left join pg_roles ro on ro.oid=x.grantee
                  where a.attrelid=('public.' || r.tbl)::regclass
                    and a.attnum > 0 and not a.attisdropped
                    and x.privilege_type in ('INSERT','UPDATE','REFERENCES')
                    and (x.grantee = 0
                         or ro.rolname in ('anon','authenticated'))) then
        raise exception '094 pós-condição: grant de coluna de escrita em %.', r.tbl;
      end if;
    end if;
  end loop;
  -- Triggers da 094 presentes; nenhum desconhecido nas superfícies.
  if (select count(*) from pg_trigger t
        join pg_class c on c.oid=t.tgrelid
        join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and not t.tgisinternal
         and t.tgname in ('falou_wallet_ledger_immutable',
           'falou_wallet_grant_trigger','falou_wallet_profile_uid_guard',
           'falou_wallet_profile_uid_move',
           'falou_domino_gold_import')) <> 5 then
    raise exception '094 pós-condição: trigger da 094 ausente.';
  end if;
  -- Invariante do Dominó: pago sempre tem espelho gold_claims do
  -- mesmo dia (amount pode ser menor só no parcial auditado/void).
  if exists (select 1 from public.domino_gold_credits d
              where d.wallet_status = 'paid'
                and not exists (select 1 from public.gold_claims gc
                                 where gc.uid = d.uid
                                   and gc.claim_day = d.claim_day
                                   and gc.source = 'domino'
                                   and gc.ref = d.match_id::text || ':'
                                                || d.match_epoch::text)) then
    raise exception '094 pós-condição: ouro do Dominó pago sem espelho gold_claims.';
  end if;
  -- Unicidade composta do ledger (não global).
  if not exists (select 1 from pg_constraint
                  where conrelid='public.wallet_ledger'::regclass
                    and contype='u'
                    and pg_get_constraintdef(oid) like '%(uid, idempotency_key)%') then
    raise exception '094 pós-condição: unicidade composta do ledger ausente.';
  end if;
  -- Bloqueadores no corpo final: task_cycle desabilitado,
  -- Aristocracia sem gifts_log, chave composta, Lucky sem delta 0.
  if position('desabilitado por segurança' in
       pg_get_functiondef('public.wallet_credit_server(text,text)'::regprocedure)) = 0
     or position('gifts_log' in
       pg_get_functiondef('public.gift_send_server(uuid,text,integer,bigint[],text)'::regprocedure)) = 0
     or position('sum(amount)' in
       pg_get_functiondef('public.gift_send_server(uuid,text,integer,bigint[],text)'::regprocedure)) > 0 then
    raise exception '094 pós-condição: corpo de RPC divergente do esperado.';
  end if;
  -- Return type do snapshot preservado.
  if pg_get_function_result('public.admin_panel_snapshots(bigint[])'::regprocedure)
       <> 'TABLE(uid bigint, crystals_balance bigint, coins_balance bigint, pending_crystals bigint, owned_frame_ids text[], welcome_claimed boolean)' then
    raise exception '094 pós-condição: return type do snapshot divergente.';
  end if;
  -- Órfã pré-054 morta de vez e gift sem overload legado.
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
              where n.nspname='public' and p.proname='wallet_apply_server')
     or (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='gift_send_server') <> 1 then
    raise exception '094 pós-condição: wallet_apply_server/overload legado sobreviveu.';
  end if;
  -- Helpers internos sem execute de cliente.
  for r in
    select unnest(array[
      'public.falou_wallet_apply(bigint,text,bigint,text,text,text,text,bigint,bigint,jsonb)',
      'public.falou_wallet_client_key(bigint,text,text)',
      'public.falou_wallet_uid()',
      'public.falou_wallet_banned(bigint)',
      'public.falou_wallet_lock(bigint)',
      'public.falou_lucky_register(bigint,text,integer,integer,text)',
      'public.falou_lucky_pay_pending(bigint,text)',
      'public.falou_wallet_reconcile_grants(bigint)',
      'public.falou_domino_gold_reconcile(bigint,boolean)',
      'public.falou_domino_gold_reconcile_all(integer)',
      'public.falou_domino_gold_import_trigger()'
    ]) as sig
  loop
    if has_function_privilege('anon', r.sig, 'execute')
       or has_function_privilege('authenticated', r.sig, 'execute') then
      raise exception '094 pós-condição: helper interno executável: %.', r.sig;
    end if;
  end loop;
end;
$$;

commit;
