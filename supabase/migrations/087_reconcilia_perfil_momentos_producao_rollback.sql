-- Fallou — rollback da migração 087 v6 (reconciliação perfil/Momentos)
-- Acompanha a 087 v6 (dump fresco 2026-12-19 12:30–12:38 UTC:
-- frame text 3 args + text/bigint 4 args secdef execute
-- fechado com mérito via wrapper self-only, colunas 14/6/4/3,
-- policies 13, grants 1738/162, next_user_uid invoker de corpo
-- não qualificado; Gabriel aprovou dump + backup + publicar a
-- v6 — este rollback só entra depois dela, em emergência). As
-- legadas preservadas (falou_account_link_state,
-- falou_frame_allowed em TODAS as assinaturas aceitas com
-- execute fechado p/ public/anon/authenticated, wrapper
-- falou_frame_allowed_self só do próprio UID, clean_tags só
-- authenticated, falou_promotion_panel_guard em uid_promotions,
-- falou_session_owner_uid, falou_session_uid e
-- delete_my_account com execute só de authenticated) NÃO são
-- tocadas aqui: corpo/trigger e destino de execute da v6 ficam,
-- fail-closed, sem reabrir oráculo. Coluna desconhecida também
-- não nasce aqui: se a 087 entrou, as 4 tabelas só tinham
-- colunas conhecidas (o inventário abortaria antes), e este
-- rollback não dropa nem concede coluna nenhuma.
-- NÃO aplicar junto com a 087. Emergência, não "voltar ao antes":
-- o antes real (dump 2026-12-18 18:04–18:14) era profiles
-- insert/select true, moments select true com insert de não
-- vinculado, profiles_public gravável por anon/authenticated,
-- profiles/story_views no Realtime e grants de coluna amplos
-- (858) com truncate — reabrir isso é reabrir a brecha, e este
-- rollback NÃO faz isso. Sem backup lógico válido (gate da 087,
-- plano Free sem PITR) não existe restauração do antes: isto é
-- contenção fail-closed até a correção 088+.
--
-- O que este rollback faz (contenção fail-closed):
--   * register_profile e link_my_auth_id viram recusas claras com a
--     MESMA assinatura (o cliente recebe erro de regra e NÃO cai no
--     fallback de insert direto/next_user_uid, que seguem fechados).
--     Cadastro/vínculo novos param até a correção; quem já tem
--     perfil vinculado continua entrando, lendo e postando.
--   * Policies/grants fechados (inclusive privilégio de coluna
--     canônico e profiles_public SÓ authenticated — anon segue
--     só no mínimo de profiles), guards de Momentos/comentários
--     (foto estrita, media_type coerente, ator 1 só dono
--     reservado, staff existente não nasce de novo aqui),
--     clamp, RPCs de ocultar/apagar/autores,
--     my_cloud_profile estendido, panel_profile_details,
--     my_ban_status, sync_my_xp, bind_my_room_code, marcador
--     registration_completed_at (nascimento segue congelado),
--     estado privado falou_bridge_087_state com o applied_at
--     ORIGINAL preservado (correção 088+ reaproveita o mesmo
--     corte anti-squat; rollback não apaga nem renova o estado),
--     profiles/story_views/moment_likes fora do Realtime
--     (moments_posts/moment_comments dentro, demais tabelas
--     publicadas intocadas), colunas aditivas, aliases
--     sincronizados, índices e TODOS os perfis/posts/comentários/curtidas/views
--     FICAM (leitura/sync do próprio não reabrem a brecha). Nada
--     é apagado, nenhum UID volta para a sequência, story não
--     vira eterno, motivo/by não volta ao select direto.
--
-- Ordem cliente x rollback (nesta ordem, mesma sessão):
--   1. NÃO reverter o cliente para versão que escreve direto em
--      profiles/moments como outro UID ou que lê e-mail/nascimento
--      por select: essa versão depende da brecha e quebra fechada.
--      O cliente compatível com a 087 pode FICAR: cadastro novo
--      mostra a recusa do servidor, o resto segue funcionando.
--   2. Se houver cliente novo dependendo de register/link para
--      fluxo crítico além do cadastro, pausar esse fluxo na tela
--      (aviso honesto) ANTES do rollback — nunca deixar botão
--      fantasma chamando RPC que vai recusar.
--   3. Aplicar este rollback inteiro no SQL Editor.
--   4. Conferir: UID 1 entra e posta; conta comum vinculada lê
--      Momentos; cadastro novo recebe a recusa clara; nenhum
--      perfil/post sumiu (contagens do dump pré-087).
--   5. Correção é migração nova (088+) reaplicando register/link
--      corrigidos sobre o mesmo schema — não reaplicar a 085 nem a
--      cadeia 061–079 por cima sem reconciliação.
--
-- Drift de grant de coluna (alguém concedeu coluna sensível por
-- fora depois da 087) é corrigido aqui: o rollback revoga
-- privilégio de coluna/tabela das 5 tabelas e repõe SÓ o
-- canônico da 087 antes de conferir — fail-closed, nunca reabre.
-- link_my_auth_id ausente/divergente, marcador ou estado da ponte
-- ausentes também ABORTAM (087 incompleta não vira contenção
-- fingida). Se a 087 nunca foi aplicada (register_profile da 087
-- ausente), este rollback ABORTA sem instalar nada: instalar recusa de
-- cadastro num banco sem a ponte só quebraria o cadastro vigente
-- e fingiria uma reversão que não houve. Se register_profile
-- divergente (cadeia) existir, ou o rollback já tiver rodado,
-- ele também ABORTA em vez de sobrescrever função alheia.

