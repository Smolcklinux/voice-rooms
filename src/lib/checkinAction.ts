import { claimCheckinCapped, localDateKey } from './economy';
import { addGold } from './social';
import { claimGoldOnServer } from './walletServer';

export interface CheckinActionResult {
  toast: string;
  toastKind: 'success' | 'error' | 'warning' | 'info';
  /** Celebração de recompensa, quando o check-in creditou. */
  party: { title: string; subtitle: string } | null;
  credited: number;
  /** true quando o servidor respondeu (extrato pode ser relido). */
  fromServer: boolean;
}

/**
 * Check-in diário num lugar só (Eu > Hoje e Carteira): servidor
 * primeiro (sequência, valor e teto de 300/dia moram lá); sem a
 * migração do ouro, fluxo local dentro do mesmo teto. Tocar no
 * check-in faz o check-in — nunca abre a carteira (Gabriel
 * 2026-12-17).
 */
export async function performCheckin(uid: string): Promise<CheckinActionResult> {
  const server = await claimGoldOnServer(uid, 'checkin', '', 'Check-in diário', {
    kind: 'checkin',
    date: localDateKey(),
  });
  if (server.status === 'failed') {
    return { toast: server.message, toastKind: 'error', party: null, credited: 0, fromServer: false };
  }
  if (server.status === 'server') {
    const { proof } = server;
    if (proof.status === 'unproven') {
      return {
        toast: 'O servidor ainda não conseguiu confirmar o check-in — nada foi creditado. Tente mais tarde.',
        toastKind: 'warning',
        party: null,
        credited: 0,
        fromServer: true,
      };
    }
    if (proof.status === 'already') {
      return { toast: 'Check-in de hoje já feito.', toastKind: 'info', party: null, credited: 0, fromServer: true };
    }
    if (proof.status === 'capped') {
      return {
        toast: 'Teto de 300 ouros de hoje já atingido — o check-in fica guardado para amanhã, sem perder a sequência.',
        toastKind: 'warning',
        party: null,
        credited: 0,
        fromServer: true,
      };
    }
    const cut = proof.requested > proof.credited;
    return {
      toast: cut
        ? `Check-in feito: +${proof.credited} ouros (o teto diário cortou ${proof.requested - proof.credited})`
        : `Check-in feito: +${proof.credited} ouros`,
      toastKind: 'success',
      party: {
        title: `+${proof.credited} ouros`,
        subtitle: `Check-in do dia ${proof.streak} da sequência.${cut ? ' O teto diário de 300 ouros cortou parte do prêmio.' : ''}`,
      },
      credited: proof.credited,
      fromServer: true,
    };
  }
  // Sem servidor de ouro: fluxo local, dentro do teto de 300/dia.
  const claim = claimCheckinCapped();
  if (claim.status === 'already') {
    return { toast: 'Check-in de hoje já feito.', toastKind: 'info', party: null, credited: 0, fromServer: false };
  }
  if (claim.status === 'capped') {
    return {
      toast: 'Teto de 300 ouros de hoje já atingido — o check-in fica guardado para amanhã, sem perder a sequência.',
      toastKind: 'warning',
      party: null,
      credited: 0,
      fromServer: false,
    };
  }
  addGold(claim.gold, 'Check-in diário');
  const cut = claim.requested > claim.gold;
  return {
    toast: cut
      ? `Check-in feito: +${claim.gold} ouros (o teto diário cortou ${claim.requested - claim.gold})`
      : `Check-in feito: +${claim.gold} ouros`,
    toastKind: 'success',
    party: {
      title: `+${claim.gold} ouros`,
      subtitle: `Check-in do dia ${claim.streak} da sequência.${cut ? ' O teto diário de 300 ouros cortou parte do prêmio.' : ''}`,
    },
    credited: claim.gold,
    fromServer: false,
  };
}
