-- Rollback da 071 (Mochila-Casa: bolha com prazo).
-- NÃO aplicar junto com a 071. Volta catálogo, renovação e trigger
-- exatamente como estavam (055a/065) e devolve as bolhas de loja a
-- permanentes.
--
-- AVISO HONESTO: este rollback transforma TODA bolha de loja com
-- prazo em permanente, inclusive bolha comprada/renovada já sob a
-- regra nova — quem pagou 1 dia ficaria permanente de graça. Só em
-- emergência logo após aplicar a 071, antes de vendas na regra
-- nova; depois disso, corrigir para a frente com uma 072.

begin;

set local check_function_bodies = off;

create or replace function public.falou_shop_catalog()
returns jsonb
language sql
immutable
as $$
  select '{
    "frame:frame-luxo-dourada": ["crystal", 38, 150, true, "Moldura Luxo Dourada"],
    "frame:frame-pet-carismatico": ["crystal", 30, 120, true, "Moldura Pet Carismático"],
    "frame:frame-casamento": ["crystal", 25, 100, true, "Moldura Casamento & Namoro"],
    "frame:frame-coroa-real-dourada": ["crystal", 30, 120, true, "Coroa Real Dourada"],
    "frame:frame-coracoes-romance": ["crystal", 23, 90, true, "Corações de Romance"],
    "frame:frame-pulso-neon": ["crystal", 25, 100, true, "Pulso Festa Neon"],
    "frame:frame-nevoa-galactica": ["crystal", 28, 110, true, "Névoa Galáctica"],
    "frame:frame-fofo": ["crystal", 40, 0, true, "Moldura fofa"],
    "frame:frame-neon-vivo": ["crystal", 80, 0, true, "Moldura neon viva"],
    "frame:frame-natal": ["crystal", 90, 0, true, "Moldura de Natal"],
    "wave:wave-neon": ["crystal", 40, 0, false, "Onda neon"],
    "wave:wave-ouro": ["crystal", 50, 0, false, "Onda dourada"],
    "wave:wave-arco-iris": ["crystal", 60, 0, false, "Onda arco-íris"],
    "wave:wave-fogo": ["crystal", 50, 0, false, "Onda de fogo"],
    "wave:wave-gelo": ["crystal", 40, 0, false, "Onda de gelo"],
    "entry:entry-meteoro-pet": ["crystal", 120, 0, true, "Meteoro do Pet"],
    "entry:entry-tapete-real-pet": ["crystal", 110, 0, true, "Tapete Real do Pet"],
    "entry:entry-portal-galactico-pet": ["crystal", 130, 0, true, "Portal Galáctico do Pet"],
    "entry:entry-meteoro": ["crystal", 90, 0, true, "Meteoro Fallou"],
    "entry:entry-ovo": ["crystal", 80, 0, true, "Pet Fallou Saindo do Ovo"],
    "entry:entry-hypercar": ["crystal", 100, 0, true, "Hypercar Fallou V12"],
    "entry:entry-moto": ["crystal", 90, 0, true, "Moto Cyberpunk Neon"],
    "entry:entry-dragao": ["crystal", 120, 0, true, "Dragão Imperial Dourado"],
    "entry:entry-helicoptero": ["crystal", 110, 0, true, "Helicóptero Executivo VIP"],
    "entry:entry-treno": ["crystal", 80, 0, true, "Trenó Mágico de Natal"],
    "entry:entry-fenix": ["crystal", 100, 0, true, "Voo da Fênix Dourada"],
    "entry:entry-nave": ["crystal", 90, 0, true, "Teleporte Nave Cyber"],
    "entry:entry-tapete": ["crystal", 70, 0, true, "Tapete Real & Coroa"],
    "seat:seat-flames": ["crystal", 80, 0, false, "Assento em chamas"],
    "card:card-ocean": ["crystal", 40, 0, false, "Oceano"],
    "bubble:bubble-pink": ["crystal", 20, 0, false, "Bolha rosa"],
    "bubble:bubble-fofo": ["crystal", 30, 0, false, "Bolha fofa"],
    "bubble:bubble-ouro": ["crystal", 60, 0, false, "Bolha dourada"],
    "bubble:bubble-neon": ["crystal", 80, 0, false, "Bolha neon"],
    "bubble:bubble-natal": ["crystal", 90, 0, false, "Bolha de Natal"],
    "pet:pet-headset-dourado": ["gold", 80, 0, false, "Headset Dourado"],
    "pet:pet-coroa-real": ["gold", 120, 0, false, "Coroa Real"],
    "pet:pet-oculos-cyber": ["gold", 60, 0, false, "Óculos Cyber"],
    "pet:pet-asas-anjo": ["gold", 100, 0, false, "Asas Celestiais"],
    "pet:pet-capuz-misterioso": ["gold", 70, 0, false, "Capuz Urbano"],
    "pet:pet-fone-neon": ["gold", 70, 0, false, "Fone Neon"],
    "pet:pet-capa-estelar": ["gold", 110, 0, false, "Capa Estelar"],
    "pet:pet-cachecol-vip": ["gold", 90, 0, false, "Cachecol VIP"]
  }'::jsonb;
