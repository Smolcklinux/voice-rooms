-- Rollback da migração 024: remove tirar/devolver painel de ADM.
-- AVISO: sem as colunas panel_revoked_*, o estado de revogação se perde
-- e TODO ADM (UID 1–50) volta a ter o painel pelo UID, como antes da
-- 024. Quem estava com painel retirado volta a abrir o /pn.
-- A trava anti-ban do UID 1 (falou_owner_no_ban, da 023 e reafirmada na
-- 024) NÃO é removida aqui de propósito: ban no dono do app continua
-- impossível mesmo depois do rollback.
drop trigger if exists falou_promotion_panel_guard on public.uid_promotions;
drop trigger if exists falou_grant_panel_guard on public.admin_grants;
drop trigger if exists falou_protect_panel_revocation on public.profiles;
drop function if exists public.falou_promotion_panel_guard();
drop function if exists public.falou_grant_panel_guard();
drop function if exists public.set_admin_panel_revoked(bigint, boolean, text);
drop function if exists public.falou_protect_panel_revocation();
alter table public.profiles drop column if exists panel_revoked_reason;
alter table public.profiles drop column if exists panel_revoked_by;
alter table public.profiles drop column if exists panel_revoked_at;
