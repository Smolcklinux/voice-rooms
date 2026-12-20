// 089 DM oficial — simulação Postgres/PGlite, sem dado real.
// Reproduz o estado pré-089 (políticas transitórias 029, trigger 034,
// admin_clear_official 035, helpers pós-087 com e-mail de dono de
// teste), prova a brecha, aplica a 089 e confere o fechamento.
// PGlite não é dependência do repo:
//   mkdir -p /tmp/dm089-pglite && cd /tmp/dm089-pglite
//   npm init -y && npm install @electric-sql/pglite
//   node tests/dm-oficial-089-simulacao-postgres.mjs
// Sem PGlite o script declara a ausência e sai 0 (simulação NÃO
// executada); com PGLITE_MODULE apontando o módulo, usa esse caminho.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let PGlite = null;
for (const candidate of [
  process.env.PGLITE_MODULE,
  '@electric-sql/pglite',
  '/tmp/dm089-pglite/node_modules/@electric-sql/pglite/dist/index.js',
  '/tmp/ponte087-pglite/node_modules/@electric-sql/pglite/dist/index.js',
].filter(Boolean)) {
  try {
    ({ PGlite } = await import(candidate));
    if (PGlite) break;
  } catch { /* tenta o próximo */ }
}
if (!PGlite) {
  console.log('dm-oficial-089-simulacao-postgres: PGlite indisponível, simulação NÃO executada.');
  process.exit(0);
}

const sql089 = readFileSync('supabase/migrations/089_dm_oficial_rls_minima.sql', 'utf8');
const sqlContencao = readFileSync('supabase/migrations/089_dm_oficial_rls_minima_rollback.sql', 'utf8');
const sqlFingerprint = readFileSync('supabase/migrations/089_fingerprint_producao_somente_leitura.sql', 'utf8');
assert.ok(!sql089.includes('\\') && !sqlContencao.includes('\\') && !sqlFingerprint.includes('\\'), 'SQL 089 sem backslash');

const U = {
  owner: '11111111-1111-1111-1111-111111111111',
  uid2: '22222222-2222-2222-2222-222222222222',
  uid3: '33333333-3333-3333-3333-333333333333',
  lago: '44444444-4444-4444-4444-444444444444',
  other: '55555555-5555-5555-5555-555555555555',
  attacker: '66666666-6666-6666-6666-666666666666',
  unlinked: '77777777-7777-7777-7777-777777777777',
  banned: '88888888-8888-8888-8888-888888888888',
};