$$;
revoke all on function public.falou_shop_catalog() from public;
revoke all on function public.falou_shop_catalog() from anon;
revoke all on function public.falou_shop_catalog() from authenticated;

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
    NEW.xp := 0;
    NEW.level := 1;
  else
    NEW.fallou_star_until := OLD.fallou_star_until;
    NEW.xp := OLD.xp;
    NEW.level := public.falou_level_for_xp(OLD.xp);
  end if;
  NEW.tags := public.falou_clean_tags(NEW.tags);
  if not public.falou_frame_allowed(
       NEW.uid, NEW.equipped_frame, NEW.pet_id, NEW.xp) then
    NEW.equipped_frame := null;
  end if;
  if NEW.equipped_bubble is not null and NEW.equipped_bubble <> ''
     and not public.falou_owned_valid(NEW.uid, 'bubble', NEW.equipped_bubble) then
    NEW.equipped_bubble := null;
  end if;
  if NEW.pet_equipped is not null then
    select coalesce(array_agg(e order by e), '{}'::text[])
      into NEW.pet_equipped
      from unnest(NEW.pet_equipped) e
     where public.falou_owned_valid(NEW.uid, 'pet', e);
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_merit_columns on public.profiles;
create trigger falou_protect_merit_columns
  before insert or update on public.profiles
  for each row execute function public.falou_protect_merit_columns();

