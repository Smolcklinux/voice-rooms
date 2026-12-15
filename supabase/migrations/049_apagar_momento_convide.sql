-- Fallou Chat Voice — migração 049 (apagar Momento/comentário na nuvem
-- + exclusão de conta apagando também o Convide e Ganhe)
-- Rode DEPOIS da migração 048, no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. Preparada, NÃO aplicada ainda:
-- aplicar só com aprovação do Gabriel, junto da publicação do cliente
-- que chama as RPCs (db.ts deleteOwnMomentOnCloud /
-- deleteOwnMomentCommentOnCloud). Cliente novo funciona antes da
-- migração (RPC ausente = aviso honesto + lápide local) e depois.
--
-- O QUE MUDA
-- 1. delete_own_moment(p_post_id): o AUTOR apaga o próprio post de
--    verdade (linha sai; curtidas e comentários caem pelo cascade das
--    migrações 002/017). Prova de dono = sessão verificada: perfil
--    vinculado (auth_id = auth.uid()) ou e-mail confirmado da sessão
--    igual ao e-mail do perfil — mesma prova da exclusão de conta
--    (027). Sem a exceção transitória de usuário não vinculado da
--    048: o id do post é público no feed, então aceitar UID declarado
--    deixaria qualquer um apagar post alheio com a anon key. Conta
--    sem sessão verificada continua apagando só neste aparelho
--    (lápide local) até vincular/entrar com o Google.
--    Staff verificada UID 1–3 (painel completo) também apaga post de
--    terceiro; staff UID 4–50 continua só no soft-delete existente
--    (admin_set_moment_hidden, 025) — esta migração não amplia o
--    poder dela para exclusão definitiva. Post do UID 1 só o próprio
--    UID 1 apaga (imunidade, igual à 025).
-- 2. delete_own_moment_comment(p_comment_id): mesma regra para o
--    comentário do autor (staff 1–3 idem; comentário do UID 1 só ele).
-- 3. delete_my_account: mesma função da 027 (mesmas travas: sessão
--    verificada do dono, UID 1–50 recusado) + apagar as tabelas do
--    Convide e Ganhe (042: invite_chests, invites como convidante e
--    como convidado, invite_codes), com guarda to_regclass. Veio da
--    proposta docs/exclusao-conta-convide-proposta.sql, conferida
--    linha a linha contra a 027: a única diferença são esses três
--    deletes guardados, por isso entrou nesta migração.
--
-- IDEMPOTENTE: rodar de novo não quebra (create or replace); apagar
-- post/comentário que já sumiu devolve true (o objetivo já foi
-- atingido), sem apagar nada de outra pessoa — o DELETE é sempre
-- amarrado ao id + autor conferido.
--
-- LIMITES
-- - Exclusão definitiva é irreversível (rollback não traz dado de
--   volta; só remove as RPCs e volta a delete_my_account da 027).
-- - A foto do momento no Cloudinary NÃO é apagada aqui (exige API
--   assinada no servidor, igual à exclusão de conta).
-- - Usuário do Supabase Auth não é apagado na exclusão de conta
--   (exige service role) — limite já documentado em src/lib/account.ts.
--
-- COMO VERIFICAR (depois de aplicar)
-- 1. select proname, prosecdef from pg_proc where proname in
--    ('delete_own_moment','delete_own_moment_comment',
--     'falou_session_owner_uid','delete_my_account');
--    -> 4 linhas, prosecdef=true em todas.
-- 2. select has_function_privilege('anon',
--      'public.delete_own_moment(uuid)', 'execute'),
--    has_function_privilege('anon',
--      'public.delete_own_moment_comment(uuid)', 'execute');
--    -> false, false. (authenticated = true; a prova é dentro.)
-- 3. No app, com conta Google vinculada: publicar momento, apagar
--    pelo feed e pelo perfil (Momentos) e confirmar que some para
--    outro aparelho; comentar e apagar o comentário idem. Sem sessão
--    verificada, o aviso continua sendo o honesto (só neste aparelho).
-- 4. Excluir conta de teste que convidou alguém: invite_codes,
--    invites e invite_chests dela somem junto (select count(*) ...).
--
-- ROLLBACK: 049_apagar_momento_convide_rollback.sql

