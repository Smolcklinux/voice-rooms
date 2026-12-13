-- Fallou Chat Voice — migração 038 (painel não bania depois do reset)
-- Rode DEPOIS da 037. NÃO aplicar junto com o rollback.
--
-- CAUSA RAIZ (confirmada no banco em 2026-12-13): depois do reset total,
-- public.profiles tinha só o UID 10000000 e NENHUM perfil UID 1, embora a
-- conta Google do dono existisse confirmada em auth.users. A trava da
-- 025/026 recusava INSERT pelo cliente de qualquer UID 1–50, então o
-- perfil do dono nunca era recriado na nuvem. Sem a linha UID 1,
-- falou_verified_actor_uid(3) devolvia null e admin_set_ban recusava
-- todo banimento com "Sessão verificada necessária" — mesmo com o
-- Gabriel logado com o Google como UID 1 no aparelho.
--
-- CORREÇÃO, sem abrir brecha:
-- 1. O dono verificado é o e-mail confirmado em auth.users igual ao
--    e-mail reservado do dono (mesma prova da 025, sem user_metadata).
--    Isso vale mesmo antes de a linha UID 1 existir.
-- 2. INSERT de UID 1 pelo cliente só é aceito para esse dono verificado,
--    com o mesmo e-mail no perfil; auth_id é gravado da sessão.
--    UID 2–50 continuam recusados no INSERT (só por promoção do painel).
-- 3. falou_verified_actor_uid também aceita o vínculo auth_id e
--    reconhece o dono (UID 1) direto pelo e-mail confirmado.
-- 4. Bootstrap: se a conta Google confirmada do dono já existe e a linha
--    UID 1 não, ela é criada aqui (nome/foto reais sincronizam do
--    aparelho na próxima abertura). Se a linha existe com e-mail vazio,
--    e-mail/auth_id são preenchidos. Linha UID 1 de outro e-mail não é
--    tocada.
--
-- COMO VERIFICAR (depois de aplicar)
-- select uid, email, auth_id is not null as vinculado, is_admin
--   from public.profiles where uid = 1;
--   -> 1 linha, e-mail do dono, vinculado=true, is_admin=true
-- select proname, prosecdef from pg_proc
--  where proname in ('admin_set_ban','falou_verified_actor_uid',
--                    'falou_is_verified_owner');
--   -> prosecdef=true nas três
--
-- COMO REVERTER: 038_fix_owner_bootstrap_ban_rollback.sql (não aplicar
-- junto). O rollback não apaga a linha UID 1 criada.

-- ============ A. Dono verificado pelo e-mail confirmado ============
create or replace function public.falou_is_verified_owner()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(
    public.falou_confirmed_auth_email() = 'gabrieln0661@gmail.com'
    or exists (
      select 1 from public.profiles p
       where p.uid = 1
         and lower(coalesce(p.email, '')) =
             public.falou_confirmed_auth_email()
    ),
    false
  );
$$;

-- ============ B. Staff verificada: auth_id, e-mail ou dono ============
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
  -- Dono do app: e-mail confirmado reservado = UID 1, mesmo se a linha
  -- do perfil ainda não foi recriada depois de um reset.
  if actor_email = 'gabrieln0661@gmail.com' and p_max_uid >= 1 then
    return 1;
  end if;
  select p.uid into actor_uid
    from public.profiles p
   where (p.auth_id = auth.uid()
          or lower(coalesce(p.email, '')) = actor_email)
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

-- ============ C. UID 1 só nasce para o dono verificado ============
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
  owner_email constant text := 'gabrieln0661@gmail.com';
begin
  if TG_OP = 'UPDATE' and not privileged then
    NEW.uid := OLD.uid;
    if coalesce(OLD.email, '') <> '' then
      NEW.email := OLD.email;
    elsif OLD.uid = 1
          and public.falou_confirmed_auth_email() = owner_email then
      -- Linha do dono com e-mail vazio: só ele mesmo preenche.
      NEW.email := owner_email;
    elsif OLD.uid >= 1 and OLD.uid <= 50 then
      NEW.email := OLD.email;
    end if;
    if OLD.auth_id is not null then
      NEW.auth_id := OLD.auth_id;
    elsif OLD.uid = 1
          and public.falou_confirmed_auth_email() = owner_email then
      NEW.auth_id := auth.uid();
    else
      NEW.auth_id := OLD.auth_id;
    end if;
  end if;
  if TG_OP = 'INSERT' and not privileged
     and NEW.uid between 1 and 50 then
    -- Exceção única: o próprio dono verificado recriando o UID 1
    -- (ex.: depois de um reset total). UID 2–50 só por promoção.
    if NEW.uid = 1
       and public.falou_confirmed_auth_email() = owner_email
       and lower(coalesce(NEW.email, '')) = owner_email then
      NEW.auth_id := auth.uid();
    else
      raise exception 'UID reservado para administradores'
        using errcode = '42501';
    end if;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.is_admin := NEW.uid between 1 and 50;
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

-- ============ D. Bootstrap da linha UID 1 do dono ============
insert into public.profiles (
  uid, email, display_name, provider, is_admin, auth_id, coins, xp, level
)
select 1, 'gabrieln0661@gmail.com', 'Gabriel', 'google', true, u.id,
       1000, 0, 1
  from auth.users u
 where lower(coalesce(u.email, '')) = 'gabrieln0661@gmail.com'
   and u.email_confirmed_at is not null
on conflict (uid) do update
   set email = excluded.email,
       auth_id = excluded.auth_id,
       is_admin = true
 where coalesce(public.profiles.email, '') = ''
    or lower(public.profiles.email) = 'gabrieln0661@gmail.com';
