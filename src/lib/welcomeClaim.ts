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
 * Regra do Gabriel (2026-12-16): o baú é SÓ para pessoa nova.
 * Estados locais (v2):
 * - 'pending': cadastro acabou de ser concluído, baú ainda não apareceu.
 * - 'seen': baú já apareceu, mas ainda NÃO foi resgatado nem dispensado.
 *   Recarregar/fechar o app com ele aberto não perde a recompensa: ele
 *   reaparece na próxima entrada até resgatar ou dispensar de propósito
 *   ("Fechar sem resgatar" confirmado → 'resolved').
 * - 'claimed' / 'claimed-local': resgatado (servidor / só aparelho).
 * - 'resolved': dispensado de propósito ou conta antiga — nunca mais.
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
  // 'seen' reabre: visto não é resgatado nem dispensado (recarregar
  // com o baú aberto não pode custar os 1.000 cristais + moldura).
  if (state === 'pending' || state === 'seen') return 'show';
  if (state !== null) return 'hide';
  if (legacy === 'pending') return 'dismiss-legacy';
  if (legacy === 'claimed') return 'adopt-legacy-claimed';
  return 'hide';
}

/** Resgate enquanto pendente ou visto sem resgatar/dispensar. */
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

/* ---------------- nascimento por todos os caminhos (B2) ----------------
 * O baú só nascia para quem criava conta na hora. Quem confirmava o
 * e-mail pelo link ou nascia pelo Google nunca via o baú. A decisão
 * abaixo reconhece o nascimento também nesses caminhos sem reabrir
 * para conta antiga: estado já resolvido/resgatado nunca volta, UID 1
 * nunca entra (regra do Gabriel) e conta local criada há mais de
 * 7 dias não é pessoa nova — mesmo limite que o servidor aplica em
 * claim_welcome_chest (056: perfil com mais de 7 dias não resgata).
 * Quem restaura conta antiga em aparelho novo pode ver o baú uma vez,
 * mas o servidor devolve 'already' sem creditar e a tela diz isso sem
 * comemorar (ver welcomeClaimPresentation). */

export const WELCOME_NEW_ACCOUNT_WINDOW_MS = 7 * 86_400_000;

export function decideWelcomeBirthOpen(input: {
  uid: string;
  state: WelcomeChestState;
  legacy: string | null;
  /** Moldura Constelação do pet já possuída/vestida: prova de resgate
   * anterior (ex.: resgate só-local antes do perfil nascer na nuvem,
   * Lago 2026-12-18/19). Não reabre baú bloqueante. */
  welcomeFrameOwned?: boolean;
  /** Quando a conta local nasceu neste aparelho (ms), se souber. */
  accountCreatedAt: number | null;
  now?: number;
}): 'show' | 'dismiss-legacy' | 'adopt-legacy-claimed' | 'adopt-frame-claimed' | 'hide' {
  if (input.welcomeFrameOwned && input.state !== 'claimed') return 'adopt-frame-claimed';
  const base = decideWelcomeChestOpen(input.state, input.legacy);
  if (base !== 'hide' || input.state !== null || input.legacy !== null) return base;
  if (input.uid === '1') return 'hide';
  const created = input.accountCreatedAt;
  const now = input.now ?? Date.now();
  if (created === null || !Number.isFinite(created) || created > now) return 'hide';
  return now - created <= WELCOME_NEW_ACCOUNT_WINDOW_MS ? 'show' : 'hide';
}

/* ---------------- apresentação do resultado (B9) ----------------
 * 'already' (já resgatado/dispensado em outro aparelho, conta antiga)
 * NÃO é "Você recebeu": nada creditou agora, sem celebração. Só
 * 'claimed'/'local' comemoram. */

export type WelcomeClaimOutcomeKind = 'claimed' | 'already' | 'local' | 'failed';

export function welcomeClaimPresentation(outcome: WelcomeClaimOutcomeKind): {
  received: boolean;
  celebrate: boolean;
  title: string;
  crystalsNote: string;
} {
  switch (outcome) {
    case 'claimed':
    case 'local':
      return { received: true, celebrate: true, title: 'Você recebeu', crystalsNote: 'Na sua carteira' };
    case 'already':
      return {
        received: false,
        celebrate: false,
        title: 'Baú já resgatado',
        crystalsNote: 'Nada novo foi creditado agora',
      };
    case 'failed':
      return { received: false, celebrate: false, title: 'Dentro do baú', crystalsNote: 'Ao resgatar' };
  }
}
