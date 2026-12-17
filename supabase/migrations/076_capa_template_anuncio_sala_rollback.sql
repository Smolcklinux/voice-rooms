-- Rollback 076: restaura falou_protect_room da 062 (presets aceitos) e tira o anúncio.
begin;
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
    NEW.created_at := OLD.created_at;
    NEW.has_password := OLD.has_password;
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
  NEW.theme := left(coalesce(NEW.theme, 'Bate-papo'), 30);
  if NEW.language is not null
     and NEW.language not in ('Português', 'English', 'Español') then
    NEW.language := 'Português';
  end if;
  if NEW.vibe is not null
     and NEW.vibe not in ('Descontraída', 'Romântica', 'Festa', 'Calma') then
    NEW.vibe := 'Descontraída';
  end if;
  if NEW.cover_url is not null
     and NEW.cover_url not in (
       'preset:aurora','preset:galaxia','preset:neon','preset:dourado',
       'preset:menta','preset:coral','preset:violeta','preset:oceano',
       'preset:por-do-sol','preset:floresta','preset:rosa','preset:noite')
     and not public.falou_safe_image_url(NEW.cover_url) then
    raise exception 'Capa da sala inválida.' using errcode = '42501';
  end if;
  NEW.welcome_message :=
    nullif(left(coalesce(NEW.welcome_message, ''), 200), '');
  return NEW;
end;
$$;
alter table public.rooms drop column if exists announcement;
commit;
