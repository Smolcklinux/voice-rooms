// Regressão CONTA/PERFIL/PET/MOLDURA (2026-12-14): conta de e-mail sem
// duplicidade entre aparelhos, recuperação de senha, cadastro completo
// na nuvem, pet/moldura por conta e sem dado sensível de terceiros.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const auth = read('src/lib/auth.ts');
const db = read('src/lib/db.ts');
const store = read('src/lib/store.ts');
const screen = read('src/components/AuthScreen.tsx');
const complete = read('src/components/CompleteProfile.tsx');
const pet = read('src/components/Pet.tsx');
const studio = read('src/components/PetStudio.tsx');
const app = read('src/App.tsx');
const euPanels = read('src/components/EuPanels.tsx');
const accessories = read('src/components/AccessoriesPanel.tsx');
const invite = read('src/lib/invite.ts');
const personality = read('src/components/PersonalityTest.tsx');

// Conta e-mail: Auth real primeiro, sem duplicar UID, toque duplo
assert.match(auth, /loginWithEmail/, 'login por e-mail via Supabase Auth');
assert.match(auth, /signInWithPassword/, 'signIn real no Auth');
assert.match(auth, /restoreEmailAccountFromCloud/, 'outro aparelho restaura o mesmo UID');
assert.match(auth, /getOwnCloudProfile/, 'perfil próprio completo da nuvem');
assert.match(auth, /createEmailInFlight/, 'toque duplo reaproveita a mesma criação');
assert.match(auth, /Auth PRIMEIRO, antes de alocar UID/, 'cadastro duplicado recusado antes do UID');
assert.match(auth, /identities\.length === 0/, 'e-mail já cadastrado detectado (anti-enumeração)');
assert.match(auth, /email-already-registered/, 'erro visível de e-mail já cadastrado');
assert.match(auth, /savePendingRegistration/, 'confirmação pendente guarda cadastro sem senha');
assert.doesNotMatch(auth, /savePendingRegistration\([^)]*password/, 'cadastro pendente sem senha');
assert.match(screen, /beginBusy/, 'trava de toque duplo na tela de acesso');

// Esqueci minha senha funcional + confirmação
assert.match(auth, /resetPasswordForEmail/, 'link de recuperação do Auth');
assert.match(auth, /updatePasswordAfterRecovery/, 'troca de senha na volta do link');
assert.match(auth, /resendConfirmationEmail/, 'reenvio de confirmação');
assert.match(screen, /link-forgot-password/, 'botão Esqueci minha senha');
assert.match(screen, /btn-forgot-send/, 'enviar link de recuperação');
assert.match(screen, /btn-reset-save/, 'salvar senha nova');
assert.match(screen, /PASSWORD_RECOVERY/, 'evento de recuperação ouvido');
assert.match(screen, /btn-resend-confirmation/, 'reenviar confirmação na tela');
assert.match(auth, /linkAuthIdDetailed/, 'vínculo de sessão com erro detalhado');
assert.match(auth, /authWarning/, 'falha de vínculo não é silenciosa');

// Cadastro por e-mail sobe pet/bio/país/nascimento/idade igual Google
for (const field of ['petId: account.profile.petId', 'birthDate: account.profile.birthDate',
  'country: account.profile.country', 'bio: account.profile.bio',
  'age: account.profile.age ?? ageFromBirthDate']) {
  assert.ok(auth.includes(field), `sync do cadastro sobe ${field}`);
}
assert.match(db, /reg\.pet_id = input\.petId/, 'ensureProfile grava pet');
assert.match(db, /reg\.birth_date = input\.birthDate/, 'ensureProfile grava nascimento do próprio');

// Google incompleto não aparece para outros; convite só após aceite
assert.match(db, /isCompleteCloudProfile/, 'completude do cadastro conferida');
assert.match(db, /terms_accepted_at/, 'termos entram na completude');
assert.match(db, /recent\.filter\(isPublicCloudProfile\)/, 'Novatos só com cadastro completo');
assert.match(db, /found\.filter\(isPublicCloudProfile\)/, 'busca só com cadastro completo');
assert.match(db, /!isPublicCloudProfile\(c\)\) continue/, 'Planeta só com cadastro completo');
assert.match(auth, /Cadastro incompleto não cria linha na nuvem/, 'Google incompleto sem linha na nuvem');
assert.match(auth, /appMeta\.provider !== 'google'/, 'sessão de e-mail não é confundida com Google');
assert.match(app, /needsTermsAcceptance\(profile\.uid\)\) return;/, 'convite só depois dos termos');
assert.match(app, /profile\.age \?\? 0\) < 18/, 'convite só 18+');
assert.match(app, /clearPendingInviteCode\(\)/, 'conta antiga não consome convite guardado');

