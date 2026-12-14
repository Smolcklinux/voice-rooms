-- Fallou Chat Voice — migração 043 (mais presentes)
-- Rode DEPOIS da 042. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL (preços propostos, não confirmados).
--
-- Gabriel pediu mais presentes (2026-12-14): Balão de Coração, Bolo do
-- Pet, Estrela Cadente, Flor de Cristal, Troféu de Ouro e Aviãozinho de
-- Ouro, com arte própria do Fallou. A trigger falou_protect_gift (039)
-- só aceita os 12 IDs atuais, então sem esta migração o banco recusa o
-- registro dos presentes novos e o app mostra o erro real sem debitar
-- (o envio registra antes de debitar).
--
-- Preços PROPOSTOS (confirmar com Gabriel antes de aplicar):
--   heart-balloon  (Balão de Coração)   =    35 ouros
--   pet-cake       (Bolo do Pet)        =   149 ouros
--   shooting-star  (Estrela Cadente)    =   249 ouros
--   crystal-flower (Flor de Cristal)    =   399 ouros
--   gold-trophy    (Troféu de Ouro)     =   599 ouros
--   gold-plane     (Aviãozinho de Ouro) = 1.499 ouros
--
-- A função é a mesma da 039, só com o catálogo expandido de 12 para 18
-- IDs, mais UMA correção de registro: o amount passa a guardar o
-- TOTAL enviado (preço unitário x quantidade, validado aqui: múltiplo
-- do preço, de 1x a 100x). Antes a trigger sobrescrevia amount pelo
-- preço unitário e a quantidade sumia do banco — mandar 10x Troféu
-- registrava 599, e a galeria de recebidos/rank da sala contavam 1.
-- UID 1 continua exigindo sessão verificada do dono, e
-- remetente/destinatário precisam ser UIDs válidos.
--
-- COMO VERIFICAR (depois de aplicar)
-- select pg_get_functiondef(oid) from pg_proc
--  where proname = 'falou_protect_gift';
-- E enviar um presente novo numa sala: deve registrar em gifts_log
-- sem erro.
--
-- ROLLBACK: 043_mais_presentes_rollback.sql (volta ao catálogo de 12).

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
