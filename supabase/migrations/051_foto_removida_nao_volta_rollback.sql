-- Rollback da migração 051 (foto removida não volta).
-- Restaura admin_remove_user_photos e falou_protect_staff_columns como
-- estavam na migração 025, tira os triggers novos e apaga as colunas
-- photo_removed_avatar_url/photo_removed_cover_photos.
-- ATENÇÃO: apaga a memória das URLs removidas — depois do rollback, o
-- banco volta a aceitar a foto removida se algum aparelho a reenviar
-- (o cliente novo continua bloqueando o caminho honesto). Foto atual,
-- banimentos e photo_removed_at/photo_removed_by NÃO são apagados.

drop trigger if exists falou_photo_snapshot_guard on public.profile_visits;
drop trigger if exists falou_photo_snapshot_guard on public.moments_posts;
drop function if exists public.falou_photo_snapshot_guard();

drop trigger if exists falou_photo_removal_guard on public.profiles;
drop function if exists public.falou_photo_removal_guard();

-- Trava de colunas da staff como na migração 025.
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

-- Remoção de foto como na migração 025 (sem memória das URLs e sem a
-- trava de remover a própria foto pelo painel).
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

revoke all on function public.admin_remove_user_photos(bigint) from public;
revoke all on function public.admin_remove_user_photos(bigint) from anon;
grant execute on function public.admin_remove_user_photos(bigint) to authenticated;

alter table public.profiles drop column if exists photo_removed_avatar_url;
alter table public.profiles drop column if exists photo_removed_cover_photos;
