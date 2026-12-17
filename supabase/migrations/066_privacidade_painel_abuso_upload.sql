-- Fallou Chat Voice — migração 066 (privacidade, painel, abuso, upload)
-- Rode DEPOIS da 065. NÃO aplicar junto com o rollback.
-- Idempotente e transacional.
--
-- Fecha V22/V24/V25/V26/V31 (metade do servidor):
-- 1. SELECT social mínimo: follows/likes/visitas/tarefas só de quem
--    participa; uid_promotions sai do público (e-mail de staff não
--    vaza) e vira RPC estreita da própria promoção/adoção.
-- 2. Busca do painel /pn só UID 1–3 verificados, LIKE escapado;
--    busca pública separada, sem e-mail, só cadastro completo.
-- 3. Verificador uniforme falou_verified_actor_uid(3) em
--    admin_new_room_code/admin_delete_room/admin_clear_official e
--    set_admin_panel_revoked: staff com painel retirado não mantém
--    poder por função esquecida (V24). Trocar código de sala move
--    senha/passes/tentativas/convites/profiles.room_code; apagar
--    sala limpa o estado chaveado por código.
-- 4. Rate limit no banco por UID/bucket (DM, Momento, story,
--    comentário, follow, denúncia, visita). O trigger NÃO usa
--    current_user (dentro de security definer ele é o dono e o
--    limite nunca disparava — B2): quem decide é o papel do JWT.
--    DM de megafone só é isenta com prova de débito confirmado
--    (megaphone_sends), nunca pelo kind declarado.
-- 5. Cota/reserva de upload: upload_sign_reserve gera public_id no
--    servidor, whitelist de finalidade/formato, teto diário; a API
--    assina só o que a reserva autorizou (V26). Foto de CADASTRO
--    (purpose='avatar') aceita sessão confirmada ainda sem perfil
--    ou com cadastro incompleto, com cota/pasta próprias e só
--    imagem — sem abrir upload geral (B1). Preset signed e chaves
--    no Cloudinary/Vercel continuam com o Gabriel.
-- 6. push_deliveries: mesmo fato de push não repete (dedupe por
--    fato gravado, B7); a API reclama o fato antes de enviar.
-- Rollback: 066_..._rollback.sql (reabre selects/busca 1–50 e tira
-- rate limit/cota; dito lá).

begin;

set local check_function_bodies = off;

-- ============ A. SELECT social mínimo ============
drop policy if exists "follows select" on public.follows;
create policy "follows select" on public.follows
  for select
  using (
    public.falou_my_uid() in (follower_uid, following_uid)
    or public.falou_is_verified_staff(3)
  );

drop policy if exists "moment_likes select" on public.moment_likes;
create policy "moment_likes select" on public.moment_likes
  for select
  using (
    public.falou_my_uid() = uid
    or exists (select 1 from public.moments_posts p
                where p.id = post_id
                  and p.uid = public.falou_my_uid())
  );

drop policy if exists "profile_visits select" on public.profile_visits;
create policy "profile_visits select" on public.profile_visits
  for select using (public.falou_my_uid() = visited_uid);

drop policy if exists "daily_tasks select" on public.daily_tasks;
create policy "daily_tasks select" on public.daily_tasks
  for select using (public.falou_my_uid() = uid);

-- Contagens públicas de seguidor sem expor a lista: RPC agregada.
create or replace function public.profile_social_counts(p_uid bigint)
returns table (followers integer, following integer)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
begin
  if me is null or not public.falou_is_complete(me)
     or not public.falou_is_complete(p_uid) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query select
    (select count(*)::integer from public.follows f
      where f.following_uid = p_uid),
    (select count(*)::integer from public.follows f
      where f.follower_uid = p_uid);
end;
$$;

revoke all on function public.profile_social_counts(bigint)
  from public, anon;
grant execute on function public.profile_social_counts(bigint)
  to authenticated;

