-- Fallou — fingerprint de produção para a ponte 092 (reações-pet)
-- SOMENTE LEITURA: transação read only, sem e-mail, sem texto de
-- post/comentário/mensagem, sem texto de função (só hash md5 da
-- definição). Rodar no SQL Editor antes de aprovar e de novo, na
-- mesma sessão, imediatamente antes de aplicar a 092. Qualquer
-- diferença entre as duas leituras, ou variante fora das
-- conhecidas abaixo, aborta a aplicação até reconciliar. As
-- pré-condições da 092 repetem estas checagens e abortam a
-- transação inteira em divergência (nada fica aplicado).
--
-- Esperado na produção conhecida (pós-087/086/089, cadeia 061–079
-- NÃO aplicada, 091 do painel aplicando em frente separada):
--   * moment_reactions, set_moment_reaction,
--     moment_reaction_counts e falou_moment_reaction_actor
--     AUSENTES (é o buraco que a 092 fecha). Se existirem, só nas
--     formas da 067/092 descritas na ponte; outra forma = parar.
--   * profiles/moments_posts com as colunas da 087 lidas pela 092;
--     helpers falou_my_uid/falou_is_verified_owner/
--     falou_verified_actor_uid/falou_valid_uid nas formas da 087.
--   * UID 1 exatamente um; sem uid/auth_id duplicado.
--   * supabase_realtime com moments_posts/moment_comments dentro e
--     moment_reactions fora (antes da 092); sem puballtables.
--   * Objetos da 089 (DM oficial) e da 091 (painel) apenas
--     registrados por presença/hash: a 092 não os toca, aplicar
--     antes ou depois da 091 é indiferente para este escopo.

begin transaction read only;
set local statement_timeout = '30s';

-- 1. Objetos do escopo + base: existência, natureza, RLS, dono,
--    replica identity (moment_reactions ausente = nenhuma linha).
select c.relname, c.relkind, c.relrowsecurity,
       c.relforcerowsecurity, c.relreplident,
       pg_get_userbyid(c.relowner) as owner_name
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('profiles', 'moments_posts', 'moment_comments',
     'moment_reactions', 'direct_messages')
 order by c.relname;
select to_regclass('public.moment_reactions') is not null
         as moment_reactions_existe,
       to_regprocedure('public.set_moment_reaction(uuid,text)')
         is not null as set_moment_reaction_existe,
       to_regprocedure('public.moment_reaction_counts(uuid[])')
         is not null as moment_reaction_counts_existe,
       to_regprocedure('public.falou_moment_reaction_actor()')
         is not null as actor_helper_existe;

-- 2. Colunas lidas pela 092 na base + colunas de moment_reactions
--    se ela já existir (forma 067: 4 colunas; forma 092: 5).
select table_name, column_name, data_type, is_nullable,
       column_default
  from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'profiles'
         and column_name in ('uid', 'auth_id',
           'registration_complete', 'banned_at', 'banned_until'))
     or (table_name = 'moments_posts'
         and column_name in ('id', 'uid', 'kind', 'hidden_at',
           'expires_at'))
     or table_name = 'moment_reactions')
 order by table_name, ordinal_position;

-- 3. Constraints/índices de moment_reactions (se existir) e PK de
--    moments_posts (alvo da FK cascade).
select conname, conrelid::regclass::text as table_name, contype,
       confdeltype, pg_get_constraintdef(oid) as definicao
  from pg_constraint
 where connamespace = 'public'::regnamespace
   and (conrelid = to_regclass('public.moment_reactions')
     or (conrelid = 'public.moments_posts'::regclass
         and contype = 'p'))
 order by table_name, contype, conname;
select tablename, indexname, indexdef
  from pg_indexes
 where schemaname = 'public' and tablename = 'moment_reactions'
 order by indexname;

-- 4. Policies e triggers de moment_reactions (esperado antes da
--    092: nenhuma linha; depois: só as 4 policies "... 092").
select tablename, policyname, permissive, roles, cmd
  from pg_policies
 where schemaname = 'public' and tablename = 'moment_reactions'
 order by policyname;
select c.relname as table_name, t.tgname, t.tgenabled,
       md5(pg_get_triggerdef(t.oid)) as trigger_def_md5
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
 where not t.tgisinternal
   and c.oid = to_regclass('public.moment_reactions')
 order by t.tgname;

