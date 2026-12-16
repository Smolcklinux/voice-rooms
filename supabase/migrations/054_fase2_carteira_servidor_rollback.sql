-- Rollback da 054 (Fase 2 fatia B). NÃO aplicar junto com a 054.
-- Remove carteira/extrato/Lucky do servidor e reabre o INSERT direto
-- em gifts_log (volta ao comportamento anterior: saldo local).
-- ATENÇÃO: apagar wallets/wallet_ledger apaga saldo e extrato do
-- servidor; quem tinha cristal só no servidor perde o registro e
-- reaplicar a 054 recomeça do seed (1.000 ouros, 0 cristais) +
-- créditos provados ainda não consumidos no extrato novo.

begin;

drop function if exists public.gift_send_server(uuid, text, integer, bigint[], text);
drop function if exists public.wallet_credit_server(text, text);
drop function if exists public.wallet_spend(text, integer, text, text);
drop function if exists public.wallet_statement(integer);
drop function if exists public.wallet_get();
drop function if exists public.falou_lucky_register(bigint, text, integer, integer, text);
drop function if exists public.falou_lucky_pay_pending(bigint, text);
drop function if exists public.falou_lucky_entitlement(integer, integer);
drop function if exists public.falou_wallet_apply(bigint, text, bigint, text, text, text);
drop function if exists public.falou_wallet_ensure(bigint);
drop function if exists public.falou_wallet_uid();
drop table if exists public.lucky_state;
drop table if exists public.lucky_progress;
drop table if exists public.wallet_ledger;
drop table if exists public.wallets;

-- gifts_log volta a aceitar INSERT do cliente (política da 019).
drop policy if exists "gifts_log insert" on public.gifts_log;
create policy "gifts_log insert" on public.gifts_log
  for insert with check (true);

commit;
