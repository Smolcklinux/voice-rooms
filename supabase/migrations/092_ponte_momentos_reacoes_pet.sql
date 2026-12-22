-- Fallou Chat Voice — ponte 092 (SÓ reações-pet dos Momentos)
-- NÃO APLICADA. Não publicar cliente junto sem conferência: o cliente
-- atual já chama estas RPCs e já escuta moment_reactions em canal
-- separado; hoje, sem a tabela/RPCs no servidor pós-087/086/089
-- (cadeia 061–079 NÃO aplicada), a reação fica só no aparelho com
-- aviso honesto. Esta ponte entrega só a parte de servidor que falta.
-- Não aplicar junto com o rollback. Aplicar só depois do fingerprint
-- read-only conferido na mesma sessão e de aprovação expressa de
-- Gabriel. Backup lógico cifrado com restauração testada continua
-- sendo o gate de qualquer janela de SQL em produção.
--
-- Escopo fechado (e só isso):
--   1. public.moment_reactions: uma reação por usuário por post
--      (PK post_id+uid), só os 6 pets oficiais, FK para
--      moments_posts com ON DELETE CASCADE (apagar o Momento apaga
--      as reações dele na mesma transação, inclusive pelo
--      delete_own_moment da 087, que não conhece esta tabela).
--      SEM FK para profiles de propósito: não acopla com reset de
--      UID/painel (091) nem com exclusão de conta; reação de UID
--      aposentado continua contando no total, mas o "mine" não
--      migra sozinho num reset — limite honesto, decisão futura.
--   2. RPCs do cliente, nas assinaturas exatas que ele já chama:
--      set_moment_reaction(p_post_id uuid, p_reaction text) -> boolean
--      moment_reaction_counts(p_post_ids uuid[])
--        -> table(post_id uuid, reaction text, total integer, mine boolean)
--      p_reaction null remove a minha reação; outro pet troca no
--      lugar (upsert na PK); mesmo pet de novo é o cliente quem
--      traduz para null (toggle). Contagem devolve só agregados +
--      o meu "mine": quem reagiu em post alheio não vaza por RPC.
--   3. Identidade verificada no servidor, nunca UID vindo do
--      cliente (falou_moment_reaction_actor):
--        * UID 1 SÓ com a prova do dono (falou_is_verified_owner);
--          sessão vinculada a um perfil UID 1 sem essa prova NÃO
--          reage como dono (impostor não vira UID 1 aqui);
--        * comum (100000+) e staff (2–50): sessão vinculada
--          (falou_my_uid = profiles.auth_id = auth.uid()), cadastro
--          completo (ou staff verificada, como no
--          falou_can_insert_moment da 087) e SEM banimento vigente
--          (banned_at/banned_until; banido não reage nem lê counts
--          por esta RPC). É a mesma barra social de comentar/curtir
--          da 087 — e-mail confirmado NÃO é exigido do comum porque
--          a verificação por e-mail está desligada na fase de teste
--          (e-mail temporário da equipe); exigir aqui quebraria o
--          teste sem fechar buraco que comentar já não tenha.
--        * UID fora da faixa válida (51–99999 etc.) não reage.
--      Nada aqui bane, oculta, apaga ou rebaixa o UID 1: reagir AO
--      Momento do dono é livre para quem pode reagir; a reação DO
--      dono só nasce da sessão verificada dele.
--   4. Post visível para reagir: existe, hidden_at null, kind
--      moment/momento/story conhecido e story ainda viva
--      (expires_at > now()). Post oculto, story expirada,
--      inexistente ou kind desconhecido devolvem false sem
--      distinguir o motivo (sem oráculo). Remover a MINHA reação
--      é sempre permitido, mesmo se o post ocultou/expirou depois.
--      Counts: post oculto nunca entra (nem para o autor); story
--      expirada só entra para o próprio autor (histórico dele).
--   5. Realtime reconciliado com o cliente: moment_reactions entra
--      na publication supabase_realtime com replica identity
--      default (só PK no "old" de delete/update; nada de FULL).
--      A 067 revogava todo select e o evento nunca chegaria a
--      ninguém por RLS — o "voa + Alguém reagiu ao seu momento"
--      do cliente morreria em silêncio. Aqui o select direto é o
--      mínimo para o evento existir: authenticated lê SÓ a própria
--      reação e as reações aos PRÓPRIOS posts (policy abaixo).
--      Terceiro não lista quem reagiu em post alheio; o autor vê
--      quem reagiu ao Momento dele, que é exatamente o payload que
--      o cliente já espera. Escrita direta continua proibida:
--      insert/update/delete só pelas RPCs security definer.
--   6. Grants mínimos: anon/public sem nada (nem execute, nem
--      select); authenticated só execute nas 2 RPCs (+ helper do
--      ator, que a policy de select precisa executar e que só
--      devolve o UID da própria sessão) e select nas 5 colunas da
--      tabela, sempre filtrado pela policy.
--
-- O que ela NÃO faz: não cria moment_pin/comunicado fixado nem
-- mexe em media_type/story (restos da 067 fora do pedido), não
-- toca profiles/moments_posts (só lê), não toca painel/economia
-- (091: coins/diamonds, grants, denúncias), não toca DM oficial
-- (089), salas (086) nem perfil/Momentos da 087. Pode aplicar
-- antes ou depois da 091: os objetos são disjuntos; se a 091
-- estiver aplicando na mesma hora, o lock_timeout abaixo aborta
-- limpo e é só repetir na janela seguinte. Cadeia 061–079 continua
-- BLOQUEADA/histórica pós-087; a 067 NÃO deve ser aplicada depois
-- desta ponte sem reescrita (ela recriaria as RPCs sem banimento,
-- sem a trava do UID 1 e sem a policy de realtime).
--
-- Idempotente e transacional, fail-closed: estado desconhecido
-- (tabela/RPC/policy/trigger/grant fora das formas conhecidas —
-- ausente, a forma da 067 ou a desta ponte) aborta tudo sem
-- aplicar nada, para reconciliar a partir do fingerprint.
-- Rollback: 092_ponte_momentos_reacoes_pet_rollback.sql —
-- contenção: revoga RPCs/select e tira do Realtime, preservando
-- tabela e reações; o cliente volta ao espelho local com aviso.

