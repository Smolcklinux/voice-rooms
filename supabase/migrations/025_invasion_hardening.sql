-- Fallou Chat Voice — migração 025 (teste de invasão autorizado, 2026-12-12)
-- Rode DEPOIS da 024. NÃO aplicar junto com o rollback.
--
-- Fecha, sem a Fase 2, o que dá para fechar com sessão Google verificada
-- e com travas de banco:
-- 1. Ban/desban, entrega do painel, remoção de foto, esconder/restaurar
--    Momento e status de denúncia só por funções SECURITY DEFINER que
--    leem o e-mail verificado do JWT e conferem UID/faixa, painel ativo
--    e hierarquia. Escrita direta nessas colunas é recusada.
--    Consequência honesta: staff UID 4–50 com conta só de e-mail local
--    perde foto/Momento/denúncia até entrar com Google (hoje o OAuth
--    está em modo Teste, só o Gabriel entra). Gabriel (UID 1, Google)
--    continua com tudo.
-- 2. is_admin segue SÓ a faixa do UID (1–50). Perfil comum com o e-mail
--    do dono não vira admin; criar UID 1–50 pelo cliente é recusado
--    (promoção de quem já existe passa pela função da 020).
-- 3. Moldura oficial só no UID 1; display_tag só no UID 1.
-- 4. DM/mensagem de sala/presente como UID 0 (Fallou Oficial) ou UID 1
--    só com a sessão Google verificada do dono. UID inválido (negativo,
--    51–9999999) é recusado nas tabelas principais.
-- 5. Tetos de tamanho/valor (texto, ouro/XP, presente por catálogo,
--    assento 0–7, tarefas diárias) para limitar abuso e quebra de layout.
--
-- O QUE NÃO FECHA AQUI (Fase 2 — Supabase Auth por usuário): ler DMs/
-- e-mails/push de terceiros, escrever como outro UID comum, apagar
-- sala/DM alheia, saldo/posse autoritativos, excluir conta comum alheia
-- e enumerar código de sala privada. Sem identidade verificável das
-- contas de e-mail locais, o banco não sabe "quem é você".
--
-- COMO VERIFICAR (depois de aplicar)
-- select proname, prosecdef from pg_proc where proname like 'admin_%';
--   -> admin_set_ban, admin_clear_ban, admin_create_grant,
--      admin_remove_user_photos, admin_set_moment_hidden,
--      admin_set_report_status (todas prosecdef=true)
-- update public.profiles set banned_at = now() where uid = 1;
--   -> banned_at continua nulo (imunidade da 023/024)
-- insert into public.admin_grants (to_uid, kind, amount, created_by)
--   values (10000000, 'crystals', 9999, 1);
--   -> ERRO pelo SQL Editor? Não: SQL Editor é privilegiado. O teste
--      real é pela API com a anon key (deve dar erro 42501).
--
-- COMO REVERTER: 025_invasion_hardening_rollback.sql (não aplicar junto).

-- ============ A. Quem é a staff verificada? ============
-- E-mail confirmado DE VERDADE, sem confiar em user_metadata (editável
-- pelo próprio usuário) e sem depender de claim email_verified de topo
-- (o JWT do Supabase Auth não traz esse claim no topo — ele só aparece
-- dentro de user_metadata; exigir o de topo recusaria até o dono).
-- A prova é auth.users: a sessão (auth.uid()) é de uma conta cujo
-- e-mail foi confirmado (email_confirmed_at) e bate com o e-mail do JWT.
create or replace function public.falou_confirmed_auth_email()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select lower(u.email)
    from auth.users u
   where u.id = auth.uid()
     and u.email_confirmed_at is not null
     and lower(coalesce(u.email, '')) =
         lower(coalesce(auth.jwt() ->> 'email', ''))
     and coalesce(u.email, '') <> ''
   limit 1;
$$;

-- Quem é a staff verificada: e-mail confirmado acima, igual ao e-mail
-- do perfil, UID dentro da faixa, não banido e com painel ativo.
create or replace function public.falou_verified_actor_uid(p_max_uid bigint)
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_email text;
  actor_uid bigint;
