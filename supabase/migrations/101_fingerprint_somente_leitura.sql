-- Fallou — fingerprint 101 (salas oficiais, SEM horários seed,
-- RECONCILIADA AO SCHEMA REAL de 2026-12-24) SOMENTE LEITURA.
-- Rodar ANTES do backup/loader e de novo DEPOIS. Transação READ
-- ONLY, termina em ROLLBACK. Divergência = abortar nomeando.
--
-- Schema real (CSVs 2026-12-24): rooms 17 colunas SEM seat_count/
-- announcement/live_activity; rooms_owner_uid_key + rooms_code_key
-- + legacy parcial; room_members 7 colunas; sem room_mutes/
-- blacklist/admins/seat_locks; RPCs room_* = 0; atores presentes;
-- profiles 5 (staff 3), rooms 5, códigos 101–103 livres. A 101
-- CRIA seat_count (default 8, 4/8/12/15, oficial 15), announcement
-- (oficial <=500, comum <=100), 12 policies restritivas de fechada
-- e RPCs room_list_public/get_by_code/join/seat_take/seat_leave/
-- leave. Defeitos do fingerprint antigo corrigidos: pronto_101_pre
-- ignorava faltantes/announcement/rpcs (true com faltando=2) e a
-- seção 5 selecionava seat_count ausente pré-101 (erro).
--
-- ESPERADO ANTES: pronto_101_pre=true; uid1=1, uid0=0,
-- donos_1_3_perfis=3, codigos_101_103=0, legacy_101_103=0,
-- owner0_rooms=0, tabelas_oficiais=0, colunas_oficiais_rooms=0,
-- seat_count_announcement_rooms=0, funcoes_oficiais_101=0,
-- rpcs_sala_presentes=0, colunas_obrigatorias_faltando=0,
-- notnull_fora_do_seed=0, atores_ok/pin_helpers_ok/rls_policies_ok/
-- unique_room_members_ok/unicidade_rooms_ok=true,
-- policies_restritivas_101=0.
-- ESPERADO DEPOIS: aplicada_101=true, official_rooms_linhas=3,
-- slots_seed=0, plantao_seed=0, tabelas_oficiais=8,
-- colunas_oficiais_rooms=3, seat_count_announcement_rooms=2,
-- rpcs_sala_presentes=6 (mute/blacklist/stage_remove/admin_set/
-- settings/seat_lock/heartbeat seguem ausentes),
-- policies_restritivas_101=12, seção 5b: 3 fechadas seat 15.
-- Sem e-mail/nome de usuário: contagens e hashes apenas.

begin;
set transaction read only;

-- 0) Meta da sessão
select now() as tirado_em, current_database() as banco,
       current_user as usuario_sql,
       current_setting('transaction_read_only') as somente_leitura,
       version() as versao_postgres;

