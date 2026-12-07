-- Migração 006 — Item 9: chaves de efeitos da sala por usuário.
-- Rodar no SQL Editor do Supabase (o app sincroniza best-effort; sem a
-- coluna, o valor continua valendo só neste aparelho).
alter table public.profiles
  add column if not exists room_fx jsonb;

comment on column public.profiles.room_fx is
  'Chaves de efeitos da sala do usuário: {"entryEffect": bool, "giftSound": bool} (item 9).';
