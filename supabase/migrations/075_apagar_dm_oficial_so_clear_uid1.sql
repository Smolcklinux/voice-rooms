-- 075 — Apagar conversa DM não oficial; Oficial só /clear do UID 1
-- Gabriel, 2026-12-17: Mensagens tem opção de apagar conversas que
-- não são oficiais. O canal Fallou Oficial (from_uid 0) o usuário
-- NÃO apaga — só o administrador/dono com o comando /clear, e só
-- o UID 1 (UID 2-3 também não).
-- Antes: a política de delete da 062 deixava qualquer participante
-- apagar direto na tabela, inclusive mensagens do Oficial recebidas,
-- e admin_clear_official aceitava UID 1-3 (066).
-- Agora: delete direto na tabela fecha (using false); apagar DM só
-- pelas RPCs abaixo, que conferem a sessão (falou_my_uid), recusam
-- Oficial/própria conta e apagam só o par do ator. Exclusão de
-- conta continua pelas RPCs SECURITY DEFINER próprias.
-- Aplicar DEPOIS da 074. Mostrar ao Gabriel antes de aplicar.

begin;
set local check_function_bodies = off;

-- Apagar SÓ a conversa com um contato (os dois sentidos).
create or replace function public.delete_dm_conversation(p_other_uid bigint)
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  v_count integer;
begin
  if me is null then
    raise exception 'Sessão não confirmada. Nada foi apagado.'
      using errcode = '42501';
  end if;
  if p_other_uid is null or p_other_uid = 0 then
    raise exception 'O canal Fallou Oficial não pode ser apagado.'
      using errcode = '42501';
  end if;
  if p_other_uid = me then
    raise exception 'Conversa com a própria conta não pode ser apagada assim.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages
   where ((from_uid = me and to_uid = p_other_uid)
      or (from_uid = p_other_uid and to_uid = me))
     and coalesce(kind, 'dm') <> 'megaphone';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.delete_dm_conversation(bigint)
  from public, anon;
grant execute on function public.delete_dm_conversation(bigint)
  to authenticated;

-- Apagar TODAS as minhas conversas com pessoas. Oficial fica.
create or replace function public.delete_my_dm_conversations()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  me bigint := public.falou_my_uid();
  v_count integer;
begin
  if me is null then
    raise exception 'Sessão não confirmada. Nada foi apagado.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages
   where ((from_uid = me and to_uid <> 0)
      or (to_uid = me and from_uid <> 0))
     and coalesce(kind, 'dm') <> 'megaphone';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.delete_my_dm_conversations()
  from public, anon;
grant execute on function public.delete_my_dm_conversations()
  to authenticated;

-- /clear do canal oficial: SÓ UID 1 verificado.
create or replace function public.admin_clear_official()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  actor bigint := public.falou_verified_actor_uid(1);
  v_count integer;
begin
  if actor is null or actor <> 1 then
    raise exception 'Só o UID 1 pode usar o /clear no canal oficial.'
      using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official()
  to authenticated;

-- Delete direto na tabela fecha: só RPC SECURITY DEFINER apaga DM.
-- (Participante apagando direto alcançava o Oficial recebido.)
drop policy if exists "direct_messages delete" on public.direct_messages;
create policy "direct_messages delete" on public.direct_messages
  for delete
  using (false);

commit;
