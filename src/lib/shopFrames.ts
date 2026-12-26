/**
 * Loja de molduras pelo painel /pn (aba Loja, migração 097).
 *
 * O que o Gabriel pediu: trocar uma moldura da loja por uma do painel,
 * subir moldura pronta do celular, excluir moldura da loja e mexer em
 * preço/duração com prévia — sem publicar código a cada troca.
 *
 * Desenho (variante A — override por slot; regras Gabriel 2026-12-23):
 * - Cada moldura da loja é um SLOT com id estável (`frame-natal`...).
 *   Trocar a arte grava um override nesse slot, mas quem já comprou
 *   NÃO muda: mantém id, posse, validade e a ARTE da época da compra
 *   (snapshot no servidor, lido por shop_frame_art_owned(p_uid)).
 *   Arte nova vale
 *   só para compra nova. Nada de confiscar nem trocar item pago.
 * - Upload do celular pode substituir um slot ou criar slot novo
 *   (`frame-loja-<nome>`). A arte precisa ser transparente com o furo
 *   do meio livre (a foto aparece por dentro) — conferido no aparelho
 *   antes de subir e de novo no servidor (só URL do nosso Cloudinary).
 * - Excluir = ARQUIVAR (soft-delete): some da loja para quem não tem
 *   (não compra), mas quem já tem continua vendo, usando e RENOVANDO
 *   pelo preço/prazos do servidor; dá para restaurar. Apagar de vez
 *   quebraria posse/extrato de quem pagou, então não existe.
 * - Rascunho fica guardado no SERVIDOR (autosave do painel): fechar o
 *   painel/aparelho não perde o trabalho; publicar sai do rascunho e
 *   descartar apaga só o rascunho, nunca a vitrine.
 * - Preço é o de 7 dias (`price7`); 1/3/31 derivam pela mesma tabela
 *   do cliente e do servidor (mult 1/2/4/10 sobre price7/4). Prazos
 *   ofertados são subconjunto de 1/3/7/31, conferidos no servidor em
 *   shop_buy/shop_renew_gold — preço da tela nunca é o preço cobrado.
 *
 * Quem pode: UID 1–3 abrem a aba (painel completo); UID 2/3 veem a
 * vitrine publicada e a prévia, mas NÃO alteram e NÃO leem rascunho
 * (rascunho é só do UID 1, na tela e no servidor). Só o UID 1 troca/sobe/exclui/
 * muda preço — preço e exclusão afetam a economia de todo mundo,
 * igual distribuir cristais e a Moldura Oficial, que já são só dele.
 * Staff UID 4–50 nem vê a aba. O servidor repete a trava com a sessão
 * verificada (falou_verified_actor_uid(1)); a tela só espelha.
 *
 * Sem a migração 097 aplicada, a leitura devolve `missing` e o app
 * fica exatamente como hoje (catálogo fixo); a aba mostra o aviso
 * honesto e não finge salvar.
 */
import {
  ACCESSORY_CATEGORIES,
  baseFrameItem,
  dynamicShopFrameItems,
  findAccessory,
  setDynamicShopFrames,
  type AccessoryItem,
} from './accessories';
import { getSupabase } from './supabase';
import { appCloudinaryCloudName } from './cloudinary';
import {
  isAppFrameImageUrl as isAppFrameImageUrlForCloud,
  ownedArtDiffersFromCurrent,
  ownedArtFrameId,
  validateShopFrameDraft as validateDraft,
  type ShopFrameArt,
  type ShopFrameDraft,
} from './shopFramesLogic';

export {
  artOfDraft,
  canRenewShopFrame,
  ownedArtFrameId,
  shopDraftEquals,
  shopFrameArtChanged,
  shopFrameVisibleInStore,
  SHOP_FRAME_DAYS,
  SHOP_FRAME_NAME_MAX,
  SHOP_FRAME_PRICE7_MAX,
  SHOP_FRAME_PRICE7_MIN,
  cleanDurations,
  isShopSlotId,
  newSlotIdForName,
  priceTableFor,
  shopAdminAccess,
  type ShopAdminAccess,
  type ShopFrameArt,
  type ShopFrameDraft,
} from './shopFramesLogic';
import { cleanDurations } from './shopFramesLogic';

