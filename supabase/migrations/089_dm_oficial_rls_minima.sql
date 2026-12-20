-- Fallou Chat Voice — migração 089 (ponte DM oficial, RLS-first mínima)
-- Base criador A (88) + enxertos obrigatórios 1-5 do julgamento fase 2
-- (final, substituto do B): banido vigente não envia; anúncio assinado
-- e aviso de painel de UID 2/3 só com falou_verified_actor_uid(3);
-- grants por coluna + kind/megaphone_key congelados; export do próprio
-- oficial no cliente; sem fallback de delete direto no cliente.
-- NÃO aplicar sem a ordem: cliente tolerante publicado -> fingerprint
-- somente-leitura fresco (089_fingerprint_producao_somente_leitura.sql)
-- -> backup lógico cifrado com restore testado -> SQL na mesma sessão
-- do fingerprint (abort em divergência) -> conferência como comum
-- novo/antigo, UID 2/3 e UID 1. Aprovação de Gabriel antes de tudo.
--
-- Base reconciliada: produção pós-086/087 (identidade verificada no
-- servidor: falou_my_uid por profiles.auth_id, falou_verified_actor_uid
-- por e-mail confirmado + vínculo, dono só pelo e-mail reservado
-- confirmado). A cadeia 061-079 NÃO rodou e NÃO pode rodar crua depois
-- da 087; esta ponte não depende dela. Aceita só variantes conhecidas
-- de direct_messages: colunas da 015, com ou sem kind/megaphone_key da
-- 065; políticas 019/029/062/065/075 ou já as desta 089; trigger da
-- 025/034 ou já o desta 089. Qualquer objeto desconhecido aborta a
-- transação inteira (fail-closed), sem tocar em dado nenhum.
--
-- Brecha que fecha (029 transitória ainda vigente sem a cadeia):
-- falou_uid_linked(0) é sempre falso (não existe perfil UID 0), então
-- o ramo legado das políticas de select/delete da 029 libera QUALQUER
-- sessão authenticated (conta nova aberta, sem vínculo) a ler e apagar
-- toda DM oficial (from_uid 0) de qualquer destinatário. O trigger da
-- 034 e o admin_clear_official da 035 aceitam falou_my_uid() entre 1
-- e 3 sem prova de e-mail confirmado, painel ativo ou banimento: UID
-- 2/3 forja oficial e limpa o canal; a regra do produto é oficial só
-- UID 1 verificado e /clear só UID 1.
--
-- Regra final:
-- - SELECT: só participante (falou_my_uid em from_uid/to_uid). Oficial
--   só o destinatário lê. Exceção estreita: o próprio UID 1 verificado
--   lê as oficiais que enviou (RETURNING do insert e conferência da
--   transmissão); isso não expõe o UID 1 a ninguém.
-- - INSERT comum: from_uid é a própria sessão vinculada, destino é
--   perfil existente e válido, nunca 0. INSERT oficial (from_uid 0):
--   só falou_verified_actor_uid(1) = 1. UID 2/3 anuncia assinado como
--   ele mesmo (from_uid próprio), nunca como oficial; o formato
--   assinado de anúncio/painel ([cargo] nome: ...) de UID 2/3 só sai
--   com falou_verified_actor_uid(3) = o próprio UID (e-mail confirmado
--   do perfil, painel ativo, sem banimento). DM pessoal de 2/3 sem o
--   formato assinado continua pela sessão vinculada (recomendação do
--   julgamento: não travar a DM pessoal da staff).
-- - Banido vigente lê o que recebeu (inclusive o aviso), mas não
--   envia DM nenhuma. UID 1 é intocável: nunca cai na regra de banido.
-- - UPDATE: só o destinatário marca lida (grant só em read_at);
--   conteúdo imutável (trigger), kind/megaphone_key congelados.
-- - DELETE direto: fechado (sem grant e política false). Apagar DM
--   comum só participante, pelas RPCs delete_dm_conversation e
--   delete_my_dm_conversations, que recusam o oficial. Apagar oficial
--   só UID 1 verificado, via admin_clear_official (/clear).
-- - anon/public: nenhum grant na tabela. Realtime segue a política de
--   SELECT; replica identity volta ao padrão (chave primária).
-- - Entrada aberta preservada: nada aqui pede convite; conta nova
--   vinculada lê e envia a própria DM normalmente. Sessão sem vínculo
--   (auth_id nulo) não lê nem envia DM até vincular (080/082/083).
-- Se abortar, nada foi aplicado: rode rollback; na mesma sessão e
-- reconcilie a variante pelo fingerprint antes de tentar de novo.

