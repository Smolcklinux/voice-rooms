-- Fallou — migração 055a (Fase 2, fatia C, parte 1 de 3 — tabelas, helpers e ouro ganho (seções A, B, D da 055). Rode depois da 054, antes da 055b.)
-- Conjunto 055a+055b+055c = 055 original, sem mudar regra.
-- Idempotente e transacional; não aplicar junto do rollback.

begin;

set local check_function_bodies = off;

-- ============ A. Tabelas ============
create table if not exists public.owned_items (
  uid bigint not null,
  kind text not null,
  item_id text not null,
  expires_at timestamptz,
  permanent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (uid, kind, item_id),
  check (permanent or expires_at is not null)
);
alter table public.owned_items enable row level security;
-- Sem políticas: só RPC security definer acessa.

create table if not exists public.gold_claims (
  uid bigint not null,
  claim_day date not null,
  source text not null,
  ref text not null default '',
  amount bigint not null check (amount >= 0),
  requested bigint not null check (requested >= 0),
  created_at timestamptz not null default now(),
  primary key (uid, claim_day, source, ref)
);
alter table public.gold_claims enable row level security;

create table if not exists public.checkin_state (
  uid bigint primary key,
  last_day date,
  streak integer not null default 0 check (streak >= 0)
);
alter table public.checkin_state enable row level security;

create table if not exists public.lucky_bags (
  bag_id text primary key,
  from_uid bigint not null,
  total integer not null check (total >= 1 and total <= 1000),
  parts integer not null check (parts >= 1 and parts <= 10),
  shares integer[] not null,
  room_code text,
  expires_at timestamptz not null,
  refunded boolean not null default false,
  refund_amount bigint,
  created_at timestamptz not null default now()
);
alter table public.lucky_bags enable row level security;

create table if not exists public.lucky_bag_claims (
  bag_id text not null references public.lucky_bags (bag_id),
  uid bigint not null,
  share_index integer not null,
  share_amount integer not null,
  credited bigint not null check (credited >= 0),
  claim_day date not null,
  created_at timestamptz not null default now(),
  primary key (bag_id, uid),
  unique (bag_id, share_index)
);
alter table public.lucky_bag_claims enable row level security;