begin
  actor_email := public.falou_confirmed_auth_email();
  if actor_email is null or actor_email = '' then
    return null;
  end if;
  select p.uid into actor_uid
    from public.profiles p
   where lower(coalesce(p.email, '')) = actor_email
     and p.uid between 1 and p_max_uid
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and (p.uid = 1 or p.panel_revoked_at is null)
   order by p.uid
   limit 1;
  return actor_uid;
end;
$$;

revoke all on function public.falou_verified_actor_uid(bigint) from public;
revoke all on function public.falou_verified_actor_uid(bigint) from anon;
revoke all on function public.falou_verified_actor_uid(bigint) from authenticated;

-- UID válido de usuário: 1–50 (equipe) ou 8 dígitos em diante (comum).
-- UID 0 é só a identidade Fallou Oficial (DM do dono), nunca usuário.
create or replace function public.falou_valid_uid(p_uid bigint)
returns boolean
language sql
immutable
as $$
  select p_uid is not null
     and ((p_uid between 1 and 50) or p_uid >= 10000000);
$$;

-- ============ B. Identidade do perfil (corrige a falha da 020) ============
-- Antes: perfil comum com o e-mail do dono mantinha is_admin=true vindo
-- do cliente, e INSERT de UID 1–50 com o e-mail do dono era aceito.
-- Agora: is_admin segue só a faixa; INSERT administrativo pelo cliente
-- é recusado (quem vira staff já existe e passa pela promoção da 020;
-- o UID 1 já existe); moldura oficial e display_tag só no UID 1.
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  if TG_OP = 'UPDATE' and not privileged then
    NEW.uid := OLD.uid;
    if coalesce(OLD.email, '') <> '' then
      NEW.email := OLD.email;
    elsif OLD.uid >= 1 and OLD.uid <= 50 then
      NEW.email := OLD.email;
    end if;
    NEW.auth_id := OLD.auth_id;
  end if;
  if TG_OP = 'INSERT' and not privileged
     and NEW.uid between 1 and 50 then
    raise exception 'UID reservado para administradores'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.is_admin := NEW.uid between 1 and 50;
  if NEW.uid <> 1 then
    if NEW.equipped_frame = 'frame-oficial' then
      NEW.equipped_frame := null;
    end if;
    NEW.display_tag := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();

-- Limpa resíduo: admin fora da faixa, moldura oficial/TAG fora do UID 1.
update public.profiles
   set is_admin = (uid between 1 and 50),
       equipped_frame = case when uid <> 1 and equipped_frame = 'frame-oficial'
                             then null else equipped_frame end,
       display_tag = case when uid <> 1 then null else display_tag end
 where is_admin is distinct from (uid between 1 and 50)
    or (uid <> 1 and (equipped_frame = 'frame-oficial' or display_tag is not null));

-- ============ C. Colunas de staff não mudam por API direta ============
-- Ban, remoção de foto: só pelas funções da seção D (postgres) ou SQL
-- Editor. O cliente honesto já chama as funções; cliente forjado com a
-- anon key não bane, não desbane a si mesmo e não remove foto alheia.
create or replace function public.falou_protect_staff_columns()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.banned_at is not null or NEW.banned_until is not null
       or NEW.ban_reason is not null or NEW.banned_by is not null
       or NEW.ban_protocol is not null
       or NEW.photo_removed_at is not null
       or NEW.photo_removed_by is not null then
      raise exception 'Banimento e remoção de foto só pelo painel de administração.'
        using errcode = '42501';
    end if;
    return NEW;
  end if;
  if NEW.banned_at is distinct from OLD.banned_at
     or NEW.banned_until is distinct from OLD.banned_until
     or NEW.ban_reason is distinct from OLD.ban_reason
     or NEW.banned_by is distinct from OLD.banned_by
     or NEW.ban_protocol is distinct from OLD.ban_protocol
     or NEW.photo_removed_at is distinct from OLD.photo_removed_at
     or NEW.photo_removed_by is distinct from OLD.photo_removed_by then
    raise exception 'Banimento e remoção de foto só pelo painel de administração.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_staff_columns on public.profiles;
create trigger falou_protect_staff_columns
  before insert or update on public.profiles
  for each row execute function public.falou_protect_staff_columns();

