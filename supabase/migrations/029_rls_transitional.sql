-- Fallou Chat Voice — migração 029 (Fase 2, Fatia B1: RLS progressivo
-- — auditoria de segurança 2026-12-12, P0 itens 2/14)
-- Rode DEPOIS da migração 028.
--
-- DESENHO TRANSITÓRIO (sem quebrar quem ainda não vinculou):
-- - Perfil VINCULADO (auth_id preenchido) só é editado pela própria
--   sessão verificada. Perfil ainda não vinculado segue como hoje
--   (legado) até a pessoa logar e vincular.
-- - DM entre DOIS vinculados só os dois leem/apagam; DM mista ou
--   legada segue legível como hoje (senão o amigo ainda não vinculado
--   pararia de receber). Conforme todos vinculam, a proteção fecha.
-- - Ninguém envia DM se passando por remetente vinculado, nem marca
--   como lida/apaga DM de destinatário vinculado sem ser ele.
-- A Fatia B2 (depois de todos vinculados) troca o legado por
-- "só participante" sem exceção.
--
-- VERIFICAR: select tablename, policyname, qual from pg_policies
--   where schemaname='public' and tablename in
--   ('profiles','direct_messages') order by 1,2;

create or replace function public.falou_my_uid()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select uid from public.profiles where auth_id = auth.uid() limit 1;
$$;

create or replace function public.falou_uid_linked(p_uid bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where uid = p_uid and auth_id is not null
  );
$$;

revoke all on function public.falou_my_uid() from public;
grant execute on function public.falou_my_uid() to anon, authenticated;
revoke all on function public.falou_uid_linked(bigint) from public;
grant execute on function public.falou_uid_linked(bigint) to anon, authenticated;

-- profiles: vinculado só o dono edita (staff age por RPC SECURITY
-- DEFINER, que não passa por esta política).
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles
  for update
  using (auth_id is null or auth_id = auth.uid())
  with check (auth_id is null or auth_id = auth.uid());

-- direct_messages: leitura progressiva.
drop policy if exists "direct_messages select" on public.direct_messages;
create policy "direct_messages select" on public.direct_messages
  for select
  using (
    public.falou_my_uid() in (from_uid, to_uid)
    or not (public.falou_uid_linked(from_uid) and public.falou_uid_linked(to_uid))
  );

-- Envio: remetente vinculado só envia com a própria sessão
-- (UID 0 oficial continua governado pelo trigger da 025).
drop policy if exists "direct_messages insert" on public.direct_messages;
create policy "direct_messages insert" on public.direct_messages
  for insert
  with check (
    from_uid = 0
    or not public.falou_uid_linked(from_uid)
    or public.falou_my_uid() = from_uid
  );

-- Marcar como lida: destinatário vinculado só ele mesmo.
drop policy if exists "direct_messages update" on public.direct_messages;
create policy "direct_messages update" on public.direct_messages
  for update
  using (
    not public.falou_uid_linked(to_uid)
    or public.falou_my_uid() = to_uid
  )
  with check (
    not public.falou_uid_linked(to_uid)
    or public.falou_my_uid() = to_uid
  );

-- Apagar: conversa entre dois vinculados só um dos dois apaga.
drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete
  using (
    public.falou_my_uid() in (from_uid, to_uid)
    or not (public.falou_uid_linked(from_uid) and public.falou_uid_linked(to_uid))
  );
