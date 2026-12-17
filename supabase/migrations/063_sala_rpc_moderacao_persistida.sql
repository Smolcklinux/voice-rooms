-- Fallou Chat Voice — migração 063 (sala: moderação persistida e
-- RPCs de entrada/cadeira/convite/chat) — ADITIVA.
-- Rode DEPOIS da 062. NÃO aplicar junto com o rollback.
-- Idempotente e transacional.
--
-- Fecha a base de V03/V08/V09/V10/V17: o estado que hoje vive só no
-- fio/aparelho (admin de sala, lista negra, mute, tranca de cadeira,
-- só-convidados) passa a morar no banco, e entrada/cadeira/convite/
-- chat ganham RPC que confere tudo no servidor. A leitura mínima e
-- o fechamento da escrita direta são a 064, DEPOIS de o cliente
-- publicar usando estas RPCs — inverter quebra sala/chat/presença.
--
-- CONTRATO DO CLIENTE: entrar = room_join(código) (depois do PIN,
-- se houver); presença = room_heartbeat a cada ~15s; subir =
-- room_seat_take; descer = room_seat_leave; sair = room_leave;
-- chat = room_chat_send; convites/pedidos pelas RPCs daqui;
-- dono configura cadeiras/só-convidados por room_settings_set e
-- tranca por room_seat_lock_set. Token de voz continua na API,
-- que passa a conferir as mesmas tabelas.
-- Moderação persistida (cliente chama, fio/local é o fallback
-- pré-063): room_admin_set (só dono/UID 1 nomeia), room_mute_set
-- e room_blacklist_set (dono/admin/UID 1; UID 1 e dono protegidos).
-- SEMÂNTICA DO SILENCIAR (decisão registrada): silenciar é SÓ o
-- microfone — a pessoa FICA na cadeira, pode continuar no chat e
-- voltar a sentar; quem trava a publicação é o token de voz
-- (sentado e não mutado publica). Descer, expulsar e banir são
-- ações separadas (room_stage_remove / room_blacklist_set), então
-- room_mute_set NÃO desce ninguém e room_seat_take/room_chat_send
-- NÃO barram mutado. p_minutes: null = desmutar, 0 = até desmutar
-- (muted_until null), 1..10080 = prazo. Lista negra tem prazo
-- opcional (banned_until; p_hours null/0 = até desbanir) para o
-- "Banir 24h" da tela não virar banimento permanente invisível.
-- Rollback: 063_..._rollback.sql (tabelas novas saem; moderação
-- persistida se perde — dito lá).

begin;

set local check_function_bodies = off;

-- ============ A. Estado da sala no banco ============
alter table public.rooms
  add column if not exists seat_count integer not null default 15;
alter table public.rooms
  add column if not exists stage_invite_only boolean not null default false;
alter table public.room_members
  add column if not exists last_seen_at timestamptz not null default now();
alter table public.room_members
  add column if not exists joined_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'rooms_seat_count_check') then
    alter table public.rooms
      add constraint rooms_seat_count_check
      check (seat_count in (4, 8, 12, 15));
  end if;
end;
$$;

create table if not exists public.room_admins (
  room_id uuid not null references public.rooms (id) on delete cascade,
  uid bigint not null references public.profiles (uid)
    on delete cascade on update cascade,
  granted_by bigint not null,
  created_at timestamptz not null default now(),
  primary key (room_id, uid)
);
alter table public.room_admins enable row level security;

create table if not exists public.room_blacklist (
  room_id uuid not null references public.rooms (id) on delete cascade,
  uid bigint not null references public.profiles (uid)
    on delete cascade on update cascade,
  banned_by bigint not null,
  -- null = até desbanir; com prazo, vencido não barra mais (a
  -- linha velha some no próximo ban/desban da mesma pessoa).
  banned_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (room_id, uid)
);
alter table public.room_blacklist
  add column if not exists banned_until timestamptz;
alter table public.room_blacklist enable row level security;

create table if not exists public.room_mutes (
  room_id uuid not null references public.rooms (id) on delete cascade,
  uid bigint not null references public.profiles (uid)
    on delete cascade on update cascade,
  muted_by bigint not null,
  muted_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (room_id, uid)
);
alter table public.room_mutes enable row level security;

create table if not exists public.room_seat_locks (
  room_id uuid not null references public.rooms (id) on delete cascade,
  seat integer not null check (seat between 0 and 14),
  locked_by bigint not null,
  created_at timestamptz not null default now(),
  primary key (room_id, seat)
);
alter table public.room_seat_locks enable row level security;

-- Tempo de sala/palco por dia: prova das tarefas (065), sem confiar
-- no relógio do cliente (delta entre heartbeats, teto de 30s).
create table if not exists public.room_presence_daily (
  uid bigint not null references public.profiles (uid)
    on delete cascade on update cascade,
  day date not null,
  room_seconds integer not null default 0 check (room_seconds >= 0),
  stage_seconds integer not null default 0 check (stage_seconds >= 0),
  -- Último crédito de tempo (qualquer sala): presença paralela em
  -- várias salas NÃO soma em paralelo (B7) — o heartbeat credita
  -- só o tempo de parede desde o último crédito do usuário.
  last_credited_at timestamptz,
  last_stage_credited_at timestamptz,
  primary key (uid, day)
);
alter table public.room_presence_daily
  add column if not exists last_credited_at timestamptz;
alter table public.room_presence_daily
  add column if not exists last_stage_credited_at timestamptz;
alter table public.room_presence_daily enable row level security;

-- Uma cadeira, uma pessoa: limpa duplicado velho (fica o mais
-- recente) e trava com índice único parcial.
update public.room_members m
   set seat = null, is_speaker = false
 where m.seat is not null
   and exists (
     select 1 from public.room_members o
      where o.room_id = m.room_id and o.seat = m.seat
        and (o.last_seen_at > m.last_seen_at
             or (o.last_seen_at = m.last_seen_at and o.id > m.id))
   );
create unique index if not exists room_members_seat_uidx
  on public.room_members (room_id, seat) where seat is not null;