-- ============ D. Ações de staff por função verificada ============
create or replace function public.admin_set_ban(
  p_target_uid bigint,
  p_reason text,
  p_duration_days integer default null
)
returns table (
  target_uid bigint,
  banned_at timestamptz,
  banned_until timestamptz,
  ban_reason text,
  banned_by bigint,
  ban_protocol text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  protocol text;
  attempt integer;
  updated public.profiles%rowtype;
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para banir.'
      using errcode = '42501';
  end if;
  if p_target_uid = 1 then
    raise exception 'O dono do app (UID 1) nunca pode ser banido.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(p_target_uid) then
    raise exception 'Usuário inválido.';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode banir a si mesmo.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'UID 2 e 3 não banem UID 2 e 3.';
  end if;
  if p_duration_days is not null
     and p_duration_days not in (1, 3, 7, 30) then
    raise exception 'Duração inválida (1, 3, 7 ou 30 dias, ou permanente).';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Motivo do banimento é obrigatório.';
  end if;
  if not exists (select 1 from public.profiles where uid = p_target_uid) then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;

  for attempt in 1..10 loop
    protocol := 'FL-' || (10000 + floor(random() * 90000)::integer)::text;
    begin
      update public.profiles
         set banned_at = now(),
             banned_until = case when p_duration_days is null then null
                                 else now() + make_interval(days => p_duration_days) end,
             ban_reason = left(trim(p_reason), 500),
             banned_by = actor_uid,
             ban_protocol = protocol
       where uid = p_target_uid
       returning * into updated;
      exit;
    exception when unique_violation then
      if attempt = 10 then raise; end if;
    end;
  end loop;

  return query select updated.uid, updated.banned_at, updated.banned_until,
                      updated.ban_reason, updated.banned_by, updated.ban_protocol;
end;
$$;

create or replace function public.admin_clear_ban(p_target_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  changed integer;
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para desbanir.'
      using errcode = '42501';
  end if;
  if p_target_uid = 1 then
    raise exception 'O dono do app (UID 1) nunca pode ser banido.'
      using errcode = '42501';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'UID 2 e 3 não mexem no ban de UID 2 e 3.';
  end if;
  update public.profiles
     set banned_at = null, banned_until = null, ban_reason = null,
         banned_by = null, ban_protocol = null
   where uid = p_target_uid;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

create or replace function public.admin_create_grant(
  p_to_uid bigint,
  p_kind text,
  p_item_id text default null,
  p_amount integer default null,
  p_duration_days integer default null
)
returns setof public.admin_grants
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  frame_ids constant text[] := array[
    'frame-fofo','frame-neon-vivo','frame-natal',
    'frame-svg-celestial','frame-svg-cyber','frame-svg-phoenix',
    'frame-svg-reaper','frame-svg-abyss','frame-svg-bloodmoon',
    'frame-svg-wreath','frame-svg-santa','frame-svg-frost',
    'frame-purple','frame-gold','frame-rainbow','frame-hearts'
  ];
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar entregas.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(p_to_uid)
     or not exists (select 1 from public.profiles where uid = p_to_uid) then
    raise exception 'Usuário de destino não encontrado.';
  end if;
  if p_kind = 'crystals' then
    if p_amount is null or p_amount < 1 or p_amount > 100000 then
      raise exception 'Quantidade de cristais inválida.';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'crystals', null, p_amount, null, actor_uid)
      returning *;
  elsif p_kind = 'frame' then
    if p_item_id is null or not (p_item_id = any (frame_ids)) then
      raise exception 'Moldura inválida (a oficial não é presenteável).';
    end if;
    if p_duration_days is not null
       and p_duration_days not in (1, 3, 7, 31) then
      raise exception 'Prazo inválido (1, 3, 7 ou 31 dias, ou permanente).';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'frame', p_item_id, null, p_duration_days, actor_uid)
      returning *;
  else
    raise exception 'Tipo de entrega inválido.';
  end if;
end;
$$;

