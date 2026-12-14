// Revisão pré-publicação do lote de presentes (2026-12-14): catálogo
// consistente em todo lugar e furos corrigidos não voltam.
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const gifts = read('src/lib/gifts.ts');
const catalog = [...gifts.matchAll(/\{ id: '([\w-]+)', categories: \[([^\]]+)\].*?price: (\d+)/g)]
  .map((m) => ({ id: m[1], cats: m[2], price: Number(m[3]) }));
assert.equal(catalog.length, 21, 'catálogo tem 21 presentes');

const NEW = {
  'heart-balloon': 35, 'pet-cake': 149, 'shooting-star': 249,
  'crystal-flower': 399, 'gold-trophy': 599, 'gold-plane': 1499,
};
for (const [id, price] of Object.entries(NEW)) {
  const def = catalog.find((g) => g.id === id);
  assert.ok(def, `${id} no catálogo`);
  assert.equal(def.price, price, `${id} custa ${price}`);
  assert.match(def.cats, /'novos'/, `${id} aparece na aba Novos`);
  assert.match(def.cats, /'pet'/, `${id} aparece em Universo Pet/Fã-Clube`);
}
// Nenhum presente some de todas as abas (Exclusivo mostra todos; as
// outras casam por categoria — todo presente tem categoria de aba).
for (const g of catalog) {
  assert.match(g.cats, /'(casal|lucky|novos|vip|aristocracia|pet)'/, `${g.id} tem aba`);
}
// gold-plane é o exclusivo novo (Aristocracia Lv.3+); gold-trophy não.
assert.match(catalog.find((g) => g.id === 'gold-plane').cats, /'exclusivos'/);
assert.doesNotMatch(catalog.find((g) => g.id === 'gold-trophy').cats, /'exclusivos'/);

// Arte e som para os 21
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
  Object.fromEntries(catalog.filter((g) => !g.id.startsWith('lucky-')).map((g) => [g.id, g.price])),
  'migração 043 bate com o catálogo sem os Lucky',
);
const mig45 = read('supabase/migrations/045_presentes_lucky.sql');
const mig45Catalog = Object.fromEntries(
  [...mig45.matchAll(/"([\w-]+)": (\d+)/g)].map((m) => [m[1], Number(m[2])]),
);
assert.deepEqual(
  mig45Catalog,
  Object.fromEntries(catalog.map((g) => [g.id, g.price])),
  'migração 045 bate com o catálogo inteiro',
);
assert.match(mig, /NEW\.amount % \(catalog/, 'amount validado como múltiplo do preço');
const rollback = read('supabase/migrations/043_mais_presentes_rollback.sql');
assert.equal([...rollback.matchAll(/"([\w-]+)": (\d+)/g)].length, 12, 'rollback volta a 12');

// Balão global sanitiza pelo catálogo; 599/1499 anunciam e fecham a
// galeria, com combo flutuante na sala (são sem vídeo).
const announce = read('src/lib/giftAnnounce.ts');
assert.match(announce, /isBigGiftAnnouncement\(giftId, qty\)/, 'anúncio revalidado pelo catálogo');
const sheet = read('src/components/GiftShopSheet.tsx');
const room = read('src/components/RoomView.tsx');
assert.match(sheet, /gift\.price \* \(fromBag \? 1 : qty\) >= 499/, 'galeria recolhe no presente grande');
assert.match(room, /!gift\.video && gift\.price \* count >= 499/, 'combo flutuante só no presente grande sem vídeo');
// Combo só sem vídeo (Gabriel, 2026-12-14): trava central no envio,
// galeria não oferece combo em vídeo e nenhum selo cobre o vídeo.
assert.match(room, /if \(comboTap && gift\.video\) return false;/, 'sendGift recusa combo em vídeo');
assert.match(sheet, /if \(comboTap && gift\.video\) return;/, 'galeria recusa combo em vídeo');
assert.match(sheet, /combo && gift && !gift\.video/, 'botão Combo só sem vídeo');
assert.match(room, /!def\?\.video && c\.count > 1/, 'selo de combo nunca sobre o vídeo');
assert.match(room, /gift\.video \? '' : ' Toque em Combo/, 'aviso sem convite de combo no vídeo');
// E presente sem vídeo mantém o combo (galeria anel de 3s + flutuante).
assert.match(sheet, /COMBO_WINDOW_MS = 3000/, 'anel de combo de 3s sem vídeo');
assert.match(room, /setFloatCombo\(\{/, 'combo flutuante existe sem vídeo');
assert.match(room, /isBigGiftAnnouncement\(gift\.id, count\)/, 'balão global no envio');

// Trava do exclusivo no ENVIO (não só na galeria): aba Presentes e
// combo flutuante chamam sendGift direto.
assert.match(room, /gift\.categories\.includes\('exclusivos'\) &&\s*\n?\s*levelFromXp\(loadWallet\(\)\.totalGiftSpent\)\.level < 3/, 'trava central no sendGift');
assert.match(room, /Aristocracia Lv\.3\+/, 'aba Presentes mostra a trava');
// Destinatários validados antes de registrar qualquer um no banco.
assert.match(room, /recipients\.some\(\(r\) => !validUid\(r\.meta\.uid\)\)/, 'valida todos antes do logGift');
const sendGiftBody = room.slice(room.indexOf('const sendGift'));
assert.ok(sendGiftBody.indexOf('validUid(r.meta.uid)') < sendGiftBody.indexOf('db.logGift'), 'validação antes do registro');
// Registro antes de debitar.
assert.ok(sendGiftBody.indexOf('db.logGift') < sendGiftBody.indexOf('onCrystalsChange(crystals - total + luckyPaid)'), 'registra antes de debitar');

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
assert.match(room, /onCrystalsChange\(crystals - total \+ luckyPaid\)/, 'presente debita cristal');
assert.match(studio, /spendGold\(price\)/, 'estúdio do pet debita ouro');
const shop = read('src/components/EuPanels.tsx');
assert.match(shop, /petGold \? spendGold\(price\) : spendCrystals\(price\)/, 'loja: pet ouro, resto cristal');
const backpack = read('src/components/AccessoriesPanel.tsx');
assert.match(backpack, /frameRenewalGoldFor/, 'renovação de moldura em ouro');
assert.match(read('src/lib/social.ts'), /category !== 'frame'/, 'moldura expirada fica na mochila');

console.log('gift-review: OK');
