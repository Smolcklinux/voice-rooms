-- Fallou Chat Voice — ponte 093 (sala privada com PIN 4–6 dígitos +
-- "estou em festa" no perfil). NÃO APLICADA, NÃO PUBLICADA.
-- Número provisório na fila única: 091 painel -> 092 Momentos ->
-- emojis -> Dominó 090 -> ... -> esta. Pré-requisito duro: 091
-- aplicada (auditoria do painel). A cadeia 061–079 NÃO é rodada;
-- da 057 entra só a base (hash bcrypt no servidor), endurecida.
-- ATENÇÃO: a frente admin-salas (09X, item 7 da fila) também
-- substitui room_password_set/verify com semântica diferente
-- (moderador entra direto e mexe no PIN). As duas NÃO podem ser
-- aplicadas como estão: esta ponte é a autoridade do PIN
-- (moderador NÃO vê, NÃO define, NÃO remove e DIGITA o PIN como
-- qualquer visitante); a 09X precisa soltar a fatia de senha e
-- reaplicar por cima, ou o contrário com decisão de Gabriel.
--
-- Regra (Gabriel, 2026-12-22):
-- * Perfil mostra "estou em festa" embaixo do nome para quem segue
--   a pessoa; tocar entra na sala; se trancada, tela pede o PIN.
-- * PIN de 4 a 6 dígitos, definido só pelo dono da sala. Nunca
--   aparece para ninguém: nem dono (depois de salvar), nem
--   moderador da sala, nem painel. Só hash bcrypt (pgcrypto,
--   custo 10) no servidor; cliente nunca recebe PIN nem hash.
-- * UID 1 entra sempre, sem PIN, em qualquer sala (inclusive
--   suspensa). Ninguém age sobre o UID 1 nem sobre a sala dele.
-- * UID 2/3 pelo painel só REMOVEM o PIN (com motivo e auditoria)
--   de sala de usuário comum/equipe; não definem, não veem, não
--   agem em sala de UID 1/2/3. Staff 4–50: nada.
-- * Moderador nomeado da sala: não vê/define/remove PIN e digita
--   o PIN para entrar como qualquer visitante.
-- * Banido não entra nem com o PIN certo: banimento global, lista
--   negra da sala, bloqueio do dono e sala suspensa barram ANTES
--   de conferir o PIN (resposta genérica, sem dizer se o PIN
--   estava certo) e derrubam o passe existente.
-- * Tentativas limitadas com trava escalonada por usuário+sala
--   (5 erros -> 15 min, dobrando até 2 h) e por IP+sala (20 erros
--   -> 15 min; IP só como hash sha256, nunca cru); escalonamento
--   decai: 24 h sem trava zera o lock_count (sem DoS crescente).
--   Sala (40 erros/15 min -> 15 min fixos: teto global contra
--   multiconta, ~40 palpites/15 min mesmo trocando conta/IP) e
--   troca do dono
--   (10/15 min -> 15 min fixos) nunca escalonam: dono não fica
--   2 h sem trocar o PIN por trava acumulada.
-- * Rajada paralela não fura a trava: a conferência segura
--   advisory lock transacional por balde (usuário+sala, IP+sala,
--   sala, nessa ordem fixa) durante o bcrypt e reconfere trava,
--   barra e hash depois de sair da fila — N palpites simultâneos
--   viram fila, e só os primeiros até o limite são conferidos.
-- * Seguidor do dono entra em sala privada SEM PIN pelo "estou
--   em festa" (entry_info autoriza; token de voz idem). Privada
--   COM PIN: seguidor digita o PIN como qualquer visitante.
-- * Convite NÃO fura PIN (Gabriel: trancada pede PIN): convite
--   autoriza entrada só em sala SEM PIN; com PIN, entry_info
--   devolve só a porta (gate) e o token de voz exige o passe —
--   as duas pontas coerentes, sem erro terminal meio a meio.
-- * Passe de acesso curto: 45 min, amarrado à versão do PIN.
--   Passe legado sem versão (057) é derrubado nesta ponte: não
--   sobrevive além da spec nova.
--   Trocar/remover o PIN apaga os passes e sobe a versão: passe
--   velho não reentra. Quem está dentro com presença viva tem o
--   passe renovado pela API de voz; saiu e esfriou, digita de novo.
-- * Trocar o PIN NÃO zera as tentativas: trava de atacante não
--   cai porque o dono trocou a senha.
-- * Policies de sala privada/chat FECHADAS nesta ponte (alerta
--   app-analysis B1): rooms/room_members/messages não são mais
--   select using(true). Privada/trancada só para dono, UID 1,
--   passe válido e, SEM PIN, seguidor do dono/convidado; painel
--   UID 2/3 só enxerga a linha da sala (nunca chat/membros de
--   privada, nunca PIN). Presença (linha em room_members, que o
--   próprio usuário insere) NÃO autoriza nada sozinha.
-- * Coexiste com Dominó 090/gold_claims: objetos 090/gold_claims
--   são ignorados (não são do escopo PIN); variante perigosa é
--   só a que mexe em PIN/sala/chat (09X e afins, aborta).
--
-- Transação única, idempotente, fail-closed: divergência de forma
-- aborta antes de escrever. Rollback = contenção (revoga as RPCs;
-- sala trancada só abre para dono/UID 1 até reaplicar).
-- Ordem: fingerprint read-only fresco -> backup cifrado com
-- restore testado -> aprovação nomeada de Gabriel -> aplicar ->
-- smoke UID 1, UID 2/3, staff, moderador, dono, seguidor,
-- banido com PIN certo, trava por tentativas -> cliente junto.

begin;
set local check_function_bodies = off;
set local statement_timeout = '120s';

-- ============ Precondições (abortam antes de qualquer escrita) ============
do $$
declare
  v_def text;
  v_extra text[];
  r record;
