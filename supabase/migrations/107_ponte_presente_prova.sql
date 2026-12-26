-- Fallou Chat Voice — migração 107 (ponte anti-forja de presente)
-- Renumerada de 105 para 107 em 2026-12-26: a 105 ficou com
-- expulsar/cooldown (ja publicado como arquivo) e a 106 com o
-- Dominó bot nao joga sozinho; logica sem mudanca, so o numero.
-- NÃO APLICADA. Exige janela do pai: fingerprint somente-leitura
-- (107_fingerprint_somente_leitura.sql) conferido, backup cifrado
-- fora da VM com restore provado e smoke com 2 aparelhos na mesma
-- janela do cliente. NÃO aplicar a 065 crua: a cadeia 061-079 nunca
-- entrou; esta ponte é reconciliada com o schema real pós-094/101.
--
-- Problema (relatório 2026-12-25): o débito é do servidor
-- (gift_send_server da 094), mas ele não devolve event_id e
-- gift_event_verify não existe em produção. Evento forjado no fio
-- anima presente não pago, inclusive o balão global.
--
-- O que a 107 faz, sem mudar preço nem regra de envio:
-- 1. gifts_log ganha gift_key = idempotency_key do débito no
--    wallet_ledger; cada destinatário tem uma linha provada.
-- 2. gift_send_server (corpo da 094, mesmas validações) passa a
--    devolver event_id/event_ids por destinatário + sala pública/
--    senha segundo o servidor. Repetição idempotente devolve a
--    MESMA prova, sem debitar de novo. Cliente atual já lê esses
--    campos (walletDecision.parseGiftProof); cliente antigo ignora.
-- 3. gift_event_verify(p_event_id) prova a cena: linha recente,
--    gift_key presente e débito correspondente no ledger (mesma
--    chave, presente, sala e destinatário no meta). Linha antiga
--    ou forjada sem débito NÃO prova. Sala privada/com senha não
--    vaza código (room_code null) e só participante lê a prova;
--    sala pública sem senha pode ser conferida por quem recebe o
--    balão global.
-- 4. Escrita direta em gifts_log fecha de novo (insert/update/
--    delete fora do security definer).
-- Rollback: 107_..._rollback.sql (volta o gift_send_server da 094
-- e apaga prova/coluna; rodar só com o cliente também revertido,
-- senão cena paga nova fica sem prova e não toca nos outros).

begin;

set local check_function_bodies = off;

-- ============ pré-condições: schema real, ou aborta ============
do $$
declare
  v_result text;
begin
  if to_regclass('public.gifts_log') is null
     or to_regclass('public.rooms') is null
     or to_regclass('public.room_members') is null
     or to_regclass('public.wallet_ledger') is null
     or to_regclass('public.wallets') is null then
    raise exception '107 aborta: tabela base ausente (gifts_log/rooms/room_members/wallet).';
  end if;
  if exists (
    select 1 from (values
      ('gifts_log','id'),('gifts_log','room_id'),('gifts_log','from_uid'),
      ('gifts_log','to_uid'),('gifts_log','gift_id'),('gifts_log','amount'),
      ('gifts_log','created_at'),
      ('rooms','id'),('rooms','code'),('rooms','owner_uid'),
      ('rooms','is_public'),('rooms','has_password'),
      ('room_members','room_id'),('room_members','uid'),
      ('wallet_ledger','uid'),('wallet_ledger','idempotency_key'),
      ('wallet_ledger','currency'),('wallet_ledger','reason_code'),
      ('wallet_ledger','ref'),('wallet_ledger','delta'),
      ('wallet_ledger','meta')
    ) as need(tbl, col)
    where not exists (
      select 1 from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = need.tbl
         and c.column_name = need.col)
  ) then
    raise exception '107 aborta: coluna esperada ausente — reconciliar com o fingerprint.';
  end if;
  if to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_wallet_uid()') is null
     or to_regprocedure('public.falou_wallet_client_key(bigint,text,text)') is null
     or to_regprocedure('public.falou_wallet_lock(bigint)') is null
     or to_regprocedure('public.falou_wallet_banned(bigint)') is null
     or to_regprocedure('public.falou_valid_uid(bigint)') is null
     or to_regprocedure('public.gift_send_server(uuid,text,integer,bigint[],text)') is null then
    raise exception '107 aborta: helper/gift_send_server da 094 ausente.';
  end if;
  select pg_get_function_result(
           'public.gift_send_server(uuid,text,integer,bigint[],text)'::regprocedure)
    into v_result;
  if position('duplicate boolean' in v_result) = 0 then
    raise exception '107 aborta: gift_send_server fora do formato 094/107: %', v_result;
  end if;
end;
$$;

-- ============ prova por destinatário ============
alter table public.gifts_log
  add column if not exists gift_key text;
create unique index if not exists gifts_log_gift_key_uidx
  on public.gifts_log (from_uid, gift_key, to_uid)
  where gift_key is not null;
create index if not exists gifts_log_created_idx
  on public.gifts_log (created_at desc);

