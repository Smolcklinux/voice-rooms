-- Fallou — migração 099 (monitoramento de erros do cliente, A+B).
-- Renumerada da 096/PROPOSTA (fiscal 80/100, 2026-12-22) para a
-- fila atual: 090-093 aplicados em produção, 094 (carteira) em
-- andamento em frente separada — a 099 NÃO depende da 094 nem toca
-- carteira/Dominó/PIN/painel; só depende da identidade verificada
-- 025/087. NÃO APLICAR sem: fingerprint 099 somente-leitura fresco
-- compatível, backup cifrado fora do repo público com restauração
-- testada na mesma sessão, aprovação nomeada e loader pg_net
-- hash-locked do commit publicado (supabase/loader-099-pgnet-*).
-- ORDEM FAIL-CLOSED: código publicado PRIMEIRO com upload
-- DESATIVADO por env (VITE_ERROR_MONITORING ausente/off no build e
-- FALLOU_ERROR_MONITORING ausente/off na Vercel = cliente não
-- captura/envia, API responde 404); esta SQL entra depois, ainda
-- desligada; env só vira 'on' após pos-checks + smoke + decisão
-- sobre política/LEGAL_VERSION (ver ENTREGA-099.md).
--
-- Desenho (condições do fiscal 1,3,4,7):
--  * ZERO-MENSAGEM: sem message/stack/fn/componente/texto livre.
--    Só enums fechados + frame arquivo-com-hash:linha:coluna.
--  * Tabela agregada fingerprint+release+dia, RLS fechada,
--    anon/authenticated SEM select/insert/update/delete direto.
--  * Teto global PERSISTENTE e atômico no banco (não só memória):
--    600 eventos/min e 20.000/dia globais; 60/min e 1.000/dia por
--    hash de IP (HMAC c/ sal+dia, IP cru nunca entra); máx. 2.000
--    fingerprints novos/dia; máx. 5.000 hashes de IP novos/dia.
--    Estouro = exceção 54000 e rollback da transação inteira
--    (fail-closed: nada grava, nem o contador).
--  * Alerta anti-forjado: ingestions_hour conta EVENTOS distintos
--    ingeridos na hora (1 por evento, independente do count
--    declarado, teto 100). Pico/novo no alerta exigem mínimo de
--    ingestions_hour — count=100 forjado sozinho não dispara.
--  * Leitura/resolver/silenciar SÓ UID 1 verificado
--    (falou_verified_actor_uid(1)=1 E falou_is_verified_owner()),
--    via RPC security definer; UID 2/3 e anon são recusados.
--  * Purga 14 dias idempotente + agendamento pg_cron se a extensão
--    já existir (não habilita extensão); fallback = cron externo
--    chamando a API com segredo (ver INTEGRACAO-servidor.md).
-- Transação ÚNICA: um begin, um commit (loader remove os dois).
-- Reaplicar sobre a própria 099 é aceito (create if not exists /
-- create or replace); forma prévia DESCONHECIDA aborta no
-- preflight abaixo — nunca afrouxar na hora de aplicar.

begin;
set local statement_timeout = '60s';
set local lock_timeout = '15s';