-- 1) Resumo pré/pós numa linha (gate principal)
select
  (select count(*) from public.profiles where uid = 1) as uid1,
  (select count(*) from public.profiles where uid = 0) as uid0,
  (select count(*) from public.profiles where uid between 1 and 3) as donos_1_3_perfis,
  (select count(*) from public.rooms) as rooms_total,
  (select count(*) from public.rooms where code in ('101','102','103')) as codigos_101_103,
  (select count(*) from public.rooms where owner_uid = 0) as owner0_rooms,
  case when exists (select 1 from information_schema.columns
                     where table_schema='public' and table_name='rooms'
                       and column_name='legacy_code')
       then (select (xpath('/row/c/text()',
                query_to_xml('select count(*) as c from public.rooms '
                             || 'where legacy_code in (''101'',''102'',''103'')',
                             true, false, '')))[1]::text::bigint)
       else -1 end as legacy_101_103,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname in
      ('official_rooms','official_room_schedule_slots',
       'official_room_staff_assignments','support_tickets',
       'support_ticket_messages','official_room_audit_log',
       'official_room_live_state','official_room_moderation_state'))
    as tabelas_oficiais,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='rooms'
      and column_name in ('is_official','official_is_open','official_kind'))
    as colunas_oficiais_rooms,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='rooms'
      and column_name in ('seat_count','announcement'))
    as seat_count_announcement_rooms,
  (select count(distinct p.proname) from pg_proc p
     join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('official_rooms_list','official_rooms_admin_list',
       'official_room_command','official_room_owner_action',
       'official_room_settings_set','official_room_admin_upsert',
       'official_room_live_state','official_slot_upsert',
       'official_slot_delete','official_staff_assign',
       'official_staff_unassign','support_ticket_create',
       'support_ticket_reply','support_ticket_set_status',
       'support_tickets_mine','support_tickets_staff_list',
       'official_audit_list'))
    as funcoes_oficiais_101,
  (select count(*) from (values
      ('rooms','id'),('rooms','owner_uid'),('rooms','code'),('rooms','title'),
      ('rooms','theme'),('rooms','language'),('rooms','vibe'),
      ('rooms','is_public'),('rooms','created_at'),('rooms','updated_at'),
      ('rooms','cover_url'),('rooms','welcome_message'),
      ('rooms','has_password'),('rooms','legacy_code'),
      ('rooms','banned_until'),('rooms','ban_reason'),('rooms','banned_by'),
      ('room_members','id'),('room_members','room_id'),('room_members','uid'),
      ('room_members','display_name'),('room_members','is_speaker'),
      ('room_members','joined_at'),('room_members','seat'),
      ('messages','id'),('messages','room_id'),('messages','uid'),
      ('profiles','uid'),('profiles','email'),('profiles','display_name'),
      ('profiles','auth_id'),('profiles','banned_at'),
      ('profiles','banned_until'),('profiles','panel_revoked_at'),
      ('profiles','last_seen_at'),
      ('reports','id'),('reports','reporter_uid'),('reports','target_uid')
    ) as v(t,c)
    where not exists (select 1 from information_schema.columns ic
                       where ic.table_schema='public'
                         and ic.table_name=v.t and ic.column_name=v.c))
    as colunas_obrigatorias_faltando,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='rooms'
      and is_nullable='NO' and column_default is null
      and coalesce(is_identity,'NO')='NO'
      and coalesce(is_generated,'NEVER')='NEVER'
      and column_name not in ('owner_uid','code','title','is_public',
                              'has_password','theme','language','vibe',
                              'seat_count','announcement',
                              'is_official','official_is_open','official_kind'))
    as notnull_fora_do_seed,
  (to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null
   and to_regprocedure('public.falou_session_uid()') is not null
   and to_regprocedure('public.falou_is_complete(bigint)') is not null)
    as atores_ok,
  (to_regprocedure('public.falou_pin_can_access_room(uuid)') is not null
   and to_regprocedure('public.falou_pin_can_see_room(uuid)') is not null)
    as pin_helpers_ok,
  (select count(distinct p.proname) from pg_proc p
     join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('room_list_public','room_get_by_code','room_join','room_seat_take',
       'room_seat_leave','room_leave','room_mute_set','room_blacklist_set',
       'room_stage_remove','room_admin_set','room_settings_set',
       'room_seat_lock_set','room_heartbeat'))
    as rpcs_sala_presentes,
  (select count(*) from unnest(array['rooms','room_members','messages']) as u(tablename)
    where exists (select 1 from pg_class c
                   join pg_namespace n on n.oid=c.relnamespace
                  where n.nspname='public' and c.relname=u.tablename
                    and c.relrowsecurity)
      and exists (select 1 from pg_policies pol
                   where pol.schemaname='public' and pol.tablename=u.tablename
                     and pol.permissive='PERMISSIVE'
                     and pol.cmd in ('SELECT','ALL'))) = 3
    as rls_policies_ok,
  exists (select 1 from pg_index idx
           join pg_class rel on rel.oid = idx.indrelid
           join pg_namespace nsp on nsp.oid = rel.relnamespace
          where nsp.nspname='public' and rel.relname='room_members'
            and idx.indisunique
            and (select array_agg(att.attname::text order by k.ord)
                   from unnest(idx.indkey) with ordinality as k(attnum, ord)
                   join pg_attribute att
                     on att.attrelid = rel.oid and att.attnum = k.attnum)
                = array['room_id','uid'])
    as unique_room_members_ok,
  (exists (select 1 from pg_constraint con
            join pg_class rel on rel.oid = con.conrelid
            join pg_namespace nsp on nsp.oid = rel.relnamespace
           where nsp.nspname='public' and rel.relname='rooms'
             and con.conname='rooms_owner_uid_key' and con.contype='u'
             and pg_get_constraintdef(con.oid) = 'UNIQUE (owner_uid)')
   and exists (select 1 from pg_indexes
                where schemaname='public' and tablename='rooms'
                  and indexname='rooms_code_key')
   and exists (select 1 from pg_indexes
                where schemaname='public' and tablename='rooms'
                  and indexname='rooms_legacy_code_key'
                  and indexdef like '%UNIQUE%legacy_code%WHERE%legacy_code IS NOT NULL%'))
    as unicidade_rooms_ok,
  (select count(*) from pg_policies
    where schemaname='public'
      and policyname like 'official closed % 101'
      and permissive='RESTRICTIVE') as policies_restritivas_101,
  case when to_regclass('public.official_rooms') is not null
       then (select (xpath('/row/c/text()',
                query_to_xml('select count(*) as c from public.official_rooms',
                             true, false, '')))[1]::text::bigint)
       else -1 end as official_rooms_linhas,
  case when to_regclass('public.official_room_schedule_slots') is not null
       then (select (xpath('/row/c/text()',
                query_to_xml('select count(*) as c '
                             || 'from public.official_room_schedule_slots',
                             true, false, '')))[1]::text::bigint)
       else -1 end as slots_seed,
  case when to_regclass('public.official_room_staff_assignments') is not null
       then (select (xpath('/row/c/text()',
                query_to_xml('select count(*) as c '
                             || 'from public.official_room_staff_assignments',
                             true, false, '')))[1]::text::bigint)
       else -1 end as plantao_seed;

