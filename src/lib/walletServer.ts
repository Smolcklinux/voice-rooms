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
import {
  allowedClaimDates,
  clearTaskCycleCrystalPending,
  loadTaskCycleCrystalPending,
  markCheckinCappedAttempt,
  recordLedger,
  setCheckinMirror,
  setEarnMirror,
  type LedgerEntry,
} from './economy';
import { GIFT_CATALOG } from './gifts';
import { giftSendFingerprint } from './giftGuard';
import {
  classifyWalletError,
  decideAdoption,
  decideGoldTransition,
  exchangeFitsGoldCap,
  mergeServerOwned,
  parseCreditProof,
  parseExchangeProof,
  parseGiftProof,
  parseGoldClaimProof as parseGoldClaimProofBase,
  parseOwnedItems,
  parseServerWallet,
  parseShopProof,
  validateGoldClaimProof,
  type GiftProof,
  type GoldClaimProof as GoldClaimProofBase,
  type GoldClaimProofInput,
  type GoldClaimSource,
  type ServerOwnedItem,
  type ShopProof,
} from './walletDecision';
export type { GoldClaimProofInput, GoldClaimSource } from './walletDecision';
import {
  isRpcKnownMissing,
  isRpcMissingError,
  markRpcMissing,
  markRpcPresent,
} from './serverRpc';

/**
 * Prova do gold_claim incluindo 'unproven' (065): o servidor não
 * conseguiu provar a conclusão — nada foi creditado nem marcado
 * como resgatado, e repetir na hora não muda (não é erro de rede).
 * O parse base (walletDecision) só aceita claimed/already/capped;
 * aqui o status novo entra validado (creditado precisa ser 0)
 * para chegar às telas com texto honesto em vez de virar o
 * 'failed' genérico "tente de novo".
 */
export type GoldClaimProof = Omit<GoldClaimProofBase, 'status'> & {
  status: GoldClaimProofBase['status'] | 'unproven';
};

export function parseGoldClaimProof(
  row: Record<string, unknown> | null | undefined,
): GoldClaimProof | null {
  if (row && row.status === 'unproven') {
    // Prova torta não passa: unproven nunca credita.
    if (row.credited !== 0 || row.duplicate !== false) return null;
    const base = parseGoldClaimProofBase({ ...row, status: 'already' });
    return base ? { ...base, status: 'unproven' } : null;
  }
  return parseGoldClaimProofBase(row);
}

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

/** RPC sumiu depois que o servidor já foi visto neste aparelho:
 * NÃO é fallback local honesto, é falha — cair para débito/crédito
 * local aqui fabrica moeda fantasma ou debita duas vezes. */
function crystalMissingIsLocal(uid: string): boolean {
  return !isWalletServerMode(uid);
}
function goldMissingIsLocal(uid: string): boolean {
  return !isGoldServerMode(uid);
}

/* ---------------- posse provada de baú/painel (A3) ----------------
 * Item de loja ganho em baú do Convide ou entrega do painel não
 * tinha linha em owned_items e o merge apagava/desequipava. A prova
 * da entrega fica registrada por conta neste aparelho e o merge a
 * preserva até a linha do servidor existir (frente do servidor:
 * invite_open_chest/resgate do painel gravarem em owned_items).
 * Prova local editada à mão só muda a própria tela: vestir na nuvem
 * continua exigindo a posse do servidor (falou_frame_allowed). */
const PROVEN_OWNED_KEY = (uid: string) => `fallou.provenOwned.v1.${uid}`;

export interface ProvenOwnedItem extends ServerOwnedItem {
  source: 'invite_chest' | 'panel_grant' | 'welcome';
  ref: string;
  recordedAt: number;
}

function validProvenItem(raw: unknown): ProvenOwnedItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== 'string' || !r.kind || typeof r.itemId !== 'string' || !r.itemId) return null;
  if (r.source !== 'invite_chest' && r.source !== 'panel_grant' && r.source !== 'welcome') return null;
  if (typeof r.permanent !== 'boolean') return null;
  const expiresAt = r.permanent ? null : typeof r.expiresAt === 'number' ? r.expiresAt : NaN;
  if (!r.permanent && !Number.isFinite(expiresAt)) return null;
  return {
    kind: r.kind,
    itemId: r.itemId,
    permanent: r.permanent,
    expiresAt,
    source: r.source,
    ref: typeof r.ref === 'string' ? r.ref.slice(0, 80) : '',
    recordedAt: typeof r.recordedAt === 'number' && Number.isFinite(r.recordedAt) ? r.recordedAt : 0,
  };
}

