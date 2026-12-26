-- Fingerprint SOMENTE LEITURA antes/depois da 105 (pai, Supabase).
-- 105 = expulsar sem banir com cooldown no servidor: cria a tabela
-- public.room_kicks (RLS ligada, sem policy) e as RPCs
-- room_kick_set(text, bigint, integer) e room_kick_active(text),
-- execute só para authenticated. Depende de rooms/profiles/
-- room_members e dos helpers falou_my_uid(),
-- falou_room_is_admin(uuid, bigint) e
-- falou_verified_actor_uid(bigint).
--
-- ESPERADO ANTES: room_kicks AUSENTE, room_kick_set e
-- room_kick_active AUSENTES, os 3 helpers PRESENTES, rooms com
-- id(uuid)/code/owner_uid, profiles com uid(bigint) único/PK e
-- room_members com room_id/uid. Se room_kicks ou alguma RPC já
-- existir, a 105 já entrou (ou entrou outra coisa com o mesmo
-- nome): não reaplicar sem reconciliar — a 105 usa
-- "create table if not exists", então tabela divergente passaria
-- em silêncio e só quebraria na chamada.
-- ATENÇÃO (conferido localmente em 2026-12-26): nos arquivos do
-- repo, falou_room_is_admin(uuid, bigint) só é definida na cadeia
-- 061-079 (063/064), que nunca foi aplicada crua. Se o helper
-- estiver AUSENTE neste fingerprint, PARAR: a 105 até cria
-- tabela/RPCs (corpo plpgsql não é validado na criação), mas
-- room_kick_set quebra em toda chamada. Reconciliar antes
-- (ponte que crie o helper no schema real, ou ajustar a 105 e
-- regenerar hash/loader) — não aplicar a 105 crua esperando que
-- o cliente tolerante esconda o erro.
-- ESPERADO DEPOIS: room_kicks presente com RLS ligada e sem
-- policy, as 2 RPCs presentes security definer, anon SEM execute
-- e authenticated COM execute nas duas. Conferir também os
-- privilégios de tabela de room_kicks: a 105 não revoga grants de
-- tabela, então se anon/authenticated tiverem select/insert/
-- update/delete por default privilege, a RLS sem policy é a única
-- barreira — registrar o resultado e decidir o revoke na janela.
-- Qualquer outra divergência = reconciliar, não aplicar crua.
-- Nada aqui escreve: transação read only, termina em rollback.

begin transaction read only;
set local statement_timeout = '30s';

select now() as tirado_em,
       current_setting('transaction_read_only') as somente_leitura;

-- 1) Objetos da 105 e helpers (gate principal).
select to_regclass('public.room_kicks') is not null
         as room_kicks_presente,
       to_regprocedure('public.room_kick_set(text,bigint,integer)')
         is not null as room_kick_set_presente,
       to_regprocedure('public.room_kick_active(text)')
         is not null as room_kick_active_presente,
       to_regprocedure('public.falou_my_uid()')
         is not null as falou_my_uid_presente,
       to_regprocedure('public.falou_room_is_admin(uuid,bigint)')
         is not null as falou_room_is_admin_presente,
       to_regprocedure('public.falou_verified_actor_uid(bigint)')
         is not null as falou_verified_actor_uid_presente;

-- 2) Assinaturas reais dos helpers (pega overload divergente).
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef as security_definer,
       md5(pg_get_functiondef(p.oid)) as def_md5
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_my_uid', 'falou_room_is_admin',
                     'falou_verified_actor_uid',
                     'room_kick_set', 'room_kick_active')
 order by p.proname, args;

-- 3) Colunas que a 105 usa, com tipo (FK exige rooms.id uuid e
-- profiles.uid bigint; room_members(room_id, uid) é o delete).
select table_name, column_name, data_type, udt_name, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'rooms'
         and column_name in ('id', 'code', 'owner_uid'))
     or (table_name = 'profiles' and column_name = 'uid')
     or (table_name = 'room_members'
         and column_name in ('room_id', 'uid'))
     or table_name = 'room_kicks')
 order by table_name, ordinal_position;

-- 4) Unicidade que as FKs da room_kicks exigem (PK/unique em
-- rooms.id e profiles.uid) e constraints da room_kicks depois.
select conrelid::regclass as tabela, conname, contype,
       pg_get_constraintdef(oid) as definicao
  from pg_constraint
 where conrelid in ('public.rooms'::regclass,
                    'public.profiles'::regclass)
   and contype in ('p', 'u')
 order by tabela, conname;

-- 5) Depois da 105: RLS/policies da room_kicks (antes: sem linhas).
select c.relname, c.relrowsecurity as rls_ligada,
       c.relforcerowsecurity as rls_forcada
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname = 'room_kicks';

select polname, polcmd from pg_policy
 where polrelid = to_regclass('public.room_kicks');

-- 6) Grants depois da 105 (antes: tudo null, objetos ausentes).
-- Esperado depois: anon_exec=false, auth_exec=true nas 2 RPCs.
select case when to_regprocedure(
              'public.room_kick_set(text,bigint,integer)') is null
            then null
            else has_function_privilege('anon',
              'public.room_kick_set(text,bigint,integer)', 'execute')
       end as anon_exec_kick_set,
       case when to_regprocedure(
              'public.room_kick_set(text,bigint,integer)') is null
            then null
            else has_function_privilege('authenticated',
              'public.room_kick_set(text,bigint,integer)', 'execute')
       end as auth_exec_kick_set,
       case when to_regprocedure(
              'public.room_kick_active(text)') is null
            then null
            else has_function_privilege('anon',
              'public.room_kick_active(text)', 'execute')
       end as anon_exec_kick_active,
       case when to_regprocedure(
              'public.room_kick_active(text)') is null
            then null
            else has_function_privilege('authenticated',
              'public.room_kick_active(text)', 'execute')
       end as auth_exec_kick_active,
       case when to_regclass('public.room_kicks') is null then null
            else has_table_privilege('anon',
              'public.room_kicks', 'select')
       end as anon_select_room_kicks,
       case when to_regclass('public.room_kicks') is null then null
            else has_table_privilege('authenticated',
              'public.room_kicks', 'insert')
       end as auth_insert_room_kicks;

rollback;
