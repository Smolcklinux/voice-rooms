-- Fallou Chat Voice — migracao 072 (economia com prova 2:
-- gold_claim sem ref inventada, saco sem transferencia, roleta
-- sorteada no servidor)
-- Rode DEPOIS da 071 (depende de 063 presenca/sala e 065 prova).
-- NAO aplicar junto com o rollback. Idempotente e transacional.
--
-- Fecha (auditoria jogos 2026-12-17 A1/A4/M1/M3/M4/M5):
-- 1. gold_claim: mantem a prova por fonte da 065 e resolve o que
--    ela deixava irresgatavel — Ludo prova por partida registrada
--    e encerrada no servidor com presenca viva (>=90s, solo contra
--    bots vale) e bau da familia prova pelas 3 tarefas da tela com
--    fato do servidor (presenca, gasto de cristal, tarefa do dia).
--    Meta diaria paga quem presenteou hoje na sala ou ficou >=10
--    min, nao visitante de passagem. Tarefa com teto cheio volta
--    'capped' sem consumir (fica para amanha, como o check-in).
-- 2. Saco da sorte: total de catalogo (100/500/1.000), 5-10 partes,
--    divisao sorteada NO SERVIDOR entre metade e o dobro da media
--    (p_shares do cliente ignorado, partes nao viajam), entrega em
--    ordem aleatoria, credito contando no teto unico de 300
--    ouros/dia junto do gold_claim, teto cheio nao consome a parte
--    e reembolso = total - creditado de fato.
-- 3. Roleta: room_wheel_spin sorteia no servidor entre quem esta
--    no palco (seat + presenca fresca), so dono/admin/UID 1 gira,
--    cooldown de 8s por sala; room_wheel_verify prova o resultado
--    para quem recebe pelo fio (spin_id). Sem aposta, sem premio.
-- Troca cristal->ouro segue 100=70; Lucky segue retorno fixo sem
-- countdown (nada aqui mexe nisso).
-- Rollback: 072_..._rollback.sql (volta gold_claim/saco da 065/055
-- e apaga tabelas/RPCs novas de prova e roleta).

begin;

set local check_function_bodies = off;

-- ============ A. Prova de partida de Ludo ============
create table if not exists public.ludo_match_proofs (
  match_id text not null check (match_id ~ '^[A-Za-z0-9-]{8,64}$'),
  uid bigint not null,
  room_code text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (match_id, uid)
);
alter table public.ludo_match_proofs enable row level security;
-- Sem politicas: so RPC security definer acessa.

create or replace function public.falou_fresh_room_member(
  p_uid bigint, p_room_code text
) returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select rm.id from public.rooms rm
    join public.room_members m on m.room_id = rm.id
   where rm.code = upper(trim(coalesce(p_room_code, '')))
     and m.uid = p_uid
     and m.last_seen_at > now() - interval '90 seconds'
     and public.falou_room_can_enter(p_uid, rm.id)
   limit 1;
$$;
revoke all on function public.falou_fresh_room_member(bigint, text)
  from public, anon, authenticated;

create or replace function public.ludo_match_begin(
  p_match_id text, p_room_code text
) returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
begin
  if me is null or p_match_id is null
     or p_match_id !~ '^[A-Za-z0-9-]{8,64}$'
     or public.falou_fresh_room_member(me, p_room_code) is null then
    return false;
  end if;
  insert into public.ludo_match_proofs (match_id, uid, room_code)
  values (p_match_id, me, upper(trim(p_room_code)))
  on conflict (match_id, uid) do nothing;
  return true;
end;
$$;
revoke all on function public.ludo_match_begin(text, text) from public, anon;
grant execute on function public.ludo_match_begin(text, text) to authenticated;

create or replace function public.ludo_match_finish(
  p_match_id text, p_room_code text
) returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  updated integer;
begin
  if me is null or p_match_id is null
     or public.falou_fresh_room_member(me, p_room_code) is null then
    return false;
  end if;
  update public.ludo_match_proofs
     set finished_at = now()
   where match_id = p_match_id and uid = me
     and room_code = upper(trim(p_room_code))
     and finished_at is null;
  get diagnostics updated = row_count;
  return updated > 0;
end;
$$;
revoke all on function public.ludo_match_finish(text, text) from public, anon;
grant execute on function public.ludo_match_finish(text, text) to authenticated;

