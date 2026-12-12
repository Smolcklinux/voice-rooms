-- Fallou Chat Voice — migração 026 (painel: diamantes só do UID 1,
-- moldura oficial enviável, Constelação só do painel, troca de ID)
-- Rode DEPOIS da 025. NÃO aplicar junto com o rollback.
--
-- PEDIDOS DO GABRIEL (2026-12-12):
-- 1. A troca de ID no painel não estava trocando e a distribuição de
--    diamantes não funcionava. Causas tratadas: (a) as funções de
--    promoção (020) e tirar painel (024) liam email_verified do JWT/
--    user_metadata — agora usam a prova em auth.users da 025
--    (falou_confirmed_auth_email), igual ao resto do painel; (b) o
--    cliente agora avisa na tela quando falta a sessão Google e mostra
--    o erro de verdade (antes era aviso genérico).
-- 2. Distribuir diamantes (cristais) é SÓ do UID 1: UID 2/3 abrem o
--    painel completo, mas sem essa opção — travado na tela e aqui.
-- 3. A Moldura Oficial entra no painel para o UID 1 enviar quando
--    quiser (só ele envia). Quem recebe pode vestir: as travas que
--    apagavam/recusavam a oficial fora do UID 1 saíram.
-- 4. Moldura Constelação (zip do Gabriel): só pelo painel, nunca na
--    loja — liberada aqui como item entregável.
--
-- COMO VERIFICAR (depois de aplicar)
-- select proname, prosecdef from pg_proc
--  where proname in ('admin_create_grant','promote_user_to_admin_uid',
--                    'set_admin_panel_revoked');
--   -> 3 linhas, prosecdef=true
--
-- COMO REVERTER: 026_panel_diamonds_frames_rollback.sql (não aplicar
-- junto). O rollback volta às regras da 025 (diamantes UID 1-3, oficial
-- não presenteável) — entregas já feitas não são desfeitas.

-- ============ A. Entrega do painel (diamantes/oficial/constelação) ============
create or replace function public.admin_create_grant(
  p_to_uid bigint,
  p_kind text,
  p_item_id text default null,
  p_amount integer default null,
  p_duration_days integer default null
)
returns setof public.admin_grants
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  frame_ids constant text[] := array[
    'frame-fofo','frame-neon-vivo','frame-natal',
    'frame-svg-celestial','frame-svg-cyber','frame-svg-phoenix',
    'frame-svg-reaper','frame-svg-abyss','frame-svg-bloodmoon',
    'frame-svg-wreath','frame-svg-santa','frame-svg-frost',
    'frame-purple','frame-gold','frame-rainbow','frame-hearts',
    'frame-oficial','frame-constelacao'
  ];
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar entregas.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(p_to_uid)
     or not exists (select 1 from public.profiles where uid = p_to_uid) then
    raise exception 'Usuário de destino não encontrado.';
  end if;
  if p_kind = 'crystals' then
    -- Gabriel (2026-12-12): distribuir diamantes é SÓ do UID 1.
    -- UID 2/3 abrem o painel, mas sem essa opção (tela e banco).
    if actor_uid <> 1 then
      raise exception 'Distribuir diamantes é só do UID 1.'
        using errcode = '42501';
    end if;
    if p_amount is null or p_amount < 1 or p_amount > 100000 then
      raise exception 'Quantidade de cristais inválida.';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'crystals', null, p_amount, null, actor_uid)
      returning *;
  elsif p_kind = 'frame' then
    if p_item_id is null or not (p_item_id = any (frame_ids)) then
      raise exception 'Moldura inválida.';
    end if;
    -- A Moldura Oficial entra no painel para o UID 1 mandar quando
    -- quiser (Gabriel, 2026-12-12) — só ele envia.
    if p_item_id = 'frame-oficial' and actor_uid <> 1 then
      raise exception 'A Moldura Oficial só o UID 1 pode enviar pelo painel.'
        using errcode = '42501';
    end if;
    if p_duration_days is not null
       and p_duration_days not in (1, 3, 7, 31) then
      raise exception 'Prazo inválido (1, 3, 7 ou 31 dias, ou permanente).';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'frame', p_item_id, null, p_duration_days, actor_uid)
      returning *;
  else
    raise exception 'Tipo de entrega inválido.';
  end if;
