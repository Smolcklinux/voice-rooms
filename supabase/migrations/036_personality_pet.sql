-- Teste de personalidade + cadastro novo (pet, nascimento, país, privacidade de idade).
alter table public.profiles add column if not exists pet_id text;
alter table public.profiles add column if not exists birth_date date;
alter table public.profiles add column if not exists country text;
alter table public.profiles add column if not exists hide_age boolean not null default false;
