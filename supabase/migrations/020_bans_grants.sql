-- Fallou Chat Voice — migração 020 (painel /pn: banimento, entregas,
-- remoção de foto/momentos e troca de ID para administrativo)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 019. Sem ele, o app continua funcionando: o painel
-- /pn abre, mas banir/entregar/remover/trocar ID falha com aviso na tela,
-- e ninguém é expulso (a checagem de ban cai para "não banido" sem as
-- colunas).
--
-- O QUE MUDA
-- 1. Banimento/suspensão em profiles: banned_at, banned_until (nulo =
--    permanente; suspensão vencida libera sozinha na checagem do app),
--    ban_reason, banned_by e ban_protocol (ex.: FL-98412, único).
-- 2. Remoção de foto em profiles: photo_removed_at/photo_removed_by.
--    A staff zera avatar_url/cover_photos e marca a remoção; o aparelho
--    da pessoa aplica a limpeza e não manda a foto antiga de volta.
-- 3. Tabela admin_grants: entregas do painel completo (UID 1–3) de
--    moldura/cristais esperando resgate. Posse e saldo são locais, então
--    o destinatário resgata ao abrir o app com UPDATE condicional (só um
--    aparelho resgata — sem duplicar).
-- 4. Remoção de momentos por SOFT-DELETE: moments_posts ganha
--    hidden_at/hidden_by/hidden_reason e uma política de UPDATE. O DELETE
--    continua proibido (a 019 tirou de propósito): post removido some do
--    feed com curtidas/comentários junto da exibição, mas a linha fica e
--    dá para restaurar pelo painel. Risco registrado: com a anon key,
--    qualquer um poderia marcar/desmarcar hidden de posts alheios via API
--    direta — ainda assim é reversível e muito mais seguro do que
--    devolver o DELETE (apagar de verdade, sem volta).
-- 5. Troca de ID para administrativo (2–50):
--    - tabela uid_promotions (mapa antigo -> novo para o aparelho da
--      pessoa adotar o ID novo na próxima abertura + auditoria);
--    - função promote_user_to_admin_uid SECURITY DEFINER que faz a troca
--      de forma atômica em TODAS as tabelas que referenciam o UID;
--    - trigger de identidade da 019 ajustada o mínimo necessário (ver
--      seção F): cliente direto continua sem conseguir mudar UID/e-mail/
--      auth_id nem criar UID 1–50; só a função (sessão verificada de
--      UID 1–3) e o SQL Editor mudam identidade.
--
-- SEGURANÇA DA TROCA DE ID (o ponto mais sensível)
-- A função NÃO aceita "quem está promovendo" como parâmetro: ela lê o
-- e-mail verificado do JWT do Supabase Auth (login Google) e exige um
-- perfil UID 1–3 com esse mesmo e-mail, não banido. EXECUTE é revogado
-- de public/anon e liberado só para authenticated. Ou seja: a anon key
-- sozinha NÃO promove ninguém, e conta só de e-mail local (sem sessão
-- Supabase) também não — UID 2/3 só promove se entrar com Google usando
-- o mesmo e-mail do perfil. Slot só é considerado livre se não houver
-- perfil NEM referência órfã de um ocupante antigo (senão a pessoa
-- herdaria sala/DMs/histórico de outro) e nem promoção anterior ainda
-- não adotada para aquele slot.
--
-- LIMITAÇÃO HONESTA (a mesma da 019): sem identidade verificável para as
-- contas de e-mail locais, ban/entrega/remoção de foto/momento continuam
-- escrevíveis por quem tiver a anon key via API direta — o painel só
-- abre para a staff no cliente, mas o servidor ainda não prova "quem é
-- você" nessas tabelas. A troca de ID é a exceção (exige sessão Google
-- verificada). O fechamento real de tudo é a Fase 2 (Supabase Auth).
--
-- COMO VERIFICAR (depois de aplicar)
-- select column_name from information_schema.columns
--   where table_name='profiles'
--     and (column_name like 'ban%' or column_name like 'photo_removed%');
--   -> banned_at, banned_until, ban_reason, banned_by, ban_protocol,
--      photo_removed_at, photo_removed_by
-- select count(*) from admin_grants;      -> funciona (0 no começo)
-- select count(*) from uid_promotions;    -> funciona (0 no começo)
-- select policyname, cmd from pg_policies
--   where tablename in ('admin_grants','uid_promotions','moments_posts');
--   -> admin_grants/uid_promotions: select/insert/update e select/update;
--      moments_posts: select/insert/update; nenhum "public all", sem delete
-- select proname, prosecdef from pg_proc
--   where proname='promote_user_to_admin_uid'; -> 1 linha, prosecdef=true
--
-- COMO REVERTER: 020_bans_grants_rollback.sql (não aplicar junto).
-- Leia os avisos do rollback: banidos voltam, momentos removidos
-- reaparecem e promoções já feitas NÃO são desfeitas.

