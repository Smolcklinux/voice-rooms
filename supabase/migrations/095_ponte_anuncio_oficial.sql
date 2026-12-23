-- Fallou — ponte 095 (anúncio oficial flutuante, pós-091/092/093).
-- NÃO APLICAR sem fingerprint fresco somente-leitura com veredito
-- ESPERADO_POS091/GAP_RPCS_AUSENTES/JA_095 + backup cifrado com
-- restore testado na mesma sessão (roteiro da janela).
--
-- Reconciliação honesta: a 091 publicada JÁ traz tabela
-- global_announcements + as 4 RPCs (create/active/list/cancel). Se o
-- fingerprint mostrar alguma RPC ausente (gap), esta ponte repõe; se
-- estiverem lá na variante 091, ela endurece sem regredir:
--   * trigger anti-forja: INSERT só com sessão verificada UID 1-3 e
--     created_by = ator (ninguém insere "como UID 1" por outra via
--     definer/direta); UPDATE só transição de cancelamento
--     hierárquica (UID 1 qualquer, 2/3 só próprios), campos
--     imutáveis; DELETE sempre recusado (auditoria preservada).
--   * assinatura calculada no servidor: UID 1 = 'Fallou Oficial'
--     puro; UID 2/3 = 'Equipe Fallou · UID n' (nunca oficial puro).
--   * leitura de ativos só logado vinculado e não banido, sem
--     vazar idempotency_key, só created_by 1-3.
--   * teto global anti-rotação no create: 20/h somando UID 1-3
--     (além de 10/h por ator e 5 ativos/agendados da 091).
-- NÃO depende da 094 (carteira): tolera wallets presente ou
-- ausente e gold_claims presente; nada de economia aqui.
-- Espelho no chat oficial: FORA (não aprovado por Gabriel).
-- Resíduo fora do SQL: broadcast público do balão de PRESENTE
-- continua forjável no cliente (prova 065 ausente) — a bolha de
-- anúncio não é forjável (texto só vem desta RPC; ping só manda
-- reler), mas fechar o balão de presente exige cliente/prova ou
-- canal Realtime privado, não esta ponte.
-- Rollback = contenção (095_..._rollback.sql), não restauração.

begin;
set local check_function_bodies = off;
set local statement_timeout = '120s';

-- ============ Pré-condições (abortam nomeando a variante) ============
do $$
declare
  v_def text;
  v_cols text[];
  v_bad text;
  r record;
