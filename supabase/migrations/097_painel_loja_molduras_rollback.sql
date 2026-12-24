-- Rollback/contenção da 097 REVISADA (painel /pn > aba Loja).
-- Volta o catálogo base e tira as RPCs da aba (salvar, vitrine,
-- rascunhos, arte do dono). As tabelas shop_frame_overrides,
-- shop_frame_audit, shop_frame_drafts e shop_frame_owned_art
-- FICAM (histórico, rascunhos e snapshot de quem comprou não se
-- apagam num rollback; reaplicar a 097 retoma de onde estava).
-- shop_buy/shop_renew_gold da 097 continuam válidos: sem override
-- ativo cobram pelo catálogo base, arquivado continua renovável
-- por quem já tem (contenção não confisca renovação) e o snapshot
-- continua sendo gravado. falou_frame_allowed continua aceitando
-- moldura dinâmica de quem já comprou. Helpers internos
-- (validate/apply/snapshot) ficam, revogados, porque shop_buy/
-- shop_renew_gold dependem do snapshot.
-- Para apagar dados/arte de vez: decisão separada do Gabriel.

begin;

set local check_function_bodies = off;

drop function if exists public.admin_shop_frame_save(
  text,text,text,text,text,integer,integer[],boolean,numeric,numeric,numeric
);
drop function if exists public.admin_shop_draft_save(
  bigint,text,text,text,text,text,integer,integer[],boolean,
  numeric,numeric,numeric
);
drop function if exists public.admin_shop_draft_list();
drop function if exists public.admin_shop_draft_delete(bigint);
drop function if exists public.admin_shop_draft_publish(bigint);
drop function if exists public.shop_frames_list();
drop function if exists public.shop_frame_art_owned(bigint);

do $$
begin
  if to_regprocedure('public.falou_shop_catalog_base()') is not null then
    drop function if exists public.falou_shop_catalog();
    alter function public.falou_shop_catalog_base() rename to falou_shop_catalog;
  end if;
end;
$$;
revoke all on function public.falou_shop_catalog() from public, anon, authenticated;

commit;
