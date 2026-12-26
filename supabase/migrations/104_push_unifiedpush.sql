-- 104 — Push híbrido: canal UnifiedPush (PRONTA, NÃO APLICADA).
-- Renumerada: 097=loja, 100=cadastro/genero, 101=salas oficiais, 102=funcoes mortas, 103=cadeira/PIN (colisao com 100 resolvida em 2026-12-24). Aplicar só pelo pai,
-- com fingerprint fresco de save_push_subscription/falou_my_uid/
-- falou_is_complete + backup cifrado fora do repo com restauração
-- testada + cliente web-final portado na mesma sessão.
--
-- Endurecimento fiscal (lote 1): distribuidor é o FCM embutido do
-- APK 0.1.4, então endpoint unifiedpush aceito é SÓ
-- fcm.googleapis.com — igual ao web. Distribuidor externo
-- (ntfy/Sunup) fica fora até desenho anti-SSRF próprio (DNS
-- rebinding não se resolve com regex de host). Cliente que tentar
-- outro host recebe recusa honesta e cai para Web Push/pendente.
-- Defesa em profundidade obrigatória no cliente portado:
-- isDeliverablePushEndpoint (pushBridge.ts) também só fcm no lote 1.
--
-- 1. push_subscriptions.channel ('web' | 'unifiedpush') + backfill
--    do marcador types.channel já gravado pelo cliente tolerante.
-- 2. save_push_subscription ganha p_channel (default 'web'), mesma
--    allowlist de hosts nos dois canais, permissões da 062.
-- 3. Endpoint é do APARELHO, não da conta (fiscal 2026-12-24):
--    ao salvar, apaga linhas do mesmo endpoint de OUTROS UIDs —
--    trocar de conta no mesmo aparelho não deixa push da conta
--    antiga chegando para a nova. Vale nos dois canais.

begin;

alter table public.push_subscriptions
  add column if not exists channel text not null default 'web';

update public.push_subscriptions
   set channel = 'unifiedpush'
 where types ->> 'channel' = 'unifiedpush'
   and channel <> 'unifiedpush';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'push_subscriptions_channel_check'
       and conrelid = 'public.push_subscriptions'::regclass
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_channel_check
      check (channel in ('web', 'unifiedpush'));
  end if;
end $$;

-- Troca de assinatura: remove a de 5 parâmetros e cria a de 6 com
-- default, para chamadas antigas (5 nomeados) continuarem valendo
-- sem ambiguidade de overload no PostgREST.
drop function if exists public.save_push_subscription(
  bigint, text, text, text, jsonb);

create or replace function public.save_push_subscription(
  p_uid bigint,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_types jsonb,
  p_channel text default 'web'
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_channel text := coalesce(nullif(p_channel, ''), 'web');
begin
  if public.falou_my_uid() is null
     or public.falou_my_uid() <> p_uid
     or not public.falou_is_complete(p_uid) then
    raise exception 'Sessão verificada necessária para este usuário.'
      using errcode = '42501';
  end if;
  if v_channel not in ('web', 'unifiedpush') then
    raise exception 'Canal de push desconhecido.' using errcode = '42501';
  end if;
  if p_endpoint is null or length(p_endpoint) > 1000 then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  -- Lote 1: mesma allowlist nos dois canais (FCM embutido).
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/' then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  if v_channel = 'unifiedpush'
     and p_endpoint !~ '^https://fcm\.googleapis\.com/' then
    raise exception 'Endpoint de push desconhecido.' using errcode = '42501';
  end if;
  if coalesce(length(p_p256dh), 0) not between 10 and 200
     or coalesce(length(p_auth), 0) not between 5 and 100 then
    raise exception 'Chaves de push inválidas.' using errcode = '42501';
  end if;
  -- Mesmo endpoint sob outro UID = conta anterior neste aparelho:
  -- apaga antes de salvar (privacidade entre contas, fiscal item 1).
  delete from public.push_subscriptions
   where endpoint = p_endpoint
     and uid <> p_uid;
  insert into public.push_subscriptions
    (uid, endpoint, p256dh, auth, types, channel)
  values (
    p_uid, p_endpoint, p_p256dh, p_auth,
    coalesce(p_types, '{"follow":true,"gift":true,"invite":true,"message":true}'::jsonb),
    v_channel
  )
  on conflict (uid, endpoint) do update
    set p256dh = excluded.p256dh,
        auth = excluded.auth,
        types = excluded.types,
        channel = excluded.channel,
        updated_at = now();
  return true;
end;
$$;

revoke all on function public.save_push_subscription(
  bigint, text, text, text, jsonb, text) from public, anon;
grant execute on function public.save_push_subscription(
  bigint, text, text, text, jsonb, text) to authenticated;

commit;