-- Preflight fail-closed: identidade presente; nenhum objeto
-- client_error_* prévio com forma desconhecida (colunas exatas se
-- a tabela já existir; função homônima só nas assinaturas da 099).
do $$
declare t text; cols text; esperado text;
begin
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null then
    raise exception '099 preflight: funções de identidade verificada ausentes; nada aplicado';
  end if;
  for t, esperado in
    select * from (values
      ('client_error_events','fingerprint,release,day,kind,name,cause,context,code,frames,route,ua_class,viewport_bucket,online,occurrences,occ_hour,ingestions_hour,hour_bucket,first_seen,last_seen'),
      ('client_error_fingerprint_state','fingerprint,status,silenced_until,resolved_at,updated_at'),
      ('client_error_budget','bucket,subject,window_start,hits')
    ) as v(t, esperado)
  loop
    if to_regclass('public.' || t) is not null then
      select string_agg(column_name, ',' order by ordinal_position)
        into cols
        from information_schema.columns
       where table_schema = 'public' and table_name = t;
      if cols is distinct from esperado then
        raise exception '099 preflight: tabela % prévia com colunas desconhecidas (%); nada aplicado', t, cols;
      end if;
    end if;
  end loop;
  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('fallou_client_error_budget_take',
         'fallou_ingest_client_errors', 'fallou_require_owner_uid1',
         'fallou_client_errors_list', 'fallou_client_error_set_state',
         'fallou_purge_client_errors')
       and p.oid not in (
         select to_regprocedure(sig) from unnest(array[
           'public.fallou_client_error_budget_take(text,text,timestamptz,bigint,bigint)',
           'public.fallou_ingest_client_errors(text,jsonb)',
           'public.fallou_require_owner_uid1()',
           'public.fallou_client_errors_list(integer,integer)',
           'public.fallou_client_error_set_state(text,text,integer)',
           'public.fallou_purge_client_errors()']) as sig
          where to_regprocedure(sig) is not null)
  ) then
    raise exception '099 preflight: função client_error prévia com assinatura desconhecida; nada aplicado';
  end if;
end $$;

