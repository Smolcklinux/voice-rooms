/**
 * Baú de boas-vindas (Gabriel, 2026-12-15): quem se cadastra e faz o
 * teste do pet ganha, ao entrar, um baú animado com 1.000 cristais e a
 * moldura pintada do pet dele, permanente. O resgate é uma vez por
 * conta: a marca fica neste aparelho por UID (a economia ainda é local,
 * Fase 2 leva para o servidor).
 */
import type { PetId } from './personality';
import { addCrystals, loadAccessories, ownAccessory, saveAccessories } from './social';

export const WELCOME_CRYSTALS = 1000;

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

/** Resgata: 1.000 cristais + moldura do pet permanente e já vestida.
 * Retorna false se já tinha resgatado (nunca paga duas vezes). */
export function claimWelcomeChest(uid: string, petId: PetId): boolean {
  if (!welcomeChestPending(uid)) return false;
  try {
    // Grava o resgate ANTES de creditar e confere a gravação: se não
    // salvar, não credita (senão reabrir pagaria de novo).
    localStorage.setItem(key(uid), 'claimed');
    if (localStorage.getItem(key(uid)) !== 'claimed') return false;
  } catch {
    return false;
  }
  addCrystals(WELCOME_CRYSTALS, 'Baú de boas-vindas');
  const frameId = welcomeFrameId(petId);
  ownAccessory('frame', frameId, { permanent: true }); // baú: permanente explícito
  const s = loadAccessories();
  saveAccessories({ ...s, equipped: { ...s.equipped, frame: frameId } });
  return true;
}