export function loadProvenOwnedItems(uid: string): ProvenOwnedItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PROVEN_OWNED_KEY(uid)) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.map(validProvenItem).filter((x): x is ProvenOwnedItem => x !== null);
  } catch {
    return [];
  }
}

function saveProvenOwnedItems(uid: string, items: ProvenOwnedItem[]): void {
  try {
    localStorage.setItem(PROVEN_OWNED_KEY(uid), JSON.stringify(items.slice(-50)));
  } catch {
    /* armazenamento indisponível: o merge desta sessão ainda usa a lista em memória de quem chamou */
  }
}

/** Registra a prova de entrega (baú/painel/boas-vindas), melhor validade vence. */
export function recordProvenOwnedItem(
  uid: string,
  item: ServerOwnedItem,
  source: ProvenOwnedItem['source'],
  ref: string,
): void {
  if (!uid) return;
  const next = validProvenItem({ ...item, source, ref, recordedAt: Date.now() });
  if (!next) return;
  const list = loadProvenOwnedItems(uid);
  const idx = list.findIndex((x) => x.kind === next.kind && x.itemId === next.itemId);
  if (idx < 0) {
    saveProvenOwnedItems(uid, [...list, next]);
    return;
  }
  const cur = list[idx];
  const better =
    (next.permanent && !cur.permanent) ||
    (!next.permanent && !cur.permanent && (next.expiresAt ?? 0) > (cur.expiresAt ?? 0));
  if (better) {
    list[idx] = next;
    saveProvenOwnedItems(uid, list);
  }
}

/** Renovação de item com prova estende a prova junto (senão o merge volta o prazo). */
export function extendProvenOwnedItem(uid: string, kind: string, itemId: string, expiresAt: number): boolean {
  const list = loadProvenOwnedItems(uid);
  const item = list.find((x) => x.kind === kind && x.itemId === itemId);
  if (!item || item.permanent || !Number.isFinite(expiresAt)) return false;
  if ((item.expiresAt ?? 0) >= expiresAt) return true;
  item.expiresAt = expiresAt;
  saveProvenOwnedItems(uid, list);
  return true;
}

export function clearProvenOwnedItems(uid: string): void {
  try {
    localStorage.removeItem(PROVEN_OWNED_KEY(uid));
  } catch {
    /* ignora */
  }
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

function hasPendingKey(uid: string, fingerprint: string): boolean {
  try {
    const all = JSON.parse(localStorage.getItem(PENDING_KEY(uid)) ?? '{}') as Record<string, string>;
    return typeof all[fingerprint] === 'string' && all[fingerprint].length >= 8;
  } catch {
    return false;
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
        return classifyWalletError(first.error.message ?? '') === 'missing' && crystalMissingIsLocal(uid)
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
      // Ciclo de tarefas completo aguardando fonte provada (A4):
      // tenta creditar no servidor; sem a fonte no banco, a pendência
      // fica guardada e nenhum cristal fantasma entra na tela.
      const cyclePending = loadTaskCycleCrystalPending(uid);
      if (cyclePending) {
        const res = await creditProvenSource(uid, 'task_cycle', cyclePending.cycleStart);
        if (res.status === 'server') {
          credited += res.credited;
          if (res.credited > 0 || res.duplicate) {
            clearTaskCycleCrystalPending(uid, cyclePending.cycleStart);
          }
        }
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
          applyServerOwned(uid, owned);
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
  source: 'welcome' | 'invite' | 'invite_chest' | 'panel_grant' | 'lucky' | 'task_cycle' | 'test_recharge',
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
      return classifyWalletError(error.message ?? '') === 'missing' && crystalMissingIsLocal(uid)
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
      if (kind === 'missing' && crystalMissingIsLocal(uid)) {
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
      // Duplicado (mesma chave): extrato e total já entraram na
      // primeira confirmação — registrar de novo inflava os dois.
      totalCrystalsSpent: row.duplicate ? w.totalCrystalsSpent : w.totalCrystalsSpent + amount,
      goldStarted: true,
    });
    markServerMode(uid);
    if (!row.duplicate) recordLedger('crystal', -amount, reason);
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
  | { status: 'failed'; message: string; uncertain?: boolean };

const GIFT_UNCERTAIN_KEY = (uid: string) => `fallou.giftUncertain.v1.${uid}`;
const GIFT_UNCERTAIN_MESSAGE =
  'Não consegui confirmar se o presente debitou. Confira seu saldo/extrato e repita só este mesmo envio (mesmo presente, quantidade e pessoas) para não debitar duas vezes.';

/** Tentativa de presente com débito incerto guardada neste aparelho. */
export function loadUncertainGiftAttempt(uid: string): { fingerprint: string; at: number } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(GIFT_UNCERTAIN_KEY(uid)) ?? 'null') as {
      fingerprint?: unknown;
      at?: unknown;
    } | null;
    if (!raw || typeof raw.fingerprint !== 'string' || !raw.fingerprint.startsWith('gift:')) return null;
    return { fingerprint: raw.fingerprint, at: typeof raw.at === 'number' ? raw.at : 0 };
  } catch {
    return null;
  }
}

