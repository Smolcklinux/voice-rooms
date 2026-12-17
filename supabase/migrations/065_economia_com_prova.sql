-- Fallou Chat Voice — migração 065 (economia com prova)
-- Rode DEPOIS da 064. NÃO aplicar junto com o rollback.
-- Idempotente e transacional.
--
-- Fecha V11/V19/V20/V23/V29 (metade do servidor; cena/PK/balão só
-- com prova é contrato do cliente usando gift_event_verify):
-- 1. gold_claim com prova por fonte: tarefa de mensagens conta DM
--    de hoje, festa/ao vivo contam presença de sala/palco (063),
--    tesouro/meta conferem sala, presença e presentes de hoje.
--    Ludo e baú da família NÃO têm prova no servidor (jogo e família
--    vivem no fio/aparelho): devolvem status 'unproven' sem marcar
--    nem creditar, até existirem no servidor. Teto/idempotência
--    atuais ficam.
-- 2. Saco da sorte só dentro da sala (mandar e pegar), seed de ouro
--    não transferível pelo saco. Convite só conta/credita depois de
--    atividade mínima do convidado, com teto de qualificados/dia.
-- 3. Presente confere presença na sala, destinatário completo e
--    presente, ban/bloqueio/lista negra; devolve event_id e
--    gift_event_verify prova o débito para cena/PK/balão.
-- 4. Megafone vira tipo de mensagem do servidor (megaphone_send
--    amarra débito confirmado + envio; DM em massa cai no rate
--    limit da 066).
-- 5. XP só por xp_claim com fonte provada, teto diário; level
--    derivado. Posse única em owned_items: Constelação exige baú/
--    entrega/posse (trocar de pet não libera), bolha e item do pet
--    exigem posse, accessories_owned legado vira somente-leitura.
-- 6. Carteira só para cadastro completo (rascunho não ganha seed).
--
-- EXCEÇÃO DO GABRIEL (2026-12-16): recarga de cristais continua
-- como está na fase de teste (grátis de propósito); gateway/CNPJ
-- só perto do lançamento. Esta migração NÃO fecha recarga simulada
-- nem a trata como vulnerabilidade.
-- Rollback: 065_..._rollback.sql (volta gold_claim sem prova etc.;
-- colunas/tabelas novas de prova são apagadas, dito lá).

begin;

set local check_function_bodies = off;

-- ============ A. Carteira: completo + seed não transferível ============
alter table public.wallets
  add column if not exists seed_gold_locked bigint not null default 0
  check (seed_gold_locked >= 0);
-- Marcador do backfill do seed (B7): reaplicar a 065 depois de o
-- usuário gastar o seed NÃO pode travar ouro novo de novo. O
-- backfill roda uma vez por carteira (seed_lock_applied), nunca
-- pela condição seed_gold_locked = 0.
alter table public.wallets
  add column if not exists seed_lock_applied boolean not null
  default false;

-- Carteira antiga: aproxima o seed ainda não gasto pelo saldo atual
-- (quem já gastou o seed em loja/megafone pode ficar com trava a
-- mais até gastar; nunca a menos que o seed original).
update public.wallets w
   set seed_gold_locked = least(w.gold, 1000)
 where not w.seed_lock_applied
   and exists (select 1 from public.wallet_ledger l
                where l.uid = w.uid and l.ref = 'seed');
-- Decisão do backfill tomada para toda carteira existente: marca
-- todas (com ou sem seed) para a reaplicação ser idempotente.
-- Carteira nova nasce marcada em falou_wallet_ensure, já com a
-- trava do seed cheia.
update public.wallets
   set seed_lock_applied = true
 where not seed_lock_applied;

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
  if me is not null and me <> 1
     and not public.falou_is_complete(me) then
    return null;
  end if;
  return me;
end;
$$;

revoke all on function public.falou_wallet_uid()
  from public, anon, authenticated;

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
  insert into public.wallets
    (uid, crystals, gold, seed_gold_locked, seed_lock_applied)
  values (p_uid, 0, 1000, 1000, true)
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

revoke all on function public.falou_wallet_ensure(bigint)
  from public, anon, authenticated;

