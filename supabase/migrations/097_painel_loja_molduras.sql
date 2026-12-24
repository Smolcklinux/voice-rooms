-- Fallou — migração 097 REVISADA (painel /pn > aba Loja; pós-094
-- carteira + 096 upload). NÃO APLICADA por esta entrega. Antes de
-- aplicar: fingerprint somente leitura de produção + backup cifrado
-- com restauração testada, na ordem da casa, e só depois do cliente
-- 096 no ar (gate do pai). shop_buy/shop_renew_gold/
-- falou_frame_allowed partem das versões 055b/055c+094 com as travas
-- desta migração: reconciliar com a definição real de produção
-- antes de rodar, como nas pontes 086/087/089.
--
-- Regras de Gabriel (2026-12-23) que esta revisão implementa:
-- (1) Arte nova do slot NÃO muda quem já comprou: a compra grava um
--     snapshot da arte (nome, image_url/source_frame_id, escala e
--     centro) em shop_frame_owned_art. Trocar a arte do slot só
--     vale para compra nova (ou recompra depois de vencer item
--     visível). Renovar ainda válido — e renovar arquivado mesmo
--     vencido — mantém o snapshot original. Quem tinha
--     posse anterior à 097 ganha o snapshot na primeira
--     compra/renovação (arte vigente naquele momento).
-- (2) Item arquivado (hidden, "excluir" da vitrine) PODE ser
--     renovado por quem já tem (posse registrada, mesmo vencida, ou
--     entrega de painel válida), em cristais (shop_buy) e em ouro
--     (shop_renew_gold), sempre pelo preço/prazos do servidor.
--     Quem nunca teve NÃO compra arquivado. Arquivado some da
--     vitrine/catálogo e quem tem usa até vencer.
-- (3) Rascunho fica guardado no SERVIDOR (shop_frame_drafts): só o
--     UID 1 cria/edita/lê/exclui/publica. UID 2/3 leem a vitrine,
--     nunca o rascunho, e não escrevem nada. Rascunho não aparece
--     na loja nem vende até publicar; publicar vira item (override)
--     com a mesma validação do salvar direto.
-- Só UID 1 escreve (preço/exclusão afetam a economia de todos,
-- igual cristais e Moldura Oficial); staff 4-50 e comum são
-- recusados no servidor. Excluir = arquivar (hidden), nunca apagar
-- posse/override/snapshot. Toda escrita grava auditoria
-- (shop_frame_audit: antes/depois + ação).
--
-- Base preservada da 097 anterior: catálogo de produção renomeado
-- para falou_shop_catalog_base() (nada reescrito à mão), mescla
-- base+overrides sem hidden, preço sempre do servidor, upload
-- 'frame' da 096 só UID 1 assinado sem fallback unsigned. Sem
-- 094/096 a 097 ABORTA sem tocar em nada.

begin;

set local check_function_bodies = off;

-- Pré-condições: sem a loja no servidor, aborta sem tocar em nada.
do $$
begin
  if to_regprocedure('public.falou_shop_catalog()') is null
     or to_regprocedure('public.shop_buy(text,text,integer,text)') is null
     -- 055c vigente tem DOIS overloads (fingerprint 2026-12-24:
     -- frame_allowed=2, hashes 63bf…/d0c4…): 4-arg principal +
     -- wrapper 3-arg que lê XP e delega. Assinatura a mais/menos
     -- aborta p/ reconciliar, nunca sobrescrever às cegas.
     or to_regprocedure('public.falou_frame_allowed(bigint,text,text)') is null
     or to_regprocedure('public.falou_frame_allowed(bigint,text,text,bigint)') is null
     or (select count(*) from pg_proc p
           join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname='falou_frame_allowed') <> 2
     or to_regprocedure('public.shop_renew_gold(text,text,integer,text)') is null
     or (select count(*) from pg_proc p
           join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and p.proname in ('shop_buy','shop_renew_gold')) <> 2
     or to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regclass('public.owned_items') is null
     -- 094 (carteira) + 096 (upload assinado) são pré-requisitos duros:
     or to_regclass('public.wallets') is null
     or to_regclass('public.wallet_ledger') is null
     or to_regprocedure('public.falou_wallet_uid()') is null
     or to_regprocedure('public.falou_wallet_apply(bigint,text,bigint,text,text,text,text,bigint,bigint,jsonb)') is null
     or to_regprocedure('public.upload_sign_reserve(text,text)') is null
     or not exists (select 1 from information_schema.columns
       where table_schema='public' and table_name='wallet_ledger'
         and column_name in ('uid','idempotency_key','currency','delta','ref','meta')
       having count(*) = 6) then
    raise exception '097 abortada: exige 094 (carteira) + 096 (upload) aplicadas e loja do servidor presente.';
  end if;
end;
$$;

-- Ajuste por SLOT da loja (vitrine/preço/arte para compra nova).
create table if not exists public.shop_frame_overrides (
  slot_id text primary key
    check (slot_id ~ '^frame-[a-z0-9]+(-[a-z0-9]+)*$' and length(slot_id) <= 64),
  name text not null check (length(trim(name)) between 2 and 48),
  descr text not null default '' check (length(descr) <= 120),
  image_url text,
  source_frame_id text,
  price7 integer not null check (price7 between 10 and 100000),
  durations integer[] not null default array[1,3,7,31],
  hidden boolean not null default false,
  frame_scale numeric not null default 160 check (frame_scale between 100 and 220),
  frame_center_x numeric not null default 50 check (frame_center_x between 35 and 65),
  frame_center_y numeric not null default 50 check (frame_center_y between 35 and 65),
  updated_by bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (image_url is null or source_frame_id is null),
  check (durations <@ array[1,3,7,31] and cardinality(durations) >= 1)
);

create table if not exists public.shop_frame_audit (
  id bigint generated always as identity primary key,
  slot_id text not null,
  actor_uid bigint not null,
  action text not null default 'save',
  draft_id bigint,
  before jsonb,
  after jsonb not null,
  created_at timestamptz not null default now()
);
-- Reaplicação sobre forma antiga da auditoria (097 nunca aplicada
-- em produção; guarda só por idempotência local).
alter table public.shop_frame_audit
  add column if not exists action text not null default 'save';
