// Painel /pn > aba Loja (variante A): trocar moldura da loja por uma
// do painel, upload do celular, arquivar sem confiscar, preço/prazos
// e prévia. UID 1 edita, UID 2/3 só veem, staff nem vê.
// Regras Gabriel 2026-12-23: (1) arte nova não muda quem já comprou,
// (2) arquivado renova para quem já tem e some para quem não tem,
// (3) rascunho guardado no servidor, publicar sai do rascunho.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canRenewShopFrame,
  cleanDurations,
  isAppFrameImageUrl,
  newSlotIdForName,
  ownedArtFrameId,
  priceTableFor,
  shopAdminAccess,
  shopDraftEquals,
  shopFrameArtChanged,
  shopFrameVisibleInStore,
  validateShopFrameDraft,
} from '../src/lib/shopFramesLogic.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const panel = read('src/components/AdminPanel.tsx');
const shop = read('src/components/AdminShopFrames.tsx');
const eu = read('src/components/EuPanels.tsx');
const backpack = read('src/components/AccessoriesPanel.tsx');
// Contrato RPC FINAL (fiscal 2026-12-23): o do SQL do Criador A,
// já simulado em PGlite. Cliente reconciliado para ele — nada das
// RPCs divergentes do rascunho do Criador B pode voltar.

/* permissão: 1 edita, 2/3 veem, 4-50 e comum não */
assert.equal(shopAdminAccess('1'), 'edit');
assert.equal(shopAdminAccess('2'), 'view');
assert.equal(shopAdminAccess('3'), 'view');
assert.equal(shopAdminAccess('4'), null);
assert.equal(shopAdminAccess('50'), null);
assert.equal(shopAdminAccess('100000'), null);
assert.equal(shopAdminAccess('01'), null, 'UID não canônico não é o dono');

