// Simulação local da ponte 098 em Postgres real (PGlite/WASM).
// Uso: PGLITE_PATH=/caminho/node_modules/@electric-sql/pglite \
//   node tests/exclusao-conta-b-simulacao.mjs
// Sem PGLITE_PATH, tenta importar '@electric-sql/pglite' normal.
// NÃO toca produção: banco em memória, dados inventados.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const mod = process.env.PGLITE_PATH
  ? await import(pathToFileURL(`${process.env.PGLITE_PATH}/dist/index.js`).href)
  : await import('@electric-sql/pglite');
const db = new mod.PGlite();

// Stubs do Supabase Auth + papéis.
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.auth_uid', true), '')::uuid $$;
  create or replace function public.falou_confirmed_auth_email()
    returns text language sql stable as
    $$ select nullif(current_setting('test.email', true), '') $$;
`);

// Schema parecido com produção (core + tabelas novas; algumas da
// cadeia 061–079 presentes, outras ausentes de propósito).
await db.exec(`
  create table public.profiles (
    uid bigint primary key, auth_id uuid, email text, display_name text,
    avatar_url text, cover_photos text[] default '{}',
    coins int default 0, banned_by bigint,
    photo_removed_avatar_url text, photo_removed_cover_photos text[] default '{}');
  create table public.rooms (id uuid primary key default gen_random_uuid(),
    owner_uid bigint unique, cover_url text);
  create table public.room_members (room_id uuid references public.rooms(id) on delete cascade,
    uid bigint, primary key (room_id, uid));
  create table public.messages (id bigint generated always as identity primary key,
    uid bigint, audio_url text, body text);
  create table public.direct_messages (id bigint generated always as identity primary key,
    from_uid bigint, to_uid bigint, audio_url text, body text);
  create table public.moments_posts (id uuid primary key default gen_random_uuid(),
    uid bigint, image_url text, body text);
  create table public.moment_likes (post_id uuid references public.moments_posts(id) on delete cascade,
    uid bigint, primary key (post_id, uid));
  create table public.moment_reactions (post_id uuid references public.moments_posts(id) on delete cascade,
    uid bigint, reaction text, primary key (post_id, uid));
  create table public.follows (follower_uid bigint, following_uid bigint);
  create table public.blocked_users (blocker_uid bigint, blocked_uid bigint);
  create table public.reports (id bigint generated always as identity primary key,
    reporter_uid bigint, target_uid bigint, target_name text, reason text, details text);
  create table public.gifts_log (id bigint generated always as identity primary key,
    from_uid bigint, to_uid bigint, price int);
  create table public.wallet_ledger (id uuid primary key default gen_random_uuid(),
    idempotency_key text unique, uid bigint, currency text, delta bigint, ref text);
  create table public.wallets (uid bigint primary key, crystals bigint);
  create table public.invite_codes (uid bigint primary key, code text);
  create table public.invites (inviter_uid bigint, invitee_uid bigint unique, code text);
  create table public.invite_chests (uid bigint, chest int);
  create table public.push_subscriptions (uid bigint, endpoint text);
  create table public.accessories_owned (uid bigint, item_id text);
  create table public.owned_items (uid bigint, kind text, item_id text);
  create table public.daily_tasks (uid bigint, day date);
  create table public.user_remarks (owner_uid bigint, target_uid bigint, remark text);
  create table public.profile_visits (visitor_uid bigint, visited_uid bigint);
  create table public.feedback_messages (author_uid bigint, body text, handled_by bigint);
  create table public.upload_signatures (uid bigint, public_id text unique, format text);
  create table public.admin_audit_log (actor_uid bigint, action text, target_uid bigint,
    summary text, reason text);
  create table public.welcome_claims (uid bigint primary key);
  create table public.checkin_state (uid bigint primary key);
  create table public.xp_events (uid bigint references public.profiles(uid), day date, source text);
  create table public.room_blacklist (room_id uuid, uid bigint, banned_by bigint);
  create table public.family_members (family_id bigint, uid bigint, role text);
  create table public.delete_my_account_dummy (x int);
  create table public.uid_promotions (old_uid bigint, new_uid bigint,
    promoted_by bigint, promoted_email text);
  create or replace function public.delete_my_account(p_uid bigint)
    returns boolean language sql as $$ select true $$;
  grant execute on function public.delete_my_account(bigint) to authenticated;
