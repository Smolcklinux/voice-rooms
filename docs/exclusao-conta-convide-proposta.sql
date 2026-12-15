-- PROPOSTA (NÃO APLICADA) — exclusão de conta completa com Convide e Ganhe.
-- Aguardando aprovação do Gabriel para virar migração numerada (próxima
-- livre) e ser aplicada no Supabase. Gerada em 2026-12-14 a partir da
-- 027 (mesma função, mesmas travas) + tabelas da 042, que nasceram
-- depois e hoje NÃO são apagadas na exclusão:
--   invite_codes (código do usuário), invites (como convidante e como
--   convidado — a contagem de quem o convidou cai, como deve ser) e
--   invite_chests (baús abertos).
-- Guardas to_regclass: se a 042 não estiver aplicada, os passos são
-- pulados e a função continua válida.
-- Limites que esta SQL não resolve: mídia no Cloudinary (exige API
-- assinada no servidor) e usuário do Supabase Auth (exige service
-- role) — documentados em src/lib/account.ts.
--
create or replace function public.delete_my_account(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth_id uuid;
  v_email text;
  v_actor_email text;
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
  select auth_id, lower(coalesce(email, '')) into v_auth_id, v_email
    from public.profiles where uid = p_uid;
  if not found then
    raise exception 'Conta não encontrada.';
  end if;
  -- Contenção 027: só a própria sessão verificada exclui a conta.
  -- Vale por auth_id (Fase 2) ou por e-mail confirmado no Supabase Auth
  -- igual ao e-mail do perfil (login Google). Conta só local (sem
  -- sessão) não exclui por aqui até a Fase 2 — pede ao suporte.
  v_actor_email := public.falou_confirmed_auth_email();
  if not (
    (v_auth_id is not null and auth.uid() is not distinct from v_auth_id)
    or (v_actor_email is not null and v_email <> '' and v_actor_email = v_email)
  ) then
    raise exception 'Sessão verificada necessária: entre com o Google para excluir a conta ou fale com o suporte.'
      using errcode = '42501';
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


  -- Convide e Ganhe (042): código, convites e baús do usuário.
  if to_regclass('public.invite_chests') is not null then
    delete from public.invite_chests where uid = p_uid;
  end if;
  if to_regclass('public.invites') is not null then
    delete from public.invites
     where inviter_uid = p_uid or invitee_uid = p_uid;
  end if;
  if to_regclass('public.invite_codes') is not null then
    delete from public.invite_codes where uid = p_uid;
  end if;

  -- Perfil por último: nome, e-mail, foto, capa, presença (last_seen_at),
  -- saldos da nuvem, visual equipado e estado de banimento vão junto.
  delete from public.profiles where uid = p_uid;

  return true;
end;
$$;

revoke all on function public.delete_my_account(bigint) from public;
revoke all on function public.delete_my_account(bigint) from anon;
grant execute on function public.delete_my_account(bigint) to authenticated;