-- ============ tabelas ============
create table if not exists public.client_error_events (
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{14}$'),
  release text not null check (release ~ '^([0-9]+\.[0-9]+\.[0-9]+([-+][A-Za-z0-9.-]{1,20})?|[0-9a-f]{7,40}|unknown)$'),
  day date not null,
  kind text not null check (kind in
    ('window','unhandledrejection','react','db','voice','toast','manual')),
  name text not null check (name in
    ('Error', 'TypeError', 'RangeError', 'ReferenceError',
     'SyntaxError', 'URIError', 'EvalError', 'AggregateError',
     'DOMException', 'AbortError', 'NotAllowedError', 'NotFoundError',
     'InvalidStateError', 'NetworkError', 'NotSupportedError', 'ChunkLoadError',
     'SecurityError',
     'QuotaExceededError', 'TimeoutError', 'NonErrorRejection', 'PostgrestError',
     'AuthError', 'LiveKitError')),
  cause text not null check (cause in
    ('none', 'network', 'timeout', 'rls-session',
     'auth', 'server-rule', 'invalid-media', 'invalid-uid',
     'permission', 'not-found', 'conflict', 'mic-permission',
     'mic-device', 'voice-connect', 'voice-drop', 'unknown',
     'not-configured', 'hidden', 'not-connected', 'rate-limited',
     'session-invalid')),
  context text not null check (context in
    ('db.ban-reason-not-checked', 'db.block-not-synced', 'db.contact-pet-not-loaded', 'db.contacts-not-loaded',
     'db.daily-progress-not-synced', 'db.dm-delete-all-refused', 'db.dm-delete-refused', 'db.dm-read-not-marked',
     'db.follow-not-synced', 'db.gold-xp-invalid', 'db.gold-xp-not-synced', 'db.joined-rooms-not-loaded',
     'db.look-not-synced', 'db.message-refused', 'db.moment-authors-not-loaded', 'db.moment-delete-refused',
     'db.moment-hide-refused', 'db.moment-insert-refused', 'db.moment-likes-not-loaded', 'db.moment-pending-check-failed',
     'db.moment-pending-truncated', 'db.nickname-not-removed', 'db.nickname-not-synced', 'db.notif-prefs-not-synced',
     'db.official-channel-clear-failed', 'db.other', 'db.own-profile-not-checked', 'db.owner-presence-not-loaded',
     'db.panel-room-delete-failed', 'db.panel-search-refused', 'db.pet-look-not-synced', 'db.presence-not-loaded',
     'db.presence-not-updated', 'db.profile-age-not-synced', 'db.profile-basic-not-synced', 'db.profile-cover-not-synced',
     'db.profile-existence-not-checked', 'db.profile-gender-not-synced', 'db.profile-insert-refused', 'db.profile-look-not-synced',
     'db.profile-pet-not-synced', 'db.profile-photo-cleanup-not-synced', 'db.profile-register-no-answer', 'db.profile-register-refused',
     'db.profile-tag-not-synced', 'db.profile-update-age-refused', 'db.profile-update-cover-refused', 'db.profile-update-gender-refused',
     'db.profile-update-look-refused', 'db.profile-update-pet-refused', 'db.profile-update-refused', 'db.profile-update-terms-refused',
     'db.push-sub-not-deleted', 'db.push-sub-not-saved', 'db.report-status-not-updated', 'db.room-admin-refused',
     'db.room-blacklist-refused', 'db.room-chat-clear-failed', 'db.room-code-generate-failed', 'db.room-code-lookup-refused',
     'db.room-code-not-bound', 'db.room-code-not-checked', 'db.room-config-refused', 'db.room-create-not-saved',
     'db.room-effects-not-synced', 'db.room-join-refused', 'db.room-leave-not-registered', 'db.room-leave-refused',
     'db.room-list-refused', 'db.room-mute-refused', 'db.room-presence-not-registered', 'db.rooms-presence-not-loaded',
     'db.seat-lock-refused', 'db.stage-presence-not-updated', 'db.story-insert-refused', 'db.supporter-names-not-loaded',
     'db.terms-accept-not-synced', 'db.uid-adoption-not-marked', 'db.uid-alloc-owner-boundary', 'db.uid-alloc-refused',
     'db.uid-alloc-unverified', 'db.unblock-not-synced', 'db.unfollow-not-synced', 'db.user-search-failed',
     'db.verified-session-not-confirmed', 'global.render', 'global.unhandledrejection', 'global.window',
     'toast.error', 'toast.error-update', 'voice.broadcast-look-failed', 'voice.engine-switch-failed',
     'voice.fallback-failed', 'voice.livekit-force-mute-failed', 'voice.livekit-mic-toggle-failed', 'voice.livekit-no-room',
     'voice.livekit-publish-failed', 'voice.livekit-unpublish-camera', 'voice.livekit-unpublish-mic', 'voice.other',
     'voice.peerjs-invite-no-host', 'voice.peerjs-invite-unknown-sender', 'voice.peerjs-seat-no-recipient', 'voice.peerjs-seat-signal-failed',
     'voice.peerjs-send-chat', 'voice.peerjs-send-gift', 'voice.peerjs-send-host-kick', 'voice.peerjs-send-host-mute',
     'voice.peerjs-send-look', 'voice.peerjs-send-other', 'voice.peerjs-send-reaction', 'voice.peerjs-send-room-state',
     'voice.peerjs-send-stage-remove', 'voice.peerjs-send-voice-message', 'voice.seat-rpc-refused', 'voice.send-failed',
     'voice.send-failed-chat', 'voice.send-failed-gift', 'voice.send-failed-host-kick', 'voice.send-failed-host-mute',
     'voice.send-failed-look', 'voice.send-failed-other', 'voice.send-failed-reaction', 'voice.send-failed-room-state',
     'voice.send-failed-stage-remove', 'voice.send-failed-voice-message', 'voice.send-no-engine', 'outro')),
  code text not null default '' check (code ~ '^[A-Za-z0-9_]{0,32}$'),
  frames jsonb not null default '[]'::jsonb
    check (jsonb_typeof(frames) = 'array' and jsonb_array_length(frames) <= 5),
  route text not null check (char_length(route) <= 80),
  ua_class text not null check (ua_class ~
    '^(chrome|safari|firefox|edge|opera|other|unknown)/(android|ios|windows|macos|linux|other|unknown)/(mobile|tablet|desktop|unknown)$'),
  viewport_bucket text not null
    check (viewport_bucket in ('small','medium','large','unknown')),
  online boolean not null default false,
  occurrences bigint not null default 0 check (occurrences >= 0),
  occ_hour bigint not null default 0 check (occ_hour >= 0),
  ingestions_hour bigint not null default 0 check (ingestions_hour >= 0),
  hour_bucket timestamptz not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  primary key (fingerprint, release, day)
);
create index if not exists client_error_events_last_seen_idx
  on public.client_error_events (last_seen desc);

