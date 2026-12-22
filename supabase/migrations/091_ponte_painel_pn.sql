-- Fallou — ponte 091 (painel /pn pós-087/086/089). NÃO APLICADA.
-- Reconcilia SÓ o painel, extraído das migrações locais sem rodar a
-- cadeia 061–079 crua (bloqueada pós-087; criaria overload/regressão):
--   anúncios globais (069 tabela + 070 endurecimento), auditoria +
--   registro (069), snapshot saldo/posse/baú (069), busca do painel
--   (081 + helper da 066), entrega v2 idempotente com autoenvio só
--   UID 1 (069+081) e fecha a v1, decisão de denúncia (069),
--   feedback/WhatsApp (077), banir/desbanir só a sala (074, sem
--   legacy/ID numérico/join — já são da 086), reset de UID antigo
--   (084). Fora de escopo de propósito: sala privada/PIN, upload,
--   login/sessões, voz/PeerJS, Dominó (090), leitura de sala
--   (063/064), economia com prova (065/072/073), mochila (071),
--   capa/anúncio de sala (076), stories (078), atividade (079).
--
-- Hierarquia em toda RPC: sessão verificada sempre
-- (falou_verified_actor_uid: e-mail confirmado + vínculo + sem
-- banimento + painel não revogado; ator 1 só pelo dono confirmado).
-- Painel completo UID 1–3; staff UID 4–50 só registra foto/Momento
-- (record_action) — nenhuma outra RPC desta ponte aceita 4–50.
-- Cristais e Moldura Oficial/Selo Oficial só UID 1. Autoenvio só
-- UID 1; alvo UID 1–3 só o UID 1 envia/decide/bane sala. Sala do
-- UID 1 nunca é banida/desbanida; UID 1 nunca é punido por denúncia.
-- Oficial/DM não é tocado: a 089 continua valendo (anúncio global
-- de UID 2/3 assina como equipe, nunca como Fallou Oficial).
--
-- Correções sobre as fontes (não é cópia crua):
--  * 077 lia p.name (coluna inexistente) -> p.display_name.
--  * 074/084 comparavam e-mail do dono fixo no código ->
--    falou_is_verified_owner() da 087 (e-mail não se repete aqui).
--  * 069/084 não revogavam acesso direto às tabelas novas; com os
--    default privileges do Supabase, anon/authenticated leriam
--    auditoria/UIDs aposentados direto. Aqui: revoke + RLS sem
--    política em toda tabela nova.
--  * Auditoria no servidor também em ban/unban de sala e
--    status/WhatsApp de feedback (antes dependia do cliente chamar
--    record_action; número de WhatsApp nunca entra no Registro).
--  * record_action exige alvo; snapshot limita 200 UIDs; busca
--    corta a consulta em 80; criação de anúncio serializa os tetos
--    com advisory lock (corrida não fura 5 ativos/10 por hora).
--
-- Fail-closed: precondição aborta a transação inteira se a base
-- pós-087/086/089 não estiver como esperado ou se qualquer objeto
-- do escopo já existir numa variante desconhecida (tabela com
-- coluna/política fora do conhecido, função sem marcador das
-- fontes). Reaplicar a própria 091 é aceito (marcador '091').
-- Ordem: fingerprint read-only fresco -> backup cifrado com
-- restore testado -> aprovação de Gabriel -> aplicar -> smoke como
-- comum novo/antigo, UID 2/3, staff 4–50 e UID 1 -> só então
-- cliente que exige v2/anúncio/feedback. Sem a 091 o cliente novo
-- falha fechado; com a 091 e cliente velho, o envio sem chave
-- (v1, revogado aqui) para de funcionar — publicar junto.
-- Transação ÚNICA: um begin, um commit no fim, nenhum commit no
-- meio (correção do validador 2026-12-22).
-- Reconciliado 2026-12-22 pós-aborto limpo P0001: produção NÃO tem
-- profiles.provider/vibe/tags/equipped_bubble/display_tag/last_seen_at/
-- photo_removed_at/panel_revoked_by/panel_revoked_reason (fingerprint
-- real; presença é last_seen). Busca devolve null honesto nesses campos
-- e last_seen as last_seen_at; precondição nomeia a coluna que falta.
-- Reconciliado 2026-12-22 pós-3º aborto limpo: produção já tem
-- admin_search_users(text) variante antiga falou_verified_actor_uid(50)
-- (staff 4-50 buscava; grants anon+authenticated), definição com
-- sha256 prefixo 0b2f2ba5. Pré-condição aceita SÓ essa variante exata
-- (prefixo do hash da definição + marcador (50)) ou a já reconciliada
-- (3); a ponte substitui por UID 1-3 e revoga anon.
-- Rollback de contenção: 091_ponte_painel_pn_rollback.sql (revoga
-- as RPCs, mantém dados/bans/auditoria; não apaga nada).

begin;
set local check_function_bodies = off;
set local statement_timeout = '120s';

-- ============ Precondições (abortam antes de qualquer escrita) ============
do $$
declare
  v_def text;
  v_extra text[];
  v_dup boolean;
  r record;
