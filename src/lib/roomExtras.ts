import { KEYS, store } from './store';
import type { RoomInfo } from './types';

/**
 * Extras da sala que vivem só no aparelho (Parte 2).
 *
 * A tabela `rooms` do Supabase não tem colunas de capa/anúncio/etiquetas,
 * então esses campos ficam no localStorage (por código da sala) e viajam
 * junto com a sala no modo local. Título, tema, idioma, vibe e privacidade
 * são persistidos no Supabase via db.updateRoom quando configurado.
 */

export interface RoomExtras {
  cover?: string; // cor do selo/capa
  coverUrl?: string; // foto da capa enviada ao Cloudinary (URL)
  announcement?: string; // até 100 caracteres
  tags?: string[]; // no máximo 3
}

export const ROOM_COVERS = [
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#10b981',
  '#3b82f6',
  '#ef4444',
  '#14b8a6',
  '#f97316',
];

function allExtras(): Record<string, RoomExtras> {
  return store.getJson<Record<string, RoomExtras>>(KEYS.roomExtras, {});
}

export function loadRoomExtras(code: string): RoomExtras {
  return allExtras()[code.toUpperCase()] ?? {};
}

export function saveRoomExtras(code: string, extras: RoomExtras): void {
  const all = allExtras();
  all[code.toUpperCase()] = {
    cover: extras.cover,
    coverUrl: extras.coverUrl,
    announcement: (extras.announcement ?? '').slice(0, 100),
    tags: (extras.tags ?? []).slice(0, 3),
  };
  store.setJson(KEYS.roomExtras, all);
}

/** Aplica os extras locais sobre a sala (capa, anúncio, etiquetas). */
export function applyExtras(room: RoomInfo): RoomInfo {
  const e = loadRoomExtras(room.code);
  return {
    ...room,
    cover: e.cover ?? room.cover,
    coverUrl: room.coverUrl ?? e.coverUrl,
    // Oficial: anúncio é a description do servidor, nunca o
    // extra local (100) gravado neste aparelho.
    announcement: room.officialKind ? room.announcement : room.announcement ?? e.announcement,
    tags: e.tags ?? room.tags,
  };
}

/* ---------------- favoritos ---------------- */

export function isFavorite(code: string): boolean {
  const favs = store.getJson<string[]>(KEYS.favorites, []);
  return favs.includes(code.toUpperCase());
}

export function toggleFavorite(code: string): boolean {
  const key = code.toUpperCase();
  const favs = store.getJson<string[]>(KEYS.favorites, []);
  const next = favs.includes(key) ? favs.filter((c) => c !== key) : [...favs, key];
  store.setJson(KEYS.favorites, next);
  return next.includes(key);
}

export function favoriteCount(code: string): number {
  // Contador local: 1 quando este usuário favoritou, 0 caso contrário.
  // Sem contador global no banco (plano gratuito, sem coluna) — o número
  // exibido é o de favoritos deste aparelho.
  return isFavorite(code) ? 1 : 0;
}

/* ---------------- assentos trancados (controle local do host) ---------------- */

/**
 * Sala aberta: nenhuma cadeira nasce trancada (Gabriel, 2026-12-22 —
 * usuário comum sobe em qualquer cadeira que não seja a do dono).
 * O padrão antigo [2..7] trancava as cadeiras 2–7 em todo aparelho
 * sem estado salvo (sala nova/código novo/aparelho novo) e o dono
 * retransmitia esse padrão para todo mundo: só a cadeira 1 ficava
 * livre para comum, dono/admin/UID 1 furavam a tranca e não viam
 * o problema. Tranca de verdade é só a que o dono/admin fez —
 * ela chega pelo fio (locked-seats) e pelo servidor
 * (room_seat_locks, que o SeatStore lê na entrada).
 */
export const DEFAULT_LOCKED_SEATS: number[] = [];

/** Padrão legado exato salvo/retransmitido antes desta correção. */
const LEGACY_DEFAULT_LOCKED_SEATS = [2, 3, 4, 5, 6, 7];

export function isLegacyDefaultLockedSeats(seats: number[]): boolean {
  return (
    seats.length === LEGACY_DEFAULT_LOCKED_SEATS.length &&
    LEGACY_DEFAULT_LOCKED_SEATS.every((seat) => seats.includes(seat))
  );
}

export function loadLockedSeats(code: string): number[] {
  const all = store.getJson<Record<string, number[]>>(KEYS.lockedSeats, {});
  const saved = all[code.toUpperCase()];
  if (!saved) return [...DEFAULT_LOCKED_SEATS];
  // Estado salvo idêntico ao padrão legado não é tranca do dono:
  // era o padrão do aparelho perpetuado pelo broadcast. Sala com
  // tranca real no servidor volta a trancar na leitura do
  // SeatStore (onServerLocks) e pelo fio do dono/admin.
  if (isLegacyDefaultLockedSeats(saved)) return [];
  return saved;
}

export function saveLockedSeats(code: string, seats: number[]): void {
  const all = store.getJson<Record<string, number[]>>(KEYS.lockedSeats, {});
  all[code.toUpperCase()] = seats;
  store.setJson(KEYS.lockedSeats, all);
}

/* ---------------- nível da sala ---------------- */

/**
 * Nível da sala a partir de presentes reais (valor total em cristais) e
 * membros presentes. Cada 500 cristais em presentes = 1 nível.
 * Sem presentes, a sala é Lv.1 com progresso 0.
 */
export function roomLevelFromTotals(totalGiftValue: number): {
  level: number;
  pct: number;
  into: number;
  needed: number;
} {
  const level = 1 + Math.floor(totalGiftValue / 500);
  const into = totalGiftValue % 500;
  return { level, pct: Math.min(100, Math.round((into / 500) * 100)), into, needed: 500 };
}

/** Meta diária da sala: 100 cristais em presentes. Recompensa: +100 ouros. */
export const DAILY_GIFT_GOAL = 100;
export const DAILY_REWARD_GOLD = 100;

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dailyRewardClaimed(code: string): boolean {
  const all = store.getJson<Record<string, string>>(KEYS.dailyReward, {});
  return all[code.toUpperCase()] === localToday();
}

export function claimDailyReward(code: string): void {
  const all = store.getJson<Record<string, string>>(KEYS.dailyReward, {});
  all[code.toUpperCase()] = localToday();
  store.setJson(KEYS.dailyReward, all);
}