/** URL de arte do nosso Cloudinary (cloud oficial do app). */
export function isAppFrameImageUrl(url: string): boolean {
  let cloud = 'dz6aer3tp';
  try { cloud = appCloudinaryCloudName(); } catch { /* fora do Vite */ }
  return isAppFrameImageUrlForCloud(url, cloud);
}

/** Valida o rascunho contra as molduras do painel que podem ir à loja. */
export function validateShopFrameDraft(draft: ShopFrameDraft): string | null {
  return validateDraft(draft, panelSourceFrames().map((i) => i.id));
}


/** Linha do servidor (shop_frame_overrides), já no formato da tela. */
export interface ShopFrameOverride {
  slotId: string;
  name: string;
  desc: string;
  /** Arte subida do celular (URL Cloudinary) — XOR com sourceFrameId. */
  imageUrl: string | null;
  /** Moldura do painel cuja arte substitui a do slot. */
  sourceFrameId: string | null;
  price7: number;
  durations: number[];
  hidden: boolean;
  frameScale: number;
  frameCenter: [number, number];
  updatedBy: number | null;
  updatedAt: string | null;
}

/** Arte congelada da compra de um dono (shop_frame_art_owned):
 * snapshot gravado na compra; trocar a arte do slot não o toca.
 * artKind 'base' = arte original do catálogo (image/source nulos de
 * propósito: NÃO cair para o override atual). Preço/prazos/hidden
 * de renovação vêm da vitrine (shop_frames_list), não daqui. */
export interface MyShopFrame {
  slotId: string;
  name: string;
  artKind: 'base' | 'image' | 'source';
  /** Arte que o dono veste (snapshot; nunca trocada pelo painel). */
  art: ShopFrameArt;
  capturedAt: string | null;
}

/** Rascunho guardado no servidor (ainda NÃO está na loja). O
 * servidor identifica o rascunho por draftId (admin_shop_draft_*,
 * só UID 1): autosave edita o mesmo draftId, publicar/descartar
 * apontam para ele. Campos podem vir incompletos do servidor
 * (nome/preço nulos) — a tela normaliza sem inventar publicação. */
export interface ShopFrameServerDraft extends ShopFrameDraft {
  draftId: number;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export type ShopFrameDraftsLoad =
  | { status: 'server'; drafts: ShopFrameServerDraft[] }
  | { status: 'missing' }
  | { status: 'failed'; message: string };

export type ShopFrameDraftSave =
  | { status: 'server'; draft: ShopFrameServerDraft }
  | { status: 'missing' }
  | { status: 'failed'; message: string };

export type ShopFramesLoad =
  | { status: 'server'; overrides: ShopFrameOverride[] }
  | { status: 'missing' }
  | { status: 'failed'; message: string };

export type ShopFrameSave =
  | { status: 'server'; override: ShopFrameOverride }
  | { status: 'missing' }
  | { status: 'failed'; message: string };


/** Molduras do painel que podem substituir um slot da loja.
 * Oficial (só UID 1) e Constelações do baú (permanentes do pet)
 * ficam fora: pôr na loja quebraria a regra delas. */
export function panelSourceFrames(): AccessoryItem[] {
  const frames = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];
  return frames.filter((i) => i.unlock.type === 'panel');
}

/** Slots fixos da loja hoje (base que o painel pode trocar/excluir). */
export function staticShopFrames(): AccessoryItem[] {
  const frames = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame')?.items ?? [];
  return frames.filter((i) => i.unlock.type === 'shop');
}

/* ---------------- mescla override -> item do catálogo ---------------- */

