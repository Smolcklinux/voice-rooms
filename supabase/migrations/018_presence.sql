-- Fallou Chat Voice — migração 018 (presença online)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 017. Sem ele, o app continua funcionando (a presença
-- fica indisponível e a UI não mostra nada — best-effort, sem quebrar).
-- Coluna nova: profiles.last_seen_at. O app atualiza com heartbeat
-- (1x por minuto com o app aberto) e lê para mostrar "online" /
-- "visto por último" SÓ para amigos (follow mútuo) — a regra de quem vê
-- é do app, não do banco. RLS aberto, mesmo padrão MVP das migrações
-- anteriores (endurecer depois).

-- Última vez que o usuário esteve com o app aberto (heartbeat do app)
alter table profiles add column if not exists last_seen_at timestamptz;

-- Índice para buscar a presença de vários amigos de uma vez
create index if not exists profiles_last_seen_idx on profiles (last_seen_at);
