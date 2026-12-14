-- Fallou Chat Voice — migração 040 (pet vestido visível para os outros)
-- Rode DEPOIS da 039. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL.
--
-- Estúdio do Pet (2026-12-14): até aqui os itens vestidos, a aura e o pet de exibição só
-- existiam neste aparelho. Estas colunas guardam a combinação para os
-- outros verem o pet vestido no perfil e no Planeta. O app valida os
-- IDs contra o catálogo ao gravar e ao ler (id inventado é ignorado,
-- um item por lugar do corpo), igual ao visual de moldura/balão (015).
--
-- COMO VERIFICAR (depois de aplicar)
-- select column_name from information_schema.columns
--  where table_name='profiles' and column_name in ('pet_equipped','pet_aura','pet_display');
-- E equipar itens no Estúdio: a linha do UID deve guardar os IDs.
--
-- ROLLBACK: 040_pet_vestido_rollback.sql

alter table public.profiles add column if not exists pet_equipped text[] not null default '{}';
alter table public.profiles add column if not exists pet_aura text;
alter table public.profiles add column if not exists pet_display text;
