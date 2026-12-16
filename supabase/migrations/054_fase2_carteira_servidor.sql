-- Fallou Chat Voice — migração 054 (Fase 2, fatia B: carteira no servidor)
-- Rode DEPOIS da 053, no SQL Editor do Supabase. NÃO aplicar junto com
-- o rollback. Idempotente e transacional: pode rodar de novo sem dano;
-- se algo falhar no meio, nada entra.
--
-- O QUE FECHA:
-- 1. wallets + wallet_ledger: saldo de cristais/ouros no servidor, com
--    extrato e chave de idempotência única. RLS ligada SEM políticas:
--    cliente direto não lê nem grava; só as RPCs abaixo acessam.
-- 2. wallet_get: cria a carteira na primeira vez com seed honesto —
--    1.000 ouros iniciais (mesma regra do app) e 0 cristais. Saldo
--    local antigo NÃO migra (recarga simulada/tarefa não têm prova);
--    o que tem prova entra por wallet_credit_server.
-- 3. wallet_spend: débito transacional com trava na linha, saldo
--    nunca negativo, idempotente pela chave (repetir a mesma chave
--    devolve a prova sem debitar de novo).
-- 4. wallet_credit_server: SÓ fontes provadas no banco —
--    baú de boas-vindas 1.000 uma vez (welcome_claims da 053),
--    convite 1.000 uma vez (invites), baús do Convide com cristal
--    uma vez cada (invite_chests), entrega do painel consumida uma
--    vez (admin_grants) e retorno Lucky pendente dentro do teto.
--    Nenhum valor vem do cliente: fonte sem prova credita 0.
-- 5. gift_send_server: valida presente/preço/trava de Aristocracia
--    pelo catálogo DO SERVIDOR, debita o remetente, registra
--    gifts_log + extrato e devolve a prova, tudo numa transação.
--    Destinatário não ganha cristal (regra atual: presente é gasto,
--    não transferência). Lucky: retorno fixo calculado aqui, a
--    partir do gasto registrado, teto de 3.000/dia com pendente.
-- 6. gifts_log: INSERT direto do cliente fecha (só gift_send_server
--    registra). Cliente antigo que tenta logGift recebe erro e não
--    debita — precisa atualizar o app.
--
-- LIMITES HONESTOS DESTA FATIA:
-- - Ouro de tarefa/check-in/loja do pet continua local no cliente
--   (sem prova no servidor); a coluna gold existe e o seed é real,
--   mas o cliente só adota o ouro do servidor na primeira sync.
-- - Recarga continua SIMULADA e não credita no servidor: pagamento
--   real exige gateway/CNPJ (fora desta fatia). No modo servidor o
--   cliente bloqueia a recarga simulada em vez de fingir crédito.
-- - Posse de moldura de loja continua local (débito já é servidor).
--
-- COMO VERIFICAR (depois de aplicar):
--   select proname from pg_proc where proname like 'wallet_%'
--      or proname = 'gift_send_server';
--   select count(*) from public.wallets;
--   select count(*) from public.wallet_ledger;
--   -- como usuário comum autenticado, deve falhar (RLS sem política):
--   -- select * from public.wallets;
--
-- ROLLBACK: 054_fase2_carteira_servidor_rollback.sql (não aplicar junto).
-- ATENÇÃO: rollback apaga wallets/ledger — saldo e extrato do servidor
-- somem e reaplicar a 054 recomeça do seed.

begin;

-- Banco tem função antiga gift_refund referenciando tabela que não
-- existe mais; sem isto a compilação dela derruba a migração.
set local check_function_bodies = off;