begin;
set local lock_timeout = '15s';
set local statement_timeout = '60s';

do $$
declare
  v_reg_args text;
  v_reg_def text;
begin
  select string_agg(pg_get_function_identity_arguments(p.oid), ' | ')
    into v_reg_args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'register_profile';
  if v_reg_args is null then
    raise exception
      '087 não aplicada (register_profile ausente): rollback abortado, nada foi instalado.';
  end if;
  select pg_get_functiondef(p.oid) into v_reg_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'register_profile'
   limit 1;
  if v_reg_def like '%ponte 087 revertida%' then
    raise exception
      'Rollback da 087 já aplicado (register_profile já recusa): nada a reverter de novo.';
  end if;
  if to_regclass('public.profiles_public') is null then
    raise exception
      '087 incompleta/divergente (profiles_public ausente): rollback abortado, reconciliar no papel.';
  end if;
  if to_regprocedure('public.my_ban_status()') is null
     or to_regprocedure('public.sync_my_xp(integer)') is null
     or to_regprocedure('public.panel_profile_details(bigint[])')
        is null
     or to_regprocedure('public.bind_my_room_code(text)') is null then
    raise exception
      '087 incompleta/divergente (RPC de compatibilidade ausente): rollback abortado, reconciliar no papel.';
  end if;
  if v_reg_args is not null
     and v_reg_args <> 'p_display_name text, p_birth_date date, '
       || 'p_gender text, p_country text, p_avatar_url text, '
       || 'p_pet_id text, p_bio text, p_terms_version text, '
       || 'p_interests text[], p_language text, p_vibe text, '
       || 'p_avatar_color text, p_hide_age boolean, '
       || 'p_requested_uid bigint' then
    raise exception
      'register_profile divergente (%): rollback da 087 não sobrescreve outra migração.', v_reg_args;
  end if;
  if (select count(*) from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'link_my_auth_id') <> 1
     or to_regprocedure('public.link_my_auth_id(bigint)') is null then
    raise exception
      'link_my_auth_id ausente/divergente: rollback da 087 abortado (fail-closed, nada instalado).';
  end if;
  -- Assinaturas canônicas únicas: legada p_moment_id ou
  -- profile_uid_collision(bigint) presente = 087 não reconciliada
  -- (ou outra migração por cima); rollback não finge contenção.
  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and ((p.proname = 'profile_uid_collision'
             and pg_get_function_identity_arguments(p.oid)
                 <> 'p_uid bigint, p_email text')
         or (p.proname = 'admin_set_moment_hidden'
             and pg_get_function_identity_arguments(p.oid)
                 <> 'p_post_id uuid, p_hidden boolean, p_reason text')
         or (p.proname = 'delete_own_moment'
             and pg_get_function_identity_arguments(p.oid)
                 <> 'p_post_id uuid')
         or (p.proname = 'delete_own_moment_comment'
             and pg_get_function_identity_arguments(p.oid)
                 <> 'p_comment_id uuid')
         or (p.proname = 'my_cloud_profile' and p.pronargs <> 0)))
     or to_regprocedure('public.profile_uid_collision(bigint,text)')
        is null
     or to_regprocedure(
          'public.admin_set_moment_hidden(uuid,boolean,text)') is null
     or to_regprocedure('public.delete_own_moment(uuid)') is null
     or to_regprocedure('public.delete_own_moment_comment(uuid)')
        is null
     or to_regprocedure('public.my_cloud_profile()') is null
     or to_regclass('public.my_cloud_profile') is not null then
    raise exception
      '087 incompleta/divergente (assinatura legada/overload/my_cloud_profile relação): rollback abortado, reconciliar no papel.';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public'
                    and table_name = 'profiles'
                    and column_name = 'registration_completed_at')
     or to_regclass('public.falou_bridge_087_state') is null then
    raise exception
      '087 incompleta/divergente (marcador/estado da ponte ausente): rollback abortado, reconciliar no papel.';
  end if;
