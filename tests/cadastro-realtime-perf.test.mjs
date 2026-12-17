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

/* 8) Cristais/banimento chegam sozinhos, sem recarregar. */
// Realtime nas duas tabelas, filtrado pelo meu UID, payload mínimo.
assert.match(watch, /table: 'admin_grants'/);
assert.match(watch, /filter: `to_uid=eq\.\$\{numericUid\}`/);
assert.match(watch, /table: 'profiles'/);
assert.match(watch, /filter: `uid=eq\.\$\{numericUid\}`/);
assert.match(watch, /uniqueChannelTopic/);
// Payload nunca credita: o App reconfere pela leitura normal.
assert.match(app, /subscribePanelEvents\(profile\.uid/);
assert.match(app, /redeemPendingGrants\(profile\.uid\)/);
assert.match(app, /getBanStatus\(profile\.uid\)/);
// Polling curto de reserva (15 s), não mais 60 s.
assert.match(app, /\}, 15_000\);/);
assert.doesNotMatch(app, /kick em até ~1 minuto/);
// Celebração ao receber cristais do painel e do convite.
assert.match(app, /received\.crystals > 0/);
assert.match(app, /makeCelebration\(\s*'crystal'/);
assert.match(admin, /crystals \+= credited/); // só o que entrou de verdade (teto da carteira)
assert.match(admin, /return \{ labels: received, crystals \}/);
// Migração preparada (publication) + rollback, sem replica identity full.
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
