-- Rollback 083: remove só diagnóstico/reparo do painel.
-- Não desfaz reparo já feito e não apaga/reseta conta nenhuma.
begin;
drop function if exists public.admin_repair_account_link(bigint, text, bigint);
drop function if exists public.admin_account_link_diagnosis(bigint);
drop function if exists public.falou_account_link_state(bigint, boolean);
drop function if exists public.falou_mask_email(text);
commit;
