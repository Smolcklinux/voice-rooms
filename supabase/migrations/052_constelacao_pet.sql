-- Fallou Chat Voice — migração 052 (Constelação do Pet no painel)
-- Rode DEPOIS da 051. NÃO aplicar junto com o rollback.
--
-- Moldura Constelação do Pet (Fallou Voice Motion, aprovada por Gabriel
-- em 2026-12-15, loja 140 cristais/7 dias): amplia a lista branca de
-- admin_create_grant com 'frame-constelacao-astuto','frame-constelacao-carismatico','frame-constelacao-apaixonado','frame-constelacao-energetico','frame-constelacao-misterioso','frame-constelacao-ousado' para o painel também
-- poder enviá-la. Todo o resto da função fica igual à 041.
--
-- ROLLBACK: 052_constelacao_pet_rollback.sql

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
