-- Fallou Chat Voice — migração 073 (PK no servidor + presente
-- provado por destinatário)
-- Rode DEPOIS da 072 (cadeia 060→072; a 072 é da frente saco/roleta/economia e não toca PK nem gift_send_server), no SQL Editor do Supabase, e
-- ANTES de publicar o cliente novo desta frente. NÃO aplicar junto
-- com o rollback. Idempotente e transacional.
-- NÃO foi aplicada por esta entrega (só escrita local).
--
-- Fecha A2/A3 da auditoria PK/roleta/economia (2026-12-17):
-- A2 replay: gift_send_server devolvia UM event_id (primeira linha
--    do gifts_log) para vários destinatários e a verificação não
--    conferia to_uid — quem pagou 1 presente reenviava o mesmo
--    serverEventId para o capitão infinitas vezes e pontuava no PK.
--    Agora devolve também event_ids (mapa to_uid -> event_id, um por
--    linha/destinatário, inclusive no retry idempotente) e o cliente
--    carimba cada evento do fio com a prova DO destinatário e exige
--    to_uid no gift_event_verify. Replay do fio não cria linha nova
--    no gifts_log, então não pontua de novo (ver placar abaixo).
-- A3 placar forjável: o placar era a palavra do aparelho autoridade
--    (admin forjava até 50 milhões). A função órfã room_pk_score da
--    065 (ninguém chamava) ganha a forma completa: PK nasce e
--    encerra no servidor (room_pk_start/room_pk_finish, só
--    dono/admin/UID 1, capitães presentes, duração 5/10/20/30,
--    um PK ativo por sala) e room_pk_score(p_pk_id) DERIVA o placar
--    das linhas do gifts_log da sala na janela do PK — capitães,
--    momento de sorte x2 pelo created_at do servidor (fecha também
--    o M10: hora do ponto é a do débito, não a da chegada no
--    aparelho) e contribuidores. Cada linha conta uma vez só, por
--    construção da soma: idempotência por presente/evento.
--    A forma antiga room_pk_score(text, timestamptz) da 065 fica
--    como está (compatibilidade; já era derivada do servidor).
--
-- ORDEM OBRIGATÓRIA: aplicar esta 073 ANTES de publicar o cliente
-- novo. Cliente novo com servidor 065: presente para várias pessoas
-- só prova o primeiro destinatário (os demais ficam sem cena — fail
-- closed, sem débito novo) e o PK cai no modo local antigo quando a
-- RPC não existe. Cliente antigo com servidor 073: gift_send_server
-- devolve uma coluna a mais (event_ids), que o cliente antigo
-- ignora; PK antigo continua local até atualizar.
--
-- Limite honesto: PK sem serverPkId (servidor sem a 073, cliente
-- antigo) continua sendo brincadeira social com placar do aparelho
-- autoridade — nunca atrelar prêmio/item a ele. Com a 073, placar,
-- janela, capitães e vencedor são do servidor; o fio (PeerJS/
-- LiveKit) só anuncia que existe um PK e carrega nomes/punição de
-- exibição, que o cliente confere contra a resposta do servidor.

begin;

set local check_function_bodies = off;

-- ============ A. PK mora no servidor ============
create table if not exists public.room_pks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  authority_uid bigint not null,
  team_a_uid bigint not null,
  team_b_uid bigint not null,
  punishment text not null default '',
  duration_min integer not null check (duration_min in (5, 10, 20, 30)),
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  lucky_starts_at timestamptz not null,
  lucky_ends_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  check (team_a_uid <> team_b_uid),
  check (ends_at > started_at),
  check (lucky_ends_at >= lucky_starts_at)
);
alter table public.room_pks enable row level security;
-- Sem política: leitura/escrita só pelas RPCs abaixo (security definer).
revoke all on table public.room_pks from public, anon, authenticated;
create index if not exists room_pks_room_started_idx
  on public.room_pks (room_id, started_at desc);
