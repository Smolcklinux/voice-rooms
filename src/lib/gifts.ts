import type { GiftDef } from './types';

export const GIFT_CATALOG: GiftDef[] = [
  { id: 'rose', name: 'Rosa', emoji: '🌹', price: 10, color: '#ef4444' },
  { id: 'heart', name: 'Coração', emoji: '❤️', price: 25, color: '#ec4899' },
  { id: 'kiss', name: 'Beijo', emoji: '💋', price: 40, color: '#f43f5e' },
  { id: 'beer', name: 'Cerveja', emoji: '🍺', price: 60, color: '#f59e0b' },
  { id: 'cake', name: 'Bolo', emoji: '🎂', price: 99, color: '#f472b6' },
  { id: 'crown', name: 'Coroa', emoji: '👑', price: 199, color: '#fbbf24' },
  { id: 'car', name: 'Carro', emoji: '🏎️', price: 299, color: '#ef4444' },
  { id: 'rocket', name: 'Foguete', emoji: '🚀', price: 499, color: '#8b5cf6' },
  { id: 'diamond', name: 'Diamante', emoji: '💎', price: 999, color: '#38bdf8' },
  { id: 'castle', name: 'Castelo', emoji: '🏰', price: 1999, color: '#a855f7' },
];

export const STARTING_COINS = 1000;

export const RECHARGE_OPTIONS = [100, 500, 1000, 5000];