`);

const A = 100000; // quem se exclui
const B = 100001; // outra pessoa (intacta)
await db.exec(`
  insert into public.profiles values
    (1, null, 'dono@exemplo.com', 'PUDIM', null, '{}', 0, null),
    (2, null, 'staff@exemplo.com', 'Staff', null, '{}', 0, null),
    (${A}, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'ana@exemplo.com', 'Ana Teste',
     'https://res.cloudinary.com/dz/image/upload/v1/fallou/avatar-ana.jpg',
     array['https://res.cloudinary.com/dz/image/upload/v1/fallou/capa-ana.jpg'], 500, null),
    (${B}, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bia@exemplo.com', 'Bia Teste',
     'https://res.cloudinary.com/dz/image/upload/v1/fallou/avatar-bia.jpg', '{}', 700, ${A});
  update public.profiles set photo_removed_cover_photos =
    array['https://res.cloudinary.com/dz/image/upload/v1/fallou/capa-removida-ana.jpg']
  where uid=${A};
  insert into public.uid_promotions values (${A}, ${B}, 1, 'ANA@exemplo.com'), (${B}, 1, 1, 'bia@exemplo.com');
  insert into public.rooms (owner_uid, cover_url) values
    (${A}, 'https://res.cloudinary.com/dz/image/upload/v1/fallou/sala-ana.jpg'),
    (${B}, null);
  insert into public.room_members select id, ${B} from public.rooms where owner_uid=${A};
  insert into public.room_members select id, ${A} from public.rooms where owner_uid=${B};
  insert into public.messages (uid, audio_url, body) values
    (${A}, 'https://res.cloudinary.com/dz/video/upload/v1/fallou/voz-ana.mp4', 'oi'),
    (${B}, null, 'fica');
  insert into public.direct_messages (from_uid, to_uid, audio_url, body) values
    (${A}, ${B}, 'https://res.cloudinary.com/dz/video/upload/v1/fallou/dm-ana.mp4', 'segredo'),
    (${B}, ${A}, null, 'resposta'),
    (${B}, 1, null, 'para o dono, fica');
  insert into public.moments_posts (uid, image_url, body) values
    (${A}, 'https://res.cloudinary.com/dz/image/upload/v1/fallou/momento-ana.jpg', 'foto'),
    (${B}, null, 'foto da bia');
  insert into public.moments_posts (uid, image_url, body) values
    (${B}, 'https://res.cloudinary.com/dz/image/upload/v1/fallou/avatar-ana.jpg', 'repost da bia'),
    (${A}, 'https://res.cloudinary.com/dz/image/upload/w_200/v9/fallou/avatar-bia.jpg?x=1', 'variante da foto da bia');
  insert into public.moment_likes select id, ${B} from public.moments_posts where uid=${A};
  insert into public.moment_likes select id, ${A} from public.moments_posts where uid=${B};
  insert into public.moment_reactions select id, ${A}, 'astuto' from public.moments_posts where uid=${B};
  insert into public.follows values (${A},${B}), (${B},${A}), (${B},1);
  insert into public.blocked_users values (${A},${B}), (${B},${A});
  insert into public.reports (reporter_uid, target_uid, target_name, reason, details) values
    (${B}, ${A}, 'Ana Teste', 'spam', 'Ana Teste ana@exemplo.com fez spam'),
    (${A}, ${B}, 'Bia Teste', 'spam', 'denuncia da ana');
  insert into public.gifts_log (from_uid, to_uid, price) values (${A},${B},100), (${B},${A},50), (${B},1,10);
  insert into public.wallet_ledger (idempotency_key, uid, currency, delta, ref) values
    ('gift:${A}:1', ${A}, 'crystal', -100, 'ana@exemplo.com'),
    ('gift:${B}:1', ${B}, 'crystal', 50, null);
  insert into public.wallets values (${A},500), (${B},700);
  insert into public.invite_codes values (${A},'ANA1'), (${B},'BIA1');
  insert into public.invites values (${A},${B},'ANA1');
  insert into public.invite_chests values (${A},1), (${B},1);
  insert into public.push_subscriptions values (${A},'https://push/ana'), (${B},'https://push/bia');
  insert into public.accessories_owned values (${A},'frame-x'), (${B},'frame-y');
  insert into public.owned_items values (${A},'frame','x'), (${B},'frame','y');
  insert into public.daily_tasks values (${A}, current_date), (${B}, current_date);
  insert into public.user_remarks values (${A},${B},'apelido'), (${B},${A},'apelido2');
  insert into public.profile_visits values (${A},${B}), (${B},${A});
  insert into public.feedback_messages values (${A},'oi equipe', null), (${B},'oi', ${A});
  insert into public.upload_signatures values (${A},'fallou/upload-ana','mp3'), (${B},'fallou/upload-bia','jpg');
  insert into public.admin_audit_log values
    (2, 'warn', ${A}, 'Advertiu Ana Teste ana@exemplo.com', 'spam'),
    (${A}, 'note', ${B}, 'nota da Ana Teste', null),
    (1, 'note', ${B}, 'nota do dono', null);
  insert into public.welcome_claims values (${A}), (${B});
  insert into public.checkin_state values (${A}), (${B});
  insert into public.xp_events values (${A}, current_date, 'login'), (${B}, current_date, 'login');
  insert into public.room_blacklist select id, ${B}, ${A} from public.rooms where owner_uid=${B};
  insert into public.family_members values (10, ${A}, 'lider'), (10, ${B}, 'membro');
