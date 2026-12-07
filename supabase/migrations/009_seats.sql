-- Fallou Chat Voice — migração 009 (Fase 1 do SDK de voz próprio: assentos estilo ZEGOCLOUD)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 008. Sem ele, o app continua funcionando (assentos
-- passam a ser gerenciados só dentro da sala, sem persistência na nuvem).
-- Coluna nova: room_members.seat (0-7 = palco, NULL = plateia).
-- Tabela nova: seat_requests (pedidos para subir no palco; o host aprova
-- ou recusa a partir da lista — igual ao Live Audio Room Kit).
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Assento de quem está na sala (NULL = plateia, 0-7 = palco)
alter table room_members add column if not exists seat integer;

-- Pedidos para subir no palco (1 pedido por usuário por sala)
create table if not exists seat_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms(id) on delete cascade,
  uid bigint not null,
  display_name text not null default 'Convidado',
  requested_seat integer,
  created_at timestamptz not null default now(),
  unique (room_id, uid)
);

-- RLS aberto (MVP)
alter table seat_requests enable row level security;

create policy "public all seat_requests" on seat_requests for all using (true) with check (true);

-- Realtime: a lista de pedidos e os assentos atualizam ao vivo na sala
alter publication supabase_realtime add table seat_requests;
