-- Rollback da migração 040: volta ao pet vestido só neste aparelho.
alter table public.profiles drop column if exists pet_equipped;
alter table public.profiles drop column if exists pet_aura;
alter table public.profiles drop column if exists pet_display;
