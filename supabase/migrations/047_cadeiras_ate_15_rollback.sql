-- Rollback da migração 047: volta a trava falou_clamp_room_member ao
-- teto da migração 025 (assento válido só de 0 a 7).
-- Rode SÓ se a 047 já tiver sido aplicada e for preciso desfazer.
-- Atenção: com o rollback, cadeira de índice 8+ volta a ser zerada
-- pelo banco (seat = null, is_speaker = false) — é o bug que a 047
-- corrige. O reparo do cliente tem teto/backoff e não entra em loop,
-- mas quem sentar na 8+ não fica gravado no banco.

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
