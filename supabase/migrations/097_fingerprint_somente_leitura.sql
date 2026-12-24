-- Fallou — fingerprint 097 REVISADA (painel Loja + regras Gabriel
-- 2026-12-23: snapshot de arte, arquivado renova p/ dono, rascunho
-- no servidor) SOMENTE LEITURA. Rodar na janela, depois de 094+096
-- aplicadas e do cliente 096 no ar, antes do backup/loader.
-- Nenhum insert/update/delete/DDL. Divergência do esperado
-- (comentários) = abortar nomeando, não afrouxar a 097 no ato.
-- Esperado: loja_base=1 catalogo_base_097=0 overrides=0 audit=0
-- drafts=0 owned_art=0 draft_rpcs=0 art_rpc=0 shop_buy=1 renew=1
-- frame_allowed=2 (055c: 4-arg + wrapper 3-arg) wallets=1 ledger=1 wallet_apply10=1
-- upload_reserve=1 frame_no_upload=true uid1=1 uid0=0.
-- Hashes DETERMINÍSTICOS por assinatura (sem limit 1 ambíguo),
-- conferidos localmente via PGlite a partir de 055/055b/055c e
-- batendo com produção em 2026-12-24:
-- shop_buy_def_sha=ed1d24315668fa4d5b4d6107429beffd7e3a0e45e7cda0dfcef0698b82a8244e
-- frame_allowed_3_def_sha=63bf562c7ffb312dc24e0eebf4a9a3766a8510943f54a43a3fc9d2c8fb7e4303
-- frame_allowed_4_def_sha=d0c41cd9f89cfb25598e15f0a5952da20136365a31a3de2b0ab7540bc6a4d899
-- frame_allowed_grants_ok=true, frame3=1 frame4=1 frame_self=2
-- (087: _self nas 2 assinaturas), renew_def_sha=215bf2ddb3bcad0370bef4275c51f476c23de01fe10fc0b08f8b5920d2f96e0b
-- (055b, calculado localmente). Divergência = abortar nomeando.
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
  (select encode(sha256(convert_to(pg_get_functiondef(
      'public.shop_buy(text,text,integer,text)'::regprocedure),'UTF8')),'hex'))
    as shop_buy_def_sha,
  (select encode(sha256(convert_to(pg_get_functiondef(
      'public.falou_frame_allowed(bigint,text,text)'::regprocedure),'UTF8')),'hex'))
    as frame_allowed_3_def_sha,
  (select encode(sha256(convert_to(pg_get_functiondef(
      'public.falou_frame_allowed(bigint,text,text,bigint)'::regprocedure),'UTF8')),'hex'))
    as frame_allowed_4_def_sha,
  (not has_function_privilege('public','public.falou_frame_allowed(bigint,text,text)','execute')
   and not has_function_privilege('anon','public.falou_frame_allowed(bigint,text,text)','execute')
   and not has_function_privilege('authenticated','public.falou_frame_allowed(bigint,text,text)','execute')
   and not has_function_privilege('public','public.falou_frame_allowed(bigint,text,text,bigint)','execute')
   and not has_function_privilege('anon','public.falou_frame_allowed(bigint,text,text,bigint)','execute')
   and not has_function_privilege('authenticated','public.falou_frame_allowed(bigint,text,text,bigint)','execute'))
    as frame_allowed_grants_ok,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_frame_allowed'
      and p.oid='public.falou_frame_allowed(bigint,text,text)'::regprocedure) as frame3,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_frame_allowed'
      and p.oid='public.falou_frame_allowed(bigint,text,text,bigint)'::regprocedure) as frame4,
  (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='falou_frame_allowed_self') as frame_self,
  (select encode(sha256(convert_to(pg_get_functiondef(
      'public.shop_renew_gold(text,text,integer,text)'::regprocedure),'UTF8')),'hex'))
    as renew_def_sha;
