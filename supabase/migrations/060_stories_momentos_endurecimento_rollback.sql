-- Rollback da 060 (stories/Momentos).
-- ORDEM REVERSA OBRIGATÓRIA dos rollbacks do Lote 6:
--   066 -> 065 -> 064 -> 063 -> 062 -> 061 -> 060
-- Não pular nem inverter: cada rollback pressupõe que os
-- posteriores já saíram (política/função/coluna dependente
-- quebra o rollback fora de ordem). Voltar o cliente/API
-- correspondente ANTES de cada passo.
-- Este é o ÚLTIMO: só depois dos rollbacks 066–061.
-- HONESTO: volta às políticas/triggers de antes da 060 (UPDATE aberto
-- com congelamento da 025, story_views públicas), MAS:
-- 1. Stories já vencidos são APAGADOS antes de reabrir a leitura —
--    nenhum story expirado volta a aparecer nem vira permanente.
-- 2. As colunas kind/media_type/expires_at da 059 FICAM (apagá-las,
--    como fazia o rollback da 059, transformaria story vivo em
--    Momento permanente). Para remover as colunas, primeiro apague
--    todos os stories e só então rode o rollback da 059.
-- 3. A função cleanup_expired_stories é removida; agendamento no
--    Supabase Cron, se criado, precisa ser desligado à mão.
begin;

set local check_function_bodies = off;

delete from public.moments_posts
 where kind = 'story'
   and expires_at <= now();

drop function if exists public.cleanup_expired_stories();

-- Trigger de UPDATE de volta à versão da 025 (sem as colunas da 059).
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
  NEW.avatar_url := OLD.avatar_url;
  NEW.body := OLD.body;
  NEW.image_url := OLD.image_url;
  NEW.created_at := OLD.created_at;
  NEW.hidden_at := OLD.hidden_at;
  NEW.hidden_by := OLD.hidden_by;
  NEW.hidden_reason := OLD.hidden_reason;
  return NEW;
end;
$$;

-- Trigger de INSERT de volta à versão da 025.
create or replace function public.falou_protect_moment_insert()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('postgres', 'service_role') then
    return NEW;
  end if;
  if NEW.uid = 1 and not public.falou_is_verified_owner() then
    raise exception 'Post do dono exige a sessão verificada do dono.'
      using errcode = '42501';
  end if;
  if not public.falou_valid_uid(NEW.uid) then
    raise exception 'UID inválido.' using errcode = '42501';
  end if;
  NEW.display_name := left(coalesce(NEW.display_name, 'Convidado'), 20);
  NEW.body := left(coalesce(NEW.body, ''), 500);
  NEW.hidden_at := null;
  NEW.hidden_by := null;
  NEW.hidden_reason := null;
  return NEW;
end;
$$;

drop policy if exists "moments_posts update" on public.moments_posts;
create policy "moments_posts update" on public.moments_posts
  for update using (true) with check (true);

drop policy if exists "moments_posts select" on public.moments_posts;
create policy "moments_posts select" on public.moments_posts
  for select using (true);

drop policy if exists "story_views select" on public.story_views;
create policy "story_views select" on public.story_views
  for select using (true);

drop policy if exists "story_views insert" on public.story_views;
create policy "story_views insert" on public.story_views
  for insert with check (true);

grant update, delete on public.story_views to anon, authenticated;

commit;
