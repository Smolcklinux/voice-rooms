-- Rollback da migração 042 (Convide e Ganhe). NÃO aplicar junto com a 042.
drop function if exists public.invite_open_chest(integer);
drop function if exists public.invite_redeem(text);
drop function if exists public.invite_lookup(text);
drop function if exists public.invite_my_progress();
drop function if exists public.falou_session_uid();
drop table if exists public.invite_chests;
drop table if exists public.invites;
drop table if exists public.invite_codes;
alter table public.profiles drop column if exists fallou_star_until;
