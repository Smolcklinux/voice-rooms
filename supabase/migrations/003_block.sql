-- Fallou Chat Voice — migração 003 (Parte 5: bloqueio)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 002. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage sem quebrar).
-- Tabela nova: blocked_users. Coluna nova: profiles.gender (usada pelo
-- filtro de gênero do Planeta; o código já sincroniza best-effort).
-- RLS aberto, mesmo padrão MVP do schema.sql (endurecer depois).

-- Bloqueios (relações reais entre usuários)
create table if not exists blocked_users (
  id uuid primary key default gen_random_uuid(),
  blocker_uid bigint not null,
  blocked_uid bigint not null,
  created_at timestamptz not null default now(),
  unique (blocker_uid, blocked_uid)
);

-- Gênero do perfil (opcional, informado no cadastro/perfil)
alter table profiles add column if not exists gender text;

-- RLS ligado com políticas abertas (MVP, mesmo padrão do schema.sql)
alter table blocked_users enable row level security;

create policy "public all blocked_users" on blocked_users for all using (true) with check (true);
