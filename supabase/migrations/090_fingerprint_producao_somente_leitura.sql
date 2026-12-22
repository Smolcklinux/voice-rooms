-- Fallou — fingerprint de produção para a 090 (Dominó em duplas)
-- SOMENTE LEITURA: transação read only, sem conteúdo de mensagem,
-- sem e-mail, sem texto de função (só hash md5 da definição).
-- Rodar no SQL Editor depois da 091 e da 092 aplicadas, antes de
-- aprovar, e de novo na mesma sessão imediatamente antes de aplicar
-- a 090. Qualquer divergência do esperado abaixo aborta a
-- aplicação até reconciliar; as precondições da 090 repetem estas
-- checagens e abortam a transação inteira nomeando a coluna/objeto.
--
-- Esperado (produção real pós-091/092, cadeia 061-079 nunca aplicada):
--   * profiles com last_seen + last_seen_at, panel_revoked_at e as
--     colunas legítimas provider/vibe/tags/equipped_bubble/
--     display_tag/photo_removed_at/panel_revoked_by/
--     panel_revoked_reason (presentes em produção, fingerprint
--     2026-12-22 noite — NÃO são proibidas); SEM coins/diamonds
--     (saldo é local; 091 sem economia) — só essas duas abortam.
--   * rooms com legacy_code/has_password/banned_until/ban_reason/
--     banned_by (091); triggers falou_protect_room_legacy_code,
--     falou_protect_room_moderation, room_members_block_banned.
--   * Objetos 091 (admin_audit_log, global_announcements,
--     feedback_messages, feedback_whatsapp_config, retired_uids +
--     RPCs do painel) e 092 (moment_reactions + RPCs de reação).
--   * AUSENTES: wallets, gold_claims, wallet_ledger,
--     economy_wallets, economy_ledger, falou_wallet_*,
--     falou_today_sp e qualquer objeto domino_*.
--   * UID 1 único, sem UID 0, sala do UID 1 não banida.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Veredito rápido: todos os *_ok true e contagens batendo.
select
  to_regprocedure('public.falou_my_uid()') is not null as falou_my_uid_ok,
  to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null as verified_actor_ok,
  to_regprocedure('public.falou_is_verified_owner()') is not null as verified_owner_ok,
  to_regprocedure('public.falou_valid_uid(bigint)') is not null as valid_uid_ok,
  to_regclass('public.admin_audit_log') is not null as obj_091_audit_ok,
  to_regclass('public.global_announcements') is not null as obj_091_anuncios_ok,
  to_regclass('public.retired_uids') is not null as obj_091_retired_ok,
  to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') is not null as rpc_091_grant_ok,
  to_regprocedure('public.admin_ban_room(bigint,integer,text)') is not null as rpc_091_ban_sala_ok,
  to_regprocedure('public.admin_reset_old_uid(bigint,text,bigint)') is not null as rpc_091_reset_ok,
  to_regclass('public.moment_reactions') is not null as obj_092_reacoes_ok,
  to_regprocedure('public.set_moment_reaction(uuid,text)') is not null as rpc_092_set_ok,
  to_regprocedure('public.moment_reaction_counts(uuid[])') is not null as rpc_092_counts_ok,
  to_regclass('public.wallets') is null as sem_wallets_ok,
  to_regclass('public.gold_claims') is null as sem_gold_claims_ok,
  to_regclass('public.wallet_ledger') is null as sem_wallet_ledger_ok,
  to_regclass('public.economy_wallets') is null as sem_economy_wallets_ok,
  to_regclass('public.economy_ledger') is null as sem_economy_ledger_ok,
  to_regprocedure('public.falou_wallet_apply(bigint,text,bigint,text,text,text)') is null as sem_wallet_apply_ok,
  to_regclass('public.domino_matches') is null as domino_ainda_nao_aplicado,
  not exists (select 1 from information_schema.columns
    where table_schema='public' and table_name='profiles'
      and column_name in ('coins','diamonds')) as sem_coins_diamonds_ok,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='profiles'
      and column_name in ('provider','vibe','tags','equipped_bubble',
        'display_tag','last_seen_at','photo_removed_at',
        'panel_revoked_by','panel_revoked_reason')) = 9
    as colunas_perfil_producao_ok,
  (select count(*) from public.profiles where uid = 1) as perfis_uid1_esperado_1,
  (select count(*) from public.profiles where uid = 0) as perfis_uid0_esperado_0,
  (select count(*) from public.profiles) as perfis_total,
  (select count(*) from public.rooms) as salas_total,
  (select count(*) from public.rooms
    where banned_until is not null and banned_until > now()) as salas_banidas_agora,
  (select count(*) from public.rooms
    where owner_uid = 1 and banned_until is not null
      and banned_until > now()) as sala_uid1_banida_esperado_0;