-- ============ A. Banimento/suspensão no perfil ============
alter table public.profiles add column if not exists banned_at timestamptz;
alter table public.profiles add column if not exists banned_until timestamptz;
alter table public.profiles add column if not exists ban_reason text;
alter table public.profiles add column if not exists banned_by bigint;
alter table public.profiles add column if not exists ban_protocol text;

create unique index if not exists profiles_ban_protocol_uidx
  on public.profiles (ban_protocol) where ban_protocol is not null;

comment on column public.profiles.banned_at is
  'Quando o usuário foi banido/suspenso pelo painel /pn (migração 020). Nulo = não banido.';
comment on column public.profiles.banned_until is
  'Fim da suspensão. Nulo com banned_at preenchido = banimento permanente. Vencido = liberado sozinho.';
comment on column public.profiles.ban_reason is
  'Motivo digitado pela staff — aparece na tela de suspensão/banimento.';
comment on column public.profiles.banned_by is
  'UID de quem baniu (painel completo UID 1–3).';
comment on column public.profiles.ban_protocol is
  'Protocolo do banimento (ex.: FL-98412), único entre bans ativos.';

-- ============ B. Remoção de foto pela staff ============
alter table public.profiles add column if not exists photo_removed_at timestamptz;
alter table public.profiles add column if not exists photo_removed_by bigint;

comment on column public.profiles.photo_removed_at is
  'Quando a staff removeu foto de perfil/capa pelo painel /pn (migração 020). O aparelho da pessoa limpa a foto local e não a manda de volta.';
comment on column public.profiles.photo_removed_by is
  'UID da staff que removeu a foto (UID 1–50).';

-- ============ C. Entregas do painel (moldura / cristais) ============
create table if not exists public.admin_grants (
  id uuid primary key default gen_random_uuid(),
  to_uid bigint not null,
  kind text not null check (kind in ('frame', 'crystals')),
  -- kind='frame': id da moldura no catálogo. kind='crystals': null.
  item_id text,
  -- kind='crystals': quantidade. kind='frame': null.
  amount integer,
  -- kind='frame': prazo em dias; null = permanente (presente do admin).
  duration_days integer,
  created_by bigint not null,
  created_at timestamptz not null default now(),
  -- Preenchido no resgate (UPDATE condicional: só um aparelho resgata).
  claimed_at timestamptz
);

create index if not exists admin_grants_pending_idx
  on public.admin_grants (to_uid, claimed_at, created_at);

alter table public.admin_grants enable row level security;

drop policy if exists "admin_grants select" on public.admin_grants;
drop policy if exists "admin_grants insert" on public.admin_grants;
drop policy if exists "admin_grants update" on public.admin_grants;
create policy "admin_grants select" on public.admin_grants for select using (true);
create policy "admin_grants insert" on public.admin_grants for insert with check (true);
create policy "admin_grants update" on public.admin_grants for update using (true) with check (true);

-- Trava do resgate: pelo cliente, entrega só muda claimed_at (uma vez);
-- destinatário/item/quantidade não podem ser reescritos depois de criados.
create or replace function public.falou_protect_admin_grant()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.claimed_at is not null
     or NEW.id is distinct from OLD.id
     or NEW.to_uid is distinct from OLD.to_uid
     or NEW.kind is distinct from OLD.kind
     or NEW.item_id is distinct from OLD.item_id
     or NEW.amount is distinct from OLD.amount
     or NEW.duration_days is distinct from OLD.duration_days
     or NEW.created_by is distinct from OLD.created_by
     or NEW.created_at is distinct from OLD.created_at then
    raise exception 'Entrega do painel só pode ser marcada como resgatada.';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_admin_grant on public.admin_grants;
create trigger falou_protect_admin_grant
  before update on public.admin_grants
  for each row execute function public.falou_protect_admin_grant();

-- ============ D. Momentos: remoção por soft-delete ============
alter table public.moments_posts add column if not exists hidden_at timestamptz;
alter table public.moments_posts add column if not exists hidden_by bigint;
alter table public.moments_posts add column if not exists hidden_reason text;