-- 2) Gates: pronto inclui TODAS as pré-condições da migração.
select (
  (select count(*) from public.profiles where uid = 1) = 1
  and (select count(*) from public.profiles where uid = 0) = 0
  and (select count(*) from public.profiles where uid between 1 and 3) = 3
  and (select count(*) from public.rooms where code in ('101','102','103')) = 0
  and (select count(*) from public.rooms where owner_uid = 0) = 0
  and not exists (select 1 from public.rooms
                   where legacy_code in ('101','102','103'))
  and to_regclass('public.official_rooms') is null
  and to_regclass('public.support_tickets') is null
  and to_regclass('public.room_members') is not null
  and to_regclass('public.messages') is not null
  and (select count(*) from information_schema.columns
        where table_schema='public' and table_name='rooms'
          and column_name in ('seat_count','announcement','is_official',
                              'official_is_open','official_kind')) = 0
  and (select count(distinct p.proname) from pg_proc p
        join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname in
         ('room_list_public','room_get_by_code','room_join','room_seat_take',
          'room_seat_leave','room_leave','room_mute_set','room_blacklist_set',
          'room_stage_remove','room_admin_set','room_settings_set',
          'room_seat_lock_set','room_heartbeat',
          'official_rooms_list','official_room_command',
          'official_room_owner_action','support_ticket_create')) = 0
  and not exists (select 1 from pg_policies
                   where schemaname='public'
                     and policyname like 'official closed % 101')
  and to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null
  and to_regprocedure('public.falou_session_uid()') is not null
  and to_regprocedure('public.falou_is_complete(bigint)') is not null
  and to_regprocedure('public.falou_pin_can_access_room(uuid)') is not null
  and to_regprocedure('public.falou_pin_can_see_room(uuid)') is not null
  and (select count(*) from unnest(array['rooms','room_members','messages']) as u(tablename)
        where exists (select 1 from pg_class c
                       join pg_namespace n on n.oid=c.relnamespace
                      where n.nspname='public' and c.relname=u.tablename
                        and c.relrowsecurity)
          and exists (select 1 from pg_policies pol
                       where pol.schemaname='public' and pol.tablename=u.tablename
                         and pol.permissive='PERMISSIVE'
                         and pol.cmd in ('SELECT','ALL'))) = 3
  and exists (select 1 from pg_index idx
               join pg_class rel on rel.oid = idx.indrelid
               join pg_namespace nsp on nsp.oid = rel.relnamespace
              where nsp.nspname='public' and rel.relname='room_members'
                and idx.indisunique
                and (select array_agg(att.attname::text order by k.ord)
                       from unnest(idx.indkey) with ordinality as k(attnum, ord)
                       join pg_attribute att
                         on att.attrelid = rel.oid and att.attnum = k.attnum)
                    = array['room_id','uid'])
  and exists (select 1 from pg_constraint con
               join pg_class rel on rel.oid = con.conrelid
               join pg_namespace nsp on nsp.oid = rel.relnamespace
              where nsp.nspname='public' and rel.relname='rooms'
                and con.conname='rooms_owner_uid_key' and con.contype='u'
                and pg_get_constraintdef(con.oid) = 'UNIQUE (owner_uid)')
) as pronto_101_pre,
(
  to_regclass('public.official_rooms') is not null
  and (select count(*) from public.rooms where owner_uid = 0) = 3
  and (select count(*) from public.rooms where code in ('101','102','103')) = 3
  and (select count(*) from pg_policies
        where schemaname='public'
          and policyname like 'official closed % 101'
          and permissive='RESTRICTIVE') = 12
  and (select count(distinct p.proname) from pg_proc p
        join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname in
         ('room_list_public','room_get_by_code','room_join',
          'room_seat_take','room_seat_leave','room_leave')) = 6
) as aplicada_101;