begin
  -- Base pós-087/086/089 + 091 aplicada.
  for r in
    select unnest(array['profiles','rooms','room_members','follows',
      'admin_audit_log']) as t
  loop
    if to_regclass('public.' || r.t) is null then
      raise exception '093 aborta: tabela base public.% ausente (091 aplicada?).', r.t;
    end if;
  end loop;
  if to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null
     or to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_admin_audit(bigint,text,bigint,text,text)') is null
     or to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') is null then
    raise exception '093 aborta: helpers/091 ausentes (identidade, auditoria, painel).';
  end if;
  select pg_get_functiondef('public.falou_verified_actor_uid(bigint)'::regprocedure) into v_def;
  if position('falou_confirmed_auth_email' in v_def) = 0 then
    raise exception '093 aborta: falou_verified_actor_uid sem e-mail confirmado.';
  end if;

  -- Colunas base exigidas.
  select string_agg(need.tbl || '.' || need.col, ', ' order by need.tbl, need.col)
    into v_def
    from (values
      ('profiles','uid'),('profiles','display_name'),
      ('profiles','banned_at'),('profiles','banned_until'),
      ('rooms','id'),('rooms','code'),('rooms','owner_uid'),
      ('rooms','title'),('rooms','is_public'),('rooms','legacy_code'),
      ('room_members','room_id'),('room_members','uid'),
      ('room_members','joined_at'),
      ('follows','follower_uid'),('follows','following_uid')
    ) as need(tbl, col)
     where not exists (
       select 1 from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = need.tbl
          and c.column_name = need.col);
  if v_def is not null then
    raise exception '093 aborta: coluna base ausente: %.', v_def;
  end if;

  -- Tabelas do PIN, se existirem, só nas formas conhecidas
  -- (057 ou esta ponte); variante desconhecida não é sobrescrita.
  for r in
    select * from (values
      ('room_passwords', array['room_code','pin_hash','updated_at','pin_version','updated_by']),
      ('room_password_grants', array['uid','room_code','expires_at','pin_version','granted_at']),
      ('room_password_attempts', array['uid','room_code','fails','locked_until','updated_at']),
      ('room_pin_attempts', array['bucket_key','room_code','bucket_kind','fails','lock_count','locked_until','window_started_at','updated_at'])
    ) as x(tbl, cols)
  loop
    if to_regclass('public.' || r.tbl) is not null then
      select array_agg(c.column_name order by c.column_name) into v_extra
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = r.tbl
         and not (c.column_name = any (r.cols));
      if v_extra is not null then
        raise exception '093 aborta: public.% com coluna desconhecida: %.', r.tbl, v_extra;
      end if;
      if exists (select 1 from pg_class cl
                  join pg_namespace n on n.oid = cl.relnamespace
                 where n.nspname = 'public' and cl.relname = r.tbl
                   and not cl.relrowsecurity) then
        raise exception '093 aborta: public.% sem RLS.', r.tbl;
      end if;
      if exists (select 1 from pg_policies p
                  where p.schemaname = 'public' and p.tablename = r.tbl) then
        raise exception '093 aborta: public.% com política direta (esperado: nenhuma).', r.tbl;
      end if;
    end if;
  end loop;

  -- Funções do escopo: ausentes, da 057 ou desta ponte (marcador
  -- 093). A 057 só tinha set/verify mexendo em room_passwords,
  -- sem moderador, sem versão, sem baldes novos. Qualquer função
  -- que apenas CITE room_passwords não é aceita: a forma
  -- admin-salas (09X, seção E — moderador entra direto/mexe no
  -- PIN, festa/entry próprios) é rejeitada NOMEANDO o conflito,
  -- e admin_room_pin_clear/profile_party_status/room_entry_info/
  -- ajudantes falou_pin_* sem marcador 093 são variante alheia.
  for r in
    select unnest(array[
      'public.room_password_set(text,text)',
      'public.room_password_verify(text,text)',
      'public.admin_room_pin_clear(text,text)',
      'public.profile_party_status(bigint)',
      'public.room_entry_info(text)',
      'public.falou_pin_actor()',
      'public.falou_pin_globally_banned(bigint)',
      'public.falou_pin_denied(bigint,uuid,text,bigint)',
      'public.falou_pin_ip_hash()',
      'public.falou_pin_locked_seconds(text)',
      'public.falou_pin_bucket_fail(text,text,text,integer,integer)',
      'public.falou_pin_bucket_fail(text,text,text,integer,integer,integer)',
      'public.falou_pin_weak(text)']) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      select pg_get_functiondef(to_regprocedure(r.sig)) into v_def;
      if position('093' in v_def) > 0 then
        continue;
      end if;
      if v_def ~* '09x|admin[-_ ]salas|room_admins|is_room_admin|moderador'
         or position('pin_version' in v_def) > 0
         or position('room_pin_attempts' in v_def) > 0
         or position('profile_party_status' in v_def) > 0
         or position('room_entry_info' in v_def) > 0 then
        raise exception '093 aborta: % na forma admin-salas (09X, seção E de senha). Soltar a fatia de senha/festa da 09X antes da 093; as duas não se aplicam como estão.', r.sig;
      end if;
      if r.sig not in ('public.room_password_set(text,text)',
                       'public.room_password_verify(text,text)')
         or position('room_passwords' in v_def) = 0 then
        raise exception '093 aborta: % em variante desconhecida (só 057 set/verify ou 093 são aceitas).', r.sig;
      end if;
    end if;
  end loop;

  -- Chat/sala: policies desta ponte exigem messages e RLS ligado
  -- em rooms/room_members/messages. RLS desligado = forma fora
  -- do conhecido (ligar às cegas negaria escrita sem policy):
  -- aborta nomeando, fingerprint mostra o estado real.
  if to_regclass('public.messages') is null then
    raise exception '093 aborta: public.messages ausente (chat da sala).';
  end if;
  select string_agg(need.tbl || '.' || need.col, ', ' order by need.tbl, need.col)
    into v_def
    from (values ('messages','room_id'),('messages','uid'),
                 ('messages','created_at')) as need(tbl, col)
     where not exists (
       select 1 from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = need.tbl
          and c.column_name = need.col);
  if v_def is not null then
    raise exception '093 aborta: coluna de chat ausente: %.', v_def;
  end if;
  select string_agg(cl.relname, ', ' order by cl.relname) into v_def
    from pg_class cl
    join pg_namespace n on n.oid = cl.relnamespace
   where n.nspname = 'public'
     and cl.relname in ('rooms','room_members','messages')
     and not cl.relrowsecurity;
  if v_def is not null then
    raise exception '093 aborta: RLS desligado em % (fechar policies exige RLS; reconciliar antes).', v_def;
  end if;
  -- Ajudantes de policy: ausentes ou desta ponte; variante alheia
  -- com o mesmo nome não é sobrescrita em silêncio.
  for r in
    select unnest(array['public.falou_pin_can_access_room(uuid)',
                        'public.falou_pin_can_see_room(uuid)']) as sig
  loop
    if to_regprocedure(r.sig) is not null then
      select pg_get_functiondef(to_regprocedure(r.sig)) into v_def;
      if position('093' in v_def) = 0 then
        raise exception '093 aborta: % em variante desconhecida (só 093).', r.sig;
      end if;
    end if;
  end loop;

  -- Policy ALL em sala/chat: derrubar a leitura derrubaria a
  -- escrita junto. Forma fora do conhecido: aborta nomeando
  -- (fingerprint seção 9 mostra; separar por comando antes).
  select string_agg(tablename || ':' || policyname, ', '
                    order by tablename, policyname) into v_def
    from pg_policies
   where schemaname = 'public' and cmd = 'ALL'
     and tablename in ('rooms','room_members','messages');
  if v_def is not null then
    raise exception '093 aborta: policy ALL em sala/chat (%). Separar por comando antes da 093.', v_def;
  end if;

  if (select count(*) from public.profiles where uid = 1) <> 1
     or exists (select 1 from public.profiles where uid = 0) then
    raise exception '093 aborta: UID 1 não é único ou existe UID 0.';
  end if;
end $$;

create extension if not exists pgcrypto;

-- ============ Tabelas (hash e passe nunca saem do servidor) ============
alter table public.rooms
  add column if not exists has_password boolean not null default false;

