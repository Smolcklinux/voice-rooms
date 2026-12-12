-- Fallou Chat Voice — migração 022 (registro de aceite dos Termos)
-- Rode no SQL Editor do Supabase DEPOIS da 021.
--
-- Guarda quando cada usuário aceitou os Termos de Uso e a Política de
-- Privacidade e qual versão (LEGAL_VERSION em src/lib/legal.ts).
-- É a prova do aceite para LGPD/CDC: sem registro, não há como
-- demonstrar que a pessoa concordou, nem com qual texto.
-- O cliente grava via UPDATE em profiles (política "profiles update"
-- da migração 019 já permite); nenhuma política nova é necessária.

alter table public.profiles
  add column if not exists terms_accepted_at timestamptz;
alter table public.profiles
  add column if not exists terms_version text;

comment on column public.profiles.terms_accepted_at is
  'Quando o usuário aceitou os Termos/Política (migração 022). Nulo = ainda não registrou aceite nesta versão.';
comment on column public.profiles.terms_version is
  'Versão dos Termos/Política aceita (ex.: 2026-12-12).';

-- VERIFICAR depois de aplicar:
-- select column_name from information_schema.columns
--   where table_name='profiles' and column_name like 'terms%';
-- Deve listar terms_accepted_at e terms_version.
