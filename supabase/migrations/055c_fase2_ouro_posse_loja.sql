-- Fallou — migração 055c (Fase 2, fatia C, parte 3 de 3 — saco, megafone e vestir/legado (seções G, H, C da 055). Rode por último, depois da 055b.)
-- Conjunto 055a+055b+055c = 055 original, sem mudar regra.
-- Idempotente e transacional; não aplicar junto do rollback.

begin;

set local check_function_bodies = off;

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

commit;
