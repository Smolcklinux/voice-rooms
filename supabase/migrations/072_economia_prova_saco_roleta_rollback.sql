-- Rollback da 072 (economia com prova 2).
-- NAO aplicar junto com a 072. Volta gold_claim e saco exatamente
-- como estavam na 065 (reembolso como na 055) e apaga as tabelas/
-- RPCs novas (prova de Ludo e roleta do servidor).
-- AVISO: voltar reabre saco com divisao do cliente e teto proprio
-- de 1.000, Ludo/familia irresgataveis e roleta escolhida por quem
-- gira. Provas de Ludo e giros registrados sao apagados.

begin;

set local check_function_bodies = off;

drop function if exists public.room_wheel_verify(uuid);
drop function if exists public.room_wheel_spin(text);
drop table if exists public.room_wheel_spins;
drop function if exists public.ludo_match_finish(text, text);
drop function if exists public.ludo_match_begin(text, text);
drop function if exists public.falou_fresh_room_member(bigint, text);
drop table if exists public.ludo_match_proofs;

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
    -- Ludo ainda não tem resultado no servidor (V35): sem prova.
    return query select 'unproven'::text, 0::bigint, wanted, 0,
                        w.crystals, w.gold, earned, false;
    return;
  elsif p_source = 'family_chest' then
    -- Família ainda vive só no aparelho: sem prova no servidor.
    return query select 'unproven'::text, 0::bigint, wanted, 0,
                        w.crystals, w.gold, earned, false;
    return;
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
  if allowed <= 0 and p_source <> 'task' then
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
