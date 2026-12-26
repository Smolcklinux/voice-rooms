import type { GiftDef } from './types';

/**
 * Preços dos presentes em CRISTAIS (Gabriel, 2026-12-14). Ouro é para
 * a loja do pet, renovação de moldura expirada e jogos.
 *
 * Categorias (Gabriel, 2026-12-14 — cada presente na sua categoria):
 * - 'casal'       = aba Interação (romance/festa para mandar junto)
 * - 'lucky'       = aba Sorte (SÓ os Lucky de retorno fixo)
 * - 'vip'         = aba VIP (status)
 * - 'exclusivos'  = aba Exclusivo (só exclusivos, com trava de nível)
 * - 'pet'         = aba Fã-Clube (pet é o protagonista do presente)
 * - 'aristocracia'= marca interna dos presentes de riqueza alta
 * A aba Popular não é categoria: mostra TODOS, mais mandados primeiro.
 */
/** Presente do catálogo com prazo opcional do selo "Novo" (M7). */
export type CatalogGift = GiftDef & {
  /** Último dia (AAAA-MM-DD) em que o selo "Novo" aparece. */
  badgeUntil?: string;
};

export const GIFT_CATALOG: CatalogGift[] = [
  { id: 'rose', categories: ['casal'], name: 'Rosa', icon: 'rose', price: 10, color: '#ef4444' },
  { id: 'heart', categories: ['casal'], name: 'Coração', icon: 'heart', price: 25, color: '#ec4899' },
  { id: 'heart-balloon', categories: ['casal'], name: 'Balão de Coração', icon: 'heart', price: 35, color: '#f43f5e', badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'kiss', categories: ['casal', 'pet'], name: 'Buquê Apaixonado', icon: 'rose', price: 40, color: '#f43f5e', video: true, badge: 'Casal' },
  { id: 'beer', categories: ['casal', 'pet'], name: 'Pet DJ da Festa', icon: 'music', price: 60, color: '#f59e0b', video: true, badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'cake', categories: ['pet'], name: 'Estrela do Pet', icon: 'star', price: 99, color: '#fbbf24' },
  { id: 'pet-cake', categories: ['casal', 'pet'], name: 'Bolo do Pet', icon: 'cake', price: 149, color: '#ec4899', badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'crown', categories: ['vip', 'aristocracia'], name: 'Diamante', icon: 'diamond', price: 199, color: '#38bdf8', badge: 'VIP' },
  { id: 'shooting-star', categories: ['casal'], name: 'Estrela Cadente', icon: 'star', price: 249, color: '#06b6d4', badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'car', categories: ['vip'], name: 'Foguete', icon: 'rocket', price: 299, color: '#fb923c' },
  { id: 'crystal-flower', categories: ['casal', 'vip'], name: 'Flor de Cristal', icon: 'diamond', price: 399, color: '#22d3ee', badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'rocket', categories: ['exclusivos', 'vip', 'aristocracia'], name: 'Super Foguete', icon: 'rocket', price: 499, color: '#8b5cf6', minWealthLevel: 3 },
  { id: 'popcorn', categories: ['casal', 'vip', 'pet'], name: 'Pipoca de Ouro', icon: 'popcorn', price: 499, color: '#f59e0b', badge: 'Novo', badgeUntil: '2026-12-28' },
  { id: 'gold-trophy', categories: ['vip'], name: 'Troféu de Ouro', icon: 'crown', price: 599, color: '#f59e0b', badge: 'VIP' },
  { id: 'diamond', categories: ['exclusivos', 'aristocracia', 'casal', 'pet'], name: 'Alianças do Pet', icon: 'diamond', price: 999, color: '#ec4899', video: true, badge: 'Casal', minWealthLevel: 3 },
  { id: 'gold-plane', categories: ['exclusivos', 'vip', 'aristocracia'], name: 'Aviãozinho de Ouro', icon: 'rocket', price: 1499, color: '#fbbf24', badge: 'VIP', minWealthLevel: 3 },
  { id: 'castle', categories: ['exclusivos', 'vip', 'aristocracia', 'pet'], name: 'Castelo Fallou', icon: 'castle', price: 1999, color: '#8b5cf6', video: true, badge: 'VIP', minWealthLevel: 3 },
  { id: 'royal-crown', categories: ['exclusivos', 'vip', 'aristocracia'], name: 'Coroa Real', icon: 'crown', price: 1999, color: '#fbbf24', badge: 'VIP', minWealthLevel: 3 },
  // Presentes Lucky do Gemini (Gabriel, 2026-12-14): retorno FIXO
  // garantido por marcos de combo, sem sorte. Banco: migração 045.
  { id: 'lucky-clover', categories: ['lucky'], name: 'Trevo de Cristal', icon: 'star', price: 10, color: '#22d3ee', badge: 'Lucky', lucky: true },
  { id: 'lucky-star', categories: ['lucky', 'pet'], name: 'Estrela da Sorte', icon: 'star', price: 50, color: '#f59e0b', badge: 'Lucky', lucky: true },
  { id: 'lucky-chest', categories: ['lucky', 'vip'], name: 'Baú Soberano', icon: 'castle', price: 250, color: '#8b5cf6', badge: 'Lucky', lucky: true },
  // 6 presentes EXCLUSIVOS novos (Gabriel, 2026-12-14), arte do Gemini (Gabriel pediu, as SVG ficaram fracas). Preços PROPOSTOS em escada de status, aguardando confirmação.
  // Trava: Aristocracia Lv.3+ nos quatro primeiros e Lv.5+ nos dois
  // mais caros (proposta documentada). O banco só aceita os IDs novos
  // depois da migração 046 (preparada, não aplicada) — sem ela o envio
  // mostra o erro real do banco e nada é debitado.
  { id: 'pet-yacht', categories: ['exclusivos', 'vip', 'pet'], name: 'Iate do Pet', icon: 'car', price: 799, color: '#06b6d4', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 3 },
  { id: 'neon-limo', categories: ['exclusivos', 'vip'], name: 'Limousine Neon', icon: 'car', price: 1199, color: '#8b5cf6', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 3 },
  { id: 'gold-helicopter', categories: ['exclusivos', 'vip', 'aristocracia'], name: 'Helicóptero de Ouro', icon: 'rocket', price: 1599, color: '#f59e0b', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 3 },
  { id: 'pet-island', categories: ['exclusivos', 'vip', 'aristocracia', 'casal', 'pet'], name: 'Ilha do Pet', icon: 'castle', price: 2499, color: '#10b981', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 3 },
  { id: 'sovereign-throne', categories: ['exclusivos', 'vip', 'aristocracia'], name: 'Trono do Soberano', icon: 'crown', price: 2999, color: '#fbbf24', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 5 },
  { id: 'fallou-planet', categories: ['exclusivos', 'vip', 'aristocracia', 'pet'], name: 'Planeta Fallou', icon: 'star', price: 4999, color: '#8b5cf6', badge: 'Novo', badgeUntil: '2026-12-28', minWealthLevel: 5 },
];

