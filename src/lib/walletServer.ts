/**
 * Carteira no servidor (Fase 2 fatia B, migração 054).
 *
 * Com a 054 aplicada, cristal mora no banco: saldo, débito de
 * presente/loja e crédito de fonte provada passam pelas RPCs
 * wallet_get / wallet_spend / wallet_credit_server / gift_send_server,
 * sempre com chave de idempotência. A carteira local vira espelho de
 * exibição (saveWallet avisa a tela pelo evento de sempre).
 *
 * Sem a 054 (RPC não existe), tudo devolve 'local' e o app segue no
 * fluxo local honesto de antes — nada é debitado duas vezes na
 * transição: erro de rede NUNCA cai para débito local, porque o
 * servidor pode ter debitado e a resposta se perdido. Nesse caso a
 * chave pendente fica guardada e a próxima tentativa igual reusa a
 * mesma chave (o servidor devolve a prova sem debitar de novo).
 *
 * Ouro: seed de 1.000 no servidor, adotado só na primeira sync.
 * Tarefa/check-in/loja do pet continuam locais nesta fatia.
 *
 * Fase 2 fatia C (migração 055): ouro ganho, troca, posse de loja,
 * saco da sorte e megafone passam pelas RPCs gold_claim /
 * exchange_crystal_gold / shop_buy / shop_renew_gold /
 * lucky_bag_* / megaphone_*. Com a 055, o ouro do servidor é a
 * verdade (local sem prova não migra, com aviso na primeira
 * adoção) e a posse do servidor manda nos itens de loja da
 * mochila. Sem a 055, cada função devolve 'local' e o fluxo local
 * honesto continua; erro de rede nunca cai para débito/crédito
 * local, e a chave pendente é reusada na repetição.
 */
import { getSupabase } from './supabase';
import { loadAccessories, loadWallet, saveAccessories, saveWallet } from './social';
import { findAccessory } from './accessories';
import { recordLedger, setCheckinMirror, setEarnMirror, type LedgerEntry } from './economy';
import {
  classifyWalletError,
  decideAdoption,
  decideGoldTransition,
  mergeServerOwned,
  parseCreditProof,
  parseGiftProof,
  parseGoldClaimProof,
  parseOwnedItems,
  parseServerWallet,
  parseShopProof,
  type GiftProof,
  type GoldClaimProof,
  type ServerOwnedItem,
  type ShopProof,
} from './walletDecision';

const MODE_KEY = (uid: string) => `fallou.walletServer.v1.${uid}`;
const GOLD_MODE_KEY = (uid: string) => `fallou.goldServer.v1.${uid}`;

/** 055 já vista neste aparelho para esta conta (ouro/posse no servidor). */
export function isGoldServerMode(uid: string): boolean {
  try {
    return localStorage.getItem(GOLD_MODE_KEY(uid)) === 'on';
  } catch {
    return false;
  }
}

const GOLD_NOTICE_KEY = (uid: string) => `fallou.goldNotice.v1.${uid}`;

/** Aviso pendente da transição do ouro (primeira adoção com a 055). */
export function takeGoldTransitionNotice(
  uid: string,
): { from: number; to: number } | null {
  try {
    const raw = localStorage.getItem(GOLD_NOTICE_KEY(uid));
    if (!raw) return null;
    localStorage.removeItem(GOLD_NOTICE_KEY(uid));
    const parsed = JSON.parse(raw) as { from?: unknown; to?: unknown };
    return typeof parsed.from === 'number' && typeof parsed.to === 'number'
      ? { from: parsed.from, to: parsed.to }
      : null;
  } catch {
    return null;
  }
}

function markGoldMode(uid: string): boolean {
  const already = isGoldServerMode(uid);
  try {
    localStorage.setItem(GOLD_MODE_KEY(uid), 'on');
  } catch {
    /* ignora */
  }
  return already;
}
const PENDING_KEY = (uid: string) => `fallou.walletPending.v1.${uid}`;

export function isWalletServerMode(uid: string): boolean {
  try {
    return localStorage.getItem(MODE_KEY(uid)) === 'on';
  } catch {
    return false;
  }
}

function markServerMode(uid: string): boolean {
  const already = isWalletServerMode(uid);
  try {
    localStorage.setItem(MODE_KEY(uid), 'on');
  } catch {
    /* ignora */
  }
  return already;
}

