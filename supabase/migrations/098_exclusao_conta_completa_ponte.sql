-- Fallou Chat Voice — ponte 098 (exclusão completa de conta, criador B)
-- NÃO APLICADA. Ordem obrigatória: (1) backup cifrado com restauração
-- testada; (2) aplicar esta ponte ANTES ou junto do cliente novo
-- (fecha o bypass da RPC antiga; exclusão pausa fail-closed na
-- janela, ninguém perde conta); (3) publicar cliente+API+worker com
-- cron/segredos conferidos por presença; (4) smoke com conta
-- descartável comum (nunca UID 1–50).
--
-- O que muda vs. 021/027 (delete_my_account antiga):
-- * Cobertura DINÂMICA: toda coluna de UID em public.* é descoberta em
--   information_schema (mesma ideia da 084), então tabelas novas
--   (convide, carteira/ledger, itens, lucky, welcome, check-in, XP,
--   reações, feedback, upload_signatures, salas com senha/admins...)
--   entram sem lista manual que envelhece. Tabela ausente em produção
--   (cadeia 061–079 não aplicada) simplesmente não aparece.
-- * Ledger/auditoria ANONIMIZADOS, não apagados: wallet_ledger,
--   gifts_log, admin_audit_log, denúncia contra a conta e convite
--   feito por ela perdem o UID (vira 0) e textos com nome/e-mail são
--   limpos; valores, datas e a outra ponta ficam para integridade.
-- * UID aposentado em retired_uids (nunca reutilizado) e auditoria da
--   exclusão SEM uid/e-mail/nome (só contagens) em
--   account_deletion_audit.
-- * Mídia coletada ANTES de apagar e ENFILEIRADA na mesma transação
--   (account_deletion_queue, junto com o login do Auth): a API tenta
--   drenar na hora e o worker faz retry com espera crescente até o
--   teto — falha nunca some em silêncio nem depende da API viva.
-- * REAUTH NO SERVIDOR + RPC FECHADA: delete_my_account_v2 só é
--   executável por service_role. Cliente nenhum chama a RPC direto
--   nem prova identidade com token fresco (refresh emite token novo
--   sem senha); quem prova senha/código é api/delete-account.ts,
--   conferindo no servidor e passando p_auth_id/p_email já provados.
-- * A função antiga perde o execute de authenticated: só o caminho
--   novo (reauth provado na API + esta RPC) exclui.
-- * UID 1–50 recusado aqui e na API (dono/equipe intocáveis).
-- Reconciliada com produção conhecida (2026-12-22/23): 090 Dominó,
-- 091 painel, 092 reações e 093 PIN aplicados; 094 carteira em
-- andamento (wallets pode surgir antes ou depois desta ponte).
-- * 094: wallet_ledger tem trigger imutável (só reset de UID move
--   uid; ref/meta/chave nunca mudam) — anonimizar uid/actor/
--   counterparty->0 + scrub ref/meta/chave só é possível desligando
--   ESSE trigger dentro desta transação (service_role, identidade
--   provada, UID>50) e religando antes do commit; erro = rollback
--   religa. actor_uid/counterparty_uid anonimizam (NUNCA deletam a
--   linha da outra ponta). wallets/lucky/checkin somem pela
--   varredura; gold_claims (existe pós-090) e domino_gold_credits
--   são APAGADOS (anonimizar pagaria/seguraria uid 0; UID aposentado
--   impede reuso, pendente de quem saiu morre com a conta).
-- * 090: domino_actions.actor_uid anonimiza (histórico da partida
--   dos outros fica); partida na sala alheia guarda uid no state
--   jsonb — resíduo conhecido, sem nome (snapshot vem de profiles).
-- * 093: room_passwords/grants/pin_attempts são por room_code (sem
--   uid do dono): limpeza explícita pelos códigos da sala de quem
--   sai + balde 'u:<uid>:' das tentativas. 092: moment_reactions
--   cai na varredura. 091: admin_audit_log anonimizado como antes.
-- Rollback: 098_exclusao_conta_completa_ponte_rollback.sql (não
-- desfaz exclusões já executadas — exclusão é definitiva).
begin;
set local check_function_bodies = off;

