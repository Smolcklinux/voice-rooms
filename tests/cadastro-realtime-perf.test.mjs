import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const auth = read('src/components/AuthScreen.tsx');
const complete = read('src/components/CompleteProfile.tsx');
const registration = read('src/components/registration.tsx');
const admin = read('src/lib/admin.ts');
const watch = read('src/lib/realtimeWatch.ts');
const migration = read('supabase/migrations/050_realtime_cristais_banimento.sql');
const rollback = read('supabase/migrations/050_realtime_cristais_banimento_rollback.sql');
const ponte087 = read('supabase/migrations/087_reconcilia_perfil_momentos_producao.sql');

/* 8) Cristais chegam sozinhos; ban/foto por polling seguro (087). */
// Realtime SÓ em admin_grants, filtrado pelo meu UID, payload
// mínimo. profiles saiu da publication na ponte 087: assinar a
// tabela entregaria a linha com ban/panel by/reason e room_code,
// furando os grants de coluna — o cliente não assina profiles e
// banimento/foto chegam pelo polling de 15 s + RPCs seguras
// (my_ban_status/panel_profile_details/my_cloud_profile).
assert.match(watch, /table: 'admin_grants'/);
assert.match(watch, /filter: `to_uid=eq\.\$\{numericUid\}`/);
assert.doesNotMatch(watch, /table: 'profiles'/,
  'cliente não assina profiles no Realtime (ponte 087)');
const watchCode = watch.slice(watch.indexOf('export function subscribePanelEvents'));
assert.doesNotMatch(watchCode, /ban_reason|banned_by|ban_protocol|panel_revoked/,
  'payload do Realtime sem colunas de banimento/painel');
assert.match(watchCode,
  /select: \['id', 'to_uid', 'kind', 'amount', 'item_id', 'created_at'\]/,
  'payload mínimo de admin_grants, nada de profiles');
assert.match(watch, /uniqueChannelTopic/);
assert.match(ponte087, /'profiles', 'story_views', 'moment_likes',[\s\S]*?alter publication supabase_realtime drop table public\.%I/,
  '087 tira profiles da publication supabase_realtime');
assert.doesNotMatch(ponte087, /add table public\.(profiles|story_views|moment_likes)/,
  '087 nunca devolve profiles à publication');
assert.match(ponte087, /profiles continua no Realtime após a 087/,
  'pós-condição da 087 aborta se profiles voltar ao Realtime');
// Payload nunca credita: o App reconfere pela leitura normal.
assert.match(app, /subscribePanelEvents\(profile\.uid/);
assert.match(app, /redeemPendingGrants\(profile\.uid\)/);
assert.match(app, /getBanStatusResult\(profile\.uid\)/);
// Polling curto de reserva (15 s), não mais 60 s.
assert.match(app, /\}, 15_000\);/);
assert.doesNotMatch(app, /kick em até ~1 minuto/);
// Celebração ao receber cristais do painel e do convite. Fase A
// (30/12): painel celebra pela detecção no extrato (celebrate),
// não só pelo resgate de pendentes — conta migrada já creditou.
assert.match(app, /detectNewPanelRewards\(/);
assert.match(app, /if \(celebrate > 0\)/);
assert.match(app, /makeCelebration\(\s*'crystal'/);
assert.match(admin, /crystals \+= credited/); // só o que entrou de verdade (teto da carteira)
assert.match(admin, /return \{ labels: received, crystals, serverCrystals, localCrystals \}/);
// 050 histórica (publication) + rollback, sem replica identity
// full; a parte profiles dela é superada pela 087 acima, e
// admin_grants continua na publication.
assert.match(migration, /alter publication supabase_realtime add table public\.profiles/);
assert.match(migration, /alter publication supabase_realtime add table public\.admin_grants/);
assert.doesNotMatch(migration, /replica identity full;/);
assert.match(rollback, /alter publication supabase_realtime drop table public\.profiles/);
assert.match(rollback, /alter publication supabase_realtime drop table public\.admin_grants/);

/* 7) Cadastro rápido, sem quebrar termos/18+/pet/gênero travado. */
// Foto em segundo plano: avanço não espera upload em nenhuma tela.
assert.match(registration, /export function usePhotoUpload/);
assert.doesNotMatch(auth, /Espera a foto terminar de enviar/);
assert.doesNotMatch(complete, /Espera a foto terminar de enviar/);
assert.doesNotMatch(auth, /disabled=\{busy \|\| photoUploading\}/);
assert.doesNotMatch(complete, /disabled=\{busy \|\| photoUploading\}/);
assert.match(auth, /onLatePhoto/);
assert.match(complete, /onLatePhoto/);
// Sem tela extra de nome no login social local.
assert.doesNotMatch(auth, /socialName/);
// Interesses opcionais; essencial primeiro; opcional recolhido.
assert.doesNotMatch(auth, /Escolha pelo menos um interesse/);
assert.match(auth, /OptionalSection/);
assert.match(complete, /OptionalSection/);
// Termos: aceite explícito continua obrigatório no cadastro e entra
// na tela de completar (Google), sem tela de aceite separada depois.
assert.match(auth, /checkbox-accept-terms/);
assert.match(complete, /requireTermsAcceptance/);
assert.match(app, /requireTermsAcceptance=\{needsTermsAcceptance\(profile\.uid\)\}/);
assert.match(registration, /Declaro que tenho 18 anos ou mais/);
// 18+ e gênero travado intactos.
assert.match(auth, /O Fallou é só para maiores de 18 anos/);
assert.match(complete, /gender: \(profile\.gender \?\? gender\) as Gender/);
assert.match(complete, /disabled=\{genderLocked\}/);
// Pet continua obrigatório depois do cadastro (teste pré-carregado).
assert.match(app, /if \(!profile\.petId\)/);
assert.match(auth, /import\('\.\/PersonalityTest'\)/);

/* 9) Performance: lazy do que não é a primeira tela. */
assert.match(app, /const Planet = lazy/);
assert.match(app, /const Celebration = lazy/);
assert.doesNotMatch(app, /CallOverlay/, 'sem overlay de chamada');
assert.match(auth, /const PersonalityTest = lazy/);
// Texto legal fora do chunk do cadastro (só ao tocar em ler).
assert.doesNotMatch(auth, /import \{ PRIVACY_DOC, TERMS_DOC \}/);
assert.match(registration, /await import\('\.\.\/lib\/legal'\)/);
// Busca repetida cortada: sync completa de perfil não roda todo minuto.
assert.match(app, /ticks % 5 === 0/);

console.log('cadastro-realtime-perf.test.mjs OK');