function overrideToItem(
  override: ShopFrameOverride,
  mine?: MyShopFrame,
): AccessoryItem | null {
  const base = staticShopFrames().find((i) => i.id === override.slotId);
  const source = override.sourceFrameId
    ? panelSourceFrames().find((i) => i.id === override.sourceFrameId)
    : undefined;
  if (override.sourceFrameId && !source) return null;
  if (override.imageUrl && !isAppFrameImageUrl(override.imageUrl)) return null;
  const art = source ?? base;
  return {
    id: override.slotId,
    name: override.name,
    desc: override.desc || art?.desc || 'Moldura da loja do Fallou.',
    badge: 'Você',
    bg: art?.bg ?? 'linear-gradient(135deg,#a855f7,#7c3aed)',
    fg: art?.fg,
    animClass: source ? source.animClass : override.imageUrl ? undefined : base?.animClass,
    unlock: { type: 'shop', price: Math.max(1, Math.round(override.price7 / 4)) },
    price7: override.price7,
    durations: cleanDurations(override.durations),
    shopHidden: override.hidden,
    dynamicImage: override.imageUrl ?? undefined,
    sourceFrameId: override.sourceFrameId ?? undefined,
    frameScale: override.frameScale,
    frameCenter: override.frameCenter,
    // Minha arte congelada difere da vitrine: mochila/loja me
    // renderizam por ela; a vitrine (compra nova) usa a arte atual.
    ownedArtFrameId: mine && ownedArtDiffersFromCurrent(mine.art, {
      imageUrl: override.imageUrl,
      sourceFrameId: override.sourceFrameId,
      frameScale: override.frameScale,
      frameCenter: override.frameCenter,
    }) ? ownedArtFrameId(override.slotId) : undefined,
  };
}

/** Item sintético da arte congelada de um dono (fora do catálogo):
 * existe para o AvatarBadge resolver o id sintético — `<slot>#minha-arte`
 * para o próprio dono e `<slot>#dono-<uid>` quando um terceiro vê o
 * dono (lote complementar 097, lib/ownerFrameArt.ts). Arte 'base'
 * resolve a imagem pintada pelo catálogo base (baseFrameId) com a
 * geometria do catálogo: o snapshot base sem override grava o
 * sentinela 160/[50,50] do servidor, que não é o encaixe da arte.
 * Snapshot inválido (fonte fora do painel, imagem fora do nosso
 * Cloudinary assinado) devolve null: quem chama cai para a arte
 * atual, nunca quebra o avatar. */
export function snapshotArtItem(
  id: string,
  mine: { slotId: string; name: string; artKind: 'base' | 'image' | 'source'; art: ShopFrameArt },
  current?: { name: string; desc: string; price7: number; durations: number[]; hidden: boolean },
): AccessoryItem | null {
  const source = mine.art.sourceFrameId
    ? panelSourceFrames().find((i) => i.id === mine.art.sourceFrameId)
    : undefined;
  if (mine.art.sourceFrameId && !source) return null;
  if (mine.art.imageUrl && !isAppFrameImageUrl(mine.art.imageUrl)) return null;
  const base = baseFrameItem(mine.slotId);
  const isBaseArt = !mine.art.imageUrl && !mine.art.sourceFrameId;
  const art = source ?? base;
  return {
    id,
    name: mine.name || current?.name || mine.slotId,
    desc: current?.desc ?? '',
    badge: 'Você',
    bg: art?.bg ?? 'linear-gradient(135deg,#a855f7,#7c3aed)',
    fg: art?.fg,
    animClass: source ? source.animClass : mine.art.imageUrl ? undefined : base?.animClass,
    unlock: { type: 'shop', price: Math.max(1, Math.round((current?.price7 ?? 40) / 4)) },
    price7: current?.price7,
    durations: current ? cleanDurations(current.durations) : undefined,
    shopHidden: current?.hidden,
    dynamicImage: mine.art.imageUrl ?? undefined,
    sourceFrameId: mine.art.sourceFrameId ?? undefined,
    baseFrameId: isBaseArt ? mine.slotId : undefined,
    frameScale: isBaseArt ? (base?.frameScale ?? mine.art.frameScale) : mine.art.frameScale,
    frameCenter: isBaseArt ? (base?.frameCenter ?? mine.art.frameCenter) : mine.art.frameCenter,
    ownedArtOnly: true,
  };
}

function ownedArtItem(override: ShopFrameOverride, mine: MyShopFrame): AccessoryItem | null {
  return snapshotArtItem(ownedArtFrameId(override.slotId), mine, override);
}

/** Arte ATUAL da vitrine de um slot da loja (o que compra nova
 * veste), ou null se o id não é slot de loja conhecido. Sem
 * override, a arte atual é a original do catálogo base. Usado por
 * terceiros para decidir snapshot × vitrine (ownerFrameArt). */
