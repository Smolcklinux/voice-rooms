-- Fallou — fingerprint 101 (salas oficiais, variante SEM horários
-- seed) SOMENTE LEITURA. Rodar na janela, ANTES do backup/loader e
-- de novo DEPOIS (pós-check). Nenhum insert/update/delete/DDL: a
-- transação nasce READ ONLY e termina em ROLLBACK. Divergência do
-- esperado = abortar nomeando, não afrouxar a 101 no ato.
--
-- ESPERADO ANTES (pré-101): pronto_101_pre=true, uid1=1, uid0=0,
-- codigos_101_103=0, legacy_101_103=0 (ou coluna ausente),
-- owner0_rooms=0, tabelas_oficiais=0, colunas_oficiais_rooms=0,
-- funcoes_oficiais_101=0, colunas_obrigatorias_faltando=0,
-- announcement_ok=true, notnull_fora_do_seed=0, atores_ok=true.
-- GATE 063/064 (publicação, não só migração): as 8 RPCs de sala
-- presentes (rpcs_sala_presentes=8) e def_sha256/def_marcadores
-- conferidos contra a definição vigente — a 101 NÃO redefine essas
-- RPCs; se faltar is_official/official_kind/official_is_open/
-- announcement sem truncar, fechada só donos e cadeira 0 só donos,
-- o patch entra na MESMA sessão, antes do smoke. RPC ausente ou
-- divergente sem patch = NÃO publicar.
-- ESPERADO DEPOIS (pós-101): aplicada_101=true, salas_oficiais=3
-- (101 welcome/102 games/103 support, owner_uid=0, is_open=false,
-- official_is_open=false, 15 cadeiras, pública, sem senha),
-- slots_seed=0, plantao_seed=0 (SEM horários: service_open=false
-- até Gabriel confirmar e cadastrar), tabelas_oficiais=8,
-- policies_oficiais=3, auditoria_seed com slots=0/schedule_seed=false.
-- Não expor e-mail/nome de usuário: este fingerprint só conta e
-- hasheia definições; títulos só das salas 101–103/owner 0.

begin;
set transaction read only;

-- 0) Meta da sessão (prova de leitura + quando/onde foi tirado)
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
       else -1 end as legacy_101_103, -- -1 = coluna ausente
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
      ('rooms','is_public'),('rooms','has_password'),('rooms','seat_count'),
      ('rooms','announcement'),
      ('profiles','uid'),('profiles','email'),('profiles','display_name'),
      ('profiles','auth_id'),('profiles','banned_at'),
      ('profiles','banned_until'),('profiles','panel_revoked_at'),
      ('reports','id'),('reports','reporter_uid'),('reports','target_uid')
    ) as v(t,c)
    where not exists (select 1 from information_schema.columns ic
                       where ic.table_schema='public'
                         and ic.table_name=v.t and ic.column_name=v.c))
    as colunas_obrigatorias_faltando,
  coalesce((select character_maximum_length is null
                   or character_maximum_length >= 500
              from information_schema.columns
             where table_schema='public' and table_name='rooms'
               and column_name='announcement'), false) as announcement_ok,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='rooms'
      and is_nullable='NO' and column_default is null
      and coalesce(is_identity,'NO')='NO'
      and coalesce(is_generated,'NEVER')='NEVER'
      and column_name not in ('owner_uid','code','title','is_public',
                              'has_password','seat_count','announcement',
                              'theme','language','vibe',
                              'is_official','official_is_open','official_kind'))
    as notnull_fora_do_seed,
  (to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null
   and to_regprocedure('public.falou_session_uid()') is not null
   and to_regprocedure('public.falou_is_complete(bigint)') is not null)
    as atores_ok,
  (select count(distinct p.proname) from pg_proc p
     join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('room_list_public','room_get_by_code','room_join','room_seat_take',
       'room_mute_set','room_blacklist_set','room_stage_remove',
       'room_admin_set'))
    as rpcs_sala_presentes,
  -- Pós-check (só vale depois; antes = 0/-1, sem erro)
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
       else -1 end as slots_seed, -- esperado pós: 0 (sem horários)
  case when to_regclass('public.official_room_staff_assignments') is not null
       then (select (xpath('/row/c/text()',
                query_to_xml('select count(*) as c '
                             || 'from public.official_room_staff_assignments',
                             true, false, '')))[1]::text::bigint)
       else -1 end as plantao_seed; -- esperado pós: 0