begin;
set local check_function_bodies = off;
set local statement_timeout = '60s';

-- ============ A. Preconditions / fingerprint (aborta em variante
-- desconhecida, antes de qualquer escrita) ============
do $$
declare
  v_cols text[];
  v_extra text[];
  v_policies text[];
  v_triggers text[];
  v_def text;
begin
  if to_regclass('public.direct_messages') is null
     or to_regclass('public.profiles') is null then
    raise exception '089 aborta: direct_messages/profiles ausentes.';
  end if;

  if not (select relrowsecurity from pg_class
           where oid = 'public.direct_messages'::regclass) then
    raise exception '089 aborta: RLS desligada em direct_messages (deriva desconhecida).';
  end if;

  select array_agg(column_name order by column_name) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'direct_messages';
  select array_agg(c order by c) into v_extra
    from unnest(v_cols) as c
   where c not in ('id', 'from_uid', 'to_uid', 'text', 'audio_url',
                   'audio_duration', 'created_at', 'read_at',
                   'kind', 'megaphone_key');
  if v_extra is not null then
    raise exception '089 aborta: colunas desconhecidas em direct_messages: %.', v_extra;
  end if;
  if not (array['id', 'from_uid', 'to_uid', 'text', 'created_at'] <@ v_cols) then
    raise exception '089 aborta: colunas base da 015 ausentes em direct_messages.';
  end if;
  if ('kind' = any (v_cols)) <> ('megaphone_key' = any (v_cols)) then
    raise exception '089 aborta: kind sem megaphone_key (ou o inverso) é variante desconhecida.';
  end if;

  if exists (
    select 1 from (values ('uid'), ('email'), ('auth_id'),
                          ('banned_at'), ('banned_until'),
                          ('panel_revoked_at'),
                          ('registration_complete')) as need(c)
     where not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles'
          and column_name = need.c)
  ) then
    raise exception '089 aborta: profiles sem colunas da 087 (identidade verificada).';
  end if;

  if to_regprocedure('public.falou_my_uid()') is null
     or to_regprocedure('public.falou_verified_actor_uid(bigint)') is null
     or to_regprocedure('public.falou_is_verified_owner()') is null
     or to_regprocedure('public.falou_valid_uid(bigint)') is null
     or to_regprocedure('public.falou_uid_linked(bigint)') is null then
    raise exception '089 aborta: helpers de identidade pós-087 ausentes.';
  end if;

  select pg_get_functiondef('public.falou_my_uid()'::regprocedure) into v_def;
  if position('auth_id' in v_def) = 0 then
    raise exception '089 aborta: falou_my_uid sem vínculo auth_id (variante desconhecida).';
  end if;
  select pg_get_functiondef('public.falou_verified_actor_uid(bigint)'::regprocedure) into v_def;
  if position('falou_confirmed_auth_email' in v_def) = 0
     and position('email_confirmed_at' in v_def) = 0 then
    raise exception '089 aborta: falou_verified_actor_uid sem prova de e-mail confirmado.';
  end if;
  select pg_get_functiondef('public.falou_valid_uid(bigint)'::regprocedure) into v_def;
  if position('100000' in v_def) = 0 then
    raise exception '089 aborta: falou_valid_uid fora do piso 100000 pós-087.';
  end if;

  select array_agg(policyname order by policyname) into v_policies
    from pg_policies
   where schemaname = 'public' and tablename = 'direct_messages';
  if v_policies is not null and exists (
    select 1 from unnest(v_policies) as p
     where p not in ('public all direct_messages',
                     'direct_messages select', 'direct_messages insert',
                     'direct_messages update', 'direct_messages delete')
  ) then
    raise exception '089 aborta: política desconhecida em direct_messages: %.', v_policies;
  end if;

  select array_agg(tgname order by tgname) into v_triggers
    from pg_trigger
   where tgrelid = 'public.direct_messages'::regclass
     and not tgisinternal;
  if v_triggers is not null and exists (
    select 1 from unnest(v_triggers) as t
     where t not in ('falou_protect_direct_message',
                     'falou_protect_dm_kind', 'falou_rate_dm')
  ) then
    raise exception '089 aborta: trigger desconhecida em direct_messages: %.', v_triggers;
  end if;

  if exists (select 1 from public.profiles where uid = 0) then
    raise exception '089 aborta: existe perfil UID 0 (identidade oficial não é pessoa).';
  end if;
  if (select count(*) from public.profiles where uid = 1) <> 1 then
    raise exception '089 aborta: perfil UID 1 ausente ou duplicado.';
  end if;
