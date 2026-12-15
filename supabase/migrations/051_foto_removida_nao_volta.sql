-- Fallou Chat Voice — migração 051 (foto removida pela staff não volta)
-- Rode DEPOIS da migração 050, no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. NÃO apaga foto de ninguém sozinha:
-- só impede a foto JÁ removida de ser regravada.
-- Preparada em 2026-12-15; aplicação é decisão do Gabriel (não foi aplicada).
--
-- PROBLEMA
-- Tirar a foto no painel /pn zerava profiles.avatar_url/cover_photos e
-- marcava photo_removed_at (020/025), mas a foto voltava:
-- 1. O aparelho da pessoa guardava a foto local; depois do "ack" de
--    remoção aplicada, o sync automático (boot e foto automática do
--    Google) reenviava a mesma foto e a nuvem aceitava — o banco não
--    sabia QUAL foto tinha sido removida.
-- 2. Aparelho velho/cache com a URL antiga podia regravar avatar, capa,
--    retrato em Momento novo e retrato na lista de visitantes.
-- 3. A lápide photo_removed_at nunca era limpa pelo cliente (a trava de
--    colunas da staff da 025 recusava), então não dava para distinguir
--    "foto removida" de "foto nova legítima depois da remoção".
-- O cliente novo já fecha os caminhos honestos (sync automático nunca
-- reenvia com a lápide ativa; foto nova só pelo salvar explícito depois
-- de aplicar a remoção). Esta migração fecha no banco, para qualquer
-- cliente (velho, cache ou modificado com a anon key).
--
-- O QUE FAZ
-- A. Colunas photo_removed_avatar_url / photo_removed_cover_photos:
--    guardam as URLs removidas. SEM grant de SELECT para anon/
--    authenticated (a 048 já revogou o SELECT da tabela e liberou só
--    colunas públicas; estas nascem fechadas e o revoke abaixo é
--    explícito). Só as funções/triggers (postgres) leem.
-- B. admin_remove_user_photos (mesma hierarquia da 025: sessão
--    verificada UID 1–50, UID 1 intocável, staff 4–50 não remove de
--    UID 1–3; novo: ninguém remove a própria pelo painel) grava as
--    URLs removidas antes de zerar avatar/capa/Momento/visitantes.
-- C. Trigger falou_photo_removal_guard em profiles: com a lápide ativa,
--    UPDATE de cliente que tente regravar a URL removida (avatar ou
--    capa, em qualquer dos dois campos) tem a URL anulada/filtrada.
--    Foto DIFERENTE da removida é foto nova legítima: entra e a lápide
--    é limpa pelo próprio banco.
-- D. falou_protect_staff_columns atualizada: continua proibindo mexer
--    em ban/photo_removed_* por API direta, com uma única exceção — a
--    limpeza da lápide acompanhada de foto nova diferente (item C).
--    Limpar a lápide sem foto nova, ou com a foto removida, continua
--    recusado.
-- E. Retratos: INSERT em moments_posts e INSERT/UPDATE em
--    profile_visits com a lápide ativa do autor/visitante gravam
--    avatar nulo (aparelho velho não ressuscita o retrato).
--
-- O QUE NÃO FAZ
-- - Não apaga o arquivo no Cloudinary (preset sem assinatura não tem
--   delete): a remoção é do app, como já era.
-- - Não mexe em quem tem photo_removed_at marcado E foto atual na
--   nuvem (pode ser foto nova legítima de depois da remoção, de antes
--   desta migração): sem saber qual URL foi removida, nada é apagado.
--   A próxima remoção dessa pessoa já grava as URLs.
--
-- COMO VERIFICAR (depois de aplicar, com conta de teste)
-- 1. Remover a foto pelo /pn -> profiles.avatar_url/cover_photos
--    zerados, photo_removed_at marcado e photo_removed_avatar_url com
--    a URL antiga (conferir no SQL Editor; com a anon key a coluna não
--    é legível).
-- 2. Tentar regravar a mesma URL via API (update avatar_url) -> volta
--    nulo e a lápide continua.
-- 3. Enviar foto nova pelo perfil -> avatar entra e photo_removed_*
--    limpa sozinho.
-- 4. Foto do UID 1: painel e RPC continuam recusando.
-- 5. Rollback: 051_foto_removida_nao_volta_rollback.sql restaura as
--    funções da 025 e apaga as colunas novas (perde a memória das URLs
--    removidas; o cliente novo continua protegendo o caminho honesto).

-- ============ A. Memória das URLs removidas (fechada) ============
alter table public.profiles
  add column if not exists photo_removed_avatar_url text;
alter table public.profiles
  add column if not exists photo_removed_cover_photos text[] not null default '{}';

comment on column public.profiles.photo_removed_avatar_url is
  'URL do avatar removido pela staff (migração 051). Fechada: sem SELECT para anon/authenticated; só trigger/RPC leem, para a mesma foto não voltar.';
comment on column public.profiles.photo_removed_cover_photos is
  'URLs das capas removidas pela staff (migração 051). Fechada, idem photo_removed_avatar_url.';

revoke select (photo_removed_avatar_url, photo_removed_cover_photos)
  on public.profiles from anon, authenticated;

-- ============ B. Remoção grava as URLs antes de zerar ============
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
  if actor_uid = p_target_uid then
    raise exception 'Você não remove a própria foto pelo painel; use o seu perfil.'
      using errcode = '42501';
  end if;
  if actor_uid > 3 and p_target_uid <= 3 then
    raise exception 'Staff limitada não remove foto de UID 1–3.';
  end if;
  update public.profiles
     set photo_removed_avatar_url = coalesce(avatar_url, photo_removed_avatar_url),
         photo_removed_cover_photos = case
           when coalesce(cardinality(cover_photos), 0) > 0 then cover_photos
           else photo_removed_cover_photos
         end,
         avatar_url = null,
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

