-- Fallou Chat Voice — rollback da migração 020 (painel /pn)
-- Rode SOMENTE se a 020 quebrar algo.
--
-- O QUE ESTE ROLLBACK FAZ
-- - Remove a função de promoção (ninguém troca de ID até reaplicar a 020).
-- - Remove o soft-delete de momentos (colunas hidden_* + política de
--   UPDATE): momentos removidos REAPARECEM no feed.
-- - Remove admin_grants: entregas ainda não resgatadas são perdidas
--   (as já resgatadas continuam no aparelho da pessoa).
-- - Remove as colunas de ban e de remoção de foto: quem estava
--   banido/suspenso VOLTA a entrar, e foto já removida pode voltar pelo
--   sync do aparelho da pessoa (a marca de remoção some junto).
--
-- O QUE ELE NÃO FAZ (de propósito)
-- - NÃO desfaz promoções de UID já feitas: quem virou staff continua com
--   o ID novo. Por isso a tabela uid_promotions e a trigger de
--   identidade ajustada FICAM: sem o mapa, o aparelho do promovido não
--   adota o ID novo; com a trigger antiga da 019, o perfil de um staff
--   promovido travaria em qualquer atualização. A trigger ajustada
--   continua bloqueando escalação pelo cliente (anon/authenticated não
--   mudam uid/e-mail/auth_id nem criam UID 1–50).
-- - Se NENHUMA promoção foi feita e você quiser voltar 100% ao estado
--   da 019, depois deste rollback rode também, manualmente:
--     drop table if exists public.uid_promotions;
--   e restaure a função falou_protect_profile_identity da migração 019.

drop function if exists public.promote_user_to_admin_uid(bigint, bigint);

drop policy if exists "moments_posts update" on public.moments_posts;
drop trigger if exists falou_protect_moment_post on public.moments_posts;
drop function if exists public.falou_protect_moment_post();
alter table public.moments_posts drop column if exists hidden_at;
alter table public.moments_posts drop column if exists hidden_by;
alter table public.moments_posts drop column if exists hidden_reason;

drop policy if exists "admin_grants select" on public.admin_grants;
drop policy if exists "admin_grants insert" on public.admin_grants;
drop policy if exists "admin_grants update" on public.admin_grants;
drop table if exists public.admin_grants;
drop function if exists public.falou_protect_admin_grant();

drop index if exists public.profiles_ban_protocol_uidx;
alter table public.profiles drop column if exists banned_at;
alter table public.profiles drop column if exists banned_until;
alter table public.profiles drop column if exists ban_reason;
alter table public.profiles drop column if exists banned_by;
alter table public.profiles drop column if exists ban_protocol;
alter table public.profiles drop column if exists photo_removed_at;
alter table public.profiles drop column if exists photo_removed_by;
