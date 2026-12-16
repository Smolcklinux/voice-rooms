-- Rollback da 058: remove busca/recompensa do painel e volta a
-- whitelist de admin_create_grant à da 053 (sem as 6 Constelações).
-- Não apaga welcome_claims nem créditos já concedidos.
begin;
set local check_function_bodies = off;
drop function if exists public.admin_search_users(text);
drop function if exists public.admin_grant_welcome_reward(bigint);
-- admin_create_grant: reaplicar a versão da 053 (arquivo
-- 053_fase2_posse_merito.sql, seção F) para restaurar a whitelist.
commit;