create or replace function public.shop_renew_gold(
  p_kind text, p_item_id text, p_days integer, p_key text
)
returns table (
  kind text, item_id text, price bigint, currency text,
  expires_at timestamptz, permanent boolean,
  crystals bigint, gold bigint, duplicate boolean, already_owned boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  entry jsonb := public.falou_shop_catalog() -> (p_kind || ':' || p_item_id);
  item_name text;
  crystal_price integer;
  gold_price integer;
  level_req integer;
  my_xp bigint;
  lvl integer := 1;
  proof boolean := false;
  w public.wallets%rowtype;
  owned public.owned_items%rowtype;
  existing public.wallet_ledger%rowtype;
  new_expiry timestamptz;
  r record;
  -- Molduras com prazo fora da loja (nível/ciclo/painel): renovam
  -- pela base de 100 cristais/7 dias do cliente. Oficial e
  -- Constelação do pet são permanentes e não renovam.
  extra_names constant jsonb := '{
    "frame-purple": "Moldura roxa", "frame-gold": "Moldura dourada",
    "frame-rainbow": "Moldura arco-íris",
    "frame-hearts": "Moldura de corações",
    "frame-constelacao": "Moldura Constelação",
    "frame-cristal-gelo": "Cristal de Gelo",
    "frame-jardim-astral": "Jardim Astral",
    "frame-chamas-soberano": "Chamas do Soberano",
    "frame-ondas-som": "Ondas de Som",
    "frame-celebracao-fallou": "Celebração Fallou",
    "frame-selo-oficial": "Selo Oficial Fallou"
  }'::jsonb;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para renovar.'
      using errcode = '42501';
  end if;
  if p_kind not in ('frame', 'entry') then
    raise exception 'Só moldura e entrada renovam com ouro.';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  if entry is not null then
    if not (entry ->> 3)::boolean then
      raise exception 'Item permanente não renova.';
    end if;
    item_name := entry ->> 4;
    crystal_price := public.falou_timed_price(
      (entry ->> 1)::integer, (entry ->> 2)::integer, p_days);
  elsif p_kind = 'frame' and extra_names ? p_item_id then
    item_name := extra_names ->> p_item_id;
    -- frameRenewalGoldFor fora da loja: base 100/7d proporcional.
    crystal_price := round(100::numeric *
      (case p_days when 1 then 1 when 3 then 2 when 7 then 4
                   when 31 then 10 end) / 4)::integer;
    if crystal_price is null then
      raise exception 'Prazo inválido (1, 3, 7 ou 31 dias).';
    end if;
  else
    raise exception 'Item fora do catálogo de renovação.' using errcode = '42501';
  end if;
  gold_price := greatest(1, round(crystal_price::numeric / 2)::integer);

  w := public.falou_wallet_ensure(me);
  select * into owned from public.owned_items o
   where o.uid = me and o.kind = p_kind and o.item_id = p_item_id
   for update;

  select * into existing from public.wallet_ledger l
   where l.idempotency_key = p_key;
  if found then
    if existing.uid <> me or existing.currency <> 'gold'
       or existing.ref is distinct from ('renew:' || p_kind || ':' || p_item_id)
       or -existing.delta <> gold_price then
      raise exception 'Chave de idempotência reutilizada com outra renovação.';
    end if;
    return query select p_kind, p_item_id, gold_price::bigint, 'gold'::text,
                        owned.expires_at, coalesce(owned.permanent, false),
                        w.crystals, w.gold, true, true;
    return;
  end if;

  -- Renovação é só de item VENCIDO (validador lote5 #11): item
  -- ainda válido não soma dias nem debita.
  if owned.uid is not null and not owned.permanent
     and owned.expires_at is not null and owned.expires_at > now() then
    raise exception 'Este item ainda está válido até %. Renove quando vencer.',
      to_char(owned.expires_at at time zone 'America/Sao_Paulo',
              'DD/MM/YYYY');
  end if;

  if owned.uid is not null and owned.permanent then
    return query select p_kind, p_item_id, 0::bigint, 'gold'::text,
                        null::timestamptz, true,
                        w.crystals, w.gold, false, true;
    return;
  end if;

  -- Posse anterior provada: linha em owned_items (mesmo vencida),
  -- entrega do painel (moldura) ou nível da moldura de nível.
  proof := owned.uid is not null;
  if not proof and p_kind = 'frame' then
    proof := exists (
      select 1 from public.admin_grants g
       where g.to_uid = me and g.kind = 'frame' and g.item_id = p_item_id
    );
  end if;
  if not proof and p_kind = 'frame' then
    level_req := case p_item_id
      when 'frame-purple' then 2
      when 'frame-gold' then 5
      when 'frame-rainbow' then 10
    end;
    if level_req is not null then
      select p.xp into my_xp from public.profiles p where p.uid = me;
      while greatest(coalesce(my_xp, 0), 0) >= 50::bigint * (lvl + 1) * lvl loop
        lvl := lvl + 1;
      end loop;
      proof := lvl >= level_req;
    end if;
  end if;
  if not proof then
    raise exception 'Sem posse anterior deste item para renovar.'
      using errcode = '42501';
  end if;

  select * into r from public.falou_wallet_apply(
    me, 'gold', -gold_price::bigint, 'Renovação: ' || item_name,
    p_key, 'renew:' || p_kind || ':' || p_item_id);
  new_expiry := greatest(now(), coalesce(owned.expires_at, now()))
                + make_interval(days => p_days);
  insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
  values (me, p_kind, p_item_id, new_expiry, false)
  on conflict (uid, kind, item_id) do update
    set expires_at = excluded.expires_at, permanent = false,
        updated_at = now();
  select * into w from public.wallets where uid = me;
  return query select p_kind, p_item_id, gold_price::bigint, 'gold'::text,
                      new_expiry, false, w.crystals, w.gold, false, true;
end;
$$;
revoke all on function public.shop_renew_gold(text, text, integer, text) from public;
revoke all on function public.shop_renew_gold(text, text, integer, text) from anon;
grant execute on function public.shop_renew_gold(text, text, integer, text) to authenticated;

update public.owned_items
   set permanent = true, expires_at = null, updated_at = now()
 where kind = 'bubble' and item_id <> 'bubble-default' and not permanent;

drop function if exists public.falou_bubble_allowed(bigint, text, bigint);

commit;
