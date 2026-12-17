-- Fallou — migração 059 (stories de 24h nos Momentos)
-- Rode DEPOIS da 058. Idempotente e transacional; não aplicar junto
-- do rollback.
-- Story reaproveita moments_posts: kind='story', media_type
-- (image/video/audio/text) e expires_at = criação + 24h. O cliente
-- só lista story não expirado e não oculto; Momento normal continua
-- kind='moment' (linhas antigas ganham o padrão).
-- story_views: quem viu (contador do dono). RLS no mesmo padrão dos
-- Momentos (select/insert públicos; sem update/delete pelo cliente —
-- apagar story é o delete_own_moment da 049).

begin;

set local check_function_bodies = off;

alter table public.moments_posts
  add column if not exists kind text not null default 'moment';
alter table public.moments_posts
  add column if not exists media_type text;
alter table public.moments_posts
  add column if not exists expires_at timestamptz;

alter table public.moments_posts
  drop constraint if exists moments_posts_kind_check;
alter table public.moments_posts
  add constraint moments_posts_kind_check check (kind in ('moment', 'story'));
alter table public.moments_posts
  drop constraint if exists moments_posts_media_type_check;
alter table public.moments_posts
  add constraint moments_posts_media_type_check
  check (media_type is null or media_type in ('image', 'video', 'audio', 'text'));
alter table public.moments_posts
  drop constraint if exists moments_posts_story_expiry_check;
alter table public.moments_posts
  add constraint moments_posts_story_expiry_check
  check (kind <> 'story' or expires_at is not null);

create index if not exists moments_posts_stories_idx
  on public.moments_posts (kind, expires_at desc)
  where kind = 'story';

create table if not exists public.story_views (
  post_id uuid not null references public.moments_posts(id) on delete cascade,
  uid bigint not null,
  viewed_at timestamptz not null default now(),
  primary key (post_id, uid)
);
alter table public.story_views enable row level security;
drop policy if exists "story_views select" on public.story_views;
create policy "story_views select" on public.story_views for select using (true);
drop policy if exists "story_views insert" on public.story_views;
create policy "story_views insert" on public.story_views for insert with check (true);

commit;
