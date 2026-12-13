-- Rollback da 038: volta às definições da 025/026.
-- NÃO apaga a linha UID 1 criada pelo bootstrap (apagar o dono de novo
-- recriaria o bug do painel que não bane).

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
    NEW.display_tag := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();
