-- Fallou — migração 080 (relink de sessão pelo e-mail confirmado)
-- Rode depois da 028. Idempotente.
-- Causa: após reset/recriação, profiles.auth_id apontava para um
-- auth.users antigo; link_my_auth_id recusava "já vinculado a outra
-- sessão" mesmo com o MESMO e-mail confirmado, e sair/entrar não
-- resolvia (loop). E-mail confirmado igual ao do perfil é a mesma
-- prova do vínculo inicial, então relincar é seguro.
begin;
set local check_function_bodies = off;
create or replace function public.link_my_auth_id(p_uid bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor_email text;
  v_profile_email text;
begin
  if auth.uid() is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  v_actor_email := public.falou_confirmed_auth_email();
  if v_actor_email is null or v_actor_email = '' then
    raise exception 'E-mail da sessão não confirmado.' using errcode = '42501';
  end if;
  select lower(coalesce(email, '')) into v_profile_email
    from public.profiles where uid = p_uid for update;
  if not found then
    raise exception 'Perfil não encontrado.';
  end if;
  -- Dono: perfil UID 1 sem e-mail gravado relinca só com o e-mail do dono.
  if v_profile_email = '' and p_uid = 1
     and v_actor_email = 'gabrieln0661@gmail.com' then
    v_profile_email := v_actor_email;
  end if;
  if v_profile_email = '' or v_profile_email <> v_actor_email then
    raise exception 'E-mail da sessão não confere com o perfil.'
      using errcode = '42501';
  end if;
  update public.profiles
     set auth_id = auth.uid(), email = v_actor_email
   where uid = p_uid;
  return true;
end;
$$;
revoke all on function public.link_my_auth_id(bigint) from public;
revoke all on function public.link_my_auth_id(bigint) from anon;
grant execute on function public.link_my_auth_id(bigint) to authenticated;
commit;
