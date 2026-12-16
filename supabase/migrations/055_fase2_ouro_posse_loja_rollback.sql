-- Rollback da 055 (Fase 2 fatia C). NÃO aplicar junto com a 055.
-- Remove ouro/posse/saco/megafone do servidor e volta a posse de
-- moldura de loja ao comportamento da 053 (loja livre, painel e
-- Constelação conferidos). Carteira e extrato da 054 FICAM: saldo de
-- cristal/ouro do servidor não some, mas posse comprada, claims do
-- dia, sequência de check-in e sacos abertos só existiam aqui — quem
-- comprou item com a 055 perde o registro de posse no servidor (a
-- mochila local do aparelho continua mostrando o item).
-- Reaplicar a 055 depois recomeça posse/claims do zero e o legado de
-- moldura vestida entra de novo (a marca é apagada aqui).

begin;

set local check_function_bodies = off;

drop function if exists public.megaphone_cancel(text);
drop function if exists public.megaphone_confirm(text);
drop function if exists public.megaphone_begin(text);
drop function if exists public.lucky_bag_refund(text);
drop function if exists public.lucky_bag_claim(text);
drop function if exists public.lucky_bag_send(text, integer, integer, integer[], text, text);
drop function if exists public.owned_items_get();
drop function if exists public.shop_renew_gold(text, text, integer, text);
drop function if exists public.shop_buy(text, text, integer, text);
drop function if exists public.exchange_crystal_gold(text);
drop function if exists public.gold_daily_get();
drop function if exists public.gold_claim(text, text);

-- Posse de moldura volta à regra da 053.
create or replace function public.falou_frame_allowed(
  p_uid bigint,
  p_frame text,
  p_pet_id text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  panel_frames constant text[] := array[
    'frame-constelacao','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  shop_frames constant text[] := array[
    'frame-fofo','frame-neon-vivo','frame-natal','frame-purple',
    'frame-gold','frame-rainbow','frame-hearts','frame-luxo-dourada',
    'frame-pet-carismatico','frame-casamento','frame-coroa-real-dourada',
    'frame-coracoes-romance','frame-pulso-neon','frame-nevoa-galactica'
  ];
begin
  if p_frame is null or trim(p_frame) = '' then
    return true;
  end if;
  if p_frame = 'frame-oficial' then
    return p_uid = 1;
  end if;
  if p_frame like 'frame-constelacao-%' then
    if p_pet_id is not null
       and p_frame = 'frame-constelacao-' || p_pet_id then
      return true;
    end if;
    return exists (
      select 1 from public.admin_grants g
       where g.to_uid = p_uid and g.kind = 'frame'
         and g.item_id = p_frame
         and (g.duration_days is null
              or g.created_at + make_interval(days => g.duration_days) > now())
    );
  end if;
  if p_frame = any (panel_frames) then
    return exists (
      select 1 from public.admin_grants g
       where g.to_uid = p_uid and g.kind = 'frame'
         and g.item_id = p_frame
         and (g.duration_days is null
              or g.created_at + make_interval(days => g.duration_days) > now())
    );
  end if;
  if p_frame = any (shop_frames) then
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.falou_frame_allowed(bigint, text, text) from public;
revoke all on function public.falou_frame_allowed(bigint, text, text) from anon;
revoke all on function public.falou_frame_allowed(bigint, text, text) from authenticated;

create or replace function public.falou_protect_merit_columns()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.fallou_star_until := null;
    NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 200);
    NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
  else
    NEW.fallou_star_until := OLD.fallou_star_until;
    NEW.xp := least(
      greatest(coalesce(NEW.xp, 0), coalesce(OLD.xp, 0)),
      coalesce(OLD.xp, 0) + 200,
      100000000
    );
    NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
  end if;
  NEW.tags := public.falou_clean_tags(NEW.tags);
  if not public.falou_frame_allowed(NEW.uid, NEW.equipped_frame, NEW.pet_id) then
    NEW.equipped_frame := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_merit_columns on public.profiles;
create trigger falou_protect_merit_columns
  before insert or update on public.profiles
  for each row execute function public.falou_protect_merit_columns();

drop function if exists public.falou_frame_allowed(bigint, text, text, bigint);
drop function if exists public.falou_panel_grant_valid(bigint, text);
drop function if exists public.falou_owned_valid(bigint, text, text);
drop function if exists public.falou_timed_price(integer, integer, integer);
drop function if exists public.falou_shop_catalog();
drop function if exists public.falou_today_sp();

drop table if exists public.megaphone_sends;
drop table if exists public.lucky_bag_claims;
drop table if exists public.lucky_bags;
drop table if exists public.checkin_state;
drop table if exists public.gold_claims;
drop table if exists public.owned_items;
do $$
begin
  if to_regclass('public.falou_migration_marks') is not null then
    delete from public.falou_migration_marks
     where mark = '055-legacy-equipped-frame';
  end if;
end;
$$;

commit;
