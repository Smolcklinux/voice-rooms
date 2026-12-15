-- Fallou Chat Voice — migração 050 (Realtime: cristais do painel e banimento na hora)
-- Rode DEPOIS da migração 049, no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. NÃO apaga nenhum dado.
-- Preparada em 2026-12-15; aplicação é decisão do Gabriel (não foi aplicada).
--
-- PROBLEMA
-- O painel /pn manda cristais/moldura (admin_grants) ou bane (profiles.
-- banned_*) e o usuário só via ao recarregar o app: o cliente conferia
-- na abertura, a cada 60 s e ao voltar para a aba, porque profiles e
-- admin_grants NÃO estavam na publication supabase_realtime.
--
-- O QUE FAZ
-- Adiciona public.profiles e public.admin_grants à publication
-- supabase_realtime. O cliente novo (src/lib/realtimeWatch.ts) assina
-- postgres_changes filtrado pelo próprio UID:
--   - INSERT em admin_grants (to_uid = meu UID)  -> resgata na hora;
--   - UPDATE em profiles   (uid = meu UID)       -> tela de banido /
--     desbanimento / remoção de foto na hora, sem recarregar.
-- O evento é só o gatilho: saldo e banimento são reconferidos pela
-- leitura normal (resgate condicional anti-duplicidade continua igual).
-- Sem esta migração, o cliente novo continua funcionando pelo polling
-- curto de reserva (15 s com a aba visível + voltar para a aba/foco).
--
-- PRIVACIDADE (conferido antes de preparar)
-- - RLS já ligada nas duas tabelas, com policy de SELECT existente
--   (profiles: migração 019; admin_grants: migração 020). O Realtime só
--   entrega INSERT/UPDATE a quem poderia SELECT a linha.
-- - Colunas fechadas na 048 (email, birth_date etc.) continuam fechadas:
--   o Realtime monta o payload só com colunas que o papel do assinante
--   pode SELECT, e o cliente ainda pede `select` com apenas as colunas
--   de banimento/entrega. Nada de e-mail ou nascimento no payload.
-- - NÃO usa replica identity full: UPDATE filtrado pelo UID lê a linha
--   nova; o `old` continua só com a chave primária (menos exposição).
-- - admin_grants já era legível com a anon key (policy da 020); esta
--   migração não abre leitura nova, só empurra o aviso de INSERT novo
--   para quem assinou filtrado pelo próprio UID.
--
-- COMO VERIFICAR (depois de aplicar)
-- 1. select tablename from pg_publication_tables
--     where pubname = 'supabase_realtime'
--       and tablename in ('profiles', 'admin_grants');
--    -> 2 linhas.
-- 2. Com o app aberto em outro aparelho/conta: mandar cristais pelo
--    painel /pn -> saldo sobe e a celebração aparece sem recarregar.
--    Banir pelo painel -> a tela de banimento abre na hora (inclusive
--    dentro de sala). Desbanir -> volta ao app sem recarregar.
-- 3. Rollback: 050_realtime_cristais_banimento_rollback.sql tira as
--    duas tabelas da publication (volta ao polling de reserva).

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'admin_grants'
  ) then
    alter publication supabase_realtime add table public.admin_grants;
  end if;
end $$;