begin
  -- Base pós-060/080/082/083 + 087/086/089 presente.
  for r in
    select unnest(array['profiles','rooms','room_members','admin_grants',
      'reports','owned_items','welcome_claims']) as t
  loop
    if to_regclass('public.' || r.t) is null then
      raise exception '091 aborta: tabela base public.% ausente.', r.t;
    end if;
  end loop;
  if to_regclass('public.user_uid_seq') is null then
    raise exception '091 aborta: user_uid_seq ausente (piso de UID).';
  end if;

  -- Colunas base exigidas pelas RPCs extraídas.
  select string_agg(need.tbl || '.' || need.col, ', ' order by need.tbl, need.col)
    into v_def
    from (values
      ('profiles','uid'),('profiles','email'),('profiles','auth_id'),
      ('profiles','display_name'),
      ('profiles','avatar_color'),('profiles','avatar_url'),
      ('profiles','xp'),('profiles','gender'),('profiles','language'),
      ('profiles','interests'),('profiles','created_at'),
      ('profiles','cover_photos'),('profiles','bio'),
      ('profiles','is_admin'),('profiles','equipped_frame'),
      ('profiles','last_seen'),('profiles','banned_at'),
      ('profiles','banned_until'),
      ('profiles','panel_revoked_at'),('profiles','pet_id'),
      ('profiles','room_code'),('profiles','registration_complete'),
      ('rooms','id'),('rooms','code'),('rooms','owner_uid'),
      ('rooms','is_public'),('rooms','legacy_code'),
      ('room_members','room_id'),('room_members','uid'),
      ('admin_grants','id'),('admin_grants','to_uid'),
      ('admin_grants','kind'),('admin_grants','item_id'),
      ('admin_grants','amount'),('admin_grants','duration_days'),
      ('admin_grants','created_by'),('admin_grants','created_at'),
      ('admin_grants','claimed_at'),
      ('reports','id'),('reports','reporter_uid'),
      ('reports','target_uid'),('reports','target_type'),
      ('reports','status'),('reports','created_at'),
      ('owned_items','uid'),('owned_items','kind'),
      ('owned_items','item_id'),('owned_items','permanent'),
      ('owned_items','expires_at'),
      ('welcome_claims','uid'),('welcome_claims','frame_id')
    ) as need(tbl, col)
     where not exists (
       select 1 from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = need.tbl
          and c.column_name = need.col);
  if v_def is not null then
    raise exception '091 aborta: coluna base ausente: %.', v_def;
  end if;

  -- Helpers de identidade pós-087 com a semântica esperada.
  if to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null
     or to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_valid_uid(bigint)') is null
     or to_regprocedure('public.admin_set_ban(bigint,text,integer)') is null
     or to_regprocedure('public.admin_new_room_code(bigint)') is null
     or to_regprocedure('public.admin_room_state(bigint)') is null then
    raise exception '091 aborta: helpers/086 ausentes (identidade, ban, sala).';
  end if;
  select pg_get_functiondef('public.falou_verified_actor_uid(bigint)'::regprocedure) into v_def;
  if position('falou_confirmed_auth_email' in v_def) = 0 then
    raise exception '091 aborta: falou_verified_actor_uid sem e-mail confirmado.';
  end if;
  select pg_get_functiondef('public.falou_valid_uid(bigint)'::regprocedure) into v_def;
  if position('100000' in v_def) = 0 then
    raise exception '091 aborta: falou_valid_uid fora do piso 100000.';
  end if;
  select pg_get_functiondef('public.falou_my_uid()'::regprocedure) into v_def;
  if position('auth_id' in v_def) = 0 then
    raise exception '091 aborta: falou_my_uid sem vínculo auth_id.';
  end if;
  select pg_get_functiondef('public.admin_set_ban(bigint,text,integer)'::regprocedure) into v_def;
  if position('falou_verified_actor_uid' in v_def) = 0 then
    raise exception '091 aborta: admin_set_ban sem sessão verificada.';
  end if;
  -- 086: trigger que protege legacy_code tem que estar lá (não regredir).
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.rooms'::regclass
                    and tgname = 'falou_protect_room_legacy_code'
                    and not tgisinternal) then
    raise exception '091 aborta: trigger da 086 ausente em rooms.';
  end if;
  -- 089: /clear só UID 1 verificado. Variante antiga (falou_my_uid
  -- 1-3) aborta: aplicar painel sobre DM oficial aberta, não.
  if to_regprocedure('public.admin_clear_official()') is not null then
    select pg_get_functiondef('public.admin_clear_official()'::regprocedure) into v_def;
    if position('falou_verified_actor_uid(1)' in v_def) = 0
       and position('falou_is_verified_owner' in v_def) = 0 then
      raise exception '091 aborta: admin_clear_official fora da 089.';
    end if;
  end if;

  if exists (select 1 from public.profiles where uid = 0) then
    raise exception '091 aborta: existe perfil UID 0.';
  end if;
  if (select count(*) from public.profiles where uid = 1) <> 1 then
    raise exception '091 aborta: perfil UID 1 ausente ou duplicado.';
  end if;

  -- Objetos do escopo: ausentes ou variante conhecida (fontes/091).
  -- Tabela nova com coluna fora do conhecido ou com política = aborta.
  for r in
    select * from (values
      ('admin_audit_log', array['id','actor_uid','action','target_uid','summary','reason','created_at']),
      ('global_announcements', array['id','kind','title','body','starts_at','expires_at','created_by','created_at','cancelled_at','cancelled_by','idempotency_key']),
      ('feedback_messages', array['id','author_uid','category','body','status','idempotency_key','created_at','handled_by','handled_at']),
      ('feedback_whatsapp_config', array['id','whatsapp_number','updated_by','updated_at']),
      ('retired_uids', array['uid','reason','retired_at'])
    ) as known(tbl, cols)
  loop
    if to_regclass('public.' || r.tbl) is not null then
      select array_agg(c.column_name order by c.column_name) into v_extra
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = r.tbl
         and not (c.column_name = any (r.cols));
      if v_extra is not null then
        raise exception '091 aborta: colunas desconhecidas em %: %.', r.tbl, v_extra;
      end if;
      if exists (select 1 from pg_policies
                  where schemaname = 'public' and tablename = r.tbl) then
        raise exception '091 aborta: política desconhecida em % (esperado: nenhuma).', r.tbl;
      end if;
      if not (select relrowsecurity from pg_class
               where oid = ('public.' || r.tbl)::regclass) then
        raise exception '091 aborta: RLS desligada em %.', r.tbl;
      end if;
    end if;
  end loop;

  -- Produção real: audit pré-existente, summary NOT NULL e conjunto exato.
  if to_regclass('public.admin_audit_log') is not null and (
    (select count(*) from information_schema.columns where table_schema='public' and table_name='admin_audit_log') <> 7
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name='admin_audit_log' and column_name='summary' and is_nullable <> 'NO')
  ) then raise exception '091 aborta: audit fora do fingerprint real.'; end if;

  -- Colunas adicionadas a tabelas base, se já existirem, com o tipo certo.
  if exists (
    select 1 from (values
      ('admin_grants','reason','text'),
      ('admin_grants','idempotency_key','text'),
      ('reports','decision_reason','text'),
      ('reports','decided_by','bigint'),
      ('reports','decided_at','timestamp with time zone'),
      ('reports','punishment_days','integer'),
      ('rooms','banned_until','timestamp with time zone'),
      ('rooms','ban_reason','text'),
      ('rooms','banned_by','bigint')
    ) as need(tbl, col, typ)
     join information_schema.columns c
       on c.table_schema = 'public' and c.table_name = need.tbl
      and c.column_name = need.col
     where c.data_type <> need.typ
  ) then
    raise exception '091 aborta: coluna do escopo com tipo desconhecido.';
  end if;

  -- Funções do escopo já existentes só nas variantes das fontes/091
  -- (marcador textual); qualquer outra definição aborta em vez de
  -- ser sobrescrita no escuro.
  for r in
    select * from (values
      ('public.falou_admin_audit(bigint,text,bigint,text,text)', 'admin_audit_log'),
      ('public.admin_panel_snapshots(bigint[])', 'falou_verified_actor_uid(3)'),
      ('public.admin_search_users(text)', 'falou_verified_actor_uid(3)'),
      ('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)', 'idempotency_key'),
      ('public.admin_decide_report(uuid,text,text,integer)', 'admin_set_ban'),
      ('public.admin_set_report_status(uuid,text)', 'falou_verified_actor_uid('),
      ('public.admin_panel_record_action(text,bigint,text)', 'falou_admin_audit'),
      ('public.admin_panel_audit(integer)', 'admin_audit_log'),
      ('public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)', 'global_announcements'),
      ('public.active_announcements()', 'global_announcements'),
      ('public.admin_list_announcements(integer)', 'global_announcements'),
      ('public.admin_cancel_announcement(uuid)', 'global_announcements'),
      ('public.submit_feedback(text,text,text)', 'feedback_messages'),
      ('public.admin_list_feedback(integer)', 'feedback_messages'),
      ('public.admin_set_feedback_status(bigint,text)', 'feedback_messages'),
      ('public.admin_set_feedback_whatsapp(text)', 'feedback_whatsapp_config'),
      ('public.admin_ban_room(bigint,integer,text)', 'banned_until'),
      ('public.admin_unban_room(bigint)', 'banned_until'),
      ('public.admin_uid_reset_preview(bigint)', 'falou_uid_candidate_free'),
      ('public.admin_reset_old_uid(bigint,text,bigint)', 'retired_uids')
    ) as known(sig, marker)
  loop
    if to_regprocedure(r.sig) is not null then
      select pg_get_functiondef(to_regprocedure(r.sig)) into v_def;
      if r.sig = 'public.admin_search_users(text)' then
        -- Variante real de produção: staff até 50, grants anon+authenticated,
        -- definição sha256 prefixo 0b2f2ba5. Aceita só ela (ou a 091 (3));
        -- abaixo ela é substituída por UID 1-3 com anon revogado.
        if position('falou_verified_actor_uid(3)' in v_def) = 0
           and not (position('falou_verified_actor_uid(50)' in v_def) > 0
                    and encode(sha256(convert_to(v_def, 'UTF8')), 'hex')
                        like '0b2f2ba5%') then
          raise exception '091 aborta: % existe em variante desconhecida.', r.sig;
        end if;
      elsif position(r.marker in v_def) = 0 then
        raise exception '091 aborta: % existe em variante desconhecida.', r.sig;
      end if;
    end if;
  end loop;

  -- Duplicados que quebrariam os índices únicos novos: parar e olhar.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'admin_grants'
                and column_name = 'idempotency_key') then
    execute 'select exists (select 1 from public.admin_grants '
         || 'where idempotency_key is not null '
         || 'group by idempotency_key having count(*) > 1)'
       into v_dup;
    if v_dup then
      raise exception '091 aborta: idempotency_key duplicada em admin_grants.';
    end if;
  end if;