function markUncertainGiftAttempt(uid: string, fingerprint: string): void {
  try {
    localStorage.setItem(GIFT_UNCERTAIN_KEY(uid), JSON.stringify({ fingerprint, at: Date.now() }));
  } catch {
    /* a chave pendente continua guardada em PENDING_KEY */
  }
}

/**
 * Limpa só o marcador da tentativa incerta (a chave pendente do
 * envio antigo continua guardada: repetir aquele envio um dia
 * ainda devolve a prova sem debitar de novo). Com fingerprint,
 * só limpa se for aquela tentativa.
 */
export function clearUncertainGiftAttempt(uid: string, fingerprint: string): void {
  const current = loadUncertainGiftAttempt(uid);
  if (current && current.fingerprint !== fingerprint) return;
  try {
    localStorage.removeItem(GIFT_UNCERTAIN_KEY(uid));
  } catch {
    /* ignora */
  }
}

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
  // Validação ANTES do débito: catálogo, quantidade, destinatários
  // únicos/válidos/sem si mesmo e total batendo preço x qtd x pessoas.
  // Total torto ou destinatário inválido não chama a RPC.
  const gift = GIFT_CATALOG.find((g) => g.id === args.giftId);
  const qty = Math.floor(args.qty);
  const toUids = [...new Set(args.toUids.map((u) => String(u).trim()))];
  const validUid = (u: string) => /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/.test(u);
  if (
    !gift ||
    qty < 1 ||
    qty > 100 ||
    toUids.length < 1 ||
    toUids.length > 15 ||
    toUids.length !== args.toUids.length ||
    toUids.some((u) => !validUid(u) || u === uid) ||
    args.expectedTotal !== gift.price * qty * toUids.length
  ) {
    return {
      status: 'failed',
      message: 'Presente ou destinatário inválido — nada foi debitado. Escolha de novo quem vai receber.',
    };
  }
  const fingerprint = giftSendFingerprint(args.giftId, qty, toUids, args.roomId);
  // Tentativa incerta gravada antes do fingerprint com sala usa o
  // formato sem sala: repetir o mesmo envio reconhece o legado e
  // reusa a MESMA chave pendente (trocar de chave aqui poderia
  // debitar de novo um presente que já debitou). Resolvida ela,
  // toda tentativa nova já nasce com a sala na impressão.
  const legacyFingerprint = giftSendFingerprint(args.giftId, qty, toUids);
  // Tentativa incerta anterior: só o MESMO envio pode repetir (mesma
  // chave, servidor devolve a prova sem debitar de novo). Envio
  // diferente por cima poderia debitar o segundo sem saber do
  // primeiro — fica barrado até a tentativa incerta resolver.
  const uncertain = loadUncertainGiftAttempt(uid);
  const effectiveFingerprint =
    uncertain && uncertain.fingerprint === legacyFingerprint
      ? legacyFingerprint
      : fingerprint;
  if (uncertain && uncertain.fingerprint !== effectiveFingerprint) {
    return {
      status: 'failed',
      uncertain: true,
      message:
        'Um presente anterior ainda não foi confirmado. Confira seu saldo/extrato e repita aquele mesmo envio antes de mandar outro, para não debitar duas vezes.',
    };
  }
  const key = pendingKey(uid, effectiveFingerprint);
  try {
    const { data, error } = await sb.rpc('gift_send_server', {
      p_room_id: args.roomId ?? null,
      p_gift_id: args.giftId,
      p_qty: qty,
      p_to_uids: toUids.map((u) => Number(u)),
      p_key: key,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing' && crystalMissingIsLocal(uid)) {
        clearPendingKey(uid, effectiveFingerprint);
        clearUncertainGiftAttempt(uid, effectiveFingerprint);
        return { status: 'local' };
      }
      if (kind === 'insufficient') {
        clearPendingKey(uid, effectiveFingerprint);
        clearUncertainGiftAttempt(uid, effectiveFingerprint);
        return { status: 'insufficient' };
      }
      if (kind === 'definitive') {
        clearPendingKey(uid, effectiveFingerprint);
        clearUncertainGiftAttempt(uid, effectiveFingerprint);
        return { status: 'failed', message: error.message ?? 'Presente recusado.' };
      }
      // Rede/timeout: o servidor pode ter debitado e a resposta se
      // perdido. Chave e tentativa ficam guardadas; a mensagem nunca
      // promete "nada foi debitado" nem convida envio diferente.
      markUncertainGiftAttempt(uid, effectiveFingerprint);
      return { status: 'failed', uncertain: true, message: GIFT_UNCERTAIN_MESSAGE };
    }
    const proof = parseGiftProof(firstRow(data), args.expectedTotal);
    if (!proof) {
      markUncertainGiftAttempt(uid, effectiveFingerprint);
      return { status: 'failed', uncertain: true, message: GIFT_UNCERTAIN_MESSAGE };
    }
    clearPendingKey(uid, effectiveFingerprint);
    clearUncertainGiftAttempt(uid, effectiveFingerprint);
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
    markUncertainGiftAttempt(uid, effectiveFingerprint);
    return { status: 'failed', uncertain: true, message: GIFT_UNCERTAIN_MESSAGE };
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

function applyServerOwned(uid: string, server: ServerOwnedItem[]): void {
  const local = loadAccessories();
  const merged = mergeServerOwned(
    local,
    server,
    (kind, itemId) => {
      const item = findAccessory(kind, itemId);
      return item?.unlock.type === 'shop';
    },
    Date.now(),
    // Baú do Convide/painel com prova de entrega não some no merge.
    loadProvenOwnedItems(uid),
  );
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
      return classifyWalletError(error.message ?? '') === 'missing' && goldMissingIsLocal(uid)
        ? { status: 'local' }
        : { status: 'failed' };
    }
    const owned = parseOwnedItems(data);
    if (!owned) return { status: 'failed' };
    markGoldMode(uid);
    applyServerOwned(uid, owned);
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
  | { status: 'failed'; message: string; unproven?: boolean };

/**
 * Ouro ganho no servidor (check-in, tarefa, baús, meta da sala).
 * 'local' = sem a 055, quem chama usa o fluxo local. 'failed' nunca
 * credita local: repetir chama a RPC de novo e o claim do dia
 * devolve a prova sem creditar duas vezes.
 *
 * Prova de conclusão do cliente é OBRIGATÓRIA (lote 2): sem prova
 * válida de hoje a RPC nem é chamada. Tela que ainda não passa prova
 * para de pagar em vez de pagar sem conclusão — as chamadas que
 * faltam estão registradas no relatório do lote para integração.
 */
export async function claimGoldOnServer(
  uid: string,
  source: GoldClaimSource,
  ref: string,
  label: string,
  proofInput?: GoldClaimProofInput,
): Promise<GoldClaimResult> {
  const validation = validateGoldClaimProof(source, ref, proofInput, allowedClaimDates());
  if (!validation.ok) return { status: 'failed', message: validation.message };
  const sb = getSupabase();
  if (!sb) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('gold_claim', {
      p_source: source,
      p_ref: ref,
    });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing' && goldMissingIsLocal(uid)) return { status: 'local' };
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
    if (proof.status === 'unproven') {
      // Nada creditado nem marcado no servidor. Tesouro/meta/
      // check-in tratam proof.status 'unproven' na tela; tarefa e
      // família ainda NÃO tratam — devolver 'server' faria essas
      // telas marcarem o resgate como feito sem ouro nenhum.
      // Para elas, o canal seguro é 'failed' com o texto honesto
      // (mostram a mensagem e não marcam nada) até integrarem.
      if (source === 'task' || source === 'family_chest') {
        return {
          status: 'failed',
          unproven: true,
          message:
            source === 'task'
              ? 'O servidor ainda não conseguiu confirmar a conclusão desta tarefa — nada foi creditado e ela não foi marcada como resgatada. Tente mais tarde.'
              : 'O servidor ainda não conseguiu confirmar o baú da família — nada foi creditado e o baú continua fechado. Tente mais tarde.',
        };
      }
      return { status: 'server', proof };
    }
    if (proof.status === 'claimed' && proof.credited > 0) {
      recordLedger('gold', proof.credited, label);
    }
    if (source === 'checkin') {
      setCheckinMirror(proof.streak, proof.status !== 'capped');
      // Teto cheio não quebra a sequência (A8): tentativa de hoje
      // registrada, amanhã continua de onde estava.
      if (proof.status === 'capped') markCheckinCappedAttempt(proof.streak);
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
  // Repetição de troca incerta (mesma chave) pula o pré-cheque: ela
  // devolve a prova duplicada sem debitar de novo, mesmo se o ouro
  // tiver batido no teto com a primeira confirmação perdida.
  const isRetry = hasPendingKey(uid, fingerprint);
  // Ouro no teto: conferir o saldo do servidor ANTES de debitar —
  // trocar debitando 100 cristais e creditando 0/parcial perde
  // cristal (A13). Sem conseguir conferir, não troca.
  try {
    const check = await sb.rpc('wallet_get');
    if (check.error) {
      return classifyWalletError(check.error.message ?? '') === 'missing' && goldMissingIsLocal(uid)
        ? { status: 'local' }
        : { status: 'failed', message: 'Não consegui conferir seu saldo agora — nada foi trocado. Tente de novo.' };
    }
    const serverWallet = parseServerWallet(firstRow(check.data));
    if (!serverWallet) {
      return { status: 'failed', message: 'Não consegui conferir seu saldo agora — nada foi trocado. Tente de novo.' };
    }
    if (!isRetry && !exchangeFitsGoldCap(serverWallet.gold, 70)) {
      return {
        status: 'failed',
        message: 'Seu ouro está no limite da carteira — a troca não foi feita e nenhum cristal foi debitado.',
      };
    }
  } catch {
    return { status: 'failed', message: 'Não consegui conferir seu saldo agora — nada foi trocado. Tente de novo.' };
  }
  const key = pendingKey(uid, fingerprint);
  try {
    const { data, error } = await sb.rpc('exchange_crystal_gold', { p_key: key });
    if (error) {
      const kind = classifyWalletError(error.message ?? '');
      if (kind === 'missing' && goldMissingIsLocal(uid)) {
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
    const row = parseExchangeProof(firstRow<Record<string, unknown>>(data));
    if (!row) {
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
      if (kindErr === 'missing' && goldMissingIsLocal(uid)) {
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
      applyServerOwned(uid, rows);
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

/** Renovação de moldura/entrada/bolha com ouro no servidor (antes ou depois de vencer, somando dias). */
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
  | { status: 'server'; bagId: string; expiresAt: number; gold: number }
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
      if (kind === 'missing' && goldMissingIsLocal(uid)) {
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
    // Partes sao sorteadas e guardadas no servidor (072): nao
    // voltam para a tela nem viajam pelo fio.
    return {
      status: 'server',
      bagId: draft.bagId,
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
      if (kind === 'missing' && goldMissingIsLocal(uid)) return { status: 'local' };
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
      if (kind === 'missing' && goldMissingIsLocal(uid)) return { status: 'local' };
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

/* ---------------- prova de Ludo + roleta do servidor (072) ---------------- */

/**
 * Registra inicio/fim da partida de Ludo no servidor para a tarefa
 * de ouro ter prova real (presenca viva na sala + >=90s de partida).
 * Tolerante: sem a 072 a RPC nao existe e nada quebra — o progresso
 * local continua, e o gold_claim responde 'unproven' sem marcar.
 */
export function attestLudoMatch(
  phase: 'begin' | 'finish',
  matchId: string,
  roomCode: string,
): void {
  const sb = getSupabase();
  if (!sb || !matchId) return;
  void sb
    .rpc(phase === 'begin' ? 'ludo_match_begin' : 'ludo_match_finish', {
      p_match_id: matchId,
      p_room_code: roomCode,
    })
    .then(() => undefined, () => undefined);
}

export type WheelSpinResult =
  | { status: 'server'; spinId: string; names: string[]; winner: string }
  | { status: 'failed'; message: string };

function parseWheelRow(
  row: Record<string, unknown> | null | undefined,
): { spinId: string; names: string[]; winner: string } | null {
  if (!row || typeof row.spin_id !== 'string') return null;
  if (!Array.isArray(row.names) || typeof row.winner_name !== 'string') return null;
  const names = row.names.filter((n): n is string => typeof n === 'string');
  if (names.length < 2 || !names.includes(row.winner_name)) return null;
  return { spinId: row.spin_id, names, winner: row.winner_name };
}

/**
 * Roleta sorteada no servidor (072): nomes do palco e vencedor vem
 * do banco, nunca do aparelho de quem gira. Sem a RPC nao ha
 * fallback local — girar escolhendo o vencedor era o furo.
 */
export async function spinWheelOnServer(roomCode: string): Promise<WheelSpinResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'failed', message: 'Roleta indisponivel sem conexao com o servidor.' };
  try {
    const { data, error } = await sb.rpc('room_wheel_spin', { p_room_code: roomCode });
    if (error) {
      return {
        status: 'failed',
        message: classifyWalletError(error.message ?? '') === 'definitive'
          ? (error.message ?? 'Roleta recusada.')
          : 'Nao consegui girar a roleta no servidor agora — tente de novo.',
      };
    }
    const parsed = parseWheelRow(firstRow(data));
    return parsed
      ? { status: 'server', ...parsed }
      : { status: 'failed', message: 'Nao consegui confirmar o sorteio da roleta.' };
  } catch {
    return { status: 'failed', message: 'Nao consegui girar a roleta no servidor agora — tente de novo.' };
  }
}

/** Confere o giro recebido pelo fio contra o registro do servidor. */
export async function verifyWheelSpin(
  spinId: string,
): Promise<{ names: string[]; winner: string } | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('room_wheel_verify', { p_spin_id: spinId });
    if (error) return null;
    const parsed = parseWheelRow(firstRow(data));
    return parsed ? { names: parsed.names, winner: parsed.winner } : null;
  } catch {
    return null;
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
      if (kind === 'missing' && goldMissingIsLocal(uid)) {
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

/**
 * Lote 6 (065): megafone entregue pelo servidor — megaphone_send
 * confirma a reserva do begin (debita os 500) e insere as DMs
 * reconhecidas (kind='megaphone', até 200, respeitando bloqueio) numa
 * chamada só. Sem a RPC (servidor de hoje) devolve 'missing' e quem
 * chama segue no envio DM a DM + megaphone_confirm atual. Erro que
 * não é ausência NUNCA cai para o envio manual: a entrega pode ter
 * acontecido e repetir duplicaria o megafone (e o débito).
 */
export type MegaphoneSendResult =
  | { status: 'server'; sent: number; gold: number }
  | { status: 'missing' }
  | { status: 'failed'; message: string };

export async function megaphoneSendOnServer(
  uid: string,
  text: string,
): Promise<MegaphoneSendResult> {
  const sb = getSupabase();
  if (!sb) return { status: 'missing' };
  if (isRpcKnownMissing('megaphone_send')) return { status: 'missing' };
  const key = pendingKey(uid, 'megaphone');
  try {
    const { data, error } = await sb.rpc('megaphone_send', {
      p_key: key,
      p_text: text.slice(0, 500),
    });
    if (error) {
      if (isRpcMissingError(error)) {
        markRpcMissing('megaphone_send');
        return { status: 'missing' };
      }
      markRpcPresent('megaphone_send');
      return {
        status: 'failed',
        message:
          'Não consegui confirmar o megafone no servidor — confira sua caixa de mensagens e o saldo antes de tentar de novo, para não enviar duas vezes.',
      };
    }
    markRpcPresent('megaphone_send');
    const row = firstRow<Record<string, unknown>>(data);
    if (!row || typeof row.sent !== 'number' || typeof row.gold !== 'number') {
      return {
        status: 'failed',
        message:
          'Não consegui confirmar o megafone no servidor — confira sua caixa de mensagens e o saldo antes de tentar de novo, para não enviar duas vezes.',
      };
    }
    clearPendingKey(uid, 'megaphone');
    const w = loadWallet();
    adoptProofBalances(uid, w.crystals, row.gold);
    recordLedger('gold', -500, 'Megafone');
    return { status: 'server', sent: row.sent, gold: row.gold };
  } catch {
    return {
      status: 'failed',
      message:
        'Não consegui confirmar o megafone no servidor — confira sua caixa de mensagens e o saldo antes de tentar de novo, para não enviar duas vezes.',
    };
  }
}

/* ---------------- XP provado (xp_claim, 065) ---------------- */

/** Fontes que o servidor sabe provar; 'ludo' e XP de sala/presente
 * seguem locais até terem servidor (decisão registrada). */
export const XP_SERVER_SOURCES = new Set([
  'friends',
  'party',
  'tip-open',
  'tip-live',
  'tip-spend',
  'checkin',
]);

export type XpClaimResult =
  | {
      status: 'server';
      xp: number;
      level: number;
      /** 0 = sem prova hoje, já resgatado ou teto diário — honesto. */
      granted: number;
      duplicate: boolean;
    }
  | { status: 'local' }
  | { status: 'failed'; message: string };

export async function claimXpOnServer(
  uid: string,
  source: string,
): Promise<XpClaimResult> {
  void uid;
  const sb = getSupabase();
  if (!sb || !XP_SERVER_SOURCES.has(source)) return { status: 'local' };
  if (isRpcKnownMissing('xp_claim')) return { status: 'local' };
  try {
    const { data, error } = await sb.rpc('xp_claim', { p_source: source });
    if (error) {
      if (isRpcMissingError(error)) {
        markRpcMissing('xp_claim');
        return { status: 'local' };
      }
      markRpcPresent('xp_claim');
      // Recusa (sessão/cadastro) ou rede: nada de XP local por cima —
      // no servidor novo o XP local seria apagado na sincronização e
      // a pessoa veria o nível andar para trás.
      return {
        status: 'failed',
        message:
          'Não consegui confirmar o XP no servidor agora — nada foi resgatado, tente de novo em instantes.',
      };
    }
    markRpcPresent('xp_claim');
    const row = firstRow<Record<string, unknown>>(data);
    if (
      !row ||
      typeof row.xp !== 'number' ||
      typeof row.level !== 'number' ||
      typeof row.granted !== 'number' ||
      typeof row.duplicate !== 'boolean'
    ) {
      return {
        status: 'failed',
        message:
          'Não consegui confirmar o XP no servidor agora — nada foi resgatado, tente de novo em instantes.',
      };
    }
    return {
      status: 'server',
      xp: row.xp,
      level: row.level,
      granted: row.granted,
      duplicate: row.duplicate,
    };
  } catch {
    return {
      status: 'failed',
      message:
        'Não consegui confirmar o XP no servidor agora — nada foi resgatado, tente de novo em instantes.',
    };
  }
}