revoke all on function public.admin_remove_user_photos(bigint) from public;
revoke all on function public.admin_remove_user_photos(bigint) from anon;
grant execute on function public.admin_remove_user_photos(bigint) to authenticated;

-- ============ C. A URL removida não volta; foto nova limpa a lápide ============
-- Nome proposital: triggers BEFORE UPDATE disparam em ordem alfabética,
-- e falou_photo_* roda antes de falou_protect_* — a trava de colunas
-- (item D) já enxerga o NEW filtrado/limpo por aqui.
create or replace function public.falou_photo_removal_guard()
returns trigger
language plpgsql
as $$
declare
  removed_avatar text := OLD.photo_removed_avatar_url;
  removed_covers text[] := coalesce(OLD.photo_removed_cover_photos, '{}');
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.photo_removed_at is null then
    return NEW;
  end if;
  -- Avatar igual ao removido (ou a uma capa removida) não volta.
  if NEW.avatar_url is not null
     and (NEW.avatar_url = removed_avatar or NEW.avatar_url = any (removed_covers)) then
    NEW.avatar_url := null;
  end if;
  -- Capas removidas (e o avatar removido como capa) são filtradas.
  if NEW.cover_photos is not null then
    select coalesce(array_agg(u), '{}')
      into NEW.cover_photos
      from unnest(NEW.cover_photos) as u
     where u is not null
       and u is distinct from removed_avatar
       and not (u = any (removed_covers));
  end if;
  -- Sobrou foto depois do filtro: é foto nova, diferente da removida.
  -- Entra e a lápide é limpa aqui (o item D só aceita esta limpeza).
  if NEW.avatar_url is not null
     or coalesce(cardinality(NEW.cover_photos), 0) > 0 then
    NEW.photo_removed_at := null;
    NEW.photo_removed_by := null;
    NEW.photo_removed_avatar_url := null;
    NEW.photo_removed_cover_photos := '{}';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_photo_removal_guard on public.profiles;
create trigger falou_photo_removal_guard
  before update on public.profiles
  for each row execute function public.falou_photo_removal_guard();

-- ============ D. Colunas de staff: exceção só para foto nova ============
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
       or NEW.photo_removed_by is not null
       or NEW.photo_removed_avatar_url is not null
       or coalesce(cardinality(NEW.photo_removed_cover_photos), 0) > 0 then
      raise exception 'Banimento e remoção de foto só pelo painel de administração.'
        using errcode = '42501';
    end if;
    return NEW;
  end if;
  if NEW.banned_at is distinct from OLD.banned_at
     or NEW.banned_until is distinct from OLD.banned_until
     or NEW.ban_reason is distinct from OLD.ban_reason
     or NEW.banned_by is distinct from OLD.banned_by
     or NEW.ban_protocol is distinct from OLD.ban_protocol then
    raise exception 'Banimento e remoção de foto só pelo painel de administração.'
      using errcode = '42501';
  end if;
  if NEW.photo_removed_at is distinct from OLD.photo_removed_at
     or NEW.photo_removed_by is distinct from OLD.photo_removed_by
     or NEW.photo_removed_avatar_url is distinct from OLD.photo_removed_avatar_url
     or NEW.photo_removed_cover_photos is distinct from OLD.photo_removed_cover_photos then
    -- Única exceção: limpar a lápide inteira junto com foto nova
    -- diferente da removida (o guard do item C já filtrou as URLs).
    if OLD.photo_removed_at is not null
       and NEW.photo_removed_at is null
       and NEW.photo_removed_by is null
       and NEW.photo_removed_avatar_url is null
       and coalesce(cardinality(NEW.photo_removed_cover_photos), 0) = 0
       and (NEW.avatar_url is not null
            or coalesce(cardinality(NEW.cover_photos), 0) > 0) then
      return NEW;
    end if;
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

-- ============ E. Retrato em Momento/visitantes não ressuscita ============
create or replace function public.falou_photo_snapshot_guard()
returns trigger
language plpgsql
as $$
declare
  owner_uid bigint;
  snapshot text;
  tombstone boolean;
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_TABLE_NAME = 'moments_posts' then
    owner_uid := NEW.uid;
    snapshot := NEW.avatar_url;
  else
    owner_uid := NEW.visitor_uid;
    snapshot := NEW.visitor_avatar_url;
  end if;
  if snapshot is null then
    return NEW;
  end if;
  select (p.photo_removed_at is not null
          and p.avatar_url is null
          and coalesce(cardinality(p.cover_photos), 0) = 0)
         or snapshot = p.photo_removed_avatar_url
         or snapshot = any (coalesce(p.photo_removed_cover_photos, '{}'))
    into tombstone
    from public.profiles p
   where p.uid = owner_uid;
  if coalesce(tombstone, false) then
    if TG_TABLE_NAME = 'moments_posts' then
      NEW.avatar_url := null;
    else
      NEW.visitor_avatar_url := null;
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_photo_snapshot_guard on public.moments_posts;
create trigger falou_photo_snapshot_guard
  before insert on public.moments_posts
  for each row execute function public.falou_photo_snapshot_guard();

drop trigger if exists falou_photo_snapshot_guard on public.profile_visits;
create trigger falou_photo_snapshot_guard
  before insert or update on public.profile_visits
  for each row execute function public.falou_photo_snapshot_guard();