create table if not exists public.room_passwords (
  room_code text primary key,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.room_passwords
  add column if not exists pin_version bigint not null default 1,
  add column if not exists updated_by bigint;
alter table public.room_passwords enable row level security;
revoke all on public.room_passwords from public, anon, authenticated;

create table if not exists public.room_password_grants (
  uid bigint not null,
  room_code text not null,
  expires_at timestamptz not null,
  primary key (uid, room_code)
);
alter table public.room_password_grants
  add column if not exists pin_version bigint,
  add column if not exists granted_at timestamptz not null default now();
alter table public.room_password_grants enable row level security;
revoke all on public.room_password_grants from public, anon, authenticated;
create index if not exists room_password_grants_expires_idx
  on public.room_password_grants (expires_at);
-- Passe legado sem versão (057, até 2 h) não sobrevive à spec
-- nova: derrubado na ponte, quem tinha passe digita o PIN uma
-- vez e ganha passe de 45 min amarrado à versão. Idempotente:
-- passe novo sempre nasce com pin_version.
delete from public.room_password_grants where pin_version is null;

-- Tentativas por balde: usuário+sala, IP+sala (hash), sala, troca.
create table if not exists public.room_pin_attempts (
  bucket_key text primary key,
  room_code text not null,
  bucket_kind text not null,
  fails integer not null default 0,
  lock_count integer not null default 0,
  locked_until timestamptz,
  window_started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.room_pin_attempts enable row level security;
revoke all on public.room_pin_attempts from public, anon, authenticated;
create index if not exists room_pin_attempts_room_idx
  on public.room_pin_attempts (room_code, updated_at desc);

-- Trava viva da 057 não cai na troca de ponte: importa o bloqueio
-- vigente para o balde usuário+sala. A tabela antiga fica intacta
-- (rollback de contenção não apaga nada), só sem acesso direto.
do $$
begin
  if to_regclass('public.room_password_attempts') is not null then
    execute 'alter table public.room_password_attempts enable row level security';
    execute 'revoke all on public.room_password_attempts from public, anon, authenticated';
    insert into public.room_pin_attempts
      (bucket_key, room_code, bucket_kind, fails, lock_count,
       locked_until, window_started_at, updated_at)
    select 'u:' || a.uid || ':' || a.room_code, a.room_code, 'user',
           greatest(a.fails, 5), 1, a.locked_until, now(), now()
      from public.room_password_attempts a
     where a.locked_until is not null and a.locked_until > now()
    on conflict (bucket_key) do nothing;
  end if;
end $$;

-- Bandeira coerente com o hash guardado SEM rebaixar cadeado:
-- hash presente liga a bandeira; bandeira ligada sem hash NÃO é
-- desligada aqui (seria abrir sala trancada cuja linha de hash
-- sumiu) — fica fail-closed na conferência/entrada/chat até o
-- dono definir/remover o PIN. Fingerprint conta esse caso.
update public.rooms r
set has_password = true
 where r.has_password is distinct from true
   and exists (select 1 from public.room_passwords p
                where p.room_code = r.code);

-- ============ Ajudantes internos (sem execute para cliente) ============

-- Ator da sessão: UID 1 só pelo dono confirmado; perfil UID 1 sem
-- essa prova NÃO é ator. Comum = sessão vinculada (falou_my_uid);
-- confirmação de e-mail não é exigida do comum (equipe de teste
-- usa e-mail temporário), mas o vínculo auth_id é.
create or replace function public.falou_pin_actor()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
declare v bigint;
begin
  -- 093
  if public.falou_is_verified_owner() then return 1; end if;
  v := public.falou_my_uid();
  if v is null or v = 1 then return null; end if;
  return v;
end;
$$;
revoke all on function public.falou_pin_actor() from public, anon, authenticated;

create or replace function public.falou_pin_globally_banned(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public, auth, extensions
as $$
  -- 093: UID 1 nunca está banido.
  select p_uid <> 1 and exists (
    select 1 from public.profiles p
     where p.uid = p_uid
       and p.banned_at is not null
       and (p.banned_until is null or p.banned_until > now()));
$$;
revoke all on function public.falou_pin_globally_banned(bigint) from public, anon, authenticated;

-- Motivo de barra ANTES do PIN, ou null. Tabelas/colunas de
-- frentes ainda não aplicadas (lista negra 063, bloqueio, sala
-- suspensa 091) só entram se existirem — fingerprint confirma.
create or replace function public.falou_pin_denied(
  p_me bigint, p_room_id uuid, p_code text, p_owner bigint)
returns text
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
declare v boolean;
begin
  -- 093
  if p_me = 1 then return null; end if;
  if public.falou_pin_globally_banned(p_me) then return 'banned'; end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'rooms'
                and column_name = 'banned_until') then
    execute 'select exists (select 1 from public.rooms r where r.id = $1
              and r.banned_until is not null
              and (r.banned_until = ''infinity''::timestamptz
                   or r.banned_until > now()))'
      into v using p_room_id;
    if v then return 'room_banned'; end if;
  end if;
  if p_me = p_owner then return null; end if;
  if to_regclass('public.room_blacklist') is not null then
    if exists (select 1 from information_schema.columns
                where table_schema = 'public'
                  and table_name = 'room_blacklist'
                  and column_name = 'banned_until') then
      execute 'select exists (select 1 from public.room_blacklist b
                where b.room_id = $1 and b.uid = $2
                  and (b.banned_until is null or b.banned_until > now()))'
        into v using p_room_id, p_me;
    else
      execute 'select exists (select 1 from public.room_blacklist b
                where b.room_id = $1 and b.uid = $2)'
        into v using p_room_id, p_me;
    end if;
    if v then return 'blacklisted'; end if;
  end if;
  if to_regclass('public.blocked_users') is not null then
    execute 'select exists (select 1 from public.blocked_users b
              where b.blocker_uid = $1 and b.blocked_uid = $2)'
      into v using p_owner, p_me;
    if v then return 'blocked_by_owner'; end if;
  end if;
  return null;
end;
$$;
revoke all on function public.falou_pin_denied(bigint, uuid, text, bigint)
  from public, anon, authenticated;

-- IP só como hash, para o balde de tentativas. Cabeçalho vem do
-- proxy do Supabase (request.headers do PostgREST); cf-connecting-ip
-- primeiro, senão o ÚLTIMO x-forwarded-for (o que o proxy mais
-- próximo anexou; o primeiro é o mais fácil de forjar). Sem
-- cabeçalho (SQL Editor/simulação), balde de IP não se aplica —
-- o balde por usuário continua valendo. Smoke confirma a origem.
create or replace function public.falou_pin_ip_hash()
returns text
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
declare
  v_headers jsonb;
  v_ip text;
begin
  -- 093
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null;
  end;
  if v_headers is null then return null; end if;
  v_ip := nullif(btrim(coalesce(v_headers ->> 'cf-connecting-ip', '')), '');
  if v_ip is null then
    v_ip := nullif(btrim(split_part(
      coalesce(v_headers ->> 'x-forwarded-for', ''), ',',
      greatest(1, array_length(string_to_array(
        coalesce(v_headers ->> 'x-forwarded-for', ''), ','), 1)))), '');
  end if;
  if v_ip is null then
    v_ip := nullif(btrim(coalesce(v_headers ->> 'x-real-ip', '')), '');
  end if;
  if v_ip is null or length(v_ip) > 64 then return null; end if;
  return encode(digest('fallou-pin-ip:' || v_ip, 'sha256'), 'hex');