function adoptServerBalance(uid: string, crystals: number, gold?: number): void {
  const already = markServerMode(uid);
  const w = loadWallet();
  const next = decideAdoption(
    { crystals: w.crystals, gold: w.gold },
    { crystals, gold: gold ?? w.gold },
    already || gold === undefined,
    isGoldServerMode(uid) && gold !== undefined,
  );
  saveWallet({ ...w, crystals: next.crystals, gold: next.gold, goldStarted: true });
}

/* ---------------- chave pendente (idempotência entre tentativas) ---------------- */

function newKey(uid: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `c:${uid}:${rand}`;
}

function pendingKey(uid: string, fingerprint: string): string {
  try {
    const all = JSON.parse(localStorage.getItem(PENDING_KEY(uid)) ?? '{}') as Record<
      string,
      string
    >;
    if (typeof all[fingerprint] === 'string' && all[fingerprint].length >= 8) {
      return all[fingerprint];
    }
    const key = newKey(uid);
    all[fingerprint] = key;
    localStorage.setItem(PENDING_KEY(uid), JSON.stringify(all));
    return key;
  } catch {
    return newKey(uid);
  }
}

function clearPendingKey(uid: string, fingerprint: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(PENDING_KEY(uid)) ?? '{}') as Record<
      string,
      string
    >;
    delete all[fingerprint];
    localStorage.setItem(PENDING_KEY(uid), JSON.stringify(all));
  } catch {
    /* ignora */
  }
}

function firstRow<T>(data: unknown): T | null {
  return (Array.isArray(data) ? data[0] : data) as T | null;
}

/* ---------------- sincronização do saldo ---------------- */

export type WalletSyncResult =
  | {
      status: 'server';
      crystals: number;
      gold: number;
      credited: number;
      /** 055 presente: ouro e posse de loja moram no servidor. */
      goldServer: boolean;
      /** Primeira adoção do ouro do servidor mudou o saldo local. */
      goldNotice?: { from: number; to: number };
    }
  | { status: 'local' }
  | { status: 'failed' };

const syncInFlight = new Map<string, Promise<WalletSyncResult>>();

/**
 * Busca o saldo do servidor, credita fontes provadas pendentes
 * (baú de boas-vindas, convite, baús do Convide — tudo idempotente
 * no banco) e adota o saldo final no espelho local.
 */
export function syncWalletFromServer(uid: string): Promise<WalletSyncResult> {
  const running = syncInFlight.get(uid);
  if (running) return running;
  const run = (async (): Promise<WalletSyncResult> => {
    const sb = getSupabase();
    if (!sb) return { status: 'local' };
    try {
      const first = await sb.rpc('wallet_get');
      if (first.error) {
        return classifyWalletError(first.error.message ?? '') === 'missing'
          ? { status: 'local' }
          : { status: 'failed' };
      }
      if (!parseServerWallet(firstRow(first.data))) return { status: 'failed' };
      markServerMode(uid);
      let credited = 0;
      for (const [source, ref] of [
        ['welcome', null],
        ['invite', null],
        ['invite_chest', '1'],
        ['invite_chest', '3'],
        ['invite_chest', '6'],
        ['invite_chest', '7'],
      ] as const) {
        const res = await creditProvenSource(uid, source, ref ?? undefined);
        if (res.status === 'server') credited += res.credited;
      }
      // Fatia C (055): ouro/posse no servidor quando as RPCs existem.
      // Sem a 055 ('missing') segue a regra da fatia B; erro de rede
      // aqui não bloqueia o cristal, só adia a adoção do ouro.
      let goldServer = isGoldServerMode(uid);
      let goldNotice: { from: number; to: number } | undefined;
      const daily = await sb.rpc('gold_daily_get');
      if (!daily.error) {
        const ownedRes = await sb.rpc('owned_items_get');
        const owned = ownedRes.error ? null : parseOwnedItems(ownedRes.data);
        if (owned) {
          const localGold = loadWallet().gold;
          const alreadyGold = markGoldMode(uid);
          goldServer = true;
          applyGoldDailyMirror(daily.data);
          applyServerOwned(owned);
          const serverGold =
            daily.data && typeof daily.data === 'object'
              ? (daily.data as Record<string, unknown>).gold
              : undefined;
          if (typeof serverGold === 'number') {
            const transition = decideGoldTransition(
              { crystals: loadWallet().crystals, gold: localGold },
              { crystals: loadWallet().crystals, gold: serverGold },
              alreadyGold,
            );
            if (transition.notice) {
              goldNotice = { from: localGold, to: transition.wallet.gold };
              try {
                localStorage.setItem(GOLD_NOTICE_KEY(uid), JSON.stringify(goldNotice));
              } catch {
                /* aviso ainda vai no resultado desta sync */
              }
            }
          }
        }
      }
      const last = await sb.rpc('wallet_get');
      const wallet = last.error ? null : parseServerWallet(firstRow(last.data));
      if (!wallet) return { status: 'failed' };
      adoptServerBalance(uid, wallet.crystals, wallet.gold);
      return {
        status: 'server',
        crystals: wallet.crystals,
        gold: wallet.gold,
        credited,
        goldServer,
        goldNotice,
      };
    } catch {
      return { status: 'failed' };
    } finally {
      syncInFlight.delete(uid);
    }
  })();
  syncInFlight.set(uid, run);
  return run;
}

