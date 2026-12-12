// Regressão das contenções de segurança (auditoria 2026-12-12).
// Antes da correção: falha. Depois: passa. Só leitura de arquivos locais.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

// P0: exclusão de conta não pode ser chamada por anon nem sem sessão verificada
const m027 = read('supabase/migrations/027_delete_account_verified.sql');
assert.ok(m027, 'migração 027 existe');
assert.match(m027, /revoke all on function public\.delete_my_account\(bigint\) from anon/);
assert.doesNotMatch(m027, /grant execute on function public\.delete_my_account\(bigint\) to anon/);
assert.match(m027, /falou_confirmed_auth_email/);
assert.ok(existsSync('supabase/migrations/027_delete_account_verified_rollback.sql'), 'rollback 027 existe');
const account = read('src/lib/account.ts');
assert.match(account, /getSession/, 'cliente confere sessão antes de excluir');

// P1a: upload assinado (secret só no servidor, nunca no cliente)
const sign = read('api/upload-sign.ts');
assert.ok(sign, 'api/upload-sign.ts existe');
assert.match(sign, /CLOUDINARY_API_SECRET/);
assert.match(sign, /createHash\('sha1'\)/);
const cloud = read('src/lib/cloudinary.ts');
assert.match(cloud, /\/api\/upload-sign/, 'cliente pede assinatura ao servidor');
assert.doesNotMatch(cloud, /API_SECRET|api_secret/, 'secret nunca no cliente');

// P1b: CSP em modo observação (não quebra nada ainda)
const vercel = JSON.parse(read('vercel.json'));
const headers = vercel.headers[0].headers;
const csp = headers.find((h) => h.key === 'Content-Security-Policy-Report-Only');
assert.ok(csp, 'CSP Report-Only presente');
assert.match(csp.value, /default-src 'self'/);
assert.match(csp.value, /object-src 'none'/);
assert.match(csp.value, /frame-ancestors 'none'/);

console.log('security-containment: OK');

// Fase 2 Fatia A: vínculo de identidade verificada
const m028 = read('supabase/migrations/028_auth_link.sql');
assert.ok(m028, 'migração 028 existe');
assert.match(m028, /link_my_auth_id/);
assert.match(m028, /falou_confirmed_auth_email/);
assert.doesNotMatch(m028, /grant execute on function public\.link_my_auth_id\(bigint\) to anon/);
const auth = read('src/lib/auth.ts');
assert.match(auth, /signInWithPassword/);
assert.match(auth, /link_my_auth_id/);
console.log('fase2-fatia-a: OK');

// Fase 2 Fatia B1: RLS progressivo
const m029 = read('supabase/migrations/029_rls_transitional.sql');
assert.ok(m029, 'migração 029 existe');
assert.match(m029, /falou_my_uid/);
assert.match(m029, /auth_id is null or auth_id = auth\.uid\(\)/);
assert.ok(existsSync('supabase/migrations/029_rls_transitional_rollback.sql'));
console.log('fase2-fatia-b1: OK');

// Fase 2 Fatia B1.5 (migração 030): RLS progressivo nas outras tabelas.
const m030 = read('supabase/migrations/030_rls_transitional_extend.sql');
assert(m030.includes('falou_uid_linked'), '030 usa falou_uid_linked');
for (const t of ['messages','gifts_log','moments_posts','moment_comments','follows','rooms','daily_tasks']) {
  assert(m030.includes(`on public.${t}`), `030 cobre ${t}`);
}
assert(!m030.includes('on public.room_members'), '030 não mexe em room_members (dono precisa aprovar/expulsar)');
console.log('fase2-fatia-b15: OK');

// Relogin forçado único para quem não vinculou (pedido do Gabriel).
const authTs = read('src/lib/auth.ts');
assert(authTs.includes('needsForcedRelogin'), 'helper de relogin forçado existe');
assert(authTs.includes("profile.uid === '1'"), 'UID 1 nunca é deslogado pelo relogin');
assert(authTs.includes('fallou.forcedRelogin.v1.'), 'flag de uma vez só por conta');
console.log('relogin-forcado: OK');

// Migração 031: troca de ID não quebra com new_uid ambíguo.
const m031 = read('supabase/migrations/031_fix_promote_uid.sql');
assert(m031.includes('#variable_conflict use_column'), '031 resolve ambiguidade old/new_uid');
console.log('fix-promote-uid: OK');

// Troca de ID atualiza em tudo sem reabrir (pedido do Gabriel).
const appTsx = read('src/App.tsx');
assert(appTsx.includes('fetchRecentUidPromotions'), 'app confere promoções periodicamente');
assert(appTsx.includes('remapLocalUid(promo.oldUid'), 'contatos/DMs remapeados ao vivo');
console.log('troca-id-ao-vivo: OK');
