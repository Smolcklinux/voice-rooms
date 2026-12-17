-- 079 — Atividade ao vivo da sala (aba Jogos da Festa)
-- Gabriel, 2026-12-17: a aba Jogos, ao lado de Popularidade, é uma
-- lista rolável só com salas onde jogo ou Cinema está rolando — não
-- uma tela de Ludo contra parceiro. Para a lista saber o que está
-- rolando de verdade, o dono/admin da sala reporta a atividade
-- (Ludo/Cinema/PK) a cada 30 s; o sinal vale por 90 s no cliente
-- (lib/festaGames.ts). Sem esta migração, a Festa usa o tema da
-- sala (Jogos/Filmes) com gente agora, rotulado honestamente.
-- As colunas live_activity* só mudam pela RPC abaixo: trigger
-- próprio (falou_protect_room_live_activity) zera no INSERT e
-- restaura o valor antigo no UPDATE direto do dono — sem ele, o
-- dono forjaria "jogo rolando" (e o autor/hora do sinal) pela API,
-- furando a conferência de dono/admin da RPC. Só RPC SECURITY
-- DEFINER e SQL Editor/service_role gravam o sinal. Trigger
-- separado de falou_protect_room (redefinida na 076) e do trigger
-- de moderação da 074: cada frente protege as suas colunas.
-- Aplicar DEPOIS da 078. Mostrar ao Gabriel antes de aplicar.

begin;
set local check_function_bodies = off;

alter table public.rooms
  add column if not exists live_activity text,
  add column if not exists live_activity_at timestamptz,
  add column if not exists live_activity_by bigint;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'rooms_live_activity_check'
       and conrelid = 'public.rooms'::regclass
  ) then
    alter table public.rooms
      add constraint rooms_live_activity_check
      check (live_activity is null
             or live_activity in ('ludo', 'cinema', 'pk'));
  end if;
end $$;

create index if not exists rooms_live_activity_at_idx
  on public.rooms (live_activity_at desc)
  where live_activity is not null;

-- Sinal ao vivo só pela room_live_activity_set (SECURITY DEFINER)
-- ou SQL Editor/service_role. INSERT nasce zerado; UPDATE direto
-- do dono restaura o sinal antigo.
create or replace function public.falou_protect_room_live_activity()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.live_activity := null;
    NEW.live_activity_at := null;
    NEW.live_activity_by := null;
  else
    NEW.live_activity := OLD.live_activity;
    NEW.live_activity_at := OLD.live_activity_at;
    NEW.live_activity_by := OLD.live_activity_by;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room_live_activity on public.rooms;
create trigger falou_protect_room_live_activity
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room_live_activity();

-- Reportar/limpar a atividade da própria sala. Só dono, admin da
-- sala ou UID 1 (falou_room_is_admin, 063), com sessão vinculada
-- (falou_my_uid, 048): usuário comum não promove a sala alheia nem
-- inventa jogo rolando. Limpar só apaga o sinal de quem reportou —
-- outro admin saindo não derruba o sinal de quem ficou.
create or replace function public.room_live_activity_set(
  p_code text, p_activity text
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_my_uid();
  room_row public.rooms%rowtype;
begin
  if actor is null then
    raise exception 'Entre na conta para reportar a atividade da sala.'
      using errcode = '42501';
  end if;
  if p_activity is not null
     and p_activity not in ('ludo', 'cinema', 'pk') then
    raise exception 'Atividade inválida.';
  end if;
  select * into room_row from public.rooms
   where code = upper(trim(coalesce(p_code, '')))
      or legacy_code = upper(trim(coalesce(p_code, '')))
   for update;
  if not found then
    raise exception 'Sala não encontrada.';
  end if;
  if not public.falou_room_is_admin(room_row.id, actor) then
    raise exception 'Só o dono ou admin da sala reporta a atividade.'
      using errcode = '42501';
  end if;
  if p_activity is null then
    update public.rooms
       set live_activity = null,
           live_activity_at = null,
           live_activity_by = null
     where id = room_row.id
       and live_activity_by = actor;
    return;
  end if;
  -- Heartbeat repetido demais não vira escrita: mesmo sinal do
  -- mesmo reporter há menos de 10 s já está fresco.
  if room_row.live_activity = p_activity
     and room_row.live_activity_by = actor
     and room_row.live_activity_at > now() - interval '10 seconds' then
    return;
  end if;
  update public.rooms
     set live_activity = p_activity,
         live_activity_at = now(),
         live_activity_by = actor
   where id = room_row.id;
end;
$$;
revoke all on function public.room_live_activity_set(text, text)
  from public, anon;
grant execute on function public.room_live_activity_set(text, text)
  to authenticated;

commit;
