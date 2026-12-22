-- Fallou — fingerprint de produção para a ponte 091 (painel /pn)
-- SOMENTE LEITURA: transação read only, sem conteúdo de mensagem,
-- sem e-mail, sem número de WhatsApp, sem texto de função (só hash
-- md5 da definição). Rodar no SQL Editor antes de aprovar e de
-- novo, na mesma sessão, imediatamente antes de aplicar a 091.
-- Qualquer diferença entre as duas leituras, ou variante fora das
-- conhecidas (objetos do escopo ausentes ou nas formas 025/069/070/
-- 074/077/081/084/091; base pós-087/086/089), aborta a aplicação
-- até reconciliar. As precondições da 091 repetem estas checagens
-- e abortam a transação inteira em divergência.

begin transaction read only;
set local statement_timeout = '30s';

-- Produção real: wallets/economy_wallets/economy_ledger AUSENTES e profiles SEM coins/diamonds (fingerprint fresco 2026-12-22); saldo local no aparelho, servidor só admin_grants pendentes.
-- 1. Tabelas do escopo + base: existência, RLS, dono.
select c.relname, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) as owner_name
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('profiles','rooms','room_members','admin_grants',
     'reports','owned_items','welcome_claims',
     'admin_audit_log','global_announcements','feedback_messages',
     'feedback_whatsapp_config','retired_uids','direct_messages')
 order by c.relname;

-- 2. Colunas das tabelas do escopo e das colunas tocadas na base.
select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and (table_name in ('admin_audit_log','global_announcements',
          'feedback_messages','feedback_whatsapp_config','retired_uids')
        or (table_name = 'admin_grants'
            and column_name in ('reason','idempotency_key'))
        or (table_name = 'reports'
            and column_name in ('decision_reason','decided_by',
                                'decided_at','punishment_days'))
        or (table_name = 'rooms'
            and column_name in ('legacy_code','banned_until',
                                'ban_reason','banned_by','has_password'))
        or (table_name = 'profiles'
            and column_name in ('uid','email','auth_id','banned_at',
              'banned_until','panel_revoked_at','registration_complete',
              'room_code','pet_id','equipped_frame')))
 order by table_name, ordinal_position;

-- 3. Políticas das tabelas do escopo (esperado: nenhuma) e de
--    direct_messages (089: select/insert/update/delete próprias).
select tablename, policyname, permissive, roles, cmd
  from pg_policies
 where schemaname = 'public'
   and tablename in ('admin_audit_log','global_announcements',
     'feedback_messages','feedback_whatsapp_config','retired_uids',
     'direct_messages')
 order by tablename, policyname;

-- 4. Grants diretos nas tabelas do escopo (esperado pós-091:
--    nenhum para anon/authenticated; pré-091, registrar o que há).
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('admin_audit_log','global_announcements',
     'feedback_messages','feedback_whatsapp_config','retired_uids')
   and grantee in ('anon','authenticated','public')
 order by table_name, grantee, privilege_type;

-- 5. Funções: assinatura, security definer, hash da definição e
--    quem pode executar. Sem o texto da definição.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef, p.provolatile,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'falou_verified_actor_uid','falou_is_verified_owner','falou_my_uid',
     'falou_valid_uid','falou_confirmed_auth_email','admin_set_ban',
     'admin_clear_official','admin_new_room_code','admin_delete_room',
     'admin_room_state','falou_like_escape','falou_admin_audit',
     'admin_panel_snapshots','admin_search_users','admin_create_grant',
     'admin_create_grant_v2','admin_decide_report','admin_set_report_status',
     'admin_panel_record_action','admin_panel_audit',
     'admin_create_announcement','active_announcements',
     'admin_list_announcements','admin_cancel_announcement',
     'submit_feedback','admin_list_feedback',
     'admin_set_feedback_status','admin_set_feedback_whatsapp',
     'admin_ban_room','admin_unban_room','falou_protect_room_moderation',
     'falou_protect_room_legacy_code','falou_block_banned_room_member',
     'falou_uid_ref_columns','falou_uid_ref_count','falou_uid_ref_exists',
     'falou_uid_candidate_free','admin_uid_reset_preview',
     'admin_reset_old_uid','wallet_apply_server','wallet_spend','wallet_claim_gift')
 order by p.proname, args;

-- 6. Triggers em rooms/room_members/profiles (nomes + hash).
select c.relname as table_name, t.tgname, t.tgenabled,
       md5(pg_get_triggerdef(t.oid)) as trigger_def_md5
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and not t.tgisinternal
   and c.relname in ('rooms','room_members','profiles')
 order by c.relname, t.tgname;

-- 7. Índices/constraints das tabelas do escopo e FKs para profiles
--    (adiáveis ou não — a 091 torna adiáveis; registrar antes).
select conname, conrelid::regclass::text as table_name, contype,
       condeferrable, condeferred
  from pg_constraint
 where connamespace = 'public'::regnamespace
   and (conrelid::regclass::text in ('admin_audit_log',
          'global_announcements','feedback_messages',
          'feedback_whatsapp_config','retired_uids')
        or (contype = 'f' and confrelid = 'public.profiles'::regclass))
 order by table_name, conname;

-- 8. Contagens e faixas (sem dado pessoal): UID 1 único, sem UID 0,
--    candidatos a reset, salas banidas, denúncias pendentes.
select
  (select count(*) from public.profiles where uid = 1) as uid1_count,
  (select count(*) from public.profiles where uid = 0) as uid0_count,
  (select count(*) from public.profiles where uid between 2 and 50) as staff_count,
  (select count(*) from public.profiles where uid >= 10000000) as reset_candidates,
  (select count(*) from public.profiles) as profiles_total,
  (select count(*) from public.reports where status = 'pendente') as reports_pending,
  (select count(*) from public.admin_grants where claimed_at is null) as grants_pending,
  (select count(*) from public.rooms) as rooms_total;

-- 9. Sequência de UID (piso e próximo valor, sem consumir).
select last_value, is_called from public.user_uid_seq;

-- 10. Realtime: publications que alcançam as tabelas do escopo
--     (esperado: nenhuma — aviso/feedback/auditoria são só RPC).
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and tablename in ('admin_audit_log','global_announcements',
     'feedback_messages','feedback_whatsapp_config','retired_uids')
 order by pubname, tablename;

commit;
