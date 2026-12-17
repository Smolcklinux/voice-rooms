-- Fallou Chat Voice — migração 067 (Casa dos Momentos)
-- Rode DEPOIS da 066 (e da cadeia 060→066), no SQL Editor do Supabase.
-- NÃO aplicar junto com o rollback. Idempotente e transacional.
-- Aprovado por Gabriel em 2026-12-16 (Momentos funcionais; comentar/
-- responder só texto e reação — nada de responder por voz).
--
-- 1. moment_reactions: reação-pets tipada (os 6 pets oficiais), uma
--    por pessoa por post/story. Escrita e contagem SÓ por RPC com a
--    sessão verificada (falou_my_uid): ninguém reage em nome de
--    outro, e a lista de quem reagiu não vaza (só contagens + a
--    minha reação, como a 066 fez com moment_likes).
-- 2. moment_pin: UM comunicado fixado por vez, só do dono (uid=1,
--    sessão verificada do dono). Leitura pública do id fixado; o
--    cartão continua do mesmo tamanho no cliente.
-- 3. Diário com vídeo/voz: media_type passa a valer também para
--    kind='moment' (image/video/audio/text); story segue com prazo
--    de 24h do servidor (060). expires_at de Momento continua null.
-- 4. Realtime: moments_posts, moment_comments e moment_reactions na
--    publication (o cliente usa o evento só como gatilho e relê).
--
-- CONTRATO DO CLIENTE: antes desta migração, reações/fixado ficam só
-- no aparelho com aviso visível e vídeo/voz do diário viaja pela URL
-- no post (tipo inferido). Depois, tudo confirma no servidor.
-- Rollback: 067_momentos_casa_rollback.sql — apaga reações e o
-- fixado, volta o trigger da 060 e tira as tabelas do Realtime.
-- Momentos de vídeo/voz já publicados NÃO viram story nem somem:
-- o rollback mantém media_type gravado (cliente infere pela URL).

begin;

set local check_function_bodies = off;

-- ============ A. Reações-pets ============
create table if not exists public.moment_reactions (
  post_id uuid not null references public.moments_posts(id) on delete cascade,
  uid bigint not null,
  reaction text not null check (reaction in
    ('astuto','carismatico','apaixonado','energetico','misterioso','ousado')),
  created_at timestamptz not null default now(),
  primary key (post_id, uid)
);
create index if not exists moment_reactions_post_idx
  on public.moment_reactions (post_id);

alter table public.moment_reactions enable row level security;
-- Sem acesso direto: só as RPCs abaixo (security definer).
revoke all on public.moment_reactions from anon, authenticated;

create or replace function public.set_moment_reaction(p_post_id uuid, p_reaction text)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  if p_reaction is not null and p_reaction not in
     ('astuto','carismatico','apaixonado','energetico','misterioso','ousado') then
    raise exception 'Reação inválida.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.moments_posts p
     where p.id = p_post_id
       and p.hidden_at is null
       and (p.kind <> 'story' or p.expires_at > now() or p.uid = me)
  ) then
    return false;
  end if;
  if p_reaction is null then
    delete from public.moment_reactions where post_id = p_post_id and uid = me;
  else
    insert into public.moment_reactions (post_id, uid, reaction)
    values (p_post_id, me, p_reaction)
    on conflict (post_id, uid) do update set reaction = excluded.reaction;
  end if;
  return true;
end;
$$;

create or replace function public.moment_reaction_counts(p_post_ids uuid[])
returns table (post_id uuid, reaction text, total integer, mine boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
begin
  if me is null then
    raise exception 'Sessão verificada necessária.' using errcode = '42501';
  end if;
  return query
    select r.post_id, r.reaction, count(*)::integer,
           bool_or(r.uid = me)
      from public.moment_reactions r
      join public.moments_posts p on p.id = r.post_id
     where r.post_id = any (p_post_ids[1:200])
       and p.hidden_at is null
       and (p.kind <> 'story' or p.expires_at > now() or p.uid = me)
     group by r.post_id, r.reaction;
end;
$$;

revoke all on function public.set_moment_reaction(uuid, text) from public, anon;
revoke all on function public.moment_reaction_counts(uuid[]) from public, anon;
grant execute on function public.set_moment_reaction(uuid, text) to authenticated;
grant execute on function public.moment_reaction_counts(uuid[]) to authenticated;

-- ============ B. Comunicado fixado do dono (um só) ============
create table if not exists public.moment_pin (
  id integer primary key check (id = 1),
  post_id uuid references public.moments_posts(id) on delete set null,
  pinned_at timestamptz
);
insert into public.moment_pin (id, post_id) values (1, null)
on conflict (id) do nothing;
alter table public.moment_pin enable row level security;
revoke all on public.moment_pin from anon, authenticated;

create or replace function public.get_pinned_moment()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select mp.post_id
    from public.moment_pin mp
    join public.moments_posts p on p.id = mp.post_id
   where mp.id = 1 and p.uid = 1 and p.hidden_at is null
     and (p.kind <> 'story' or p.expires_at > now());
$$;

create or replace function public.set_pinned_moment(p_post_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.falou_is_verified_owner() then
    raise exception 'Só o dono do Fallou fixa comunicado.' using errcode = '42501';
  end if;
  if p_post_id is not null and not exists (
    select 1 from public.moments_posts p
     where p.id = p_post_id and p.uid = 1 and p.hidden_at is null
       and coalesce(p.kind, 'moment') = 'moment'
  ) then
    return false;
  end if;
  update public.moment_pin
     set post_id = p_post_id, pinned_at = case when p_post_id is null then null else now() end
   where id = 1;
  return true;
end;
$$;

revoke all on function public.get_pinned_moment() from public;
revoke all on function public.set_pinned_moment(uuid) from public, anon;
grant execute on function public.get_pinned_moment() to anon, authenticated;
grant execute on function public.set_pinned_moment(uuid) to authenticated;

-- ============ C. media_type também no diário (trigger da 060) ============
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
    NEW.expires_at := now() + interval '24 hours';
  else
    NEW.kind := 'moment';
    -- Diário guarda foto, vídeo ou voz: tipo conferido, sem prazo.
    if NEW.media_type is not null
       and NEW.media_type not in ('image', 'video', 'audio', 'text') then
      raise exception 'media_type inválido.' using errcode = '42501';
    end if;
    if NEW.image_url is null then
      NEW.media_type := 'text';
    elsif NEW.media_type is null then
      NEW.media_type := 'image';
    end if;
    NEW.expires_at := null;
  end if;
  return NEW;
end;
$$;

-- ============ D. Realtime dos Momentos ============
do $$
declare
  t text;
begin
  foreach t in array array['moments_posts','moment_comments','moment_reactions']
  loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

commit;