/* ---------------- crédito de fonte provada ---------------- */

export type CreditResult =
  | { status: 'server'; credited: number; crystals: number; duplicate: boolean }
  | { status: 'local' }
  | { status: 'failed' };

export async function creditProvenSource(
  uid: string,
  source: 'welcome' | 'invite' | 'invite_chest' | 'panel_grant' | 'lucky',
  ref?: string,
): Promise<CreditResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('wallet_credit_server', {
      p_source: source,
      p_ref: ref ?? null,
    });
    if (error) {
      return classifyWalletError(error.message ?? '') === 'missing'
        ? { status: 'local' }
        : { status: 'failed' };
    }
    const proof = parseCreditProof(firstRow(data));
    if (!proof) return { status: 'failed' };
    // Só cristal adota aqui: o ouro seed só entra na primeira sync,
    // nunca por cima do ouro já ganho no aparelho.
    adoptServerBalance(uid, proof.crystals);
    return {
      status: 'server',
      credited: proof.credited,
      crystals: proof.crystals,
      duplicate: proof.duplicate,
    };
  } catch {
    return { status: 'failed' };
  }
}

/* ---------------- débito genérico (loja/troca) ---------------- */

export type SpendResult =
  | { status: 'server'; balance: number; duplicate: boolean }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed' };

/**
 * Debita cristais no servidor (loja, troca cristal->ouro). Em 'server'
 * o extrato local e o total gasto já foram registrados aqui — quem
 * chama NÃO debita local de novo. Em 'local' (sem a 054) quem chama
 * usa o spendCrystals de sempre.
 */
export async function spendCrystalsOnServer(
  uid: string,
  amount: number,
  reason: string,
  fingerprint: string,
): Promise<SpendResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const key = pendingKey(uid, fingerprint);
  try {
    const { data, error } = await sb.rpc('wallet_spend', {
      p_currency: 'crystal',
      p_amount: amount,
      p_reason: reason,
      p_key: key,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') {
        clearPendingKey(uid, fingerprint);
        return { status: 'local' };
      }
      if (kind === 'insufficient' || kind === 'definitive') {
        clearPendingKey(uid, fingerprint);
        return { status: kind === 'insufficient' ? 'insufficient' : 'failed' };
      }
      return { status: 'failed' }; // rede: chave fica para a repetição
    }
    const row = firstRow<{ spent?: unknown; balance?: unknown; duplicate?: unknown }>(data);
    if (
      !row ||
      typeof row.balance !== 'number' ||
      !Number.isInteger(row.balance) ||
      row.balance < 0 ||
      typeof row.duplicate !== 'boolean'
    ) {
      return { status: 'failed' };
    }
    clearPendingKey(uid, fingerprint);
    const w = loadWallet();
    saveWallet({
      ...w,
      crystals: row.balance,
      totalCrystalsSpent: w.totalCrystalsSpent + amount,
      goldStarted: true,
    });
    markServerMode(uid);
    recordLedger('crystal', -amount, reason);
    return { status: 'server', balance: row.balance, duplicate: row.duplicate };
  } catch {
    return { status: 'failed' };
  }
}

/* ---------------- presente com débito no servidor ---------------- */

export type GiftSendResult =
  | { status: 'server'; proof: GiftProof }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed'; message: string };