function baseSql({ kind = false, extraColumn = false, extraPolicy = false } = {}) {
  return `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.auth_uid', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select jsonb_build_object('email', coalesce(current_setting('test.email', true), '')) $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated;

create table public.profiles (
  uid bigint primary key, email text, auth_id uuid,
  banned_at timestamptz, banned_until timestamptz,
  panel_revoked_at timestamptz, registration_complete boolean default true
);
create table public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  from_uid bigint not null, to_uid bigint not null,
  text text not null default '', audio_url text, audio_duration numeric,
  created_at timestamptz not null default now(), read_at timestamptz
  ${kind ? ", kind text not null default 'dm', megaphone_key text" : ''}
  ${extraColumn ? ', coluna_desconhecida text' : ''}
);
alter table public.direct_messages enable row level security;
create publication supabase_realtime;

insert into auth.users values
  ('${U.owner}', 'owner@test', now()),
  ('${U.uid2}', 'uid2@test', now()),
  ('${U.uid3}', 'uid3@test', now()),
  ('${U.lago}', 'lago@test', now()),
  ('${U.other}', 'other@test', now()),
  ('${U.attacker}', 'attacker@test', now()),
  ('${U.unlinked}', 'unlinked@test', now()),
  ('${U.banned}', 'banned@test', now());
insert into public.profiles (uid, email, auth_id) values
  (1, 'owner@test', '${U.owner}'),
  (2, 'uid2@test', '${U.uid2}'),
  (3, 'uid3@test', '${U.uid3}'),
  (100000, 'lago@test', '${U.lago}'),
  (100001, 'other@test', '${U.other}'),
  (100002, 'attacker@test', '${U.attacker}'),
  (100003, 'legado@test', null),
  (100004, 'banned@test', '${U.banned}');
update public.profiles set banned_at = now() where uid = 100004;

-- Helpers pós-087 (mesma semântica; dono de teste).
create function public.falou_confirmed_auth_email() returns text
language sql stable security definer set search_path = public, auth as $$
  select lower(btrim(u.email)) from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null
     and lower(btrim(u.email)) = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
   limit 1 $$;
create function public.falou_is_verified_owner() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(public.falou_confirmed_auth_email() = 'owner@test', false) $$;
create function public.falou_my_uid() returns bigint
language sql stable security definer set search_path = public as $$
  select uid from public.profiles
   where auth.uid() is not null and auth_id = auth.uid() limit 1 $$;
create function public.falou_uid_linked(p_uid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                  where uid = p_uid and auth_id is not null) $$;
create function public.falou_valid_uid(p_uid bigint) returns boolean
language sql immutable as $$
  select p_uid is not null and ((p_uid between 1 and 50) or p_uid >= 100000) $$;
create function public.falou_verified_actor_uid(p_max_uid bigint) returns bigint
language plpgsql stable security definer set search_path = public, auth as $$
declare v_email text := public.falou_confirmed_auth_email(); v_uid bigint;
begin
  if v_email is null or v_email = '' or auth.uid() is null
     or p_max_uid is null or p_max_uid < 1 then return null; end if;
  if v_email = 'owner@test' then return 1; end if;
  select p.uid into v_uid from public.profiles p
   where p.auth_id = auth.uid()
     and lower(btrim(coalesce(p.email, ''))) = v_email
     and p.uid between 2 and p_max_uid
     and (p.banned_at is null or (p.banned_until is not null and p.banned_until <= now()))
     and p.panel_revoked_at is null
   order by p.uid limit 1;
  return v_uid;
end $$;
revoke all on function public.falou_my_uid() from public, anon;
grant execute on function public.falou_my_uid() to authenticated;
grant execute on function public.falou_uid_linked(bigint),
  public.falou_verified_actor_uid(bigint),
  public.falou_is_verified_owner(), public.falou_valid_uid(bigint)
  to authenticated;

-- Estado pré-089: políticas 029 + trigger 034 + clear 035.
create policy "direct_messages select" on public.direct_messages for select using (
  public.falou_my_uid() in (from_uid, to_uid)
  or not (public.falou_uid_linked(from_uid) and public.falou_uid_linked(to_uid)));
create policy "direct_messages insert" on public.direct_messages for insert with check (
  from_uid = 0 or not public.falou_uid_linked(from_uid)
  or public.falou_my_uid() = from_uid);
create policy "direct_messages update" on public.direct_messages for update
  using (not public.falou_uid_linked(to_uid) or public.falou_my_uid() = to_uid)
  with check (not public.falou_uid_linked(to_uid) or public.falou_my_uid() = to_uid);
create policy "direct_messages delete" on public.direct_messages for delete using (
  public.falou_my_uid() in (from_uid, to_uid)
  or not (public.falou_uid_linked(from_uid) and public.falou_uid_linked(to_uid)));
${extraPolicy ? 'create policy "politica desconhecida" on public.direct_messages for select using (true);' : ''}
create function public.falou_protect_direct_message() returns trigger
language plpgsql as $$
begin
  if current_user in ('postgres', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.from_uid = 1 and not public.falou_is_verified_owner() then
      raise exception 'dono' using errcode = '42501';
    end if;
    if NEW.from_uid = 0 and (public.falou_my_uid() is null or public.falou_my_uid() > 3) then
      raise exception 'oficial 1-3' using errcode = '42501';
    end if;
    return NEW;
  end if;
  if TG_OP = 'UPDATE' then
    NEW.from_uid := OLD.from_uid; NEW.to_uid := OLD.to_uid; NEW.text := OLD.text;
    return NEW;
  end if;
  return OLD;
end $$;
create trigger falou_protect_direct_message
  before insert or update or delete on public.direct_messages
  for each row execute function public.falou_protect_direct_message();
create function public.admin_clear_official() returns integer
language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if public.falou_my_uid() is null or public.falou_my_uid() > 3 then
    raise exception 'clear 1-3' using errcode = '42501';
  end if;
  delete from public.direct_messages where from_uid = 0;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.admin_clear_official() from public, anon;
grant execute on function public.admin_clear_official() to authenticated;
grant select, insert, update, delete on public.direct_messages to anon, authenticated;
grant select on public.profiles to anon, authenticated;
`;
}

