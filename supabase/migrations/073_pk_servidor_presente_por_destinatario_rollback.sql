-- Rollback da 073 (PK no servidor + presente por destinatário).
-- NÃO aplicar junto com a 073. Voltar o cliente desta frente ANTES:
-- cliente novo sem a 073 só prova o primeiro destinatário de
-- presente múltiplo e o PK volta ao modo local (fail closed, mas a
-- cena dos demais destinatários some até o cliente voltar).
--
-- Honesto sobre o que se perde/reabre: o histórico de PKs do
-- servidor (room_pks) é APAGADO e o placar volta a ser a palavra do
-- aparelho autoridade (A3 reabre); gift_send_server volta a devolver
-- um event_id só e a verificação sem to_uid reabre o replay A2 para
-- cliente antigo. Só em emergência, com o Gabriel ciente.

begin;

set local check_function_bodies = off;

drop function if exists public.room_pk_finish(uuid);
drop function if exists public.room_pk_start(text, bigint, bigint, integer, text);
drop function if exists public.room_pk_score(uuid);
drop table if exists public.room_pks;

-- gift_send_server exatamente como na 065 (um event_id só).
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
                    where bl.room_id = room_row.id and bl.uid = u)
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

commit;