-- Retorno muda (colunas novas): drop + create na mesma transação.
drop function if exists public.gift_send_server(uuid, text, integer, bigint[], text);
create or replace function public.gift_send_server(
  p_room_id uuid, p_gift_id text, p_qty integer,
  p_to_uids bigint[], p_key text
)
returns table (
  total bigint, crystals bigint,
  lucky_paid bigint, lucky_pending bigint, lucky_milestone integer,
  duplicate boolean,
  -- 107: prova por destinatário p/ gift_event_verify (cliente já lê
  -- event_id/event_ids/room_* em walletDecision.parseGiftProof).
  event_id uuid, event_ids jsonb,
  room_code text, room_is_public boolean, room_has_password boolean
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
  v_event_ids jsonb := '{}'::jsonb;
  v_first_event_id uuid;
  v_gift_log_id uuid;
  v_room_code text;
  v_room_public boolean;
  v_room_password boolean;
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
    -- 107: repetição idempotente devolve os mesmos event_ids.
    select coalesce(jsonb_object_agg(g.to_uid::text, g.id::text), '{}'::jsonb),
           (array_agg(g.id order by g.to_uid))[1]
      into v_event_ids, v_first_event_id
      from public.gifts_log g
     where g.from_uid = me and g.gift_key = v_key;
    if p_room_id is not null then
      select r.code, r.is_public, r.has_password
        into v_room_code, v_room_public, v_room_password
        from public.rooms r where r.id = p_room_id;
    end if;
    return query select -existing.delta, w.crystals, lucky_sum,
      coalesce((select pending from public.lucky_state where uid = me), 0),
      0, true, v_first_event_id, v_event_ids,
      case when v_room_public and not coalesce(v_room_password, false)
           then v_room_code else null end,
      v_room_public, v_room_password;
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
    select r.code, r.is_public, r.has_password
      into v_room_code, v_room_public, v_room_password
      from public.rooms r where r.id = p_room_id;
  end if;
  select * into r from public.falou_wallet_apply(
    me, 'crystal', -total_amount, 'gift', 'Presente: ' || gift_name,
    v_key, p_gift_id, me, recipients[1], v_meta);
  if p_room_id is not null then
    -- 107: uma linha provada por destinatário, amarrada à chave do
    -- débito (gift_key = idempotency_key do wallet_ledger). Sem
    -- gifts_log não há prova: recusa em vez de debitar sem cena
    -- verificável (a pré-condição da 107 já exige a tabela).
    if to_regclass('public.gifts_log') is null then
      raise exception 'Registro de presente indisponível: envio recusado sem débito.'
        using errcode = '42501';
    end if;
    foreach to_uid in array recipients loop
      insert into public.gifts_log
        (room_id, from_uid, to_uid, gift_id, amount, gift_key)
      values (p_room_id, me, to_uid, p_gift_id, price * p_qty, v_key)
      returning id into v_gift_log_id;
      v_event_ids := v_event_ids
        || jsonb_build_object(to_uid::text, v_gift_log_id::text);
      v_first_event_id := coalesce(v_first_event_id, v_gift_log_id);
    end loop;
  end if;
  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), v_key);
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        lk.paid, lk.pending, lk.milestone, false,
                        v_first_event_id, v_event_ids,
                        case when v_room_public
                              and not coalesce(v_room_password, false)
                             then v_room_code else null end,
                        v_room_public, v_room_password;
  else
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        0::bigint, 0::bigint, 0, false,
                        v_first_event_id, v_event_ids,
                        case when v_room_public
                              and not coalesce(v_room_password, false)
                             then v_room_code else null end,
                        v_room_public, v_room_password;
  end if;
end;
$$;

revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text)
  from public, anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text)
  to authenticated;

-- ============ gift_event_verify: cena só com débito provado ============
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
  if me is null then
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
       and g.gift_key is not null
       and g.created_at > now() - interval '10 minutes'
       -- O débito precisa existir e bater: mesma chave, presente,
       -- sala e destinatário. Linha sem débito não prova cena.
       and exists (
         select 1 from public.wallet_ledger l
          where l.uid = g.from_uid
            and l.idempotency_key = g.gift_key
            and l.currency = 'crystal'
            and l.reason_code = 'gift'
            and l.ref = g.gift_id
            and l.delta < 0
            and -l.delta >= g.amount
            and l.meta ->> 'gift_id' = g.gift_id
            and l.meta ->> 'room_id' = g.room_id::text
            and l.meta -> 'recipients' @> jsonb_build_array(g.to_uid)
       )
       and (
         me in (g.from_uid, g.to_uid)
         or r.owner_uid = me
         or exists (select 1 from public.room_members m
                     where m.room_id = g.room_id and m.uid = me)
         or (r.is_public and not r.has_password)
       );
end;
$$;
revoke all on function public.gift_event_verify(uuid) from public, anon;
grant execute on function public.gift_event_verify(uuid) to authenticated;

-- ============ escrita direta em gifts_log continua fechada ============
alter table public.gifts_log enable row level security;
drop policy if exists "gifts_log insert" on public.gifts_log;
drop policy if exists "public all gifts_log" on public.gifts_log;
revoke insert, update, delete on public.gifts_log from public, anon, authenticated;

-- ============ pós-checks ============
do $$
begin
  if to_regprocedure('public.gift_event_verify(uuid)') is null then
    raise exception '107 pós-check: gift_event_verify ausente.';
  end if;
  if has_function_privilege('anon', 'public.gift_event_verify(uuid)', 'execute') then
    raise exception '107 pós-check: anon executa gift_event_verify.';
  end if;
  if not has_function_privilege('authenticated', 'public.gift_event_verify(uuid)', 'execute') then
    raise exception '107 pós-check: authenticated não executa gift_event_verify.';
  end if;
  if has_table_privilege('authenticated', 'public.gifts_log', 'insert') then
    raise exception '107 pós-check: authenticated insere direto em gifts_log.';
  end if;
  if position('event_ids jsonb' in pg_get_function_result(
       'public.gift_send_server(uuid,text,integer,bigint[],text)'::regprocedure)) = 0 then
    raise exception '107 pós-check: gift_send_server sem event_ids.';
  end if;
end;
$$;

commit;
