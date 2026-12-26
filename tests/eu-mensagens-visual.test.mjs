// Camada visual Eu+Mensagens (combinado A): CSS dedicado importado,
// casa do pet com palco grande, sem laranja, selo dono 30/24 sem
// duplicar, filtro compacto sem perder Amigos/Oficial, oficial com
// foto do pet e presente honesto (sem débito no privado ainda).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/eu-mensagens.css');
const main = read('src/main.tsx');
const eu = read('src/components/EuTab.tsx');
const msg = read('src/components/Mensagem.tsx');
const seal = read('src/components/SealBadge.tsx');
const panels = read('src/components/EuPanels.tsx');

assert.match(main, /import '\.\/eu-mensagens\.css'/, 'CSS dedicado importado');
for (const cls of ['.em-casa', '.em-palco', '.em-pet-palco', '.em-card', '.em-filtro', '.em-oficial-card', '.em-presente-btn']) {
  assert.ok(css.includes(cls), `classe dedicada ${cls}`);
}
assert.doesNotMatch(css + eu + msg, /orange|#f97316|#fb923c|#ea580c|245, 158, 11|#f2d492|#c9a227/i, 'sem laranja/dourado-âmbar na camada');
assert.doesNotMatch(eu, /fallou-featured|tab-card/, 'Eu sem destaque laranja nem tab-card reciclado');
assert.doesNotMatch(msg, /tab-row/, 'Mensagens sem linha reciclada');

// Casa do pet: palco com pet grande anfitrião, só o próprio pet.
assert.match(eu, /className="em-casa"/);
assert.match(eu, /className="em-palco"/);
assert.match(eu, /<Pet size=\{132\} \/>/, 'pet grande no palco (não 68px)');
assert.doesNotMatch(eu, /<Pet size=\{68\}/);
assert.match(eu, /Estúdio do Pet/);
// Gabriel 2026-12-17: sem descrição longa no Eu toda vez que abre.
assert.doesNotMatch(eu, /Sua casa está pronta|Toque no seu nome ou na foto|em-balao/, 'balão de descrição longa fora do Eu');
assert.doesNotMatch(css, /\.em-balao/, 'CSS do balão removido');
// Gabriel 2026-12-17: Eu sem fileira de amigos/seguidores; loja do
// pet com Abrir loja fica; check-in de Hoje faz check-in sem abrir
// a carteira (carteira separada continua).
assert.doesNotMatch(eu, /label: 'Amigos'|label: 'Seguindo'|label: 'Seguidores'|eu-stat-/, 'sem amigos/seguidores no Eu');
assert.match(eu, /data-testid="eu-pet-shop"[^>]*>Abrir loja</, 'Abrir loja do pet mantido');
assert.match(eu, /data-testid="eu-checkin-card"/, 'cartão de check-in no Hoje');
assert.match(eu, /performCheckin\(profile\.uid\)/, 'check-in direto no Eu');
assert.doesNotMatch(eu, /onClick=\{\(\) => setPanel\('wallet'\)\} className="em-card min-h-11 p-3/, 'check-in não abre carteira');
assert.match(eu, /data-testid="eu-wallet-card"/, 'carteira separada mantida');
// Atalhos moldura/mochila visíveis acima; minha sala com quem está
// nela e família logo depois; baú do convite mantido.
const order = ['eu-pet-shop', 'Prateleira do pet', '>Atalhos<', 'eu-room-occupants', 'eu-family-card', 'Minha carteira', 'eu-checkin-card', 'eu-invite-earn-card'];
for (let i = 1; i < order.length; i++) {
  assert.ok(eu.indexOf(order[i - 1]) < eu.indexOf(order[i]), `ordem Eu: ${order[i - 1]} antes de ${order[i]}`);
}
assert.match(eu, /listRoomOccupants\(myRoom\.dbId\)/, 'ocupantes reais da minha sala');
assert.match(eu, /Na sala agora/, 'quem está na sala visível no Eu');
// Funções preservadas.
for (const t of ['eu-wallet-card', 'eu-backpack-card', 'eu-pet-shop', 'eu-settings-btn']) {
  assert.ok(eu.includes(`data-testid="${t}"`) || eu.includes(`testId: '${t}'`), `função ${t} preservada`);
}
for (const label of ['SVIP', 'Aristocracia', 'CP']) assert.ok(eu.includes(`label: '${label}'`), `${label} preservado`);
// Dedupe: Minha sala/Família/Loja têm UMA entrada cada (cartão
// próprio); atalhos Molduras/Mochila e check-in continuam.
for (const label of ['Minha sala', 'Família', 'Loja']) {
  assert.doesNotMatch(eu, new RegExp(`label: '${label}'`), `${label} sem atalho duplicado na grade`);
}
assert.equal([...eu.matchAll(/data-testid="eu-pet-shop"/g)].length, 1, 'uma Loja do Pet só');
assert.equal([...eu.matchAll(/data-testid="eu-family-card"/g)].length, 1, 'uma Família só');
assert.equal([...eu.matchAll(/data-testid="eu-room-occupants"/g)].length, 1, 'Minha sala com ocupantes uma vez só');
assert.doesNotMatch(eu, /Entrar agora ·/, 'Hoje sem Minha sala duplicada');
for (const label of ['Mochila', 'Molduras']) {
  assert.ok(eu.includes(`label: '${label}'`), `atalho ${label} mantido`);
}
assert.match(eu, /data-testid="eu-create-room-card"/, 'sem sala: criar continua no cartão Minha sala');

// Selo dono legível 30/24, sem duplicar.
assert.match(seal, /Math\.min\(30, Math\.max\(14/, 'teto do selo sobe para 30');
assert.match(panels, /size=\{n === 1 \? 30 : n <= 3 \? 24 : 20\}/, 'Eu: dono 30');
assert.equal([...eu.matchAll(/<StaffSealLarge uid=\{profile\.uid\}/g)].length, 1, 'um selo só no Eu');
assert.doesNotMatch(eu, /<AdminBadges uid=\{profile\.uid\}/, 'sem selo duplicado ao lado do nome');
assert.match(msg, /place === 'header' \? 24 : 30/, 'Mensagens: dono 30 lista / 24 cabeçalho');

// Filtro compacto: Amigos/Oficial continuam, sem fileira de abas.
assert.match(msg, /className="em-filtro"/);
for (const id of ['all', 'friends', 'official']) assert.ok(msg.includes(`id: '${id}'`), `filtro ${id} mantido`);
assert.match(msg, /aria-pressed=\{tab === t\.id\}/);
assert.doesNotMatch(msg, /ux-snap-x/, 'fileira de abas antiga saiu');

// Oficial: foto é o pet, selo só etiqueta.
assert.match(msg, /OFFICIAL_PET_AVATAR = PET_IMAGES\.carismatico/);
assert.match(msg, /em-oficial-card/);

// Presente real (2026-12-26): botão no composer leva para a sala
// pública da pessoa para presentear lá; sem prévia fantasma.
assert.match(msg, /data-testid="dm-gift-btn"/);
assert.match(msg, /data-testid="dm-gift-join-room"/);
assert.doesNotMatch(msg, /<DmGiftSceneCard/, 'sem prévia fantasma na DM');
assert.match(msg, /Aqui na conversa nada é cobrado/);
assert.doesNotMatch(msg, /sendGiftOnServer/, 'sem débito fingido no privado');

console.log('eu-mensagens-visual: ok');
