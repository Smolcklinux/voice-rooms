-- Rollback da 028: remove link_my_auth_id. Os auth_id já vinculados
-- ficam gravados (inofensivos sem a Fatia B); para limpar também:
-- update public.profiles set auth_id = null;
drop function if exists public.link_my_auth_id(bigint);
