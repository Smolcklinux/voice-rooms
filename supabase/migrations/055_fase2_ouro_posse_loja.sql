-- Fallou Chat Voice — migração 055 (Fase 2, fatia C: ouro e posse de loja)
-- Rode DEPOIS da 054, no SQL Editor do Supabase. NÃO aplicar junto com
-- o rollback. Idempotente e transacional: pode rodar de novo sem dano
-- (o legado de moldura vestida só entra na PRIMEIRA aplicação, marca
-- em falou_migration_marks); se algo falhar no meio, nada entra.
--
-- O QUE FECHA:
-- 1. OURO NO SERVIDOR (gold_claim): check-in de 7 dias (sequência mora
--    aqui: 20/25/30/35/40/50/80), tarefas (friends 20, party 30,
--    ludo 25, tip-live 20), baú do tesouro da sala (50/sala), baú da
--    família (30) e meta diária da sala (100/sala) — valores do
--    catálogo DO SERVIDOR, uma vez por fonte/dia (gold_claims PK),
--    teto anti-farm de 300 ouros/dia somando todas as fontes, dia em
--    America/Sao_Paulo. Teto cheio no check-in/baús NÃO marca o
--    resgate (fica para amanhã, sem perder a sequência); tarefa com
--    teto cheio marca com 0, igual ao cliente de hoje. A meta diária
--    da sala (+100) passa a contar no teto de 300 — antes ela furava
--    o anti-farm visitando várias salas.
-- 2. TROCA cristal->ouro (exchange_crystal_gold): 100 = 70, teto de
--    500 cristais/dia, débito e crédito na mesma transação,
--    idempotente pela chave pendente do cliente.
-- 3. POSSE DE LOJA (owned_items + shop_buy): catálogo completo da
--    loja no servidor (molduras, entradas, ondas, bolhas, assento,
--    cartão em cristais; acessórios do pet em ouros), preço/duração/
--    moeda validados aqui (1/3/7/31 dias, multiplicadores 1/2/4/10,
--    price7 quando existe — mesma conta do accessories.ts). Débito e
--    posse na mesma transação; renovar SOMA dias na validade atual;
--    item permanente já possuído não debita de novo. Idempotente
--    pela chave pendente.
-- 4. RENOVAÇÃO COM OURO (shop_renew_gold): moldura/entrada vencida
--    renova pela metade do preço em ouros (mesma conta do
--    frameRenewalGoldFor), exigindo posse anterior provada
--    (owned_items, entrega do painel ou nível da moldura de nível).
-- 5. SACO DA SORTE no servidor (lucky_bag_send/claim/refund): débito
--    de ouro ao criar (total 1–1.000, até 10 partes somando o total),
--    parte atribuída aqui a quem pega (uma por pessoa, nunca o
--    remetente, teto de crédito de 1.000 ouros/dia), expiração de
--    90s + 30s de graça e reembolso transacional do que ninguém
--    pegou. Saco forjado sem débito não credita mais.
-- 6. MEGAFONE (megaphone_begin/confirm/cancel): 500 ouros e cooldown
--    de 10 min no servidor, em duas fases para preservar a regra
--    "só debita com entrega confirmada": begin reserva sem debitar,
--    confirm debita depois do envio, cancel libera sem débito.
-- 7. VESTIR MOLDURA DE LOJA exige posse válida (falou_frame_allowed):
--    owned_items dentro do prazo ou entrega do painel válida.
--    Oficial só UID 1, Constelação do próprio pet e painel com
--    entrega válida continuam como na 053. Moldura de nível exige o
--    nível pelo XP do perfil (ou posse/entrega). Quem já vestia
--    moldura de loja/nível/ciclo antes da 055 ganha legado de 7 dias
--    em owned_items na primeira aplicação, para não acordar sem
--    moldura — depois disso, renova ou compra como todo mundo.
-- 8. owned_items_get + gold_daily_get: o cliente sincroniza posse,
--    sequência do check-in, teto do dia e troca do dia daqui.
--
-- TRANSIÇÃO HONESTA DO OURO: saldo de ouro local sem prova NÃO migra.
-- O que vale é o ouro do servidor (seed de 1.000 da 054 + créditos e
-- débitos provados daqui). profiles.gold (escrito pelo cliente) NÃO
-- é usado como prova. Quem juntou ouro só no aparelho vê o saldo
-- voltar ao do servidor na primeira sincronização com a 055 — o
-- cliente avisa na carteira quando isso acontece.
--
-- LIMITES HONESTOS DESTA FATIA:
-- - Cumprir a tarefa/meta continua medido no aparelho (mensagens,
--    tempo de palco, calor da sala não têm prova no banco): o
--    servidor fixa valor, uma-vez-por-dia e teto, mas não prova que
--    a tarefa foi feita. Cliente modificado ganha no máximo os
--    300 ouros/dia do teto.
-- - Moldura de ciclo (corações) continua vestível sem prova: o ciclo
--    de 60 corações não mora no banco. Fecha quando o ciclo for
--    servidor.
-- - Posse de item de nível/ciclo/grátis fora da loja continua local
--    (só a moldura de nível confere XP ao vestir).
-- - Megafone: o débito/cooldown fecham no fluxo do megafone; mandar
--    DM comum para muita gente continua possível como mensagem.
-- - Recarga continua simulada e sem crédito no servidor (gateway/
--    CNPJ fora desta fatia, igual à 054).
--
-- COMO VERIFICAR (depois de aplicar):
--   select proname from pg_proc where proname in
--     ('gold_claim','exchange_crystal_gold','shop_buy',
--      'shop_renew_gold','owned_items_get','gold_daily_get',
--      'lucky_bag_send','lucky_bag_claim','lucky_bag_refund',
--      'megaphone_begin','megaphone_confirm','megaphone_cancel');
--   select count(*) from public.owned_items;
--   select count(*) from public.gold_claims;
--   -- como usuário comum autenticado, deve falhar (RLS sem política):
--   -- select * from public.owned_items;
--
-- ROLLBACK: 055_fase2_ouro_posse_loja_rollback.sql (não aplicar junto).
-- ATENÇÃO: rollback apaga posse/claims/sacos do servidor; saldo da
-- carteira (054) fica, mas posse comprada só existe aqui.

