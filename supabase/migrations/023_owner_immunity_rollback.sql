-- Rollback da migração 023: remove a imunidade do UID 1 no banco.
-- O cliente continua protegendo o dono do app (interface/envio/
-- recebimento), mas volta a ser possível, via API direta com a anon
-- key, bloquear o UID 1, apagar/mexer na linha dele em room_members e
-- gravar banimento no perfil dele. Bloqueios antigos contra o UID 1
-- apagados pela 023 não voltam.
drop trigger if exists falou_owner_no_block on public.blocked_users;
drop trigger if exists falou_owner_room_member on public.room_members;
drop trigger if exists falou_owner_no_ban on public.profiles;
drop function if exists public.falou_owner_no_block();
drop function if exists public.falou_owner_room_member();
drop function if exists public.falou_owner_no_ban();
drop function if exists public.falou_is_verified_owner();
