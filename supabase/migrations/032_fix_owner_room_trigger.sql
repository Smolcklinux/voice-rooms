-- A trava da sala do dono retornava OLD no UPDATE, anulando qualquer
-- alteração (fundo, título) mesmo com a sessão verificada.
create or replace function public.falou_protect_owner_room()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return case when TG_OP = 'DELETE' then OLD else NEW end;
  end if;
  if TG_OP = 'DELETE' then
    raise exception 'Esta sala não pode ser excluída.' using errcode = '42501';
  end if;
  if OLD.owner_uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'A sala do dono só pode ser alterada com a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;
