-- Fallou Chat Voice — migração 090 (Dominó em duplas, servidor autoritativo)
-- RECONCILIADA 2026-12-22 pós-091 (painel /pn) e pós-092 (reações-pet
-- dos Momentos). NÃO APLICADA. Não aplicar sem: 091 e 092 aplicadas e
-- conferidas -> cliente tolerante publicado -> fingerprint somente-
-- leitura fresco (090_fingerprint_producao_somente_leitura.sql) ->
-- backup lógico cifrado com restore testado -> aprovação de Gabriel
-- -> SQL (loader pg_net hash-locked) -> conferência como comum
-- novo/antigo, espectador e UID 1. Cadeia 061-079 NUNCA aplicada e
-- continua bloqueada: nada aqui depende dela.
--
-- Reconciliação com a produção real (fingerprint 2026-12-22):
--   * profiles TEM provider/vibe/tags/equipped_bubble/display_tag/
--     last_seen_at/photo_removed_at/panel_revoked_by/panel_revoked_reason
--     (fingerprint de produção 2026-12-22 noite; presença real é
--     last_seen_at, com last_seen como alias da 087). Correção: a
--     reconciliação anterior tratava essas 9 colunas como proibidas
--     e a 090 abortaria em produção. Elas são colunas legítimas do
--     perfil — a 090 não lê nem exige nenhuma delas, e a presença
--     delas NÃO aborta. Proibidas de verdade são só coins/diamonds
--     (saldo, abaixo).
--   * Produção NÃO tem profiles.coins/diamonds (corrigido
--     2026-12-22 noite: a premissa anterior estava errada; a 091
--     aplicada é a variante sem economia e o saldo real é LOCAL
--     no aparelho). NÃO existem wallets, economy_wallets/
--     economy_ledger nem falou_wallet_* (carteira 054/094 não
--     aplicada). falou_today_sp() PODE existir (helper 055, sem
--     carteira): coexiste SOMENTE na assinatura exata validada
--     abaixo — () returns date, sql stable, sem security definer,
--     corpo now() at time zone 'America/Sao_Paulo'::date; qualquer
--     outra forma/overload aborta nomeando. gold_claims PODE existir sozinha (surgiu em
--     produção 2026-12-22 durante a janela; formato 055/094):
--     a 090 coexiste com ela — valida o formato exato, fecha
--     grants/policies e espelha cada crédito nela
--     (source='domino', ref='<match_id>:<epoch>') para o teto
--     geral de 300/dia contar o Dominó. Se gold_claims não
--     existir, a 090 a cria no mesmo formato (094 usa
--     create-if-not-exists idêntico depois). A 090 NÃO cria
--     coluna de saldo: criar
--     coins/diamonds criaria segunda fonte de verdade, invisível
--     ou zerando o saldo local, e a carteira servidor 094 aborta
--     diante de coluna de saldo desconhecida (profiles.coins).
--     Ouro do Dominó fica REGISTRADO PENDENTE em
--     domino_gold_credits (wallet_status='pending'), com
--     teto/idempotência próprios; a 094/095 importa cada linha
--     uma vez (chave domino:<match>:<epoch>:<uid>) e marca
--     wallet_status='paid' SEM inserir gold_claims de novo
--     (a linha source='domino' já existe; PK acusa duplicata).
--     Saldo local não inclui esse ouro, logo importar não
--     duplica. Se coins/diamonds ou carteira (wallets etc.)
--     aparecerem antes, aborta para reconciliar (nunca dois
--     lugares); gold_claims sozinha não aborta.
--   * rooms.banned_until/ban_reason/banned_by e os triggers
--     falou_protect_room_moderation/room_members_block_banned são da
--     091: sala suspensa não abre nem joga Dominó (UID 1 nunca é
--     barrado; a sala dele nunca é banida pela 091).
--   * moment_reactions + set_moment_reaction/moment_reaction_counts
--     são da 092: objetos disjuntos, exigidos presentes só para
--     provar a ordem 091 -> 092 -> 090; nada aqui os toca.
--   * UID 1 só joga com a prova do dono (falou_is_verified_owner,
--     padrão 089/091/092): sessão vinculada a perfil UID 1 sem essa
--     prova não joga como dono. UID fora da faixa válida
--     (falou_valid_uid) também não joga.
--
-- Autoridade: o estado completo (mãos + dorme) vive SÓ em
-- domino_matches.state, tabela com RLS ligada, SEM políticas e sem
-- grant para anon/authenticated. Cliente nenhum lê a tabela: só as
-- RPCs domino_* (security definer) respondem, sempre com o estado
-- REDIGIDO para quem chamou (minha mão + contagens; no fim da mão só
-- os ADVERSÁRIOS revelam para conferir a conta — parceiro não conta
-- e não revela; plateia, sem dupla, vê a revelação da mão encerrada).
-- Identidade vem da sessão verificada (falou_my_uid pós-087); nenhum
-- UID do cliente é aceito como prova. Sem aposta: torcida é grátis.
-- Ouro leve REGISTRADO (pendente da carteira servidor 094): só no
-- fim por meta, +10 terminar e +5 dupla vencedora, teto 40/dia de
-- Dominó contado em domino_gold_credits.claim_day
-- (dia America/Sao_Paulo), idempotente por partida+época+uid, com
-- trava anti-AFK: só credita quem fez no mínimo 6 jogadas MANUAIS
-- (play/pass pela própria mão) e maioria manual das suas vezadas —
-- timeout, bot segurando cadeira e polling NÃO contam. Teto geral
-- de 300/dia APLICADO aqui: allowed = min(querido, 40 - Dominó
-- hoje, 300 - gold_claims hoje de outras fontes - Dominó hoje),
-- sob advisory locks domino-gold:<uid> e gold-claims:<uid> (este
-- último é o lock comum que a 094 deve tomar em gold_claim antes
-- de somar; sem ele, claim concorrente da 055 pode furar o teto
-- em até 40 — janela só existe se gold_claim funcionar, o que
-- exige wallets, e wallets presente aborta esta 090).
--
-- Regras: duplo-6, 6 pedras cada, 4 dormem, sem compra; saída
-- FORÇADA em toda mão (6|6 de quem tiver, senão maior duplo, senão
-- maior pedra — o servidor escolhe quem abre e com qual pedra);
-- passa só sem encaixe; meta 50/100 escolhida SÓ pelo dono da sala
-- ao abrir a mesa e travada (revanche: só sentado pede, placar zera
-- e a meta só muda se quem pede é o dono); bônus +10/+20/+30 só o
-- maior; batida soma adversários restantes; travada menor soma marca
-- a diferença (empate anula); turno 30 s com timeout no servidor;
-- bots identificados (selo BOT, sem mic) só completam mesa com no
-- mínimo 2 humanos; convite 30 s; reconexão 3 min com bot assumindo a
-- cadeira; fila substitui entre mãos; torcida troca só entre mãos.
-- Replay: action_id único por mesa; versão otimista contra mesa velha.
-- Avanço preguiçoso (sem cron): toda RPC primeiro roda domino_advance
-- (convite vencido, timeout, vez do bot, fila velha) sob lock da mesa.
-- Reset de UID (091): falou_uid_ref_columns enxerga
-- domino_actions.actor_uid e domino_gold_credits.uid e migra os dois;
-- UIDs dentro de domino_matches.state (jsonb) NÃO migram — mesa em
-- andamento de UID resetado fica órfã até expirar (30 min/reuso);
-- limite honesto, não resetar UID com mesa viva.
-- Rollback de contenção: 090_domino_duplas_rollback.sql (revoga as
-- RPCs, preserva mesas/histórico/ouro registrado; não apaga nada).
-- Transação ÚNICA: um begin, um commit no fim.

begin;
set local lock_timeout = '15s';
set local statement_timeout = '120s';
set local check_function_bodies = off;

-- ============ A. Pré-condições / fingerprint (fail-closed) ============
-- Aborta nomeando a coluna/objeto divergente em vez de "consertar"
-- o schema remendando. Se abortar, nada foi aplicado; reconciliar
-- com o fingerprint somente-leitura antes de tentar de novo.
do $$
declare
  v_missing text;
  v_extra text;
