-- Fallou Chat Voice — migração 012 (convite para a sala pela lista de amigos)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 011. Sem ele, o convite para a sala só chega por
-- notificação push (quando configurada) — o convite dentro do app e o
-- "entrar direto na sala" precisam desta tabela.
-- Tabela nova: room_invites (alguém convida um amigo para a sua sala;
-- o convidado vê o convite ao abrir o app e entra direto na sala.
-- 1 convite pendente por amigo por sala).
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Convites para a sala
create table if not exists room_invites (
  id uuid primary key default gen_random_uuid(),
  room_code text not null,
  room_name text not null default 'Sala',
  from_uid bigint not null,
  from_name text not null default 'Alguém',
  to_uid bigint not null,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

-- RLS aberto (MVP)
alter table room_invites enable row level security;

create policy "public all room_invites" on room_invites for all using (true) with check (true);

-- Realtime: o convite chega ao vivo no aparelho do convidado
alter publication supabase_realtime add table room_invites;

create index if not exists room_invites_to_uid_idx on room_invites (to_uid, created_at desc);