create table if not exists public.megaphone_sends (
  idempotency_key text primary key,
  uid bigint not null,
  status text not null check (status in ('pending', 'confirmed', 'cancelled')),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index if not exists megaphone_sends_uid_idx
  on public.megaphone_sends (uid, confirmed_at desc);
alter table public.megaphone_sends enable row level security;

-- Marca de aplicação única (legado de moldura vestida não repete em
-- reaplicação da migração).
create table if not exists public.falou_migration_marks (
  mark text primary key,
  applied_at timestamptz not null default now()
);
alter table public.falou_migration_marks enable row level security;

-- ============ B. Helpers ============
create or replace function public.falou_today_sp()
returns date
language sql
stable
as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;
revoke all on function public.falou_today_sp() from public;
revoke all on function public.falou_today_sp() from anon;
revoke all on function public.falou_today_sp() from authenticated;

-- Catálogo da loja no servidor: "kind:item" -> [moeda, preço base,
-- price7 (0 = não tem), tem prazo, nome]. Espelha accessories.ts:
-- moldura/entrada com prazo (1/3/7/31 dias), pet em ouros
-- permanente, resto em cristais permanente.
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

-- Preço de item com prazo (framePriceFor do cliente): multiplicador
-- 1/2/4/10 para 1/3/7/31 dias; com price7, round(price7 * mult / 4).
create or replace function public.falou_timed_price(
  p_base integer, p_price7 integer, p_days integer
)
returns integer
language plpgsql
immutable
as $$
declare
  mult integer := case p_days when 1 then 1 when 3 then 2
                              when 7 then 4 when 31 then 10 end;
begin
  if mult is null then
    raise exception 'Prazo inválido (1, 3, 7 ou 31 dias).';
  end if;
  if p_price7 > 0 then
    return round(p_price7::numeric * mult / 4)::integer;
  end if;
  return p_base * mult;
end;
$$;
revoke all on function public.falou_timed_price(integer, integer, integer) from public;
revoke all on function public.falou_timed_price(integer, integer, integer) from anon;
revoke all on function public.falou_timed_price(integer, integer, integer) from authenticated;

-- Posse válida agora (permanente ou dentro do prazo).
create or replace function public.falou_owned_valid(
  p_uid bigint, p_kind text, p_item text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.owned_items o
     where o.uid = p_uid and o.kind = p_kind and o.item_id = p_item
       and (o.permanent or o.expires_at > now())
  );
$$;
revoke all on function public.falou_owned_valid(bigint, text, text) from public;
revoke all on function public.falou_owned_valid(bigint, text, text) from anon;
revoke all on function public.falou_owned_valid(bigint, text, text) from authenticated;

-- Entrega do painel válida e não vencida (regra da 053).
create or replace function public.falou_panel_grant_valid(
  p_uid bigint, p_frame text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_grants g
     where g.to_uid = p_uid and g.kind = 'frame'
       and g.item_id = p_frame
       and (g.duration_days is null
            or g.created_at + make_interval(days => g.duration_days) > now())
  );
$$;
revoke all on function public.falou_panel_grant_valid(bigint, text) from public;
revoke all on function public.falou_panel_grant_valid(bigint, text) from anon;
revoke all on function public.falou_panel_grant_valid(bigint, text) from authenticated;

-- ============ D. Ouro ganho: check-in, tarefas e baús ============
create or replace function public.gold_claim(p_source text, p_ref text default '')
returns table (
  status text, credited bigint, requested bigint, streak integer,
  crystals bigint, gold bigint, earned_today bigint, duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := public.falou_today_sp();
  w public.wallets%rowtype;
  existing public.gold_claims%rowtype;
  cs public.checkin_state%rowtype;
  ref_norm text := coalesce(trim(p_ref), '');
  wanted bigint;
  allowed bigint;
  earned bigint;
  label text;
  new_streak integer := 0;
  r record;
  checkin_gold constant integer[] := array[20, 25, 30, 35, 40, 50, 80];
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar ouros.'
      using errcode = '42501';
  end if;

  -- Valor e rótulo pelo catálogo do servidor; cliente só diz a fonte.
  if p_source = 'checkin' then
    ref_norm := '';
    label := 'Check-in diário';
  elsif p_source = 'task' then
    wanted := case ref_norm
      when 'friends' then 20
      when 'party' then 30
      when 'ludo' then 25
      when 'tip-live' then 20
    end;
    if wanted is null then
      raise exception 'Tarefa inválida.';
    end if;
    label := 'Tarefa: ' || ref_norm;
  elsif p_source = 'treasure' then
    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then
      raise exception 'Sala inválida.';
    end if;
    ref_norm := upper(ref_norm);
    wanted := 50;
    label := 'Baú do tesouro da sala';
  elsif p_source = 'family_chest' then
    ref_norm := '';
    wanted := 30;
    label := 'Baú da família';
  elsif p_source = 'room_daily' then
    if ref_norm !~ '^[A-Za-z0-9-]{3,16}$' then
      raise exception 'Sala inválida.';
    end if;
    ref_norm := upper(ref_norm);
    wanted := 100;
    label := 'Meta diária da sala';
  else
    raise exception 'Fonte de ouro inválida.';
  end if;

  -- Trava da carteira serializa claims do mesmo usuário (teto).
  w := public.falou_wallet_ensure(me);

  select * into existing from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today
     and gc.source = p_source and gc.ref = ref_norm;
  if existing.uid is not null then
    select coalesce(sum(gc.amount), 0) into earned
      from public.gold_claims gc
     where gc.uid = me and gc.claim_day = today;
    if p_source = 'checkin' then
      select c.streak into new_streak from public.checkin_state c where c.uid = me;
    end if;
    return query select 'already'::text, existing.amount, existing.requested,
                        coalesce(new_streak, 0), w.crystals, w.gold,
                        earned, true;
    return;
  end if;
  select coalesce(sum(gc.amount), 0) into earned
    from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today;

  if p_source = 'checkin' then
    insert into public.checkin_state (uid) values (me)
    on conflict (uid) do nothing;
    select * into cs from public.checkin_state c where c.uid = me for update;
    if cs.last_day = today then
      -- Sequência marcada sem claim (não deveria acontecer): trata
      -- como já feito, sem creditar de novo.
      return query select 'already'::text, 0::bigint, 0::bigint,
                          cs.streak, w.crystals, w.gold, earned, true;
      return;
    end if;
    new_streak := case when cs.last_day = today - 1 then cs.streak + 1 else 1 end;
    wanted := checkin_gold[((new_streak - 1) % 7) + 1];
  end if;

  allowed := least(wanted, greatest(0, 300 - earned));
  if allowed <= 0 and p_source <> 'task' then
    -- Teto cheio: check-in/baú NÃO marca — fica para amanhã sem
    -- perder a sequência (regra atual do cliente).
    return query select 'capped'::text, 0::bigint, wanted,
                        case when p_source = 'checkin'
                             then coalesce(cs.streak, 0) else 0 end,
                        w.crystals, w.gold, earned, false;
    return;
  end if;

  insert into public.gold_claims (uid, claim_day, source, ref, amount, requested)
  values (me, today, p_source, ref_norm, allowed, wanted);
  if p_source = 'checkin' then
    update public.checkin_state
       set last_day = today, streak = new_streak
     where uid = me;
  end if;
  if allowed > 0 then
    select * into r from public.falou_wallet_apply(
      me, 'gold', allowed, label,
      'gold-claim:' || me::text || ':' || today::text || ':' ||
        p_source || ':' || ref_norm,
      p_source);
    -- Teto de saldo pode cortar: o claim registra o que entrou.
    if r.amount <> allowed then
      update public.gold_claims set amount = greatest(0, r.amount)
       where uid = me and claim_day = today
         and source = p_source and ref = ref_norm;
      allowed := greatest(0, r.amount);
    end if;
  end if;
  select * into w from public.wallets where uid = me;
  return query select 'claimed'::text, allowed, wanted, new_streak,
                      w.crystals, w.gold, earned + allowed, false;
end;
$$;
revoke all on function public.gold_claim(text, text) from public;
revoke all on function public.gold_claim(text, text) from anon;
grant execute on function public.gold_claim(text, text) to authenticated;

-- Estado do dia para a tela: teto, troca, check-in e claims de hoje.
create or replace function public.gold_daily_get()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := public.falou_today_sp();
  w public.wallets%rowtype;
  cs public.checkin_state%rowtype;
  earned bigint;
  exchanged bigint;
  bag_credited bigint;
  mega_last timestamptz;
  next_streak integer;
  checkin_gold constant integer[] := array[20, 25, 30, 35, 40, 50, 80];
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);
  select coalesce(sum(gc.amount), 0) into earned
    from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today;
  select coalesce(-sum(l.delta), 0) into exchanged
    from public.wallet_ledger l
   where l.uid = me and l.currency = 'crystal' and l.ref = 'exchange'
     and (l.created_at at time zone 'America/Sao_Paulo')::date = today;
  select coalesce(sum(bc.credited), 0) into bag_credited
    from public.lucky_bag_claims bc
   where bc.uid = me and bc.claim_day = today;
  select * into cs from public.checkin_state c where c.uid = me;
  next_streak := case
    when cs.last_day = today then cs.streak
    when cs.last_day = today - 1 then cs.streak + 1
    else 1 end;
  select max(ms.confirmed_at) into mega_last
    from public.megaphone_sends ms
   where ms.uid = me and ms.status = 'confirmed';
  return jsonb_build_object(
    'day', today,
    'crystals', w.crystals,
    'gold', w.gold,
    'earned_today', earned,
    'earn_cap', 300,
    'exchanged_crystals_today', exchanged,
    'exchange_cap', 500,
    'lucky_bag_credited_today', bag_credited,
    'checkin', jsonb_build_object(
      'claimed_today', cs.last_day = today,
      'streak', case when cs.last_day in (today, today - 1)
                     then coalesce(cs.streak, 0) else 0 end,
      'next_gold', checkin_gold[((greatest(next_streak, 1) - 1) % 7) + 1]
    ),
    'megaphone_cooldown_seconds', case
      when mega_last is null then 0
      else greatest(0, ceil(extract(epoch from
        (mega_last + interval '10 minutes' - now())))::integer) end,
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object(
               'source', gc.source, 'ref', gc.ref, 'amount', gc.amount)
             order by gc.created_at)
        from public.gold_claims gc
       where gc.uid = me and gc.claim_day = today
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.gold_daily_get() from public;
revoke all on function public.gold_daily_get() from anon;
grant execute on function public.gold_daily_get() to authenticated;

commit;
