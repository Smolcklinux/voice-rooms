-- Fingerprint SOMENTE LEITURA antes/depois da PONTE do helper
-- da 105 (pai, Supabase). Ponte = cria SOMENTE
-- public.falou_room_is_admin(uuid, bigint), interno (security
-- definer, sem execute para public/anon/authenticated), para a
-- 105_expulsar_cooldown_servidor.sql ser aplicada em seguida na
-- mesma janela.
--
-- ESPERADO ANTES (gate confirmado em 2026-12-26): helper AUSENTE,
-- oficiais_owner_anomalo = 0 e is_official_nulo = 0 na secao 5,
-- (nenhuma assinatura), rooms com id uuid + owner_uid bigint +
-- is_official boolean, room_admins presente OU ausente (se
-- presente: room_id uuid + uid bigint; a ponte aborta se
-- divergir). Se o helper ja existir, PARAR: reconciliar a
-- definicao vigente em vez de aplicar a ponte.
-- ESPERADO DEPOIS: helper presente, security definer, anon e
-- authenticated SEM execute; nenhuma outra mudanca (a ponte nao
-- cria tabela nem altera dado). So entao aplicar a 105.
-- Nada aqui escreve: transacao read only, termina em rollback.

begin transaction read only;
set local statement_timeout = '30s';

select now() as tirado_em,
       current_setting('transaction_read_only') as somente_leitura;

-- 1) Gate principal: helper ausente antes / presente depois.
select to_regprocedure('public.falou_room_is_admin(uuid,bigint)')
         is not null as helper_presente,
       (select count(*) from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname = 'falou_room_is_admin')
         as helper_assinaturas,
       to_regclass('public.room_admins') is not null
         as room_admins_presente,
       to_regclass('public.room_kicks') is not null
         as room_kicks_presente;

-- 2) Assinatura real do helper (depois) com hash da definicao.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef as security_definer,
       p.provolatile as volatilidade,
       p.proconfig as config,
       pg_get_userbyid(p.proowner) as dono,
       p.proacl::text as acl,
       md5(pg_get_functiondef(p.oid)) as def_md5
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname = 'falou_room_is_admin'
 order by args;

-- 3) Colunas que a ponte exige (rooms pos-101; room_admins se
-- existir). Esperado: rooms id/uuid, owner_uid/int8,
-- is_official/bool; room_admins room_id/uuid, uid/int8.
select table_name, column_name, udt_name, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'rooms'
         and column_name in ('id', 'owner_uid', 'is_official'))
     or (table_name = 'room_admins'
         and column_name in ('room_id', 'uid', 'granted_by')))
 order by table_name, ordinal_position;

-- 4) Grants do helper (antes: null; depois: anon/auth false).
select case when to_regprocedure(
              'public.falou_room_is_admin(uuid,bigint)') is null
            then null
            else has_function_privilege('anon',
              'public.falou_room_is_admin(uuid,bigint)', 'execute')
       end as anon_exec_helper,
       case when to_regprocedure(
              'public.falou_room_is_admin(uuid,bigint)') is null
            then null
            else has_function_privilege('authenticated',
              'public.falou_room_is_admin(uuid,bigint)', 'execute')
       end as auth_exec_helper;

-- 5) Contagens de contexto (sem dado de usuario): salas comuns x
-- oficiais e nomeados, se a tabela existir.
select (select count(*) from public.rooms) as salas_total,
       (select count(*) from public.rooms where is_official)
         as salas_oficiais,
       (select count(*) from public.rooms
         where is_official and owner_uid is distinct from 0)
         as oficiais_owner_anomalo,
       (select count(*) from public.rooms where is_official is null)
         as is_official_nulo;

rollback;