let checks = 0;
function ok(cond, label) { checks += 1; assert.ok(cond, label); console.log('ok -', label); }

async function as(db, who, fn) {
  const sessions = {
    anon: [null, ''],
    owner: [U.owner, 'owner@test'],
    uid2: [U.uid2, 'uid2@test'],
    uid3: [U.uid3, 'uid3@test'],
    lago: [U.lago, 'lago@test'],
    other: [U.other, 'other@test'],
    attacker: [U.attacker, 'attacker@test'],
    unlinked: [U.unlinked, 'unlinked@test'],
    banned: [U.banned, 'banned@test'],
  };
  const [uid, email] = sessions[who];
  await db.exec(`reset role; select set_config('test.auth_uid', '${uid ?? ''}', false),
                 set_config('test.email', '${email}', false);
                 set role ${who === 'anon' ? 'anon' : 'authenticated'};`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
async function q(db, sql) { const r = await db.query(sql); return r.rows; }
async function fails(db, sql, label) {
  let threw = false;
  try { await db.query(sql); } catch { threw = true; }
  ok(threw, label);
}
async function count(db, sql) { return Number((await q(db, sql))[0].n); }

// ---------- Banco principal: brecha pré-089, depois fechamento ----------
const db = new PGlite();
await db.exec(baseSql());
await db.exec(`
  insert into public.direct_messages (from_uid, to_uid, text) values
    (0, 100000, 'oficial para lago'),
    (0, 100001, 'oficial para outro'),
    (100000, 100001, 'dm comum lago-outro');
`);

await as(db, 'unlinked', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") === 2,
    'PRÉ-089 brecha: sessão sem vínculo lê toda DM oficial');
  const del = await q(db, "delete from public.direct_messages where from_uid = 0 and to_uid = 100001 returning id");
  ok(del.length === 1, 'PRÉ-089 brecha: sessão sem vínculo apaga DM oficial alheia');
});
await as(db, 'uid2', async () => {
  const ins = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'forjada uid2') returning id");
  ok(ins.length === 1, 'PRÉ-089 brecha: UID2 forja DM oficial');
  const cleared = await q(db, 'select public.admin_clear_official() as n');
  ok(Number(cleared[0].n) >= 2, 'PRÉ-089 brecha: UID2 usa /clear');
});
await db.exec(`
  insert into public.direct_messages (from_uid, to_uid, text) values
    (0, 100000, 'oficial para lago'),
    (0, 100001, 'oficial para outro');
`);

await db.exec(sql089);
ok(true, '089 aplica sobre variante conhecida (015 + 029/034/035)');
await db.exec(sqlFingerprint);
ok(true, 'fingerprint somente-leitura executa');

