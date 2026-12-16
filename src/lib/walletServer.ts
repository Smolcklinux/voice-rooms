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
 */
import { getSupabase } from './supabase';
import { loadWallet, saveWallet } from './social';
import { recordLedger, type LedgerEntry } from './economy';
import {
  classifyWalletError,
  decideAdoption,
  parseCreditProof,
  parseGiftProof,
  parseServerWallet,
  type GiftProof,
} from './walletDecision';

const MODE_KEY = (uid: string) => `fallou.walletServer.v1.${uid}`;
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
  | { status: 'server'; crystals: number; gold: number; credited: number }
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
      const last = await sb.rpc('wallet_get');
      const wallet = last.error ? null : parseServerWallet(firstRow(last.data));
      if (!wallet) return { status: 'failed' };
      adoptServerBalance(uid, wallet.crystals, wallet.gold);
      return { status: 'server', crystals: wallet.crystals, gold: wallet.gold, credited };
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