begin
  -- Tabelas base pós-087/091/092.
  select string_agg(t, ', ' order by t) into v_missing
    from unnest(array['profiles','rooms','room_members',
      'admin_audit_log','global_announcements','feedback_messages',
      'feedback_whatsapp_config','retired_uids','moment_reactions',
      'moments_posts']) as t
   where to_regclass('public.' || t) is null;
  if v_missing is not null then
    raise exception '090 aborta: tabela base ausente: %.', v_missing;
  end if;

  -- Colunas exigidas, nomeando cada ausente (tabela.coluna).
  select string_agg(need.tbl || '.' || need.col, ', '
                    order by need.tbl, need.col)
    into v_missing
    from (values
      ('profiles','uid'),('profiles','auth_id'),
      ('profiles','display_name'),('profiles','avatar_url'),
      ('profiles','avatar_color'),('profiles','pet_id'),
      ('profiles','equipped_frame'),('profiles','banned_at'),
      ('profiles','banned_until'),('profiles','registration_complete'),
      ('profiles','panel_revoked_at'),('profiles','last_seen'),
      ('rooms','id'),('rooms','code'),('rooms','legacy_code'),
      ('rooms','owner_uid'),('rooms','is_public'),
      ('rooms','has_password'),('rooms','banned_until'),
      ('rooms','ban_reason'),('rooms','banned_by'),
      ('room_members','room_id'),('room_members','uid'),
      ('moment_reactions','post_id'),('moment_reactions','uid'),
      ('moment_reactions','reaction'),
      ('moments_posts','id'),('moments_posts','uid')
    ) as need(tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = need.tbl
        and c.column_name = need.col);
  if v_missing is not null then
    raise exception '090 aborta: coluna ausente: %.', v_missing;
  end if;

  -- Únicas colunas proibidas em profiles: saldo coins/diamonds.
  -- provider/vibe/tags/equipped_bubble/display_tag/last_seen_at/
  -- photo_removed_at/panel_revoked_by/panel_revoked_reason EXISTEM
  -- em produção (fingerprint 2026-12-22 noite) e não abortam.
  select string_agg('profiles.' || c.column_name, ', '
                    order by c.column_name)
    into v_extra
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'profiles'
     and c.column_name in ('coins','diamonds');
  if v_extra is not null then
    raise exception '090 aborta: coluna de saldo presente: % (reconciliar ouro/carteira).', v_extra;
  end if;

  -- Carteira sintética/economia com prova NÃO pode coexistir com o
  -- registro pendente (se a 094 já entrou, o ouro tem de nascer
  -- nela; risco de crédito duplo). gold_claims SOZINHA coexiste
  -- (formato exato conferido abaixo; espelho source='domino').
  select string_agg(t, ', ' order by t) into v_extra
    from unnest(array['wallets','wallet_ledger',
      'economy_wallets','economy_ledger']) as t
   where to_regclass('public.' || t) is not null;
  if v_extra is not null then
    raise exception '090 aborta: carteira/economia presente (%); reconciliar o ouro antes.', v_extra;
  end if;
  -- gold_claims pré-existente só no formato REAL de produção:
  -- uid,claim_day,source,ref,amount,requested,created_at nesta
  -- ordem (NÃO user_id/day_key), tipos/not-null, PK
  -- (uid,claim_day,source,ref), RLS=true e policies=0.
  -- Trigger desconhecido aborta; grants são fechados adiante
  -- (revoke), não abortam.
  if to_regclass('public.gold_claims') is not null then
    select string_agg(need.col || ':' || need.typ, ', '
                      order by need.col)
      into v_extra
      from (values
        ('uid','bigint'),('claim_day','date'),('source','text'),
        ('ref','text'),('amount','bigint'),('requested','bigint'),
        ('created_at','timestamp with time zone')
      ) as need(col, typ)
     where not exists (
       select 1 from information_schema.columns c
        where c.table_schema = 'public'
          and c.table_name = 'gold_claims'
          and c.column_name = need.col and c.data_type = need.typ
          and c.is_nullable = 'NO');
    if v_extra is not null then
      raise exception '090 aborta: gold_claims em formato desconhecido (%).', v_extra;
    end if;
    select string_agg(c.column_name, ', ' order by c.column_name)
      into v_extra
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'gold_claims'
       and c.column_name not in ('uid','claim_day','source','ref',
         'amount','requested','created_at');
    if v_extra is not null then
      raise exception '090 aborta: gold_claims com coluna extra (%).', v_extra;
    end if;
    if not exists (
      select 1 from pg_index i
        join pg_class t on t.oid = i.indrelid
        join pg_namespace n on n.oid = t.relnamespace
       where n.nspname = 'public' and t.relname = 'gold_claims'
         and i.indisprimary
         and (select string_agg(a.attname, ',' order by k.ord)
                from unnest(i.indkey) with ordinality as k(attnum, ord)
                join pg_attribute a
                  on a.attrelid = t.oid and a.attnum = k.attnum)
             = 'uid,claim_day,source,ref') then
      raise exception '090 aborta: gold_claims sem a PK (uid,claim_day,source,ref).';
    end if;
    if (select string_agg(c.column_name, ',' order by c.ordinal_position)
          from information_schema.columns c
         where c.table_schema = 'public'
           and c.table_name = 'gold_claims')
       <> 'uid,claim_day,source,ref,amount,requested,created_at' then
      raise exception '090 aborta: gold_claims fora da ordem real uid,claim_day,source,ref,amount,requested,created_at.';
    end if;
    if not exists (select 1 from pg_class t
                     join pg_namespace n on n.oid = t.relnamespace
                    where n.nspname = 'public'
                      and t.relname = 'gold_claims'
                      and t.relrowsecurity) then
      raise exception '090 aborta: gold_claims sem RLS (produção é RLS=true, policies=0).';
    end if;
    if exists (select 1 from pg_policies
                where schemaname = 'public'
                  and tablename = 'gold_claims')
       or exists (select 1 from pg_trigger
                   where tgrelid = 'public.gold_claims'::regclass
                     and not tgisinternal) then
      raise exception '090 aborta: gold_claims com policy/trigger desconhecido (produção policies=0).';
    end if;
  end if;
  select string_agg(sig, ', ' order by sig) into v_extra
    from unnest(array[
      'public.falou_wallet_apply(bigint,text,bigint,text,text,text)',
      'public.falou_wallet_ensure(bigint)']) as sig
   where to_regprocedure(sig) is not null;
  if v_extra is not null then
    raise exception '090 aborta: helper de carteira presente (%); reconciliar o ouro antes.', v_extra;
  end if;
  -- falou_today_sp EXISTE em produção (helper 055 do gold_claims,
  -- sem carteira): coexiste só na assinatura exata. Ausente também
  -- é ok (090 calcula o dia inline). Overload, retorno, linguagem,
  -- volatilidade, security definer ou corpo divergentes abortam.
  if exists (select 1 from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public'
                and p.proname = 'falou_today_sp')
     and not exists (
       select 1 from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         join pg_language l on l.oid = p.prolang
        where n.nspname = 'public' and p.proname = 'falou_today_sp'
          and (select count(*) from pg_proc p2
                 join pg_namespace n2 on n2.oid = p2.pronamespace
                where n2.nspname = 'public'
                  and p2.proname = 'falou_today_sp') = 1
          and pg_get_function_identity_arguments(p.oid) = ''
          and p.prorettype = 'date'::regtype
          and l.lanname = 'sql' and p.provolatile = 's'
          and not p.prosecdef
          and regexp_replace(lower(p.prosrc), '[[:space:]]+', '', 'g')
              in ('select(now()attimezone''america/sao_paulo'')::date;',
                  'select(now()attimezone''america/sao_paulo'')::date')) then
    raise exception '090 aborta: falou_today_sp em assinatura desconhecida (esperado () returns date, sql stable, corpo America/Sao_Paulo).';
  end if;

  -- Helpers de identidade pós-087 + RPCs 091/092 (ordem provada).
  select string_agg(sig, ', ' order by sig) into v_missing
    from unnest(array[
      'public.falou_my_uid()',
      'public.falou_verified_actor_uid(bigint)',
      'public.falou_is_verified_owner()',
      'public.falou_valid_uid(bigint)',
      'public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)',
      'public.admin_decide_report(uuid,text,text,integer)',
      'public.admin_ban_room(bigint,integer,text)',
      'public.admin_unban_room(bigint)',
      'public.admin_reset_old_uid(bigint,text,bigint)',
      'public.set_moment_reaction(uuid,text)',
      'public.moment_reaction_counts(uuid[])']) as sig
   where to_regprocedure(sig) is null;
  if v_missing is not null then
    raise exception '090 aborta: helper/RPC 087/091/092 ausente: %.', v_missing;
  end if;

  -- Triggers 086/091 de sala presentes (não regredir moderação).
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.rooms'::regclass
                    and tgname = 'falou_protect_room_legacy_code'
                    and not tgisinternal)
     or not exists (select 1 from pg_trigger
                  where tgrelid = 'public.rooms'::regclass
                    and tgname = 'falou_protect_room_moderation'
                    and not tgisinternal)
     or not exists (select 1 from pg_trigger
                  where tgrelid = 'public.room_members'::regclass
                    and tgname = 'room_members_block_banned'
                    and not tgisinternal) then
    raise exception '090 aborta: trigger de sala 086/091 ausente.';
  end if;

  if (select count(*) from public.profiles where uid = 1) <> 1 then
    raise exception '090 aborta: perfil UID 1 ausente ou duplicado.';
  end if;
  if exists (select 1 from public.profiles where uid = 0) then
    raise exception '090 aborta: existe perfil UID 0.';
  end if;
  if exists (select 1 from public.rooms
              where owner_uid = 1 and banned_until is not null
                and banned_until > now()) then
    raise exception '090 aborta: sala do UID 1 banida — investigar antes.';
  end if;

  -- Dominó ainda não aplicado (reaplicar por cima de mesa viva, não).
  select string_agg(t, ', ' order by t) into v_extra
    from unnest(array['domino_matches','domino_actions',
      'domino_gold_credits']) as t
   where to_regclass('public.' || t) is not null;
  if v_extra is not null then
    raise exception '090 aborta: objeto Dominó já existe: %.', v_extra;
  end if;
  select string_agg(p.proname, ', ' order by p.proname) into v_extra
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'domino\_%';
  if v_extra is not null then
    raise exception '090 aborta: função domino_* já existe: %.', v_extra;
  end if;
end;
$$;

-- ============ B. Tabelas fechadas (RLS sem políticas, sem grants) ============
create table public.domino_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null unique references public.rooms(id) on delete cascade,
  room_code text not null,
  status text not null check (status in ('lobby','playing','hand_end','finished','cancelled')),
  version bigint not null default 0,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.domino_actions (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.domino_matches(id) on delete cascade,
  action_id text not null,
  actor_uid bigint not null,
  kind text not null,
  version_after bigint not null,
  created_at timestamptz not null default now(),
  unique (match_id, action_id)
);
-- Ledger do ouro REGISTRADO pendente da carteira servidor (094):
-- 'credited' = valor registrado a importar (NÃO caiu em saldo
-- nenhum; saldo é local e não inclui este ouro). A 094/095 paga
-- cada linha pending uma vez e marca wallet_status='paid' +
-- wallet_paid_at; 'void' é decisão manual auditada, nunca aqui.
-- match_epoch separa partidas reusadas na mesma linha da sala
-- (revanche/nova mesa): a idempotência é por partida+época+uid.
create table public.domino_gold_credits (
  match_id uuid not null references public.domino_matches(id) on delete cascade,
  match_epoch int not null check (match_epoch >= 1),
  uid bigint not null,
  wanted int not null check (wanted >= 0),
  credited int not null check (credited >= 0),
  manual_moves int not null check (manual_moves >= 0),
  claim_day date not null,
  wallet_status text not null default 'pending'
    check (wallet_status in ('pending','paid','void')),
  wallet_paid_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (match_id, match_epoch, uid),
  check ((wallet_status = 'paid') = (wallet_paid_at is not null))
);
create index if not exists domino_actions_actor_idx
  on public.domino_actions (actor_uid, created_at desc);
create index if not exists domino_matches_status_idx
  on public.domino_matches (status, updated_at desc);

alter table public.domino_matches enable row level security;
alter table public.domino_actions enable row level security;
alter table public.domino_gold_credits enable row level security;
revoke all on table public.domino_matches from public, anon, authenticated;
revoke all on table public.domino_actions from public, anon, authenticated;
revoke all on table public.domino_gold_credits from public, anon, authenticated;
-- gold_claims coexistente (formato exato 055/094): cria se não
-- existe, fecha se já existe. Espelho do ouro do Dominó p/ o teto
-- geral de 300/dia; amount = registrado pendente (não é saldo).
create table if not exists public.gold_claims (
  uid bigint not null,
  claim_day date not null,
  source text not null,
  ref text not null default '',
  amount bigint not null check (amount >= 0),
  requested bigint not null check (requested >= 0),
  created_at timestamptz not null default now(),
  primary key (uid, claim_day, source, ref)
);
alter table public.gold_claims enable row level security;
revoke all on table public.gold_claims from public, anon, authenticated;
-- Nenhuma política de propósito: RLS fechada. Realtime não publica
-- estas tabelas (mão nunca viaja por canal); o cliente faz polling do
-- estado redigido + ping sem dado pela sala.

-- ============ C. Helpers internos (sem grant para cliente) ============
create or replace function public.domino_now_ms()
returns bigint language sql stable as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

create or replace function public.domino_require_actor()
returns bigint
language plpgsql stable security definer set search_path = public
as $$
declare v_uid bigint; v_banned boolean; v_complete boolean;
begin
  v_uid := public.falou_my_uid();
  if v_uid is null or v_uid = 0
     or not public.falou_valid_uid(v_uid) then
    raise exception 'sessão verificada necessária para o Dominó.';
  end if;
  -- UID 1 só com a prova do dono (padrão 089/091/092).
  if v_uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'sessão verificada necessária para o Dominó.';
  end if;
  select registration_complete,
         (banned_at is not null and (banned_until is null or banned_until > now()))
    into v_complete, v_banned
    from public.profiles where uid = v_uid;
  if not found then
    raise exception 'sessão verificada necessária para o Dominó.';
  end if;
  if v_uid <> 1 and coalesce(v_banned, false) then
    raise exception 'Conta suspensa não joga Dominó.';
  end if;
  if coalesce(v_complete, false) is not true and v_uid > 50 then
    raise exception 'Complete o cadastro para jogar Dominó.';
  end if;
  return v_uid;
end;
$$;

create or replace function public.domino_room_by_code(p_code text)
returns public.rooms
language plpgsql stable security definer set search_path = public
as $$
declare v_room public.rooms; v_code text;
begin
  v_code := upper(trim(coalesce(p_code, '')));
  if v_code = '' or length(v_code) > 12 then
    raise exception 'Sala não encontrada.';
  end if;
  select * into v_room from public.rooms where upper(code) = v_code;
  if not found then
    select * into v_room from public.rooms
     where legacy_code is not null and upper(legacy_code) = v_code;
  end if;
  if not found then raise exception 'Sala não encontrada.'; end if;
  return v_room;
end;
$$;

create or replace function public.domino_require_member(p_room public.rooms, p_uid bigint)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  -- Sala suspensa pela 091 não joga (dono incluso); UID 1 nunca.
  if p_uid <> 1 and p_room.banned_until is not null
     and p_room.banned_until > now() then
    raise exception 'Esta sala está suspensa pela moderação.';
  end if;
  if p_room.owner_uid = p_uid then return; end if;
  if exists (select 1 from public.room_members
              where room_id = p_room.id and uid = p_uid) then return; end if;
  raise exception 'Entre na sala para ver a mesa de Dominó.';
end;
$$;