-- Pré-condições fail-closed: sem a base da 027/087, aborta tudo.
do $$
begin
  if to_regclass('public.profiles') is null
     or to_regprocedure('public.falou_confirmed_auth_email()') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema='public' and table_name='profiles'
                       and column_name='auth_id')
     or not exists (select 1 from information_schema.columns
                     where table_schema='public' and table_name='profiles'
                       and column_name='email') then
    raise exception '098 exige profiles(auth_id,email) e falou_confirmed_auth_email (027/087). Nada foi alterado.';
  end if;
end;
$$;

create table if not exists public.retired_uids (
  uid bigint primary key,
  reason text not null default 'excluido',
  retired_at timestamptz not null default now()
);
alter table public.retired_uids enable row level security;

-- Auditoria anonimizada: propositalmente SEM uid, e-mail ou nome.
create table if not exists public.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  method text not null default 'app-reauth',
  counts jsonb not null default '{}'::jsonb,
  media_count integer not null default 0,
  deleted_at timestamptz not null default now()
);
alter table public.account_deletion_audit enable row level security;
revoke all on public.account_deletion_audit from public, anon, authenticated;
revoke all on public.retired_uids from public, anon, authenticated;

-- Fila de retry (mídia + login Auth). Guarda só o necessário para
-- apagar o arquivo/login; linha some quando cumpre, 'dead' fica
-- visível para a equipe. Sem acesso de cliente nenhum.
create table if not exists public.account_deletion_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('media','auth')),
  public_id text,
  resource_type text check (resource_type in ('image','video','raw')),
  auth_id uuid,
  status text not null default 'pending' check (status in ('pending','dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  queued_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'media' and public_id is not null)
      or (kind = 'auth' and auth_id is not null))
);
create index if not exists account_deletion_queue_due_idx
  on public.account_deletion_queue (status, next_attempt_at);
alter table public.account_deletion_queue enable row level security;
revoke all on public.account_deletion_queue from public, anon, authenticated;

-- FKs para profiles adiáveis: a varredura dinâmica apaga em ordem
-- alfabética de tabela; sem isso uma FK sem cascade abortaria no meio
-- (a transação desfaria tudo, mas a exclusão nunca completaria).
do $$
declare c record;
begin
  for c in
    select con.conname, rel.relname as table_name
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where con.contype = 'f' and con.confrelid = 'public.profiles'::regclass
       and nsp.nspname = 'public' and not con.condeferrable
  loop
    execute format('alter table public.%I alter constraint %I deferrable initially deferred',
                   c.table_name, c.conname);
  end loop;
end;
$$;

-- Colunas que guardam UID (cópia própria da ideia da 084, sem tocar
-- na função dela). Fora: retired_uids/audit (histórico anonimizado)
-- e a própria linha de profiles (só *_by de terceiros entra).
create or replace function public.falou_delete_uid_ref_columns()
returns table (table_name text, column_name text, kind text)
language sql stable security definer set search_path = public
as $$
  select c.table_name, c.column_name,
         case when c.data_type = 'ARRAY' then 'array'
              when c.data_type in ('bigint','integer','smallint','numeric') then 'number'
              else 'text' end
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
     and t.table_type = 'BASE TABLE'
   where c.table_schema = 'public'
     and c.table_name not in ('retired_uids','account_deletion_audit','account_deletion_queue','uid_promotions')
     and (
       (c.data_type in ('bigint','integer','smallint','numeric')
        and ((c.table_name <> 'profiles'
              and (c.column_name = 'uid' or c.column_name like '%\_uid'
                   or c.column_name like '%\_by'))
             or (c.table_name = 'profiles' and c.column_name like '%\_by')))
       or (c.data_type = 'ARRAY' and c.udt_name = '_int8'
           and (c.column_name like '%\_uids' or c.column_name = 'uids'))
       or (c.data_type = 'text'
           and (c.column_name = 'uid' or c.column_name like '%\_uid'))
     )
   order by c.table_name, c.column_name;
