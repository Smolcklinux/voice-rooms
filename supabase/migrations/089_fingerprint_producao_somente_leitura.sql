-- Fallou Chat Voice — fingerprint de produção para a 089
-- SOMENTE LEITURA: transação read only, sem conteúdo de mensagem,
-- sem e-mail, sem texto de função (só hash md5 da definição).
-- Rodar no SQL Editor antes de aprovar e de novo, na mesma sessão,
-- imediatamente antes de aplicar a 089. Qualquer diferença entre as
-- duas leituras, ou variante fora das conhecidas (colunas da 015 com
-- ou sem kind/megaphone_key; políticas 019/029/062/065/075/089;
-- triggers falou_protect_direct_message, falou_protect_dm_kind,
-- falou_rate_dm), aborta a aplicação até reconciliar.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Tabela: RLS, replica identity, dono.
select c.relname, c.relrowsecurity, c.relforcerowsecurity,
       c.relreplident, pg_get_userbyid(c.relowner) as owner_name
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('direct_messages', 'profiles')
 order by c.relname;

-- 2. Colunas de direct_messages e colunas de identidade de profiles.
select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'direct_messages')
        or (table_name = 'profiles'
            and column_name in ('uid', 'email', 'auth_id', 'banned_at',
                                'banned_until', 'panel_revoked_at',
                                'registration_complete')))
 order by table_name, ordinal_position;

-- 3. Políticas vigentes de direct_messages (expressões completas).
select policyname, permissive, roles, cmd, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'direct_messages'
 order by policyname;

-- 4. Grants de tabela e de coluna em direct_messages.
select grantee, privilege_type, is_grantable
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'direct_messages'
 order by grantee, privilege_type;
select grantee, column_name, privilege_type, is_grantable
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'direct_messages'
 order by grantee, column_name, privilege_type;

-- 5. Funções relevantes: assinatura, security definer, hash da
-- definição e quem pode executar. Sem o texto da definição.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef, p.provolatile,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_my_uid', 'falou_uid_linked',
                     'falou_verified_actor_uid',
                     'falou_is_verified_owner', 'falou_valid_uid',
                     'falou_is_complete', 'falou_dm_profile_exists',
                     'falou_protect_direct_message',
                     'falou_protect_dm_kind', 'falou_rate_dm',
                     'admin_clear_official', 'delete_dm_conversation',
                     'delete_my_dm_conversations')
 order by p.proname, args;

-- 6. Triggers em direct_messages.
select tgname, tgenabled, pg_get_triggerdef(oid) as trigger_def
  from pg_trigger
 where tgrelid = 'public.direct_messages'::regclass
   and not tgisinternal
 order by tgname;

-- 7. Realtime: publications que alcançam direct_messages.
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public' and tablename = 'direct_messages'
 order by pubname;
select pubname, puballtables from pg_publication order by pubname;

-- 8. Contagens sem conteúdo: oficial, comum, destinos distintos,
-- perfis por faixa e vínculo. Nenhum texto, nenhum e-mail.
select count(*) as dm_total,
       count(*) filter (where from_uid = 0) as dm_oficial,
       count(*) filter (where from_uid <> 0) as dm_comum,
       count(distinct to_uid) filter (where from_uid = 0)
         as oficial_destinos,
       count(*) filter (where to_uid = 0) as dm_para_zero,
       count(*) filter (where from_uid = 1) as dm_do_uid1
  from public.direct_messages;
select count(*) as perfis_total,
       count(*) filter (where uid = 0) as perfis_uid0,
       count(*) filter (where uid = 1) as perfis_uid1,
       count(*) filter (where uid between 2 and 3) as perfis_uid2_3,
       count(*) filter (where uid between 4 and 50) as perfis_staff,
       count(*) filter (where uid >= 100000) as perfis_comuns,
       count(*) filter (where auth_id is not null) as perfis_vinculados,
       count(*) filter (where auth_id is null) as perfis_sem_vinculo
  from public.profiles;

rollback;