exception when others then
  return null;
end;
$$;
revoke all on function public.falou_pin_ip_hash() from public, anon, authenticated;

-- Segundos de trava restantes no balde (0 = livre).
create or replace function public.falou_pin_locked_seconds(p_bucket text)
returns integer
language sql
stable
security definer
set search_path = public, auth, extensions
as $$
  -- 093
  select coalesce((
    select greatest(0, ceil(extract(epoch from (a.locked_until - now()))))::integer
      from public.room_pin_attempts a
     where a.bucket_key = p_bucket
       and a.locked_until is not null and a.locked_until > now()), 0);
$$;
revoke all on function public.falou_pin_locked_seconds(text) from public, anon, authenticated;

-- Registra um erro no balde e devolve segundos de trava (0 = ainda
-- livre). Janela de 15 min; ao travar, a próxima trava dobra até
-- p_max_mult (usuário/IP: 8x; sala e troca do dono: 1x, fixo —
-- sem DoS crescente nem dono 2 h sem trocar). lock_count DECAI:
-- 24 h sem trava zera o escalonamento. Erro durante a trava não
-- estende a trava. A linha do balde nasce com insert placeholder
-- + select for update: rajada paralela na PRIMEIRA tentativa não
-- perde contagem em on conflict do nothing.
drop function if exists public.falou_pin_bucket_fail(text, text, text, integer, integer);
create or replace function public.falou_pin_bucket_fail(
  p_bucket text, p_code text, p_kind text,
  p_threshold integer, p_lock_minutes integer,
  p_max_mult integer default 8)
returns integer
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  a public.room_pin_attempts%rowtype;
  v_lock interval;
begin
  -- 093
  insert into public.room_pin_attempts
    (bucket_key, room_code, bucket_kind, fails, window_started_at, updated_at)
  values (p_bucket, p_code, p_kind, 0, now(), now())
  on conflict (bucket_key) do nothing;
  select * into a from public.room_pin_attempts
   where bucket_key = p_bucket for update;
  if a.locked_until is not null and a.locked_until > now() then
    return public.falou_pin_locked_seconds(p_bucket);
  end if;
  -- Decaimento: última trava terminou há 24 h+ (ou nunca travou e
  -- o balde está parado há 24 h+) -> escalonamento volta ao zero.
  if (a.locked_until is not null
        and a.locked_until <= now() - interval '24 hours')
     or (a.locked_until is null
        and a.updated_at <= now() - interval '24 hours') then
    a.lock_count := 0;
  end if;
  if a.window_started_at <= now() - interval '15 minutes' then
    a.fails := 0;
    a.window_started_at := now();
  end if;
  a.fails := a.fails + 1;
  if a.fails >= p_threshold then
    v_lock := make_interval(mins =>
      p_lock_minutes * least(greatest(p_max_mult, 1),
                             power(2, a.lock_count)::integer));
    update public.room_pin_attempts
       set fails = 0, lock_count = a.lock_count + 1,
           locked_until = now() + v_lock,
           window_started_at = now(), updated_at = now()
     where bucket_key = p_bucket;
    return public.falou_pin_locked_seconds(p_bucket);
  end if;
  update public.room_pin_attempts
     set fails = a.fails, lock_count = a.lock_count,
         locked_until = null,
         window_started_at = a.window_started_at, updated_at = now()
   where bucket_key = p_bucket;
  return 0;
end;
$$;
revoke all on function public.falou_pin_bucket_fail(text, text, text, integer, integer, integer)
  from public, anon, authenticated;

-- PIN fraco não entra: repetido, sequência ou padrão óbvio.
create or replace function public.falou_pin_weak(p_pin text)
returns boolean
language sql
immutable
set search_path = public, auth, extensions
as $$
  -- 093
  select p_pin ~ '^(\d)\1+$'
      or p_pin ~ '^(\d\d)\1+$'
      or p_pin in ('0123','1234','2345','3456','4567','5678','6789',
                   '9876','8765','7654','6543','5432','4321','3210',
                   '01234','12345','23456','34567','45678','56789',
                   '98765','87654','76543','65432','54321',
                   '012345','123456','234567','345678','456789',
                   '987654','876543','765432','654321','112233',
                   '121212','123123','2580','0852');
$$;
revoke all on function public.falou_pin_weak(text) from public, anon, authenticated;

-- ============ Definir / trocar / remover (só o dono) ============
-- UID 1 define só o PIN da própria sala; em sala alheia ele (e
-- UID 2/3) só remove pelo painel, com motivo. Moderador: nada.
create or replace function public.room_password_set(p_code text, p_pin text)
returns table (has_password boolean)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_pin_actor();
  v_room record;
  code_norm text := upper(trim(coalesce(p_code, '')));
  v_locked integer;
begin
  -- 093
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para mexer no PIN da sala.'
      using errcode = '42501';
  end if;
  select r.id, r.code, r.owner_uid into v_room
    from public.rooms r
   where r.code = code_norm or r.legacy_code = code_norm
   order by (r.code = code_norm) desc
   limit 1;
  if v_room is null then
    raise exception 'Sala não encontrada.';
  end if;
  if v_room.owner_uid <> me then
    raise exception 'Só o dono da sala define o PIN dela.' using errcode = '42501';
  end if;
  if public.falou_pin_globally_banned(me) then
    raise exception 'Conta suspensa não altera PIN de sala.' using errcode = '42501';
  end if;
  -- Troca em rajada (script) trava: 10 em 15 min -> 15 min FIXOS
  -- (sem escalonar: dono nunca fica 2 h sem trocar o PIN).
  -- Advisory lock por balde serializa trocas paralelas do dono:
  -- rajada simultânea conta uma a uma, não fura a contagem.
  perform pg_advisory_xact_lock(
    hashtextextended('fallou093:set:' || me || ':' || v_room.code, 93));
  -- Mesma trava de sala da conferência: trocar/remover o PIN não
  -- acontece no meio do bcrypt de um visitante — ou a troca
  -- espera a conferência emitir/negando o passe, ou a
  -- conferência sai da fila e relê o hash/versão novos.
  perform pg_advisory_xact_lock(
    hashtextextended('fallou093:room:' || v_room.code, 93));
  v_locked := public.falou_pin_locked_seconds('set:' || me || ':' || v_room.code);
  if v_locked > 0 then
    raise exception 'Muitas trocas de PIN. Aguarde % s.', v_locked
      using errcode = '42501';
  end if;
  perform public.falou_pin_bucket_fail(
    'set:' || me || ':' || v_room.code, v_room.code, 'set', 10, 15, 1);

  if p_pin is null or trim(p_pin) = '' then
    delete from public.room_passwords where room_code = v_room.code;
    delete from public.room_password_grants where room_code = v_room.code;
    update public.rooms set has_password = false where id = v_room.id;
    perform public.falou_admin_audit(me, 'room_pin_clear_owner',
      v_room.owner_uid,
      'PIN removido pelo dono da sala ' || v_room.code, null);
    return query select false;
    return;
  end if;
  if p_pin !~ '^\d{4,6}$' then
    raise exception 'O PIN da sala precisa ter de 4 a 6 dígitos numéricos.';
  end if;
  if public.falou_pin_weak(p_pin) then
    raise exception 'PIN fraco demais: evite repetição e sequência (ex.: 1111, 1234).';
  end if;
  insert into public.room_passwords
    (room_code, pin_hash, pin_version, updated_by, updated_at)
  values (v_room.code, crypt(p_pin, gen_salt('bf', 10)), 1, me, now())
  on conflict (room_code) do update
    set pin_hash = excluded.pin_hash,
        pin_version = public.room_passwords.pin_version + 1,
        updated_by = me, updated_at = now();
  -- Passe velho morre na troca; tentativas NÃO zeram.
  delete from public.room_password_grants where room_code = v_room.code;
  update public.rooms set has_password = true where id = v_room.id;
  perform public.falou_admin_audit(me, 'room_pin_set', v_room.owner_uid,
    'PIN definido/trocado pelo dono da sala ' || v_room.code, null);
  return query select true;