create or replace function public.admin_remove_user_photos(p_target_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  changed integer;
begin
  actor_uid := public.falou_verified_actor_uid(50);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (staff UID 1–50) para remover foto.'
      using errcode = '42501';
  end if;
  if p_target_uid = 1 then
    raise exception 'A foto do dono do app (UID 1) não pode ser removida.'
      using errcode = '42501';
  end if;
  if actor_uid > 3 and p_target_uid <= 3 then
    raise exception 'Staff limitada não remove foto de UID 1–3.';
  end if;
  update public.profiles
     set avatar_url = null,
         cover_photos = '{}',
         photo_removed_at = now(),
         photo_removed_by = actor_uid
   where uid = p_target_uid;
  get diagnostics changed = row_count;
  if changed = 0 then
    return false;
  end if;
  update public.moments_posts set avatar_url = null where uid = p_target_uid;
  update public.profile_visits
     set visitor_avatar_url = null
   where visitor_uid = p_target_uid;
  return true;
end;
$$;

create or replace function public.admin_set_moment_hidden(
  p_post_id uuid,
  p_hidden boolean,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  author_uid bigint;
  changed integer;
begin
  actor_uid := public.falou_verified_actor_uid(50);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (staff UID 1–50) para remover Momento.'
      using errcode = '42501';
  end if;
  select uid into author_uid from public.moments_posts where id = p_post_id;
  if author_uid is null then
    return false;
  end if;
  if author_uid = 1 then
    raise exception 'Momento do dono do app (UID 1) não pode ser removido.'
      using errcode = '42501';
  end if;
  if actor_uid > 3 and author_uid <= 3 then
    raise exception 'Staff limitada não remove Momento de UID 1–3.';
  end if;
  if p_hidden then
    update public.moments_posts
       set hidden_at = now(), hidden_by = actor_uid,
           hidden_reason = nullif(left(trim(coalesce(p_reason, '')), 300), '')
     where id = p_post_id and hidden_at is null;
  else
    update public.moments_posts
       set hidden_at = null, hidden_by = null, hidden_reason = null
     where id = p_post_id and hidden_at is not null;
  end if;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

create or replace function public.admin_set_report_status(
  p_report_id uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  changed integer;
begin
  actor_uid := public.falou_verified_actor_uid(50);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (staff UID 1–50) para analisar denúncias.'
      using errcode = '42501';
  end if;
  if p_status not in ('pendente', 'analisada', 'dispensada') then
    raise exception 'Status de denúncia inválido.';
  end if;
  update public.reports set status = p_status where id = p_report_id;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

revoke all on function public.admin_set_ban(bigint, text, integer) from public;
revoke all on function public.admin_set_ban(bigint, text, integer) from anon;
grant execute on function public.admin_set_ban(bigint, text, integer) to authenticated;
revoke all on function public.admin_clear_ban(bigint) from public;
revoke all on function public.admin_clear_ban(bigint) from anon;
grant execute on function public.admin_clear_ban(bigint) to authenticated;
revoke all on function public.admin_create_grant(bigint, text, text, integer, integer) from public;
revoke all on function public.admin_create_grant(bigint, text, text, integer, integer) from anon;
grant execute on function public.admin_create_grant(bigint, text, text, integer, integer) to authenticated;
revoke all on function public.admin_remove_user_photos(bigint) from public;
revoke all on function public.admin_remove_user_photos(bigint) from anon;
grant execute on function public.admin_remove_user_photos(bigint) to authenticated;
revoke all on function public.admin_set_moment_hidden(uuid, boolean, text) from public;
revoke all on function public.admin_set_moment_hidden(uuid, boolean, text) from anon;
grant execute on function public.admin_set_moment_hidden(uuid, boolean, text) to authenticated;
revoke all on function public.admin_set_report_status(uuid, text) from public;
revoke all on function public.admin_set_report_status(uuid, text) from anon;
grant execute on function public.admin_set_report_status(uuid, text) to authenticated;

-- ============ E. Entrega só nasce pela função ============
-- Substitui a trava da 024 (que aceitava created_by = 1 forjado).
create or replace function public.falou_grant_panel_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  raise exception 'Entrega do painel só pela função admin_create_grant.'
    using errcode = '42501';
end;
$$;

drop trigger if exists falou_grant_panel_guard on public.admin_grants;
create trigger falou_grant_panel_guard
  before insert on public.admin_grants
  for each row execute function public.falou_grant_panel_guard();

-- Resgate continua pelo cliente (UPDATE condicional de claimed_at, trava
-- da 020), mas entrega já resgatada não volta a ficar pendente.
create or replace function public.falou_protect_admin_grant()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.claimed_at is not null
     or NEW.claimed_at is null
     or NEW.id is distinct from OLD.id
     or NEW.to_uid is distinct from OLD.to_uid
     or NEW.kind is distinct from OLD.kind
     or NEW.item_id is distinct from OLD.item_id
     or NEW.amount is distinct from OLD.amount
     or NEW.duration_days is distinct from OLD.duration_days
     or NEW.created_by is distinct from OLD.created_by
     or NEW.created_at is distinct from OLD.created_at then
    raise exception 'Entrega do painel só pode ser marcada como resgatada.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_admin_grant on public.admin_grants;
create trigger falou_protect_admin_grant
  before update on public.admin_grants
  for each row execute function public.falou_protect_admin_grant();

-- ============ F. Momento/denúncia: hidden/status só pela função ============
-- A trava da 020 já impedia reescrever texto/autor; agora hidden_* e o
-- retrato do autor também só mudam via função/SQL Editor. O cliente
-- honesto não atualiza moments_posts fora do painel.
create or replace function public.falou_protect_moment_post()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  NEW.id := OLD.id;
  NEW.uid := OLD.uid;
  NEW.display_name := OLD.display_name;
  NEW.avatar_color := OLD.avatar_color;
  NEW.avatar_url := OLD.avatar_url;
  NEW.body := OLD.body;
  NEW.image_url := OLD.image_url;
  NEW.created_at := OLD.created_at;
  NEW.hidden_at := OLD.hidden_at;
  NEW.hidden_by := OLD.hidden_by;
  NEW.hidden_reason := OLD.hidden_reason;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_post on public.moments_posts;
create trigger falou_protect_moment_post
  before update on public.moments_posts
  for each row execute function public.falou_protect_moment_post();

-- Denúncia: pelo cliente só nasce 'pendente' e o conteúdo não muda;
-- status só pela função. (Quem denuncia continua sem prova de
-- identidade até a Fase 2 — mas ninguém dispensa denúncia alheia.)
create or replace function public.falou_protect_report()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.status := 'pendente';
    if not public.falou_valid_uid(NEW.reporter_uid)
       or not public.falou_valid_uid(NEW.target_uid) then
      raise exception 'UID inválido na denúncia.' using errcode = '42501';
    end if;
    NEW.target_name := left(coalesce(NEW.target_name, ''), 40);
    NEW.details := left(coalesce(NEW.details, ''), 200);
    if NEW.reason not in ('spam', 'assedio', 'conteudo', 'direitos-autorais', 'outro') then
      NEW.reason := 'outro';
    end if;
    if NEW.target_type not in ('user', 'room') then
      NEW.target_type := 'user';
    end if;
    return NEW;
  end if;
  NEW.id := OLD.id;
  NEW.reporter_uid := OLD.reporter_uid;
  NEW.target_uid := OLD.target_uid;
  NEW.target_type := OLD.target_type;
  NEW.target_name := OLD.target_name;
  NEW.reason := OLD.reason;
  NEW.details := OLD.details;
  NEW.status := OLD.status;
  NEW.created_at := OLD.created_at;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_report on public.reports;
create trigger falou_protect_report
  before insert or update on public.reports
  for each row execute function public.falou_protect_report();

-- ============ G. Ninguém se passa pelo dono/oficial ============
-- DM, chat de sala e presente com from/uid 0 ou 1 só com a sessão
-- Google verificada do dono (transmissão oficial e mensagens dele).
-- Conteúdo imutável depois de gravado: DM só muda read_at; chat de
-- sala não muda (DELETE de mensagem velha continua como a 019 deixou).
create or replace function public.falou_protect_direct_message()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.from_uid in (0, 1) and not public.falou_is_verified_owner() then
      raise exception 'Mensagem oficial/do dono exige a sessão verificada do dono.'
        using errcode = '42501';
    end if;
    if NEW.from_uid <> 0 and not public.falou_valid_uid(NEW.from_uid) then
      raise exception 'UID inválido.' using errcode = '42501';
    end if;
    if not public.falou_valid_uid(NEW.to_uid) then
      raise exception 'UID de destino inválido.' using errcode = '42501';
    end if;
    NEW.text := left(coalesce(NEW.text, ''), 2000);
    if NEW.audio_duration is not null then
      NEW.audio_duration := least(greatest(NEW.audio_duration, 0), 300);
    end if;
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.id := OLD.id;
    NEW.from_uid := OLD.from_uid;
    NEW.to_uid := OLD.to_uid;
    NEW.text := OLD.text;
    NEW.audio_url := OLD.audio_url;
    NEW.audio_duration := OLD.audio_duration;
    NEW.created_at := OLD.created_at;
    return NEW;
  end if;
  return OLD;
end;
$$;

drop trigger if exists falou_protect_direct_message on public.direct_messages;
create trigger falou_protect_direct_message
  before insert or update or delete on public.direct_messages
  for each row execute function public.falou_protect_direct_message();

create or replace function public.falou_protect_room_message()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.uid in (0, 1) and not public.falou_is_verified_owner() then
    raise exception 'Mensagem do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  NEW.body := left(coalesce(NEW.body, ''), 500);
  if NEW.audio_duration is not null then
    NEW.audio_duration := least(greatest(NEW.audio_duration, 0), 300);
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room_message on public.messages;
create trigger falou_protect_room_message
  before insert on public.messages
  for each row execute function public.falou_protect_room_message();

-- Presente: preço pelo catálogo do app, remetente/destinatário válidos,
-- UID 1 só ele mesmo. (Saldo continua local até a Fase 2; isto impede
-- placar/PK com valor inventado fora do catálogo.)
create or replace function public.falou_protect_gift()
returns trigger
language plpgsql
as $$
declare
  catalog jsonb := '{
    "rose": 10, "heart": 25, "kiss": 40, "beer": 60, "cake": 99,
    "crown": 199, "car": 299, "rocket": 499, "diamond": 999,
    "castle": 1999
  }'::jsonb;
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.from_uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Presente do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.from_uid)
     or not public.falou_valid_uid(NEW.to_uid) then
    raise exception 'UID inválido no presente.' using errcode = '42501';
  end if;
  if not (catalog ? NEW.gift_id) then
    raise exception 'Presente fora do catálogo.' using errcode = '42501';
  end if;
  NEW.amount := (catalog ->> NEW.gift_id)::integer;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_gift on public.gifts_log;
create trigger falou_protect_gift
  before insert on public.gifts_log
  for each row execute function public.falou_protect_gift();

-- ============ H. Tetos e validade nas tabelas principais ============
-- Perfil: nome/bio/tags curtos, ouro/XP/nível com teto, idade sã.
-- (Editar perfil alheio continua possível até a Fase 2; o teto impede
-- ouro/XP infinito e texto gigante quebrando a tela dos outros.)
create or replace function public.falou_clamp_profile()
returns trigger
language plpgsql
as $$
begin
  NEW.display_name := left(coalesce(nullif(trim(NEW.display_name), ''), 'Convidado'), 20);
  NEW.bio := nullif(left(coalesce(NEW.bio, ''), 160), '');
  NEW.coins := least(greatest(coalesce(NEW.coins, 0), 0), 10000000);
  NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 100000000);
  NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 1000);
  if NEW.age is not null and (NEW.age < 13 or NEW.age > 100) then
    NEW.age := null;
  end if;
  if NEW.avatar_color is not null
     and NEW.avatar_color !~ '^#[0-9A-Fa-f]{6}$' then
    NEW.avatar_color := '#7C5CFF';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_profile on public.profiles;
