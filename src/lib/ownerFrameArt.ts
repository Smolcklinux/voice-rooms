/**
 * Arte congelada do dono vista por TERCEIROS (lote complementar da
 * loja 097 — veto condicional do fiscal 74/100).
 *
 * Regra Gabriel 2026-12-23: arte nova do slot NÃO muda quem já
 * comprou. O dono já via o snapshot (mochila/palco/loja dele); os
 * outros resolviam a moldura pelo slot_id do look/perfil e viam a
 * arte ATUAL na sala e no perfil dele. Este módulo fecha isso no
 * cliente, sem migração nova: a fonte é a RPC pública já existente
 * shop_frame_art_owned(p_uid), lida por loadOwnedFrameArt.
 *
 * Como funciona: o AvatarBadge recebe `ownerUid` + `frameId` (slot).
 * Enquanto resolve — e em qualquer falha — desenha o slot (arte
 * atual), nunca quebra nem some com o avatar. Se o snapshot do dono
 * difere da vitrine, registra o item sintético `<slot>#dono-<uid>`
 * (registro separado em accessories, fora do catálogo/loja) e o
 * AvatarBadge passa a desenhar por ele. Compra nova tem snapshot
 * igual à arte nova => desenha o slot, como todo mundo. Sem
 * snapshot (posse legada/grant de painel) => arte atual, honesto.
 *
 * Anti N+1: cache por uid (dedupe entre cadeiras/listas/perfil,
 * teto de 4 RPCs em voo, TTL 120s, falha 30s, LRU 256 donos) em
 * ownerFrameArtLogic.ts. Só busca para moldura de LOJA: painel,
 * baú, Oficial, nível etc. não têm snapshot de slot e nem chamam RPC.
 */
import { onDynamicShopFramesChange, registerOwnerFrameArtItem } from './accessories';
import {
  createOwnerArtCache,
  decideOwnerArt,
  isSyntheticFrameId,
  ownerArtFrameId,
  canonicalOwnerUid,
} from './ownerFrameArtLogic';
import { currentShopFrameArt, loadOwnedFrameArt, snapshotArtItem } from './shopFrames';

export { isSyntheticFrameId, ownerArtFrameId };

const cache = createOwnerArtCache(async (uid) => {
  const loaded = await loadOwnedFrameArt(uid);
  return loaded.status === 'server'
    ? { status: 'server', frames: loaded.frames }
    : { status: loaded.status };
});

/**
 * Resolve o id que o AvatarBadge deve desenhar para a moldura
 * `frameId` vestida pelo dono `ownerUid`, vista por outra pessoa
 * (ou pelo próprio dono fora da mochila: perfil/sala dele também
 * mostram a arte que ele comprou). Devolve sempre um id
 * renderizável: o sintético do snapshot, ou o próprio slot
 * (arte atual) em qualquer fallback. Nunca rejeita.
 */
export async function resolveOwnerFrameId(
  ownerUid: string | number | null | undefined,
  frameId: string | null | undefined,
): Promise<string | undefined> {
  if (!frameId) return undefined;
  if (isSyntheticFrameId(frameId)) return frameId;
  const uid = canonicalOwnerUid(ownerUid);
  if (!uid) return frameId;
  // Só slot de loja tem snapshot; o resto nem chama a RPC.
  const current = currentShopFrameArt(frameId);
  if (!current) return frameId;
  try {
    const bySlot = await cache.get(uid);
    const snapshot = bySlot?.get(frameId) ?? null;
    const decision = decideOwnerArt(snapshot, current.art);
    if (decision.kind !== 'snapshot') return frameId;
    const item = snapshotArtItem(ownerArtFrameId(uid, frameId), decision.snapshot, {
      name: current.item.name,
      desc: current.item.desc,
      price7: current.item.price7 ?? 40,
      durations: current.item.durations ?? [1, 3, 7, 31],
      hidden: Boolean(current.item.shopHidden),
    });
    // Snapshot inválido (arte fora das regras): arte atual, sem quebrar.
    if (!item) return frameId;
    registerOwnerFrameArtItem(item);
    return item.id;
  } catch {
    return frameId;
  }
}

/** Avisa quando a vitrine dinâmica (re)carrega: quem montou antes
 * do refreshShopFrames precisa re-decidir snapshot × arte atual,
 * senão ficaria com a arte de antes da vitrine chegar. */
export function onShopFramesCatalogChange(fn: () => void): () => void {
  return onDynamicShopFramesChange(fn);
}
