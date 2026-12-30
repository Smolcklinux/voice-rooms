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
export function classifyWalletError(message: string, code?: string): RpcErrorKind {
  if (/does not exist|schema cache|could not find|404/i.test(message)) return 'missing';
  if (/saldo insuficiente/i.test(message)) return 'insufficient';
  if (/exclusivo|catálogo|inválid|sessão verificada|reutilizada|sem posse|sem prova|já expirou|todas as partes|limite de troca|espera anti-spam|reserva do megafone|quem mandou|só quem mandou|ainda está valendo|permanente não|compre na loja|não está nesta sala|entre na sala|precisa estar na sala|precisa de uma sala|carteira não encontrada|row-level security|permission denied/i.test(message)) {
    return 'definitive';
  }
  // Erro respondido pelo servidor com SQLSTATE = transação revertida,
  // nada debitou (teste real 30/12: recusa de presença caía em incerto
  // e travava todo presente). Incerto só sem resposta (rede/timeout,
  // classe 08) ou cancelamento por timeout (57014).
  if (code && /^[0-9A-Z]{5}$/.test(code) && !code.startsWith('08') && code !== '57014') {
    return 'definitive';
  }
  return 'failed';
}

/** Recusa de presença na sala (remetente/destinatário sem linha fresca
 * em room_members): transação revertida, nada debitou — quem chama pode
 * renovar a presença e repetir UMA vez com a MESMA chave idempotente. */
export function isGiftPresenceRefusal(message: string): boolean {
  return /não está nesta sala|entre na sala|precisa estar na sala|precisa de uma sala|presença.*(sala|expir|velha)|sala.*presença/i.test(message);
}

export interface GiftProof {
  total: number;
  crystals: number;
  luckyPaid: number;
  luckyPending: number;
  luckyMilestone: number;
  duplicate: boolean;
  /** Evento provado no servidor (065): viaja no fio e no balão para
   * quem recebe conferir com gift_event_verify antes da cena/PK.
   * Ausente no servidor de hoje (054) — comportamento atual. */
  eventId?: string;
  /** Prova por destinatário (073): mapa to_uid -> event_id, um por
   * linha do gifts_log. Cada evento do fio carrega a prova DO seu
   * destinatário; sem o mapa (servidor anterior à 073) só o
   * eventId único existe. */
  eventIds?: Record<string, string>;
  /** Sala do evento segundo o servidor (balão só anuncia pública
   * sem senha; quem recebe confere de novo na verificação). */
  roomCode?: string;
  roomIsPublic?: boolean;
  roomHasPassword?: boolean;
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
        event_id?: unknown;
        event_ids?: unknown;
        room_code?: unknown;
        room_is_public?: unknown;
        room_has_password?: unknown;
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
    eventId:
      typeof row.event_id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        row.event_id,
      )
        ? row.event_id
        : undefined,
    eventIds: (() => {
      if (!row.event_ids || typeof row.event_ids !== 'object' || Array.isArray(row.event_ids)) {
        return undefined;
      }
      const out: Record<string, string> = {};
      for (const [uid, id] of Object.entries(row.event_ids as Record<string, unknown>)) {
        if (
          /^[1-9]\d*$/.test(uid) &&
          typeof id === 'string' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        ) {
          out[uid] = id;
        }
      }
      return Object.keys(out).length > 0 ? out : undefined;
    })(),
    roomCode: typeof row.room_code === 'string' ? row.room_code : undefined,
    roomIsPublic:
      typeof row.room_is_public === 'boolean' ? row.room_is_public : undefined,
    roomHasPassword:
      typeof row.room_has_password === 'boolean'
        ? row.room_has_password
        : undefined,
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
 * sem linha no servidor e sem prova de entrega sai (posse local sem
 * prova não migra). Item ganho em baú do Convide ou entrega do painel
 * tem prova registrada neste aparelho (walletServer.recordProvenOwnedItem)
 * e NÃO some nem desequipa enquanto a linha em `owned_items` não
 * chega — era o bug A3: abrir a mochila apagava a recompensa.
 * Quando servidor e prova coexistem, vale a melhor validade
 * (permanente > maior prazo): comprar tempo e depois ganhar o baú
 * não pode encurtar o que a pessoa já tinha, nem o contrário.
 * Item fora da loja (nível, ciclo, painel, baú, grátis) não é tocado.
 * Vestido que perdeu a posse válida desequipa.
 */
