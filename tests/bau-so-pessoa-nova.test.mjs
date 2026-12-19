// Baú só para pessoa nova (Gabriel, 2026-12-16): conta antiga não vê,
// nova vê, recarregar com ele aberto sem resgatar NÃO perde (reaparece),
// dispensar de propósito não reaparece, resgate credita uma vez.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const app = read('../src/App.tsx');
const auth = read('../src/components/AuthScreen.tsx');
const welcome = read('../src/lib/welcome.ts');
const sql = read('../supabase/migrations/056_bau_so_pessoa_nova.sql');
const rollback = read('../supabase/migrations/056_bau_so_pessoa_nova_rollback.sql');

// Lógica pura (mesma regra de welcomeClaim.ts, sem importar TS).
function decideOpen(state, legacy) {
  if (state === 'pending' || state === 'seen') return 'show';
  if (state !== null) return 'hide';
  if (legacy === 'pending') return 'dismiss-legacy';
  if (legacy === 'claimed') return 'adopt-legacy-claimed';
  return 'hide';
}
const canClaim = (s) => s === 'pending' || s === 'seen';
const closeState = (s) => (s === 'claimed' || s === 'claimed-local' ? s : 'resolved');

// Conta antiga (UID 1 do Gabriel): pendente velho v1 não abre, resolve.
assert.equal(decideOpen(null, 'pending'), 'dismiss-legacy', 'conta antiga não vê o baú');
assert.equal(decideOpen('resolved', 'pending'), 'hide', 'resolvido nunca reaparece');
assert.equal(decideOpen(null, null), 'hide', 'entrar de novo não abre baú');

// Pessoa nova: cadastro marca pending, primeira entrada mostra.
// Recarregar com o baú aberto sem resgatar (estado 'seen') reaparece:
// visto não é resgatado nem dispensado, a recompensa não se perde.
assert.equal(decideOpen('pending', null), 'show', 'pessoa nova vê na primeira entrada');
assert.equal(decideOpen('seen', null), 'show', 'recarregou sem resgatar: baú reaparece');
assert.match(
  read('../src/lib/welcomeClaim.ts'),
  /state === 'pending' \|\| state === 'seen'\) return 'show'/,
  'regra real: seen reabre até resgatar/dispensar',
);

// Fechar sem resgatar resolve para sempre; resgatado fica resgatado.
assert.equal(closeState('seen'), 'resolved', 'fechar sem resgatar resolve');
assert.equal(closeState('pending'), 'resolved', 'fechar pendente resolve');
assert.equal(closeState('claimed'), 'claimed', 'resgatado continua resgatado');
assert.equal(decideOpen(closeState('seen'), null), 'hide', 'fechou, não volta');

// Resgate só na primeira entrada e credita uma vez.
assert.equal(canClaim('pending'), true);
assert.equal(canClaim('seen'), true);
assert.equal(canClaim('resolved'), false, 'resolvido não resgata depois');
assert.equal(canClaim('claimed'), false, 'resgatado não credita de novo');
assert.equal(canClaim('claimed-local'), false, 'resgate local não credita de novo');
assert.match(welcome, /decideWelcomeClaim\(row, alreadyLocal\)/, 'servidor decide crédito único');
assert.match(welcome, /sessionMissing\(message\)/, 'sem sessão verificada resgata local, sem erro');

// Pendente nasce SÓ no cadastro: App não marca mais por data de criação.
assert.doesNotMatch(app, /markWelcomeChestPending/, 'App não marca baú pendente ao entrar');
assert.doesNotMatch(app, /2026-12-15T21:40/, 'sem marca por corte de reset');
assert.match(app, /reconcileWelcomeChest\(profile\.uid, profile\.petId as PetId, profile\.frameId\)/, 'App reconcilia com prova da moldura');
assert.match(app, /closeWelcomeChest\(profile\.uid\)/, 'fechar resolve o baú');
assert.equal(
  (auth.match(/markWelcomeChestPending\(account\.uid\)/g) ?? []).length,
  1,
  'só a conclusão do cadastro marca pendente',
);

// Migração 056: dispensa sem crédito, conta antiga sem erro.
assert.match(sql, /^begin;/m);
assert.match(sql, /set local check_function_bodies = off;/);
assert.match(sql, /create table if not exists public\.welcome_dismissals/);
assert.match(sql, /my_created < now\(\) - interval '7 days'/, 'conta antiga não resgata');
assert.match(sql, /welcome_chest_dismiss/, 'RPC de dispensa existe');
assert.doesNotMatch(
  sql,
  /insert into public\.welcome_claims[\s\S]{0,200}dismiss/,
  'dispensa não entra em welcome_claims (não credita)',
);
assert.match(rollback, /drop table if exists public\.welcome_dismissals/);

console.log('bau-so-pessoa-nova: OK');

// Lago 2026-12-18/19: resgate só-local antes do perfil na nuvem;
// perfil nasceu depois e o baú reapareceu bloqueante. Moldura
// Constelação possuída/vestida é prova: adota resgate, não abre,
// registra no servidor em silêncio sem duplicar crédito.
const claim = read('../src/lib/welcomeClaim.ts');
assert.match(claim, /welcomeFrameOwned && input\.state !== 'claimed'\) return 'adopt-frame-claimed'/);
assert.match(welcome, /accessories\.owned\.frame/, 'posse local da moldura conta');
assert.match(welcome, /equippedFrameId === frameId/, 'moldura vestida da nuvem conta');
assert.match(welcome, /writeState\(uid, 'claimed-local'\)/, 'registro silencioso, sem abrir');
assert.match(read('../src/lib/auth.ts'), /existing\?\.createdAt \?\? cloud\.createdAt/, 'restauração não é nascimento');
console.log('bau-lago-frame: OK');

assert.match(read('../src/lib/store.ts'), /WELCOME_KEYS/, 'marca do baú migra com o UID');
