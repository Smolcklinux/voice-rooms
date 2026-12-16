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