/**
 * Selo visível do presente hoje: "Novo" tem prazo no catálogo e some
 * depois dele (nunca é eterno); os demais selos ficam. Sem data no
 * catálogo, "Novo" não aparece — prazo é obrigatório para esse selo.
 */
export function visibleGiftBadge(gift: CatalogGift, now = new Date()): string | undefined {
  if (!gift.badge) return undefined;
  if (gift.badge !== 'Novo') return gift.badge;
  if (!gift.badgeUntil) return undefined;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return today <= gift.badgeUntil ? gift.badge : undefined;
}

/** Nível de Aristocracia exigido para enviar (0 = sem trava). */
export function giftLockLevel(gift: GiftDef): number {
  return gift.minWealthLevel ?? 0;
}

export function isGiftLocked(gift: GiftDef, wealthLevel: number): boolean {
  return wealthLevel < giftLockLevel(gift);
}

/**
 * Popularidade local: quantas unidades de cada presente ESTE usuário já
 * mandou (neste aparelho). Alimenta a aba Popular — mais mandados
 * primeiro; sem histórico, a ordem é a escada de preço.
 */
function popularityKey(uid: string): string {
  return `fallou.giftSentCount.${uid}`;
}

export function loadGiftSendCounts(uid: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(popularityKey(uid));
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const counts: Record<string, number> = {};
    for (const g of GIFT_CATALOG) {
      const n = Number(parsed[g.id]);
      if (Number.isFinite(n) && n > 0) counts[g.id] = Math.floor(n);
    }
    return counts;
  } catch {
    return {};
  }
}

export function recordGiftPopularity(uid: string, giftId: string, qty: number): void {
  try {
    const counts = loadGiftSendCounts(uid);
    counts[giftId] = (counts[giftId] ?? 0) + Math.max(1, Math.floor(qty) || 1);
    localStorage.setItem(popularityKey(uid), JSON.stringify(counts));
  } catch {
    // ignora — popularidade é só ordenação da aba Popular
  }
}

/** Todos os presentes, mais mandados primeiro; empate/sem histórico = preço. */
export function sortByPopularity(
  gifts: GiftDef[],
  counts: Record<string, number>,
): GiftDef[] {
  return [...gifts].sort(
    (a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0) || a.price - b.price,
  );
}

/** Ouros iniciais de uma conta nova. */
export const STARTING_GOLD = 1000;

export const RECHARGE_OPTIONS = [100, 500, 1000, 5000];

/**
 * Bolsa de presentes LOCAL — DESLIGADA (frente presentes, 2026-12-26).
 * Ninguém ganha presente de bolsa e esta lista vive no aparelho:
 * editá-la enviaria presente sem débito no servidor. A aba Mochila
 * saiu da loja e o envio fromBag é bloqueado na porta única
 * (RoomView, fail-closed). As funções ficam só para não quebrar
 * leitura antiga; bolsa de verdade nasce no servidor, com prova.
 */
export interface BagGift {
  giftId: string;
  qty: number;
  from: string; // origem (ex.: nome do evento)
}

function bagKey(uid: string): string {
  return `fallou.giftBag.${uid}`;
}

export function loadGiftBag(uid: string): BagGift[] {
  try {
    const raw = localStorage.getItem(bagKey(uid));
    const list = raw ? (JSON.parse(raw) as BagGift[]) : [];
    return Array.isArray(list)
      ? list.filter((b) => GIFT_CATALOG.some((g) => g.id === b.giftId) && b.qty > 0)
      : [];
  } catch {
    return [];
  }
}

export function saveGiftBag(uid: string, bag: BagGift[]): void {
  try {
    localStorage.setItem(bagKey(uid), JSON.stringify(bag.filter((b) => b.qty > 0)));
  } catch {
    // ignora
  }
}

/** Consome 1 presente da bolsa; devolve false se não tinha. */
export function consumeBagGift(uid: string, giftId: string): boolean {
  const bag = loadGiftBag(uid);
  const found = bag.find((b) => b.giftId === giftId);
  if (!found || found.qty <= 0) return false;
  found.qty -= 1;
  saveGiftBag(uid, bag);
  return true;
}