export async function sendGiftOnServer(
  uid: string,
  args: {
    roomId?: string;
    giftId: string;
    qty: number;
    toUids: string[];
    expectedTotal: number;
  },
): Promise<GiftSendResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const fingerprint = `gift:${args.giftId}:${args.qty}:${[...args.toUids].sort().join(',')}`;
  const key = pendingKey(uid, fingerprint);
  try {
    const { data, error } = await sb.rpc('gift_send_server', {
      p_room_id: args.roomId ?? null,
      p_gift_id: args.giftId,
      p_qty: args.qty,
      p_to_uids: args.toUids.map((u) => Number(u)),
      p_key: key,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') {
        clearPendingKey(uid, fingerprint);
        return { status: 'local' };
      }
      if (kind === 'insufficient') {
        clearPendingKey(uid, fingerprint);
        return { status: 'insufficient' };
      }
      if (kind === 'definitive') {
        clearPendingKey(uid, fingerprint);
        return { status: 'failed', message: error.message ?? 'Presente recusado.' };
      }
      return {
        status: 'failed',
        message: 'Não consegui confirmar o presente agora — nada foi animado. Tente de novo.',
      };
    }
    const proof = parseGiftProof(firstRow(data), args.expectedTotal);
    if (!proof) {
      return { status: 'failed', message: 'Não consegui confirmar o presente agora. Tente de novo.' };
    }
    clearPendingKey(uid, fingerprint);
    const w = loadWallet();
    saveWallet({
      ...w,
      crystals: proof.crystals,
      totalCrystalsSpent: w.totalCrystalsSpent + proof.total,
      goldStarted: true,
    });
    markServerMode(uid);
    return { status: 'server', proof };
  } catch {
    return {
      status: 'failed',
      message: 'Não consegui confirmar o presente agora — nada foi animado. Tente de novo.',
    };
  }
}

/* ---------------- extrato do servidor ---------------- */

export async function fetchServerStatement(uid: string): Promise<LedgerEntry[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('wallet_statement', { p_limit: 50 });
    if (error || !Array.isArray(data)) return null;
    markServerMode(uid);
    const entries: LedgerEntry[] = [];
    for (const row of data as Record<string, unknown>[]) {
      const delta = row.delta;
      const at = typeof row.created_at === 'string' ? Date.parse(row.created_at) : NaN;
      if (
        typeof row.id !== 'string' ||
        (row.currency !== 'crystal' && row.currency !== 'gold') ||
        typeof delta !== 'number' ||
        !Number.isInteger(delta) ||
        typeof row.reason !== 'string' ||
        !Number.isFinite(at)
      ) {
        continue;
      }
      entries.push({
        id: row.id,
        at,
        kind: row.currency,
        amount: delta,
        label: row.reason,
      });
    }
    return entries;
  } catch {
    return null;
  }
}

/* ---------------- fatia C: ouro, posse, saco e megafone (055) ---------------- */

function applyGoldDailyMirror(data: unknown): void {
  if (!data || typeof data !== 'object') return;
  const d = data as Record<string, unknown>;
  if (typeof d.earned_today === 'number' && typeof d.exchanged_crystals_today === 'number') {
    setEarnMirror(d.earned_today, d.exchanged_crystals_today);
  }
  const checkin = d.checkin as Record<string, unknown> | undefined;
  if (checkin && typeof checkin.streak === 'number') {
    setCheckinMirror(checkin.streak, checkin.claimed_today === true);
  }
}

function applyServerOwned(server: ServerOwnedItem[]): void {
  const local = loadAccessories();
  const merged = mergeServerOwned(local, server, (kind, itemId) => {
    const item = findAccessory(kind, itemId);
    return item?.unlock.type === 'shop';
  });
  if (JSON.stringify(merged) !== JSON.stringify(local)) {
    saveAccessories(merged);
  }
}

/** Sincroniza só a posse de loja (abrir loja/mochila/estúdio). */
export async function syncOwnedFromServer(
  uid: string,
): Promise<{ status: 'server' } | { status: 'local' } | { status: 'failed' }> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('owned_items_get');
    if (error) {
      return classifyWalletError(error.message ?? '') === 'missing'
        ? { status: 'local' }
        : { status: 'failed' };
    }
    const owned = parseOwnedItems(data);
    if (!owned) return { status: 'failed' };
    markGoldMode(uid);
    applyServerOwned(owned);
    return { status: 'server' };
  } catch {
    return { status: 'failed' };
  }
}

function adoptProofBalances(uid: string, crystals: number, gold: number): void {
  markServerMode(uid);
  markGoldMode(uid);
  const w = loadWallet();
  saveWallet({ ...w, crystals, gold, goldStarted: true });
}