`);

// Aplica a ponte.
const sql = readFileSync(
  new URL('../supabase/migrations/098_exclusao_conta_completa_ponte.sql', import.meta.url),
  'utf8',
);
await db.exec(sql);

const one = async (q) => (await db.query(q)).rows[0];
const count = async (q) => Number((await one(q)).n);

// Sessão errada não exclui; UID 1/staff recusados mesmo com sessão.
await db.exec(`select set_config('test.email', 'bia@exemplo.com', false);
               select set_config('test.auth_uid', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);`);
const ANA = `'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'ana@exemplo.com', 'dz'`;
const BIA = `'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, 'bia@exemplo.com', 'dz'`;
// Identidade provada de outra pessoa não exclui; UID 1/staff recusados.
await assert.rejects(db.query(`select public.delete_my_account_v2(${A}, ${BIA})`), /Sessão verificada/);
await assert.rejects(db.query(`select public.delete_my_account_v2(1, ${ANA})`), /administrativas/);
await assert.rejects(db.query(`select public.delete_my_account_v2(2, ${ANA})`), /administrativas/);
assert.equal(await count(`select count(*) n from public.profiles where uid=${A}`), 1);

// Caminho antigo fechado para authenticated.
const priv = await one(
  `select has_function_privilege('authenticated','public.delete_my_account(bigint)','execute') as old_ok,
          has_function_privilege('authenticated','public.delete_my_account_v2(bigint,uuid,text,text)','execute') as new_ok,
          has_function_privilege('anon','public.delete_my_account_v2(bigint,uuid,text,text)','execute') as anon_ok,
          has_function_privilege('service_role','public.delete_my_account_v2(bigint,uuid,text,text)','execute') as svc_ok`,
);
// RPC fechada: cliente nenhum chama direto e pula o reauth da API.
assert.deepEqual([priv.old_ok, priv.new_ok, priv.anon_ok, priv.svc_ok], [false, false, false, true]);

// Sessão certa: exclui.
await db.exec(`select set_config('test.email', 'ana@exemplo.com', false);
               select set_config('test.auth_uid', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);`);
const res = (await db.query(`select public.delete_my_account_v2(${A}, ${ANA}) as r`)).rows[0].r;
assert.equal(res.ok, true);
// Fila de retry gravada na mesma transação: mídia + login Auth.
const queue = (await db.query(
  `select kind, public_id, resource_type, auth_id, status, attempts
     from public.account_deletion_queue order by kind, public_id`)).rows;
