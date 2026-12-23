-- Rollback da ponte 098: remove a v2 e volta a exclusão antiga (027).
-- NÃO desfaz contas já excluídas nem anonimização do wallet_ledger (094), não apaga retired_uids/auditoria
-- anonimizada e NÃO apaga a fila (mídia/Auth pendentes continuam
-- devendo retry; drenar com o worker antes/depois do rollback).
-- Atenção: voltar o execute da antiga a authenticated reabre o
-- caminho sem reauth provado no servidor — rollback é contenção
-- temporária, não estado final.
begin;
drop function if exists public.delete_my_account_v2(bigint, uuid, text, text);
drop function if exists public.delete_my_account_v2(bigint);
drop function if exists public.falou_delete_uid_ref_columns();
drop function if exists public.falou_scrub_identity(text, text, text);
drop function if exists public.falou_cloudinary_public_id(text, text);
drop function if exists public.falou_cloudinary_resource_type(text, text);
drop function if exists public.falou_cloudinary_block_pid(text, text);
do $$
begin
  if to_regprocedure('public.delete_my_account(bigint)') is not null then
    execute 'revoke all on function public.delete_my_account(bigint) from public, anon';
    execute 'grant execute on function public.delete_my_account(bigint) to authenticated';
  end if;
end;
$$;
commit;