export function currentShopFrameArt(slotId: string): {
  art: ShopFrameArt;
  item: AccessoryItem;
} | null {
  const item = findAccessory('frame', slotId);
  if (!item || item.unlock.type !== 'shop' || item.ownedArtOnly) return null;
  const isDynamic = dynamicShopFrameItems().some((i) => i.id === slotId);
  if (!isDynamic) {
    // Slot fixo sem override: arte original do catálogo.
    return {
      item,
      art: {
        imageUrl: null,
        sourceFrameId: null,
        frameScale: item.frameScale ?? 160,
        frameCenter: item.frameCenter ?? [50, 50],
      },
    };
  }
  return {
    item,
    art: {
      imageUrl: item.dynamicImage ?? null,
      sourceFrameId: item.sourceFrameId ?? null,
      frameScale: item.frameScale ?? 160,
      frameCenter: item.frameCenter ?? [50, 50],
    },
  };
}

// Última arte congelada conhecida: reaplicar a vitrine (prévia do
// painel, arquivar) sem passar myFrames NÃO pode apagar o registro
// da minha arte — senão mochila/palco voltam à arte nova do slot.
let lastMyFrames: MyShopFrame[] = [];

/** Aplica os overrides no registro que loja/mochila/avatar leem.
 * myFrames omitido = mantém a última arte congelada conhecida;
 * passar [] limpa de propósito (troca de conta/sem snapshot). */
export function applyShopFrameOverrides(
  overrides: ShopFrameOverride[],
  myFrames?: MyShopFrame[],
): AccessoryItem[] {
  if (myFrames !== undefined) lastMyFrames = myFrames;
  const mineBySlot = new Map(lastMyFrames.map((m) => [m.slotId, m]));
  const items = overrides
    .map((o) => overrideToItem(o, mineBySlot.get(o.slotId)))
    .filter((i): i is AccessoryItem => i !== null);
  const ownedArt = overrides
    .filter((o) => items.some((i) => i.id === o.slotId && i.ownedArtFrameId))
    .map((o) => ownedArtItem(o, mineBySlot.get(o.slotId)!))
    .filter((i): i is AccessoryItem => i !== null);
  setDynamicShopFrames([...items, ...ownedArt]);
  return items;
}

/* ---------------- arte do celular: conferir antes de subir ---------------- */

export interface FrameArtCheck {
  ok: boolean;
  message: string;
  /** Escala/centro sugeridos pela medição do furo (quando ok). */
  frameScale?: number;
  frameCenter?: [number, number];
}

/**
 * Moldura pronta precisa: PNG/WebP/GIF com transparência, quase
 * quadrada, cantos transparentes e furo central livre (a foto aparece
 * por dentro; arte opaca no meio viraria tampão sobre o rosto).
 * Mede o furo no alfa para sugerir escala/centro — o Gabriel ainda
 * ajusta na prévia com a foto dele.
 */
