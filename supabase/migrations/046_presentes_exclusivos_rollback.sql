-- Rollback da migração 046: volta o catálogo de 21 presentes da 045.
-- Rode SÓ se a 046 já tiver sido aplicada e for preciso desfazer.

create or replace function public.falou_protect_gift()
returns trigger
language plpgsql
as $$
declare
  catalog jsonb := '{
    "rose": 10, "heart": 25, "kiss": 40, "beer": 60, "cake": 99,
    "crown": 199, "car": 299, "rocket": 499, "diamond": 999,
    "castle": 1999, "popcorn": 499, "royal-crown": 1999,
    "heart-balloon": 35, "pet-cake": 149, "shooting-star": 249,
    "crystal-flower": 399, "gold-trophy": 599, "gold-plane": 1499,
    "lucky-clover": 10, "lucky-star": 50, "lucky-chest": 250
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
  -- amount = total (unitário x quantidade 1..100), validado contra o
  -- catálogo: valor forjado fora disso é recusado, nunca aceito.
  if NEW.amount is null
     or NEW.amount < (catalog ->> NEW.gift_id)::integer
     or NEW.amount > (catalog ->> NEW.gift_id)::integer * 100
     or NEW.amount % (catalog ->> NEW.gift_id)::integer <> 0 then
    raise exception 'Valor do presente fora do catálogo.' using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_gift on public.gifts_log;
create trigger falou_protect_gift
  before insert on public.gifts_log
  for each row execute function public.falou_protect_gift();