begin
  if to_regclass('public.global_announcements') is null then
    raise exception '095 aborta: global_announcements ausente (091 nao aplicada?): aplicar a 091 antes, nao criar no escuro.';
  end if;
  select array_agg(column_name::text order by column_name) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'global_announcements';
  if v_cols <> array['body','cancelled_at','cancelled_by','created_at',
                     'created_by','expires_at','id','idempotency_key',
                     'kind','starts_at','title'] then
    raise exception '095 aborta: colunas de global_announcements divergem: %.', v_cols;
  end if;
  select string_agg(need.col || '=' || c.data_type, ', ') into v_bad
    from (values ('id','uuid'),('kind','text'),('title','text'),
                 ('body','text'),('starts_at','timestamp with time zone'),
                 ('expires_at','timestamp with time zone'),
                 ('created_by','bigint'),('created_at','timestamp with time zone'),
                 ('cancelled_at','timestamp with time zone'),
                 ('cancelled_by','bigint'),('idempotency_key','text'))
         as need(col, typ)
    join information_schema.columns c
      on c.table_schema = 'public' and c.table_name = 'global_announcements'
     and c.column_name = need.col
   where c.data_type <> need.typ;
  if v_bad is not null then
    raise exception '095 aborta: tipos divergentes em global_announcements: %.', v_bad;
  end if;

  if to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_admin_audit(bigint,text,bigint,text,text)') is null then
    raise exception '095 aborta: helpers de identidade/auditoria ausentes.';
  end if;
  select pg_get_functiondef('public.falou_my_uid()'::regprocedure) into v_def;
  if position('auth_id' in v_def) = 0 then
    raise exception '095 aborta: falou_my_uid sem vinculo auth_id (variante desconhecida).';
  end if;
  select pg_get_functiondef('public.falou_verified_actor_uid(bigint)'::regprocedure) into v_def;
  if position('falou_confirmed_auth_email' in v_def) = 0 then
    raise exception '095 aborta: falou_verified_actor_uid sem e-mail confirmado (variante desconhecida).';
  end if;

  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles'
         and column_name in ('uid','banned_at','banned_until')) <> 3 then
    raise exception '095 aborta: profiles sem uid/banned_at/banned_until.';
  end if;
  if exists (select 1 from public.profiles where uid = 0) then
    raise exception '095 aborta: existe perfil UID 0.';
  end if;
  if (select count(*) from public.profiles where uid = 1) <> 1 then
    raise exception '095 aborta: UID 1 ausente ou duplicado.';
  end if;

  select string_agg(policyname, ', ') into v_bad
    from pg_policies
   where schemaname = 'public' and tablename = 'global_announcements';
  if v_bad is not null then
    raise exception '095 aborta: politica desconhecida em global_announcements: % (esperado: nenhuma).', v_bad;
  end if;
  if not (select relrowsecurity from pg_class
           where oid = 'public.global_announcements'::regclass) then
    raise exception '095 aborta: RLS desligada em global_announcements (variante desconhecida).';
  end if;

  -- Trigger desconhecido na tabela = variante desconhecida.
  select string_agg(tgname, ', ') into v_bad
    from pg_trigger
   where tgrelid = 'public.global_announcements'::regclass
     and not tgisinternal
     and tgname <> 'falou_announcement_guard_trg';
  if v_bad is not null then
    raise exception '095 aborta: trigger desconhecido em global_announcements: %.', v_bad;
  end if;

  -- RPC existente só na variante 091/095 (marcadores); ausente = gap
  -- que esta ponte repõe. Outra variante aborta nomeando a função.
  for r in
    select * from (values
      ('public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)',
       array['falou_verified_actor_uid(3)', 'fallou-announcements']),
      ('public.active_announcements()',
       array['global_announcements', 'falou_my_uid']),
      ('public.admin_list_announcements(integer)',
       array['global_announcements', 'falou_verified_actor_uid(3)']),
      ('public.admin_cancel_announcement(uuid)',
       array['global_announcements', 'falou_verified_actor_uid(3)'])
    ) as known(sig, markers)
  loop
    if to_regprocedure(r.sig) is not null then
      select pg_get_functiondef(to_regprocedure(r.sig)) into v_def;
      if exists (select 1 from unnest(r.markers) m
                  where position(m in v_def) = 0) then
        raise exception '095 aborta: % existe em variante desconhecida (sem marcador 091/095).', r.sig;
      end if;
      if not (select prosecdef from pg_proc
               where oid = to_regprocedure(r.sig)) then
        raise exception '095 aborta: % sem security definer (variante desconhecida).', r.sig;
      end if;
    end if;
  end loop;

  -- Dados que violariam as constraints: nomear antes de tentar.
  select string_agg(problema || '=' || n, ', ') into v_bad from (
    select 'created_by_fora_1_3' as problema, count(*) as n
      from public.global_announcements where created_by not between 1 and 3
    union all select 'kind_invalido', count(*)
      from public.global_announcements
     where kind not in ('maintenance','activity','general')
    union all select 'titulo_fora_3_80', count(*)
      from public.global_announcements
     where char_length(btrim(title)) not between 3 and 80
    union all select 'texto_fora_3_280', count(*)
      from public.global_announcements
     where char_length(btrim(body)) not between 3 and 280
    union all select 'duracao_acima_7d_ou_invertida', count(*)
      from public.global_announcements
     where expires_at <= starts_at
        or expires_at - starts_at > interval '7 days'
    union all select 'cancelamento_inconsistente', count(*)
      from public.global_announcements
     where (cancelled_at is null) <> (cancelled_by is null)
        or (cancelled_by is not null and cancelled_by not between 1 and 3)
    union all select 'idempotency_key_duplicada', count(*) from (
      select idempotency_key from public.global_announcements
       where idempotency_key is not null
       group by idempotency_key having count(*) > 1) d
  ) s where n > 0;
  if v_bad is not null then
    raise exception '095 aborta: dados violam o contrato do anuncio: %.', v_bad;
  end if;
end $$;

