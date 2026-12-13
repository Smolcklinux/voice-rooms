alter table public.profiles add column if not exists room_code text;
create unique index if not exists profiles_room_code_key on public.profiles(room_code) where room_code is not null;