create or replace function public.domino_snapshot(p_uid bigint)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'uid', p.uid::text,
    'name', left(coalesce(nullif(trim(p.display_name), ''), 'Jogador'), 24),
    'bot', false, 'botControlled', false,
    'avatarUrl', p.avatar_url,
    'color', coalesce(p.avatar_color, '#7C5CFF'),
    'petId', p.pet_id, 'frameId', p.equipped_frame,
    'lastSeen', public.domino_now_ms(), 'leftAt', null, 'timeoutStreak', 0)
  from public.profiles p where p.uid = p_uid;
$$;

create or replace function public.domino_bot_seat(p_seat int)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'uid', null,
    'name', (array['Bot Astuto','Bot Carismático','Bot Apaixonado','Bot Energético'])[p_seat + 1],
    'bot', true, 'botControlled', false,
    'avatarUrl', null, 'color', '#334155',
    'petId', (array['astuto','carismatico','apaixonado','energetico'])[p_seat + 1],
    'frameId', null, 'lastSeen', 0, 'leftAt', null, 'timeoutStreak', 0);
$$;

create or replace function public.domino_empty_seat()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'uid', null, 'name', 'Cadeira livre', 'bot', false, 'botControlled', false,
    'avatarUrl', null, 'color', '#7C5CFF', 'petId', null, 'frameId', null,
    'lastSeen', 0, 'leftAt', null, 'timeoutStreak', 0);
$$;

-- ============ D. Regras puras sobre o estado (espelho da engine TS) ============
create or replace function public.domino_ends(p_state jsonb)
returns int[] language plpgsql immutable as $$
declare v_chain jsonb := coalesce(p_state->'chain', '[]'::jsonb);
begin
  if jsonb_array_length(v_chain) = 0 then return array[null, null]::int[]; end if;
  return array[(v_chain->0->>'a')::int,
               (v_chain->(jsonb_array_length(v_chain)-1)->>'b')::int];
end;
$$;

create or replace function public.domino_hand_has_move(p_hand jsonb, p_ends int[])
returns boolean language plpgsql immutable as $$
declare t jsonb;
begin
  if p_ends[1] is null then return jsonb_array_length(coalesce(p_hand,'[]'::jsonb)) > 0; end if;
  for t in select value from jsonb_array_elements(coalesce(p_hand,'[]'::jsonb)) loop
    if (t->>0)::int in (p_ends[1], p_ends[2]) or (t->>1)::int in (p_ends[1], p_ends[2]) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

-- Mesma heurística do botChoice da engine: maior soma, carroça, apoio.
create or replace function public.domino_bot_pick(p_hand jsonb, p_ends int[])
returns jsonb language plpgsql immutable as $$
declare
  t jsonb; u jsonb; v_side text; v_score int; v_best jsonb := null; v_best_score int := -1;
  v_new_end int; v_support int;
begin
  for t in select value from jsonb_array_elements(coalesce(p_hand,'[]'::jsonb)) loop
    foreach v_side in array array['left','right'] loop
      if p_ends[1] is not null then
        if v_side = 'left' and (t->>0)::int <> p_ends[1] and (t->>1)::int <> p_ends[1] then continue; end if;
        if v_side = 'right' and (t->>0)::int <> p_ends[2] and (t->>1)::int <> p_ends[2] then continue; end if;
      elsif v_side = 'right' then
        continue;
      end if;
      if p_ends[1] is null then v_new_end := (t->>1)::int;
      elsif v_side = 'left' then
        v_new_end := case when (t->>1)::int = p_ends[1] then (t->>0)::int else (t->>1)::int end;
      else
        v_new_end := case when (t->>0)::int = p_ends[2] then (t->>1)::int else (t->>0)::int end;
      end if;
      v_support := 0;
      for u in select value from jsonb_array_elements(coalesce(p_hand,'[]'::jsonb)) loop
        if u <> t and ((u->>0)::int = v_new_end or (u->>1)::int = v_new_end) then
          v_support := v_support + 1;
        end if;
      end loop;
      v_score := ((t->>0)::int + (t->>1)::int) * 10
        + case when (t->>0)::int = (t->>1)::int then 3 else 0 end + v_support;
      if v_score > v_best_score then
        v_best_score := v_score;
        v_best := jsonb_build_object('tile', t, 'side', v_side);
      end if;
    end loop;
  end loop;
  return v_best;
end;
$$;

create or replace function public.domino_sum_hand(p_hand jsonb)
returns int language sql immutable as $$
  select coalesce(sum((value->>0)::int + (value->>1)::int), 0)::int
  from jsonb_array_elements(coalesce(p_hand, '[]'::jsonb));
$$;

-- Distribui uma mão nova: 28 pedras, 6 cada, 4 dormem, sem compra.
-- Saída FORÇADA (regra do A/B) em TODA mão: abre quem tem o 6|6;
-- se ele dormir, o maior duplo distribuído; sem duplo nas mãos, a
-- maior pedra (soma, desempate maior ponta). O servidor guarda a
-- pedra em forcedTile/openingTile e domino_apply_move recusa
-- qualquer outra abertura — inclusive do bot/timeout.
create or replace function public.domino_deal(p_state jsonb)
returns jsonb language plpgsql volatile as $$
declare
  v_tiles jsonb; v_hands jsonb := '[]'::jsonb; v_i int;
  v_starter int := 0; v_forced jsonb := null; v_best int := -1;
  v_score int; t jsonb; v_seat int;
begin
  select jsonb_agg(jsonb_build_array(a, b) order by random()) into v_tiles
  from generate_series(0, 6) a, generate_series(0, 6) b where b >= a;
  for v_i in 0..3 loop
    v_hands := v_hands || jsonb_build_array(
      (select jsonb_agg(v_tiles->g order by g) from generate_series(v_i*6, v_i*6+5) g));
  end loop;
  for v_seat in 0..3 loop
    for t in select value from jsonb_array_elements(v_hands->v_seat) loop
      v_score := case when (t->>0)::int = (t->>1)::int
                      then 1000 + (t->>0)::int * 10
                      else ((t->>0)::int + (t->>1)::int) * 10
                           + greatest((t->>0)::int, (t->>1)::int) end;
      if v_score > v_best then
        v_best := v_score; v_starter := v_seat; v_forced := t;
      end if;
    end loop;
  end loop;
  p_state := jsonb_set(p_state, '{hands}', v_hands);
  p_state := jsonb_set(p_state, '{sleep}',
    (select jsonb_agg(v_tiles->g order by g) from generate_series(24, 27) g));
  p_state := jsonb_set(p_state, '{chain}', '[]'::jsonb);
  p_state := jsonb_set(p_state, '{status}', '"playing"');
  p_state := jsonb_set(p_state, '{handNumber}',
    to_jsonb(coalesce((p_state->>'handNumber')::int, 0) + 1));
  p_state := jsonb_set(p_state, '{turnSeat}', to_jsonb(v_starter));
  p_state := jsonb_set(p_state, '{handStarterSeat}', to_jsonb(v_starter));
  p_state := jsonb_set(p_state, '{forcedTile}', v_forced);
  p_state := jsonb_set(p_state, '{openingTile}', v_forced);
  p_state := jsonb_set(p_state, '{consecutivePasses}', '0');
  p_state := jsonb_set(p_state, '{lastResult}', 'null');
  p_state := jsonb_set(p_state, '{turnEndsAt}',
    to_jsonb(public.domino_now_ms() + 30000));
  p_state := jsonb_set(p_state, '{nextBotAt}',
    to_jsonb(public.domino_now_ms() + 1200));
  p_state := jsonb_set(p_state, '{log}', to_jsonb(
    'Mão ' || (p_state->>'handNumber') || ' começou. Saída forçada: '
    || (v_forced->>0) || '|' || (v_forced->>1) || ' de '
    || coalesce(p_state->'seats'->v_starter->>'name', 'Jogador')
    || '. Dorme com 4 pedras, sem compra.'));
  return p_state;
end;
$$;

-- Fecha a mão (batida ou travada), marca pontos e decide a partida.
create or replace function public.domino_close_hand(
  p_state jsonb, p_kind text, p_by_seat int, p_final_tile jsonb, p_ends_before int[])
returns jsonb language plpgsql immutable as $$
declare
  v_hands jsonb := p_state->'hands';
  v_team_pips jsonb; v_result jsonb; v_winner text; v_points int;
  v_bonus_kind text := null; v_bonus int := 0; v_opp int := 0;
  v_score_a int := (p_state->'score'->>'A')::int;
  v_score_b int := (p_state->'score'->>'B')::int;
  v_meta int := (p_state->>'meta')::int;
  v_next_starter int; v_a int; v_b int; v_fits_l boolean; v_fits_r boolean;
begin
  v_team_pips := jsonb_build_object(
    'A', public.domino_sum_hand(v_hands->0) + public.domino_sum_hand(v_hands->2),
    'B', public.domino_sum_hand(v_hands->1) + public.domino_sum_hand(v_hands->3));
  if p_kind = 'batida' then
    v_winner := case when p_by_seat % 2 = 0 then 'A' else 'B' end;
    v_opp := case when v_winner = 'A'
      then public.domino_sum_hand(v_hands->1) + public.domino_sum_hand(v_hands->3)
      else public.domino_sum_hand(v_hands->0) + public.domino_sum_hand(v_hands->2) end;
    v_a := (p_final_tile->>0)::int; v_b := (p_final_tile->>1)::int;
    v_fits_l := v_a = p_ends_before[1] or v_b = p_ends_before[1];
    v_fits_r := v_a = p_ends_before[2] or v_b = p_ends_before[2];
    if v_a = v_b and v_fits_l and v_fits_r then v_bonus_kind := 'cruzada'; v_bonus := 30;
    elsif v_a <> v_b and v_fits_l and v_fits_r then v_bonus_kind := 'la-e-lo'; v_bonus := 20;
    elsif v_a = v_b then v_bonus_kind := 'carroca'; v_bonus := 10;
    end if;
    v_points := v_opp + v_bonus;
    v_next_starter := p_by_seat;
  else
    if (v_team_pips->>'A')::int = (v_team_pips->>'B')::int then
      v_winner := null; v_points := 0; p_kind := 'anulada';
      v_next_starter := coalesce((p_state->>'handStarterSeat')::int, 0);
    else
      v_winner := case when (v_team_pips->>'A')::int < (v_team_pips->>'B')::int
        then 'A' else 'B' end;
      v_points := abs((v_team_pips->>'A')::int - (v_team_pips->>'B')::int);
      v_next_starter := case
        when v_winner = 'A' and public.domino_sum_hand(v_hands->0)
             <= public.domino_sum_hand(v_hands->2) then 0
        when v_winner = 'A' then 2
        when public.domino_sum_hand(v_hands->1)
             <= public.domino_sum_hand(v_hands->3) then 1
        else 3 end;
    end if;
  end if;
  if v_winner = 'A' then v_score_a := v_score_a + v_points;
  elsif v_winner = 'B' then v_score_b := v_score_b + v_points; end if;
  v_result := jsonb_build_object(
    'kind', p_kind, 'winnerTeam', v_winner, 'points', v_points,
    'bonus', jsonb_build_object('kind', v_bonus_kind, 'points', v_bonus),
    'opponentsPips', v_opp, 'teamPips', v_team_pips, 'bySeat', p_by_seat);
  p_state := jsonb_set(p_state, '{score}',
    jsonb_build_object('A', v_score_a, 'B', v_score_b));
  p_state := jsonb_set(p_state, '{lastResult}', v_result);
  p_state := jsonb_set(p_state, '{nextStarterSeat}', to_jsonb(v_next_starter));
  p_state := jsonb_set(p_state, '{turnSeat}', 'null');
  p_state := jsonb_set(p_state, '{turnEndsAt}', 'null');
  if v_score_a >= v_meta or v_score_b >= v_meta then
    p_state := jsonb_set(p_state, '{status}', '"finished"');
    p_state := jsonb_set(p_state, '{winnerTeam}',
      to_jsonb(case when v_score_a >= v_meta then 'A' else 'B' end));
    p_state := jsonb_set(p_state, '{log}', to_jsonb(
      'Fim de partida: dupla ' || (case when v_score_a >= v_meta then 'A' else 'B' end)
      || ' bateu a meta de ' || v_meta || '.'));
  else
    p_state := jsonb_set(p_state, '{status}', '"hand_end"');
    p_state := jsonb_set(p_state, '{log}', to_jsonb(
      case when p_kind = 'anulada' then 'Mão travada e empatada: anulada, ninguém marca.'
           when p_kind = 'travada' then 'Mão travada: dupla ' || v_winner
             || ' marca ' || v_points || ' pela diferença.'
           else 'Batida da dupla ' || v_winner || ': ' || v_opp
             || ' dos adversários' || case when v_bonus > 0
               then ' + ' || v_bonus || ' de bônus' else '' end
             || ' = ' || v_points || '.' end));
  end if;
  return p_state;