create trigger falou_clamp_profile
  before insert or update on public.profiles
  for each row execute function public.falou_clamp_profile();

-- Momento/comentário: autor válido (UID 1 só ele), texto com teto.
create or replace function public.falou_protect_moment_insert()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Post do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  NEW.body := left(coalesce(NEW.body, ''), 500);
  NEW.hidden_at := null;
  NEW.hidden_by := null;
  NEW.hidden_reason := null;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_insert on public.moments_posts;
create trigger falou_protect_moment_insert
  before insert on public.moments_posts
  for each row execute function public.falou_protect_moment_insert();

create or replace function public.falou_protect_moment_comment()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Comentário do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  NEW.body := left(coalesce(NEW.body, ''), 300);
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_comment on public.moment_comments;
create trigger falou_protect_moment_comment
  before insert on public.moment_comments
  for each row execute function public.falou_protect_moment_comment();

-- Sala/membro: dono válido, assento 0–7, textos curtos. Trocar o dono
-- da sala pelo cliente não pode (owner_uid imutável fora do SQL Editor
-- e da promoção). Apagar sala alheia continua Fase 2.
create or replace function public.falou_protect_room()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.owner_uid := OLD.owner_uid;
    NEW.code := OLD.code;
  end if;
  if NEW.owner_uid = 1 and TG_OP = 'INSERT'
     and not public.falou_is_verified_owner() then
    raise exception 'Sala do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.owner_uid) then
    raise exception 'UID de dono inválido.' using errcode = '42501';
  end if;
  NEW.title := left(coalesce(nullif(trim(NEW.title), ''), 'Sala'), 40);
  NEW.welcome_message := nullif(left(coalesce(NEW.welcome_message, ''), 200), '');
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room on public.rooms;
create trigger falou_protect_room
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room();