-- Um PK ativo por sala, mesmo com dois admins tocando ao mesmo tempo.
create unique index if not exists room_pks_one_active_idx
  on public.room_pks (room_id) where finished_at is null;

-- Placar derivado do gifts_log (evolução da room_pk_score órfã da
-- 065): soma as linhas da sala para os capitães dentro da janela
-- [started_at, min(ends_at, finished_at)], x2 no momento de sorte
-- pelo created_at do servidor. Replay de evento do fio não insere
-- linha, logo não pontua; presente pago para outra pessoa tem
-- to_uid diferente e não entra; presente de outra sala tem room_id
-- diferente e não entra.
create or replace function public.room_pk_score(p_pk_id uuid)
returns table (
  pk_id uuid, room_code text,
  team_a_uid bigint, team_b_uid bigint,
  score_a bigint, score_b bigint, contributors jsonb,
  authority_uid bigint, punishment text, duration_min integer,
  started_at timestamptz, ends_at timestamptz,
  lucky_starts_at timestamptz, lucky_ends_at timestamptz,
  finished boolean, winner text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  pk public.room_pks%rowtype;
  v_room_code text;
  v_score_a bigint;
  v_score_b bigint;
  v_contributors jsonb;
  v_finished boolean;
begin
  select * into pk from public.room_pks where id = p_pk_id;
  if me is null or not public.falou_is_complete(me) or not found
     or not public.falou_room_can_read(me, pk.room_id) then
    raise exception 'Você não pode ler este PK.' using errcode = '42501';
  end if;
  select r.code into v_room_code from public.rooms r where r.id = pk.room_id;
  v_finished := pk.finished_at is not null or now() >= pk.ends_at;
  select
    coalesce(sum(case when g.to_uid = pk.team_a_uid then pts end), 0)::bigint,
    coalesce(sum(case when g.to_uid = pk.team_b_uid then pts end), 0)::bigint
    into v_score_a, v_score_b
    from (
      select gl.to_uid,
             gl.amount::bigint * case
               when gl.created_at >= pk.lucky_starts_at
                and gl.created_at < pk.lucky_ends_at then 2 else 1 end as pts
        from public.gifts_log gl
       where gl.room_id = pk.room_id
         and gl.to_uid in (pk.team_a_uid, pk.team_b_uid)
         and gl.created_at >= pk.started_at
         and gl.created_at <= least(pk.ends_at,
                                     coalesce(pk.finished_at, pk.ends_at))
    ) g;
  select coalesce(jsonb_agg(c order by c.points desc), '[]'::jsonb)
    into v_contributors
    from (
      select gl.from_uid as uid,
             coalesce(p.display_name, 'Usuário') as name,
             case when gl.to_uid = pk.team_a_uid then 'a' else 'b' end as team,
             sum(gl.amount::bigint * case
                   when gl.created_at >= pk.lucky_starts_at
                    and gl.created_at < pk.lucky_ends_at then 2 else 1 end)::bigint as points
        from public.gifts_log gl
        left join public.profiles p on p.uid = gl.from_uid
       where gl.room_id = pk.room_id
         and gl.to_uid in (pk.team_a_uid, pk.team_b_uid)
         and gl.created_at >= pk.started_at
         and gl.created_at <= least(pk.ends_at,
                                     coalesce(pk.finished_at, pk.ends_at))
       group by gl.from_uid, p.display_name,
                case when gl.to_uid = pk.team_a_uid then 'a' else 'b' end
       order by points desc
       limit 20
    ) c;
  return query select
    pk.id, v_room_code, pk.team_a_uid, pk.team_b_uid,
    v_score_a, v_score_b, v_contributors,
    pk.authority_uid, pk.punishment, pk.duration_min,
    pk.started_at, pk.ends_at, pk.lucky_starts_at, pk.lucky_ends_at,
    v_finished,
    case when not v_finished then null
         when v_score_a = v_score_b then 'draw'
         when v_score_a > v_score_b then 'a' else 'b' end;
end;
$$;
revoke all on function public.room_pk_score(uuid) from public, anon;
grant execute on function public.room_pk_score(uuid) to authenticated;

-- Nascer o PK: só dono/admin da sala/UID 1 (falou_room_is_admin da
-- 063), capitães completos e presentes na sala, duração do catálogo
-- da tela. A janela e o momento de sorte são do relógio do servidor.
create or replace function public.room_pk_start(
  p_code text,
  p_team_a_uid bigint,
  p_team_b_uid bigint,
  p_duration_min integer,
  p_punishment text
)
returns table (
  pk_id uuid, room_code text,
  team_a_uid bigint, team_b_uid bigint,
  score_a bigint, score_b bigint, contributors jsonb,
  authority_uid bigint, punishment text, duration_min integer,
  started_at timestamptz, ends_at timestamptz,
  lucky_starts_at timestamptz, lucky_ends_at timestamptz,
  finished boolean, winner text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  v_started timestamptz := now();
  v_ends timestamptz;
  v_lucky_start timestamptz;
  v_id uuid;
begin
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if not found or not public.falou_room_can_read(me, r.id)
     or not public.falou_room_is_admin(r.id, me) then
    raise exception 'Só o dono ou admin da sala inicia o PK.'
      using errcode = '42501';
  end if;
  if p_duration_min is null or p_duration_min not in (5, 10, 20, 30) then
    raise exception 'Duração de PK inválida.' using errcode = '42501';
  end if;
  if p_team_a_uid is null or p_team_b_uid is null
     or p_team_a_uid = p_team_b_uid
     or not public.falou_valid_uid(p_team_a_uid)
     or not public.falou_valid_uid(p_team_b_uid)
     or not public.falou_is_complete(p_team_a_uid)
     or not public.falou_is_complete(p_team_b_uid) then
    raise exception 'Escolha dois capitães diferentes.' using errcode = '42501';
  end if;
  -- Capitão precisa estar na sala agora (presença de 5 min: o
  -- presente da 065 exige 90 s, então capitão fora disso nem
  -- receberia ponto; a folga aqui só evita recusar por heartbeat).
  if exists (
    select 1 from unnest(array[p_team_a_uid, p_team_b_uid]) as u
     where public.falou_room_banned(u)
        or exists (select 1 from public.room_blacklist bl
                    where bl.room_id = r.id and bl.uid = u
                        and (bl.banned_until is null or bl.banned_until > now()))
        or not exists (select 1 from public.room_members m
                        where m.room_id = r.id and m.uid = u
                          and m.last_seen_at > now() - interval '5 minutes')
  ) then
    raise exception 'Os capitães precisam estar na sala agora.'
      using errcode = '42501';
  end if;
  -- PK vencido sem encerramento fecha sozinho antes de abrir outro.
  update public.room_pks
     set finished_at = ends_at
   where room_id = r.id and finished_at is null and ends_at <= now();
  if exists (select 1 from public.room_pks
              where room_id = r.id and finished_at is null) then
    raise exception 'Já existe um PK em andamento nesta sala.'
      using errcode = '42501';
  end if;
  v_ends := v_started + make_interval(mins => p_duration_min);
  v_lucky_start := v_started
    + make_interval(secs => round(p_duration_min * 60 * 0.6)::integer);
  begin
    insert into public.room_pks (
      room_id, authority_uid, team_a_uid, team_b_uid, punishment,
      duration_min, started_at, ends_at, lucky_starts_at, lucky_ends_at)
    values (
      r.id, me, p_team_a_uid, p_team_b_uid,
      left(coalesce(p_punishment, ''), 80),
      p_duration_min, v_started, v_ends, v_lucky_start,
      least(v_lucky_start + interval '30 seconds', v_ends))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Já existe um PK em andamento nesta sala.'
      using errcode = '42501';
  end;
  return query select * from public.room_pk_score(v_id);
end;
$$;
revoke all on function public.room_pk_start(text, bigint, bigint, integer, text)
  from public, anon;
grant execute on function public.room_pk_start(text, bigint, bigint, integer, text)
  to authenticated;

-- Encerrar: autoridade/dono/admin a qualquer hora (finished_at =
-- agora, presente depois disso não pontua); depois do horário,
-- qualquer pessoa que pode ler a sala fecha (finished_at = ends_at,
-- idempotente). O vencedor sai do placar derivado, nunca do cliente.
create or replace function public.room_pk_finish(p_pk_id uuid)
returns table (
  pk_id uuid, room_code text,
  team_a_uid bigint, team_b_uid bigint,
  score_a bigint, score_b bigint, contributors jsonb,
  authority_uid bigint, punishment text, duration_min integer,
  started_at timestamptz, ends_at timestamptz,
  lucky_starts_at timestamptz, lucky_ends_at timestamptz,
  finished boolean, winner text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  pk public.room_pks%rowtype;
begin
  select * into pk from public.room_pks where id = p_pk_id for update;
  if me is null or not public.falou_is_complete(me) or not found
     or not public.falou_room_can_read(me, pk.room_id) then
    raise exception 'Você não pode encerrar este PK.' using errcode = '42501';
  end if;
  if pk.finished_at is null then
    if now() >= pk.ends_at then
      update public.room_pks set finished_at = pk.ends_at where id = pk.id;
    elsif pk.authority_uid = me
       or public.falou_room_is_admin(pk.room_id, me) then
      update public.room_pks set finished_at = now() where id = pk.id;
    else
      raise exception 'Só quem iniciou o PK ou o dono/admin encerra antes do horário.'
        using errcode = '42501';
    end if;
  end if;
  return query select * from public.room_pk_score(pk.id);
end;
$$;
revoke all on function public.room_pk_finish(uuid) from public, anon;
grant execute on function public.room_pk_finish(uuid) to authenticated;

-- ============ B. Presente provado por destinatário ============
-- Corpo idêntico ao gift_send_server da 065, exceto: devolve também
-- event_ids (to_uid -> event_id de CADA linha do gifts_log, no envio
-- novo e no retry idempotente) e a busca da prova é amarrada ao
-- remetente (from_uid = me). Débito, catálogo, presença, Lucky e
-- idempotência não mudam.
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
  room_is_public boolean, room_has_password boolean,
  event_ids jsonb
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
  v_event_ids jsonb;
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
     where g.idempotency_key = p_key and g.from_uid = me
     order by g.created_at, g.id limit 1;
    select coalesce(jsonb_object_agg(g.to_uid::text, g.id), '{}'::jsonb)
      into v_event_ids
      from public.gifts_log g
     where g.idempotency_key = p_key and g.from_uid = me;
    return query select -existing.delta, w.crystals,
                        coalesce(lucky_paid_retry, 0),
                        coalesce((select pending from public.lucky_state where uid = me), 0),
                        0, true, v_event, room_row.code,
                        room_row.is_public, room_row.has_password,
                        v_event_ids;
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
   where g.idempotency_key = p_key and g.from_uid = me
   order by g.created_at, g.id limit 1;
  select coalesce(jsonb_object_agg(g.to_uid::text, g.id), '{}'::jsonb)
    into v_event_ids
    from public.gifts_log g
   where g.idempotency_key = p_key and g.from_uid = me;

  if is_lucky then
    select * into lk from public.falou_lucky_register(
      me, p_gift_id, price, p_qty * cardinality(recipients), p_key);
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        lk.paid, lk.pending, lk.milestone, false,
                        v_event, room_row.code,
                        room_row.is_public, room_row.has_password,
                        v_event_ids;
  else
    select * into w from public.wallets where uid = me;
    return query select total_amount, w.crystals,
                        0::bigint, 0::bigint, 0, false,
                        v_event, room_row.code,
                        room_row.is_public, room_row.has_password,
                        v_event_ids;
  end if;
end;
$$;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from public;
revoke all on function public.gift_send_server(uuid, text, integer, bigint[], text) from anon;
grant execute on function public.gift_send_server(uuid, text, integer, bigint[], text) to authenticated;

commit;
