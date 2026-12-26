// Revisão pré-publicação do lote de presentes (2026-12-14): catálogo
// consistente em todo lugar e furos corrigidos não voltam.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const gifts = read('src/lib/gifts.ts');
const catalog = [...gifts.matchAll(/\{ id: '([\w-]+)', categories: \[([^\]]+)\].*?price: (\d+)/g)]
  .map((m) => ({ id: m[1], cats: m[2], price: Number(m[3]) }));
assert.equal(catalog.length, 27, 'catálogo tem 27 presentes');

const NEW = {
  'heart-balloon': 35, 'pet-cake': 149, 'shooting-star': 249,
  'crystal-flower': 399, 'gold-trophy': 599, 'gold-plane': 1499,
};
for (const [id, price] of Object.entries(NEW)) {
  const def = catalog.find((g) => g.id === id);
  assert.ok(def, `${id} no catálogo`);
  assert.equal(def.price, price, `${id} custa ${price}`);
  assert.doesNotMatch(def.cats, /'novos'/, `${id} sem categoria genérica Novos`);
}
// Cada presente na sua categoria (Gabriel, 2026-12-14): Popular mostra
// todos; Exclusivo só exclusivos; Sorte só Lucky de retorno fixo;
// nenhum presente some de todas as abas de categoria.
for (const g of catalog) {
  assert.match(g.cats, /'(casal|lucky|vip|exclusivos|pet)'/, `${g.id} tem aba de categoria`);
  assert.doesNotMatch(g.cats, /'novos'/, `${g.id} sem Novos genérico`);
}
const exclusivos = catalog.filter((g) => g.cats.includes("'exclusivos'"));
assert.equal(exclusivos.length, 11, 'aba Exclusivo tem 11 (5 antigos + 6 novos)');
const sorte = catalog.filter((g) => g.cats.includes("'lucky'"));
assert.deepEqual(sorte.map((g) => g.id).sort(), ['lucky-chest', 'lucky-clover', 'lucky-star'], 'Sorte só os 3 Lucky');
// 6 exclusivos novos: preços propostos em escada e trava de nível.
const EXCL = {
  'pet-yacht': 799, 'neon-limo': 1199, 'gold-helicopter': 1599,
  'pet-island': 2499, 'sovereign-throne': 2999, 'fallou-planet': 4999,
};
for (const [id, price] of Object.entries(EXCL)) {
  const def = catalog.find((g) => g.id === id);
  assert.ok(def, `${id} no catálogo`);
  assert.equal(def.price, price, `${id} custa ${price}`);
  assert.match(def.cats, /'exclusivos'/, `${id} na aba Exclusivo`);
}
assert.match(gifts, /'sovereign-throne'[^}]*minWealthLevel: 5/, 'Trono Lv.5+');
assert.match(gifts, /'fallou-planet'[^}]*minWealthLevel: 5/, 'Planeta Lv.5+');
assert.match(gifts, /export function sortByPopularity/, 'Popular ordena por envios');
assert.match(gifts, /recordGiftPopularity/, 'histórico local de envios');
// gold-plane é o exclusivo novo (Aristocracia Lv.3+); gold-trophy não.
assert.match(catalog.find((g) => g.id === 'gold-plane').cats, /'exclusivos'/);
assert.doesNotMatch(catalog.find((g) => g.id === 'gold-trophy').cats, /'exclusivos'/);

// Arte e som para os 27
const art = read('src/assets/giftArt.ts');
const fx = read('src/lib/fx.ts');
for (const g of catalog) {
  assert.ok(art.includes(`'${g.id}':`), `arte de ${g.id}`);
  assert.match(fx, new RegExp(`^  '?${g.id}'?: \\(\\) => \\{`, 'm'), `som de ${g.id}`);
}