-- 2) Gate pré calculado (true só se a 101 pode nascer; não inclui o
--    patch 063/064 das RPCs de sala, conferido na seção 3)
select (
  (select count(*) from public.profiles where uid = 1) = 1
  and (select count(*) from public.profiles where uid = 0) = 0
  and (select count(*) from public.rooms where code in ('101','102','103')) = 0
  and (select count(*) from public.rooms where owner_uid = 0) = 0
  and to_regclass('public.official_rooms') is null
  and to_regclass('public.support_tickets') is null
  and to_regprocedure('public.falou_verified_actor_uid(bigint)') is not null
  and to_regprocedure('public.falou_session_uid()') is not null
  and to_regprocedure('public.falou_is_complete(bigint)') is not null
) as pronto_101_pre,
(
  to_regclass('public.official_rooms') is not null
  and (select count(*) from public.rooms where owner_uid = 0) = 3
  and (select count(*) from public.rooms where code in ('101','102','103')) = 3
) as aplicada_101;

-- 3) RPCs de sala vigentes (gate 063/064) + atores + oficiais pós:
--    assinatura, security definer, hash/tamanho da definição,
--    marcadores oficiais e quem pode executar. Definição inteira
--    NÃO sai aqui; divergência de hash = ler pg_get_functiondef na
--    sessão e reconciliar antes, nunca no ato do loader.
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
      'room_mute_set','room_blacklist_set','room_stage_remove',
      'room_admin_set',
      'falou_verified_actor_uid','falou_session_uid','falou_is_complete',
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

-- 4) Colunas de rooms/profiles/reports (+ tabelas de moderação que a
--    101 protege se existirem): tipo, nulo, default, tamanho.
--    Default pode conter expressão, nunca segredo de produção.
select table_name, ordinal_position, column_name, data_type,
       character_maximum_length, is_nullable, column_default,
       coalesce(is_identity,'NO') as is_identity,
       coalesce(is_generated,'NEVER') as is_generated
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('rooms','profiles','reports','room_members',
                      'room_mutes','room_blacklist','room_admins',
                      'room_seat_locks')
 order by table_name, ordinal_position;

-- 5) Contagens e códigos: salas 101–103/owner 0 em detalhe (pré:
--    zero linhas; pós: exatamente 3, fechadas), unicidade de
--    owner_uid e constraints/índices de rooms.
select id, code, owner_uid, title, is_public, has_password, seat_count
  from public.rooms
 where code in ('101','102','103') or owner_uid = 0
 order by code;
select con.conname as constraint_rooms, con.contype as tipo,
       pg_get_constraintdef(con.oid) as definicao
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
 where nsp.nspname='public' and rel.relname='rooms'
 order by con.conname;
select indexname, indexdef from pg_indexes
 where schemaname='public' and tablename='rooms'
 order by indexname;
select count(*) as profiles_total,
       count(*) filter (where uid between 1 and 50) as staff_1_50,
       count(*) filter (where uid > 50) as comuns,
       min(uid) as uid_min, max(uid) as uid_max
  from public.profiles;

-- 6) Tabelas oficiais (pré: zero; pós: 8, RLS ligado nas 8),
--    policies e grants de tabela p/ anon/authenticated/public.
select c.relname as tabela, c.relrowsecurity as rls,
       c.relforcerowsecurity as rls_forcado,
       pg_get_userbyid(c.relowner) as dono
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r' and c.relname in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state')
 order by c.relname;
select tablename, policyname, roles, cmd, qual, with_check
  from pg_policies
 where schemaname='public' and tablename in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state')
 order by tablename, policyname;
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema='public'
   and grantee in ('anon','authenticated','PUBLIC')
   and table_name in
   ('official_rooms','official_room_schedule_slots',
    'official_room_staff_assignments','support_tickets',
    'support_ticket_messages','official_room_audit_log',
    'official_room_live_state','official_room_moderation_state')
 order by table_name, grantee, privilege_type;

-- 7) Triggers vigentes nas tabelas que a 101 toca (pré: inventário
--    p/ não atropelar trigger alheia; pós: as falou_official_* /
--    falou_protect_official_* / falou_block_* de pé, habilitadas).
select c.relname as tabela, t.tgname as trigger,
       t.tgenabled as habilitada, p.proname as funcao,
       pg_get_triggerdef(t.oid) as definicao
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid
 where n.nspname='public' and not t.tgisinternal
   and c.relname in ('rooms','profiles','room_members','room_mutes',
                     'room_blacklist','room_admins','room_seat_locks',
                     'official_rooms','official_room_audit_log',
                     'official_room_live_state',
                     'official_room_moderation_state')
 order by c.relname, t.tgname;

rollback;
