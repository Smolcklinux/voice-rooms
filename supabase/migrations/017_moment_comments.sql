-- Fallou Chat Voice — migração 017 (comentários do Momento na nuvem)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 016. Sem ele, o app continua funcionando em modo local
-- (os comentários ficam só no aparelho, como antes — as funções de db.ts
-- caem para o localStorage sem quebrar).
-- Tabela nova: moment_comments. Posts e curtidas já iam para a nuvem
-- (moments_posts / moment_likes, migração 002); os comentários eram o
-- único pedaço do Momento que ainda era só local.
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Comentários dos posts do feed Momento
create table if not exists moment_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references moments_posts(id) on delete cascade,
  uid bigint not null,
  display_name text not null default 'Convidado',
  body text not null,
  created_at timestamptz not null default now()
);

-- RLS ligado com política aberta (MVP, mesmo padrão das outras tabelas)
alter table moment_comments enable row level security;

create policy "public all moment_comments" on moment_comments for all using (true) with check (true);

-- Índices para carregar os comentários de um post (e de vários de uma vez)
create index if not exists moment_comments_post_idx on moment_comments (post_id, created_at);

-- Realtime: comentários chegam ao vivo para quem estiver com o feed aberto
alter publication supabase_realtime add table moment_comments;