// Migração 043: mesmos 18 IDs e preços do catálogo; amount = total
// validado (unitário x 1..100), nunca valor forjado.
const mig = read('supabase/migrations/043_mais_presentes.sql');
const migCatalog = Object.fromEntries(
  [...mig.matchAll(/"([\w-]+)": (\d+)/g)].map((m) => [m[1], Number(m[2])]),
);
assert.deepEqual(
  migCatalog,
  Object.fromEntries(catalog.filter((g) => !g.id.startsWith('lucky-') && !(g.id in EXCL)).map((g) => [g.id, g.price])),
  'migração 043 bate com o catálogo sem Lucky e sem exclusivos novos',
);
const mig45 = read('supabase/migrations/045_presentes_lucky.sql');
const mig45Catalog = Object.fromEntries(
  [...mig45.matchAll(/"([\w-]+)": (\d+)/g)].map((m) => [m[1], Number(m[2])]),
);
assert.deepEqual(
  mig45Catalog,
  Object.fromEntries(catalog.filter((g) => !(g.id in EXCL)).map((g) => [g.id, g.price])),
  'migração 045 bate com o catálogo sem os exclusivos novos',
);
// Migração 046 (preparada, não aplicada): catálogo inteiro de 27;
// rollback volta aos 21 da 045.
const mig46 = read('supabase/migrations/046_presentes_exclusivos.sql');
const mig46Catalog = Object.fromEntries(
  [...mig46.matchAll(/"([\w-]+)": (\d+)/g)].map((m) => [m[1], Number(m[2])]),
);
assert.deepEqual(
  mig46Catalog,
  Object.fromEntries(catalog.map((g) => [g.id, g.price])),
  'migração 046 bate com o catálogo inteiro',
);
const rollback46 = read('supabase/migrations/046_presentes_exclusivos_rollback.sql');
assert.equal([...rollback46.matchAll(/"([\w-]+)": (\d+)/g)].length, 21, 'rollback 046 volta a 21');
assert.match(mig, /NEW\.amount % \(catalog/, 'amount validado como múltiplo do preço');
const rollback = read('supabase/migrations/043_mais_presentes_rollback.sql');
assert.equal([...rollback.matchAll(/"([\w-]+)": (\d+)/g)].length, 12, 'rollback volta a 12');

// Balão global sanitiza pelo catálogo; enviar fecha a galeria sempre
// (2026-12-15) e o combo flutuante da sala vale para todo presente
// sem vídeo, qualquer preço.
const announce = read('src/lib/giftAnnounce.ts');
assert.match(announce, /isBigGiftAnnouncement\(giftId, qty\)/, 'anúncio revalidado pelo catálogo');
const sheet = read('src/components/GiftShopSheet.tsx');
const room = read('src/components/RoomView.tsx');
assert.match(sheet, /if \(ok\) \{[\s\S]*?onClose\(\);/, 'galeria fecha sozinha ao enviar');
assert.match(room, /if \(!comboTap && !gift\.video\) \{\s*setFloatCombo\(/, 'combo flutuante para todo presente sem vídeo');
// Combo só sem vídeo (Gabriel, 2026-12-14): trava central no envio,
// galeria não oferece combo em vídeo e nenhum selo cobre o vídeo.
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'sendGift recusa combo em vídeo');
assert.doesNotMatch(sheet, /gift-combo-btn/, 'galeria não tem botão de combo (fica na sala)');
assert.match(room, /!def\?\.video && c\.count > 1/, 'selo de combo nunca sobre o vídeo');
assert.match(room, /gift\.video \? '' : ' Toque em Combo/, 'aviso sem convite de combo no vídeo');
// E presente sem vídeo mantém o combo no botão flutuante da sala.
assert.match(room, /setFloatCombo\(\{/, 'combo flutuante existe sem vídeo');
assert.match(room, /isBigGiftAnnouncement\(gift\.id, count\)/, 'balão global no envio');

// Trava do exclusivo no ENVIO (não só na galeria): aba Presentes e
// combo flutuante chamam sendGift direto.
assert.match(room, /isGiftLocked\(gift, levelFromXp\(loadWallet\(\)\.totalGiftSpent\)\.level\)/, 'trava central no sendGift');
assert.match(room, /Aristocracia Lv\.\{giftLockLevel\(g\)\}\+/, 'aba Presentes mostra a trava');
// Destinatários validados antes de registrar qualquer um no banco.
assert.match(room, /recipients\.some\(\(r\) => !validUid\(r\.meta\.uid\)\)/, 'valida todos antes do logGift');
const sendGiftBody = room.slice(room.indexOf('const sendGift'));
assert.ok(sendGiftBody.indexOf('validUid(r.meta.uid)') < sendGiftBody.indexOf('db.logGift'), 'validação antes do registro');
// Registro antes de debitar (débito sobre saldo fresco — lote 1);
// com a 054, débito+registro são a mesma transação no servidor.
assert.ok(sendGiftBody.indexOf('db.logGift') < sendGiftBody.indexOf('onCrystalsChange(serverProof'), 'registra antes de debitar');
assert.ok(sendGiftBody.indexOf('sendGiftOnServer') < sendGiftBody.indexOf('db.logGift'), 'servidor primeiro, local é fallback');

// Prévia só ao selecionar; Enviar desabilitado só sem seleção e o
// aviso fora da grade rolável.
assert.match(sheet, /useState<string \| null>\(null\)/, 'abre sem seleção/prévia');
assert.match(sheet, /\{gift && \(/, 'prévia só com seleção');
assert.match(sheet, /disabled=\{!gift \|\| sending\}/, 'Enviar explica o motivo em vez de ficar mudo');
assert.ok(sheet.indexOf('{notice && (') > sheet.indexOf('grade 4 por linha'), 'aviso depois da grade (visível)');

// Pet: salvar espera o voo; troca dupla não duplica; voo na fila
// pousa no pet atual.
const studio = read('src/components/PetStudio.tsx');
assert.match(studio, /pendingRef\.current\.size > 0 \|\| reflying\.length > 0/, 'salvar espera pousar');
assert.match(studio, /gen !== reflyGenRef\.current/, 'troca dupla de pet não duplica');
assert.match(studio, /flyItemToSlot\(item, displayPetRef\.current/, 'voo pousa no pet atual');

// Economia (Gabriel, 2026-12-14): presente custa CRISTAL; loja do pet
// e renovação de moldura expirada custam OURO.
assert.match(sheet, /Cristais insuficientes/, 'galeria pede cristal');
assert.doesNotMatch(sheet, /Ouros insuficientes/, 'galeria não pede ouro');
assert.match(room, /onCrystalsChange\(serverProof \? serverProof\.crystals : balanceNow - total \+ luckyPaid\)/, 'presente debita cristal do saldo fresco ou da prova do servidor');
assert.match(studio, /const confirmBuy[\s\S]*?spendGold\(price,/, 'estúdio do pet debita ouro só após confirmação');
const shop = read('src/components/EuPanels.tsx');
assert.match(shop, /if \(petGold\) \{[\s\S]*?spendGold\(price, label\)[\s\S]*?spendCrystalsOnServer\(/, 'loja: pet ouro local, resto cristal no servidor');
const backpack = read('src/components/AccessoriesPanel.tsx');
assert.match(backpack, /renewalGoldFor/, 'renovação em ouro (moldura, entrada e bolha)');
assert.match(read('src/lib/social.ts'), /!isTimedCategory\(category\)/, 'moldura, entrada e bolha expiradas ficam na mochila');

assert.match(sheet, /\{ id: 'popular', label: 'Popular', match: \(\) => true \}/, 'Popular mostra todos');
assert.match(sheet, /label: 'Exclusivo', match: \(g\) => g\.categories\.includes\('exclusivos'\)/, 'Exclusivo só exclusivos');
assert.match(sheet, /useState<TabId>\('popular'\)/, 'galeria abre na Popular');
assert.match(sheet, /sortByPopularity\(inTab, loadGiftSendCounts\(myUid\)\)/, 'Popular por mais mandados');
assert.match(room, /recordGiftPopularity\(profile\.uid, gift\.id/, 'envio alimenta a Popular');
// Presente grande SEM vídeo também abre a cena em tela cheia depois do
// voo (exclusivos novos 799..4.999 não podem só voar pequenininhos) e
// a cena usa a arte real, nunca ícone genérico trocado.
// Escada 2026-12-26: total decide a cena (grande 499+/topo 999+ tela
// cheia; vídeo barato em mini-cena, nunca tela cheia pelo vídeo).
assert.match(room, /giftScenePlan\(\{/, 'sala usa a escada cena x preço');
const scene = read('src/lib/giftScene.ts');
assert.match(scene, /fullscreen = tier === 'grande' \|\| tier === 'topo'/, 'grande sem vídeo abre tela cheia');
assert.match(scene, /fullscreenVideo: video && tier === 'topo'/, 'vídeo tela cheia+som só no topo');
const anim = read('src/components/GiftAnimation.tsx');
assert.match(anim, /GIFT_ART\[def\.id\]/, 'cena grande usa a arte real do presente');
assert.match(sheet, /\[tab, myUid, crystals\]/, 'Popular reordena ao mandar (sem bolsa fantasma)');

console.log('gift-review: OK');
