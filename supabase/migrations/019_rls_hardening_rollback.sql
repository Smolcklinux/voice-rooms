-- Fallou Chat Voice — ROLLBACK da migração 019 (só em caso de problema)
-- Rode este arquivo no SQL Editor do Supabase APENAS se a migração 019
-- quebrar alguma função do app. Ele restaura as políticas "public all"
-- (padrão MVP anterior) e remove a trigger de proteção de perfil.
-- Não apaga a coluna profiles.auth_id nem os índices criados na 019
-- (são inofensivos e serão usados na Fase 2).

-- Remove a trigger de proteção de UID/is_admin
drop trigger if exists falou_protect_profile_identity on public.profiles;
drop function if exists public.falou_protect_profile_identity();

-- Remove os invariantes numéricos
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'profiles_coins_nonneg') then
    alter table public.profiles drop constraint profiles_coins_nonneg;
  end if;
  if exists (select 1 from pg_constraint where conname = 'profiles_xp_nonneg') then
    alter table public.profiles drop constraint profiles_xp_nonneg;
  end if;
end $$;

-- Restaura as políticas abertas em todas as tabelas
do $$
declare
  t text;
  p text;
begin
  for t in select unnest(array[
    'profiles','rooms','room_members','messages','gifts_log','follows',
    'moments_posts','moment_likes','moment_comments','daily_tasks',
    'accessories_owned','blocked_users','reports','user_remarks',
    'push_subscriptions','seat_requests','profile_visits','seat_invites',
    'room_invites','room_followers','direct_messages'
  ]) loop
    for p in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', p, t);
    end loop;
    if t = 'push_subscriptions' then
      execute 'create policy "push_subscriptions public all" on public.push_subscriptions for all using (true) with check (true)';
    else
      execute format('create policy "public all %I" on public.%I for all using (true) with check (true)', t, t);
    end if;
  end loop;
end $$;
