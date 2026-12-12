-- Fallou Chat Voice — migração 019 (endurecimento de segurança / RLS)
-- Rode este arquivo no SQL Editor do Supabase (projeto fallou-chat-voice),
-- DEPOIS da migração 018. O app continua funcionando igual (todas as
-- operações que o cliente usa hoje continuam liberadas); o que muda é o
-- que o cliente NÃO usa e o que nenhum usuário deveria poder fazer com a
-- chave anônima.
--
-- O QUE MUDA
-- 1. profiles.auth_id (uuid, opcional): base para a migração futura para
--    Supabase Auth (Fase 2, no fim do arquivo). Nada usa ainda.
-- 2. Trigger em profiles: UID reservado (1–50) e is_admin só para o e-mail
--    do administrador; UID nunca muda depois de criado. Fecha a escalação
--    de privilégio: hoje qualquer um com a anon key pode criar um perfil
--    com UID 2 e se passar por Super Admin.
-- 3. Invariantes: coins e xp nunca negativos.
-- 4. As políticas "public all" (FOR ALL) são substituídas por políticas
--    POR OPERAÇÃO, só com as operações que o cliente realmente usa:
--    - gifts_log, moments_posts, moment_comments: sem UPDATE/DELETE
--      (ninguém apaga histórico de presentes nem posts de outros).
--    - profiles: sem DELETE (o app nunca apaga perfis).
--    - reports: sem DELETE.
--    - messages: DELETE só de mensagens com mais de 15 minutos (é
--      exatamente o que a limpeza automática do app apaga); o chat ao
--      vivo não pode mais ser apagado por ninguém.
--    - seat_requests, seat_invites, room_invites, profile_visits,
--      daily_tasks, accessories_owned, user_remarks, follows,
--      blocked_users, room_followers, room_members, rooms,
--      direct_messages, push_subscriptions: só as operações usadas.
--
-- LIMITAÇÃO HONESTA (leia antes de aplicar)
-- O app usa contas locais de e-mail (senha só no aparelho) e a anon key
-- sem sessão do Supabase — só o login com Google tem sessão real. Por
-- isso NENHUMA política desta migração consegue verificar "quem é você":
-- as políticas continuam abertas para leitura/escrita por qualquer um
-- com a anon key. O que esta migração fecha de verdade: apagar/alterar
-- o que o app nunca apaga/altera, apagar o chat ao vivo, criar contas
-- com UID de admin e valores negativos. O que CONTINUA ABERTO e só a
-- Fase 2 fecha: ler DMs de outros, ler e-mails e endpoints de push,
-- escrever como outro UID (ouro, XP, perfil, denúncias). A Fase 2
-- (comentada no fim) exige migrar as contas de e-mail para o Supabase
-- Auth e ligar profiles.auth_id — sem ela, não existe controle de
-- acesso por usuário com a anon key.
--
-- COMO VERIFICAR (depois de aplicar)
-- select policyname, cmd from pg_policies where schemaname='public'
--   order by tablename, cmd;
-- Deve listar só as políticas novas (sem nenhum "public all") e a
-- trigger falou_protect_profile_identity em profiles.
-- Teste de fumaça no app: abrir o app, entrar numa sala, mandar uma
-- mensagem, mandar um presente, abrir uma DM e seguir alguém — tudo
-- deve continuar funcionando. A limpeza de mensagens antigas (15 min)
-- continua valendo.
--
-- COMO REVERTER (se algo quebrar)
-- O arquivo supabase/migrations/019_rls_hardening_rollback.sql (na
-- pasta do projeto, NÃO aplicar junto) restaura as políticas "public
-- all" e remove a trigger. Guarde-o junto desta migração.

-- ============ A. Fundação: auth_id (Fase 2 futura) ============
alter table public.profiles add column if not exists auth_id uuid;

create unique index if not exists profiles_auth_id_uidx
  on public.profiles (auth_id) where auth_id is not null;

comment on column public.profiles.auth_id is
  'UUID do usuário no Supabase Auth (migração 019). Nulo até a migração das contas de e-mail para o Supabase Auth (Fase 2); quando ligada, as políticas restritas do fim deste arquivo passam a valer.';

-- ============ B. Trigger: protege UID reservado e is_admin ============
create or replace function public.falou_protect_profile_identity()
returns trigger
language plpgsql
as $$
declare
  admin_email constant text := 'gabrieln0661@gmail.com';
