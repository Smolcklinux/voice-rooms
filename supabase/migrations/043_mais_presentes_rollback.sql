-- Rollback da migração 043: volta falou_protect_gift ao catálogo de 12
-- IDs da migração 039. Depois do rollback, os 6 presentes novos voltam
-- a ser recusados pelo banco (o app mostra o erro e não debita), e o
-- amount volta a ser sobrescrito pelo preço unitário (a quantidade
-- deixa de ficar registrada). Registros já gravados em gifts_log não
-- são apagados.

create or replace function public.falou_protect_gift()
returns trigger
language plpgsql
as $$
declare
  catalog jsonb := '{
    "rose": 10, "heart": 25, "kiss": 40, "beer": 60, "cake": 99,
    "crown": 199, "car": 299, "rocket": 499, "diamond": 999,
    "castle": 1999, "popcorn": 499, "royal-crown": 1999
  }'::jsonb;
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.from_uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Presente do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.from_uid)
     or not public.falou_valid_uid(NEW.to_uid) then
    raise exception 'UID inválido no presente.' using errcode = '42501';
  end if;
  if not (catalog ? NEW.gift_id) then
    raise exception 'Presente fora do catálogo.' using errcode = '42501';
  end if;
  NEW.amount := (catalog ->> NEW.gift_id)::integer;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_gift on public.gifts_log;
create trigger falou_protect_gift
  before insert on public.gifts_log
  for each row execute function public.falou_protect_gift();