alter table public.shop_frame_audit
  add column if not exists draft_id bigint;

-- Rascunho no servidor (regra 3): só UID 1, via RPC. Campos podem
-- estar incompletos no rascunho; a validação completa é ao publicar.
create table if not exists public.shop_frame_drafts (
  id bigint generated always as identity primary key,
  slot_id text not null
    check (slot_id ~ '^frame-[a-z0-9]+(-[a-z0-9]+)*$' and length(slot_id) <= 64),
  name text check (name is null or length(trim(name)) <= 48),
  descr text not null default '' check (length(descr) <= 120),
  image_url text,
  source_frame_id text,
  price7 integer check (price7 is null or price7 between 10 and 100000),
  durations integer[]
    check (durations is null
           or (durations <@ array[1,3,7,31] and cardinality(durations) >= 1)),
  hidden boolean not null default false,
  frame_scale numeric not null default 160 check (frame_scale between 100 and 220),
  frame_center_x numeric not null default 50 check (frame_center_x between 35 and 65),
  frame_center_y numeric not null default 50 check (frame_center_y between 35 and 65),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'discarded')),
  created_by bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  check (image_url is null or source_frame_id is null)
);

-- Snapshot da arte da compra (regra 1): um por dono+slot. art_kind
-- 'base' = arte original do catálogo base (image/source nulos de
-- propósito: o cliente NÃO deve cair para o override atual).
create table if not exists public.shop_frame_owned_art (
  uid bigint not null,
  slot_id text not null,
  name text not null,
  descr text not null default '',
  art_kind text not null check (art_kind in ('base', 'image', 'source')),
  image_url text,
  source_frame_id text,
  frame_scale numeric not null default 160,
  frame_center_x numeric not null default 50,
  frame_center_y numeric not null default 50,
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (uid, slot_id),
  check ((art_kind = 'image') = (image_url is not null)),
  check ((art_kind = 'source') = (source_frame_id is not null))
);

alter table public.shop_frame_overrides enable row level security;
alter table public.shop_frame_audit enable row level security;
alter table public.shop_frame_drafts enable row level security;
alter table public.shop_frame_owned_art enable row level security;
revoke all on public.shop_frame_overrides from public, anon, authenticated;
revoke all on public.shop_frame_audit from public, anon, authenticated;
revoke all on public.shop_frame_drafts from public, anon, authenticated;
revoke all on public.shop_frame_owned_art from public, anon, authenticated;

-- Catálogo base de produção preservado por renomeação (idempotente).
do $$
begin
  if to_regprocedure('public.falou_shop_catalog_base()') is null then
    alter function public.falou_shop_catalog() rename to falou_shop_catalog_base;
  end if;
end;
$$;
revoke all on function public.falou_shop_catalog_base() from public, anon, authenticated;

-- Catálogo mesclado (vitrine + preço de compra nova): base sem os
-- arquivados + overrides ativos. Rascunho nunca entra aqui.
-- Entrada: [moeda, preço base, price7, tem prazo, nome, prazos]
create or replace function public.falou_shop_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  catalog jsonb := public.falou_shop_catalog_base();
  o record;
begin
  for o in select * from public.shop_frame_overrides loop
    if o.hidden then
      catalog := catalog - ('frame:' || o.slot_id);
    else
      catalog := catalog || jsonb_build_object(
        'frame:' || o.slot_id,
        jsonb_build_array(
          'crystal',
          greatest(1, round(o.price7::numeric / 4)::integer),
          o.price7,
          true,
          o.name,
          to_jsonb(o.durations)
        )
      );
    end if;
  end loop;
  return catalog;
end;
$$;
revoke all on function public.falou_shop_catalog() from public, anon, authenticated;