comment on column public.moments_posts.hidden_at is
  'Soft-delete pela staff (migração 020): post fora do feed, sem apagar a linha. DELETE continua proibido (019).';

-- UPDATE volta SÓ para o soft-delete/restauração (e para limpar o
-- retrato do autor na remoção de foto). Sem DELETE, como na 019.
drop policy if exists "moments_posts update" on public.moments_posts;
create policy "moments_posts update" on public.moments_posts
  for update using (true) with check (true);

-- Trava do UPDATE de momentos: pelo cliente, só hidden_* e avatar_url
-- mudam — ninguém reescreve texto/foto/autor do post de outro. A função
-- de promoção (postgres) troca o uid normalmente.
create or replace function public.falou_protect_moment_post()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  NEW.id := OLD.id;
  NEW.uid := OLD.uid;
  NEW.display_name := OLD.display_name;
  NEW.avatar_color := OLD.avatar_color;
  NEW.body := OLD.body;
  NEW.image_url := OLD.image_url;
  NEW.created_at := OLD.created_at;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_post on public.moments_posts;
create trigger falou_protect_moment_post
  before update on public.moments_posts
  for each row execute function public.falou_protect_moment_post();

-- ============ E. Mapa de promoções de UID ============
create table if not exists public.uid_promotions (
  id uuid primary key default gen_random_uuid(),
  old_uid bigint not null,
  new_uid bigint not null,
  promoted_by bigint not null,
  -- E-mail do promovido no momento da troca (adoção confere o e-mail).
  promoted_email text,
  created_at timestamptz not null default now(),
  -- Preenchido quando o aparelho da pessoa adota o UID novo.
  adopted_at timestamptz
);

create index if not exists uid_promotions_old_idx
  on public.uid_promotions (old_uid, created_at);
create index if not exists uid_promotions_new_idx
  on public.uid_promotions (new_uid, adopted_at);

alter table public.uid_promotions enable row level security;

-- Cliente só LÊ o mapa (adoção) e marca adopted_at. Inserir é só a
-- função SECURITY DEFINER; apagar, ninguém pelo cliente.
drop policy if exists "uid_promotions select" on public.uid_promotions;
drop policy if exists "uid_promotions update" on public.uid_promotions;
create policy "uid_promotions select" on public.uid_promotions for select using (true);
create policy "uid_promotions update" on public.uid_promotions
  for update using (true) with check (true);

-- Trava do mapa: pelo cliente, a ÚNICA mudança permitida é marcar
-- adopted_at uma vez. Sem isso, quem tem a anon key poderia reescrever
-- old_uid/new_uid de uma promoção existente e forjar uma adoção.
create or replace function public.falou_protect_uid_promotion()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if OLD.adopted_at is not null
     or NEW.id is distinct from OLD.id
     or NEW.old_uid is distinct from OLD.old_uid
     or NEW.new_uid is distinct from OLD.new_uid
     or NEW.promoted_by is distinct from OLD.promoted_by
     or NEW.promoted_email is distinct from OLD.promoted_email
     or NEW.created_at is distinct from OLD.created_at then
    raise exception 'Mapa de promoções só pode ser marcado como adotado.';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_uid_promotion on public.uid_promotions;
create trigger falou_protect_uid_promotion
  before update on public.uid_promotions
  for each row execute function public.falou_protect_uid_promotion();

-- ============ F. Trigger de identidade (ajuste mínimo da 019) ============
-- Antes (019): UID nunca mudava e UID 1–50/is_admin só para o e-mail do
-- Gabriel — o que também bloquearia qualquer atualização de perfil de um
-- staff promovido. Agora:
-- - Cliente direto (anon/authenticated via PostgREST) continua sem
--   conseguir mudar uid, e-mail já definido, auth_id, nem preencher o
--   e-mail de uma linha administrativa; criar UID 1–50 continua só para
--   o e-mail do Gabriel.
-- - Contexto privilegiado (postgres/service_role: SQL Editor e a função
--   SECURITY DEFINER de promoção) pode trocar a identidade.
-- - is_admin passa a seguir a faixa do UID (1–50 = true), sem confiar no
--   valor que o cliente mandou.
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  admin_email constant text := 'gabrieln0661@gmail.com';
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  if TG_OP = 'UPDATE' and not privileged then
    -- Identidade não muda pelo cliente.
    NEW.uid := OLD.uid;
    if coalesce(OLD.email, '') <> '' then
      NEW.email := OLD.email;
    elsif OLD.uid >= 1 and OLD.uid <= 50 then
      NEW.email := OLD.email;
    end if;
    NEW.auth_id := OLD.auth_id;
  end if;
  if NEW.uid >= 1 and NEW.uid <= 50 then
    -- Criar perfil administrativo pelo cliente: só o e-mail do Gabriel
    -- (a promoção de quem já existe passa pela função, não por INSERT).
    if TG_OP = 'INSERT' and not privileged
       and coalesce(NEW.email, '') <> admin_email then
      raise exception 'UID reservado para administradores';
    end if;
    NEW.is_admin := true;
  elsif coalesce(NEW.email, '') <> admin_email then
    NEW.is_admin := false;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();