end;
$$;

-- ===== A. Colunas de entrega/decisão + auditoria (069) =====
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
revoke all on public.admin_audit_log from public, anon, authenticated;
-- Sem políticas: só RPC security definer acessa. (069 não revogava:
-- default privileges do Supabase dariam acesso direto a anon/authenticated.)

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


-- ===== B. Snapshot saldo/posse/baú (069) =====
-- Produção real (fingerprint fresco 2026-12-22): SEM wallets/
-- economy_wallets/economy_ledger e SEM profiles.coins/diamonds.
-- Saldo de cristais/ouro vive LOCAL no aparelho (carteira do cliente,
-- RPC wallet_* da 054 ausente em produção = fallback local honesto);
-- servidor só conhece cristais pendentes em admin_grants (resgate
-- credita no aparelho ao abrir). Logo crystals_balance/coins_balance
-- = null honesto (desconhecido no servidor), nunca 0 inventado.
-- Cliente já trata null (não mostra saldo; envio destrava).
create or replace function public.admin_panel_snapshots(p_uids bigint[])
returns table (
  uid bigint,
  crystals_balance bigint,
  coins_balance bigint,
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
  if coalesce(cardinality(p_uids), 0) > 200 then
    raise exception 'Snapshot limitado a 200 UIDs por chamada.';
  end if;
  return query
    select p.uid,
           null::bigint,
           null::bigint,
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

-- ===== C. Busca do painel (081; helper da 066 trazido, cadeia não roda) =====
create or replace function public.falou_like_escape(p_text text)
returns text
language sql
immutable
as $$
  select replace(replace(replace(coalesce(p_text, ''),
    '\', '\\'), '%', '\%'), '_', '\_');
$$;

revoke all on function public.falou_like_escape(text)
  from public, anon, authenticated;
create or replace function public.admin_search_users(p_query text default '')
returns table (
  uid bigint, provider text, display_name text, avatar_color text,
  avatar_url text, xp bigint, gender text, language text,
  interests text[], vibe text, created_at timestamptz,
  cover_photos text[], bio text, tags text[], is_admin boolean,
  equipped_frame text, equipped_bubble text, display_tag text,
  last_seen_at timestamptz, banned_at timestamptz,
  banned_until timestamptz, photo_removed_at timestamptz,
  panel_revoked_at timestamptz, panel_revoked_by bigint,
  panel_revoked_reason text, pet_id text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  q text := left(lower(trim(coalesce(p_query, ''))), 80);
  q_plain text;
  q_like text;
  q_plain_like text;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: busca do painel é só UID 1, 2 e 3.'
      using errcode = '42501';
  end if;
  q_plain := translate(q,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
  q_like := public.falou_like_escape(q);
  q_plain_like := public.falou_like_escape(q_plain);
  return query
    select p.uid, null::text, p.display_name, p.avatar_color,
           p.avatar_url, p.xp::bigint, p.gender, p.language, p.interests,
           null::text, p.created_at, p.cover_photos, p.bio, null::text[],
           p.is_admin, p.equipped_frame, null::text,
           null::text, p.last_seen, p.banned_at, p.banned_until,
           null::timestamptz, p.panel_revoked_at, null::bigint,
           null::text, p.pet_id
      from public.profiles p
     where p.uid <> 0
       and (q = ''
         or p.uid::text like '%' || q_like || '%' escape '\'
         or translate(lower(coalesce(p.display_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüçñ',
              'aaaaaeeeeiiiiooooouuuucn')
            like '%' || q_plain_like || '%' escape '\'
         or lower(coalesce(p.email, ''))
            like '%' || q_like || '%' escape '\')
     order by (q <> '' and p.uid::text = q) desc,
              (q <> '' and lower(coalesce(p.email, '')) = q) desc,
              p.created_at desc
     limit 50;
end;
$$;

revoke all on function public.admin_search_users(text) from public, anon;
grant execute on function public.admin_search_users(text)
  to authenticated;

-- ===== D. Entrega v2 idempotente (069+081) + fecha v1 =====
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
  if p_to_uid = actor_uid and actor_uid <> 1 then
    raise exception 'Autoenvio é só do UID 1: UID 2 e 3 não enviam moldura nem cristais para si mesmos.'
      using errcode = '42501';
  end if;
  if actor_uid <> 1 and p_to_uid <= 3 then
    raise exception 'Só o UID 1 envia para UID 1, 2 e 3.' using errcode='42501';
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
    if p_item_id in ('frame-oficial','frame-selo-oficial') and actor_uid <> 1 then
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

do $$
begin
  if to_regprocedure('public.admin_create_grant(bigint,text,text,integer,integer)') is not null then
    execute 'revoke all on function public.admin_create_grant(bigint,text,text,integer,integer) from public, anon, authenticated';
  end if;
end;
$$;
-- SEM commit aqui: a ponte inteira é UMA transação (begin no topo,
-- commit só no fim). Falha em qualquer seção desfaz tudo, inclusive
-- a revogação da v1 — nada fica metade aplicado.

-- ===== E. Decisão de denúncia (069) =====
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
  -- Ninguém decide a própria denúncia; contra UID 1-3 só o UID 1
  -- decide (punir ou descartar), mesma hierarquia do ban direto.
  if report.target_uid = actor_uid then
    raise exception 'Você não decide denúncia contra você mesmo.' using errcode = '42501';
  end if;
  if actor_uid <> 1 and report.target_uid <= 3 then
    raise exception 'Só o UID 1 decide denúncia contra UID 1, 2 ou 3.' using errcode = '42501';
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

-- ===== E2. Status antigo de denúncia APERTADO (fecha o furo da 025) =====
-- A 025 aceitava staff UID 1-50, qualquer status (inclusive reabrir
-- para 'pendente'), sem hierarquia, sem decided_by e sem auditoria:
-- chamada direta furava motivo/Registro da decisão (069). A 091
-- substitui pela mesma hierarquia da decisão: só painel completo
-- verificado (UID 1-3), ninguém decide a própria denúncia, contra
-- UID 1-3 só o UID 1, só sai de 'pendente' para analisada/dispensada
-- (nunca reabre nem redecide), grava decided_by/at e audita no
-- Registro. Continua existindo (não é revogada) só como caminho de
-- compatibilidade do cliente antigo/fallback pré-069 e da contenção;
-- o cliente do lote decide por admin_decide_report (motivo
-- obrigatório) também no Eu -> Moderação.
create or replace function public.admin_set_report_status(
  p_report_id uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  report public.reports%rowtype;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para analisar denúncias.'
      using errcode = '42501';
  end if;
  if p_status not in ('analisada', 'dispensada') then
    raise exception 'Status de denúncia inválido: só analisada ou dispensada (nunca reabrir).';
  end if;
  select * into report from public.reports where id = p_report_id for update;
  if not found then
    return false;
  end if;
  if report.target_uid = actor_uid then
    raise exception 'Você não decide denúncia contra você mesmo.' using errcode = '42501';
  end if;
  if actor_uid <> 1 and report.target_uid <= 3 then
    raise exception 'Só o UID 1 decide denúncia contra UID 1, 2 ou 3.' using errcode = '42501';
  end if;
  if report.status <> 'pendente' then
    raise exception 'Esta denúncia já foi decidida. Nada foi feito de novo.';
  end if;
  update public.reports
     set status = p_status, decided_by = actor_uid, decided_at = now()
   where id = p_report_id;
  perform public.falou_admin_audit(
    actor_uid, 'report_status', report.target_uid,
    'UID ' || actor_uid || ' marcou denúncia contra UID '
      || report.target_uid || ' como ' || p_status
      || ' (caminho de compatibilidade, sem motivo)',
    null);
  return true;
end;
$$;
revoke all on function public.admin_set_report_status(uuid, text)
  from public, anon;
grant execute on function public.admin_set_report_status(uuid, text)
  to authenticated;

-- ===== F. Registro/auditoria do painel (069) =====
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
    when 'room_ban' then 'UID ' || actor_uid || ' suspendeu a sala de UID ' || p_target_uid
    when 'room_unban' then 'UID ' || actor_uid || ' liberou a sala de UID ' || p_target_uid
    when 'room_id_reset' then 'UID ' || actor_uid || ' trocou o ID da sala de UID ' || p_target_uid
    when 'room_delete' then 'UID ' || actor_uid || ' apagou a sala de UID ' || p_target_uid
    when 'welcome_reward' then 'UID ' || actor_uid || ' concedeu a recompensa de primeiro usuário para UID ' || p_target_uid
    else null
  end;
  if summary is null then
    raise exception 'Ação de registro inválida.';
  end if;
  if p_target_uid is null then
    raise exception 'Registro exige UID alvo.';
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

-- ===== G. Aviso global: tabela (069) + endurecimento (070) =====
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
                  where conname = 'global_announcements_duration_check'
                    and conrelid = 'public.global_announcements'::regclass) then
    alter table public.global_announcements
      add constraint global_announcements_duration_check
      check (expires_at - starts_at <= interval '7 days');
  end if;
end;
$$;

alter table public.global_announcements enable row level security;
revoke all on public.global_announcements
  from public, anon, authenticated;
-- Sem políticas: só as RPCs SECURITY DEFINER abaixo acessam.

-- ============ B. Enviar (só UID 1–3 verificados, com tetos) ============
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

  -- Toque duplo/retry com a mesma chave devolve o MESMO aviso
  -- (already=true), sem duplicar e sem contar nos tetos abaixo.
  -- Chave de outro ator não devolve nada.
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

  -- Anti-spam/anti-sequestro de sessão.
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

  insert into public.global_announcements
    (kind, title, body, starts_at, expires_at, created_by, idempotency_key)
  values
    (p_kind, clean_title, clean_body,
     greatest(p_starts_at, now()), p_expires_at, actor_uid, clean_key)
  on conflict (idempotency_key) where idempotency_key is not null
  do nothing
  returning * into created;

  if created.id is null then
    -- Corrida com a mesma chave: devolve a linha que venceu.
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

-- ============ C. Leitura dos ativos (só usuário logado) ============
-- Retorno muda de setof tabela (vazava idempotency_key) para colunas
-- públicas: precisa dropar antes de recriar.
drop function if exists public.active_announcements();
create function public.active_announcements()
returns table (
  id uuid, kind text, title text, body text,
  starts_at timestamptz, expires_at timestamptz,
  created_by bigint, created_at timestamptz,
  cancelled_at timestamptz, cancelled_by bigint
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if public.falou_my_uid() is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query
    select g.id, g.kind, g.title, g.body,
           g.starts_at, g.expires_at, g.created_by, g.created_at,
           g.cancelled_at, g.cancelled_by
      from public.global_announcements g
     where g.cancelled_at is null
       and g.starts_at <= now()
       and g.expires_at > now()
     order by g.starts_at desc, g.created_at desc
     limit 5;
end;
$$;
revoke all on function public.active_announcements() from public, anon;
grant execute on function public.active_announcements() to authenticated;

-- ============ D. Lista do painel (sem chave de idempotência) ============
drop function if exists public.admin_list_announcements(integer);
create function public.admin_list_announcements(p_limit integer default 30)
returns table (
  id uuid, kind text, title text, body text,
  starts_at timestamptz, expires_at timestamptz,
  created_by bigint, created_at timestamptz,
  cancelled_at timestamptz, cancelled_by bigint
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
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para ver os avisos.'
      using errcode = '42501';
  end if;
  return query
    select g.id, g.kind, g.title, g.body,
           g.starts_at, g.expires_at, g.created_by, g.created_at,
           g.cancelled_at, g.cancelled_by
      from public.global_announcements g
     order by g.created_at desc
     limit greatest(1, least(coalesce(p_limit, 30), 100));
end;
$$;
revoke all on function public.admin_list_announcements(integer)
  from public, anon;
grant execute on function public.admin_list_announcements(integer)
  to authenticated;

-- ============ E. Cancelar (UID 1 qualquer; 2/3 só os próprios) ============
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
  -- Já cancelado ou já expirado: idempotente, sem auditoria nova
  -- (expirado já sumiu sozinho; registrar "cancelou" seria mentira).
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

-- ===== H. Feedback + WhatsApp do painel (077; p.name->display_name) =====
create table if not exists public.feedback_messages (
  id bigint generated always as identity primary key,
  author_uid bigint not null,
  category text not null check (category in ('pergunta', 'feedback', 'sugestao')),
  body text not null check (char_length(btrim(body)) between 3 and 1000),
  status text not null default 'novo'
    check (status in ('novo', 'encaminhado', 'resolvido', 'arquivado')),
  idempotency_key text not null unique
    check (char_length(idempotency_key) between 8 and 80),
  created_at timestamptz not null default now(),
  handled_by bigint,
  handled_at timestamptz,
  check ((handled_by is null) = (handled_at is null)),
  check (handled_by is null or handled_by between 1 and 3)
);

create index if not exists feedback_messages_queue_idx
  on public.feedback_messages (status, created_at desc);
create index if not exists feedback_messages_author_idx
  on public.feedback_messages (author_uid, created_at desc);

-- Singleton: no máximo uma linha (id = 1). Sem linha/sem número, o
-- botão de WhatsApp simplesmente não aparece no painel.
create table if not exists public.feedback_whatsapp_config (
  id smallint primary key check (id = 1),
  whatsapp_number text check (
    whatsapp_number is null or whatsapp_number ~ '^[0-9]{10,15}$'
  ),
  updated_by bigint not null check (updated_by = 1),
  updated_at timestamptz not null default now()
);

alter table public.feedback_messages enable row level security;
alter table public.feedback_whatsapp_config enable row level security;
revoke all on public.feedback_messages from public, anon, authenticated;
revoke all on public.feedback_whatsapp_config from public, anon, authenticated;
-- Sem políticas: só as RPCs SECURITY DEFINER abaixo acessam.

-- ============ A. Enviar (usuário logado e vinculado) ============
create or replace function public.submit_feedback(
  p_category text,
  p_body text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author_uid bigint := public.falou_my_uid();
  clean_body text := btrim(coalesce(p_body, ''));
  clean_key text := btrim(coalesce(p_idempotency_key, ''));
  existing public.feedback_messages%rowtype;
  created public.feedback_messages%rowtype;
begin
  if v_author_uid is null then
    raise exception 'Entre na sua conta para enviar pergunta, feedback ou sugestão.'
      using errcode = '42501';
  end if;
  if exists (
    select 1 from public.profiles p
     where p.uid = v_author_uid
       and p.banned_at is not null
       and (p.banned_until is null or p.banned_until > now())
  ) then
    raise exception 'Conta suspensa não envia feedback.' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('pergunta', 'feedback', 'sugestao') then
    raise exception 'Escolha pergunta, feedback ou sugestão.' using errcode = '22023';
  end if;
  if char_length(clean_body) not between 3 and 1000
     or clean_body ~ '[\x00-\x08\x0b-\x1f\x7f]' then
    raise exception 'A mensagem precisa ter de 3 a 1.000 caracteres.'
      using errcode = '22023';
  end if;
  if char_length(clean_key) not between 8 and 80 then
    raise exception 'Envio sem chave de segurança. Nada foi enviado; tente de novo.'
      using errcode = '22023';
  end if;

  select * into existing
    from public.feedback_messages
   where idempotency_key = clean_key;
  if found then
    if existing.author_uid <> v_author_uid then
      raise exception 'Este envio já foi registrado. Confira antes de repetir.'
        using errcode = '23505';
    end if;
    return jsonb_build_object('id', existing.id, 'already', true);
  end if;

  -- Trava por autor: contagem + insert atômicos contra requisições
  -- paralelas com chaves distintas furando o teto.
  perform pg_advisory_xact_lock(hashtext('fallou-feedback:' || v_author_uid::text));

  -- Anti-spam: feedback é raro; sessão sequestrada não inunda a fila.
  if (select count(*) from public.feedback_messages
       where author_uid = v_author_uid
         and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Limite de 5 mensagens por hora atingido. Tente mais tarde.'
      using errcode = '54000';
  end if;
  if (select count(*) from public.feedback_messages
       where author_uid = v_author_uid
         and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Limite de 20 mensagens por dia atingido. Tente amanhã.'
      using errcode = '54000';
  end if;

  insert into public.feedback_messages
    (author_uid, category, body, idempotency_key)
  values (v_author_uid, p_category, clean_body, clean_key)
  on conflict (idempotency_key) do nothing
  returning * into created;

  if created.id is null then
    select * into existing
      from public.feedback_messages
     where idempotency_key = clean_key and author_uid = v_author_uid;
    if existing.id is null then
      raise exception 'Este envio já foi registrado. Confira antes de repetir.'
        using errcode = '23505';
    end if;
    return jsonb_build_object('id', existing.id, 'already', true);
  end if;

  return jsonb_build_object('id', created.id, 'already', false);
end;
$$;

revoke all on function public.submit_feedback(text, text, text)
  from public, anon;
grant execute on function public.submit_feedback(text, text, text)
  to authenticated;

-- ============ B. Fila do painel completo (UID 1–3 verificados) ============
create or replace function public.admin_list_feedback(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  items jsonb;
  configured_number text;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: fila de feedback é do painel completo (UID 1, 2 ou 3).'
      using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by item_created_at desc), '[]'::jsonb)
    into items
    from (
      select
        f.created_at as item_created_at,
        jsonb_build_object(
          'id', f.id,
          'author_uid', f.author_uid,
          'author_name', coalesce(p.display_name, ''),
          'category', f.category,
          'body', f.body,
          'status', f.status,
          'created_at', f.created_at,
          'handled_by', f.handled_by,
          'handled_at', f.handled_at
        ) as item
      from public.feedback_messages f
      left join public.profiles p on p.uid = f.author_uid
      order by
        case f.status when 'novo' then 0 when 'encaminhado' then 1 else 2 end,
        f.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) ranked;

  select whatsapp_number into configured_number
    from public.feedback_whatsapp_config
   where id = 1;

  return jsonb_build_object(
    'items', items,
    'whatsapp_configured', configured_number is not null,
    -- O número só sai daqui para o painel completo verificado, para o
    -- botão abrir o WhatsApp. Nunca vai para usuário comum.
    'whatsapp_number', configured_number,
    'can_configure_whatsapp', actor_uid = 1
  );
end;
$$;

revoke all on function public.admin_list_feedback(integer)
  from public, anon;
grant execute on function public.admin_list_feedback(integer)
  to authenticated;

-- ============ C. Marcar encaminhado/resolvido/arquivado ============
create or replace function public.admin_set_feedback_status(
  p_feedback_id bigint,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(3);
  updated public.feedback_messages%rowtype;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: fila de feedback é do painel completo (UID 1, 2 ou 3).'
      using errcode = '42501';
  end if;
  if p_status is null
     or p_status not in ('novo', 'encaminhado', 'resolvido', 'arquivado') then
    raise exception 'Status de feedback inválido.' using errcode = '22023';
  end if;

  update public.feedback_messages
     set status = p_status,
         handled_by = case when p_status = 'novo' then null else actor_uid end,
         handled_at = case when p_status = 'novo' then null else now() end
   where id = p_feedback_id
  returning * into updated;

  if updated.id is null then
    raise exception 'Feedback não encontrado na fila.' using errcode = 'P0002';
  end if;
  perform public.falou_admin_audit(
    actor_uid, 'feedback_status', updated.author_uid,
    'UID ' || actor_uid || ' marcou feedback #' || updated.id || ' como ' || p_status,
    null);
  return jsonb_build_object('id', updated.id, 'status', updated.status);
end;
$$;

revoke all on function public.admin_set_feedback_status(bigint, text)
  from public, anon;
grant execute on function public.admin_set_feedback_status(bigint, text)
  to authenticated;

-- ============ D. WhatsApp do painel: só UID 1 cadastra/apaga ============
create or replace function public.admin_set_feedback_whatsapp(p_number text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  clean_number text := nullif(regexp_replace(coalesce(p_number, ''), '\D', '', 'g'), '');
begin
  if actor_uid is distinct from 1 then
    raise exception 'Só o UID 1 cadastra o WhatsApp pessoal do painel.'
      using errcode = '42501';
  end if;
  if clean_number is not null and clean_number !~ '^[0-9]{10,15}$' then
    raise exception 'Número inválido. Use DDI + DDD + número.'
      using errcode = '22023';
  end if;

  insert into public.feedback_whatsapp_config
    (id, whatsapp_number, updated_by, updated_at)
  values (1, clean_number, 1, now())
  on conflict (id) do update
    set whatsapp_number = excluded.whatsapp_number,
        updated_by = 1,
        updated_at = now();

  perform public.falou_admin_audit(
    1, 'feedback_whatsapp_config', null,
    'UID 1 ' || case when clean_number is null then 'removeu' else 'cadastrou' end
      || ' o WhatsApp do painel (número não gravado no Registro)', null);
  return jsonb_build_object('configured', clean_number is not null);
end;
$$;

revoke all on function public.admin_set_feedback_whatsapp(text)
  from public, anon;
grant execute on function public.admin_set_feedback_whatsapp(text)
  to authenticated;

-- ===== I. Banir/desbanir só a sala (074; legacy/ID numérico já são da 086) =====
alter table public.rooms
  add column if not exists banned_until timestamptz,
  add column if not exists ban_reason text,
  add column if not exists banned_by bigint;

create or replace function public.falou_protect_room_moderation()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.legacy_code := null;
    NEW.banned_until := null;
    NEW.ban_reason := null;
    NEW.banned_by := null;
  else
    NEW.legacy_code := OLD.legacy_code;
    NEW.banned_until := OLD.banned_until;
    NEW.ban_reason := OLD.ban_reason;
    NEW.banned_by := OLD.banned_by;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_room_moderation on public.rooms;
create trigger falou_protect_room_moderation
  before insert or update on public.rooms
  for each row execute function public.falou_protect_room_moderation();


create or replace function public.admin_room_state(p_owner_uid bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
  v_row jsonb;
  v_banned_until timestamptz;
begin
  if actor is null then
    raise exception 'Sessão verificada necessária: só o painel (UID 1-3) com sessão confirmada vê o estado da sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 and (
    actor <> 1 or not public.falou_is_verified_owner()
  ) then
    raise exception 'Só o próprio UID 1, com a sessão confirmada do dono, vê o estado da própria sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid between 2 and 3 and actor <> 1 then
    raise exception 'UID 2 e 3 não veem o estado da sala de UID 2 e 3; só o UID 1.'
      using errcode = '42501';
  end if;
  select to_jsonb(r) into v_row
    from public.rooms r where r.owner_uid = p_owner_uid;
  if v_row is null then
    return jsonb_build_object('exists', false, 'banned', false);
  end if;
  v_banned_until := nullif(v_row ->> 'banned_until', '')::timestamptz;
  return jsonb_build_object(
    'exists', true,
    'code', v_row ->> 'code',
    'legacy_code', v_row ->> 'legacy_code',
    'is_public', (v_row ->> 'is_public')::boolean,
    'has_password', case when v_row ? 'has_password'
      then (v_row ->> 'has_password')::boolean else null end,
    'banned', case when v_row ? 'banned_until'
      then coalesce(v_banned_until > now(), false) else null end,
    'banned_until', v_row ->> 'banned_until',
    'ban_reason', v_row ->> 'ban_reason'
  );
end;
$$;
revoke all on function public.admin_room_state(bigint)
  from public, anon;
grant execute on function public.admin_room_state(bigint)
  to authenticated;

create or replace function public.admin_ban_room(
  p_owner_uid bigint, p_days integer default null, p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode banir sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono nunca é banida.'
      using errcode = '42501';
  end if;
  if actor <> 1 and p_owner_uid <= 3 then
    raise exception 'UID 2 e 3 não banem sala de UID 2 e 3.'
      using errcode = '42501';
  end if;
  if p_owner_uid = actor then
    raise exception 'Você não bane a própria sala pelo painel.'
      using errcode = '42501';
  end if;
  if p_days is not null and p_days not in (1, 3, 7, 30) then
    raise exception 'Duração inválida (1, 3, 7 ou 30 dias, ou permanente).';
  end if;
  update public.rooms
     set banned_until = case when p_days is null
                             then '2999-12-31'::timestamptz
                             else now() + make_interval(days => p_days) end,
         ban_reason = nullif(left(trim(coalesce(p_reason, '')), 160), ''),
         banned_by = actor
   where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
  perform public.falou_admin_audit(
    actor, 'room_ban', p_owner_uid,
    'UID ' || actor || ' suspendeu a sala de UID ' || p_owner_uid
      || ' (' || coalesce(p_days::text || ' dias', 'permanente') || ')',
    p_reason);
  -- Derruba presença: ninguém fica dentro de sala suspensa.
  delete from public.room_members m
   using public.rooms r
   where m.room_id = r.id and r.owner_uid = p_owner_uid;
end;
$$;
revoke all on function public.admin_ban_room(bigint, integer, text)
  from public, anon;
grant execute on function public.admin_ban_room(bigint, integer, text)
  to authenticated;

create or replace function public.admin_unban_room(p_owner_uid bigint)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then
    raise exception 'Só o painel (UID 1-3) pode desbanir sala.'
      using errcode = '42501';
  end if;
  if p_owner_uid = 1 then
    raise exception 'A sala do dono nunca é banida nem desbanida pelo painel.'
      using errcode = '42501';
  end if;
  if actor <> 1 and p_owner_uid <= 3 then
    raise exception 'UID 2 e 3 não mexem no ban de sala de UID 2 e 3.'
      using errcode = '42501';
  end if;
  update public.rooms
     set banned_until = null, ban_reason = null, banned_by = null
   where owner_uid = p_owner_uid;
  if not found then
    raise exception 'Este usuário não tem sala.';
  end if;
  perform public.falou_admin_audit(
    actor, 'room_unban', p_owner_uid,
    'UID ' || actor || ' liberou a sala de UID ' || p_owner_uid, null);
end;
$$;
revoke all on function public.admin_unban_room(bigint)
  from public, anon;
grant execute on function public.admin_unban_room(bigint)
  to authenticated;

create or replace function public.falou_block_banned_room_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.uid <> 1 and exists (
    select 1 from public.rooms r
     where r.id = new.room_id
       and r.banned_until is not null
       and r.banned_until > now()
  ) then
    raise exception 'Esta sala está suspensa pela moderação.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists room_members_block_banned on public.room_members;
create trigger room_members_block_banned
  before insert or update on public.room_members
  for each row execute function public.falou_block_banned_room_member();


-- ===== J. Reset de UID antigo (084; dono via falou_is_verified_owner) =====
create table if not exists public.retired_uids (
  uid bigint primary key,
  reason text not null default 'excluido',
  retired_at timestamptz not null default now()
);
alter table public.retired_uids enable row level security;
revoke all on public.retired_uids from public, anon, authenticated;


-- FKs para profiles adiáveis (084): sem isso o update de refs antes
-- do perfil quebra FK não-adiável criada depois da 084/087.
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
    execute format('alter table public.%I alter constraint %I deferrable initially deferred', c.table_name, c.conname);
  end loop;
end;
$$;

-- Colunas que guardam UID de usuário. Dinâmico para cobrir tabelas
-- atuais e futuras da cadeia, sem lista manual que envelhece.
-- Fora: profiles (a própria linha), retired_uids (histórico do ID

create or replace function public.falou_uid_ref_columns()
returns table (table_name text, column_name text, kind text)
language sql
stable
security definer
set search_path = public
as $$
  select c.table_name, c.column_name,
         case
           when c.data_type = 'ARRAY' then 'array'
           when c.data_type in ('bigint', 'integer', 'smallint', 'numeric') then 'number'
           else 'text'
         end
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema
     and t.table_name = c.table_name
     and t.table_type = 'BASE TABLE'
   where c.table_schema = 'public'
     and c.table_name not in ('retired_uids', 'uid_promotions', 'admin_audit_log')
     and (
       (c.data_type in ('bigint', 'integer', 'smallint', 'numeric')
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
revoke all on function public.falou_uid_ref_columns()
  from public, anon, authenticated;

create or replace function public.falou_uid_ref_count(p_uid bigint)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r record;
  v_count bigint;
  v_total bigint := 0;
begin
  for r in select * from public.falou_uid_ref_columns() loop
    if r.kind = 'number' then
      execute format('select count(*) from public.%I where %I = $1',
                     r.table_name, r.column_name)
        into v_count using p_uid;
    elsif r.kind = 'array' then
      execute format('select count(*) from public.%I where $1 = any(%I)',
                     r.table_name, r.column_name)
        into v_count using p_uid;
    else
      execute format('select count(*) from public.%I where %I = $1::text',
                     r.table_name, r.column_name)
        into v_count using p_uid;
    end if;
    v_total := v_total + coalesce(v_count, 0);
  end loop;
  if to_regclass('public.wallet_ledger') is not null then
    select count(*) into v_count
      from public.wallet_ledger
     where idempotency_key ~ ('^(seed-gold|welcome|invite|fallou-feedback):' || p_uid::text || '$')
        or idempotency_key ~ ('^(invite-chest|gold-claim|lucky-pending|test-recharge):' || p_uid::text || ':')
        or idempotency_key ~ ('^bag-claim:[^:]+:' || p_uid::text || '$');
    v_total := v_total + coalesce(v_count, 0);
  end if;
  return v_total;
end;
$$;
revoke all on function public.falou_uid_ref_count(bigint)
  from public, anon, authenticated;

create or replace function public.falou_uid_ref_exists(p_uid bigint)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r record; v_found boolean;
begin
  for r in select * from public.falou_uid_ref_columns() loop
    if r.kind = 'number' then
      execute format('select exists(select 1 from public.%I where %I = $1)', r.table_name, r.column_name) into v_found using p_uid;
    elsif r.kind = 'array' then
      execute format('select exists(select 1 from public.%I where $1 = any(%I))', r.table_name, r.column_name) into v_found using p_uid;
    else
      execute format('select exists(select 1 from public.%I where %I = $1::text)', r.table_name, r.column_name) into v_found using p_uid;
    end if;
    if v_found then return true; end if;
  end loop;
  if to_regclass('public.wallet_ledger') is not null then
    execute 'select exists (select 1 from public.wallet_ledger '
         || 'where idempotency_key ~ $1 or idempotency_key ~ $2 '
         || 'or idempotency_key ~ $3)'
       into v_found
      using '^(seed-gold|welcome|invite|fallou-feedback):' || p_uid::text || '$',
            '^(invite-chest|gold-claim|lucky-pending|test-recharge):' || p_uid::text || ':',
            '^bag-claim:[^:]+:' || p_uid::text || '$';
    if v_found then return true; end if;
  end if;
  return false;
end;
$$;
revoke all on function public.falou_uid_ref_exists(bigint) from public, anon, authenticated;

create or replace function public.falou_uid_candidate_free(p_uid bigint)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_promoted boolean;
begin
  if p_uid < 100000 or p_uid > 9999999 then return false; end if;
  if exists (select 1 from public.profiles where uid = p_uid) then
    return false;
  end if;
  if exists (select 1 from public.retired_uids where uid = p_uid) then
    return false;
  end if;
  if to_regclass('public.uid_promotions') is not null then
    execute 'select exists (select 1 from public.uid_promotions '
         || 'where old_uid = $1 or new_uid = $1)'
       into v_promoted using p_uid;
    if v_promoted then return false; end if;
  end if;
  return not public.falou_uid_ref_exists(p_uid);
end;
$$;
revoke all on function public.falou_uid_candidate_free(bigint)
  from public, anon, authenticated;

create or replace function public.admin_uid_reset_preview(p_uid bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor_uid bigint := public.falou_verified_actor_uid(1);
  v_name text;
  v_last bigint;
  v_called boolean;
  v_candidate bigint;
begin
  if v_actor_uid is distinct from 1 or not public.falou_is_verified_owner() then
    raise exception 'Reset de UID é só do UID 1 dono confirmado.'
      using errcode = '42501';
  end if;
  select display_name into v_name from public.profiles where uid = p_uid;
  if not found then
    raise exception 'Perfil não encontrado para reset de UID.';
  end if;
  if p_uid < 10000000 then
    return jsonb_build_object(
      'old_uid', p_uid, 'display_name', v_name, 'eligible', false,
      'explanation', 'Este UID já está no piso novo ou é da equipe. Nada para resetar.'
    );
  end if;
  select last_value, is_called into v_last, v_called
    from public.user_uid_seq;
  v_candidate := case when v_last >= 10000000 then 100000 else greatest(100000, case when v_called then v_last + 1 else v_last end) end;
  while v_candidate <= 9999999
        and not public.falou_uid_candidate_free(v_candidate) loop
    v_candidate := v_candidate + 1;
  end loop;
  if v_candidate > 9999999 then
    raise exception 'Sem UID livre na faixa 100000-9999999.';
  end if;
  return jsonb_build_object(
    'old_uid', p_uid,
    'new_uid_candidate', v_candidate,
    'display_name', v_name,
    'eligible', true,
    'reference_count', public.falou_uid_ref_count(p_uid),
    'explanation', 'Prévia: o próximo UID livre agora é ' || v_candidate
      || '. A conta não é deletada; perfil, login, sala e referências migram juntos.'
  );
end;
$$;
revoke all on function public.admin_uid_reset_preview(bigint)
  from public, anon;
grant execute on function public.admin_uid_reset_preview(bigint)
  to authenticated;

create or replace function public.admin_reset_old_uid(
  p_uid bigint,
  p_reason text,
  p_confirm_uid bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_actor_uid bigint := public.falou_verified_actor_uid(1);
  v_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_old public.profiles%rowtype;
  v_new_uid bigint;
  v_refs_before bigint;
  v_refs_moved bigint := 0;
  v_count bigint;
  r record;
  c record;
begin
  if v_actor_uid is distinct from 1 or not public.falou_is_verified_owner() then
    raise exception 'Reset de UID é só do UID 1 dono confirmado. Nada foi alterado.'
      using errcode = '42501';
  end if;
  if p_confirm_uid is distinct from p_uid then
    raise exception 'Confirme digitando o UID antigo para resetar. Nada foi alterado.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'Motivo do reset de UID é obrigatório para o Registro.';
  end if;
  if p_uid is null or p_uid < 10000000 then
    raise exception 'Só UID comum antigo (>= 10000000) pode ser resetado. Nada foi alterado.';
  end if;

  set local lock_timeout = '5s';
  -- Trava todas as tabelas com referência de UID em ordem fixa:
  -- ninguém grava no UID antigo no meio da migração.
  for r in
    select distinct table_name from public.falou_uid_ref_columns()
    union select 'profiles' union select 'retired_uids'
    union select 'admin_audit_log'
    order by 1
  loop
    execute format('lock table public.%I in exclusive mode', r.table_name);
  end loop;
  if to_regclass('public.wallet_ledger') is not null then
    lock table public.wallet_ledger in exclusive mode;
  end if;

  select * into v_old from public.profiles where uid = p_uid for update;
  if not found then
    raise exception 'Perfil não encontrado para reset de UID. Nada foi alterado.';
  end if;
  v_refs_before := public.falou_uid_ref_count(p_uid);

  if (select last_value from public.user_uid_seq) >= 10000000 then
    v_new_uid := 100000;
    while v_new_uid <= 9999999 and not public.falou_uid_candidate_free(v_new_uid) loop
      v_new_uid := v_new_uid + 1;
    end loop;
    if v_new_uid > 9999999 then
      raise exception 'Sem UID livre na faixa 100000-9999999. Nada foi alterado.';
    end if;
    perform setval('public.user_uid_seq', v_new_uid, true);
  else
  loop
    v_new_uid := nextval('public.user_uid_seq');
    if v_new_uid > 9999999 then
      raise exception 'Sem UID livre na faixa 100000-9999999. Nada foi alterado.';
    end if;
    exit when v_new_uid >= 100000
          and public.falou_uid_candidate_free(v_new_uid);
  end loop;
  end if;

  set constraints all deferred;

  -- Referências primeiro: quando o perfil troca, moldura/posse já
  -- apontam para o UID novo e nenhum trigger limpa o que era dele.
  for r in select * from public.falou_uid_ref_columns() loop
    if r.kind = 'number' then
      execute format('update public.%I set %I = $1 where %I = $2',
                     r.table_name, r.column_name, r.column_name)
        using v_new_uid, p_uid;
    elsif r.kind = 'array' then
      execute format('update public.%I set %I = array_replace(%I, $2, $1) where $2 = any(%I)',
                     r.table_name, r.column_name, r.column_name, r.column_name)
        using v_new_uid, p_uid;
    else
      execute format('update public.%I set %I = $1::text where %I = $2::text',
                     r.table_name, r.column_name, r.column_name)
        using v_new_uid, p_uid;
    end if;
    get diagnostics v_count = row_count;
    v_refs_moved := v_refs_moved + coalesce(v_count, 0);
  end loop;

  if to_regclass('public.wallet_ledger') is not null then
    update public.wallet_ledger
       set idempotency_key = regexp_replace(
             regexp_replace(
               regexp_replace(idempotency_key,
                 '^(seed-gold|welcome|invite|fallou-feedback):' || p_uid::text || '$',
                 '\1:' || v_new_uid::text),
               '^(invite-chest|gold-claim|lucky-pending|test-recharge):' || p_uid::text || ':',
               '\1:' || v_new_uid::text || ':'),
             '^bag-claim:([^:]+):' || p_uid::text || '$',
             'bag-claim:\1:' || v_new_uid::text)
     where idempotency_key ~ ('^(seed-gold|welcome|invite|fallou-feedback):' || p_uid::text || '$')
        or idempotency_key ~ ('^(invite-chest|gold-claim|lucky-pending|test-recharge):' || p_uid::text || ':')
        or idempotency_key ~ ('^bag-claim:[^:]+:' || p_uid::text || '$');
    get diagnostics v_count = row_count;
    v_refs_moved := v_refs_moved + coalesce(v_count, 0);
  end if;

  update public.profiles set uid = v_new_uid where uid = p_uid;

  insert into public.retired_uids (uid, reason)
  values (p_uid, 'reset_painel_uid_antigo')
  on conflict (uid) do nothing;

  -- Conferência dentro da transação: conta intacta, só o ID mudou.
  if exists (select 1 from public.profiles where uid = p_uid)
     or not exists (
       select 1 from public.profiles
        where uid = v_new_uid
          and auth_id is not distinct from v_old.auth_id
          and email is not distinct from v_old.email
          and room_code is not distinct from v_old.room_code
          and display_name is not distinct from left(v_old.display_name, 20))
     or public.falou_uid_ref_exists(p_uid) then
    raise exception 'Reset de UID não conferiu; transação desfeita, nada foi alterado.';
  end if;

  perform public.falou_admin_audit(
    1, 'uid_reset_old', v_new_uid,
    'UID antigo resetado pelo painel: ' || p_uid || ' -> ' || v_new_uid
      || ' (' || v_refs_moved || ' referências migradas), sem deletar a conta.',
    v_reason
  );

  return jsonb_build_object(
    'old_uid', p_uid,
    'new_uid', v_new_uid,
    'display_name', v_old.display_name,
    'reference_count', v_refs_before,
    'references_moved', v_refs_moved,
    'explanation', 'UID resetado de ' || p_uid || ' para ' || v_new_uid
      || ' sem deletar a conta. O UID antigo foi aposentado.'
  );
end;
$$;
revoke all on function public.admin_reset_old_uid(bigint, text, bigint)
  from public, anon;
grant execute on function public.admin_reset_old_uid(bigint, text, bigint)
  to authenticated;

-- ============ Pós-condições (falha = transação inteira volta) ============
do $$
declare
  r record;
  v_def text;
begin
  for r in
    select unnest(array[
      'public.falou_admin_audit(bigint,text,bigint,text,text)',
      'public.admin_panel_snapshots(bigint[])',
      'public.admin_search_users(text)',
      'public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)',
      'public.admin_decide_report(uuid,text,text,integer)',
      'public.admin_set_report_status(uuid,text)',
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
      'public.admin_room_state(bigint)',
      'public.admin_ban_room(bigint,integer,text)',
      'public.admin_unban_room(bigint)',
      'public.admin_uid_reset_preview(bigint)',
      'public.admin_reset_old_uid(bigint,text,bigint)'
    ]) as sig
  loop
    if to_regprocedure(r.sig) is null then
      raise exception '091 pós-condição: % não nasceu.', r.sig;
    end if;
    if has_function_privilege('anon', to_regprocedure(r.sig), 'execute') then
      raise exception '091 pós-condição: anon executa %.', r.sig;
    end if;
  end loop;
  -- Helpers internos nunca executáveis pelo cliente.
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
    if has_function_privilege('authenticated', to_regprocedure(r.sig), 'execute') then
      raise exception '091 pós-condição: authenticated executa helper %.', r.sig;
    end if;
  end loop;
  -- Tabelas novas sem acesso direto e sem política.
  for r in
    select unnest(array['admin_audit_log','global_announcements',
      'feedback_messages','feedback_whatsapp_config','retired_uids']) as t
  loop
    if has_table_privilege('anon', 'public.' || r.t, 'select')
       or has_table_privilege('authenticated', 'public.' || r.t, 'select')
       or has_table_privilege('authenticated', 'public.' || r.t, 'insert')
       or has_table_privilege('authenticated', 'public.' || r.t, 'update')
       or has_table_privilege('authenticated', 'public.' || r.t, 'delete') then
      raise exception '091 pós-condição: acesso direto em %.', r.t;
    end if;
    if exists (select 1 from pg_policies
                where schemaname = 'public' and tablename = r.t) then
      raise exception '091 pós-condição: política nasceu em %.', r.t;
    end if;
  end loop;
  -- Triggers de sala: os dois (086 legacy + 074 moderação) + presença.
  if (select count(*) from pg_trigger
       where tgrelid = 'public.rooms'::regclass and not tgisinternal
         and tgname in ('falou_protect_room_legacy_code',
                        'falou_protect_room_moderation')) <> 2
     or not exists (select 1 from pg_trigger
                     where tgrelid = 'public.room_members'::regclass
                       and tgname = 'room_members_block_banned'
                       and not tgisinternal) then
    raise exception '091 pós-condição: trigger de sala ausente.';
  end if;
  -- Status antigo apertado: painel completo (3), nunca staff (50).
  select pg_get_functiondef('public.admin_set_report_status(uuid,text)'::regprocedure)
    into v_def;
  if position('falou_verified_actor_uid(3)' in v_def) = 0
     or position('falou_verified_actor_uid(50)' in v_def) > 0 then
    raise exception '091 pós-condição: admin_set_report_status fora da hierarquia 1-3.';
  end if;
  -- Busca do painel apertada: UID 1-3, nunca staff (50); anon fora
  -- já conferido no laço de pós-condições acima.
  select pg_get_functiondef('public.admin_search_users(text)'::regprocedure)
    into v_def;
  if position('falou_verified_actor_uid(3)' in v_def) = 0
     or position('falou_verified_actor_uid(50)' in v_def) > 0 then
    raise exception '091 pós-condição: admin_search_users fora da hierarquia 1-3.';
  end if;
  -- Sala do UID 1 não pode nascer banida por esta ponte.
  if exists (select 1 from public.rooms
              where owner_uid = 1 and banned_until is not null
                and banned_until > now()) then
    raise exception '091 pós-condição: sala do UID 1 banida — investigar.';
  end if;
end;
$$;

comment on function public.admin_create_grant_v2(bigint, text, text, integer, integer, text, text) is
  'Ponte 091 (069+081): entrega idempotente do painel; cristais/oficial só UID 1, autoenvio só UID 1.';
comment on function public.admin_ban_room(bigint, integer, text) is
  'Ponte 091 (074): suspende só a sala; sala do UID 1 nunca, alvo 2/3 só UID 1.';
comment on function public.admin_reset_old_uid(bigint, text, bigint) is
  'Ponte 091 (084): migra UID antigo >=10000000 para 100000+ com referências, sem deletar conta; só dono confirmado.';

commit;