export type GoldClaimResult =
  | { status: 'server'; proof: GoldClaimProof }
  | { status: 'local' }
  | { status: 'failed'; message: string };

/**
 * Ouro ganho no servidor (check-in, tarefa, baús, meta da sala).
 * 'local' = sem a 055, quem chama usa o fluxo local. 'failed' nunca
 * credita local: repetir chama a RPC de novo e o claim do dia
 * devolve a prova sem creditar duas vezes.
 */
export async function claimGoldOnServer(
  uid: string,
  source: 'checkin' | 'task' | 'treasure' | 'family_chest' | 'room_daily',
  ref: string,
  label: string,
): Promise<GoldClaimResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('gold_claim', {
      p_source: source,
      p_ref: ref,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') return { status: 'local' };
      return {
        status: 'failed',
        message:
          kind === 'definitive'
            ? (error.message ?? 'Resgate recusado.')
            : 'Não consegui confirmar o resgate agora — nada foi creditado. Tente de novo.',
      };
    }
    const proof = parseGoldClaimProof(firstRow(data));
    if (!proof) {
      return { status: 'failed', message: 'Não consegui confirmar o resgate agora. Tente de novo.' };
    }
    adoptProofBalances(uid, proof.crystals, proof.gold);
    if (proof.status === 'claimed' && proof.credited > 0) {
      recordLedger('gold', proof.credited, label);
    }
    if (source === 'checkin') {
      setCheckinMirror(proof.streak, proof.status !== 'capped');
    }
    return { status: 'server', proof };
  } catch {
    return {
      status: 'failed',
      message: 'Não consegui confirmar o resgate agora — nada foi creditado. Tente de novo.',
    };
  }
}

export type ExchangeResult =
  | { status: 'server'; crystals: number; gold: number; duplicate: boolean }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed'; message: string };

/** Troca cristal->ouro transacional (100 = 70, teto 500/dia). */
export async function exchangeOnServer(uid: string): Promise<ExchangeResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const fingerprint = 'exchange';
  const key = pendingKey(uid, fingerprint);
  try {
    const { data, error } = await sb.rpc('exchange_crystal_gold', { p_key: key });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') {
        clearPendingKey(uid, fingerprint);
        return { status: 'local' };
      }
      if (kind === 'insufficient') {
        clearPendingKey(uid, fingerprint);
        return { status: 'insufficient' };
      }
      if (kind === 'definitive') {
        clearPendingKey(uid, fingerprint);
        return { status: 'failed', message: error.message ?? 'Troca recusada.' };
      }
      return { status: 'failed', message: 'Não consegui confirmar a troca agora — tente de novo.' };
    }
    const row = firstRow<Record<string, unknown>>(data);
    if (
      !row ||
      typeof row.crystals !== 'number' ||
      typeof row.gold !== 'number' ||
      typeof row.duplicate !== 'boolean'
    ) {
      return { status: 'failed', message: 'Não consegui confirmar a troca agora — tente de novo.' };
    }
    clearPendingKey(uid, fingerprint);
    adoptProofBalances(uid, row.crystals, row.gold);
    if (!row.duplicate) {
      const w = loadWallet();
      saveWallet({ ...w, totalCrystalsSpent: w.totalCrystalsSpent + 100 });
      recordLedger('crystal', -100, 'Troca de cristais por ouros');
      recordLedger('gold', 70, 'Troca de cristais');
    }
    return { status: 'server', crystals: row.crystals, gold: row.gold, duplicate: row.duplicate };
  } catch {
    return { status: 'failed', message: 'Não consegui confirmar a troca agora — tente de novo.' };
  }
}

export type ShopBuyResult =
  | { status: 'server'; proof: ShopProof }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed'; message: string };

