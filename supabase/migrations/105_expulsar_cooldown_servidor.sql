-- Fallou — 105 PREPARADA, NAO APLICADA (lote sala 2026-12-26).
-- Expulsar sem banir com cooldown no servidor (sala comum; oficial
-- ja tem kicked_until na 101). Aplicar SO na janela com fingerprint
-- fresco + backup cifrado fora da VM com restore testado + antes/
-- depois + sim do Gabriel. Cliente ja chama room_kick_set de forma
-- tolerante: sem a RPC, expulsao vale pelo fio/cooldown do aparelho.
-- Na janela, ligar tambem a conferencia em falou_room_can_enter e
-- no token de voz (room_kick_active) — nao feito aqui para nao
-- reescrever funcao de entrada sem fingerprint do schema real.
begin;
create table if not exists public.room_kicks (
  room_id uuid not null references public.rooms (id) on delete cascade,
  uid bigint not null references public.profiles (uid) on delete cascade on update cascade,
  kicked_by bigint not null,
  kicked_until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (room_id, uid)
);
alter table public.room_kicks enable row level security;

create or replace function public.room_kick_set(
  p_code text, p_target_uid bigint, p_minutes integer default 5
) returns boolean language plpgsql security definer
set search_path = public, auth as $$
declare
  me bigint := public.falou_my_uid();
  r public.rooms%rowtype;
begin
  select * into r from public.rooms where code = upper(trim(coalesce(p_code, '')));
  if me is null or not found then
    raise exception 'Sala nao encontrada ou sessao necessaria.' using errcode = '42501';
  end if;
  if p_target_uid = 1 or r.owner_uid = p_target_uid then
    raise exception 'Esta pessoa nao pode ser expulsa desta sala.' using errcode = '42501';
  end if;
  if not public.falou_room_is_admin(r.id, me)
     and public.falou_verified_actor_uid(3) is null then
    raise exception 'So o dono ou admin da sala expulsa.' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes < 1 or p_minutes > 60 then
    raise exception 'Cooldown invalido (1 a 60 minutos).';
  end if;
  insert into public.room_kicks (room_id, uid, kicked_by, kicked_until)
  values (r.id, p_target_uid, me, now() + make_interval(mins => p_minutes))
  on conflict (room_id, uid) do update
    set kicked_by = excluded.kicked_by, kicked_until = excluded.kicked_until;
  delete from public.room_members where room_id = r.id and uid = p_target_uid;
  return true;
end; $$;
revoke all on function public.room_kick_set(text, bigint, integer) from public, anon;
grant execute on function public.room_kick_set(text, bigint, integer) to authenticated;

create or replace function public.room_kick_active(p_code text)
returns boolean language sql stable security definer
set search_path = public, auth as $$
  select exists (
    select 1 from public.room_kicks k
    join public.rooms r on r.id = k.room_id
    where r.code = upper(trim(coalesce(p_code, '')))
      and k.uid = public.falou_my_uid()
      and k.kicked_until > now()
      and k.uid <> 1 and r.owner_uid <> k.uid
  );
$$;
revoke all on function public.room_kick_active(text) from public, anon;
grant execute on function public.room_kick_active(text) to authenticated;
commit;