begin
  if TG_OP = 'UPDATE' then
    -- O UID nunca muda depois de criado.
    NEW.uid := OLD.uid;
  end if;
  -- UIDs 1–50 (administradores) só para o e-mail do administrador.
  if NEW.uid >= 1 and NEW.uid <= 50 and coalesce(NEW.email, '') <> admin_email then
    raise exception 'UID reservado para administradores';
  end if;
  -- is_admin=true só para o e-mail do administrador (qualquer outro vira false).
  if coalesce(NEW.is_admin, false) and coalesce(NEW.email, '') <> admin_email then
    NEW.is_admin := false;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_profile_identity on public.profiles;
create trigger falou_protect_profile_identity
  before insert or update on public.profiles
  for each row execute function public.falou_protect_profile_identity();

-- ============ C. Invariantes numéricos ============
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_coins_nonneg'
  ) then
    alter table public.profiles add constraint profiles_coins_nonneg check (coins >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_xp_nonneg'
  ) then
    alter table public.profiles add constraint profiles_xp_nonneg check (xp >= 0);
  end if;
end $$;

-- ============ D. Políticas por operação ============
-- Cada bloco apaga a política "public all" antiga e cria só as
-- operações que o cliente realmente usa (auditoria de src/lib/db.ts,
-- src/lib/voice-sdk/seats.ts e src/lib/roomInvites.ts, migração 019).
-- "for select/insert/update/delete using (true)" continua aberto para
-- qualquer um com a anon key (limitação documentada no cabeçalho) — o
-- ganho aqui é fechar as operações que o app nunca faz.

-- ---- profiles: leitura, criação e atualização; SEM apagar perfis ----
drop policy if exists "public all profiles" on public.profiles;
drop policy if exists "profiles select" on public.profiles;
drop policy if exists "profiles insert" on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles select" on public.profiles for select using (true);
create policy "profiles insert" on public.profiles for insert with check (true);
create policy "profiles update" on public.profiles for update using (true) with check (true);

-- ---- rooms: tudo que o app faz (criar/editar/apagar a própria sala) ----
drop policy if exists "public all rooms" on public.rooms;
drop policy if exists "rooms select" on public.rooms;
drop policy if exists "rooms insert" on public.rooms;
drop policy if exists "rooms update" on public.rooms;
drop policy if exists "rooms delete" on public.rooms;
create policy "rooms select" on public.rooms for select using (true);
create policy "rooms insert" on public.rooms for insert with check (true);
create policy "rooms update" on public.rooms for update using (true) with check (true);
create policy "rooms delete" on public.rooms for delete using (true);

-- ---- room_members: entrar/sair/subir no palco ----
drop policy if exists "public all room_members" on public.room_members;
drop policy if exists "room_members select" on public.room_members;
drop policy if exists "room_members insert" on public.room_members;
drop policy if exists "room_members update" on public.room_members;
drop policy if exists "room_members delete" on public.room_members;
create policy "room_members select" on public.room_members for select using (true);
create policy "room_members insert" on public.room_members for insert with check (true);
create policy "room_members update" on public.room_members for update using (true) with check (true);
create policy "room_members delete" on public.room_members for delete using (true);

-- ---- messages: ler/enviar; apagar SÓ mensagens com mais de 15 min ----
-- (é exatamente o que a limpeza automática do app apaga; o chat ao vivo
-- não pode mais ser apagado por ninguém com a anon key).
drop policy if exists "public all messages" on public.messages;
drop policy if exists "messages select" on public.messages;
drop policy if exists "messages insert" on public.messages;
drop policy if exists "messages delete old" on public.messages;
create policy "messages select" on public.messages for select using (true);
create policy "messages insert" on public.messages for insert with check (true);
create policy "messages delete old" on public.messages for delete
  using (created_at < now() - interval '15 minutes');

-- ---- gifts_log: histórico só de leitura + registro (nunca apaga/altera) ----
drop policy if exists "public all gifts_log" on public.gifts_log;
drop policy if exists "gifts_log select" on public.gifts_log;
drop policy if exists "gifts_log insert" on public.gifts_log;
create policy "gifts_log select" on public.gifts_log for select using (true);
create policy "gifts_log insert" on public.gifts_log for insert with check (true);

-- ---- follows: seguir / deixar de seguir ----
drop policy if exists "public all follows" on public.follows;
drop policy if exists "follows select" on public.follows;
drop policy if exists "follows insert" on public.follows;
drop policy if exists "follows delete" on public.follows;
create policy "follows select" on public.follows for select using (true);
create policy "follows insert" on public.follows for insert with check (true);
create policy "follows delete" on public.follows for delete using (true);

-- ---- moments_posts: publicar e ler (o app não apaga nem edita posts) ----
drop policy if exists "public all moments_posts" on public.moments_posts;
drop policy if exists "moments_posts select" on public.moments_posts;
drop policy if exists "moments_posts insert" on public.moments_posts;
create policy "moments_posts select" on public.moments_posts for select using (true);
create policy "moments_posts insert" on public.moments_posts for insert with check (true);