async function shopRpc(
  uid: string,
  rpc: 'shop_buy' | 'shop_renew_gold',
  kind: string,
  itemId: string,
  days: number | null,
  label: string,
): Promise<ShopBuyResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const fingerprint = `${rpc}:${kind}:${itemId}:${days ?? 0}`;
  const key = pendingKey(uid, fingerprint);
  try {
    const { data, error } = await sb.rpc(rpc, {
      p_kind: kind,
      p_item_id: itemId,
      p_days: days,
      p_key: key,
    });
    if (error) {
      const kindErr = classifyWalletError(error.message ?? '');
      if (kindErr === 'missing') {
        clearPendingKey(uid, fingerprint);
        return { status: 'local' };
      }
      if (kindErr === 'insufficient') {
        clearPendingKey(uid, fingerprint);
        return { status: 'insufficient' };
      }
      if (kindErr === 'definitive') {
        clearPendingKey(uid, fingerprint);
        return { status: 'failed', message: error.message ?? 'Compra recusada.' };
      }
      return {
        status: 'failed',
        message: 'Não consegui confirmar a compra agora — nada foi entregue. Tente de novo.',
      };
    }
    const proof = parseShopProof(firstRow(data), kind, itemId);
    if (!proof) {
      return {
        status: 'failed',
        message: 'Não consegui confirmar a compra agora — nada foi entregue. Tente de novo.',
      };
    }
    clearPendingKey(uid, fingerprint);
    adoptProofBalances(uid, proof.crystals, proof.gold);
    if (!proof.duplicate && proof.price > 0) {
      if (proof.currency === 'crystal') {
        const w = loadWallet();
        saveWallet({ ...w, totalCrystalsSpent: w.totalCrystalsSpent + proof.price });
      }
      recordLedger(proof.currency, -proof.price, label);
    }
    // Posse do servidor entra na mochila na hora (validade dele).
    // Se a releitura falhar, aplica só a prova desta compra — nunca
    // apaga a mochila por uma falha de rede depois do débito.
    const rows = await fetchOwnedRows(uid);
    if (rows) {
      applyServerOwned(rows);
    } else {
      const local = loadAccessories();
      const list = local.owned[kind] ?? [];
      const expires = { ...(local.expires ?? {}) };
      if (proof.permanent) delete expires[`${kind}:${itemId}`];
      else if (proof.expiresAt !== null) expires[`${kind}:${itemId}`] = proof.expiresAt;
      saveAccessories({
        ...local,
        owned: { ...local.owned, [kind]: list.includes(itemId) ? list : [...list, itemId] },
        expires,
      });
    }
    return { status: 'server', proof };
  } catch {
    return {
      status: 'failed',
      message: 'Não consegui confirmar a compra agora — nada foi entregue. Tente de novo.',
    };
  }
}

async function fetchOwnedRows(uid: string): Promise<ServerOwnedItem[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('owned_items_get');
    if (error) return null;
    void uid;
    return parseOwnedItems(data);
  } catch {
    return null;
  }
}

/** Compra na loja com preço/posse do servidor. */
export function shopBuyOnServer(
  uid: string,
  kind: string,
  itemId: string,
  days: number | null,
  label: string,
): Promise<ShopBuyResult> {
  return shopRpc(uid, 'shop_buy', kind, itemId, days, label);
}

/** Renovação de moldura/entrada vencida com ouro no servidor. */
export function shopRenewGoldOnServer(
  uid: string,
  kind: string,
  itemId: string,
  days: number,
  label: string,
): Promise<ShopBuyResult> {
  return shopRpc(uid, 'shop_renew_gold', kind, itemId, days, label);
}

/* ---------------- saco da sorte no servidor ---------------- */

const BAG_DRAFT_KEY = (uid: string, fingerprint: string) =>
  `fallou.luckyBagDraft.v1.${uid}.${fingerprint}`;

export type LuckyBagSendResult =
  | { status: 'server'; bagId: string; shares: number[]; expiresAt: number; gold: number }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed'; message: string };

/**
 * Cria o saco com débito no servidor. O rascunho (id + partes) fica
 * guardado até confirmar: repetir após falha de rede reusa o mesmo
 * saco e as mesmas partes, sem debitar duas vezes.
 */
