-- Fallou Chat Voice — migração 004 (Parte 5b: apelidos + item 6: denúncias)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 003. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage sem quebrar).
-- Tabelas novas: reports, user_remarks.
-- RLS aberto, mesmo padrão MVP do schema.sql (endurecer depois).

-- Denúncias (item 6: enviadas por qualquer usuário, lidas pelo admin)
create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  reporter_uid bigint not null,
  target_uid bigint not null,
  target_type text not null default 'user',
  target_name text not null default '',
  reason text not null,
  details text not null default '',
  status text not null default 'pendente',
  created_at timestamptz not null default now()
);

-- Apelidos que eu dou para outros usuários (só visíveis para mim)
create table if not exists user_remarks (
  id uuid primary key default gen_random_uuid(),
  owner_uid bigint not null,
  target_uid bigint not null,
  remark text not null,
  created_at timestamptz not null default now(),
  unique (owner_uid, target_uid)
);

-- RLS ligado com políticas abertas (MVP, mesmo padrão do schema.sql)
alter table reports enable row level security;
alter table user_remarks enable row level security;

create policy "public all reports" on reports for all using (true) with check (true);
create policy "public all user_remarks" on user_remarks for all using (true) with check (true);