end;
$$;
revoke all on function public.room_password_set(text, text) from public, anon;
grant execute on function public.room_password_set(text, text) to authenticated;

-- ============ Remover pelo painel (UID 1–3, só remover) ============
create or replace function public.admin_room_pin_clear(p_code text, p_reason text)
returns table (has_password boolean)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_verified_actor_uid(3);
  v_room record;
  code_norm text := upper(trim(coalesce(p_code, '')));
begin
  -- 093
  if me is null then
    raise exception 'Painel completo (UID 1–3 verificado) necessário.'
      using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Motivo obrigatório para remover PIN pelo painel.';
  end if;
  select r.id, r.code, r.owner_uid into v_room
    from public.rooms r
   where r.code = code_norm or r.legacy_code = code_norm
   order by (r.code = code_norm) desc
   limit 1;
  if v_room is null then
    raise exception 'Sala não encontrada.';
  end if;
  -- UID 2/3 não agem sobre UID 1/2/3 nem sobre a sala deles.
  if me <> 1 and v_room.owner_uid between 1 and 3 then
    raise exception 'UID 2/3 não removem PIN de sala de UID 1–3.'
      using errcode = '42501';
  end if;
  -- Mesma trava de sala da conferência (ver room_password_set):
  -- remover pelo painel não cai no meio do bcrypt do visitante.
  perform pg_advisory_xact_lock(
    hashtextextended('fallou093:room:' || v_room.code, 93));
  delete from public.room_passwords where room_code = v_room.code;
  delete from public.room_password_grants where room_code = v_room.code;
  update public.rooms set has_password = false where id = v_room.id;
  perform public.falou_admin_audit(me, 'room_pin_clear_panel',
    v_room.owner_uid,
    'PIN removido pelo painel da sala ' || v_room.code,
    left(trim(p_reason), 300));
  return query select false;
end;
$$;
revoke all on function public.admin_room_pin_clear(text, text) from public, anon;
grant execute on function public.admin_room_pin_clear(text, text) to authenticated;

-- ============ Conferir (só sim/não + estado; PIN nunca volta) ============
-- Assinatura de retorno muda em relação à 057: derruba e recria.
drop function if exists public.room_password_verify(text, text);
create function public.room_password_verify(p_code text, p_pin text)
returns table (ok boolean, locked_seconds integer, status text,
               expires_at timestamptz)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_pin_actor();
  v_room record;
  v_hash text;
  v_version bigint;
  code_norm text := upper(trim(coalesce(p_code, '')));
  v_denied text;
  v_ip text;
  v_locked integer;
  v_expires timestamptz;
  v_version_now bigint;
  v_has_password_now boolean;
