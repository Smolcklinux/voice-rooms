-- Rollback da 077: remove fila, configuração e RPCs de feedback.
-- Apaga as mensagens da fila e o número cadastrado; só rodar se o
-- Gabriel mandar desfazer a caixa de feedback inteira.
begin;
drop function if exists public.admin_set_feedback_whatsapp(text);
drop function if exists public.admin_set_feedback_status(bigint, text);
drop function if exists public.admin_list_feedback(integer);
drop function if exists public.submit_feedback(text, text, text);
drop table if exists public.feedback_whatsapp_config;
drop table if exists public.feedback_messages;
commit;
