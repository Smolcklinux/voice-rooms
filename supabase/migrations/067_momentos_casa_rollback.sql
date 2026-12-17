-- Rollback da 067 (Casa dos Momentos). NÃO aplicar junto com a 067.
-- Honesto sobre o que se perde: reações-pets e o comunicado fixado
-- são APAGADOS (não há onde guardar sem as tabelas); o cliente volta
-- ao espelho local com aviso. Momentos de vídeo/voz do diário NÃO
-- são apagados nem viram story: media_type gravado fica, o trigger
-- volta ao da 060 (novos posts de diário nascem sem media_type e o
-- cliente infere o tipo pela URL, como antes da 067).

begin;

set local check_function_bodies = off;

do $$
declare
  t text;
begin
  foreach t in array array['moments_posts','moment_comments','moment_reactions']
  loop
    if exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end;
$$;

drop function if exists public.set_moment_reaction(uuid, text);
drop function if exists public.moment_reaction_counts(uuid[]);
drop function if exists public.get_pinned_moment();
drop function if exists public.set_pinned_moment(uuid);
drop table if exists public.moment_reactions;
drop table if exists public.moment_pin;

-- Trigger de INSERT volta ao comportamento da 060.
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
    NEW.media_type := null;
    NEW.expires_at := null;
  end if;
  return NEW;
end;
$$;

commit;