begin
  -- 093
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para entrar na sala.'
      using errcode = '42501';
  end if;
  select r.id, r.code, r.owner_uid, r.has_password into v_room
    from public.rooms r
   where r.code = code_norm or r.legacy_code = code_norm
   order by (r.code = code_norm) desc
   limit 1;
  if v_room is null then
    -- Genérico: não confirma existência de sala pelo PIN.
    return query select false, 0, 'denied'::text, null::timestamptz;
    return;
  end if;
  -- UID 1 entra sempre. Dono entra direto (salvo banido/suspensa).
  if me = 1 then
    return query select true, 0, 'ok'::text, null::timestamptz;
    return;
  end if;
  v_denied := public.falou_pin_denied(me, v_room.id, v_room.code, v_room.owner_uid);
  if v_denied is not null then
    -- Banido não entra nem com PIN certo, não aprende se o PIN
    -- estava certo e perde o passe que tinha.
    delete from public.room_password_grants
     where uid = me and room_code = v_room.code;
    perform crypt(coalesce(p_pin, ''), gen_salt('bf', 10));
    return query select false, 0, 'denied'::text, null::timestamptz;
    return;
  end if;
  if me = v_room.owner_uid then
    return query select true, 0, 'ok'::text, null::timestamptz;
    return;
  end if;
  select p.pin_hash, p.pin_version into v_hash, v_version
    from public.room_passwords p where p.room_code = v_room.code;
  if v_hash is null then
    if v_room.has_password then
      -- Cadeado sem hash: fail-closed, nunca "entra fingindo".
      return query select false, 0, 'denied'::text, null::timestamptz;
      return;
    end if;
    return query select true, 0, 'open'::text, null::timestamptz;
    return;
  end if;

  v_ip := public.falou_pin_ip_hash();
  -- Caminho rápido: já travado responde sem entrar na fila.
  v_locked := greatest(
    public.falou_pin_locked_seconds('u:' || me || ':' || v_room.code),
    case when v_ip is null then 0
         else public.falou_pin_locked_seconds('ip:' || v_ip || ':' || v_room.code) end,
    public.falou_pin_locked_seconds('room:' || v_room.code));
  if v_locked > 0 then
    return query select false, v_locked, 'locked'::text, null::timestamptz;
    return;
  end if;
  -- Rajada paralela não fura a trava: advisory lock transacional
  -- por balde (ordem fixa usuário -> IP -> sala, sem deadlock
  -- entre conferências) segura a fila durante o bcrypt. Sem
  -- isto, N palpites simultâneos passavam todos pela checagem de
  -- trava antes de qualquer erro ser registrado.
  perform pg_advisory_xact_lock(
    hashtextextended('fallou093:u:' || me || ':' || v_room.code, 93));
  if v_ip is not null then
    perform pg_advisory_xact_lock(
      hashtextextended('fallou093:ip:' || v_ip || ':' || v_room.code, 93));
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('fallou093:room:' || v_room.code, 93));
  -- Saiu da fila: trava, barra e hash podem ter mudado enquanto
  -- esperava (rajada travou, dono trocou o PIN, banimento caiu).
  v_locked := greatest(
    public.falou_pin_locked_seconds('u:' || me || ':' || v_room.code),
    case when v_ip is null then 0
         else public.falou_pin_locked_seconds('ip:' || v_ip || ':' || v_room.code) end,
    public.falou_pin_locked_seconds('room:' || v_room.code));
  if v_locked > 0 then
    return query select false, v_locked, 'locked'::text, null::timestamptz;
    return;
  end if;
  v_denied := public.falou_pin_denied(me, v_room.id, v_room.code, v_room.owner_uid);
  if v_denied is not null then
    delete from public.room_password_grants
     where uid = me and room_code = v_room.code;
    perform crypt(coalesce(p_pin, ''), gen_salt('bf', 10));
    return query select false, 0, 'denied'::text, null::timestamptz;
    return;
  end if;
  select p.pin_hash, p.pin_version into v_hash, v_version
    from public.room_passwords p where p.room_code = v_room.code;
  if v_hash is null then
    return query select false, 0, 'denied'::text, null::timestamptz;
    return;
  end if;

  if p_pin ~ '^\d{4,6}$' and crypt(p_pin, v_hash) = v_hash then
    -- O bcrypt demora: banimento/lista negra/bloqueio/suspensão
    -- podem ter caído DURANTE a conferência (frentes de ban não
    -- pegam a trava de sala). Antes de emitir o passe, revalida
    -- barra, trava e versão — nunca "ok" otimista para quem já
    -- não pode entrar ou para PIN que já trocou. A troca/remoção
    -- do PIN em si espera a trava de sala (set/clear), então a
    -- versão aqui é a mesma do hash conferido; a reconferência
    -- fecha também qualquer caminho que não pegue a trava.
    v_denied := public.falou_pin_denied(me, v_room.id, v_room.code,
                                         v_room.owner_uid);
    if v_denied is not null then
      delete from public.room_password_grants
       where uid = me and room_code = v_room.code;
      return query select false, 0, 'denied'::text, null::timestamptz;
      return;
    end if;
    v_locked := greatest(
      public.falou_pin_locked_seconds('u:' || me || ':' || v_room.code),
      case when v_ip is null then 0
           else public.falou_pin_locked_seconds('ip:' || v_ip || ':' || v_room.code) end,
      public.falou_pin_locked_seconds('room:' || v_room.code));
    if v_locked > 0 then
      return query select false, v_locked, 'locked'::text, null::timestamptz;
      return;
    end if;
    select p.pin_version into v_version_now
      from public.room_passwords p where p.room_code = v_room.code;
    if v_version_now is null then
      -- PIN removido durante o bcrypt: só entra se o cadeado
      -- caiu junto (sala aberta de verdade); cadeado sem hash
      -- continua fail-closed.
      select r.has_password into v_has_password_now
        from public.rooms r where r.id = v_room.id;
      if v_has_password_now is distinct from false then
        return query select false, 0, 'denied'::text, null::timestamptz;
        return;
      end if;
      return query select true, 0, 'open'::text, null::timestamptz;
      return;
    end if;
    if v_version_now <> v_version then
      -- PIN trocou durante o bcrypt: o acerto era do PIN velho.
      -- Recusa genérica, sem passe; a tela pede o PIN novo.
      return query select false, 0, 'denied'::text, null::timestamptz;
      return;
    end if;
    delete from public.room_pin_attempts
     where bucket_key = 'u:' || me || ':' || v_room.code;
    v_expires := now() + interval '45 minutes';
    insert into public.room_password_grants
      (uid, room_code, expires_at, pin_version, granted_at)
    values (me, v_room.code, v_expires, v_version, now())
    on conflict (uid, room_code) do update
      set expires_at = excluded.expires_at,
          pin_version = excluded.pin_version, granted_at = now();
    -- Hash antigo (custo 8 da 057) sobe para custo 10 no acerto,
    -- sem trocar a versão nem derrubar passes.
    if v_hash not like '$2a$10$%' and v_hash not like '$2b$10$%' then
      update public.room_passwords
         set pin_hash = crypt(p_pin, gen_salt('bf', 10)), updated_at = now()
       where room_code = v_room.code and pin_version = v_version;
    end if;
    return query select true, 0, 'ok'::text, v_expires;
    return;
  end if;

  v_locked := public.falou_pin_bucket_fail(
    'u:' || me || ':' || v_room.code, v_room.code, 'user', 5, 15);
  if v_ip is not null then
    v_locked := greatest(v_locked, public.falou_pin_bucket_fail(
      'ip:' || v_ip || ':' || v_room.code, v_room.code, 'ip', 20, 15));
  end if;
  v_locked := greatest(v_locked, public.falou_pin_bucket_fail(
    'room:' || v_room.code, v_room.code, 'room', 40, 15, 1));
  if v_locked > 0 then
    perform public.falou_admin_audit(me, 'room_pin_locked', v_room.owner_uid,
      'Trava de tentativas de PIN na sala ' || v_room.code, null);
    return query select false, v_locked, 'locked'::text, null::timestamptz;
    return;
  end if;
  return query select false, 0, 'wrong'::text, null::timestamptz;
end;
$$;
revoke all on function public.room_password_verify(text, text) from public, anon;
grant execute on function public.room_password_verify(text, text) to authenticated;

-- ============ "Estou em festa" no perfil (só seguidor) ============
-- Quem segue a pessoa vê que ela está numa sala e toca para
-- entrar. Sala trancada/privada: nome e dono NÃO vazam pelo
-- perfil — só o código (identificador de entrada, não segredo) e
-- as bandeiras para a tela pedir o PIN. Não-seguidor: nada.
-- Presença viva = heartbeat da sala fresco (room_members.
-- last_seen_at, batida de ~15 s, janela de 5 min) E perfil visto
-- há pouco (10 min). Sem coluna de heartbeat (pré-063), entrada
-- recente E perfil fresco. Um sinal só não basta: quem caiu sem
-- sair não gruda "em festa" porque o perfil seguiu online em
-- outra aba, nem porque a linha de membro ficou para trás.
create or replace function public.profile_party_status(p_target_uid bigint)
returns table (in_party boolean, room_code text, room_name text,
               host_uid bigint, has_password boolean,
               is_private boolean, can_enter boolean)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_pin_actor();
  v_seen_col text;
  v_member_seen boolean;
  v_fresh text;
  v_room record;
