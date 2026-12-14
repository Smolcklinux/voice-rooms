-- Fallou Chat Voice — migração 041 (molduras temáticas no painel)
-- Rode DEPOIS da 040. NÃO aplicar junto com o rollback.
-- AGUARDANDO APROVAÇÃO DO GABRIEL.
--
-- Molduras temáticas animadas (Gemini, 2026-12-14): 4 da loja
-- (Coroa Real Dourada, Corações de Romance, Pulso Festa Neon, Névoa
-- Galáctica) e 6 só do painel (Cristal de Gelo, Jardim Astral, Chamas
-- do Soberano, Ondas de Som, Celebração Fallou, Selo Oficial Fallou).
-- A lista branca de admin_create_grant (026) não conhecia os IDs novos
-- — nem os das molduras Fallou 2026 (luxo/pet/casamento) — então o
-- painel recusava o envio com "Moldura inválida.". Esta migração só
-- amplia a lista; todo o resto da função fica igual (sessão verificada
-- UID 1–3, Oficial só UID 1, prazos 1/3/7/31 ou permanente).
--
-- COMO VERIFICAR (depois de aplicar): enviar pelo /pn uma moldura
-- temática (ex.: Cristal de Gelo) para um usuário de teste e conferir
-- a linha em admin_grants; a moldura entra na mochila ao abrir o app.
--
-- ROLLBACK: 041_molduras_tematicas_rollback.sql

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
    'frame-luxo-dourada','frame-pet-carismatico','frame-casamento','frame-coroa-real-dourada','frame-coracoes-romance','frame-pulso-neon','frame-nevoa-galactica','frame-cristal-gelo','frame-jardim-astral','frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou','frame-selo-oficial'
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
