-- Fallou Chat Voice — migração 048 (dados pessoais: fechar leitura pública)
-- Rode DEPOIS da migração 047, no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. NÃO apaga nenhum dado.
--
-- PRÉ-REQUISITOS (ordem importa — ver "RISCO" abaixo):
-- 1. Publicar ANTES o cliente novo (db.ts/push.ts/tokens.ts) e as funções
--    api/push.ts + api/livekit-token.ts desta mesma entrega. O cliente novo
--    usa as RPCs daqui e, se elas ainda não existirem, cai para as consultas
--    antigas — ou seja, ele funciona antes E depois desta migração.
-- 2. Criar na Vercel (Production) a variável SUPABASE_SERVICE_ROLE_KEY com a
--    service_role key do projeto Supabase (Settings > API). Ela é usada SÓ
--    no servidor (api/push lê as inscrições push do destinatário;
--    api/livekit-token confere e-mail/bloqueio). NUNCA prefixar com VITE_
--    (iria para o bundle do navegador) e nunca colar em chat/relatório.
--    Sem ela, depois desta migração: push para de entregar, UID 1–50 cai
--    para o PeerJS na voz (token recusado por não conseguir verificar) e a
--    checagem de bloqueio dono↔usuário no token é pulada. O app não quebra,
--    mas a proteção fica incompleta — por isso é pré-requisito.
--
-- O QUE FECHA
-- 1. profiles.email e profiles.birth_date: leitura pública removida por
--    privilégio de COLUNA (RLS é por linha, não por coluna). anon e
--    authenticated só leem as colunas públicas listadas na seção C.
--    Quem precisa do dado usa RPC SECURITY DEFINER estreita:
--    - profile_by_session_email(): perfil do e-mail CONFIRMADO da sessão
--      (login Google) — ninguém consulta e-mail de terceiro.
--    - claimable_admin_uid(): slot 1–50 livre/meu, pela sessão.
--    - profile_uid_collision(uid, email): só sim/não (colisão de UID no
--      cadastro/sync), sem devolver o e-mail gravado.
--    - admin_profile_has_email(uid): só staff verificada UID 1–3, só sim/não
--      (painel /pn, aviso de adoção de ID).
--    - profile_public_age(uid): só a IDADE em anos (e só se hide_age=false);
--      a data de nascimento de TERCEIRO nunca sai do banco.
--    - my_cloud_profile(): o perfil COMPLETO do próprio dono (inclui
--      birth_date/terms dele) pelo e-mail confirmado da sessão — restaura
--      a conta em outro aparelho sem abrir leitura pública.
--    View profiles_public com as colunas públicas + idade calculada, para
--    consultas futuras sem tocar na tabela.
-- 2. push_subscriptions: SELECT/INSERT/UPDATE/DELETE diretos revogados de
--    anon/authenticated. Inscrição sai/entram só por RPC (save/delete, com
--    trava de vínculo) e a entrega é do servidor (/api/push com
--    service_role). Endpoint + chaves p256dh/auth de terceiros deixam de
--    ser legíveis com a anon key.
-- 3. reports: SELECT só para staff verificada (UID 1–50, mesma faixa que
--    muda o status na 025) ou para o próprio denunciante (transitório:
--    denunciante ainda não vinculado continua vendo a própria linha, o que
--    também mantém o INSERT ... RETURNING id funcionando). UPDATE/DELETE
--    diretos revogados — status só pela RPC admin_set_report_status (025).
-- 4. user_remarks e blocked_users: leitura direta revogada (sem despejo em
--    massa com a anon key). Acesso por RPC estreita: my_remarks /
--    save_remark / remove_remark, my_blocked_uids / is_blocked /
--    remove_block. Trava transitória igual à 029/030: linha de usuário já
--    VINCULADO (auth_id) só o dono com sessão mexe/lê; usuário ainda não
--    vinculado continua funcionando como hoje (senão ele perderia apelidos
--    e bloqueios sincronizados até vincular).
-- 5. room_members: escrita em linha alheia fechada para quem já vinculou.
--    INSERT/UPDATE/DELETE só se: a linha é minha (sessão), ou o alvo ainda
--    não vinculou (legado transitório), ou eu sou o dono vinculado da sala,
--    ou staff verificada UID 1–3. Linha do UID 1, depois de vinculado, só o
--    próprio UID 1 escreve (imunidade). SELECT continua público: presença e
--    cadeiras são a cara da sala (Realtime depende disso).
--
-- O QUE NÃO FECHA AQUI (Fase 2 completa — exige todo mundo vinculado)
-- - Usuário NÃO vinculado não tem identidade verificável: para ele, as RPCs
--   acima aceitam o UID declarado (oráculo por UID: dá para perguntar
--   apelidos/bloqueios/colisão de um UID por vez, mas não despejar a tabela
--   inteira numa consulta). Quando todos vincularem, trocar
--   falou_can_act_for() por "só a própria sessão" sem exceção.
-- - profiles: coins/notif_prefs/room_fx/terms_version também saem da
--   leitura pública nesta migração (terms_accepted_at fica: é o metadado
--   que o cliente usa para saber se o cadastro está completo), mas a
--   ESCRITA de saldo/XP/perfil de linha não
--   vinculada continua aberta (economia autoritativa é Fase 2).
-- - auth_id e peer_id continuam legíveis (o cliente usa os dois: checagem de
--   vínculo e chamada P2P). Não são credenciais, mas na Fase 2 devem sair
--   da lista pública junto com ban_reason/ban_protocol/panel_revoked_reason
--   (hoje legíveis; o painel e a tela de banimento leem direto).
-- - Lista negra da SALA (blacklist de expulsão) vive só no aparelho/P2P
--   (localStorage + wire), não existe tabela: o servidor do token LiveKit
--   não tem como conferir. Criar room_blacklist + sincronizar no cliente é
--   trabalho futuro; por ora o token confere blocked_users dono↔usuário.
-- - Admin nomeado da sala (não-dono) não existe no banco: escrita dele em
--   cadeira de usuário vinculado pode ser recusada aqui (o estado local da
--   sala continua; o dono da cadeira repara a própria linha).
--
-- RISCO DE APLICAR
-- - Cliente ANTIGO (cache) depois desta migração: busca de perfil/Planeta
--   pede email na lista de colunas e recebe erro de permissão (lista vazia
--   até atualizar — o vigia de versão força a atualização). Por isso o
--   cliente novo vai ANTES. Push de cliente antigo também para (lia a
--   inscrição do destinatário direto).
-- - Sem SUPABASE_SERVICE_ROLE_KEY na Vercel: ver pré-requisito 2.
-- - Staff UID 4–50 / UID 2–3 sem sessão Google verificada perde a lista de
--   denúncias da nuvem (já perdia a mudança de status na 025; coerente).
-- - Rollback: 048_dados_pessoais_rollback.sql restaura privilégios e
--   políticas anteriores (não apaga dados nem as RPCs — elas ficam inertes).
--
-- COMO VERIFICAR (depois de aplicar)
-- 1. Colunas fechadas (SQL Editor é privilegiado; o teste real é pela API
--    com a anon key):
--      curl "$SUPABASE_URL/rest/v1/profiles?select=uid,email" \
--        -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
--      -> erro 42501 permission denied for column email (idem birth_date).
--      select=uid,display_name -> 200 com os perfis.
-- 2. select proname, prosecdef from pg_proc where proname in
--    ('profile_by_session_email','claimable_admin_uid',
--     'profile_uid_collision','admin_profile_has_email',
--     'profile_public_age','save_push_subscription',
--     'delete_push_subscription','my_blocked_uids','is_blocked',
--     'remove_block','my_remarks','save_remark','remove_remark',
--     'falou_can_write_room_member','falou_is_verified_staff',
--     'my_cloud_profile');
--    -> 16 linhas, prosecdef=true em todas.
-- 3. select tablename, policyname, cmd from pg_policies
--     where schemaname='public' and tablename in
--     ('reports','room_members') order by 1,3;
--    -> reports select com falou_is_verified_staff; room_members
--       insert/update/delete com falou_can_write_room_member.
-- 4. select grantee, privilege_type from information_schema.role_table_grants
--     where table_schema='public' and table_name in
--     ('push_subscriptions','user_remarks')
--     and grantee in ('anon','authenticated');
--    -> nenhuma linha.
-- 5. Fumaça no app (2 aparelhos se der): buscar usuário, abrir perfil de
--    terceiro (idade aparece, e-mail não), bloquear/desbloquear, apelido,
--    denunciar e ver no painel (UID 1 Google), ligar push e receber,
--    entrar em sala como ouvinte e subir na cadeira falando, dono desce
--    alguém do palco, UID 1 entra e senta em sala dos outros.