create index if not exists room_members_room_fresh_idx
  on public.room_members (room_id, last_seen_at desc);

-- ============ B. Ajudantes de acesso ============
create or replace function public.falou_room_pass_valid(
  p_uid bigint, p_code text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_password_grants g
     where g.uid = p_uid and g.room_code = upper(p_code)
       and g.expires_at > now()
  );
$$;

create or replace function public.falou_room_invited(
  p_uid bigint, p_code text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_invites i
     where i.to_uid = p_uid
       and i.room_code = upper(p_code)
       and i.status in ('pending', 'accepted')
       and i.created_at > now() - interval '7 days'
  );
$$;

create or replace function public.falou_room_is_admin(
  p_room_id uuid, p_uid bigint
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid = 1
      or exists (select 1 from public.rooms r
                  where r.id = p_room_id and r.owner_uid = p_uid)
      or exists (select 1 from public.room_admins a
                  where a.room_id = p_room_id and a.uid = p_uid);
$$;

create or replace function public.falou_room_banned(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid <> 1 and exists (
    select 1 from public.profiles p
     where p.uid = p_uid
       and p.banned_at is not null
       and (p.banned_until is null or p.banned_until > now())
  );
$$;

-- Pode entrar nesta sala? (completo, sem ban/lista negra/bloqueio do
-- dono, pública ou convidado, PIN conferido se houver senha)
create or replace function public.falou_room_can_enter(
  p_uid bigint, p_room_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
begin
  select * into r from public.rooms where id = p_room_id;
  if not found or p_uid is null then
    return false;
  end if;
  if p_uid = 1 or r.owner_uid = p_uid then
    return true;
  end if;
  if not public.falou_is_complete(p_uid)
     or public.falou_room_banned(p_uid) then
    return false;
  end if;
  if exists (select 1 from public.room_blacklist b
              where b.room_id = r.id and b.uid = p_uid
                and (b.banned_until is null
                     or b.banned_until > now())) then
    return false;
  end if;
  if exists (select 1 from public.blocked_users b
              where b.blocker_uid = r.owner_uid
                and b.blocked_uid = p_uid) then
    return false;
  end if;
  -- Presença velha expira sem cron (B7): linha de membro só vale
  -- como prova de entrada por 5 minutos (mesma janela da limpeza);
  -- depois disso, sala privada pede convite válido de novo.
  if not r.is_public
     and not public.falou_room_invited(p_uid, r.code)
     and not exists (select 1 from public.room_members m
                      where m.room_id = r.id and m.uid = p_uid
                        and m.last_seen_at
                            > now() - interval '5 minutes') then
    return false;
  end if;
  if r.has_password
     and not public.falou_room_pass_valid(p_uid, r.code) then
    return false;
  end if;
  return true;
end;
$$;

-- Pode ler o conteúdo (chat/presença/presentes) desta sala?
create or replace function public.falou_room_can_read(
  p_uid bigint, p_room_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
begin
  select * into r from public.rooms where id = p_room_id;
  if not found or p_uid is null then
    return false;
  end if;
  if p_uid = 1 or r.owner_uid = p_uid
     or public.falou_is_verified_staff(3) then
    return true;
  end if;
  if exists (select 1 from public.room_blacklist b
              where b.room_id = r.id and b.uid = p_uid
                and (b.banned_until is null
                     or b.banned_until > now())) then
    return false;
  end if;
  if r.has_password
     and not public.falou_room_pass_valid(p_uid, r.code) then
    return false;
  end if;
  if r.is_public then
    return public.falou_is_complete(p_uid);
  end if;
  -- Idem na leitura: membro com presença vencida (> 5 min sem
  -- heartbeat) não lê sala privada para sempre sem cron (B7).
  return exists (select 1 from public.room_members m
                  where m.room_id = r.id and m.uid = p_uid
                    and m.last_seen_at
                        > now() - interval '5 minutes')
      or public.falou_room_invited(p_uid, r.code);
end;
$$;

-- B4 (validador Lote 6): ajudante que recebe p_uid arbitrário é
-- ORÁCULO se anon/authenticated puder executar ("UID X tem passe/
-- convite/admin/leitura da sala Y?"). Todos os ajudantes com p_uid
-- são INTERNOS (sem EXECUTE para anon/authenticated/public; só
-- função security definer do servidor chama). Política RLS usa os
-- wrappers falou_my_room_* abaixo, sem parâmetro de UID: respondem
-- só sobre a PRÓPRIA sessão (falou_my_uid() dentro).
revoke all on function public.falou_room_pass_valid(bigint, text)
  from public, anon, authenticated;
revoke all on function public.falou_room_invited(bigint, text)
  from public, anon, authenticated;
revoke all on function public.falou_room_is_admin(uuid, bigint)
  from public, anon, authenticated;
revoke all on function public.falou_room_banned(bigint)
  from public, anon, authenticated;
revoke all on function public.falou_room_can_enter(bigint, uuid)
  from public, anon, authenticated;
revoke all on function public.falou_room_can_read(bigint, uuid)
  from public, anon, authenticated;

create or replace function public.falou_my_room_pass_valid(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_my_uid() is not null
     and public.falou_room_pass_valid(public.falou_my_uid(), p_code);
$$;

create or replace function public.falou_my_room_invited(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_my_uid() is not null
     and public.falou_room_invited(public.falou_my_uid(), p_code);
$$;

create or replace function public.falou_my_room_is_admin(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_my_uid() is not null
     and public.falou_room_is_admin(p_room_id, public.falou_my_uid());
$$;

create or replace function public.falou_my_room_can_read(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.falou_my_uid() is not null
     and public.falou_room_can_read(public.falou_my_uid(), p_room_id);
$$;

-- Wrapper da própria sessão pode executar em política RLS: anon
-- (sem UID vinculado) recebe sempre false, sem oráculo sobre
-- terceiro.
revoke all on function public.falou_my_room_pass_valid(text) from public;
grant execute on function public.falou_my_room_pass_valid(text)
  to anon, authenticated;
revoke all on function public.falou_my_room_invited(text) from public;
grant execute on function public.falou_my_room_invited(text)
  to anon, authenticated;
revoke all on function public.falou_my_room_is_admin(uuid) from public;
grant execute on function public.falou_my_room_is_admin(uuid)
  to anon, authenticated;
revoke all on function public.falou_my_room_can_read(uuid) from public;
grant execute on function public.falou_my_room_can_read(uuid)
  to anon, authenticated;

-- ============ C. Listagem mínima e busca por código ============
create or replace function public.room_list_public(p_limit integer default 100)
returns table (
  id uuid, code text, title text, theme text, language text,
  vibe text, is_public boolean, has_password boolean,
  cover_url text, welcome_message text, seat_count integer,
  owner_uid bigint, owner_name text, owner_avatar_url text,
  member_count integer, created_at timestamptz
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
    select r.id, r.code, r.title, r.theme, r.language, r.vibe,
           r.is_public, r.has_password, r.cover_url,
           r.welcome_message, r.seat_count, r.owner_uid,
           p.display_name, p.avatar_url,
           (select count(*)::integer from public.room_members m
             where m.room_id = r.id
               and m.last_seen_at > now() - interval '90 seconds'),
           r.created_at
      from public.rooms r
      join public.profiles p on p.uid = r.owner_uid
     where r.is_public and p.registration_complete
     order by r.created_at desc
     limit least(greatest(coalesce(p_limit, 100), 1), 100);
end;
$$;

revoke all on function public.room_list_public(integer) from public, anon;
grant execute on function public.room_list_public(integer) to authenticated;

-- Busca por código para o portão de entrada: sala pública devolve o
-- mínimo (inclusive cadeado); privada só para dono/convidado/membro.
create or replace function public.room_get_by_code(p_code text)
returns table (
  id uuid, code text, title text, theme text, language text,
  vibe text, is_public boolean, has_password boolean,
  cover_url text, welcome_message text, seat_count integer,
  stage_invite_only boolean, owner_uid bigint, owner_name text,
  owner_avatar_url text, member_count integer, can_enter boolean
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if not found then
    return;
  end if;
  if not r.is_public and r.owner_uid <> me and me <> 1
     and not public.falou_room_invited(me, r.code)
     and not exists (select 1 from public.room_members m
                      where m.room_id = r.id and m.uid = me
                        and m.last_seen_at
                            > now() - interval '5 minutes') then
    return; -- privada alheia nem confirma que existe
  end if;
  return query
    select r.id, r.code, r.title, r.theme, r.language, r.vibe,
           r.is_public, r.has_password, r.cover_url,
           r.welcome_message, r.seat_count, r.stage_invite_only,
           r.owner_uid, p.display_name, p.avatar_url,
           (select count(*)::integer from public.room_members m
             where m.room_id = r.id
               and m.last_seen_at > now() - interval '90 seconds'),
           public.falou_room_can_enter(me, r.id)
      from public.profiles p where p.uid = r.owner_uid;
end;
$$;

revoke all on function public.room_get_by_code(text) from public, anon;
grant execute on function public.room_get_by_code(text) to authenticated;

-- Totais de presentes só de sala pública (filtro Riqueza/nivel).
create or replace function public.room_gift_totals_public()
returns table (room_id uuid, total bigint, gift_count bigint)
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
    select g.room_id, coalesce(sum(g.amount), 0)::bigint,
           count(*)::bigint
      from public.gifts_log g
      join public.rooms r on r.id = g.room_id
     where r.is_public and not r.has_password
     group by g.room_id;
end;
$$;

revoke all on function public.room_gift_totals_public() from public, anon;
grant execute on function public.room_gift_totals_public()
  to authenticated;

-- ============ D. Entrar, presença, sair ============
create or replace function public.room_join(p_code text)
returns table (room_id uuid, code text, seat integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  my_name text;
  my_seat integer;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if not found then
    raise exception 'Sala não encontrada.';
  end if;
  if not public.falou_room_can_enter(me, r.id) then
    raise exception 'Você não pode entrar nesta sala agora.'
      using errcode = '42501';
  end if;
  select display_name into my_name from public.profiles where uid = me;
  insert into public.room_members (room_id, uid, display_name, last_seen_at)
  values (r.id, me, coalesce(my_name, 'Convidado'), now())
  on conflict (room_id, uid) do update
    set display_name = excluded.display_name,
        -- Reentrada após > 5 min fora é entrada NOVA (joined_at
        -- renova; é o fato que o push de entrada deduplica, B7).
        joined_at = case
          when public.room_members.last_seen_at
               <= now() - interval '5 minutes' then now()
          else public.room_members.joined_at end,
        last_seen_at = now()
  returning room_members.seat into my_seat;
  return query select r.id, r.code, my_seat;
end;
$$;

revoke all on function public.room_join(text) from public, anon;
grant execute on function public.room_join(text) to authenticated;

create or replace function public.room_heartbeat(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  m public.room_members%rowtype;
  d public.room_presence_daily%rowtype;
  delta integer;
  stage_delta integer;
begin
  if me is null then
    return false;
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if not found or not public.falou_room_can_enter(me, r.id) then
    return false;
  end if;
  -- Serializa heartbeats do mesmo usuário: salas em paralelo não
  -- creditam o mesmo tempo de parede várias vezes (B7).
  perform pg_advisory_xact_lock(
    hashtext('fallou-heartbeat-' || me::text));
  select * into m from public.room_members
   where room_id = r.id and uid = me for update;
  if not found then
    return false;
  end if;
  insert into public.room_presence_daily (uid, day)
  values (me, public.falou_today_sp())
  on conflict (uid, day) do nothing;
  select * into d from public.room_presence_daily
   where uid = me and day = public.falou_today_sp() for update;
  -- Crédito = tempo de parede desde o MAIOR marco entre o último
  -- heartbeat DESTA sala e o último crédito em QUALQUER sala
  -- (teto de 30s por heartbeat). Palco tem marco próprio, também
  -- global: sentado em N salas, stage_seconds anda no relógio.
  delta := least(30, greatest(0, extract(epoch from
    (now() - greatest(m.last_seen_at,
                      coalesce(d.last_credited_at, m.last_seen_at))
    ))::integer));
  stage_delta := case when m.seat is null then 0
    else least(30, greatest(0, extract(epoch from
      (now() - greatest(m.last_seen_at,
                        coalesce(d.last_stage_credited_at,
                                 m.last_seen_at))
      ))::integer)) end;
  update public.room_members set last_seen_at = now()
   where room_id = r.id and uid = me;
  update public.room_presence_daily
     set room_seconds = least(86400, room_seconds + delta),
         stage_seconds = least(86400, stage_seconds + stage_delta),
         last_credited_at = case when delta > 0 then now()
                                 else last_credited_at end,
         last_stage_credited_at = case when stage_delta > 0 then now()
                                       else last_stage_credited_at end
   where uid = me and day = public.falou_today_sp();
  return true;
end;
$$;

revoke all on function public.room_heartbeat(text) from public, anon;
grant execute on function public.room_heartbeat(text) to authenticated;

create or replace function public.room_leave(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  v_count integer;
begin
  if me is null then
    return false;
  end if;
  delete from public.room_members m
   using public.rooms r
   where m.room_id = r.id and m.uid = me
     and r.code = upper(trim(coalesce(p_code, '')));
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.room_leave(text) from public, anon;
grant execute on function public.room_leave(text) to authenticated;

-- Limpeza de presença velha (agendar junto da limpeza de stories).
create or replace function public.cleanup_stale_room_members()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  delete from public.room_members
   where last_seen_at <= now() - interval '5 minutes';
  get diagnostics v_count = row_count;
  delete from public.messages
   where created_at <= now() - interval '15 minutes';
  return v_count;
end;
$$;

revoke all on function public.cleanup_stale_room_members()
  from public, anon, authenticated;
grant execute on function public.cleanup_stale_room_members()
  to service_role;

-- ============ E. Cadeira por regra (V08) ============
create or replace function public.room_seat_take(
  p_code text, p_seat integer
)
returns table (room_id uuid, seat integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  invited boolean;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, ''))) for update;
  if not found then
    raise exception 'Sala não encontrada.';
  end if;
  if p_seat is null or p_seat < 0 or p_seat >= r.seat_count then
    raise exception 'Cadeira inválida nesta sala.' using errcode = '42501';
  end if;
  if not public.falou_room_can_enter(me, r.id) then
    raise exception 'Você não pode entrar nesta sala agora.'
      using errcode = '42501';
  end if;
  -- Silenciado PODE sentar: silenciar é só o microfone (ver
  -- cabeçalho); o token de voz não deixa mutado publicar.

  invited := exists (
    select 1 from public.room_invites i
     where i.to_uid = me and i.room_code = r.code
       and i.status in ('pending', 'accepted')
       and i.created_at > now() - interval '7 days'
  ) or exists (
    select 1 from public.seat_invites si
     where si.room_id = r.id and si.uid = me
       and si.status in ('pending', 'accepted')
       and (si.seat is null or si.seat = p_seat)
       and si.created_at > now() - interval '1 day'
  );

  -- Cadeira 0 é do dono (ou de quem ele convidar para ela).
  if p_seat = 0 and r.owner_uid <> me and me <> 1
     and not exists (
       select 1 from public.seat_invites si
        where si.room_id = r.id and si.uid = me and si.seat = 0
          and si.status in ('pending', 'accepted')
          and si.created_at > now() - interval '1 day'
     ) then
    raise exception 'A cadeira do dono é só dele ou de quem ele convidar.'
      using errcode = '42501';
  end if;
  -- Só-convidados: subir só com convite, dono/admin ou UID 1.
  if r.stage_invite_only and r.owner_uid <> me and me <> 1
     and not public.falou_room_is_admin(r.id, me)
     and not invited then
    raise exception 'Nesta sala, só sobe quem foi convidado.'
      using errcode = '42501';
  end if;
  -- Tranca: cadeira trancada só para dono/admin/convidado dela.
  if exists (select 1 from public.room_seat_locks l
              where l.room_id = r.id and l.seat = p_seat)
     and r.owner_uid <> me and me <> 1
     and not public.falou_room_is_admin(r.id, me)
     and not exists (
       select 1 from public.seat_invites si
        where si.room_id = r.id and si.uid = me and si.seat = p_seat
          and si.status in ('pending', 'accepted')
          and si.created_at > now() - interval '1 day'
     ) then
    raise exception 'Esta cadeira está trancada.' using errcode = '42501';
  end if;

  -- Presença velha libera a cadeira; presença viva ocupa.
  update public.room_members
     set seat = null, is_speaker = false
   where room_id = r.id and seat = p_seat and uid <> me
     and last_seen_at <= now() - interval '90 seconds';
  if exists (select 1 from public.room_members m
              where m.room_id = r.id and m.seat = p_seat
                and m.uid <> me) then
    raise exception 'Esta cadeira já está ocupada.' using errcode = '42501';
  end if;

  insert into public.room_members
    (room_id, uid, display_name, seat, is_speaker, last_seen_at)
  select r.id, me, p.display_name, p_seat, true, now()
    from public.profiles p where p.uid = me
  on conflict (room_id, uid) do update
    set seat = excluded.seat, is_speaker = true, last_seen_at = now();

  update public.seat_invites
     set status = 'accepted'
   where room_id = r.id and uid = me and status = 'pending'
     and (seat is null or seat = p_seat);
  delete from public.seat_requests where room_id = r.id and uid = me;

  return query select r.id, p_seat;
end;
$$;

revoke all on function public.room_seat_take(text, integer)
  from public, anon;
grant execute on function public.room_seat_take(text, integer)
  to authenticated;

create or replace function public.room_seat_leave(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  v_count integer;
begin
  if me is null then
    return false;
  end if;
  update public.room_members m
     set seat = null, is_speaker = false, last_seen_at = now()
    from public.rooms r
   where m.room_id = r.id and m.uid = me
     and r.code = upper(trim(coalesce(p_code, '')));
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.room_seat_leave(text) from public, anon;
grant execute on function public.room_seat_leave(text) to authenticated;

-- Descer/expulsar: dono, admin da sala ou staff 1–3. UID 1 nunca é
-- descido/expulso por outra pessoa (imunidade).
create or replace function public.room_stage_remove(
  p_code text, p_target_uid bigint, p_expel boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if not found then
    raise exception 'Sala não encontrada.';
  end if;
  if p_target_uid = 1 and me <> 1 then
    raise exception 'O UID 1 não pode ser descido nem expulso.'
      using errcode = '42501';
  end if;
  -- Dono da sala não é descido nem expulso por admin da sala nem
  -- staff 2/3 (B7): só ele mesmo (sair/descer) ou o UID 1.
  if r.owner_uid = p_target_uid and me <> p_target_uid and me <> 1 then
    raise exception 'O dono não pode ser descido nem expulso da própria sala.'
      using errcode = '42501';
  end if;
  if me <> p_target_uid
     and not public.falou_room_is_admin(r.id, me)
     and public.falou_verified_actor_uid(3) is null then
    raise exception 'Só o dono ou admin da sala desce/expulsa.'
      using errcode = '42501';
  end if;
  if p_expel then
    delete from public.room_members
     where room_id = r.id and uid = p_target_uid;
    delete from public.room_password_grants
     where uid = p_target_uid and room_code = r.code;
  else
    update public.room_members
       set seat = null, is_speaker = false
     where room_id = r.id and uid = p_target_uid;
  end if;
  return true;
end;
$$;

revoke all on function public.room_stage_remove(text, bigint, boolean)
  from public, anon;
grant execute on function public.room_stage_remove(text, bigint, boolean)
  to authenticated;

-- ============ F. Moderação persistida: mute, lista negra, admin ============
create or replace function public.room_mute_set(
  p_code text, p_target_uid bigint, p_minutes integer default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if p_target_uid = 1 then
    raise exception 'O UID 1 não pode ser silenciado.'
      using errcode = '42501';
  end if;
  if p_minutes is not null and r.owner_uid = p_target_uid
     and me <> p_target_uid and me <> 1 then
    raise exception 'O dono não pode ser silenciado na própria sala.'
      using errcode = '42501';
  end if;
  if not public.falou_room_is_admin(r.id, me)
     and public.falou_verified_actor_uid(3) is null then
    raise exception 'Só o dono ou admin da sala silencia.'
      using errcode = '42501';
  end if;
  if p_minutes is null then
    -- Desmutar.
    delete from public.room_mutes
     where room_id = r.id and uid = p_target_uid;
  else
    if p_minutes < 0 or p_minutes > 10080 then
      raise exception 'Tempo de silêncio inválido (0 = até desmutar, ou 1 minuto a 7 dias).';
    end if;
    -- Silenciar é só o microfone: NÃO desce da cadeira (descer é
    -- room_stage_remove). O token de voz trava a publicação de
    -- quem está mutado, mesmo sentado.
    insert into public.room_mutes (room_id, uid, muted_by, muted_until)
    values (r.id, p_target_uid, me,
            case when p_minutes = 0 then null
                 else now() + make_interval(mins => p_minutes) end)
    on conflict (room_id, uid) do update
      set muted_by = excluded.muted_by,
          muted_until = excluded.muted_until;
  end if;
  return true;
end;
$$;

revoke all on function public.room_mute_set(text, bigint, integer)
  from public, anon;
grant execute on function public.room_mute_set(text, bigint, integer)
  to authenticated;

create or replace function public.room_blacklist_set(
  p_code text, p_target_uid bigint, p_banned boolean,
  p_hours integer default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  -- Banir UID 1/dono nunca; desbanir sempre pode (limpa linha
  -- velha improvável sem prender ninguém na lista).
  if p_banned and (p_target_uid = 1 or r.owner_uid = p_target_uid) then
    raise exception 'Esta pessoa não pode entrar na lista negra da sala.'
      using errcode = '42501';
  end if;
  if not public.falou_room_is_admin(r.id, me)
     and public.falou_verified_actor_uid(3) is null then
    raise exception 'Só o dono ou admin da sala mexe na lista negra.'
      using errcode = '42501';
  end if;
  if p_banned then
    if p_hours is not null and (p_hours < 0 or p_hours > 24 * 31) then
      raise exception 'Tempo de banimento inválido (0 = até desbanir, ou 1 hora a 31 dias).';
    end if;
    insert into public.room_blacklist
      (room_id, uid, banned_by, banned_until)
    values (r.id, p_target_uid, me,
            case when coalesce(p_hours, 0) = 0 then null
                 else now() + make_interval(hours => p_hours) end)
    on conflict (room_id, uid) do update
      set banned_by = excluded.banned_by,
          banned_until = excluded.banned_until;
    delete from public.room_members
     where room_id = r.id and uid = p_target_uid;
    delete from public.room_password_grants
     where uid = p_target_uid and room_code = r.code;
  else
    delete from public.room_blacklist
     where room_id = r.id and uid = p_target_uid;
  end if;
  return true;
end;
$$;

revoke all on function public.room_blacklist_set(text, bigint, boolean, integer)
  from public, anon;
grant execute on function public.room_blacklist_set(text, bigint, boolean, integer)
  to authenticated;

create or replace function public.room_admin_set(
  p_code text, p_target_uid bigint, p_admin boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if r.owner_uid <> me and me <> 1 then
    raise exception 'Só o dono nomeia admin da sala.'
      using errcode = '42501';
  end if;
  if p_admin then
    if p_target_uid = 1 then
      raise exception 'O UID 1 já pode tudo na sala; não precisa virar admin.'
        using errcode = '42501';
    end if;
    if not public.falou_is_complete(p_target_uid)
       or p_target_uid = r.owner_uid then
      raise exception 'Admin da sala precisa ser usuário completo.';
    end if;
    if (select count(*) from public.room_admins
         where room_id = r.id) >= 10 then
      raise exception 'A sala já tem 10 admins.';
    end if;
    insert into public.room_admins (room_id, uid, granted_by)
    values (r.id, p_target_uid, me)
    on conflict (room_id, uid) do nothing;
  else
    delete from public.room_admins
     where room_id = r.id and uid = p_target_uid;
  end if;
  return true;
end;
$$;

revoke all on function public.room_admin_set(text, bigint, boolean)
  from public, anon;
grant execute on function public.room_admin_set(text, bigint, boolean)
  to authenticated;

create or replace function public.room_settings_set(
  p_code text,
  p_seat_count integer default null,
  p_stage_invite_only boolean default null,
  p_is_public boolean default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, ''))) for update;
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if r.owner_uid <> me and me <> 1 then
    raise exception 'Só o dono configura a sala.' using errcode = '42501';
  end if;
  if p_seat_count is not null
     and p_seat_count not in (4, 8, 12, 15) then
    raise exception 'Número de cadeiras inválido (4, 8, 12 ou 15).';
  end if;
  update public.rooms set
    seat_count = coalesce(p_seat_count, seat_count),
    stage_invite_only = coalesce(p_stage_invite_only, stage_invite_only),
    is_public = coalesce(p_is_public, is_public),
    updated_at = now()
  where id = r.id;
  -- Reduzir cadeiras desce quem ficou acima do limite (sem cortar
  -- áudio em silêncio: a presença continua, só a cadeira sai).
  if p_seat_count is not null then
    update public.room_members
       set seat = null, is_speaker = false
     where room_id = r.id and seat >= p_seat_count;
    delete from public.room_seat_locks
     where room_id = r.id and seat >= p_seat_count;
  end if;
  -- Virar privada expulsa quem não é dono/admin/convidado.
  if p_is_public is false then
    delete from public.room_members m
     where m.room_id = r.id and m.uid <> r.owner_uid and m.uid <> 1
       and not public.falou_room_is_admin(r.id, m.uid)
       and not public.falou_room_invited(m.uid, r.code);
  end if;
  return true;
end;
$$;

revoke all on function public.room_settings_set(
  text, integer, boolean, boolean) from public, anon;
grant execute on function public.room_settings_set(
  text, integer, boolean, boolean) to authenticated;

create or replace function public.room_seat_lock_set(
  p_code text, p_seat integer, p_locked boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if not public.falou_room_is_admin(r.id, me) then
    raise exception 'Só o dono ou admin tranca cadeira.'
      using errcode = '42501';
  end if;
  if p_seat is null or p_seat < 0 or p_seat >= r.seat_count then
    raise exception 'Cadeira inválida nesta sala.';
  end if;
  if p_locked then
    insert into public.room_seat_locks (room_id, seat, locked_by)
    values (r.id, p_seat, me)
    on conflict (room_id, seat) do nothing;
  else
    delete from public.room_seat_locks
     where room_id = r.id and seat = p_seat;
  end if;
  return true;
end;
$$;

revoke all on function public.room_seat_lock_set(text, integer, boolean)
  from public, anon;
grant execute on function public.room_seat_lock_set(text, integer, boolean)
  to authenticated;

-- ============ G. Convites e pedidos por RPC (V17) ============
create or replace function public.room_invite_create(
  p_code text, p_to_uid bigint
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  my_name text;
  v_id uuid;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if not public.falou_room_can_enter(me, r.id) then
    raise exception 'Você não pode convidar para esta sala.'
      using errcode = '42501';
  end if;
  if not r.is_public and not public.falou_room_is_admin(r.id, me) then
    raise exception 'Só o dono ou admin convida para sala privada.'
      using errcode = '42501';
  end if;
  if not public.falou_is_complete(p_to_uid) or p_to_uid = me then
    raise exception 'Convidado inválido.';
  end if;
  if exists (select 1 from public.blocked_users b
              where b.blocker_uid = p_to_uid and b.blocked_uid = me) then
    raise exception 'Convite recusado.' using errcode = '42501';
  end if;
  if (select count(*) from public.room_invites i
       where i.from_uid = me
         and i.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos convites em pouco tempo. Tente mais tarde.'
      using errcode = '42501';
  end if;
  select display_name into my_name from public.profiles where uid = me;
  insert into public.room_invites
    (room_code, room_name, from_uid, from_name, to_uid, status)
  values (r.code, r.title, me, coalesce(my_name, 'Alguém'),
          p_to_uid, 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.room_invite_create(text, bigint)
  from public, anon;
grant execute on function public.room_invite_create(text, bigint)
  to authenticated;

create or replace function public.room_invite_respond(
  p_invite_id uuid, p_accept boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  inv public.room_invites%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into inv from public.room_invites
   where id = p_invite_id for update;
  if not found or inv.to_uid <> me then
    raise exception 'Convite não encontrado.' using errcode = '42501';
  end if;
  update public.room_invites
     set status = case when p_accept then 'accepted' else 'declined' end
   where id = p_invite_id;
  return true;
end;
$$;

revoke all on function public.room_invite_respond(uuid, boolean)
  from public, anon;
grant execute on function public.room_invite_respond(uuid, boolean)
  to authenticated;

create or replace function public.seat_invite_create(
  p_code text, p_to_uid bigint, p_seat integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  my_name text;
  v_id uuid;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala não encontrada ou sessão necessária.'
      using errcode = '42501';
  end if;
  if not public.falou_room_is_admin(r.id, me) then
    raise exception 'Só o dono ou admin convida para cadeira.'
      using errcode = '42501';
  end if;
  if p_seat is not null and (p_seat < 0 or p_seat >= r.seat_count) then
    raise exception 'Cadeira inválida nesta sala.';
  end if;
  if not public.falou_is_complete(p_to_uid) then
    raise exception 'Convidado inválido.';
  end if;
  select display_name into my_name from public.profiles where uid = me;
  insert into public.seat_invites
    (room_id, uid, display_name, seat, invited_by_uid, invited_by_name, status)
  select r.id, p_to_uid, p.display_name, p_seat, me,
         coalesce(my_name, 'Host'), 'pending'
    from public.profiles p where p.uid = p_to_uid
  on conflict (room_id, uid) do update
    set seat = excluded.seat,
        invited_by_uid = excluded.invited_by_uid,
        invited_by_name = excluded.invited_by_name,
        status = 'pending', created_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.seat_invite_create(text, bigint, integer)
  from public, anon;
grant execute on function public.seat_invite_create(text, bigint, integer)
  to authenticated;

create or replace function public.seat_invite_respond(
  p_invite_id uuid, p_accept boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  inv public.seat_invites%rowtype;
  r public.rooms%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into inv from public.seat_invites
   where id = p_invite_id for update;
  if not found or inv.uid <> me then
    raise exception 'Convite não encontrado.' using errcode = '42501';
  end if;
  if not p_accept then
    update public.seat_invites set status = 'declined'
     where id = p_invite_id;
    return true;
  end if;
  select * into r from public.rooms where id = inv.room_id;
  update public.seat_invites set status = 'accepted'
   where id = p_invite_id;
  if inv.seat is not null then
    perform public.room_seat_take(r.code, inv.seat);
  end if;
  return true;
end;
$$;

revoke all on function public.seat_invite_respond(uuid, boolean)
  from public, anon;
grant execute on function public.seat_invite_respond(uuid, boolean)
  to authenticated;

create or replace function public.seat_request_create(
  p_code text, p_seat integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  v_id uuid;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found
     or not public.falou_room_can_enter(me, r.id) then
    raise exception 'Você não pode pedir cadeira nesta sala.'
      using errcode = '42501';
  end if;
  insert into public.seat_requests
    (room_id, uid, display_name, requested_seat)
  select r.id, me, p.display_name, p_seat
    from public.profiles p where p.uid = me
  on conflict (room_id, uid) do update
    set requested_seat = excluded.requested_seat, created_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.seat_request_create(text, integer)
  from public, anon;
grant execute on function public.seat_request_create(text, integer)
  to authenticated;

-- Dono/admin responde pedido: aceitar gera convite de cadeira real.
create or replace function public.seat_request_respond(
  p_request_id uuid, p_accept boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  req public.seat_requests%rowtype;
  r public.rooms%rowtype;
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select * into req from public.seat_requests
   where id = p_request_id for update;
  if not found then
    raise exception 'Pedido não encontrado.';
  end if;
  select * into r from public.rooms where id = req.room_id;
  if not public.falou_room_is_admin(r.id, me) then
    raise exception 'Só o dono ou admin responde pedido de cadeira.'
      using errcode = '42501';
  end if;
  delete from public.seat_requests where id = p_request_id;
  if p_accept then
    perform public.seat_invite_create(r.code, req.uid, req.requested_seat);
  end if;
  return true;
end;
$$;

revoke all on function public.seat_request_respond(uuid, boolean)
  from public, anon;
grant execute on function public.seat_request_respond(uuid, boolean)
  to authenticated;

-- ============ H. Chat da sala por RPC ============
create or replace function public.room_chat_send(
  p_code text,
  p_body text,
  p_audio_url text default null,
  p_audio_duration integer default null,
  p_bubble_id text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
  my_name text;
  v_id uuid;
begin
  select * into r from public.rooms
   where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found
     or not public.falou_room_can_enter(me, r.id) then
    raise exception 'Você não pode falar nesta sala agora.'
      using errcode = '42501';
  end if;
  if not exists (select 1 from public.room_members m
                  where m.room_id = r.id and m.uid = me) then
    raise exception 'Entre na sala antes de falar no chat.'
      using errcode = '42501';
  end if;
  -- Silenciado pode escrever no chat: silenciar é só o
  -- microfone (ver cabeçalho). Banido já caiu no can_enter acima.
  if (select count(*) from public.messages m
       where m.uid = me
         and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Muitas mensagens em pouco tempo. Respire um pouco.'
      using errcode = '42501';
  end if;
  if p_audio_url is not null
     and not public.falou_safe_image_url(p_audio_url) then
    raise exception 'Áudio inválido.' using errcode = '42501';
  end if;
  if p_bubble_id is not null and p_bubble_id <> ''
     and not public.falou_owned_valid(me, 'bubble', p_bubble_id)
     and not exists (select 1 from public.profiles p
                      where p.uid = me
                        and p.equipped_bubble = p_bubble_id) then
    p_bubble_id := null;
  end if;
  select display_name into my_name from public.profiles where uid = me;
  insert into public.messages
    (room_id, uid, display_name, body, audio_url, audio_duration, bubble_id)
  values (r.id, me, coalesce(my_name, 'Convidado'),
          left(coalesce(p_body, ''), 500), p_audio_url,
          case when p_audio_duration is null then null
               else least(greatest(p_audio_duration, 0), 300) end,
          nullif(p_bubble_id, ''))
  returning id into v_id;
  -- TTL de 15 min no servidor, sem apagar histórico alheio à mão.
  delete from public.messages
   where room_id = r.id
     and created_at <= now() - interval '15 minutes';
  return v_id;
end;
$$;

revoke all on function public.room_chat_send(
  text, text, text, integer, text) from public, anon;
grant execute on function public.room_chat_send(
  text, text, text, integer, text) to authenticated;

-- ============ I. PIN anti-rajada (V10) e revogação (V09) ============
-- Trava por sala: rotação de contas também bate num teto.
create table if not exists public.room_password_room_attempts (
  room_code text primary key,
  fails integer not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.room_password_room_attempts enable row level security;

create or replace function public.room_password_set(p_code text, p_pin text)
returns table (has_password boolean)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_session_uid();
  owner bigint;
  room_id uuid;
  code_norm text := upper(trim(coalesce(p_code, '')));
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para mexer na senha da sala.'
      using errcode = '42501';
  end if;
  select r.id, r.owner_uid into room_id, owner
    from public.rooms r where r.code = code_norm;
  if owner is null then
    raise exception 'Sala não encontrada.';
  end if;
  if owner <> me then
    raise exception 'Só o dono da sala define a senha dela.'
      using errcode = '42501';
  end if;
  if p_pin is not null and trim(p_pin) <> ''
     and p_pin !~ '^\d{4}$' then
    raise exception 'A senha da sala precisa ter 4 dígitos numéricos.';
  end if;

  -- Trocar/remover senha revoga passes E presença de quem estava
  -- dentro sem o passe novo (V09). A API derruba a voz junto
  -- (action room-revoke-all); aqui o banco já não deixa reentrar.
  delete from public.room_password_grants where room_code = code_norm;
  delete from public.room_password_attempts where room_code = code_norm;
  delete from public.room_password_room_attempts
   where room_code = code_norm;
  delete from public.room_members
   where room_id = room_id and uid <> owner and uid <> 1;

  if p_pin is null or trim(p_pin) = '' then
    delete from public.room_passwords where room_code = code_norm;
    update public.rooms set has_password = false where code = code_norm;
    return query select false;
    return;
  end if;
  insert into public.room_passwords (room_code, pin_hash, updated_at)
  values (code_norm, crypt(p_pin, gen_salt('bf', 8)), now())
  on conflict (room_code) do update
    set pin_hash = excluded.pin_hash, updated_at = now();
  update public.rooms set has_password = true where code = code_norm;
  return query select true;
end;
$$;

revoke all on function public.room_password_set(text, text)
  from public, anon;
grant execute on function public.room_password_set(text, text)
  to authenticated;

create or replace function public.room_password_verify(
  p_code text, p_pin text
)
returns table (ok boolean, locked_seconds integer)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_session_uid();
  owner bigint;
  stored_hash text;
  code_norm text := upper(trim(coalesce(p_code, '')));
  att public.room_password_attempts%rowtype;
  room_att public.room_password_room_attempts%rowtype;
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null or not public.falou_is_complete(me) then
    raise exception 'Sessão verificada necessária: entre na sua conta para entrar na sala.'
      using errcode = '42501';
  end if;
  select r.owner_uid into owner from public.rooms r
   where r.code = code_norm;
  if owner is null then
    return query select false, 0;
    return;
  end if;
  if owner = me or me = 1 then
    return query select true, 0;
    return;
  end if;
  select rp.pin_hash into stored_hash
    from public.room_passwords rp where rp.room_code = code_norm;
  if stored_hash is null then
    return query select true, 0;
    return;
  end if;

  -- Trava ANTES de conferir: linha de tentativa nasce/trava primeiro
  -- (advisory lock por sala+usuário e por sala), então rajada
  -- paralela não confere o PIN 50 vezes antes do contador (V10).
  perform pg_advisory_xact_lock(
    hashtext('fallou-pin-' || code_norm || '-' || me::text));
  perform pg_advisory_xact_lock(hashtext('fallou-pin-room-' || code_norm));

  insert into public.room_password_attempts (uid, room_code)
  values (me, code_norm)
  on conflict (uid, room_code) do nothing;
  select * into att from public.room_password_attempts a
   where a.uid = me and a.room_code = code_norm for update;
  if att.locked_until is not null and att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (att.locked_until - now())))::integer;
    return;
  end if;
  if att.locked_until is not null and att.locked_until <= now() then
    update public.room_password_attempts
       set fails = 0, locked_until = null
     where uid = me and room_code = code_norm
     returning * into att;
  end if;

  insert into public.room_password_room_attempts (room_code)
  values (code_norm)
  on conflict (room_code) do nothing;
  select * into room_att from public.room_password_room_attempts a
   where a.room_code = code_norm for update;
  if room_att.locked_until is not null
     and room_att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (room_att.locked_until - now())))::integer;
    return;
  end if;
  if room_att.window_started_at <= now() - interval '10 minutes' then
    update public.room_password_room_attempts
       set fails = 0, window_started_at = now(), locked_until = null
     where room_code = code_norm
     returning * into room_att;
  end if;

  if p_pin ~ '^\d{4}$' and crypt(p_pin, stored_hash) = stored_hash then
    delete from public.room_password_attempts
     where uid = me and room_code = code_norm;
    insert into public.room_password_grants (uid, room_code, expires_at)
    values (me, code_norm, now() + interval '2 hours')
    on conflict (uid, room_code) do update
      set expires_at = excluded.expires_at;
    return query select true, 0;
    return;
  end if;

  update public.room_password_attempts
     set fails = fails + 1,
         locked_until = case when fails + 1 >= 5
                             then now() + interval '5 minutes'
                             else null end,
         updated_at = now()
   where uid = me and room_code = code_norm
   returning * into att;
  update public.room_password_room_attempts
     set fails = fails + 1,
         locked_until = case when fails + 1 >= 30
                             then now() + interval '5 minutes'
                             else locked_until end,
         updated_at = now()
   where room_code = code_norm
   returning * into room_att;

  if att.locked_until is not null and att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (att.locked_until - now())))::integer;
    return;
  end if;
  if room_att.locked_until is not null
     and room_att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (room_att.locked_until - now())))::integer;
    return;
  end if;
  return query select false, 0;
end;
$$;

revoke all on function public.room_password_verify(text, text)
  from public, anon;
grant execute on function public.room_password_verify(text, text)
  to authenticated;

-- ============ Moderação sincronizada sem refresh ============
-- Admin/mute/lista negra/tranca mudados num aparelho chegam nos
-- outros pelo Realtime (a leitura continua fechada pela RLS: a
-- 064 define quem lê cada tabela; sem política, nada vaza).
do $$
declare
  t text;
begin
  foreach t in array array[
    'room_admins', 'room_mutes', 'room_blacklist', 'room_seat_locks'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = t
    ) then
      execute format(
        'alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

commit;
