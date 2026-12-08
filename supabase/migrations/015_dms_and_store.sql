-- Fallou Chat Voice — migração 015 (DMs na nuvem + loja: balões e molduras)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 014. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage sem quebrar).
-- Tabelas novas: direct_messages. Colunas novas: messages.bubble_id,
-- profiles.equipped_frame, profiles.equipped_bubble.
-- RLS aberto, mesmo padrão MVP das migrações anteriores (endurecer depois).

-- Mensagens diretas (DMs) entre dois usuários — antes só existiam no
-- aparelho de quem enviou. O áudio continua no Cloudinary (só a URL fica aqui).
create table if not exists direct_messages (
  id uuid primary key default gen_random_uuid(),
  from_uid bigint not null,
  to_uid bigint not null,
  text text not null default '',
  audio_url text,
  audio_duration numeric,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

-- Balão de chat equipado de quem escreveu (id do catálogo de acessórios) —
-- para o histórico da sala mostrar o balão mesmo para quem entrou depois.
alter table messages add column if not exists bubble_id text;

-- Visual equipado do usuário (moldura do avatar + balão de chat) — lido
-- pelos outros aparelhos em listas, perfil e DMs. A posse dos itens
-- continua local (igual às moedas); aqui só vai o que está vestido.
alter table profiles add column if not exists equipped_frame text;
alter table profiles add column if not exists equipped_bubble text;

-- RLS ligado com políticas abertas (MVP, mesmo padrão das outras tabelas)
alter table direct_messages enable row level security;

create policy "public all direct_messages" on direct_messages for all using (true) with check (true);

-- Índices para carregar a conversa entre dois usuários e as não lidas
create index if not exists direct_messages_pair_idx on direct_messages (from_uid, to_uid, created_at);
create index if not exists direct_messages_to_idx on direct_messages (to_uid, created_at);

-- Realtime: DMs chegam ao vivo no aparelho do destinatário
alter publication supabase_realtime add table direct_messages;
