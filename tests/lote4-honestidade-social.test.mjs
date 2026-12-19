// Lote 4 — honestidade social (correção total 2026-12-16): S4–S11, S15,
// S16, S20, S21, B4/B5/B6. Asserções sobre a camada dona + simulações.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(p, 'utf8');
const social = read('src/lib/social.ts');
const db = read('src/lib/db.ts');
const planet = read('src/components/Planet.tsx');
const invite = read('src/components/InvitePanel.tsx');
const follow = read('src/components/FollowList.tsx');
const notif = read('src/components/NotificationsPanel.tsx');
const push = read('src/lib/push.ts');
const profile = read('src/lib/profile.ts');
const userProfile = read('src/components/UserProfile.tsx');
const presence = read('src/lib/presence.ts');

// S5 excluir conversa: falha anuncia evento visível (tela escuta — trecho lote3)
assert.match(social, /fallou:dm-delete-failed/, 'falha de exclusão anunciada');
assert.strictEqual((social.match(/dm-delete-failed/g) || []).length, 2, 'todas + uma conversa');

// S6 momento vazio recusado na camada dona
assert.match(social, /if \(!text\.trim\(\) && !safeUrl\) throw new Error\('momento-vazio'\)/);
// simulação: só-foto com upload falho = texto vazio + sem imagem -> recusa
assert.strictEqual(!''.trim() && !undefined, true);