// Pet vestido por conta, sem vazar entre contas
for (const key of ['myPet', 'petDisplay', 'petAura', 'inviteStarUntil']) {
  assert.ok(store.includes(`KEYS.${key}`), `chave ${key} no store`);
}
assert.match(store, /KEYS\.myPet,\n  KEYS\.petDisplay/, 'chaves do pet com escopo por conta');
assert.match(pet, /store\.getJson[\s\S]{0,80}KEYS\.accessories/, 'pet vestido lido da mochila desta conta');
assert.doesNotMatch(pet, /localStorage\.getItem\('fallou\.(myPet|petDisplay|petAura|social)/, 'Pet sem chave global');
assert.match(studio, /store\.setString\(KEYS\.petDisplay/, 'Estúdio grava display por conta');
assert.match(studio, /store\.setString\(KEYS\.petAura/, 'Estúdio grava aura por conta');
assert.match(app, /store\.setString\(KEYS\.myPet/, 'App grava pet por conta');
assert.doesNotMatch(app, /localStorage\.setItem\('fallou\.myPet'/, 'App sem pet global');
assert.match(invite, /KEYS\.inviteStarUntil/, 'selo Fallou Star por conta');

// Moldura/balão não apagados ao editar perfil; loja sincroniza
assert.doesNotMatch(db, /await syncEquippedLook\(profile\.uid, profile\.frameId, profile\.bubbleId\)/,
  'sync de perfil não apaga moldura/balão com undefined');
assert.match(db, /APAGAVA moldura\/balão da nuvem/, 'causa raiz documentada');
assert.match(db, /if \(profile\.petId !== undefined\) reg\.pet_id/, 'editar perfil não apaga pet');
assert.match(db, /if \(profile\.hideAge !== undefined\) reg\.hide_age/, 'alternar idade não apaga o resto');
assert.match(euPanels, /syncEquippedLook\(profile\.uid/, 'loja sincroniza moldura/balão');
assert.match(euPanels, /syncPetLook\(/, 'loja sincroniza pet vestido');
assert.match(accessories, /syncPetLook\(/, 'mochila sincroniza pet vestido');

// Cliente não busca email/birth_date de terceiros
assert.doesNotMatch(db, /'uid,email,display_name/, 'PROFILE_COLUMNS sem email');
assert.doesNotMatch(db, /pet_id,birth_date,country/, 'perfil de terceiro sem birth_date');
assert.match(db, /hasEmail: row\.provider/, 'painel usa hasEmail sem endereço');
assert.match(db, /Sem birth_date de terceiros/, 'idade pronta sem data de nascimento');

// Gênero travado, foto NÃO trava avanço (2026-12-15), voltar no teste
assert.match(complete, /genderLocked/, 'gênero travado no CompleteProfile');
assert.match(complete, /disabled=\{genderLocked\}/, 'picker de gênero desabilitado quando travado');
assert.match(complete, /gender: \(profile\.gender \?\? gender\) as Gender/, 'salvar nunca troca gênero travado');
assert.match(auth, /gender: normalizeGender\(current\.profile\.gender \?\? profile\.gender\)/, 'gravação da conta trava o gênero (normalizado, ponte 087)');
assert.doesNotMatch(screen, /Espera a foto terminar/, 'foto enviando não trava cadastro');
assert.doesNotMatch(complete, /Espera a foto terminar/, 'foto enviando não trava completar cadastro');
assert.match(screen, /onLatePhoto/, 'foto tardia entra depois, sem segurar a entrada');
assert.match(complete, /onLatePhoto/, 'foto tardia no completar cadastro');
assert.match(personality, /personality-back/, 'teste de personalidade tem voltar');
assert.match(screen, /onBack=\{\(\) => setStep\('onboarding'\)\}/, 'voltar do teste retorna ao cadastro');

// UID 1 intocável e Apple futuro
assert.doesNotMatch(auth, /uid !== '1' &&\s*\(account\.profile\.name/, 'UID 1 sem isenção da trava de incompleto (2026-12-17)');
assert.match(db, /uidNum >= 1 && uidNum <= 50\) return true/, 'administração não some das listas');
assert.doesNotMatch(screen + complete, /épico|raro|lendário/i, 'sem raridade na interface');

console.log('account-profile-pet: ok');