create table if not exists public.client_error_fingerprint_state (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{14}$'),
  status text not null default 'open'
    check (status in ('open','resolved','silenced')),
  silenced_until timestamptz,
  resolved_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Orçamento persistente: 1 linha por (bucket, subject, janela).
-- subject = '' (global) ou hash HMAC truncado do IP (nunca IP cru).
create table if not exists public.client_error_budget (
  bucket text not null check (bucket in
    ('global:min','global:day','ip:min','ip:day','newfp:day','iphash:day')),
  subject text not null default '' check (subject ~ '^([0-9a-f]{32})?$'),
  window_start timestamptz not null,
  hits bigint not null default 0 check (hits >= 0),
  primary key (bucket, subject, window_start)
);

alter table public.client_error_events enable row level security;
alter table public.client_error_fingerprint_state enable row level security;
alter table public.client_error_budget enable row level security;
revoke all on public.client_error_events from anon, authenticated;
revoke all on public.client_error_fingerprint_state from anon, authenticated;
revoke all on public.client_error_budget from anon, authenticated;
grant select, insert, update, delete on public.client_error_events to service_role;
grant select, insert, update, delete on public.client_error_fingerprint_state to service_role;
grant select, insert, update, delete on public.client_error_budget to service_role;
-- Sem policy p/ anon/authenticated de propósito: RLS fechada.
-- Leitura humana só pela RPC do UID 1 abaixo.

-- ============ orçamento atômico ============
-- Insere placeholder, trava a linha (FOR UPDATE) e só incrementa se
-- couber no teto. Ordem de chamada fixa em fallou_ingest_* evita
-- deadlock entre transações concorrentes.
create or replace function public.fallou_client_error_budget_take(
  p_bucket text, p_subject text, p_window timestamptz,
  p_amount bigint, p_cap bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_hits bigint;
begin
  insert into public.client_error_budget (bucket, subject, window_start, hits)
  values (p_bucket, p_subject, p_window, 0)
  on conflict (bucket, subject, window_start) do nothing;
  select hits into v_hits from public.client_error_budget
   where bucket = p_bucket and subject = p_subject
     and window_start = p_window
   for update;
  if v_hits + p_amount > p_cap then
    return false;
  end if;
  update public.client_error_budget set hits = hits + p_amount
   where bucket = p_bucket and subject = p_subject
     and window_start = p_window;
  return true;
end $$;
revoke all on function public.fallou_client_error_budget_take(text,text,timestamptz,bigint,bigint)
  from public, anon, authenticated;

-- ============ ingestão (só service_role, via endpoint) ============
create or replace function public.fallou_ingest_client_errors(
  p_ip_hash text, p_events jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_min timestamptz := date_trunc('minute', v_now);
  v_day timestamptz := date_trunc('day', v_now);
  v_hour timestamptz := date_trunc('hour', v_now);
  v_n integer;
  v_ip_known boolean;
  v_skip_ip boolean := false;
  ev jsonb;
  v_count bigint;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{32}$' then
    raise exception 'ip_hash inválido' using errcode = '22023';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events inválido' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_events);
  if v_n < 1 or v_n > 10 then
    raise exception 'events fora de 1..10' using errcode = '22023';
  end if;

  -- Tetos globais primeiro (antes de criar linha por IP: rajada de
  -- IPs distintos não enche a tabela de orçamento além do teto).
  if not public.fallou_client_error_budget_take('global:min','',v_min,v_n,600)
     or not public.fallou_client_error_budget_take('global:day','',v_day,v_n,20000) then
    raise exception 'client_error_budget:global' using errcode = '54000';
  end if;

  -- Hash de IP novo consome o teto de hashes distintos/dia; estourado,
  -- segue só com o teto global (não cria linha nova por IP).
  select exists (select 1 from public.client_error_budget
                  where bucket = 'ip:day' and subject = p_ip_hash
                    and window_start = v_day)
    into v_ip_known;
  if not v_ip_known then
    if not public.fallou_client_error_budget_take('iphash:day','',v_day,1,5000) then
      v_skip_ip := true;
    end if;
  end if;
  if not v_skip_ip then
    if not public.fallou_client_error_budget_take('ip:min',p_ip_hash,v_min,v_n,60)
       or not public.fallou_client_error_budget_take('ip:day',p_ip_hash,v_day,v_n,1000) then
      raise exception 'client_error_budget:ip' using errcode = '54000';
    end if;
  end if;

  for ev in select value from jsonb_array_elements(p_events) loop
    -- Fingerprint novo (linha agregada nova) consome teto próprio:
    -- atacante variando linha de frame não cria linhas sem limite.
    if not exists (select 1 from public.client_error_events
                    where fingerprint = ev ->> 'fingerprint'
                      and release = ev ->> 'release'
                      and day = v_day::date) then
      if not public.fallou_client_error_budget_take('newfp:day','',v_day,1,2000) then
        raise exception 'client_error_budget:newfp' using errcode = '54000';
      end if;
    end if;
    v_count := least(greatest(coalesce((ev ->> 'count')::bigint, 1), 1), 100);
    insert into public.client_error_events (
      fingerprint, release, day, kind, name, cause, context, code,
      frames, route, ua_class, viewport_bucket, online,
      occurrences, occ_hour, ingestions_hour, hour_bucket,
      first_seen, last_seen)
    values (
      ev ->> 'fingerprint', ev ->> 'release', v_day::date,
      ev ->> 'kind', ev ->> 'name', ev ->> 'cause', ev ->> 'context',
      coalesce(ev ->> 'code', ''), coalesce(ev -> 'frames', '[]'::jsonb),
      ev ->> 'route', ev ->> 'uaClass', ev ->> 'viewportBucket',
      coalesce((ev ->> 'online')::boolean, false),
      v_count, v_count, 1, v_hour, v_now, v_now)
    on conflict (fingerprint, release, day) do update set
      occurrences = public.client_error_events.occurrences + excluded.occurrences,
      occ_hour = case when public.client_error_events.hour_bucket = excluded.hour_bucket
                      then public.client_error_events.occ_hour + excluded.occ_hour
                      else excluded.occ_hour end,
      ingestions_hour = case when public.client_error_events.hour_bucket = excluded.hour_bucket
                      then public.client_error_events.ingestions_hour + 1
                      else 1 end,
      hour_bucket = excluded.hour_bucket,
      first_seen = least(public.client_error_events.first_seen, excluded.first_seen),
      last_seen = excluded.last_seen,
      frames = excluded.frames, route = excluded.route,
      ua_class = excluded.ua_class, online = excluded.online;

    -- Resolvido que volta a acontecer reabre sozinho.
    insert into public.client_error_fingerprint_state (fingerprint)
    values (ev ->> 'fingerprint')
    on conflict (fingerprint) do update set
      status = case when public.client_error_fingerprint_state.status = 'resolved'
                    then 'open' else public.client_error_fingerprint_state.status end,
      resolved_at = case when public.client_error_fingerprint_state.status = 'resolved'
                         then null else public.client_error_fingerprint_state.resolved_at end,
      updated_at = case when public.client_error_fingerprint_state.status = 'resolved'
                        then v_now else public.client_error_fingerprint_state.updated_at end;
  end loop;
  return v_n;
end $$;
revoke all on function public.fallou_ingest_client_errors(text,jsonb)
  from public, anon, authenticated;
grant execute on function public.fallou_ingest_client_errors(text,jsonb)
  to service_role;

-- ============ leitura/estado: SÓ UID 1 verificado ============
create or replace function public.fallou_require_owner_uid1()
returns void
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  -- UID 2/3 (painel completo) NÃO leem monitoramento: só o dono.
  if coalesce(public.falou_verified_actor_uid(1), 0) <> 1
     or not public.falou_is_verified_owner() then
    raise exception 'monitoramento: somente UID 1' using errcode = '42501';
  end if;
end $$;
revoke all on function public.fallou_require_owner_uid1()
  from public, anon, authenticated;

create or replace function public.fallou_client_errors_list(
  p_days integer default 14, p_limit integer default 100)
returns table (
  fingerprint text, release text, day date, kind text, name text,
  cause text, context text, code text, frames jsonb, route text,
  ua_class text, occurrences bigint, occ_hour bigint,
  ingestions_hour bigint,
  hour_bucket timestamptz, first_seen timestamptz, last_seen timestamptz,
  status text, silenced_until timestamptz)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  perform public.fallou_require_owner_uid1();
  return query
    select e.fingerprint, e.release, e.day, e.kind, e.name, e.cause,
           e.context, e.code, e.frames, e.route, e.ua_class,
           e.occurrences, e.occ_hour, e.ingestions_hour, e.hour_bucket,
           e.first_seen, e.last_seen,
           coalesce(s.status, 'open'), s.silenced_until
      from public.client_error_events e
      left join public.client_error_fingerprint_state s
        on s.fingerprint = e.fingerprint
     where e.day >= current_date - (least(greatest(coalesce(p_days,14),1),14) - 1)
     order by e.last_seen desc
     limit least(greatest(coalesce(p_limit,100),1),200);
end $$;
revoke all on function public.fallou_client_errors_list(integer,integer)
  from public, anon;
grant execute on function public.fallou_client_errors_list(integer,integer)
  to authenticated;

create or replace function public.fallou_client_error_set_state(
  p_fingerprint text, p_action text, p_silence_hours integer default 24)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_status text;
begin
  perform public.fallou_require_owner_uid1();
  if p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{14}$'
     or p_action not in ('open','resolved','silenced') then
    raise exception 'parâmetros inválidos' using errcode = '22023';
  end if;
  v_status := p_action;
  insert into public.client_error_fingerprint_state
    (fingerprint, status, silenced_until, resolved_at, updated_at)
  values (p_fingerprint, v_status,
          case when v_status = 'silenced'
               then now() + make_interval(hours =>
                 least(greatest(coalesce(p_silence_hours,24),1),720)) end,
          case when v_status = 'resolved' then now() end,
          now())
  on conflict (fingerprint) do update set
    status = excluded.status,
    silenced_until = excluded.silenced_until,
    resolved_at = excluded.resolved_at,
    updated_at = excluded.updated_at;
  return v_status;
end $$;
revoke all on function public.fallou_client_error_set_state(text,text,integer)
  from public, anon;
grant execute on function public.fallou_client_error_set_state(text,text,integer)
  to authenticated;

-- ============ purga 14 dias (idempotente) ============
create or replace function public.fallou_purge_client_errors()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_events bigint; v_budget bigint; v_state bigint;
begin
  delete from public.client_error_events
   where last_seen < now() - interval '14 days';
  get diagnostics v_events = row_count;
  delete from public.client_error_budget
   where window_start < now() - interval '2 days';
  get diagnostics v_budget = row_count;
  delete from public.client_error_fingerprint_state s
   where s.updated_at < now() - interval '30 days'
     and not exists (select 1 from public.client_error_events e
                      where e.fingerprint = s.fingerprint);
  get diagnostics v_state = row_count;
  return jsonb_build_object(
    'events_deleted', v_events,
    'budget_deleted', v_budget,
    'state_deleted', v_state);
end $$;
revoke all on function public.fallou_purge_client_errors()
  from public, anon, authenticated;
grant execute on function public.fallou_purge_client_errors()
  to service_role;

-- Agendamento: pg_cron SÓ se a extensão já existir (habilitar
-- extensão é decisão separada da fila). Idempotente: reagendar
-- substitui o job de mesmo nome. Sem pg_cron, usar o fallback
-- externo documentado (Vercel Cron -> /api/cron-purge-client-errors
-- ou GitHub Actions) — sem um dos dois, retenção NÃO se cumpre.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job
                where jobname = 'fallou-purge-client-errors') then
      perform cron.unschedule('fallou-purge-client-errors');
    end if;
    perform cron.schedule('fallou-purge-client-errors', '17 4 * * *',
      'select public.fallou_purge_client_errors()');
    raise notice 'purga agendada via pg_cron (04:17 UTC diário)';
  else
    raise notice 'pg_cron ausente: agendar fallback externo da purga';
  end if;
end $$;

commit;