-- ============ B. Promoções fora do público (V22/V31) ============
revoke select, insert, update, delete on public.uid_promotions
  from anon, authenticated;
drop policy if exists "uid_promotions select" on public.uid_promotions;
create policy "uid_promotions select" on public.uid_promotions
  for select using (false);
drop policy if exists "uid_promotions update" on public.uid_promotions;
create policy "uid_promotions update" on public.uid_promotions
  for update using (false) with check (false);

create or replace function public.my_pending_promotion()
returns table (old_uid bigint, new_uid bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  my_email text := public.falou_confirmed_auth_email();
begin
  if my_email is null then
    return;
  end if;
  return query
    select pr.old_uid, pr.new_uid
      from public.uid_promotions pr
     where lower(coalesce(pr.promoted_email, '')) = my_email
       and pr.adopted_at is null
     order by pr.created_at desc
     limit 1;
end;
$$;

revoke all on function public.my_pending_promotion() from public, anon;
grant execute on function public.my_pending_promotion()
  to authenticated;

create or replace function public.adopt_my_promotion()
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  my_email text := public.falou_confirmed_auth_email();
  me bigint := public.falou_my_uid();
begin
  if my_email is null or me is null then
    return false;
  end if;
  update public.uid_promotions
     set adopted_at = now()
   where lower(coalesce(promoted_email, '')) = my_email
     and new_uid = me
     and adopted_at is null;
  return found;
end;
$$;

revoke all on function public.adopt_my_promotion() from public, anon;
grant execute on function public.adopt_my_promotion()
  to authenticated;

-- ============ C. Busca do painel só 1–3, LIKE escapado ============
create or replace function public.falou_like_escape(p_text text)
returns text
language sql
immutable
as $$
  select replace(replace(replace(coalesce(p_text, ''),
    '\', '\\'), '%', '\%'), '_', '\_');
$$;

revoke all on function public.falou_like_escape(text)
  from public, anon, authenticated;

create or replace function public.admin_search_users(p_query text default '')
returns table (
  uid bigint, provider text, display_name text, avatar_color text,
  avatar_url text, xp bigint, gender text, language text,
  interests text[], vibe text, created_at timestamptz,
  cover_photos text[], bio text, tags text[], is_admin boolean,
  equipped_frame text, equipped_bubble text, display_tag text,
  last_seen_at timestamptz, banned_at timestamptz,
  banned_until timestamptz, photo_removed_at timestamptz,
  panel_revoked_at timestamptz, panel_revoked_by bigint,
  panel_revoked_reason text, pet_id text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  q text := lower(trim(coalesce(p_query, '')));
  q_plain text;
  q_like text;
  q_plain_like text;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: busca do painel é só UID 1, 2 e 3.'
      using errcode = '42501';
  end if;
  q_plain := translate(q,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
  q_like := public.falou_like_escape(q);
  q_plain_like := public.falou_like_escape(q_plain);
  return query
    select p.uid, p.provider, p.display_name, p.avatar_color,
           p.avatar_url, p.xp::bigint, p.gender, p.language, p.interests,
           p.vibe, p.created_at, p.cover_photos, p.bio, p.tags,
           p.is_admin, p.equipped_frame, p.equipped_bubble,
           p.display_tag, p.last_seen_at, p.banned_at, p.banned_until,
           p.photo_removed_at, p.panel_revoked_at, p.panel_revoked_by,
           p.panel_revoked_reason, p.pet_id
      from public.profiles p
     where p.uid <> 0
       and (q = ''
         or p.uid::text like '%' || q_like || '%' escape '\'
         or translate(lower(coalesce(p.display_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüçñ',
              'aaaaaeeeeiiiiooooouuuucn')
            like '%' || q_plain_like || '%' escape '\'
         or lower(coalesce(p.email, ''))
            like '%' || q_like || '%' escape '\')
     order by (q <> '' and p.uid::text = q) desc,
              (q <> '' and lower(coalesce(p.email, '')) = q) desc,
              p.created_at desc
     limit 50;
end;
$$;

revoke all on function public.admin_search_users(text) from public, anon;
grant execute on function public.admin_search_users(text)
  to authenticated;

-- Busca pública de pessoas: sem e-mail, só completo, com limite.
create or replace function public.people_search(p_query text)
returns table (
  uid bigint, display_name text, avatar_url text, avatar_color text,
  pet_id text, country text, equipped_frame text, level integer
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  q text := lower(trim(coalesce(p_query, '')));
  q_like text;
begin
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  if length(q) < 2 then
    return;
  end if;
  q_like := public.falou_like_escape(translate(q,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn'));
  return query
    select p.uid, p.display_name, p.avatar_url, p.avatar_color,
           p.pet_id, p.country, p.equipped_frame, p.level
      from public.profiles p
     where p.registration_complete
       and p.uid <> 0
       and (p.uid::text = q
         or translate(lower(coalesce(p.display_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüçñ',
              'aaaaaeeeeiiiiooooouuuucn')
            like '%' || q_like || '%' escape '\')
     order by (p.uid::text = q) desc, p.last_seen_at desc nulls last
     limit 30;
end;
$$;

revoke all on function public.people_search(text) from public, anon;
grant execute on function public.people_search(text) to authenticated;

-- ============ D. Verificador uniforme (V24) ============
create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode gerar novo ID de sala.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid for update;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_chars,
        1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    exit when not exists (select 1 from public.rooms where code = v_code);
  end loop;
  update public.rooms set code = v_code where owner_uid = p_owner_uid;
  -- Estado chaveado por código acompanha a troca.
  update public.room_passwords set room_code = v_code
   where room_code = old_code;
  update public.room_password_grants set room_code = v_code
   where room_code = old_code;
  update public.room_password_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_password_room_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_invites set room_code = v_code
   where room_code = old_code;
  update public.profiles set room_code = v_code
   where uid = p_owner_uid;
  return v_code;
end;
$$;

revoke all on function public.admin_new_room_code(bigint)
  from public, anon;
grant execute on function public.admin_new_room_code(bigint)
  to authenticated;

create or replace function public.admin_delete_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode deletar sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono não pode ser deletada.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  delete from public.room_password_grants where room_code = old_code;
  delete from public.room_password_attempts where room_code = old_code;
  delete from public.room_password_room_attempts
   where room_code = old_code;
  delete from public.room_passwords where room_code = old_code;
  delete from public.room_invites where room_code = old_code;
  delete from public.rooms where owner_uid = p_owner_uid;
  update public.profiles set room_code = null where uid = p_owner_uid;
end;
$$;

revoke all on function public.admin_delete_room(bigint)
  from public, anon;
grant execute on function public.admin_delete_room(bigint)
  to authenticated;

create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  v_count integer;
begin
  if actor is null then
    raise exception 'Só UID 1, 2 e 3 podem limpar o canal oficial.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official()
  to authenticated;

-- Mesmo verificador para tirar/devolver painel (V24).
create or replace function public.set_admin_panel_revoked(
  p_target_uid bigint,
  p_revoked boolean,
  p_reason text default null
)
returns table (
  target_uid bigint,
  revoked boolean,
  revoked_at timestamptz,
  revoked_by bigint,
  reason text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  target public.profiles%rowtype;
begin
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão verificada e painel ativo pode tirar/devolver painel.'
      using errcode = '42501';
  end if;

  -- O painel do UID 1 nunca pode ser retirado. Sem exceção.
  if p_target_uid = 1 then
    raise exception 'O painel do UID 1 nunca pode ser retirado.'
      using errcode = '42501';
  end if;
  if p_target_uid is null or p_target_uid < 2 or p_target_uid > 50 then
    raise exception 'Só dá para tirar/devolver painel de ADM (UID 2–50).';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode tirar o seu próprio painel.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'Só o UID 1 mexe no painel do UID 2 e do UID 3.';
  end if;

  select * into target from public.profiles where uid = p_target_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;

  if p_revoked then
    update public.profiles
       set panel_revoked_at = now(),
           panel_revoked_by = actor_uid,
           panel_revoked_reason = nullif(left(trim(coalesce(p_reason, '')), 500), '')
     where uid = p_target_uid
     returning * into target;
  else
    update public.profiles
       set panel_revoked_at = null,
           panel_revoked_by = null,
           panel_revoked_reason = null
     where uid = p_target_uid
     returning * into target;
  end if;

  return query select
    target.uid,
    target.panel_revoked_at is not null,
    target.panel_revoked_at,
    target.panel_revoked_by,
    target.panel_revoked_reason;
end;
$$;

-- 2. Escrita SÓ pela função set_admin_panel_revoked (SECURITY DEFINER):
--   where proname='set_admin_panel_revoked'; -> 1 linha, prosecdef=true
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from public;
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from anon;
grant execute on function public.set_admin_panel_revoked(bigint, boolean, text) to authenticated;

-- ============ D. Oficial vestida fora do UID 1 não é mais apagada ============
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  if TG_OP = 'UPDATE' and not privileged then
    NEW.uid := OLD.uid;
    -- E-mail NUNCA muda por UPDATE direto — nem quando está vazio
    -- (B7: gravar e-mail arbitrário em perfil sem e-mail era
    -- squatting do e-mail de quem ainda vai se cadastrar; vínculo
    -- de e-mail é só register_profile com sessão confirmada).
    NEW.email := OLD.email;
    NEW.auth_id := OLD.auth_id;
    -- Campos do servidor também não são editáveis pelo dono da
    -- linha: código da sala, moedas legadas, aceite de termos,
    -- provedor e data de criação só mudam por RPC/SQL Editor.
    NEW.room_code := OLD.room_code;
    NEW.coins := OLD.coins;
    NEW.terms_accepted_at := OLD.terms_accepted_at;
    NEW.terms_version := OLD.terms_version;
    NEW.provider := OLD.provider;
    NEW.created_at := OLD.created_at;
  end if;
  if TG_OP = 'INSERT' and not privileged then
    if NEW.uid between 1 and 50 then
      raise exception 'UID reservado para administradores'
        using errcode = '42501';
    end if;
    -- Insert direto (se algum grant voltar) não planta e-mail/
    -- sessão de outra pessoa: só o e-mail confirmado da própria
    -- sessão e o próprio auth_id sobrevivem.
    if lower(coalesce(NEW.email, ''))
         <> coalesce(public.falou_confirmed_auth_email(), '') then
      NEW.email := null;
    end if;
    if NEW.auth_id is distinct from auth.uid() then
      NEW.auth_id := null;
    end if;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.is_admin := NEW.uid between 1 and 50;
  -- A Moldura Oficial pode ser enviada pelo UID 1 no painel (2026-12-12),
  -- então vestir fora do UID 1 não é mais apagado. A TAG de exibição
  -- continua só do UID 1.
  if NEW.uid <> 1 then
    NEW.display_tag := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();

create or replace function public.falou_protect_accessory()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.category := left(coalesce(NEW.category, ''), 20);
  NEW.accessory_id := left(coalesce(NEW.accessory_id, ''), 60);
  return NEW;
end;
$$;

drop trigger if exists falou_protect_accessory on public.accessories_owned;
create trigger falou_protect_accessory
  before insert on public.accessories_owned
  for each row execute function public.falou_protect_accessory();

-- ============ E. Rate limit no banco (V25) ============
create table if not exists public.rate_limit_events (
  uid bigint not null,
  bucket text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limit_events_idx
  on public.rate_limit_events (uid, bucket, created_at desc);
alter table public.rate_limit_events enable row level security;

create or replace function public.falou_rate_limit(
  p_uid bigint, p_bucket text, p_max integer, p_window interval
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  if p_uid is null or p_uid = 1 then
    return;
  end if;
  perform pg_advisory_xact_lock(
    hashtext('fallou-rate-' || p_bucket || '-' || p_uid::text));
  select count(*) into n from public.rate_limit_events e
   where e.uid = p_uid and e.bucket = p_bucket
     and e.created_at > now() - p_window;
  if n >= p_max then
    raise exception 'Muitas ações em pouco tempo. Tente de novo daqui a pouco.'
      using errcode = '42501';
  end if;
  insert into public.rate_limit_events (uid, bucket)
  values (p_uid, p_bucket);
  -- Limpeza oportunista barata.
  if random() < 0.01 then
    delete from public.rate_limit_events
     where created_at <= now() - interval '2 days';
  end if;
end;
$$;

revoke all on function public.falou_rate_limit(bigint, text, integer, interval)
  from public, anon, authenticated;

create or replace function public.falou_rate_limit_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  -- B2: NUNCA current_user aqui. A função é security definer, então
  -- current_user é o DONO (postgres) em todo insert — o limite
  -- nunca disparava. Quem identifica a origem é o papel do JWT da
  -- requisição (request.jwt.claims), que NÃO muda dentro de função
  -- security definer. Sem JWT e sessão direta de manutenção
  -- (SQL Editor/cron como postgres) é a única passagem livre.
  v_role text := coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb
      ->> 'role', '');
begin
  if v_role = 'service_role'
     or (v_role = ''
         and session_user in ('postgres', 'service_role',
                              'supabase_admin')) then
    return NEW;
  end if;
  if TG_TABLE_NAME = 'direct_messages' then
    -- Isenção SÓ com prova: kind='megaphone' + chave de megafone
    -- CONFIRMADO (débito feito) do próprio remetente. Kind forjado
    -- em insert direto já cai na política da 065 (kind='dm') e,
    -- mesmo se passasse, aqui contaria no limite de DM (B2).
    -- from_uid 0 é a transmissão oficial (insert direto com 0 não
    -- passa na política: falou_my_uid() nunca é 0).
    if NEW.from_uid <> 0
       and not (
         coalesce(NEW.kind, 'dm') = 'megaphone'
         and NEW.megaphone_key is not null
         and exists (select 1 from public.megaphone_sends ms
                      where ms.idempotency_key = NEW.megaphone_key
                        and ms.uid = NEW.from_uid
                        and ms.status = 'confirmed')
       ) then
      perform public.falou_rate_limit(
        NEW.from_uid, 'dm', 60, interval '1 minute');
    end if;
  elsif TG_TABLE_NAME = 'moments_posts' then
    if NEW.kind = 'story' then
      perform public.falou_rate_limit(
        NEW.uid, 'story', 20, interval '1 day');
    else
      perform public.falou_rate_limit(
        NEW.uid, 'moment', 10, interval '1 hour');
    end if;
  elsif TG_TABLE_NAME = 'moment_comments' then
    perform public.falou_rate_limit(
      NEW.uid, 'comment', 30, interval '10 minutes');
  elsif TG_TABLE_NAME = 'follows' then
    perform public.falou_rate_limit(
      NEW.follower_uid, 'follow', 60, interval '1 hour');
  elsif TG_TABLE_NAME = 'reports' then
    perform public.falou_rate_limit(
      NEW.reporter_uid, 'report', 10, interval '1 day');
  elsif TG_TABLE_NAME = 'profile_visits' then
    perform public.falou_rate_limit(
      NEW.visitor_uid, 'visit', 100, interval '1 hour');
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_rate_dm on public.direct_messages;
create trigger falou_rate_dm
  before insert on public.direct_messages
  for each row execute function public.falou_rate_limit_trigger();

drop trigger if exists falou_rate_moment on public.moments_posts;
create trigger falou_rate_moment
  before insert on public.moments_posts
  for each row execute function public.falou_rate_limit_trigger();

drop trigger if exists falou_rate_comment on public.moment_comments;
create trigger falou_rate_comment
  before insert on public.moment_comments
  for each row execute function public.falou_rate_limit_trigger();

drop trigger if exists falou_rate_follow on public.follows;
create trigger falou_rate_follow
  before insert on public.follows
  for each row execute function public.falou_rate_limit_trigger();

drop trigger if exists falou_rate_report on public.reports;
create trigger falou_rate_report
  before insert on public.reports
  for each row execute function public.falou_rate_limit_trigger();

drop trigger if exists falou_rate_visit on public.profile_visits;
create trigger falou_rate_visit
  before insert on public.profile_visits
  for each row execute function public.falou_rate_limit_trigger();

-- ============ F. Reserva/cota de upload (V26 + B1) ============
-- auth_id guarda QUEM reservou mesmo sem perfil ainda (foto de
-- cadastro): uid é o perfil quando já existe. Uma das duas
-- identidades é obrigatória.
create table if not exists public.upload_signatures (
  id uuid primary key default gen_random_uuid(),
  uid bigint references public.profiles (uid)
    on delete cascade on update cascade,
  auth_id uuid,
  purpose text not null,
  format text not null,
  public_id text not null unique,
  created_at timestamptz not null default now(),
  check (uid is not null or auth_id is not null)
);
alter table public.upload_signatures
  add column if not exists auth_id uuid;
alter table public.upload_signatures
  alter column uid drop not null;
create index if not exists upload_signatures_uid_idx
  on public.upload_signatures (uid, created_at desc);
create index if not exists upload_signatures_auth_idx
  on public.upload_signatures (auth_id, created_at desc);
alter table public.upload_signatures enable row level security;
-- Sem políticas: só a RPC security definer abaixo acessa.

create or replace function public.upload_sign_reserve(
  p_purpose text, p_format text
)
returns table (public_id text, folder text, allowed_formats text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  my_auth uuid := auth.uid();
  my_email text := public.falou_confirmed_auth_email();
  fmt text := lower(trim(coalesce(p_format, '')));
  is_video boolean;
  is_audio boolean;
  complete boolean := me is not null and public.falou_is_complete(me);
  profile_email text;
  today_count integer;
  recent_count integer;
  v_public_id text;
  v_folder text;
begin
  -- Sessão com e-mail confirmado é o piso para QUALQUER upload.
  if my_auth is null or my_email is null then
    raise exception 'Sessão verificada necessária: confirme seu e-mail.'
      using errcode = '42501';
  end if;
  -- Perfil vinculado com e-mail divergente da sessão confirmada
  -- não reserva em nome desse UID (e-mail vazio de conta antiga
  -- ainda pode subir a foto e vincular no register_profile).
  if me is not null then
    select p.email into profile_email
      from public.profiles p where p.uid = me;
    if coalesce(profile_email, '') <> ''
       and lower(profile_email) <> my_email then
      raise exception 'E-mail da sessão não bate com o do perfil.'
        using errcode = '42501';
    end if;
  end if;
  if p_purpose not in
     ('avatar','cover','moment','story','room','chat','dm') then
    raise exception 'Finalidade de upload inválida.';
  end if;
  is_video := fmt in ('mp4','webm','mov');
  is_audio := fmt in ('mp3','m4a','ogg','wav');
  if not is_video and not is_audio
     and fmt not in ('jpg','jpeg','png','webp','gif') then
    raise exception 'Formato de arquivo não permitido.';
  end if;

  if not complete then
    -- B1 (deadlock do cadastro): foto é obrigatória para completar,
    -- então sessão confirmada SEM perfil ou com rascunho incompleto
    -- pode subir SÓ a foto de perfil (purpose='avatar', só imagem
    -- jpg/jpeg/png/webp), com cota e pasta próprias. Nenhuma outra
    -- finalidade abre antes do cadastro completo.
    if p_purpose <> 'avatar' or is_video or is_audio
       or fmt not in ('jpg','jpeg','png','webp') then
      raise exception 'Complete seu cadastro para enviar arquivo.'
        using errcode = '42501';
    end if;
    if me is not null and public.falou_room_banned(me) then
      raise exception 'Conta suspensa.' using errcode = '42501';
    end if;
    -- Cota própria do cadastro, contada pela sessão (auth_id):
    -- 5 reservas em 10 minutos, 10 por dia (America/Sao_Paulo).
    select count(*) into recent_count
      from public.upload_signatures u
     where u.auth_id = my_auth
       and u.purpose = 'avatar'
       and u.created_at > now() - interval '10 minutes';
    if recent_count >= 5 then
      raise exception 'Muitas tentativas de foto. Tente de novo daqui a pouco.'
        using errcode = '42501';
    end if;
    select count(*) into today_count
      from public.upload_signatures u
     where u.auth_id = my_auth
       and u.purpose = 'avatar'
       and (u.created_at at time zone 'America/Sao_Paulo')::date
           = public.falou_today_sp();
    if today_count >= 10 then
      raise exception 'Limite de fotos de cadastro de hoje atingido.'
        using errcode = '42501';
    end if;
    -- Pasta própria da sessão: ninguém reserva dentro da pasta de
    -- outro usuário nem na pasta geral de avatar completo.
    v_folder := 'fallou/registration/' || my_auth::text || '/avatar';
    v_public_id := 'avatar-' ||
      replace(gen_random_uuid()::text, '-', '');
    insert into public.upload_signatures
      (uid, auth_id, purpose, format, public_id)
    values (me, my_auth, p_purpose, fmt,
            v_folder || '/' || v_public_id);
    -- Assina SÓ o formato declarado da foto de cadastro.
    return query select v_public_id, v_folder, fmt;
    return;
  end if;

  perform public.falou_rate_limit(me, 'upload', 10, interval '10 minutes');
  select count(*) into today_count
    from public.upload_signatures u
   where u.uid = me
     and (u.created_at at time zone 'America/Sao_Paulo')::date
         = public.falou_today_sp()
     and ((is_video and u.format in ('mp4','webm','mov'))
       or (not is_video and u.format not in ('mp4','webm','mov')));
  if is_video and today_count >= 5 then
    raise exception 'Limite de vídeos de hoje atingido.'
      using errcode = '42501';
  end if;
  if not is_video and today_count >= 30 then
    raise exception 'Limite de arquivos de hoje atingido.'
      using errcode = '42501';
  end if;
  v_folder := 'fallou/' || me::text || '/' || p_purpose;
  v_public_id := p_purpose || '-' ||
    replace(gen_random_uuid()::text, '-', '');
  insert into public.upload_signatures
    (uid, auth_id, purpose, format, public_id)
  values (me, my_auth, p_purpose, fmt, v_folder || '/' || v_public_id);
  return query select v_public_id, v_folder,
    case when is_video then 'mp4,webm,mov'
         when is_audio then 'mp3,m4a,ogg,wav'
         else 'jpg,jpeg,png,webp,gif' end;
end;
$$;

revoke all on function public.upload_sign_reserve(text, text)
  from public, anon;
grant execute on function public.upload_sign_reserve(text, text)
  to authenticated;

-- ============ G. Push: mesmo fato não repete (B7) ============
-- A API (api/push.ts) reclama o fato gravado (follow/DM/presente/
-- convite/entrada) nesta tabela ANTES de enviar: fact_key único =
-- um push por fato, mesmo com a janela de prova de 10 minutos e
-- chamadas repetidas. Sem entrega (sent=0) a API apaga a reclamação
-- para uma tentativa legítima futura não ficar travada.
create table if not exists public.push_deliveries (
  fact_key text primary key,
  actor_uid bigint not null,
  target_uid bigint not null,
  push_type text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_deliveries_created_idx
  on public.push_deliveries (created_at desc);
alter table public.push_deliveries enable row level security;
revoke all on public.push_deliveries from public, anon, authenticated;
-- Sem políticas: só a API com service_role reclama/lê.
commit;