export async function checkFrameArtFile(file: File): Promise<FrameArtCheck> {
  if (!/^image\/(png|webp|gif)$/.test(file.type)) {
    return { ok: false, message: 'Moldura pronta precisa ser PNG, WebP ou GIF com fundo transparente. JPG não tem transparência.' };
  }
  if (file.size === 0 || file.size > 8 * 1024 * 1024) {
    return { ok: false, message: 'Arquivo vazio ou grande demais (máximo 8 MB).' };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, message: 'Não consegui abrir essa imagem neste aparelho. Tente outro arquivo.' };
  }
  try {
    const { width, height } = bitmap;
    if (width < 256 || height < 256) {
      return { ok: false, message: 'Imagem pequena demais: a moldura precisa de pelo menos 256×256 para não borrar na foto.' };
    }
    const ratio = width / height;
    if (ratio < 0.85 || ratio > 1.18) {
      return { ok: false, message: 'A moldura precisa ser quase quadrada (a foto é redonda e fica no centro).' };
    }
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ok: false, message: 'Não consegui conferir a transparência neste aparelho.' };
    ctx.drawImage(bitmap, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const alphaAt = (x: number, y: number) => data[(y * size + x) * 4 + 3];
    const corners = [alphaAt(2, 2), alphaAt(size - 3, 2), alphaAt(2, size - 3), alphaAt(size - 3, size - 3)];
    if (corners.some((a) => a > 24)) {
      return { ok: false, message: 'Os cantos precisam ser transparentes — essa arte parece ter fundo fechado.' };
    }
    if (alphaAt(size / 2, size / 2) > 24) {
      return { ok: false, message: 'O meio da moldura precisa ser transparente (é onde a foto aparece).' };
    }
    // Furo: maior círculo central transparente aproximado pela linha do meio.
    let left = size / 2;
    while (left > 0 && alphaAt(left - 1, size / 2) <= 24) left -= 1;
    let right = size / 2;
    while (right < size - 1 && alphaAt(right + 1, size / 2) <= 24) right += 1;
    let top = size / 2;
    while (top > 0 && alphaAt(size / 2, top - 1) <= 24) top -= 1;
    let bottom = size / 2;
    while (bottom < size - 1 && alphaAt(size / 2, bottom + 1) <= 24) bottom += 1;
    const holeW = right - left;
    const holeH = bottom - top;
    if (holeW < size * 0.3 || holeH < size * 0.3) {
      return { ok: false, message: 'O furo do meio é pequeno demais para a foto aparecer.' };
    }
    const hole = Math.min(holeW, holeH) / size;
    const frameScale = Math.min(220, Math.max(100, Math.round(100 / hole)));
    const frameCenter: [number, number] = [
      Math.round(((left + right) / 2 / size) * 1000) / 10,
      Math.round(((top + bottom) / 2 / size) * 1000) / 10,
    ];
    return {
      ok: true,
      message: 'Arte aprovada: transparente, quadrada e com furo livre no meio.',
      frameScale,
      frameCenter,
    };
  } finally {
    bitmap.close();
  }
}

/* ---------------- servidor (RPCs da migração 097) ---------------- */

interface OverrideRow {
  slot_id: string;
  name: string;
  descr: string | null;
  image_url: string | null;
  source_frame_id: string | null;
  price7: number;
  durations: number[] | null;
  hidden: boolean;
  frame_scale: number;
  frame_center_x: number;
  frame_center_y: number;
  updated_by: number | null;
  updated_at: string | null;
}

function rowToOverride(row: OverrideRow): ShopFrameOverride {
  return {
    slotId: row.slot_id,
    name: row.name,
    desc: row.descr ?? '',
    imageUrl: row.image_url,
    sourceFrameId: row.source_frame_id,
    price7: row.price7,
    durations: cleanDurations(row.durations),
    hidden: Boolean(row.hidden),
    frameScale: row.frame_scale,
    frameCenter: [row.frame_center_x, row.frame_center_y],
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

function isMissingRpc(message: string): boolean {
  return /shop_frames_list|shop_frame_art_owned|admin_shop_frame_save|admin_shop_draft|schema cache|does not exist|PGRST202/i.test(message);
}

interface DraftRow {
  draft_id: number;
  slot_id: string;
  name: string | null;
  descr: string | null;
  image_url: string | null;
  source_frame_id: string | null;
  price7: number | null;
  durations: number[] | null;
  hidden: boolean;
  frame_scale: number;
  frame_center_x: number;
  frame_center_y: number;
  status: string;
  created_at: string | null;
  updated_at: string | null;
  published_at: string | null;
}

function rowToServerDraft(row: DraftRow): ShopFrameServerDraft {
  return {
    draftId: Number(row.draft_id),
    slotId: row.slot_id,
    name: row.name ?? '',
    desc: row.descr ?? '',
    imageUrl: row.image_url,
    sourceFrameId: row.source_frame_id,
    // Rascunho incompleto: preço/prazos ainda não escolhidos viram
    // 0/padrão na tela e a validação de publicar continua barrando.
    price7: row.price7 ?? 0,
    durations: cleanDurations(row.durations),
    hidden: Boolean(row.hidden),
    frameScale: row.frame_scale,
    frameCenter: [row.frame_center_x, row.frame_center_y],
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function draftParams(draft: ShopFrameDraft) {
  return {
    p_slot_id: draft.slotId,
    p_name: draft.name.trim(),
    p_descr: draft.desc.trim(),
    p_image_url: draft.imageUrl,
    p_source_frame_id: draft.sourceFrameId,
    p_price7: draft.price7,
    p_durations: cleanDurations(draft.durations),
    p_hidden: draft.hidden,
    p_frame_scale: draft.frameScale,
    p_frame_center_x: draft.frameCenter[0],
    p_frame_center_y: draft.frameCenter[1],
  };
}

/** Lê a vitrine dinâmica. Sem a 097, `missing` (catálogo fixo manda). */
export async function loadShopFrameOverrides(): Promise<ShopFramesLoad> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('shop_frames_list');
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: 'Não consegui ler a loja do servidor agora.' };
    }
    const rows = (data ?? []) as OverrideRow[];
    return { status: 'server', overrides: rows.map(rowToOverride) };
  } catch {
    return { status: 'failed', message: 'Não consegui ler a loja do servidor agora.' };
  }
}