-- ---- moment_likes: curtir / descurtir ----
drop policy if exists "public all moment_likes" on public.moment_likes;
drop policy if exists "moment_likes select" on public.moment_likes;
drop policy if exists "moment_likes insert" on public.moment_likes;
drop policy if exists "moment_likes delete" on public.moment_likes;
create policy "moment_likes select" on public.moment_likes for select using (true);
create policy "moment_likes insert" on public.moment_likes for insert with check (true);
create policy "moment_likes delete" on public.moment_likes for delete using (true);

-- ---- moment_comments: comentar e ler (o app não apaga comentários) ----
drop policy if exists "public all moment_comments" on public.moment_comments;
drop policy if exists "moment_comments select" on public.moment_comments;
drop policy if exists "moment_comments insert" on public.moment_comments;
create policy "moment_comments select" on public.moment_comments for select using (true);
create policy "moment_comments insert" on public.moment_comments for insert with check (true);

-- ---- daily_tasks: progresso diário (upsert) ----
drop policy if exists "public all daily_tasks" on public.daily_tasks;
drop policy if exists "daily_tasks select" on public.daily_tasks;
drop policy if exists "daily_tasks insert" on public.daily_tasks;
drop policy if exists "daily_tasks update" on public.daily_tasks;
create policy "daily_tasks select" on public.daily_tasks for select using (true);
create policy "daily_tasks insert" on public.daily_tasks for insert with check (true);
create policy "daily_tasks update" on public.daily_tasks for update using (true) with check (true);

-- ---- accessories_owned: posse de itens (tabela legada, sem uso no app atual) ----
drop policy if exists "public all accessories_owned" on public.accessories_owned;
drop policy if exists "accessories_owned select" on public.accessories_owned;
drop policy if exists "accessories_owned insert" on public.accessories_owned;
create policy "accessories_owned select" on public.accessories_owned for select using (true);
create policy "accessories_owned insert" on public.accessories_owned for insert with check (true);

-- ---- blocked_users: bloquear / desbloquear ----
drop policy if exists "public all blocked_users" on public.blocked_users;
drop policy if exists "blocked_users select" on public.blocked_users;
drop policy if exists "blocked_users insert" on public.blocked_users;
drop policy if exists "blocked_users delete" on public.blocked_users;
create policy "blocked_users select" on public.blocked_users for select using (true);
create policy "blocked_users insert" on public.blocked_users for insert with check (true);
create policy "blocked_users delete" on public.blocked_users for delete using (true);

-- ---- reports: denunciar, ler e atualizar status; SEM apagar denúncias ----
drop policy if exists "public all reports" on public.reports;
drop policy if exists "reports select" on public.reports;
drop policy if exists "reports insert" on public.reports;
drop policy if exists "reports update" on public.reports;
create policy "reports select" on public.reports for select using (true);
create policy "reports insert" on public.reports for insert with check (true);
create policy "reports update" on public.reports for update using (true) with check (true);

-- ---- user_remarks: apelidos (upsert + apagar) ----
drop policy if exists "public all user_remarks" on public.user_remarks;
drop policy if exists "user_remarks select" on public.user_remarks;
drop policy if exists "user_remarks insert" on public.user_remarks;
drop policy if exists "user_remarks update" on public.user_remarks;
drop policy if exists "user_remarks delete" on public.user_remarks;
create policy "user_remarks select" on public.user_remarks for select using (true);
create policy "user_remarks insert" on public.user_remarks for insert with check (true);
create policy "user_remarks update" on public.user_remarks for update using (true) with check (true);
create policy "user_remarks delete" on public.user_remarks for delete using (true);

-- ---- push_subscriptions: inscrição push (upsert + apagar) ----
drop policy if exists "push_subscriptions public all" on public.push_subscriptions;
drop policy if exists "push_subscriptions select" on public.push_subscriptions;
drop policy if exists "push_subscriptions insert" on public.push_subscriptions;
drop policy if exists "push_subscriptions update" on public.push_subscriptions;
drop policy if exists "push_subscriptions delete" on public.push_subscriptions;
create policy "push_subscriptions select" on public.push_subscriptions for select using (true);
create policy "push_subscriptions insert" on public.push_subscriptions for insert with check (true);
create policy "push_subscriptions update" on public.push_subscriptions for update using (true) with check (true);
create policy "push_subscriptions delete" on public.push_subscriptions for delete using (true);

-- ---- seat_requests: pedir / cancelar pedido de palco ----
drop policy if exists "public all seat_requests" on public.seat_requests;
drop policy if exists "seat_requests select" on public.seat_requests;
drop policy if exists "seat_requests insert" on public.seat_requests;
drop policy if exists "seat_requests delete" on public.seat_requests;
create policy "seat_requests select" on public.seat_requests for select using (true);
create policy "seat_requests insert" on public.seat_requests for insert with check (true);
create policy "seat_requests delete" on public.seat_requests for delete using (true);

