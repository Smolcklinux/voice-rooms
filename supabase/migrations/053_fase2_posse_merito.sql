-- Fallou Chat Voice — migração 053 (Fase 2, fatia A: posse e mérito)
-- Rode DEPOIS da 052, no SQL Editor do Supabase. NÃO aplicar junto com
-- o rollback. Idempotente e transacional: pode rodar de novo sem dano;
-- se algo falhar no meio, nada entra.
--
-- O QUE FECHA (check-up medalhas C1/C2/A2/A4, item 34):
-- 1. equipped_frame: Oficial só UID 1; Constelação só a do próprio pet
--    (ou entrega de painel válida); moldura de painel só com entrega
--    (admin_grants) válida e não vencida; id desconhecido não grava.
--    Moldura de loja continua livre nesta fatia (posse da loja é fatia B,
--    junto da carteira no servidor).
-- 2. fallou_star_until: cliente direto não grava nem apaga — só função
--    do servidor (invite_open_chest) e SQL Editor.
-- 3. xp/level: não diminui por cliente direto, teto 100.000.000 e
--    subida máxima de 200 XP por gravação (ganho legítimo é +10/+20;
--    XP só por RPC de mérito fica para a fatia B).
-- 4. tags livres: palavra reservada (oficial/admin/svip/staff/
--    moderador e variações) é filtrada na gravação.
-- 5. Transmissão oficial (DM from_uid 0): só UID 1 verificado.
--    UID 2/3 anunciam com cargo e nome (regra da casa, lote 6).
-- 6. Painel no servidor: cristais 1–10.000.000 só UID 1; banimento só
--    1/3/7/30 dias ou permanente explícito, com motivo; Constelação do
--    baú fora da lista do painel (é só do baú de boas-vindas).
-- 7. Convite: invite_redeem credita sempre os 1.000 fixos, uma vez por
--    conta, com trava por convidado contra corrida.
-- 8. Baú de boas-vindas: tabela welcome_claims (uid PK) + RPC
--    claim_welcome_chest idempotente — uma vez por conta, em qualquer
--    aparelho. Quem já resgatou no aparelho antes desta migração: o
--    cliente registra no servidor sem creditar de novo.
-- 9. Alocação atômica de UID admin: admin_allocate_uid escolhe o menor
--    slot livre de 2–50 sob trava e promove na mesma transação.
--    UID 1 nunca é entregue.
--
-- DONO LEGÍTIMO NÃO QUEBRA: UID 1 veste a Oficial; painel 1–3 entrega
-- moldura de painel (quem recebeu veste com a entrega válida);
-- Constelação do próprio pet veste mesmo sem linha em welcome_claims
-- (resgate antigo só no aparelho); funções SECURITY DEFINER e SQL
-- Editor passam (current_user postgres/service_role).
--
-- COMO VERIFICAR (depois de aplicar):
--   select proname from pg_proc where proname in
--     ('claim_welcome_chest','admin_allocate_uid','falou_frame_allowed');
--   select tgname from pg_trigger where tgname like 'falou_protect_merit%';
--   select count(*) from public.welcome_claims;
--   -- como usuário comum autenticado, deve voltar null:
--   -- update profiles set equipped_frame='frame-oficial' where uid=<meu>;
--   -- select equipped_frame from profiles where uid=<meu>;
--
-- ROLLBACK: 053_fase2_posse_merito_rollback.sql (não aplicar junto).

begin;

-- ============ A. Baú de boas-vindas: uma vez por conta ============
create table if not exists public.welcome_claims (
  uid bigint primary key,
  pet_id text,
  frame_id text,
  claimed_at timestamptz not null default now()
);
alter table public.welcome_claims enable row level security;
-- Sem políticas: só a RPC security definer abaixo acessa.

-- ============ B. Posse de moldura ============
-- true = pode vestir/gravar. Loja fica para a fatia B (carteira).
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
  panel_frames constant text[] := array[
    'frame-constelacao','frame-cristal-gelo','frame-jardim-astral',
    'frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou',
    'frame-selo-oficial'
  ];
  shop_frames constant text[] := array[
    'frame-fofo','frame-neon-vivo','frame-natal','frame-purple',
    'frame-gold','frame-rainbow','frame-hearts','frame-luxo-dourada',
    'frame-pet-carismatico','frame-casamento','frame-coroa-real-dourada',
    'frame-coracoes-romance','frame-pulso-neon','frame-nevoa-galactica'
  ];
