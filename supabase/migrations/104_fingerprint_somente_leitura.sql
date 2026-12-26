-- Fingerprint SOMENTE LEITURA antes de aplicar a 104 (pai, Supabase).
-- Esperado: save_push_subscription 5 params (bigint,text,text,text,jsonb),
-- falou_my_uid/falou_is_complete existem, push_subscriptions com
-- uid/endpoint/p256dh/auth/types/updated_at, unique (uid,endpoint),
-- 0 inscrições unifiedpush fora de fcm.googleapis.com.
-- Qualquer divergência = reconciliar, não aplicar a 104 crua.

select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('save_push_subscription','falou_my_uid','falou_is_complete')
 order by p.proname, args;

select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public' and table_name = 'push_subscriptions'
 order by ordinal_position;

select conname, pg_get_constraintdef(oid) as def
  from pg_constraint
 where conrelid = 'public.push_subscriptions'::regclass;

select count(*) as total,
       count(*) filter (where types ->> 'channel' = 'unifiedpush') as unifiedpush,
       count(*) filter (where types ->> 'channel' = 'unifiedpush'
                          and endpoint !~ '^https://fcm\.googleapis\.com/') as unifiedpush_fora_fcm
  from public.push_subscriptions;
