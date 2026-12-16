-- Rollback da 053 (Fase 2 fatia A). NÃO aplicar junto com a 053.
-- Remove trava de mérito/posse, tabela/RPC do baú e alocação atômica;
-- volta transmissão oficial à 034 (UID 1-3) e painel à 052.
-- admin_set_ban e invite_redeem da 053 ficam: são as funções da
-- 025/042 com a mesma regra (convite só ganha trava contra corrida).
-- ATENÇÃO: apagar welcome_claims apaga a marca de resgate do servidor;
-- quem já resgatou pode resgatar de novo se a 053 for reaplicada.

begin;

drop trigger if exists falou_protect_merit_columns on public.profiles;
drop function if exists public.claim_welcome_chest();
drop function if exists public.admin_allocate_uid(bigint);
drop table if exists public.welcome_claims;
drop function if exists public.falou_protect_merit_columns();
drop function if exists public.falou_frame_allowed(bigint, text, text);
drop function if exists public.falou_clean_tags(text[]);

-- Transmissão oficial volta à 034 (UID 1, 2 e 3).
create or replace function public.falou_protect_direct_message()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.from_uid = 1 and not public.falou_is_verified_owner() then
      raise exception 'Mensagem do dono exige a sessão verificada do dono.' using errcode = '42501';
    end if;
    if NEW.from_uid = 0 and (public.falou_my_uid() is null or public.falou_my_uid() > 3) then
      raise exception 'Transmissão oficial é só para UID 1, 2 e 3 com sessão verificada.' using errcode = '42501';
    end if;
    if NEW.from_uid <> 0 and not public.falou_valid_uid(NEW.from_uid) then
      raise exception 'UID inválido.' using errcode = '42501';
    end if;
    if not public.falou_valid_uid(NEW.to_uid) then
      raise exception 'UID de destino inválido.' using errcode = '42501';
    end if;
    NEW.text := left(coalesce(NEW.text, ''), 2000);
    if NEW.audio_duration is not null then
      NEW.audio_duration := least(greatest(NEW.audio_duration, 0), 300);
    end if;
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.id := OLD.id;
    NEW.from_uid := OLD.from_uid;
    NEW.to_uid := OLD.to_uid;
    NEW.text := OLD.text;
    NEW.audio_url := OLD.audio_url;
    NEW.audio_duration := OLD.audio_duration;
    NEW.created_at := OLD.created_at;
    return NEW;
  end if;
  return OLD;
end;
$$;

-- Painel volta à 052 (cristais até 100.000, Constelações na lista).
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
    'frame-svg-celestial','frame-svg-cyber','frame-svg-phoenix',
    'frame-svg-reaper','frame-svg-abyss','frame-svg-bloodmoon',
    'frame-svg-wreath','frame-svg-santa','frame-svg-frost',
    'frame-purple','frame-gold','frame-rainbow','frame-hearts',
    'frame-oficial','frame-constelacao',
    'frame-luxo-dourada','frame-pet-carismatico','frame-casamento','frame-coroa-real-dourada','frame-coracoes-romance','frame-pulso-neon','frame-nevoa-galactica','frame-cristal-gelo','frame-jardim-astral','frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou','frame-selo-oficial','frame-constelacao-astuto','frame-constelacao-carismatico','frame-constelacao-apaixonado','frame-constelacao-energetico','frame-constelacao-misterioso','frame-constelacao-ousado'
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
    -- Gabriel (2026-12-12): distribuir diamantes é SÓ do UID 1.
    -- UID 2/3 abrem o painel, mas sem essa opção (tela e banco).
    if actor_uid <> 1 then
      raise exception 'Distribuir diamantes é só do UID 1.'
        using errcode = '42501';
    end if;
    if p_amount is null or p_amount < 1 or p_amount > 100000 then
      raise exception 'Quantidade de cristais inválida.';
    end if;
    return query
      insert into public.admin_grants (to_uid, kind, item_id, amount, duration_days, created_by)
      values (p_to_uid, 'crystals', null, p_amount, null, actor_uid)
      returning *;
  elsif p_kind = 'frame' then
    if p_item_id is null or not (p_item_id = any (frame_ids)) then
      raise exception 'Moldura inválida.';
    end if;
    -- A Moldura Oficial entra no painel para o UID 1 mandar quando
    -- quiser (Gabriel, 2026-12-12) — só ele envia.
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

commit;
