-- Fallou Chat Voice — migração 024 (tirar/devolver painel de ADM +
-- reforço da imunidade do UID 1)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS das migrações 019, 020, 021, 022 e 023. NÃO aplicar junto com o
-- rollback.
--
-- PEDIDO DO GABRIEL (2026-12-12): ter a opção de tirar o painel de algum
-- ADM, sendo EXTREMAMENTE PROIBIDO dar ban no UID 1 e proibido retirar o
-- painel do UID 1.
--
-- O QUE MUDA
-- 1. Estado do painel no perfil: panel_revoked_at/panel_revoked_by/
--    panel_revoked_reason (nulo = painel ativo). Conta, UID e TAG não
--    mudam — só o acesso ao /pn e às ações de staff. O cliente confere
--    esse estado ao abrir o painel, a cada minuto e antes de cada ação
--    sensível (fail-closed para UID 2–50; UID 1 nunca depende disso).
-- 2. Escrita SÓ pela função set_admin_panel_revoked (SECURITY DEFINER):
--    lê o e-mail verificado do JWT (login Google), exige ator UID 1–3
--    não banido e com painel ativo, aplica a hierarquia (UID 2/3 só
--    mexem em UID 4–50; só o UID 1 mexe em UID 2/3; ninguém mexe no
--    próprio painel; alvo só UID 2–50). EXECUTE revogado de public/anon.
--    Consequência honesta (igual à troca de ID da 020): UID 2/3 com
--    conta só de e-mail local abre o painel completo, mas tirar/devolver
--    painel exige sessão Google verificada do mesmo e-mail do perfil.
-- 3. Trigger falou_protect_panel_revocation: as colunas panel_revoked_*
--    NÃO mudam por API direta (anon/authenticated) — só pela função
--    acima ou pelo SQL Editor. O ADM revogado não se devolve o painel
--    sozinho e ninguém revoga/restaura painel alheio com a anon key.
--    No UID 1, gravar revogação é RECUSADO com erro (painel dele nunca
--    é retirado, em nenhuma camada).
-- 4. Reforço anti-ban do UID 1: limpa qualquer ban_* residual no UID 1
--    e reafirma a trigger da 023 (banimento nunca grava nele — insert
--    ou update, cliente honesto ou forjado, zera na origem). Somado ao
--    cliente (painel recusa, setBanOnCloud recusa, getBanStatus ignora,
--    App isenta, lista de banidos nem mostra o UID 1), não há caminho
--    de ban contra o dono do app.
-- 5. Entregas e promoções de quem está com painel retirado param também
--    no banco: INSERT em admin_grants com created_by revogado (ou fora
--    de UID 1–3) é recusado; INSERT em uid_promotions com promoted_by
--    revogado idem (a função de promoção da 020 já exige sessão
--    verificada de UID 1–3; isto soma a revogação e desfaz a troca).
--
-- LIMITE HONESTO (o mesmo da 019/020): sem identidade verificável para
-- contas de e-mail locais, ban/foto/momento/denúncia continuam
-- escrevíveis via API direta por quem tiver a anon key se passando por
-- outro UID (ex.: banned_by = 1 forjado). A revogação fecha o cliente
-- honesto (painel não abre, ação não roda) e o estado do painel em si
-- (item 3) — mas o fechamento total das outras tabelas é a Fase 2
-- (Supabase Auth com políticas por usuário). O que esta migração garante
-- sem exceção: painel do UID 1 não é retirado e ban não grava no UID 1.
--
-- COMO VERIFICAR (depois de aplicar)
-- select column_name from information_schema.columns
--   where table_name='profiles' and column_name like 'panel_revoked%';
--   -> panel_revoked_at, panel_revoked_by, panel_revoked_reason
-- select proname, prosecdef from pg_proc
--   where proname='set_admin_panel_revoked'; -> 1 linha, prosecdef=true
-- select tgname from pg_trigger
--   where tgname like 'falou_%panel%' or tgname like 'falou_owner%';
--   -> falou_protect_panel_revocation, falou_grant_panel_guard,
--      falou_promotion_panel_guard, falou_owner_no_block,
--      falou_owner_room_member, falou_owner_no_ban
-- select uid, panel_revoked_at, banned_at from profiles where uid=1;
--   -> panel_revoked_at e banned_at nulos
--
-- COMO REVERTER: 024_panel_revocation_rollback.sql (não aplicar junto).
-- Leia o aviso do rollback: sem as colunas, todo ADM volta a ter painel.

