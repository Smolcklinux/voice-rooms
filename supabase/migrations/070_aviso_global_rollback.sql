-- Rollback da 070 (endurecimento do aviso global).
-- NÃO aplicar junto com a 070. Volta as RPCs exatamente como a
-- seção E da 069 as criou e tira as constraints da 070. A tabela,
-- os avisos e o Registro (admin_audit_log) ficam — desligar o
-- aviso global inteiro é o rollback da 069.
--
-- Aviso honesto: este rollback REABRE os buracos que a 070 fechou
-- (active_announcements legível por anon devolvendo a linha
-- inteira com idempotency_key, sem teto de envio). Só em
-- emergência se a 070 quebrar o envio; o caminho normal é corrigir
-- para a frente com uma 071.

begin;

set local check_function_bodies = off;

alter table public.global_announcements
  drop constraint if exists global_announcements_created_by_check,
  drop constraint if exists global_announcements_cancelled_by_check,
  drop constraint if exists global_announcements_cancel_consistent,
  drop constraint if exists global_announcements_title_len,
  drop constraint if exists global_announcements_body_len,
  drop constraint if exists global_announcements_duration_check;

-- admin_create_announcement como na 069.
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
  clean_title text := left(trim(coalesce(p_title, '')), 80);
  clean_body text := left(trim(coalesce(p_body, '')), 280);
  clean_key text := trim(coalesce(p_idempotency_key, ''));
  created public.global_announcements%rowtype;
  existing public.global_announcements%rowtype;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar aviso global.'
      using errcode = '42501';
  end if;
  if p_kind not in ('maintenance', 'activity', 'general') then
    raise exception 'Tipo de aviso inválido.';
  end if;
  if clean_title = '' or clean_body = '' then
    raise exception 'Aviso precisa de título e texto.';
  end if;
  if clean_key = '' or length(clean_key) < 8 or length(clean_key) > 80 then
    raise exception 'Aviso sem chave de segurança. Nada foi enviado; tente de novo.';
  end if;
  if p_starts_at is null or p_expires_at is null
     or p_expires_at <= p_starts_at
     or p_expires_at - p_starts_at > interval '7 days'
     or p_starts_at > now() + interval '30 days'
     or p_expires_at <= now() then
    raise exception 'Horário do aviso inválido: confira início e duração (máximo 7 dias).';
  end if;
  insert into public.global_announcements
    (kind, title, body, starts_at, expires_at, created_by, idempotency_key)
  values
    (p_kind, clean_title, clean_body, p_starts_at, p_expires_at, actor_uid, clean_key)
  on conflict (idempotency_key) where idempotency_key is not null
  do nothing
  returning * into created;
  if created.id is null then
    select * into existing from public.global_announcements
     where idempotency_key = clean_key;
    if existing.id is null or existing.created_by <> actor_uid then
      raise exception 'Este aviso já foi registrado. Confira a lista antes de repetir.';
    end if;
    return jsonb_build_object('already', true, 'announcement', to_jsonb(existing));
  end if;
  perform public.falou_admin_audit(
    actor_uid, 'announcement_create', null,
    'UID ' || actor_uid || ' enviou aviso global "' || clean_title || '"',
    clean_body);
  return jsonb_build_object('already', false, 'announcement', to_jsonb(created));
end;
$$;
revoke all on function public.admin_create_announcement(
  text, text, text, timestamptz, timestamptz, text
) from public, anon;
grant execute on function public.admin_create_announcement(
  text, text, text, timestamptz, timestamptz, text
) to authenticated;

-- active_announcements como na 069 (retorno muda: dropar antes).
drop function if exists public.active_announcements();
create function public.active_announcements()
returns setof public.global_announcements
language sql
stable
security definer
set search_path = public, auth
as $$
  select * from public.global_announcements
   where cancelled_at is null
     and starts_at <= now()
     and expires_at > now()
   order by starts_at desc
   limit 5;
$$;
revoke all on function public.active_announcements() from public;
grant execute on function public.active_announcements() to anon, authenticated;

-- admin_list_announcements como na 069 (retorno muda: dropar antes).
drop function if exists public.admin_list_announcements(integer);
create function public.admin_list_announcements(p_limit integer default 30)
returns setof public.global_announcements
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
    select * from public.global_announcements
     order by created_at desc
     limit greatest(1, least(coalesce(p_limit, 30), 100));
end;
$$;
revoke all on function public.admin_list_announcements(integer)
  from public, anon;
grant execute on function public.admin_list_announcements(integer)
  to authenticated;

-- admin_cancel_announcement como na 069.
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
  select * into ann from public.global_announcements where id = p_id for update;
  if not found then
    raise exception 'Aviso não encontrado.';
  end if;
  if ann.cancelled_at is not null then
    return true;
  end if;
  if actor_uid <> 1 and ann.created_by <> actor_uid then
    raise exception 'Só quem enviou o aviso (ou o UID 1) pode cancelar.';
  end if;
  update public.global_announcements
     set cancelled_at = now(), cancelled_by = actor_uid
   where id = p_id;
  perform public.falou_admin_audit(
    actor_uid, 'announcement_cancel', null,
    'UID ' || actor_uid || ' cancelou o aviso global "' || ann.title || '"',
    null);
  return true;
end;
$$;
revoke all on function public.admin_cancel_announcement(uuid)
  from public, anon;
grant execute on function public.admin_cancel_announcement(uuid)
  to authenticated;

commit;
