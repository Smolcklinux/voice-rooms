-- Fallou — rollback de CONTENÇÃO da ponte 091 (painel /pn)
-- NÃO apaga tabela, dado, ban de sala, auditoria nem UID aposentado:
-- só fecha as RPCs da 091 para o cliente (revoke execute) e cancela
-- avisos globais ainda ativos/agendados, para o painel parar de
-- agir sem perder o histórico. Triggers de proteção de sala
-- (legacy/moderação/presença em sala suspensa) FICAM: removê-los
-- desbaniria sala na prática e reabriria forja de legacy_code.
-- admin_set_report_status NÃO é revogada nem reaberta: fica na forma
-- apertada da 091 (só UID 1-3, hierarquia, auditoria) como caminho
-- de compatibilidade enquanto admin_decide_report está revogada.
-- A v1 admin_create_grant NÃO é reaberta aqui (sem idempotência/
-- motivo): reabrir é decisão separada, com o cliente conferido.
-- Reativar = reaplicar a 091 (idempotente nas variantes conhecidas)
-- ou re-grant manual conferido função a função.
-- Idempotente e transacional; rodar só com aprovação de Gabriel.

begin;
set local statement_timeout = '60s';

do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'public.admin_panel_snapshots(bigint[])',
      'public.admin_search_users(text)',
      'public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)',
      'public.admin_decide_report(uuid,text,text,integer)',
      'public.admin_panel_record_action(text,bigint,text)',
      'public.admin_panel_audit(integer)',
      'public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)',
      'public.active_announcements()',
      'public.admin_list_announcements(integer)',
      'public.admin_cancel_announcement(uuid)',
      'public.submit_feedback(text,text,text)',
      'public.admin_list_feedback(integer)',
      'public.admin_set_feedback_status(bigint,text)',
      'public.admin_set_feedback_whatsapp(text)',
      'public.admin_ban_room(bigint,integer,text)',
      'public.admin_unban_room(bigint)',
      'public.admin_uid_reset_preview(bigint)',
      'public.admin_reset_old_uid(bigint,text,bigint)'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    end if;
  end loop;
  -- admin_room_state é da 086 (leitura do estado da sala): fica.
  -- Helpers internos já nascem fechados; reafirmar por segurança.
  for r in
    select unnest(array[
      'public.falou_admin_audit(bigint,text,bigint,text,text)',
      'public.falou_like_escape(text)',
      'public.falou_uid_ref_columns()',
      'public.falou_uid_ref_count(bigint)',
      'public.falou_uid_ref_exists(bigint)',
      'public.falou_uid_candidate_free(bigint)'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    end if;
  end loop;
  -- Avisos ativos/agendados somem para todo mundo (cancelamento
  -- registrado como do sistema de contenção, cancelled_by = 1
  -- satisfaz a constraint 1–3; a auditoria diz o motivo real).
  if to_regclass('public.global_announcements') is not null then
    update public.global_announcements
       set cancelled_at = now(), cancelled_by = 1
     where cancelled_at is null and expires_at > now();
    if to_regclass('public.admin_audit_log') is not null then
      insert into public.admin_audit_log
        (actor_uid, action, target_uid, summary, reason)
      values (1, 'rollback_091_contencao', null,
              'Contenção 091: RPCs do painel revogadas e avisos ativos cancelados',
              'rollback de contenção; dados/bans/auditoria preservados');
    end if;
  end if;
end;
$$;

commit;