-- 2. Colunas exigidas presentes (esperado: nenhuma linha faltando
--    na comparação; a lista devolvida é a que existe).
select table_name, column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'profiles' and column_name in
          ('uid','auth_id','display_name','avatar_url','avatar_color',
           'pet_id','equipped_frame','banned_at','banned_until',
           'registration_complete','panel_revoked_at','last_seen',
           'provider','vibe','tags','equipped_bubble','display_tag',
           'last_seen_at','photo_removed_at','panel_revoked_by',
           'panel_revoked_reason'))
     or (table_name = 'rooms' and column_name in
          ('id','code','legacy_code','owner_uid','is_public',
           'has_password','banned_until','ban_reason','banned_by'))
     or (table_name = 'room_members' and column_name in ('room_id','uid'))
     or (table_name = 'moment_reactions' and column_name in
          ('post_id','uid','reaction','created_at','updated_at'))
     or (table_name = 'moments_posts' and column_name in ('id','uid')))
 order by table_name, ordinal_position;

-- 3. Colunas proibidas em profiles = SÓ saldo (esperado: ZERO
--    linhas). provider/vibe/tags/equipped_bubble/display_tag/
--    last_seen_at/photo_removed_at/panel_revoked_by/reason existem
--    em produção e aparecem na lista 2, não aqui.
select column_name as coluna_proibida_presente
  from information_schema.columns
 where table_schema = 'public' and table_name = 'profiles'
   and column_name in ('coins','diamonds')
 order by column_name;

-- 4. Tabelas 091/092: existência, RLS, dono (moment_reactions tem
--    policy de select da 092; as da 091, nenhuma).
select c.relname, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) as owner_name
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('profiles','rooms','room_members',
     'admin_audit_log','global_announcements','feedback_messages',
     'feedback_whatsapp_config','retired_uids','moment_reactions',
     'moments_posts','domino_matches','domino_actions',
     'domino_gold_credits','wallets','gold_claims')
 order by c.relname;

select tablename, policyname, permissive, roles, cmd
  from pg_policies
 where schemaname = 'public'
   and tablename in ('admin_audit_log','global_announcements',
     'feedback_messages','feedback_whatsapp_config','retired_uids',
     'moment_reactions')
 order by tablename, policyname;

-- 5. Funções: assinatura, security definer, hash e quem executa.
--    Sem o texto da definição.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef, p.provolatile,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and (p.proname in (
     'falou_my_uid','falou_verified_actor_uid','falou_is_verified_owner',
     'falou_valid_uid','admin_create_grant_v2','admin_decide_report',
     'admin_ban_room','admin_unban_room','admin_reset_old_uid',
     'set_moment_reaction','moment_reaction_counts',
     'falou_wallet_apply','falou_wallet_ensure','falou_today_sp')
     or p.proname like 'domino\_%')
 order by p.proname, args;

-- 6. Triggers de sala (esperado: os três 086/091).
select c.relname as table_name, t.tgname, t.tgenabled,
       md5(pg_get_triggerdef(t.oid)) as trigger_def_md5
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and not t.tgisinternal
   and c.relname in ('rooms','room_members')
 order by c.relname, t.tgname;

-- 7. Realtime não pode alcançar o Dominó (mão nunca viaja por canal;
--    esperado: nenhuma linha domino_*; moment_reactions é da 092).
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and (tablename like 'domino\_%' or tablename = 'moment_reactions')
 order by pubname, tablename;

commit;