await as(db, 'anon', async () => {
  await fails(db, 'select * from public.direct_messages', 'anon não lê DM');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'x')", 'anon não forja oficial');
});
await as(db, 'unlinked', async () => {
  ok(await count(db, 'select count(*) n from public.direct_messages') === 0,
    'sem vínculo não lê DM nenhuma');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'x')",
    'sem vínculo não forja oficial');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100000, 100001, 'x')",
    'sem vínculo não envia como outro');
  await fails(db, 'select public.admin_clear_official()', 'sem vínculo não usa /clear');
  await fails(db, 'select public.delete_dm_conversation(100000)', 'sem vínculo não apaga conversa');
});
await as(db, 'attacker', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") === 0,
    'comum terceiro não lê oficial alheia');
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 100000 and to_uid = 100001") === 0,
    'terceiro não lê DM comum alheia');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'x')",
    'comum não forja oficial');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100000, 100001, 'x')",
    'comum não envia como outro participante');
  await fails(db, "delete from public.direct_messages where from_uid = 0",
    'delete direto fechado para comum');
  const n = await q(db, 'select public.delete_dm_conversation(100001) as n');
  ok(Number(n[0].n) === 0, 'terceiro apagar par alheio apaga 0 linhas');
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100002, 100000, 'oi lago') returning id");
  ok(sent.length === 1, 'comum vinculado envia DM própria (entrada aberta)');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100002, 100999, 'x')",
    'destino inexistente recusado');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100002, 0, 'x')",
    'DM para UID 0 recusada');
});
await as(db, 'lago', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0 and to_uid = 100000") === 1,
    'destinatário lê a própria oficial');
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0 and to_uid = 100001") === 0,
    'destinatário não lê oficial de outro');
  const upd = await q(db, "update public.direct_messages set read_at = now() where from_uid = 0 and to_uid = 100000 returning text, read_at");
  ok(upd.length === 1 && upd[0].text === 'oficial para lago' && upd[0].read_at !== null,
    'destinatário marca lida (grant só read_at)');
  await fails(db, "update public.direct_messages set text = 'adulterado' where from_uid = 0 and to_uid = 100000",
    'grant por coluna: destinatário não adultera texto');
  await fails(db, "insert into public.direct_messages (id, from_uid, to_uid, text) values (gen_random_uuid(), 100000, 100001, 'x')",
    'grant por coluna: cliente não escolhe id da DM');
  await fails(db, 'select public.delete_dm_conversation(0)', 'participante não apaga oficial pela RPC');
  await fails(db, "delete from public.direct_messages where from_uid = 0 and to_uid = 100000",
    'destinatário não apaga oficial direto');
  const n = await q(db, 'select public.delete_dm_conversation(100002) as n');
  ok(Number(n[0].n) === 1, 'participante apaga DM comum do par');
});
for (const who of ['uid2', 'uid3']) {
  await as(db, who, async () => {
    await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'x')",
      `${who} verificado não forja oficial`);
    await fails(db, 'select public.admin_clear_official()', `${who} não usa /clear`);
    const me = who === 'uid2' ? 2 : 3;
    const sent = await q(db, `insert into public.direct_messages (from_uid, to_uid, text) values (${me}, 100000, '[Super Admin] Equipe: anúncio assinado') returning from_uid`);
    ok(Number(sent[0].from_uid) === me, `${who} anuncia assinado como ele mesmo`);
  });
}

// Enxerto 1a: banido vigente lê o aviso, mas não envia.
await db.exec("insert into public.direct_messages (from_uid, to_uid, text) values (0, 100004, 'aviso oficial ao banido')");
await as(db, 'banned', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0 and to_uid = 100004") === 1,
    'banido lê o próprio aviso oficial');
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0 and to_uid <> 100004") === 0,
    'banido não lê oficial alheio (export sem vazar)');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100004, 100000, 'oi')",
    'banido vigente não envia DM');
});
await db.exec("update public.profiles set banned_until = now() - interval '1 minute' where uid = 100004");
await as(db, 'banned', async () => {
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100004, 100000, 'voltei') returning id");
  ok(sent.length === 1, 'banimento expirado volta a enviar');
});
await db.exec("update public.profiles set banned_until = null where uid = 100004");

// Enxerto 1b: anúncio/painel assinado 2/3 só verified actor;
// DM pessoal sem formato assinado continua (menos regressão).
await db.exec(`update auth.users set email_confirmed_at = null where id = '${U.uid2}'`);
await as(db, 'uid2', async () => {
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (2, 100000, '[Super Admin] Equipe: aviso')",
    'UID2 sem e-mail confirmado não anuncia/avisa assinado');
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (2, 100000, 'oi pessoal') returning id");
  ok(sent.length === 1, 'UID2 sem e-mail confirmado mantém DM pessoal');
});
await db.exec(`update auth.users set email_confirmed_at = now() where id = '${U.uid2}';
               update public.profiles set panel_revoked_at = now() where uid = 3`);
await as(db, 'uid3', async () => {
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (3, 100000, '[Super Admin] Equipe: aviso')",
    'UID3 com painel revogado não anuncia/avisa assinado');
});
await db.exec("update public.profiles set panel_revoked_at = null where uid = 3");
await as(db, 'uid2', async () => {
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (2, 100000, '[Super Admin] Equipe: aviso verificado') returning from_uid");
  ok(Number(sent[0].from_uid) === 2, 'UID2 verificado anuncia assinado como ele mesmo');
});