begin
  -- 093
  if me is null or p_target_uid is null or p_target_uid <= 0 then
    return query select false, null::text, null::text, null::bigint,
                        false, false, false;
    return;
  end if;
  if me <> p_target_uid and me <> 1
     and not exists (select 1 from public.follows f
                      where f.follower_uid = me
                        and f.following_uid = p_target_uid) then
    return query select false, null::text, null::text, null::bigint,
                        false, false, false;
    return;
  end if;
  if public.falou_pin_globally_banned(p_target_uid)
     or public.falou_pin_globally_banned(me) then
    return query select false, null::text, null::text, null::bigint,
                        false, false, false;
    return;
  end if;
  -- Bloqueio entre as duas pessoas esconde a festa por completo.
  if to_regclass('public.blocked_users') is not null and me <> 1 then
    if exists (select 1 from public.blocked_users b
                where (b.blocker_uid = p_target_uid and b.blocked_uid = me)
                   or (b.blocker_uid = me and b.blocked_uid = p_target_uid)) then
      return query select false, null::text, null::text, null::bigint,
                          false, false, false;
      return;
    end if;
  end if;
  select c.column_name into v_seen_col
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'profiles'
     and c.column_name in ('last_seen_at', 'last_seen')
   order by (c.column_name = 'last_seen_at') desc
   limit 1;
  select exists (select 1 from information_schema.columns c
                  where c.table_schema = 'public'
                    and c.table_name = 'room_members'
                    and c.column_name = 'last_seen_at')
    into v_member_seen;
  -- E, nunca OU: heartbeat/entrada fresca E perfil fresco.
  v_fresh := case when v_member_seen
    then 'm.last_seen_at > now() - interval ''5 minutes'''
    else 'm.joined_at > now() - interval ''10 minutes''' end;
  if v_seen_col is not null then
    v_fresh := v_fresh || format(
      ' and p.%I > now() - interval ''10 minutes''', v_seen_col);
  end if;
  execute format(
    'select r.id, r.code, r.title, r.owner_uid, r.is_public,
            r.has_password
       from public.room_members m
       join public.rooms r on r.id = m.room_id
       join public.profiles p on p.uid = m.uid
      where m.uid = $1
        and (%s)
      order by %s desc
      limit 1',
    v_fresh,
    case when v_member_seen then 'm.last_seen_at' else 'm.joined_at' end)
    into v_room using p_target_uid;
  if v_room is null then
    return query select false, null::text, null::text, null::bigint,
                        false, false, false;
    return;
  end if;
  if public.falou_pin_denied(me, v_room.id, v_room.code, v_room.owner_uid)
       = 'room_banned' and me <> 1 then
    return query select false, null::text, null::text, null::bigint,
                        false, false, false;
    return;
  end if;
  return query select
    true,
    v_room.code,
    case when v_room.is_public and not v_room.has_password
         then v_room.title else null end,
    case when v_room.is_public and not v_room.has_password
         then v_room.owner_uid else null end,
    v_room.has_password,
    not v_room.is_public,
    public.falou_pin_denied(me, v_room.id, v_room.code, v_room.owner_uid)
      is null;
end;
$$;
revoke all on function public.profile_party_status(bigint) from public, anon;
grant execute on function public.profile_party_status(bigint) to authenticated;

-- ============ Info mínima de entrada (porta da sala trancada) ============
-- Sem passe, sala privada/com PIN devolve só código + bandeiras
-- (a tela do PIN abre sem vazar nome/dono/capa/ocupantes/id).
-- Autorizado (passe válido, dono, UID 1, convite/presença viva/
-- seguidor do dono em sala SEM PIN) devolve a sala completa
-- para entrar, INCLUSIVE o id (room_id): sem ele o cliente
-- entrava num stub sem room_members/heartbeat/chat/cadeiras do
-- servidor, porque a busca comum esconde a privada alheia mesmo
-- de quem tem passe/é seguidor. O id só sai para autorizado —
-- não autorizado continua só com código + bandeiras. Convite
-- NÃO fura PIN: com PIN, convidado sem passe recebe só a porta
-- (gate), igual ao token de voz que exige o passe. É o caminho
-- do toque no "estou em festa". Banido/lista negra/bloqueado/
-- sala suspensa: nem metadado — só código + bandeiras e
-- can_enter=false, mesmo com passe/convite/seguidor.
-- Retorno ganhou room_id: derruba e recria (create or replace
-- não muda tipo de retorno sobre a forma anterior da 093).
drop function if exists public.room_entry_info(text);
create function public.room_entry_info(p_code text)
returns table (code text, name text, host_uid bigint, host_name text,
               is_private boolean, has_password boolean,
               authorized boolean, can_enter boolean, room_id uuid)
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_pin_actor();
  v_room record;
  code_norm text := upper(trim(coalesce(p_code, '')));
  v_authorized boolean := false;
  v_host_name text;
  v_denied text;
begin
  -- 093
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  select r.id, r.code, r.title, r.owner_uid, r.is_public, r.has_password
    into v_room
    from public.rooms r
   where r.code = code_norm or r.legacy_code = code_norm
   order by (r.code = code_norm) desc
   limit 1;
  if v_room is null then
    return;
  end if;
  -- Barra antes de autorizar qualquer metadado: banido, lista
  -- negra, bloqueio do dono e sala suspensa não recebem nome/
  -- dono nem com passe, convite ou sendo seguidor.
  v_denied := public.falou_pin_denied(me, v_room.id, v_room.code,
                                       v_room.owner_uid);
  if v_denied is not null then
    return query select v_room.code, null::text, null::bigint,
      null::text, not v_room.is_public, v_room.has_password,
      false, false, null::uuid;
    return;
  end if;
  v_authorized := me = 1 or me = v_room.owner_uid
    or (v_room.is_public and not v_room.has_password)
    -- Privada SEM PIN: seguidor do dono entra pelo "estou em
    -- festa" (pedido de Gabriel). Com PIN, seguidor digita.
    or (not v_room.is_public and not v_room.has_password
        and exists (select 1 from public.follows f
                     where f.follower_uid = me
                       and f.following_uid = v_room.owner_uid))
    -- Passe só com versão igual à atual: legado sem versão foi
    -- derrubado na ponte e nunca autoriza aqui.
    or exists (select 1 from public.room_password_grants g
                join public.room_passwords p
                  on p.room_code = g.room_code
                 and g.pin_version = p.pin_version
               where g.uid = me and g.room_code = v_room.code
                 and g.expires_at > now())
    -- Presença NÃO autoriza: a linha em room_members é inserida
    -- pelo próprio cliente, então presença forjada abriria a
    -- privada sem PIN. Quem autoriza é dono/UID 1/passe e, sem
    -- PIN, seguidor do dono (acima) ou convite (abaixo).
    or false;
  -- Convite NÃO fura PIN: só autoriza sala sem PIN. Com PIN, o
  -- convidado sem passe cai na porta (gate) e digita o PIN —
  -- coerente com o token de voz, que exige o passe.
  if not v_authorized and not v_room.has_password
     and to_regclass('public.room_invites') is not null then
      execute 'select exists (select 1 from public.room_invites i
              where i.room_code = $1 and i.to_uid = $2
                and (i.status = ''accepted''
                     or (i.status = ''pending''
                         and i.created_at > now() - interval ''7 days'')))'
      into v_authorized using v_room.code, me;
  end if;
  if v_authorized then
    select p.display_name into v_host_name
      from public.profiles p where p.uid = v_room.owner_uid;
  end if;
  return query select
    v_room.code,
    case when v_authorized then v_room.title else null end,
    case when v_authorized then v_room.owner_uid else null end,
    v_host_name,
    not v_room.is_public,
    v_room.has_password,
    v_authorized,
    true,
    -- Id só para autorizado: é o que liga room_members/
    -- heartbeat/chat/cadeiras do servidor na sala privada.
    case when v_authorized then v_room.id else null end;
end;
$$;
revoke all on function public.room_entry_info(text) from public, anon;
grant execute on function public.room_entry_info(text) to authenticated;