-- ============ A. Tabelas ============
create table if not exists public.wallets (
  uid bigint primary key,
  crystals bigint not null default 0 check (crystals >= 0 and crystals <= 10000000),
  gold bigint not null default 0 check (gold >= 0 and gold <= 10000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.wallets enable row level security;
-- Sem políticas: só RPC security definer acessa.

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  uid bigint not null,
  currency text not null check (currency in ('crystal', 'gold')),
  delta bigint not null check (delta <> 0),
  reason text not null,
  ref text,
  balance_after bigint not null check (balance_after >= 0),
  created_at timestamptz not null default now()
);
create index if not exists wallet_ledger_uid_idx
  on public.wallet_ledger (uid, created_at desc);
alter table public.wallet_ledger enable row level security;
-- Sem políticas: só RPC security definer acessa.

-- Progresso/pendente do Lucky no servidor (retorno fixo, sem sorte).
create table if not exists public.lucky_progress (
  uid bigint not null,
  gift_id text not null,
  progress integer not null default 0 check (progress >= 0 and progress < 200),
  primary key (uid, gift_id)
);
alter table public.lucky_progress enable row level security;

create table if not exists public.lucky_state (
  uid bigint primary key,
  pending bigint not null default 0 check (pending >= 0),
  returned_day date,
  returned_today bigint not null default 0 check (returned_today >= 0)
);
alter table public.lucky_state enable row level security;

-- ============ B. Identidade e criação da carteira ============
-- UID da sessão verificada; dono verificado sem perfil vinculado = 1
-- (mesma regra do claim_welcome_chest da 053).
create or replace function public.falou_wallet_uid()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  return me;
end;
$$;
revoke all on function public.falou_wallet_uid() from public;
revoke all on function public.falou_wallet_uid() from anon;
revoke all on function public.falou_wallet_uid() from authenticated;

-- Cria a carteira se não existir (seed honesto: 1.000 ouros iniciais,
-- 0 cristais) e devolve a linha TRAVADA para a transação chamadora.
create or replace function public.falou_wallet_ensure(p_uid bigint)
returns public.wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.wallets%rowtype;
  inserted integer;
begin
  insert into public.wallets (uid, crystals, gold)
  values (p_uid, 0, 1000)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    insert into public.wallet_ledger
      (idempotency_key, uid, currency, delta, reason, ref, balance_after)
    values ('seed-gold:' || p_uid::text, p_uid, 'gold', 1000,
            'Ouros iniciais', 'seed', 1000)
    on conflict (idempotency_key) do nothing;
  end if;
  select * into w from public.wallets where uid = p_uid for update;
  return w;
end;
$$;
revoke all on function public.falou_wallet_ensure(bigint) from public;
revoke all on function public.falou_wallet_ensure(bigint) from anon;
revoke all on function public.falou_wallet_ensure(bigint) from authenticated;

-- Aplica um delta (positivo credita com teto de saldo, negativo debita
-- sem deixar negativo) com idempotência pela chave. A carteira precisa
-- já estar travada por falou_wallet_ensure na mesma transação.
-- Devolve: applied (false = chave repetida), amount (delta real,
-- já cortado pelo teto de saldo) e balance (saldo depois).
create or replace function public.falou_wallet_apply(
  p_uid bigint,
  p_currency text,
  p_delta bigint,
  p_reason text,
  p_key text,
  p_ref text
)
returns table (applied boolean, amount bigint, balance bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  w public.wallets%rowtype;
  existing public.wallet_ledger%rowtype;
  current_balance bigint;
  real_delta bigint;
begin
  if p_currency not in ('crystal', 'gold') or p_delta = 0 then
    raise exception 'Movimentação inválida.';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 160 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  select * into existing from public.wallet_ledger
   where idempotency_key = p_key;
  if found then
    if existing.uid <> p_uid or existing.currency <> p_currency
       or sign(existing.delta) <> sign(p_delta) then
      raise exception 'Chave de idempotência reutilizada com outra movimentação.';
    end if;
    return query select false, existing.delta, existing.balance_after;
    return;
  end if;
  select * into w from public.wallets where uid = p_uid for update;
  if not found then
    raise exception 'Carteira não encontrada.';
  end if;
  current_balance := case when p_currency = 'crystal' then w.crystals else w.gold end;
  if p_delta < 0 and current_balance < -p_delta then
    raise exception 'Saldo insuficiente.' using errcode = 'P0001';
  end if;
  -- Crédito corta no teto da carteira (10.000.000), igual ao cliente:
  -- o extrato registra só o que entrou de verdade.
  real_delta := case when p_delta > 0
                     then least(p_delta, 10000000 - current_balance)
                     else p_delta end;
  if real_delta = 0 then
    return query select true, 0::bigint, current_balance;
    return;
  end if;
  if p_currency = 'crystal' then
    update public.wallets
       set crystals = crystals + real_delta, updated_at = now()
     where uid = p_uid
     returning * into w;
    current_balance := w.crystals;
  else
    update public.wallets
       set gold = gold + real_delta, updated_at = now()
     where uid = p_uid
     returning * into w;
    current_balance := w.gold;
  end if;
  insert into public.wallet_ledger
    (idempotency_key, uid, currency, delta, reason, ref, balance_after)
  values (p_key, p_uid, p_currency, real_delta,
          left(coalesce(p_reason, 'Movimentação'), 120), p_ref, current_balance);
  return query select true, real_delta, current_balance;
end;
$$;
revoke all on function public.falou_wallet_apply(bigint, text, bigint, text, text, text) from public;
revoke all on function public.falou_wallet_apply(bigint, text, bigint, text, text, text) from anon;
revoke all on function public.falou_wallet_apply(bigint, text, bigint, text, text, text) from authenticated;

-- ============ C. RPCs públicas da carteira ============
create or replace function public.wallet_get()
returns table (crystals bigint, gold bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para ver a carteira.'
      using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);
  return query select w.crystals, w.gold;
end;
$$;
revoke all on function public.wallet_get() from public;
revoke all on function public.wallet_get() from anon;
grant execute on function public.wallet_get() to authenticated;

-- Extrato do servidor (mais recente primeiro). Só o dono da carteira.
create or replace function public.wallet_statement(p_limit integer default 50)
returns table (
  id uuid, currency text, delta bigint, reason text,
  balance_after bigint, created_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para ver o extrato.'
      using errcode = '42501';
  end if;
  return query
    select l.id, l.currency, l.delta, l.reason, l.balance_after, l.created_at
      from public.wallet_ledger l
     where l.uid = me
     order by l.created_at desc
     limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke all on function public.wallet_statement(integer) from public;
revoke all on function public.wallet_statement(integer) from anon;
grant execute on function public.wallet_statement(integer) to authenticated;

-- Débito genérico (loja, troca): só debita a própria carteira.
create or replace function public.wallet_spend(
  p_currency text,
  p_amount integer,
  p_reason text,
  p_key text
)
returns table (spent bigint, balance bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para gastar.'
      using errcode = '42501';
  end if;
  if p_currency not in ('crystal', 'gold')
     or p_amount is null or p_amount < 1 or p_amount > 10000000 then
    raise exception 'Valor de gasto inválido.';
  end if;
  perform public.falou_wallet_ensure(me);
  select * into r from public.falou_wallet_apply(
    me, p_currency, -p_amount::bigint,
    coalesce(nullif(trim(p_reason), ''), 'Gasto'), p_key, 'spend');
  return query select -r.amount, r.balance, not r.applied;
end;
$$;
revoke all on function public.wallet_spend(text, integer, text, text) from public;
revoke all on function public.wallet_spend(text, integer, text, text) from anon;
grant execute on function public.wallet_spend(text, integer, text, text) to authenticated;

-- ============ D. Lucky no servidor (retorno fixo) ============
-- Mesma conta do cliente (economy.ts): 20% a cada bloco de 10,
-- bônus que levam o acumulado a 24% em 50, 27% em 100, 30% em 200.
create or replace function public.falou_lucky_entitlement(p_price integer, p_units integer)
returns bigint
language sql
immutable
as $$
  select (least(greatest(p_units, 0), 200) / 10) * p_price::bigint * 2
       + case when p_units >= 50 then p_price::bigint * 2 else 0 end
       + case when p_units >= 100 then p_price::bigint * 5 else 0 end
       + case when p_units >= 200 then p_price::bigint * 13 else 0 end;
$$;
revoke all on function public.falou_lucky_entitlement(integer, integer) from public;
revoke all on function public.falou_lucky_entitlement(integer, integer) from anon;
revoke all on function public.falou_lucky_entitlement(integer, integer) from authenticated;

-- Paga o pendente Lucky dentro do teto de hoje (3.000/dia, fuso de
-- São Paulo). A carteira precisa estar travada. Devolve quanto pagou.
create or replace function public.falou_lucky_pay_pending(p_uid bigint, p_key text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.lucky_state%rowtype;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  room bigint;
  paid bigint;
  r record;
begin
  insert into public.lucky_state (uid) values (p_uid)
  on conflict (uid) do nothing;
  select * into st from public.lucky_state where uid = p_uid for update;
  if st.returned_day is distinct from today then
    st.returned_day := today;
    st.returned_today := 0;
  end if;
  room := greatest(0, 3000 - st.returned_today);
  paid := least(st.pending, room);
  if paid > 0 then
    select * into r from public.falou_wallet_apply(
      p_uid, 'crystal', paid, 'Retorno fixo Lucky pendente', p_key, 'lucky');
    -- Se o teto de saldo cortou, só sai do pendente o que entrou.
    -- Chave repetida não paga nem desconta do pendente de novo.
    paid := case when r.applied then greatest(0, r.amount) else 0 end;
    st.pending := st.pending - paid;
    st.returned_today := st.returned_today + paid;
  end if;
  update public.lucky_state
     set pending = st.pending,
         returned_day = st.returned_day,
         returned_today = st.returned_today
   where uid = p_uid;
  return paid;
end;
$$;
revoke all on function public.falou_lucky_pay_pending(bigint, text) from public;
revoke all on function public.falou_lucky_pay_pending(bigint, text) from anon;
revoke all on function public.falou_lucky_pay_pending(bigint, text) from authenticated;

-- Registra unidades pagas de um Lucky: paga pendente antigo, calcula o
-- retorno novo pelo gasto registrado e paga dentro do teto do dia.
-- Devolve pago total, pendente restante e maior marco cruzado.
create or replace function public.falou_lucky_register(
  p_uid bigint, p_gift_id text, p_price integer, p_units integer, p_key text
)
returns table (paid bigint, pending bigint, milestone integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.lucky_state%rowtype;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  progress integer;
  left_units integer := p_units;
  step integer;
  due bigint := 0;
  paid_now bigint := 0;
  room bigint;
  max_milestone integer := 0;
  m integer;
  r record;
begin
  paid_now := public.falou_lucky_pay_pending(p_uid, p_key || ':pending');
  insert into public.lucky_progress (uid, gift_id, progress)
  values (p_uid, p_gift_id, 0)
  on conflict (uid, gift_id) do nothing;
  select lp.progress into progress from public.lucky_progress lp
   where lp.uid = p_uid and lp.gift_id = p_gift_id for update;
  while left_units > 0 loop
    step := least(left_units, 200 - progress);
    due := due + public.falou_lucky_entitlement(p_price, progress + step)
               - public.falou_lucky_entitlement(p_price, progress);
    m := (progress / 10) * 10 + 10;
    while m <= progress + step loop
      max_milestone := greatest(max_milestone, m);
      m := m + 10;
    end loop;
    progress := (progress + step) % 200;
    left_units := left_units - step;
  end loop;
  update public.lucky_progress set progress = progress
   where uid = p_uid and gift_id = p_gift_id;
  select * into st from public.lucky_state where uid = p_uid for update;
  if st.returned_day is distinct from today then
    st.returned_day := today;
    st.returned_today := 0;
  end if;
  room := greatest(0, 3000 - st.returned_today);
  if due > 0 and room > 0 then
    select * into r from public.falou_wallet_apply(
      p_uid, 'crystal', least(due, room),
      'Retorno fixo Lucky', p_key || ':lucky', 'lucky');
    paid_now := paid_now + greatest(0, r.amount);
    st.returned_today := st.returned_today + greatest(0, r.amount);
    due := due - greatest(0, r.amount);
  end if;
  st.pending := st.pending + due;
  update public.lucky_state
     set pending = st.pending,
         returned_day = st.returned_day,
         returned_today = st.returned_today
   where uid = p_uid;
  return query select paid_now, st.pending, max_milestone;
end;
$$;
revoke all on function public.falou_lucky_register(bigint, text, integer, integer, text) from public;
revoke all on function public.falou_lucky_register(bigint, text, integer, integer, text) from anon;
revoke all on function public.falou_lucky_register(bigint, text, integer, integer, text) from authenticated;

-- ============ E. Crédito só de fonte provada ============
-- p_source: 'welcome' | 'invite' | 'invite_chest' | 'panel_grant' | 'lucky'
-- p_ref: baú do convide ('1'..'7') ou id da entrega do painel.
-- Fonte sem prova credita 0 (sem erro): o cliente pode tentar na sync.
create or replace function public.wallet_credit_server(p_source text, p_ref text default null)
returns table (credited bigint, crystals bigint, gold bigint, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  w public.wallets%rowtype;
  r record;
  amount bigint := 0;
  key text;
  reason text;
  grant_row public.admin_grants%rowtype;
  chest_n integer;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta.'
      using errcode = '42501';
  end if;
  w := public.falou_wallet_ensure(me);

  if p_source = 'welcome' then
    if not exists (select 1 from public.welcome_claims where uid = me) then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    amount := 1000;
    key := 'welcome:' || me::text;
    reason := 'Baú de boas-vindas';
  elsif p_source = 'invite' then
    if not exists (select 1 from public.invites where invitee_uid = me) then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    amount := 1000;
    key := 'invite:' || me::text;
    reason := 'Convide e Ganhe: convite aceito';
  elsif p_source = 'invite_chest' then
    chest_n := case when p_ref ~ '^[1-7]$' then p_ref::integer else null end;
    amount := case chest_n
      when 1 then 200 when 3 then 500 when 6 then 2000 when 7 then 3000
      else 0 end;
    if amount = 0 or not exists (
      select 1 from public.invite_chests where uid = me and chest = chest_n
    ) then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    key := 'invite-chest:' || me::text || ':' || chest_n::text;
    reason := 'Convide e Ganhe: baú ' || chest_n::text;
  elsif p_source = 'panel_grant' then
    if p_ref is null or p_ref !~ '^[0-9a-fA-F-]{36}$' then
      raise exception 'Entrega inválida.';
    end if;
    select * into grant_row from public.admin_grants
     where id = p_ref::uuid for update;
    if not found or grant_row.to_uid <> me or grant_row.kind <> 'crystals'
       or grant_row.amount is null or grant_row.amount < 1
       or grant_row.amount > 10000000 then
      raise exception 'Entrega inválida para esta conta.';
    end if;
    -- Consome uma vez: claimed_at marca o resgate; a chave do extrato
    -- impede crédito duplo mesmo se já tinha resgatado no aparelho
    -- antes desta migração (aí credita uma vez e restaura o saldo).
    update public.admin_grants set claimed_at = coalesce(claimed_at, now())
     where id = grant_row.id;
    amount := grant_row.amount;
    key := 'panel:' || grant_row.id::text;
    reason := 'Cristais do Fallou Oficial';
  elsif p_source = 'lucky' then
    -- A idempotência aqui é o próprio estado (pendente/teto no banco):
    -- repetir a chamada nunca paga além do pendente nem do teto do dia.
    amount := public.falou_lucky_pay_pending(
      me, 'lucky-pending:' || me::text || ':' ||
          floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text);
    select * into w from public.wallets where uid = me;
    return query select amount, w.crystals, w.gold, amount = 0;
    return;
  else
    raise exception 'Fonte de crédito inválida.';
  end if;

  select * into r from public.falou_wallet_apply(
    me, 'crystal', amount, reason, key, p_source);
  select * into w from public.wallets where uid = me;
  return query select case when r.applied then r.amount else 0::bigint end,
                      w.crystals, w.gold, not r.applied;
end;
$$;
revoke all on function public.wallet_credit_server(text, text) from public;
revoke all on function public.wallet_credit_server(text, text) from anon;
grant execute on function public.wallet_credit_server(text, text) to authenticated;

-- ============ F. Presente com débito no servidor ============
create or replace function public.gift_send_server(
  p_room_id uuid,
  p_gift_id text,
  p_qty integer,
  p_to_uids bigint[],
  p_key text
)
returns table (
  total bigint, crystals bigint,
  lucky_paid bigint, lucky_pending bigint, lucky_milestone integer,
  duplicate boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  -- Catálogo do servidor: id -> [preço, trava Aristocracia, lucky, nome]
  catalog jsonb := '{
    "rose": [10,0,false,"Rosa"], "heart": [25,0,false,"Coração"],
    "heart-balloon": [35,0,false,"Balão de Coração"],
    "kiss": [40,0,false,"Buquê Apaixonado"],
    "beer": [60,0,false,"Pet DJ da Festa"],
    "cake": [99,0,false,"Estrela do Pet"],
    "pet-cake": [149,0,false,"Bolo do Pet"],
    "crown": [199,0,false,"Diamante"],
    "shooting-star": [249,0,false,"Estrela Cadente"],
    "car": [299,0,false,"Foguete"],
    "crystal-flower": [399,0,false,"Flor de Cristal"],
    "rocket": [499,3,false,"Super Foguete"],
    "popcorn": [499,0,false,"Pipoca de Ouro"],
    "gold-trophy": [599,0,false,"Troféu de Ouro"],
    "diamond": [999,3,false,"Alianças do Pet"],
    "gold-plane": [1499,3,false,"Aviãozinho de Ouro"],
    "castle": [1999,3,false,"Castelo Fallou"],
    "royal-crown": [1999,3,false,"Coroa Real"],
    "lucky-clover": [10,0,true,"Trevo de Cristal"],
    "lucky-star": [50,0,true,"Estrela da Sorte"],
    "lucky-chest": [250,0,true,"Baú Soberano"],
    "pet-yacht": [799,3,false,"Iate do Pet"],
    "neon-limo": [1199,3,false,"Limousine Neon"],
    "gold-helicopter": [1599,3,false,"Helicóptero de Ouro"],
    "pet-island": [2499,3,false,"Ilha do Pet"],
    "sovereign-throne": [2999,5,false,"Trono do Soberano"],
    "fallou-planet": [4999,5,false,"Planeta Fallou"]
  }'::jsonb;
  entry jsonb;
  price integer;
  lock_level integer;
  is_lucky boolean;
  gift_name text;
  recipients bigint[];
  total_amount bigint;
  w public.wallets%rowtype;
  existing public.wallet_ledger%rowtype;
  r record;
  lk record;
  spent_basis bigint;
  wealth_level integer;
  to_uid bigint;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para enviar presente.'
      using errcode = '42501';
  end if;
  entry := catalog -> p_gift_id;
  if entry is null then
    raise exception 'Presente fora do catálogo.' using errcode = '42501';
  end if;
  price := (entry ->> 0)::integer;
  lock_level := (entry ->> 1)::integer;
  is_lucky := (entry ->> 2)::boolean;
  gift_name := entry ->> 3;
  if p_qty is null or p_qty < 1 or p_qty > 100 then
    raise exception 'Quantidade inválida.';
  end if;
  select array_agg(distinct u) into recipients from unnest(coalesce(p_to_uids, '{}')) as u;
  if recipients is null or cardinality(recipients) < 1 or cardinality(recipients) > 15 then
    raise exception 'Destinatários inválidos.';
  end if;
  if exists (select 1 from unnest(recipients) as u
              where not public.falou_valid_uid(u) or u = me) then
    raise exception 'Destinatário inválido.' using errcode = '42501';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;

  total_amount := price::bigint * p_qty * cardinality(recipients);
  w := public.falou_wallet_ensure(me);

  -- Repetição da mesma chave: devolve a prova sem debitar de novo.
  select * into existing from public.wallet_ledger
   where idempotency_key = p_key;
  if found then
    if existing.uid <> me or existing.currency <> 'crystal'
       or existing.ref is distinct from p_gift_id
       or -existing.delta <> total_amount then
      raise exception 'Chave de idempotência reutilizada com outro presente.';
    end if;
    select coalesce(sum(delta), 0) into lk from public.wallet_ledger
     where idempotency_key in (p_key || ':lucky', p_key || ':pending');
    return query select -existing.delta, w.crystals,
                        coalesce(lk.sum, 0),
                        coalesce((select pending from public.lucky_state where uid = me), 0),
                        0, true;
    return;
  end if;

  -- Trava de Aristocracia pelo gasto registrado: maior entre o extrato
  -- de presentes e o histórico gifts_log (legado anterior à carteira).
  if lock_level > 0 then
    select greatest(
      coalesce((select -sum(delta) from public.wallet_ledger
                 where uid = me and currency = 'crystal' and delta < 0
                   and ref in (select jsonb_object_keys(catalog))), 0),
      coalesce((select sum(amount) from public.gifts_log where from_uid = me), 0)
    ) into spent_basis;
    wealth_level := 1;
    while spent_basis >= 50 * (wealth_level + 1) * wealth_level loop
      wealth_level := wealth_level + 1;
    end loop;
    if wealth_level < lock_level then
      raise exception 'Presente exclusivo: libera na Aristocracia nível %.', lock_level
        using errcode = '42501';
    end if;
  end if;

  select * into r from public.falou_wallet_apply(
    me, 'crystal', -total_amount, 'Presente: ' || gift_name, p_key, p_gift_id);

  if p_room_id is not null then
    foreach to_uid in array recipients loop
      insert into public.gifts_log (room_id, from_uid, to_uid, gift_id, amount)
      values (p_room_id, me, to_uid, p_gift_id, price * p_qty);
    end loop;
  end if;

  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), p_key);
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        lk.paid, lk.pending, lk.milestone, false;
  else
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        0::bigint, 0::bigint, 0, false;
  end if;
end;
$$;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from public;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text) to authenticated;

-- ============ G. gifts_log só pelo servidor ============
-- INSERT direto do cliente fecha: presente sem débito não registra
-- mais (placar/PK/riqueza nascem do débito). Leitura continua.
drop policy if exists "gifts_log insert" on public.gifts_log;
drop policy if exists "public all gifts_log" on public.gifts_log;

commit;
