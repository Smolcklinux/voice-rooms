// Exclusão completa em duas etapas + termos 18+ (criador B).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const logic = await import('../src/lib/accountDeletion.ts');

// UID 1 e equipe 2–50 protegidos; comum pode; inválido não.
assert.match(logic.accountDeletionBlockReason('1'), /dono/);
assert.match(logic.accountDeletionBlockReason('2'), /administrativas/);
assert.match(logic.accountDeletionBlockReason('50'), /administrativas/);
assert.equal(logic.accountDeletionBlockReason('51'), null);
assert.equal(logic.accountDeletionBlockReason('100000'), null);
assert.ok(logic.accountDeletionBlockReason('0'));
assert.ok(logic.accountDeletionBlockReason('abc'));

// Etapa 2: senha p/ e-mail, código no e-mail p/ Google.
assert.equal(logic.reauthMethodFor('email'), 'password');
assert.equal(logic.reauthMethodFor('google'), 'email-code');
assert.equal(logic.reauthMethodFor(undefined), 'password');

// Prova: exatamente uma (senha XOR código 6-10 dígitos).
assert.equal(logic.deletionProofOk({ password: 'x' }), true);
assert.equal(logic.deletionProofOk({ emailCode: '123456' }), true);
assert.equal(logic.deletionProofOk({}), false);
assert.equal(logic.deletionProofOk({ password: 'x', emailCode: '123456' }), false);
assert.equal(logic.deletionProofOk({ emailCode: 'abc' }), false);
assert.equal(logic.deletionProofOk(null), false);
// Token fresco NÃO é prova (refresh emite token novo): fora do caminho.
assert.equal(logic.tokenFreshEnough, undefined);
assert.equal(logic.jwtIat, undefined);

// Fila retry: espera dobra com teto; teto de tentativas definido.
assert.equal(logic.deletionRetryDelayMs(1), 60_000);
assert.equal(logic.deletionRetryDelayMs(3), 240_000);
assert.equal(logic.deletionRetryDelayMs(99), 360 * 60_000);
assert.ok(logic.DELETION_QUEUE_MAX_ATTEMPTS >= 8);

// Cloudinary: URL com transformação/versão, marcador, e recusas.
assert.deepEqual(
  logic.cloudinaryRef('https://res.cloudinary.com/dz6aer3tp/image/upload/w_200,h_200/v123/fallou/avatar-1.jpg'),
  { publicId: 'fallou/avatar-1', resourceType: 'image' },
);
assert.deepEqual(
  logic.cloudinaryRef('https://res.cloudinary.com/dz6aer3tp/video/upload/v9/fallou/voz.mp4'),
  { publicId: 'fallou/voz', resourceType: 'video' },
);
assert.deepEqual(logic.cloudinaryRef('public_id:fallou/x'), {
  publicId: 'fallou/x',
  resourceType: 'image',
});
assert.equal(logic.cloudinaryRef('https://evil.example/image/upload/x.jpg'), null);
assert.equal(logic.cloudinaryRef('https://res.cloudinary.com/../etc'), null);
assert.equal(logic.cloudinaryRef(''), null);
assert.equal(logic.cloudinaryRef('https://res.cloudinary.com/outra/image/upload/v1/x.jpg', 'dz6aer3tp'), null);
assert.ok(logic.cloudinaryRef('https://res.cloudinary.com/dz6aer3tp/image/upload/v1/x.jpg', 'dz6aer3tp'));
assert.equal(logic.cloudinaryRef('https://res.cloudinary.com/dz/image/upload/%zz.jpg'), null);