-- ============ Policies: sala privada e chat fechados (B1) ============
-- Antes: rooms/messages/room_members select using(true) — qualquer
-- um com a anon key listava sala privada (código/título/dono) e lia
-- o chat de sala trancada por room_id, inclusive via Realtime.
-- Agora a leitura segue a MESMA autorização da entrada. Escrita de
-- rooms/room_members (criar/editar sala, entrar/sair/cadeira) não
-- muda nesta ponte (dívida transitória própria); chat insert/delete
-- fecha junto para não furar pelo insert direto.
create or replace function public.falou_pin_can_access_room(p_room_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
declare
  me bigint := public.falou_pin_actor();
  v_room record;
  v_invited boolean := false;
begin
  -- 093: conteúdo (chat/membros de privada) só para quem pode
  -- estar na sala. Presença em room_members NÃO conta.
  if me is null or p_room_id is null then return false; end if;
  select r.id, r.code, r.owner_uid, r.is_public, r.has_password
    into v_room from public.rooms r where r.id = p_room_id;
  if v_room is null then return false; end if;
  if me = 1 then return true; end if;
  if public.falou_pin_denied(me, v_room.id, v_room.code,
                             v_room.owner_uid) is not null then
    return false;
  end if;
  if me = v_room.owner_uid then return true; end if;
  if exists (select 1 from public.room_password_grants g
              join public.room_passwords p
                on p.room_code = g.room_code
               and g.pin_version = p.pin_version
             where g.uid = me and g.room_code = v_room.code
               and g.expires_at > now()) then
    return true;
  end if;
  if v_room.has_password then return false; end if;
  if v_room.is_public then return true; end if;
  if exists (select 1 from public.follows f
              where f.follower_uid = me
                and f.following_uid = v_room.owner_uid) then
    return true;
  end if;
  if to_regclass('public.room_invites') is not null then
    execute 'select exists (select 1 from public.room_invites i
              where i.room_code = $1 and i.to_uid = $2
                and (i.status = ''accepted''
                     or (i.status = ''pending''
                         and i.created_at > now() - interval ''7 days'')))'
      into v_invited using v_room.code, me;
    if v_invited then return true; end if;
  end if;
  return false;
end;
$$;
-- Execute para anon/authenticated é exigido pela avaliação da
-- policy; a função só devolve sim/não para a PRÓPRIA sessão.
revoke all on function public.falou_pin_can_access_room(uuid)
  from public;
grant execute on function public.falou_pin_can_access_room(uuid)
  to anon, authenticated;

create or replace function public.falou_pin_can_see_room(p_room_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
declare v_room record;
begin
  -- 093: linha da sala. Pública aparece (inclusive trancada, com
  -- cadeado na Festa); privada só para quem pode entrar e para o
  -- painel verificado UID 1-3 (metadado da sala, nunca PIN/chat).
  select r.is_public into v_room
    from public.rooms r where r.id = p_room_id;
  if v_room is null then return false; end if;
  if v_room.is_public then return true; end if;
  if public.falou_verified_actor_uid(3) is not null then
    return true;
  end if;
  return public.falou_pin_can_access_room(p_room_id);
end;
$$;
revoke all on function public.falou_pin_can_see_room(uuid) from public;
grant execute on function public.falou_pin_can_see_room(uuid)
  to anon, authenticated;

-- Troca SÓ as policies de leitura (rooms/room_members/messages)
-- e insert/delete do chat; qualquer outra policy fica intacta.
do $$
declare r record;
begin
  for r in
    select tablename, policyname, cmd from pg_policies
     where schemaname = 'public'
       and ((tablename in ('rooms','room_members','messages')
             and cmd in ('SELECT','ALL'))
         or (tablename = 'messages' and cmd in ('INSERT','DELETE')))
  loop
    execute format('drop policy %I on public.%I',
                   r.policyname, r.tablename);
  end loop;
end $$;

create policy "rooms select 093" on public.rooms
  for select using (public.falou_pin_can_see_room(id));
-- Membros: sala pública segue listável (contagem/visitantes da
-- Festa); privada só para quem pode entrar, e cada um sempre vê
-- a própria linha (heartbeat/sair).
create policy "room_members select 093" on public.room_members
  for select using (
    uid = public.falou_pin_actor()
    or exists (select 1 from public.rooms r
                where r.id = room_id and r.is_public)
    or public.falou_pin_can_access_room(room_id));
-- Chat: pública SEM PIN continua aberta (transição/teste);
-- privada ou trancada só para quem pode estar na sala.
create policy "messages select 093" on public.messages
  for select using (
    exists (select 1 from public.rooms r
             where r.id = room_id and r.is_public
               and not r.has_password)
    or public.falou_pin_can_access_room(room_id));
create policy "messages insert 093" on public.messages
  for insert with check (
    exists (select 1 from public.rooms r
             where r.id = room_id and r.is_public
               and not r.has_password)
    or (uid = public.falou_pin_actor()
        and public.falou_pin_can_access_room(room_id)));
create policy "messages delete old 093" on public.messages
  for delete using (
    created_at < now() - interval '15 minutes'
    and (exists (select 1 from public.rooms r
                  where r.id = room_id and r.is_public
                    and not r.has_password)
         or public.falou_pin_can_access_room(room_id)));


-- ============ Pós-condições ============
do $$
begin
  if exists (select 1 from pg_policies p
              where p.schemaname = 'public'
                and p.tablename in ('room_passwords',
                  'room_password_grants', 'room_pin_attempts')) then
    raise exception '093 aborta: política direta em tabela de PIN.';
  end if;
  if exists (select 1 from information_schema.role_table_grants g
              where g.table_schema = 'public'
                and g.table_name in ('room_passwords',
                  'room_password_grants', 'room_pin_attempts')
                and upper(g.grantee) in ('ANON', 'AUTHENTICATED', 'PUBLIC')) then
    raise exception '093 aborta: grant direto em tabela de PIN.';
  end if;
  if has_function_privilege('anon',
       'public.room_password_verify(text,text)', 'execute')
     or has_function_privilege('anon',
       'public.room_password_set(text,text)', 'execute')
     or has_function_privilege('anon',
       'public.profile_party_status(bigint)', 'execute')
     or has_function_privilege('anon',
       'public.room_entry_info(text)', 'execute')
     or has_function_privilege('authenticated',
       'public.falou_pin_actor()', 'execute') then
    raise exception '093 aborta: execute vazando para anon/cliente em ajudante.';
  end if;
  if exists (select 1 from public.rooms r
              where r.has_password is distinct from true
                and exists (select 1 from public.room_passwords p
                             where p.room_code = r.code)) then
    raise exception '093 aborta: hash sem bandeira has_password.';
  end if;
  -- Policies fechadas presentes e nenhuma leitura aberta sobrando
  -- nas três tabelas (qualquer select/all fora das 093 aborta).
  if (select count(*) from pg_policies
       where schemaname = 'public'
         and policyname in ('rooms select 093',
           'room_members select 093','messages select 093',
           'messages insert 093','messages delete old 093')) <> 5
     or exists (select 1 from pg_policies
                 where schemaname = 'public'
                   and tablename in ('rooms','room_members','messages')
                   and cmd in ('SELECT','ALL')
                   and policyname not like '% 093') then
    raise exception '093 aborta: policy de leitura aberta sobrando.';
  end if;
end $$;

comment on function public.room_password_verify(text, text) is
  '093 sala privada PIN: confere no servidor, trava por usuário/IP/sala, passe 45min por versão.';
comment on function public.profile_party_status(bigint) is
  '093 estou em festa: só seguidor, sem vazar nome/dono de sala trancada.';
comment on function public.falou_pin_can_access_room(uuid) is
  '093 policy: quem pode estar na sala (presença não autoriza).';

commit;
