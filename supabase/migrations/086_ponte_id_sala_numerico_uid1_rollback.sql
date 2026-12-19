-- Rollback da ponte 086 — CONTENÇÃO fail-closed, não volta ao
-- gerador de letras da 033.
--
-- O que este rollback faz:
--   1. admin_new_room_code passa a chamar a implementação com
--      p_allow_uid1=false: reset do ID da sala do UID 1 volta a
--      ser recusado; usuário comum continua gerando ID numérico
--      de 6 dígitos com legacy e estado migrado.
--   2. legacy_code, índice, trigger de proteção, gerador,
--      migração de estado, auditoria, admin_room_state e
--      admin_delete_room FICAM: apagar legacy quebraria o código
--      antigo já compartilhado e IDs numéricos já resetados
--      continuam valendo.
--   3. link_my_auth_id da 086 FICA: voltar ao retorno cego da
--      082 reabriria vínculo com e-mail divergente. Corrigir
--      vínculo é para frente, nunca para trás.
--
-- Pré-condição: a 086 precisa estar aplicada. Sem a
-- implementação numérica, este rollback aborta em vez de fingir
-- que reverteu algo.

begin;
set local check_function_bodies = off;

do $$
begin
  if to_regprocedure('public.falou_admin_new_room_code_impl(bigint, boolean)') is null then
    raise exception 'Rollback 086 abortado: implementação numérica ausente (086 não aplicada?). Nada foi feito.';
  end if;
end;
$$;

create or replace function public.admin_new_room_code(p_owner_uid bigint)
returns text
language sql
security definer
set search_path = public, auth
as $$
  select public.falou_admin_new_room_code_impl(p_owner_uid, false);
$$;
revoke all on function public.admin_new_room_code(bigint)
  from public, anon;
grant execute on function public.admin_new_room_code(bigint)
  to authenticated;

commit;
