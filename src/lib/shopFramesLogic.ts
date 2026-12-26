/**
 * Lógica pura da aba Loja do painel (sem catálogo, sem rede): permissão,
 * validação do rascunho e tabela de preços. Separada de shopFrames.ts
 * para teste direto no Node, como kebabMenu.ts/festaGames.ts.
 * A fórmula de preço espelha framePriceFor (accessories) e
 * falou_timed_price (servidor): mult 1/2/4/10 sobre price7/4.
 */

export const SHOP_FRAME_DAYS = [1, 3, 7, 31] as const;
export const SHOP_FRAME_PRICE7_MIN = 10;
export const SHOP_FRAME_PRICE7_MAX = 100_000;
export const SHOP_FRAME_NAME_MAX = 48;

export interface ShopFrameDraft {
  slotId: string;
  name: string;
  desc: string;
  imageUrl: string | null;
  sourceFrameId: string | null;
  price7: number;
  durations: number[];
  hidden: boolean;
  frameScale: number;
  frameCenter: [number, number];
}

export type ShopAdminAccess = 'edit' | 'view' | null;

/** UID 1 edita; UID 2/3 só veem; resto não vê a aba Loja. */
export function shopAdminAccess(uid: string | number | undefined | null): ShopAdminAccess {
  const n = uid !== undefined && uid !== null && /^[1-9]\d*$/.test(String(uid)) ? Number(uid) : null;
  if (n === 1) return 'edit';
  if (n === 2 || n === 3) return 'view';
  return null;
}

const SLOT_ID_RE = /^frame-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isShopSlotId(id: string): boolean {
  return SLOT_ID_RE.test(id) && id.length <= 64;
}

/** Slot novo a partir do nome: `frame-loja-<slug>` (sem acento). */
export function newSlotIdForName(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `frame-loja-${slug || 'nova'}`;
}

export function cleanDurations(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...SHOP_FRAME_DAYS];
  const days = SHOP_FRAME_DAYS.filter((d) => raw.includes(d));
  return days.length ? [...days] : [...SHOP_FRAME_DAYS];
}

/** Erro em português simples, ou null se o rascunho pode salvar. */
export function validateShopFrameDraft(draft: ShopFrameDraft, panelSourceIds: readonly string[] = []): string | null {
  if (!isShopSlotId(draft.slotId)) return 'Identificador da moldura inválido.';
  const name = draft.name.trim();
  if (name.length < 2 || name.length > SHOP_FRAME_NAME_MAX) {
    return `Dê um nome de 2 a ${SHOP_FRAME_NAME_MAX} letras para a moldura.`;
  }
  if (!Number.isInteger(draft.price7)
    || draft.price7 < SHOP_FRAME_PRICE7_MIN
    || draft.price7 > SHOP_FRAME_PRICE7_MAX) {
    return `Preço de 7 dias entre ${SHOP_FRAME_PRICE7_MIN} e ${SHOP_FRAME_PRICE7_MAX.toLocaleString('pt-BR')} cristais.`;
  }
  const durations = cleanDurations(draft.durations);
  if (durations.length === 0) return 'Escolha pelo menos um prazo de venda.';
  if (draft.imageUrl && draft.sourceFrameId) {
    return 'Escolha uma arte só: a do celular ou a do painel.';
  }
  if (draft.desc.trim().length > 120) return 'Descrição de no máximo 120 letras.';
  if (draft.imageUrl && !isAppFrameImageUrl(draft.imageUrl)) {
    return 'A arte precisa ter subido pelo envio do painel (nosso servidor de imagens).';
  }
  if (draft.sourceFrameId && panelSourceIds.length > 0 && !panelSourceIds.includes(draft.sourceFrameId)) {
    return 'Essa moldura do painel não pode ir para a loja.';
  }
  if (!Number.isFinite(draft.frameScale) || draft.frameScale < 100 || draft.frameScale > 220) {
    return 'Tamanho da moldura fora do limite (100% a 220%).';
  }
  const [cx, cy] = draft.frameCenter;
  if (![cx, cy].every((v) => Number.isFinite(v) && v >= 35 && v <= 65)) {
    return 'Centro do furo fora do limite — ajuste na prévia.';
  }
  return null;
}

/** Só URL https do nosso Cloudinary vira arte de moldura (anti-hotlink). */
export function isAppFrameImageUrl(url: string, cloudName = 'dz6aer3tp'): boolean {
  try {
    const u = new URL(url);
    // Fail-closed: só arte do upload assinado 'frame' do UID 1
    // (fallou/1/frame/frame-<hash>.png|webp|gif, igual ao SQL 097).
    // URL unsigned/outra pasta nunca vira arte de loja.
    return u.protocol === 'https:'
      && u.hostname === 'res.cloudinary.com'
      && new RegExp(`^/${cloudName}/image/upload/(v[0-9]+/)?fallou/1/frame/frame-[a-f0-9]+\\.(png|webp|gif)$`).test(u.pathname);
  } catch {
    return false;
  }
}

