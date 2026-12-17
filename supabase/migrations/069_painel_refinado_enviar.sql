-- Fallou — migração 069 (painel refinado: Enviar visível)
-- Rode DEPOIS da 068. Idempotente e transacional; não aplicar junto
-- do rollback. NÃO foi aplicada por esta entrega: aplicar antes de
-- publicar o cliente novo (o envio novo falha fechado sem ela).
-- 1. admin_panel_snapshots: saldo de cristais (só UID 1 vê), molduras
--    já possuídas/pendentes e baú já resgatado, para o painel mostrar
--    "saldo antes -> depois" e "Já possui" com dado de verdade.
-- 2. admin_create_grant_v2: entrega com motivo + chave de idempotência
--    (toque duplo/retry com a mesma chave devolve a mesma entrega, sem
--    duplicar). Banido não recebe; autoenvio recusado; cristais e
--    Moldura Oficial só UID 1; painel completo só UID 1-3; Única do Pet
--    e Oficial nascem permanentes; prazo de painel aceita 30 dias.
-- 3. admin_decide_report: fila de denúncias dentro do painel — punir
--    (ban de verdade via admin_set_ban) ou descartar, sempre com
--    motivo da decisão gravado, numa transação só. Só UID 1-3;
--    UID 1 imune; UID 2/3 não punem UID 2/3.
-- 4. Registro/auditoria: admin_audit_log + admin_panel_audit (envios
--    de admin_grants entram no registro) e admin_panel_record_action
--    para ban/foto/Momento/troca de ID/painel/sala/recompensa, com o
--    ator vindo da sessão verificada (nunca do cliente).

begin;

set local check_function_bodies = off;

alter table public.admin_grants add column if not exists reason text;
alter table public.admin_grants add column if not exists idempotency_key text;
create unique index if not exists admin_grants_idempotency_uidx
  on public.admin_grants (idempotency_key)
  where idempotency_key is not null;

alter table public.reports add column if not exists decision_reason text;
alter table public.reports add column if not exists decided_by bigint;
alter table public.reports add column if not exists decided_at timestamptz;
alter table public.reports add column if not exists punishment_days integer;

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_uid bigint not null,
  action text not null,
  target_uid bigint,
  summary text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx
  on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
-- Sem políticas: só RPC security definer acessa.

create or replace function public.falou_admin_audit(
  p_actor bigint, p_action text, p_target bigint,
  p_summary text, p_reason text default null
)
returns void
language sql
security definer
set search_path = public, auth
as $$
  insert into public.admin_audit_log (actor_uid, action, target_uid, summary, reason)
  values (p_actor, p_action, p_target, left(p_summary, 300),
          nullif(left(trim(coalesce(p_reason, '')), 500), ''));
$$;
revoke all on function public.falou_admin_audit(bigint, text, bigint, text, text)
  from public, anon, authenticated;