begin;

set local lock_timeout = '15s';
set local statement_timeout = '120s';
set local check_function_bodies = off;

-- ============ A. Pré-condições: base pós-087 conhecida ============
do $$
declare
  v_bad text;
  v_n bigint;
  v_pred text;
  v_pub_filtro boolean;
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.moments_posts') is null
     or to_regclass('auth.users') is null then
    raise exception '092 exige public.profiles, public.moments_posts e auth.users (base pós-087).';
  end if;

  -- Colunas que esta ponte lê, com tipos compatíveis. Ausente ou
  -- tipo errado = 087 não aplicada/divergente: aborta, não inventa.
  select string_agg(w.tabela || '.' || w.coluna, ', ')
    into v_bad
    from (values
      ('profiles', 'uid', array['int8', 'int4']),
      ('profiles', 'auth_id', array['uuid']),
      ('profiles', 'registration_complete', array['bool']),
      ('profiles', 'banned_at', array['timestamptz', 'timestamp']),
      ('profiles', 'banned_until', array['timestamptz', 'timestamp']),
      ('moments_posts', 'id', array['uuid']),
      ('moments_posts', 'uid', array['int8', 'int4']),
      ('moments_posts', 'kind', array['text', 'varchar']),
      ('moments_posts', 'hidden_at', array['timestamptz', 'timestamp']),
      ('moments_posts', 'expires_at', array['timestamptz', 'timestamp'])
    ) as w(tabela, coluna, tipos)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = w.tabela
        and c.column_name = w.coluna
        and c.udt_name = any (w.tipos));
  if v_bad is not null then
    raise exception '092: coluna/tipo divergente da base pós-087 (%): parar e reconciliar.', v_bad;
  end if;

  -- Helpers de identidade da 087, forma exata (assinatura, retorno,
  -- security definer onde a 087 define, dono conhecido) e corpo com
  -- o marcador esperado. Helper trocado por outra frente aborta.
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_bad
    from (values
      ('falou_my_uid', '', 'bigint', true, 'auth_id'),
      ('falou_is_verified_owner', '', 'boolean', true,
       'falou_confirmed_auth_email'),
      ('falou_verified_actor_uid', 'p_max_uid bigint', 'bigint', true,
       'panel_revoked_at'),
      ('falou_valid_uid', 'p_uid bigint', 'boolean', null, '100000')
    ) as w(nome, args, retorno, secdef, marcador)
    left join pg_proc p
      on p.pronamespace = 'public'::regnamespace and p.proname = w.nome
   where p.oid is null
      or pg_get_function_identity_arguments(p.oid) <> w.args
      or pg_get_function_result(p.oid) <> w.retorno
      or (w.secdef is not null and p.prosecdef is distinct from w.secdef)
      or pg_get_userbyid(p.proowner) not in ('postgres', 'supabase_admin')
      or coalesce(p.prosrc, '') not like '%' || w.marcador || '%';
  if v_bad is not null then
    raise exception '092: helper de identidade divergente/ausente (%): parar e reconciliar.', v_bad;
  end if;
  -- Overload de helper também é divergência (chamada ambígua).
  select string_agg(proname, ', ') into v_bad
    from (select p.proname
            from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('falou_my_uid', 'falou_is_verified_owner',
               'falou_verified_actor_uid', 'falou_valid_uid')
           group by p.proname having count(*) > 1) d;
  if v_bad is not null then
    raise exception '092: overload de helper de identidade (%): parar e reconciliar.', v_bad;
  end if;

  -- UID 1 único e vínculo sem ambiguidade: duplicado aqui tornaria
  -- "quem reagiu" indeterminado. Contagem, sem dado pessoal.
  select count(*) into v_n from public.profiles where uid = 1;
  if v_n <> 1 then
    raise exception '092: profiles com uid=1 em número divergente (%): parar e reconciliar.', v_n;
  end if;
  if exists (select 1 from public.profiles
              where auth_id is not null
              group by auth_id having count(*) > 1)
     or exists (select 1 from public.profiles
                 group by uid having count(*) > 1) then
    raise exception '092: profiles com uid/auth_id duplicado: parar e reconciliar.';
  end if;

  -- Realtime: publication existe, não é puballtables, e nenhuma
  -- outra publication/filtro alcança moment_reactions.
  if not exists (select 1 from pg_publication
                  where pubname = 'supabase_realtime') then
    raise exception '092: publication supabase_realtime ausente: parar e reconciliar.';
  end if;
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime' and puballtables) then
    raise exception '092: supabase_realtime puballtables: parar e reconciliar.';
  end if;
  select string_agg(pubname, ', ') into v_bad
    from pg_publication_tables
   where schemaname = 'public' and tablename = 'moment_reactions'
     and pubname <> 'supabase_realtime';
  if v_bad is not null then
    raise exception '092: outra publication sobre moment_reactions (%): parar e reconciliar.', v_bad;
  end if;
  -- Compatibilidade de versão: prqual/prattrs (PG15+) e prexcept
  -- (PG19+) não existem em todo Postgres/Supabase. Referência
  -- estática a coluna ausente aborta a ponte inteira, então o
  -- predicado é montado só com as colunas que o catálogo desta
  -- versão tem e executado dinamicamente. Sem nenhuma delas,
  -- filtro/colunas/except nem existem nesta versão: nada a checar.
  select string_agg(
           case a.attname
             when 'prqual' then 'pr.prqual is not null'
             when 'prattrs' then 'pr.prattrs is not null'
             when 'prexcept' then 'pr.prexcept'
           end, ' or ')
    into v_pred
    from pg_attribute a
   where a.attrelid = 'pg_catalog.pg_publication_rel'::regclass
     and a.attname in ('prqual', 'prattrs', 'prexcept')
     and not a.attisdropped;
  if v_pred is not null then
    execute format(
      'select exists ('
      || ' select 1 from pg_catalog.pg_publication_rel pr'
      || ' join pg_catalog.pg_publication pub on pub.oid = pr.prpubid'
      || ' join pg_catalog.pg_class c on c.oid = pr.prrelid'
      || ' join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace'
      || ' where pub.pubname = %L'
      || '   and ns.nspname = %L'
      || '   and c.relname = %L'
      || '   and (%s))',
      'supabase_realtime', 'public', 'moment_reactions', v_pred)
      into v_pub_filtro;
    if v_pub_filtro then
      raise exception '092: filtro/colunas/except em moment_reactions no Realtime: parar e reconciliar.';
    end if;
  end if;