/** Preço de cada prazo ofertado, pela mesma conta da compra. */
const DURATION_MULT: Record<number, number> = { 1: 1, 3: 2, 7: 4, 31: 10 };

export function priceTableFor(price7: number, durations: number[]): { days: number; price: number }[] {
  return cleanDurations(durations).map((days) => ({
    days,
    price: Math.round((price7 * DURATION_MULT[days]) / 4),
  }));
}


/* ---------- regras aprovadas por Gabriel (2026-12-23) ----------
 * 1. Arte nova do slot NÃO muda quem já comprou: o comprador mantém a
 *    arte da época da compra (snapshot no servidor,
 *    shop_frame_art_owned(p_uid));
 *    a arte nova vale só para compra nova.
 * 2. Item arquivado (hidden) PODE ser renovado por quem já tem, pelo
 *    preço/prazos do servidor; para quem não tem, nem aparece.
 * 3. Rascunho do painel fica guardado no SERVIDOR (autosave), publicar
 *    sai do rascunho e descartar apaga o rascunho — nunca a vitrine. */

/** Identidade da arte de um slot (o que o snapshot do comprador congela). */
export interface ShopFrameArt {
  imageUrl: string | null;
  sourceFrameId: string | null;
  frameScale: number;
  frameCenter: [number, number];
}

export function artOfDraft(draft: ShopFrameDraft): ShopFrameArt {
  return {
    imageUrl: draft.imageUrl,
    sourceFrameId: draft.sourceFrameId,
    frameScale: draft.frameScale,
    frameCenter: draft.frameCenter,
  };
}

/** A arte mudou em relação à publicada? (troca de imagem/fonte ou do
 * encaixe escala/centro — tudo que muda o que o comprador veste).
 * Sem arte publicada (slot novo ou slot fixo sem override), qualquer
 * arte escolhida é "nova", mas não há comprador para proteger. */
export function shopFrameArtChanged(
  published: ShopFrameArt | null,
  next: ShopFrameArt,
): boolean {
  if (!published) return Boolean(next.imageUrl || next.sourceFrameId);
  return published.imageUrl !== next.imageUrl
    || published.sourceFrameId !== next.sourceFrameId
    || published.frameScale !== next.frameScale
    || published.frameCenter[0] !== next.frameCenter[0]
    || published.frameCenter[1] !== next.frameCenter[1];
}

/** Snapshot do comprador difere da arte atual da vitrine? */
export function ownedArtDiffersFromCurrent(
  snapshot: ShopFrameArt,
  current: ShopFrameArt,
): boolean {
  return shopFrameArtChanged(current, snapshot);
}

/** Id sintético da MINHA arte congelada no registro dinâmico: a
 * mochila/loja renderizam o comprador com a arte que ele comprou,
 * sem trocar a arte da vitrine (compra nova) nem a dos outros. */
export function ownedArtFrameId(slotId: string): string {
  return `${slotId}#minha-arte`;
}

/** Regra 2 na vitrine: arquivado só aparece para quem já tem. */
function ownsId(
  ownedIds: ReadonlySet<string> | readonly string[],
  id: string,
): boolean {
  return Array.isArray(ownedIds)
    ? ownedIds.includes(id)
    : (ownedIds as ReadonlySet<string>).has(id);
}

export function shopFrameVisibleInStore(
  item: { id: string; shopHidden?: boolean },
  ownedIds: ReadonlySet<string> | readonly string[],
): boolean {
  if (!item.shopHidden) return true;
  return ownsId(ownedIds, item.id);
}

/** Regra 2 na renovação: arquivado renova se (e só se) a pessoa já tem. */
export function canRenewShopFrame(
  item: { id: string; shopHidden?: boolean },
  ownedIds: ReadonlySet<string> | readonly string[],
): boolean {
  return shopFrameVisibleInStore(item, ownedIds) && ownsId(ownedIds, item.id);
}

/** Rascunho igual ao publicado (nada para guardar/publicar)? */
export function shopDraftEquals(
  a: ShopFrameDraft,
  b: ShopFrameDraft,
): boolean {
  return a.slotId === b.slotId
    && a.name.trim() === b.name.trim()
    && a.desc.trim() === b.desc.trim()
    && a.hidden === b.hidden
    && a.price7 === b.price7
    && cleanDurations(a.durations).join(',') === cleanDurations(b.durations).join(',')
    && !shopFrameArtChanged(artOfDraft(a), artOfDraft(b));
}