end;
$$;

-- ============ B. Helper estreito: destino existe ============
-- SECURITY DEFINER só para responder sim/não sem depender da RLS de
-- profiles; não devolve dado de perfil nenhum.
create or replace function public.falou_dm_profile_exists(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- 089
  select p_uid is not null and exists (
    select 1 from public.profiles where uid = p_uid);
$$;
revoke all on function public.falou_dm_profile_exists(bigint)
  from public, anon;
grant execute on function public.falou_dm_profile_exists(bigint)
  to authenticated;

-- Banido vigente (enxerto C): definer só para responder sim/não sem
-- depender da RLS de profiles; não devolve dado de perfil nenhum.
-- UID 1 nunca é banido aqui (intocável, regra da casa).
create or replace function public.falou_dm_sender_banned(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- 089 final
  select p_uid is not null and p_uid <> 1 and exists (
    select 1 from public.profiles p
     where p.uid = p_uid
       and p.banned_at is not null
       and (p.banned_until is null or p.banned_until > now()));
$$;
revoke all on function public.falou_dm_sender_banned(bigint)
  from public, anon;
grant execute on function public.falou_dm_sender_banned(bigint)
  to authenticated;

-- Helpers usados em política/trigger rodam como quem consulta.
revoke all on function public.falou_my_uid() from public, anon;
grant execute on function public.falou_my_uid() to authenticated;
revoke all on function public.falou_verified_actor_uid(bigint)
  from public, anon;
grant execute on function public.falou_verified_actor_uid(bigint)
  to authenticated;
revoke all on function public.falou_is_verified_owner()
  from public, anon;
grant execute on function public.falou_is_verified_owner()
  to authenticated;
revoke all on function public.falou_valid_uid(bigint)
  from public, anon;
grant execute on function public.falou_valid_uid(bigint)
  to authenticated;

-- ============ C. Grants por coluna: anon fora, delete direto fora,
-- update só read_at (enxerto C; kind/megaphone_key sem grant nenhum
-- para cliente, logo nem adulterar kind o destinatário consegue) ====
revoke all on table public.direct_messages from public, anon, authenticated;
do $$
declare r record;
begin
  for r in
    select column_name from information_schema.columns
     where table_schema = 'public' and table_name = 'direct_messages'
  loop
    execute format(
      'revoke all (%I) on table public.direct_messages from public, anon, authenticated',
      r.column_name);
  end loop;
end;
$$;
grant select (id, from_uid, to_uid, text, audio_url,
              audio_duration, created_at, read_at)
  on table public.direct_messages to authenticated;
grant insert (from_uid, to_uid, text, audio_url, audio_duration)
  on table public.direct_messages to authenticated;
grant update (read_at)
  on table public.direct_messages to authenticated;
-- Sem grant de tabela, sem delete/truncate/references/trigger para
-- cliente; anon/public sem grant nenhum. Cliente lê colunas
-- explícitas (nunca select *), então coluna nova futura não quebra
-- nem vaza por esta ponte.

-- ============ D. Políticas (participante; oficial só destinatário
-- e o UID 1 verificado que enviou) ============
drop policy if exists "public all direct_messages" on public.direct_messages;
drop policy if exists "direct_messages select" on public.direct_messages;
drop policy if exists "direct_messages insert" on public.direct_messages;
drop policy if exists "direct_messages update" on public.direct_messages;
drop policy if exists "direct_messages delete" on public.direct_messages;

create policy "direct_messages select" on public.direct_messages
  for select
  to authenticated
  using (
    (select public.falou_my_uid()) in (from_uid, to_uid)
    or (from_uid = 0
        and (select public.falou_verified_actor_uid(1)) = 1)
  );

-- Insert direto nunca forja megafone (065): se as colunas existem,
-- kind precisa ser dm e megaphone_key nula; megafone só pela RPC
-- SECURITY DEFINER da cadeia reconciliada, fora desta ponte.
do $$
declare
  v_kind_clause text := '';
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'direct_messages'
                and column_name = 'kind') then
    v_kind_clause := ' and kind = ''dm'' and megaphone_key is null';
  end if;
  execute format(
    'create policy "direct_messages insert" on public.direct_messages '
    'for insert to authenticated with check ('
    '  public.falou_valid_uid(to_uid) and to_uid <> 0 '
    '  and public.falou_dm_profile_exists(to_uid)'
    '  and ('
    '    (from_uid = 0'
    '     and (select public.falou_verified_actor_uid(1)) = 1)'
    '    or (from_uid <> 0'
    '        and from_uid = (select public.falou_my_uid())'
    '        and public.falou_valid_uid(from_uid))'
    '  )%s'
    ')', v_kind_clause);
end;
$$;

create policy "direct_messages update" on public.direct_messages
  for update
  to authenticated
  using ((select public.falou_my_uid()) = to_uid)
  with check ((select public.falou_my_uid()) = to_uid);

create policy "direct_messages delete" on public.direct_messages
  for delete
  to authenticated
  using (false);

-- ============ E. Trigger de defesa em profundidade ============
-- Repete a regra mesmo se uma política futura afrouxar. Escrita de
-- RPC SECURITY DEFINER (dono postgres) e service_role (API do
-- servidor) não passa por aqui; cliente direto passa sempre.
create or replace function public.falou_protect_direct_message()
returns trigger
language plpgsql
as $$
begin
  -- 089
  if current_user in ('postgres', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.from_uid = 0 then
      if public.falou_verified_actor_uid(1) is distinct from 1 then
        raise exception 'Transmissão oficial é só do UID 1 verificado.'
          using errcode = '42501';
      end if;
    elsif NEW.from_uid = 1 then
      if not public.falou_is_verified_owner() then
        raise exception 'Mensagem do dono exige a sessão verificada do dono.'
          using errcode = '42501';
      end if;
    elsif public.falou_my_uid() is distinct from NEW.from_uid then
      raise exception 'DM só sai da própria sessão vinculada.'
        using errcode = '42501';
    end if;
    if NEW.from_uid <> 0 and not public.falou_valid_uid(NEW.from_uid) then
      raise exception 'UID inválido.' using errcode = '42501';
    end if;
    if not public.falou_valid_uid(NEW.to_uid) or NEW.to_uid = 0
       or not public.falou_dm_profile_exists(NEW.to_uid) then
      raise exception 'UID de destino inválido.' using errcode = '42501';
    end if;
    -- Enxerto C: banido vigente lê o aviso, mas não envia. O oficial
    -- (from_uid 0) é do UID 1 verificado e nunca cai aqui; DM comum
    -- do UID 1 também não (intocável).
    if NEW.from_uid <> 0
       and public.falou_dm_sender_banned(NEW.from_uid) then
      raise exception 'Conta banida não envia mensagem.'
        using errcode = '42501';
    end if;
    -- Enxerto C: anúncio assinado em massa e aviso de painel de
    -- UID 2/3 nascem no formato [cargo] nome: texto (Mensagem e
    -- AdminPanel). Nesse formato, só com ator verificado completo
    -- (e-mail confirmado do perfil, painel ativo, sem banimento):
    -- sessão vinculada sem e-mail confirmado, revogada ou banida
    -- não fala como equipe para ninguém. DM pessoal de 2/3 sem o
    -- formato assinado segue pela sessão vinculada.
    if NEW.from_uid in (2, 3)
       and coalesce(NEW.text, '') ~ '^[[][^]]{1,60}[]] [^:]{1,80}: '
       and public.falou_verified_actor_uid(3) is distinct from NEW.from_uid then
      raise exception 'Anúncio/aviso assinado da equipe exige conta verificada (e-mail confirmado e painel ativo).'
        using errcode = '42501';
    end if;
    NEW.text := left(coalesce(NEW.text, ''), 2000);
    if NEW.audio_duration is not null then
      NEW.audio_duration := least(greatest(NEW.audio_duration, 0), 300);
    end if;
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    if public.falou_my_uid() is distinct from OLD.to_uid then
      raise exception 'Só o destinatário marca a DM como lida.'
        using errcode = '42501';
    end if;
    NEW.id := OLD.id;
    NEW.from_uid := OLD.from_uid;
    NEW.to_uid := OLD.to_uid;
    NEW.text := OLD.text;
    NEW.audio_url := OLD.audio_url;
    NEW.audio_duration := OLD.audio_duration;
    NEW.created_at := OLD.created_at;
    return NEW;
  end if;
  raise exception 'DM não se apaga direto na tabela.'
    using errcode = '42501';
end;
$$;

drop trigger if exists falou_protect_direct_message
  on public.direct_messages;
create trigger falou_protect_direct_message
  before insert or update or delete on public.direct_messages
  for each row execute function public.falou_protect_direct_message();

-- Enxerto 2 (defesa em profundidade): se kind/megaphone_key existem
-- (variante 065), cliente direto nunca cria megafone nem adultera
-- kind/megaphone_key depois — mesmo se um grant futuro afrouxar.
-- Sem as colunas, a trigger não existe (nada para congelar).
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'direct_messages'
                and column_name = 'kind') then
    execute $fn$
      create or replace function public.falou_protect_dm_kind()
      returns trigger
      language plpgsql
      as $body$
      begin
        -- 089 final
        if current_user in ('postgres', 'service_role') then
          if TG_OP = 'DELETE' then return OLD; end if;
          return NEW;
        end if;
        if TG_OP = 'INSERT' then
          NEW.kind := 'dm';
          NEW.megaphone_key := null;
          return NEW;
        end if;
        if TG_OP = 'UPDATE' then
          NEW.kind := OLD.kind;
          NEW.megaphone_key := OLD.megaphone_key;
          return NEW;
        end if;
        return OLD;
      end;
      $body$;
    $fn$;
    execute 'revoke all on function public.falou_protect_dm_kind() '
            'from public, anon, authenticated';
    execute 'drop trigger if exists falou_protect_dm_kind '
            'on public.direct_messages';
    execute 'create trigger falou_protect_dm_kind '
            'before insert or update or delete '
            'on public.direct_messages for each row '
            'execute function public.falou_protect_dm_kind()';
  else
    execute 'drop trigger if exists falou_protect_dm_kind '
            'on public.direct_messages';
  end if;
end;
$$;

-- ============ F. Apagar: comum só participante (RPC), oficial só
-- UID 1 via /clear ============
-- Semântica de produto já vigente no cliente (075): apagar a conversa
-- apaga os dois sentidos do par. O oficial nunca entra nestas RPCs.
do $$
declare
  v_megaphone_clause text := '';
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public'
                and table_name = 'direct_messages'
                and column_name = 'kind') then
    v_megaphone_clause := ' and coalesce(kind, ''dm'') <> ''megaphone''';
  end if;
  execute format(
    'create or replace function public.delete_dm_conversation(p_other_uid bigint) '
    'returns integer language plpgsql security definer '
    'set search_path = public, auth as $fn$ '
    'declare me bigint := public.falou_my_uid(); v_count integer; '
    'begin '
    '  if me is null then '
    '    raise exception ''Sessão não confirmada. Nada foi apagado.'' using errcode = ''42501''; '
    '  end if; '
    '  if p_other_uid is null or p_other_uid = 0 then '
    '    raise exception ''O canal Fallou Oficial não pode ser apagado.'' using errcode = ''42501''; '
    '  end if; '
    '  if p_other_uid = me then '
    '    raise exception ''Conversa com a própria conta não pode ser apagada assim.'' using errcode = ''42501''; '
    '  end if; '
    '  delete from public.direct_messages '
    '   where ((from_uid = me and to_uid = p_other_uid) '
    '      or (from_uid = p_other_uid and to_uid = me))%s; '
    '  get diagnostics v_count = row_count; '
    '  return v_count; '
    'end; $fn$', v_megaphone_clause);
  execute format(
    'create or replace function public.delete_my_dm_conversations() '
    'returns integer language plpgsql security definer '
    'set search_path = public, auth as $fn$ '
    'declare me bigint := public.falou_my_uid(); v_count integer; '
    'begin '
    '  if me is null then '
    '    raise exception ''Sessão não confirmada. Nada foi apagado.'' using errcode = ''42501''; '
    '  end if; '
    '  delete from public.direct_messages '
    '   where ((from_uid = me and to_uid <> 0) '
    '      or (to_uid = me and from_uid <> 0))%s; '
    '  get diagnostics v_count = row_count; '
    '  return v_count; '
    'end; $fn$', v_megaphone_clause);
