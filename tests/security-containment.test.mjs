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
// 098/criador B: exclusão em duas etapas — prova conferida NO
// SERVIDOR (token fresco não prova nada), RPC só service_role.
assert.match(account, /deletionProofOk\(proof\)/, 'cliente só executa com prova');
assert.doesNotMatch(account, /signInWithPassword|verifyOtp/, 'reauth não é no cliente');
const deleteApi = read('api/delete-account.ts');
assert.match(deleteApi, /signInWithPassword/, 'servidor confere a senha');
assert.match(deleteApi, /verifyOtp/, 'servidor confere o código');
assert.match(deleteApi, /provenAuthId !== authUserId/, 'prova é da mesma pessoa');
assert.doesNotMatch(deleteApi, /tokenFreshEnough/, 'token fresco não é prova');
assert.match(deleteApi, /requireActor/, 'servidor deriva ator da sessão');
const m098 = read('supabase/migrations/098_exclusao_conta_completa_ponte.sql');
assert.match(m098, /to service_role/, 'RPC só service_role');
assert.match(m098, /account_deletion_queue/, 'fila de retry existe');

// P1a: upload assinado (secret só no servidor, nunca no cliente)
const sign = read('api/upload-sign.ts');
assert.ok(sign, 'api/upload-sign.ts existe');
assert.match(sign, /CLOUDINARY_API_SECRET/);
assert.match(sign, /createHash\('sha1'\)/);
const cloud = read('src/lib/cloudinary.ts');
assert.match(cloud, /\/api\/upload-sign/, 'cliente pede assinatura ao servidor');
assert.doesNotMatch(cloud, /API_SECRET|api_secret/, 'secret nunca no cliente');

// P1b: CSP imposto (2026-12-14; antes era só Report-Only)
const vercel = JSON.parse(read('vercel.json'));
const headers = vercel.headers[0].headers;
const csp = headers.find((h) => h.key === 'Content-Security-Policy');
assert.ok(csp, 'CSP imposto presente');
assert.match(csp.value, /default-src 'self'/);
assert.match(csp.value, /object-src 'none'/);
assert.match(csp.value, /frame-ancestors 'none'/);
assert.doesNotMatch(csp.value, /script-src[^;]*'unsafe-inline'/, 'script sem unsafe-inline');
assert.doesNotMatch(csp.value, /'unsafe-eval'/, 'sem unsafe-eval');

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