end;
$$;

-- ============ B. Troca de ID com prova de e-mail corrigida ============
create or replace function public.promote_user_to_admin_uid(
  p_old_uid bigint,
  p_new_uid bigint
)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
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

-- ============ C. Tirar/devolver painel com a mesma prova ============
create or replace function public.set_admin_panel_revoked(
  p_target_uid bigint,
  p_revoked boolean,
  p_reason text default null
)
returns table (
  target_uid bigint,
  revoked boolean,
  revoked_at timestamptz,
  revoked_by bigint,
  reason text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_email text;
  actor_uid bigint;
  target public.profiles%rowtype;
begin
  actor_email := public.falou_confirmed_auth_email();
  if actor_email is null or actor_email = '' then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para tirar/devolver painel.'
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
    raise exception 'Só o UID 1, 2 ou 3 com sessão Google do mesmo e-mail do perfil e painel ativo pode tirar/devolver painel.'
      using errcode = '42501';
  end if;

  -- O painel do UID 1 nunca pode ser retirado. Sem exceção.
  if p_target_uid = 1 then
    raise exception 'O painel do UID 1 nunca pode ser retirado.'
      using errcode = '42501';
  end if;
  if p_target_uid is null or p_target_uid < 2 or p_target_uid > 50 then
    raise exception 'Só dá para tirar/devolver painel de ADM (UID 2–50).';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode tirar o seu próprio painel.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'Só o UID 1 mexe no painel do UID 2 e do UID 3.';
  end if;

  select * into target from public.profiles where uid = p_target_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;

  if p_revoked then
    update public.profiles
       set panel_revoked_at = now(),
           panel_revoked_by = actor_uid,
           panel_revoked_reason = nullif(left(trim(coalesce(p_reason, '')), 500), '')
     where uid = p_target_uid
     returning * into target;
  else
    update public.profiles
       set panel_revoked_at = null,
           panel_revoked_by = null,
           panel_revoked_reason = null
     where uid = p_target_uid
     returning * into target;
  end if;

  return query select
    target.uid,
    target.panel_revoked_at is not null,
    target.panel_revoked_at,
    target.panel_revoked_by,
    target.panel_revoked_reason;
end;
$$;

-- 2. Escrita SÓ pela função set_admin_panel_revoked (SECURITY DEFINER):
--   where proname='set_admin_panel_revoked'; -> 1 linha, prosecdef=true
'UID de quem tirou o painel (painel completo UID 1–3, via função set_admin_panel_revoked).';
create or replace function public.set_admin_panel_revoked(
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from public;
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from anon;
grant execute on function public.set_admin_panel_revoked(bigint, boolean, text) to authenticated;

-- ============ D. Oficial vestida fora do UID 1 não é mais apagada ============
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  if TG_OP = 'UPDATE' and not privileged then
    NEW.uid := OLD.uid;
    if coalesce(OLD.email, '') <> '' then
      NEW.email := OLD.email;
    elsif OLD.uid >= 1 and OLD.uid <= 50 then
      NEW.email := OLD.email;
    end if;
    NEW.auth_id := OLD.auth_id;
  end if;
  if TG_OP = 'INSERT' and not privileged
     and NEW.uid between 1 and 50 then
    raise exception 'UID reservado para administradores'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.is_admin := NEW.uid between 1 and 50;
  -- A Moldura Oficial pode ser enviada pelo UID 1 no painel (2026-12-12),
  -- então vestir fora do UID 1 não é mais apagado. A TAG de exibição
  -- continua só do UID 1.
  if NEW.uid <> 1 then
    NEW.display_tag := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();

create or replace function public.falou_protect_accessory()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.category := left(coalesce(NEW.category, ''), 20);
  NEW.accessory_id := left(coalesce(NEW.accessory_id, ''), 60);
  return NEW;
end;
$$;

drop trigger if exists falou_protect_accessory on public.accessories_owned;
create trigger falou_protect_accessory
  before insert on public.accessories_owned
  for each row execute function public.falou_protect_accessory();
