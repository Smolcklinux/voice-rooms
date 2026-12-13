-- UID 2 e 3 também transmitem pela conta oficial (from_uid 0),
-- com sessão verificada. UID 1 continua como estava.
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
    if NEW.from_uid = 1 and not public.falou_is_verified_owner() then
      raise exception 'Mensagem do dono exige a sessão verificada do dono.' using errcode = '42501';
    end if;
    if NEW.from_uid = 0 and (public.falou_my_uid() is null or public.falou_my_uid() > 3) then
      raise exception 'Transmissão oficial é só para UID 1, 2 e 3 com sessão verificada.' using errcode = '42501';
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