// S7 filtro kind antes do limite + S8 momentos do perfil por uid
assert.match(db, /\.or\('kind\.is\.null,kind\.eq\.momento,kind\.eq\.moment'\)[\s\S]{0,200}\.limit\(/, 'filtro dual momento/moment antes do limite (ponte 087)');
assert.match(db, /listVisibleMomentsByUserOnCloud/);
assert.match(userProfile, /listVisibleMomentsByUserOnCloud\(contact\.uid\)/);
const rows = [...Array(100)].map(() => ({ kind: 'story' })).concat([...Array(5)].map(() => ({ kind: 'moment' })));
assert.strictEqual(rows.filter((r) => r.kind !== 'story').slice(0, 100).length, 5, 'feed não é engolido');

// S11 vazios distinguem rede
assert.match(planet, /loadError/, 'Planeta marca falha de rede');
assert.match(planet, /Não consegui carregar o Planeta/);
assert.match(planet, /Não consegui conferir quem está online/);
assert.match(social, /listMomentsResult[\s\S]{0,120}cloudOk/, 'feed expõe cloudOk');
assert.match(userProfile, /momentsError/, 'perfil distingue falha de vazio');

// S4 tick de lido ao vivo
assert.match(db, /event: 'UPDATE'[\s\S]{0,300}direct_messages[\s\S]{0,200}from_uid=eq/, 'assina UPDATE das minhas');
assert.match(db, /fallou:dm-read/);
assert.match(social, /applyDmReadReceipt/);
assert.match(social, /addEventListener\('fallou:dm-read'/);

// S10 contador x lista (final 88: lista corta em 20 com saída real)
assert.match(planet, /planet-hidden-count/);
assert.match(planet, /filteredList\.slice\(0, 20\)/, 'corte da lista é 20');
assert.match(planet, /Mostrando \{showAllPeople \? filteredList\.length : 20\} de \{filteredList\.length\} pessoas neste filtro\./, 'contador bate com o corte');
assert.match(planet, /planet-show-all-people/, 'ver todas: ninguém além dos 20 fica inalcançável');
assert.strictEqual(30 - Array.from({ length: 30 }).slice(0, 20).length, 10, '+10 honesto');

// S15 DM de desconhecido registra contato
assert.match(social, /export function receiveDm[\s\S]{0,900}recordContact\(\{ uid, name: `UID \$\{uid\}`/);
assert.match(social, /getUserProfile\(uid\)/, 'troca pelo perfil real');

// S20 Convide
assert.match(invite, /readyChest/, 'baú pronto mencionado');
assert.match(invite, /pode NÃO contar/, 'link de reserva não promete');
assert.doesNotMatch(invite, /Seu link já pode ser compartilhado/);
assert.match(invite, /clearPendingInviteCode\(\); onSkip\(\)/, '"Já tenho conta" limpa pendente');

// S16 FollowList extras
assert.match(follow, /\.catch\(\(\) => \{[\s\S]{0,200}setSearchError\(true\)/, 'busca com catch');
assert.match(follow, /c\.xp == null \? null : levelFromXp/, 'sem nível inventado');
assert.match(follow, /if \(toggling\) return/, 'trava toque duplo');
assert.match(social, /if \(isFollowing\(c\.uid\)\) return; \/\/ já segue: sem push repetido/);
assert.match(follow, /Seguindo · \$\{follows\.following\.length\}/, 'título = lista');

// S21 push bloqueado + spam + painel sem toque morto
assert.match(push, /isBlockedByCloud\(targetUid, myUid\)/, 'quem me bloqueou não recebe push');
assert.match(push, /pushThrottled/);
assert.match(push, /10 \* 60_000/, 'entrou na sala 1x/10min');
assert.doesNotMatch(notif, /disabled=\{!prefs\.enabled \|\| busy\}/, 'chave por tipo responde');
assert.match(notif, /o teste não ativa nada sozinho/);

// B4 ocultar idade verificado; B6 idade pronta, nunca age crua
// (ponte 087): profiles_public.age_years (hide_age na view e
// reconferido) primeiro, profile_public_age de reserva e
// my_cloud_profile.age só no próprio perfil da sessão. A coluna
// age crua saiu do grant e do PROFILE_COLUMNS — ler row.age de
// terceiro aqui seria permission denied / vazamento, não reserva.
assert.match(db, /a nuvem não confirmou a privacidade da idade/);
assert.match(db, /select\('hide_age'\)/, 'lê de volta hide_age');
const getProfileSlice = db.slice(
  db.indexOf('export async function getProfileOnCloud'),
  db.indexOf('export async function getProfilesOnCloud'),
);
assert.ok(getProfileSlice.length > 0, 'getProfileOnCloud presente');
assert.match(getProfileSlice, /publicAgeYears\(\[Number\(uid\)\]\)/,
  'idade pública vem de profiles_public.age_years');
assert.match(db, /\.from\('profiles_public'\)\s*\.select\('uid,age_years,hide_age'\)/,
  'view pública entrega age_years, não age/birth_date crus');
assert.match(db, /if \(row\.hide_age === true\) continue;/,
  'hide_age reconferido mesmo com a view zerando');
assert.match(getProfileSlice,
  /ageRpc = await sb\.rpc\('profile_public_age', \{ p_uid: Number\(uid\) \}\)/,
  'profile_public_age é a reserva, depois da view');
assert.ok(
  getProfileSlice.indexOf('publicAgeYears') <
    getProfileSlice.indexOf('profile_public_age') &&
  getProfileSlice.indexOf('profile_public_age') <
    getProfileSlice.indexOf('myCloudProfileDetail'),
  'ordem da idade: age_years -> profile_public_age -> próprio');
assert.match(getProfileSlice,
  /sessionActorUid\(\) === String\(uid\)[\s\S]*?mine\.value\.age/,
  'my_cloud_profile.age só quando é o próprio perfil');
assert.doesNotMatch(getProfileSlice, /typeof row\.age\b/,
  'sem reserva em age crua de terceiro (contrato 087)');
for (const cols of db.matchAll(/const PROFILE_COLUMNS(?:_PRE087|_LEGACY)? =\s*'([^']*)';/g)) {
  assert.doesNotMatch(cols[1], /(^|,)age(,|$)/,
    'PROFILE_COLUMNS sem age crua');
  assert.doesNotMatch(
    cols[1],
    /panel_revoked_by|panel_revoked_reason|ban_reason|banned_by|ban_protocol|photo_removed_by/,
    'PROFILE_COLUMNS sem panel/ban/photo by/reason',
  );
}

// B5 foto removida não volta + país com bandeirinha + presença honesta
assert.match(profile, /markPhotoRemovedLocally/);
assert.match(profile, /isPhotoRemovedLocally/);
assert.match(profile, /forgetAvatarHistory\(\[old\.avatarUrl\]\)/, 'removida fora do histórico');
// Bandeira desenhada em vetor 4:3 (Rota A, Gabriel 2026-12-16):
// emoji saiu — no Windows ele virava só as letras "BR".
assert.doesNotMatch(profile, /🇧🇷/, 'sem emoji de bandeira no perfil');
assert.match(userProfile, /import \{ CountryFlag \} from '.\/CountryFlag';/, 'perfil importa a bandeirinha desenhada');
assert.match(presence, /visto há/);
assert.doesNotMatch(presence, /online há/);

console.log('lote4-honestidade-social OK');