end;
$$;

-- Mesma assinatura, recusa clara: sem fallback silencioso.
create or replace function public.register_profile(
  p_display_name text default null,
  p_birth_date date default null,
  p_gender text default null,
  p_country text default null,
  p_avatar_url text default null,
  p_pet_id text default null,
  p_bio text default null,
  p_terms_version text default null,
  p_interests text[] default null,
  p_language text default null,
  p_vibe text default null,
  p_avatar_color text default null,
  p_hide_age boolean default null,
  p_requested_uid bigint default null
)
returns table (uid bigint, complete boolean, missing text[])
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  raise exception 'Cadastro temporariamente indisponível no servidor (ponte 087 revertida). Nenhum dado foi apagado; tente de novo mais tarde.'
    using errcode = '42501';
end;
$$;
revoke all on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text,
  text, text, boolean, bigint) from public, anon;
grant execute on function public.register_profile(
  text, date, text, text, text, text, text, text, text[], text,
  text, text, boolean, bigint) to authenticated;

create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  raise exception 'Vínculo de sessão temporariamente indisponível no servidor (ponte 087 revertida). Nenhum dado foi apagado.'
    using errcode = '42501';
end;
$$;
revoke all on function public.link_my_auth_id(bigint)
  from public, anon;
grant execute on function public.link_my_auth_id(bigint)
  to authenticated;

-- Drift de grant de coluna/tabela corrigido fail-closed: revoga
-- tudo das 5 tabelas (coluna a coluna, inclusive grant option) e
-- repõe só o canônico da 087. birth_date segue no update do
-- próprio (clamp congela pelo marcador, igual à 087);
-- registration_completed_at e o estado da ponte sem grant nenhum.
do $$
declare
  r record;
begin
  for r in
    select c.relname as tbl, a.attname as col
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
     where n.nspname = 'public'
       and c.relname in ('profiles', 'moments_posts',
                         'moment_comments', 'moment_likes',
                         'story_views', 'profiles_public')
       and a.attnum > 0 and not a.attisdropped
     order by c.relname, a.attnum
  loop
    execute format(
      'revoke select (%I), insert (%I), update (%I), '
      || 'references (%I) on public.%I '
      || 'from public, anon, authenticated',
      r.col, r.col, r.col, r.col, r.tbl);
  end loop;
end;
$$;
revoke all on public.profiles from public, anon, authenticated;
revoke all on public.moments_posts from public, anon, authenticated;
revoke all on public.moment_comments from public, anon, authenticated;
revoke all on public.moment_likes from public, anon, authenticated;
revoke all on public.story_views from public, anon, authenticated;
revoke all on public.falou_bridge_087_state
  from public, anon, authenticated;
revoke all on public.profiles_public
  from public, anon, authenticated;