end;
$$;

-- ============ B. Estado prévio de moment_reactions/RPCs ============
-- Ausente (produção conhecida), forma da 067 ou reaplicação desta
-- ponte. Qualquer outra forma aborta sem apagar dado nenhum.
do $$
declare
  v_bad text;
  v_n bigint;
begin
  if to_regclass('public.moment_reactions') is not null then
    if exists (select 1 from pg_class c
                where c.oid = 'public.moment_reactions'::regclass
                  and (c.relkind <> 'r'
                    or pg_get_userbyid(c.relowner)
                       not in ('postgres', 'supabase_admin')
                    or c.relforcerowsecurity)) then
      raise exception '092: moment_reactions com natureza/dono/force-RLS divergente: parar e reconciliar.';
    end if;

    -- Colunas: só as conhecidas, tipos certos, obrigatórias presentes.
    select string_agg(c.column_name || ' é ' || c.udt_name, ', ')
      into v_bad
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'moment_reactions'
       and not exists (
         select 1 from (values
           ('post_id', array['uuid']),
           ('uid', array['int8', 'int4']),
           ('reaction', array['text', 'varchar']),
           ('created_at', array['timestamptz', 'timestamp']),
           ('updated_at', array['timestamptz', 'timestamp'])
         ) as w(coluna, tipos)
         where w.coluna = c.column_name and c.udt_name = any (w.tipos));
    if v_bad is not null then
      raise exception '092: coluna divergente em moment_reactions (%): parar e reconciliar.', v_bad;
    end if;
    if (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'moment_reactions'
           and column_name in ('post_id', 'uid', 'reaction')) <> 3 then
      raise exception '092: moment_reactions sem post_id/uid/reaction: parar e reconciliar.';
    end if;

    -- PK, se existe, é (post_id, uid); FK para moments, se existe,
    -- é cascade; check de reação, se existe, cobre os 6 pets.
    if exists (select 1 from pg_constraint
                where conrelid = 'public.moment_reactions'::regclass
                  and contype = 'p'
                  and pg_get_constraintdef(oid) not like '%(post_id, uid)%') then
      raise exception '092: PK divergente em moment_reactions: parar e reconciliar.';
    end if;
    if exists (select 1 from pg_constraint
                where conrelid = 'public.moment_reactions'::regclass
                  and contype = 'f'
                  and (confrelid <> 'public.moments_posts'::regclass
                    or confdeltype <> 'c')) then
      raise exception '092: FK divergente em moment_reactions (só moments_posts cascade): parar e reconciliar.';
    end if;
    select string_agg(conname, ', ') into v_bad
      from pg_constraint
     where conrelid = 'public.moment_reactions'::regclass
       and contype = 'c'
       and not (pg_get_constraintdef(oid) like '%astuto%'
            and pg_get_constraintdef(oid) like '%carismatico%'
            and pg_get_constraintdef(oid) like '%apaixonado%'
            and pg_get_constraintdef(oid) like '%energetico%'
            and pg_get_constraintdef(oid) like '%misterioso%'
            and pg_get_constraintdef(oid) like '%ousado%');
    if v_bad is not null then
      raise exception '092: check divergente em moment_reactions (%): parar e reconciliar.', v_bad;
    end if;

    -- Policies só as desta ponte; trigger nenhum; view dependente
    -- nenhuma. Semântica desconhecida não é sobrescrita em silêncio.
    select string_agg(policyname, ', ') into v_bad
      from pg_policies
     where schemaname = 'public' and tablename = 'moment_reactions'
       and policyname not in ('moment_reactions select 092',
         'moment_reactions insert 092', 'moment_reactions update 092',
         'moment_reactions delete 092');
    if v_bad is not null then
      raise exception '092: policy desconhecida em moment_reactions (%): parar e reconciliar.', v_bad;
    end if;
    if exists (select 1 from pg_trigger
                where tgrelid = 'public.moment_reactions'::regclass
                  and not tgisinternal) then
      raise exception '092: trigger desconhecido em moment_reactions: parar e reconciliar.';
    end if;
    select string_agg(distinct pg_describe_object(
             d.classid, d.objid, d.objsubid), ', ')
      into v_bad
      from pg_depend d
      join pg_class c on c.oid = d.objid
     where d.refobjid = 'public.moment_reactions'::regclass
       and d.objid <> d.refobjid
       and c.relkind in ('v', 'm');
    if v_bad is not null then
      raise exception '092: view dependente de moment_reactions (%): parar e reconciliar.', v_bad;
    end if;

    -- Dado prévio tem de caber nas regras, senão aborta contando —
    -- nunca apaga/corrige reação alheia para "fazer caber".
    execute $q$
      select count(*) from public.moment_reactions r
       where r.reaction not in ('astuto','carismatico','apaixonado',
               'energetico','misterioso','ousado')
          or not public.falou_valid_uid(r.uid)
          or not exists (select 1 from public.moments_posts p
                          where p.id = r.post_id)
    $q$ into v_n;
    if v_n > 0 then
      raise exception '092: % reação(ões) prévia(s) fora das regras (pet/UID/post): parar e reconciliar.', v_n;
    end if;
    execute $q$
      select count(*) from (
        select post_id, uid from public.moment_reactions
         group by post_id, uid having count(*) > 1) d
    $q$ into v_n;
    if v_n > 0 then
      raise exception '092: % par(es) post/usuário duplicado(s) em moment_reactions: parar e reconciliar.', v_n;
    end if;
  end if;

  -- RPCs/helper prévios: só a forma exata (067 ou reaplicação).
  select string_agg(p.proname || '('
           || pg_get_function_identity_arguments(p.oid) || ') -> '
           || pg_get_function_result(p.oid), ', ')
    into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('set_moment_reaction', 'moment_reaction_counts',
                       'falou_moment_reaction_actor')
     and not exists (
       select 1 from (values
         ('set_moment_reaction', 'p_post_id uuid, p_reaction text',
          'boolean'),
         ('moment_reaction_counts', 'p_post_ids uuid[]',
          'TABLE(post_id uuid, reaction text, total integer, mine boolean)'),
         ('falou_moment_reaction_actor', '', 'bigint')
       ) as w(nome, args, retorno)
       where w.nome = p.proname
         and w.args = pg_get_function_identity_arguments(p.oid)
         and w.retorno = pg_get_function_result(p.oid)
         and p.prosecdef
         and pg_get_userbyid(p.proowner)
             in ('postgres', 'supabase_admin'));
  if v_bad is not null then
    raise exception '092: RPC de reação divergente (%): parar e reconciliar.', v_bad;
  end if;

  -- Grant para papel desconhecido na tabela/RPCs aborta: fechar
  -- grant de cliente conhecido é o trabalho da ponte; papel de
  -- outra frente não é revogado em silêncio.
  select string_agg(distinct coalesce(r.rolname, 'public'), ', ')
    into v_bad
    from (
      select (aclexplode(c.relacl)).grantee as grantee
        from pg_class c
       where c.oid = to_regclass('public.moment_reactions')
         and c.relacl is not null
      union all
      select (aclexplode(p.proacl)).grantee
        from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('set_moment_reaction',
           'moment_reaction_counts', 'falou_moment_reaction_actor')
         and p.proacl is not null
    ) g
    left join pg_roles r on r.oid = g.grantee
   where g.grantee <> 0
     and coalesce(r.rolname, '') not in ('anon', 'authenticated',
       'service_role', 'postgres', 'supabase_admin');
  if v_bad is not null then
    raise exception '092: grant para papel desconhecido no escopo (%): parar e reconciliar.', v_bad;
  end if;