-- ============ A. Snapshot da pessoa (saldo/posse/baú) ============
create or replace function public.admin_panel_snapshots(p_uids bigint[])
returns table (
  uid bigint,
  crystals_balance bigint,
  pending_crystals bigint,
  owned_frame_ids text[],
  welcome_claimed boolean
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver saldo e posse.'
      using errcode = '42501';
  end if;
  return query
    select p.uid,
           case when actor_uid = 1
                then coalesce((select w.crystals from public.wallets w where w.uid = p.uid), 0)
                else null end,
           coalesce((select sum(g.amount)::bigint from public.admin_grants g
                      where g.to_uid = p.uid and g.kind = 'crystals'
                        and g.claimed_at is null), 0),
           coalesce((
             select array_agg(distinct frame_id) from (
               select o.item_id as frame_id from public.owned_items o
                where o.uid = p.uid and o.kind = 'frame'
                  and (o.permanent or o.expires_at > now())
               union
               select g.item_id from public.admin_grants g
                where g.to_uid = p.uid and g.kind = 'frame'
                  and g.claimed_at is null and g.item_id is not null
               union
               select p.equipped_frame where p.equipped_frame is not null
               union
               select wc.frame_id from public.welcome_claims wc
                where wc.uid = p.uid and wc.frame_id is not null
             ) frames
           ), array[]::text[]),
           exists (select 1 from public.welcome_claims wc where wc.uid = p.uid)
      from public.profiles p
     where p.uid = any (coalesce(p_uids, array[]::bigint[]))
     limit 60;
end;
$$;
revoke all on function public.admin_panel_snapshots(bigint[]) from public, anon;
grant execute on function public.admin_panel_snapshots(bigint[]) to authenticated;

-- ============ B. Entrega com motivo + idempotência ============
create or replace function public.admin_create_grant_v2(
  p_to_uid bigint,
  p_kind text,
  p_item_id text default null,
  p_amount integer default null,
  p_duration_days integer default null,
  p_reason text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  frame_ids constant text[] := array[
    'frame-fofo','frame-neon-vivo','frame-natal',
    'frame-purple','frame-gold','frame-rainbow','frame-hearts',
    'frame-oficial','frame-constelacao',
    'frame-constelacao-astuto','frame-constelacao-carismatico',
    'frame-constelacao-apaixonado','frame-constelacao-energetico',
    'frame-constelacao-misterioso','frame-constelacao-ousado',
    'frame-luxo-dourada','frame-pet-carismatico','frame-casamento',
    'frame-coroa-real-dourada','frame-coracoes-romance','frame-pulso-neon',
    'frame-nevoa-galactica','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  target public.profiles%rowtype;
  existing public.admin_grants%rowtype;
  created public.admin_grants%rowtype;
  clean_reason text := left(trim(coalesce(p_reason, '')), 200);
  clean_key text := trim(coalesce(p_idempotency_key, ''));
  effective_days integer := p_duration_days;
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar entregas.'
      using errcode = '42501';
  end if;
  if clean_key = '' or length(clean_key) < 8 or length(clean_key) > 80 then
    raise exception 'Envio sem chave de segurança. Nada foi enviado; tente de novo.';
  end if;
  if clean_reason = '' then
    raise exception 'Motivo do envio é obrigatório para o Registro.';
  end if;
  select * into target from public.profiles where uid = p_to_uid;
  if not found or not public.falou_valid_uid(p_to_uid) then
    raise exception 'Usuário de destino não encontrado.';
  end if;
  if p_to_uid = actor_uid then
    raise exception 'Autoenvio recusado: você não envia moldura nem cristais para si mesmo pelo painel.'
      using errcode = '42501';
  end if;
  if target.banned_at is not null
     and (target.banned_until is null or target.banned_until > now()) then
    raise exception 'Esta pessoa está banida: o envio fica travado até desbanir.';
  end if;
  if p_kind = 'crystals' then
    if actor_uid <> 1 then
      raise exception 'Distribuir diamantes é só do UID 1.' using errcode = '42501';
    end if;
    if p_amount is null or p_amount < 1 or p_amount > 10000000 then
      raise exception 'Quantidade de cristais inválida (1 a 10.000.000).';
    end if;
    effective_days := null;
  elsif p_kind = 'frame' then
    if p_item_id is null or not (p_item_id = any (frame_ids)) then
      raise exception 'Moldura inválida.';
    end if;
    if p_item_id = 'frame-oficial' and actor_uid <> 1 then
      raise exception 'A Moldura Oficial só o UID 1 pode enviar pelo painel.'
        using errcode = '42501';
    end if;
    -- Única do Pet e Oficial são permanentes por regra: sem seletor.
    if p_item_id = 'frame-oficial' or p_item_id like 'frame-constelacao-%' then
      effective_days := null;
    elsif effective_days is not null
          and effective_days not in (1, 3, 7, 30, 31) then
      raise exception 'Prazo inválido (1, 3, 7, 30 ou 31 dias, ou permanente).';
    end if;
  else
    raise exception 'Tipo de entrega inválido.';
  end if;

  insert into public.admin_grants
    (to_uid, kind, item_id, amount, duration_days, created_by, reason, idempotency_key)
  values
    (p_to_uid, p_kind,
     case when p_kind = 'frame' then p_item_id else null end,
     case when p_kind = 'crystals' then p_amount else null end,
     effective_days, actor_uid, clean_reason, clean_key)
  on conflict (idempotency_key) where idempotency_key is not null
  do nothing
  returning * into created;

  if created.id is null then
    select * into existing from public.admin_grants
     where idempotency_key = clean_key;
    if existing.id is null
       or existing.created_by <> actor_uid
       or existing.to_uid <> p_to_uid
       or existing.kind <> p_kind
       or coalesce(existing.item_id, '') <> coalesce(case when p_kind = 'frame' then p_item_id else null end, '')
       or coalesce(existing.amount, 0) <> coalesce(case when p_kind = 'crystals' then p_amount else null end, 0)
       or coalesce(existing.duration_days, -1) <> coalesce(effective_days, -1) then
      raise exception 'Este envio já foi registrado com outros dados. Confira o Registro antes de repetir.';
    end if;
    return jsonb_build_object('already', true, 'grant', to_jsonb(existing));
  end if;
  return jsonb_build_object('already', false, 'grant', to_jsonb(created));
end;
$$;
revoke all on function public.admin_create_grant_v2(bigint, text, text, integer, integer, text, text)
  from public, anon;
grant execute on function public.admin_create_grant_v2(bigint, text, text, integer, integer, text, text)
  to authenticated;

-- ============ C. Decisão de denúncia (punir/descartar com motivo) ============
create or replace function public.admin_decide_report(
  p_report_id uuid,
  p_decision text,
  p_reason text,
  p_ban_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  report public.reports%rowtype;
  clean_reason text := left(trim(coalesce(p_reason, '')), 500);
  ban_row record;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para decidir denúncias.'
      using errcode = '42501';
  end if;
  if p_decision not in ('punish', 'dismiss') then
    raise exception 'Decisão inválida.';
  end if;
  if clean_reason = '' then
    raise exception 'Motivo da decisão é obrigatório.';
  end if;
  select * into report from public.reports where id = p_report_id for update;
  if not found then
    raise exception 'Denúncia não encontrada.';
  end if;
  if report.status <> 'pendente' then
    raise exception 'Esta denúncia já foi decidida. Nada foi feito de novo.';
  end if;
  if p_decision = 'punish' then
    if report.target_type = 'room' then
      raise exception 'Denúncia de sala não pune pessoa direto: descarte com motivo ou use a aba Pessoas.';
    end if;
    if report.target_uid = 1 then
      raise exception 'O UID 1 é imune: ninguém pune o dono do app.' using errcode = '42501';
    end if;
    if p_ban_days is not null and p_ban_days not in (1, 3, 7, 30) then
      raise exception 'Duração inválida (1, 3, 7 ou 30 dias, ou permanente).';
    end if;
    -- Ban de verdade, na mesma transação (hierarquia/protocolo da 025).
    select * into ban_row from public.admin_set_ban(
      report.target_uid, clean_reason, p_ban_days);
    update public.reports
       set status = 'analisada', decision_reason = clean_reason,
           decided_by = actor_uid, decided_at = now(),
           punishment_days = p_ban_days
     where id = p_report_id;
    perform public.falou_admin_audit(
      actor_uid, 'report_punish', report.target_uid,
      'UID ' || actor_uid || ' puniu UID ' || report.target_uid
        || ' por denúncia (' || coalesce(p_ban_days::text || ' dias', 'permanente') || ')',
      clean_reason);
    return jsonb_build_object(
      'decision', 'punish', 'target_uid', report.target_uid,
      'protocol', ban_row.ban_protocol, 'ban_days', p_ban_days);
  end if;
  update public.reports
     set status = 'dispensada', decision_reason = clean_reason,
         decided_by = actor_uid, decided_at = now(),
         punishment_days = null
   where id = p_report_id;
  perform public.falou_admin_audit(
    actor_uid, 'report_dismiss', report.target_uid,
    'UID ' || actor_uid || ' descartou denúncia contra UID ' || report.target_uid,
    clean_reason);
  return jsonb_build_object('decision', 'dismiss', 'target_uid', report.target_uid);
end;
$$;
revoke all on function public.admin_decide_report(uuid, text, text, integer)
  from public, anon;
grant execute on function public.admin_decide_report(uuid, text, text, integer)
  to authenticated;

-- ============ D. Registro / auditoria ============
create or replace function public.admin_panel_record_action(
  p_action text,
  p_target_uid bigint default null,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  summary text;
begin
  if p_action in ('photo_remove', 'moment_remove', 'moment_restore') then
    actor_uid := public.falou_verified_actor_uid(50);
  else
    actor_uid := public.falou_verified_actor_uid(3);
  end if;
  if actor_uid is null then
    raise exception 'Sessão verificada necessária para gravar no Registro.'
      using errcode = '42501';
  end if;
  summary := case p_action
    when 'ban' then 'UID ' || actor_uid || ' baniu/suspendeu UID ' || p_target_uid
    when 'unban' then 'UID ' || actor_uid || ' desbaniu UID ' || p_target_uid
    when 'photo_remove' then 'UID ' || actor_uid || ' removeu foto de UID ' || p_target_uid
    when 'moment_remove' then 'UID ' || actor_uid || ' removeu Momento de UID ' || p_target_uid
    when 'moment_restore' then 'UID ' || actor_uid || ' restaurou Momento de UID ' || p_target_uid
    when 'promote' then 'UID ' || actor_uid || ' trocou o ID de UID ' || p_target_uid
    when 'panel_revoke' then 'UID ' || actor_uid || ' tirou o painel de UID ' || p_target_uid
    when 'panel_restore' then 'UID ' || actor_uid || ' devolveu o painel de UID ' || p_target_uid
    when 'room_reset' then 'UID ' || actor_uid || ' resetou a sala de UID ' || p_target_uid
    when 'welcome_reward' then 'UID ' || actor_uid || ' concedeu a recompensa de primeiro usuário para UID ' || p_target_uid
    else null
  end;
  if summary is null then
    raise exception 'Ação de registro inválida.';
  end if;
  perform public.falou_admin_audit(actor_uid, p_action, p_target_uid, summary, p_reason);
  return true;
end;
$$;
revoke all on function public.admin_panel_record_action(text, bigint, text)
  from public, anon;
grant execute on function public.admin_panel_record_action(text, bigint, text)
  to authenticated;

create or replace function public.admin_panel_audit(p_limit integer default 50)
returns table (
  id text, actor_uid bigint, action text, target_uid bigint,
  summary text, reason text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver o Registro.'
      using errcode = '42501';
  end if;
  return query
    select entries.id, entries.actor_uid, entries.action,
           entries.target_uid, entries.summary, entries.reason,
           entries.created_at
      from (
        select a.id::text as id, a.actor_uid, a.action, a.target_uid,
               a.summary, a.reason, a.created_at
          from public.admin_audit_log a
        union all
        select g.id::text, g.created_by,
               case when g.kind = 'crystals' then 'grant_crystals' else 'grant_frame' end,
               g.to_uid,
               case when g.kind = 'crystals'
                    then 'UID ' || g.created_by || ' enviou ' || g.amount
                         || ' cristais para UID ' || g.to_uid
                    else 'UID ' || g.created_by || ' enviou a moldura '
                         || coalesce(g.item_id, '') || ' para UID ' || g.to_uid
                         || coalesce(' por ' || g.duration_days || ' dias', ' permanente')
               end,
               g.reason, g.created_at
          from public.admin_grants g
      ) entries
     order by entries.created_at desc
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;
revoke all on function public.admin_panel_audit(integer) from public, anon;
grant execute on function public.admin_panel_audit(integer) to authenticated;

-- ============ E. Aviso global (bolha para todo o app) ============
-- Contrato para a frente de servidor revisar: tabela global_announcements
-- + RPCs admin_create_announcement / active_announcements /
-- admin_list_announcements / admin_cancel_announcement. Quem envia é o
-- painel completo (UID 1-3, sessão verificada); o registro guarda quem
-- enviou; fechar a bolha é só neste aparelho (cliente), cancelar aqui
-- some para todo mundo; expiração é starts_at/expires_at no servidor.
create table if not exists public.global_announcements (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('maintenance', 'activity', 'general')),
  title text not null,
  body text not null,
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_by bigint not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by bigint,
  idempotency_key text,
  check (expires_at > starts_at)
);
create unique index if not exists global_announcements_idempotency_uidx
  on public.global_announcements (idempotency_key)
  where idempotency_key is not null;
create index if not exists global_announcements_active_idx
  on public.global_announcements (starts_at, expires_at)
  where cancelled_at is null;
alter table public.global_announcements enable row level security;
-- Sem políticas: só RPC security definer acessa.

create or replace function public.admin_create_announcement(
  p_kind text,
  p_title text,
  p_body text,
  p_starts_at timestamptz,
  p_expires_at timestamptz,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  clean_title text := left(trim(coalesce(p_title, '')), 80);
  clean_body text := left(trim(coalesce(p_body, '')), 280);
  clean_key text := trim(coalesce(p_idempotency_key, ''));
  created public.global_announcements%rowtype;
  existing public.global_announcements%rowtype;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar aviso global.'
      using errcode = '42501';
  end if;
  if p_kind not in ('maintenance', 'activity', 'general') then
    raise exception 'Tipo de aviso inválido.';
  end if;
  if clean_title = '' or clean_body = '' then
    raise exception 'Aviso precisa de título e texto.';
  end if;
  if clean_key = '' or length(clean_key) < 8 or length(clean_key) > 80 then
    raise exception 'Aviso sem chave de segurança. Nada foi enviado; tente de novo.';
  end if;
  if p_starts_at is null or p_expires_at is null
     or p_expires_at <= p_starts_at
     or p_expires_at - p_starts_at > interval '7 days'
     or p_starts_at > now() + interval '30 days'
     or p_expires_at <= now() then
    raise exception 'Horário do aviso inválido: confira início e duração (máximo 7 dias).';
  end if;
  insert into public.global_announcements
    (kind, title, body, starts_at, expires_at, created_by, idempotency_key)
  values
    (p_kind, clean_title, clean_body, p_starts_at, p_expires_at, actor_uid, clean_key)
  on conflict (idempotency_key) where idempotency_key is not null
  do nothing
  returning * into created;
  if created.id is null then
    select * into existing from public.global_announcements
     where idempotency_key = clean_key;
    if existing.id is null or existing.created_by <> actor_uid then
      raise exception 'Este aviso já foi registrado. Confira a lista antes de repetir.';
    end if;
    return jsonb_build_object('already', true, 'announcement', to_jsonb(existing));
  end if;
  perform public.falou_admin_audit(
    actor_uid, 'announcement_create', null,
    'UID ' || actor_uid || ' enviou aviso global "' || clean_title || '"',
    clean_body);
  return jsonb_build_object('already', false, 'announcement', to_jsonb(created));
end;
$$;
revoke all on function public.admin_create_announcement(text, text, text, timestamptz, timestamptz, text)
  from public, anon;
grant execute on function public.admin_create_announcement(text, text, text, timestamptz, timestamptz, text)
  to authenticated;

create or replace function public.active_announcements()
returns setof public.global_announcements
language sql
stable
security definer
set search_path = public, auth
as $$
  select * from public.global_announcements
   where cancelled_at is null
     and starts_at <= now()
     and expires_at > now()
   order by starts_at desc
   limit 5;
$$;
revoke all on function public.active_announcements() from public;
grant execute on function public.active_announcements() to anon, authenticated;

create or replace function public.admin_list_announcements(p_limit integer default 30)
returns setof public.global_announcements
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver os avisos.'
      using errcode = '42501';
  end if;
  return query
    select * from public.global_announcements
     order by created_at desc
     limit greatest(1, least(coalesce(p_limit, 30), 100));
end;
$$;
revoke all on function public.admin_list_announcements(integer) from public, anon;
grant execute on function public.admin_list_announcements(integer) to authenticated;

create or replace function public.admin_cancel_announcement(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  ann public.global_announcements%rowtype;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para cancelar aviso.'
      using errcode = '42501';
  end if;
  select * into ann from public.global_announcements where id = p_id for update;
  if not found then
    raise exception 'Aviso não encontrado.';
  end if;
  if ann.cancelled_at is not null then
    return true;
  end if;
  if actor_uid <> 1 and ann.created_by <> actor_uid then
    raise exception 'Só quem enviou o aviso (ou o UID 1) pode cancelar.';
  end if;
  update public.global_announcements
     set cancelled_at = now(), cancelled_by = actor_uid
   where id = p_id;
  perform public.falou_admin_audit(
    actor_uid, 'announcement_cancel', null,
    'UID ' || actor_uid || ' cancelou o aviso global "' || ann.title || '"',
    null);
  return true;
end;
$$;
revoke all on function public.admin_cancel_announcement(uuid) from public, anon;
grant execute on function public.admin_cancel_announcement(uuid) to authenticated;

commit;
