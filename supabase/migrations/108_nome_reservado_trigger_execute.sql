-- 108 — Corrige 42501 "permission denied for function
-- falou_official_name_reserved" ao criar/salvar sala (e ao trocar
-- display_name), para TODAS as contas (Gabriel + UID 3, 30/12/2026).
--
-- Causa: a 101 revogou EXECUTE de falou_official_normalize_name e
-- falou_official_name_reserved de public/anon/authenticated, mas os
-- triggers falou_protect_official_room (rooms insert/update) e
-- falou_protect_official_display_name (profiles) são INVOKER e
-- chamam essas funções como quem escreve. Resultado: qualquer
-- insert/update em rooms por anon/authenticated morria com 42501
-- antes de salvar — criar sala, salvar na engrenagem, tudo.
--
-- Correção mínima e segura: as duas funções são PURAS e IMMUTABLE
-- (normalizam texto e comparam com a lista pública de nomes
-- oficiais; não leem tabela, não devolvem dado de ninguém).
-- Conceder EXECUTE a anon/authenticated não expõe nada além do que
-- a própria mensagem de erro já dizia. anon entra porque a policy
-- transitória de insert em rooms (030) ainda admite escrita sem
-- sessão vinculada para perfil sem auth_id — sem grant, esse caminho
-- também morria no trigger. Triggers e regras de nome reservado
-- continuam exatamente iguais. O guard abaixo confere pureza real
-- (IMMUTABLE, sem SECURITY DEFINER) antes de conceder: se produção
-- divergir da 101, aborta em vez de liberar função desconhecida.
--
-- Idempotente. Aborta se as funções/triggers da 101 não existirem
-- (variante desconhecida não é corrigida no escuro).

begin;

do $$
begin
  if to_regprocedure('public.falou_official_normalize_name(text)') is null
     or to_regprocedure('public.falou_official_name_reserved(text)') is null then
    raise exception '108 aborta: funções de nome reservado da 101 ausentes.';
  end if;
  if exists (
    select 1 from pg_proc
     where oid in (
       'public.falou_official_normalize_name(text)'::regprocedure,
       'public.falou_official_name_reserved(text)'::regprocedure)
       and (prosecdef or provolatile <> 'i')
  ) then
    raise exception '108 aborta: função de nome reservado não é pura/immutable como na 101.';
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'falou_protect_official_room'
       and tgrelid = 'public.rooms'::regclass
       and not tgisinternal and tgenabled <> 'D'
  ) then
    raise exception '108 aborta: trigger falou_protect_official_room ausente/desabilitado em rooms.';
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgname = 'falou_protect_official_display_name'
       and tgrelid = 'public.profiles'::regclass
       and not tgisinternal and tgenabled <> 'D'
  ) then
    raise exception '108 aborta: trigger falou_protect_official_display_name ausente/desabilitado em profiles.';
  end if;
end $$;

grant execute on function public.falou_official_normalize_name(text)
  to anon, authenticated;
grant execute on function public.falou_official_name_reserved(text)
  to anon, authenticated;

-- Pós-check: os dois papéis do cliente executam as duas funções e
-- a regra continua barrando nome oficial.
do $$
begin
  if not has_function_privilege('anon',
       'public.falou_official_name_reserved(text)', 'execute')
     or not has_function_privilege('authenticated',
       'public.falou_official_name_reserved(text)', 'execute')
     or not has_function_privilege('anon',
       'public.falou_official_normalize_name(text)', 'execute')
     or not has_function_privilege('authenticated',
       'public.falou_official_normalize_name(text)', 'execute') then
    raise exception '108 aborta: EXECUTE não concedido a anon/authenticated.';
  end if;
  if not public.falou_official_name_reserved('Suporte Fallou')
     or public.falou_official_name_reserved('Admin') then
    raise exception '108 aborta: regra de nome reservado divergente.';
  end if;
end $$;

commit;