end;
$$;

-- Aplica jogada ou passe já validado quanto à vez. p_tile null = passe.
create or replace function public.domino_apply_move(
  p_state jsonb, p_seat int, p_tile jsonb, p_side text, p_reason text,
  p_actor_kind text)
returns jsonb language plpgsql immutable as $$
declare
  v_hands jsonb := p_state->'hands';
  v_hand jsonb := v_hands->p_seat;
  v_ends int[] := public.domino_ends(p_state);
  v_chain jsonb := coalesce(p_state->'chain', '[]'::jsonb);
  v_new_hand jsonb; v_placed jsonb; v_a int; v_b int; v_passes int;
  v_next int; v_name text := coalesce(p_state->'seats'->p_seat->>'name', 'Jogador');
  v_uid text := p_state->'seats'->p_seat->>'uid';
  v_stats_key text; v_stats jsonb;
begin
  if (p_state->>'status') <> 'playing' then
    raise exception 'A mão não está rolando.';
  end if;
  if (p_state->>'turnSeat')::int <> p_seat then
    raise exception 'Não é a sua vez.';
  end if;
  -- Contabilidade anti-AFK do ouro: só jogada MANUAL do humano
  -- sentado conta como participação; timeout e bot segurando a
  -- cadeira contam como automática. Polling não passa por aqui.
  -- (Exceção mais abaixo descarta o estado local inteiro.)
  if v_uid is not null then
    v_stats_key := case when p_actor_kind = 'manual'
                        then 'manualMoves' else 'autoMoves' end;
    v_stats := coalesce(p_state->v_stats_key, '{}'::jsonb);
    p_state := jsonb_set(p_state, array[v_stats_key],
      jsonb_set(v_stats, array[v_uid],
        to_jsonb(coalesce((v_stats->>v_uid)::int, 0) + 1)));
  end if;
  -- Saída forçada: mesa vazia só aceita a pedra que o servidor
  -- escolheu na distribuição (passar também é recusado abaixo,
  -- porque na mesa vazia sempre há encaixe).
  if jsonb_array_length(v_chain) = 0
     and (p_state->'forcedTile') is not null
     and (p_state->'forcedTile') <> 'null'::jsonb then
    if p_tile is null
       or least((p_tile->>0)::int, (p_tile->>1)::int)
          <> least((p_state->'forcedTile'->>0)::int,
                   (p_state->'forcedTile'->>1)::int)
       or greatest((p_tile->>0)::int, (p_tile->>1)::int)
          <> greatest((p_state->'forcedTile'->>0)::int,
                      (p_state->'forcedTile'->>1)::int) then
      raise exception 'A saída desta mão é forçada: %|%.',
        p_state->'forcedTile'->>0, p_state->'forcedTile'->>1;
    end if;
  end if;
  if p_tile is null then
    if public.domino_hand_has_move(v_hand, v_ends) then
      raise exception 'Você tem encaixe: passar só sem pedra que joga.';
    end if;
    v_passes := coalesce((p_state->>'consecutivePasses')::int, 0) + 1;
    p_state := jsonb_set(p_state, '{consecutivePasses}', to_jsonb(v_passes));
    p_state := jsonb_set(p_state, '{log}',
      to_jsonb(v_name || ' passou (sem encaixe)' || coalesce(p_reason, '') || '.'));
    if v_passes >= 4 then
      return public.domino_close_hand(p_state, 'travada', null, null, v_ends);
    end if;
  else
    if (p_tile->>0) !~ '^[0-6]$' or (p_tile->>1) !~ '^[0-6]$' then
      raise exception 'Pedra inválida.';
    end if;
    v_a := (p_tile->>0)::int; v_b := (p_tile->>1)::int;
    if v_a < 0 or v_a > 6 or v_b < 0 or v_b > 6 then
      raise exception 'Pedra inválida.';
    end if;
    if not exists (select 1 from jsonb_array_elements(v_hand) t
                    where least((t->>0)::int,(t->>1)::int) = least(v_a,v_b)
                      and greatest((t->>0)::int,(t->>1)::int) = greatest(v_a,v_b)) then
      raise exception 'Essa pedra não está na sua mão.';
    end if;
    if v_ends[1] is null then
      v_placed := jsonb_build_object('a', v_a, 'b', v_b, 'bySeat', p_seat);
      v_chain := jsonb_build_array(v_placed);
    elsif p_side = 'left' then
      if v_b = v_ends[1] then
        v_placed := jsonb_build_object('a', v_a, 'b', v_b, 'bySeat', p_seat);
      elsif v_a = v_ends[1] then
        v_placed := jsonb_build_object('a', v_b, 'b', v_a, 'bySeat', p_seat);
      else raise exception 'A pedra não encaixa na ponta de cima.';
      end if;
      v_chain := jsonb_build_array(v_placed) || v_chain;
    elsif p_side = 'right' then
      if v_a = v_ends[2] then
        v_placed := jsonb_build_object('a', v_a, 'b', v_b, 'bySeat', p_seat);
      elsif v_b = v_ends[2] then
        v_placed := jsonb_build_object('a', v_b, 'b', v_a, 'bySeat', p_seat);
      else raise exception 'A pedra não encaixa na ponta de baixo.';
      end if;
      v_chain := v_chain || jsonb_build_array(v_placed);
    else
      raise exception 'Escolha a ponta da jogada.';
    end if;
    select coalesce(jsonb_agg(t), '[]'::jsonb) into v_new_hand
    from jsonb_array_elements(v_hand) t
    where not (least((t->>0)::int,(t->>1)::int) = least(v_a,v_b)
           and greatest((t->>0)::int,(t->>1)::int) = greatest(v_a,v_b));
    v_hands := jsonb_set(v_hands, array[p_seat::text], v_new_hand);
    p_state := jsonb_set(p_state, '{hands}', v_hands);
    p_state := jsonb_set(p_state, '{chain}', v_chain);
    p_state := jsonb_set(p_state, '{forcedTile}', 'null');
    p_state := jsonb_set(p_state, '{consecutivePasses}', '0');
    p_state := jsonb_set(p_state, '{log}', to_jsonb(
      v_name || ' jogou ' || least(v_a,v_b) || '|' || greatest(v_a,v_b)
      || coalesce(p_reason, '') || '.'));
    if jsonb_array_length(v_new_hand) = 0 then
      return public.domino_close_hand(
        p_state, 'batida', p_seat, jsonb_build_array(v_a, v_b), v_ends);
    end if;
  end if;
  v_next := (p_seat + 1) % 4;
  p_state := jsonb_set(p_state, '{turnSeat}', to_jsonb(v_next));
  p_state := jsonb_set(p_state, '{turnEndsAt}',
    to_jsonb(public.domino_now_ms() + 30000));
  p_state := jsonb_set(p_state, '{nextBotAt}',
    to_jsonb(public.domino_now_ms() + 1200));
  return p_state;
end;
$$;

-- Avanço preguiçoso sob lock: convites, fila velha, timeout de 30 s e
-- vez de bot/cadeira assumida. Sem cron; roda em toda RPC da mesa.
create or replace function public.domino_advance(p_state jsonb)
returns jsonb language plpgsql volatile as $$
declare
  v_now bigint := public.domino_now_ms();
  v_guard int := 0; v_turn int; v_seat jsonb; v_pick jsonb; v_ends int[];
  v_invites jsonb; v_queue jsonb;
begin
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
  from jsonb_array_elements(coalesce(p_state->'invites','[]'::jsonb)) i
  where (i->>'expiresAt')::bigint > v_now;
  p_state := jsonb_set(p_state, '{invites}', v_invites);
  select coalesce(jsonb_agg(q), '[]'::jsonb) into v_queue
  from jsonb_array_elements(coalesce(p_state->'queue','[]'::jsonb)) q
  where coalesce((q->>'lastSeen')::bigint, 0) > v_now - 600000;
  p_state := jsonb_set(p_state, '{queue}', v_queue);

  while (p_state->>'status') = 'playing' and v_guard < 40 loop
    v_guard := v_guard + 1;
    v_turn := (p_state->>'turnSeat')::int;
    v_seat := p_state->'seats'->v_turn;
    v_ends := public.domino_ends(p_state);
    if coalesce((v_seat->>'bot')::boolean, false)
       or coalesce((v_seat->>'botControlled')::boolean, false) then
      exit when v_now < coalesce((p_state->>'nextBotAt')::bigint, 0);
      if jsonb_array_length(coalesce(p_state->'chain','[]'::jsonb)) = 0
         and (p_state->'forcedTile') is not null
         and (p_state->'forcedTile') <> 'null'::jsonb then
        v_pick := jsonb_build_object(
          'tile', p_state->'forcedTile', 'side', 'left');
      else
        v_pick := public.domino_bot_pick(p_state->'hands'->v_turn, v_ends);
      end if;
      if v_pick is null then
        p_state := public.domino_apply_move(
          p_state, v_turn, null, null, '', 'bot');
      else
        p_state := public.domino_apply_move(
          p_state, v_turn, v_pick->'tile', v_pick->>'side', '', 'bot');
      end if;
    elsif v_now > coalesce((p_state->>'turnEndsAt')::bigint, 0) then
      -- Timeout de 30 s: o servidor joga/passa pela pessoa; se ela
      -- sumiu (sem sinal há +35 s), o bot assume a cadeira até ela
      -- voltar (janela de reconexão de 3 min antes de a fila herdar).
      if coalesce((v_seat->>'lastSeen')::bigint, 0) < v_now - 35000 then
        p_state := jsonb_set(p_state, array['seats', v_turn::text, 'botControlled'], 'true');
        if (v_seat->'leftAt') is null or (v_seat->'leftAt') = 'null'::jsonb then
          p_state := jsonb_set(p_state, array['seats', v_turn::text, 'leftAt'],
            to_jsonb(v_now));
        end if;
      end if;
      if jsonb_array_length(coalesce(p_state->'chain','[]'::jsonb)) = 0
         and (p_state->'forcedTile') is not null
         and (p_state->'forcedTile') <> 'null'::jsonb then
        v_pick := jsonb_build_object(
          'tile', p_state->'forcedTile', 'side', 'left');
      else
        v_pick := public.domino_bot_pick(p_state->'hands'->v_turn, v_ends);
      end if;
      if v_pick is null then
        p_state := public.domino_apply_move(
          p_state, v_turn, null, null, ' por tempo esgotado', 'timeout');
      else
        p_state := public.domino_apply_move(
          p_state, v_turn, v_pick->'tile', v_pick->>'side',
          ' por tempo esgotado', 'timeout');
      end if;
    else
      exit;
    end if;
    v_now := public.domino_now_ms();
  end loop;
  return p_state;
end;
$$;

-- Substituições entre mãos: fila herda cadeira de quem saiu há +3 min
-- e entra no lugar de bot; sem fila, bot identificado completa.
create or replace function public.domino_substitute(p_state jsonb)
returns jsonb language plpgsql volatile as $$
declare
  v_now bigint := public.domino_now_ms();
  v_seat int; v_s jsonb; v_queue jsonb := coalesce(p_state->'queue','[]'::jsonb);
  v_head jsonb; v_snap jsonb;