-- 3) RPCs/atores: assinatura, definer, hash, marcadores, execute.
--    Pré: atores + pin helpers. Pós: + 6 room_* + oficiais.
select p.proname as rpc,
       pg_get_function_identity_arguments(p.oid) as argumentos,
       pg_get_function_result(p.oid) as retorno,
       p.prosecdef as security_definer,
       p.provolatile as volatilidade,
       pg_get_userbyid(p.proowner) as dono,
       length(pg_get_functiondef(p.oid)) as def_chars,
       encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
         as def_sha256,
       (pg_get_functiondef(p.oid) like '%is_official%') as usa_is_official,
       (pg_get_functiondef(p.oid) like '%official_kind%') as usa_official_kind,
       (pg_get_functiondef(p.oid) like '%official_is_open%') as usa_official_is_open,
       (pg_get_functiondef(p.oid) like '%announcement%') as usa_announcement,
       has_function_privilege('anon', p.oid, 'execute') as anon_executa,
       has_function_privilege('authenticated', p.oid, 'execute')
         as authenticated_executa,
       has_function_privilege('public', p.oid, 'execute') as public_executa
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in
     ('room_list_public','room_get_by_code','room_join','room_seat_take',
      'room_seat_leave','room_leave','room_mute_set','room_blacklist_set',
      'room_stage_remove','room_admin_set','room_settings_set',
      'room_seat_lock_set','room_heartbeat',
      'falou_verified_actor_uid','falou_session_uid','falou_is_complete',
      'falou_pin_can_access_room','falou_pin_can_see_room',
      'falou_official_owner_self','falou_official_room_visible',
      'official_rooms_list','official_rooms_admin_list',
      'official_room_command','official_room_owner_action',
      'official_room_settings_set','official_room_admin_upsert',
      'official_room_live_state','official_slot_upsert',
      'official_slot_delete','official_staff_assign',
      'official_staff_unassign','support_ticket_create',
      'support_ticket_reply','support_ticket_set_status',
      'support_tickets_mine','support_tickets_staff_list',
      'official_audit_list')
 order by p.proname, argumentos;