-- 5. Grants de tabela/coluna no escopo (esperado antes da 092:
--    nenhum; depois: só select de authenticated nas 5 colunas).
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name = 'moment_reactions'
   and grantee in ('anon', 'authenticated', 'public')
 order by grantee, privilege_type;
select table_name, column_name, grantee, privilege_type
  from information_schema.column_privileges
 where table_schema = 'public'
   and table_name = 'moment_reactions'
   and grantee in ('anon', 'authenticated', 'public')
 order by column_name, grantee, privilege_type;

-- 6. Funções: helpers da 087 + RPCs do escopo + presença/hash dos
--    marcos 089/091 (só registro; a 092 não os altera). Sem texto.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as retorno,
       p.prosecdef, p.provolatile,
       pg_get_userbyid(p.proowner) as owner_name,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       coalesce(array_to_string(p.proacl, ', '), 'default') as acl,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute')
         as authenticated_exec
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('falou_my_uid', 'falou_is_verified_owner',
     'falou_verified_actor_uid', 'falou_valid_uid',
     'falou_confirmed_auth_email', 'set_moment_reaction',
     'moment_reaction_counts', 'falou_moment_reaction_actor',
     'delete_own_moment', 'admin_set_moment_hidden',
     'admin_clear_official', 'admin_create_grant_v2',
     'admin_panel_snapshots')
 order by p.proname, args;

-- 7. Contagens e faixas (sem dado pessoal): UID 1 único, staff,
--    comuns, banidos vigentes, duplicados de vínculo.
select
  (select count(*) from public.profiles where uid = 1) as uid1_count,
  (select count(*) from public.profiles
    where uid between 2 and 50) as staff_count,
  (select count(*) from public.profiles
    where uid between 51 and 99999) as faixa_morta_count,
  (select count(*) from public.profiles
    where uid >= 100000) as comuns_count,
  (select count(*) from public.profiles
    where banned_at is not null
      and (banned_until is null or banned_until > now()))
    as banidos_vigentes,
  (select count(*) from public.profiles
    where not coalesce(registration_complete, false))
    as cadastro_incompleto,
  (select count(*) from (
     select auth_id from public.profiles
      where auth_id is not null
      group by auth_id having count(*) > 1) d) as auth_id_duplicado,
  (select count(*) from (
     select uid from public.profiles
      group by uid having count(*) > 1) d) as uid_duplicado;

-- 8. Momentos por estado (só contagem): visíveis, ocultos, story
--    viva/expirada, kind fora do núcleo conhecido.
select count(*) as posts_total,
       count(*) filter (where hidden_at is not null) as ocultos,
       count(*) filter (
         where coalesce(nullif(btrim(lower(kind)), ''), 'moment')
               = 'story' and hidden_at is null
           and expires_at > now()) as stories_vivas,
       count(*) filter (
         where coalesce(nullif(btrim(lower(kind)), ''), 'moment')
               = 'story'
           and (expires_at is null or expires_at <= now()))
         as stories_expiradas,
       count(*) filter (
         where coalesce(nullif(btrim(lower(kind)), ''), 'moment')
               not in ('moment', 'momento', 'story'))
         as kind_desconhecido
  from public.moments_posts;

-- 9. Reações prévias, se a tabela existir: estimativa do catálogo
--    (não referencia a tabela ausente) + validade só quando ela
--    existe é conferida pela pré-condição da 092, que aborta
--    contando qualquer linha fora das regras.
select relname, reltuples::bigint as linhas_estimadas
  from pg_class
 where oid = to_regclass('public.moment_reactions');

-- 10. Realtime: publications que alcançam Momentos/reações
--     (esperado: supabase_realtime com moments_posts e
--     moment_comments; moment_reactions só depois da 092).
select pubname, puballtables, pubinsert, pubupdate, pubdelete
  from pg_publication order by pubname;
select pubname, schemaname, tablename
  from pg_publication_tables
 where schemaname = 'public'
   and tablename in ('moments_posts', 'moment_comments',
     'moment_reactions', 'profiles', 'story_views', 'moment_likes')
 order by pubname, tablename;

commit;
