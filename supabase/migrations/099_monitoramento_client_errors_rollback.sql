-- Rollback da 099 (monitoramento de erros do cliente).
-- Contenção: primeiro env OFF (FALLOU_ERROR_MONITORING=off e build
-- sem VITE_ERROR_MONITORING=on) — ingestão/leitura param na hora
-- sem deploy. Este rollback desagenda a purga e apaga tabelas/
-- funções do monitoramento; não toca em mais nada (090-094
-- intactos). Apaga os agregados já coletados: exportar antes se
-- Gabriel quiser guardar. Transação única.
begin;
set local statement_timeout = '60s';
set local lock_timeout = '15s';
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from cron.job
                  where jobname = 'fallou-purge-client-errors') then
    perform cron.unschedule('fallou-purge-client-errors');
  end if;
end $$;
drop function if exists public.fallou_purge_client_errors();
drop function if exists public.fallou_client_error_set_state(text,text,integer);
drop function if exists public.fallou_client_errors_list(integer,integer);
drop function if exists public.fallou_require_owner_uid1();
drop function if exists public.fallou_ingest_client_errors(text,jsonb);
drop function if exists public.fallou_client_error_budget_take(text,text,timestamptz,bigint,bigint);
drop table if exists public.client_error_budget;
drop table if exists public.client_error_fingerprint_state;
drop table if exists public.client_error_events;

commit;
