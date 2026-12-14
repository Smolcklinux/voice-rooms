-- Fallou Chat Voice — migração 044 (presentes em cristais)
-- Rode DEPOIS da 043. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL.
--
-- Economia nova (Gabriel, 2026-12-14): presentes da sala custam
-- CRISTAIS, não ouros. Ouro fica para a loja do pet e para a
-- renovação de molduras expiradas (ambos só no aparelho, sem banco).
-- Os NÚMEROS dos preços foram mantidos (proposta documentada): o
-- catálogo validado continua o mesmo de 18 IDs da 043, só muda a
-- moeda que o app debita. Esta migração recria a função igual à 043
-- para registrar a regra no banco e manter a validação do total
-- (unitário x quantidade 1..100) em cristais.
--
-- COMO VERIFICAR (depois de aplicar)
-- select pg_get_functiondef(oid) from pg_proc
--  where proname = 'falou_protect_gift';
-- E enviar um presente numa sala: registra em gifts_log sem erro e
-- o app debita cristais, não ouros.
--
-- ROLLBACK: 044_presentes_cristais_rollback.sql (volta à função da 043).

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
    "crystal-flower": 399, "gold-trophy": 599, "gold-plane": 1499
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
