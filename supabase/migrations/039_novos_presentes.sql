-- Fallou Chat Voice — migração 039 (presentes novos da galeria)
-- Rode DEPOIS da 038. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL (preços propostos, não confirmados).
--
-- Gabriel aprovou criar os 2 presentes inventados no design do Gemini
-- (2026-12-14): Pipoca de Ouro e Coroa Real (VIP). A trigger
-- falou_protect_gift (migração 025) só aceita os 10 IDs atuais, então
-- sem esta migração o banco recusa o registro dos presentes novos e o
-- app mostra o erro real sem debitar (o envio registra antes de debitar).
--
-- Preços PROPOSTOS (confirmar com Gabriel antes de aplicar):
--   popcorn     (Pipoca de Ouro) =   499 ouros
--   royal-crown (Coroa Real VIP) = 1.999 ouros
--
-- A função é a mesma da 025, só com o catálogo expandido de 10 para 12
-- IDs. Nenhuma outra regra muda: preço vem do catálogo (amount é
-- sobrescrito pelo preço unitário), UID 1 exige sessão verificada do
-- dono, remetente/destinatário precisam ser UIDs válidos.
--
-- COMO VERIFICAR (depois de aplicar)
-- select pg_get_functiondef(oid) from pg_proc
--  where proname = 'falou_protect_gift';
-- E enviar Pipoca de Ouro/Coroa Real numa sala: deve registrar em
-- gifts_log sem erro.
--
-- ROLLBACK: 039_novos_presentes_rollback.sql (volta ao catálogo de 10).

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