end;
$$;

-- ============ C. Tabela (cria ou reconcilia a forma da 067) ============
create table if not exists public.moment_reactions (
  post_id uuid not null
    references public.moments_posts(id) on delete cascade,
  uid bigint not null,
  reaction text not null check (reaction in
    ('astuto', 'carismatico', 'apaixonado',
     'energetico', 'misterioso', 'ousado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (post_id, uid)
);

-- Forma da 067 (sem updated_at) ganha a coluna; dado antigo fica.
alter table public.moment_reactions
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.moment_reactions'::regclass
                    and contype = 'p') then
    alter table public.moment_reactions
      add primary key (post_id, uid);
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.moment_reactions'::regclass
                    and contype = 'f'
                    and confrelid = 'public.moments_posts'::regclass) then
    alter table public.moment_reactions
      add constraint moment_reactions_post_092_fk
      foreign key (post_id) references public.moments_posts(id)
      on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.moment_reactions'::regclass
                    and contype = 'c') then
    alter table public.moment_reactions
      add constraint moment_reactions_reaction_092_check
      check (reaction in ('astuto', 'carismatico', 'apaixonado',
        'energetico', 'misterioso', 'ousado'));
  end if;
end;
$$;

-- ============ D. Quem pode reagir (identidade verificada) ============
create or replace function public.falou_moment_reaction_actor()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_uid bigint;
begin
  -- Dono só pela prova do dono; nem banimento gravado por engano
  -- no perfil UID 1 rebaixa a sessão verificada dele.
  if public.falou_is_verified_owner() then
    return 1;
  end if;
  v_uid := public.falou_my_uid();
  if v_uid is null or v_uid = 1
     or not public.falou_valid_uid(v_uid) then
    return null;
  end if;
  if exists (
    select 1 from public.profiles p
     where p.uid = v_uid
       and p.auth_id = auth.uid()
       and (p.registration_complete
            or public.falou_verified_actor_uid(50) = v_uid)
       and (p.banned_at is null
            or (p.banned_until is not null
                and p.banned_until <= now()))
  ) then
    return v_uid;
  end if;
  return null;