-- ============ G. Promoção para ID administrativo (atômica) ============
create or replace function public.promote_user_to_admin_uid(
  p_old_uid bigint,
  p_new_uid bigint
)
returns table (old_uid bigint, new_uid bigint)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_email text;
  email_verified boolean;
  actor_uid bigint;
  target public.profiles%rowtype;
  orphan boolean;
begin
  -- Quem promove vem do JWT verificado, nunca de parâmetro do cliente.
  actor_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  email_verified := coalesce(
    (auth.jwt() ->> 'email_verified')::boolean,
    (auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean,
    false
  );
  if actor_email = '' or not email_verified then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para trocar IDs.'
      using errcode = '42501';
  end if;

  select p.uid into actor_uid
    from public.profiles p
   where lower(coalesce(p.email, '')) = actor_email
     and p.uid between 1 and 3
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
   order by p.uid
   limit 1;
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão Google do mesmo e-mail do perfil pode trocar IDs.'
      using errcode = '42501';
  end if;

  if p_new_uid < 2 or p_new_uid > 50 then
    raise exception 'O novo ID precisa ser administrativo livre entre 2 e 50.';
  end if;
  if p_old_uid is null or p_old_uid <= 1 then
    raise exception 'Não dá para trocar o ID do UID 1.';
  end if;
  if p_old_uid = p_new_uid then
    raise exception 'O usuário já está nesse ID.';
  end if;
  if actor_uid = p_old_uid then
    raise exception 'Você não pode trocar o seu próprio ID por aqui. Peça para outro dono.';
  end if;
  if actor_uid <> 1 and (p_old_uid <= 3 or p_new_uid <= 3) then
    raise exception 'Só o UID 1 mexe nos IDs 1, 2 e 3.';
  end if;

  -- Uma promoção por vez para o mesmo slot.
  perform pg_advisory_xact_lock(hashtext('fallou-admin-uid-' || p_new_uid::text));

  select * into target from public.profiles where uid = p_old_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_old_uid;
  end if;
  if target.banned_at is not null
     and (target.banned_until is null or target.banned_until > now()) then
    raise exception 'Usuário banido/suspenso não pode ser promovido. Desbane primeiro.';
  end if;
  if exists (select 1 from public.profiles where uid = p_new_uid) then
    raise exception 'O UID % já está ocupado. Escolha outro ID livre.', p_new_uid;
  end if;
  if exists (
    select 1 from public.uid_promotions
     where new_uid = p_new_uid and adopted_at is null
  ) then
    raise exception 'O UID % ainda aguarda a adoção de uma promoção anterior. Escolha outro ID.', p_new_uid;
  end if;

  -- Slot livre de verdade: sem referências órfãs de um ocupante antigo,
  -- senão o promovido herdaria sala, DMs, presentes e histórico de outro.
  select exists (
    select 1 from public.profiles where banned_by = p_new_uid or photo_removed_by = p_new_uid
    union all select 1 from public.rooms where owner_uid = p_new_uid
    union all select 1 from public.room_members where uid = p_new_uid
    union all select 1 from public.messages where uid = p_new_uid
    union all select 1 from public.gifts_log where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.follows where follower_uid = p_new_uid or following_uid = p_new_uid
    union all select 1 from public.moments_posts where uid = p_new_uid or hidden_by = p_new_uid
    union all select 1 from public.moment_likes where uid = p_new_uid
    union all select 1 from public.moment_comments where uid = p_new_uid
    union all select 1 from public.daily_tasks where uid = p_new_uid
    union all select 1 from public.accessories_owned where uid = p_new_uid
    union all select 1 from public.blocked_users where blocker_uid = p_new_uid or blocked_uid = p_new_uid
    union all select 1 from public.reports where reporter_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.user_remarks where owner_uid = p_new_uid or target_uid = p_new_uid
    union all select 1 from public.push_subscriptions where uid = p_new_uid
    union all select 1 from public.seat_requests where uid = p_new_uid
    union all select 1 from public.profile_visits where visited_uid = p_new_uid or visitor_uid = p_new_uid
    union all select 1 from public.seat_invites where uid = p_new_uid or invited_by_uid = p_new_uid
    union all select 1 from public.room_invites where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.room_followers where uid = p_new_uid
    union all select 1 from public.direct_messages where from_uid = p_new_uid or to_uid = p_new_uid
    union all select 1 from public.admin_grants where to_uid = p_new_uid or created_by = p_new_uid
    union all select 1 from public.uid_promotions where promoted_by = p_new_uid
  ) into orphan;
  if orphan then
    raise exception 'O UID % tem histórico de um ocupante antigo e não pode ser reutilizado. Escolha outro ID livre.', p_new_uid;
  end if;

  -- Troca atômica em todas as referências ao UID antigo.
  update public.profiles set banned_by = p_new_uid where banned_by = p_old_uid;
  update public.profiles set photo_removed_by = p_new_uid where photo_removed_by = p_old_uid;
  update public.rooms set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.room_members set uid = p_new_uid where uid = p_old_uid;
  update public.messages set uid = p_new_uid where uid = p_old_uid;
  update public.gifts_log set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.gifts_log set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.follows set follower_uid = p_new_uid where follower_uid = p_old_uid;
  update public.follows set following_uid = p_new_uid where following_uid = p_old_uid;
  update public.moments_posts set uid = p_new_uid where uid = p_old_uid;
  update public.moments_posts set hidden_by = p_new_uid where hidden_by = p_old_uid;
  update public.moment_likes set uid = p_new_uid where uid = p_old_uid;
  update public.moment_comments set uid = p_new_uid where uid = p_old_uid;
  update public.daily_tasks set uid = p_new_uid where uid = p_old_uid;
  update public.accessories_owned set uid = p_new_uid where uid = p_old_uid;
  update public.blocked_users set blocker_uid = p_new_uid where blocker_uid = p_old_uid;
  update public.blocked_users set blocked_uid = p_new_uid where blocked_uid = p_old_uid;
  update public.reports set reporter_uid = p_new_uid where reporter_uid = p_old_uid;
  update public.reports set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.user_remarks set owner_uid = p_new_uid where owner_uid = p_old_uid;
  update public.user_remarks set target_uid = p_new_uid where target_uid = p_old_uid;
  update public.push_subscriptions set uid = p_new_uid where uid = p_old_uid;
  update public.seat_requests set uid = p_new_uid where uid = p_old_uid;
  update public.profile_visits set visited_uid = p_new_uid where visited_uid = p_old_uid;
  update public.profile_visits set visitor_uid = p_new_uid where visitor_uid = p_old_uid;
  update public.seat_invites set uid = p_new_uid where uid = p_old_uid;
  update public.seat_invites set invited_by_uid = p_new_uid where invited_by_uid = p_old_uid;
  update public.room_invites set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.room_invites set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.room_followers set uid = p_new_uid where uid = p_old_uid;
  update public.direct_messages set from_uid = p_new_uid where from_uid = p_old_uid;
  update public.direct_messages set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.admin_grants set to_uid = p_new_uid where to_uid = p_old_uid;
  update public.admin_grants set created_by = p_new_uid where created_by = p_old_uid;
  update public.uid_promotions set promoted_by = p_new_uid where promoted_by = p_old_uid;

  -- O perfil em si: novo UID, admin, sem peer/TAG/moldura exclusivos do
  -- UID 1 (peer de chamada codifica o UID: fallou-call-<uid>).
  update public.profiles
     set uid = p_new_uid,
         is_admin = true,
         peer_id = null,
         display_tag = null,
         equipped_frame = case
           when equipped_frame = 'frame-oficial' then null
           else equipped_frame
         end
   where uid = p_old_uid;

  insert into public.uid_promotions (old_uid, new_uid, promoted_by, promoted_email)
  values (p_old_uid, p_new_uid, actor_uid, target.email);

  return query select p_old_uid, p_new_uid;
end;
$$;

revoke all on function public.promote_user_to_admin_uid(bigint, bigint) from public;
revoke all on function public.promote_user_to_admin_uid(bigint, bigint) from anon;
grant execute on function public.promote_user_to_admin_uid(bigint, bigint) to authenticated;
