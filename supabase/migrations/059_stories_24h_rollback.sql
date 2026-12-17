-- Rollback da 059 (stories): remove visualizações e as colunas de story.
-- Stories publicados somem junto com as colunas; Momentos normais ficam.
begin;
drop table if exists public.story_views;
drop index if exists public.moments_posts_stories_idx;
alter table public.moments_posts drop constraint if exists moments_posts_story_expiry_check;
alter table public.moments_posts drop constraint if exists moments_posts_media_type_check;
alter table public.moments_posts drop constraint if exists moments_posts_kind_check;
alter table public.moments_posts drop column if exists expires_at;
alter table public.moments_posts drop column if exists media_type;
alter table public.moments_posts drop column if exists kind;
commit;