await as(db, 'owner', async () => {
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (0, 100002, 'broadcast oficial') returning from_uid, to_uid");
  ok(sent.length === 1 && Number(sent[0].from_uid) === 0,
    'UID1 verificado transmite oficial com RETURNING visível');
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") >= 3,
    'UID1 verificado confere oficiais enviadas');
  const cleared = await q(db, 'select public.admin_clear_official() as n');
  ok(Number(cleared[0].n) >= 3, 'UID1 usa /clear e limpa o oficial');
});
ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") === 0,
  'oficial limpo após /clear do UID1');
ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 100000 and to_uid = 100001") === 1,
  'DM comum intacta após ataques e /clear');

await db.exec(sql089);
ok(true, '089 idempotente sobre o próprio estado');

// Contenção: congela escrita, não reabre leitura nem oficial.
await db.exec("insert into public.direct_messages (from_uid, to_uid, text) values (0, 100000, 'oficial contencao')");
await db.exec(sqlContencao);
await as(db, 'lago', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") === 1,
    'contenção mantém leitura do destinatário');
  await fails(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100000, 100001, 'x')",
    'contenção congela escrita direta');
});
await as(db, 'attacker', async () => {
  ok(await count(db, "select count(*) n from public.direct_messages where from_uid = 0") === 0,
    'contenção não reabre oficial para terceiro');
});
await db.exec(sql089);
await as(db, 'lago', async () => {
  const sent = await q(db, "insert into public.direct_messages (from_uid, to_uid, text) values (100000, 100001, 'voltou') returning id");
  ok(sent.length === 1, 're-rodar 089 descongela escrita legítima');
});
await db.close();

// ---------- Variante kind/megaphone_key (065) ----------
const db2 = new PGlite();
await db2.exec(baseSql({ kind: true }));
await db2.exec(`
  insert into public.direct_messages (from_uid, to_uid, text, kind, megaphone_key)
  values (100002, 100000, 'megafone pago', 'megaphone', 'chave-1'),
         (100002, 100000, 'dm comum', 'dm', null);
`);
await db2.exec(sql089);
ok(true, '089 aplica sobre variante com kind/megaphone_key');
await as(db2, 'attacker', async () => {
  await fails(db2, "insert into public.direct_messages (from_uid, to_uid, text, kind, megaphone_key) values (100002, 100000, 'x', 'megaphone', 'forjada')",
    'insert direto não forja megafone');
  const sent = await q(db2, "insert into public.direct_messages (from_uid, to_uid, text) values (100002, 100000, 'dm ok') returning id");
  ok(sent.length === 1, 'DM comum kind dm continua');
});
await as(db2, 'lago', async () => {
  await fails(db2, "update public.direct_messages set kind = 'megaphone' where to_uid = 100000",
    'grant/congelar kind: destinatário não adultera kind');
  await fails(db2, 'select kind from public.direct_messages',
    'grant por coluna: kind fora do select do cliente');
  const n = await q(db2, 'select public.delete_dm_conversation(100002) as n');
  ok(Number(n[0].n) === 2, 'apagar conversa remove DMs comuns do par');
});
ok(await count(db2, "select count(*) n from public.direct_messages where kind = 'megaphone'") === 1,
  'megafone fora do apagar conversa');
await db2.exec(sql089);
ok(true, '089 idempotente sobre variante kind (trigger kind conhecido)');
await db2.close();

// ---------- Variante desconhecida aborta sem tocar ----------
for (const variant of [{ extraColumn: true }, { extraPolicy: true }]) {
  const db3 = new PGlite();
  await db3.exec(baseSql(variant));
  let threw = false;
  try { await db3.exec(sql089); } catch { threw = true; await db3.exec('rollback;'); }
  ok(threw, `variante desconhecida aborta: ${JSON.stringify(variant)}`);
  const policies = await q(db3, "select policyname from pg_policies where tablename = 'direct_messages' order by 1");
  ok(policies.some((p) => p.policyname === 'direct_messages select'),
    'abort mantém estado anterior (transação desfeita)');
  await db3.close();
}

console.log(`dm-oficial-089-simulacao-postgres: ok (${checks} conferências)`);