export async function luckyBagSendOnServer(
  uid: string,
  total: number,
  parts: number,
  roomCode: string,
  makeShares: () => number[],
): Promise<LuckyBagSendResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const fingerprint = `lucky-bag:${total}:${parts}`;
  const key = pendingKey(uid, fingerprint);
  let draft: { bagId: string; shares: number[] } | null = null;
  try {
    const raw = localStorage.getItem(BAG_DRAFT_KEY(uid, fingerprint));
    if (raw) draft = JSON.parse(raw) as { bagId: string; shares: number[] };
  } catch {
    draft = null;
  }
  if (!draft || !Array.isArray(draft.shares) || draft.shares.length !== parts) {
    const uuid = key.split(':').pop() ?? '';
    draft = {
      bagId: /^[0-9a-fA-F-]{36}$/.test(uuid) ? uuid : crypto.randomUUID(),
      shares: makeShares(),
    };
    try {
      localStorage.setItem(BAG_DRAFT_KEY(uid, fingerprint), JSON.stringify(draft));
    } catch {
      /* ignora */
    }
  }
  try {
    const { data, error } = await sb.rpc('lucky_bag_send', {
      p_bag_id: draft.bagId,
      p_total: total,
      p_parts: parts,
      p_shares: draft.shares,
      p_room_code: roomCode,
      p_key: key,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') {
        clearPendingKey(uid, fingerprint);
        try { localStorage.removeItem(BAG_DRAFT_KEY(uid, fingerprint)); } catch { /* ignora */ }
        return { status: 'local' };
      }
      if (kind === 'insufficient') {
        clearPendingKey(uid, fingerprint);
        try { localStorage.removeItem(BAG_DRAFT_KEY(uid, fingerprint)); } catch { /* ignora */ }
        return { status: 'insufficient' };
      }
      if (kind === 'definitive') {
        clearPendingKey(uid, fingerprint);
        try { localStorage.removeItem(BAG_DRAFT_KEY(uid, fingerprint)); } catch { /* ignora */ }
        return { status: 'failed', message: error.message ?? 'Saco recusado.' };
      }
      return { status: 'failed', message: 'Não consegui confirmar o saco agora — tente de novo.' };
    }
    const row = firstRow<Record<string, unknown>>(data);
    const expiresAt =
      row && typeof row.expires_at === 'string' ? Date.parse(row.expires_at) : NaN;
    if (!row || typeof row.gold !== 'number' || !Number.isFinite(expiresAt)) {
      return { status: 'failed', message: 'Não consegui confirmar o saco agora — tente de novo.' };
    }
    const duplicate = row.duplicate === true;
    clearPendingKey(uid, fingerprint);
    try { localStorage.removeItem(BAG_DRAFT_KEY(uid, fingerprint)); } catch { /* ignora */ }
    const w = loadWallet();
    adoptProofBalances(uid, w.crystals, row.gold);
    if (!duplicate) recordLedger('gold', -total, 'Saco da sorte da sala');
    return {
      status: 'server',
      bagId: draft.bagId,
      shares: draft.shares,
      expiresAt,
      gold: row.gold,
    };
  } catch {
    return { status: 'failed', message: 'Não consegui confirmar o saco agora — tente de novo.' };
  }
}

export type LuckyBagClaimResult =
  | { status: 'server'; credited: number; capped: boolean; duplicate: boolean; gold: number }
  | { status: 'local' }
  | { status: 'failed'; message: string };

export async function luckyBagClaimOnServer(
  uid: string,
  bagId: string,
): Promise<LuckyBagClaimResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('lucky_bag_claim', { p_bag_id: bagId });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') return { status: 'local' };
      return {
        status: 'failed',
        message:
          kind === 'definitive'
            ? (error.message ?? 'Não deu para pegar o saco.')
            : 'Não consegui confirmar o saco agora — tente de novo.',
      };
    }
    const row = firstRow<Record<string, unknown>>(data);
    if (
      !row ||
      typeof row.credited !== 'number' ||
      typeof row.capped !== 'boolean' ||
      typeof row.duplicate !== 'boolean' ||
      typeof row.gold !== 'number'
    ) {
      return { status: 'failed', message: 'Não consegui confirmar o saco agora — tente de novo.' };
    }
    const w = loadWallet();
    adoptProofBalances(uid, w.crystals, row.gold);
    if (!row.duplicate && row.credited > 0) {
      recordLedger('gold', row.credited, 'Saco da sorte da sala');
    }
    return {
      status: 'server',
      credited: row.credited,
      capped: row.capped,
      duplicate: row.duplicate,
      gold: row.gold,
    };
  } catch {
    return { status: 'failed', message: 'Não consegui confirmar o saco agora — tente de novo.' };
  }
}

export type LuckyBagRefundResult =
  | { status: 'server'; refunded: number; duplicate: boolean; gold: number }
  | { status: 'local' }
  | { status: 'failed'; message: string };