begin
  for v_seat in 0..3 loop
    v_s := p_state->'seats'->v_seat;
    if (v_s->>'uid') is not null and (v_s->>'uid') <> 'null'
       and (v_s->'leftAt') is not null and (v_s->'leftAt') <> 'null'::jsonb
       and (v_s->>'leftAt')::bigint < v_now - 180000 then
      if jsonb_array_length(v_queue) > 0 then
        v_head := v_queue->0;
        v_queue := v_queue - 0;
        v_snap := public.domino_snapshot((v_head->>'uid')::bigint);
        p_state := jsonb_set(p_state, array['seats', v_seat::text],
          coalesce(v_snap, public.domino_bot_seat(v_seat)));
      else
        p_state := jsonb_set(p_state, array['seats', v_seat::text],
          public.domino_bot_seat(v_seat));
      end if;
    end if;
  end loop;
  for v_seat in 0..3 loop
    v_s := p_state->'seats'->v_seat;
    if coalesce((v_s->>'bot')::boolean, false)
       and jsonb_array_length(v_queue) > 0 then
      v_head := v_queue->0;
      v_queue := v_queue - 0;
      v_snap := public.domino_snapshot((v_head->>'uid')::bigint);
      p_state := jsonb_set(p_state, array['seats', v_seat::text],
        coalesce(v_snap, public.domino_bot_seat(v_seat)));
    end if;
  end loop;
  p_state := jsonb_set(p_state, '{queue}', v_queue);
  return p_state;
end;
$$;

create or replace function public.domino_humans(p_state jsonb)
returns int language sql immutable as $$
  select count(*)::int from jsonb_array_elements(coalesce(p_state->'seats','[]'::jsonb)) s
  where (s->>'uid') is not null and (s->>'uid') <> 'null';
$$;

-- ============ E. Redação: o que cada aparelho pode ver ============
create or replace function public.domino_redact(
  p_match public.domino_matches, p_actor bigint)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_state jsonb := p_match.state;
  v_status text := v_state->>'status';
  v_my_seat int := null; v_seats jsonb := '[]'::jsonb; v_i int; v_s jsonb;
  v_reveal boolean := v_status in ('hand_end','finished');
  v_cheer_a jsonb := coalesce(v_state->'cheer'->'A', '[]'::jsonb);
  v_cheer_b jsonb := coalesce(v_state->'cheer'->'B', '[]'::jsonb);
  v_audience int; v_invites jsonb; v_room_owner bigint;
  v_my_team int;
begin
  for v_i in 0..3 loop
    if (v_state->'seats'->v_i->>'uid') = p_actor::text then
      v_my_seat := v_i;
    end if;
  end loop;
  v_my_team := case when v_my_seat is null then null else v_my_seat % 2 end;
  select owner_uid into v_room_owner
    from public.rooms where id = p_match.room_id;
  for v_i in 0..3 loop
    v_s := v_state->'seats'->v_i;
    v_seats := v_seats || jsonb_build_array(jsonb_build_object(
      'seat', v_i,
      'uid', v_s->'uid',
      'name', v_s->>'name',
      'bot', coalesce((v_s->>'bot')::boolean, false),
      'botControlled', coalesce((v_s->>'botControlled')::boolean, false),
      'avatarUrl', v_s->'avatarUrl',
      'color', v_s->>'color',
      'petId', v_s->'petId',
      'frameId', v_s->'frameId',
      'handCount', coalesce(jsonb_array_length(v_state->'hands'->v_i), 0),
      -- Revelação só dos ADVERSÁRIOS de quem chamou (parceiro e a
      -- própria mão não revelam); plateia sem dupla vê a mão
      -- encerrada inteira para conferir a conta.
      'revealed', case when v_reveal
                         and (v_my_team is null or v_i % 2 <> v_my_team)
                       then coalesce(v_state->'hands'->v_i, '[]'::jsonb)
                       else null end,
      'connected', coalesce((v_s->>'lastSeen')::bigint, 0)
                     > public.domino_now_ms() - 20000
                   or coalesce((v_s->>'bot')::boolean, false)));
  end loop;
  select count(*)::int into v_audience
  from public.room_members where room_id = p_match.room_id;
  -- Convites: criador e sentado veem todos; convidado vê o seu;
  -- plateia não vê convite alheio.
  select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
  from jsonb_array_elements(coalesce(v_state->'invites','[]'::jsonb)) i
  where (v_state->>'creatorUid') = p_actor::text
     or v_my_seat is not null
     or (i->>'uid') = p_actor::text;
  return jsonb_build_object(
    'matchId', p_match.id::text,
    'roomCode', p_match.room_code,
    'status', v_status,
    'version', p_match.version,
    'meta', (v_state->>'meta')::int,
    'score', v_state->'score',
    'handNumber', coalesce((v_state->>'handNumber')::int, 0),
    'creatorUid', v_state->>'creatorUid',
    'roomOwnerUid', case when v_room_owner is null then null
                         else v_room_owner::text end,
    'isRoomOwner', coalesce(v_room_owner = p_actor, false),
    'matchEpoch', coalesce((v_state->>'matchEpoch')::int, 1),
    'forcedTile', v_state->'forcedTile',
    'openingTile', v_state->'openingTile',
    'myManualMoves', coalesce(
      (v_state->'manualMoves'->>p_actor::text)::int, 0),
    'myAutoMoves', coalesce(
      (v_state->'autoMoves'->>p_actor::text)::int, 0),
    'goldMinManual', 6,
    'myGold', v_state->'goldResults'->p_actor::text,
    'seats', v_seats,
    'queue', coalesce(v_state->'queue', '[]'::jsonb),
    'invites', v_invites,
    'chain', coalesce(v_state->'chain', '[]'::jsonb),
    'sleepCount', coalesce(jsonb_array_length(v_state->'sleep'), 0),
    'turnSeat', v_state->'turnSeat',
    'turnEndsAt', v_state->'turnEndsAt',
    -- A ÚNICA mão que sai do servidor é a de quem chamou.
    'myHand', case when v_my_seat is null then '[]'::jsonb
                   else coalesce(v_state->'hands'->v_my_seat, '[]'::jsonb) end,
    'mySeat', v_my_seat,
    'lastResult', v_state->'lastResult',
    'winnerTeam', v_state->'winnerTeam',
    'cheer', jsonb_build_object(
      'A', jsonb_array_length(v_cheer_a), 'B', jsonb_array_length(v_cheer_b)),
    'myCheer', case
      when v_cheer_a @> jsonb_build_array(p_actor::text) then 'A'
      when v_cheer_b @> jsonb_build_array(p_actor::text) then 'B'
      else null end,
    'audienceCount', v_audience,
    'log', coalesce(v_state->>'log', ''),
    'serverNow', public.domino_now_ms());
end;
$$;


-- Ouro leve adaptado ao estado jsonb.
-- Só fim por meta, uma vez por partida+época+uid: +10 terminar,
-- +5 dupla vencedora. Teto 40/dia Dominó em domino_gold_credits,
-- REGISTRADO pendente (sem coins/diamonds, sem carteira ainda).
-- Anti-AFK: mínimo 6 jogadas manuais E maioria manual das
-- vezadas (manual >= automática); timeout/bot/polling não contam,
-- então abrir a mesa e sumir rende 0. Quem saiu da cadeira
-- (leftAt) no fim também não credita. Cancelada não credita.
-- Ouro pós-091/092: só registra pendente p/ a carteira 094 pagar.
-- Idempotência: PK (match_id, match_epoch, uid) em
-- domino_gold_credits — replay/revanche não registra de novo.
-- Teto: 40/dia de Dominó E 300/dia geral (gold_claims de outras
-- fontes + Dominó), dia America/Sao_Paulo. Advisory locks por uid
-- em ordem fixa (domino-gold depois gold-claims; jogadores em
-- ordem de uid) serializam duas salas terminando juntas e o
-- claim concorrente que tome gold-claims:<uid> (094). Espelho em
-- gold_claims source='domino' ref='<match_id>:<epoch>' na mesma
-- transação: PK torna replay inofensivo e a importação da 094
-- não pode inserir de novo.
create or replace function public.domino_credit_gold(p_match_id uuid)
returns void
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_match public.domino_matches;
  v_state jsonb; v_epoch int;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_rec record; v_manual int; v_auto int; v_eligible boolean;
  v_wanted int; v_allowed int; v_domino_today bigint;
  v_other_today bigint; v_claim_day date;
  v_results jsonb := '{}'::jsonb; v_humans int;
begin
  select * into v_match from public.domino_matches
   where id = p_match_id for update;
  if not found then return; end if;
  v_state := v_match.state;
  if (v_state->>'status') <> 'finished'
     or coalesce((v_state->>'goldCredited')::boolean, false) then
    return;
  end if;
  v_epoch := coalesce((v_state->>'matchEpoch')::int, 1);
  v_humans := public.domino_humans(v_state);
  -- Ordem por uid: locks consultivos sempre na mesma ordem
  -- (duas salas terminando juntas não se travam em deadlock).
  for v_rec in
    select (seat->>'uid')::bigint as uid, (ord - 1)::int as seat_idx,
           seat->'leftAt' as left_at
      from jsonb_array_elements(v_state->'seats')
             with ordinality as t(seat, ord)
     where (seat->>'uid') is not null
       and not coalesce((seat->>'bot')::boolean, false)
     order by (seat->>'uid')::bigint
  loop
    v_manual := coalesce(
      (v_state->'manualMoves'->>v_rec.uid::text)::int, 0);
    v_auto := coalesce(
      (v_state->'autoMoves'->>v_rec.uid::text)::int, 0);
    v_eligible := v_humans >= 2
      and v_manual >= 6 and v_manual >= v_auto
      and (v_rec.left_at is null or v_rec.left_at = 'null'::jsonb);
    v_wanted := case when not v_eligible then 0
      else 10 + case when (v_state->>'winnerTeam')
                          = (case when v_rec.seat_idx % 2 = 0
                                  then 'A' else 'B' end)
                     then 5 else 0 end end;
    v_allowed := 0;
    if exists (select 1 from public.domino_gold_credits
                where match_id = p_match_id and match_epoch = v_epoch
                  and uid = v_rec.uid) then
      -- Replay: devolve o que já foi creditado, sem creditar de novo.
      select credited, wanted, claim_day
        into v_allowed, v_wanted, v_claim_day
        from public.domino_gold_credits
       where match_id = p_match_id and match_epoch = v_epoch
         and uid = v_rec.uid;
    elsif v_wanted > 0 then
      perform pg_advisory_xact_lock(
        hashtextextended('domino-gold:' || v_rec.uid::text, 0));
      perform pg_advisory_xact_lock(
        hashtextextended('gold-claims:' || v_rec.uid::text, 0));
      select coalesce(sum(credited), 0) into v_domino_today
        from public.domino_gold_credits
       where uid = v_rec.uid and claim_day = v_today;
      select coalesce(sum(amount), 0) into v_other_today
        from public.gold_claims
       where uid = v_rec.uid and claim_day = v_today
         and source <> 'domino';
      v_allowed := least(v_wanted,
                         greatest(0, 40 - v_domino_today)::int,
                         greatest(0,
                           300 - v_other_today - v_domino_today)::int);
      -- Perfil sumido = 0 registrado, sem inventar dono do ouro.
      if not exists (select 1 from public.profiles
                      where uid = v_rec.uid) then
        v_allowed := 0;
      end if;
      -- Ledger pendente (PK = idempotência); nenhum saldo é tocado.
      insert into public.domino_gold_credits
        (match_id, match_epoch, uid, wanted, credited,
         manual_moves, claim_day)
      values (p_match_id, v_epoch, v_rec.uid, v_wanted, v_allowed,
              v_manual, v_today)
      on conflict (match_id, match_epoch, uid) do nothing;
      if not found then
        select credited, wanted, claim_day
          into v_allowed, v_wanted, v_claim_day
          from public.domino_gold_credits
         where match_id = p_match_id and match_epoch = v_epoch
           and uid = v_rec.uid;
      else
        v_claim_day := v_today;
      end if;
    else
      insert into public.domino_gold_credits
        (match_id, match_epoch, uid, wanted, credited,
         manual_moves, claim_day)
      values (p_match_id, v_epoch, v_rec.uid, 0, 0, v_manual, v_today)
      on conflict (match_id, match_epoch, uid) do nothing;
      v_claim_day := v_today;
    end if;
    -- Espelho p/ teto geral (mesma transação; PK = idempotência,
    -- replay/concorrência não duplica nem altera o já espelhado).
    insert into public.gold_claims
      (uid, claim_day, source, ref, amount, requested)
    values (v_rec.uid, v_claim_day, 'domino',
            p_match_id::text || ':' || v_epoch::text,
            v_allowed, v_wanted)
    on conflict (uid, claim_day, source, ref) do nothing;
    v_results := jsonb_set(v_results, array[v_rec.uid::text],
      jsonb_build_object('wanted', v_wanted, 'credited', v_allowed,
                         'eligible', v_eligible,
                         'manualMoves', v_manual));
  end loop;
  v_state := jsonb_set(v_state, '{goldCredited}', 'true');
  v_state := jsonb_set(v_state, '{goldResults}', v_results);
  update public.domino_matches
     set state = v_state, version = version + 1, updated_at = now()
   where id = p_match_id;
