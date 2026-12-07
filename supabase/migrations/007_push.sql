-- Migração 007 — Item 10: notificações push (inscrições Web Push).
-- Rodar no SQL Editor do Supabase (o app funciona sem ela em modo local;
-- sem a tabela, as inscrições ficam só neste aparelho e ninguém recebe push).

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  uid numeric not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  -- Tipos que o usuário deixou ligados (ausente = ligado).
  types jsonb not null default
    '{"follow": true, "gift": true, "invite": true, "message": true}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (uid, endpoint)
);

alter table public.push_subscriptions enable row level security;

-- MVP: mesmas políticas abertas do resto do app (endurecer antes de
-- abrir para usuários reais).
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'push_subscriptions'
      and policyname = 'push_subscriptions public all'
  ) then
    create policy "push_subscriptions public all"
      on public.push_subscriptions for all
      using (true) with check (true);
  end if;
end $$;

-- Preferências de notificação espelhadas no perfil (chave mestra + tipos).
alter table public.profiles
  add column if not exists notif_prefs jsonb;

comment on table public.push_subscriptions is
  'Inscrições Web Push por usuário (item 10). A função /api/push lê daqui via cliente do remetente; a chave privada VAPID nunca vai para o banco.';
comment on column public.profiles.notif_prefs is
  'Preferências de notificações push do usuário: {"enabled": bool, "follow": bool, "gift": bool, "invite": bool, "message": bool} (item 10).';
