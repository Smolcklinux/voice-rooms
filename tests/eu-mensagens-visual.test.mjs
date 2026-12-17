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
for (const cls of ['.em-casa', '.em-palco', '.em-pet-palco', '.em-balao', '.em-card', '.em-filtro', '.em-oficial-card', '.em-presente-btn']) {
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
assert.match(eu, /só o seu pet/);
// Funções preservadas.
for (const t of ['eu-wallet-card', 'eu-backpack-card', 'eu-shop-card', 'eu-settings-btn']) {
  assert.ok(eu.includes(`data-testid="${t}"`) || eu.includes(`testId: '${t}'`), `função ${t} preservada`);
}
for (const label of ['SVIP', 'Aristocracia', 'CP']) assert.ok(eu.includes(`label: '${label}'`), `${label} preservado`);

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

// Presente honesto: botão no composer + cena existente, sem fingir envio.
assert.match(msg, /data-testid="dm-gift-btn"/);
assert.match(msg, /<DmGiftSceneCard/);
assert.match(msg, /Ainda não dá para enviar presente no privado/);
assert.match(msg, /nenhum cristal saiu da sua carteira/);
assert.doesNotMatch(msg, /sendGiftOnServer/, 'sem débito fingido no privado');

console.log('eu-mensagens-visual: ok');
