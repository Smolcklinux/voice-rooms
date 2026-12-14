import type { GiftCategoryId, GiftDef } from './types';

/** Preços dos presentes em CRISTAIS (Gabriel, 2026-12-14; números mantidos da época do ouro). Ouro é para a loja do pet e renovação de moldura expirada. */
export const GIFT_CATALOG: GiftDef[] = [
  { id: 'rose', categories: ['casal', 'lucky', 'pet'], name: 'Rosa', icon: 'rose', price: 10, color: '#ef4444' },
  { id: 'heart', categories: ['casal', 'pet'], name: 'Coração', icon: 'heart', price: 25, color: '#ec4899' },
  { id: 'kiss', categories: ['casal', 'novos', 'pet'], name: 'Buquê Apaixonado', icon: 'rose', price: 40, color: '#f43f5e', video: true, badge: 'Casal' },
  { id: 'beer', categories: ['lucky', 'novos', 'pet'], name: 'Pet DJ da Festa', icon: 'music', price: 60, color: '#f59e0b', video: true, badge: 'Novo' },
  { id: 'cake', categories: ['lucky', 'pet'], name: 'Estrela do Pet', icon: 'star', price: 99, color: '#fbbf24' },
  { id: 'crown', categories: ['vip', 'aristocracia', 'pet'], name: 'Diamante', icon: 'diamond', price: 199, color: '#38bdf8', badge: 'VIP' },
  { id: 'car', categories: ['lucky', 'novos', 'pet'], name: 'Foguete', icon: 'rocket', price: 299, color: '#fb923c' },
  { id: 'rocket', categories: ['novos', 'exclusivos', 'pet'], name: 'Super Foguete', icon: 'rocket', price: 499, color: '#8b5cf6' },
  { id: 'diamond', categories: ['exclusivos', 'aristocracia', 'casal', 'pet'], name: 'Alianças do Pet', icon: 'diamond', price: 999, color: '#ec4899', video: true, badge: 'Casal' },
  { id: 'castle', categories: ['aristocracia', 'vip', 'exclusivos', 'pet'], name: 'Castelo Fallou', icon: 'castle', price: 1999, color: '#a855f7', video: true, badge: 'VIP' },
  // Presentes criados a pedido de Gabriel (design do Gemini, 2026-12-14).
  // Preços PROPOSTOS, aguardando confirmação: Pipoca 499, Coroa Real 1.999.
  // O banco só aceita os IDs novos depois da migração 039 (não aplicada).
  { id: 'popcorn', categories: ['lucky', 'novos', 'pet'], name: 'Pipoca de Ouro', icon: 'popcorn', price: 499, color: '#f59e0b', badge: 'Novo' },
  { id: 'royal-crown', categories: ['vip', 'aristocracia', 'exclusivos', 'pet'], name: 'Coroa Real', icon: 'crown', price: 1999, color: '#fbbf24', badge: 'VIP' },
  // Presentes novos pedidos por Gabriel (2026-12-14), arte própria do
  // Fallou. Preços PROPOSTOS. O banco só aceita os IDs novos depois da
  // migração 043 (preparada, não aplicada) — sem ela o envio mostra o
  // erro real do banco e nada é debitado.
  { id: 'heart-balloon', categories: ['casal', 'novos', 'pet'], name: 'Balão de Coração', icon: 'heart', price: 35, color: '#f43f5e', badge: 'Novo' },
  { id: 'pet-cake', categories: ['lucky', 'novos', 'pet'], name: 'Bolo do Pet', icon: 'cake', price: 149, color: '#ec4899', badge: 'Novo' },
  { id: 'shooting-star', categories: ['lucky', 'novos', 'pet'], name: 'Estrela Cadente', icon: 'star', price: 249, color: '#06b6d4', badge: 'Novo' },
  { id: 'crystal-flower', categories: ['casal', 'vip', 'novos', 'pet'], name: 'Flor de Cristal', icon: 'diamond', price: 399, color: '#22d3ee', badge: 'Novo' },
  { id: 'gold-trophy', categories: ['vip', 'novos', 'pet'], name: 'Troféu de Ouro', icon: 'crown', price: 599, color: '#f59e0b', badge: 'VIP' },
  { id: 'gold-plane', categories: ['vip', 'aristocracia', 'exclusivos', 'novos', 'pet'], name: 'Aviãozinho de Ouro', icon: 'rocket', price: 1499, color: '#fbbf24', badge: 'VIP' },
  // Presentes Lucky do Gemini (Gabriel, 2026-12-14): retorno FIXO
  // garantido por marcos de combo, sem sorte. Banco: migração 045.
  { id: 'lucky-clover', categories: ['lucky', 'novos', 'pet'], name: 'Trevo de Cristal', icon: 'star', price: 10, color: '#22d3ee', badge: 'Lucky', lucky: true },
  { id: 'lucky-star', categories: ['lucky', 'novos', 'pet'], name: 'Estrela da Sorte', icon: 'star', price: 50, color: '#f59e0b', badge: 'Lucky', lucky: true },
  { id: 'lucky-chest', categories: ['lucky', 'novos', 'pet'], name: 'Baú Soberano', icon: 'castle', price: 250, color: '#a855f7', badge: 'Lucky', lucky: true },
];

/** Ouros iniciais de uma conta nova. */
export const STARTING_GOLD = 1000;

export const RECHARGE_OPTIONS = [100, 500, 1000, 5000];

/** Categorias da caixa de presentes (ordem das abas; Bolsa é à parte). */
export const GIFT_CATEGORIES: { id: GiftCategoryId; label: string }[] = [
  { id: 'casal', label: 'Casal' },
  { id: 'lucky', label: 'Lucky' },
  { id: 'novos', label: 'Novos' },
  { id: 'exclusivos', label: 'Exclusivos' },
  { id: 'vip', label: 'VIP' },
  { id: 'aristocracia', label: 'Aristocracia' },
  { id: 'pet', label: 'Universo Pet' },
];

/**
 * Bolsa de presentes: presentes ganhos em eventos do app caem aqui e são
 * enviados de graça (consome 1 da bolsa). Guardada neste aparelho por conta.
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
