-- Fallou Chat Voice — migração 011 (convite do host para a cadeira)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 010. Sem ele, o app continua funcionando (o convite
-- para a cadeira viaja pelo canal de dados do motor, sem persistência na
-- nuvem — convites não sobrevivem a uma reconexão).
-- Tabela nova: seat_invites (o host convida alguém da plateia para uma
-- cadeira; o convidado decide Aceitar ou Recusar. 1 convite por usuário
-- por sala; ao resolver, a linha é apagada).
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Convites do host para a cadeira
create table if not exists seat_invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  uid bigint not null,
  display_name text not null default 'Convidado',
  seat integer,
  invited_by_uid bigint not null,
  invited_by_name text not null default 'Host',
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  unique (room_id, uid)
);

-- RLS aberto (MVP)
alter table seat_invites enable row level security;

create policy "public all seat_invites" on seat_invites for all using (true) with check (true);

-- Realtime: o convite chega ao vivo no aparelho do convidado e do host
alter publication supabase_realtime add table seat_invites;