$$;
revoke all on function public.falou_delete_uid_ref_columns()
  from public, anon, authenticated;

-- Assinatura antiga (só p_uid, executável por authenticated) morre:
-- ela permitia pular a API e o reauth chamando a RPC direto.
-- Canonicalizador UNICO e fail-closed: so URL canonica da cloud do
-- app vira public_id. Variante encoded/fragmento/porta/dot-segment/
-- backslash/versao-antes-de-transformacao retorna null e NAO entra
-- na fila (midia retida e contada, nunca destruida por adivinhacao).
-- A fila guarda public_id+tipo ja extraidos; o worker destroi
-- exatamente isso, sem re-parsear URL com outro parser.
create or replace function public.falou_cloudinary_public_id(
  p_url text, p_cloud text)
returns text language sql immutable as $$
  select case
    when p_cloud ~ '^[a-z0-9]+$'
     and p_url ~ ('^https://res\.cloudinary\.com/' || p_cloud ||
                  '/(image|video|raw)/upload/' ||
                  '([^/]*,[^/]*/|(w|h|c|f|q|g|e|r|ar|dpr)_[^/]*/)*(v[0-9]+/)?' ||
                  '[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*\.[a-z0-9]{2,5}$')
    then regexp_replace(
           regexp_replace(p_url,
             '^https://res\.cloudinary\.com/[^/]+/(image|video|raw)/upload/([^/]*,[^/]*/|(w|h|c|f|q|g|e|r|ar|dpr)_[^/]*/)*(v[0-9]+/)?',
             ''),
           '\.[a-z0-9]{2,5}$', '')
    else null end;
$$;
create or replace function public.falou_cloudinary_resource_type(
  p_url text, p_cloud text)
returns text language sql immutable as $$
  select case
    when public.falou_cloudinary_public_id(p_url, p_cloud) is null then null
    else (regexp_match(p_url,
      '^https://res\.cloudinary\.com/[^/]+/(image|video|raw)/upload/'))[1]
    end;
$$;
revoke all on function public.falou_cloudinary_public_id(text, text)
  from public, anon, authenticated;
revoke all on function public.falou_cloudinary_resource_type(text, text)
  from public, anon, authenticated;
-- So para BLOQUEAR (conjunto de referencias): referencia gravada com
-- query/fragmento tambem protege o arquivo. Nunca usada p/ destruir.
create or replace function public.falou_cloudinary_block_pid(
  p_url text, p_cloud text)
returns text language sql immutable as $$
  select public.falou_cloudinary_public_id(
    split_part(split_part(p_url, '?', 1), '#', 1), p_cloud);
$$;
revoke all on function public.falou_cloudinary_block_pid(text, text)
  from public, anon, authenticated;

-- Scrub de identidade sem sensibilidade a caixa (nome/e-mail com
-- maiusculas diferentes nao sobrevivem na anonimizacao).
create or replace function public.falou_scrub_identity(
  p_text text, p_name text, p_email text)
returns text language sql immutable as $$
  select regexp_replace(
           regexp_replace(coalesce(p_text, ''),
             regexp_replace(coalesce(nullif(p_name,''), chr(1)),
                            '([.^$*+?()\[\]{}|\\])', '\\\1', 'g'),
             '[excluído]', 'gi'),
           regexp_replace(coalesce(nullif(p_email,''), chr(1)),
                          '([.^$*+?()\[\]{}|\\])', '\\\1', 'g'),
           '[excluído]', 'gi');
$$;
revoke all on function public.falou_scrub_identity(text, text, text)
  from public, anon, authenticated;

drop function if exists public.delete_my_account_v2(bigint);

