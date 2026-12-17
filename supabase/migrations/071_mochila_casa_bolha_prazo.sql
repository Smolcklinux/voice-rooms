-- Fallou — migração 071 (Mochila-Casa: bolha de chat com prazo)
-- Gabriel aprovou a direção Mochila-Casa (83/100) e decidiu a bolha
-- com prazo (Opção B) em 2026-12-16 23:26 -03. Rode DEPOIS da 070
-- e ANTES de publicar o cliente novo (cliente novo com servidor
-- antigo recebe erro visível ao comprar/renovar bolha, sem débito).
-- Idempotente e transacional; NÃO aplicar junto do rollback.
-- NÃO foi aplicada por esta entrega.
--
-- PREÇO-BASE PROPOSTO — declarar a Gabriel e aprovar ANTES de
-- publicar/aplicar: o preço antigo permanente da bolha vira o preço
-- de 7 dias (price7). 1 dia = 1/4, 3 dias = 1/2, 31 dias = 2,5x;
-- renovação em ouros = metade do preço em cristais da mesma
-- duração. Rosa 20/7d, Fofa 30/7d, Dourada 60/7d, Neon 80/7d,
-- Natal 90/7d. Bolha de nível: Verde price7 20, Roxa price7 30
-- (só para a renovação; coleta vale 7 dias, como a moldura).
-- Sem esta aprovação, não aplicar: preço permanente NÃO vira 1 dia.
--
-- TRANSIÇÃO JUSTA (quem já tinha não perde de repente): toda bolha
-- permanente já paga em owned_items vira 31 dias sem custo a partir
-- da aplicação (o maior prazo vendido), com a data visível na
-- mochila, podendo renovar antes de vencer somando dias. A bolha
-- padrão grátis nunca expira. Item do pet, onda, assento e cartão
-- continuam permanentes; exceções permanentes de moldura (Oficial,
-- Constelação do baú, painel sem prazo) não mudam.
--
-- 1. Catálogo da loja: bolhas de loja passam a ter prazo
--    (shop_buy já soma dias na validade e nunca encurta).
-- 2. shop_renew_gold aceita bubble, bolha de nível pela regra do
--    nível, e renovação ANTECIPADA de item ainda válido somando
--    dias (antes recusava item válido — validador lote5 #11,
--    revisto pela direção aprovada).
-- 3. falou_bubble_allowed + trigger: padrão sempre, nível pelo XP,
--    loja só com posse dentro do prazo (vencida sai do perfil).

begin;

set local check_function_bodies = off;

-- ============ A. Transição: permanente antigo -> 31 dias grátis ============
update public.owned_items
   set permanent = false,
       expires_at = greatest(coalesce(expires_at, now()), now())
                    + interval '31 days',
       updated_at = now()
 where kind = 'bubble'
   and item_id <> 'bubble-default'
   and permanent;

-- ============ B. Catálogo: bolha com prazo (price7 = preço antigo) ============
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
    "bubble:bubble-pink": ["crystal", 5, 20, true, "Bolha rosa"],
    "bubble:bubble-fofo": ["crystal", 8, 30, true, "Bolha fofa"],
    "bubble:bubble-ouro": ["crystal", 15, 60, true, "Bolha dourada"],
    "bubble:bubble-neon": ["crystal", 20, 80, true, "Bolha neon"],
    "bubble:bubble-natal": ["crystal", 23, 90, true, "Bolha de Natal"],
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

-- ============ C. Bolha vestida permitida (padrão/nível/loja no prazo) ============
create or replace function public.falou_bubble_allowed(
  p_uid bigint, p_bubble text, p_xp bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  level_req integer;
begin
  if p_bubble is null or trim(p_bubble) = '' then
    return true;
  end if;
  if p_bubble = 'bubble-default' then
    return true;
  end if;
  level_req := case p_bubble
    when 'bubble-green' then 2
    when 'bubble-purple' then 5
  end;
  if level_req is not null then
    return public.falou_level_for_xp(coalesce(p_xp, 0)) >= level_req
        or public.falou_owned_valid(p_uid, 'bubble', p_bubble);
  end if;
  if p_bubble in ('bubble-pink', 'bubble-fofo', 'bubble-ouro',
                  'bubble-neon', 'bubble-natal') then
    return public.falou_owned_valid(p_uid, 'bubble', p_bubble);
  end if;
  return false;
end;
$$;
revoke all on function public.falou_bubble_allowed(bigint, text, bigint)
  from public, anon, authenticated;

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
  if not public.falou_bubble_allowed(NEW.uid, NEW.equipped_bubble, NEW.xp) then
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

-- Limpa bolha vestida sem posse válida (vencida ou inventada).
update public.profiles
   set equipped_bubble = null
 where equipped_bubble is not null and equipped_bubble <> ''
   and not public.falou_bubble_allowed(uid, equipped_bubble, xp);

-- ============ D. Renovação com ouro: bolha + antecipada somando ============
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
  extra_price7 constant jsonb := '{
    "bubble-green": 20, "bubble-purple": 30
  }'::jsonb;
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
    "frame-selo-oficial": "Selo Oficial Fallou",
    "bubble-green": "Bolha verde", "bubble-purple": "Bolha roxa"
  }'::jsonb;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para renovar.'
      using errcode = '42501';
  end if;
  if p_kind not in ('frame', 'entry', 'bubble') then
    raise exception 'Só moldura, entrada e bolha renovam com ouro.';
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
  elsif p_kind in ('frame', 'bubble') and extra_names ? p_item_id then
    item_name := extra_names ->> p_item_id;
    -- frameRenewalGoldFor fora da loja: moldura base 100/7d; bolha
    -- de nível usa o price7 dela (20/30, proposta declarada).
    crystal_price := round(coalesce((extra_price7 ->> p_item_id)::numeric, 100) *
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

  -- Renovação antecipada (Mochila-Casa, Gabriel 2026-12-16): item
  -- ainda válido renova somando dias na validade atual
  -- (new_expiry = greatest(now, expires_at) + dias, abaixo).
  -- Bolha permanente antiga que escapou da transição vira 31 dias
  -- sem custo ANTES de cobrar a renovação, que soma depois deles.
  if owned.uid is not null and owned.permanent and p_kind = 'bubble'
     and p_item_id <> 'bubble-default' then
    update public.owned_items
       set permanent = false,
           expires_at = now() + interval '31 days',
           updated_at = now()
     where uid = me and kind = p_kind and item_id = p_item_id;
    select * into owned from public.owned_items o
     where o.uid = me and o.kind = p_kind and o.item_id = p_item_id
     for update;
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
  if not proof and p_kind in ('frame', 'bubble') then
    level_req := case p_item_id
      when 'frame-purple' then 2
      when 'frame-gold' then 5
      when 'frame-rainbow' then 10
      when 'bubble-green' then 2
      when 'bubble-purple' then 5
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

commit;