-- Leitura da vitrine (nome/arte/preço são públicos na loja).
-- Inclui arquivados (hidden=true) para o painel e para a mochila;
-- a loja do cliente filtra hidden fora da vitrine. Rascunho nunca
-- aparece aqui.
create or replace function public.shop_frames_list()
returns table (
  slot_id text, name text, descr text, image_url text,
  source_frame_id text, price7 integer, durations integer[],
  hidden boolean, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  updated_by bigint, updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.slot_id, o.name, o.descr, o.image_url, o.source_frame_id,
         o.price7, o.durations, o.hidden, o.frame_scale,
         o.frame_center_x, o.frame_center_y, o.updated_by, o.updated_at
    from public.shop_frame_overrides o
   order by o.slot_id;
$$;
revoke all on function public.shop_frames_list() from public;
grant execute on function public.shop_frames_list() to anon, authenticated;

-- Arte que o dono comprou (regra 1): o cliente desenha a moldura
-- vestida/mochila por este snapshot, não pelo override atual; sem
-- linha aqui, vale a arte da vitrine/base (posse antiga sem
-- snapshot ainda, ou entrega de painel). Arte de moldura vestida
-- é pública, igual à vitrine; nenhum dado pessoal além do uid.
create or replace function public.shop_frame_art_owned(p_uid bigint)
returns table (
  slot_id text, name text, descr text, art_kind text,
  image_url text, source_frame_id text, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  captured_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select a.slot_id, a.name, a.descr, a.art_kind, a.image_url,
         a.source_frame_id, a.frame_scale, a.frame_center_x,
         a.frame_center_y, a.captured_at
    from public.shop_frame_owned_art a
   where a.uid = p_uid
   order by a.slot_id;
$$;
revoke all on function public.shop_frame_art_owned(bigint) from public;
grant execute on function public.shop_frame_art_owned(bigint)
  to anon, authenticated;

-- ============ validação/aplicação internas (só servidor) ============
-- Validação completa de um item publicável. Usada pelo salvar
-- direto e pelo publicar rascunho: mesma régua, sem atalho.
create or replace function public.falou_shop_frame_validate(
  p_slot_id text,
  p_name text,
  p_descr text,
  p_image_url text,
  p_source_frame_id text,
  p_price7 integer,
  p_durations integer[]
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  panel_sources constant text[] := array[
    'frame-constelacao','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  is_static_slot boolean;
begin
  if p_slot_id is null or p_slot_id !~ '^frame-[a-z0-9]+(-[a-z0-9]+)*$'
     or length(p_slot_id) > 64 then
    raise exception 'Identificador da moldura inválido.';
  end if;
  if p_name is null or length(trim(p_name)) not between 2 and 48 then
    raise exception 'Dê um nome de 2 a 48 letras para a moldura.';
  end if;
  if length(coalesce(p_descr, '')) > 120 then
    raise exception 'Descrição de até 120 letras.';
  end if;
  if p_price7 is null or p_price7 not between 10 and 100000 then
    raise exception 'Preço de 7 dias entre 10 e 100.000 cristais.';
  end if;
  if p_durations is null or cardinality(p_durations) < 1
     or not (p_durations <@ array[1,3,7,31]) then
    raise exception 'Escolha pelo menos um prazo entre 1, 3, 7 e 31 dias.';
  end if;
  if p_image_url is not null and p_source_frame_id is not null then
    raise exception 'Escolha uma arte só: a do celular ou a do painel.';
  end if;
  -- Arte do celular: só do nosso Cloudinary, caminho assinado da
  -- finalidade 'frame' do UID 1 (096, fail-closed).
  if p_image_url is not null
     and p_image_url !~ '^https://res\.cloudinary\.com/dz6aer3tp/image/upload/(v[0-9]+/)?fallou/1/frame/frame-[a-f0-9]+\.(png|webp|gif)$' then
    raise exception 'A arte precisa ter subido pelo envio do painel.';
  end if;
  -- Oficial e Constelações do baú nunca vão para a loja.
  if p_source_frame_id is not null
     and not (p_source_frame_id = any (panel_sources)) then
    raise exception 'Essa moldura do painel não pode ir para a loja.';
  end if;
  is_static_slot := public.falou_shop_catalog_base() ? ('frame:' || p_slot_id);
  if not is_static_slot and p_image_url is null and p_source_frame_id is null then
    raise exception 'Moldura nova precisa de arte: do celular ou do painel.';
  end if;
end;
$$;
revoke all on function public.falou_shop_frame_validate(
  text,text,text,text,text,integer,integer[]
) from public, anon, authenticated;

-- Aplica um item já validado (upsert do override + auditoria).
-- Quem chama já provou ser o UID 1. Nunca toca em posse/snapshot:
-- trocar arte/preço/arquivar não confisca nem muda quem já tem.
create or replace function public.falou_shop_frame_apply(
  p_actor_uid bigint,
  p_action text,
  p_draft_id bigint,
  p_slot_id text,
  p_name text,
  p_descr text,
  p_image_url text,
  p_source_frame_id text,
  p_price7 integer,
  p_durations integer[],
  p_hidden boolean,
  p_frame_scale numeric,
  p_frame_center_x numeric,
  p_frame_center_y numeric
)
returns public.shop_frame_overrides
language plpgsql
security definer
set search_path = public
as $$
declare
  before_row jsonb;
  saved public.shop_frame_overrides%rowtype;
begin
  select to_jsonb(o) into before_row
    from public.shop_frame_overrides o where o.slot_id = p_slot_id;

  insert into public.shop_frame_overrides as o (
    slot_id, name, descr, image_url, source_frame_id, price7,
    durations, hidden, frame_scale, frame_center_x, frame_center_y,
    updated_by, updated_at
  ) values (
    p_slot_id, trim(p_name), coalesce(trim(p_descr), ''),
    p_image_url, p_source_frame_id, p_price7,
    (select array_agg(d order by d) from unnest(p_durations) as d),
    coalesce(p_hidden, false),
    coalesce(p_frame_scale, 160),
    coalesce(p_frame_center_x, 50),
    coalesce(p_frame_center_y, 50),
    p_actor_uid, now()
  )
  on conflict on constraint shop_frame_overrides_pkey do update set
    name = excluded.name,
    descr = excluded.descr,
    image_url = excluded.image_url,
    source_frame_id = excluded.source_frame_id,
    price7 = excluded.price7,
    durations = excluded.durations,
    hidden = excluded.hidden,
    frame_scale = excluded.frame_scale,
    frame_center_x = excluded.frame_center_x,
    frame_center_y = excluded.frame_center_y,
    updated_by = excluded.updated_by,
    updated_at = now()
  returning o.* into saved;

  insert into public.shop_frame_audit
    (slot_id, actor_uid, action, draft_id, before, after)
  values (p_slot_id, p_actor_uid, p_action, p_draft_id,
          before_row, to_jsonb(saved));

  return saved;
end;
$$;
revoke all on function public.falou_shop_frame_apply(
  bigint,text,bigint,text,text,text,text,text,integer,integer[],
  boolean,numeric,numeric,numeric
) from public, anon, authenticated;

-- Salvar/publicar direto: SÓ UID 1 verificado.
create or replace function public.admin_shop_frame_save(
  p_slot_id text,
  p_name text,
  p_descr text,
  p_image_url text,
  p_source_frame_id text,
  p_price7 integer,
  p_durations integer[],
  p_hidden boolean,
  p_frame_scale numeric,
  p_frame_center_x numeric,
  p_frame_center_y numeric
)
returns table (
  slot_id text, name text, descr text, image_url text,
  source_frame_id text, price7 integer, durations integer[],
  hidden boolean, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  updated_by bigint, updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  saved public.shop_frame_overrides%rowtype;
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Só o UID 1 altera a loja de molduras.'
      using errcode = '42501';
  end if;
  perform public.falou_shop_frame_validate(
    p_slot_id, p_name, p_descr, p_image_url, p_source_frame_id,
    p_price7, p_durations);
  saved := public.falou_shop_frame_apply(
    actor_uid, 'save', null, p_slot_id, p_name, p_descr,
    p_image_url, p_source_frame_id, p_price7, p_durations,
    p_hidden, p_frame_scale, p_frame_center_x, p_frame_center_y);
  return query select saved.slot_id, saved.name, saved.descr,
    saved.image_url, saved.source_frame_id, saved.price7,
    saved.durations, saved.hidden, saved.frame_scale,
    saved.frame_center_x, saved.frame_center_y,
    saved.updated_by, saved.updated_at;
end;
$$;
revoke all on function public.admin_shop_frame_save(
  text,text,text,text,text,integer,integer[],boolean,numeric,numeric,numeric
) from public, anon;
grant execute on function public.admin_shop_frame_save(
  text,text,text,text,text,integer,integer[],boolean,numeric,numeric,numeric
) to authenticated;

-- ============ rascunho no servidor (regra 3, só UID 1) ============
-- Criar/editar rascunho. p_draft_id nulo cria; preenchido edita o
-- próprio rascunho ainda não publicado. Validação leve: o que já
-- foi preenchido precisa ser válido (arte só do caminho assinado,
-- fonte só do painel, preço/prazos na régua), mas nome/preço/arte
-- podem faltar até publicar. Não toca na vitrine.
create or replace function public.admin_shop_draft_save(
  p_draft_id bigint,
  p_slot_id text,
  p_name text,
  p_descr text,
  p_image_url text,
  p_source_frame_id text,
  p_price7 integer,
  p_durations integer[],
  p_hidden boolean,
  p_frame_scale numeric,
  p_frame_center_x numeric,
  p_frame_center_y numeric
)
returns table (
  draft_id bigint, slot_id text, name text, descr text,
  image_url text, source_frame_id text, price7 integer,
  durations integer[], hidden boolean, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  status text, created_at timestamptz, updated_at timestamptz,
  published_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  panel_sources constant text[] := array[
    'frame-constelacao','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  before_row jsonb;
  saved public.shop_frame_drafts%rowtype;
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Só o UID 1 mexe nos rascunhos da loja.'
      using errcode = '42501';
  end if;
  if p_slot_id is null or p_slot_id !~ '^frame-[a-z0-9]+(-[a-z0-9]+)*$'
     or length(p_slot_id) > 64 then
    raise exception 'Identificador da moldura inválido.';
  end if;
  if p_name is not null and length(trim(p_name)) > 48 then
    raise exception 'Nome de até 48 letras.';
  end if;
  if length(coalesce(p_descr, '')) > 120 then
    raise exception 'Descrição de até 120 letras.';
  end if;
  if p_price7 is not null and p_price7 not between 10 and 100000 then
    raise exception 'Preço de 7 dias entre 10 e 100.000 cristais.';
  end if;
  if p_durations is not null
     and (cardinality(p_durations) < 1
          or not (p_durations <@ array[1,3,7,31])) then
    raise exception 'Escolha pelo menos um prazo entre 1, 3, 7 e 31 dias.';
  end if;
  if p_image_url is not null and p_source_frame_id is not null then
    raise exception 'Escolha uma arte só: a do celular ou a do painel.';
  end if;
  if p_image_url is not null
     and p_image_url !~ '^https://res\.cloudinary\.com/dz6aer3tp/image/upload/(v[0-9]+/)?fallou/1/frame/frame-[a-f0-9]+\.(png|webp|gif)$' then
    raise exception 'A arte precisa ter subido pelo envio do painel.';
  end if;
  if p_source_frame_id is not null
     and not (p_source_frame_id = any (panel_sources)) then
    raise exception 'Essa moldura do painel não pode ir para a loja.';
  end if;

  if p_draft_id is null then
    insert into public.shop_frame_drafts (
      slot_id, name, descr, image_url, source_frame_id, price7,
      durations, hidden, frame_scale, frame_center_x, frame_center_y,
      created_by
    ) values (
      p_slot_id, nullif(trim(coalesce(p_name, '')), ''),
      coalesce(trim(p_descr), ''), p_image_url, p_source_frame_id,
      p_price7,
      (select array_agg(d order by d) from unnest(p_durations) as d),
      coalesce(p_hidden, false),
      coalesce(p_frame_scale, 160),
      coalesce(p_frame_center_x, 50),
      coalesce(p_frame_center_y, 50),
      actor_uid
    )
    returning * into saved;
  else
    select to_jsonb(d) into before_row
      from public.shop_frame_drafts d
     where d.id = p_draft_id and d.status = 'draft'
     for update;
    if before_row is null then
      raise exception 'Rascunho não encontrado ou já publicado/descartado.'
        using errcode = '42501';
    end if;
    update public.shop_frame_drafts d set
      slot_id = p_slot_id,
      name = nullif(trim(coalesce(p_name, '')), ''),
      descr = coalesce(trim(p_descr), ''),
      image_url = p_image_url,
      source_frame_id = p_source_frame_id,
      price7 = p_price7,
      durations = (select array_agg(x order by x)
                     from unnest(p_durations) as x),
      hidden = coalesce(p_hidden, false),
      frame_scale = coalesce(p_frame_scale, 160),
      frame_center_x = coalesce(p_frame_center_x, 50),
      frame_center_y = coalesce(p_frame_center_y, 50),
      updated_at = now()
     where d.id = p_draft_id
    returning d.* into saved;
  end if;

  insert into public.shop_frame_audit
    (slot_id, actor_uid, action, draft_id, before, after)
  values (saved.slot_id, actor_uid, 'draft_save', saved.id,
          before_row, to_jsonb(saved));

  return query select saved.id, saved.slot_id, saved.name,
    saved.descr, saved.image_url, saved.source_frame_id,
    saved.price7, saved.durations, saved.hidden, saved.frame_scale,
    saved.frame_center_x, saved.frame_center_y, saved.status,
    saved.created_at, saved.updated_at, saved.published_at;
end;
$$;
revoke all on function public.admin_shop_draft_save(
  bigint,text,text,text,text,text,integer,integer[],boolean,
  numeric,numeric,numeric
) from public, anon;
grant execute on function public.admin_shop_draft_save(
  bigint,text,text,text,text,text,integer,integer[],boolean,
  numeric,numeric,numeric
) to authenticated;

-- Ler rascunhos: SÓ UID 1 (UID 2/3 leem a vitrine, nunca isto).
create or replace function public.admin_shop_draft_list()
returns table (
  draft_id bigint, slot_id text, name text, descr text,
  image_url text, source_frame_id text, price7 integer,
  durations integer[], hidden boolean, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  status text, created_at timestamptz, updated_at timestamptz,
  published_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Só o UID 1 vê os rascunhos da loja.'
      using errcode = '42501';
  end if;
  return query
    select d.id, d.slot_id, d.name, d.descr, d.image_url,
           d.source_frame_id, d.price7, d.durations, d.hidden,
           d.frame_scale, d.frame_center_x, d.frame_center_y,
           d.status, d.created_at, d.updated_at, d.published_at
      from public.shop_frame_drafts d
     where d.status = 'draft'
     order by d.updated_at desc, d.id desc;
end;
$$;
revoke all on function public.admin_shop_draft_list() from public, anon;
grant execute on function public.admin_shop_draft_list() to authenticated;

-- Descartar rascunho: SÓ UID 1. Marca discarded (não apaga a
-- linha nem a auditoria); item publicado não se descarta por aqui.
create or replace function public.admin_shop_draft_delete(p_draft_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  before_row jsonb;
  saved public.shop_frame_drafts%rowtype;
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Só o UID 1 mexe nos rascunhos da loja.'
      using errcode = '42501';
  end if;
  select to_jsonb(d) into before_row
    from public.shop_frame_drafts d
   where d.id = p_draft_id and d.status = 'draft'
   for update;
  if before_row is null then
    raise exception 'Rascunho não encontrado ou já publicado/descartado.'
      using errcode = '42501';
  end if;
  update public.shop_frame_drafts d
     set status = 'discarded', updated_at = now()
   where d.id = p_draft_id
  returning d.* into saved;
  insert into public.shop_frame_audit
    (slot_id, actor_uid, action, draft_id, before, after)
  values (saved.slot_id, actor_uid, 'draft_delete', saved.id,
          before_row, to_jsonb(saved));
  return true;
end;
$$;
revoke all on function public.admin_shop_draft_delete(bigint)
  from public, anon;
grant execute on function public.admin_shop_draft_delete(bigint)
  to authenticated;

-- Publicar rascunho: SÓ UID 1. Validação completa (igual ao salvar
-- direto); vira item da loja (override) e o rascunho fecha como
-- published — republicar o mesmo rascunho é recusado para não
-- sobrescrever edição posterior sem querer.
create or replace function public.admin_shop_draft_publish(p_draft_id bigint)
returns table (
  slot_id text, name text, descr text, image_url text,
  source_frame_id text, price7 integer, durations integer[],
  hidden boolean, frame_scale numeric,
  frame_center_x numeric, frame_center_y numeric,
  updated_by bigint, updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  d public.shop_frame_drafts%rowtype;
  saved public.shop_frame_overrides%rowtype;
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Só o UID 1 publica rascunho da loja.'
      using errcode = '42501';
  end if;
  select * into d from public.shop_frame_drafts
   where id = p_draft_id and status = 'draft'
   for update;
  if not found then
    raise exception 'Rascunho não encontrado ou já publicado/descartado.'
      using errcode = '42501';
  end if;
  perform public.falou_shop_frame_validate(
    d.slot_id, d.name, d.descr, d.image_url, d.source_frame_id,
    d.price7, d.durations);
  saved := public.falou_shop_frame_apply(
    actor_uid, 'draft_publish', d.id, d.slot_id, d.name, d.descr,
    d.image_url, d.source_frame_id, d.price7, d.durations,
    d.hidden, d.frame_scale, d.frame_center_x, d.frame_center_y);
  update public.shop_frame_drafts
     set status = 'published', published_at = now(), updated_at = now()
   where id = d.id;
  return query select saved.slot_id, saved.name, saved.descr,
    saved.image_url, saved.source_frame_id, saved.price7,
    saved.durations, saved.hidden, saved.frame_scale,
    saved.frame_center_x, saved.frame_center_y,
    saved.updated_by, saved.updated_at;
end;
$$;
revoke all on function public.admin_shop_draft_publish(bigint)
  from public, anon;
grant execute on function public.admin_shop_draft_publish(bigint)
  to authenticated;

-- ============ snapshot da arte da compra (regra 1) ============
-- Grava a arte vigente do slot para o dono. p_refresh=false só
-- grava se ainda não houver snapshot (renovação com posse válida
-- mantém a arte original); p_refresh=true regrava (compra nova ou
-- recompra depois de vencer pega a arte nova). Slot sem override
-- grava art_kind 'base' com o nome do catálogo base.
create or replace function public.falou_shop_frame_snapshot(
  p_uid bigint, p_slot_id text, p_refresh boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_frame_overrides%rowtype;
  base_entry jsonb;
begin
  if not p_refresh and exists (
    select 1 from public.shop_frame_owned_art a
     where a.uid = p_uid and a.slot_id = p_slot_id
  ) then
    return;
  end if;
  select * into o from public.shop_frame_overrides
   where slot_id = p_slot_id;
  if found then
    insert into public.shop_frame_owned_art as a (
      uid, slot_id, name, descr, art_kind, image_url,
      source_frame_id, frame_scale, frame_center_x, frame_center_y,
      captured_at, updated_at
    ) values (
      p_uid, p_slot_id, o.name, o.descr,
      case when o.image_url is not null then 'image'
           when o.source_frame_id is not null then 'source'
           else 'base' end,
      o.image_url, o.source_frame_id, o.frame_scale,
      o.frame_center_x, o.frame_center_y, now(), now()
    )
    on conflict (uid, slot_id) do update set
      name = excluded.name, descr = excluded.descr,
      art_kind = excluded.art_kind, image_url = excluded.image_url,
      source_frame_id = excluded.source_frame_id,
      frame_scale = excluded.frame_scale,
      frame_center_x = excluded.frame_center_x,
      frame_center_y = excluded.frame_center_y,
      captured_at = now(), updated_at = now();
    return;
  end if;
  base_entry := public.falou_shop_catalog_base() -> ('frame:' || p_slot_id);
  if base_entry is null then
    return;
  end if;
  insert into public.shop_frame_owned_art as a (
    uid, slot_id, name, descr, art_kind, image_url,
    source_frame_id, frame_scale, frame_center_x, frame_center_y,
    captured_at, updated_at
  ) values (
    p_uid, p_slot_id, coalesce(base_entry ->> 4, p_slot_id), '',
    'base', null, null, 160, 50, 50, now(), now()
  )
  on conflict (uid, slot_id) do update set
    name = excluded.name, descr = excluded.descr,
    art_kind = 'base', image_url = null, source_frame_id = null,
    frame_scale = 160, frame_center_x = 50, frame_center_y = 50,
    captured_at = now(), updated_at = now();
end;
$$;
revoke all on function public.falou_shop_frame_snapshot(bigint, text, boolean)
  from public, anon, authenticated;

-- ============ compra/renovação em cristais (055b + 097) ============
-- Preço/prazos sempre do servidor (catálogo mesclado). Arquivado:
-- fora do catálogo, mas quem já tem (posse registrada mesmo
-- vencida, ou entrega de painel válida) renova pelo override
-- arquivado; quem nunca teve recebe o mesmo "fora do catálogo".
-- Compra grava snapshot da arte (regra 1).
create or replace function public.shop_buy(
  p_kind text, p_item_id text, p_days integer, p_key text
)
returns table (
  kind text, item_id text, price bigint, currency text,
  expires_at timestamptz, permanent boolean,
  crystals bigint, gold bigint, duplicate boolean, already_owned boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  me bigint := public.falou_wallet_uid();
  entry jsonb := public.falou_shop_catalog() -> (p_kind || ':' || p_item_id);
  archived public.shop_frame_overrides%rowtype;
  item_currency text;
  base_price integer;
  price7 integer;
  timed boolean;
  item_name text;
  item_price integer;
  w public.wallets%rowtype;
  owned public.owned_items%rowtype;
  existing public.wallet_ledger%rowtype;
  new_expiry timestamptz;
  was_valid boolean := false;
  r record;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para comprar.'
      using errcode = '42501';
  end if;
  if entry is null and p_kind = 'frame' then
    -- Renovação de arquivado (regra 2): só com prova de posse.
    select * into archived from public.shop_frame_overrides o
     where o.slot_id = p_item_id and o.hidden;
    if found and (
      exists (select 1 from public.owned_items oi
               where oi.uid = me and oi.kind = 'frame'
                 and oi.item_id = p_item_id)
      or public.falou_panel_grant_valid(me, p_item_id)
    ) then
      entry := jsonb_build_array(
        'crystal',
        greatest(1, round(archived.price7::numeric / 4)::integer),
        archived.price7, true, archived.name,
        to_jsonb(archived.durations));
    end if;
  end if;
  if entry is null then
    raise exception 'Item fora do catálogo da loja.' using errcode = '42501';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  item_currency := entry ->> 0;
  base_price := (entry ->> 1)::integer;
  price7 := (entry ->> 2)::integer;
  timed := (entry ->> 3)::boolean;
  item_name := entry ->> 4;
  if timed then
    -- Prazo fora dos ofertados não vende, mesmo com cliente
    -- modificado (inclusive renovando arquivado). Sem o 6º
    -- elemento, valem 1/3/7/31.
    if jsonb_array_length(entry) > 5
       and not (entry -> 5 @> to_jsonb(p_days)) then
      raise exception 'Este prazo não está à venda para esta moldura.';
    end if;
    item_price := public.falou_timed_price(base_price, price7, p_days);
  else
    if p_days is not null and p_days <> 0 then
      raise exception 'Item permanente não tem prazo.';
    end if;
    item_price := base_price;
  end if;

  -- 094: sem carteira migrada não compra (nunca cunha saldo aqui).
  select * into w from public.wallets where uid = me for update;
  if not found then
    raise exception 'Carteira ainda não migrada para o servidor: abra a carteira para migrar o saldo antes de comprar.'
      using errcode = '42501';
  end if;
  select * into owned from public.owned_items o
   where o.uid = me and o.kind = p_kind and o.item_id = p_item_id
   for update;
  was_valid := owned.uid is not null
    and (owned.permanent
         or (owned.expires_at is not null and owned.expires_at > now()));

  -- Repetição da mesma chave (namespace 094): devolve a posse sem
  -- debitar, somar dias nem mexer no snapshot.
  select * into existing from public.wallet_ledger l
   where l.uid = me
     and l.idempotency_key = 'c:' || me::text || ':shop:' || p_key;
  if found then
    if existing.currency <> item_currency
       or existing.ref is distinct from ('shop:' || p_kind || ':' || p_item_id)
       or -existing.delta <> item_price then
      raise exception 'Chave de idempotência reutilizada com outra compra.';
    end if;
    return query select p_kind, p_item_id, item_price::bigint, item_currency,
                        owned.expires_at, coalesce(owned.permanent, not timed),
                        w.crystals, w.gold, true, true;
    return;
  end if;

  -- Já possuído permanente (ou timed virado permanente): nada a
  -- debitar; só garante o snapshot de quem veio de antes da 097.
  if owned.uid is not null and owned.permanent then
    if p_kind = 'frame' then
      perform public.falou_shop_frame_snapshot(me, p_item_id, false);
    end if;
    return query select p_kind, p_item_id, 0::bigint, item_currency,
                        null::timestamptz, true,
                        w.crystals, w.gold, false, true;
    return;
  end if;

  select * into r from public.falou_wallet_apply(
    me, item_currency, -item_price::bigint, 'shop',
    (case when owned.uid is not null then 'Renovação: ' else 'Loja: ' end)
      || item_name,
    'c:' || me::text || ':shop:' || p_key,
    'shop:' || p_kind || ':' || p_item_id, me, null,
    jsonb_build_object('kind', p_kind, 'item_id', p_item_id, 'days', p_days));

  if timed then
    -- Renovar soma dias na validade atual (nunca encurta).
    new_expiry := greatest(now(), coalesce(owned.expires_at, now()))
                  + make_interval(days => p_days);
    insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
    values (me, p_kind, p_item_id, new_expiry, false)
    on conflict (uid, kind, item_id) do update
      set expires_at = excluded.expires_at, permanent = false,
          updated_at = now();
  else
    new_expiry := null;
    insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
    values (me, p_kind, p_item_id, null, true)
    on conflict (uid, kind, item_id) do update
      set expires_at = null, permanent = true, updated_at = now();
  end if;
  -- Snapshot da arte (regra 1): compra nova/recompra vencida de item
  -- VISÍVEL pega a arte vigente; renovação com posse válida mantém
  -- a original; renovar ARQUIVADO mantém a original mesmo vencido
  -- (o direito de renovar vem da compra antiga, não é compra nova).
  if p_kind = 'frame' then
    perform public.falou_shop_frame_snapshot(
      me, p_item_id, not was_valid and archived.slot_id is null);
  end if;
  select * into w from public.wallets where uid = me;
  return query select p_kind, p_item_id, item_price::bigint, item_currency,
                      new_expiry, not timed, w.crystals, w.gold,
                      false, owned.uid is not null;
end;
$$;

revoke all on function public.shop_buy(text, text, integer, text) from public, anon;
grant execute on function public.shop_buy(text, text, integer, text) to authenticated;

-- ============ renovação em ouro (055b + 097) ============
-- Arquivado renova para quem já tem (regra 2), pelo preço/prazos do
-- override arquivado no servidor; a prova de posse continua
-- obrigatória para todo mundo. Snapshot igual ao shop_buy.
create or replace function public.shop_renew_gold(
  p_kind text, p_item_id text, p_days integer, p_key text
)
returns table (
  kind text, item_id text, price bigint, currency text,
  expires_at timestamptz, permanent boolean,
  crystals bigint, gold bigint, duplicate boolean, already_owned boolean
)
language plpgsql
security definer
set search_path = public, auth
as $$
#variable_conflict use_column
declare
  me bigint := public.falou_wallet_uid();
  entry jsonb := public.falou_shop_catalog() -> (p_kind || ':' || p_item_id);
  archived public.shop_frame_overrides%rowtype;
  item_name text;
  crystal_price integer;
  gold_price integer;
  level_req integer;
  my_xp bigint;
  lvl integer := 1;
  proof boolean := false;
  w public.wallets%rowtype;
  owned public.owned_items%rowtype;
  existing public.wallet_ledger%rowtype;
  new_expiry timestamptz;
  was_valid boolean := false;
  r record;
  -- Molduras com prazo fora da loja (nível/ciclo/painel): renovam
  -- pela base de 100 cristais/7 dias do cliente. Oficial e
  -- Constelação do pet são permanentes e não renovam. Se houver
  -- override arquivado do slot, ele manda no preço (servidor).
  extra_names constant jsonb := '{
    "frame-purple": "Moldura roxa", "frame-gold": "Moldura dourada",
    "frame-rainbow": "Moldura arco-íris",
    "frame-hearts": "Moldura de corações",
    "frame-constelacao": "Moldura Constelação",
    "frame-cristal-gelo": "Cristal de Gelo",
    "frame-jardim-astral": "Jardim Astral",
    "frame-chamas-soberano": "Chamas do Soberano",
    "frame-ondas-som": "Ondas de Som",
    "frame-celebracao-fallou": "Celebração Fallou",
    "frame-selo-oficial": "Selo Oficial Fallou"
  }'::jsonb;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para renovar.'
      using errcode = '42501';
  end if;
  if p_kind not in ('frame', 'entry') then
    raise exception 'Só moldura e entrada renovam com ouro.';
  end if;
  if p_key is null or length(p_key) < 8 or length(p_key) > 120 then
    raise exception 'Chave de idempotência inválida.';
  end if;
  if entry is null and p_kind = 'frame' then
    select * into archived from public.shop_frame_overrides o
     where o.slot_id = p_item_id and o.hidden;
    if found then
      entry := jsonb_build_array(
        'crystal',
        greatest(1, round(archived.price7::numeric / 4)::integer),
        archived.price7, true, archived.name,
        to_jsonb(archived.durations));
    end if;
  end if;
  if entry is not null then
    if not (entry ->> 3)::boolean then
      raise exception 'Item permanente não renova.';
    end if;
    item_name := entry ->> 4;
    if jsonb_array_length(entry) > 5
       and not (entry -> 5 @> to_jsonb(p_days)) then
      raise exception 'Este prazo não está à venda para esta moldura.';
    end if;
    crystal_price := public.falou_timed_price(
      (entry ->> 1)::integer, (entry ->> 2)::integer, p_days);
  elsif p_kind = 'frame' and extra_names ? p_item_id then
    item_name := extra_names ->> p_item_id;
    -- frameRenewalGoldFor fora da loja: base 100/7d proporcional.
    crystal_price := round(100::numeric *
      (case p_days when 1 then 1 when 3 then 2 when 7 then 4
                   when 31 then 10 end) / 4)::integer;
    if crystal_price is null then
      raise exception 'Prazo inválido (1, 3, 7 ou 31 dias).';
    end if;
  else
    raise exception 'Item fora do catálogo de renovação.' using errcode = '42501';
  end if;
  gold_price := greatest(1, round(crystal_price::numeric / 2)::integer);

  select * into w from public.wallets where uid = me for update;
  if not found then
    raise exception 'Carteira ainda não migrada para o servidor: abra a carteira para migrar o saldo antes de renovar.'
      using errcode = '42501';
  end if;
  select * into owned from public.owned_items o
   where o.uid = me and o.kind = p_kind and o.item_id = p_item_id
   for update;
  was_valid := owned.uid is not null
    and (owned.permanent
         or (owned.expires_at is not null and owned.expires_at > now()));

  select * into existing from public.wallet_ledger l
   where l.uid = me
     and l.idempotency_key = 'c:' || me::text || ':shop_renew:' || p_key;
  if found then
    if existing.currency <> 'gold'
       or existing.ref is distinct from ('renew:' || p_kind || ':' || p_item_id)
       or -existing.delta <> gold_price then
      raise exception 'Chave de idempotência reutilizada com outra renovação.';
    end if;
    return query select p_kind, p_item_id, gold_price::bigint, 'gold'::text,
                        owned.expires_at, coalesce(owned.permanent, false),
                        w.crystals, w.gold, true, true;
    return;
  end if;

  if owned.uid is not null and owned.permanent then
    if p_kind = 'frame' then
      perform public.falou_shop_frame_snapshot(me, p_item_id, false);
    end if;
    return query select p_kind, p_item_id, 0::bigint, 'gold'::text,
                        null::timestamptz, true,
                        w.crystals, w.gold, false, true;
    return;
  end if;

  -- Posse anterior provada: linha em owned_items (mesmo vencida —
  -- é o que libera renovar arquivado), entrega do painel
  -- (moldura) ou nível da moldura de nível. Sem prova, nem
  -- arquivado nem vitrine renovam.
  proof := owned.uid is not null;
  if not proof and p_kind = 'frame' then
    proof := exists (
      select 1 from public.admin_grants g
       where g.to_uid = me and g.kind = 'frame' and g.item_id = p_item_id
    );
  end if;
  if not proof and p_kind = 'frame' then
    level_req := case p_item_id
      when 'frame-purple' then 2
      when 'frame-gold' then 5
      when 'frame-rainbow' then 10
    end;
    if level_req is not null then
      select p.xp into my_xp from public.profiles p where p.uid = me;
      while greatest(coalesce(my_xp, 0), 0) >= 50::bigint * (lvl + 1) * lvl loop
        lvl := lvl + 1;
      end loop;
      proof := lvl >= level_req;
    end if;
  end if;
  if not proof then
    raise exception 'Sem posse anterior deste item para renovar.'
      using errcode = '42501';
  end if;

  select * into r from public.falou_wallet_apply(
    me, 'gold', -gold_price::bigint, 'shop_renew',
    'Renovação: ' || item_name,
    'c:' || me::text || ':shop_renew:' || p_key,
    'renew:' || p_kind || ':' || p_item_id, me, null,
    jsonb_build_object('kind', p_kind, 'item_id', p_item_id, 'days', p_days));
  new_expiry := greatest(now(), coalesce(owned.expires_at, now()))
                + make_interval(days => p_days);
  insert into public.owned_items (uid, kind, item_id, expires_at, permanent)
  values (me, p_kind, p_item_id, new_expiry, false)
  on conflict (uid, kind, item_id) do update
    set expires_at = excluded.expires_at, permanent = false,
        updated_at = now();
  -- Snapshot igual ao shop_buy: arquivado vencido mantém a arte da
  -- compra original; só recompra vencida visível pega arte nova.
  if p_kind = 'frame' then
    perform public.falou_shop_frame_snapshot(
      me, p_item_id, not was_valid and archived.slot_id is null);
  end if;
  select * into w from public.wallets where uid = me;
  return query select p_kind, p_item_id, gold_price::bigint, 'gold'::text,
                      new_expiry, false, w.crystals, w.gold, false, true;
end;
$$;

revoke all on function public.shop_renew_gold(text, text, integer, text) from public, anon;
grant execute on function public.shop_renew_gold(text, text, integer, text) to authenticated;

-- ============ vestir moldura dinâmica (055c + override) ============
-- Arquivada continua vestível por quem tem posse válida (usa até
-- vencer); a arte desenhada vem do snapshot do dono (regra 1).
create or replace function public.falou_frame_allowed(
  p_uid bigint,
  p_frame text,
  p_pet_id text,
  p_xp bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  panel_frames constant text[] := array[
    'frame-constelacao','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  shop_frames constant text[] := array[
    'frame-luxo-dourada','frame-pet-carismatico','frame-casamento',
    'frame-coroa-real-dourada','frame-coracoes-romance',
    'frame-pulso-neon','frame-nevoa-galactica','frame-fofo',
    'frame-neon-vivo','frame-natal'
  ];
  level_req integer;
  lvl integer := 1;
  xp bigint := greatest(coalesce(p_xp, 0), 0);
begin
  if p_frame is null or trim(p_frame) = '' then
    return true;
  end if;
  -- Moldura Oficial: só o UID 1, em qualquer tela (lote 6).
  if p_frame = 'frame-oficial' then
    return p_uid = 1;
  end if;
  -- Constelação do baú: a do próprio pet sempre; a de outro pet só
  -- com entrega de painel válida ou posse registrada.
  if p_frame like 'frame-constelacao-%' then
    if p_pet_id is not null
       and p_frame = 'frame-constelacao-' || p_pet_id then
      return true;
    end if;
    return public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  -- Moldura só de painel: entrega válida ou posse renovada com ouro.
  if p_frame = any (panel_frames) then
    return public.falou_panel_grant_valid(p_uid, p_frame)
        or public.falou_owned_valid(p_uid, 'frame', p_frame);
  end if;
  -- Moldura dinâmica da loja (097): slot novo do painel ou slot
  -- trocado, inclusive arquivada (quem já tem usa até vencer e
  -- pode renovar; regra 2).
  if exists (select 1 from public.shop_frame_overrides o
              where o.slot_id = p_frame) then
    return public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- Moldura de loja: posse válida no servidor ou entrega do painel.
  if p_frame = any (shop_frames) then
    return public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- Moldura de nível: nível pelo XP do perfil (100*N XP por nível,
  -- igual ao level.ts), posse registrada ou entrega do painel.
  level_req := case p_frame
    when 'frame-purple' then 2
    when 'frame-gold' then 5
    when 'frame-rainbow' then 10
  end;
  if level_req is not null then
    while xp >= 50::bigint * (lvl + 1) * lvl loop
      lvl := lvl + 1;
    end loop;
    return lvl >= level_req
        or public.falou_owned_valid(p_uid, 'frame', p_frame)
        or public.falou_panel_grant_valid(p_uid, p_frame);
  end if;
  -- Moldura de ciclo (corações): ciclo ainda é local, sem prova no
  -- banco — continua vestível (limite documentado no topo).
  if p_frame = 'frame-hearts' then
    return true;
  end if;
  -- Id desconhecido (vetor antigo, inventado): não grava.
  return false;
end;
$$;

revoke all on function public.falou_frame_allowed(bigint, text, text, bigint)
  from public, anon, authenticated;

-- Wrapper 3-arg da 053/055c preservado e recriado idêntico: lê o
-- XP do perfil e delega p/ a 4-arg acima (que ganhou o override
-- dinâmico), então chamador antigo (trigger/self) enxerga a regra
-- nova sem troca de assinatura. Grants seguem revogados.
create or replace function public.falou_frame_allowed(
  p_uid bigint,
  p_frame text,
  p_pet_id text
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  my_xp bigint;
begin
  select p.xp into my_xp from public.profiles p where p.uid = p_uid;
  return public.falou_frame_allowed(p_uid, p_frame, p_pet_id, my_xp);
end;
$$;
revoke all on function public.falou_frame_allowed(bigint, text, text)
  from public, anon, authenticated;

-- Upload 'frame' já nasce na 096 (só UID 1): nenhum patch de texto
-- em função alheia aqui. Pré-condição acima aborta sem a 096.

commit;
