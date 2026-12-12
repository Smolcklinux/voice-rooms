-- Fallou Chat Voice — migração 028 (Fase 2, Fatia A: vínculo de
-- identidade verificada — auditoria de segurança 2026-12-12, P0)
-- Rode DEPOIS das migrações 019 e 025 (usa profiles.auth_id e
-- falou_confirmed_auth_email).
--
-- O QUE FAZ
-- Cria link_my_auth_id(p_uid): grava auth.uid() em profiles.auth_id
-- SOMENTE quando o e-mail confirmado da sessão (auth.users, nunca
-- user_metadata) é igual ao e-mail do perfil, e o perfil ainda não
-- tem outro auth_id. É a base para a Fatia B (RLS por dono).
--
-- PRÉ-REQUISITO NO PAINEL: Authentication > Providers > Email com
-- "Confirm email" LIGADO. Sem confirmação, cadastrar o e-mail de
-- outra pessoa geraria sessão "confirmada" e o vínculo viraria
-- sequestro de conta. Com confirmação ligada, só o dono da caixa de
-- entrada vincula.
--
-- VERIFICAR: select proname, prosecdef from pg_proc
--   where proname = 'link_my_auth_id'; → 1 linha, true.
-- select count(*) from public.profiles where auth_id is not null;
--   → cresce conforme as pessoas logam.

create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor_email text;
  v_profile_email text;
  v_auth_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  v_actor_email := public.falou_confirmed_auth_email();
  if v_actor_email is null or v_actor_email = '' then
    raise exception 'E-mail da sessão não confirmado.' using errcode = '42501';
  end if;

  select lower(coalesce(email, '')), auth_id
    into v_profile_email, v_auth_id
    from public.profiles
   where uid = p_uid
   for update;
  if not found then
    raise exception 'Perfil não encontrado.';
  end if;
  if v_profile_email = '' or v_profile_email <> v_actor_email then
    raise exception 'E-mail da sessão não confere com o perfil.'
      using errcode = '42501';
  end if;
  if v_auth_id is not null and v_auth_id is distinct from auth.uid() then
    raise exception 'Perfil já vinculado a outra sessão.'
      using errcode = '42501';
  end if;

  update public.profiles set auth_id = auth.uid() where uid = p_uid;
  return true;
end;
$$;

revoke all on function public.link_my_auth_id(bigint) from public;
revoke all on function public.link_my_auth_id(bigint) from anon;
grant execute on function public.link_my_auth_id(bigint) to authenticated;

comment on function public.link_my_auth_id(bigint) is
  'Fase 2 Fatia A (migração 028): vincula profiles.auth_id à sessão verificada quando o e-mail confirmado confere com o perfil.';
