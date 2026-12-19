// Regressão FOTO REMOVIDA NO PAINEL /pn (2026-12-15): "remove e a foto
// volta". Causas raiz cobertas aqui:
// 1. Ack de remoção aplicada liberava o sync automático e a foto
//    automática do Google de reenviarem a foto removida para a nuvem.
// 2. Ack gravado sem limpar o perfil persistido (profileRef velho/nulo).
// 3. Login Google em conta nova e restauração por e-mail ignoravam a
//    remoção e readotavam a foto antiga/local.
// 4. Cache de contatos (Planeta/DM) nunca limpava: merge `?? prev` e a
//    lista de conversas só atualizava moldura/balão, nunca a foto.
// 5. Painel dizia "removida" sem reler a nuvem e culpava a migração 020
//    por qualquer erro (inclusive falta de sessão Google da staff).
// 6. Foto removida ficava no histórico de avatares ("Foto existente").
// 7. Banco não sabia qual URL foi removida: migração 051 (preparada,
//    não aplicada) grava as URLs e o trigger impede o retorno.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const db = read('src/lib/db.ts');
const auth = read('src/lib/auth.ts');
const app = read('src/App.tsx');
const social = read('src/lib/social.ts');
const planet = read('src/components/Planet.tsx');
const mensagem = read('src/components/Mensagem.tsx');
const panel = read('src/components/AdminPanel.tsx');
const profile = read('src/lib/profile.ts');
const migration = read('supabase/migrations/051_foto_removida_nao_volta.sql');
const rollback = read('supabase/migrations/051_foto_removida_nao_volta_rollback.sql');

// Lápide ativa é conceito único, sem depender do ack
assert.match(db, /export function isPhotoRemovalActive/, 'helper da lápide ativa');
assert.match(db, /status !== null && !status\.avatarUrl && status\.coverPhotos\.length === 0/,
  'lápide ativa = marcada e nuvem sem foto/capa');

// Sync automático (ensureProfile) nunca reenvia com a lápide ativa,
// nem depois do ack
const ensure = db.slice(db.indexOf('export async function ensureProfile'));
assert.doesNotMatch(ensure.slice(0, ensure.indexOf('getProfileByEmail')),
  /photoRemovalAcknowledged\(input\.uid, removedAt\)/,
  'ensureProfile não usa ack para liberar foto');
assert.match(ensure, /Sync automático NUNCA reenvia foto com a lápide ativa/,
  'regra do sync automático documentada no código');

// Salvar explícito: sem ack e com foto = erro visível, não ok silencioso
assert.match(db, /removalActive && !removalApplied && carriesPhoto/,
  'syncProfileFields barra foto de aparelho que não aplicou a remoção');
assert.match(db, /Sua foto foi removida pela moderação\. Feche e abra o app/,
  'erro visível ao salvar com a foto removida');
assert.match(db, /avatarUrl: photoWriteBlocked \? undefined : \(safeAvatarUrl \?\? undefined\)/,
  'criação via ensureProfile/register não manda foto com a lápide ativa');
assert.match(db, /\.\.\.\(photoWriteBlocked \? \{\} : \{ avatar_url: safeAvatarUrl \}\)/,
  'update do sync omite avatar_url com a lápide ativa (e fora dela só URL validada)');

// Google/restauração: ack não readota foto automática nem local antiga
assert.doesNotMatch(auth, /photoRemovalAcknowledged/,
  'auth não usa ack para liberar foto do Google/restauração');
assert.match(auth, /const photoRemoved = isPhotoRemovalActive\(await getPhotoRemovalStatus\(cloud\.uid\)\)/,
  'restauração por e-mail respeita a lápide');
assert.match(auth, /avatarUrl: photoRemoved \? undefined : \(cloud\.avatarUrl \?\? existing\?\.profile\.avatarUrl\)/,
  'restauração não volta para a foto local antiga');
assert.match(auth, /const photoRemoved =\s*isPhotoRemovalActive\(await getPhotoRemovalStatus\(uid\)\) \|\|\s*\(await photoRemovedLocally\(uid\)\)/,
  'login Google respeita a lápide sem ack (nuvem ou marca local)');
assert.match(auth, /avatarUrl: photoRemoved \? undefined : \(cloud\?\.avatarUrl \?\? avatarUrl\)/,
  'conta Google nova não readota a foto do Google removida');
assert.match(auth, /coverPhotos: photoRemoved \? \[\] : cloud\?\.coverPhotos/,
  'conta Google nova não readota capas removidas');
