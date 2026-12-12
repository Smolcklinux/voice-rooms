-- Fallou Chat Voice — migração 021 (exclusão de conta — LGPD)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS das migrações 019 e 020. Sem ela, o botão "Excluir minha conta"
-- (aba Eu → configurações) avisa que a exclusão ainda não está ativa no
-- servidor e NÃO apaga nada — a conta continua logada.
--
-- O QUE FAZ
-- Cria a função delete_my_account(p_uid), que apaga de forma atômica o
-- perfil e TODOS os dados ligados ao UID: sala própria (cascade de
-- membros/chat/presentes/pedidos/convites/seguidores da sala), mensagens
-- em salas de outros, DMs enviadas e recebidas, posts/curtidas/comentários
-- do Momento, follows, bloqueios, apelidos, visitas, tarefas, acessórios,
-- inscrições push, convites, denúncias FEITAS pelo usuário e entregas do
-- painel (admin_grants, migração 020) destinadas a ele.
--
-- Denúncias CONTRA o usuário não são apagadas: ficam como registro de
-- moderação, como diz a Política de Privacidade.
--
-- POR QUE FUNÇÃO (e não reabrir DELETE nas tabelas)
-- A migração 019 tirou o DELETE direto de profiles/reports/gifts_log/
-- moments_* justamente para ninguém apagar histórico alheio com a anon
-- key. Esta função é SECURITY DEFINER (roda com os direitos do dono,
-- furando o RLS só dentro dela) e apaga apenas as linhas do UID pedido —
-- as políticas das tabelas continuam como a 019 deixou.
--
-- LIMITAÇÃO HONESTA (mesma da 019/020)
-- Sem identidade verificável no servidor (contas de e-mail são locais;
-- só o Google tem sessão), quem tiver a anon key e souber um UID pode
-- chamar esta função para esse UID — o mesmo nível de exposição que o
-- RLS atual já permite para apagar salas/DMs/follows de qualquer um.
-- Proteções incluídas mesmo assim:
--   * UID 1–50 (dono e equipe) é RECUSADO: ninguém apaga a equipe por
--     aqui, nem o próprio dono sem querer pelo app.
--   * Se o perfil já tiver auth_id (Fase 2, Supabase Auth), só a sessão
--     daquele usuário pode excluir a conta.
-- O fechamento real continua sendo a Fase 2 (migrar o login para o
-- Supabase Auth e restringir a função a auth.uid()).
--
-- COMO VERIFICAR (depois de aplicar)
-- select proname, prosecdef from pg_proc where proname = 'delete_my_account';
--   → 1 linha, prosecdef = true.
-- select public.delete_my_account(1);
--   → deve dar ERRO 'Contas administrativas não podem ser excluídas...'
--     (não apaga nada; é o teste da trava).
--
-- COMO REVERTER
-- O arquivo supabase/migrations/021_delete_account_rollback.sql apaga a
-- função (o botão volta a avisar que a exclusão não está ativa). Contas
-- já excluídas não voltam.

create or replace function public.delete_my_account(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_id uuid;
begin
  if p_uid is null or p_uid <= 0 then
    raise exception 'UID inválido.';
  end if;

  -- Dono e equipe (1–50) nunca são apagados por esta função.
  if p_uid <= 50 then
    raise exception 'Contas administrativas não podem ser excluídas pelo aplicativo.';
  end if;

  -- Fase 2: perfil ligado ao Supabase Auth só é excluído pela própria
  -- sessão. Hoje auth_id é nulo para todo mundo (migração 019), então
  -- esta trava ainda não barra nada — ela passa a valer quando o login
  -- migrar para o Supabase Auth.
  select auth_id into v_auth_id from public.profiles where uid = p_uid;
  if v_auth_id is not null and auth.uid() is distinct from v_auth_id then
    raise exception 'Sessão não confere com a conta.';
  end if;

  -- Momento: comentários e curtidas feitos em posts de outros; depois os
  -- posts próprios (o cascade apaga curtidas/comentários neles).
  delete from public.moment_comments where uid = p_uid;
  delete from public.moment_likes where uid = p_uid;
  delete from public.moments_posts where uid = p_uid;

  -- Mensagens privadas enviadas e recebidas (inclui o canal oficial).
  delete from public.direct_messages
   where from_uid = p_uid or to_uid = p_uid;

  -- Chat e presentes em salas de outras pessoas. Na sala própria, o
  -- cascade da sala abaixo apagaria de qualquer forma.
  delete from public.messages where uid = p_uid;
  delete from public.gifts_log
   where from_uid = p_uid or to_uid = p_uid;

  -- Presença, pedidos e convites em salas de outras pessoas.
  delete from public.seat_requests where uid = p_uid;
  delete from public.seat_invites
   where uid = p_uid or invited_by_uid = p_uid;
  delete from public.room_invites
   where from_uid = p_uid or to_uid = p_uid;
  delete from public.room_followers where uid = p_uid;
  delete from public.room_members where uid = p_uid;

  -- Sala própria: o cascade apaga membros, chat, presentes, pedidos de
  -- palco, convites de cadeira e seguidores que restarem nela.
  delete from public.rooms where owner_uid = p_uid;

  -- Social, progresso e notificações.
  delete from public.follows
   where follower_uid = p_uid or following_uid = p_uid;
  delete from public.blocked_users
   where blocker_uid = p_uid or blocked_uid = p_uid;
  delete from public.user_remarks
   where owner_uid = p_uid or target_uid = p_uid;
  delete from public.profile_visits
   where visited_uid = p_uid or visitor_uid = p_uid;
  delete from public.daily_tasks where uid = p_uid;
  delete from public.accessories_owned where uid = p_uid;
  delete from public.push_subscriptions where uid = p_uid;

  -- Denúncias feitas pelo usuário. Denúncias contra ele ficam como
  -- registro de moderação (Política de Privacidade, seção 4/6).
  delete from public.reports where reporter_uid = p_uid;

  -- Entregas do painel destinadas ao usuário (migração 020). Se a 020
  -- ainda não foi aplicada, a tabela não existe e o passo é pulado.
  -- Entregas CRIADAS pelo usuário ficam (são presentes pendentes de
  -- outras pessoas).
  if to_regclass('public.admin_grants') is not null then
    delete from public.admin_grants where to_uid = p_uid;
  end if;

  -- Perfil por último: nome, e-mail, foto, capa, presença (last_seen_at),
  -- saldos da nuvem, visual equipado e estado de banimento vão junto.
  delete from public.profiles where uid = p_uid;

  return true;
end;
$$;

revoke all on function public.delete_my_account(bigint) from public;
grant execute on function public.delete_my_account(bigint) to anon, authenticated;

comment on function public.delete_my_account(bigint) is
  'Exclusão de conta (LGPD, migração 021): apaga o perfil e todos os dados do UID de forma atômica. Recusa UID 1–50 (dono/equipe). Denúncias contra o usuário ficam como registro de moderação.';
