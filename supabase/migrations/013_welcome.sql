-- Fallou Chat Voice — migração 013 (mensagem automática de boas-vindas)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 012. Sem ele, o app continua funcionando (a mensagem
-- de boas-vindas fica só neste aparelho e não aparece para quem entra de
-- outro aparelho — o updateRoom tenta sem a coluna e salva o resto).
-- Coluna nova em rooms: welcome_message (texto do dono, até 200 caracteres;
-- vazia/nula = nenhuma mensagem automática quando alguém entra na sala).

alter table rooms add column if not exists welcome_message text;