export async function luckyBagRefundOnServer(
  uid: string,
  bagId: string,
): Promise<LuckyBagRefundResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('lucky_bag_refund', { p_bag_id: bagId });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') return { status: 'local' };
      return {
        status: 'failed',
        message:
          kind === 'definitive'
            ? (error.message ?? 'Reembolso recusado.')
            : 'Não consegui confirmar o reembolso agora.',
      };
    }
    const row = firstRow<Record<string, unknown>>(data);
    if (
      !row ||
      typeof row.refunded !== 'number' ||
      typeof row.duplicate !== 'boolean' ||
      typeof row.gold !== 'number'
    ) {
      return { status: 'failed', message: 'Não consegui confirmar o reembolso agora.' };
    }
    const w = loadWallet();
    adoptProofBalances(uid, w.crystals, row.gold);
    if (!row.duplicate && row.refunded > 0) {
      recordLedger('gold', row.refunded, 'Reembolso do saco da sorte');
    }
    return {
      status: 'server',
      refunded: row.refunded,
      duplicate: row.duplicate,
      gold: row.gold,
    };
  } catch {
    return { status: 'failed', message: 'Não consegui confirmar o reembolso agora.' };
  }
}

/* ---------------- megafone em duas fases ---------------- */

export type MegaphoneBeginResult =
  | { status: 'server'; cooldownSeconds: number }
  | { status: 'local' }
  | { status: 'insufficient' }
  | { status: 'failed'; message: string };

export async function megaphoneBeginOnServer(uid: string): Promise<MegaphoneBeginResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  const key = pendingKey(uid, 'megaphone');
  try {
    const { data, error } = await sb.rpc('megaphone_begin', { p_key: key });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing') {
        clearPendingKey(uid, 'megaphone');
        return { status: 'local' };
      }
      if (kind === 'insufficient') {
        clearPendingKey(uid, 'megaphone');
        return { status: 'insufficient' };
      }
      return { status: 'failed', message: 'Não consegui preparar o megafone agora — nada foi debitado.' };
    }
    const row = firstRow<Record<string, unknown>>(data);
    if (!row || typeof row.status !== 'string') {
      return { status: 'failed', message: 'Não consegui preparar o megafone agora — nada foi debitado.' };
    }
    if (row.status === 'cooldown') {
      clearPendingKey(uid, 'megaphone');
      return {
        status: 'server',
        cooldownSeconds: typeof row.cooldown_seconds === 'number' ? row.cooldown_seconds : 600,
      };
    }
    if (row.status === 'confirmed') {
      // Envio anterior confirmado com resposta perdida: não manda de novo.
      clearPendingKey(uid, 'megaphone');
      return { status: 'failed', message: 'O megafone anterior já foi enviado e debitado.' };
    }
    markGoldMode(uid);
    return { status: 'server', cooldownSeconds: 0 };
  } catch {
    return { status: 'failed', message: 'Não consegui preparar o megafone agora — nada foi debitado.' };
  }
}

export async function megaphoneConfirmOnServer(
  uid: string,
): Promise<{ status: 'server'; gold: number } | { status: 'failed'; message: string }> {
  const sb = getSupabase();
  if (!sb) return { status: 'failed', message: 'Sem conexão para confirmar o megafone.' };
  const key = pendingKey(uid, 'megaphone');
  try {
    const { data, error } = await sb.rpc('megaphone_confirm', { p_key: key });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'insufficient' || kind === 'definitive') {
        clearPendingKey(uid, 'megaphone');
        return { status: 'failed', message: error.message ?? 'Megafone recusado.' };
      }
      return {
        status: 'failed',
        message: 'Megafone enviado, mas não consegui confirmar o débito — tente abrir a carteira.',
      };
    }
    const row = firstRow<Record<string, unknown>>(data);
    if (!row || typeof row.gold !== 'number') {
      return {
        status: 'failed',
        message: 'Megafone enviado, mas não consegui confirmar o débito — tente abrir a carteira.',
      };
    }
    clearPendingKey(uid, 'megaphone');
    const w = loadWallet();
    adoptProofBalances(uid, w.crystals, row.gold);
    if (row.duplicate !== true) recordLedger('gold', -500, 'Megafone');
    return { status: 'server', gold: row.gold };
  } catch {
    return {
      status: 'failed',
      message: 'Megafone enviado, mas não consegui confirmar o débito — tente abrir a carteira.',
    };
  }
}

export async function megaphoneCancelOnServer(uid: string): Promise<void> {
  const sb = getSupabase();
  const key = pendingKey(uid, 'megaphone');
  clearPendingKey(uid, 'megaphone');
  if (!sb) return;
  try {
    await sb.rpc('megaphone_cancel', { p_key: key });
  } catch {
    /* reserva expira sozinha no servidor */
  }
}