-- ---- profile_visits: registrar visita (upsert) e ler ----
drop policy if exists "public all profile_visits" on public.profile_visits;
drop policy if exists "profile_visits select" on public.profile_visits;
drop policy if exists "profile_visits insert" on public.profile_visits;
drop policy if exists "profile_visits update" on public.profile_visits;
create policy "profile_visits select" on public.profile_visits for select using (true);
create policy "profile_visits insert" on public.profile_visits for insert with check (true);
create policy "profile_visits update" on public.profile_visits for update using (true) with check (true);

-- ---- seat_invites: convite do host para a cadeira ----
drop policy if exists "public all seat_invites" on public.seat_invites;
drop policy if exists "seat_invites select" on public.seat_invites;
drop policy if exists "seat_invites insert" on public.seat_invites;
drop policy if exists "seat_invites delete" on public.seat_invites;
create policy "seat_invites select" on public.seat_invites for select using (true);
create policy "seat_invites insert" on public.seat_invites for insert with check (true);
create policy "seat_invites delete" on public.seat_invites for delete using (true);

-- ---- room_invites: convite para a sala (aceitar/recusar muda o status) ----
drop policy if exists "public all room_invites" on public.room_invites;
drop policy if exists "room_invites select" on public.room_invites;
drop policy if exists "room_invites insert" on public.room_invites;
drop policy if exists "room_invites update" on public.room_invites;
drop policy if exists "room_invites delete" on public.room_invites;
create policy "room_invites select" on public.room_invites for select using (true);
create policy "room_invites insert" on public.room_invites for insert with check (true);
create policy "room_invites update" on public.room_invites for update using (true) with check (true);
create policy "room_invites delete" on public.room_invites for delete using (true);

-- ---- room_followers: seguir / deixar de seguir a sala ----
drop policy if exists "public all room_followers" on public.room_followers;
drop policy if exists "room_followers select" on public.room_followers;
drop policy if exists "room_followers insert" on public.room_followers;
drop policy if exists "room_followers delete" on public.room_followers;
create policy "room_followers select" on public.room_followers for select using (true);
create policy "room_followers insert" on public.room_followers for insert with check (true);
create policy "room_followers delete" on public.room_followers for delete using (true);

-- ---- direct_messages: DM entre dois usuários (ler/enviar/ler/marca-lida/apagar) ----
drop policy if exists "public all direct_messages" on public.direct_messages;
drop policy if exists "direct_messages select" on public.direct_messages;
drop policy if exists "direct_messages insert" on public.direct_messages;
drop policy if exists "direct_messages update" on public.direct_messages;
drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages select" on public.direct_messages for select using (true);
create policy "direct_messages insert" on public.direct_messages for insert with check (true);
create policy "direct_messages update" on public.direct_messages for update using (true) with check (true);
create policy "direct_messages delete" on public.direct_messages for delete using (true);

-- ============ FASE 2 (NÃO EXECUTAR AGORA — comentada de propósito) ============
-- Controle de acesso POR USUÁRIO, para ligar só depois de migrar as
-- contas de e-mail para o Supabase Auth e preencher profiles.auth_id:
--
-- 1. No app (auth.ts): criar a conta no Supabase Auth no cadastro de
--    e-mail (sb.auth.signUp) e entrar com sb.auth.signInWithPassword no
--    login; gravar o auth.users.id em profiles.auth_id no ensureProfile.
-- 2. No banco: para cada tabela, trocar as políticas acima por versões
--    com auth.uid() = (select auth_id from profiles where uid = ...).
--    Exemplo (DMs — só os dois participantes):
--      drop policy "direct_messages select" on public.direct_messages;
--      create policy "direct_messages select" on public.direct_messages
--        for select using (
--          auth.uid() in (
--            select auth_id from public.profiles
--            where uid in (direct_messages.from_uid, direct_messages.to_uid)
--          ));
--    E o mesmo padrão para o resto: escrita só quando o auth_id do
--    chamador bate com o uid da linha; leitura de profiles sem a coluna
--    email para anônimos (ou via view pública sem e-mail); reports
--    legíveis só por auth_id do admin (uid 1); push_subscriptions sem
--    leitura anônima (a /api/push passa a ler com service_role).
-- 3. Só então remover as políticas "using (true)" desta migração.
-- Sem o passo 1, estas políticas quebrariam o app inteiro para quem
-- entra com e-mail (sem sessão, auth.uid() é nulo) — por isso ficam
-- comentadas aqui e NÃO entram na migração.
