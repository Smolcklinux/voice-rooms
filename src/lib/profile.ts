import type { Profile } from './types';
import { loadSessionProfile, updateAccountProfile } from './auth';
import { KEYS, store } from './store';

/** Salva o perfil editado (nome/cor) na conta da sessão. */
export function saveProfile(p: Profile): void {
  // Histórico de avatares: a foto antiga entra na lista de "fotos
  // existentes" para o usuário poder voltar a ela depois.
  const old = loadSessionProfile();
  if (old && old.uid === p.uid && old.avatarUrl && old.avatarUrl !== p.avatarUrl) {
    recordAvatarHistory(old.avatarUrl);
  }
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
 * Incompleto quando falta o gênero, quando falta a idade (número OU a faixa
 * etária do cadastro normal — quem fez o cadastro normal já informou a faixa
 * e não vê a tela) ou quando o nome de usuário está vazio/curto demais.
 */
export function isProfileIncomplete(p: Profile): boolean {
  if (!p.gender) return true;
  if (p.age == null && !p.ageRange) return true;
  if (p.name.trim().length < 2) return true;
  return false;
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
