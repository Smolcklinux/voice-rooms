-- Rollback da migração 022: remove o registro de aceite da nuvem.
-- O registro local no aparelho continua existindo; sem as colunas, o
-- espelhamento volta a falhar em silêncio (best-effort no cliente).
alter table public.profiles drop column if exists terms_accepted_at;
alter table public.profiles drop column if exists terms_version;