end;
$$;

-- Persiste estado avançado/alterado subindo a versão uma vez.
-- Se a persistência fecha a partida por meta, credita o ouro na
-- mesma transação (idempotente; replay não credita de novo).
create or replace function public.domino_persist(
  p_match public.domino_matches, p_state jsonb)
returns public.domino_matches
language plpgsql volatile security definer set search_path = public
as $$
declare v_out public.domino_matches;
begin
  update public.domino_matches
     set state = p_state,
         status = p_state->>'status',
         version = version + 1,
         updated_at = now()
   where id = p_match.id
  returning * into v_out;
  if (p_state->>'status') = 'finished'
     and not coalesce((p_state->>'goldCredited')::boolean, false) then
    perform public.domino_credit_gold(v_out.id);
    select * into v_out from public.domino_matches where id = v_out.id;
  end if;
  return v_out;
end;
$$;

-- Carrega a mesa da sala sob lock, avança o relógio e marca presença
-- de quem chamou (sentado/fila). Devolve null se não há mesa.
create or replace function public.domino_load(
  p_room public.rooms, p_actor bigint, p_touch boolean)
returns public.domino_matches
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_match public.domino_matches; v_state jsonb; v_before jsonb;
  v_i int; v_now bigint := public.domino_now_ms();
  v_q jsonb; v_new_queue jsonb; v_resumed boolean;
begin
  select * into v_match from public.domino_matches
   where room_id = p_room.id for update;
  if not found then return null; end if;
  v_before := v_match.state;
  v_state := public.domino_advance(v_match.state);
  if v_state is distinct from v_before then
    v_match := public.domino_persist(v_match, v_state);
    v_state := v_match.state;
  end if;
  if p_touch then
    -- Presença não sobe versão (polling de 2 s não pode invalidar a
    -- versão otimista de quem vai jogar); só retomar cadeira do bot
    -- é mudança de mesa e sobe versão.
    v_resumed := false;
    for v_i in 0..3 loop
      if (v_state->'seats'->v_i->>'uid') = p_actor::text then
        if coalesce((v_state->'seats'->v_i->>'botControlled')::boolean, false)
           or (v_state->'seats'->v_i->'leftAt') <> 'null'::jsonb then
          v_resumed := true;
        end if;
        if coalesce((v_state->'seats'->v_i->>'lastSeen')::bigint, 0)
             < v_now - 10000 or v_resumed then
          v_state := jsonb_set(v_state, array['seats', v_i::text, 'lastSeen'],
            to_jsonb(v_now));
        end if;
        v_state := jsonb_set(v_state, array['seats', v_i::text, 'botControlled'],
          'false');
        v_state := jsonb_set(v_state, array['seats', v_i::text, 'leftAt'], 'null');
      end if;
    end loop;
    v_new_queue := '[]'::jsonb;
    for v_q in select value from jsonb_array_elements(
                 coalesce(v_state->'queue','[]'::jsonb)) loop
      if (v_q->>'uid') = p_actor::text
         and coalesce((v_q->>'lastSeen')::bigint, 0) < v_now - 10000 then
        v_q := jsonb_set(v_q, '{lastSeen}', to_jsonb(v_now));
      end if;
      v_new_queue := v_new_queue || jsonb_build_array(v_q);
    end loop;
    v_state := jsonb_set(v_state, '{queue}', v_new_queue);
    if v_resumed then
      v_match := public.domino_persist(v_match, v_state);
    elsif v_state is distinct from v_match.state then
      update public.domino_matches
         set state = v_state, updated_at = now()
       where id = v_match.id
      returning * into v_match;
    end if;
  end if;
  return v_match;
end;
$$;

-- ============ F. RPCs do cliente (authenticated, sessão verificada) ============
create or replace function public.domino_state(p_room_code text)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare v_actor bigint := public.domino_require_actor();
        v_room public.rooms; v_match public.domino_matches;
begin
  v_room := public.domino_room_by_code(p_room_code);
  perform public.domino_require_member(v_room, v_actor);
  v_match := public.domino_load(v_room, v_actor, true);
  if v_match is null then return null; end if;
  return public.domino_redact(v_match, v_actor);
end;
$$;

create or replace function public.domino_create(
  p_room_code text, p_meta int, p_action_id text)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_actor bigint := public.domino_require_actor();
  v_room public.rooms; v_match public.domino_matches; v_state jsonb;
  v_existing public.domino_actions; v_epoch int := 1;
begin
  if p_meta not in (50, 100) then
    raise exception 'Meta do Dominó é 50 (rápida) ou 100.';
  end if;
  if p_action_id is null or length(p_action_id) < 8 or length(p_action_id) > 80 then
    raise exception 'Ação inválida.';
  end if;
  v_room := public.domino_room_by_code(p_room_code);
  perform public.domino_require_member(v_room, v_actor);
  -- Meta é do dono da sala (proposta 93): só ele abre a mesa e
  -- escolhe 50/100. Quem não é dono entra na mesa que ele abrir.
  if v_room.owner_uid <> v_actor then
    raise exception 'Só o dono da sala abre a mesa de Dominó e escolhe a meta.';
  end if;
  v_match := public.domino_load(v_room, v_actor, true);
  if v_match is not null then
    select * into v_existing from public.domino_actions
     where match_id = v_match.id and action_id = p_action_id;
    if found and v_existing.actor_uid = v_actor then
      return public.domino_redact(v_match, v_actor);  -- replay
    end if;
    if (v_match.state->>'status') in ('lobby','playing','hand_end')
       and v_match.updated_at > now() - interval '30 minutes' then
      raise exception 'Já há uma mesa de Dominó nesta sala. Entre nela.';
    end if;
    -- Reusa a linha da sala com época nova: histórico de ações e
    -- auditoria de ouro da partida anterior ficam, e a
    -- idempotência do ouro separa por época.
    v_epoch := coalesce((v_match.state->>'matchEpoch')::int, 1) + 1;
  end if;
  v_state := jsonb_build_object(
    'status', 'lobby', 'meta', p_meta, 'matchEpoch', v_epoch,
    'score', jsonb_build_object('A', 0, 'B', 0),
    'handNumber', 0, 'creatorUid', v_actor::text,
    'manualMoves', '{}'::jsonb, 'autoMoves', '{}'::jsonb,
    'goldCredited', false, 'goldResults', '{}'::jsonb,
    'forcedTile', null, 'openingTile', null,
    'seats', jsonb_build_array(
      public.domino_snapshot(v_actor),
      public.domino_empty_seat(), public.domino_empty_seat(),
      public.domino_empty_seat()),
    'queue', '[]'::jsonb, 'invites', '[]'::jsonb,
    'hands', jsonb_build_array('[]'::jsonb,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb),
    'sleep', '[]'::jsonb, 'chain', '[]'::jsonb,
    'turnSeat', null, 'turnEndsAt', null, 'nextBotAt', null,
    'consecutivePasses', 0, 'handStarterSeat', null, 'nextStarterSeat', null,
    'lastResult', null, 'winnerTeam', null,
    'cheer', jsonb_build_object('A', '[]'::jsonb, 'B', '[]'::jsonb),
    'log', 'Mesa aberta pelo dono da sala. Meta ' || p_meta
      || ', sem aposta. Faltam 3 cadeiras.');
  if v_match is null then
    insert into public.domino_matches (room_id, room_code, status, version, state)
    values (v_room.id, v_room.code, 'lobby', 1, v_state)
    returning * into v_match;
  else
    update public.domino_matches
       set state = v_state, status = 'lobby',
           version = version + 1, updated_at = now()
     where id = v_match.id
    returning * into v_match;
  end if;
  insert into public.domino_actions (match_id, action_id, actor_uid, kind, version_after)
  values (v_match.id, p_action_id, v_actor, 'create', v_match.version);
  return public.domino_redact(v_match, v_actor);
end;
$$;

create or replace function public.domino_act(
  p_room_code text, p_action text, p_payload jsonb,
  p_action_id text, p_expected_version bigint)
returns jsonb
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_actor bigint := public.domino_require_actor();
  v_room public.rooms; v_match public.domino_matches; v_state jsonb;
  v_existing public.domino_actions; v_status text; v_my_seat int := null;
  v_i int; v_now bigint := public.domino_now_ms(); v_snap jsonb;
  v_free_seat int; v_reserved int[]; v_queue jsonb; v_invites jsonb;
  v_target bigint; v_team text; v_cheer jsonb; v_tile jsonb;
