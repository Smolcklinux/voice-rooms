-- Fallou Chat Voice — migração 002 (Parte 3: social)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS do schema.sql. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage sem quebrar).
-- Tabelas novas: follows, moments_posts, moment_likes, daily_tasks,
-- accessories_owned. Colunas novas: profiles.avatar_url, rooms.cover_url.
-- RLS aberto, mesmo padrão MVP do schema.sql (endurecer depois).

-- Seguir / deixar de seguir (relações reais entre usuários)
create table if not exists follows (
  id uuid primary key default gen_random_uuid(),
  follower_uid bigint not null,
  following_uid bigint not null,
  created_at timestamptz not null default now(),
  unique (follower_uid, following_uid)
);

-- Posts do feed Momento
create table if not exists moments_posts (
  id uuid primary key default gen_random_uuid(),
  uid bigint not null,
  display_name text not null default 'Convidado',
  avatar_color text default '#7C5CFF',
  avatar_url text,
  body text not null,
  image_url text,
  created_at timestamptz not null default now()
);

-- Curtidas dos posts de Momento
create table if not exists moment_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references moments_posts(id) on delete cascade,
  uid bigint not null,
  created_at timestamptz not null default now(),
  unique (post_id, uid)
);

-- Progresso das tarefas diárias (1 linha por usuário por dia)
create table if not exists daily_tasks (
  id uuid primary key default gen_random_uuid(),
  uid bigint not null,
  day date not null,
  messages_sent integer not null default 0,
  stage_seconds integer not null default 0,
  ludo_games integer not null default 0,
  hearts integer not null default 0,
  claimed jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  unique (uid, day)
);

-- Acessórios que o usuário possui (e qual está vestido por categoria)
create table if not exists accessories_owned (
  id uuid primary key default gen_random_uuid(),
  uid bigint not null,
  category text not null,
  accessory_id text not null,
  equipped boolean not null default false,
  created_at timestamptz not null default now(),
  unique (uid, category, accessory_id)
);

-- Foto do avatar (só a URL do Cloudinary; o arquivo fica no Cloudinary)
alter table profiles add column if not exists avatar_url text;

-- Foto da capa da sala (só a URL do Cloudinary)
alter table rooms add column if not exists cover_url text;

-- RLS ligado com políticas abertas (MVP, mesmo padrão do schema.sql)
alter table follows enable row level security;
alter table moments_posts enable row level security;
alter table moment_likes enable row level security;
alter table daily_tasks enable row level security;
alter table accessories_owned enable row level security;

create policy "public all follows" on follows for all using (true) with check (true);
create policy "public all moments_posts" on moments_posts for all using (true) with check (true);
create policy "public all moment_likes" on moment_likes for all using (true) with check (true);
create policy "public all daily_tasks" on daily_tasks for all using (true) with check (true);
create policy "public all accessories_owned" on accessories_owned for all using (true) with check (true);

-- Realtime: novos posts de Momento ao vivo
alter publication supabase_realtime add table moments_posts;