-- ============ Constraints / índices / RLS fechada ============
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_created_by_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_created_by_check
      check (created_by between 1 and 3);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_cancelled_by_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_cancelled_by_check
      check (cancelled_by is null or cancelled_by between 1 and 3);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_cancel_consistent'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_cancel_consistent
      check ((cancelled_at is null) = (cancelled_by is null));
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_title_len'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_title_len
      check (char_length(btrim(title)) between 3 and 80);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_body_len'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_body_len
      check (char_length(btrim(body)) between 3 and 280);
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_kind_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_kind_check
      check (kind in ('maintenance','activity','general'));
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_duration_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_duration_check
      check (expires_at - starts_at <= interval '7 days');
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'global_announcements_window_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_window_check
      check (expires_at > starts_at);
  end if;
end $$;

create unique index if not exists global_announcements_idempotency_uidx
  on public.global_announcements (idempotency_key)
  where idempotency_key is not null;
create index if not exists global_announcements_active_idx
  on public.global_announcements (starts_at, expires_at)
  where cancelled_at is null;

alter table public.global_announcements enable row level security;
revoke all on public.global_announcements from public, anon, authenticated;
-- Sem políticas: só RPC security definer acessa.

-- ============ Trigger anti-forja (autor/cancelamento) ============
create or replace function public.falou_announcement_guard()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  -- 095: anuncio so nasce/cancela com sessao verificada UID 1-3,
  -- e o autor/cancelador gravado tem que ser o proprio ator.
  if tg_op = 'INSERT' then
    if actor_uid is null or new.created_by <> actor_uid then
      raise exception 'Anuncio so pode ser criado pela sessao verificada do proprio autor (UID 1, 2 ou 3).'
        using errcode = '42501';
    end if;
    if new.cancelled_at is not null or new.cancelled_by is not null then
      raise exception 'Anuncio nao nasce cancelado.' using errcode = '22023';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.kind is distinct from old.kind
       or new.title is distinct from old.title
       or new.body is distinct from old.body
       or new.starts_at is distinct from old.starts_at
       or new.expires_at is distinct from old.expires_at
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at
       or new.idempotency_key is distinct from old.idempotency_key then
      raise exception 'Anuncio publicado e imutavel: cancele e envie outro.'
        using errcode = '42501';
    end if;
    if old.cancelled_at is not null then
      raise exception 'Anuncio ja cancelado nao muda.' using errcode = '42501';
    end if;
    if new.cancelled_at is null or new.cancelled_by is null then
      raise exception 'Unica mudanca permitida e cancelar.' using errcode = '42501';
    end if;
    if actor_uid is null or new.cancelled_by <> actor_uid
       or (actor_uid <> 1 and old.created_by <> actor_uid) then
      raise exception 'So quem enviou o aviso (ou o UID 1) pode cancelar.'
        using errcode = '42501';
    end if;
    return new;
  else
    raise exception 'Anuncio nao se apaga: cancele (auditoria preservada).'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.falou_announcement_guard()
  from public, anon, authenticated;

drop trigger if exists falou_announcement_guard_trg
  on public.global_announcements;
create trigger falou_announcement_guard_trg
  before insert or update or delete on public.global_announcements
  for each row execute function public.falou_announcement_guard();

-- ============ Create (091 + teto global anti-rotação 095) ============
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
  clean_title text := btrim(coalesce(p_title, ''));
  clean_body text := btrim(coalesce(p_body, ''));
  clean_key text := btrim(coalesce(p_idempotency_key, ''));
  created public.global_announcements%rowtype;
  existing public.global_announcements%rowtype;
