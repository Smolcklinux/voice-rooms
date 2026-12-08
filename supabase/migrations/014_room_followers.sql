-- Fallou Chat Voice — migração 014 (seguir a sala / membros da sala)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 013. Sem ele, o app continua funcionando (seguir a sala
-- fica só neste aparelho — os membros não aparecem para quem entra de outro
-- aparelho).
-- Tabela nova: room_followers (quem segue a sala e entra para os membros
-- dela. 1 linha por usuário por sala; ao deixar de seguir, a linha some).
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Seguidores/membros da sala
create table if not exists room_followers (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  uid bigint not null,
  followed_at timestamptz not null default now(),
  unique (room_id, uid)
);

-- RLS aberto (MVP)
alter table room_followers enable row level security;

create policy "public all room_followers" on room_followers for all using (true) with check (true);

-- Realtime: a lista de membros atualiza ao vivo para quem está na sala
alter publication supabase_realtime add table room_followers;

create index if not exists room_followers_room_idx on room_followers (room_id, followed_at desc);