begin
  if p_action_id is null or length(p_action_id) < 8 or length(p_action_id) > 80 then
    raise exception 'Ação inválida.';
  end if;
  if p_action not in ('join','leave','queue','unqueue','invite','accept_invite',
      'decline_invite','start','next_hand','play','pass','cheer','cancel',
      'rematch') then
    raise exception 'Ação de Dominó desconhecida.';
  end if;
  v_room := public.domino_room_by_code(p_room_code);
  perform public.domino_require_member(v_room, v_actor);
  v_match := public.domino_load(v_room, v_actor, true);
  if v_match is null then
    raise exception 'Não há mesa de Dominó nesta sala agora.';
  end if;
  -- Replay: mesmo action_id do mesmo ator devolve a mesa atual sem
  -- reaplicar (toque duplo/retry não joga duas vezes).
  select * into v_existing from public.domino_actions
   where match_id = v_match.id and action_id = p_action_id;
  if found then
    if v_existing.actor_uid <> v_actor then
      raise exception 'Ação inválida.';
    end if;
    return public.domino_redact(v_match, v_actor);
  end if;
  if p_expected_version is not null
     and p_expected_version <> v_match.version
     and p_action in ('play','pass','start','next_hand','rematch') then
    raise exception 'A mesa mudou agora há pouco. Confira e tente de novo.';
  end if;
  if (select count(*) from public.domino_actions
       where actor_uid = v_actor and created_at > now() - interval '1 minute') >= 90 then
    raise exception 'Muitas ações seguidas. Respire um instante.';
  end if;

  v_state := v_match.state;
  v_status := v_state->>'status';
  for v_i in 0..3 loop
    if (v_state->'seats'->v_i->>'uid') = v_actor::text then v_my_seat := v_i; end if;
  end loop;
  v_queue := coalesce(v_state->'queue', '[]'::jsonb);
  v_invites := coalesce(v_state->'invites', '[]'::jsonb);

  if p_action = 'join' or p_action = 'queue' then
    if v_status in ('finished','cancelled') then
      raise exception 'Essa partida acabou. Abra uma nova mesa.';
    end if;
    if v_my_seat is not null then
      null;  -- já sentado: reconexão tratada no load
    elsif exists (select 1 from jsonb_array_elements(v_queue) q
                   where (q->>'uid') = v_actor::text) then
      null;  -- já na fila
    else
      select coalesce(array_agg((i->>'seat')::int), '{}') into v_reserved
      from jsonb_array_elements(v_invites) i
      where (i->>'uid') <> v_actor::text;
      v_free_seat := null;
      -- Fluxo Gabriel: descer numa cadeira vaga é voluntário e a
      -- cadeira tocada é a cadeira ocupada (payload seat 0..3).
      -- Se ela acabou de ser ocupada/reservada, recusa honesta em
      -- vez de sentar a pessoa noutra cadeira sem ela escolher.
      if p_action = 'join' and (p_payload->>'seat') is not null then
        if (p_payload->>'seat') !~ '^[0-3]$' then
          raise exception 'Cadeira inválida.';
        end if;
        v_free_seat := (p_payload->>'seat')::int;
        if v_status not in ('lobby','hand_end')
           or ((v_state->'seats'->v_free_seat->>'uid') is not null)
           or (v_free_seat = any (v_reserved)) then
          raise exception 'Essa cadeira acabou de ser ocupada. Escolha outra cadeira vaga.';
        end if;
      elsif v_status in ('lobby','hand_end') then
        for v_i in 0..3 loop
          if v_free_seat is null
             and ((v_state->'seats'->v_i->>'uid') is null)
             and not (v_i = any (v_reserved)) then
            v_free_seat := v_i;
          end if;
        end loop;
        -- Entre mãos, fila/humano novo também herda cadeira de bot.
        if v_free_seat is null and v_status = 'hand_end' then
          for v_i in 0..3 loop
            if v_free_seat is null
               and coalesce((v_state->'seats'->v_i->>'bot')::boolean, false) then
              v_free_seat := v_i;
            end if;
          end loop;
        end if;
      end if;
      if v_free_seat is not null and p_action = 'join' then
        v_state := jsonb_set(v_state, array['seats', v_free_seat::text],
          public.domino_snapshot(v_actor));
        v_state := jsonb_set(v_state, '{log}', to_jsonb(
          (public.domino_snapshot(v_actor)->>'name') || ' sentou na mesa.'));
      else
        if jsonb_array_length(v_queue) >= 50 then
          raise exception 'A fila da mesa está cheia agora.';
        end if;
        v_snap := public.domino_snapshot(v_actor);
        v_queue := v_queue || jsonb_build_array(jsonb_build_object(
          'uid', v_actor::text, 'name', v_snap->>'name',
          'joinedAt', v_now, 'lastSeen', v_now));
        v_state := jsonb_set(v_state, '{queue}', v_queue);
        v_state := jsonb_set(v_state, '{log}', to_jsonb(
          (v_snap->>'name') || ' entrou na fila da próxima mão.'));
      end if;
    end if;

  elsif p_action = 'unqueue' then
    select coalesce(jsonb_agg(q), '[]'::jsonb) into v_queue
    from jsonb_array_elements(v_queue) q where (q->>'uid') <> v_actor::text;
    v_state := jsonb_set(v_state, '{queue}', v_queue);

  elsif p_action = 'leave' then
    select coalesce(jsonb_agg(q), '[]'::jsonb) into v_queue
    from jsonb_array_elements(v_queue) q where (q->>'uid') <> v_actor::text;
    v_state := jsonb_set(v_state, '{queue}', v_queue);
    if v_my_seat is not null then
      if v_status = 'lobby' then
        v_state := jsonb_set(v_state, array['seats', v_my_seat::text],
          public.domino_empty_seat());
        if (v_state->>'creatorUid') = v_actor::text then
          -- Dono/criador saiu do lobby: a mesa fecha (a meta é
          -- dele; não transfere para outro jogador).
          v_state := jsonb_set(v_state, '{status}', '"cancelled"');
          v_state := jsonb_set(v_state, '{log}',
            '"Mesa fechada: o dono da sala saiu do lobby."');
        end if;
      else
        -- No meio da mão a cadeira fica guardada por 3 min com o bot
        -- jogando; depois a fila herda entre mãos.
        v_state := jsonb_set(v_state, array['seats', v_my_seat::text, 'leftAt'],
          to_jsonb(v_now));
        v_state := jsonb_set(v_state,
          array['seats', v_my_seat::text, 'botControlled'], 'true');
        v_state := jsonb_set(v_state, '{nextBotAt}', to_jsonb(v_now + 1200));
        v_state := jsonb_set(v_state, '{log}', to_jsonb(
          (v_state->'seats'->v_my_seat->>'name')
          || ' saiu; o bot segura a cadeira por até 3 minutos.'));
      end if;
    end if;

  elsif p_action = 'invite' then
    if v_status <> 'lobby' then
      raise exception 'Convite só no lobby, antes de começar.';
    end if;
    -- Convite é opção do dono da sala (ninguém é obrigado a
    -- convidar; desce quem quer na cadeira vaga). O convidado
    -- aceita e desce na cadeira reservada, ou recusa e assiste.
    if (v_state->>'creatorUid') <> v_actor::text then
      raise exception 'Só o dono da sala convida para a mesa. Quem quiser, desce numa cadeira vaga.';
    end if;
    begin
      v_target := (p_payload->>'uid')::bigint;
    exception when others then
      raise exception 'Convite inválido.';
    end;
    if v_target is null or v_target = v_actor then
      raise exception 'Convite inválido.';
    end if;
    perform public.domino_require_member(v_room, v_target);
    if exists (select 1 from jsonb_array_elements(v_state->'seats') s
                where (s->>'uid') = v_target::text) then
      raise exception 'Essa pessoa já está na mesa.';
    end if;
    select coalesce(array_agg((i->>'seat')::int), '{}') into v_reserved
    from jsonb_array_elements(v_invites) i;
    v_free_seat := null;
    for v_i in 0..3 loop
      if v_free_seat is null
         and ((v_state->'seats'->v_i->>'uid') is null)
         and not (v_i = any (v_reserved)) then
        v_free_seat := v_i;
      end if;
    end loop;
    if v_free_seat is null then
      raise exception 'A mesa já está cheia ou reservada.';
    end if;
    select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
    from jsonb_array_elements(v_invites) i where (i->>'uid') <> v_target::text;
    v_snap := public.domino_snapshot(v_target);
    if v_snap is null then raise exception 'Pessoa não encontrada.'; end if;
    v_invites := v_invites || jsonb_build_array(jsonb_build_object(
      'uid', v_target::text, 'name', v_snap->>'name', 'seat', v_free_seat,
      'expiresAt', v_now + 30000));
    v_state := jsonb_set(v_state, '{invites}', v_invites);
    v_state := jsonb_set(v_state, '{log}', to_jsonb(
      (v_snap->>'name') || ' foi convidado(a); vale por 30 segundos.'));

  elsif p_action = 'accept_invite' then
    select (i->>'seat')::int into v_free_seat
    from jsonb_array_elements(v_invites) i
    where (i->>'uid') = v_actor::text and (i->>'expiresAt')::bigint > v_now;
    if v_free_seat is null then
      raise exception 'Esse convite venceu ou não existe mais.';
    end if;
    if (v_state->'seats'->v_free_seat->>'uid') is not null then
      raise exception 'A cadeira do convite já foi ocupada.';
    end if;
    v_state := jsonb_set(v_state, array['seats', v_free_seat::text],
      public.domino_snapshot(v_actor));
    select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
    from jsonb_array_elements(v_invites) i where (i->>'uid') <> v_actor::text;
    v_state := jsonb_set(v_state, '{invites}', v_invites);
    select coalesce(jsonb_agg(q), '[]'::jsonb) into v_queue
    from jsonb_array_elements(v_queue) q where (q->>'uid') <> v_actor::text;
    v_state := jsonb_set(v_state, '{queue}', v_queue);

  elsif p_action = 'decline_invite' then
    select coalesce(jsonb_agg(i), '[]'::jsonb) into v_invites
    from jsonb_array_elements(v_invites) i where (i->>'uid') <> v_actor::text;
    v_state := jsonb_set(v_state, '{invites}', v_invites);

  elsif p_action = 'start' then
    if v_status <> 'lobby' then raise exception 'A partida já começou.'; end if;
    -- Começa o dono/criador; se ele não está sentado (revanche
    -- pedida por sentado sem o dono na mesa), qualquer sentado
    -- começa — a meta já foi travada pelo dono na abertura.
    if (v_state->>'creatorUid') <> v_actor::text
       and not (v_my_seat is not null and not exists (
         select 1 from jsonb_array_elements(v_state->'seats') st
          where (st->>'uid') = (v_state->>'creatorUid'))) then
      raise exception 'Só o dono da sala começa a partida.';
    end if;
    if public.domino_humans(v_state) < 2 then
      raise exception 'Dominó em duplas precisa de no mínimo 2 humanos na mesa.';
    end if;
    for v_i in 0..3 loop
      if (v_state->'seats'->v_i->>'uid') is null then
        v_state := jsonb_set(v_state, array['seats', v_i::text],
          public.domino_bot_seat(v_i));
      end if;
    end loop;
    v_state := jsonb_set(v_state, '{invites}', '[]'::jsonb);
    v_state := public.domino_deal(v_state);

  elsif p_action = 'next_hand' then
    if v_status <> 'hand_end' then
      raise exception 'A próxima mão só abre no fim da mão atual.';
    end if;
    if v_my_seat is null then
      raise exception 'Só quem está sentado na mesa abre a próxima mão.';
    end if;
    v_state := public.domino_substitute(v_state);
    if public.domino_humans(v_state) < 2 then
      raise exception 'Falta gente: a próxima mão precisa de no mínimo 2 humanos. A fila entra entre mãos.';
    end if;
    for v_i in 0..3 loop
      if (v_state->'seats'->v_i->>'uid') is null
         and not coalesce((v_state->'seats'->v_i->>'bot')::boolean, false) then
        v_state := jsonb_set(v_state, array['seats', v_i::text],
          public.domino_bot_seat(v_i));
      end if;
    end loop;
    v_state := public.domino_deal(v_state);

  elsif p_action = 'play' then
    if v_my_seat is null then raise exception 'Você não está sentado nesta mesa.'; end if;
    v_tile := p_payload->'tile';
    if v_tile is null or jsonb_typeof(v_tile) <> 'array'
       or jsonb_array_length(v_tile) <> 2 then
      raise exception 'Escolha uma pedra da sua mão.';
    end if;
    v_state := public.domino_apply_move(
      v_state, v_my_seat, v_tile, p_payload->>'side', '', 'manual');

  elsif p_action = 'pass' then
    if v_my_seat is null then raise exception 'Você não está sentado nesta mesa.'; end if;
    v_state := public.domino_apply_move(
      v_state, v_my_seat, null, null, '', 'manual');

  elsif p_action = 'cheer' then
    v_team := p_payload->>'team';
    if v_team not in ('A','B') then raise exception 'Escolha a dupla da torcida.'; end if;
    if v_my_seat is not null then
      raise exception 'Quem está jogando não torce contra a própria mesa.';
    end if;
    if v_status = 'playing' then
      raise exception 'Torcida troca só entre mãos. É grátis e sem prêmio.';
    end if;
    v_cheer := coalesce(v_state->'cheer',
      jsonb_build_object('A','[]'::jsonb,'B','[]'::jsonb));
    select coalesce(jsonb_agg(u), '[]'::jsonb) into v_queue
    from jsonb_array_elements(v_cheer->'A') u where (u #>> '{}') <> v_actor::text;
    v_cheer := jsonb_set(v_cheer, '{A}', v_queue);
    select coalesce(jsonb_agg(u), '[]'::jsonb) into v_queue
    from jsonb_array_elements(v_cheer->'B') u where (u #>> '{}') <> v_actor::text;
    v_cheer := jsonb_set(v_cheer, '{B}', v_queue);
    v_cheer := jsonb_set(v_cheer, array[v_team],
      (v_cheer->v_team) || jsonb_build_array(v_actor::text));
    v_state := jsonb_set(v_state, '{cheer}', v_cheer);

  elsif p_action = 'rematch' then
    -- Revanche (UI do B, autorização nova): só quem está SENTADO
    -- pede, só depois do fim por meta. Placar zera, duplas ficam,
    -- bots viram cadeira livre (fila/gente pode entrar no lobby) e
    -- a época sobe para o ouro da revanche não colidir com o da
    -- partida anterior. A meta só muda se quem pede é o dono da
    -- sala; sentado que não é dono mantém a meta anterior.
    if v_status <> 'finished' then
      raise exception 'Revanche só depois que a partida termina.';
    end if;
    if v_my_seat is null then
      raise exception 'Só quem está sentado na mesa pede revanche.';
    end if;
    if v_room.owner_uid = v_actor then
      if coalesce(p_payload->>'meta', '') not in ('50', '100') then
        raise exception 'Meta do Dominó é 50 (rápida) ou 100.';
      end if;
      v_state := jsonb_set(v_state, '{meta}',
        to_jsonb((p_payload->>'meta')::int));
    end if;
    for v_i in 0..3 loop
      if coalesce((v_state->'seats'->v_i->>'bot')::boolean, false) then
        v_state := jsonb_set(v_state, array['seats', v_i::text],
          public.domino_empty_seat());
      else
        v_state := jsonb_set(v_state,
          array['seats', v_i::text, 'botControlled'], 'false');
        v_state := jsonb_set(v_state,
          array['seats', v_i::text, 'leftAt'], 'null');
        v_state := jsonb_set(v_state,
          array['seats', v_i::text, 'timeoutStreak'], '0');
      end if;
    end loop;
    v_state := jsonb_set(v_state, '{status}', '"lobby"');
    v_state := jsonb_set(v_state, '{score}',
      jsonb_build_object('A', 0, 'B', 0));
    v_state := jsonb_set(v_state, '{handNumber}', '0');
    v_state := jsonb_set(v_state, '{matchEpoch}',
      to_jsonb(coalesce((v_state->>'matchEpoch')::int, 1) + 1));
    v_state := jsonb_set(v_state, '{hands}',
      jsonb_build_array('[]'::jsonb,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb));
    v_state := jsonb_set(v_state, '{sleep}', '[]'::jsonb);
    v_state := jsonb_set(v_state, '{chain}', '[]'::jsonb);
    v_state := jsonb_set(v_state, '{turnSeat}', 'null');
    v_state := jsonb_set(v_state, '{turnEndsAt}', 'null');
    v_state := jsonb_set(v_state, '{forcedTile}', 'null');
    v_state := jsonb_set(v_state, '{openingTile}', 'null');
    v_state := jsonb_set(v_state, '{consecutivePasses}', '0');
    v_state := jsonb_set(v_state, '{lastResult}', 'null');
    v_state := jsonb_set(v_state, '{winnerTeam}', 'null');
    v_state := jsonb_set(v_state, '{invites}', '[]'::jsonb);
    v_state := jsonb_set(v_state, '{manualMoves}', '{}'::jsonb);
    v_state := jsonb_set(v_state, '{autoMoves}', '{}'::jsonb);
    v_state := jsonb_set(v_state, '{goldCredited}', 'false');
    v_state := jsonb_set(v_state, '{goldResults}', '{}'::jsonb);
    v_state := jsonb_set(v_state, '{cheer}',
      jsonb_build_object('A', '[]'::jsonb, 'B', '[]'::jsonb));
    v_state := jsonb_set(v_state, '{log}', to_jsonb(
      'Revanche: placar zerado, mesmas duplas, meta '
      || (v_state->>'meta') || '. O dono começa quando estiver pronto.'));

  elsif p_action = 'cancel' then
    if (v_state->>'creatorUid') <> v_actor::text
       and v_room.owner_uid <> v_actor then
      raise exception 'Só o dono da sala fecha a mesa.';
    end if;
    if v_status = 'playing' then
      raise exception 'No meio da mão a mesa não fecha; termine a mão.';
    end if;
    v_state := jsonb_set(v_state, '{status}', '"cancelled"');
    v_state := jsonb_set(v_state, '{log}', '"Mesa de Dominó fechada."');
  end if;

  v_match := public.domino_persist(v_match, v_state);
  insert into public.domino_actions (match_id, action_id, actor_uid, kind, version_after)
  values (v_match.id, p_action_id, v_actor, p_action, v_match.version);
  -- Depois da ação, bot da vez anda no próximo polling (1,2 s).
  return public.domino_redact(v_match, v_actor);
end;
$$;

-- Festa/Jogos: só sala pública sem senha, mesa fresca. Sem mão, sem
-- nome de jogador: só contagem para o selo rolando/Falta 1.
create or replace function public.domino_festa_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare v_actor bigint := public.domino_require_actor(); v_out jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x."updatedAt" desc), '[]'::jsonb)
    into v_out
  from (
    select r.code as "roomCode",
           m.state->>'status' as status,
           public.domino_humans(m.state) as humans,
           (select count(*)::int from jsonb_array_elements(m.state->'seats') s
             where (s->>'uid') is not null) as "seatsFilled",
           greatest(0, 4 - (select count(*)::int
             from jsonb_array_elements(m.state->'seats') s
             where (s->>'uid') is not null)) as missing,
           (m.state->>'meta')::int as meta,
           m.state->'score' as score,
           m.updated_at as "updatedAt"
    from public.domino_matches m
    join public.rooms r on r.id = m.room_id
    where r.is_public is true
      and coalesce(r.has_password, false) is false
      and (r.banned_until is null or r.banned_until <= now())
      and (m.state->>'status') in ('lobby','playing','hand_end')
      and m.updated_at > now() - interval '15 minutes'
      and public.domino_humans(m.state) >= 1
    order by m.updated_at desc
    limit 100
  ) x;
  return v_out;
