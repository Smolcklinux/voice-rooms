-- Fallou — migração 082 (relink de sessão: Confirm email desligado
-- na fase de teste + auth_id preso em outro perfil)
-- Rode depois da 080. Idempotente. NÃO aplicar junto com o rollback.
--
-- Diagnóstico (Gabriel, 2026-12-17 noite, aviso "não consegui
-- vincular a sessão verificada" também na conta dele):
-- 1. A 080 exige falou_confirmed_auth_email() (email_confirmed_at).
--    Gabriel desligou "Confirm email" no Supabase para a equipe de
--    teste criar contas com e-mail inventado: toda conta nova nasce
--    SEM confirmação e o vínculo recusava sempre
--    ("E-mail da sessão não confirmado"), mesmo com e-mail igual.
-- 2. profiles_auth_id_uidx (019) é único: se o auth.uid() atual já
--    estiver gravado em OUTRO perfil (duplicado de reset/recriação,
--    ex.: conta comum criada antes de o UID 1 voltar), o UPDATE da
--    080 estoura duplicate key e o cliente mostrava o aviso genérico
--    em loop — sair/entrar nunca resolve.
-- 3. UID 1 com e-mail gravado diferente do dono confirmado também
--    recusava ("não confere"), sem caminho de correção.
--
-- Regras desta versão (sem abrir sequestro de conta antiga):
-- - Já vinculado a esta sessão: sucesso idempotente.
-- - E-mail CONFIRMADO igual ao do perfil: relinca (como a 080),
--   soltando o auth_id de perfil duplicado com o mesmo e-mail (ou
--   sem e-mail) antes de gravar — resolve o duplicate key.
-- - UID 1 + e-mail confirmado do dono: força e-mail e auth_id do
--   dono, mesmo se a linha estiver com outro e-mail gravado.
-- - E-mail NÃO confirmado (Confirm email desligado, teste): só
--   vincula perfil comum (uid > 50), ainda sem auth_id, com o mesmo
--   e-mail da sessão e criado nos últimos 7 dias — conta nova de
--   teste entra; perfil antigo sem vínculo NÃO é tomado por quem
--   só cadastrou o e-mail dele sem confirmar.
-- - Perfil comum com e-mail vazio continua recusado (preencher o
--   vazio com e-mail de quem chegou é o sequestro apontado pelos
--   hackers do bem); só o UID 1 do dono confirmado preenche.
-- - Depois do UPDATE, confere a gravação: se alguma trigger reverter
--   o auth_id em silêncio, o erro aparece em vez de sucesso falso.
--
-- Quando o Confirm email voltar (antes do lançamento), contas novas
-- voltam a nascer confirmadas e o caminho não confirmado vira só
-- resíduo de conta de teste recente.
begin;
set local check_function_bodies = off;
create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth uuid := auth.uid();
  v_session_email text;
  v_confirmed_email text;
  v_auth_created_at timestamptz;
  v_profile_email text;
  v_profile_auth_id uuid;
  v_profile_created_at timestamptz;
  v_holder_uid bigint;
  v_holder_email text;
  v_owner_email constant text := 'gabrieln0661@gmail.com';
begin
  if v_auth is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;

  select lower(coalesce(u.email, '')), u.created_at
    into v_session_email, v_auth_created_at
    from auth.users u
   where u.id = v_auth;
  if v_session_email is null or v_session_email = '' then
    raise exception 'Sessão sem e-mail.' using errcode = '42501';
  end if;
  v_confirmed_email := public.falou_confirmed_auth_email();

  select lower(coalesce(email, '')), auth_id, created_at
    into v_profile_email, v_profile_auth_id, v_profile_created_at
    from public.profiles
   where uid = p_uid
   for update;
  if not found then
    raise exception 'Perfil não encontrado.';
  end if;

  -- Já é esta sessão: nada a fazer (e nenhum aviso na tela).
  if v_profile_auth_id is not distinct from v_auth then
    return true;
  end if;

  if v_confirmed_email is not null and v_confirmed_email <> '' then
    -- Dono confirmado manda na linha UID 1, mesmo com e-mail errado
    -- gravado por reset/recriação.
    if p_uid = 1 and v_confirmed_email = v_owner_email then
      v_profile_email := v_owner_email;
    elsif v_profile_email = '' or v_profile_email <> v_confirmed_email then
      raise exception 'E-mail da sessão não confere com o perfil.'
        using errcode = '42501';
    end if;
  else
    -- Confirm email desligado (fase de teste): conta nova comum,
    -- mesmo e-mail, ainda sem vínculo e recente. Staff/UID 1 e
    -- perfil antigo sem vínculo nunca entram por aqui.
    if p_uid <= 50
       or v_profile_auth_id is not null
       or v_profile_email = ''
       or v_profile_email <> v_session_email
       or v_profile_created_at is null
       or v_profile_created_at < now() - interval '7 days'
       or v_auth_created_at is null
       or v_auth_created_at < now() - interval '7 days' then
      raise exception 'E-mail da sessão não confirmado.'
        using errcode = '42501';
    end if;
  end if;

  -- auth_id único (019): se esta sessão já estiver gravada em outro
  -- perfil duplicado do mesmo e-mail (ou sem e-mail), solta de lá
  -- antes de gravar aqui — era o duplicate key em loop.
  select uid, lower(coalesce(email, ''))
    into v_holder_uid, v_holder_email
    from public.profiles
   where auth_id = v_auth and uid <> p_uid
   for update;
  if found then
    if v_holder_email = '' or v_holder_email = v_session_email then
      update public.profiles set auth_id = null where uid = v_holder_uid;
    else
      raise exception 'Sessão já vinculada a outro perfil.'
        using errcode = '42501';
    end if;
  end if;

  update public.profiles
     set auth_id = v_auth,
         email = coalesce(nullif(v_confirmed_email, ''), v_session_email)
   where uid = p_uid;

  -- Gravação conferida: trigger que reverta auth_id em silêncio vira
  -- erro visível, nunca sucesso falso com aviso repetindo depois.
  select auth_id into v_profile_auth_id
    from public.profiles where uid = p_uid;
  if v_profile_auth_id is distinct from v_auth then
    raise exception 'Vínculo de sessão não gravou no perfil.'
      using errcode = '42501';
  end if;
  return true;
end;
$$;
revoke all on function public.link_my_auth_id(bigint) from public;
revoke all on function public.link_my_auth_id(bigint) from anon;
grant execute on function public.link_my_auth_id(bigint) to authenticated;
comment on function public.link_my_auth_id(bigint) is
  'Migração 082: relinca profiles.auth_id pelo e-mail confirmado igual (UID 1 do dono força), solta duplicado do mesmo e-mail e, com Confirm email desligado no teste, vincula só conta comum nova sem vínculo do mesmo e-mail.';
commit;
