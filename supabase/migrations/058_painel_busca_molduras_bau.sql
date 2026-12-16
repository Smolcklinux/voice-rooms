-- Fallou — migração 058 (painel /pn: busca, molduras únicas, baú)
-- Rode DEPOIS da 057. Idempotente e transacional; não aplicar junto
-- do rollback.
-- 1. admin_search_users: staff verificada (UID 1–50, painel não
--    retirado) busca por nome sem acento, UID parcial/exato e e-mail,
--    incluindo banido/incompleto; vazio lista os mais recentes.
--    E-mail NÃO sai no resultado (só serve para encontrar).
-- 2. admin_create_grant: whitelist ganha as 6 Constelações únicas do
--    Pet (Gabriel, 2026-12-16). Oficial continua só UID 1; diamantes
--    só UID 1; painel completo só UID 1–3.
-- 3. admin_grant_welcome_reward: SÓ UID 1 concede a recompensa de
--    primeiro usuário (Constelação do pet da pessoa + 1.000 cristais)
--    quando o baú bugou. Idempotente: welcome_claims existente devolve
--    already=true sem creditar; dispensa é removida e concede 1 vez;
--    crédito com a mesma chave 'welcome:<uid>' da 054 (nunca duplica).

begin;

set local check_function_bodies = off;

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
  actor_uid bigint := public.falou_verified_actor_uid(50);
  q text := lower(trim(coalesce(p_query, '')));
  q_plain text;
begin
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre na sua conta de staff para buscar usuários.'
      using errcode = '42501';
  end if;
  q_plain := translate(q,
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
  return query
    select p.uid, p.provider, p.display_name, p.avatar_color,
           p.avatar_url, p.xp::bigint, p.gender, p.language, p.interests,
           p.vibe, p.created_at, p.cover_photos, p.bio, p.tags,
           p.is_admin, p.equipped_frame, p.equipped_bubble,
           p.display_tag, p.last_seen_at, p.banned_at, p.banned_until,
           p.photo_removed_at, p.panel_revoked_at, p.panel_revoked_by,
           p.panel_revoked_reason, p.pet_id
      from public.profiles p
     where p.uid <> 0
       and (q = ''
         or p.uid::text like '%' || q || '%'
         or translate(lower(coalesce(p.display_name, '')),
              'áàâãäéèêëíìîïóòôõöúùûüçñ',
              'aaaaaeeeeiiiiooooouuuucn') like '%' || q_plain || '%'
         or lower(coalesce(p.email, '')) like '%' || q || '%')
     order by (q <> '' and p.uid::text = q) desc,
              (q <> '' and lower(coalesce(p.email, '')) = q) desc,
              p.created_at desc
     limit 50;
end;
$$;
revoke all on function public.admin_search_users(text) from public;
revoke all on function public.admin_search_users(text) from anon;
grant execute on function public.admin_search_users(text) to authenticated;

-- Igual à 053, com as 6 Constelações únicas do Pet na whitelist.
create or replace function public.admin_create_grant(
  p_to_uid bigint,
  p_kind text,
  p_item_id text default null,
  p_amount integer default null,
  p_duration_days integer default null
)
returns setof public.admin_grants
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
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para enviar entregas.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(p_to_uid)
     or not exists (select 1 from public.profiles where uid = p_to_uid) then
    raise exception 'Usuário de destino não encontrado.';
  end if;
  if p_kind = 'crystals' then
    if actor_uid <> 1 then
      raise exception 'Distribuir diamantes é só do UID 1.'
        using errcode = '42501';
    end if;
    if p_amount is null or p_amount < 1 or p_amount > 10000000 then
      raise exception 'Quantidade de cristais inválida (1 a 10.000.000).';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'crystals', null, p_amount, null, actor_uid)
      returning *;
  elsif p_kind = 'frame' then
    if p_item_id is null or not (p_item_id = any (frame_ids)) then
      raise exception 'Moldura inválida.';
    end if;
    if p_item_id = 'frame-oficial' and actor_uid <> 1 then
      raise exception 'A Moldura Oficial só o UID 1 pode enviar pelo painel.'
        using errcode = '42501';
    end if;
    if p_duration_days is not null
       and p_duration_days not in (1, 3, 7, 31) then
      raise exception 'Prazo inválido (1, 3, 7 ou 31 dias, ou permanente).';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'frame', p_item_id, null, p_duration_days, actor_uid)
      returning *;
  else
    raise exception 'Tipo de entrega inválido.';
  end if;
end;
$$;
revoke all on function public.admin_create_grant(bigint, text, text, integer, integer) from public;
revoke all on function public.admin_create_grant(bigint, text, text, integer, integer) from anon;
grant execute on function public.admin_create_grant(bigint, text, text, integer, integer) to authenticated;

create or replace function public.admin_grant_welcome_reward(p_to_uid bigint)
returns table (granted boolean, already boolean, frame_id text, crystals bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint := public.falou_verified_actor_uid(1);
  my_pet text;
  my_frame text;
  inserted integer;
  r record;
begin
  if actor_uid is null or actor_uid <> 1 then
    raise exception 'Sessão verificada necessária: só o UID 1 concede a recompensa de primeiro usuário.'
      using errcode = '42501';
  end if;
  select p.pet_id into my_pet from public.profiles p where p.uid = p_to_uid;
  if not found then
    raise exception 'Usuário de destino não encontrado.';
  end if;
  if my_pet is null
     or my_pet not in ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    raise exception 'Este usuário ainda não tem pet definido; a moldura personalizada não pode ser montada.';
  end if;
  my_frame := 'frame-constelacao-' || my_pet;
  -- Já resgatou (baú ou painel): avisa, não credita de novo.
  if exists (select 1 from public.welcome_claims w where w.uid = p_to_uid) then
    return query select false, true, my_frame, 0::bigint;
    return;
  end if;
  -- Bugou/dispensou: limpa a dispensa e concede uma única vez.
  delete from public.welcome_dismissals where uid = p_to_uid;
  insert into public.welcome_claims (uid, pet_id, frame_id)
  values (p_to_uid, my_pet, my_frame)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted <> 1 then
    return query select false, true, my_frame, 0::bigint;
    return;
  end if;
  update public.profiles set equipped_frame = my_frame where uid = p_to_uid;
  perform public.falou_wallet_ensure(p_to_uid);
  select * into r from public.falou_wallet_apply(
    p_to_uid, 'crystal', 1000, 'Baú de boas-vindas',
    'welcome:' || p_to_uid::text, 'welcome');
  return query select true, false, my_frame, greatest(coalesce(r.amount, 0), 0);
end;
$$;
revoke all on function public.admin_grant_welcome_reward(bigint) from public;
revoke all on function public.admin_grant_welcome_reward(bigint) from anon;
grant execute on function public.admin_grant_welcome_reward(bigint) to authenticated;

commit;