grant select (
  uid, display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, xp, level, is_admin, provider, created_at, gender,
  cover_photos, bio, tags, equipped_frame, equipped_bubble,
  display_tag, last_seen, last_seen_at, banned_at, banned_until,
  photo_removed_at, panel_revoked_at, pet_id, country, hide_age,
  pet_equipped, pet_aura, pet_display, fallou_star_until,
  terms_accepted_at, registration_complete
) on public.profiles to authenticated;
grant select (uid, display_name, avatar_color, avatar_url, pet_id,
              is_admin, registration_complete)
  on public.profiles to anon;
grant update (
  display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, gender, birth_date, country, pet_id, bio, tags,
  cover_photos, equipped_frame, equipped_bubble, pet_equipped,
  pet_aura, pet_display, hide_age, age, last_seen, last_seen_at,
  terms_accepted_at, terms_version, room_fx, notif_prefs
) on public.profiles to authenticated;
grant select on public.moments_posts to authenticated;
grant insert (
  id, uid, display_name, avatar_color, avatar_url, body, image_url,
  caption, media_url, kind, media_type, media, expires_at
) on public.moments_posts to authenticated;
grant select on public.moment_comments to authenticated;
grant insert (id, post_id, uid, display_name, body)
  on public.moment_comments to authenticated;
grant select (post_id, uid, created_at)
  on public.moment_likes to authenticated;
grant insert (post_id, uid)
  on public.moment_likes to authenticated;
grant delete on public.moment_likes to authenticated;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moment_likes'
                and column_name = 'id') then
    execute 'grant select (id) on public.moment_likes '
            || 'to authenticated';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'moment_likes'
                and column_name = 'reaction') then
    execute 'grant select (reaction) on public.moment_likes '
            || 'to authenticated';
  end if;
end;
$$;
grant select (post_id, uid, created_at)
  on public.story_views to authenticated;
grant insert (post_id, uid)
  on public.story_views to authenticated;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'story_views'
                and column_name = 'viewed_at') then
    execute 'grant select (viewed_at) on public.story_views '
            || 'to authenticated';
  end if;
end;
$$;