end;
$$;

-- ============ E. RPCs do cliente ============
create or replace function public.set_moment_reaction(
  p_post_id uuid,
  p_reaction text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_me bigint := public.falou_moment_reaction_actor();
  v_kind text;
  v_hidden_at timestamptz;
  v_expires_at timestamptz;
begin
  if v_me is null then
    raise exception 'Sessão verificada necessária para reagir.'
      using errcode = '42501';
  end if;
  if p_reaction is not null and p_reaction not in
     ('astuto', 'carismatico', 'apaixonado',
      'energetico', 'misterioso', 'ousado') then
    raise exception 'Reação inválida.' using errcode = '22023';
  end if;
  if p_post_id is null then
    return false;
  end if;
  -- Remover a própria reação é sempre permitido (post oculto ou
  -- story expirada depois não prende a reação da pessoa).
  if p_reaction is null then
    delete from public.moment_reactions
     where post_id = p_post_id and uid = v_me;
    return true;
  end if;
  -- FOR SHARE serializa com ocultar/apagar o post: a visibilidade
  -- conferida é a que vale no commit, sem corrida de reação em
  -- post que acabou de ocultar.
  select coalesce(nullif(btrim(lower(p.kind)), ''), 'moment'),
         p.hidden_at, p.expires_at
    into v_kind, v_hidden_at, v_expires_at
    from public.moments_posts p
   where p.id = p_post_id
   for share;
  if not found
     or v_hidden_at is not null
     or v_kind not in ('moment', 'momento', 'story')
     or (v_kind = 'story'
         and (v_expires_at is null or v_expires_at <= now())) then
    return false;
  end if;
  insert into public.moment_reactions (post_id, uid, reaction)
  values (p_post_id, v_me, p_reaction)
  on conflict (post_id, uid) do update
    set reaction = excluded.reaction, updated_at = now();
  return true;
end;
$$;

create or replace function public.moment_reaction_counts(
  p_post_ids uuid[]
)
returns table (post_id uuid, reaction text, total integer, mine boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_me bigint := public.falou_moment_reaction_actor();
begin
  if v_me is null then
    raise exception 'Sessão verificada necessária para reagir.'
      using errcode = '42501';
  end if;
  return query
    select r.post_id, r.reaction, count(*)::integer,
           bool_or(r.uid = v_me)
      from public.moment_reactions r
      join public.moments_posts p on p.id = r.post_id
     where r.post_id in (
             select distinct x
               from unnest(coalesce(p_post_ids[1:200],
                                    '{}'::uuid[])) as x
              where x is not null)
       and p.hidden_at is null
       and coalesce(nullif(btrim(lower(p.kind)), ''), 'moment')
           in ('moment', 'momento', 'story')
       and (coalesce(nullif(btrim(lower(p.kind)), ''), 'moment')
              <> 'story'
            or p.expires_at > now()
            or p.uid = v_me)
     group by r.post_id, r.reaction
     order by r.post_id, r.reaction;
end;
$$;

-- ============ F. RLS, policies e grants mínimos ============
alter table public.moment_reactions enable row level security;
alter table public.moment_reactions replica identity default;

-- Grant de coluna legado sai coluna a coluna antes do canônico
-- (mesma lição da 087: revoke de tabela não apaga grant de coluna
-- em toda versão). Depois, só o select mínimo do Realtime.
do $$
declare
  r record;
begin
  for r in
    select a.attname as col
      from pg_attribute a
     where a.attrelid = 'public.moment_reactions'::regclass
       and a.attnum > 0 and not a.attisdropped
  loop
    execute format(
      'revoke select (%I), insert (%I), update (%I), references (%I) '
      || 'on public.moment_reactions from public, anon, authenticated',
      r.col, r.col, r.col, r.col);
  end loop;
end;
$$;
revoke all on public.moment_reactions from public, anon, authenticated;
grant select (post_id, uid, reaction, created_at, updated_at)
  on public.moment_reactions to authenticated;

drop policy if exists "moment_reactions select 092"
  on public.moment_reactions;
drop policy if exists "moment_reactions insert 092"
  on public.moment_reactions;
drop policy if exists "moment_reactions update 092"
  on public.moment_reactions;
drop policy if exists "moment_reactions delete 092"
  on public.moment_reactions;

-- Só a minha reação e as reações aos meus posts: é o que faz o
-- evento de Realtime chegar a quem o cliente espera (autor do
-- post + quem reagiu) sem abrir a lista de quem reagiu em post
-- alheio. O subselect do ator roda uma vez (initplan).
create policy "moment_reactions select 092"
  on public.moment_reactions
  for select to authenticated
  using (
    uid = (select public.falou_moment_reaction_actor())
    or exists (
      select 1 from public.moments_posts p
       where p.id = post_id
         and p.uid = (select public.falou_moment_reaction_actor())));
create policy "moment_reactions insert 092"
  on public.moment_reactions
  for insert to anon, authenticated
  with check (false);
create policy "moment_reactions update 092"
  on public.moment_reactions
  for update to anon, authenticated
  using (false) with check (false);
create policy "moment_reactions delete 092"
  on public.moment_reactions
  for delete to anon, authenticated
  using (false);

revoke all on function public.falou_moment_reaction_actor()
  from public, anon;
grant execute on function public.falou_moment_reaction_actor()
  to authenticated;
revoke all on function public.set_moment_reaction(uuid, text)
  from public, anon;
grant execute on function public.set_moment_reaction(uuid, text)
  to authenticated;
revoke all on function public.moment_reaction_counts(uuid[])
  from public, anon;
grant execute on function public.moment_reaction_counts(uuid[])
  to authenticated;

-- ============ G. Realtime ============
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public' and tablename = 'moment_reactions'
  ) then
    alter publication supabase_realtime
      add table public.moment_reactions;
  end if;
end;
$$;

-- ============ H. Pós-condições (divergiu, aborta tudo) ============
do $$
declare
  v_bad text;
begin
  if (select count(*) from information_schema.columns
       where table_schema = 'public'
         and table_name = 'moment_reactions') <> 5
     or not exists (select 1 from pg_constraint
                     where conrelid = 'public.moment_reactions'::regclass
                       and contype = 'p'
                       and pg_get_constraintdef(oid)
                           like '%(post_id, uid)%')
     or not exists (select 1 from pg_constraint
                     where conrelid = 'public.moment_reactions'::regclass
                       and contype = 'f' and confdeltype = 'c'
                       and confrelid
                           = 'public.moments_posts'::regclass)
     or not exists (select 1 from pg_class
                     where oid = 'public.moment_reactions'::regclass
                       and relrowsecurity and not relforcerowsecurity
                       and relreplident = 'd') then
    raise exception '092 pós-condição: tabela/PK/FK/RLS/replica divergente.';
  end if;

  select string_agg(policyname || ':' || cmd, ', ') into v_bad
    from pg_policies
   where schemaname = 'public' and tablename = 'moment_reactions'
     and policyname not in ('moment_reactions select 092',
       'moment_reactions insert 092', 'moment_reactions update 092',
       'moment_reactions delete 092');
  if v_bad is not null
     or (select count(*) from pg_policies
          where schemaname = 'public'
            and tablename = 'moment_reactions') <> 4 then
    raise exception '092 pós-condição: policies divergentes (%).', v_bad;
  end if;

  -- Cliente: anon/public sem nada; authenticated só select na
  -- tabela e execute nas 3 funções. service_role/dono ficam como
  -- estão (superfície do operador, não do cliente).
  if has_table_privilege('anon', 'public.moment_reactions', 'select')
     or has_table_privilege('anon', 'public.moment_reactions', 'insert')
     or has_table_privilege('authenticated',
          'public.moment_reactions', 'insert')
     or has_table_privilege('authenticated',
          'public.moment_reactions', 'update')
     or has_table_privilege('authenticated',
          'public.moment_reactions', 'delete')
     or has_table_privilege('authenticated',
          'public.moment_reactions', 'truncate')
     or not has_column_privilege('authenticated',
          'public.moment_reactions', 'post_id', 'select')
     or not has_column_privilege('authenticated',
          'public.moment_reactions', 'uid', 'select')
     or not has_column_privilege('authenticated',
          'public.moment_reactions', 'reaction', 'select')
     or has_column_privilege('authenticated',
          'public.moment_reactions', 'post_id', 'insert')
     or has_column_privilege('authenticated',
          'public.moment_reactions', 'post_id', 'update')
     or has_column_privilege('anon',
          'public.moment_reactions', 'post_id', 'select')
     or has_function_privilege('anon',
          'public.set_moment_reaction(uuid,text)', 'execute')
     or has_function_privilege('anon',
          'public.moment_reaction_counts(uuid[])', 'execute')
     or has_function_privilege('anon',
          'public.falou_moment_reaction_actor()', 'execute')
     or not has_function_privilege('authenticated',
          'public.set_moment_reaction(uuid,text)', 'execute')
     or not has_function_privilege('authenticated',
          'public.moment_reaction_counts(uuid[])', 'execute') then
    raise exception '092 pós-condição: grant de cliente divergente.';
  end if;
  select string_agg(distinct coalesce(r.rolname, 'public'), ', ')
    into v_bad
    from (
      select (aclexplode(c.relacl)).grantee as grantee
        from pg_class c
       where c.oid = 'public.moment_reactions'::regclass
         and c.relacl is not null
      union all
      select (aclexplode(a.attacl)).grantee
        from pg_attribute a
       where a.attrelid = 'public.moment_reactions'::regclass
         and a.attacl is not null
    ) g
    left join pg_roles r on r.oid = g.grantee
   where g.grantee = 0
      or coalesce(r.rolname, '') not in ('authenticated',
        'service_role', 'postgres', 'supabase_admin');
  if v_bad is not null then
    raise exception '092 pós-condição: grant residual na tabela (%).', v_bad;
  end if;

  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime'
                    and schemaname = 'public'
                    and tablename = 'moment_reactions') then
    raise exception '092 pós-condição: moment_reactions fora do Realtime.';
  end if;
end;
$$;

commit;
