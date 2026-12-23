-- Fallou 094 — rollback de CONTENÇÃO (não aplicar junto com a ponte).
-- Revoga as RPCs da carteira e o trigger de crédito automático.
-- NÃO apaga wallets/ledger/migrações/quarentena/bloqueios de UID
-- (saldo e extrato são a verdade depois da migração) e NÃO reabre
-- admin_grants/gifts_log nem a escrita do cliente em
-- welcome_claims/invites/invite_chests (fiscal 80: prova forjável
-- cunharia welcome/invite/baú mesmo contido). Mantém de
-- propósito: ledger imutável + guard/move de reset de UID (proteção
-- contra herança continua mesmo contido). Cliente volta a falhar
-- honesto em vez de debitar local por cima — conter, corrigir e
-- reaplicar a 094 reativa tudo sem perder dado.
begin;
set local statement_timeout = '60s';

drop trigger if exists falou_wallet_grant_trigger on public.admin_grants;
-- Contenção também para o importador do Dominó: espelho novo não
-- paga enquanto contido; pendente fica registrado p/ reaplicar.
drop trigger if exists falou_domino_gold_import on public.gold_claims;

do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'public.wallet_get()',
      'public.wallet_migration_challenge(text)',
      'public.wallet_migration_claim(text,bigint,bigint,text,text)',
      'public.wallet_spend(text,integer,text,text)',
      'public.wallet_credit_server(text,text)',
      'public.wallet_statement(integer)',
      'public.gift_send_server(uuid,text,integer,bigint[],text)',
      'public.gold_claim(text,text)',
      'public.exchange_crystal_gold(text)',
      'public.gold_daily_get()',
      'public.admin_wallet_snapshots(bigint[])',
      'public.admin_wallet_quarantine_list(integer)',
      'public.admin_wallet_quarantine_release(bigint,bigint,bigint,text,text)',
      'public.admin_wallet_quarantine_reject(bigint,text)',
      'public.admin_grant_claim(uuid)',
      'public.admin_domino_gold_void(uuid,integer,bigint,text)',
      'public.gift_send_server(uuid,uuid,text,uuid)',
      'public.wallet_apply_server(uuid,text,integer,text,text,text)'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    end if;
  end loop;
end;
$$;

commit;