-- 4) Colunas (moderação 063 ausente no real = zero linhas dela).
select table_name, ordinal_position, column_name, data_type,
       character_maximum_length, is_nullable, column_default,
       coalesce(is_identity,'NO') as is_identity,
       coalesce(is_generated,'NEVER') as is_generated
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('rooms','profiles','reports','room_members',
                      'messages','room_mutes','room_blacklist',
                      'room_admins','room_seat_locks')
 order by table_name, ordinal_position;

-- 5) Oficiais sem tocar coluna pós-101; 5b pós dinâmico.
select id, code, owner_uid, title, is_public, has_password
  from public.rooms
 where code in ('101','102','103') or owner_uid = 0
 order by code;
select (xpath('/row/code/text()', rowxml))[1]::text as code,
       (xpath('/row/seat_count/text()', rowxml))[1]::text as seat_count,
       (xpath('/row/official_is_open/text()', rowxml))[1]::text as official_is_open,
       (xpath('/row/announcement_ok/text()', rowxml))[1]::text as announcement_ok
  from (select query_to_xml(
          'select r.code, r.seat_count, r.official_is_open, '
          || '(r.announcement is not distinct from o.description) '
          || 'as announcement_ok from public.rooms r '
          || 'join public.official_rooms o on o.room_id = r.id '
          || 'where r.is_official order by r.code',
          true, false, '') as x
         where to_regclass('public.official_rooms') is not null
           and exists (select 1 from information_schema.columns
                        where table_schema='public' and table_name='rooms'
                          and column_name='seat_count')) q,
       unnest(xpath('/table/row', q.x)) as rowxml;
select con.conname as constraint_rooms, con.contype as tipo,
       pg_get_constraintdef(con.oid) as definicao
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
 where nsp.nspname='public' and rel.relname='rooms'
 order by con.conname;
select indexname, indexdef from pg_indexes
 where schemaname='public' and tablename in ('rooms','room_members')
 order by tablename, indexname;
select count(*) as profiles_total,
       count(*) filter (where uid between 1 and 50) as staff_1_50,
       count(*) filter (where uid > 50) as comuns,
       min(uid) as uid_min, max(uid) as uid_max
  from public.profiles;

-- 6) Oficiais + inventário RLS/policies/grants de rooms/
--    room_members/messages (o que faltava no fingerprint antigo).
select c.relname as tabela, c.relrowsecurity as rls,
       c.relforcerowsecurity as rls_forcado,
       pg_get_userbyid(c.relowner) as dono
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r' and c.relname in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state',
    'rooms','room_members','messages')
 order by c.relname;
select tablename, policyname, permissive, roles, cmd, qual, with_check
  from pg_policies
 where schemaname='public' and tablename in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state',
    'rooms','room_members','messages')
 order by tablename, policyname;
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema='public'
   and grantee in ('anon','authenticated','PUBLIC')
   and table_name in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state',
    'rooms','room_members','messages')
 order by table_name, grantee, privilege_type;

-- 7) Triggers nas tabelas que a 101 toca.
select c.relname as tabela, t.tgname as trigger,
       t.tgenabled as habilitada, p.proname as funcao,
       pg_get_triggerdef(t.oid) as definicao
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid
 where n.nspname='public' and not t.tgisinternal
   and c.relname in ('rooms','profiles','room_members','messages',
                     'room_mutes','room_blacklist','room_admins',
                     'room_seat_locks','official_rooms',
                     'official_room_audit_log',
                     'official_room_live_state',
                     'official_room_moderation_state')
 order by c.relname, t.tgname;

rollback;
