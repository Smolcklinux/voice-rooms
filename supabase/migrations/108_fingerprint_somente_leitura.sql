-- Fingerprint somente leitura pré/pós 108 (rodar no SQL Editor e
-- baixar CSV/JSON; não transcrever da tela).
select
  to_regprocedure('public.falou_official_normalize_name(text)') is not null
    as normalize_existe,
  to_regprocedure('public.falou_official_name_reserved(text)') is not null
    as reserved_existe,
  has_function_privilege('anon',
    'public.falou_official_name_reserved(text)', 'execute')
    as reserved_anon_execute,
  has_function_privilege('authenticated',
    'public.falou_official_name_reserved(text)', 'execute')
    as reserved_authenticated_execute,
  has_function_privilege('anon',
    'public.falou_official_normalize_name(text)', 'execute')
    as normalize_anon_execute,
  has_function_privilege('authenticated',
    'public.falou_official_normalize_name(text)', 'execute')
    as normalize_authenticated_execute,
  exists (
    select 1 from pg_trigger
     where tgname = 'falou_protect_official_room'
       and tgrelid = 'public.rooms'::regclass
       and not tgisinternal
  ) as trigger_rooms_existe,
  exists (
    select 1 from pg_trigger
     where tgname = 'falou_protect_official_display_name'
       and tgrelid = 'public.profiles'::regclass
       and not tgisinternal
  ) as trigger_profiles_existe;
