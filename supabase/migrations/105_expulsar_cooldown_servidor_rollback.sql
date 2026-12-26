-- Rollback 105 (preparada, nao aplicada): remove RPCs e tabela.
begin;
drop function if exists public.room_kick_active(text);
drop function if exists public.room_kick_set(text, bigint, integer);
drop table if exists public.room_kicks;
commit;
