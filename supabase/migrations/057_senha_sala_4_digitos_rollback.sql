-- Rollback da 057 (senha de sala): remove RPCs, tabelas e a bandeira.
-- NÃO aplicar junto com a 057.
begin;
drop function if exists public.room_password_verify(text, text);
drop function if exists public.room_password_set(text, text);
drop table if exists public.room_password_grants;
drop table if exists public.room_password_attempts;
drop table if exists public.room_passwords;
alter table public.rooms drop column if exists has_password;
commit;
