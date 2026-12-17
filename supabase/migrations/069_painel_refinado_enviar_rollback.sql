-- Rollback da 069 (painel refinado). Apaga Registro/auditoria e os
-- motivos/chaves gravados; entregas e denúncias em si ficam.
begin;
drop function if exists public.admin_cancel_announcement(uuid);
drop function if exists public.admin_list_announcements(integer);
drop function if exists public.active_announcements();
drop function if exists public.admin_create_announcement(text, text, text, timestamptz, timestamptz, text);
drop table if exists public.global_announcements;
drop function if exists public.admin_panel_audit(integer);
drop function if exists public.admin_panel_record_action(text, bigint, text);
drop function if exists public.admin_decide_report(uuid, text, text, integer);
drop function if exists public.admin_create_grant_v2(bigint, text, text, integer, integer, text, text);
drop function if exists public.admin_panel_snapshots(bigint[]);
drop function if exists public.falou_admin_audit(bigint, text, bigint, text, text);
drop table if exists public.admin_audit_log;
alter table public.reports drop column if exists punishment_days;
alter table public.reports drop column if exists decided_at;
alter table public.reports drop column if exists decided_by;
alter table public.reports drop column if exists decision_reason;
drop index if exists public.admin_grants_idempotency_uidx;
alter table public.admin_grants drop column if exists idempotency_key;
alter table public.admin_grants drop column if exists reason;
commit;
