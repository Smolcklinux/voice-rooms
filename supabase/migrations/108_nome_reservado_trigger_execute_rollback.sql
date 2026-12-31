-- Rollback da 108: volta ao estado da 101 (EXECUTE revogado).
-- ATENÇÃO: isso REINTRODUZ o 42501 ao criar/salvar sala para
-- anon/authenticated. Só usar se a 108 causar problema maior.
begin;
revoke execute on function public.falou_official_normalize_name(text)
  from anon, authenticated;
revoke execute on function public.falou_official_name_reserved(text)
  from anon, authenticated;
commit;
