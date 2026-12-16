// Fase 2 fatia A (migração 053): posse/mérito no servidor + baú uma
// vez por conta. SQL não é aplicado aqui: o teste confere a presença
// das proteções no arquivo e a lógica do cliente sem rede.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(
  new URL('../supabase/migrations/053_fase2_posse_merito.sql', import.meta.url),
  'utf8',
);
const rollback = readFileSync(
  new URL('../supabase/migrations/053_fase2_posse_merito_rollback.sql', import.meta.url),
  'utf8',
);

// Transacional e idempotente.
assert.match(sql, /^begin;/m, 'migração abre transação');
assert.match(sql, /^commit;/m, 'migração fecha transação');
assert.match(sql, /create table if not exists public\.welcome_claims/, 'tabela do baú idempotente');
assert.match(sql, /uid bigint primary key/, 'uma linha por conta no baú');

// Posse de moldura.
assert.match(sql, /p_frame = 'frame-oficial'[\s\S]{0,80}return p_uid = 1/, 'Oficial só UID 1');
assert.match(sql, /frame-constelacao-' \|\| p_pet_id/, 'Constelação só a do próprio pet');
assert.match(sql, /from public\.admin_grants g/, 'moldura de painel exige entrega');
assert.match(sql, /duration_days is null[\s\S]{0,120}> now\(\)/, 'entrega vencida não veste');

// Mérito: estrela, XP, tags.
assert.match(sql, /NEW\.fallou_star_until := OLD\.fallou_star_until/, 'cliente não grava Fallou Star');
assert.match(sql, /coalesce\(OLD\.xp, 0\) \+ 200/, 'XP sobe no máximo 200 por gravação');
assert.match(sql, /falou_clean_tags\(NEW\.tags\)/, 'tag reservada filtrada na gravação');
assert.match(sql, /superadmin\|supermoderador\|fallouoficial/, 'variações reservadas na lista');

// Transmissão oficial só UID 1.
assert.match(
  sql,
  /NEW\.from_uid = 0 and not public\.falou_is_verified_owner\(\)/,
  'DM oficial só do dono verificado',
);
assert.doesNotMatch(sql, /falou_my_uid\(\) > 3/, 'UID 2/3 não transmitem como oficial');

// Painel: tetos e baú fora do painel.
assert.match(sql, /p_amount > 10000000/, 'cristais do painel até 10.000.000 no servidor');
assert.match(sql, /p_duration_days not in \(1, 3, 7, 30\)/, 'banimento só duração válida');
const grantFn = sql.slice(sql.indexOf('admin_create_grant'), sql.indexOf('admin_set_ban'));
assert.doesNotMatch(grantFn, /frame-constelacao-(astuto|carismatico|apaixonado|energetico|misterioso|ousado)/, 'Constelação do baú fora do painel');

// Convite fixo e baú idempotente.
assert.match(sql, /return query select 1000;/, 'convite credita 1.000 fixo');
assert.match(sql, /pg_advisory_xact_lock\(hashtext\('fallou-invite-redeem-'/, 'convite sem corrida');
assert.match(sql, /on conflict \(uid\) do nothing/, 'baú idempotente no servidor');
assert.match(sql, /return query select false, 0, my_frame/, 'segundo resgate paga zero');

// Alocação atômica sem UID 1.
assert.match(sql, /generate_series\(2, 50\)/, 'slot admin só de 2 a 50');
assert.match(sql, /pg_advisory_xact_lock\(hashtext\('fallou-admin-allocate'\)\)/, 'alocação sob trava');

// Rollback desfaz o essencial.
assert.match(rollback, /drop table if exists public\.welcome_claims/, 'rollback apaga marca do baú');
assert.match(rollback, /drop trigger if exists falou_protect_merit_columns/, 'rollback tira trava de mérito');

// Cliente: decisão pura do resgate (nunca paga duas vezes).
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { decideWelcomeClaim } = await import('../src/lib/welcomeClaim.ts');
const welcomeSrc = readFileSync(new URL('../src/lib/welcome.ts', import.meta.url), 'utf8');
assert.match(welcomeSrc, /sb\.rpc\('claim_welcome_chest'\)/, 'cliente chama a RPC do baú');
assert.match(welcomeSrc, /rpcMissing/, 'sem a 053, fallback local honesto');

assert.equal(decideWelcomeClaim({ claimed: true, crystals: 1000 }, false), 'credit');
assert.equal(decideWelcomeClaim({ claimed: false, crystals: 0 }, false), 'already');
assert.equal(decideWelcomeClaim({ claimed: true, crystals: 1000 }, true), 'already', 'já pago no aparelho não paga de novo');
assert.equal(decideWelcomeClaim({ claimed: true, crystals: 500 }, false), 'failed', 'valor errado não credita');
assert.equal(decideWelcomeClaim(null, false), 'failed');
assert.equal(decideWelcomeClaim({ claimed: 'sim', crystals: 1000 }, false), 'failed');


console.log('fase2-fatia-a: OK');
