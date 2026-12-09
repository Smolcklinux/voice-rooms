import type { GiftDef } from './types';

/** Preços dos presentes em OUROS (a moeda do jogo). A loja usa cristais. */
export const GIFT_CATALOG: GiftDef[] = [
  { id: 'rose', name: 'Rosa', icon: 'rose', price: 10, color: '#ef4444' },
  { id: 'heart', name: 'Coração', icon: 'heart', price: 25, color: '#ec4899' },
  { id: 'kiss', name: 'Beijo', icon: 'kiss', price: 40, color: '#f43f5e' },
  { id: 'beer', name: 'Cerveja', icon: 'beer', price: 60, color: '#f59e0b' },
  { id: 'cake', name: 'Bolo', icon: 'cake', price: 99, color: '#f472b6' },
  { id: 'crown', name: 'Coroa', icon: 'crown', price: 199, color: '#fbbf24' },
  { id: 'car', name: 'Carro', icon: 'car', price: 299, color: '#ef4444' },
  { id: 'rocket', name: 'Foguete', icon: 'rocket', price: 499, color: '#8b5cf6' },
  { id: 'diamond', name: 'Diamante', icon: 'diamond', price: 999, color: '#38bdf8' },
  { id: 'castle', name: 'Castelo', icon: 'castle', price: 1999, color: '#a855f7' },
];

/** Ouros iniciais de uma conta nova. */
export const STARTING_GOLD = 1000;

export const RECHARGE_OPTIONS = [100, 500, 1000, 5000];