-- ============ A. Ajudantes (idempotentes) ============

-- Mesma definição da 029 (recriada para a 048 não depender de memória).
create or replace function public.falou_my_uid()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select uid from public.profiles where auth_id = auth.uid() limit 1;
$$;

create or replace function public.falou_uid_linked(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where uid = p_uid and auth_id is not null
  );
$$;

revoke all on function public.falou_my_uid() from public;
grant execute on function public.falou_my_uid() to anon, authenticated;
revoke all on function public.falou_uid_linked(bigint) from public;
grant execute on function public.falou_uid_linked(bigint) to anon, authenticated;

-- Staff verificada utilizável em política RLS (a falou_verified_actor_uid
-- da 025/038 é revogada de anon/authenticated de propósito; esta só devolve
-- sim/não e não expõe quem é o ator).
create or replace function public.falou_is_verified_staff(p_max_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_verified_actor_uid(p_max_uid) is not null;
$$;

revoke all on function public.falou_is_verified_staff(bigint) from public;
grant execute on function public.falou_is_verified_staff(bigint)
  to anon, authenticated;

-- Posso agir por este UID? Transitório (029/030): vinculado só com a
-- própria sessão; não vinculado segue legado até vincular (Fase 2 remove
-- a exceção). Interno: sem grant para anon/authenticated — só as RPCs
-- SECURITY DEFINER abaixo chamam.
create or replace function public.falou_can_act_for(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not public.falou_uid_linked(p_uid)
      or public.falou_my_uid() = p_uid;
$$;

revoke all on function public.falou_can_act_for(bigint) from public;
revoke all on function public.falou_can_act_for(bigint) from anon;
revoke all on function public.falou_can_act_for(bigint) from authenticated;

-- ============ B. RPCs estreitas de profiles (sem e-mail/data crus) ============

-- Perfil do e-mail confirmado da sessão (login Google reutiliza o UID).
create or replace function public.profile_by_session_email()
returns table (uid bigint, display_name text, avatar_url text)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.uid, p.display_name, p.avatar_url
    from public.profiles p
   where public.falou_confirmed_auth_email() is not null
     and lower(coalesce(p.email, '')) = public.falou_confirmed_auth_email()
   limit 1;
$$;

revoke all on function public.profile_by_session_email() from public;
revoke all on function public.profile_by_session_email() from anon;
grant execute on function public.profile_by_session_email() to authenticated;

-- Menor slot administrativo (1–50) livre ou já meu, pela sessão verificada.
create or replace function public.claimable_admin_uid()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text := public.falou_confirmed_auth_email();
  v_uid bigint;
begin
  if v_email is null or v_email = '' then
    return null;
  end if;
  select s.slot into v_uid
    from generate_series(1, 50) as s(slot)
    left join public.profiles p on p.uid = s.slot
   where p.uid is null
      or coalesce(p.email, '') = ''
      or lower(p.email) = v_email
   order by s.slot
   limit 1;
  return v_uid;
end;
$$;

revoke all on function public.claimable_admin_uid() from public;
revoke all on function public.claimable_admin_uid() from anon;
grant execute on function public.claimable_admin_uid() to authenticated;

-- Colisão de UID: a linha existe com OUTRO e-mail? Só sim/não.
-- Com sessão verificada, o e-mail da sessão manda (p_email é ignorado).
create or replace function public.profile_uid_collision(
  p_uid bigint,
  p_email text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text := coalesce(
    nullif(public.falou_confirmed_auth_email(), ''),
    lower(trim(coalesce(p_email, '')))
  );
  v_stored text;
begin
  select lower(coalesce(email, '')) into v_stored
    from public.profiles where uid = p_uid;
  if not found then
    return false;
  end if;
  return v_stored <> '' and v_email <> '' and v_stored <> v_email;
end;
$$;

revoke all on function public.profile_uid_collision(bigint, text) from public;
grant execute on function public.profile_uid_collision(bigint, text)
  to anon, authenticated;

-- Painel /pn (UID 1–3 verificado): o usuário tem e-mail na conta? Só sim/não.
create or replace function public.admin_profile_has_email(p_uid bigint)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.falou_is_verified_staff(3) then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3).'
      using errcode = '42501';
  end if;
  return exists (
    select 1 from public.profiles
     where uid = p_uid and coalesce(email, '') <> ''
  );
end;
$$;

revoke all on function public.admin_profile_has_email(bigint) from public;
revoke all on function public.admin_profile_has_email(bigint) from anon;
grant execute on function public.admin_profile_has_email(bigint)
  to authenticated;

-- Idade pública em anos (nunca a data). Null se oculta/sem data/fora da faixa.
create or replace function public.profile_public_age(p_uid bigint)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
           when p.birth_date is null or coalesce(p.hide_age, false) then null
           when extract(year from age(current_date, p.birth_date))::int
                between 0 and 120
             then extract(year from age(current_date, p.birth_date))::int
           else null
         end
    from public.profiles p
   where p.uid = p_uid;
$$;

revoke all on function public.profile_public_age(bigint) from public;
grant execute on function public.profile_public_age(bigint)
  to anon, authenticated;

-- Perfil completo do próprio dono, pelo e-mail confirmado da sessão.
create or replace function public.my_cloud_profile()
returns table (
  uid bigint, display_name text, avatar_color text, avatar_url text,
  provider text, gender text, age integer, birth_date date, country text,
  hide_age boolean, bio text, pet_id text, interests text[],
  language text, vibe text, cover_photos text[], tags text[],
  equipped_frame text, equipped_bubble text, xp integer,
  terms_accepted_at timestamptz, terms_version text
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.uid, p.display_name, p.avatar_color, p.avatar_url, p.provider,
         p.gender, p.age, p.birth_date, p.country, p.hide_age, p.bio,
         p.pet_id, p.interests, p.language, p.vibe, p.cover_photos,
         p.tags, p.equipped_frame, p.equipped_bubble, p.xp,
         p.terms_accepted_at, p.terms_version
    from public.profiles p
   where public.falou_confirmed_auth_email() is not null
     and lower(coalesce(p.email, '')) = public.falou_confirmed_auth_email()
   limit 1;
$$;

revoke all on function public.my_cloud_profile() from public;
revoke all on function public.my_cloud_profile() from anon;
grant execute on function public.my_cloud_profile() to authenticated;

-- ============ C. profiles: leitura só das colunas públicas ============
-- Fora da lista (fechadas): id, email, birth_date, coins, notif_prefs,
-- room_fx, terms_version. INSERT/UPDATE continuam como
-- estão (políticas 019/029 + travas 025/038); privilégio de coluna aqui é
-- só de SELECT. WHERE uid=... continua válido (uid está na lista).

revoke select on public.profiles from anon, authenticated;
grant select (
  uid, display_name, avatar_color, avatar_url, age_range, interests,
  language, vibe, xp, level, is_admin, provider, created_at, gender, age,
  cover_photos, bio, tags, equipped_frame, equipped_bubble, display_tag,
  last_seen_at, auth_id, peer_id, room_code,
  banned_at, banned_until, ban_reason, banned_by, ban_protocol,
  photo_removed_at, photo_removed_by,
  panel_revoked_at, panel_revoked_by, panel_revoked_reason,
  pet_id, country, hide_age, pet_equipped, pet_aura, pet_display,
  fallou_star_until, terms_accepted_at
) on public.profiles to anon, authenticated;

-- View pública (mesmas colunas + idade calculada; sem email/birth_date).
-- security_invoker=false (padrão): a view lê como dona (postgres) e expõe
-- só o que está no SELECT dela — por isso a lista é explícita.
create or replace view public.profiles_public as
select
  p.uid, p.display_name, p.avatar_color, p.avatar_url, p.age_range,
  p.interests, p.language, p.vibe, p.xp, p.level, p.is_admin, p.provider,
  p.created_at, p.gender, p.cover_photos, p.bio, p.tags,
  p.equipped_frame, p.equipped_bubble, p.display_tag, p.last_seen_at,
  p.banned_at, p.banned_until, p.photo_removed_at,
  p.pet_id, p.country, p.hide_age, p.pet_equipped, p.pet_aura,
  p.pet_display, p.fallou_star_until,
  case
    when p.birth_date is null or coalesce(p.hide_age, false) then null
    when extract(year from age(current_date, p.birth_date))::int
         between 0 and 120
      then extract(year from age(current_date, p.birth_date))::int
    else null
  end as age_years
from public.profiles p;

revoke all on public.profiles_public from public;
grant select on public.profiles_public to anon, authenticated;

-- ============ D. push_subscriptions: só RPC + servidor ============

create or replace function public.save_push_subscription(
  p_uid bigint,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_types jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.falou_valid_uid(p_uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  if not public.falou_can_act_for(p_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  if p_endpoint is null or length(p_endpoint) > 1000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  if coalesce(length(p_p256dh), 0) not between 10 and 200
     or coalesce(length(p_auth), 0) not between 5 and 100 then
    raise exception 'Chaves de push inválidas.' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (uid, endpoint, p256dh, auth, types)
  values (
    p_uid, p_endpoint, p_p256dh, p_auth,
    coalesce(p_types, '{"follow":true,"gift":true,"invite":true,"message":true}'::jsonb)
  )
  on conflict (uid, endpoint) do update
    set p256dh = excluded.p256dh,
        auth = excluded.auth,
        types = excluded.types,
        updated_at = now();
  return true;
end;
$$;

create or replace function public.delete_push_subscription(
  p_uid bigint,
  p_endpoint text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.falou_can_act_for(p_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  delete from public.push_subscriptions
   where uid = p_uid and endpoint = p_endpoint;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.save_push_subscription(bigint, text, text, text, jsonb) from public;
grant execute on function public.save_push_subscription(bigint, text, text, text, jsonb)
  to anon, authenticated;
revoke all on function public.delete_push_subscription(bigint, text) from public;
grant execute on function public.delete_push_subscription(bigint, text)
  to anon, authenticated;

-- Sem privilégio direto: a anon key não lê endpoint/chave de ninguém.
-- (As políticas da 019 ficam inertes sem privilégio; service_role ignora.)
revoke select, insert, update, delete
  on public.push_subscriptions from anon, authenticated;

-- ============ E. reports: leitura só staff verificada / denunciante ============

drop policy if exists "reports select" on public.reports;
create policy "reports select" on public.reports
  for select
  using (
    (select public.falou_is_verified_staff(50))
    or public.falou_my_uid() = reporter_uid
    or not public.falou_uid_linked(reporter_uid)
  );

-- Status só pela RPC da 025; ninguém apaga denúncia pela API.
drop policy if exists "reports update" on public.reports;
revoke update, delete on public.reports from anon, authenticated;
-- INSERT continua com a política transitória da 030.

-- ============ F. user_remarks: só RPC estreita ============

create or replace function public.my_remarks(p_owner_uid bigint)
returns table (target_uid bigint, remark text)
language sql
stable
security definer
set search_path = public
as $$
  select r.target_uid, r.remark
    from public.user_remarks r
   where r.owner_uid = p_owner_uid
     and public.falou_can_act_for(p_owner_uid);
$$;

create or replace function public.save_remark(
  p_owner_uid bigint,
  p_target_uid bigint,
  p_remark text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.falou_valid_uid(p_owner_uid)
     or not public.falou_valid_uid(p_target_uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  if not public.falou_can_act_for(p_owner_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  insert into public.user_remarks (owner_uid, target_uid, remark)
  values (p_owner_uid, p_target_uid, left(trim(coalesce(p_remark, '')), 20))
  on conflict (owner_uid, target_uid) do update
    set remark = excluded.remark;
  return true;
end;
$$;

create or replace function public.remove_remark(
  p_owner_uid bigint,
  p_target_uid bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.falou_can_act_for(p_owner_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  delete from public.user_remarks
   where owner_uid = p_owner_uid and target_uid = p_target_uid;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.my_remarks(bigint) from public;
grant execute on function public.my_remarks(bigint) to anon, authenticated;
revoke all on function public.save_remark(bigint, bigint, text) from public;
grant execute on function public.save_remark(bigint, bigint, text)
  to anon, authenticated;
revoke all on function public.remove_remark(bigint, bigint) from public;
grant execute on function public.remove_remark(bigint, bigint)
  to anon, authenticated;

revoke select, insert, update, delete
  on public.user_remarks from anon, authenticated;

-- ============ G. blocked_users: leitura só RPC estreita ============
-- INSERT direto continua (política transitória da 030, sem RETURNING).
-- SELECT/DELETE diretos saem: sem despejo da rede de bloqueios.

create or replace function public.my_blocked_uids(p_blocker_uid bigint)
returns setof bigint
language sql
stable
security definer
set search_path = public
as $$
  select b.blocked_uid
    from public.blocked_users b
   where b.blocker_uid = p_blocker_uid
     and b.blocked_uid <> 1
     and public.falou_can_act_for(p_blocker_uid);
$$;

-- O dono da sala bloqueou quem está entrando? Só sim/não, por par.
-- UID 1 nunca está bloqueado (imunidade).
create or replace function public.is_blocked(
  p_blocker_uid bigint,
  p_target_uid bigint
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_target_uid <> 1 and exists (
    select 1 from public.blocked_users
     where blocker_uid = p_blocker_uid
       and blocked_uid = p_target_uid
  );
$$;

create or replace function public.remove_block(
  p_blocker_uid bigint,
  p_target_uid bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.falou_can_act_for(p_blocker_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  delete from public.blocked_users
   where blocker_uid = p_blocker_uid and blocked_uid = p_target_uid;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.my_blocked_uids(bigint) from public;
grant execute on function public.my_blocked_uids(bigint) to anon, authenticated;
revoke all on function public.is_blocked(bigint, bigint) from public;
grant execute on function public.is_blocked(bigint, bigint) to anon, authenticated;
revoke all on function public.remove_block(bigint, bigint) from public;
grant execute on function public.remove_block(bigint, bigint) to anon, authenticated;

revoke select, delete on public.blocked_users from anon, authenticated;

-- ============ H. room_members: sem escrita em linha alheia vinculada ============

create or replace function public.falou_can_write_room_member(
  p_room_id uuid,
  p_uid bigint
)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    -- Imunidade: linha do UID 1 vinculado só ele mesmo escreve.
    (p_uid <> 1
      or not public.falou_uid_linked(1)
      or public.falou_my_uid() = 1)
    and (
      -- Minha linha, ou alvo ainda não vinculado (legado transitório).
      public.falou_can_act_for(p_uid)
      -- Dono vinculado da sala (aprovar cadeira, descer, expulsar).
      or public.falou_my_uid() = (
        select r.owner_uid from public.rooms r where r.id = p_room_id
      )
      -- Staff verificada do painel completo.
      or public.falou_is_verified_staff(3)
    );
$$;

revoke all on function public.falou_can_write_room_member(uuid, bigint) from public;
grant execute on function public.falou_can_write_room_member(uuid, bigint)
  to anon, authenticated;

-- SELECT público continua (presença/cadeiras/Realtime).
drop policy if exists "room_members insert" on public.room_members;
create policy "room_members insert" on public.room_members
  for insert
  with check (public.falou_can_write_room_member(room_id, uid));

drop policy if exists "room_members update" on public.room_members;
create policy "room_members update" on public.room_members
  for update
  using (public.falou_can_write_room_member(room_id, uid))
  with check (public.falou_can_write_room_member(room_id, uid));

drop policy if exists "room_members delete" on public.room_members;
create policy "room_members delete" on public.room_members
  for delete
  using (public.falou_can_write_room_member(room_id, uid));
