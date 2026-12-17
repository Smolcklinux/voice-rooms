import type { Profile } from './types';
import { isValidCountry } from './countries';
import { ageFromBirthDate } from './personality';
import { loadSessionProfile, updateAccountProfile } from './auth';
import { registrationMissingFields } from './registrationDecision';
import { KEYS, store } from './store';

/** Salva o perfil editado (nome/cor) na conta da sessão. */
const PHOTO_REMOVED_KEY = (uid: string) => `fallou.profile.photoRemovedLocally.v1.${uid}`;
/** Lápide local: foto removida (por mim ou moderação) não volta do Google (B5). */
export function markPhotoRemovedLocally(uid: string): void {
  try { localStorage.setItem(PHOTO_REMOVED_KEY(uid), String(Date.now())); } catch { /* ignora */ }
}
export function isPhotoRemovedLocally(uid: string): boolean {
  try { return Boolean(localStorage.getItem(PHOTO_REMOVED_KEY(uid))); } catch { return false; }
}
export function clearPhotoRemovedLocally(uid: string): void {
  try { localStorage.removeItem(PHOTO_REMOVED_KEY(uid)); } catch { /* ignora */ }
}

export function saveProfile(p: Profile): void {
  const old = loadSessionProfile();
  if (old && old.uid === p.uid && old.avatarUrl && !p.avatarUrl) {
    // Remoção: lápide + fora do histórico (não volta do Google nem de "foto existente").
    markPhotoRemovedLocally(p.uid);
    forgetAvatarHistory([old.avatarUrl]);
  } else if (old && old.uid === p.uid && old.avatarUrl && p.avatarUrl && old.avatarUrl !== p.avatarUrl) {
    recordAvatarHistory(old.avatarUrl);
  }
  if (p.avatarUrl) clearPhotoRemovedLocally(p.uid);
  updateAccountProfile(p.uid, p);
}

/** Avatares anteriores deste aparelho (mais recente primeiro, no máximo 12). */
export function loadAvatarHistory(): string[] {
  return store.getJson<string[]>(KEYS.avatarHistory, []);
}

export function recordAvatarHistory(url: string): void {
  if (!url) return;
  const next = [url, ...loadAvatarHistory().filter((u) => u !== url)].slice(0, 12);
  store.setJson(KEYS.avatarHistory, next);
}

/**
 * Perfil incompleto: precisa passar pela tela "Complete seu cadastro".
 * Só a bio é opcional (Gabriel, 2026-12-16): incompleto quando falta
 * nome, gênero, data de nascimento 18+ (idade/faixa antiga sem data
 * não basta mais — a data valida os 18 pela data inteira), país da
 * lista fechada ou foto. Espelha a completude da migração 061
 * (rascunho completa no próximo login). UID 1 NÃO é isento
 * (correção 2026-12-17): depois do reset, o dono recria/completa o
 * cadastro como qualquer conta — a isenção antiga fazia ele pular a
 * tela de cadastro e cair no app com nome vazio. Quem já tem todos
 * os campos (dono inclusive) não vê a tela. Conta antiga com idade
 * menor já guardada não é travada de novo pela idade.
 */
export function isProfileIncomplete(p: Profile): boolean {
  return (
    registrationMissingFields(p, { ageFromBirthDate, isValidCountry }).length > 0
  );
}

/**
 * Migração única das moedas de jogo (removidas do app): o saldo antigo em
 * moedas vira ouro na taxa que já existia na carteira (100 moedas = 10
 * ouros). Roda uma vez; depois a chave some e o ouro vive na carteira
 * (fallou.social.wallet.v1, campo gold). Feito com acesso direto ao store
 * para não criar ciclo de import com social.ts.
 */
export function migrateCoinsToGold(): number {
  const raw = store.getString(KEYS.coins);
  if (raw === null) return 0;
  const coins = Number(raw);
  const gold = Number.isFinite(coins) && coins > 0 ? Math.floor(coins / 10) : 0;
  store.remove(KEYS.coins);
  if (gold > 0) {
    const wallet = store.getJson<{ gold?: number }>(KEYS.wallet, {});
    store.setJson(KEYS.wallet, { ...wallet, gold: (wallet.gold ?? 0) + gold });
  }
  return gold;
}

/* ---------------- limite de 1 sala por usuário ---------------- */

/** Código da única sala que este usuário pode ter (null = nenhuma). */
export function loadMyRoom(): string | null {
  return store.getString(KEYS.myRoom);
}

export function saveMyRoom(code: string): void {
  store.setString(KEYS.myRoom, code);
}

export function clearMyRoom(): void {
  store.remove(KEYS.myRoom);
}

/** Migração: o formato antigo guardava uma lista de salas. */
export function migrateLegacyMyRooms(): void {
  const list = store.getJson<string[] | null>(KEYS.legacyMyRooms, null);
  if (!list) return;
  if (Array.isArray(list) && list.length > 0 && !loadMyRoom()) {
    saveMyRoom(list[list.length - 1]);
  }
  store.remove(KEYS.legacyMyRooms);
}

/**
 * Esquece URLs do histórico de avatares. Usado quando a moderação remove
 * a foto: sem isto, saveProfile guardava a foto removida em "Avatares
 * anteriores" e a pessoa reescolhia a mesma foto em "Foto existente".
 */
export function forgetAvatarHistory(urls: (string | undefined)[]): void {
  const drop = new Set(urls.filter((u): u is string => Boolean(u)));
  if (drop.size === 0) return;
  store.setJson(KEYS.avatarHistory, loadAvatarHistory().filter((u) => !drop.has(u)));
}
