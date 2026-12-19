// Perfil de outra pessoa (Gabriel, 2026-12-17, correção do
// bloqueador): mostra capa blur, pet, bio, Momentos, medalhas,
// presentes recentes, conquistas e sala se tiver — sem carteira,
// sem cor do avatar, sem tags, sem seguidores/seguindo e sem
// primeiros passos. Família alheia não aparece: ela é só local,
// sem fonte na nuvem, e nome sem fonte seria inventado.
// Seguir/Denunciar visíveis
// e engrenagem no topo (deixar de seguir/denunciar); UID 1 é o dono
// e nunca é denunciável/bloqueável.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const profile = read('src/components/UserProfile.tsx');
const menu = read('src/components/ProfileMenu.tsx');
const social = read('src/lib/social.ts');
const css = read('src/perfil-palco.css');

// Carteira não aparece no perfil de ninguém — só na aba Eu.
assert.ok(!profile.includes('data-testid="userprofile-wallet-btn"'));
assert.ok(!profile.includes('WalletPanel'));
assert.ok(!profile.includes('showWallet'));
// Sem cor do avatar nem tags no perfil alheio.
assert.ok(!profile.includes('Cor do avatar'));
assert.ok(!profile.includes('Adicionar tag'));
assert.ok(profile.includes("{isMe && staffTag && tier === 'comum' && ("), 'tag só no próprio perfil');
assert.ok(profile.includes("canPickTag = isMe && person.uid === '1'"), 'escolher tag só UID 1 no próprio');

// Carrega presentes e sala de outra pessoa também (não só isMe).
assert.ok(profile.includes('void loadGifts(); void loadRoom();'));
assert.ok(!profile.includes('if (isMe) { void loadGifts(); void loadRoom(); }'));
// Sala privada de outra pessoa continua sem vazar.
assert.ok(profile.includes('cloud.isPrivate && !isMe'));

// Capa blur + véu para qualquer perfil que tenha capa.
assert.ok(profile.includes('data-testid="userprofile-cover-blur"'));
assert.ok(profile.includes('{((isMe && coverPreview) || cover) && ('));
assert.match(css, /\.perfil-palco-capa \{[^}]*blur\(18px\)/, 'capa desfocada');
// Pet e presença no palco também no alheio.
assert.ok(profile.includes('{petDef && ('));
assert.ok(profile.includes('{presenceView && ('));
// Bio, chips e estatísticas visíveis no alheio.
assert.ok(profile.includes('{person.bio?.trim() ? ('));
assert.ok(profile.includes('data-testid="userprofile-chips"'));
assert.ok(!profile.includes('{isMe && (<div className="mt-3 flex flex-wrap'));
assert.ok(profile.includes('data-testid="userprofile-stats"'));
// Sala se tiver, com Entrar pelo portão.
assert.ok(profile.includes('{room ? ('));
assert.ok(profile.includes('data-testid="userprofile-room-card"'));
assert.ok(!profile.includes('{isMe && room ? ('));
// Abas Perfil/Momentos para os dois; conteúdo pela aba, não por isMe.
assert.ok(profile.includes("{ id: 'profile', label: 'Perfil' }"));
assert.ok(profile.includes("{ id: 'moments', label: `Momentos · ${moments.length}` }"));
assert.ok(profile.includes("{subTab === 'moments' ? ("));
assert.ok(!profile.includes("{!isMe || subTab === 'moments' ? ("));
// Conquistas, momentos, presentes recentes, família (só própria), medalhas.
for (const id of [
  'userprofile-conquistas',
  'userprofile-moments-preview',
  'userprofile-recent-gifts',
  'userprofile-family',
  'userprofile-medals',
]) assert.ok(profile.includes(`data-testid="${id}"`), id);
assert.ok(profile.includes('{family && ('), 'família só se tiver');
assert.ok(
  profile.includes('const family = isMe ? loadFamily() : null;'),
  'família só a própria (local); alheia sem fonte não é inventada',
);
assert.ok(!profile.includes('person.familyName'), 'sem familyName inventado no perfil');
assert.ok(!social.includes('familyName'), 'sem campo familyName sem fonte no contato');
// Alheio sem seguidores/seguindo/primeiros passos; próprio mantém.
assert.ok(profile.includes('{isMe && (\n            <>'), 'seguidores/seguindo só no próprio');
assert.ok(
  profile.includes("isMe ? 'grid-cols-3' : 'grid-cols-1'"),
  'alheio fica só com o cartão de Presentes',
);
assert.match(profile, /const isNovato =\s+isMe &&/, 'primeiros passos só no próprio');
assert.ok(profile.includes('isMe\n        ? getFollowCounts'), 'contagens nem buscadas no alheio');

// Outro: Seguir + Denunciar visíveis; dono nunca denunciável.
assert.ok(profile.includes('data-testid="userprofile-follow-btn"'));
assert.ok(profile.includes('data-testid="userprofile-report-btn"'));
assert.ok(profile.includes("tier !== 'dono' ? ("));
assert.ok(profile.includes('CEO · DONO DO FALLOU'), 'UID 1 dono identificado');
// Kebab (3 pontinhos) no topo do perfil alheio.
assert.ok(profile.includes('testId="userprofile-menu-btn"')) // kebab do perfil (2026-12-19);
assert.ok(profile.includes('deixar de seguir, apelido, compartilhar, copiar UID, denunciar ou bloquear'));
// Menu do kebab: deixar de seguir + denunciar; dono imune.
assert.ok(menu.includes("testId: 'profilemenu-unfollow-btn'"));
assert.ok(menu.includes('Deixar de seguir'));
assert.ok(menu.includes("testId: 'profilemenu-report-btn'"));
assert.ok(menu.includes("{view === 'report' && !isOwner && ("));
assert.ok(menu.includes('hidden: !security.block'), 'bloquear some para o UID 1');

console.log('perfil-privacidade-outro ok');
