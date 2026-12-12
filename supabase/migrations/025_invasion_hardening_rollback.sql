-- Rollback da migração 025 (teste de invasão). NÃO aplicar junto com a 025.
-- Restaura o comportamento da 024: ações de staff voltam a ser escrita
-- direta pelo cliente (com as brechas que a 025 fechou). Bans/entregas/
-- remoções já feitos NÃO são desfeitos.

drop trigger if exists falou_protect_staff_columns on public.profiles;
drop trigger if exists falou_clamp_profile on public.profiles;
drop trigger if exists falou_protect_report on public.reports;
drop trigger if exists falou_protect_direct_message on public.direct_messages;
drop trigger if exists falou_protect_room_message on public.messages;
drop trigger if exists falou_protect_gift on public.gifts_log;
drop trigger if exists falou_protect_moment_insert on public.moments_posts;
drop trigger if exists falou_protect_moment_comment on public.moment_comments;
drop trigger if exists falou_protect_room on public.rooms;
drop trigger if exists falou_clamp_room_member on public.room_members;
drop trigger if exists falou_clamp_daily_tasks on public.daily_tasks;
drop trigger if exists falou_protect_accessory on public.accessories_owned;
drop trigger if exists falou_protect_owner_profile on public.profiles;
drop trigger if exists falou_protect_owner_room on public.rooms;

drop function if exists public.admin_set_ban(bigint, text, integer);
drop function if exists public.admin_clear_ban(bigint);
drop function if exists public.admin_create_grant(bigint, text, text, integer, integer);
drop function if exists public.admin_remove_user_photos(bigint);
drop function if exists public.admin_set_moment_hidden(uuid, boolean, text);
drop function if exists public.admin_set_report_status(uuid, text);
drop function if exists public.falou_verified_actor_uid(bigint);
drop function if exists public.falou_valid_uid(bigint);
drop function if exists public.falou_protect_staff_columns();
drop function if exists public.falou_clamp_profile();
drop function if exists public.falou_protect_report();
drop function if exists public.falou_protect_direct_message();
drop function if exists public.falou_protect_room_message();
drop function if exists public.falou_protect_gift();
drop function if exists public.falou_protect_moment_insert();
drop function if exists public.falou_protect_moment_comment();
drop function if exists public.falou_protect_room();
drop function if exists public.falou_clamp_room_member();
drop function if exists public.falou_clamp_daily_tasks();
drop function if exists public.falou_protect_accessory();
drop function if exists public.falou_protect_owner_profile();
drop function if exists public.falou_protect_owner_room();

-- Dono verificado volta à versão da 023 (com fallback user_metadata).
create or replace function public.falou_is_verified_owner()
returns boolean
language sql
stable
as $$
  select coalesce(
    lower(coalesce(auth.jwt() ->> 'email', '')) <> ''
    and coalesce(
      (auth.jwt() ->> 'email_verified')::boolean,
      (auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean,
      false
    )
    and exists (
      select 1 from public.profiles p
       where p.uid = 1
         and lower(coalesce(p.email, '')) = lower(auth.jwt() ->> 'email')
    ),
    false
  );
$$;

drop function if exists public.falou_confirmed_auth_email();

-- Identidade volta à versão da 020.
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  admin_email constant text := 'gabrieln0661@gmail.com';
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
  if NEW.uid >= 1 and NEW.uid <= 50 then
    if TG_OP = 'INSERT' and not privileged
       and coalesce(NEW.email, '') <> admin_email then
      raise exception 'UID reservado para administradores';
    end if;
    NEW.is_admin := true;
  elsif coalesce(NEW.email, '') <> admin_email then
    NEW.is_admin := false;
  end if;
  return NEW;
end;
$$;

-- Entrega volta à trava da 024; resgate volta à trava da 020.
create or replace function public.falou_grant_panel_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.created_by = 1 then
    return NEW;
  end if;
  if NEW.created_by < 2 or NEW.created_by > 3
     or not exists (
       select 1 from public.profiles p
        where p.uid = NEW.created_by
          and p.panel_revoked_at is null
          and (p.banned_at is null
               or (p.banned_until is not null and p.banned_until <= now()))
     ) then
    raise exception 'Entrega do painel exige painel completo ativo (UID 1–3).'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

create or replace function public.falou_protect_admin_grant()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.claimed_at is not null
     or NEW.id is distinct from OLD.id
     or NEW.to_uid is distinct from OLD.to_uid
     or NEW.kind is distinct from OLD.kind
     or NEW.item_id is distinct from OLD.item_id
     or NEW.amount is distinct from OLD.amount
     or NEW.duration_days is distinct from OLD.duration_days
     or NEW.created_by is distinct from OLD.created_by
     or NEW.created_at is distinct from OLD.created_at then
    raise exception 'Entrega do painel só pode ser marcada como resgatada.';
  end if;
  return NEW;
end;
$$;

-- Momento volta à trava da 020 (hidden_* escrevível pelo cliente).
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
  NEW.body := OLD.body;
  NEW.image_url := OLD.image_url;
  NEW.created_at := OLD.created_at;
  return NEW;
end;
$$;