-- Débito de ouro consome primeiro o ouro livre; a trava do seed só
-- cai quando o gasto passa do livre (loja do pet/megafone podem
-- usar o seed; o saco confere a trava antes de debitar).
create or replace function public.falou_wallet_apply(
  p_uid bigint, p_currency text, p_delta bigint,
  p_reason text, p_key text, p_ref text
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
  new_locked bigint;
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
  current_balance := case when p_currency = 'crystal'
                          then w.crystals else w.gold end;
  if p_delta < 0 and current_balance < -p_delta then
    raise exception 'Saldo insuficiente.' using errcode = 'P0001';
  end if;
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
     where uid = p_uid returning * into w;
    current_balance := w.crystals;
  else
    new_locked := w.seed_gold_locked;
    if real_delta < 0 then
      new_locked := greatest(0, w.seed_gold_locked
        - greatest(0, -real_delta
                   - greatest(0, w.gold - w.seed_gold_locked)));
    end if;
    update public.wallets
       set gold = gold + real_delta,
           seed_gold_locked = least(new_locked, gold + real_delta),
           updated_at = now()
     where uid = p_uid returning * into w;
    current_balance := w.gold;
  end if;
  insert into public.wallet_ledger
    (idempotency_key, uid, currency, delta, reason, ref, balance_after)
  values (p_key, p_uid, p_currency, real_delta,
          left(coalesce(p_reason, 'Movimentação'), 120), p_ref,
          current_balance);
  return query select true, real_delta, current_balance;
end;
$$;

revoke all on function public.falou_wallet_apply(
  bigint, text, bigint, text, text, text)
  from public, anon, authenticated;

-- Tentativa de check-in no teto marca o dia sem quebrar a
-- sequência (validador lote5 #12).
alter table public.checkin_state
  add column if not exists capped_attempt_day date;

-- CONTRATO status 'unproven' (validador lote2): significa "sem
-- prova no servidor" — NÃO é erro de rede, cliente não repete nem
-- promete; mostra mensagem de conclusão ("esta recompensa ainda
-- não tem prova no servidor"). Família e Ludo devolvem unproven
-- sempre até existirem no servidor: decisão pendente do Gabriel
-- (esconder/desabilitar com texto honesto ou criar servidor de
-- família/Ludo) — não inventar prova local como se fosse do banco.
-- ============ B. gold_claim com prova por fonte ============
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


-- ============ C. Convite só conta com atividade (V11) ============
alter table public.invites
  add column if not exists qualified_at timestamptz;

-- Convite antigo já contado não volta atrás.
update public.invites
   set qualified_at = created_at
 where qualified_at is null
   and created_at < now() - interval '1 day';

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
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária: complete seu cadastro para usar o convite.'
      using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('fallou-invite-redeem-' || me::text));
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
  -- Crédito só depois de invite_qualify (atividade mínima).
  return query select 0;
end;
$$;

revoke all on function public.invite_redeem(text) from public, anon;
grant execute on function public.invite_redeem(text) to authenticated;

-- Atividade mínima do convidado: cadastro completo + (2 min de sala
-- ou 5 DMs ou 1 Momento). Teto de 5 qualificados/dia por convidante.
create or replace function public.invite_qualify()
returns table (qualified boolean, crystals integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  inv public.invites%rowtype;
  active boolean;
begin
  if me is null or not public.falou_is_complete(me) then
    return query select false, 0;
    return;
  end if;
  select * into inv from public.invites
   where invitee_uid = me for update;
  if not found then
    return query select false, 0;
    return;
  end if;
  if inv.qualified_at is not null then
    return query select true, 1000;
    return;
  end if;
  active :=
    coalesce((select sum(room_seconds) from public.room_presence_daily
               where uid = me), 0) >= 120
    or (select count(distinct d.to_uid) from public.direct_messages d
         where d.from_uid = me and d.to_uid not in (0, me)
           and d.kind = 'dm') >= 5
    or exists (select 1 from public.moments_posts p
                where p.uid = me and p.kind = 'moment'
                  and p.hidden_at is null);
  if not active then
    return query select false, 0;
    return;
  end if;
  if (select count(*) from public.invites i
       where i.inviter_uid = inv.inviter_uid
         and i.qualified_at is not null
         and (i.qualified_at at time zone 'America/Sao_Paulo')::date
             = public.falou_today_sp()) >= 5 then
    return query select false, 0;
    return;
  end if;
  update public.invites set qualified_at = now()
   where invitee_uid = me;
  return query select true, 1000;
end;
$$;

revoke all on function public.invite_qualify() from public, anon;
grant execute on function public.invite_qualify() to authenticated;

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
  if me is null or not public.falou_is_complete(me) then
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
           (select count(*)::integer from public.invites i
             where i.inviter_uid = me and i.qualified_at is not null),
           coalesce((select array_agg(ch.chest order by ch.chest)
                       from public.invite_chests ch where ch.uid = me),
                    '{}'::integer[]),
           (select p.fallou_star_until from public.profiles p
             where p.uid = me);
end;
$$;

revoke all on function public.invite_my_progress() from public, anon;
grant execute on function public.invite_my_progress() to authenticated;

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
  if me is null or not public.falou_is_complete(me) then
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
  select count(*) into total from public.invites i
   where i.inviter_uid = me and i.qualified_at is not null;
  if total < goal then
    raise exception 'Ainda faltam convidados ativos para este baú (% de %).',
      total, goal;
  end if;
  insert into public.invite_chests (uid, chest) values (me, p_chest);
  -- Item do baú vira posse no servidor (lote2 A3), não só prova local.
  insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
  select me, item.kind, item.item_id,
         greatest(now(), coalesce(
           (select o.expires_at from public.owned_items o
             where o.uid = me and o.kind = item.kind
               and o.item_id = item.item_id), now()))
           + make_interval(days => item.days), false
    from (values
      (2, 'frame', 'frame-pulso-neon', 7),
      (4, 'entry', 'entry-meteoro', 7),
      (5, 'frame', 'frame-nevoa-galactica', 31)
    ) as item(chest, kind, item_id, days)
   where item.chest = p_chest
  on conflict (uid, kind, item_id) do update
    set expires_at = excluded.expires_at,
        permanent = public.owned_items.permanent,
        updated_at = now();
  if p_chest = 7 then
    until_ts := now() + interval '90 days';
    update public.profiles
       set fallou_star_until =
         greatest(coalesce(fallou_star_until, until_ts), until_ts)
     where uid = me;
  end if;
  select p.fallou_star_until into until_ts
    from public.profiles p where p.uid = me;
  return query select p_chest, until_ts;
end;
$$;

revoke all on function public.invite_open_chest(integer) from public, anon;
grant execute on function public.invite_open_chest(integer)
  to authenticated;

-- Baú de boas-vindas só para cadastro completo.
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
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Complete seu cadastro para resgatar o baú.'
      using errcode = '42501';
  end if;
  select w.frame_id into my_frame
    from public.welcome_claims w where w.uid = me;
  if found then
    return query select false, 0, my_frame;
    return;
  end if;
  if exists (select 1 from public.welcome_dismissals d where d.uid = me) then
    return query select false, 0, null::text;
    return;
  end if;
  select p.pet_id, p.created_at into my_pet, my_created
    from public.profiles p where p.uid = me;
  if my_created is null or my_created < now() - interval '7 days' then
    insert into public.welcome_dismissals (uid) values (me)
    on conflict (uid) do nothing;
    return query select false, 0, null::text;
    return;
  end if;
  if my_pet is not null and my_pet in
     ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    my_frame := 'frame-constelacao-' || my_pet;
  end if;
  insert into public.welcome_claims (uid, pet_id, frame_id)
  values (me, my_pet, my_frame)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    if my_frame is not null then
      update public.profiles set equipped_frame = my_frame where uid = me;
      insert into public.owned_items
        (uid, kind, item_id, expires_at, permanent)
      values (me, 'frame', my_frame, null, true)
      on conflict (uid, kind, item_id) do update
        set permanent = true, expires_at = null, updated_at = now();
    end if;
    return query select true, 1000, my_frame;
  else
    select w.frame_id into my_frame
      from public.welcome_claims w where w.uid = me;
    return query select false, 0, my_frame;
  end if;
end;
$$;

revoke all on function public.claim_welcome_chest() from public, anon;
grant execute on function public.claim_welcome_chest() to authenticated;

-- Crédito de convite só qualificado; fonte única não duplica
-- depois de promoção de UID.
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
    if not exists (select 1 from public.invites where invitee_uid = me and qualified_at is not null) then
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
  elsif p_source = 'test_recharge' then
    -- Recarga gratuita da fase de teste (decisão do Gabriel,
    -- 2026-12-16; lote2): pacotes 100/500/1000/5000, bônus de 20%
    -- só na primeira, idempotente por nonce (UUID ou fallback
    -- [A-Za-z0-9_-]{8,64} de WebView sem randomUUID). Sai perto do
    -- lançamento, junto do gateway/CNPJ.
    if p_ref is null
       or p_ref !~ '^(100|500|1000|5000):[A-Za-z0-9_-]{8,64}$' then
      raise exception 'Recarga de teste inválida.';
    end if;
    amount := split_part(p_ref, ':', 1)::bigint;
    if not exists (select 1 from public.wallet_ledger l
                    where l.uid = me and l.ref = 'test_recharge') then
      amount := amount + floor(amount * 0.2)::bigint;
    end if;
    key := 'test-recharge:' || me::text || ':' || split_part(p_ref, ':', 2);
    reason := 'Recarga gratuita de teste';
  elsif p_source = 'task_cycle' then
    -- Ciclo de tarefas alinhado ao cliente (validador lote2):
    -- meta de 60 corações em 3 dias, p_ref = cycleStart (início).
    -- Prova no servidor: corações de tarefas PROVADAS na janela
    -- cycleStart..cycleStart+2 (friends=10, party=15 por dia).
    -- Coração do Ludo não conta até o Ludo ter prova no servidor;
    -- limiar 50 cobre o caminho cliente friends+party+ludo em
    -- 2 dias (servidor vê 50) e friends+party em 3 dias (75).
    -- Anti-farm: um ciclo por janela, sem ciclo pago sobreposto.
    if p_ref is null or p_ref !~ '^\d{4}-\d{2}-\d{2}$'
       or p_ref::date > public.falou_today_sp()
       or p_ref::date < public.falou_today_sp() - 10 then
      raise exception 'Ciclo de tarefas inválido.';
    end if;
    if exists (select 1 from public.wallet_ledger l
                where l.uid = me and l.ref = 'task_cycle'
                  and l.idempotency_key like 'task-cycle:%'
                  and abs((split_part(l.idempotency_key, ':', 3)::date
                           - p_ref::date)) < 3) then
      return query select 0::bigint, w.crystals, w.gold, true;
      return;
    end if;
    if coalesce((select sum(case g.ref when 'friends' then 10
                                       when 'party' then 15
                                       else 0 end)
                   from public.gold_claims g
                  where g.uid = me and g.source = 'task'
                    and g.ref in ('friends', 'party')
                    and g.claim_day between p_ref::date
                                        and p_ref::date + 2), 0) < 50 then
      return query select 0::bigint, w.crystals, w.gold, false;
      return;
    end if;
    amount := 50;
    key := 'task-cycle:' || me::text || ':' || p_ref;
    reason := 'Ciclo de tarefas concluído';
  else
    raise exception 'Fonte de crédito inválida.';
  end if;

  -- Promoção troca o UID e a chave antiga fica no extrato: fonte
  -- única já creditada para esta pessoa não credita de novo.
  if p_source in ('welcome', 'invite')
     and exists (select 1 from public.wallet_ledger l
                  where l.uid = me and l.ref = p_source
                    and l.currency = 'crystal' and l.delta > 0) then
    return query select 0::bigint, w.crystals, w.gold, true;
    return;
  end if;
  if p_source = 'invite_chest'
     and exists (select 1 from public.wallet_ledger l
                  where l.uid = me and l.ref = 'invite_chest'
                    and l.idempotency_key like
                        'invite-chest:%:' || chest_n::text) then
    return query select 0::bigint, w.crystals, w.gold, true;
    return;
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


-- ============ D. Saco da sorte só na sala ============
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


-- ============ E. Presente com presença + prova de evento ============
alter table public.gifts_log
  add column if not exists idempotency_key text;
create index if not exists gifts_log_idempotency_idx
  on public.gifts_log (idempotency_key);
drop function if exists public.gift_send_server(
  uuid, text, integer, bigint[], text);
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
  duplicate boolean, event_id uuid, room_code text,
  room_is_public boolean, room_has_password boolean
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
  lucky_paid_retry bigint;
  spent_basis bigint;
  wealth_level integer;
  to_uid bigint;
  room_row public.rooms%rowtype;
  v_event uuid;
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

  -- Sala precisa existir (o retorno da prova traz código/tipo).
  if p_room_id is null then
    raise exception 'Presente precisa de uma sala.'
      using errcode = '42501';
  end if;
  select * into room_row from public.rooms where id = p_room_id;
  if not found then
    raise exception 'Você não está nesta sala.' using errcode = '42501';
  end if;

  total_amount := price::bigint * p_qty * cardinality(recipients);
  w := public.falou_wallet_ensure(me);

  -- Repetição ANTES da presença: retry de rede/combo devolve a
  -- prova já debitada mesmo se a presença venceu no caminho
  -- (B3); presente NOVO continua exigindo presença abaixo.
  -- Repetição da mesma chave: devolve a prova sem debitar de novo.
  select * into existing from public.wallet_ledger
   where idempotency_key = p_key;
  if found then
    if existing.uid <> me or existing.currency <> 'crystal'
       or existing.ref is distinct from p_gift_id
       or -existing.delta <> total_amount then
      raise exception 'Chave de idempotência reutilizada com outro presente.';
    end if;
    -- B3: coluna nomeada em variável própria — record de
    -- coalesce(sum(...)) NÃO tem campo .sum e quebrava o retry.
    select coalesce(sum(delta), 0)::bigint into lucky_paid_retry
      from public.wallet_ledger
     where idempotency_key in (p_key || ':lucky', p_key || ':pending');
    select g.id into v_event from public.gifts_log g
     where g.idempotency_key = p_key order by g.created_at limit 1;
    return query select -existing.delta, w.crystals,
                        coalesce(lucky_paid_retry, 0),
                        coalesce((select pending from public.lucky_state where uid = me), 0),
                        0, true, v_event, room_row.code,
                        room_row.is_public, room_row.has_password;
    return;
  end if;

  -- Presença e contexto (V29): sala real, remetente e destinatários
  -- dentro dela agora, completos, sem ban/bloqueio/lista negra.
  if not public.falou_room_can_enter(me, room_row.id) then
    raise exception 'Você não está nesta sala.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.room_members m
                  where m.room_id = room_row.id and m.uid = me
                    and m.last_seen_at > now() - interval '90 seconds') then
    raise exception 'Entre na sala antes de enviar presente.'
      using errcode = '42501';
  end if;
  if exists (
    select 1 from unnest(recipients) as u
     where not public.falou_is_complete(u)
        or public.falou_room_banned(u)
        or not exists (select 1 from public.room_members m
                        where m.room_id = room_row.id and m.uid = u
                          and m.last_seen_at
                              > now() - interval '90 seconds')
        or exists (select 1 from public.blocked_users b
                    where (b.blocker_uid = u and b.blocked_uid = me)
                       or (b.blocker_uid = me and b.blocked_uid = u))
        or exists (select 1 from public.room_blacklist bl
                    where bl.room_id = room_row.id and bl.uid = u
                      and (bl.banned_until is null or bl.banned_until > now()))
  ) then
    raise exception 'Destinatário precisa estar na sala agora.'
      using errcode = '42501';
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

  foreach to_uid in array recipients loop
    insert into public.gifts_log
      (room_id, from_uid, to_uid, gift_id, amount, idempotency_key)
    values (p_room_id, me, to_uid, p_gift_id, price * p_qty, p_key)
    returning id into v_event;
  end loop;
  select g.id into v_event from public.gifts_log g
   where g.idempotency_key = p_key order by g.created_at, g.id limit 1;

  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), p_key);
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        lk.paid, lk.pending, lk.milestone, false,
                        v_event, room_row.code,
                        room_row.is_public, room_row.has_password;
  else
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        0::bigint, 0::bigint, 0, false,
                        v_event, room_row.code,
                        room_row.is_public, room_row.has_password;
  end if;