end;
$$;
revoke all on function public.delete_dm_conversation(bigint)
  from public, anon;
grant execute on function public.delete_dm_conversation(bigint)
  to authenticated;
revoke all on function public.delete_my_dm_conversations()
  from public, anon;
grant execute on function public.delete_my_dm_conversations()
  to authenticated;

create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_count integer;
begin
  -- 089
  if public.falou_verified_actor_uid(1) is distinct from 1 then
    raise exception 'Só o UID 1 pode usar o /clear no canal oficial.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official() to authenticated;

-- ============ G. Realtime: mesma política de SELECT, sem payload
-- antigo completo ============
alter table public.direct_messages replica identity default;
do $$
begin
  if exists (select 1 from pg_publication
              where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime'
                        and schemaname = 'public'
                        and tablename = 'direct_messages') then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
end;
$$;

-- ============ H. Pós-condição dentro da transação ============
do $$
begin
  if exists (
    select 1 from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'direct_messages'
       and grantee in ('anon', 'PUBLIC')
  ) then
    raise exception '089 aborta: grant residual para anon/public em direct_messages.';
  end if;
  if exists (
    select 1 from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'direct_messages'
       and grantee = 'authenticated'
  ) then
    raise exception '089 aborta: authenticated ainda tem grant de tabela (só coluna vale).';
  end if;
  -- Grants de coluna exatos (enxerto C): nada além do mínimo, e
  -- kind/megaphone_key sem grant nenhum para cliente.
  if exists (
    select 1 from information_schema.column_privileges
     where table_schema = 'public' and table_name = 'direct_messages'
       and grantee in ('anon', 'authenticated', 'PUBLIC')
       and not (grantee = 'authenticated' and (
         (privilege_type = 'SELECT' and column_name in
           ('id', 'from_uid', 'to_uid', 'text', 'audio_url',
            'audio_duration', 'created_at', 'read_at'))
         or (privilege_type = 'INSERT' and column_name in
           ('from_uid', 'to_uid', 'text', 'audio_url',
            'audio_duration'))
         or (privilege_type = 'UPDATE' and column_name = 'read_at')))
  ) then
    raise exception '089 aborta: grant de coluna divergente em direct_messages.';
  end if;
  if (select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'direct_messages') <> 4 then
    raise exception '089 aborta: conjunto de políticas final inesperado.';
  end if;
end;
$$;

commit;
