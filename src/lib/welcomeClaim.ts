/** Decisão pura do resgate do baú com servidor (Fase 2 fatia A):
 * 'credit' paga neste aparelho; 'already' não paga de novo;
 * 'failed' não paga e pede nova tentativa. Sem dependências para
 * poder ser testada direto. */
export const WELCOME_CRYSTALS = 1000;

export function decideWelcomeClaim(
  row: { claimed?: unknown; crystals?: unknown } | null,
  alreadyLocal: boolean,
): 'credit' | 'already' | 'failed' {
  if (!row || typeof row.claimed !== 'boolean') return 'failed';
  if (!row.claimed) return 'already';
  if (alreadyLocal) return 'already';
  if (row.crystals !== WELCOME_CRYSTALS) return 'failed';
  return 'credit';
}

/**
 * Regra do Gabriel (2026-12-16): o baú é SÓ para pessoa nova e aparece
 * SOMENTE na primeira entrada. Estados locais (v2):
 * - 'pending': cadastro acabou de ser concluído, baú ainda não apareceu.
 * - 'seen': baú já apareceu nesta primeira entrada; pode resgatar agora,
 *   mas fechar sem resgatar resolve e nunca reaparece.
 * - 'claimed' / 'claimed-local': resgatado (servidor / só aparelho).
 * - 'resolved': fechado sem resgatar ou conta antiga — nunca mais.
 * A marca antiga (v1 'pending') NÃO abre baú: conta que já existia
 * (ex.: UID 1 do Gabriel) é resolvida em silêncio, sem erro.
 */
export type WelcomeChestState =
  | 'pending'
  | 'seen'
  | 'claimed'
  | 'claimed-local'
  | 'resolved'
  | null;

export function decideWelcomeChestOpen(
  state: WelcomeChestState,
  legacy: string | null,
): 'show' | 'dismiss-legacy' | 'adopt-legacy-claimed' | 'hide' {
  if (state === 'pending') return 'show';
  if (state !== null) return 'hide';
  if (legacy === 'pending') return 'dismiss-legacy';
  if (legacy === 'claimed') return 'adopt-legacy-claimed';
  return 'hide';
}

/** Resgate só na primeira entrada: pendente ou já visto nesta entrada. */
export function welcomeChestCanClaim(state: WelcomeChestState): boolean {
  return state === 'pending' || state === 'seen';
}

/** Fechar sem resgatar resolve para sempre; resgatado continua resgatado. */
export function welcomeChestCloseState(
  state: WelcomeChestState,
): Exclude<WelcomeChestState, null> {
  if (state === 'claimed' || state === 'claimed-local') return state;
  return 'resolved';
}
