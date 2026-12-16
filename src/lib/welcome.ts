/**
 * Baú de boas-vindas (Gabriel, 2026-12-15): quem se cadastra e faz o
 * teste do pet ganha, ao entrar, um baú animado com 1.000 cristais e a
 * moldura pintada do pet dele, permanente. O resgate é uma vez por
 * conta: a marca fica neste aparelho por UID (a economia ainda é local,
 * Fase 2 leva para o servidor).
 */
import type { PetId } from './personality';
import { addCrystals, loadAccessories, ownAccessory, saveAccessories } from './social';
import { getSupabase } from './supabase';
import { creditProvenSource } from './walletServer';

export { WELCOME_CRYSTALS } from './welcomeClaim';
import { WELCOME_CRYSTALS, decideWelcomeClaim } from './welcomeClaim';

const key = (uid: string) => `fallou.welcomeChest.v1.${uid}`;

/** Marca o baú como pendente (cadastro recém-criado). Não reabre baú
 * já resgatado. */
export function markWelcomeChestPending(uid: string): void {
  try {
    if (localStorage.getItem(key(uid)) === 'claimed') return;
    localStorage.setItem(key(uid), 'pending');
  } catch {
    /* ignora */
  }
}

export function welcomeChestPending(uid: string): boolean {
  try {
    return localStorage.getItem(key(uid)) === 'pending';
  } catch {
    return false;
  }
}

export function welcomeFrameId(petId: PetId): string {
  return `frame-constelacao-${petId}`;
}

function localClaimed(uid: string): boolean {
  try {
    return localStorage.getItem(key(uid)) === 'claimed';
  } catch {
    return false;
  }
}

function markLocalClaimed(uid: string): boolean {
  try {
    localStorage.setItem(key(uid), 'claimed');
    return localStorage.getItem(key(uid)) === 'claimed';
  } catch {
    return false;
  }
}

/** Credita a recompensa neste aparelho (carteira ainda é local, fatia B
 * leva para o servidor). Só chamar com a marca local já gravada. */
function creditWelcomeReward(petId: PetId, crystalsLocal = true): void {
  // Com a carteira no servidor (054) os 1.000 entram lá; local só
  // credita no fallback sem a migração.
  if (crystalsLocal) addCrystals(WELCOME_CRYSTALS, 'Baú de boas-vindas');
  const frameId = welcomeFrameId(petId);
  ownAccessory('frame', frameId, { permanent: true }); // baú: permanente explícito
  const s = loadAccessories();
  saveAccessories({ ...s, equipped: { ...s.equipped, frame: frameId } });
}

/** Resgate só local (antes da migração 053): 1.000 cristais + moldura
 * do pet permanente e já vestida. False se já tinha resgatado. */
export function claimWelcomeChest(uid: string, petId: PetId): boolean {
  if (!welcomeChestPending(uid)) return false;
  // Grava o resgate ANTES de creditar e confere a gravação: se não
  // salvar, não credita (senão reabrir pagaria de novo).
  if (!markLocalClaimed(uid)) return false;
  creditWelcomeReward(petId);
  return true;
}

export type WelcomeClaimOutcome =
  /** Servidor registrou agora e a recompensa entrou neste aparelho. */
  | 'claimed'
  /** Já resgatado (neste ou em outro aparelho): nada creditou de novo. */
  | 'already'
  /** Migração 053 ainda não aplicada: resgate local honesto, como antes. */
  | 'local'
  /** Não deu para confirmar agora: nada creditou, tentar de novo. */
  | 'failed';

function rpcMissing(message: string): boolean {
  return /does not exist|schema cache|could not find|404/i.test(message);
}

/**
 * Resgate com o servidor (Fase 2 fatia A, migração 053): a RPC
 * claim_welcome_chest marca uma vez por conta em qualquer aparelho.
 * - Servidor diz "agora": credita neste aparelho uma vez.
 * - Servidor diz "já foi": marca local e NÃO credita de novo (a
 *   recompensa entrou no aparelho do primeiro resgate; carteira no
 *   servidor é fatia B).
 * - Quem já tinha resgatado só no aparelho antes da 053: registra no
 *   servidor sem creditar de novo.
 * - RPC ainda não existe (053 não aplicada): fallback local honesto.
 * - Erro de rede/sessão: não credita nada e devolve 'failed' para a
 *   tela pedir nova tentativa — nunca paga sem confirmação quando o
 *   servidor já tem a trava.
 */
export async function claimWelcomeChestOnServer(
  uid: string,
  petId: PetId,
): Promise<WelcomeClaimOutcome> {
  const alreadyLocal = localClaimed(uid);
  if (!alreadyLocal && !welcomeChestPending(uid)) return 'already';
  const sb = getSupabase();
  if (!sb) return claimWelcomeChest(uid, petId) ? 'local' : 'failed';
  try {
    const { data, error } = await sb.rpc('claim_welcome_chest');
    if (error) {
      if (rpcMissing(error.message ?? '')) {
        return claimWelcomeChest(uid, petId) ? 'local' : 'failed';
      }
      return 'failed';
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { claimed?: unknown; crystals?: unknown }
      | null;
    const decision = decideWelcomeClaim(row, alreadyLocal);
    if (decision === 'failed') return 'failed';
    if (decision === 'already') {
      markLocalClaimed(uid);
      // Resgate antigo (antes da 054): o crédito provado entra na
      // carteira do servidor uma vez; duplicado credita 0.
      await creditProvenSource(uid, 'welcome');
      return 'already';
    }
    if (!markLocalClaimed(uid)) return 'failed';
    const credit = await creditProvenSource(uid, 'welcome');
    // 'local' = sem a 054, credita no aparelho. 'failed' = servidor
    // tem a marca do baú e a sync credita depois; nada local para
    // não pagar duas vezes.
    creditWelcomeReward(petId, credit.status === 'local');
    return 'claimed';
  } catch {
    return 'failed';
  }
}