create or replace function public.falou_clamp_room_member()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE'
     and current_user not in ('postgres', 'service_role') then
    -- Renomear a linha (uid/room_id) apagava a presença do dono da sala
    -- contornando a imunidade da 023. Identidade da linha é imutável.
    NEW.uid := OLD.uid;
    NEW.room_id := OLD.room_id;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  if NEW.seat is not null and (NEW.seat < 0 or NEW.seat > 7) then
    NEW.seat := null;
    NEW.is_speaker := false;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_room_member on public.room_members;
create trigger falou_clamp_room_member
  before insert or update on public.room_members
  for each row execute function public.falou_clamp_room_member();

-- Tarefas diárias: números com teto (recompensa é local; isto impede
-- progresso absurdo gravado na nuvem). Acessório legado: oficial só UID 1.
create or replace function public.falou_clamp_daily_tasks()
returns trigger
language plpgsql
as $$
begin
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.messages_sent := least(greatest(coalesce(NEW.messages_sent, 0), 0), 100000);
  NEW.stage_seconds := least(greatest(coalesce(NEW.stage_seconds, 0), 0), 86400);
  NEW.ludo_games := least(greatest(coalesce(NEW.ludo_games, 0), 0), 10000);
  NEW.hearts := least(greatest(coalesce(NEW.hearts, 0), 0), 100000);
  return NEW;
