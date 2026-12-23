-- Fallou — 096 rollback de CONTENÇÃO (upload assinado).
-- Fecha a porta na hora: revoga e remove a RPC de reserva; sem
-- reserva não há assinatura nova (API devolve 403 fail-closed).
-- NÃO apaga upload_signatures/rate_limit_events (auditoria/cotas
-- preservadas p/ reaplicar a 096 sem zerar limite de ninguém) e
-- NÃO reabre preset unsigned no Cloudinary — reabrir é decisão
-- separada de Gabriel, fora deste SQL. ATENÇÃO: com cliente
-- fail-closed no ar, contenção sem voltar cliente/API = upload
-- para com erro honesto (esperado). Assinaturas já emitidas valem
-- até 1h no Cloudinary, mas só no public_id reservado com
-- overwrite=false; fechar de vez = preset signed/apagar preset.
-- falou_rate_limit fica (pode servir outras frentes); só sai com
-- decisão separada conferindo dependências.

begin;

revoke all on function public.upload_sign_reserve(text, text)
  from public, anon, authenticated;
drop function if exists public.upload_sign_reserve(text, text);

-- Pós-check contenção: RPC fora, tabelas fechadas de pé.
do $$
begin
  if to_regprocedure('public.upload_sign_reserve(text,text)')
       is not null then
    raise exception 'rollback 096: RPC ainda existe.';
  end if;
  if to_regclass('public.upload_signatures') is not null
     and (has_table_privilege('anon',
            'public.upload_signatures', 'select')
          or has_table_privilege('authenticated',
            'public.upload_signatures', 'select')) then
    raise exception 'rollback 096: tabela de reservas legível.';
  end if;
end;
$$;

commit;