-- ============ A. Estado do painel no perfil ============
alter table public.profiles add column if not exists panel_revoked_at timestamptz;
alter table public.profiles add column if not exists panel_revoked_by bigint;
alter table public.profiles add column if not exists panel_revoked_reason text;

comment on column public.profiles.panel_revoked_at is
  'Quando o painel de ADM foi retirado (migração 024). Nulo = painel ativo. Conta, UID e TAG não mudam.';
comment on column public.profiles.panel_revoked_by is
  'UID de quem tirou o painel (painel completo UID 1–3, via função set_admin_panel_revoked).';
comment on column public.profiles.panel_revoked_reason is
  'Motivo opcional da retirada do painel — a pessoa vê no canal oficial.';

-- UID 1 começa (e fica) sem revogação e sem ban, custe o que custar.
update public.profiles
   set panel_revoked_at = null,
       panel_revoked_by = null,
       panel_revoked_reason = null,
       banned_at = null,
       banned_until = null,
       ban_reason = null,
       banned_by = null,
       ban_protocol = null
 where uid = 1;

-- ============ B. Trava: panel_revoked_* só muda pela função/SQL Editor ============
create or replace function public.falou_protect_panel_revocation()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  -- O painel do UID 1 nunca pode ser retirado: recusado com erro, nem
  -- pela função, nem por API direta, nem por cliente forjado.
  if NEW.uid = 1 then
    if NEW.panel_revoked_at is not null
       or NEW.panel_revoked_by is not null
       or NEW.panel_revoked_reason is not null then
      raise exception 'O painel do UID 1 nunca pode ser retirado.'
        using errcode = '42501';
    end if;
    return NEW;
  end if;
  if privileged then
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.panel_revoked_at is not null
       or NEW.panel_revoked_by is not null
       or NEW.panel_revoked_reason is not null then
      raise exception 'Acesso ao painel só muda pelo painel de administração.'
        using errcode = '42501';
    end if;
    return NEW;
  end if;
  if NEW.panel_revoked_at is distinct from OLD.panel_revoked_at
     or NEW.panel_revoked_by is distinct from OLD.panel_revoked_by
     or NEW.panel_revoked_reason is distinct from OLD.panel_revoked_reason then
    raise exception 'Acesso ao painel só muda pelo painel de administração.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_panel_revocation on public.profiles;
create trigger falou_protect_panel_revocation
  before insert or update on public.profiles
  for each row execute function public.falou_protect_panel_revocation();

