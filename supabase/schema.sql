-- Fallou Chat Voice — schema do Supabase (plano gratuito)
-- Rode este arquivo inteiro no SQL Editor do Supabase (projeto fallou-chat-voice).
-- Tabelas: profiles, rooms, room_members, messages, gifts_log.
-- UID numérico: usuários comuns começam em 100000;
-- IDs 1 a 50 são reservados para administradores (Gabriel = 1).

-- Sequência de UID comum (a partir de 100000; 1–50 são admins, Gabriel = 1)
create sequence if not exists user_uid_seq start with 100000 increment by 1;

create or replace function next_user_uid()
returns bigint
language sql
as $$ select nextval('user_uid_seq') $$;

-- Perfis
create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  uid bigint unique not null,
  email text unique,
  display_name text not null default 'Convidado',
  age_range text,
  interests text[] default '{}',
  language text default 'Português',
  vibe text default 'Descontraída',
  avatar_color text default '#7C5CFF',
  coins integer not null default 1000,
  xp integer not null default 0,
  level integer not null default 1,
  is_admin boolean not null default false,
  provider text default 'email',
  created_at timestamptz not null default now()
);

-- Salas: 1 sala por usuário (unique em owner_uid)
create table if not exists rooms (
  id uuid primary key default gen_random_uuid(),
  owner_uid bigint unique not null,
  code text unique not null,
  title text not null,
  theme text not null default 'Bate-papo',
  language text not null default 'Português',
  vibe text not null default 'Descontraída',
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Quem está dentro da sala (ouvinte ou no palco)
create table if not exists room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  uid bigint not null,
  display_name text not null default 'Convidado',
  is_speaker boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (room_id, uid)
);

-- Chat da sala
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  uid bigint not null,
  display_name text not null default 'Convidado',
  body text not null,
  created_at timestamptz not null default now()
);

-- Histórico de presentes
create table if not exists gifts_log (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  from_uid bigint not null,
  to_uid bigint not null,
  gift_id text not null,
  amount integer not null,
  created_at timestamptz not null default now()
);

-- RLS ligado com políticas abertas (MVP: o app usa a anon key; endurecer depois)
alter table profiles enable row level security;
alter table rooms enable row level security;
alter table room_members enable row level security;
alter table messages enable row level security;
alter table gifts_log enable row level security;

create policy "public all profiles" on profiles for all using (true) with check (true);
create policy "public all rooms" on rooms for all using (true) with check (true);
create policy "public all room_members" on room_members for all using (true) with check (true);
create policy "public all messages" on messages for all using (true) with check (true);
create policy "public all gifts_log" on gifts_log for all using (true) with check (true);

-- Realtime: lista de salas, chat e presença ao vivo
alter publication supabase_realtime add table rooms;
alter publication supabase_realtime add table messages;
alter publication supabase_realtime add table room_members;
