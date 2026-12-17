// Perfil alheio privado (Gabriel, 2026-12-17): outro usuário vê só
// foto, nome, Momentos, Seguir e Denunciar, com engrenagem no topo
// para deixar de seguir ou denunciar. Carteira/saldo, presentes,
// família, sala, chips e estatísticas são só do próprio perfil.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const profile = read('src/components/UserProfile.tsx');
const menu = read('src/components/ProfileMenu.tsx');

// Carteira só renderiza no próprio perfil e só abre para o dono.
assert.ok(profile.includes('data-testid="userprofile-wallet-btn"'));
assert.ok(profile.includes('{showWallet && isMe && ('));
assert.ok(!profile.includes('{showWallet && !isMe'));
// Não carrega presentes/sala de outra pessoa.
assert.ok(profile.includes('if (isMe) { void loadGifts(); void loadRoom(); }'));
// Chips, estatísticas e sala só no próprio.
assert.ok(profile.includes('{isMe && (<div className="mt-3 flex flex-wrap'));
assert.ok(profile.includes('{isMe && (<div className="mt-5 grid grid-cols-3'));
assert.ok(profile.includes('{isMe && room ? ('));
// Outro: Seguir + Denunciar visíveis; dono nunca denunciável.
assert.ok(profile.includes('data-testid="userprofile-follow-btn"'));
assert.ok(profile.includes('data-testid="userprofile-report-btn"'));
assert.ok(profile.includes("tier !== 'dono' ? ("));
// Engrenagem no topo do perfil alheio.
assert.ok(profile.includes('<Icon name="settings" size={20} />'));
assert.ok(profile.includes('deixar de seguir ou denunciar'));
// Aba do outro é só Momentos.
assert.ok(profile.includes(": [{ id: 'moments'"));
assert.ok(profile.includes("{!isMe || subTab === 'moments' ? ("));
// Menu da engrenagem: deixar de seguir + denunciar; dono imune.
assert.ok(menu.includes('data-testid="profilemenu-unfollow-btn"'));
assert.ok(menu.includes('Deixar de seguir'));
assert.ok(menu.includes('data-testid="profilemenu-report-btn"'));
assert.ok(menu.includes("{view === 'report' && !isOwner && ("));

console.log('perfil-privacidade-outro ok');