-- ============ B. gold_claim com prova completa ============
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
    select coalesce(sum(gc.amount), 0)
         + coalesce((select sum(bc.credited)
                       from public.lucky_bag_claims bc
                      where bc.uid = me and bc.claim_day = today), 0)
      into earned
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
  select coalesce(sum(gc.amount), 0)
       + coalesce((select sum(bc.credited)
                     from public.lucky_bag_claims bc
                    where bc.uid = me and bc.claim_day = today), 0)
    into earned
    from public.gold_claims gc
   where gc.uid = me and gc.claim_day = today;


  -- Prova por fonte (V20): sem prova, não marca nem credita.
  if p_source = 'task' and ref_norm = 'friends' then
    -- 5 PESSOAS distintas em DM comum: megafone (kind='megaphone')
    -- e rajada para a mesma pessoa não provam amizade (B7).
    if (select count(distinct d.to_uid) from public.direct_messages d
         where d.from_uid = me and d.to_uid <> me and d.to_uid <> 0
           and d.kind = 'dm'
           and (d.created_at at time zone 'America/Sao_Paulo')::date
               = today) < 5 then
      return query select 'unproven'::text, 0::bigint, wanted, 0,
                          w.crystals, w.gold, earned, false;
      return;
    end if;
  elsif p_source = 'task' and ref_norm = 'party' then
    if coalesce((select stage_seconds from public.room_presence_daily
                  where uid = me and day = today), 0) < 60 then
      return query select 'unproven'::text, 0::bigint, wanted, 0,
                          w.crystals, w.gold, earned, false;
      return;
    end if;
  elsif p_source = 'task' and ref_norm = 'tip-live' then
    if coalesce((select room_seconds from public.room_presence_daily
                  where uid = me and day = today), 0) < 300 then
      return query select 'unproven'::text, 0::bigint, wanted, 0,
                          w.crystals, w.gold, earned, false;
      return;
    end if;
  elsif p_source = 'task' and ref_norm = 'ludo' then
    -- Prova real (072): partida registrada no servidor no inicio
    -- (ludo_match_begin, presenca viva na sala) e encerrada no
    -- servidor (ludo_match_finish) pelo menos 90s depois, hoje.
    -- Quem joga sozinho contra bots tambem prova; quem inventa a
    -- ref sem ter estado numa sala nao. Participacao encerrada
    -- conta (mesma semantica do progresso local de sempre).
    if not exists (
      select 1 from public.ludo_match_proofs lp
       where lp.uid = me
         and lp.finished_at is not null
         and lp.finished_at >= lp.started_at + interval '90 seconds'
         and (lp.finished_at at time zone 'America/Sao_Paulo')::date
             = today
    ) then
      return query select 'unproven'::text, 0::bigint, wanted, 0,
                          w.crystals, w.gold, earned, false;
      return;
    end if;
  elsif p_source = 'family_chest' then
    -- Prova real (072), espelho das 3 tarefas da tela, so com fato
    -- do servidor: 1 min de sala/palco hoje (presenca 063), gasto
    -- de cristal hoje no extrato (presente/loja/troca) e 1 tarefa
    -- diaria ja resgatada hoje (gold_claims). A familia em si pode
    -- seguir no aparelho; o ouro nao nasce da palavra do cliente.
    if coalesce((select greatest(room_seconds, stage_seconds)
                   from public.room_presence_daily
                  where uid = me and day = today), 0) < 60
       or not exists (select 1 from public.wallet_ledger l
                       where l.uid = me and l.currency = 'crystal'
                         and l.delta < 0
                         and (l.created_at
                                at time zone 'America/Sao_Paulo')::date
                             = today)
       or not exists (select 1 from public.gold_claims gc
                       where gc.uid = me and gc.claim_day = today
                         and gc.source = 'task') then
      return query select 'unproven'::text, 0::bigint, wanted, 0,
                          w.crystals, w.gold, earned, false;
      return;
    end if;
  elsif p_source in ('treasure', 'room_daily') then
    declare
      room_row public.rooms%rowtype;
      fresh_members integer;
      gifts_today bigint;
    begin
      select * into room_row from public.rooms where code = ref_norm;
      if not found
         or not public.falou_room_can_enter(me, room_row.id)
         or not exists (select 1 from public.room_members m
                         where m.room_id = room_row.id and m.uid = me
                           and m.last_seen_at
                               > now() - interval '90 seconds') then
        return query select 'unproven'::text, 0::bigint, wanted, 0,
                            w.crystals, w.gold, earned, false;
        return;
      end if;
      select count(*) into fresh_members from public.room_members m
       where m.room_id = room_row.id
         and m.last_seen_at > now() - interval '90 seconds';
      select coalesce(sum(g.amount), 0) into gifts_today
        from public.gifts_log g
       where g.room_id = room_row.id
         and (g.created_at at time zone 'America/Sao_Paulo')::date
             = today;
      if p_source = 'room_daily' and gifts_today < 100 then
        return query select 'unproven'::text, 0::bigint, wanted, 0,
                            w.crystals, w.gold, earned, false;
        return;
      end if;
      if p_source = 'room_daily' and not (
           exists (select 1 from public.gifts_log g
                    where g.room_id = room_row.id
                      and g.from_uid = me
                      and (g.created_at
                             at time zone 'America/Sao_Paulo')::date
                          = today)
           or exists (select 1 from public.room_members m
                       where m.room_id = room_row.id and m.uid = me
                         and m.joined_at <= now() - interval '10 minutes')
         ) then
        -- Meta paga quem contribuiu ou ficou na sala, nao visitante
        -- de passagem passeando por salas que bateram a meta.
        return query select 'unproven'::text, 0::bigint, wanted, 0,
                            w.crystals, w.gold, earned, false;
        return;
      end if;
      if p_source = 'treasure'
         and (fresh_members * 10 + gifts_today / 10) < 100 then
        return query select 'unproven'::text, 0::bigint, wanted, 0,
                            w.crystals, w.gold, earned, false;
        return;
      end if;
    end;
  end if;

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
    new_streak := case when cs.last_day = today - 1
                        or cs.capped_attempt_day = today - 1
                   then cs.streak + 1 else 1 end;
    wanted := checkin_gold[((new_streak - 1) % 7) + 1];
  end if;

  allowed := least(wanted, greatest(0, 300 - earned));
  if allowed <= 0 then
    -- Teto cheio: não credita nem marca claim, mas a tentativa de
    -- check-in fica marcada no servidor para a sequência não
    -- quebrar amanhã (validador lote5 #12).
    if p_source = 'checkin' then
      update public.checkin_state
         set capped_attempt_day = today
       where uid = me;
    end if;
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

-- ============ C. Saco da sorte sorteado no servidor ============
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
  server_shares integer[];
  min_share integer;
  max_share integer;
  remaining integer;
  idx integer;
  add integer;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para mandar o saco.'
      using errcode = '42501';
  end if;
  if p_bag_id is null or p_bag_id !~ '^[0-9a-fA-F-]{36}$' then
    raise exception 'Saco inválido.';
  end if;
  -- Catalogo da tela (072): total fechado e 5-10 partes. Parte
  -- unica/poucas partes era transferencia direta disfarcada.
  -- p_shares do cliente e IGNORADO (compat de assinatura): quem
  -- divide e o servidor, escondido, com teto por parte.
  if p_total is null or p_total not in (100, 500, 1000)
     or p_parts is null or p_parts < 5 or p_parts > 10 then
    raise exception 'Saco inválido (100, 500 ou 1.000 ouros, 5 a 10 partes).';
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
  -- Saco só dentro da sala, com presença viva (V11).
  if not exists (
    select 1 from public.rooms rm
      join public.room_members m on m.room_id = rm.id
     where rm.code = upper(trim(coalesce(p_room_code, '')))
       and m.uid = me
       and m.last_seen_at > now() - interval '90 seconds'
       and public.falou_room_can_enter(me, rm.id)
  ) then
    raise exception 'Saco da sorte só dentro da sala.'
      using errcode = '42501';
  end if;
  -- Seed de ouro não é transferível pelo saco.
  if w.gold - w.seed_gold_locked < p_total then
    raise exception 'Ouros iniciais não vão para o saco da sorte.'
      using errcode = 'P0001';
  end if;
  -- Divisao do servidor: cada parte entre metade e o dobro da
  -- media (ninguem arma [997,1,1,1]); ordem de entrega sorteada
  -- na pegada (lucky_bag_claim), partes nunca viajam para a tela.
  min_share := greatest(1, (p_total / p_parts) / 2);
  max_share := ceil(p_total::numeric / p_parts * 2)::integer;
  server_shares := array_fill(min_share, array[p_parts]);
  remaining := p_total - min_share * p_parts;
  while remaining > 0 loop
    idx := 1 + floor(random() * p_parts)::integer;
    if server_shares[idx] < max_share then
      add := least(remaining, max_share - server_shares[idx],
                   1 + floor(random() * greatest(1, remaining / 2))::integer);
      server_shares[idx] := server_shares[idx] + add;
      remaining := remaining - add;
    end if;
  end loop;
  select * into r from public.falou_wallet_apply(
    me, 'gold', -p_total::bigint, 'Saco da sorte da sala', p_key, 'lucky-bag');
  insert into public.lucky_bags
    (bag_id, from_uid, total, parts, shares, room_code, expires_at)
  values (p_bag_id, me, p_total, p_parts, server_shares,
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
  if not exists (
    select 1 from public.rooms rm
      join public.room_members m on m.room_id = rm.id
     where rm.code = upper(coalesce(bag.room_code, ''))
       and m.uid = me
       and m.last_seen_at > now() - interval '90 seconds'
       and public.falou_room_can_enter(me, rm.id)
  ) then
    raise exception 'Saco da sorte só pega quem está na sala.'
      using errcode = '42501';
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
   order by random()
   limit 1;
  if idx is null then
    raise exception 'Todas as partes deste saco já foram pegas.';
  end if;
  -- Teto unico de ouro ganho no dia (072): saco conta nos mesmos
  -- 300 do gold_claim, nao num teto proprio de 1.000 por fora.
  select coalesce(sum(bc.credited), 0)
       + coalesce((select sum(gc.amount) from public.gold_claims gc
                    where gc.uid = me and gc.claim_day = today), 0)
    into credited_today
    from public.lucky_bag_claims bc
   where bc.uid = me and bc.claim_day = today;
  if credited_today >= 300 then
    -- Teto cheio nao consome a parte: outro pode pegar, e o que
    -- sobrar volta para quem mandou no reembolso.
    raise exception 'Teto diário de 300 ouros já atingido hoje — a parte fica para outra pessoa.';
  end if;
  amount := least(share::bigint, 300 - credited_today);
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
  -- Reembolso pelo creditado de fato (072): parte cortada pelo
  -- teto nao evapora, a diferenca volta para quem mandou.
  select coalesce(sum(bc.credited), 0) into claimed_shares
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

-- ============ D. Roleta sorteada no servidor ============
create table if not exists public.room_wheel_spins (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null,
  room_code text not null,
  spun_by bigint not null,
  names text[] not null,
  winner_uid bigint not null,
  winner_name text not null,
  created_at timestamptz not null default now()
);
create index if not exists room_wheel_spins_room_idx
  on public.room_wheel_spins (room_id, created_at desc);
alter table public.room_wheel_spins enable row level security;
-- Sem politicas: so RPC security definer acessa.

create or replace function public.room_wheel_spin(p_room_code text)
returns table (
  spin_id uuid, names text[], winner_uid bigint, winner_name text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  room_row public.rooms%rowtype;
  stage_names text[];
  stage_uids bigint[];
  pick integer;
  new_id uuid;
begin
  if me is null then
    raise exception 'Sessao verificada necessaria para girar a roleta.'
      using errcode = '42501';
  end if;
  select * into room_row from public.rooms
   where code = upper(trim(coalesce(p_room_code, '')));
  if not found
     or public.falou_fresh_room_member(me, p_room_code) is null then
    raise exception 'Roleta so dentro da sala.' using errcode = '42501';
  end if;
  if me <> 1 and room_row.owner_uid <> me
     and not exists (select 1 from public.room_admins a
                      where a.room_id = room_row.id and a.uid = me) then
    raise exception 'So o dono ou admin da sala gira a roleta.'
      using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtext('fallou-wheel-' || room_row.id::text));
  if exists (select 1 from public.room_wheel_spins s
              where s.room_id = room_row.id
                and s.created_at > now() - interval '8 seconds') then
    raise exception 'Roleta em espera: aguarde alguns segundos.';
  end if;
  -- Nomes derivados do palco no servidor (seat + presenca fresca),
  -- nunca da lista que quem gira mandar.
  select array_agg(m.display_name order by m.seat),
         array_agg(m.uid order by m.seat)
    into stage_names, stage_uids
    from public.room_members m
   where m.room_id = room_row.id and m.seat is not null
     and m.last_seen_at > now() - interval '90 seconds';
  if stage_uids is null or cardinality(stage_uids) < 2 then
    raise exception 'Precisa de pelo menos 2 pessoas no palco.';
  end if;
  pick := 1 + floor(random() * cardinality(stage_uids))::integer;
  insert into public.room_wheel_spins
    (room_id, room_code, spun_by, names, winner_uid, winner_name)
  values (room_row.id, room_row.code, me, stage_names,
          stage_uids[pick], stage_names[pick])
  returning id into new_id;
  return query select new_id, stage_names,
                      stage_uids[pick], stage_names[pick];
end;
$$;
revoke all on function public.room_wheel_spin(text) from public, anon;
grant execute on function public.room_wheel_spin(text) to authenticated;

create or replace function public.room_wheel_verify(p_spin_id uuid)
returns table (
  spin_id uuid, names text[], winner_uid bigint,
  winner_name text, spun_by bigint
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  spin public.room_wheel_spins%rowtype;
begin
  if me is null or p_spin_id is null then
    return;
  end if;
  select * into spin from public.room_wheel_spins s where s.id = p_spin_id;
  if not found
     or spin.created_at < now() - interval '2 minutes'
     or not public.falou_room_can_enter(me, spin.room_id) then
    return;
  end if;
  return query select spin.id, spin.names, spin.winner_uid,
                      spin.winner_name, spin.spun_by;
end;
$$;
revoke all on function public.room_wheel_verify(uuid) from public, anon;
grant execute on function public.room_wheel_verify(uuid) to authenticated;

-- earned_today do espelho inclui o saco (teto unico de 300).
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
    'earned_today', least(300, earned + bag_credited),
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