begin;

-- Banco tem função antiga gift_refund referenciando tabela que não
-- existe mais; sem isto a compilação dela derruba a migração.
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

-- ============ C. Vestir moldura: posse de loja no servidor ============
create or replace function public.falou_frame_allowed(
  p_uid bigint,
  p_frame text,
  p_pet_id text,
  p_xp bigint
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
    'frame-luxo-dourada','frame-pet-carismatico','frame-casamento',
    'frame-coroa-real-dourada','frame-coracoes-romance',
    'frame-pulso-neon','frame-nevoa-galactica','frame-fofo',
    'frame-neon-vivo','frame-natal'
  ];
  level_req integer;
  lvl integer := 1;
  xp bigint := greatest(coalesce(p_xp, 0), 0);
begin
  if p_frame is null or trim(p_frame) = '' then
    return true;
  end if;
  -- Moldura Oficial: só o UID 1, em qualquer tela (lote 6).
  if p_frame = 'frame-oficial' then
    return p_uid = 1;
  end if;
  -- Constelação do baú: a do próprio pet sempre; a de outro pet só
  -- com entrega de painel válida ou posse registrada.
  if p_frame like 'frame-constelacao-%' then
    if p_pet_id is not null
       and p_frame = 'frame-constelacao-' || p_pet_id then
      return true;
    end if;
    return public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  -- Moldura só de painel: entrega válida ou posse renovada com ouro.
  if p_frame = any (panel_frames) then
    return public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  -- Moldura de loja: posse válida no servidor ou entrega do painel.
  if p_frame = any (shop_frames) then
    return public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- Moldura de nível: nível pelo XP do perfil (100*N XP por nível,
  -- igual ao level.ts), posse registrada ou entrega do painel.
  level_req := case p_frame
    when 'frame-purple' then 2
    when 'frame-gold' then 5
    when 'frame-rainbow' then 10
  end;
  if level_req is not null then
    while xp >= 50::bigint * (lvl + 1) * lvl loop
      lvl := lvl + 1;
    end loop;
    return lvl >= level_req
        or public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- Moldura de ciclo (corações): ciclo ainda é local, sem prova no
  -- banco — continua vestível (limite documentado no topo).
  if p_frame = 'frame-hearts' then
    return true;
  end if;
  -- Id desconhecido (vetor antigo, inventado): não grava.
  return false;
end;
$$;
revoke all on function public.falou_frame_allowed(bigint, text, text, bigint) from public;
revoke all on function public.falou_frame_allowed(bigint, text, text, bigint) from anon;
revoke all on function public.falou_frame_allowed(bigint, text, text, bigint) from authenticated;