/* fontes do painel: sem Oficial nem Constelação do baú */
const shopLib = read('src/lib/shopFrames.ts');
assert.match(shopLib, /unlock\.type === 'panel'/, 'fonte só moldura do painel');
assert.doesNotMatch(shopLib, /frame-oficial'.*panelSource|panelSource.*frame-oficial/);

/* preço: price7 manda, prazos derivam igual ao servidor */
assert.deepEqual(priceTableFor(120, [1, 3, 7, 31]), [
  { days: 1, price: 30 }, { days: 3, price: 60 },
  { days: 7, price: 120 }, { days: 31, price: 300 },
]);
assert.deepEqual(cleanDurations([7, 99, 'x']), [7]);
assert.deepEqual(cleanDurations([]), [1, 3, 7, 31]);
assert.equal(newSlotIdForName('Festa Junina!'), 'frame-loja-festa-junina');

/* validação do rascunho */
const base = {
  slotId: 'frame-natal', name: 'Moldura de Natal', desc: '',
  imageUrl: null, sourceFrameId: 'frame-cristal-gelo',
  price7: 200, durations: [7, 31], hidden: false,
  frameScale: 176, frameCenter: [50.2, 54.1],
};
assert.equal(validateShopFrameDraft(base, ['frame-cristal-gelo']), null);
assert.match(validateShopFrameDraft({ ...base, price7: 0 }), /Preço/);
assert.match(validateShopFrameDraft({ ...base, sourceFrameId: 'frame-oficial' }, ['frame-cristal-gelo']), /não pode ir para a loja/);
assert.match(validateShopFrameDraft({
  ...base, sourceFrameId: null, imageUrl: 'https://evil.example/x.png',
}), /servidor de imagens/);
assert.ok(isAppFrameImageUrl('https://res.cloudinary.com/dz6aer3tp/image/upload/v1/fallou/1/frame/frame-abc123.png'), 'arte assinada frame UID1');
assert.ok(!isAppFrameImageUrl('https://res.cloudinary.com/dz6aer3tp/image/upload/v1/fallou/x.png'), 'fail-closed: fora de fallou/1/frame recusa');
assert.ok(!isAppFrameImageUrl('https://res.cloudinary.com/dz6aer3tp/image/upload/fallou/1/frame/frame-abc123.jpg'), 'fail-closed: jpg sem alfa recusa');
assert.ok(!isAppFrameImageUrl('https://res.cloudinary.com/dz6aer3tp/image/upload/fallou/2/frame/frame-abc123.png'), 'fail-closed: frame de outro UID recusa');
assert.ok(!isAppFrameImageUrl('https://res.cloudinary.com/outro/image/upload/v1/x.png'));

/* mescla: slot trocado mantém id; excluída sai da vitrine, fica no catálogo */
const accessories = read('src/lib/accessories.ts');
assert.match(accessories, /export function frameCatalogItems/, 'catálogo mesclado');
assert.match(accessories, /shopHidden/, 'excluída marcada, não apagada');
assert.match(accessories, /dynamicImage/, 'arte do celular no avatar');
assert.match(accessories, /sourceFrameId/, 'arte do painel no slot');
assert.match(shopLib, /overrideToItem/, 'override vira item do catálogo');

/* tela: aba real, upload conferido, prévia, excluir com confirmação */
assert.match(panel, /pn-nav-shop/, 'aba Loja na barra do painel');
assert.match(panel, /AdminShopFrames/, 'aba Loja montada');
assert.match(panel, /Loja trancada para a staff/, 'staff 4-50 não entra');
assert.match(shop, /checkFrameArtFile/, 'arte do celular conferida antes de subir');
assert.match(shop, /accept="image\/png,image\/webp,image\/gif"/, 'só formato com transparência');
assert.match(shop, /uploadImageDetailed\(file, 'frame'\)/, 'upload pela rota do app');
assert.match(shop, /pode renovar/, 'arquivar não confisca e dono renova');
assert.match(shop, /pn-shop-hide-confirm/, 'excluir pede confirmação');
assert.match(shop, /cadeira/, 'prévia no tamanho da cadeira');
assert.match(shop, /é só do UID 1/, 'UID 2/3 só veem, dito na tela');
assert.match(eu, /shopFrameVisibleInStore\(i, bought\)/, 'arquivada só para quem já tem');
assert.match(eu, /durationsFor\(item\)/, 'loja só oferta prazo permitido');
assert.match(backpack, /Arquivada na loja — sua, pode renovar/, 'mochila renova arquivada');
assert.doesNotMatch(backpack, /não renova mais/, 'regra antiga fora');

/* regra 1: arte nova não muda quem já comprou */
const artOld = { imageUrl: null, sourceFrameId: 'frame-cristal-gelo', frameScale: 160, frameCenter: [50, 50] };
const artNew = { ...artOld, sourceFrameId: 'frame-jardim-astral' };
assert.equal(shopFrameArtChanged(artOld, artOld), false);
assert.equal(shopFrameArtChanged(artOld, artNew), true, 'troca de fonte é arte nova');
assert.equal(shopFrameArtChanged(artOld, { ...artOld, frameScale: 180 }), true, 'encaixe novo também congela');
assert.equal(ownedArtFrameId('frame-natal'), 'frame-natal#minha-arte');
assert.match(shop, /compras novas/, 'aviso claro ao trocar arte');
assert.match(shop, /mantém a <strong>arte antiga<\/strong>/, 'aviso: comprador mantém arte antiga');
assert.match(shop, /pn-shop-publish-confirm/, 'publicar arte nova pede confirmação');
assert.doesNotMatch(shop, /vestindo a arte nova/, 'regra antiga fora do painel');
assert.match(shopLib, /shop_frame_art_owned/, 'minha arte congelada vem do snapshot do servidor');
assert.match(shopLib, /p_uid: n/, 'snapshot lido pelo uid do dono');
assert.match(shopLib, /art_kind/, 'snapshot distingue arte base de arte trocada');
assert.match(shopLib, /lastMyFrames/, 'reaplicar vitrine não apaga minha arte congelada');
assert.match(shopLib, /ownedArtOnly/, 'minha arte fora do catálogo/vitrine');
assert.match(backpack, /ownedArtFrameId \?\? item\.id/, 'mochila veste minha arte');
assert.match(eu, /owned \? \(item\.ownedArtFrameId/, 'loja do dono mostra minha arte');

/* regra 2: arquivado renova para quem já tem, some para quem não tem */
const archived = { id: 'frame-natal', shopHidden: true };
const visible = { id: 'frame-natal', shopHidden: false };
assert.equal(shopFrameVisibleInStore(archived, []), false, 'arquivado some para quem não tem');
assert.equal(shopFrameVisibleInStore(archived, ['frame-natal']), true, 'arquivado aparece para o dono');
assert.equal(shopFrameVisibleInStore(visible, []), true);
assert.equal(canRenewShopFrame(archived, ['frame-natal']), true, 'dono renova arquivado');
assert.equal(canRenewShopFrame(archived, []), false, 'não-dono não renova arquivado');
assert.equal(canRenewShopFrame(visible, []), false, 'não-dono não renova nada');
assert.match(eu, /Arquivada · sua/, 'loja marca arquivada do dono');
assert.match(eu, /pode renovar/, 'loja oferece renovar arquivada');
assert.doesNotMatch(backpack, /!item\.shopHidden &&/, 'canRenew não bloqueia arquivada');

/* regra 3: rascunho no servidor, publicar sai do rascunho */
assert.equal(shopDraftEquals(base, { ...base }), true);
assert.equal(shopDraftEquals(base, { ...base, price7: 201 }), false);
for (const rpc of [
  'admin_shop_draft_list', 'admin_shop_draft_save',
  'admin_shop_draft_delete', 'admin_shop_draft_publish',
  'shop_frame_art_owned', 'shop_frames_list', 'admin_shop_frame_save',
]) {
  assert.match(shopLib, new RegExp(`rpc\\('${rpc}'`), `cliente chama ${rpc} (contrato final)`);
}
for (const rpc of [
  'admin_shop_frame_drafts_list', 'admin_shop_frame_draft_save',
  'admin_shop_frame_draft_discard', 'admin_shop_frame_publish',
  'shop_my_frames',
]) {
  assert.doesNotMatch(shopLib + shop, new RegExp(rpc), `RPC divergente fora: ${rpc}`);
}
assert.match(shopLib, /p_draft_id: draftId/, 'autosave edita o mesmo rascunho por draftId');
assert.match(shopLib, /p_draft_id: draftId \}/, 'descartar/publicar apontam para o draftId');
assert.match(shop, /if \(canEdit\) \{\s*void loadShopFrameDrafts/, 'UID 2/3 nem chamam leitura de rascunho');
assert.match(shop, /Rascunho e/, 'tela diz que rascunho é só do UID 1');
assert.doesNotMatch(shop, /ver a vitrine, os rascunhos/, 'UID 2/3 não veem rascunho (regra antiga fora)');
assert.match(shop, /publishShopFrameDraft\(guarded\.draft\.draftId\)/, 'publicar sai do draftId guardado');
assert.match(shop, /discardShopFrameDraft\(draftId\)/, 'descartar sai do draftId guardado');
assert.match(shop, /Guardando rascunho no servidor/, 'autosave com estado honesto');
assert.match(shop, /Rascunho guardado no servidor/, 'estado guardado dito na tela');
assert.match(shop, /Rascunho NÃO guardado/, 'falha de autosave não finge');
assert.match(shop, /pn-shop-draft-discard/, 'descartar rascunho na tela');
assert.match(shop, /publishShopFrameDraft/, 'publicar sai do rascunho');
assert.match(shop, /draftSlotId/, 'slot do rascunho novo travado ao renomear');

/* upload continua fail-closed no caminho assinado frame do UID 1 */
assert.match(shop, /isAppFrameImageUrl\(uploaded\.url\)/, 'upload fora do caminho assinado não salva');
assert.doesNotMatch(shopLib + shop, /upload_preset|VITE_CLOUDINARY/i, 'nunca reintroduzir unsigned antigo');
console.log('painel-loja-molduras OK');
