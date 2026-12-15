-- Fallou Chat Voice — rollback da migração 050 (Realtime: cristais e banimento)
-- Tira profiles e admin_grants da publication supabase_realtime.
-- NÃO apaga nenhum dado. Depois do rollback, o cliente volta a depender
-- só do polling curto de reserva (15 s + voltar para a aba/foco) —
-- cristais e banimento continuam chegando, só não mais instantâneos.

do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime drop table public.profiles;
  end if;

  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'admin_grants'
  ) then
    alter publication supabase_realtime drop table public.admin_grants;
  end if;
end $$;