assert.match(auth, /if \(isPhotoRemovalActive\(await getPhotoRemovalStatus\(profile\.uid\)\)\) \{\n\s+return null;/,
  'refresh da foto do Google parado com a lápide ativa');

// App: ack só depois de limpar o perfil persistido; histórico purgado
// depois do saveProfile (que guarda a foto antiga no histórico)
const removalBranch = app.slice(app.indexOf('isPhotoRemovalActive(removal)'));
const branch = removalBranch.slice(0, removalBranch.indexOf('redeemPendingGrants'));
assert.match(branch, /if \(cur && cur\.uid === profile\.uid\) \{[\s\S]*acknowledgePhotoRemoval/,
  'ack dentro da trava de perfil atual confiável');
assert.ok(branch.indexOf('saveProfile(next)') < branch.indexOf('forgetAvatarHistory(removedUrls)'),
  'histórico purgado depois do saveProfile');
assert.match(profile, /export function forgetAvatarHistory/, 'purga do histórico de avatares');

// Cache de contatos: nuvem manda, inclusive "sem foto"
assert.match(social, /photoRemovedAt\?: number/, 'contato guarda a marca de remoção');
assert.match(social, /const photoRemoved = Boolean\(c\.photoRemovedAt\) && !c\.avatarUrl/,
  'recordContact limpa foto removida em vez de manter o cache');
assert.match(social, /export function recordCloudContact/, 'contato da nuvem é autoritativo na foto');
assert.match(social, /export function purgeContactPhoto/, 'purga de caches locais do painel');
assert.match(social, /avatarUrl: clearPhoto \? c\.avatarUrl : \(c\.avatarUrl \?\? prev\?\.avatarUrl\)/,
  'merge não ressuscita foto removida');
assert.match(planet, /recordCloudContact\(c\)/, 'Planeta grava contato da nuvem como autoritativo');
assert.doesNotMatch(planet, /recordContact\(c\)/, 'Planeta não usa merge que mantém foto velha');
assert.match(mensagem, /c\.avatarUrl = fresh\.avatarUrl/, 'lista de DM atualiza a foto da nuvem');
assert.match(mensagem, /recordCloudContact\(fresh\)/, 'lista de DM limpa o cache com a foto da nuvem');
assert.match(db, /avatar_url,cover_photos,photo_removed_at,is_admin,equipped_frame/,
  'getProfilesOnCloud traz capa e marca de remoção para a DM');

// Retratos novos de aparelho velho não ressuscitam. Visitantes saíram
// do app (2026-12-17, tests/sem-chamadas-visitantes.test.mjs): o cliente
// não coleta visita nenhuma, então não há retrato de visitante para
// regravar — garantia mais forte que a trava antiga no recordVisit.
// Cliente velho que ainda grave visita cai no trigger da migração 051
// (conferido abaixo) e a RPC de remoção zera o retrato já gravado.
assert.doesNotMatch(db, /recordVisit|listVisitors|getVisitCount|profile_visits|visitorAvatarUrl/,
  'sem coleta de visita no cliente: retrato removido não volta como visitante');
assert.match(db, /author\.avatarUrl && isPhotoRemovalActive\(await getPhotoRemovalStatus\(author\.uid\)\)/,
  'Momento novo não regravar retrato removido');

// Painel: hierarquia, erro real, confirmação relendo a nuvem, purga local
assert.match(db, /if \(isAppOwner\(uid\)\) return \{ ok: false, error: 'A foto do UID 1 não pode ser removida\.' \}/,
  'foto do UID 1 intocável no cliente');
assert.match(db, /access === 'limited' && Number\(uid\) >= 1 && Number\(uid\) <= 3/,
  'staff limitada não remove foto de UID 1-3 no cliente');
assert.match(db, /needsGoogle: true/, 'falta de sessão Google é erro próprio');
assert.match(db, /const status = await getPhotoRemovalStatus\(uid\);\n\s+if \(!isPhotoRemovalActive\(status\)\)/,
  'sucesso só depois de reler a nuvem zerada');
assert.match(panel, /const result = await removeUserPhotosOnCloud\(t\.uid, me\.uid\)/,
  'painel usa o resultado detalhado');
assert.match(panel, /if \(result\.needsGoogle\) setGoogleEmail\(null\)/,
  'painel mostra o caminho da sessão Google');
assert.doesNotMatch(panel, /Não consegui remover\. A migração 020/,
  'painel não culpa a migração 020 por qualquer erro');
assert.match(panel, /purgeContactPhoto\(t\.uid\)/, 'painel limpa os caches deste aparelho');
assert.match(panel, /section !== 'photo' \|\| !target \|\| !access/,
  'aba de foto relê o alvo na nuvem (busca pode estar velha)');
assert.match(panel, /access === 'limited' && Number\(t\.uid\) >= 1 && Number\(t\.uid\) <= 3/,
  'guarda de hierarquia na tela do painel');

// Migração 051 preparada (não aplicada): memória das URLs + triggers
assert.ok(migration.length > 0, 'migração 051 existe');
assert.match(migration, /photo_removed_avatar_url/, 'coluna da URL removida');
assert.match(migration, /revoke select \(photo_removed_avatar_url, photo_removed_cover_photos\)/,
  'URLs removidas fechadas para anon/authenticated');
assert.match(migration, /p_target_uid = 1/, 'RPC continua protegendo o UID 1');
assert.match(migration, /actor_uid > 3 and p_target_uid <= 3/, 'RPC mantém hierarquia 4-50 x 1-3');
assert.match(migration, /actor_uid = p_target_uid/, 'RPC barra remover a própria foto pelo painel');
assert.match(migration, /create trigger falou_photo_removal_guard/, 'trigger anti-retorno em profiles');
assert.match(migration, /NEW\.avatar_url = removed_avatar/, 'URL removida anulada no update');
assert.match(migration, /create trigger falou_photo_snapshot_guard/, 'trigger de retratos Momento/visitantes');
assert.match(migration, /before insert or update on public\.profile_visits/,
  'trigger de retrato cobre visita gravada por cliente velho');
assert.match(migration, /update public\.profile_visits\s+set visitor_avatar_url = null/,
  'RPC de remoção zera retrato de visitante já gravado');
assert.match(migration, /Única exceção: limpar a lápide inteira junto com foto nova/,
  'lápide só limpa com foto nova diferente');
assert.ok(rollback.length > 0, 'rollback da 051 existe');
assert.match(rollback, /drop column if exists photo_removed_avatar_url/, 'rollback apaga as colunas novas');
assert.match(rollback, /drop trigger if exists falou_photo_removal_guard/, 'rollback tira o trigger');

console.log('foto-removida-painel: ok');
