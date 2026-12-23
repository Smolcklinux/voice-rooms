-- Fallou — fingerprint de produção para a ponte 103 (cadeira do
-- usuário comum pós-093). SOMENTE LEITURA: transação read only, sem
-- PIN, sem hash, sem e-mail, sem conteúdo de sala/chat.
-- Rodar antes de aprovar e de novo, na mesma sessão, imediatamente
-- antes de aplicar a 103. Esperado no estado quebrado:
--   * policies "room_members select 093" e "messages insert 093"
--     com falou_pin_actor() direto na expressão (ator_direto=true);
--   * authenticated/anon SEM execute em falou_pin_actor();
--   * authenticated/anon COM execute em falou_pin_can_access_room
--     e falou_pin_can_see_room;
--   * falou_pin_actor_self ainda não existe (ou, se a 103 já rodou,
--     policies com _self e ator_direto=false em tudo).
-- Qualquer outra policy com ator direto aborta até reconciliar.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Policies das três tabelas da 093 + escrita de room_members.
select tablename, policyname, cmd, roles,
       (coalesce(qual, '') like '%falou_pin_actor()%'
        or coalesce(with_check, '') like '%falou_pin_actor()%')
         as ator_direto,
       (coalesce(qual, '') like '%falou_pin_actor_self()%'
        or coalesce(with_check, '') like '%falou_pin_actor_self()%')
         as via_wrapper
  from pg_policies
 where schemaname = 'public'
   and tablename in ('rooms', 'room_members', 'messages')
 order by tablename, cmd, policyname;

-- 2. Qualquer outra policy do schema chamando o ator direto.
select tablename, policyname, cmd
  from pg_policies
 where schemaname = 'public'
   and tablename not in ('rooms', 'room_members', 'messages')
   and (coalesce(qual, '') like '%falou_pin_actor()%'
     or coalesce(with_check, '') like '%falou_pin_actor()%')
 order by tablename, policyname;

-- 3. Execute dos ajudantes (o coração do bug/correção).
select 'falou_pin_actor' as funcao,
       has_function_privilege('anon',
         'public.falou_pin_actor()', 'execute') as anon_exec,
       has_function_privilege('authenticated',
         'public.falou_pin_actor()', 'execute') as auth_exec
union all
select 'falou_pin_can_access_room',
       has_function_privilege('anon',
         'public.falou_pin_can_access_room(uuid)', 'execute'),
       has_function_privilege('authenticated',
         'public.falou_pin_can_access_room(uuid)', 'execute')
union all
select 'falou_pin_can_see_room',
       has_function_privilege('anon',
         'public.falou_pin_can_see_room(uuid)', 'execute'),
       has_function_privilege('authenticated',
         'public.falou_pin_can_see_room(uuid)', 'execute')
union all
select 'falou_can_write_room_member',
       has_function_privilege('anon',
         'public.falou_can_write_room_member(uuid,bigint)', 'execute'),
       has_function_privilege('authenticated',
         'public.falou_can_write_room_member(uuid,bigint)', 'execute');

-- 4. Wrapper já existe? (null = 103 ainda não aplicada)
select to_regprocedure('public.falou_pin_actor_self()') as wrapper_103;

-- 5. RLS ligado nas três tabelas + hash das definições dos
--    ajudantes (sem texto, sem segredo).
select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('rooms', 'room_members', 'messages')
 order by c.relname;

select p.proname, p.prosecdef,
       md5(pg_get_functiondef(p.oid)) as def_md5
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_pin_actor', 'falou_pin_actor_self',
     'falou_pin_can_access_room', 'falou_pin_can_see_room',
     'falou_can_write_room_member')
 order by p.proname;

commit;