export function mergeServerOwned(
  local: OwnedMergeState,
  server: ServerOwnedItem[],
  isShopItem: (kind: string, itemId: string) => boolean,
  now = Date.now(),
  proven: ServerOwnedItem[] = [],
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
  // Melhor posse por item entre prova local de entrega e servidor.
  const best = new Map<string, ServerOwnedItem>();
  for (const rawItem of [...proven, ...server]) {
    // Transição da bolha com prazo (071): posse permanente antiga de
    // bolha (linha do servidor ainda não migrada ou prova local)
    // NÃO volta a ser permanente no merge — vira a validade local
    // já conhecida ou 31 dias sem custo a partir de agora. Bolha
    // padrão não é item de loja e nem passa por aqui.
    const item: ServerOwnedItem =
      rawItem.kind === 'bubble' && rawItem.permanent && rawItem.itemId !== 'bubble-default'
        ? {
            ...rawItem,
            permanent: false,
            expiresAt: local.expires?.[`${rawItem.kind}:${rawItem.itemId}`] ?? now + 31 * 86_400_000,
          }
        : rawItem;
    if (!isShopItem(item.kind, item.itemId)) continue;
    if (!item.permanent && (item.expiresAt === null || !Number.isFinite(item.expiresAt))) continue;
    const key = `${item.kind}:${item.itemId}`;
    const cur = best.get(key);
    if (
      !cur ||
      (item.permanent && !cur.permanent) ||
      (!item.permanent && !cur.permanent && (item.expiresAt ?? 0) > (cur.expiresAt ?? 0))
    ) {
      best.set(key, item);
    }
  }
  const validNow = new Set<string>();
  for (const item of best.values()) {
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

/* ---------------- prova de conclusão do gold_claim (cliente) ----------------
 * O servidor (055a) ainda paga por fonte/ref declarados — a prova no
 * banco é da frente do servidor (V20). No cliente, nenhuma tela chama
 * gold_claim sem demonstrar a conclusão real aqui: tarefa com
 * progresso >= meta hoje, baú com calor/meta do dia, família com as
 * tarefas do dia feitas, meta da sala com presentes DE HOJE (nunca o
 * total histórico). Sem prova válida, claimGoldOnServer nem chama a
 * RPC — tela antiga sem prova para de pagar em vez de pagar errado. */

export type GoldClaimSource = 'checkin' | 'task' | 'treasure' | 'family_chest' | 'room_daily';

export type GoldClaimProofInput =
  | { kind: 'checkin'; date: string }
  | { kind: 'task'; taskId: string; progress: number; goal: number; date: string }
  | { kind: 'treasure'; roomCode: string; heat: number; goal: number; present: boolean; date: string }
  | { kind: 'family_chest'; tasksDone: number; tasksTotal: number; date: string }
  | { kind: 'room_daily'; roomCode: string; giftsToday: number; goal: number; present: boolean; date: string };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ROOM_CODE_RE = /^[A-Za-z0-9]{3,16}$/;

function finiteAtLeast(v: unknown, min: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min;
}

/**
 * Valida a prova do cliente. `allowedDates` = hoje local e hoje em
 * America/Sao_Paulo (o dia do gold_claim no servidor): perto da
 * meia-noite os dois podem diferir por algumas horas e a conclusão
 * continua sendo "de hoje" em um dos dois relógios que mandam.
 */
export function validateGoldClaimProof(
  source: GoldClaimSource,
  ref: string,
  proof: GoldClaimProofInput | null | undefined,
  allowedDates: string[],
): { ok: true } | { ok: false; message: string } {
  const fail = (message: string) => ({ ok: false as const, message });
  if (!proof || proof.kind !== source) {
    return fail('Conclua a atividade primeiro para resgatar os ouros.');
  }
  if (!DATE_RE.test(proof.date) || !allowedDates.includes(proof.date)) {
    return fail('Essa recompensa é da atividade de hoje — conclua hoje para resgatar.');
  }
  switch (proof.kind) {
    case 'checkin':
      return ref === '' ? { ok: true } : fail('Check-in inválido.');
    case 'task':
      if (ref !== proof.taskId || !proof.taskId) return fail('Tarefa inválida.');
      if (!finiteAtLeast(proof.goal, 1) || !finiteAtLeast(proof.progress, proof.goal)) {
        return fail('Tarefa ainda não concluída — complete a meta de hoje para resgatar.');
      }
      return { ok: true };
    case 'treasure':
      if (ref.toUpperCase() !== proof.roomCode.toUpperCase() || !ROOM_CODE_RE.test(proof.roomCode)) {
        return fail('Sala inválida para o baú do tesouro.');
      }
      if (!proof.present) return fail('Entre na sala para abrir o baú do tesouro.');
      if (!finiteAtLeast(proof.goal, 1) || !finiteAtLeast(proof.heat, proof.goal)) {
        return fail('A sala ainda não atingiu o calor de hoje para abrir o baú.');
      }
      return { ok: true };
    case 'family_chest':
      if (!finiteAtLeast(proof.tasksTotal, 1) || !finiteAtLeast(proof.tasksDone, proof.tasksTotal)) {
        return fail('Complete as tarefas da família de hoje para abrir o baú.');
      }
      return { ok: true };
    case 'room_daily':
      if (ref.toUpperCase() !== proof.roomCode.toUpperCase() || !ROOM_CODE_RE.test(proof.roomCode)) {
        return fail('Sala inválida para a meta diária.');
      }
      if (!proof.present) return fail('Entre na sala para resgatar a meta diária.');
      if (!finiteAtLeast(proof.goal, 1) || !finiteAtLeast(proof.giftsToday, proof.goal)) {
        return fail('A meta conta só os presentes de hoje nesta sala — ainda não bateu.');
      }
      return { ok: true };
  }
}

/* ---------------- troca cristal -> ouro sem perder no teto ---------------- */

export interface ExchangeProof {
  crystals: number;
  gold: number;
  duplicate: boolean;
}

/** Prova da troca: saldos inteiros dentro do teto, sem NaN/negativo. */
export function parseExchangeProof(
  row: Record<string, unknown> | null | undefined,
): ExchangeProof | null {
  if (!row || !validBalance(row.crystals) || !validBalance(row.gold) || typeof row.duplicate !== 'boolean') {
    return null;
  }
  return { crystals: row.crystals, gold: row.gold, duplicate: row.duplicate };
}

/**
 * A troca só pode debitar se os 70 ouros couberem INTEIROS no saldo:
 * com ouro no teto (ou a menos de 70 dele), debitar 100 cristais e
 * creditar 0/parcial é perder cristal (A13). Quem chama confere
 * antes de qualquer débito, local ou servidor.
 */
export function exchangeFitsGoldCap(gold: number, goldToCredit: number): boolean {
  return (
    Number.isFinite(gold) &&
    Number.isFinite(goldToCredit) &&
    goldToCredit > 0 &&
    gold + goldToCredit <= MAX_SERVER_BALANCE
  );
}

/* ---------------- ponte 094: migração do saldo local ---------------- */

/** Tetos automáticos da migração (espelho do SQL 094). Acima disso
 * credita até o teto e o resto fica em quarentena p/ o UID 1. */
export const MIGRATION_CRYSTAL_CAP = 50_000;
export const MIGRATION_GOLD_CAP = 20_000;

export interface WalletStatus {
  status: 'not_migrated' | 'migrated' | 'new_server';
  /** null = ainda no aparelho (nunca 0 inventado antes da migração). */
  crystals: number | null;
  gold: number | null;
  quarantinedCrystals: number;
  quarantinedGold: number;
  pendingCrystals: number;
}

export function parseWalletStatus(
  row: Record<string, unknown> | null | undefined,
): WalletStatus | null {
  if (!row) return null;
  const nonNeg = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (row.status === 'not_migrated') {
    if (row.crystals !== null || row.gold !== null) return null;
    if (!nonNeg(row.pending_crystals)) return null;
    return {
      status: 'not_migrated', crystals: null, gold: null,
      quarantinedCrystals: 0, quarantinedGold: 0,
      pendingCrystals: row.pending_crystals,
    };
  }
  if (row.status !== 'migrated' && row.status !== 'new_server') return null;
  if (!validBalance(row.crystals) || !validBalance(row.gold)) return null;
  if (!nonNeg(row.quarantined_crystals) || !nonNeg(row.quarantined_gold)
      || !nonNeg(row.pending_crystals)) return null;
  return {
    status: row.status, crystals: row.crystals, gold: row.gold,
    quarantinedCrystals: row.quarantined_crystals,
    quarantinedGold: row.quarantined_gold,
    pendingCrystals: row.pending_crystals,
  };
}

export interface MigrationProof {
  status: string;
  crystals: number;
  gold: number;
  creditedCrystals: number;
  creditedGold: number;
  quarantinedCrystals: number;
  quarantinedGold: number;
  pendingCredited: number;
  receiptHash: string;
  duplicate: boolean;
}

export function parseMigrationProof(
  row: Record<string, unknown> | null | undefined,
): MigrationProof | null {
  if (!row || typeof row.status !== 'string') return null;
  const nonNeg = (v: unknown): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (!validBalance(row.crystals) || !validBalance(row.gold)) return null;
  if (!nonNeg(row.credited_crystals) || !nonNeg(row.credited_gold)
      || !nonNeg(row.quarantined_crystals) || !nonNeg(row.quarantined_gold)
      || !nonNeg(row.pending_credited)) return null;
  if (typeof row.receipt_hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.receipt_hash)) return null;
  if (typeof row.duplicate !== 'boolean') return null;
  return {
    status: row.status, crystals: row.crystals, gold: row.gold,
    creditedCrystals: row.credited_crystals, creditedGold: row.credited_gold,
    quarantinedCrystals: row.quarantined_crystals,
    quarantinedGold: row.quarantined_gold,
    pendingCredited: row.pending_credited,
    receiptHash: row.receipt_hash, duplicate: row.duplicate,
  };
}
