-- Fingerprint SOMENTE LEITURA antes de aplicar a 107 (pai, Supabase).
-- Renumerada de 105 para 107 em 2026-12-26 (105=expulsar/cooldown,
-- 106=Dominó bot); consultas sem mudanca.
-- Esperado: gift_send_server(uuid,text,integer,bigint[],text) no
-- formato da 094 (total/crystals/lucky_*/duplicate, SEM event_ids —
-- se já tiver event_ids, a 107 já entrou), gifts_log com
-- id/room_id/from_uid/to_uid/gift_id/amount/created_at e SEM
-- gift_key, rooms com code/owner_uid/is_public/has_password,
-- room_members(room_id,uid), wallet_ledger com meta, helpers da 094
-- presentes e gift_event_verify AUSENTE. Qualquer divergência =
-- reconciliar, não aplicar a 107 crua. Nada aqui escreve.

select p.proname, pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       p.prosecdef as security_definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('gift_send_server','gift_event_verify',
                     'falou_my_uid','falou_wallet_uid',
                     'falou_wallet_client_key','falou_wallet_lock',
                     'falou_wallet_banned','falou_valid_uid')
 order by p.proname, args;

select table_name, column_name, data_type, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and table_name in ('gifts_log','rooms','room_members','wallet_ledger')
 order by table_name, ordinal_position;

select polname, polcmd from pg_policy
 where polrelid = 'public.gifts_log'::regclass;

select has_table_privilege('authenticated', 'public.gifts_log', 'insert')
         as authenticated_insere_gifts_log,
       has_table_privilege('anon', 'public.gifts_log', 'insert')
         as anon_insere_gifts_log;

-- Linhas recentes de presente e quantas teriam prova hoje (0 antes
-- da 107: gift_key nem existe — a consulta abaixo só roda depois).
select count(*) as gifts_log_ultimas_24h,
       count(distinct from_uid) as remetentes_24h
  from public.gifts_log
 where created_at > now() - interval '24 hours';
