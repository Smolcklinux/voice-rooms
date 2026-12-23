-- Fallou — fingerprint de produção para a ponte 093 (sala privada
-- PIN + estou em festa). SOMENTE LEITURA: transação read only, sem
-- PIN, sem hash de PIN, sem e-mail, sem IP, sem conteúdo. Rodar no
-- SQL Editor antes de aprovar e de novo, na mesma sessão,
-- imediatamente antes de aplicar a 093. Qualquer diferença entre
-- as duas leituras, ou variante fora das conhecidas (057 ou 093),
-- aborta até reconciliar. Pré-requisito: 091 aplicada.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Tabelas do escopo + base: existência, RLS.
select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('profiles','rooms','room_members','follows',
     'blocked_users','room_blacklist','room_admins','room_invites',
     'room_passwords','room_password_attempts','room_password_grants',
     'room_pin_attempts','admin_audit_log')
 order by c.relname;

-- 2. Colunas tocadas (presença: last_seen ou last_seen_at decide
--    a leitura da festa; banned_until de sala vem da 091).
select table_name, column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'profiles'
         and column_name in ('uid','display_name','banned_at',
           'banned_until','panel_revoked_at','last_seen','last_seen_at'))
     or (table_name = 'rooms'
         and column_name in ('id','code','legacy_code','owner_uid',
           'title','is_public','has_password','banned_until'))
     or (table_name = 'room_members'
         and column_name in ('room_id','uid','joined_at','last_seen_at'))
     or (table_name = 'follows'
         and column_name in ('follower_uid','following_uid'))
     or table_name in ('room_passwords','room_password_attempts',
           'room_password_grants','room_pin_attempts',
           'room_blacklist','blocked_users','room_admins',
           'room_invites'))
 order by table_name, ordinal_position;

-- 3. Políticas das tabelas de PIN (esperado: nenhuma).
select tablename, policyname, roles, cmd
  from pg_policies
 where schemaname = 'public'
   and tablename in ('room_passwords','room_password_attempts',
     'room_password_grants','room_pin_attempts')
 order by tablename, policyname;

-- 4. Grants diretos nas tabelas de PIN (esperado: nenhum).
--    PUBLIC vem MAIÚSCULO do information_schema: comparar com
--    upper() para o grant público não passar despercebido.
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('room_passwords','room_password_attempts',
     'room_password_grants','room_pin_attempts')
   and upper(grantee) in ('ANON','AUTHENTICATED','PUBLIC')
 order by table_name, grantee, privilege_type;

-- 5. Funções: assinatura, security definer, hash da definição,
--    quem executa. Sem texto da definição, sem PIN/hash de PIN.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_my_uid','falou_is_verified_owner',
     'falou_verified_actor_uid','falou_admin_audit',
     'admin_create_grant_v2','room_password_set',
     'room_password_verify','admin_room_pin_clear',
     'profile_party_status','room_entry_info','falou_pin_actor',
     'falou_pin_globally_banned',
     'falou_pin_denied','falou_pin_ip_hash','falou_pin_bucket_fail',
     'falou_pin_can_access_room','falou_pin_can_see_room',
     'falou_pin_locked_seconds','falou_pin_weak')
 order by p.proname, args;

-- 6. pgcrypto presente e em qual schema (crypt/gen_salt/digest).
select e.extname, n.nspname as schema_name
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
 where e.extname = 'pgcrypto';

-- 7. Coerência cadeado x hash e contagens (sem dado pessoal):
--    sala com cadeado sem hash é o caso fail-closed da 093.
--    has_password pode NÃO existir (pré-057): a leitura via
--    to_jsonb reporta a ausência (has_password_column=false,
--    contagens zeradas) sem quebrar o fingerprint inteiro —
--    temp table não é permitida em transação read only.
select
  (select count(*) from public.rooms) as rooms_total,
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'rooms'
             and column_name = 'has_password') as has_password_column,
  (select count(*) from public.rooms r
    where (to_jsonb(r) ->> 'has_password')::boolean) as rooms_locked_flag,
  (select count(*) from public.profiles where uid = 1) as uid1_count,
  (select count(*) from public.profiles where uid = 0) as uid0_count,
  (select count(*) from public.rooms r
    where r.owner_uid = 1
      and (to_jsonb(r) ->> 'has_password')::boolean) as uid1_room_locked,
  -- cadeado sem hash: a 093 preserva (fail-closed), não abre;
  -- contar aqui para a janela saber quantas salas o dono precisa
  -- regularizar definindo/removendo o PIN.
  to_regclass('public.room_passwords') is not null
    as room_passwords_exists;

-- 8. Realtime alcançando tabela de PIN (esperado: nenhuma).
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and tablename in ('room_passwords','room_password_attempts',
     'room_password_grants','room_pin_attempts')
 order by pubname, tablename;


-- 9. Policies de sala/chat (a 093 troca select de rooms/
--    room_members/messages e insert/delete de messages; o resto
--    fica). Esperado pré-093: leitura aberta (using true) ou
--    transitória; qualquer policy de escrita em rooms/members é
--    registrada aqui e NÃO é tocada pela ponte.
select tablename, policyname, roles, cmd, qual, with_check
  from pg_policies
 where schemaname = 'public'
   and tablename in ('rooms','room_members','messages')
 order by tablename, cmd, policyname;

-- 10. RLS + grants diretos de sala/chat (RLS desligado em
--     qualquer uma aborta a 093 nomeando; grant é o esperado do
--     cliente PostgREST, quem fecha é a policy).
select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('rooms','room_members','messages')
 order by c.relname;
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name in ('rooms','room_members','messages')
   and upper(grantee) in ('ANON','AUTHENTICATED','PUBLIC')
 order by table_name, grantee, privilege_type;

-- 11. Realtime de sala/chat (postgres_changes respeita a policy
--     de select: fechar a policy fecha o vazamento ao vivo).
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and tablename in ('rooms','room_members','messages')
 order by pubname, tablename;

-- 12. Dominó 090 / gold_claims em paralelo: TOLERADO, fora do
--     escopo PIN. Esta leitura só registra a presença para a
--     janela não confundir com variante perigosa; a 093 não lê,
--     não altera e não aborta por esses objetos. Variante que
--     aborta é a que mexe em PIN/sala/chat (seções 3-5 e 9).
select c.relname as objeto_090_goldclaims_tolerado
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('gold_claims','domino_matches',
     'domino_actions','domino_gold_credits')
 order by c.relname;
select p.proname as funcao_090_tolerada
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'domino\_%'
 order by p.proname;

commit;
