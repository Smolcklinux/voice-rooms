-- Fallou Chat Voice — ponte 103 (correção urgente: usuário comum não
-- sobe na cadeira depois da 093). NÃO APLICADA, NÃO PUBLICADA.
--
-- Causa raiz (provada em PGlite, sim-093-cadeira-pglite.mjs):
-- a 093 revogou EXECUTE de public.falou_pin_actor() de
-- anon/authenticated (093:371) mas usou a função DIRETO na expressão
-- de duas policies: "room_members select 093" (093:1277) e
-- "messages insert 093" (093:1294). Expressão de policy roda como
-- quem consulta (a 087 já documentava isso ao conceder
-- falou_my_uid a authenticated), então TODO select/upsert/update em
-- room_members como authenticated morre com
-- "permission denied for function falou_pin_actor" — presença
-- (joinRoom), leitura de cadeiras (SeatStore.start) e espelho da
-- cadeira (mirrorMySeat) nunca pousam. O token de voz só libera
-- microfone de comum sentado válido no banco (dono/UID 1 publicam
-- sem cadeira), por isso o sintoma é "comum não sobe/fala".
-- Insert direto em messages também morre pelo mesmo motivo.
--
-- Correção mínima, sem abrir nada: wrapper
-- public.falou_pin_actor_self() (security definer, plpgsql — nunca
-- inline) que só devolve o ator da PRÓPRIA sessão, com EXECUTE para
-- anon/authenticated como já têm falou_pin_can_access_room/
-- can_see_room (093:1222-1251). As duas policies passam a chamar o
-- wrapper; texto idêntico no resto, mesmos nomes. O ajudante
-- interno falou_pin_actor() CONTINUA revogado do cliente (a
-- pós-condição da 093 segue verdadeira). Wrapper não vaza nada
-- novo: devolve o próprio UID (ou 1 para o dono verificado, ou
-- null), o mesmo que falou_my_uid/falou_is_verified_owner já
-- expõem a authenticated desde a 087.
--
-- Não toca: PIN/passe/tentativas, can_access/can_see, escrita de
-- room_members (048), cadeira do dono, imunidade UID 1, banidos
-- (falou_pin_denied continua dentro de can_access). Sala privada/
-- com PIN segue fechada para quem não pode entrar.
--
-- Ordem: fingerprint 103 read-only fresco -> backup cifrado com
-- restore testado -> aprovação nomeada de Gabriel -> aplicar ->
-- smoke 2 aparelhos (comum sobe e fala em sala aberta; privada com
-- PIN pede PIN e depois sobe; dono/UID 1 intactos; banido barrado).

begin;
set local statement_timeout = '60s';

-- ============ Precondições (abortam antes de escrever) ============
do $$
declare
  v_bad int;
begin
  if to_regprocedure('public.falou_pin_actor()') is null
     or to_regprocedure('public.falou_pin_can_access_room(uuid)') is null
     or to_regprocedure('public.falou_pin_can_see_room(uuid)') is null then
    raise exception '103 aborta: ajudantes da 093 ausentes (093 aplicada?).';
  end if;
  if to_regclass('public.room_members') is null
     or to_regclass('public.messages') is null
     or to_regclass('public.rooms') is null then
    raise exception '103 aborta: tabela base ausente.';
  end if;
  -- As duas policies da 093 precisam existir.
  if (select count(*) from pg_policies
       where schemaname = 'public'
         and ((tablename = 'room_members'
               and policyname = 'room_members select 093'
               and cmd = 'SELECT')
           or (tablename = 'messages'
               and policyname = 'messages insert 093'
               and cmd = 'INSERT'))) <> 2 then
    raise exception '103 aborta: policies 093 de room_members/messages ausentes ou divergentes.';
  end if;
  -- Estado esperado: ou o bug (ator direto nas 2 policies) ou já
  -- corrigido (wrapper nas 2, reexecução idempotente). Qualquer
  -- outra policy chamando o ator direto = divergência, reconciliar
  -- antes (não deixar policy quebrada para trás em silêncio).
  select count(*) into v_bad
    from pg_policies
   where schemaname = 'public'
     and (coalesce(qual, '') like '%falou_pin_actor()%'
       or coalesce(with_check, '') like '%falou_pin_actor()%')
     and not ((tablename = 'room_members'
               and policyname = 'room_members select 093')
           or (tablename = 'messages'
               and policyname = 'messages insert 093'));
  if v_bad > 0 then
    raise exception '103 aborta: % policy(s) fora do escopo chamando falou_pin_actor() direto.', v_bad;
  end if;
end $$;

-- ============ Wrapper concedido (só o ator da própria sessão) ============
create or replace function public.falou_pin_actor_self()
returns bigint
language plpgsql
stable
security definer
set search_path = public, auth, extensions
as $$
begin
  -- 103: policy roda como quem consulta; este wrapper é a porta
  -- concedida. Dentro do security definer, o ajudante interno
  -- revogado continua acessível só por aqui.
  return public.falou_pin_actor();
end;
$$;
revoke all on function public.falou_pin_actor_self() from public;
grant execute on function public.falou_pin_actor_self()
  to anon, authenticated;

-- ============ Policies: mesmo texto da 093, ator via wrapper ============
drop policy "room_members select 093" on public.room_members;
create policy "room_members select 093" on public.room_members
  for select using (
    uid = public.falou_pin_actor_self()
    or exists (select 1 from public.rooms r
                where r.id = room_id and r.is_public)
    or public.falou_pin_can_access_room(room_id));

drop policy "messages insert 093" on public.messages;
create policy "messages insert 093" on public.messages
  for insert with check (
    exists (select 1 from public.rooms r
             where r.id = room_id and r.is_public
               and not r.has_password)
    or (uid = public.falou_pin_actor_self()
        and public.falou_pin_can_access_room(room_id)));

-- ============ Pós-condições ============
do $$
begin
  -- Nenhuma policy chama o ajudante revogado direto.
  if exists (select 1 from pg_policies
              where schemaname = 'public'
                and (coalesce(qual, '') like '%falou_pin_actor()%'
                  or coalesce(with_check, '') like '%falou_pin_actor()%')) then
    raise exception '103 aborta: policy ainda chamando falou_pin_actor() direto.';
  end if;
  -- As 5 policies da 093 continuam de pé (nomes preservados).
  if (select count(*) from pg_policies
       where schemaname = 'public'
         and policyname in ('rooms select 093',
           'room_members select 093','messages select 093',
           'messages insert 093','messages delete old 093')) <> 5 then
    raise exception '103 aborta: conjunto de policies 093 divergente.';
  end if;
  -- Ajudante interno segue revogado; wrapper e can_* concedidos.
  if has_function_privilege('authenticated',
       'public.falou_pin_actor()', 'execute')
     or has_function_privilege('anon',
       'public.falou_pin_actor()', 'execute') then
    raise exception '103 aborta: falou_pin_actor() vazando para cliente.';
  end if;
  if not has_function_privilege('authenticated',
       'public.falou_pin_actor_self()', 'execute')
     or not has_function_privilege('anon',
       'public.falou_pin_actor_self()', 'execute')
     or not has_function_privilege('authenticated',
       'public.falou_pin_can_access_room(uuid)', 'execute') then
    raise exception '103 aborta: wrapper/can_access sem execute para policy.';
  end if;
end $$;

comment on function public.falou_pin_actor_self() is
  '103: ator da própria sessão para policy RLS (wrapper concedido; falou_pin_actor interno segue revogado).';

commit;
