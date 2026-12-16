-- Fallou — migração 055b (Fase 2, fatia C, parte 2 de 3 — troca e loja (seções E, F da 055). Rode depois da 055a, antes da 055c.)
-- Conjunto 055a+055b+055c = 055 original, sem mudar regra.
-- Idempotente e transacional; não aplicar junto do rollback.

begin;

set local check_function_bodies = off;

-- ============ E. Troca cristal -> ouro ============
create or replace function public.exchange_crystal_gold(p_key text)
returns table (
  crystals bigint, gold bigint, exchanged_today bigint, duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := public.falou_today_sp();
  w public.wallets%rowtype;
  existing public.wallet_ledger%rowtype;
  exchanged bigint;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para trocar.'
      using errcode = '42501';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  w := public.falou_wallet_ensure(me);
  select * into existing from public.wallet_ledger l
   where l.idempotency_key = p_key;
  select coalesce(-sum(l.delta), 0) into exchanged
    from public.wallet_ledger l
   where l.uid = me and l.currency = 'crystal' and l.ref = 'exchange'
     and (l.created_at at time zone 'America/Sao_Paulo')::date = today;
  if existing.id is not null then
    if existing.uid <> me or existing.currency <> 'crystal'
       or existing.ref is distinct from 'exchange'
       or existing.delta <> -100 then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    return query select w.crystals, w.gold, exchanged, true;
    return;
  end if;
  if exchanged + 100 > 500 then
    raise exception 'Limite de troca de hoje atingido (500 cristais por dia).';
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'crystal', -100, 'Troca de cristais por ouros', p_key, 'exchange');
  select * into r from public.falou_wallet_apply(
    me, 'gold', 70, 'Troca de cristais', p_key || ':gold', 'exchange');
  select * into w from public.wallets where uid = me;
  return query select w.crystals, w.gold, exchanged + 100, false;
end;
$$;
revoke all on function public.exchange_crystal_gold(text) from public;
revoke all on function public.exchange_crystal_gold(text) from anon;
grant execute on function public.exchange_crystal_gold(text) to authenticated;

-- ============ F. Loja: comprar e renovar ============
create or replace function public.shop_buy(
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
  item_currency text;
  base_price integer;
  price7 integer;
  timed boolean;
  item_name text;
  item_price integer;
  w public.wallets%rowtype;
  owned public.owned_items%rowtype;
  existing public.wallet_ledger%rowtype;
  new_expiry timestamptz;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para comprar.'
      using errcode = '42501';
  end if;
  if entry is null then
    raise exception 'Item fora do catálogo da loja.' using errcode = '42501';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  item_currency := entry ->> 0;
  base_price := (entry ->> 1)::integer;
  price7 := (entry ->> 2)::integer;
  timed := (entry ->> 3)::boolean;
  item_name := entry ->> 4;
  if timed then
    item_price := public.falou_timed_price(base_price, price7, p_days);
  else
    if p_days is not null and p_days <> 0 then
      raise exception 'Item permanente não tem prazo.';
    end if;
    item_price := base_price;
  end if;

  w := public.falou_wallet_ensure(me);
  select * into owned from public.owned_items o
   where o.uid = me and o.kind = p_kind and o.item_id = p_item_id
   for update;

  -- Repetição da mesma chave: devolve a posse sem debitar nem somar
  -- dias de novo.
  select * into existing from public.wallet_ledger l
   where l.idempotency_key = p_key;
  if found then
    if existing.uid <> me or existing.currency <> item_currency
       or existing.ref is distinct from ('shop:' || p_kind || ':' || p_item_id)
       or -existing.delta <> item_price then
      raise exception 'Chave de idempotência reutilizada com outra compra.';
    end if;
    return query select p_kind, p_item_id, item_price::bigint, item_currency,
                        owned.expires_at, coalesce(owned.permanent, not timed),
                        w.crystals, w.gold, true, true;
    return;
  end if;

  -- Permanente já possuído: nada a debitar (vestir é no cliente).
  if not timed and owned.uid is not null and owned.permanent then
    return query select p_kind, p_item_id, 0::bigint, item_currency,
                        null::timestamptz, true,
                        w.crystals, w.gold, false, true;
    return;
  end if;
  if timed and owned.uid is not null and owned.permanent then
    return query select p_kind, p_item_id, 0::bigint, item_currency,
                        null::timestamptz, true,
                        w.crystals, w.gold, false, true;
    return;
  end if;

  select * into r from public.falou_wallet_apply(
    me, item_currency, -item_price::bigint,
    (case when owned.uid is not null then 'Renovação: ' else 'Loja: ' end)
      || item_name,
    p_key, 'shop:' || p_kind || ':' || p_item_id);

  if timed then
    -- Renovar soma dias na validade atual (nunca encurta).
    new_expiry := greatest(now(), coalesce(owned.expires_at, now()))
                  + make_interval(days => p_days);
    insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
    values (me, p_kind, p_item_id, new_expiry, false)
    on conflict (uid, kind, item_id) do update
      set expires_at = excluded.expires_at, permanent = false,
          updated_at = now();
  else
    new_expiry := null;
    insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
    values (me, p_kind, p_item_id, null, true)
    on conflict (uid, kind, item_id) do update
      set expires_at = null, permanent = true, updated_at = now();
  end if;
  select * into w from public.wallets where uid = me;
  return query select p_kind, p_item_id, item_price::bigint, item_currency,
                      new_expiry, not timed, w.crystals, w.gold,
                      false, owned.uid is not null;
end;
$$;
revoke all on function public.shop_buy(text, text, integer, text) from public;
revoke all on function public.shop_buy(text, text, integer, text) from anon;
grant execute on function public.shop_buy(text, text, integer, text) to authenticated;

-- Renovação com ouro de moldura/entrada vencida: metade do preço.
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

create or replace function public.owned_items_get()
returns table (kind text, item_id text, expires_at timestamptz, permanent boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  perform public.falou_wallet_ensure(me);
  return query
    select o.kind, o.item_id, o.expires_at, o.permanent
      from public.owned_items o
     where o.uid = me
     order by o.kind, o.item_id;
end;
$$;
revoke all on function public.owned_items_get() from public;
revoke all on function public.owned_items_get() from anon;
grant execute on function public.owned_items_get() to authenticated;

commit;
