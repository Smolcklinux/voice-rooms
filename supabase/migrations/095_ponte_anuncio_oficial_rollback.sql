-- 095 rollback de CONTENCAO (nao e restauracao): revoga as 4 RPCs
-- de anuncio de public/anon/authenticated e mantem tabela, dados,
-- constraints, indices, RLS fechada e o trigger anti-forja (fecha
-- tambem insercao direta como UID 1). A bolha/painel param de ler e
-- enviar anuncio ate reaplicar a 095 (ou o trecho da 091) com
-- fingerprint + backup. Nada e apagado; auditoria preservada.
begin;
do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)',
      'public.active_announcements()',
      'public.admin_list_announcements(integer)',
      'public.admin_cancel_announcement(uuid)',
      'public.falou_announcement_guard()'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      execute format(
        'revoke all on function %s from public, anon, authenticated',
        r.sig);
    end if;
  end loop;
  if to_regclass('public.global_announcements') is not null then
    execute 'revoke all on public.global_announcements '
         || 'from public, anon, authenticated';
  end if;
end $$;
commit;