/** Carrega e aplica no app inteiro (abertura do app e após salvar).
 * uid = dono logado, para ler a arte congelada das compras dele
 * (shop_frame_art_owned). Sem uid, aplica só a vitrine e mantém a
 * última arte conhecida; uid inválido limpa a arte de outra conta. */
export async function refreshShopFrames(
  uid?: string | number | null,
): Promise<ShopFramesLoad> {
  const [loaded, mine] = await Promise.all([
    loadShopFrameOverrides(),
    uid === undefined ? Promise.resolve(null) : loadOwnedFrameArt(uid),
  ]);
  if (loaded.status === 'server') {
    if (mine === null) {
      applyShopFrameOverrides(loaded.overrides);
    } else {
      applyShopFrameOverrides(
        loaded.overrides,
        mine.status === 'server' ? mine.frames : [],
      );
    }
  }
  return loaded;
}

/** Arte congelada das compras de um dono (shop_frame_art_owned,
 * pública: arte vestida não é dado pessoal). Vale para o próprio
 * usuário (mochila/palco/loja dele) e é a fonte para telas de
 * outros donos resolverem a arte certa. Sem a RPC, `missing`:
 * a vitrine manda (comportamento anterior, sem fingir snapshot). */
export async function loadOwnedFrameArt(
  uid: string | number | null | undefined,
): Promise<
  | { status: 'server'; frames: MyShopFrame[] }
  | { status: 'missing' }
  | { status: 'failed'; message: string }
> {
  const n = uid !== undefined && uid !== null && /^[1-9]\d*$/.test(String(uid))
    ? Number(uid)
    : null;
  if (n === null) return { status: 'server', frames: [] };
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('shop_frame_art_owned', { p_uid: n });
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: 'Não consegui ler suas molduras do servidor agora.' };
    }
    const rows = (data ?? []) as {
      slot_id: string; name: string; descr: string | null;
      art_kind: 'base' | 'image' | 'source';
      image_url: string | null; source_frame_id: string | null;
      frame_scale: number; frame_center_x: number;
      frame_center_y: number; captured_at: string | null;
    }[];
    return {
      status: 'server',
      frames: rows.map((r) => ({
        slotId: r.slot_id,
        name: r.name,
        artKind: r.art_kind,
        art: {
          imageUrl: r.image_url,
          sourceFrameId: r.source_frame_id,
          frameScale: r.frame_scale,
          frameCenter: [r.frame_center_x, r.frame_center_y],
        },
        capturedAt: r.captured_at,
      })),
    };
  } catch {
    return { status: 'failed', message: 'Não consegui ler suas molduras do servidor agora.' };
  }
}

/** Salva direto (arquivar/restaurar do painel). Só o UID 1 passa no
 * servidor; erro dele volta em português. Salvar direto NÃO toca em
 * snapshot de comprador nem apaga rascunho guardado do slot. */
export async function saveShopFrameOverride(draft: ShopFrameDraft): Promise<ShopFrameSave> {
  const invalid = validateShopFrameDraft(draft);
  if (invalid) return { status: 'failed', message: invalid };
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('admin_shop_frame_save', draftParams(draft));
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: error.message || 'O servidor recusou salvar a moldura.' };
    }
    const row = (Array.isArray(data) ? data[0] : data) as OverrideRow | undefined;
    if (!row) return { status: 'failed', message: 'O servidor não confirmou a moldura salva.' };
    return { status: 'server', override: rowToOverride(row) };
  } catch {
    return { status: 'failed', message: 'Sem conexão para salvar a moldura. Nada foi alterado.' };
  }
}

