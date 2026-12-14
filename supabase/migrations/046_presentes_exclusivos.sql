-- Fallou Chat Voice — migração 046 (6 presentes exclusivos novos)
-- Rode DEPOIS da 045. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL — preparada, NÃO aplicada.
--
-- Presentes exclusivos (Gabriel, 2026-12-14), arte própria do Fallou.
-- Preços PROPOSTOS em escada de status (cristais):
--   pet-yacht (Iate do Pet) = 799        neon-limo (Limousine Neon) = 1199
--   gold-helicopter (Helicóptero de Ouro) = 1599
--   pet-island (Ilha do Pet) = 2499      sovereign-throne (Trono do Soberano) = 2999
--   fallou-planet (Planeta Fallou) = 4999
-- Trava de Aristocracia é do app (Lv.3+, Lv.5+ nos dois mais caros);
-- o banco só valida o presente enviado (catálogo de 27 IDs, total
-- unitário x quantidade 1..100, em cristais).
--
-- COMO VERIFICAR (depois de aplicar)
-- select pg_get_functiondef(oid) from pg_proc
--  where proname = 'falou_protect_gift';
-- E enviar um Iate do Pet numa sala: registra em gifts_log.
--
-- ROLLBACK: 046_presentes_exclusivos_rollback.sql (volta ao catálogo de 21).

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
    "lucky-clover": 10, "lucky-star": 50, "lucky-chest": 250,
    "pet-yacht": 799, "neon-limo": 1199, "gold-helicopter": 1599,
    "pet-island": 2499, "sovereign-throne": 2999, "fallou-planet": 4999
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
