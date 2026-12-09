-- 016_display_tag.sql — TAG escolhida pelo UID 1 (seletor no próprio perfil).
-- A TAG escolhida aparece para todo mundo (perfil + chat da sala).
-- 'none' esconde a TAG (para se passar por usuário comum); NULL = automática.
alter table public.profiles
  add column if not exists display_tag text;
