-- Fallou Chat Voice — migração 031: corrige a troca de ID do painel.
-- Bug (reproduzido em 2026-12-12): promote_user_to_admin_uid quebrava com
-- 'column reference "new_uid" is ambiguous' — as colunas de saída
-- (old_uid/new_uid do RETURNS TABLE) colidem com as colunas de
-- uid_promotions nas consultas internas. A troca nunca acontecia.
-- Correção: #variable_conflict use_column (nome solto = coluna da tabela;
-- parâmetros já são p_old_uid/p_new_uid, sem ambiguidade).
-- Mesma função da 026, só com a diretiva. Rollback: 031_..._rollback.sql
-- (volta à função da 026, com o bug).

create or replace function public.promote_user_to_admin_uid(
  p_old_uid bigint,
  p_new_uid bigint
)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_email text;
  actor_uid bigint;
  target public.profiles%rowtype;
  orphan boolean;
begin
  -- Quem promove vem da sessão verificada, nunca de parâmetro do
  -- cliente. Prova em auth.users (migração 025/026): sem confiar em
  -- user_metadata (editável) nem em claim que o JWT não traz no topo —
  -- era um dos motivos de a troca de ID falhar para o próprio dono.
  actor_email := public.falou_confirmed_auth_email();
  if actor_email is null or actor_email = '' then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para trocar IDs.'
      using errcode = '42501';
  end if;

  select p.uid into actor_uid
    from public.profiles p
   where lower(coalesce(p.email, '')) = actor_email
     and p.uid between 1 and 3
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and (p.uid = 1 or p.panel_revoked_at is null)
   order by p.uid
   limit 1;
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão Google do mesmo e-mail do perfil e painel ativo pode trocar IDs.'
      using errcode = '42501';
  end if;

  if p_new_uid < 2 or p_new_uid > 50 then
    raise exception 'O novo ID precisa ser administrativo livre entre 2 e 50.';
  end if;
  if p_old_uid is null or p_old_uid <= 1 then
    raise exception 'Não dá para trocar o ID do UID 1.';
  end if;
  if p_old_uid = p_new_uid then
    raise exception 'O usuário já está nesse ID.';
  end if;
  if actor_uid = p_old_uid then
    raise exception 'Você não pode trocar o seu próprio ID por aqui. Peça para outro dono.';
  end if;
  if actor_uid <> 1 and (p_old_uid <= 3 or p_new_uid <= 3) then
    raise exception 'Só o UID 1 mexe nos IDs 1, 2 e 3.';
  end if;

  -- Uma promoção por vez para o mesmo slot.
  perform pg_advisory_xact_lock(hashtext('fallou-admin-uid-' || p_new_uid::text));

  select * into target from public.profiles where uid = p_old_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_old_uid;
  end if;
  if target.banned_at is not null
     and (target.banned_until is null or target.banned_until > now()) then
    raise exception 'Usuário banido/suspenso não pode ser promovido. Desbane primeiro.';
  end if;
  if exists (select 1 from public.profiles where uid = p_new_uid) then
    raise exception 'O UID % já está ocupado. Escolha outro ID livre.', p_new_uid;
  end if;
  if exists (
    select 1 from public.uid_promotions
     where new_uid = p_new_uid and adopted_at is null
  ) then
    raise exception 'O UID % ainda aguarda a adoção de uma promoção anterior. Escolha outro ID.', p_new_uid;
  end if;

  -- Slot livre de verdade: sem referências órfãs de um ocupante antigo,
  -- senão o promovido herdaria sala, DMs, presentes e histórico de outro.
  select exists (
    select 1 from public.profiles where banned_by = p_new_uid or photo_removed_by = p_new_uid
    union all select 1 from public.rooms where owner_uid = p_new_uid
    union all select 1 from public.room_members where uid = p_new_uid
    union all select 1 from public.messages where uid = p_new_uid
    union all select 1 from public.gifts_log where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.follows where follower_uid = p_new_uid or following_uid = p_new_uid
    union all select 1 from public.moments_posts where uid = p_new_uid or hidden_by = p_new_uid
    union all select 1 from public.moment_likes where uid = p_new_uid
    union all select 1 from public.moment_comments where uid = p_new_uid
    union all select 1 from public.daily_tasks where uid = p_new_uid
    union all select 1 from public.accessories_owned where uid = p_new_uid
    union all select 1 from public.blocked_users where blocker_uid = p_new_uid or blocked_uid = p_new_uid
    union all select 1 from public.reports where reporter_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.user_remarks where owner_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.push_subscriptions where uid = p_new_uid
    union all select 1 from public.seat_requests where uid = p_new_uid
    union all select 1 from public.profile_visits where visited_uid = p_new_uid or visitor_uid = p_new_uid
    union all select 1 from public.seat_invites where uid = p_new_uid or invited_by_uid = p_new_uid
    union all select 1 from public.room_invites where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.room_followers where uid = p_new_uid
    union all select 1 from public.direct_messages where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.admin_grants where to_uid = p_new_uid or created_by = p_new_uid
    union all select 1 from public.uid_promotions where promoted_by = p_new_uid
  ) into orphan;
  if orphan then
    raise exception 'O UID % tem histórico de um ocupante antigo e não pode ser reutilizado. Escolha outro ID livre.', p_new_uid;
  end if;

  -- Troca atômica em todas as referências ao UID antigo.
  update public.profiles set banned_by = p_new_uid where banned_by = p_old_uid;
  update public.profiles set photo_removed_by = p_new_uid where photo_removed_by = p_old_uid;
  update public.rooms set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.room_members set uid = p_new_uid where uid = p_old_uid;
  update public.messages set uid = p_new_uid where uid = p_old_uid;
  update public.gifts_log set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.gifts_log set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.follows set follower_uid = p_new_uid where follower_uid = p_old_uid;
  update public.follows set following_uid = p_new_uid where following_uid = p_old_uid;
  update public.moments_posts set uid = p_new_uid where uid = p_old_uid;
  update public.moments_posts set hidden_by = p_new_uid where hidden_by = p_old_uid;
  update public.moment_likes set uid = p_new_uid where uid = p_old_uid;
  update public.moment_comments set uid = p_new_uid where uid = p_old_uid;
  update public.daily_tasks set uid = p_new_uid where uid = p_old_uid;
  update public.accessories_owned set uid = p_new_uid where uid = p_old_uid;
  update public.blocked_users set blocker_uid = p_new_uid where blocker_uid = p_old_uid;
  update public.blocked_users set blocked_uid = p_new_uid where blocked_uid = p_old_uid;
  update public.reports set reporter_uid = p_new_uid where reporter_uid = p_old_uid;
  update public.reports set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.user_remarks set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.user_remarks set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.push_subscriptions set uid = p_new_uid where uid = p_old_uid;
  update public.seat_requests set uid = p_new_uid where uid = p_old_uid;
  update public.profile_visits set visited_uid = p_new_uid where visited_uid = p_old_uid;
  update public.profile_visits set visitor_uid = p_new_uid where visitor_uid = p_old_uid;
  update public.seat_invites set uid = p_new_uid where uid = p_old_uid;
  update public.seat_invites set invited_by_uid = p_new_uid where invited_by_uid = p_old_uid;
  update public.room_invites set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.room_invites set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.room_followers set uid = p_new_uid where uid = p_old_uid;
  update public.direct_messages set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.direct_messages set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.admin_grants set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.admin_grants set created_by = p_new_uid where created_by = p_old_uid;
  update public.uid_promotions set promoted_by = p_new_uid where promoted_by = p_old_uid;

  -- O perfil em si: novo UID, admin, sem peer/TAG/moldura exclusivos do
  -- UID 1 (peer de chamada codifica o UID: fallou-call-<uid>).
  update public.profiles
     set uid = p_new_uid,
         is_admin = true,
         peer_id = null,
         display_tag = null,
         equipped_frame = equipped_frame
   where uid = p_old_uid;

  insert into public.uid_promotions (old_uid, new_uid, promoted_by, promoted_email)
  values (p_old_uid, p_new_uid, actor_uid, target.email);

  return query select p_old_uid, p_new_uid;
end;
$$;

revoke all on function public.promote_user_to_admin_uid(bigint, bigint) from public;
revoke all on function public.promote_user_to_admin_uid(bigint, bigint) from anon;
grant execute on function public.promote_user_to_admin_uid(bigint, bigint) to authenticated;
