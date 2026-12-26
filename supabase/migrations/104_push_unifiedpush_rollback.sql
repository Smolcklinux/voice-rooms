-- Rollback da 104 (só se a 104 for aplicada).
-- Volta save_push_subscription à assinatura da 062 e remove a
-- coluna channel. Inscrições unifiedpush param de SALVAR pelo
-- canal novo; atenção: linhas já gravadas com
-- types.channel='unifiedpush' continuam entregáveis pela API
-- (ela lê types.channel) enquanto o endpoint for FCM — para
-- parar de vez, apagar essas linhas à mão. Os registros em si
-- não são apagados por este rollback. A regra "endpoint é do
-- aparelho" (apagar mesmo endpoint de outros UIDs ao salvar)
-- FICA no rollback: é privacidade, não depende do canal.

begin;

drop function if exists public.save_push_subscription(
  bigint, text, text, text, jsonb, text);

create or replace function public.save_push_subscription(
  p_uid bigint,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_types jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if public.falou_my_uid() is null
     or public.falou_my_uid() <> p_uid
     or not public.falou_is_complete(p_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  if p_endpoint is null or length(p_endpoint) > 1000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  if coalesce(length(p_p256dh), 0) not between 10 and 200
     or coalesce(length(p_auth), 0) not between 5 and 100 then
    raise exception 'Chaves de push inválidas.' using errcode = '42501';
  end if;
  delete from public.push_subscriptions
   where endpoint = p_endpoint
     and uid <> p_uid;
  insert into public.push_subscriptions (uid, endpoint, p256dh, auth, types)
  values (
    p_uid, p_endpoint, p_p256dh, p_auth,
    coalesce(p_types, '{"follow":true,"gift":true,"invite":true,"message":true}'::jsonb)
  )
  on conflict (uid, endpoint) do update
    set p256dh = excluded.p256dh,
        auth = excluded.auth,
        types = excluded.types,
        updated_at = now();
  return true;
end;
$$;

revoke all on function public.save_push_subscription(
  bigint, text, text, text, jsonb) from public, anon;
grant execute on function public.save_push_subscription(
  bigint, text, text, text, jsonb) to authenticated;

alter table public.push_subscriptions
  drop constraint if exists push_subscriptions_channel_check;
alter table public.push_subscriptions
  drop column if exists channel;

commit;
