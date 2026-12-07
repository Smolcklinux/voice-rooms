-- Fallou Chat Voice — migração 010 (página de perfil dedicada + Meus Visitantes)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 009. Sem ele, o app continua funcionando (capa/assinatura/
-- tags e visitantes ficam só no aparelho, sem persistência na nuvem).
-- Colunas novas em profiles: cover_photos (até 3 fotos de capa), bio
-- (assinatura), tags.
-- Tabela nova: profile_visits (quem visitou o perfil; 1 linha por par
-- visitante/visitado, a visita repetida só atualiza a data).
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Capa/assinatura/tags do perfil
alter table profiles add column if not exists cover_photos text[] not null default '{}';
alter table profiles add column if not exists bio text;
alter table profiles add column if not exists tags text[] not null default '{}';

-- Visitas ao perfil (1 visita registrada por visitante por perfil)
create table if not exists profile_visits (
  id uuid primary key default gen_random_uuid(),
  visited_uid bigint not null,
  visitor_uid bigint not null,
  visitor_name text not null default 'Usuário',
  visitor_avatar_url text,
  visited_at timestamptz not null default now(),
  unique (visited_uid, visitor_uid)
);

-- RLS aberto (MVP)
alter table profile_visits enable row level security;

create policy "public all profile_visits" on profile_visits for all using (true) with check (true);

-- Realtime: a lista de visitantes atualiza ao vivo na aba Eu
alter publication supabase_realtime add table profile_visits;