end;
$$;

-- ============ G. Grants: só as RPCs, só authenticated ============
revoke all on function public.domino_now_ms() from public, anon, authenticated;
revoke all on function public.domino_require_actor() from public, anon, authenticated;
revoke all on function public.domino_room_by_code(text) from public, anon, authenticated;
revoke all on function public.domino_require_member(public.rooms, bigint) from public, anon, authenticated;
revoke all on function public.domino_snapshot(bigint) from public, anon, authenticated;
revoke all on function public.domino_bot_seat(int) from public, anon, authenticated;
revoke all on function public.domino_empty_seat() from public, anon, authenticated;
revoke all on function public.domino_ends(jsonb) from public, anon, authenticated;
revoke all on function public.domino_hand_has_move(jsonb, int[]) from public, anon, authenticated;
revoke all on function public.domino_bot_pick(jsonb, int[]) from public, anon, authenticated;
revoke all on function public.domino_sum_hand(jsonb) from public, anon, authenticated;
revoke all on function public.domino_deal(jsonb) from public, anon, authenticated;
revoke all on function public.domino_close_hand(jsonb, text, int, jsonb, int[]) from public, anon, authenticated;
revoke all on function public.domino_apply_move(jsonb, int, jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.domino_credit_gold(uuid) from public, anon, authenticated;
revoke all on function public.domino_advance(jsonb) from public, anon, authenticated;
revoke all on function public.domino_substitute(jsonb) from public, anon, authenticated;
revoke all on function public.domino_humans(jsonb) from public, anon, authenticated;
revoke all on function public.domino_redact(public.domino_matches, bigint) from public, anon, authenticated;
revoke all on function public.domino_persist(public.domino_matches, jsonb) from public, anon, authenticated;
revoke all on function public.domino_load(public.rooms, bigint, boolean) from public, anon, authenticated;
revoke all on function public.domino_state(text) from public, anon;
revoke all on function public.domino_create(text, int, text) from public, anon;
revoke all on function public.domino_act(text, text, jsonb, text, bigint) from public, anon;
revoke all on function public.domino_festa_list() from public, anon;
grant execute on function public.domino_state(text) to authenticated;
grant execute on function public.domino_create(text, int, text) to authenticated;
grant execute on function public.domino_act(text, text, jsonb, text, bigint) to authenticated;
grant execute on function public.domino_festa_list() to authenticated;

-- ============ H. Pós-condições (abortam a transação se falhar) ============
do $$
declare v_bad text;
begin
  select string_agg(t, ', ' order by t) into v_bad
    from unnest(array['domino_matches','domino_actions',
      'domino_gold_credits']) as t
   where to_regclass('public.' || t) is null
      or not (select relrowsecurity from pg_class
               where oid = ('public.' || t)::regclass)
      or exists (select 1 from pg_policies
                  where schemaname = 'public' and tablename = t)
      or has_table_privilege('anon', 'public.' || t, 'select')
      or has_table_privilege('authenticated', 'public.' || t, 'select')
      or has_table_privilege('authenticated', 'public.' || t, 'insert')
      or has_table_privilege('authenticated', 'public.' || t, 'update')
      or has_table_privilege('authenticated', 'public.' || t, 'delete');
  if v_bad is not null then
    raise exception '090 pós-condição: tabela Dominó aberta/ausente: %.', v_bad;
  end if;
  select string_agg(sig, ', ' order by sig) into v_bad
    from unnest(array[
      'public.domino_state(text)',
      'public.domino_create(text,integer,text)',
      'public.domino_act(text,text,jsonb,text,bigint)',
      'public.domino_festa_list()']) as sig
   where to_regprocedure(sig) is null
      or has_function_privilege('anon', to_regprocedure(sig), 'execute')
      or not has_function_privilege('authenticated',
                                    to_regprocedure(sig), 'execute');
  if v_bad is not null then
    raise exception '090 pós-condição: RPC Dominó com grant errado: %.', v_bad;
  end if;
  select string_agg(sig, ', ' order by sig) into v_bad
    from unnest(array[
      'public.domino_credit_gold(uuid)',
      'public.domino_require_actor()',
      'public.domino_snapshot(bigint)',
      'public.domino_redact(public.domino_matches,bigint)']) as sig
   where has_function_privilege('authenticated',
                                to_regprocedure(sig), 'execute')
      or has_function_privilege('anon', to_regprocedure(sig), 'execute');
  if v_bad is not null then
    raise exception '090 pós-condição: helper Dominó executável pelo cliente: %.', v_bad;
  end if;
  -- Nenhuma carteira/coluna de saldo nasceu aqui (094 importa o
  -- ledger pendente; coluna coins/diamonds faria a 094 abortar).
  -- gold_claims coexiste fechada (RLS, sem policy, sem grant).
  if to_regclass('public.wallets') is not null
     or to_regclass('public.wallet_ledger') is not null then
    raise exception '090 pós-condição: carteira sintética nasceu.';
  end if;
  if to_regclass('public.gold_claims') is null
     or not (select relrowsecurity from pg_class
              where oid = 'public.gold_claims'::regclass)
     or exists (select 1 from pg_policies
                 where schemaname = 'public'
                   and tablename = 'gold_claims')
     or has_table_privilege('anon', 'public.gold_claims', 'select')
     or has_table_privilege('authenticated',
                            'public.gold_claims', 'select')
     or has_table_privilege('authenticated',
                            'public.gold_claims', 'insert')
     or has_table_privilege('authenticated',
                            'public.gold_claims', 'update')
     or has_table_privilege('authenticated',
                            'public.gold_claims', 'delete') then
    raise exception '090 pós-condição: gold_claims ausente ou aberta.';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'profiles'
                and column_name in ('coins','diamonds')) then
    raise exception '090 pós-condição: coluna de saldo nasceu em profiles.';
  end if;
end;
$$;

comment on function public.domino_create(text, int, text) is
  '090 Dominó em duplas pós-091/092: dono abre a mesa, meta 50/100, sem aposta.';
comment on function public.domino_credit_gold(uuid) is
  '090: ouro pendente em domino_gold_credits (094 paga sem reinserir gold_claims), espelho source=domino em gold_claims, tetos 40/dia Dominó e 300/dia geral, idempotente por partida+época+uid.';

commit;
