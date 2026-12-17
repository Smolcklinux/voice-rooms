-- Rollback da 065 (economia com prova).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este passo: DEPOIS do rollback da 066 e ANTES do da 064.
-- Sem o rollback da 066 antes, o trigger de rate limit fica
-- referenciando direct_messages.kind apagada e quebra todo
-- insert de DM.
-- AVISO HONESTO: volta gold_claim sem prova, saco fora da sala,
-- convite sem atividade, presente sem presença, XP direto e posse
-- visual forjável (V11/V19/V20/V23/V29). Tabelas/colunas de prova
-- (xp_events, qualified_at, seed_gold_locked, kind/megaphone_key,
-- gifts_log.idempotency_key) são apagadas; posse migrada para
-- owned_items FICA (não tira item de ninguém). Cliente que usa
-- event_id/xp_claim/megaphone_send quebra: voltar o cliente antes.
begin;

set local check_function_bodies = off;

drop function if exists public.gift_event_verify(uuid);
drop function if exists public.room_pk_score(text, timestamptz);
drop function if exists public.megaphone_send(text, text);
drop function if exists public.xp_claim(text);
drop function if exists public.invite_qualify();
drop function if exists public.admin_grant_claim(uuid);
drop table if exists public.xp_events;
alter table public.invites drop column if exists qualified_at;
alter table public.wallets drop column if exists seed_gold_locked;
alter table public.wallets drop column if exists seed_lock_applied;
-- Política/trigger que referenciam kind/megaphone_key saem ANTES
-- das colunas (dependência quebraria o drop). A política de insert
-- volta à forma da 062 (sem kind); forjar kind volta a ser
-- possível junto do resto da regressão documentada acima.
drop trigger if exists falou_protect_dm_kind on public.direct_messages;
drop function if exists public.falou_protect_dm_kind();
drop index if exists public.direct_messages_megaphone_uidx;
drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert
  with check (
    public.falou_my_uid() = from_uid
    and public.falou_is_complete(from_uid)
    and public.falou_is_complete(to_uid)
    and not exists (
      select 1 from public.blocked_users b
       where b.blocker_uid = to_uid and b.blocked_uid = from_uid
    )
  );
alter table public.direct_messages drop column if exists kind;
alter table public.direct_messages drop column if exists megaphone_key;
alter table public.gifts_log drop column if exists idempotency_key;
alter table public.checkin_state drop column if exists capped_attempt_day;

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

create or replace function public.invite_my_progress()
returns table (code text, invited integer, opened_chests integer[], star_until timestamptz)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  my_code text;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para ver seu convite.'
      using errcode = '42501';
  end if;
  select c.code into my_code from public.invite_codes c where c.uid = me;
  if my_code is null then
    loop
      my_code := 'F' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
      begin
        insert into public.invite_codes (uid, code) values (me, my_code);
        exit;
      exception when unique_violation then
        select c.code into my_code from public.invite_codes c where c.uid = me;
        if my_code is not null then exit; end if;
      end;
    end loop;
  end if;
  return query
    select my_code,
           (select count(*)::integer from public.invites i where i.inviter_uid = me),
           coalesce((select array_agg(ch.chest order by ch.chest)
                       from public.invite_chests ch where ch.uid = me), '{}'::integer[]),
           (select p.fallou_star_until from public.profiles p where p.uid = me);
end;
$$;
revoke all on function public.invite_my_progress() from public;
grant execute on function public.invite_my_progress() to authenticated;

