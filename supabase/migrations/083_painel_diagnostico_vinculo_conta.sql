-- Fallou — migração 083 (painel: identificar e reparar vínculo)
-- Gabriel, 2026-12-17: o painel precisa identificar o bug de
-- sessão/UID/e-mail e arrumar SEM deletar nem resetar contas.
-- Rode depois da 082. Idempotente. Não aplicar junto com rollback.
--
-- Diagnóstico: só UID 1–3 com sessão verificada. E-mail sai
-- mascarado e auth_id sai só com o final: o painel identifica o
-- estado sem virar vazamento de credencial/identificador inteiro.
-- Reparo: só UID 1 dono confirmado, com motivo, e só com prova:
--   * e-mail do perfil = único auth.users com esse e-mail confirmado;
--   * UID 1 = único auth.users confirmado do e-mail do dono;
--   * e-mail do perfil vazio + auth_id já ligado a auth confirmado
--     único (preenche só o e-mail).
-- Conflito (auth_id em outro perfil, e-mail duplicado, auth sem
-- confirmação, auth inexistente) NÃO repara: devolve o motivo.
-- Nunca apaga conta, nunca reseta, nunca troca UID/nome/dados:
-- o UPDATE toca somente profiles.auth_id e profiles.email.
begin;
set local check_function_bodies = off;

-- Auditoria garantida pela própria 083 (idêntica à 069): reparo
-- nunca acontece sem trilha, mesmo se a cadeia parar antes da 069.
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_uid bigint not null,
  action text not null,
  target_uid bigint,
  summary text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
create or replace function public.falou_admin_audit(
  p_actor bigint, p_action text, p_target bigint,
  p_summary text, p_reason text default null
)
returns void
language sql
security definer
set search_path = public, auth
as $$
  insert into public.admin_audit_log (actor_uid, action, target_uid, summary, reason)
  values (p_actor, p_action, p_target, left(p_summary, 300),
          nullif(left(trim(coalesce(p_reason, '')), 500), ''));
$$;
revoke all on function public.falou_admin_audit(bigint, text, bigint, text, text)
  from public, anon, authenticated;

create or replace function public.falou_mask_email(p_email text)
returns text
language sql
immutable
as $$
  select case
    when coalesce(trim(p_email), '') = '' then null
    when position('@' in trim(p_email)) = 0 then '***'
    else left(split_part(lower(trim(p_email)), '@', 1), 1)
      || '***@' || split_part(lower(trim(p_email)), '@', 2)
  end;
$$;
revoke all on function public.falou_mask_email(text)
  from public, anon, authenticated;