-- ============ C. Tirar/devolver painel (função segura) ============
-- Mesmo padrão da promoção de ID (020): o ator NÃO vem como parâmetro —
-- é o e-mail verificado do JWT conferido contra o perfil UID 1–3.
create or replace function public.set_admin_panel_revoked(
  p_target_uid bigint,
  p_revoked boolean,
  p_reason text default null
)
returns table (
  target_uid bigint,
  revoked boolean,
  revoked_at timestamptz,
  revoked_by bigint,
  reason text
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor_email text;
  email_verified boolean;
  actor_uid bigint;
  target public.profiles%rowtype;
begin
  actor_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  email_verified := coalesce(
    (auth.jwt() ->> 'email_verified')::boolean,
    (auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean,
    false
  );
  if actor_email = '' or not email_verified then
    raise exception 'Sessão verificada necessária: entre com o Google (UID 1, 2 ou 3) para tirar/devolver painel.'
      using errcode = '42501';
  end if;

  select p.uid into actor_uid
    from public.profiles p
   where lower(coalesce(p.email, '')) = actor_email
     and p.uid between 1 and 3
     and (p.banned_at is null
          or (p.banned_until is not null and p.banned_until <= now()))
     and (p.uid = 1 or p.panel_revoked_at is null)
   order by p.uid
   limit 1;
  if actor_uid is null then
    raise exception 'Só o UID 1, 2 ou 3 com sessão Google do mesmo e-mail do perfil e painel ativo pode tirar/devolver painel.'
      using errcode = '42501';
  end if;

  -- O painel do UID 1 nunca pode ser retirado. Sem exceção.
  if p_target_uid = 1 then
    raise exception 'O painel do UID 1 nunca pode ser retirado.'
      using errcode = '42501';
  end if;
  if p_target_uid is null or p_target_uid < 2 or p_target_uid > 50 then
    raise exception 'Só dá para tirar/devolver painel de ADM (UID 2–50).';
  end if;
  if actor_uid = p_target_uid then
    raise exception 'Você não pode tirar o seu próprio painel.';
  end if;
  if actor_uid <> 1 and p_target_uid <= 3 then
    raise exception 'Só o UID 1 mexe no painel do UID 2 e do UID 3.';
  end if;

  select * into target from public.profiles where uid = p_target_uid for update;
  if not found then
    raise exception 'Usuário UID % não encontrado.', p_target_uid;
  end if;

  if p_revoked then
    update public.profiles
       set panel_revoked_at = now(),
           panel_revoked_by = actor_uid,
           panel_revoked_reason = nullif(left(trim(coalesce(p_reason, '')), 500), '')
     where uid = p_target_uid
     returning * into target;
  else
    update public.profiles
       set panel_revoked_at = null,
           panel_revoked_by = null,
           panel_revoked_reason = null
     where uid = p_target_uid
     returning * into target;
  end if;

  return query select
    target.uid,
    target.panel_revoked_at is not null,
    target.panel_revoked_at,
    target.panel_revoked_by,
    target.panel_revoked_reason;
end;
$$;

revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from public;
revoke all on function public.set_admin_panel_revoked(bigint, boolean, text) from anon;
grant execute on function public.set_admin_panel_revoked(bigint, boolean, text) to authenticated;

-- ============ D. Reforço: ban nunca grava no UID 1 (reafirma a 023) ============
create or replace function public.falou_owner_no_ban()
returns trigger
language plpgsql
as $$
begin
  if NEW.uid = 1 then
    NEW.banned_at := null;
    NEW.banned_until := null;
    NEW.ban_reason := null;
    NEW.banned_by := null;
    NEW.ban_protocol := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_owner_no_ban on public.profiles;
create trigger falou_owner_no_ban
  before insert or update on public.profiles
  for each row execute function public.falou_owner_no_ban();

-- ============ E. Entrega/promoção de painel retirado para no banco ============
-- created_by/promoted_by forjado como UID 1 continua possível com a
-- anon key (limite do cabeçalho); o que fecha aqui é o ADM revogado
-- agindo com o próprio UID, mesmo com cliente modificado.
create or replace function public.falou_grant_panel_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.created_by = 1 then
    return NEW;
  end if;
  if NEW.created_by < 2 or NEW.created_by > 3
     or not exists (
       select 1 from public.profiles p
        where p.uid = NEW.created_by
          and p.panel_revoked_at is null
          and (p.banned_at is null
               or (p.banned_until is not null and p.banned_until <= now()))
     ) then
    raise exception 'Entrega do painel exige painel completo ativo (UID 1–3).'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_grant_panel_guard on public.admin_grants;
create trigger falou_grant_panel_guard
  before insert on public.admin_grants
  for each row execute function public.falou_grant_panel_guard();

create or replace function public.falou_promotion_panel_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    -- A função de promoção (020) roda como postgres: a checagem de
    -- revogação precisa valer também dentro dela (desfaz a troca).
    if NEW.promoted_by <> 1 and exists (
      select 1 from public.profiles p
       where p.uid = NEW.promoted_by
         and p.panel_revoked_at is not null
    ) then
      raise exception 'Seu acesso ao painel foi retirado. A troca de ID não foi feita.'
        using errcode = '42501';
    end if;
    return NEW;
  end if;
  raise exception 'Mapa de promoções só é gravado pela função de troca de ID.'
    using errcode = '42501';
end;
$$;

drop trigger if exists falou_promotion_panel_guard on public.uid_promotions;
create trigger falou_promotion_panel_guard
  before insert on public.uid_promotions
  for each row execute function public.falou_promotion_panel_guard();