begin
  -- 095: corpo da 091 + teto global 20/h (rotacao UID 1-3 nao fura).
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar aviso global.'
      using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('fallou-announcements'));
  if p_kind is null or p_kind not in ('maintenance', 'activity', 'general') then
    raise exception 'Tipo de aviso inválido.' using errcode = '22023';
  end if;
  if char_length(clean_title) not between 3 and 80
     or clean_title ~ '[\x00-\x1f\x7f]' then
    raise exception 'Título precisa ter de 3 a 80 caracteres, numa linha só.'
      using errcode = '22023';
  end if;
  if char_length(clean_body) not between 3 and 280
     or clean_body ~ '[\x00-\x08\x0b-\x1f\x7f]' then
    raise exception 'Texto precisa ter de 3 a 280 caracteres.'
      using errcode = '22023';
  end if;
  if char_length(clean_key) not between 8 and 80 then
    raise exception 'Aviso sem chave de segurança. Nada foi enviado; tente de novo.'
      using errcode = '22023';
  end if;

  select * into existing
    from public.global_announcements
   where idempotency_key = clean_key;
  if found then
    if existing.created_by <> actor_uid then
      raise exception 'Este aviso já foi registrado. Confira a lista antes de repetir.'
        using errcode = '23505';
    end if;
    return jsonb_build_object(
      'already', true,
      'announcement', to_jsonb(existing) - 'idempotency_key');
  end if;

  if p_starts_at is null or p_expires_at is null
     or p_expires_at <= p_starts_at
     or p_expires_at - p_starts_at > interval '7 days'
     or p_expires_at - p_starts_at < interval '5 minutes'
     or p_starts_at < now() - interval '5 minutes'
     or p_starts_at > now() + interval '30 days'
     or p_expires_at <= now() then
    raise exception 'Horário do aviso inválido: confira início e duração (5 minutos a 7 dias, agendamento até 30 dias).'
      using errcode = '22023';
  end if;

  if (select count(*) from public.global_announcements
       where cancelled_at is null and expires_at > now()) >= 5 then
    raise exception 'Já existem 5 avisos ativos ou agendados. Cancele um antes de enviar outro.'
      using errcode = '54000';
  end if;
  if (select count(*) from public.global_announcements
       where created_by = actor_uid
         and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Limite de 10 avisos por hora atingido.'
      using errcode = '54000';
  end if;
  if (select count(*) from public.global_announcements
       where created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Limite global de 20 avisos por hora atingido.'
      using errcode = '54000';
  end if;

  insert into public.global_announcements
    (kind, title, body, starts_at, expires_at, created_by, idempotency_key)
  values
    (p_kind, clean_title, clean_body,
     greatest(p_starts_at, now()), p_expires_at, actor_uid, clean_key)
  on conflict (idempotency_key) where idempotency_key is not null
  do nothing
  returning * into created;

  if created.id is null then
    select * into existing
      from public.global_announcements
     where idempotency_key = clean_key and created_by = actor_uid;
    if not found then
      raise exception 'Este aviso já foi registrado. Confira a lista antes de repetir.'
        using errcode = '23505';
    end if;
    return jsonb_build_object(
      'already', true,
      'announcement', to_jsonb(existing) - 'idempotency_key');
  end if;

  perform public.falou_admin_audit(
    actor_uid, 'announcement_create', null,
    'UID ' || actor_uid || ' enviou aviso global "' || clean_title || '" ('
      || p_kind || ', de ' || created.starts_at
      || ' até ' || created.expires_at || ')',
    clean_body);
  return jsonb_build_object(
    'already', false,
    'announcement', to_jsonb(created) - 'idempotency_key');
end;
$$;
revoke all on function public.admin_create_announcement(
  text, text, text, timestamptz, timestamptz, text
) from public, anon;
grant execute on function public.admin_create_announcement(
  text, text, text, timestamptz, timestamptz, text
) to authenticated;

-- ============ Ativos (logado vinculado, não banido) ============
drop function if exists public.active_announcements();
create function public.active_announcements()
returns table (
  id uuid, kind text, title text, body text,
  starts_at timestamptz, expires_at timestamptz,
  created_by bigint, created_at timestamptz,
  cancelled_at timestamptz, cancelled_by bigint,
  signature text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  my_uid bigint := public.falou_my_uid();
begin
  -- 095: assinatura do servidor; banido nao le; sem idempotency_key.
  if my_uid is null or not exists (
    select 1 from public.profiles p
     where p.uid = my_uid
       and p.banned_at is null
       and (p.banned_until is null or p.banned_until <= now())
  ) then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query
    select g.id, g.kind, g.title, g.body,
           g.starts_at, g.expires_at, g.created_by, g.created_at,
           g.cancelled_at, g.cancelled_by,
           case when g.created_by = 1 then 'Fallou Oficial'
                else 'Equipe Fallou · UID ' || g.created_by end
      from public.global_announcements g
     where g.cancelled_at is null
       and g.created_by between 1 and 3
       and g.starts_at <= now()
       and g.expires_at > now()
     order by g.starts_at desc, g.created_at desc
     limit 5;
end;
$$;
revoke all on function public.active_announcements() from public, anon;
grant execute on function public.active_announcements() to authenticated;

-- ============ Lista do painel (UID 1-3, sem chave) ============
drop function if exists public.admin_list_announcements(integer);
create function public.admin_list_announcements(p_limit integer default 30)
returns table (
  id uuid, kind text, title text, body text,
  starts_at timestamptz, expires_at timestamptz,
  created_by bigint, created_at timestamptz,
  cancelled_at timestamptz, cancelled_by bigint,
  signature text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
begin
  -- 095: assinatura do servidor, sem idempotency_key.
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver os avisos.'
      using errcode = '42501';
  end if;
  return query
    select g.id, g.kind, g.title, g.body,
           g.starts_at, g.expires_at, g.created_by, g.created_at,
           g.cancelled_at, g.cancelled_by,
           case when g.created_by = 1 then 'Fallou Oficial'
                else 'Equipe Fallou · UID ' || g.created_by end
      from public.global_announcements g
     order by g.created_at desc
     limit greatest(1, least(coalesce(p_limit, 30), 100));
end;
$$;
revoke all on function public.admin_list_announcements(integer)
  from public, anon;
grant execute on function public.admin_list_announcements(integer)
  to authenticated;

-- ============ Cancelar (UID 1 qualquer; 2/3 só próprios) ============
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
  -- 095: hierarquia + auditoria (trigger confere de novo no UPDATE).
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para cancelar aviso.'
      using errcode = '42501';
  end if;
  select * into ann
    from public.global_announcements
   where id = p_id
   for update;
  if not found then
    raise exception 'Aviso não encontrado.' using errcode = 'P0002';
  end if;
  if actor_uid <> 1 and ann.created_by <> actor_uid then
    raise exception 'Só quem enviou o aviso (ou o UID 1) pode cancelar.'
      using errcode = '42501';
  end if;
  if ann.cancelled_at is not null or ann.expires_at <= now() then
    return true;
  end if;
  update public.global_announcements
     set cancelled_at = now(), cancelled_by = actor_uid
   where id = p_id;
  perform public.falou_admin_audit(
    actor_uid, 'announcement_cancel', null,
    'UID ' || actor_uid || ' cancelou o aviso global "' || ann.title
      || '" (enviado pelo UID ' || ann.created_by || ')',
    null);
  return true;
end;
$$;
revoke all on function public.admin_cancel_announcement(uuid)
  from public, anon;
grant execute on function public.admin_cancel_announcement(uuid)
  to authenticated;

-- ============ Pós-checks dentro da transação ============
do $$
begin
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.global_announcements'::regclass
                    and tgname = 'falou_announcement_guard_trg'
                    and not tgisinternal) then
    raise exception '095 pos-check: trigger anti-forja ausente.';
  end if;
  if has_table_privilege('anon', 'public.global_announcements', 'select')
     or has_table_privilege('authenticated', 'public.global_announcements', 'select')
     or has_table_privilege('authenticated', 'public.global_announcements', 'insert')
     or has_table_privilege('authenticated', 'public.global_announcements', 'update')
     or has_table_privilege('authenticated', 'public.global_announcements', 'delete') then
    raise exception '095 pos-check: grant direto na tabela vazou.';
  end if;
  if has_function_privilege('anon',
       'public.active_announcements()', 'execute')
     or has_function_privilege('anon',
       'public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)', 'execute')
     or has_function_privilege('anon',
       'public.admin_list_announcements(integer)', 'execute')
     or has_function_privilege('anon',
       'public.admin_cancel_announcement(uuid)', 'execute') then
    raise exception '095 pos-check: anon executa RPC de anuncio.';
  end if;
  if not has_function_privilege('authenticated',
       'public.active_announcements()', 'execute') then
    raise exception '095 pos-check: authenticated nao executa active_announcements.';
  end if;
  if exists (select 1 from pg_policies
              where schemaname = 'public'
                and tablename = 'global_announcements') then
    raise exception '095 pos-check: politica apareceu em global_announcements.';
  end if;
end $$;

commit;