create or replace function public.falou_account_link_state(
  p_uid bigint,
  p_lock boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_owner_email constant text := 'gabrieln0661@gmail.com';
  v_profile public.profiles%rowtype;
  v_profile_email text;
  v_candidate_email text;
  v_candidate_id uuid;
  v_candidate_confirmed boolean := false;
  v_auth_match_count integer := 0;
  v_auth_confirmed_count integer := 0;
  v_linked_email text;
  v_linked_confirmed boolean := false;
  v_linked_exists boolean := false;
  v_holder_uid bigint;
  v_duplicate_profile_count integer := 0;
  v_status text;
  v_action text := 'none';
  v_explanation text;
begin
  if p_uid is null or p_uid <= 0 or p_uid between 51 and 99999 then
    raise exception 'UID inválido para diagnóstico de vínculo.';
  end if;
  if p_lock then
    select * into v_profile from public.profiles where uid = p_uid for update;
  else
    select * into v_profile from public.profiles where uid = p_uid;
  end if;
  if not found then
    raise exception 'Perfil não encontrado para diagnóstico.';
  end if;

  v_profile_email := lower(coalesce(v_profile.email, ''));
  v_candidate_email := case when p_uid = 1 then v_owner_email
                            else nullif(v_profile_email, '') end;

  if v_profile.auth_id is not null then
    select lower(coalesce(u.email, '')), u.email_confirmed_at is not null, true
      into v_linked_email, v_linked_confirmed, v_linked_exists
      from auth.users u
     where u.id = v_profile.auth_id;
    v_linked_exists := coalesce(v_linked_exists, false);
  end if;

  if v_candidate_email is not null then
    select count(*),
           count(*) filter (where u.email_confirmed_at is not null)
      into v_auth_match_count, v_auth_confirmed_count
      from auth.users u
     where lower(coalesce(u.email, '')) = v_candidate_email;

    if v_auth_confirmed_count = 1 then
      select u.id, true into v_candidate_id, v_candidate_confirmed
        from auth.users u
       where lower(coalesce(u.email, '')) = v_candidate_email
         and u.email_confirmed_at is not null
       limit 1;
    end if;

    select count(*) into v_duplicate_profile_count
      from public.profiles p
     where p.uid <> p_uid
       and lower(coalesce(p.email, '')) = v_candidate_email;
  end if;

  if v_candidate_id is not null then
    select p.uid into v_holder_uid
      from public.profiles p
     where p.auth_id = v_candidate_id and p.uid <> p_uid
     limit 1;
  end if;

  if v_candidate_id is not null
     and v_profile.auth_id is not distinct from v_candidate_id
     and v_profile_email = v_candidate_email then
    v_status := 'ok';
    v_action := 'already_ok';
    v_explanation := 'Vínculo certo: UID, e-mail e sessão apontam para a mesma conta.';
  elsif v_holder_uid is not null then
    v_status := 'auth_id_held_elsewhere';
    v_explanation := 'Conflito: a sessão deste e-mail já está gravada em outro perfil. Nada foi alterado para não roubar vínculo de outra conta.';
  elsif v_duplicate_profile_count > 0 then
    v_status := 'duplicate_profile_email';
    v_explanation := 'Conflito: outro perfil usa o mesmo e-mail. Identifique o duplicado antes de reparar; nada foi apagado nem resetado.';
  elsif p_uid <> 1 and v_profile.auth_id is not null and v_linked_exists
        and coalesce(v_linked_email, '') <> coalesce(v_candidate_email, '') then
    v_status := 'linked_email_mismatch';
    v_explanation := 'Conflito: a sessão gravada pertence a outro e-mail. O painel não troca vínculo de outra pessoa; nada foi alterado.';
  elsif p_uid = 1 and v_candidate_id is not null then
    v_status := case when v_profile_email = v_owner_email
                     then 'owner_link_wrong' else 'owner_email_wrong' end;
    v_action := 'repair_owner_link';
    v_explanation := 'UID 1 fora do vínculo do dono confirmado. O reparo grava só e-mail e vínculo do dono, sem apagar nem resetar a conta.';
  elsif v_profile_email = '' and v_linked_exists and v_linked_confirmed
        and coalesce(v_linked_email, '') <> '' then
    select count(*) into v_duplicate_profile_count
      from public.profiles p
     where p.uid <> p_uid
       and lower(coalesce(p.email, '')) = v_linked_email;
    if v_duplicate_profile_count > 0 then
      v_status := 'duplicate_profile_email';
      v_explanation := 'Conflito: o e-mail da sessão ligada já aparece em outro perfil. Nada foi alterado.';
    else
      v_status := 'missing_profile_email';
      v_action := 'fill_email_from_linked_auth';
      v_explanation := 'Perfil sem e-mail, mas já ligado a uma sessão confirmada. O reparo preenche só o e-mail dessa sessão.';
    end if;
  elsif v_profile_email = '' then
    v_status := 'missing_profile_email';
    v_explanation := 'Perfil sem e-mail e sem sessão confirmada ligada. Não dá para provar de quem é; nada foi alterado.';
  elsif v_auth_match_count = 0 then
    v_status := 'missing_auth_user_for_email';
    v_explanation := 'O e-mail do perfil não existe no login. A pessoa precisa entrar/criar o login com esse e-mail; nada foi apagado.';
  elsif v_auth_confirmed_count = 0 then
    v_status := 'unconfirmed_auth_email';
    v_explanation := 'Existe login com esse e-mail, mas sem confirmação. O painel não toma conta sem prova; nada foi alterado.';
  elsif v_auth_confirmed_count > 1 then
    v_status := 'duplicate_auth_email';
    v_explanation := 'Conflito: mais de um login confirmado com o mesmo e-mail. Nada foi alterado.';
  elsif v_candidate_id is not null then
    v_status := case
      when v_profile.auth_id is null then 'missing_auth_id'
      when not v_linked_exists then 'orphan_auth_id'
      else 'email_mismatch'
    end;
    v_action := 'link_confirmed_email';
    v_explanation := 'E-mail confirmado único encontrado. O reparo relinca só o vínculo e o e-mail deste UID, sem apagar nem resetar a conta.';
  else
    v_status := 'conflict';
    v_explanation := 'Estado de vínculo não conclusivo. Nada foi alterado.';
  end if;

  return jsonb_build_object(
    'uid', v_profile.uid,
    'display_name', v_profile.display_name,
    'provider', v_profile.provider,
    'profile_email_masked', public.falou_mask_email(v_profile_email),
    'profile_email_present', v_profile_email <> '',
    'auth_linked', v_profile.auth_id is not null,
    'auth_id_suffix', case when v_profile.auth_id is null then null
                           else right(v_profile.auth_id::text, 6) end,
    'linked_auth_exists', v_linked_exists,
    'linked_auth_email_masked', public.falou_mask_email(v_linked_email),
    'linked_auth_confirmed', v_linked_confirmed,
    'candidate_email_masked', public.falou_mask_email(v_candidate_email),
    'auth_match_count', v_auth_match_count,
    'auth_confirmed_count', v_auth_confirmed_count,
    'duplicate_profile_count', v_duplicate_profile_count,
    'auth_id_holder_uid', v_holder_uid,
    'status', v_status,
    'repair_action', v_action,
    'repair_safe', v_action in (
      'link_confirmed_email', 'fill_email_from_linked_auth',
      'repair_owner_link'
    ),
    'explanation', v_explanation,
    'created_at', v_profile.created_at,
    'last_seen_at', v_profile.last_seen_at,
    'banned', v_profile.banned_at is not null
      and (v_profile.banned_until is null or v_profile.banned_until > now()),
    'panel_revoked', v_profile.panel_revoked_at is not null
  );
end;
$$;
revoke all on function public.falou_account_link_state(bigint, boolean)
  from public, anon, authenticated;

create or replace function public.admin_account_link_diagnosis(p_uid bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor_uid bigint := public.falou_verified_actor_uid(3);
  v_session_email text := public.falou_confirmed_auth_email();
  v_state jsonb;
begin
  if v_actor_uid is null then
    raise exception 'Sessão verificada necessária: diagnóstico de vínculo é só UID 1, 2 e 3.'
      using errcode = '42501';
  end if;
  v_state := public.falou_account_link_state(p_uid, false);
  if v_actor_uid <> 1 then
    v_state := v_state - 'auth_id_holder_uid';
  end if;
  return v_state || jsonb_build_object(
    'actor_uid', v_actor_uid,
    'session_email_masked', public.falou_mask_email(v_session_email),
    'session_confirmed', coalesce(v_session_email, '') <> '',
    'session_auth_suffix', case when auth.uid() is null then null
                                else right(auth.uid()::text, 6) end,
    'can_repair', v_actor_uid = 1
      and v_session_email = 'gabrieln0661@gmail.com'
      and coalesce((v_state ->> 'repair_safe')::boolean, false)
  );
end;
$$;
revoke all on function public.admin_account_link_diagnosis(bigint)
  from public, anon;
grant execute on function public.admin_account_link_diagnosis(bigint)
  to authenticated;

create or replace function public.admin_repair_account_link(
  p_uid bigint,
  p_reason text,
  p_confirm_uid bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_owner_email constant text := 'gabrieln0661@gmail.com';
  v_actor_uid bigint := public.falou_verified_actor_uid(1);
  v_session_email text := public.falou_confirmed_auth_email();
  v_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_state jsonb;
  v_action text;
  v_candidate_email text;
  v_candidate_id uuid;
  v_linked_email text;
  v_after jsonb;
begin
  if v_actor_uid is distinct from 1 or v_session_email <> v_owner_email then
    raise exception 'Reparo de vínculo é só do UID 1 dono confirmado.'
      using errcode = '42501';
  end if;
  if p_confirm_uid is distinct from p_uid then
    raise exception 'Confirme digitando o UID alvo para reparar o vínculo. Nada foi alterado.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'Motivo do reparo é obrigatório para o Registro.';
  end if;

  -- Trava alvo e perfis relacionados (mesmo e-mail/auth) em ordem de
  -- UID e recalcula: diagnóstico velho nunca autoriza reparo e dois
  -- reparos concorrentes não viram takeover silencioso.
  perform p.uid from public.profiles p
   where p.uid = p_uid
      or (p_uid = 1 and lower(coalesce(p.email, '')) = v_owner_email)
      or lower(coalesce(p.email, '')) = (
           select lower(coalesce(email, '')) from public.profiles where uid = p_uid)
      or p.auth_id = (
           select auth_id from public.profiles where uid = p_uid)
   order by p.uid
   for update;
  v_state := public.falou_account_link_state(p_uid, true);
  v_action := v_state ->> 'repair_action';
  if v_action = 'already_ok' then
    return v_state || jsonb_build_object(
      'repaired', false, 'already_ok', true, 'can_repair', false
    );
  end if;
  if not coalesce((v_state ->> 'repair_safe')::boolean, false) then
    raise exception '%', coalesce(
      v_state ->> 'explanation',
      'Reparo não é seguro neste estado. Nada foi alterado.'
    ) using errcode = '42501';
  end if;

  if v_action = 'fill_email_from_linked_auth' then
    select lower(coalesce(u.email, '')) into v_linked_email
      from public.profiles p
      join auth.users u on u.id = p.auth_id
     where p.uid = p_uid
       and u.email_confirmed_at is not null;
    if coalesce(v_linked_email, '') = '' then
      raise exception 'Sessão ligada sem e-mail confirmado. Nada foi alterado.'
        using errcode = '42501';
    end if;
    update public.profiles set email = v_linked_email where uid = p_uid;
  else
    v_candidate_email := case when p_uid = 1 then v_owner_email else (
      select lower(coalesce(email, '')) from public.profiles where uid = p_uid
    ) end;
    select u.id into v_candidate_id
      from auth.users u
     where lower(coalesce(u.email, '')) = v_candidate_email
       and u.email_confirmed_at is not null;
    if v_candidate_id is null then
      raise exception 'Login confirmado único não encontrado. Nada foi alterado.'
        using errcode = '42501';
    end if;
    -- Somente vínculo: UID, nome, saldo, sala e dados ficam intactos.
    update public.profiles
       set auth_id = v_candidate_id, email = v_candidate_email
     where uid = p_uid;
  end if;

  v_after := public.falou_account_link_state(p_uid, false);
  if (v_after ->> 'status') <> 'ok' then
    raise exception 'Reparo não gravou o vínculo certo. Nada foi confirmado; confira o diagnóstico.'
      using errcode = '42501';
  end if;

  perform public.falou_admin_audit(
    1, 'account_link_repair', p_uid,
    'Vínculo de sessão reparado pelo painel (UID ' || p_uid || ', '
      || v_action || '), sem deletar nem resetar a conta.',
    v_reason
  );

  return v_after || jsonb_build_object(
    'repaired', true,
    'already_ok', false,
    'repair_action_done', v_action,
    'can_repair', false
  );
end;
$$;
revoke all on function public.admin_repair_account_link(bigint, text, bigint)
  from public, anon;
grant execute on function public.admin_repair_account_link(bigint, text, bigint)
  to authenticated;

comment on function public.admin_account_link_diagnosis(bigint) is
  'Migração 083: diagnóstico mascarado de sessão/UID/e-mail/vínculo, só UID 1-3 verificados.';
comment on function public.admin_repair_account_link(bigint, text, bigint) is
  'Migração 083: reparo seguro de vínculo só UID 1 dono confirmado; nunca deleta/reseta conta nem troca UID.';
commit;
