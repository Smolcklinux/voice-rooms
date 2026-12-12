import type { GiftCategoryId, GiftDef } from './types';

/** Preços dos presentes em OUROS (a moeda do jogo). A loja usa cristais. */
export const GIFT_CATALOG: GiftDef[] = [
  { id: 'rose', categories: ['casal', 'lucky'], name: 'Rosa', icon: 'rose', price: 10, color: '#ef4444' },
  { id: 'heart', categories: ['casal'], name: 'Coração', icon: 'heart', price: 25, color: '#ec4899' },
  { id: 'kiss', categories: ['casal', 'novos'], name: 'Beijo', icon: 'kiss', price: 40, color: '#f43f5e' },
  { id: 'beer', categories: ['lucky', 'novos'], name: 'Cerveja', icon: 'beer', price: 60, color: '#f59e0b' },
  { id: 'cake', categories: ['lucky', 'casal'], name: 'Bolo', icon: 'cake', price: 99, color: '#f472b6' },
  { id: 'crown', categories: ['vip', 'aristocracia'], name: 'Coroa', icon: 'crown', price: 199, color: '#fbbf24' },
  { id: 'car', categories: ['vip', 'novos'], name: 'Carro', icon: 'car', price: 299, color: '#ef4444' },
  { id: 'rocket', categories: ['novos', 'exclusivos'], name: 'Foguete', icon: 'rocket', price: 499, color: '#8b5cf6' },
  { id: 'diamond', categories: ['exclusivos', 'aristocracia'], name: 'Diamante', icon: 'diamond', price: 999, color: '#38bdf8' },
  { id: 'castle', categories: ['aristocracia', 'vip', 'exclusivos'], name: 'Castelo', icon: 'castle', price: 1999, color: '#a855f7' },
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

/** Evento do app entrega presente na bolsa do usuário. */
export function addGiftToBag(uid: string, giftId: string, qty = 1, from = 'Evento'): BagGift[] {
  const bag = loadGiftBag(uid);
  const found = bag.find((b) => b.giftId === giftId);
  if (found) found.qty += qty;
  else bag.push({ giftId, qty, from });
  saveGiftBag(uid, bag);
  return bag;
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
