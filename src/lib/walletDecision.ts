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
  goldIsServerTruth = false,
): ServerWallet {
  return {
    crystals: server.crystals,
    // Com a 055 (goldIsServerTruth), ouro do servidor manda sempre;
    // sem ela, vale a regra da fatia B (seed só na primeira sync).
    gold: goldIsServerTruth || !alreadyAdopted ? server.gold : local.gold,
  };
}

export type RpcErrorKind = 'missing' | 'insufficient' | 'definitive' | 'failed';

/** Classifica o erro da RPC: sem a 054 = fallback local honesto;
 * saldo insuficiente e recusa de regra = definitivo (não repetir com
 * a mesma chave); rede/timeout = incerto (manter a chave pendente). */
export function classifyWalletError(message: string): RpcErrorKind {
  if (/does not exist|schema cache|could not find|404/i.test(message)) return 'missing';
  if (/saldo insuficiente/i.test(message)) return 'insufficient';
  if (/exclusivo|catálogo|inválid|sessão verificada|reutilizada|sem posse|sem prova|já expirou|todas as partes|limite de troca|espera anti-spam|reserva do megafone|quem mandou|só quem mandou|ainda está valendo|permanente não|compre na loja/i.test(message)) {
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

/* ---------------- Fase 2 fatia C: ouro e posse de loja (055) ---------------- */

/**
 * Adoção com ouro no servidor: cristal e ouro do servidor são a
 * verdade. Ouro local sem prova não migra — na primeira adoção com a
 * 055, `notice` avisa a tela quando o saldo local era diferente do
 * servidor, para a mudança não ser silenciosa.
 */
export function decideGoldTransition(
  local: ServerWallet,
  server: ServerWallet,
  goldAlreadyServer: boolean,
): { wallet: ServerWallet; notice: boolean } {
  return {
    wallet: { crystals: server.crystals, gold: server.gold },
    notice: !goldAlreadyServer && local.gold !== server.gold,
  };
}

export interface GoldClaimProof {
  status: 'claimed' | 'already' | 'capped';
  credited: number;
  requested: number;
  streak: number;
  crystals: number;
  gold: number;
  earnedToday: number;
  duplicate: boolean;
}

export function parseGoldClaimProof(
  row: Record<string, unknown> | null | undefined,
): GoldClaimProof | null {
  if (!row) return null;
  const nonNeg = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (
    (row.status !== 'claimed' && row.status !== 'already' && row.status !== 'capped') ||
    !nonNeg(row.credited) ||
    !nonNeg(row.requested) ||
    !nonNeg(row.streak) ||
    !validBalance(row.crystals) ||
    !validBalance(row.gold) ||
    !nonNeg(row.earned_today) ||
    row.earned_today > 300 ||
    typeof row.duplicate !== 'boolean'
  ) {
    return null;
  }
  return {
    status: row.status,
    credited: row.credited,
    requested: row.requested,
    streak: row.streak,
    crystals: row.crystals,
    gold: row.gold,
    earnedToday: row.earned_today,
    duplicate: row.duplicate,
  };
}

export interface ShopProof {
  kind: string;
  itemId: string;
  price: number;
  currency: 'crystal' | 'gold';
  expiresAt: number | null;
  permanent: boolean;
  crystals: number;
  gold: number;
  duplicate: boolean;
  alreadyOwned: boolean;
}

export function parseShopProof(
  row: Record<string, unknown> | null | undefined,
  expectedKind: string,
  expectedItemId: string,
): ShopProof | null {
  if (!row) return null;
  const expiresAt =
    row.expires_at === null || row.expires_at === undefined
      ? null
      : typeof row.expires_at === 'string'
        ? Date.parse(row.expires_at)
        : NaN;
  if (
    row.kind !== expectedKind ||
    row.item_id !== expectedItemId ||
    typeof row.price !== 'number' ||
    !Number.isInteger(row.price) ||
    row.price < 0 ||
    (row.currency !== 'crystal' && row.currency !== 'gold') ||
    typeof row.permanent !== 'boolean' ||
    !validBalance(row.crystals) ||
    !validBalance(row.gold) ||
    typeof row.duplicate !== 'boolean' ||
    typeof row.already_owned !== 'boolean' ||
    (row.permanent && expiresAt !== null) ||
    (!row.permanent && (expiresAt === null || !Number.isFinite(expiresAt)))
  ) {
    return null;
  }
  return {
    kind: expectedKind,
    itemId: expectedItemId,
    price: row.price,
    currency: row.currency,
    expiresAt,
    permanent: row.permanent,
    crystals: row.crystals,
    gold: row.gold,
    duplicate: row.duplicate,
    alreadyOwned: row.already_owned,
  };
}

export interface ServerOwnedItem {
  kind: string;
  itemId: string;
  expiresAt: number | null;
  permanent: boolean;
}

export function parseOwnedItems(data: unknown): ServerOwnedItem[] | null {
  if (!Array.isArray(data)) return null;
  const out: ServerOwnedItem[] = [];
  for (const row of data as Record<string, unknown>[]) {
    if (!row || typeof row.kind !== 'string' || typeof row.item_id !== 'string') {
      return null;
    }
    const expiresAt =
      row.expires_at === null || row.expires_at === undefined
        ? null
        : typeof row.expires_at === 'string'
          ? Date.parse(row.expires_at)
          : NaN;
    if (
      typeof row.permanent !== 'boolean' ||
      (row.permanent && expiresAt !== null) ||
      (!row.permanent && (expiresAt === null || !Number.isFinite(expiresAt)))
    ) {
      return null;
    }
    out.push({ kind: row.kind, itemId: row.item_id, expiresAt, permanent: row.permanent });
  }
  return out;
}

export interface OwnedMergeState {
  owned: Record<string, string[]>;
  equipped: Record<string, string>;
  petEquipped?: string[];
  expires?: Record<string, number>;
}

/**
 * Posse do servidor manda nos itens de LOJA da mochila: item de loja
 * sem linha no servidor sai (posse local sem prova não migra), item
 * do servidor entra com a validade dele (vencido fica para renovar).
 * Item fora da loja (nível, ciclo, painel, baú, grátis) não é tocado.
 * Vestido que perdeu a posse válida desequipa.
 */
export function mergeServerOwned(
  local: OwnedMergeState,
  server: ServerOwnedItem[],
  isShopItem: (kind: string, itemId: string) => boolean,
  now = Date.now(),
): OwnedMergeState {
  const owned: Record<string, string[]> = {};
  for (const [kind, ids] of Object.entries(local.owned)) {
    owned[kind] = ids.filter((id) => !isShopItem(kind, id));
  }
  const expires: Record<string, number> = { ...(local.expires ?? {}) };
  for (const key of Object.keys(expires)) {
    const [kind, ...rest] = key.split(':');
    if (kind && rest.length && isShopItem(kind, rest.join(':'))) delete expires[key];
  }
  const validNow = new Set<string>();
  for (const item of server) {
    if (!isShopItem(item.kind, item.itemId)) continue;
    const list = owned[item.kind] ?? [];
    if (!list.includes(item.itemId)) owned[item.kind] = [...list, item.itemId];
    if (!item.permanent && item.expiresAt !== null) {
      expires[`${item.kind}:${item.itemId}`] = item.expiresAt;
    }
    if (item.permanent || (item.expiresAt !== null && item.expiresAt > now)) {
      validNow.add(`${item.kind}:${item.itemId}`);
    }
  }
  const equipped: Record<string, string> = {};
  for (const [kind, id] of Object.entries(local.equipped)) {
    if (isShopItem(kind, id) && !validNow.has(`${kind}:${id}`)) continue;
    equipped[kind] = id;
  }
  const petEquipped = (local.petEquipped ?? []).filter(
    (id) => !isShopItem('pet', id) || validNow.has(`pet:${id}`),
  );
  if (petEquipped.length) equipped['pet'] = petEquipped[0];
  else if (equipped['pet'] && isShopItem('pet', equipped['pet'])) delete equipped['pet'];
  return { owned, equipped, petEquipped, expires };
}
