-- Rollback da 063 (sala: moderação persistida e RPCs).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este passo: DEPOIS dos rollbacks 066–064 e ANTES do da 062.
-- Com a 064 aplicada, dropar falou_room_can_read/wrappers
-- quebra as políticas de leitura mínima ainda no ar.
-- HONESTO: tabelas novas (admin/lista negra/mute/tranca/presença
-- diária/trava de PIN por sala) são APAGADAS — moderação persistida
-- se perde e volta a viver só no fio/aparelho. Colunas seat_count/
-- stage_invite_only/last_seen_at saem. room_password_set/verify
-- voltam à versão da 057 (sem expulsar presença, sem trava por
-- sala). Cliente que já usa as RPCs da 063 quebra: voltar o cliente
-- antes. Índice único de cadeira sai (duplicado volta a ser possível).
begin;

set local check_function_bodies = off;

drop function if exists public.room_list_public(integer);
drop function if exists public.room_get_by_code(text);
drop function if exists public.room_gift_totals_public();
drop function if exists public.room_join(text);
drop function if exists public.room_heartbeat(text);
drop function if exists public.room_leave(text);
drop function if exists public.cleanup_stale_room_members();
drop function if exists public.room_seat_take(text, integer);
drop function if exists public.room_seat_leave(text);
drop function if exists public.room_stage_remove(text, bigint, boolean);
drop function if exists public.room_mute_set(text, bigint, integer);
drop function if exists public.room_blacklist_set(text, bigint, boolean, integer);
drop function if exists public.room_admin_set(text, bigint, boolean);
drop function if exists public.room_settings_set(text, integer, boolean, boolean);
drop function if exists public.room_seat_lock_set(text, integer, boolean);
drop function if exists public.room_invite_create(text, bigint);
drop function if exists public.room_invite_respond(uuid, boolean);
drop function if exists public.seat_invite_create(text, bigint, integer);
drop function if exists public.seat_invite_respond(uuid, boolean);
drop function if exists public.seat_request_create(text, integer);
drop function if exists public.seat_request_respond(uuid, boolean);
drop function if exists public.room_chat_send(text, text, text, integer, text);
drop function if exists public.falou_my_room_can_read(uuid);
drop function if exists public.falou_my_room_is_admin(uuid);
drop function if exists public.falou_my_room_invited(text);
drop function if exists public.falou_my_room_pass_valid(text);
drop function if exists public.falou_room_can_read(bigint, uuid);
drop function if exists public.falou_room_can_enter(bigint, uuid);
drop function if exists public.falou_room_banned(bigint);
drop function if exists public.falou_room_is_admin(uuid, bigint);
drop function if exists public.falou_room_invited(bigint, text);
drop function if exists public.falou_room_pass_valid(bigint, text);

drop table if exists public.room_password_room_attempts;
drop table if exists public.room_presence_daily;
drop table if exists public.room_seat_locks;
drop table if exists public.room_mutes;
drop table if exists public.room_blacklist;
drop table if exists public.room_admins;

drop index if exists public.room_members_seat_uidx;
drop index if exists public.room_members_room_fresh_idx;
alter table public.rooms drop constraint if exists rooms_seat_count_check;
alter table public.rooms drop column if exists seat_count;
alter table public.rooms drop column if exists stage_invite_only;
alter table public.room_members drop column if exists last_seen_at;

-- Senha de sala de volta à 057.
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
