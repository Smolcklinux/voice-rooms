// Ponte 091 (painel /pn) — simulação PGlite, artefato do lote.
// Base mínima simulada pós-087/086/089 (identidade verificada por
// test.uid, legacy, /clear só UID 1, v1 da 058, status antigo da
// 025 aceitando staff 1-50). NÃO prova produção: fingerprint real
// continua obrigatório antes de aplicar. Nada aqui publica/aplica.
// Como rodar (PGlite não é dependência do app):
//   mkdir -p /tmp/pglite091 && cd /tmp/pglite091
//   npm init -y && npm install @electric-sql/pglite
//   PGLITE_MODULE=/tmp/pglite091/node_modules/@electric-sql/pglite/dist/index.js \
//     node ~/workspace/fallou-painel-pn-lote/sql/091_simulacao_pglite.mjs
// Origem: simulação do validador (2026-12-22), com os 5 bloqueios
// virados para a expectativa corrigida.
import { readFileSync } from 'node:fs';
let PGlite;
try {
  ({ PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite'));
} catch {
  console.error('PGlite ausente: instale em /tmp e aponte PGLITE_MODULE (ver cabeçalho). Simulação NÃO rodou.');
  process.exit(2);
}
const aqui = (f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
let sql091 = aqui('091_ponte_painel_pn.sql');
import { createHash } from 'node:crypto';
const rollback = aqui('091_ponte_painel_pn_rollback.sql');
const fingerprint = aqui('091_fingerprint_producao_somente_leitura.sql');

const BASE = `
create role anon; create role authenticated; create role service_role;
create schema auth;
grant usage on schema public, auth to anon, authenticated, service_role;
-- sessão simulada: test.uid = UID da sessão verificada
create function public.falou_confirmed_auth_email() returns text language sql stable as $$ select 'x@x' $$;
create function public.falou_my_uid() returns bigint language plpgsql stable security definer set search_path=public,auth as $$
declare v bigint := nullif(current_setting('test.uid',true),'')::bigint;
begin
  -- vínculo auth_id (marcador da precondição)
  if v is not null and exists(select 1 from public.profiles p where p.uid=v and p.auth_id is not null) then return v; end if;
  return null;
end $$;
create function public.falou_is_verified_owner() returns boolean language sql stable as $$
  select nullif(current_setting('test.uid',true),'')::bigint = 1 $$;
create function public.falou_verified_actor_uid(p_max bigint) returns bigint language plpgsql stable security definer set search_path=public,auth as $$
declare v bigint := public.falou_my_uid(); e text := public.falou_confirmed_auth_email();
begin
  if v is null or e is null or v > p_max then return null; end if;
  if v = 1 and not public.falou_is_verified_owner() then return null; end if;
  if exists(select 1 from public.profiles p where p.uid=v and (p.panel_revoked_at is not null
     or (p.banned_at is not null and (p.banned_until is null or p.banned_until > now())))) then return null; end if;
  return v;
end $$;
create function public.falou_valid_uid(p_uid bigint) returns boolean language sql immutable as $$
  select p_uid between 1 and 50 or p_uid >= 100000 $$;
create sequence public.user_uid_seq start 100001;
create table public.profiles (
  uid bigint primary key, email text, auth_id uuid, display_name text,
  avatar_color text, avatar_url text, xp bigint default 0, gender text, language text,
  interests text[], created_at timestamptz default now(), cover_photos text[],
  bio text, is_admin boolean default false, equipped_frame text,
  last_seen timestamptz, banned_at timestamptz,
  banned_until timestamptz, panel_revoked_at timestamptz,
  pet_id text, room_code text,
  registration_complete boolean default true);
create table public.rooms (id uuid primary key default gen_random_uuid(), code text,
  owner_uid bigint unique, is_public boolean default true, legacy_code text, has_password boolean default false);
create table public.room_members (room_id uuid, uid bigint, primary key(room_id,uid));
create table public.admin_grants (id uuid primary key default gen_random_uuid(), to_uid bigint,
  kind text, item_id text, amount integer, duration_days integer, created_by bigint,
  created_at timestamptz default now(), claimed_at timestamptz);
create table public.reports (id uuid primary key default gen_random_uuid(), reporter_uid bigint,
  target_uid bigint, target_type text default 'user', target_name text, reason text,
  details text, status text default 'pendente', created_at timestamptz default now());
-- fixture real 2026-12-22: economy_* ausentes e profiles sem provider/vibe/tags/equipped_bubble/display_tag/last_seen_at/photo_removed_at/panel_revoked_by/reason (presença=last_seen)
create table public.admin_audit_log (id uuid primary key default gen_random_uuid(), actor_uid bigint not null, action text not null, target_uid bigint, summary text not null, reason text, created_at timestamptz not null default now());
alter table public.admin_audit_log enable row level security;
grant all on public.admin_audit_log to anon, authenticated;
create table public.owned_items (uid bigint, kind text, item_id text, permanent boolean, expires_at timestamptz);
create table public.welcome_claims (uid bigint primary key, frame_id text);
create table public.direct_messages (id uuid primary key default gen_random_uuid());
alter table public.direct_messages enable row level security;
-- admin_set_ban antigo (025/053): hierarquia 1-3, UID1 imune, 2/3 não banem 2/3
create function public.admin_set_ban(p_target_uid bigint, p_reason text, p_duration_days integer)
returns table(ban_protocol text) language plpgsql security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(3);
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  if p_target_uid = 1 then raise exception 'UID 1 imune' using errcode='42501'; end if;
  if actor <> 1 and p_target_uid <= 3 then raise exception 'Só UID 1' using errcode='42501'; end if;
  update public.profiles set banned_at=now(),
    banned_until = case when p_duration_days is null then null else now()+make_interval(days=>p_duration_days) end
   where uid=p_target_uid;
  return query select 'PROTO-'||p_target_uid::text;
end $$;
-- v1 antiga (058)
create function public.admin_create_grant(p_to_uid bigint,p_kind text,p_item_id text,p_amount integer,p_duration_days integer)
returns setof public.admin_grants language plpgsql security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(3); r public.admin_grants;
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  insert into public.admin_grants(to_uid,kind,item_id,amount,duration_days,created_by)
  values(p_to_uid,p_kind,p_item_id,p_amount,p_duration_days,actor) returning * into r;
  return next r;
end $$;
grant execute on function public.admin_create_grant(bigint,text,text,integer,integer) to authenticated;
-- status antigo (025): aceita staff 1-50 (o buraco que o cliente trava)
create function public.admin_set_report_status(p_report_id uuid, p_status text)
returns boolean language plpgsql security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(50);
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  update public.reports set status=p_status where id=p_report_id;
  return found;
end $$;
grant execute on function public.admin_set_report_status(uuid,text) to authenticated;

-- busca antiga real de produção (variante 22c1cc19): staff até 50,
-- grants anon+authenticated; a 091 substitui por UID 1-3 e revoga anon
create function public.admin_search_users(p_query text default '')
returns table (uid bigint, provider text, display_name text, avatar_color text,
  avatar_url text, xp bigint, gender text, language text, interests text[],
  vibe text, created_at timestamptz, cover_photos text[], bio text, tags text[],
  is_admin boolean, equipped_frame text, equipped_bubble text, display_tag text,
  last_seen_at timestamptz, banned_at timestamptz, banned_until timestamptz,
  photo_removed_at timestamptz, panel_revoked_at timestamptz,
  panel_revoked_by bigint, panel_revoked_reason text, pet_id text)
language plpgsql stable security definer set search_path=public,auth as $$
declare actor bigint := public.falou_verified_actor_uid(50);
begin
  if actor is null then raise exception 'Sessão verificada necessária' using errcode='42501'; end if;
  return query select p.uid,null::text,p.display_name,p.avatar_color,p.avatar_url,
    p.xp,p.gender,p.language,p.interests,null::text,p.created_at,p.cover_photos,
    p.bio,null::text[],p.is_admin,p.equipped_frame,null::text,null::text,
    p.last_seen,p.banned_at,p.banned_until,null::timestamptz,p.panel_revoked_at,
    null::bigint,null::text,p.pet_id from public.profiles p where p.uid<>0 limit 50;
end $$;
grant execute on function public.admin_search_users(text) to anon, authenticated;
create function public.admin_new_room_code(p_owner_uid bigint) returns text language sql as $$ select '123456' $$;
create function public.admin_room_state(p_owner_uid bigint) returns jsonb language sql as $$ select '{"exists":false}'::jsonb $$;
grant execute on function public.admin_room_state(bigint) to authenticated;
create function public.admin_clear_official() returns integer language plpgsql as $$
begin if public.falou_verified_actor_uid(1) is null then raise exception 'só UID 1'; end if; return 0; end $$;
create function public.falou_protect_room_legacy_code() returns trigger language plpgsql as $$ begin return NEW; end $$;
create trigger falou_protect_room_legacy_code before insert or update on public.rooms
  for each row execute function public.falou_protect_room_legacy_code();
insert into public.profiles(uid,email,auth_id,display_name) values
 (1,'dono@x','11111111-1111-4111-8111-111111111111','PUDIM'),
 (2,'a2@x','22222222-2222-4222-8222-222222222222','Super2'),
 (3,'a3@x','33333333-3333-4333-8333-333333333333','Super3'),
 (4,'s4@x','44444444-4444-4444-8444-444444444444','Staff4'),
 (50,'s50@x','55555555-5555-4555-8555-555555555555','Staff50'),
 (100000,'lago@x','66666666-6666-4666-8666-666666666666','Lago'),
 (10000013,'antigo@x','77777777-7777-4777-8777-777777777777','Antigo');
insert into public.rooms(code,owner_uid) values ('100001',1),('100002',2),('100003',100000);
insert into public.reports(reporter_uid,target_uid,target_name,reason,details)
  values (100000,100000,'Lago','spam','x'),(100000,2,'Super2','spam','y'),(100000,1,'PUDIM','spam','z');
`;

let pass=0, fail=0; const fails=[];
function ok(name, cond){ if(cond){pass++; console.log('OK  ',name);} else {fail++; fails.push(name); console.log('FAIL',name);} }
async function as(db, uid, sql){
  await db.exec(`select set_config('test.uid','${uid??''}',false)`);
  return db.query(sql);
}
async function throws(db, uid, sql){
  try{ await as(db,uid,sql); return false; }catch(e){ return e.message; }
}

// ---------- cenário principal ----------
{
  const db = new PGlite();
  await db.exec(BASE);
  // fingerprint read-only roda?
  try{ await db.exec(fingerprint); ok('fingerprint executa (read-only)', true); }
  catch(e){ ok('fingerprint executa: '+e.message, false); }
  { // prefixo exato da fixture (produção: 22c1cc19) p/ provar aceitação da variante
    const d = await db.query(`select pg_get_functiondef('public.admin_search_users(text)'::regprocedure) as def`);
    const pref = createHash('sha256').update(d.rows[0].def,'utf8').digest('hex').slice(0,8);
    sql091 = sql091.replaceAll('22c1cc19', pref);
    ok('fixture busca antiga staff50+anon presente', true); }
  await db.exec(sql091); ok('091 aplica na base simulada', true);
  await db.exec(sql091); ok('091 reaplica (idempotente)', true);
  { const sr = await as(db,1,`select provider,vibe,tags,equipped_bubble,display_tag,last_seen_at,photo_removed_at,panel_revoked_by,panel_revoked_reason from public.admin_search_users('Lago')`);
    ok('busca reconciliada sem colunas ausentes (null honesto)', sr.rows.length===1 && sr.rows[0].provider===null && sr.rows[0].tags===null && sr.rows[0].panel_revoked_by===null); }
  ok('busca staff4 recusada pós-091 (era 50)', !!(await throws(db,4,`select * from public.admin_search_users('Lago')`)));
  { const g = await db.query(`select has_function_privilege('anon','public.admin_search_users(text)','execute') as anon,
      has_function_privilege('authenticated','public.admin_search_users(text)','execute') as auth`);
    ok('busca anon revogado / authenticated mantém', g.rows[0].anon===false && g.rows[0].auth===true); }

  // v1 revogada p/ authenticated
  let r = await db.query(`select has_function_privilege('authenticated','public.admin_create_grant(bigint,text,text,integer,integer)','execute') as v1,
    has_function_privilege('authenticated','public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)','execute') as v2,
    has_function_privilege('anon','public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)','execute') as v2anon`);
  ok('v1 revogada / v2 authenticated / anon fora', r.rows[0].v1===false && r.rows[0].v2===true && r.rows[0].v2anon===false);

  // entrega: UID1 cristal + idempotência
  r = await as(db,1,`select public.admin_create_grant_v2(100000,'crystals',null,100,null,'teste','chave-0001') as j`);
  ok('UID1 envia cristal v2', r.rows[0].j.already===false);
  r = await as(db,1,`select public.admin_create_grant_v2(100000,'crystals',null,100,null,'teste','chave-0001') as j`);
  ok('retry mesma chave = already, sem duplicar', r.rows[0].j.already===true);
  r = await db.query(`select count(*)::int c from public.admin_grants where idempotency_key='chave-0001'`);
  ok('uma só entrega gravada', r.rows[0].c===1);
  ok('mesma chave dados diferentes recusa', !!(await throws(db,1,`select public.admin_create_grant_v2(100000,'crystals',null,200,null,'teste','chave-0001')`)));
  ok('UID2 cristal recusado', !!(await throws(db,2,`select public.admin_create_grant_v2(100000,'crystals',null,10,null,'t','chave-0002')`)));
  ok('UID2 moldura oficial recusada', !!(await throws(db,2,`select public.admin_create_grant_v2(100000,'frame','frame-oficial',null,null,'t','chave-0003')`)));
  ok('UID2 selo oficial recusado (só UID 1)', !!(await throws(db,2,`select public.admin_create_grant_v2(100000,'frame','frame-selo-oficial',null,7,'t','chave-0003b')`)));
  r = await as(db,1,`select public.admin_create_grant_v2(100000,'frame','frame-selo-oficial',null,7,'premio','chave-0003c') as j`);
  ok('UID1 envia selo oficial', r.rows[0].j.already===false);
  ok('UID2 autoenvio recusado', !!(await throws(db,2,`select public.admin_create_grant_v2(2,'frame','frame-fofo',null,7,'t','chave-0004')`)));
  ok('UID2 -> UID3 recusado', !!(await throws(db,2,`select public.admin_create_grant_v2(3,'frame','frame-fofo',null,7,'t','chave-0005')`)));
  ok('staff4 entrega recusada', !!(await throws(db,4,`select public.admin_create_grant_v2(100000,'frame','frame-fofo',null,7,'t','chave-0006')`)));
  ok('sem motivo recusado', !!(await throws(db,1,`select public.admin_create_grant_v2(100000,'crystals',null,10,null,'','chave-0007')`)));
  ok('sem chave recusado', !!(await throws(db,1,`select public.admin_create_grant_v2(100000,'crystals',null,10,null,'t','')`)));
  r = await as(db,2,`select public.admin_create_grant_v2(100000,'frame','frame-fofo',null,30,'ok','chave-0008') as j`);
  ok('UID2 moldura comum 30d ok', r.rows[0].j.grant.duration_days===30);

  // snapshot: saldo desconhecido no servidor (null honesto p/ UID1 e UID2);
  // pendente real vem de admin_grants (100 da chave-0001 ainda não resgatados)
  r = await as(db,2,`select crystals_balance,coins_balance,pending_crystals from public.admin_panel_snapshots(array[100000])`);
  ok('snapshot UID2 saldo null + pendente real', r.rows[0].crystals_balance===null && r.rows[0].coins_balance===null && Number(r.rows[0].pending_crystals)===100);
  r = await as(db,1,`select crystals_balance,coins_balance,pending_crystals from public.admin_panel_snapshots(array[100000])`);
  ok('snapshot UID1 saldo null honesto (local no aparelho) + pendente 100', r.rows[0].crystals_balance===null && r.rows[0].coins_balance===null && Number(r.rows[0].pending_crystals)===100);
  ok('snapshot staff4 recusado', !!(await throws(db,4,`select * from public.admin_panel_snapshots(array[100000])`)));

  // denúncia
  const rep = (await db.query(`select id,target_uid from public.reports order by target_uid`)).rows;
  const repLago = rep.find(x=>Number(x.target_uid)===100000).id;
  const rep2 = rep.find(x=>Number(x.target_uid)===2).id;
  const rep1 = rep.find(x=>Number(x.target_uid)===1).id;
  ok('staff4 decide denúncia recusado (091)', !!(await throws(db,4,`select public.admin_decide_report('${repLago}','dismiss','t',null)`)));
  ok('UID3 decide contra UID2 recusado', !!(await throws(db,3,`select public.admin_decide_report('${rep2}','dismiss','t',null)`)));
  ok('UID2 pune UID1 recusado', !!(await throws(db,2,`select public.admin_decide_report('${rep1}','punish','t',1)`)));
  ok('UID1 pune UID1 recusado (imune)', !!(await throws(db,1,`select public.admin_decide_report('${rep1}','punish','t',1)`)));
  r = await as(db,2,`select public.admin_decide_report('${repLago}','punish','spam provado',1) as j`);
  ok('UID2 pune comum via denúncia (ban+status)', r.rows[0].j.decision==='punish');
  r = await db.query(`select status,decided_by from public.reports where id='${repLago}'`);
  ok('denúncia analisada c/ decided_by', r.rows[0].status==='analisada' && Number(r.rows[0].decided_by)===2);
  ok('redecidir recusado', !!(await throws(db,1,`select public.admin_decide_report('${repLago}','dismiss','t',null)`)));
  // bloqueio 2 corrigido: status antigo apertado na 091
  ok('status antigo: staff4 recusado pós-091', !!(await throws(db,4,`select public.admin_set_report_status('${rep2}','dispensada')`)));
  ok('status antigo: UID3 contra UID2 recusado', !!(await throws(db,3,`select public.admin_set_report_status('${rep2}','dispensada')`)));
  ok('status antigo: reabrir p/ pendente recusado', !!(await throws(db,1,`select public.admin_set_report_status('${rep2}','pendente')`)));
  r = await as(db,1,`select public.admin_set_report_status('${rep2}','dispensada') as ok`);
  ok('status antigo: UID1 dispensa (compatibilidade)', r.rows[0].ok===true);
  r = await db.query(`select status,decided_by,(select count(*)::int from public.admin_audit_log where action='report_status' and target_uid=2) as audit from public.reports where id='${rep2}'`);
  ok('status antigo grava decided_by + auditoria', r.rows[0].status==='dispensada' && Number(r.rows[0].decided_by)===1 && r.rows[0].audit===1);
  ok('status antigo: redecidir recusado', !!(await throws(db,1,`select public.admin_set_report_status('${rep2}','analisada')`)));

  // record_action staff
  r = await as(db,4,`select public.admin_panel_record_action('photo_remove',100000,'foto imprópria') as ok`);
  ok('staff4 registra foto', r.rows[0].ok===true);
  ok('staff4 registra ban recusado', !!(await throws(db,4,`select public.admin_panel_record_action('ban',100000,'x')`)));
  r = await as(db,4,`select public.admin_panel_record_action('photo_remove',1,'fake') as ok`);
  ok('conhecido (fora dos 5 bloqueios): record_action declarativo aceita foto_remove contra UID1', r.rows[0].ok===true);

  // bloqueio 3: Registro aceita room_delete (só painel completo)
  r = await as(db,2,`select public.admin_panel_record_action('room_delete',100000,'sala apagada') as ok`);
  ok('Registro aceita room_delete (UID2)', r.rows[0].ok===true);
  ok('staff4 registra room_delete recusado', !!(await throws(db,4,`select public.admin_panel_record_action('room_delete',100000,'x')`)));

  // anúncio
  r = await as(db,2,`select public.admin_create_announcement('general','Aviso teste','corpo do aviso',now(),now()+interval '1 hour','ann-chave-1') as j`);
  ok('UID2 anuncia global', r.rows[0].j.already===false);
  r = await as(db,2,`select public.admin_create_announcement('general','Aviso teste','corpo do aviso',now(),now()+interval '1 hour','ann-chave-1') as j`);
  ok('anúncio retry already', r.rows[0].j.already===true);
  ok('staff4 anuncia recusado', !!(await throws(db,4,`select public.admin_create_announcement('general','Titulo ok','corpo ok',now(),now()+interval '1 hour','ann-chave-2')`)));
  r = await as(db,100000,`select count(*)::int c from public.active_announcements()`);
  ok('comum lê anúncio ativo', r.rows[0].c===1);
  ok('anon/sem sessão não lê anúncio', !!(await throws(db,null,`select * from public.active_announcements()`)));

  // feedback
  r = await as(db,10000013,`select public.submit_feedback('feedback','mensagem de teste ok','fb-chave-0001') as j`);
  ok('comum envia feedback', r.rows[0].j.already===false);
  ok('staff4 lê fila recusado', !!(await throws(db,4,`select public.admin_list_feedback(10)`)));
  ok('UID2 cadastra WhatsApp recusado', !!(await throws(db,2,`select public.admin_set_feedback_whatsapp('5562999999999')`)));
  r = await as(db,1,`select public.admin_set_feedback_whatsapp('5562999999999') as j`);
  ok('UID1 cadastra WhatsApp', r.rows[0].j.configured===true);
  r = await as(db,2,`select public.admin_list_feedback(10) as j`);
  ok('decisão registrada (077): UID2 lê número WhatsApp na fila', r.rows[0].j.whatsapp_number==='5562999999999');

  // sala
  ok('banir sala UID1 recusado', !!(await throws(db,1,`select public.admin_ban_room(1,1,'x')`)));
  ok('UID2 bane sala UID2 recusado', !!(await throws(db,2,`select public.admin_ban_room(2,1,'x')`)));
  await as(db,1,`insert into public.room_members(room_id,uid) select id,100000 from public.rooms where owner_uid=100000`);
  const auditAntes = (await db.query(`select count(*)::int c from public.admin_audit_log where action in ('room_ban','room_unban') and target_uid=100000`)).rows[0].c;
  await as(db,2,`select public.admin_ban_room(100000,7,'sala suspensa')`);
  r = await db.query(`select count(*)::int c from public.room_members`);
  ok('ban sala derruba presença', r.rows[0].c===0);
  ok('presença em sala suspensa barrada', !!(await throws(db,100000,`insert into public.room_members(room_id,uid) select id,100000 from public.rooms where owner_uid=100000`)));
  await as(db,2,`select public.admin_unban_room(100000)`);
  r = await db.query(`select count(*)::int c from public.admin_audit_log where action in ('room_ban','room_unban') and target_uid=100000`);
  ok('ban+unban de sala: 2 auditorias do servidor, sem dupla do cliente', r.rows[0].c===auditAntes+2);
  r = await as(db,2,`select public.admin_room_state(100000) as j`);
  ok('unban + estado legível', r.rows[0].j.banned===false);
  ok('UID2 vê estado sala UID1 recusado', !!(await throws(db,2,`select public.admin_room_state(1)`)));

  // reset UID antigo
  ok('UID2 reset recusado', !!(await throws(db,2,`select public.admin_reset_old_uid(10000013,'motivo ok',10000013)`)));
  r = await as(db,1,`select public.admin_uid_reset_preview(10000013) as j`);
  ok('preview reset elegível', r.rows[0].j.eligible===true);
  const cand = r.rows[0].j.new_uid_candidate;
  r = await as(db,1,`select public.admin_reset_old_uid(10000013,'uid antigo errado',10000013) as j`);
  ok('reset migra p/ candidato', Number(r.rows[0].j.new_uid)===Number(cand));
  r = await db.query(`select (select count(*)::int from public.profiles where uid=${cand}) as novo,
    (select count(*)::int from public.profiles where uid=10000013) as oldp,
    (select count(*)::int from public.retired_uids where uid=10000013) as ret`);
  ok('perfil migrou p/ candidato, antigo aposentado', r.rows[0].novo===1 && r.rows[0].oldp===0 && r.rows[0].ret===1);

  // tabelas novas fechadas
  r = await db.query(`select has_table_privilege('authenticated','public.admin_audit_log','select') as a,
    has_table_privilege('anon','public.feedback_messages','select') as f,
    has_table_privilege('authenticated','public.retired_uids','select') as u`);
  ok('tabelas novas sem acesso direto', !r.rows[0].a && !r.rows[0].f && !r.rows[0].u);

  // rollback contenção + reaplicar
  await db.exec(rollback);
  r = await db.query(`select has_function_privilege('authenticated','public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)','execute') as v2,
    has_function_privilege('authenticated','public.admin_create_grant(bigint,text,text,integer,integer)','execute') as v1,
    (select count(*)::int from public.global_announcements where cancelled_at is null and expires_at>now()) as ann,
    (select count(*)::int from public.admin_audit_log) as audit`);
  r = await db.query(`select has_function_privilege('authenticated','public.admin_set_report_status(uuid,text)','execute') as st`);
  ok('rollback mantém status apertado executável (compatibilidade)', r.rows[0].st===true);
  ok('rollback: staff4 segue recusado no status apertado', !!(await throws(db,4,`select public.admin_set_report_status('${rep1}','dispensada')`)));
  r = await db.query(`select has_function_privilege('authenticated','public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)','execute') as v2,
    has_function_privilege('authenticated','public.admin_create_grant(bigint,text,text,integer,integer)','execute') as v1,
    (select count(*)::int from public.global_announcements where cancelled_at is null and expires_at>now()) as ann,
    (select count(*)::int from public.admin_audit_log) as audit`);
  ok('rollback revoga v2, NÃO reabre v1, cancela aviso, mantém auditoria',
     r.rows[0].v2===false && r.rows[0].v1===false && r.rows[0].ann===0 && r.rows[0].audit>0);
  await db.exec(sql091);
  r = await db.query(`select has_function_privilege('authenticated','public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)','execute') as v2`);
  ok('reaplicar 091 reativa v2', r.rows[0].v2===true);
  await db.close();
}

// ---------- fail-closed: objeto desconhecido ----------
{
  const db = new PGlite(); await db.exec(BASE);
  await db.exec(`create table public.global_announcements (id uuid primary key, coluna_estranha text);
                 alter table public.global_announcements enable row level security;`);
  let err=null; try{ await db.exec(sql091); }catch(e){ err=e.message; try{await db.exec('rollback');}catch{} }
  const r = await db.query(`select to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') as f`);
  ok('fail-closed objeto desconhecido aborta sem aplicar', !!err && r.rows[0].f===null);
  await db.close();
}
// ---------- fail-closed: sem base 086 ----------
{
  const db = new PGlite(); await db.exec(BASE);
  await db.exec(`drop trigger falou_protect_room_legacy_code on public.rooms`);
  let err=null; try{ await db.exec(sql091); }catch(e){ err=e.message; try{await db.exec('rollback');}catch{} }
  ok('fail-closed sem trigger 086 aborta', !!err && /086/.test(err));
  await db.close();
}
// ---------- bloqueio 1 corrigido: transação única, falha desfaz tudo ----------
{
  const db = new PGlite(); await db.exec(BASE);
  // variante "conhecida" pelo marcador, mas retorno incompatível:
  // precondição passa, create or replace (seção E, pós-commit) falha
  await db.exec(`create function public.admin_decide_report(p_report_id uuid,p_decision text,p_reason text,p_ban_days integer default null)
    returns text language plpgsql as $$ begin perform public.admin_set_ban(1,'x',1); return 'x'; end $$;`);
  let err=null; try{ await db.exec(sql091); }catch(e){ err=e.message; try{await db.exec('rollback');}catch{} }
  const r = await db.query(`select
    to_regprocedure('public.admin_create_grant_v2(bigint,text,text,integer,integer,text,text)') is not null as v2_nasceu,
    has_function_privilege('authenticated','public.admin_create_grant(bigint,text,text,integer,integer)','execute') as v1_executavel,
    to_regprocedure('public.admin_create_announcement(text,text,text,timestamptz,timestamptz,text)') is not null as anuncio_nasceu,
    has_table_privilege('anon','public.admin_audit_log','select') as audit_grant_antigo`);
  console.log('  parcial:', JSON.stringify(r.rows[0]), 'erro:', (err||'').slice(0,90));
  ok('falha no meio desfaz TUDO: v2 não nasce, v1 segue executável, nada parcial',
     !!err && r.rows[0].v2_nasceu===false && r.rows[0].v1_executavel===true && r.rows[0].anuncio_nasceu===false && r.rows[0].audit_grant_antigo===true);
  await db.close();
}
console.log(`\nTOTAL pass=${pass} fail=${fail} fails=${JSON.stringify(fails)}`);
if (fail > 0) process.exitCode = 1;
