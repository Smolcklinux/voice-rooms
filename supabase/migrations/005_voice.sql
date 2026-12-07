-- Fallou Chat Voice — migração 005 (item 7: mensagens de voz; item 8: chamada 1 a 1)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 004. Sem ele, o app continua funcionando em modo local
-- (as funções de db.ts caem para o localStorage/PeerJS sem quebrar).
-- Colunas novas: messages.audio_url, messages.audio_duration (voz),
-- profiles.peer_id (chamada 1 a 1 — o peer do PeerJS, atualizado no login).
-- RLS aberto, mesmo padrão MVP do schema.sql (endurecer depois).

-- Áudio da mensagem de voz (só a URL do Cloudinary; o arquivo fica no Cloudinary)
alter table messages add column if not exists audio_url text;
alter table messages add column if not exists audio_duration integer;

-- Peer do usuário para a chamada 1 a 1 (item 8)
alter table profiles add column if not exists peer_id text;