// Cliente: duas etapas; prova vai p/ servidor conferir, sem reauth local.
const account = read('src/lib/account.ts');
assert.doesNotMatch(account, /signInWithPassword/);
assert.doesNotMatch(account, /verifyOtp/);
assert.match(account, /signInWithOtp[\s\S]*shouldCreateUser: false/);
assert.match(account, /fetch\('\/api\/delete-account'/);
assert.match(account, /deletionProofOk\(proof\)/);
assert.doesNotMatch(account, /rpc\('delete_my_account'/);

const eu = read('src/components/EuTab.tsx');
for (const id of ['eu-delete-export', 'eu-delete-password', 'eu-delete-send-code', 'eu-delete-code', 'eu-delete-confirm']) {
  assert.ok(eu.includes(id), `EuTab sem ${id}`);
}
assert.match(eu, /downloadMyData\(profile\.uid\)/);

// API: reauth provado NO SERVIDOR, ator da sessão, staff protegido.
const api = read('api/delete-account.ts');
assert.match(api, /signInWithPassword/);
assert.match(api, /verifyOtp/);
assert.match(api, /provenAuthId !== authUserId/);
assert.doesNotMatch(api, /tokenFreshEnough|jwtIat/);
assert.match(api, /requireActor\(accessToken, \{[\s\S]*expectedUid,[\s\S]*allowIncomplete: true,[\s\S]*allowBanned: true/);
assert.match(api, /uid <= 50/);
assert.match(api, /auth\.admin\.rpc\('delete_my_account_v2'/);
assert.match(api, /p_cloud: process\.env\.CLOUDINARY_CLOUD_NAME/);
assert.match(api, /processDeletionQueue/);
assert.doesNotMatch(api, /console\.log/);
// Worker + fila: segredo, lease, backoff, dead retido.
const worker = read('api/delete-account-worker.ts');
assert.match(worker, /x-worker-secret/);
assert.match(worker, /CRON_SECRET/);
assert.match(worker, /timingSafeEqual/);
assert.match(read('vercel.json'), /"crons"[\s\S]*delete-account-worker/);
const queue = read('api/_deletion-queue.ts');
assert.match(queue, /locked_until/);
assert.match(queue, /deletionRetryDelayMs/);
assert.match(queue, /status: 'dead'/);
assert.match(queue, /auth\.admin\.deleteUser/);
assert.match(queue, /\/destroy/);
assert.match(queue, /cloudinaryRef\(item\.public_id,/);
assert.match(queue, /cloudinary-not-configured/);

// SQL ponte: fail-closed, dinâmica, anonimiza, aposenta, fecha caminho antigo.
const sql = read('supabase/migrations/098_exclusao_conta_completa_ponte.sql');
assert.match(sql, /falou_confirmed_auth_email\(\)'\) is null[\s\S]*raise exception/);
assert.match(sql, /p_uid <= 50/);
assert.match(sql, /information_schema\.columns/);
for (const anon of ['wallet_ledger', 'gifts_log', 'admin_audit_log', 'reports', 'invites']) {
  assert.ok(sql.includes(`('${anon}'`), `anonimização sem ${anon}`);
}
assert.match(sql, /insert into public\.retired_uids/);
assert.match(sql, /account_deletion_audit \(counts, media_count\)/);
assert.doesNotMatch(sql, /create table if not exists public\.account_deletion_audit \([\s\S]*?\n  uid /);
assert.match(sql, /revoke all on function public\.delete_my_account\(bigint\)/);
// RPC só service_role: cliente não pula a API/reauth.
assert.match(sql, /revoke all on function public\.delete_my_account_v2\(bigint, uuid, text, text\)\s+from public, anon, authenticated/);
assert.match(sql, /grant execute on function public\.delete_my_account_v2\(bigint, uuid, text, text\)\s+to service_role/);
assert.doesNotMatch(sql, /delete_my_account_v2\(bigint\)[\s\S]{0,80}to authenticated/);
// Fila transacional de mídia+Auth com retry.
assert.match(sql, /create table if not exists public\.account_deletion_queue/);
assert.match(sql, /insert into public\.account_deletion_queue \(kind, public_id, resource_type\)/);
assert.match(sql, /insert into public\.account_deletion_queue \(kind, auth_id\)/);

// Legal: 18+, versão nova (re-aceite), exclusão em duas etapas, rotas públicas.
const legal = read('src/lib/legal.ts');
assert.match(legal, /exclusivamente para maiores de 18 anos/);
assert.match(legal, /duas etapas/);
assert.match(legal, /baixar uma cópia dos seus dados em arquivo JSON/);
assert.match(legal, /UID\) é aposentado/);
assert.match(read('src/lib/legalVersion.ts'), /LEGAL_VERSION = '2026-12-22'/);
const app = read('src/App.tsx');
for (const route of ['/termos', '/privacidade', '/excluir-conta']) {
  assert.ok(app.includes(`'${route}'`), `App sem rota ${route}`);
}
const page = read('src/components/LegalPage.tsx');
assert.match(page, /<main/);
assert.match(page, /somente para maiores de 18/);
// Aceite versionado no cadastro continua exigido.
assert.match(read('src/components/AuthScreen.tsx'), /requireTerms: true/);
assert.match(read('src/lib/auth.ts'), /needsTermsAcceptance/);

console.log('exclusao-conta-b: OK');
