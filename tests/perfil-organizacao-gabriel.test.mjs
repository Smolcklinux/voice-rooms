// Perfil organizado (Gabriel, 2026-12-17): sem carteira no perfil
// (só no Eu), compartilhar fica, progresso dentro do nível,
// conquistas/momentos com ícone, presentes recebidos recentes,
// família só se tiver, medalhas mais abaixo, sem cor do avatar
// nem adicionar tags.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const profile = read('src/components/UserProfile.tsx');
const eu = read('src/components/EuTab.tsx');
const picker = read('src/components/AvatarPicker.tsx');

// Carteira só no Eu; compartilhar mantido no perfil.
assert.ok(!profile.includes('userprofile-wallet-btn'));
assert.ok(!profile.includes('WalletPanel'));
assert.ok(profile.includes('Compartilhar'));
assert.ok(eu.includes('data-testid="eu-wallet-card"'));
assert.ok(eu.includes('<WalletPanel'));

// Progresso dentro do nível: sem título solto e sem chips de nível no topo.
assert.ok(!profile.includes('Progresso no Fallou'));
assert.ok(profile.includes('data-testid="userprofile-level-card"'));
assert.ok(profile.includes('Nível Social'));
const levelAt = profile.indexOf('data-testid="userprofile-level-card"');
const firstStepsAt = profile.indexOf('data-testid="userprofile-first-steps"');
const conquistasAt = profile.indexOf('data-testid="userprofile-conquistas"');
assert.ok(levelAt < firstStepsAt && firstStepsAt < conquistasAt, 'primeiros passos dentro do nível');

// Ordem de baixo: conquistas/momentos, presentes recentes, família, medalhas.
const momentsAt = profile.indexOf('data-testid="userprofile-moments-preview"');
const recentAt = profile.indexOf('data-testid="userprofile-recent-gifts"');
const familyAt = profile.indexOf('data-testid="userprofile-family"');
const medalsAt = profile.indexOf('data-testid="userprofile-medals"');
assert.ok(conquistasAt < momentsAt && momentsAt < recentAt, 'conquistas e momentos antes dos presentes recentes');
assert.ok(recentAt < familyAt && familyAt < medalsAt, 'medalhas mais abaixo');
assert.ok(profile.includes('<Icon name="trophy"'), 'ícone nas conquistas');
assert.ok(profile.includes('Presentes recebidos recentes'));
assert.ok(profile.includes('recentGifts'));
assert.ok(profile.includes('{family && ('), 'família só se tiver (própria, local)');
assert.ok(!profile.includes('Criar minha família'), 'sem família não mostra cartão vazio no perfil');

// Sem cor do avatar nem adicionar tags.
assert.ok(!profile.includes('Cor do avatar'));
assert.ok(!profile.includes('Adicionar tag'));
assert.ok(!profile.includes('>Tags<'));
assert.ok(!picker.includes('AVATAR_COLORS'));
assert.ok(!picker.includes('Selo com inicial'));

console.log('perfil-organizacao-gabriel ok');
