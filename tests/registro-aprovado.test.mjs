// Registro aprovado por Gabriel em 2026-12-16 22:24 (-03):
// modelo refinado 3 + bandeiras Rota A. Só a bio é opcional.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const auth = read('src/components/AuthScreen.tsx');
const complete = read('src/components/CompleteProfile.tsx');
const registration = read('src/components/registration.tsx');
const flag = read('src/components/CountryFlag.tsx');
const countries = read('src/lib/countries.ts');
const personality = read('src/lib/personality.ts');
const profile = read('src/lib/profile.ts');
const userProfile = read('src/components/UserProfile.tsx');
const avatarPicker = read('src/components/AvatarPicker.tsx');
const css = read('src/index.css');
const m061 = read('supabase/migrations/061_cadastro_rpc_uids_aposentados.sql');

/* 1) Só a bio opcional; erro nomeando o que falta. */
for (const label of ['nome', 'data de nascimento (18+)', 'gênero', 'país', 'foto', 'aceite dos termos']) {
  assert.ok(registration.includes(`'${label}'`), `missing nomeia: ${label}`);
}
assert.match(registration, /Só a bio é opcional/);
assert.match(auth, /registrationMissing\(/);
assert.match(complete, /registrationMissing\(/);
assert.match(auth, /missingMessage\(missing\)/);
assert.match(complete, /missingMessage\(missing\)/);
assert.match(auth, /<OptionalSection title="Bio \(único opcional\)">/);
assert.match(complete, /<OptionalSection title="Bio \(único opcional\)">/);
assert.doesNotMatch(auth, /Interesses \(opcional\)/, 'interesses não são opcionais no cadastro');
assert.doesNotMatch(auth + complete, />\s*Pular foto|continuar sem foto/i, 'sem botão de pular foto');
assert.doesNotMatch(complete, /Remover foto/, 'CompleteProfile não remove para ficar sem foto');
assert.doesNotMatch(avatarPicker, /Remover foto/, 'perfil não remove para ficar sem foto');

/* 2) Data só em seletores dia/mês/ano, 18+ pela data inteira. */
assert.doesNotMatch(auth + complete, /type="date"/, 'sem campo livre de data');
assert.match(auth, /<BirthDatePicker/);
assert.match(complete, /<BirthDatePicker/);
for (const part of ['day', 'month', 'year']) {
  assert.ok(registration.includes(`'${part}'`), `seletor ${part}`);
}
assert.match(registration, /data-testid=\{`\$\{testPrefix\}-day-\$\{d\}`\}/, 'grade de dias tocável');
assert.match(registration, /MONTHS\.map/, 'grade de meses tocável');
assert.match(registration, /currentYear - i/, 'lista de anos tocável');
assert.match(registration, /age >= 18/, '18+ pela data inteira');
assert.match(registration, /Ocultar idade/, 'opção de ocultar idade');
assert.match(personality, /birthDateProblem/, 'validação de calendário existente reusada');

/* 3) Foto obrigatória: galeria/câmera, enquadramento/zoom, Google. */
assert.match(registration, /capture="environment"/, 'câmera');
assert.match(registration, /accept="image\/\*"/, 'galeria');
assert.match(registration, /Enquadre sua foto/);
assert.match(registration, /Confirmar foto/);
assert.match(registration, /Refazer/);
assert.match(registration, /type="range"/, 'zoom acessível como slider');
assert.match(registration, /canvas\.width = 512/, 'recorte final 512x512');
assert.match(registration, /Foto do Google/);
assert.match(registration, /Manter foto do Google/);
assert.match(complete, /googlePhoto=\{googlePhoto\}/);
assert.match(complete, /Sua conta Google não trouxe foto/);
assert.match(auth, /Se sua conta tiver foto, ela já entra no cadastro — e você pode trocar/);
assert.match(registration, /Sua foto atual continua valendo/, 'troca que falha mantém a atual');
assert.match(auth, /if \(!photoUrl\) \{/, 'conta não nasce sem foto confirmada');
assert.match(complete, /const pending = photo\.pendingPhoto\(\)/, 'perfil espera o upload');

/* 4) País obrigatório, bandeira desenhada 4:3, lista buscável. */
const countryNames = [...personality.matchAll(/export const COUNTRIES = \[([\s\S]*?)\];/g)][0][1]
  .match(/'[^']+'/g)
  .map((s) => s.slice(1, -1));
assert.equal(countryNames.length, 27, 'lista fechada com 27 países');
for (const name of countryNames) {
  assert.ok(countries.includes(name), `countries.ts cobre ${name}`);
  assert.ok(m061.includes(name), `whitelist da 061 cobre ${name}`);
}
for (const code of ['BR', 'PT', 'AO', 'MZ', 'AR', 'BO', 'CL', 'CO', 'EC', 'ES', 'US', 'FR', 'IT', 'JP', 'MX', 'PY', 'PE', 'GB', 'UY', 'VE', 'DE', 'CA', 'CV', 'GW', 'ST', 'TL']) {
  assert.ok(flag.includes(`case '${code}':`), `bandeira desenhada ${code}`);
  assert.ok(countries.includes(`code: '${code}'`), `código ${code}`);
}
assert.match(flag, /viewBox="0 0 40 30"/, 'vetor 4:3');
assert.match(flag, /preserveAspectRatio="none"/, 'preenche o chip inteiro');
assert.doesNotMatch(flag, /🇧🇷|🇵🇹/, 'sem emoji de bandeira');
assert.match(registration, /country-search/, 'busca de países');
assert.match(registration, /Sugeridos para você/);
assert.match(registration, /código do país \+/, 'cartão com código + DDI');
assert.match(registration, /Nenhum país encontrado/, 'busca vazia desenhada');
assert.match(registration, /<CountryFlag country=\{c\.name\} size=\{48\} \/>/, 'lista 48x36');
assert.match(registration, /<CountryFlag country=\{selected\.name\} size=\{40\} \/>/, 'campo 40x30');
assert.match(userProfile, /import \{ CountryFlag \} from '.\/CountryFlag';/, 'perfil usa a bandeira desenhada (render do chip é da frente do perfil)');
assert.match(countries, /SUGGESTED_COUNTRIES = \['Brasil', 'Portugal', 'Angola', 'Moçambique', 'Estados Unidos'\]/);

/* 5) Chuva dos 6 pets: teto 14, só transform/opacity, pausas. */
const rainBlock = registration.slice(registration.indexOf('const RAIN'), registration.indexOf('];', registration.indexOf('const RAIN')));
assert.equal((rainBlock.match(/pet: '/g) ?? []).length, 14, 'teto de 14 elementos');
for (const pet of ['astuto', 'carismatico', 'apaixonado', 'energetico', 'misterioso', 'ousado']) {
  assert.ok(rainBlock.includes(`pet: '${pet}'`), `pet oficial na chuva: ${pet}`);
}
assert.match(registration, /aria-hidden="true" data-testid="pet-rain"/);
assert.match(css, /\.pet-rain \{[^}]*pointer-events: none/);
assert.match(css, /@keyframes pet-rain-fall/);
const rainKeyframes = css.slice(css.indexOf('@keyframes pet-rain-fall'), css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('@keyframes pet-rain-fall')));
assert.doesNotMatch(rainKeyframes, /filter|blur|box-shadow|width|height|top:|left:/, 'só transform/opacity');
assert.match(css, /\.pet-rain-paused img \{\s*animation-play-state: paused/);
assert.match(registration, /visualViewport/, 'teclado aberto pausa');
assert.match(registration, /visibilitychange/, 'tela oculta pausa');
assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.pet-rain img \{\s*animation: none/, 'movimento reduzido para');
assert.match(auth, /<RegistrationShell/);
assert.match(complete, /<RegistrationShell>/);
assert.match(registration, /bg-panel\/85/, 'folha translúcida, campos opacos');

/* 6) E-mail premium quieto + Google mesmo peso; Apple fora; baú 1x. */
assert.match(auth, /Criar conta com e-mail/);
assert.match(auth, /Continuar com o Google/);
assert.match(auth, /btn-toggle-password/, 'olho de mostrar senha');
assert.match(auth, /password-strength/, 'medidor de força');
assert.match(auth, /Enviamos um link de confirmação/);
// Gabriel 2026-12-25: aviso de teste aprovado, escopado à tela
// google-teste antes do login Google (não na porta/formulário).
assert.match(auth, /google-teste[\s\S]*fase de teste/, 'aviso de teste só na google-teste');
assert.doesNotMatch(auth, /Continuar com Apple|btn-apple/, 'Apple fora das telas');
assert.equal((auth.match(/Baú no fim/g) ?? []).length, 1, 'baú prometido uma vez só');
assert.match(auth, /Já tenho conta · Entrar/);
assert.match(auth, /RegistrationSteps current=\{1\}/);
assert.match(auth, /RegistrationSteps current=\{2\}/);
assert.match(complete, /RegistrationSteps current=\{2\}/);
assert.match(auth, /Descobrir meu pet · 6 perguntas/);

/* 7) Gate de perfil incompleto espelha a completude da 061. */
assert.doesNotMatch(profile, /if \(p\.uid === '1'\) return false/, 'UID 1 completa cadastro como qualquer conta (2026-12-17)');
assert.match(profile, /registrationMissingFields/, 'completude única via registrationDecision');
const decision = read('src/lib/registrationDecision.ts');
assert.match(decision, /isValidCountry\(p\.country\)/, 'país válido na completude única');
assert.match(decision, /if \(!p\.avatarUrl \|\| \(helpers\.isValidPhotoUrl && !helpers\.isValidPhotoUrl\(p\.avatarUrl\)\)\) \{\s*missing\.push\('foto'\);/, 'foto obrigatória e estrita na completude única');
assert.match(decision, /ageFromBirthDate\(p\.birthDate/, 'nascimento 18+ na completude única');
assert.match(m061, /register_profile/, 'RPC da 061 existe local (não aplicada por esta frente)');

console.log('registro-aprovado: OK');