-- Assinatura da 053 continua existindo (XP lido do perfil).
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
  my_xp bigint;
begin
  select p.xp into my_xp from public.profiles p where p.uid = p_uid;
  return public.falou_frame_allowed(p_uid, p_frame, p_pet_id, my_xp);
end;
$$;
revoke all on function public.falou_frame_allowed(bigint, text, text) from public;
revoke all on function public.falou_frame_allowed(bigint, text, text) from anon;
revoke all on function public.falou_frame_allowed(bigint, text, text) from authenticated;

-- Trigger de mérito: igual à 053, com o XP novo na conferência da
-- moldura (subir de nível e vestir a moldura na mesma gravação vale).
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
  if not public.falou_frame_allowed(NEW.uid, NEW.equipped_frame, NEW.pet_id, NEW.xp) then
    NEW.equipped_frame := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_merit_columns on public.profiles;
create trigger falou_protect_merit_columns
  before insert or update on public.profiles
  for each row execute function public.falou_protect_merit_columns();

-- Legado (só na primeira aplicação): quem já vestia moldura de
-- loja/nível/ciclo ganha 7 dias de posse registrada — não acorda sem
-- moldura por causa da 055, e depois renova/compra normalmente.
do $$
declare
  inserted integer;
begin
  insert into public.falou_migration_marks (mark)
  values ('055-legacy-equipped-frame')
  on conflict (mark) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
    select p.uid, 'frame', p.equipped_frame, now() + interval '7 days', false
      from public.profiles p
     where p.equipped_frame in (
       'frame-luxo-dourada','frame-pet-carismatico','frame-casamento',
       'frame-coroa-real-dourada','frame-coracoes-romance',
       'frame-pulso-neon','frame-nevoa-galactica','frame-fofo',
       'frame-neon-vivo','frame-natal','frame-purple','frame-gold',
       'frame-rainbow','frame-hearts'
     )
    on conflict (uid, kind, item_id) do nothing;
  end if;
end;
$$;

-- Limpa resíduo: moldura vestida sem posse/entrega/nível some.
update public.profiles
   set equipped_frame = null
 where equipped_frame is not null
   and not public.falou_frame_allowed(uid, equipped_frame, pet_id, xp);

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

-- ============ G. Saco da sorte no servidor ============
create or replace function public.lucky_bag_send(
  p_bag_id text, p_total integer, p_parts integer,
  p_shares integer[], p_room_code text, p_key text
)
returns table (
  bag_id text, total integer, expires_at timestamptz,
  gold bigint, duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  bag public.lucky_bags%rowtype;
  shares_sum bigint;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para mandar o saco.'
      using errcode = '42501';
  end if;
  if p_bag_id is null or p_bag_id !~ '^[0-9a-fA-F-]{36}$' then
    raise exception 'Saco inválido.';
  end if;
  if p_total is null or p_total < 1 or p_total > 1000
     or p_parts is null or p_parts < 1 or p_parts > 10
     or p_parts > p_total
     or p_shares is null or cardinality(p_shares) <> p_parts
     or exists (select 1 from unnest(p_shares) as s where s < 1) then
    raise exception 'Saco inválido (total 1–1.000, até 10 partes).';
  end if;
  select sum(s) into shares_sum from unnest(p_shares) as s;
  if shares_sum <> p_total then
    raise exception 'As partes do saco precisam somar o total.';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  w := public.falou_wallet_ensure(me);
  select * into bag from public.lucky_bags b where b.bag_id = p_bag_id;
  if found then
    if bag.from_uid <> me or bag.total <> p_total then
      raise exception 'Saco reutilizado com outro valor.';
    end if;
    return query select bag.bag_id, bag.total, bag.expires_at, w.gold, true;
    return;
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'gold', -p_total::bigint, 'Saco da sorte da sala', p_key, 'lucky-bag');
  insert into public.lucky_bags
    (bag_id, from_uid, total, parts, shares, room_code, expires_at)
  values (p_bag_id, me, p_total, p_parts, p_shares,
          left(coalesce(p_room_code, ''), 16),
          now() + interval '90 seconds')
  returning * into bag;
  select * into w from public.wallets where uid = me;
  return query select bag.bag_id, bag.total, bag.expires_at, w.gold, false;
