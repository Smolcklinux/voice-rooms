-- Rollback da 079 — remove o sinal de atividade ao vivo da sala.
-- A aba Jogos da Festa volta a usar só o tema (Jogos/Filmes) com
-- gente na sala agora.

begin;
set local check_function_bodies = off;

drop trigger if exists falou_protect_room_live_activity on public.rooms;
drop function if exists public.falou_protect_room_live_activity();
drop function if exists public.room_live_activity_set(text, text);
drop index if exists public.rooms_live_activity_at_idx;
alter table public.rooms
  drop constraint if exists rooms_live_activity_check,
  drop column if exists live_activity,
  drop column if exists live_activity_at,
  drop column if exists live_activity_by;

commit;
