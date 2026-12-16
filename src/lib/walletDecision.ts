/** Decisão pura da carteira no servidor (Fase 2 fatia B, migração 054):
 * validar o que o servidor devolve e decidir a adoção do saldo, sem
 * rede nem localStorage — testável direto, igual ao welcomeClaim. */

export const MAX_SERVER_BALANCE = 10_000_000;

export interface ServerWallet {
  crystals: number;
  gold: number;
}

function validBalance(v: unknown): v is number {
  return (
    typeof v === 'number' &&
    Number.isInteger(v) &&
    v >= 0 &&
    v <= MAX_SERVER_BALANCE
  );
}

/** Linha do wallet_get/RPCs: saldo só entra se for inteiro são. */
export function parseServerWallet(
  row: { crystals?: unknown; gold?: unknown } | null | undefined,
): ServerWallet | null {
  if (!row || !validBalance(row.crystals) || !validBalance(row.gold)) return null;
  return { crystals: row.crystals, gold: row.gold };
}

/**
 * Adoção do saldo: cristal do servidor é a verdade sempre (presente,
 * loja e créditos provados moram lá). Ouro do servidor só adota na
 * PRIMEIRA sync (seed de 1.000): tarefa/check-in/loja do pet ainda
 * são locais nesta fatia, e readotar o ouro do servidor apagaria o
 * ouro ganho no aparelho.
 */
export function decideAdoption(
  local: ServerWallet,
  server: ServerWallet,
  alreadyAdopted: boolean,
): ServerWallet {
  return {
    crystals: server.crystals,
    gold: alreadyAdopted ? local.gold : server.gold,
  };
}

export type RpcErrorKind = 'missing' | 'insufficient' | 'definitive' | 'failed';

/** Classifica o erro da RPC: sem a 054 = fallback local honesto;
 * saldo insuficiente e recusa de regra = definitivo (não repetir com
 * a mesma chave); rede/timeout = incerto (manter a chave pendente). */
export function classifyWalletError(message: string): RpcErrorKind {
  if (/does not exist|schema cache|could not find|404/i.test(message)) return 'missing';
  if (/saldo insuficiente/i.test(message)) return 'insufficient';
  if (/exclusivo|catálogo|inválid|sessão verificada|reutilizada/i.test(message)) {
    return 'definitive';
  }
  return 'failed';
}

export interface GiftProof {
  total: number;
  crystals: number;
  luckyPaid: number;
  luckyPending: number;
  luckyMilestone: number;
  duplicate: boolean;
}

/** Prova do gift_send_server: total precisa bater com o esperado
 * (preço x quantidade x destinatários) — prova torta não anima. */
export function parseGiftProof(
  row:
    | {
        total?: unknown;
        crystals?: unknown;
        lucky_paid?: unknown;
        lucky_pending?: unknown;
        lucky_milestone?: unknown;
        duplicate?: unknown;
      }
    | null
    | undefined,
  expectedTotal: number,
): GiftProof | null {
  if (!row) return null;
  const nonNegInt = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (
    !nonNegInt(row.total) ||
    row.total !== expectedTotal ||
    !validBalance(row.crystals) ||
    !nonNegInt(row.lucky_paid) ||
    !nonNegInt(row.lucky_pending) ||
    !nonNegInt(row.lucky_milestone) ||
    typeof row.duplicate !== 'boolean'
  ) {
    return null;
  }
  return {
    total: row.total,
    crystals: row.crystals,
    luckyPaid: row.lucky_paid,
    luckyPending: row.lucky_pending,
    luckyMilestone: row.lucky_milestone,
    duplicate: row.duplicate,
  };
}

export interface CreditProof {
  credited: number;
  crystals: number;
  gold: number;
  duplicate: boolean;
}

export function parseCreditProof(
  row:
    | { credited?: unknown; crystals?: unknown; gold?: unknown; duplicate?: unknown }
    | null
    | undefined,
): CreditProof | null {
  if (!row) return null;
  if (
    typeof row.credited !== 'number' ||
    !Number.isInteger(row.credited) ||
    row.credited < 0 ||
    !validBalance(row.crystals) ||
    !validBalance(row.gold) ||
    typeof row.duplicate !== 'boolean'
  ) {
    return null;
  }
  return {
    credited: row.credited,
    crystals: row.crystals,
    gold: row.gold,
    duplicate: row.duplicate,
  };
}
