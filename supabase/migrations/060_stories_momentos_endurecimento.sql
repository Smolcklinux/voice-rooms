-- Fallou Chat Voice — migração 060 (stories/Momentos: endurecimento)
-- Rode DEPOIS da 059, no SQL Editor do Supabase. NÃO aplicar junto com
-- o rollback. Idempotente e transacional.
--
-- Fecha V12 (hackers do bem) e a pendência registrada na 059:
-- 1. kind/media_type/expires_at congelados no UPDATE (trigger da 025
--    era anterior às colunas da 059): ninguém transforma Momento
--    alheio em story expirado, story em permanente, nem estende prazo.
-- 2. UPDATE direto em moments_posts só do autor com sessão própria ou
--    staff verificada; o trigger continua congelando conteúdo/hidden
--    (ocultar continua só pela RPC admin_set_moment_hidden).
-- 3. INSERT de story: expires_at é do SERVIDOR (criação + 24h),
--    media_type conferido, Momento normal não ganha expires_at.
-- 4. story_views: INSERT só da própria sessão (uid = meu UID
--    vinculado) e só em story vivo de outra pessoa; SELECT só do dono
--    do story (ou de quem viu, na própria linha). Sem UPDATE/DELETE.
-- 5. Story expirado some também na API: SELECT não devolve story
--    vencido para terceiro (autor/staff ainda leem para moderar) e a
--    função cleanup_expired_stories() apaga os vencidos no servidor
--    (agendar no Supabase Cron/pg_cron — ver relatório do lote 6;
--    sem agendamento, a leitura já está fechada e a limpeza é manual).
--
-- CONTRATO DO CLIENTE: nenhum caminho honesto muda. Quem ainda não
-- vinculou a conta deixa de registrar visualização e de ver o
-- contador dos próprios stories até vincular (best-effort na tela).
-- Rollback: 060_stories_momentos_endurecimento_rollback.sql — apaga
-- stories vencidos ANTES de reabrir as políticas e mantém as colunas
-- da 059, para nenhum story virar Momento permanente no caminho.

begin;

set local check_function_bodies = off;

-- ============ A. Trigger de UPDATE congela também as colunas da 059 ============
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
  -- Colunas da 059 (V12): tipo, mídia e prazo nunca mudam por UPDATE.
  NEW.kind := OLD.kind;
  NEW.media_type := OLD.media_type;
  NEW.expires_at := OLD.expires_at;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_post on public.moments_posts;
create trigger falou_protect_moment_post
  before update on public.moments_posts
  for each row execute function public.falou_protect_moment_post();

-- ============ B. INSERT: prazo do story é do servidor ============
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
  NEW.created_at := now();
  if coalesce(NEW.kind, 'moment') = 'story' then
    if NEW.media_type is null
       or NEW.media_type not in ('image', 'video', 'audio', 'text') then
      raise exception 'Story precisa de media_type válido.'
        using errcode = '42501';
    end if;
    -- 24h contadas pelo servidor: prazo forjado (longo ou curto) sai.
    NEW.expires_at := now() + interval '24 hours';
  else
    NEW.kind := 'moment';
    NEW.media_type := null;
    NEW.expires_at := null;
  end if;
  return NEW;
end;
$$;

drop trigger if exists falou_protect_moment_insert on public.moments_posts;
create trigger falou_protect_moment_insert
  before insert on public.moments_posts
  for each row execute function public.falou_protect_moment_insert();

-- ============ C. Políticas: UPDATE só autor/staff; expirado não lê ============
drop policy if exists "moments_posts update" on public.moments_posts;
create policy "moments_posts update" on public.moments_posts
  for update
  using (
    public.falou_my_uid() = uid
    or public.falou_is_verified_staff(50)
  )
  with check (
    public.falou_my_uid() = uid
    or public.falou_is_verified_staff(50)
  );

drop policy if exists "moments_posts select" on public.moments_posts;
create policy "moments_posts select" on public.moments_posts
  for select
  using (
    kind <> 'story'
    or expires_at > now()
    or public.falou_my_uid() = uid
    or public.falou_is_verified_staff(50)
  );

-- ============ D. story_views: só sessão própria / dono lê ============
drop policy if exists "story_views select" on public.story_views;
create policy "story_views select" on public.story_views
  for select
  using (
    public.falou_my_uid() = uid
    or exists (
      select 1 from public.moments_posts p
       where p.id = post_id
         and p.uid = public.falou_my_uid()
    )
  );

drop policy if exists "story_views insert" on public.story_views;
create policy "story_views insert" on public.story_views
  for insert
  with check (
    public.falou_my_uid() is not null
    and public.falou_my_uid() = uid
    and exists (
      select 1 from public.moments_posts p
       where p.id = post_id
         and p.kind = 'story'
         and p.expires_at > now()
         and p.hidden_at is null
         and p.uid <> uid
    )
  );

revoke update, delete on public.story_views from anon, authenticated;

-- ============ E. Limpeza de expirados no servidor ============
-- Apaga story vencido (cascade leva story_views/curtidas/comentários).
-- Só servidor: agendar de hora em hora no Supabase Cron chamando
-- select public.cleanup_expired_stories(); sem agendamento, a
-- política de SELECT acima já esconde o vencido de todo terceiro.
create or replace function public.cleanup_expired_stories()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  delete from public.moments_posts
   where kind = 'story'
     and expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.cleanup_expired_stories() from public;
revoke all on function public.cleanup_expired_stories() from anon;
revoke all on function public.cleanup_expired_stories() from authenticated;
grant execute on function public.cleanup_expired_stories() to service_role;

commit;