-- ============ A. Quem é o dono da sessão verificada? ============
-- Perfil vinculado (auth_id) tem preferência; senão, e-mail confirmado
-- da sessão igual ao e-mail do perfil (login Google). Null = sem
-- sessão verificada (anon ou conta não vinculada). Interno: sem grant
-- para anon/authenticated — só as RPCs SECURITY DEFINER abaixo chamam
-- (mesmo padrão de falou_can_act_for na 048).
create or replace function public.falou_session_owner_uid()
returns bigint
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.uid
    from public.profiles p
   where (auth.uid() is not null and p.auth_id = auth.uid())
      or (public.falou_confirmed_auth_email() is not null
          and lower(coalesce(p.email, '')) = public.falou_confirmed_auth_email())
   order by (auth.uid() is not null and p.auth_id = auth.uid()) desc, p.uid
   limit 1;
$$;

revoke all on function public.falou_session_owner_uid() from public;
revoke all on function public.falou_session_owner_uid() from anon;
revoke all on function public.falou_session_owner_uid() from authenticated;

-- ============ B. Autor apaga o próprio Momento ============
create or replace function public.delete_own_moment(p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author bigint;
  v_actor bigint;
  v_staff bigint;
begin
  if p_post_id is null then
    return true;
  end if;
  select uid into v_author
    from public.moments_posts where id = p_post_id;
  if not found then
    return true; -- já apagado: idempotente, nada de outra pessoa sai
  end if;
  v_actor := public.falou_session_owner_uid();
  v_staff := public.falou_verified_actor_uid(3);
  if v_author = 1 and coalesce(v_actor, 0) <> 1 then
    raise exception 'Momento do dono do app (UID 1) só ele mesmo apaga.'
      using errcode = '42501';
  end if;
  if coalesce(v_actor, 0) <> v_author and v_staff is null then
    raise exception 'Sessão verificada necessária: só o autor do momento (ou staff UID 1–3) apaga na nuvem.'
      using errcode = '42501';
  end if;
  -- Cascade (002/017) leva curtidas e comentários do post junto.
  delete from public.moments_posts
   where id = p_post_id and uid = v_author;
  return true;
end;
$$;

revoke all on function public.delete_own_moment(uuid) from public;
revoke all on function public.delete_own_moment(uuid) from anon;
grant execute on function public.delete_own_moment(uuid) to authenticated;

-- ============ C. Autor apaga o próprio comentário ============
create or replace function public.delete_own_moment_comment(p_comment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author bigint;
  v_actor bigint;
  v_staff bigint;
begin
  if p_comment_id is null then
    return true;
  end if;
  select uid into v_author
    from public.moment_comments where id = p_comment_id;
  if not found then
    return true; -- já apagado: idempotente
  end if;
  v_actor := public.falou_session_owner_uid();
  v_staff := public.falou_verified_actor_uid(3);
  if v_author = 1 and coalesce(v_actor, 0) <> 1 then
    raise exception 'Comentário do dono do app (UID 1) só ele mesmo apaga.'
      using errcode = '42501';
  end if;
  if coalesce(v_actor, 0) <> v_author and v_staff is null then
    raise exception 'Sessão verificada necessária: só o autor do comentário (ou staff UID 1–3) apaga na nuvem.'
      using errcode = '42501';
  end if;
  delete from public.moment_comments
   where id = p_comment_id and uid = v_author;
  return true;
end;
$$;

revoke all on function public.delete_own_moment_comment(uuid) from public;
revoke all on function public.delete_own_moment_comment(uuid) from anon;
grant execute on function public.delete_own_moment_comment(uuid) to authenticated;

-- ============ D. Exclusão de conta também apaga o Convide (042) ============
-- Mesma função da 027 + invite_chests/invites/invite_codes guardados
-- por to_regclass (proposta docs/exclusao-conta-convide-proposta.sql).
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
