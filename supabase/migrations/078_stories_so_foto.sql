-- Fallou Chat Voice — migração 078 (stories só foto)
-- Gabriel, 2026-12-17: story não publica vídeo, áudio nem texto.
-- Rode DEPOIS da 067. Não aplicar sem Gabriel ver. Idempotente.
begin;
set local check_function_bodies = off;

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
  NEW.created_at := now();
  if coalesce(NEW.kind, 'moment') = 'story' then
    if NEW.media_type is distinct from 'image'
       or NEW.image_url is null
       or btrim(NEW.image_url) = ''
       or NEW.image_url ~* '/video/'
       or NEW.image_url ~* '\.gif([?#]|$)' then
      raise exception 'Story é só foto.' using errcode = '42501';
    end if;
    NEW.body := '';
    NEW.expires_at := now() + interval '24 hours';
  else
    NEW.kind := 'moment';
    if NEW.media_type is not null
       and NEW.media_type not in ('image', 'video', 'audio', 'text') then
      raise exception 'media_type inválido.' using errcode = '42501';
    end if;
    if NEW.image_url is null then
      NEW.media_type := 'text';
    elsif NEW.media_type is null then
      NEW.media_type := 'image';
    end if;
    NEW.expires_at := null;
  end if;
  return NEW;
end;
$$;

commit;
