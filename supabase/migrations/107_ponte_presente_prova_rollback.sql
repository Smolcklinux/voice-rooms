-- Rollback da 107 (ponte anti-forja de presente; renumerada
-- de 105 em 2026-12-26, logica sem mudanca).
-- Volta o gift_send_server EXATO da 094, apaga gift_event_verify e
-- a coluna gift_key (a ligação linha<->débito se perde: cena paga
-- antes do rollback não prova mais nada). Rodar SÓ junto com o
-- cliente revertido — com o cliente novo, presente sem prova não
-- toca cena/PK/balão nos outros aparelhos (fail-closed de propósito).
-- Débitos, saldos e gifts_log históricos NÃO são apagados.

begin;

set local check_function_bodies = off;

drop function if exists public.gift_event_verify(uuid);
drop function if exists public.gift_send_server(uuid, text, integer, bigint[], text);
create or replace function public.gift_send_server(
  p_room_id uuid, p_gift_id text, p_qty integer,
  p_to_uids bigint[], p_key text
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
  lucky_sum bigint;
  spent_basis bigint;
  wealth_level integer;
  to_uid bigint;
  v_key text;
  v_meta jsonb;
  v_room_ok boolean;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para enviar presente.'
      using errcode = '42501';
  end if;
  if public.falou_wallet_banned(me) then
    raise exception 'Conta suspensa: presente travado.' using errcode = '42501';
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
  select array_agg(distinct u) into recipients
    from unnest(coalesce(p_to_uids, '{}')) as u;
  if recipients is null or cardinality(recipients) < 1
     or cardinality(recipients) > 15
     or cardinality(recipients) <> cardinality(coalesce(p_to_uids, '{}')) then
    raise exception 'Destinatários inválidos.';
  end if;
  if exists (select 1 from unnest(recipients) as u
              where not public.falou_valid_uid(u) or u = me
                 or not exists (select 1 from public.profiles p where p.uid = u)) then
    raise exception 'Destinatário inválido.' using errcode = '42501';
  end if;
  v_key := public.falou_wallet_client_key(me, 'gift', p_key);
  total_amount := price::bigint * p_qty * cardinality(recipients);
  select jsonb_build_object(
           'room_id', p_room_id, 'gift_id', p_gift_id, 'qty', p_qty,
           'recipients', (select jsonb_agg(u order by u)
                            from unnest(recipients) as u),
           'total', total_amount) into v_meta;
  w := public.falou_wallet_lock(me);
  if w.uid is null then
    raise exception 'Carteira ainda não migrada para o servidor.';
  end if;
  select * into existing from public.wallet_ledger
   where uid = me and idempotency_key = v_key;
  if found then
    if existing.currency <> 'crystal'
       or existing.reason_code <> 'gift'
       or existing.ref is distinct from p_gift_id
       or coalesce(existing.requested_delta, existing.delta) <> -total_amount
       or coalesce(existing.meta, 'null'::jsonb) is distinct from v_meta then
      raise exception 'Chave de idempotência reutilizada com outro presente.';
    end if;
    select coalesce(sum(delta), 0) into lucky_sum from public.wallet_ledger
     where uid = me
       and idempotency_key in (v_key || ':lucky', v_key || ':pending');
    return query select -existing.delta, w.crystals, lucky_sum,
      coalesce((select pending from public.lucky_state where uid = me), 0),
      0, true;
    return;
  end if;
  if lock_level > 0 then
    select coalesce(-sum(delta), 0) into spent_basis
      from public.wallet_ledger
     where uid = me and currency = 'crystal' and delta < 0
       and reason_code = 'gift';
    -- SÓ ledger: gifts_log histórico era forjável por insert direto
    -- e não prova gasto; não conta para Aristocracia (bloqueador 5).
    wealth_level := 1;
    while spent_basis >= 50 * (wealth_level + 1) * wealth_level loop
      wealth_level := wealth_level + 1;
    end loop;
    if wealth_level < lock_level then
      raise exception 'Presente exclusivo: libera na Aristocracia nível %.', lock_level
        using errcode = '42501';
    end if;
  end if;
  if p_room_id is not null then
    -- Presente de sala só com sala+membros verificáveis no servidor.
    if to_regclass('public.rooms') is null
       or to_regclass('public.room_members') is null then
      raise exception 'Sala não verificável no servidor: presente de sala recusado.'
        using errcode = '42501';
    end if;
    execute 'select exists (select 1 from public.rooms r where r.id = $1 '
         || 'and (r.owner_uid = $2 or exists (select 1 from public.room_members m '
         || 'where m.room_id = r.id and m.uid = $2)) '
         || 'and not exists (select 1 from unnest($3::bigint[]) as u '
         || 'where u <> r.owner_uid and not exists '
         || '(select 1 from public.room_members m2 '
         || 'where m2.room_id = r.id and m2.uid = u)))'
      into v_room_ok using p_room_id, me, recipients;
    if not coalesce(v_room_ok, false) then
      raise exception 'Presente de sala recusado: sala inexistente ou participante fora da sala.'
        using errcode = '42501';
    end if;
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'crystal', -total_amount, 'gift', 'Presente: ' || gift_name,
    v_key, p_gift_id, me, recipients[1], v_meta);
  if p_room_id is not null and to_regclass('public.gifts_log') is not null then
    foreach to_uid in array recipients loop
      execute 'insert into public.gifts_log '
           || '(room_id, from_uid, to_uid, gift_id, amount) '
           || 'values ($1, $2, $3, $4, $5)'
        using p_room_id, me, to_uid, p_gift_id, price * p_qty;
    end loop;
  end if;
  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), v_key);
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

revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text)
  from public, anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text)
  to authenticated;

drop index if exists public.gifts_log_gift_key_uidx;
alter table public.gifts_log drop column if exists gift_key;

commit;