// Auditoria 2026-12-13: wire custom, APIs e fallbacks fail-closed
const wire = read('src/lib/wireGuard.ts');
assert.match(wire, /sanitizeCustomMessage/, 'custom da sala é sanitizado');
assert.match(wire, /YOUTUBE_ID_RE/, 'videoId do YouTube validado');
const roomView = read('src/components/RoomView.tsx');
assert.match(roomView, /isCustomSenderAuthorized\(msg\.kind, senderUid/, 'custom privilegiado exige dono/admin da sala (lote 2: wireGuard/roomModeration)');
const cinemaPlayer = read('src/components/CinemaPlayer.tsx');
assert.match(cinemaPlayer, /youtube-nocookie\.com/, 'cinema usa youtube-nocookie');
assert.doesNotMatch(cinemaPlayer, /youtube\.com\/iframe_api/, 'cinema não carrega script externo do YouTube');
const signApi = read('api/upload-sign.ts');
assert.match(signApi, /requireActor\(accessToken/, 'assinatura de upload exige sessão verificada (token no cabeçalho)');
assert.match(read('api/_server.ts'), /admin\.auth\.getUser\(accessToken\)/, 'requireActor confere a sessão no servidor');
assert.match(read('api/_server.ts'), /email_confirmed_at/, 'requireActor exige e-mail confirmado');
for (const f of ['api/gifts.ts','api/leaderboard.ts','api/livekit-token.ts','api/push.ts','api/rooms.ts']) {
  assert.doesNotMatch(read(f), /Access-Control-Allow-Origin', '\*'/, `${f} sem CORS aberto`);
}
const livekit = read('api/livekit-token.ts');
assert.match(livekit, /requireActor\(body\.accessToken\)/, 'token LiveKit exige sessão verificada');
assert.match(livekit, /String\(body\.uid\) !== String\(actor\.uid\)/, 'token LiveKit recusa UID declarado diferente do ator da sessão');
assert.match(read('api/_server.ts'), /\.eq\('auth_id', user\.id\)/, 'ator sai do perfil vinculado ao auth_id da sessão');
const db = read('src/lib/db.ts');
assert.doesNotMatch(db, /\.from\('admin_grants'\)\s*\.insert/, 'sem fallback de entrega direta');
console.log('auditoria-2026-12-13: OK');

// Painel não bania depois do reset (2026-12-13): perfil UID 1 ausente na
// nuvem + erro real escondido atrás de aviso genérico.
const m038 = read('supabase/migrations/038_fix_owner_bootstrap_ban.sql');
assert.ok(m038, 'migração 038 existe');
assert.match(m038, /falou_confirmed_auth_email\(\) = 'gabrieln0661@gmail\.com'/, 'dono reconhecido pelo e-mail confirmado');
assert.match(m038, /NEW\.uid = 1/, 'INSERT do UID 1 só para o dono verificado');
assert.match(m038, /insert into public\.profiles/, 'bootstrap da linha UID 1');
assert.ok(existsSync('supabase/migrations/038_fix_owner_bootstrap_ban_rollback.sql'), 'rollback 038 existe');
assert.match(db, /export type BanResult/, 'ban devolve resultado com erro real');
assert.doesNotMatch(read('src/components/AdminPanel.tsx'), /Não consegui banir\. A migração 020/, 'painel não esconde mais o erro do ban');
console.log('fix-ban-painel: OK');

// Molduras temáticas (2026-12-14): 4 na loja, 6 só do painel; migração
// 041 amplia a lista branca do painel sem afrouxar as travas.
{
  const acc = read('src/lib/accessories.ts');
  for (const id of ['frame-coroa-real-dourada','frame-coracoes-romance','frame-pulso-neon','frame-nevoa-galactica']) {
    assert.match(acc, new RegExp(`id: '${id}'[^}]*unlock: \\{ type: 'shop'`), `${id} é da loja`);
  }
  for (const id of ['frame-cristal-gelo','frame-jardim-astral','frame-chamas-soberano','frame-ondas-som','frame-celebracao-fallou','frame-selo-oficial']) {
    assert.match(acc, new RegExp(`id: '${id}'[^}]*unlock: \\{ type: 'panel' \\}`), `${id} é só do painel`);
  }
  const m041 = read('supabase/migrations/041_molduras_tematicas.sql');
  assert.ok(m041, 'migração 041 existe');
  assert.match(m041, /frame-selo-oficial/);
  assert.match(m041, /falou_verified_actor_uid\(3\)/, 'trava de sessão verificada mantida');
  assert.match(m041, /frame-oficial' and actor_uid <> 1/, 'Oficial continua só do UID 1');
  assert.ok(existsSync('supabase/migrations/041_molduras_tematicas_rollback.sql'), 'rollback 041 existe');
  console.log('molduras temáticas: OK');
}

// Dados pessoais (migração 048, 2026-12-14): email/birth_date fechados,
// push/reports/remarks/blocked sem leitura pública, room_members sem
// escrita alheia vinculada, token LiveKit ouvinte sem canPublish.
{
  const m048 = read('supabase/migrations/048_dados_pessoais.sql');
  assert.ok(m048, 'migração 048 existe');
  assert.ok(existsSync('supabase/migrations/048_dados_pessoais_rollback.sql'), 'rollback 048 existe');
  assert.match(m048, /revoke select on public\.profiles from anon, authenticated/);
  const grantBlock = m048.slice(m048.indexOf('grant select ('), m048.indexOf(') on public.profiles'));
  assert.doesNotMatch(grantBlock, /\bemail\b/, 'email fora das colunas públicas');
  assert.doesNotMatch(grantBlock, /birth_date/, 'birth_date fora das colunas públicas');
  assert.match(m048, /create or replace view public\.profiles_public/);
  assert.match(m048, /revoke select, insert, update, delete\s+on public\.push_subscriptions/);
  assert.match(m048, /revoke select, insert, update, delete\s+on public\.user_remarks/);
  assert.match(m048, /revoke select, delete on public\.blocked_users/);
  assert.match(m048, /falou_is_verified_staff\(50\)/, 'reports só staff verificada');
  assert.match(m048, /revoke update, delete on public\.reports/);
  assert.match(m048, /falou_can_write_room_member\(room_id, uid\)/, 'room_members sem escrita alheia');
  for (const fn of ['profile_by_session_email','my_cloud_profile','profile_uid_collision',
    'admin_profile_has_email','profile_public_age','save_push_subscription',
    'my_blocked_uids','is_blocked','my_remarks','save_remark']) {
    assert.match(m048, new RegExp(`function public\\.${fn}\\(`), `RPC ${fn} existe`);
  }
  assert.doesNotMatch(m048, /grant execute on function public\.my_cloud_profile\(\) to anon/,
    'perfil completo só com sessão');
  assert.doesNotMatch(m048, /drop table|delete from public\.profiles/i, '048 não apaga dados');

  const db048 = read('src/lib/db.ts');
  assert.doesNotMatch(db048, /PROFILE_COLUMNS =\s*\n?\s*'[^']*email/, 'lista pública sem email');
  assert.match(db048, /rpc\('profile_by_session_email'\)/);
  assert.match(db048, /rpc\('my_cloud_profile'\)/);
  assert.match(db048, /rpc\('save_push_subscription'/);
  assert.doesNotMatch(db048, /export async function listPushSubscriptions/,
    'cliente não lista inscrição push de terceiro');
  const pushClient = read('src/lib/push.ts');
  assert.doesNotMatch(pushClient, /listPushSubscriptions/, 'push do cliente sem ler inscrição alheia');
  assert.match(pushClient, /targetUid/, 'push manda só o UID do destinatário');
  const pushApi = read('api/push.ts');
  assert.match(pushApi, /from\('push_subscriptions'\)/, 'push lê inscrição no servidor');
  assert.match(read('api/_server.ts'), /SUPABASE_SERVICE_ROLE_KEY/, 'chave de servidor só no _server (nunca no cliente)');
  assert.doesNotMatch(pushClient, /SUPABASE_SERVICE_ROLE_KEY|service_role/, 'cliente sem chave de servidor');

  const lk = read('api/livekit-token.ts');
  assert.match(lk, /stage-grant/, 'palco libera publicação pelo servidor');
  assert.match(lk, /updateParticipant/, 'permissão ajustada no participante conectado');
  assert.match(lk, /canPublish: publish/, 'token nasce ouvinte sem cadeira/dono/admin');
  assert.doesNotMatch(lk, /TrackSource\.CAMERA/, 'sem publicação de câmera do usuário');
  assert.match(lk, /requireActor\(body\.accessToken\)/, 'LiveKit usa o ator verificado do _server (chave de servidor centralizada lá)');
  const engine = read('src/lib/voice-sdk/engine-livekit.ts');
  assert.match(engine, /requestStagePermission/, 'cliente pede o palco ao servidor');
  console.log('dados-pessoais-048: OK');
}
