-- 074 — ID da sala só números, separado do UID + banir só a sala
-- Gabriel, 2026-12-17: ID da sala tem que ser diferente do UID do
-- usuário (para banir só a sala sem banir o usuário) e só com
-- números, fácil de compartilhar. Salas antigas (letras+números)
-- NÃO são convertidas sozinhas: Gabriel coloca o UID do usuário no
-- painel /pn e clica "Resetar ID da sala (só números)" — o usuário
-- não troca o próprio ID nas configurações nem ao criar/resetar.
-- O código antigo fica em legacy_code e continua achando a sala na
-- transição. Sala, configurações e privacidade são preservadas.
-- Para isso valer pós-063/064 (leitura direta fechada), esta
-- migração REDEFINE room_get_by_code e room_join da 063 resolvendo
-- legacy_code: sem isso a RPC só achava pelo código novo e o link
-- antigo morria justamente no caminho do servidor. O retorno
-- continua sendo o código ATUAL (r.code), que canoniza o cliente.
-- legacy_code só nasce aqui (reset do painel), então não há janela
-- 063→074 com código legado sem resolução.
-- As colunas banned_*/legacy_code são só do painel: trigger próprio
-- (falou_protect_room_moderation) zera no INSERT e restaura o valor
-- antigo no UPDATE direto do dono — sem ele, o dono desbaniria a
-- própria sala / forjaria legacy_code pela API (policy "rooms
-- update" da 062 deixa o dono gravar na própria linha). Só RPC
-- SECURITY DEFINER do painel (current_user = dono da função) e
-- SQL Editor/service_role mudam essas colunas. Trigger separado de
-- falou_protect_room de propósito: a 076 redefine aquela função e
-- apagaria a proteção se ela morasse lá.
-- Aplicar DEPOIS da 073. Mostrar ao Gabriel antes de aplicar.

begin;
set local check_function_bodies = off;

alter table public.rooms
  add column if not exists legacy_code text,
  add column if not exists banned_until timestamptz,
  add column if not exists ban_reason text,
  add column if not exists banned_by bigint;

create unique index if not exists rooms_legacy_code_key
  on public.rooms (legacy_code) where legacy_code is not null;

-- Colunas de moderação/legado só mudam pelo painel (RPC SECURITY
-- DEFINER desta migração) ou SQL Editor/service_role. INSERT do dono nasce
-- zerado; UPDATE direto do dono restaura o valor antigo (não
-- desbane a própria sala, não forja/apaga legacy_code).
create or replace function public.falou_protect_room_moderation()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.legacy_code := null;
    NEW.banned_until := null;
    NEW.ban_reason := null;
    NEW.banned_by := null;
  else
    NEW.legacy_code := OLD.legacy_code;
    NEW.banned_until := OLD.banned_until;
    NEW.ban_reason := OLD.ban_reason;
    NEW.banned_by := OLD.banned_by;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room_moderation on public.rooms;
create trigger falou_protect_room_moderation
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room_moderation();

-- Sequência dos IDs numéricos novos (6 dígitos, longe do piso de UID
-- só por leitura; unicidade real é o unique de rooms.code).
-- ID numérico sorteado (não sequencial: sala privada não vira
-- adivinhável em sequência).
create or replace function public.falou_next_room_numeric_id()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v text;
begin
  loop
    v := (100000 + floor(random() * 900000)::int)::text;
    exit when not exists (select 1 from public.rooms where code = v)
      and not exists (select 1 from public.profiles where room_code = v);
  end loop;
  return v;
end;
$$;
revoke all on function public.falou_next_room_numeric_id()
  from public, anon, authenticated;

-- Painel (UID 1-3 verificado): resetar ID da sala para só números.
-- Preserva sala/configurações/privacidade; estado chaveado por
-- código acompanha; código antigo vira legacy_code.
create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  old_code text;
  v_code text;
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode resetar o ID da sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono não é alterada pelo painel.'
      using errcode = '42501';
  end if;
  select code into old_code from public.rooms
   where owner_uid = p_owner_uid for update;
  if old_code is null then
    raise exception 'Este usuário não tem sala.';
  end if;
  v_code := public.falou_next_room_numeric_id();
  update public.rooms
     set legacy_code = case when old_code ~ '^[0-9]{6}$'
                            then legacy_code else old_code end,
         code = v_code
   where owner_uid = p_owner_uid;
  update public.room_passwords set room_code = v_code
   where room_code = old_code;
  update public.room_password_grants set room_code = v_code
   where room_code = old_code;
  update public.room_password_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_password_room_attempts set room_code = v_code
   where room_code = old_code;
  update public.room_invites set room_code = v_code
   where room_code = old_code;
  update public.profiles set room_code = v_code
   where uid = p_owner_uid;
  return v_code;
end;
$$;
revoke all on function public.admin_new_room_code(bigint)
  from public, anon;
grant execute on function public.admin_new_room_code(bigint)
  to authenticated;

-- Banir SÓ a sala: usuário continua normal no app.
create or replace function public.admin_ban_room(
  p_owner_uid bigint, p_days integer default null, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode banir sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono nunca é banida.'
      using errcode = '42501';
  end if;
  update public.rooms
     set banned_until = case when p_days is null
                             then '2999-12-31'::timestamptz
                             else now() + make_interval(days => greatest(p_days, 1)) end,
         ban_reason = nullif(left(trim(coalesce(p_reason, '')), 160), ''),
         banned_by = actor
   where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
  -- Derruba presença: ninguém fica dentro de sala suspensa.
  delete from public.room_members m
   using public.rooms r
   where m.room_id = r.id and r.owner_uid = p_owner_uid;
end;
$$;
revoke all on function public.admin_ban_room(bigint, integer, text)
  from public, anon;
grant execute on function public.admin_ban_room(bigint, integer, text)
  to authenticated;

create or replace function public.admin_unban_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode desbanir sala.'
      using errcode = '42501';
  end if;
  update public.rooms
     set banned_until = null, ban_reason = null, banned_by = null
   where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
end;
$$;
revoke all on function public.admin_unban_room(bigint)
  from public, anon;
grant execute on function public.admin_unban_room(bigint)
  to authenticated;

-- Sala suspensa não aceita presença nova (nem do dono; UID 1 fiscaliza
-- pelo painel/API, sem precisar entrar como membro).
create or replace function public.falou_block_banned_room_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.uid <> 1 and exists (
    select 1 from public.rooms r
     where r.id = new.room_id
       and r.banned_until is not null
       and r.banned_until > now()
  ) then
    raise exception 'Esta sala está suspensa pela moderação.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists room_members_block_banned on public.room_members;
create trigger room_members_block_banned
  before insert or update on public.room_members
  for each row execute function public.falou_block_banned_room_member();

-- Busca/entrada pelo código antigo (pós-063): room_get_by_code e
-- room_join redefinidas idênticas às da 063, exceto a resolução da
-- sala — código ATUAL primeiro, legacy_code só se ele não achar
-- nada (se um legacy colidir com o código atual de outra sala,
-- quem ganha é a dona atual do código; nunca `code = x or
-- legacy_code = x` solto, que pegaria linha arbitrária). Todas as
-- conferências (privada alheia nem confirma que existe, convite,
-- passe de senha, lista negra/ban via falou_room_can_enter) usam
-- a linha resolvida e o r.code atual — convites/passes já foram
-- migrados para o código novo pelo admin_new_room_code. Sala
-- suspensa continua barrada na presença pelo trigger acima.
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
    select * into r from public.rooms
     where legacy_code = upper(trim(coalesce(p_code, '')));
  end if;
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
    select * into r from public.rooms
     where legacy_code = upper(trim(coalesce(p_code, '')));
  end if;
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

commit;