end;
$$;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from public;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text) to authenticated;


-- Prova do presente para cena/PK/balão (V19/V35): o cliente só toca
-- cena/pontua/anuncia com evento que o servidor confirma. Sala
-- privada/com senha não anuncia código (room_code vem null).
create or replace function public.gift_event_verify(p_event_id uuid)
returns table (
  event_id uuid, from_uid bigint, to_uid bigint, gift_id text,
  amount integer, room_code text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
begin
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query
    select g.id, g.from_uid, g.to_uid, g.gift_id, g.amount,
           case when r.is_public and not r.has_password
                then r.code else null end,
           g.created_at
      from public.gifts_log g
      join public.rooms r on r.id = g.room_id
     where g.id = p_event_id
       and g.created_at > now() - interval '10 minutes'
       and (me in (g.from_uid, g.to_uid)
            or public.falou_room_can_read(me, g.room_id));
end;
$$;

revoke all on function public.gift_event_verify(uuid) from public, anon;
grant execute on function public.gift_event_verify(uuid)
  to authenticated;

-- Placar de PK derivado dos débitos registrados, não do fio.
create or replace function public.room_pk_score(
  p_code text, p_since timestamptz
)
returns table (uid bigint, points bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found
     or not public.falou_room_can_read(me, r.id) then
    raise exception 'Você não pode ler esta sala.' using errcode = '42501';
  end if;
  return query
    select g.to_uid, coalesce(sum(g.amount), 0)::bigint
      from public.gifts_log g
     where g.room_id = r.id
       and g.created_at >= greatest(coalesce(p_since, now()),
                                    now() - interval '1 day')
     group by g.to_uid;
end;
$$;

revoke all on function public.room_pk_score(text, timestamptz)
  from public, anon;
grant execute on function public.room_pk_score(text, timestamptz)
  to authenticated;

-- ============ F. Megafone reconhecido pelo servidor (V29) ============
alter table public.direct_messages
  add column if not exists kind text not null default 'dm';
alter table public.direct_messages
  add column if not exists megaphone_key text;
-- Índice único do megafone: mesma chave não entrega duas vezes
-- para a mesma pessoa, nem em chamadas paralelas (B7).
create unique index if not exists direct_messages_megaphone_uidx
  on public.direct_messages (megaphone_key, to_uid)
  where megaphone_key is not null;

-- B2: insert DIRETO de DM é sempre kind='dm' sem megaphone_key.
-- kind='megaphone' só nasce dentro de megaphone_send (security
-- definer, fora da política) depois do débito confirmado — forjar
-- o kind não fura o megafone pago nem o rate limit da 066.
drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert
  with check (
    public.falou_my_uid() = from_uid
    and public.falou_is_complete(from_uid)
    and public.falou_is_complete(to_uid)
    and kind = 'dm'
    and megaphone_key is null
    and not exists (
      select 1 from public.blocked_users b
       where b.blocker_uid = to_uid and b.blocked_uid = from_uid
    )
  );

-- UPDATE direto (marcar lida) não reescreve remetente/destinatário/
-- kind/chave: DM comum não vira megafone depois de enviada.
create or replace function public.falou_protect_dm_kind()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  NEW.from_uid := OLD.from_uid;
  NEW.to_uid := OLD.to_uid;
  NEW.kind := OLD.kind;
  NEW.megaphone_key := OLD.megaphone_key;
  NEW.created_at := OLD.created_at;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_dm_kind on public.direct_messages;
create trigger falou_protect_dm_kind
  before update on public.direct_messages
  for each row execute function public.falou_protect_dm_kind();

-- Envio amarrado ao débito confirmado: megaphone_begin ->
-- megaphone_send (confirma e entrega) numa chamada só do cliente
-- novo; megaphone_confirm antigo continua para cliente em transição,
-- mas DM em massa sem esta RPC cai no rate limit da 066.
create or replace function public.megaphone_send(
  p_key text, p_text text
)
returns table (sent integer, gold bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_wallet_uid();
  conf record;
  v_sent integer;
  v_gold bigint;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  if public.falou_room_banned(me) then
    raise exception 'Conta suspensa.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_text, ''))) < 1 then
    raise exception 'Megafone precisa de texto.';
  end if;
  -- Paralelo com a mesma chave serializa: a segunda chamada vê as
  -- DMs já entregues e devolve a contagem, sem duplicar (B7).
  perform pg_advisory_xact_lock(
    hashtext('fallou-megaphone-send-' || coalesce(p_key, '')));
  select * into conf from public.megaphone_confirm(p_key);
  if exists (select 1 from public.direct_messages d
              where d.megaphone_key = p_key) then
    select count(*)::integer into v_sent
      from public.direct_messages d where d.megaphone_key = p_key;
    return query select v_sent, conf.gold;
    return;
  end if;
  insert into public.direct_messages
    (from_uid, to_uid, text, kind, megaphone_key)
  select me, p.uid, left(trim(p_text), 500), 'megaphone', p_key
    from public.profiles p
   where p.uid <> me and p.uid <> 0 and p.registration_complete
     and not exists (select 1 from public.blocked_users b
                      where b.blocker_uid = p.uid
                        and b.blocked_uid = me)
   order by p.last_seen_at desc nulls last
   limit 200
  on conflict (megaphone_key, to_uid)
    where megaphone_key is not null do nothing;
  get diagnostics v_sent = row_count;
  select gold into v_gold from public.wallets where uid = me;
  return query select v_sent, coalesce(v_gold, conf.gold);
end;
$$;

revoke all on function public.megaphone_send(text, text)
  from public, anon;
grant execute on function public.megaphone_send(text, text)
  to authenticated;

-- ============ G. XP só por RPC com prova (V23) ============
create table if not exists public.xp_events (
  uid bigint not null references public.profiles (uid)
    on delete cascade on update cascade,
  day date not null,
  source text not null,
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now(),
  primary key (uid, day, source)
);
alter table public.xp_events enable row level security;

create or replace function public.falou_level_for_xp(p_xp bigint)
returns integer
language plpgsql
immutable
as $$
declare
  lvl integer := 1;
  xp bigint := greatest(coalesce(p_xp, 0), 0);
begin
  while lvl < 100 and xp >= 50::bigint * (lvl + 1) * lvl loop
    lvl := lvl + 1;
  end loop;
  return lvl;
end;
$$;

revoke all on function public.falou_level_for_xp(bigint)
  from public, anon, authenticated;

create or replace function public.xp_claim(p_source text)
returns table (xp integer, level integer, granted integer, duplicate boolean)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  today date := public.falou_today_sp();
  wanted integer;
  proven boolean := false;
  today_total integer;
  new_xp integer;
begin
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  wanted := case p_source
    when 'friends' then 20
    when 'party' then 30
    when 'tip-open' then 5
    when 'tip-live' then 10
    when 'tip-spend' then 50
    when 'checkin' then 10
    else null end;
  if wanted is null then
    raise exception 'Fonte de XP inválida ou sem prova no servidor.';
  end if;
  proven := case p_source
    when 'friends' then
      (select count(distinct d.to_uid) from public.direct_messages d
        where d.from_uid = me and d.to_uid not in (0, me)
          and d.kind = 'dm'
          and (d.created_at at time zone 'America/Sao_Paulo')::date
              = today) >= 5
    when 'party' then
      coalesce((select stage_seconds from public.room_presence_daily
                 where uid = me and day = today), 0) >= 60
    when 'tip-open' then true
    when 'tip-live' then
      coalesce((select room_seconds from public.room_presence_daily
                 where uid = me and day = today), 0) >= 300
    when 'tip-spend' then
      coalesce((select -sum(l.delta) from public.wallet_ledger l
                 where l.uid = me and l.currency = 'crystal'
                   and l.delta < 0
                   and (l.created_at at time zone 'America/Sao_Paulo')::date
                       = today), 0) >= 500
    when 'checkin' then
      exists (select 1 from public.gold_claims g
               where g.uid = me and g.claim_day = today
                 and g.source = 'checkin')
    else false end;
  if not proven then
    select p.xp into new_xp from public.profiles p where p.uid = me;
    return query select coalesce(new_xp, 0),
      public.falou_level_for_xp(coalesce(new_xp, 0)), 0, false;
    return;
  end if;
  select coalesce(sum(amount), 0) into today_total
    from public.xp_events where uid = me and day = today;
  if today_total >= 200 then
    select p.xp into new_xp from public.profiles p where p.uid = me;
    return query select coalesce(new_xp, 0),
      public.falou_level_for_xp(coalesce(new_xp, 0)), 0, false;
    return;
  end if;
  wanted := least(wanted, 200 - today_total);
  insert into public.xp_events (uid, day, source, amount)
  values (me, today, p_source, wanted)
  on conflict (uid, day, source) do nothing;
  get diagnostics today_total = row_count;
  if today_total = 0 then
    select p.xp into new_xp from public.profiles p where p.uid = me;
    return query select coalesce(new_xp, 0),
      public.falou_level_for_xp(coalesce(new_xp, 0)), 0, true;
    return;
  end if;
  update public.profiles
     set xp = least(coalesce(xp, 0) + wanted, 100000000),
         level = public.falou_level_for_xp(
           least(coalesce(xp, 0) + wanted, 100000000))
   where uid = me
   returning profiles.xp into new_xp;
  return query select new_xp, public.falou_level_for_xp(new_xp),
                      wanted, false;
end;
$$;

revoke all on function public.xp_claim(text) from public, anon;
grant execute on function public.xp_claim(text) to authenticated;

-- ============ H. Posse única em owned_items (V23) ============
-- Constelação exige baú resgatado, entrega ou posse — trocar de pet
-- não libera as 6. Quem resgatou antes ganha a linha de posse aqui.
insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
select w.uid, 'frame', w.frame_id, null, true
  from public.welcome_claims w
 where w.frame_id is not null
on conflict (uid, kind, item_id) do update
  set permanent = true, expires_at = null, updated_at = now();

-- Entrega de moldura do painel vira posse ao resgatar (RPC abaixo);
-- entrega antiga já resgatada também ganha posse com o prazo dela.
insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
select g.to_uid, 'frame', g.item_id,
       case when g.duration_days is null then null
            else g.created_at + make_interval(days => g.duration_days) end,
       g.duration_days is null
  from public.admin_grants g
 where g.kind = 'frame' and g.item_id is not null
   and g.claimed_at is not null
on conflict (uid, kind, item_id) do nothing;

-- Acessório legado conhecido vira posse permanente uma vez; depois a
-- tabela é somente-leitura (insert direto fecha).
insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
select a.uid, a.category, a.accessory_id, null, true
  from public.accessories_owned a
  join public.profiles p on p.uid = a.uid
 where public.falou_shop_catalog() ? (a.category || ':' || a.accessory_id)
on conflict (uid, kind, item_id) do nothing;

revoke insert, update, delete on public.accessories_owned
  from anon, authenticated;
drop policy if exists "accessories_owned insert"
  on public.accessories_owned;
create policy "accessories_owned insert" on public.accessories_owned
  for insert with check (false);
drop policy if exists "accessories_owned select"
  on public.accessories_owned;
create policy "accessories_owned select" on public.accessories_owned
  for select using (public.falou_my_uid() = uid);

create or replace function public.falou_frame_allowed(
  p_uid bigint, p_frame text, p_pet_id text, p_xp bigint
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
begin
  if p_frame is null or trim(p_frame) = '' then
    return true;
  end if;
  if p_frame = 'frame-oficial' then
    return p_uid = 1
        or public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  if p_frame like 'frame-constelacao-%' then
    return exists (
      select 1 from public.welcome_claims w
       where w.uid = p_uid and w.frame_id = p_frame
    ) or public.falou_panel_grant_valid(p_uid, p_frame)
      or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  if p_frame = any (panel_frames)
     or p_frame = any (shop_frames) then
    return public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  level_req := case p_frame
    when 'frame-purple' then 2
    when 'frame-gold' then 5
    when 'frame-rainbow' then 10
  end;
  if level_req is not null then
    return public.falou_level_for_xp(p_xp) >= level_req
        or public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- frame-hearts (ciclo local sem prova): continua vestível, limite
  -- documentado desde a 055; não é posse permanente nem moeda.
  if p_frame = 'frame-hearts' then
    return true;
  end if;
  return false;
end;
$$;

revoke all on function public.falou_frame_allowed(bigint, text, text, bigint)
  from public, anon, authenticated;

-- Trigger de mérito: XP/level diretos congelados (só xp_claim),
-- bolha e itens do pet só com posse, moldura pela regra acima.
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

-- Limpa resíduo vestido sem posse (moldura/bolha/pet).
update public.profiles
   set equipped_frame = null
 where equipped_frame is not null
   and not public.falou_frame_allowed(uid, equipped_frame, pet_id, xp);
update public.profiles
   set equipped_bubble = null
 where equipped_bubble is not null and equipped_bubble <> ''
   and not public.falou_owned_valid(uid, 'bubble', equipped_bubble);

-- Entrega do painel: leitura só minha/staff 1–3, resgate por RPC
-- (cristal continua por wallet_credit_server; moldura vira posse).
drop policy if exists "admin_grants select" on public.admin_grants;
create policy "admin_grants select" on public.admin_grants
  for select
  using (
    public.falou_my_uid() = to_uid
    or public.falou_is_verified_staff(3)
  );
revoke insert, update, delete on public.admin_grants
  from anon, authenticated;
drop policy if exists "admin_grants insert" on public.admin_grants;
create policy "admin_grants insert" on public.admin_grants
  for insert with check (false);
drop policy if exists "admin_grants update" on public.admin_grants;
create policy "admin_grants update" on public.admin_grants
  for update using (false) with check (false);

create or replace function public.admin_grant_claim(p_grant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  g public.admin_grants%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into g from public.admin_grants
   where id = p_grant_id for update;
  if not found or g.to_uid <> me then
    raise exception 'Entrega não encontrada.' using errcode = '42501';
  end if;
  if g.kind = 'frame' and g.item_id is not null then
    insert into public.owned_items
      (uid, kind, item_id, expires_at, permanent)
    values (
      me, 'frame', g.item_id,
      case when g.duration_days is null then null
           else greatest(now(),
                g.created_at + make_interval(days => g.duration_days)) end,
      g.duration_days is null)
    on conflict (uid, kind, item_id) do update
      set permanent = excluded.permanent
                      or public.owned_items.permanent,
          expires_at = case
            when excluded.permanent or public.owned_items.permanent
              then null
            else greatest(public.owned_items.expires_at,
                          excluded.expires_at) end,
          updated_at = now();
  end if;
  update public.admin_grants
     set claimed_at = coalesce(claimed_at, now())
   where id = p_grant_id;
  return true;
end;
$$;

revoke all on function public.admin_grant_claim(uuid) from public, anon;
grant execute on function public.admin_grant_claim(uuid)
  to authenticated;


-- ============ I. Patches do validador do Lote 5 ============
-- #11 renovação só de item vencido (owned.expires_at);
-- #16 megaphone_begin reserva/debita 500 ouros, cancel devolve.
-- (#12 check-in no teto está no gold_claim acima; #10 título de
-- sala 40 está na 062 e bio 140 na 061; #23 push confere bloqueio
-- em api/push.ts, UID 1 imune.)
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
  if public.falou_room_banned(me) then
    raise exception 'Conta suspensa.' using errcode = '42501';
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
  -- Reserva de verdade (validador lote5 #16): debita os 500 ouros
  -- já no begin, na mesma chave que o confirm usa — confirm não
  -- debita de novo, cancel devolve. Chave já reembolsada não reusa.
  if exists (select 1 from public.wallet_ledger l
              where l.idempotency_key = p_key || ':megaphone-refund') then
    update public.megaphone_sends set status = 'cancelled'
     where idempotency_key = p_key;
    raise exception 'Chave de megafone já usada — tente de novo.';
  end if;
  perform public.falou_wallet_apply(
    me, 'gold', -500, 'Megafone (reserva)', p_key || ':megaphone',
    'megaphone');
  select * into w from public.wallets where uid = me;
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
  if found and exists (select 1 from public.wallet_ledger l
                        where l.idempotency_key = p_key || ':megaphone'
                          and l.uid = me) then
    perform public.falou_wallet_apply(
      me, 'gold', 500, 'Megafone cancelado (reserva devolvida)',
      p_key || ':megaphone-refund', 'megaphone');
    select * into w from public.wallets where uid = me;
  end if;
  return query select 'cancelled'::text, w.gold;
end;
$$;
revoke all on function public.megaphone_cancel(text) from public;
revoke all on function public.megaphone_cancel(text) from anon;
grant execute on function public.megaphone_cancel(text) to authenticated;



-- ============ J. Pendências do Lote 2 (dinheiro) ============
-- test_recharge/task_cycle estão em wallet_credit_server acima;
-- prova de gold_claim/meta e presença em gift_send_server nas
-- seções B/E; check-in capped na seção B; megafone reservando
-- ouro na seção I. Aqui: backfill de posse do Convide para quem
-- abriu baú antes (validade conta da abertura; baú vencido não
-- ressuscita) e troca recusando no teto de ouro antes do débito.
insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
select ch.uid, item.kind, item.item_id,
       ch.opened_at + make_interval(days => item.days), false
  from public.invite_chests ch
  join (values
    (2, 'frame', 'frame-pulso-neon', 7),
    (4, 'entry', 'entry-meteoro', 7),
    (5, 'frame', 'frame-nevoa-galactica', 31)
  ) as item(chest, kind, item_id, days) on item.chest = ch.chest
 where ch.opened_at + make_interval(days => item.days) > now()
on conflict (uid, kind, item_id) do update
  set expires_at = greatest(public.owned_items.expires_at,
                            excluded.expires_at),
      updated_at = now();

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
  -- Teto de saldo de ouro: recusar ANTES do débito (lote2 A13),
  -- nunca debitar cristal e creditar 0 ouro.
  if w.gold + 70 > 10000000 then
    raise exception 'Ouros no limite máximo — gaste ouros antes de trocar.';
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


commit;