-- next_user_uid continua fechado e insert/delete direto continuam
-- revogados: o rollback não reabre alocação nem escrita direta.
do $$
begin
  if to_regprocedure('public.next_user_uid()') is not null then
    execute 'revoke all on function public.next_user_uid() '
            || 'from public, anon, authenticated';
  end if;
  if to_regclass('public.profiles') is not null then
    execute 'revoke insert, delete, truncate on public.profiles '
            || 'from public, anon, authenticated';
  end if;
  if to_regclass('public.moments_posts') is not null then
    execute 'revoke update, delete, truncate on public.moments_posts '
            || 'from public, anon, authenticated';
  end if;
  if to_regclass('public.moment_comments') is not null then
    execute 'revoke update, delete, truncate '
            || 'on public.moment_comments '
            || 'from public, anon, authenticated';
  end if;
  if to_regclass('public.moment_likes') is not null then
    execute 'revoke update, truncate on public.moment_likes '
            || 'from public, anon, authenticated';
  end if;
  if to_regclass('public.story_views') is not null then
    execute 'revoke update, delete, truncate on public.story_views '
            || 'from public, anon, authenticated';
  end if;
  -- profiles_public continua SÓ authenticated no rollback:
  -- revoke de tabela e de coluna para public/anon, select
  -- canônico de authenticated preservado/reposto.
  if to_regclass('public.profiles_public') is not null then
    declare
      r record;
    begin
      for r in
        select a.attname as col
          from pg_attribute a
         where a.attrelid = 'public.profiles_public'::regclass
           and a.attnum > 0 and not a.attisdropped
      loop
        execute format(
          'revoke select (%I), insert (%I), update (%I), '
          || 'references (%I) on public.profiles_public '
          || 'from public, anon',
          r.col, r.col, r.col, r.col);
      end loop;
    end;
    execute 'revoke all on public.profiles_public '
            || 'from public, anon';
    execute 'grant select on public.profiles_public '
            || 'to authenticated';
  end if;
  -- Realtime de contenção: profiles/story_views/moment_likes
  -- fora, moments_posts/moment_comments dentro; demais tabelas
  -- publicadas fora do escopo intocadas. Drift que republicou
  -- tabela sensível é corrigido aqui, nunca reaberto.
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime') then
    declare
      t text;
    begin
      foreach t in array array[
        'profiles', 'story_views', 'moment_likes']
      loop
        if exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime'
                      and schemaname = 'public' and tablename = t) then
          execute format(
            'alter publication supabase_realtime '
            || 'drop table public.%I', t);
        end if;
      end loop;
      foreach t in array array['moments_posts', 'moment_comments']
      loop
        if not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime'
                          and schemaname = 'public'
                          and tablename = t) then
          execute format(
            'alter publication supabase_realtime '
            || 'add table public.%I', t);
        end if;
      end loop;
    end;
    if (select count(*) from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename in ('profiles', 'moments_posts',
                             'moment_comments', 'moment_likes',
                             'story_views')) <> 2 then
      raise exception
        'Realtime fora do conjunto exato do escopo no rollback da 087.';
    end if;
  end if;
  if has_table_privilege('anon', 'public.profiles_public', 'insert')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'insert')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'update')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'delete')
     or has_table_privilege(
          'authenticated', 'public.profiles_public', 'truncate') then
    raise exception
      'profiles_public continua gravável no rollback da 087.';
  end if;
  if has_table_privilege('anon', 'public.profiles_public', 'select')
     or has_table_privilege(
          'public', 'public.profiles_public', 'select')
     or not has_table_privilege(
          'authenticated', 'public.profiles_public', 'select') then
    raise exception
      'profiles_public fora do contrato no rollback da 087.';
  end if;
  -- Drift conferido: coluna sensível/marcador fora do select e do
  -- update do cliente, estado da ponte privado e preservado
  -- (1 linha, applied_at original no passado — rollback não
  -- apaga, não renova e não concede o estado).
  if exists (
    select 1 from (values
      ('email'), ('birth_date'), ('auth_id'), ('peer_id'),
      ('room_code'), ('ban_reason'), ('banned_by'),
      ('ban_protocol'), ('panel_revoked_by'),
      ('panel_revoked_reason'), ('photo_removed_by'),
      ('registration_completed_at')) as c(col)
     where has_column_privilege(
             'authenticated', 'public.profiles', c.col, 'select')
        or has_column_privilege(
             'anon', 'public.profiles', c.col, 'select')
        or has_column_privilege(
             'public', 'public.profiles', c.col, 'select')) then
    raise exception
      'Coluna sensível legível após o rollback da 087 (drift não corrigido).';
  end if;
  if has_column_privilege(
       'authenticated', 'public.profiles',
       'registration_completed_at', 'update')
     or has_table_privilege(
          'authenticated', 'public.falou_bridge_087_state', 'select')
     or has_table_privilege(
          'anon', 'public.falou_bridge_087_state', 'select')
     or has_table_privilege(
          'public', 'public.falou_bridge_087_state', 'select')
     or (select count(*) from public.falou_bridge_087_state) <> 1
     or exists (select 1 from public.falou_bridge_087_state
                 where applied_at is null or applied_at > now()) then
    raise exception
      'Marcador/estado da ponte fora do contrato no rollback da 087.';
  end if;
end;
$$;

commit;

-- Conferência pós-rollback (somente leitura):
-- select count(*) as perfis from public.profiles;
-- select count(*) as posts from public.moments_posts;
--   -> iguais às contagens de antes do rollback (nada apagado).
-- select tablename, policyname, cmd from pg_policies
--  where schemaname='public'
--    and tablename in ('profiles','moments_posts') order by 1,3,2;
--   -> policies fechadas da 087 continuam; nenhuma "true".
-- select has_table_privilege('anon','public.profiles_public','select')
--        as anon_view,  -- false
--        has_table_privilege(
--          'authenticated','public.profiles_public','select')
--        as auth_view;  -- true
-- select schemaname, tablename from pg_publication_tables
--  where pubname='supabase_realtime' order by 1,2;
--   -> profiles/story_views/moment_likes fora; moments_posts e
--      moment_comments dentro; demais tabelas como estavam.
-- select last_value, is_called from public.user_uid_seq;
--   -> nunca conferir sequência com nextval (queima UID).