/* ---------------- rascunho no servidor (regra 3) ----------------
 * Autosave do painel grava aqui; NADA disto aparece na loja até
 * publicar. Só UID 1 cria/edita/LÊ/publica/descarta (UID 2/3 leem a
 * vitrine publicada, nunca o rascunho — a tela nem chama isto). */

/** Rascunhos guardados, só UID 1. Um por slot na tela: se houver
 * mais de um rascunho aberto do mesmo slot no servidor, vale o
 * mais recente (os outros não são publicados por esta tela). */
export async function loadShopFrameDrafts(): Promise<ShopFrameDraftsLoad> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('admin_shop_draft_list');
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: 'Não consegui ler os rascunhos do servidor agora.' };
    }
    const drafts = ((data ?? []) as DraftRow[]).map(rowToServerDraft);
    const latestBySlot = new Map<string, ShopFrameServerDraft>();
    for (const draft of drafts) {
      const cur = latestBySlot.get(draft.slotId);
      if (!cur || draft.draftId > cur.draftId) latestBySlot.set(draft.slotId, draft);
    }
    return { status: 'server', drafts: [...latestBySlot.values()] };
  } catch {
    return { status: 'failed', message: 'Não consegui ler os rascunhos do servidor agora.' };
  }
}

/** Guarda o rascunho no servidor (autosave). draftId nulo cria;
 * preenchido edita o mesmo rascunho. Não publica nada. */
export async function saveShopFrameDraft(
  draft: ShopFrameDraft,
  draftId?: number | null,
): Promise<ShopFrameDraftSave> {
  const invalid = validateShopFrameDraft(draft);
  if (invalid) return { status: 'failed', message: invalid };
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('admin_shop_draft_save', {
      p_draft_id: draftId ?? null,
      ...draftParams(draft),
    });
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: error.message || 'O servidor recusou guardar o rascunho.' };
    }
    const row = (Array.isArray(data) ? data[0] : data) as DraftRow | undefined;
    if (!row) return { status: 'failed', message: 'O servidor não confirmou o rascunho guardado.' };
    return { status: 'server', draft: rowToServerDraft(row) };
  } catch {
    return { status: 'failed', message: 'Sem conexão para guardar o rascunho. Ele ainda não está no servidor.' };
  }
}

/** Descarta o rascunho (marca discarded no servidor). A vitrine
 * publicada, a posse e o snapshot não mudam. */
export async function discardShopFrameDraft(
  draftId: number,
): Promise<ShopFrameDraftSave | { status: 'server'; draft: null }> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { error } = await sb.rpc('admin_shop_draft_delete', { p_draft_id: draftId });
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: error.message || 'O servidor recusou descartar o rascunho.' };
    }
    return { status: 'server', draft: null };
  } catch {
    return { status: 'failed', message: 'Sem conexão para descartar o rascunho. Nada foi alterado.' };
  }
}

/** Publica o rascunho guardado: vira vitrine com a mesma validação
 * do salvar direto e o rascunho fecha como published no servidor
 * (republicar o mesmo é recusado). Snapshot de quem já comprou
 * não é tocado: arte nova só para compra nova. */
export async function publishShopFrameDraft(draftId: number): Promise<ShopFrameSave> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  try {
    const { data, error } = await sb.rpc('admin_shop_draft_publish', { p_draft_id: draftId });
    if (error) {
      return isMissingRpc(error.message ?? '')
        ? { status: 'missing' }
        : { status: 'failed', message: error.message || 'O servidor recusou publicar o rascunho.' };
    }
    const row = (Array.isArray(data) ? data[0] : data) as OverrideRow | undefined;
    if (!row) return { status: 'failed', message: 'O servidor não confirmou a publicação.' };
    return { status: 'server', override: rowToOverride(row) };
  } catch {
    return { status: 'failed', message: 'Sem conexão para publicar. Nada foi alterado na loja.' };
  }
}
