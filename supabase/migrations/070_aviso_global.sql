-- Fallou — migração 070 (aviso global: endurecimento do servidor)
-- Gabriel aprovou o aviso global em 2026-12-16 23:21 -03. Rode
-- DEPOIS da 069. Idempotente e transacional; NÃO aplicar junto do
-- rollback. NÃO foi aplicada por esta entrega.
--
-- Contexto de numeração: a tarefa pedia "069_aviso_global", mas a
-- frente paralela do painel refinado ocupou a 069 e já incluiu nela
-- (seção E) a tabela global_announcements + o contrato de RPCs que
-- o cliente usa (admin_create_announcement / active_announcements /
-- admin_list_announcements / admin_cancel_announcement, kinds
-- maintenance/activity/general), pedindo revisão da frente de
-- servidor. Esta 070 é essa revisão: mantém tabela, contrato e
-- cliente intactos e fecha os buracos da seção E:
--
-- 1. active_announcements era legível por ANON e devolvia a linha
--    inteira, inclusive idempotency_key de todo aviso ativo para
--    qualquer um. Agora: só usuário logado com sessão vinculada a
--    um perfil (falou_my_uid()), e as RPCs de leitura devolvem só
--    as colunas públicas — chave de idempotência não sai do banco.
-- 2. Sem teto de envio: sessão sequestrada de UID 2/3 podia inundar
--    o app de bolhas. Agora: máx. 5 avisos ativos/agendados ao
--    mesmo tempo e 10 envios/hora por ator (aviso global é raro).
-- 3. Título/texto eram cortados em silêncio e aceitavam 1 caractere
--    e caracteres de controle (quebra de linha no título). Agora o
--    servidor recusa fora de 3–80 / 3–280 e com controle — erro
--    visível no painel, nada truncado pelas costas de quem enviou.
-- 4. Início no passado além da tolerância de relógio (5 min) é
--    recusado; duração continua máx. 7 dias e agendamento máx.
--    30 dias (janela da 069), expiração sempre comparada com o
--    now() do servidor — relógio do celular não estica aviso.
-- 5. Constraints de defesa em profundidade na tabela (created_by e
--    cancelled_by entre 1 e 3, tamanhos, cancelamento consistente,
--    duração ≤ 7 dias) e revoke explícito de acesso direto: só RPC
--    SECURITY DEFINER toca a tabela.
-- 6. Cancelar aviso já expirado não gera linha de auditoria
--    enganosa (ele já sumiu sozinho); já cancelado continua
--    idempotente sem segunda auditoria.
--
-- Hierarquia (decisão registrada): envia o painel completo, UID
-- 1–3 verificados (falou_verified_actor_uid(3): sessão confirmada +
-- perfil 1–3 + não banido + painel não retirado). Aviso global é
-- ferramenta operacional do painel (manutenção/atividade), não a
-- transmissão oficial — essa continua SÓ do UID 1 porque fala como
-- "Fallou Oficial" na DM de todo mundo. UID 2/3 já têm o painel
-- completo de dono; só não distribuem cristais nem a Moldura
-- Oficial, e aviso de manutenção não pode esperar o dono acordar.
-- A bolha assina a origem (UID 1 = Fallou Oficial; 2/3 = Equipe
-- Fallou · UID n), quem enviou/cancelou fica no Registro
-- (admin_audit_log da 069, ações announcement_create/cancel) e o
-- cancelamento é hierárquico: UID 1 cancela qualquer um, UID 2/3
-- só os próprios. Se o Gabriel quiser só UID 1, é trocar o (3) por
-- (1) nas três RPCs admin.
--
-- Realtime: o cliente usa ping broadcast (fallou-global-
-- announcements, mesmo padrão do balão de presente) + reconferência
-- a cada 30 s e ao voltar para a aba. O ping só manda reler pela
-- RPC — texto de aviso nunca trafega no broadcast, então ping
-- forjado no máximo causa uma releitura. Por isso a tabela NÃO
-- entra na publication supabase_realtime nem ganha política de
-- SELECT: aviso agendado não vaza antes da hora por leitura direta.
-- Limite honesto: se o aparelho de quem enviou/cancelou cair antes
-- do ping, os outros veem a mudança na reconferência de até 30 s.
--
-- Ordem de aplicação: 069 e depois 070, ANTES de publicar o
-- cliente novo. Sem as migrações, a bolha fica vazia em silêncio e
-- o envio no painel falha fechado com erro visível — nenhum aviso
-- real sai sem o servidor.

begin;

set local check_function_bodies = off;

-- ============ A. Constraints + acesso direto fechado ============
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

commit;