end;
$$;

drop trigger if exists falou_clamp_daily_tasks on public.daily_tasks;
create trigger falou_clamp_daily_tasks
  before insert or update on public.daily_tasks
  for each row execute function public.falou_clamp_daily_tasks();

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
  if NEW.accessory_id = 'frame-oficial' and NEW.uid <> 1 then
    raise exception 'Moldura oficial é só do UID 1.' using errcode = '42501';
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


-- ============ I. Linha do dono e sala do dono só ele mexe ============
-- Reafirma quem é o dono verificado pela prova em auth.users (seção A),
-- SEM o fallback user_metadata (editável pelo usuário). As funções de
-- promoção (020) e tirar painel (024) têm a própria leitura do JWT com
-- esse fallback: auditar a configuração do Supabase Auth (provider de
-- e-mail/confirmação) e, se e-mail sem confirmação estiver habilitado,
-- recriar aquelas funções sem o fallback antes de considerar o painel
-- fechado.
create or replace function public.falou_is_verified_owner()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    exists (
      select 1 from public.profiles p
       where p.uid = 1
         and lower(coalesce(p.email, '')) =
             public.falou_confirmed_auth_email()
    ),
    false
  );
$$;

-- Perfil do UID 1: UPDATE direto só do próprio dono verificado (ou SQL
-- Editor/funções). Sem isto, anon key trocava foto/nome/ouro do dono.
create or replace function public.falou_protect_owner_profile()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'O perfil do dono do app (UID 1) só ele altera.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_owner_profile on public.profiles;
create trigger falou_protect_owner_profile
  before update on public.profiles
  for each row execute function public.falou_protect_owner_profile();

-- Sala do UID 1: apagar/renomear só o dono verificado. (Sala de outro
-- dono continua apagável via API até a Fase 2.)
create or replace function public.falou_protect_owner_room()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if OLD.owner_uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'A sala do dono do app (UID 1) só ele altera ou apaga.'
      using errcode = '42501';
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_owner_room on public.rooms;
create trigger falou_protect_owner_room
  before update or delete on public.rooms
  for each row execute function public.falou_protect_owner_room();