end;
$$;
revoke all on function public.lucky_bag_send(text, integer, integer, integer[], text, text) from public;
revoke all on function public.lucky_bag_send(text, integer, integer, integer[], text, text) from anon;
grant execute on function public.lucky_bag_send(text, integer, integer, integer[], text, text) to authenticated;

create or replace function public.lucky_bag_claim(p_bag_id text)
returns table (
  credited bigint, capped boolean, duplicate boolean, gold bigint
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  today date := public.falou_today_sp();
  bag public.lucky_bags%rowtype;
  prior public.lucky_bag_claims%rowtype;
  w public.wallets%rowtype;
  idx integer;
  share integer;
  credited_today bigint;
  amount bigint;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para pegar o saco.'
      using errcode = '42501';
  end if;
  select * into bag from public.lucky_bags b
   where b.bag_id = p_bag_id for update;
  if not found then
    raise exception 'Saco da sorte sem prova no servidor.' using errcode = '42501';
  end if;
  if bag.from_uid = me then
    raise exception 'Quem mandou o saco não pega parte dele.' using errcode = '42501';
  end if;
  select * into prior from public.lucky_bag_claims bc
   where bc.bag_id = p_bag_id and bc.uid = me;
  w := public.falou_wallet_ensure(me);
  if prior.uid is not null then
    return query select prior.credited,
                        prior.credited < prior.share_amount,
                        true, w.gold;
    return;
  end if;
  if now() > bag.expires_at + interval '30 seconds' then
    raise exception 'Este saco da sorte já expirou.';
  end if;
  select s.ord - 1, s.val into idx, share
    from unnest(bag.shares) with ordinality as s(val, ord)
   where not exists (
     select 1 from public.lucky_bag_claims bc
      where bc.bag_id = p_bag_id and bc.share_index = s.ord - 1
   )
   order by s.ord
   limit 1;
  if idx is null then
    raise exception 'Todas as partes deste saco já foram pegas.';
  end if;
  select coalesce(sum(bc.credited), 0) into credited_today
    from public.lucky_bag_claims bc
   where bc.uid = me and bc.claim_day = today;
  amount := least(share::bigint, greatest(0, 1000 - credited_today));
  insert into public.lucky_bag_claims
    (bag_id, uid, share_index, share_amount, credited, claim_day)
  values (p_bag_id, me, idx, share, amount, today);
  if amount > 0 then
    select * into r from public.falou_wallet_apply(
      me, 'gold', amount, 'Saco da sorte da sala',
      'bag-claim:' || p_bag_id || ':' || me::text, 'lucky-bag');
    if r.amount <> amount then
      amount := greatest(0, r.amount);
      update public.lucky_bag_claims set credited = amount
       where bag_id = p_bag_id and uid = me;
    end if;
  end if;
  select * into w from public.wallets where uid = me;
  return query select amount, amount < share, false, w.gold;
end;
$$;
revoke all on function public.lucky_bag_claim(text) from public;
revoke all on function public.lucky_bag_claim(text) from anon;
grant execute on function public.lucky_bag_claim(text) to authenticated;

create or replace function public.lucky_bag_refund(p_bag_id text)
returns table (refunded bigint, duplicate boolean, gold bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  bag public.lucky_bags%rowtype;
  w public.wallets%rowtype;
  claimed_shares bigint;
  amount bigint;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  select * into bag from public.lucky_bags b
   where b.bag_id = p_bag_id for update;
  if not found then
    raise exception 'Saco da sorte sem prova no servidor.' using errcode = '42501';
  end if;
  if bag.from_uid <> me then
    raise exception 'Só quem mandou o saco recebe o reembolso.' using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);
  if bag.refunded then
    return query select coalesce(bag.refund_amount, 0), true, w.gold;
    return;
  end if;
  if now() <= bag.expires_at + interval '30 seconds' then
    raise exception 'O saco ainda está valendo na sala.';
  end if;
  select coalesce(sum(bc.share_amount), 0) into claimed_shares
    from public.lucky_bag_claims bc where bc.bag_id = p_bag_id;
  amount := bag.total - claimed_shares;
  update public.lucky_bags
     set refunded = true, refund_amount = amount
   where bag_id = p_bag_id;
  if amount > 0 then
    select * into r from public.falou_wallet_apply(
      me, 'gold', amount, 'Reembolso do saco da sorte',
      'bag-refund:' || p_bag_id, 'lucky-bag');
    amount := greatest(0, r.amount);
    update public.lucky_bags set refund_amount = amount
     where bag_id = p_bag_id;
  end if;
  select * into w from public.wallets where uid = me;
  return query select amount, false, w.gold;
end;
$$;
revoke all on function public.lucky_bag_refund(text) from public;
revoke all on function public.lucky_bag_refund(text) from anon;
grant execute on function public.lucky_bag_refund(text) to authenticated;

-- ============ H. Megafone em duas fases ============
create or replace function public.megaphone_begin(p_key text)
returns table (status text, cooldown_seconds integer, gold bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  send public.megaphone_sends%rowtype;
  mega_last timestamptz;
  cooldown integer;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para usar o megafone.'
      using errcode = '42501';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  w := public.falou_wallet_ensure(me);
  select * into send from public.megaphone_sends ms
   where ms.idempotency_key = p_key;
  if found then
    if send.uid <> me then
      raise exception 'Chave de idempotência reutilizada.';
    end if;
    if send.status = 'confirmed' then
      return query select 'confirmed'::text, 0, w.gold;
      return;
    end if;
    if send.status = 'pending'
       and send.created_at > now() - interval '2 minutes' then
      return query select 'pending'::text, 0, w.gold;
      return;
    end if;
    update public.megaphone_sends
       set status = 'pending', created_at = now(), confirmed_at = null
     where idempotency_key = p_key;
  else
    insert into public.megaphone_sends (idempotency_key, uid, status)
    values (p_key, me, 'pending');
  end if;
  select max(ms.confirmed_at) into mega_last
    from public.megaphone_sends ms
   where ms.uid = me and ms.status = 'confirmed';
  cooldown := case when mega_last is null then 0
    else greatest(0, ceil(extract(epoch from
      (mega_last + interval '10 minutes' - now())))::integer) end;
  if cooldown > 0 then
    update public.megaphone_sends set status = 'cancelled'
     where idempotency_key = p_key;
    return query select 'cooldown'::text, cooldown, w.gold;
    return;
  end if;
  if w.gold < 500 then
    update public.megaphone_sends set status = 'cancelled'
     where idempotency_key = p_key;
    raise exception 'Saldo insuficiente.' using errcode = 'P0001';
  end if;
  return query select 'pending'::text, 0, w.gold;
end;
$$;
revoke all on function public.megaphone_begin(text) from public;
revoke all on function public.megaphone_begin(text) from anon;
grant execute on function public.megaphone_begin(text) to authenticated;

create or replace function public.megaphone_confirm(p_key text)
returns table (status text, debited bigint, gold bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  send public.megaphone_sends%rowtype;
  mega_last timestamptz;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);
  select * into send from public.megaphone_sends ms
   where ms.idempotency_key = p_key for update;
  if not found or send.uid <> me then
    raise exception 'Megafone sem reserva no servidor.' using errcode = '42501';
  end if;
  if send.status = 'confirmed' then
    return query select 'confirmed'::text, 500::bigint, w.gold, true;
    return;
  end if;
  if send.status <> 'pending'
     or send.created_at <= now() - interval '5 minutes' then
    raise exception 'Reserva do megafone expirou — tente de novo.';
  end if;
  select max(ms.confirmed_at) into mega_last
    from public.megaphone_sends ms
   where ms.uid = me and ms.status = 'confirmed'
     and ms.idempotency_key <> p_key;
  if mega_last is not null
     and mega_last + interval '10 minutes' > now() then
    raise exception 'Megafone em espera anti-spam (10 minutos).';
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'gold', -500, 'Megafone', p_key || ':megaphone', 'megaphone');
  update public.megaphone_sends
     set status = 'confirmed', confirmed_at = now()
   where idempotency_key = p_key;
  select * into w from public.wallets where uid = me;
  return query select 'confirmed'::text, 500::bigint, w.gold, false;
end;
$$;
revoke all on function public.megaphone_confirm(text) from public;
revoke all on function public.megaphone_confirm(text) from anon;
grant execute on function public.megaphone_confirm(text) to authenticated;

create or replace function public.megaphone_cancel(p_key text)
returns table (status text, gold bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);
  update public.megaphone_sends set status = 'cancelled'
   where idempotency_key = p_key and uid = me and status = 'pending';
  return query select 'cancelled'::text, w.gold;
end;
$$;
revoke all on function public.megaphone_cancel(text) from public;
revoke all on function public.megaphone_cancel(text) from anon;
grant execute on function public.megaphone_cancel(text) to authenticated;

commit;
