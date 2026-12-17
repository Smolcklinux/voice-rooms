-- Fallou — migração 077 (Perguntas, feedback e sugestões)
-- Gabriel, 2026-12-17: a caixa fica no Eu; a fila é do responsável de
-- marketing no painel completo e ele encaminha para o WhatsApp pessoal
-- do Gabriel. O número NÃO é gravado nesta migração nem no cliente:
-- só o UID 1 cadastra pelo painel e só UID 1–3 verificados recebem o
-- número pela RPC da fila. Usuário comum nunca lê a fila nem o número.
-- Rode DEPOIS da 076. Idempotente e transacional. NÃO aplicada nesta
-- entrega; mostrar ao Gabriel antes de aplicar.

begin;

set local check_function_bodies = off;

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
  author_uid bigint := public.falou_my_uid();
  clean_body text := btrim(coalesce(p_body, ''));
  clean_key text := btrim(coalesce(p_idempotency_key, ''));
  existing public.feedback_messages%rowtype;
  created public.feedback_messages%rowtype;
begin
  if author_uid is null then
    raise exception 'Entre na sua conta para enviar pergunta, feedback ou sugestão.'
      using errcode = '42501';
  end if;
  if exists (
    select 1 from public.profiles p
     where p.uid = author_uid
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
    if existing.author_uid <> author_uid then
      raise exception 'Este envio já foi registrado. Confira antes de repetir.'
        using errcode = '23505';
    end if;
    return jsonb_build_object('id', existing.id, 'already', true);
  end if;

  -- Trava por autor: contagem + insert atômicos contra requisições
  -- paralelas com chaves distintas furando o teto.
  perform pg_advisory_xact_lock(hashtext('fallou-feedback:' || author_uid::text));

  -- Anti-spam: feedback é raro; sessão sequestrada não inunda a fila.
  if (select count(*) from public.feedback_messages
       where author_uid = author_uid
         and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Limite de 5 mensagens por hora atingido. Tente mais tarde.'
      using errcode = '54000';
  end if;
  if (select count(*) from public.feedback_messages
       where author_uid = author_uid
         and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Limite de 20 mensagens por dia atingido. Tente amanhã.'
      using errcode = '54000';
  end if;

  insert into public.feedback_messages
    (author_uid, category, body, idempotency_key)
  values (author_uid, p_category, clean_body, clean_key)
  on conflict (idempotency_key) do nothing
  returning * into created;

  if created.id is null then
    select * into existing
      from public.feedback_messages
     where idempotency_key = clean_key and author_uid = author_uid;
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
          'author_name', coalesce(p.name, ''),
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

  return jsonb_build_object('configured', clean_number is not null);
end;
$$;

revoke all on function public.admin_set_feedback_whatsapp(text)
  from public, anon;
grant execute on function public.admin_set_feedback_whatsapp(text)
  to authenticated;

commit;