assert.equal(Number(res.queued), queue.length);
const media = queue.filter((q) => q.kind === 'media').map((q) => q.public_id).join(' ');
for (const frag of ['capa-ana', 'capa-removida-ana', 'sala-ana', 'voz-ana', 'dm-ana', 'momento-ana', 'fallou/upload-ana']) {
  assert.ok(media.includes(frag), `fila sem ${frag}: ${media}`);
}
assert.ok(!media.includes('bia'), 'mídia da outra pessoa vazou');
assert.ok(!media.includes('avatar-ana'), 'URL ainda referenciada pela Bia entrou na fila');
assert.ok(!media.includes('avatar-bia'), 'variante (transformacao/query) da foto da Bia entrou na fila');
// URL crua: tipo sai do parser validado no worker; signed sem format=image.
assert.ok(queue.filter((q) => q.kind === 'media' && q.public_id.startsWith('http')).every((q) => q.resource_type === null));
assert.ok(queue.some((q) => q.public_id === 'fallou/upload-ana' && q.resource_type === 'video')); // mp3 assinado = video
const authItems = queue.filter((q) => q.kind === 'auth');
assert.equal(authItems.length, 1);
assert.equal(authItems[0].auth_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
assert.ok(queue.every((q) => q.status === 'pending' && Number(q.attempts) === 0));

// Perfil/sala/momentos/DMs/relações/família somem; outra pessoa intacta.
assert.equal(await count(`select count(*) n from public.profiles where uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.profiles where uid in (1,2,${B})`), 3);
assert.equal(await count(`select count(*) n from public.rooms where owner_uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.moments_posts where uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.direct_messages where from_uid=${A} or to_uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.direct_messages where from_uid=${B} and to_uid=1`), 1);
assert.equal(await count(`select count(*) n from public.family_members where uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.family_members where uid=${B}`), 1);
for (const t of ['wallets', 'invite_codes', 'invite_chests', 'push_subscriptions',
  'accessories_owned', 'owned_items', 'daily_tasks', 'welcome_claims', 'checkin_state',
  'xp_events', 'upload_signatures']) {
  assert.equal(await count(`select count(*) n from public.${t} where uid=${A}`), 0, t);
  assert.equal(await count(`select count(*) n from public.${t} where uid=${B}`), 1, `${t} da Bia`);
}
assert.equal(await count(`select count(*) n from public.follows where follower_uid=${A} or following_uid=${A}`), 0);
assert.equal(await count(`select count(*) n from public.feedback_messages where author_uid=${A}`), 0);

// Ledger/auditoria anonimizados (uid=0, sem nome/e-mail), valores ficam.
const ledger = await one(`select uid, delta, ref, idempotency_key from public.wallet_ledger where delta=-100`);
assert.equal(Number(ledger.uid), 0);
assert.equal(ledger.ref, null);
assert.ok(ledger.idempotency_key.startsWith('deleted:'));
assert.equal(await count(`select count(*) n from public.gifts_log where from_uid=0 and to_uid=${B} and price=100`), 1);
assert.equal(await count(`select count(*) n from public.gifts_log where from_uid=${B} and to_uid=0 and price=50`), 1);
const report = await one(`select target_uid, target_name, details from public.reports`);
assert.equal(Number(report.target_uid), 0);
assert.equal(report.target_name, '[conta excluída]');
assert.ok(!report.details.includes('Ana Teste') && !report.details.includes('ana@exemplo.com'));
const auditTexts = (await db.query(`select summary from public.admin_audit_log`)).rows
  .map((r) => r.summary).join(' | ');
assert.ok(!auditTexts.includes('Ana Teste') && !auditTexts.includes('ana@exemplo.com'), auditTexts);
assert.equal(await count(`select count(*) n from public.admin_audit_log where actor_uid=0 or target_uid=0`), 2);
assert.equal(await count(`select count(*) n from public.invites where inviter_uid=0 and invitee_uid=${B}`), 1);
assert.equal(await count(`select count(*) n from public.room_blacklist where banned_by=0`), 1);
assert.equal(await count(`select count(*) n from public.profiles where uid=${B} and banned_by=0`), 1);

// UID aposentado + auditoria sem identificação.
assert.equal(await count(`select count(*) n from public.retired_uids where uid=${A}`), 1);
const audit = await one(`select counts, media_count from public.account_deletion_audit`);
assert.ok(Number(audit.media_count) >= 7);
assert.ok(!JSON.stringify(audit.counts).includes('ana@exemplo.com'));

// promoted_email limpo (sem caixa); o da Bia fica.
assert.equal(await count(`select count(*) n from public.uid_promotions where promoted_email is null`), 1);
assert.equal(await count(`select count(*) n from public.uid_promotions where promoted_email='bia@exemplo.com'`), 1);

// Segunda exclusão da mesma conta: erro claro, nada quebra.
await assert.rejects(db.query(`select public.delete_my_account_v2(${A}, ${ANA})`), /não encontrada/);

console.log('exclusao-conta-b-simulacao: OK', JSON.stringify(res.counts));
await db.close();
