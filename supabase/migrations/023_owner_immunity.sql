-- Fallou Chat Voice — migração 023 (imunidade do UID 1, dono do app)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS das migrações 019, 020, 021 e 022. Sem ele, o app já protege o
-- UID 1 no cliente (interface, envio e recebimento); esta migração fecha
-- os caminhos de banco que o cliente sozinho não fecha.
--
-- PEDIDO DO GABRIEL: o UID 1 jamais pode ser silenciado, removido das
-- salas de voz nem expulso pelo dono da sala. No banco, isso vira:
--
-- 1. blocked_users: ninguém bloqueia o UID 1 (INSERT/UPDATE com
--    blocked_uid = 1 é recusado; bloqueios antigos contra ele são
--    apagados). Bloquear barrava a entrada dele na sala de quem bloqueou
--    e escondia ele do chat/participantes dessa pessoa. O UID 1 bloquear
--    os outros continua normal (blocker_uid = 1 não é afetado).
-- 2. room_members: a linha do UID 1 não pode ser apagada nem ter
--    seat/is_speaker alterados por outra pessoa — só pelo próprio dono
--    com sessão Google verificada (mesmo e-mail do perfil UID 1) ou pelo
--    SQL Editor. É isso que impede host/cliente modificado de "descer o
--    dono do palco" ou apagar a presença dele via API direta.
-- 3. profiles: banimento no UID 1 é zerado na origem (banned_at e
--    companhia nunca gravam na linha dele) — banir o dono não expulsa
--    ele de sala nenhuma nem do app.
--
-- LIMITE HONESTO (o mesmo da 019/020): contas de e-mail local não têm
-- identidade verificável no servidor. Por isso a exceção do item 2 é a
-- sessão Google verificada do Gabriel: entrando com Google (o normal
-- dele, já exigido para o token LiveKit de admin), sair da sala, descer
-- do palco e trocar de cadeira gravam no banco normalmente. Se um dia o
-- UID 1 entrar só com e-mail local, a tela e o áudio funcionam igual
-- (ele sai/desce quando quiser), mas a linha de presença/assento no
-- banco pode ficar desatualizada até a próxima entrada com Google.
-- Denúncia contra o UID 1 continua podendo ser registrada (canal de
-- denúncia e de direitos autorais precisa existir); ela não gera ação
-- contra ele — painel e moderação já barram bloquear/banir/remover.
-- Apagar a própria sala continua sendo direito do dono dela, mesmo com
-- o UID 1 dentro: a sala acaba para todo mundo, não é expulsão dele.
--
-- COMO VERIFICAR (depois de aplicar)
-- select tgname from pg_trigger where tgname like 'falou_owner%';
--   -> falou_owner_no_block, falou_owner_room_member, falou_owner_no_ban
-- select count(*) from blocked_users where blocked_uid = 1;  -> 0
--
-- COMO REVERTER: 023_owner_immunity_rollback.sql (não aplicar junto).

-- ============ A. Quem é o dono verificado? ============
-- Mesmo critério da promoção de ID (020): e-mail do JWT do Supabase Auth
-- (login Google), verificado, igual ao e-mail do perfil UID 1.
create or replace function public.falou_is_verified_owner()
returns boolean
language sql
stable
as $$
  select coalesce(
    lower(coalesce(auth.jwt() ->> 'email', '')) <> ''
    and coalesce(
      (auth.jwt() ->> 'email_verified')::boolean,
      (auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean,
      false
    )
    and exists (
      select 1 from public.profiles p
       where p.uid = 1
         and lower(coalesce(p.email, '')) = lower(auth.jwt() ->> 'email')
    ),
    false
  );
$$;

-- ============ B. Ninguém bloqueia o UID 1 ============
delete from public.blocked_users where blocked_uid = 1;

create or replace function public.falou_owner_no_block()
returns trigger
language plpgsql
as $$
begin
  if NEW.blocked_uid = 1 then
    raise exception 'O dono do app (UID 1) não pode ser bloqueado.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_owner_no_block on public.blocked_users;
create trigger falou_owner_no_block
  before insert or update on public.blocked_users
  for each row execute function public.falou_owner_no_block();

-- ============ C. Presença/assento do UID 1 só ele mexe ============
create or replace function public.falou_owner_room_member()
returns trigger
language plpgsql
as $$
declare
  privileged boolean := current_user in ('postgres', 'service_role');
begin
  if privileged or public.falou_is_verified_owner() then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;
  if TG_OP = 'DELETE' then
    if OLD.uid = 1 then
      raise exception 'O dono do app (UID 1) não pode ser removido da sala.'
        using errcode = '42501';
    end if;
    return OLD;
  end if;
  -- UPDATE: assento/palco do UID 1 não muda por mão de terceiro.
  -- (display_name e o resto da linha seguem o fluxo normal.)
  if OLD.uid = 1
     and (NEW.seat is distinct from OLD.seat
          or NEW.is_speaker is distinct from OLD.is_speaker) then
    raise exception 'O dono do app (UID 1) não pode ser removido do palco.'
      using errcode = '42501';
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_owner_room_member on public.room_members;
create trigger falou_owner_room_member
  before update or delete on public.room_members
  for each row execute function public.falou_owner_room_member();

-- ============ D. Banimento nunca grava no UID 1 ============
-- Zera em silêncio (em vez de recusar) para a sincronização normal do
-- perfil dele nunca quebrar por causa disto.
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