begin
  if p_frame is null or trim(p_frame) = '' then
    return true;
  end if;
  -- Moldura Oficial: só o UID 1, em qualquer tela (lote 6).
  if p_frame = 'frame-oficial' then
    return p_uid = 1;
  end if;
  -- Constelação do baú: a do próprio pet sempre; a de outro pet só
  -- com entrega de painel válida (legado anterior à regra).
  if p_frame like 'frame-constelacao-%' then
    if p_pet_id is not null
       and p_frame = 'frame-constelacao-' || p_pet_id then
      return true;
    end if;
    return exists (
      select 1 from public.admin_grants g
       where g.to_uid = p_uid and g.kind = 'frame'
         and g.item_id = p_frame
         and (g.duration_days is null
              or g.created_at + make_interval(days => g.duration_days) > now())
    );
  end if;
  -- Moldura só de painel: exige entrega válida e não vencida.
  if p_frame = any (panel_frames) then
    return exists (
      select 1 from public.admin_grants g
       where g.to_uid = p_uid and g.kind = 'frame'
         and g.item_id = p_frame
         and (g.duration_days is null
              or g.created_at + make_interval(days => g.duration_days) > now())
    );
  end if;
  -- Moldura de loja: posse ainda é local (fatia B fecha com a carteira).
  if p_frame = any (shop_frames) then
    return true;
  end if;
  -- Id desconhecido (vetor antigo, inventado): não grava.
  return false;
end;
$$;
revoke all on function public.falou_frame_allowed(bigint, text, text) from public;
revoke all on function public.falou_frame_allowed(bigint, text, text) from anon;
revoke all on function public.falou_frame_allowed(bigint, text, text) from authenticated;

-- ============ C. Tags reservadas ============
create or replace function public.falou_clean_tags(p_tags text[])
returns text[]
language sql
immutable
as $$
  select coalesce(array_agg(t order by ord), '{}'::text[])
    from unnest(coalesce(p_tags, '{}'::text[])) with ordinality as u(t, ord)
   where not (
     -- mesma regra do cliente (UserProfile): palavra reservada solta,
     -- colada ("fallouoficial") ou com número no fim ("admin123").
     regexp_replace(
       lower(translate(t,
         'áàâãäéèêëíìîïóòôõöúùûüçñ',
         'aaaaaeeeeiiiiooooouuuucn')),
       '[^a-z0-9]+', '', 'g')
     ~ '^(oficial|admin|administrador|administradora|staff|moderador|moderadora|svip|superadmin|supermoderador|fallouoficial|oficialfallou)[0-9]*$'
     or exists (
       select 1
         from regexp_split_to_table(
                lower(translate(t,
                  'áàâãäéèêëíìîïóòôõöúùûüçñ',
                  'aaaaaeeeeiiiiooooouuuucn')),
                '[^a-z0-9]+') as w
        where w ~ '^(oficial|admin|administrador|administradora|staff|moderador|moderadora|svip|superadmin|supermoderador|fallouoficial|oficialfallou)[0-9]*$'
     )
   );
$$;
revoke all on function public.falou_clean_tags(text[]) from public;
revoke all on function public.falou_clean_tags(text[]) from anon;
revoke all on function public.falou_clean_tags(text[]) from authenticated;

-- ============ D. Trigger de mérito no perfil ============
-- Cliente direto (anon/authenticated) não grava mérito. Funções
-- SECURITY DEFINER rodam como postgres e passam; SQL Editor também.
create or replace function public.falou_protect_merit_columns()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    NEW.fallou_star_until := null;
    NEW.xp := least(greatest(coalesce(NEW.xp, 0), 0), 200);
    NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
  else
    -- Fallou Star só nasce/morre por função do servidor.
    NEW.fallou_star_until := OLD.fallou_star_until;
    -- XP não diminui e sobe no máximo 200 por gravação direta.
    NEW.xp := least(
      greatest(coalesce(NEW.xp, 0), coalesce(OLD.xp, 0)),
      coalesce(OLD.xp, 0) + 200,
      100000000
    );
    NEW.level := least(greatest(coalesce(NEW.level, 1), 1), 100);
  end if;
  NEW.tags := public.falou_clean_tags(NEW.tags);
  if not public.falou_frame_allowed(NEW.uid, NEW.equipped_frame, NEW.pet_id) then
    NEW.equipped_frame := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_merit_columns on public.profiles;