create or replace function public.invite_redeem(p_code text)
returns table (crystals integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  inviter bigint;
  my_created timestamptz;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: crie sua conta para usar o convite.'
      using errcode = '42501';
  end if;
  select c.uid into inviter
    from public.invite_codes c
   where c.code = upper(trim(coalesce(p_code, '')));
  if inviter is null then
    raise exception 'Código de convite inválido.';
  end if;
  if inviter = me then
    raise exception 'Convite para si mesmo não conta.';
  end if;
  if exists (select 1 from public.invites i where i.invitee_uid = me) then
    raise exception 'Esta conta já usou um convite.';
  end if;
  select p.created_at into my_created from public.profiles p where p.uid = me;
  if my_created is null or my_created < now() - interval '7 days' then
    raise exception 'O convite só vale para conta nova, criada pelo link.';
  end if;
  insert into public.invites (inviter_uid, invitee_uid, code)
  values (inviter, me, upper(trim(p_code)));
  return query select 1000;
end;
$$;
revoke all on function public.invite_redeem(text) from public;
grant execute on function public.invite_redeem(text) to authenticated;

-- Abre um baú (uma vez), conferindo a contagem no servidor.
-- O baú 7 grava o selo/medalha Fallou Star por 90 dias.
create or replace function public.invite_open_chest(p_chest integer)
returns table (chest integer, star_until timestamptz)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  goal integer;
  total integer;
  until_ts timestamptz;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para abrir o baú.'
      using errcode = '42501';
  end if;
  goal := case p_chest
    when 1 then 5 when 2 then 10 when 3 then 20 when 4 then 35
    when 5 then 50 when 6 then 75 when 7 then 100
    else null end;
  if goal is null then
    raise exception 'Baú inválido.';
  end if;
  if exists (select 1 from public.invite_chests ch
              where ch.uid = me and ch.chest = p_chest) then
    raise exception 'Este baú já foi aberto.';
  end if;
  select count(*) into total from public.invites i where i.inviter_uid = me;
  if total < goal then
    raise exception 'Ainda faltam convidados para este baú (% de %).', total, goal;
  end if;
  insert into public.invite_chests (uid, chest) values (me, p_chest);
  if p_chest = 7 then
    until_ts := now() + interval '90 days';
    update public.profiles
       set fallou_star_until = greatest(coalesce(fallou_star_until, until_ts), until_ts)
     where uid = me;
  end if;
  select p.fallou_star_until into until_ts from public.profiles p where p.uid = me;
  return query select p_chest, until_ts;
end;
$$;
revoke all on function public.invite_open_chest(integer) from public;
grant execute on function public.invite_open_chest(integer) to authenticated;
create or replace function public.claim_welcome_chest()
returns table (claimed boolean, crystals integer, frame_id text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  my_pet text;
  my_frame text;
  my_created timestamptz;
  inserted integer;
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar o baú.'
      using errcode = '42501';
  end if;
  -- Já resgatou: devolve a marca, sem creditar de novo.
  select w.frame_id into my_frame from public.welcome_claims w where w.uid = me;
  if found then
    return query select false, 0, my_frame;
    return;
  end if;
  -- Dispensado (fechou sem resgatar / conta antiga): sem erro, sem crédito.
  if exists (select 1 from public.welcome_dismissals d where d.uid = me) then
    return query select false, 0, null::text;
    return;
  end if;
  select p.pet_id, p.created_at into my_pet, my_created
    from public.profiles p where p.uid = me;
  -- Conta antiga (criada há mais de 7 dias) não é pessoa nova:
  -- registra a dispensa e devolve sem erro e sem creditar.
  if my_created is null or my_created < now() - interval '7 days' then
    insert into public.welcome_dismissals (uid) values (me)
    on conflict (uid) do nothing;
    return query select false, 0, null::text;
    return;
  end if;
  if my_pet is not null
     and my_pet in ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    my_frame := 'frame-constelacao-' || my_pet;
  end if;
  insert into public.welcome_claims (uid, pet_id, frame_id)
  values (me, my_pet, my_frame)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    if my_frame is not null then
      update public.profiles set equipped_frame = my_frame where uid = me;
    end if;
    return query select true, 1000, my_frame;
  else
    select w.frame_id into my_frame from public.welcome_claims w where w.uid = me;
    return query select false, 0, my_frame;
  end if;
end;
$$;
revoke all on function public.claim_welcome_chest() from public;
revoke all on function public.claim_welcome_chest() from anon;
grant execute on function public.claim_welcome_chest() to authenticated;

-- Dispensa do baú pela própria conta: nunca credita, nunca apaga
-- resgate já feito.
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

drop function if exists public.gift_send_server(uuid, text, integer, bigint[], text);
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


drop function if exists public.falou_level_for_xp(bigint);

grant insert, update, delete on public.accessories_owned
  to anon, authenticated;
drop policy if exists "accessories_owned insert" on public.accessories_owned;
create policy "accessories_owned insert" on public.accessories_owned
  for insert with check (
    not public.falou_uid_linked(uid) or public.falou_my_uid() = uid);
drop policy if exists "accessories_owned select" on public.accessories_owned;
create policy "accessories_owned select" on public.accessories_owned
  for select using (true);

drop policy if exists "admin_grants select" on public.admin_grants;
create policy "admin_grants select" on public.admin_grants
  for select using (true);
grant insert, update, delete on public.admin_grants
  to anon, authenticated;
drop policy if exists "admin_grants insert" on public.admin_grants;
create policy "admin_grants insert" on public.admin_grants
  for insert with check (true);
drop policy if exists "admin_grants update" on public.admin_grants;
create policy "admin_grants update" on public.admin_grants
  for update using (true) with check (true);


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
