-- Fallou — fingerprint 097 REVISADA (painel Loja + regras Gabriel
-- 2026-12-23: snapshot de arte, arquivado renova p/ dono, rascunho
-- no servidor) SOMENTE LEITURA. Rodar na janela, depois de 094+096
-- aplicadas e do cliente 096 no ar, antes do backup/loader.
-- Nenhum insert/update/delete/DDL. Divergência do esperado
-- (comentários) = abortar nomeando, não afrouxar a 097 no ato.
-- Esperado: loja_base=1 catalogo_base_097=0 overrides=0 audit=0
-- drafts=0 owned_art=0 draft_rpcs=0 art_rpc=0 shop_buy=1 renew=1
-- frame_allowed=1 wallets=1 ledger=1 wallet_apply10=1
-- upload_reserve=1 frame_no_upload=true uid1=1 uid0=0.
-- shop_buy_def/frame_allowed_def: conferir contra 055b/055c+094
-- (a 097 reescreve partindo delas; se produção tiver trava a
-- mais, reconciliar ANTES, como nas pontes 086/087/089).
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_shop_catalog') as loja_base,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_shop_catalog_base') as catalogo_base_097,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='shop_frame_overrides') as overrides,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='shop_frame_audit') as audit,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='shop_frame_drafts') as drafts,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='shop_frame_owned_art') as owned_art,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('admin_shop_draft_save','admin_shop_draft_list',
       'admin_shop_draft_delete','admin_shop_draft_publish')) as draft_rpcs,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='shop_frame_art_owned') as art_rpc,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='shop_buy') as shop_buy,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='shop_renew_gold') as renew,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_frame_allowed') as frame_allowed,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='wallets') as wallets,
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='wallet_ledger') as ledger,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_wallet_apply'
      and p.pronargs=10) as wallet_apply10,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='upload_sign_reserve') as upload_reserve,
  (select coalesce(bool_or(pg_get_functiondef(p.oid) like '%''frame''%'),false)
     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='upload_sign_reserve') as frame_no_upload,
  (select count(*) from public.profiles where uid=1) as uid1,
  (select count(*) from public.profiles where uid=0) as uid0,
  (select encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='shop_buy' limit 1) as shop_buy_def_sha,
  (select encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')
     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_frame_allowed' limit 1) as frame_allowed_def_sha;
