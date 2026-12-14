-- Fallou Chat Voice — migração 042 (Convide e Ganhe)
-- Rode DEPOIS da 041. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL.
--
-- Convide e Ganhe (Gabriel, 2026-12-14): cada usuário tem código e
-- link personalizado (?convite=CÓDIGO). Quem cria a conta pelo link
-- ganha 1.000 cristais (creditados no aparelho após o servidor
-- confirmar o registro) e o convite conta para quem convidou.
-- 7 baús por convidados que criaram conta: 5/10/20/35/50/75/100.
-- O último dá selo + medalha Fallou Star por 90 dias
-- (profiles.fallou_star_until, expira sozinho pela data).
--
-- Anti-fraude: um convite por conta nova (unique invitee_uid), sem
-- autoconvite, conta precisa ser nova (criada há no máximo 7 dias) e
-- vinculada à sessão (auth_id), código precisa existir. Baú abre uma
-- vez (unique uid+chest) e só com a contagem atingida no servidor.
--
-- COMO VERIFICAR (depois de aplicar):
--   select * from public.invite_codes limit 5;
--   select count(*) from public.invites;
--   select proname from pg_proc where proname like 'invite_%';
--
-- ROLLBACK: 042_convide_e_ganhe_rollback.sql

create table if not exists public.invite_codes (
  uid bigint primary key,
  code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  inviter_uid bigint not null,
  invitee_uid bigint not null unique,
  code text not null,
  created_at timestamptz not null default now(),
  check (inviter_uid <> invitee_uid)
);

create index if not exists invites_inviter_idx
  on public.invites (inviter_uid);

create table if not exists public.invite_chests (
  uid bigint not null,
  chest integer not null check (chest between 1 and 7),
  opened_at timestamptz not null default now(),
  primary key (uid, chest)
);

alter table public.profiles
  add column if not exists fallou_star_until timestamptz;

alter table public.invite_codes enable row level security;
alter table public.invites enable row level security;
alter table public.invite_chests enable row level security;
-- Sem políticas: só as funções security definer abaixo acessam.

-- UID da sessão verificada (perfil vinculado ao auth.uid()).
create or replace function public.falou_session_uid()
returns bigint
language sql
stable
security definer
set search_path = public, auth
as $$
  select uid from public.profiles where auth_id = auth.uid() limit 1;
$$;
revoke all on function public.falou_session_uid() from public;

-- Meu código (cria na primeira vez) + progresso + baús + selo.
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
  if me is null then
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
           (select count(*)::integer from public.invites i where i.inviter_uid = me),
           coalesce((select array_agg(ch.chest order by ch.chest)
                       from public.invite_chests ch where ch.uid = me), '{}'::integer[]),
           (select p.fallou_star_until from public.profiles p where p.uid = me);
end;
$$;
revoke all on function public.invite_my_progress() from public;
grant execute on function public.invite_my_progress() to authenticated;

-- Quem convidou, para a tela do link: só nome, foto e pet.
create or replace function public.invite_lookup(p_code text)
returns table (display_name text, avatar_url text, pet_id text)
language sql
stable
security definer
set search_path = public
as $$
  select p.display_name, p.avatar_url, p.pet_id
    from public.invite_codes c
    join public.profiles p on p.uid = c.uid
   where c.code = upper(trim(coalesce(p_code, '')))
   limit 1;
$$;
revoke all on function public.invite_lookup(text) from public;
grant execute on function public.invite_lookup(text) to anon, authenticated;

-- Registra o convite da conta nova. Retorna os cristais a creditar.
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
  if me is null then
    raise exception 'Sessão verificada necessária: crie sua conta para usar o convite.'
      using errcode = '42501';
  end if;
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
  return query select 1000;
end;
$$;
revoke all on function public.invite_redeem(text) from public;
grant execute on function public.invite_redeem(text) to authenticated;

-- Abre um baú (uma vez), conferindo a contagem no servidor.
-- O baú 7 grava o selo/medalha Fallou Star por 90 dias.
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
  if me is null then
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
  select count(*) into total from public.invites i where i.inviter_uid = me;
  if total < goal then
    raise exception 'Ainda faltam convidados para este baú (% de %).', total, goal;
  end if;
  insert into public.invite_chests (uid, chest) values (me, p_chest);
  if p_chest = 7 then
    until_ts := now() + interval '90 days';
    update public.profiles
       set fallou_star_until = greatest(coalesce(fallou_star_until, until_ts), until_ts)
     where uid = me;
  end if;
  select p.fallou_star_until into until_ts from public.profiles p where p.uid = me;
  return query select p_chest, until_ts;
end;
$$;
revoke all on function public.invite_open_chest(integer) from public;
grant execute on function public.invite_open_chest(integer) to authenticated;