create trigger falou_protect_merit_columns
  before insert or update on public.profiles
  for each row execute function public.falou_protect_merit_columns();

-- Limpa resíduo já gravado: moldura sem posse e tag reservada somem.
-- (fallou_star_until/xp antigos não dá para distinguir do legítimo;
-- ficam — a trava vale daqui para frente.)
update public.profiles
   set equipped_frame = null
 where equipped_frame is not null
   and not public.falou_frame_allowed(uid, equipped_frame, pet_id);
update public.profiles
   set tags = public.falou_clean_tags(tags)
 where tags is distinct from public.falou_clean_tags(tags);

-- ============ E. Transmissão oficial só UID 1 ============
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
    if NEW.from_uid = 0 and not public.falou_is_verified_owner() then
      raise exception 'Transmissão oficial é só do UID 1 com sessão verificada.' using errcode = '42501';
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

-- ============ F. Painel: tetos no servidor ============
-- Igual à 052, com: cristais 1–10.000.000 (teto do lote 5, agora no
-- banco) e Constelação do baú fora do painel (só pelo baú, lote 5/6).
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

-- Banimento: mesma função da 025, duração inválida recusada de forma
-- explícita (negativo/zero/fração não viram permanente silencioso:
-- permanente é só p_duration_days null, escolha explícita do painel).
create or replace function public.admin_set_ban(
  p_target_uid bigint,
  p_reason text,
  p_duration_days integer default null
)
returns table (
  target_uid bigint,
  banned_at timestamptz,
  banned_until timestamptz,
  ban_reason text,
  banned_by bigint,
  ban_protocol text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_uid bigint;
  protocol text;
  attempt integer;
  updated public.profiles%rowtype;
begin
  actor_uid := public.falou_verified_actor_uid(3);
  if actor_uid is null then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para banir.'
      using errcode = '42501';
  end if;
  if p_target_uid = 1 then
    raise exception 'O dono do app (UID 1) nunca pode ser banido.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(p_target_uid) then
    raise exception 'Usuário inválido.';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode banir a si mesmo.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'UID 2 e 3 não banem UID 2 e 3.';
  end if;
  if p_duration_days is not null
     and p_duration_days not in (1, 3, 7, 30) then
    raise exception 'Duração inválida (1, 3, 7 ou 30 dias, ou permanente).';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Motivo do banimento é obrigatório.';
  end if;
  if not exists (select 1 from public.profiles where uid = p_target_uid) then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;
  for attempt in 1..10 loop
    protocol := 'FL-' || (10000 + floor(random() * 90000)::integer)::text;
    begin
      update public.profiles
         set banned_at = now(),
             banned_until = case when p_duration_days is null then null
                                 else now() + make_interval(days => p_duration_days) end,
             ban_reason = left(trim(p_reason), 500),
             banned_by = actor_uid,
             ban_protocol = protocol
       where uid = p_target_uid
       returning * into updated;
      exit;
    exception when unique_violation then
      if attempt = 10 then raise; end if;
    end;
  end loop;
  return query select updated.uid, updated.banned_at, updated.banned_until,
                      updated.ban_reason, updated.banned_by, updated.ban_protocol;
end;
$$;

-- ============ G. Convite: 1.000 fixo, uma vez, sem corrida ============
create or replace function public.invite_redeem(p_code text)
returns table (crystals integer)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  inviter bigint;
  my_created timestamptz;
begin
  if me is null then
    raise exception 'Sessão verificada necessária: crie sua conta para usar o convite.'
      using errcode = '42501';
  end if;
  -- Uma tentativa por conta de cada vez: dois aparelhos ao mesmo tempo
  -- não registram (nem creditam) duas vezes.
  perform pg_advisory_xact_lock(hashtext('fallou-invite-redeem-' || me::text));
  select c.uid into inviter
    from public.invite_codes c
   where c.code = upper(trim(coalesce(p_code, '')));
  if inviter is null then
    raise exception 'Código de convite inválido.';
  end if;
  if inviter = me then
    raise exception 'Convite para si mesmo não conta.';
  end if;
  if exists (select 1 from public.invites i where i.invitee_uid = me) then
    raise exception 'Esta conta já usou um convite.';
  end if;
  select p.created_at into my_created from public.profiles p where p.uid = me;
  if my_created is null or my_created < now() - interval '7 days' then
    raise exception 'O convite só vale para conta nova, criada pelo link.';
  end if;
  insert into public.invites (inviter_uid, invitee_uid, code)
  values (inviter, me, upper(trim(p_code)));
  -- Valor fixo da regra: nunca vem de parâmetro do cliente.
  return query select 1000;
end;
$$;
revoke all on function public.invite_redeem(text) from public;
grant execute on function public.invite_redeem(text) to authenticated;

-- ============ H. RPC do baú de boas-vindas ============
-- Idempotente: primeira chamada registra e devolve claimed=true com os
-- 1.000; seguintes devolvem claimed=false, crystals=0. O crédito na
-- carteira ainda é local nesta fatia (fatia B leva para o servidor),
-- mas a MARCA de uma vez por conta já mora aqui.
create or replace function public.claim_welcome_chest()
returns table (claimed boolean, crystals integer, frame_id text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_session_uid();
  my_pet text;
  my_frame text;
  inserted integer;
begin
  if me is null and public.falou_is_verified_owner() then
    me := 1;
  end if;
  if me is null then
    raise exception 'Sessão verificada necessária: entre na sua conta para resgatar o baú.'
      using errcode = '42501';
  end if;
  select p.pet_id into my_pet from public.profiles p where p.uid = me;
  if my_pet is not null
     and my_pet in ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    my_frame := 'frame-constelacao-' || my_pet;
  end if;
  insert into public.welcome_claims (uid, pet_id, frame_id)
  values (me, my_pet, my_frame)
  on conflict (uid) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    -- Já veste a moldura do pet na nuvem (posse provada pelo resgate).
    if my_frame is not null then
      update public.profiles set equipped_frame = my_frame where uid = me;
    end if;
    return query select true, 1000, my_frame;
  else
    select w.frame_id into my_frame from public.welcome_claims w where w.uid = me;
    return query select false, 0, my_frame;
  end if;
end;
$$;
revoke all on function public.claim_welcome_chest() from public;
revoke all on function public.claim_welcome_chest() from anon;
grant execute on function public.claim_welcome_chest() to authenticated;

-- ============ I. Alocação atômica de UID admin ============
-- Escolhe o menor slot livre de 2–50 sob trava global e promove na
-- mesma transação (promote_user_to_admin_uid confere ator, órfãos e
-- troca todas as referências). UID 1 nunca entra na lista.
create or replace function public.admin_allocate_uid(p_old_uid bigint)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  slot bigint;
begin
  if p_old_uid is null or p_old_uid <= 1 then
    raise exception 'Não dá para trocar o ID do UID 1.';
  end if;
  perform pg_advisory_xact_lock(hashtext('fallou-admin-allocate'));
  select s into slot
    from generate_series(2, 50) as s
   where not exists (select 1 from public.profiles p where p.uid = s)
     and not exists (
       select 1 from public.uid_promotions u
        where u.new_uid = s and u.adopted_at is null
     )
   order by s
   limit 1;
  if slot is null then
    raise exception 'Nenhum ID administrativo livre entre 2 e 50.';
  end if;
  return query select * from public.promote_user_to_admin_uid(p_old_uid, slot);
end;
$$;
revoke all on function public.admin_allocate_uid(bigint) from public;
revoke all on function public.admin_allocate_uid(bigint) from anon;
grant execute on function public.admin_allocate_uid(bigint) to authenticated;

commit;