drop function if exists public.delete_my_account_v2(bigint, uuid, text);
create or replace function public.delete_my_account_v2(
  p_uid bigint, p_auth_id uuid, p_email text, p_cloud text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_auth_id uuid;
  v_email text;
  v_name text;
  v_actor_email text;
  v_media text[] := '{}';
  v_counts jsonb := '{}'::jsonb;
  v_n bigint;
  r record;
  v_anon boolean;
  v_ledger_trigger boolean := false;
begin
  if p_uid is null or p_uid <= 0 then
    raise exception 'UID inválido.';
  end if;
  -- Dono (UID 1) e equipe (2–50) nunca são apagados por aqui.
  if p_uid <= 50 then
    raise exception 'Contas administrativas não podem ser excluídas pelo aplicativo.';
  end if;

  select auth_id, lower(coalesce(email,'')), coalesce(display_name,'')
    into v_auth_id, v_email, v_name
    from public.profiles where uid = p_uid;
  if not found then
    raise exception 'Conta não encontrada.';
  end if;

  -- Identidade JÁ PROVADA no servidor (senha/código conferidos pela
  -- API, que é a única com execute — service_role). Aqui só confere
  -- que o provado é o dono deste perfil; auth.uid() não existe em
  -- chamada service_role e token fresco não é prova de nada.
  v_actor_email := lower(coalesce(p_email, ''));
  if not (
    (v_auth_id is not null and p_auth_id is not distinct from v_auth_id)
    or (v_actor_email <> '' and v_email <> '' and v_actor_email = v_email
        and (v_auth_id is null or p_auth_id is not distinct from v_auth_id))
  ) then
    raise exception 'Sessão verificada necessária: confirme sua identidade para excluir a conta.'
      using errcode = '42501';
  end if;

  set constraints all deferred;

  -- 1) Coleta mídia (só Cloudinary) ANTES de apagar qualquer linha.
  --    Colunas guardadas por existência: produção pode não ter todas.
  for r in
    select * from (values
      ('profiles','avatar_url','uid'), ('profiles','photo_removed_avatar_url','uid'),
      ('rooms','cover_url','owner_uid'),
      ('moments_posts','image_url','uid'), ('moments_posts','media_url','uid'),
      ('moments_posts','avatar_url','uid'), ('moments_posts','music_url','uid'),
      ('direct_messages','audio_url','from_uid'),
      ('messages','audio_url','uid')
    ) as m(tbl, col, owner_col)
  loop
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name=r.tbl
                  and column_name=r.col) then
      declare v_part text[];
      begin
        execute format(
          'select coalesce(array_agg(distinct %I), ''{}'') from public.%I
            where %I = $1 and %I ilike ''%%res.cloudinary.com%%''',
          r.col, r.tbl, r.owner_col, r.col)
          into v_part using p_uid;
        v_media := v_media || v_part;
      end;
    end if;
  end loop;
  -- Capas (array, incl. removidas pela moderacao) e uploads assinados.
  for r in select * from (values ('cover_photos'),
                                  ('photo_removed_cover_photos')) as m(col)
  loop
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name='profiles'
                  and column_name=r.col) then
      declare v_part text[];
      begin
        execute format(
          'select coalesce(array_agg(distinct u), ''{}'')
             from public.profiles p, unnest(coalesce(p.%I,''{}'')) u
            where p.uid = $1 and u ilike ''%%res.cloudinary.com%%''', r.col)
          into v_part using p_uid;
        v_media := v_media || v_part;
      end;
    end if;
  end loop;
  if to_regclass('public.upload_signatures') is not null then
    declare v_part text[]; v_has_format boolean;
    begin
      select exists (select 1 from information_schema.columns
                      where table_schema='public'
                        and table_name='upload_signatures'
                        and column_name='format') into v_has_format;
      -- auth_id pode nao existir em era antiga do schema.
      if not exists (select 1 from information_schema.columns
                      where table_schema='public'
                        and table_name='upload_signatures'
                        and column_name='auth_id') then
        if v_has_format then
          select coalesce(array_agg(distinct 'signed:' ||
                   case when lower(format) in ('mp4','webm','mov','mp3','wav','ogg','m4a')
                        then 'video' else 'image' end || ':' || public_id), '{}')
            into v_part from public.upload_signatures where uid = p_uid;
        else
          select coalesce(array_agg(distinct 'signed:image:' || public_id), '{}')
            into v_part from public.upload_signatures where uid = p_uid;
        end if;
        v_media := v_media || v_part;
        v_part := null;
      end if;
      if v_part is not null then
        null; -- ja coletado no ramo sem auth_id
      elsif v_has_format then
        -- Tipo pelo formato: audio/video assinado nao vira 'image'.
        select coalesce(array_agg(distinct 'signed:' ||
                 case when lower(format) in ('mp4','webm','mov','mp3','wav','ogg','m4a')
                      then 'video' else 'image' end || ':' || public_id), '{}')
          into v_part
          from public.upload_signatures where uid = p_uid or auth_id = p_auth_id;
      else
        select coalesce(array_agg(distinct 'signed:image:' || public_id), '{}')
          into v_part
          from public.upload_signatures where uid = p_uid or auth_id = p_auth_id;
      end if;
      v_media := v_media || v_part;
    end;
  end if;
  select coalesce(array_agg(distinct u), '{}') into v_media
    from unnest(v_media) u where u is not null and u <> '';

  -- 2) Limpa textos identificáveis nas linhas que serão anonimizadas.
  if to_regclass('public.reports') is not null then
    update public.reports
       set target_name = '[conta excluída]',
           details = public.falou_scrub_identity(details, v_name, v_email)
     where target_uid = p_uid;
  end if;
  if to_regclass('public.admin_audit_log') is not null then
    update public.admin_audit_log
       set summary = public.falou_scrub_identity(summary, v_name, v_email),
           reason = case when reason is null then null
                    else public.falou_scrub_identity(reason, v_name, v_email) end
     where actor_uid = p_uid or target_uid = p_uid;
  end if;
  if to_regclass('public.wallet_ledger') is not null then
    -- 094: trigger imutável bloquearia scrub E anonimização da
    -- varredura (uid/actor/counterparty->0). Desliga só ele, só
    -- nesta transação; religa após a varredura (abaixo).
    select exists (select 1 from pg_trigger t
                    join pg_class c on c.oid = t.tgrelid
                    join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and c.relname = 'wallet_ledger'
                     and t.tgname = 'falou_wallet_ledger_immutable'
                     and not t.tgisinternal and t.tgenabled <> 'D')
      into v_ledger_trigger;
    if v_ledger_trigger then
      execute 'alter table public.wallet_ledger disable trigger falou_wallet_ledger_immutable';
    end if;
    update public.wallet_ledger
       set ref = null, idempotency_key = 'deleted:' || id::text
     where uid = p_uid;
    -- meta/reason_label (094) podem guardar uid/nome: limpa se existirem.
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name='wallet_ledger'
                  and column_name='meta') then
      execute 'update public.wallet_ledger set meta = null where uid = $1'
        using p_uid;
    end if;
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name='wallet_ledger'
                  and column_name='reason_label') then
      execute 'update public.wallet_ledger
                  set reason_label = public.falou_scrub_identity(reason_label, $2, $3)
                where uid = $1 or actor_uid = $1 or counterparty_uid = $1'
        using p_uid, v_name, v_email;
    end if;
  end if;

  -- 093 PIN: tabelas por room_code não caem na varredura de UID.
  -- Apaga senha/passes/tentativas da sala de quem sai (inclusive
  -- passes de terceiros para ela) e o balde pessoal de tentativas.
  if to_regclass('public.rooms') is not null then
    for r in select * from (values ('room_passwords'), ('room_password_grants'),
                                    ('room_pin_attempts')) as m(tbl)
    loop
      if to_regclass('public.' || r.tbl) is not null then
        if exists (select 1 from information_schema.columns
                    where table_schema='public' and table_name='rooms'
                      and column_name='legacy_code') then
          execute format(
            'delete from public.%I where room_code in
               (select code from public.rooms where owner_uid = $1)
                or room_code in
               (select legacy_code from public.rooms
                 where owner_uid = $1 and legacy_code is not null)', r.tbl)
            using p_uid;
        else
          execute format(
            'delete from public.%I where room_code in
               (select code from public.rooms where owner_uid = $1)', r.tbl)
            using p_uid;
        end if;
      end if;
    end loop;
    if to_regclass('public.room_pin_attempts') is not null then
      delete from public.room_pin_attempts
       where bucket_key like 'u:' || p_uid::text || ':%';
    end if;
  end if;

  -- 3) Varredura dinâmica: anonimiza ledger/auditoria/convite feito/
  --    denúncia contra/ator (*_by); apaga todo o resto ligado ao UID
  --    (perfil social, sala, Momentos, DMs, família em tabelas,
  --    follows, bloqueios, tarefas, itens, push, presença...).
  for r in select * from public.falou_delete_uid_ref_columns() loop
    v_anon := (r.table_name, r.column_name) in (
                ('wallet_ledger','uid'), ('wallet_ledger','actor_uid'),
                ('wallet_ledger','counterparty_uid'),
                ('domino_actions','actor_uid'),
                ('gifts_log','from_uid'),
                ('gifts_log','to_uid'), ('admin_audit_log','actor_uid'),
                ('admin_audit_log','target_uid'), ('reports','target_uid'),
                ('invites','inviter_uid'))
              or r.column_name like '%\_by';
    if r.kind = 'array' then
      execute format('update public.%I set %I = array_remove(%I, $1)
                       where $1 = any(%I)',
                     r.table_name, r.column_name, r.column_name, r.column_name)
        using p_uid;
      get diagnostics v_n = row_count;
    elsif v_anon and r.kind = 'number' then
      execute format('update public.%I set %I = 0 where %I = $1',
                     r.table_name, r.column_name, r.column_name)
        using p_uid;
      get diagnostics v_n = row_count;
    elsif r.kind = 'number' then
      execute format('delete from public.%I where %I = $1',
                     r.table_name, r.column_name)
        using p_uid;
      get diagnostics v_n = row_count;
    else
      execute format('delete from public.%I where %I = $1::text',
                     r.table_name, r.column_name)
        using p_uid;
      get diagnostics v_n = row_count;
    end if;
    if v_n > 0 then
      v_counts := v_counts || jsonb_build_object(
        r.table_name || '.' || r.column_name, v_n);
    end if;
  end loop;

  -- Religa o trigger imutável do ledger (094) antes de seguir.
  if v_ledger_trigger then
    execute 'alter table public.wallet_ledger enable trigger falou_wallet_ledger_immutable';
  end if;

  -- Promoções históricas (fora da varredura): anonimiza se existir,
  -- incluindo promoted_email (residuo identificavel).
  if to_regclass('public.uid_promotions') is not null then
    if exists (select 1 from information_schema.columns
                where table_schema='public' and table_name='uid_promotions'
                  and column_name='promoted_email') then
      update public.uid_promotions set promoted_email = null
       where old_uid = p_uid or new_uid = p_uid
          or lower(coalesce(promoted_email,'')) = v_email;
    end if;
    for r in select column_name from information_schema.columns
              where table_schema='public' and table_name='uid_promotions'
                and data_type in ('bigint','integer')
                and (column_name = 'uid' or column_name like '%\_uid'
                     or column_name like '%\_by')
    loop
      execute format('update public.uid_promotions set %I = 0 where %I = $1',
                     r.column_name, r.column_name) using p_uid;
    end loop;
  end if;

  -- Assinatura so-auth_id (foto de cadastro) tambem e da conta:
  -- sai antes do conjunto de referencias, senao ela mesma se
  -- marcaria como 'referenciada por outra conta'.
  if to_regclass('public.upload_signatures') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema='public'
                    and table_name='upload_signatures'
                    and column_name='auth_id') then
    delete from public.upload_signatures where auth_id = p_auth_id;
  end if;

  -- 4) UID aposentado + perfil por último + auditoria anonimizada.
  insert into public.retired_uids (uid, reason)
  values (p_uid, 'conta-excluida-pelo-usuario')
  on conflict (uid) do nothing;

  delete from public.profiles where uid = p_uid;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'Perfil não foi apagado (linhas=%). Exclusão abortada.', v_n;
  end if;

  insert into public.account_deletion_audit (counts, media_count)
  values (v_counts, coalesce(array_length(v_media,1),0));

  -- 5) Fila de retry NA MESMA transação: mídia + login do Auth.
  --    Propriedade por IGUALDADE EXATA de public_id canonico contra
  --    referencias restantes (linhas de outras contas sobrevivem a
  --    varredura) + upload_signatures restantes (registro de posse).
  --    URL nao-canonica nao enfileira (fail-closed, contada).
  declare
    v_ref_pids text[] := '{}';
    v_part text[];
    v_url text;
    v_pid text;
    v_type text;
    v_skipped integer := 0;
    v_ids uuid[] := '{}';
    v_id uuid;
  begin
    for r in
      select * from (values
        ('profiles','avatar_url'), ('profiles','photo_removed_avatar_url'),
        ('rooms','cover_url'),
        ('moments_posts','image_url'), ('moments_posts','media_url'),
        ('moments_posts','avatar_url'), ('moments_posts','music_url'),
        ('direct_messages','audio_url'), ('messages','audio_url')
      ) as m(tbl, col)
    loop
      if exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name=r.tbl
                    and column_name=r.col) then
        execute format(
          'select coalesce(array_agg(distinct public.falou_cloudinary_block_pid(%I, $1)), ''{}'')
             from public.%I where %I is not null', r.col, r.tbl, r.col)
          into v_part using p_cloud;
        v_ref_pids := v_ref_pids || v_part;
      end if;
    end loop;
    for r in select * from (values ('cover_photos'),
                                    ('photo_removed_cover_photos')) as m(col)
    loop
      if exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='profiles'
                    and column_name=r.col) then
        execute format(
          'select coalesce(array_agg(distinct public.falou_cloudinary_block_pid(u, $1)), ''{}'')
             from public.profiles p, unnest(coalesce(p.%I,''{}'')) u', r.col)
          into v_part using p_cloud;
        v_ref_pids := v_ref_pids || v_part;
      end if;
    end loop;
    if to_regclass('public.upload_signatures') is not null then
      select coalesce(array_agg(distinct public_id), '{}') into v_part
        from public.upload_signatures;
      v_ref_pids := v_ref_pids || v_part;
    end if;
    select coalesce(array_agg(distinct x), '{}') into v_ref_pids
      from unnest(v_ref_pids) x where x is not null;

    foreach v_url in array coalesce(v_media, '{}') loop
      if v_url like 'signed:%' then
        v_type := split_part(v_url, ':', 2);
        v_pid := split_part(v_url, ':', 3);
        if v_pid !~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$'
           or v_type not in ('image','video','raw') then
          v_pid := null;
        end if;
      else
        v_pid := public.falou_cloudinary_public_id(v_url, p_cloud);
        v_type := public.falou_cloudinary_resource_type(v_url, p_cloud);
      end if;
      if v_pid is null or v_type is null then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      if v_pid = any (v_ref_pids) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      insert into public.account_deletion_queue (kind, public_id, resource_type)
      values ('media', v_pid, v_type)
      returning id into v_id;
      v_ids := v_ids || v_id;
      -- Mesmo arquivo nao entra duas vezes nesta exclusao.
      v_ref_pids := v_ref_pids || v_pid;
    end loop;

    if p_auth_id is not null then
      insert into public.account_deletion_queue (kind, auth_id)
      values ('auth', p_auth_id)
      returning id into v_id;
      v_ids := v_ids || v_id;
    end if;

    return jsonb_build_object(
      'ok', true,
      'queued', coalesce(array_length(v_ids, 1), 0),
      'queued_ids', to_jsonb(v_ids),
      'media_skipped', v_skipped,
      'counts', v_counts);
  end;
end;
$$;

revoke all on function public.delete_my_account_v2(bigint, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.delete_my_account_v2(bigint, uuid, text, text)
  to service_role;

-- Caminho antigo fechado: sem reauth provado na API, ninguém exclui.
do $$
begin
  if to_regprocedure('public.delete_my_account(bigint)') is not null then
    execute 'revoke all on function public.delete_my_account(bigint)
             from public, anon, authenticated';
  end if;
end;
$$;

commit;
