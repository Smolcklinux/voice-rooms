-- Fallou Chat Voice — migração 057 (senha de sala de 4 dígitos)
-- Rode DEPOIS da 056, no SQL Editor do Supabase. NÃO aplicar junto
-- com o rollback. Idempotente e transacional.
--
-- Regra do Gabriel (2026-12-16): se o dono colocar senha, outro
-- usuário só entra com a senha de 4 dígitos que o dono criou.
-- Vale para qualquer dono comum e qualquer usuário comum; dono entra
-- direto e o UID 1 entra direto (imunidade dele, não limitação).
--
-- Segurança:
-- 1. rooms.has_password é só a bandeira para a listagem mostrar o
--    cadeado — a senha e o hash NUNCA aparecem em listagem.
-- 2. O hash (bcrypt via pgcrypto crypt/gen_salt) mora em
--    room_passwords, tabela com RLS e SEM políticas: cliente não lê
--    nem escreve direto, só pelas RPCs security definer abaixo.
-- 3. room_password_set: só o dono da sala, com sessão verificada.
-- 4. room_password_verify: devolve só sim/não (+ espera quando
--    travado). 5 erros seguidos travam por 5 minutos para aquele
--    usuário naquela sala; acerto zera e grava passe de 2h usado
--    pelo /api/livekit-token para não emitir token de voz sem senha.
-- 5. Trocar/remover a senha apaga os passes: quem já entrou não
--    reentra com a senha velha.

begin;

set local check_function_bodies = off;

create extension if not exists pgcrypto;

alter table public.rooms
  add column if not exists has_password boolean not null default false;

create table if not exists public.room_passwords (
  room_code text primary key,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.room_passwords enable row level security;
-- Sem políticas: só RPC security definer acessa.

create table if not exists public.room_password_attempts (
  uid bigint not null,
  room_code text not null,
  fails integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (uid, room_code)
);
alter table public.room_password_attempts enable row level security;

create table if not exists public.room_password_grants (
  uid bigint not null,
  room_code text not null,
  expires_at timestamptz not null,
  primary key (uid, room_code)
);
alter table public.room_password_grants enable row level security;

create or replace function public.room_password_set(p_code text, p_pin text)
returns table (has_password boolean)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_session_uid();
  owner bigint;
  code_norm text := upper(trim(coalesce(p_code, '')));
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para mexer na senha da sala.'
      using errcode = '42501';
  end if;
  select r.owner_uid into owner from public.rooms r where r.code = code_norm;
  if owner is null then
    raise exception 'Sala não encontrada.';
  end if;
  if owner <> me then
    raise exception 'Só o dono da sala define a senha dela.' using errcode = '42501';
  end if;
  if p_pin is null or trim(p_pin) = '' then
    delete from public.room_passwords where room_code = code_norm;
    delete from public.room_password_grants where room_code = code_norm;
    delete from public.room_password_attempts where room_code = code_norm;
    update public.rooms set has_password = false where code = code_norm;
    return query select false;
    return;
  end if;
  if p_pin !~ '^\d{4}$' then
    raise exception 'A senha da sala precisa ter 4 dígitos numéricos.';
  end if;
  insert into public.room_passwords (room_code, pin_hash, updated_at)
  values (code_norm, crypt(p_pin, gen_salt('bf', 8)), now())
  on conflict (room_code) do update
    set pin_hash = excluded.pin_hash, updated_at = now();
  delete from public.room_password_grants where room_code = code_norm;
  delete from public.room_password_attempts where room_code = code_norm;
  update public.rooms set has_password = true where code = code_norm;
  return query select true;
end;
$$;
revoke all on function public.room_password_set(text, text) from public;
revoke all on function public.room_password_set(text, text) from anon;
grant execute on function public.room_password_set(text, text) to authenticated;

create or replace function public.room_password_verify(p_code text, p_pin text)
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
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para entrar na sala.'
      using errcode = '42501';
  end if;
  select r.owner_uid into owner from public.rooms r where r.code = code_norm;
  if owner is null then
    return query select false, 0;
    return;
  end if;
  -- Dono e UID 1 entram direto.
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
  select * into att from public.room_password_attempts a
   where a.uid = me and a.room_code = code_norm for update;
  if att.locked_until is not null and att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (att.locked_until - now())))::integer;
    return;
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
  insert into public.room_password_attempts (uid, room_code, fails, locked_until, updated_at)
  values (me, code_norm, 1, null, now())
  on conflict (uid, room_code) do update
    set fails = case
          when public.room_password_attempts.locked_until is not null
           and public.room_password_attempts.locked_until <= now() then 1
          else public.room_password_attempts.fails + 1 end,
        locked_until = case
          when (case
                  when public.room_password_attempts.locked_until is not null
                   and public.room_password_attempts.locked_until <= now() then 1
                  else public.room_password_attempts.fails + 1 end) >= 5
          then now() + interval '5 minutes' else null end,
        updated_at = now()
  returning * into att;
  if att.locked_until is not null and att.locked_until > now() then
    return query select false,
      ceil(extract(epoch from (att.locked_until - now())))::integer;
    return;
  end if;
  return query select false, 0;
end;
$$;
revoke all on function public.room_password_verify(text, text) from public;
revoke all on function public.room_password_verify(text, text) from anon;
grant execute on function public.room_password_verify(text, text) to authenticated;

commit;
