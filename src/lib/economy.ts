/**
 * Sistema de economia do Fallou (proposta implementada localmente,
 * aguardando aprovação do Gabriel — 2026-12-14).
 *
 * PAPÉIS
 * - Cristal = moeda premium: presentes da sala, molduras novas,
 *   entradas e loja. Entra por recarga (simulada por enquanto),
 *   convites e recompensas raras. Nunca sai de ouro.
 * - Ouro = moeda de jogo, ganha jogando: loja do pet, renovação de
 *   moldura expirada, saco da sorte e megafone.
 *
 * TROCA: só cristal -> ouro, desfavorável (100 cristais = 70 ouros),
 * teto de 500 cristais/dia. Ouro nunca vira cristal — assim quem
 * joga não fabrica moeda premium e a recarga mantém valor.
 *
 * TETOS DIÁRIOS (anti-farm): ouro de tarefas/presença tem teto por
 * dia; convite só conta conta nova de outra pessoa (banco, 042).
 */

export type CurrencyKind = 'crystal' | 'gold';

export interface LedgerEntry {
  id: string;
  at: number;
  kind: CurrencyKind;
  /** Positivo = ganhou, negativo = gastou. */
  amount: number;
  label: string;
  /** Só neste aparelho (não está no extrato do servidor). */
  localOnly?: boolean;
}

const LEDGER_KEY = 'fallou.ledger.v1';
const EARN_KEY = 'fallou.economy.earn.v1';
const CHECKIN_KEY = 'fallou.economy.checkin.v1';
const SPEND_KEY = 'fallou.economy.crystalSpend.v1';
const LEDGER_MAX = 200;

/**
 * Extrato, teto diário, troca, check-in e gasto de cristais são POR
 * CONTA neste aparelho (mesmo sufixo `:<uid>` do store.ts): trocar de
 * conta no mesmo celular não herda extrato/teto/check-in da anterior.
 * O legado sem sufixo migra uma única vez para a conta dona dos dados
 * locais (marcador do store.ts) e some.
 */
const SESSION_KEY = 'fallou.auth.session.v1';
const LEGACY_OWNER_KEY = 'fallou.localDataOwner.v1';
const UID_RE = /^(?:[1-9]|[1-4]\d|50|[1-9]\d{5,})$/;

function sessionUid(): string | null {
  try {
    const uid = localStorage.getItem(SESSION_KEY);
    return uid && UID_RE.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

function scopedKey(base: string): string {
  const uid = sessionUid();
  if (!uid) return base;
  const scoped = `${base}:${uid}`;
  try {
    if (localStorage.getItem(scoped) === null) {
      const legacy = localStorage.getItem(base);
      const owner = localStorage.getItem(LEGACY_OWNER_KEY);
      if (legacy !== null && (!owner || owner === uid)) {
        localStorage.setItem(scoped, legacy);
        localStorage.setItem(LEGACY_OWNER_KEY, uid);
        localStorage.removeItem(base);
      }
    }
  } catch {
    // armazenamento indisponível — segue com a chave resolvida
  }
  return scoped;
}

/** Apaga extrato/teto/check-in/gasto desta conta (exclusão de conta). */
export function clearEconomyForUid(uid: string): void {
  try {
    for (const base of [LEDGER_KEY, EARN_KEY, CHECKIN_KEY, SPEND_KEY]) {
      localStorage.removeItem(`${base}:${uid}`);
    }
    // Legado sem sufixo só sai se era desta conta.
    if (localStorage.getItem(LEGACY_OWNER_KEY) === uid) {
      for (const base of [LEDGER_KEY, EARN_KEY, CHECKIN_KEY, SPEND_KEY]) {
        localStorage.removeItem(base);
      }
    }
  } catch {
    // ignora
  }
}

/** Teto de ouro ganho por dia em tarefas + presença (anti-farm). */
export const DAILY_GOLD_EARN_CAP = 300;
/** Teto de saldo da carteira (cristais e ouros), por moeda. É o mesmo
 * limite que a carteira local aplica ao gravar (social.ts) — entrega do
 * painel acima disto seria cortada em silêncio no resgate, então o
 * painel recusa antes (check-up 2026-12-16, item 66). */
export const MAX_WALLET_BALANCE = 10_000_000;
/** Troca cristal -> ouro: 100 cristais viram 70 ouros. */
export const EXCHANGE_CRYSTALS = 100;
export const EXCHANGE_GOLD = 70;
export const EXCHANGE_DAILY_CRYSTAL_CAP = 500;
/** Check-in diário: ouro por dia da sequência (7 dias, depois repete). */
export const CHECKIN_GOLD = [20, 25, 30, 35, 40, 50, 80];

/** Recompensa em ouro de cada tarefa diária. */
export const TASK_GOLD: Record<string, number> = {
  friends: 20,
  party: 30,
  ludo: 25,
  'tip-live': 20,
};

/** Tabela de referência (preços atuais, escada barato -> status). */
export const PRICE_LADDER = [
  { label: 'Presente do dia a dia (Rosa, Balão)', price: '10–35 cristais' },
  { label: 'Presente bonito (Buquê, Pet DJ, Bolo)', price: '40–149 cristais' },
  { label: 'Presente de status (Foguete, Pipoca)', price: '299–499 cristais' },
  { label: 'Presente grande (Alianças, Castelo)', price: '999–1.999 cristais' },
  { label: 'Moldura nova (7 dias)', price: '90–360 cristais' },
  { label: 'Efeito de entrada (7 dias)', price: '280–520 cristais' },
  { label: 'Item do pet', price: '60–120 ouros' },
  { label: 'Renovar moldura (7 dias)', price: '45–180 ouros' },
  { label: 'Saco da sorte', price: '100–1.000 ouros' },
  { label: 'Megafone', price: '500 ouros' },
];

/**
 * Simulação de um usuário ativo por dia (proposta):
 * ganha ~180 ouros (check-in 30 + tarefas 95 + presença/meta 55),
 * gasta ~120 ouros/semana no pet/renovação -> sobra para juntar sem
 * inflacionar; cristais só entram por recarga/convite e saem em
 * presentes/loja, sem fonte infinita.
 */
export const DAILY_SIMULATION = {
  goldEarn: 180,
  goldSpendPerDay: 25,
  crystalEarnFree: 0,
  note: 'Ouro sobra devagar para o pet; cristal não se fabrica jogando.',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignora
  }
}

export function loadLedger(): LedgerEntry[] {
  const list = readJson<LedgerEntry[]>(scopedKey(LEDGER_KEY), []);
  return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.amount)) : [];
}

/** Registra no extrato local (data, tipo, valor). */
export function recordLedger(kind: CurrencyKind, amount: number, label: string): void {
  if (!Number.isFinite(amount) || Math.floor(Math.abs(amount)) === 0) return;
  const entry: LedgerEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    kind,
    amount: Math.floor(amount),
    label,
  };
  writeJson(scopedKey(LEDGER_KEY), [entry, ...loadLedger()].slice(0, LEDGER_MAX));
  // Tarefa "Gastar cristais" conta de verdade: todo débito de cristal
  // registrado no extrato (presente na sala, loja, troca cristal->ouro)
  // soma no gasto de hoje. Antes crystalsSpentToday nunca era
  // incrementado e a tarefa era impossível.
  if (kind === 'crystal' && entry.amount < 0) recordCrystalsSpentToday(-entry.amount);
}

/* ---------------- gasto de cristais de hoje (tarefa) ---------------- */

interface CrystalSpendState {
  date: string;
  spent: number;
}

export function crystalsSpentTodayCount(): number {
  const s = readJson<CrystalSpendState>(scopedKey(SPEND_KEY), { date: '', spent: 0 });
  return s.date === localDateKey() ? Math.max(0, Math.floor(s.spent) || 0) : 0;
}

export function recordCrystalsSpentToday(amount: number): void {
  const add = Math.max(0, Math.floor(amount) || 0);
  if (add <= 0) return;
  writeJson(scopedKey(SPEND_KEY), {
    date: localDateKey(),
    spent: crystalsSpentTodayCount() + add,
  } satisfies CrystalSpendState);
}

/** Dia no fuso do aparelho: vira à meia-noite local, não às 21h (UTC). */
export function localDateKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayKey(): string {
  return localDateKey();
}

interface EarnState {
  date: string;
  goldEarned: number;
  exchangedCrystals: number;
}

function loadEarn(): EarnState {
  const raw = readJson<EarnState>(scopedKey(EARN_KEY), { date: todayKey(), goldEarned: 0, exchangedCrystals: 0 });
  if (raw.date !== todayKey()) return { date: todayKey(), goldEarned: 0, exchangedCrystals: 0 };
  // Cota gravada torta (NaN/negativo/texto) nunca vira teto infinito
  // nem saldo NaN: volta para inteiro não-negativo.
  const clean = (v: unknown) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0;
    return Math.max(0, n);
  };
  return { date: todayKey(), goldEarned: clean(raw.goldEarned), exchangedCrystals: clean(raw.exchangedCrystals) };
}

/** Quanto de ouro ainda pode ganhar hoje (teto anti-farm). */
export function goldEarnRemaining(): number {
  return Math.max(0, DAILY_GOLD_EARN_CAP - loadEarn().goldEarned);
}

/**
 * Credita ouro de fonte de jogo respeitando o teto diário.
 * Retorna quanto entrou de verdade (pode ser menos que o pedido).
 */
export function cappedGoldReward(requested: number): number {
  const wanted = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : 0;
  const allowed = Math.min(wanted, goldEarnRemaining());
  if (allowed > 0) {
    const s = loadEarn();
    s.goldEarned += allowed;
    writeJson(scopedKey(EARN_KEY), s);
  }
  return allowed;
}

export function exchangeRemainingCrystals(): number {
  return Math.max(0, EXCHANGE_DAILY_CRYSTAL_CAP - loadEarn().exchangedCrystals);
}

export function markExchanged(crystals: number): void {
  const s = loadEarn();
  s.exchangedCrystals += Number.isFinite(crystals) ? Math.max(0, Math.floor(crystals)) : 0;
  writeJson(scopedKey(EARN_KEY), s);
}

interface CheckinState {
  lastDate: string;
  streak: number;
  /** Dia em que tentou resgatar com o teto cheio: preserva a sequência. */
  cappedAttemptDate?: string;
}

export function checkinStatus(): { claimedToday: boolean; streak: number; nextGold: number } {
  const s = readJson<CheckinState>(scopedKey(CHECKIN_KEY), { lastDate: '', streak: 0 });
  const today = todayKey();
  const yesterday = localDateKey(new Date(Date.now() - 86400000));
  const savedStreak = Number.isFinite(s.streak) ? Math.max(0, Math.floor(s.streak)) : 0;
  // Tentativa com teto cheio ontem também mantém a sequência viva:
  // a promessa da tela ("sem perder a sequência") vale de verdade.
  const streak =
    s.lastDate === today || s.lastDate === yesterday || s.cappedAttemptDate === yesterday
      ? savedStreak
      : 0;
  const nextDay = s.lastDate === today ? streak : streak + 1;
  return {
    claimedToday: s.lastDate === today,
    streak,
    nextGold: CHECKIN_GOLD[(Math.max(1, nextDay) - 1) % CHECKIN_GOLD.length],
  };
}

export interface CheckinClaim {
  status: 'claimed' | 'already' | 'capped';
  /** Ouro que entra de verdade (já dentro do teto diário). */
  gold: number;
  /** Ouro da sequência antes do teto. */
  requested: number;
  streak: number;
}

/**
 * Check-in dentro do teto de 300 ouros/dia: o ouro passa pelo mesmo
 * cappedGoldReward das tarefas/baú. Se o teto já encheu, o check-in
 * NÃO é marcado como feito (status 'capped') — a pessoa pode resgatar
 * amanhã sem perder a sequência por causa do teto. Se o teto corta só
 * parte, entra o que couber e a tela avisa o corte.
 */
export function claimCheckinCapped(): CheckinClaim {
  const status = checkinStatus();
  if (status.claimedToday) {
    return { status: 'already', gold: 0, requested: 0, streak: status.streak };
  }
  const streak = status.streak + 1;
  const requested = CHECKIN_GOLD[(streak - 1) % CHECKIN_GOLD.length];
  const gold = cappedGoldReward(requested);
  if (gold <= 0) {
    markCheckinCappedAttempt(status.streak);
    return { status: 'capped', gold: 0, requested, streak: status.streak };
  }
  writeJson(scopedKey(CHECKIN_KEY), { lastDate: todayKey(), streak } satisfies CheckinState);
  return { status: 'claimed', gold, requested, streak };
}

/** Compatibilidade: ouro do check-in já com teto (0 = já fez ou teto cheio). */
export function claimCheckin(): number {
  return claimCheckinCapped().gold;
}

/* ---------------- baú do tesouro da sala ---------------- */

const TREASURE_KEY = 'fallou.treasureChest.v1';

/** Baú já aberto hoje nesta sala por este usuário? (sair e voltar não reabre) */
export function treasureClaimedToday(uid: string, roomCode: string): boolean {
  const all = readJson<Record<string, string>>(TREASURE_KEY, {});
  return all[`${uid}:${roomCode.toUpperCase()}`] === todayKey();
}

export function markTreasureClaimed(uid: string, roomCode: string): void {
  const all = readJson<Record<string, string>>(TREASURE_KEY, {});
  all[`${uid}:${roomCode.toUpperCase()}`] = todayKey();
  writeJson(TREASURE_KEY, all);
}

/* ---------------- presentes Lucky: retorno fixo ---------------- */

/**
 * Retorno FIXO garantido dos presentes Lucky (Gabriel, 2026-12-14).
 * Nada de sorte: mesmo gasto = mesmo retorno, sempre.
 *
 * O progresso conta unidades PAGAS do mesmo presente Lucky num ciclo
 * de 200 (combo tocando, quantidade x10/x100 e vários destinatários
 * contam pelas unidades pagas; presente da mochila, grátis, não conta).
 *
 * Tabela final (% do gasto acumulado no ciclo):
 *   a cada 10 combos ............ 20% de volta
 *   marco 50 (bônus garantido) ... 24% acumulado
 *   marco 100 (bônus garantido) .. 27% acumulado
 *   marco 200 (bônus garantido) .. 30% acumulado e o ciclo recomeça
 *
 * Exemplos certinhos:
 *   Trevo 10:    10x=100 -> +20 | 50x=500 -> +120 | 100x=1.000 -> +270 | 200x=2.000 -> +600
 *   Estrela 50:  10x=500 -> +100 | 50x=2.500 -> +600 | 100x=5.000 -> +1.350 | 200x=10.000 -> +3.000
 *   Baú 250:     10x=2.500 -> +500 | 50x=12.500 -> +3.000 | 100x=25.000 -> +6.750 | 200x=50.000 -> +15.000
 *
 * Teto de pagamento: 3.000 cristais de retorno por usuário/dia. O que
 * passar do teto NÃO se perde: fica pendente e é pago no dia seguinte
 * (ao abrir a carteira ou mandar outro Lucky), então a % prometida
 * continua verdadeira e ninguém farma retorno infinito num dia só.
 * Como o retorno máximo é 30% do gasto, o ciclo nunca se paga sozinho:
 * para receber 3.000 é preciso ter gasto pelo menos 10.000 cristais.
 */
export const LUCKY_CYCLE_UNITS = 200;
export const LUCKY_DAILY_RETURN_CAP = 3000;
export const LUCKY_MILESTONES = [
  { units: 10, totalReturnPct: 20 },
  { units: 50, totalReturnPct: 24 },
  { units: 100, totalReturnPct: 27 },
  { units: 200, totalReturnPct: 30 },
] as const;

const LUCKY_KEY = 'fallou.luckyReturn.v1';

/** Retorno devido acumulado até `units` unidades dentro do ciclo. */
export function luckyEntitlement(price: number, unitsInCycle: number): number {
  const units = Number.isFinite(unitsInCycle)
    ? Math.max(0, Math.min(LUCKY_CYCLE_UNITS, Math.floor(unitsInCycle)))
    : 0;
  const p = Number.isFinite(price) ? Math.max(0, Math.floor(price)) : 0;
  // Base: 20% a cada bloco fechado de 10 (2x o preço por bloco).
  let due = Math.floor(units / 10) * p * 2;
  // Bônus garantidos dos marcos maiores (levam o acumulado a
  // 24% em 50, 27% em 100 e 30% em 200).
  if (units >= 50) due += p * 2;
  if (units >= 100) due += p * 5;
  if (units >= 200) due += p * 13;
  return due;
}

export interface LuckyReturnCalc {
  /** Cristais de retorno gerados por estas unidades. */
  due: number;
  /** Progresso depois (0..199; fecha 200 e recomeça). */
  progressAfter: number;
  /** Marcos cruzados (10, 20, ..., 50, 100, 200) para a celebração. */
  milestonesReached: number[];
}

/** Conta pura do retorno: gasto conhecido = retorno conhecido. */
export function calculateLuckyReturn(
  price: number,
  progressBefore: number,
  unitsAdded: number,
): LuckyReturnCalc {
  const before = Number.isFinite(progressBefore) ? Math.floor(progressBefore) : 0;
  let progress = ((before % LUCKY_CYCLE_UNITS) + LUCKY_CYCLE_UNITS) % LUCKY_CYCLE_UNITS;
  let left = Number.isFinite(unitsAdded) ? Math.max(0, Math.floor(unitsAdded)) : 0;
  let due = 0;
  const milestonesReached: number[] = [];
  while (left > 0) {
    const step = Math.min(left, LUCKY_CYCLE_UNITS - progress);
    const before = luckyEntitlement(price, progress);
    const afterUnits = progress + step;
    due += luckyEntitlement(price, afterUnits) - before;
    for (let m = Math.floor(progress / 10) * 10 + 10; m <= afterUnits; m += 10) {
      milestonesReached.push(m);
    }
    progress = afterUnits % LUCKY_CYCLE_UNITS;
    left -= step;
  }
  return { due, progressAfter: progress, milestonesReached };
}

interface LuckyState {
  date: string;
  returnedToday: number;
  pending: number;
  progress: Record<string, number>;
}

function loadLucky(uid: string): LuckyState {
  const all = readJson<Record<string, LuckyState>>(LUCKY_KEY, {});
  const raw = all[uid];
  const base: LuckyState = {
    date: localDateKey(),
    returnedToday: 0,
    pending: 0,
    progress: {},
  };
  if (!raw) return base;
  return {
    date: localDateKey(),
    // Virou o dia: o teto renova; progresso e pendente continuam.
    returnedToday: raw.date === localDateKey() ? Math.max(0, Math.floor(raw.returnedToday) || 0) : 0,
    pending: Math.max(0, Math.floor(raw.pending) || 0),
    progress: raw.progress && typeof raw.progress === 'object' ? raw.progress : {},
  };
}

function saveLucky(uid: string, state: LuckyState): void {
  const all = readJson<Record<string, LuckyState>>(LUCKY_KEY, {});
  all[uid] = state;
  writeJson(LUCKY_KEY, all);
}

/**
 * Resumo público do Lucky para a carteira. REGRA DA CASA (surpresa):
 * nada aqui expõe quanto falta para o próximo retorno — sem progresso,
 * sem próximo marco, sem unidades restantes, sem valor do próximo
 * retorno. O único chamador (WalletPanel) só usa `pending`; a conta
 * interna continua em loadLucky/registerLuckyGift. Não reintroduzir
 * campo de "falta" nesta API: tela nenhuma pode mostrar contagem.
 */
export interface LuckyProgress {
  returnedToday: number;
  pending: number;
  dailyCap: number;
}

export function luckyProgress(uid: string, _giftId?: string, _price?: number): LuckyProgress {
  void _giftId;
  void _price;
  const s = loadLucky(uid);
  return {
    returnedToday: s.returnedToday,
    pending: s.pending,
    dailyCap: LUCKY_DAILY_RETURN_CAP,
  };
}

/**
 * Paga o retorno pendente de dias anteriores dentro do teto de hoje.
 * Quem chama credita o valor devolvido na carteira.
 */
export function claimPendingLuckyReturn(uid: string): number {
  const s = loadLucky(uid);
  const paid = Math.min(s.pending, Math.max(0, LUCKY_DAILY_RETURN_CAP - s.returnedToday));
  if (paid > 0) {
    s.pending -= paid;
    s.returnedToday += paid;
    saveLucky(uid, s);
  }
  return paid;
}

export interface LuckyRegisterResult extends LuckyReturnCalc {
  /** Pago agora (dentro do teto de hoje); creditar na carteira. */
  paid: number;
  /** Guardado para amanhã por causa do teto diário. */
  pending: number;
}

/** Registra unidades pagas de um Lucky e devolve o retorno a creditar. */
export function registerLuckyGift(
  uid: string,
  giftId: string,
  price: number,
  units: number,
): LuckyRegisterResult {
  const s = loadLucky(uid);
  const calc = calculateLuckyReturn(price, s.progress[giftId] ?? 0, units);
  s.progress[giftId] = calc.progressAfter;
  const room = Math.max(0, LUCKY_DAILY_RETURN_CAP - s.returnedToday);
  const paid = Math.min(calc.due, room);
  s.returnedToday += paid;
  s.pending += calc.due - paid;
  saveLucky(uid, s);
  return { ...calc, paid, pending: s.pending };
}

/* ---------------- saco da sorte da sala: crédito com teto ---------------- */

/**
 * Saco da sorte (crítico 2026-12-14): o resultado viaja pelo wire e
 * quem credita é o aparelho de quem pegou. Ainda NÃO há prova de
 * débito no servidor — cliente modificado forja um saco sem pagar e
 * manda o resultado para outra conta. A prova de débito (saco nasce
 * no banco com o débito do remetente e o crédito sai de lá) é a
 * Fase 2. Até lá, o estrago fica limitado por:
 * - teto da interface: saco de no máximo 1.000 ouros (opções da tela
 *   são 100/500/1.000), conferido no wireGuard e na tela;
 * - dedupe por saco: o mesmo saco credita uma vez só, mesmo que o
 *   resultado seja reenviado ou o app reabra (persistido aqui);
 * - nunca creditar o próprio remetente (conferido na tela);
 * - teto diário de crédito de saco: 1.000 ouros por usuário/dia.
 */
export const LUCKY_BAG_MAX_TOTAL = 1000;
export const LUCKY_BAG_DAILY_CREDIT_CAP = 1000;

const LUCKY_BAG_CREDIT_KEY = 'fallou.luckyBagCredit.v1';
const LUCKY_BAG_IDS_MAX = 200;

interface LuckyBagCreditState {
  date: string;
  creditedToday: number;
  bagIds: string[];
}

function loadLuckyBagCredit(uid: string): LuckyBagCreditState {
  const all = readJson<Record<string, LuckyBagCreditState>>(LUCKY_BAG_CREDIT_KEY, {});
  const raw = all[uid];
  const bagIds = Array.isArray(raw?.bagIds)
    ? raw.bagIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64)
    : [];
  return {
    date: todayKey(),
    // Virou o dia: o teto renova; o dedupe por saco continua.
    creditedToday: raw?.date === todayKey()
      ? Math.max(0, Math.min(LUCKY_BAG_DAILY_CREDIT_CAP, Math.floor(raw.creditedToday) || 0))
      : 0,
    bagIds,
  };
}

export interface LuckyBagClaim {
  /** Ouros a creditar de verdade (0 = nada). */
  credited: number;
  /** Este saco já tinha creditado antes (reenvio/replay). */
  duplicate: boolean;
  /** O teto diário cortou parte (ou tudo) do valor. */
  capped: boolean;
}

/**
 * Registra o crédito de um saco da sorte para este usuário, com
 * dedupe por saco e teto diário. Quem chama credita `credited` na
 * carteira. Saco visto com teto cheio também fica marcado: reenviar
 * amanhã não credita.
 */
export function claimLuckyBagCredit(uid: string, bagId: string, amount: number): LuckyBagClaim {
  if (!uid || typeof bagId !== 'string' || bagId.length === 0 || bagId.length > 64) {
    return { credited: 0, duplicate: false, capped: false };
  }
  if (!Number.isInteger(amount) || amount < 1 || amount > LUCKY_BAG_MAX_TOTAL) {
    return { credited: 0, duplicate: false, capped: false };
  }
  const s = loadLuckyBagCredit(uid);
  if (s.bagIds.includes(bagId)) {
    return { credited: 0, duplicate: true, capped: false };
  }
  const room = Math.max(0, LUCKY_BAG_DAILY_CREDIT_CAP - s.creditedToday);
  const credited = Math.min(amount, room);
  s.creditedToday += credited;
  s.bagIds = [...s.bagIds, bagId].slice(-LUCKY_BAG_IDS_MAX);
  const all = readJson<Record<string, LuckyBagCreditState>>(LUCKY_BAG_CREDIT_KEY, {});
  all[uid] = s;
  writeJson(LUCKY_BAG_CREDIT_KEY, all);
  return { credited, duplicate: false, capped: credited < amount };
}

/* ---------------- saco da sorte: expiração/reembolso (lote 3) ----------------
 * Antes o ouro do saco ficava preso: se ninguém pegasse (ou sobrasse
 * parte), quem mandou perdia o total para sempre; se quem mandou
 * saísse, quem pegou nunca recebia. Agora:
 * - a divisão nasce pré-comprometida (shares somam o total) e viaja
 *   com o saco; quem mandou OU um sucessor determinístico distribui
 *   exatamente essas partes (resultado garantido mesmo sem o dono
 *   do saco, dentro do teto/dedupe do lote 1);
 * - o saco expira (LUCKY_BAG_TTL_MS); a parte não pega volta para
 *   quem mandou. O reembolso fica persistido neste aparelho: se a
 *   pessoa sair da sala/app antes, ele é creditado na próxima vez
 *   que entrar numa sala (claimExpiredLuckyBagRefunds), uma vez só.
 * LIMITE FASE 2: reembolso/crédito continuam no aparelho de cada
 * um. Se quem mandou nunca mais abrir o app, ou trocar de aparelho,
 * só o servidor (saco nasce no banco com débito, expiração e crédito
 * transacionais) resolve. Cliente modificado ainda forja saco sem
 * pagar — teto de 1.000, dedupe e teto diário limitam o estrago.
 */
export const LUCKY_BAG_TTL_MS = 90_000;
export const LUCKY_BAG_RESULT_GRACE_MS = 30_000;

/** Divide o total em `parts` partes aleatórias >= 1 somando o total. */
export function splitLuckyBagShares(total: number, parts: number, rand: () => number = Math.random): number[] {
  const shares: number[] = [];
  let remaining = total;
  for (let i = 0; i < parts; i++) {
    const left = parts - i;
    if (left === 1) { shares.push(remaining); break; }
    const amount = Math.max(1, Math.floor(rand() * (remaining - left)) + 1);
    shares.push(amount);
    remaining -= amount;
  }
  return shares;
}

export interface PendingLuckyBag {
  id: string;
  uid: string;
  roomCode: string;
  total: number;
  shares: number[];
  /** Índices de partes já distribuídas (não voltam no reembolso). */
  claimedShares: number[];
  expiresAt: number;
  refunded: boolean;
}

const LUCKY_BAG_PENDING_KEY = 'fallou.luckyBagPending.v1';

function loadPendingLuckyBags(): PendingLuckyBag[] {
  const list = readJson<PendingLuckyBag[]>(LUCKY_BAG_PENDING_KEY, []);
  return Array.isArray(list)
    ? list.filter((b) => b && typeof b.id === 'string' && Array.isArray(b.shares)).slice(-20)
    : [];
}

export function savePendingLuckyBag(bag: PendingLuckyBag): void {
  const list = loadPendingLuckyBags().filter((b) => b.id !== bag.id);
  writeJson(LUCKY_BAG_PENDING_KEY, [...list, bag].slice(-20));
}

export function markLuckyBagShareClaimed(bagId: string, shareIndex: number): void {
  const list = loadPendingLuckyBags();
  const bag = list.find((b) => b.id === bagId);
  if (!bag || bag.claimedShares.includes(shareIndex)) return;
  bag.claimedShares = [...bag.claimedShares, shareIndex];
  writeJson(LUCKY_BAG_PENDING_KEY, list);
}

/** Quanto volta para quem mandou: partes não distribuídas. */
export function luckyBagRefundAmount(bag: Pick<PendingLuckyBag, 'shares' | 'claimedShares'>): number {
  return bag.shares.reduce((sum, v, i) => sum + (bag.claimedShares.includes(i) ? 0 : v), 0);
}

/**
 * Reembolsos vencidos deste usuário (saco expirado e ainda não
 * reembolsado). Marca como reembolsado ANTES de devolver o valor —
 * chamar duas vezes nunca credita duas vezes. Quem chama credita o
 * total na carteira e registra no extrato.
 */
export function claimExpiredLuckyBagRefunds(uid: string, now = Date.now()): { bagId: string; amount: number }[] {
  const list = loadPendingLuckyBags();
  const out: { bagId: string; amount: number }[] = [];
  let changed = false;
  for (const bag of list) {
    if (bag.uid !== uid || bag.refunded || now < bag.expiresAt) continue;
    bag.refunded = true;
    changed = true;
    const amount = luckyBagRefundAmount(bag);
    if (amount > 0) out.push({ bagId: bag.id, amount });
  }
  if (changed) writeJson(LUCKY_BAG_PENDING_KEY, list.filter((b) => !b.refunded || now - b.expiresAt < 86_400_000));
  return out;
}

/* ---------------- megafone: cooldown anti-spam (lote 3) ----------------
 * O megafone manda DM para até 100 pessoas: sem freio, 500 ouros
 * viravam spam repetido. Cooldown persistido por conta (sobrevive a
 * fechar/reabrir o app); o débito só acontece com entrega confirmada
 * (tela da sala) e ninguém recebendo = nada é debitado. Limite:
 * cooldown é do aparelho — servidor/RLS é Fase 2.
 */
export const MEGAPHONE_COST_GOLD = 500;
export const MEGAPHONE_COOLDOWN_MS = 10 * 60_000;
const MEGAPHONE_KEY = 'fallou.megaphone.v1';

export function megaphoneCooldownRemainingMs(uid: string, now = Date.now()): number {
  const all = readJson<Record<string, number>>(MEGAPHONE_KEY, {});
  const last = Number(all[uid]) || 0;
  return Math.max(0, last + MEGAPHONE_COOLDOWN_MS - now);
}

export function markMegaphoneSent(uid: string, now = Date.now()): void {
  const all = readJson<Record<string, number>>(MEGAPHONE_KEY, {});
  all[uid] = now;
  writeJson(MEGAPHONE_KEY, all);
}

/* ---------------- espelhos do servidor (055) ----------------
 * Com a 055 aplicada, teto/check-in/troca moram no servidor; estes
 * espelhos só alimentam a exibição (restante do dia, sequência) com
 * o que o servidor devolveu. Dia do servidor é America/Sao_Paulo;
 * perto da meia-noite o espelho pode virar antes/depois — quem
 * decide o resgate é sempre a RPC. */

export function setEarnMirror(earnedToday: number, exchangedCrystals: number): void {
  const clean = (v: number) =>
    Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
  writeJson(scopedKey(EARN_KEY), {
    date: todayKey(),
    goldEarned: Math.min(DAILY_GOLD_EARN_CAP, clean(earnedToday)),
    exchangedCrystals: Math.min(EXCHANGE_DAILY_CRYSTAL_CAP, clean(exchangedCrystals)),
  } satisfies EarnState);
}

export function setCheckinMirror(streak: number, claimedToday: boolean): void {
  const cleanStreak = Number.isFinite(streak) ? Math.max(0, Math.floor(streak)) : 0;
  const prev = readJson<CheckinState>(scopedKey(CHECKIN_KEY), { lastDate: '', streak: 0 });
  writeJson(scopedKey(CHECKIN_KEY), {
    lastDate: claimedToday
      ? todayKey()
      : cleanStreak > 0
        ? localDateKey(new Date(Date.now() - 86400000))
        : '',
    streak: cleanStreak,
    cappedAttemptDate: prev.cappedAttemptDate,
  } satisfies CheckinState);
}

/**
 * Check-in barrado pelo teto de 300/dia (local ou servidor): registra
 * a tentativa de hoje sem marcar como resgatado. Amanhã a sequência
 * continua de onde estava em vez de voltar a 1 (A8).
 */
export function markCheckinCappedAttempt(streak: number): void {
  const prev = readJson<CheckinState>(scopedKey(CHECKIN_KEY), { lastDate: '', streak: 0 });
  if (prev.lastDate === todayKey()) return; // já resgatou hoje
  const cleanStreak = Number.isFinite(streak) ? Math.max(0, Math.floor(streak)) : 0;
  writeJson(scopedKey(CHECKIN_KEY), {
    ...prev,
    streak: Math.max(prev.streak || 0, cleanStreak),
    cappedAttemptDate: todayKey(),
  } satisfies CheckinState);
}

/** Sacos pendentes deste usuário (para reembolso no servidor, 055). */
export function pendingLuckyBagsFor(uid: string): PendingLuckyBag[] {
  return loadPendingLuckyBags().filter((b) => b.uid === uid && !b.refunded);
}

/** Marca um saco como reembolsado neste aparelho (prova do servidor). */
export function markLuckyBagRefunded(bagId: string): void {
  const list = loadPendingLuckyBags();
  const bag = list.find((b) => b.id === bagId);
  if (!bag || bag.refunded) return;
  bag.refunded = true;
  writeJson(LUCKY_BAG_PENDING_KEY, list);
}

/* ---------------- dia do servidor e meta diária da sala (A6) ----------------
 * O gold_claim do servidor vira o dia em America/Sao_Paulo. A meta
 * diária da sala conta SÓ presentes de hoje nesse relógio — nunca o
 * total histórico da sala, que pagava +100 ouros/dia para qualquer
 * visitante de sala antiga sem presente nenhum hoje. */

export function serverDateKey(at: number | Date = Date.now()): string {
  const d = at instanceof Date ? at : new Date(at);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const key = `${get('year')}-${get('month')}-${get('day')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  } catch {
    /* sem Intl/fuso: cai para o dia local */
  }
  return localDateKey(d);
}

/** Hoje nos dois relógios que mandam (aparelho e servidor). */
export function allowedClaimDates(now = Date.now()): string[] {
  return [...new Set([localDateKey(new Date(now)), serverDateKey(now)])];
}

export interface RoomGiftEntry {
  roomId?: string;
  roomCode?: string;
  amount: number;
  at: number;
}

/**
 * Soma os presentes de UMA sala em UM dia (America/Sao_Paulo).
 * Entrada de outro dia ou outra sala não conta — é a conta que a
 * tela da meta diária tem que mostrar e provar no gold_claim.
 */
export function roomGiftsOnDate(
  entries: readonly RoomGiftEntry[],
  room: { roomId?: string; roomCode?: string },
  dateKey: string,
): number {
  let total = 0;
  for (const e of entries) {
    if (!Number.isFinite(e.amount) || e.amount <= 0 || !Number.isFinite(e.at)) continue;
    const sameRoom =
      (room.roomId && e.roomId === room.roomId) ||
      (room.roomCode && e.roomCode?.toUpperCase() === room.roomCode.toUpperCase());
    if (!sameRoom) continue;
    if (serverDateKey(e.at) !== dateKey) continue;
    total += Math.floor(e.amount);
  }
  return total;
}

export function roomDailyGoalMet(giftsToday: number, goal: number): boolean {
  return Number.isFinite(giftsToday) && Number.isFinite(goal) && goal > 0 && giftsToday >= goal;
}

/* ---------------- ciclo de tarefas: 50 cristais sem fantasma (A4) ----------------
 * Completar 60 corações pagava +50 cristais só no aparelho
 * (social.addHearts): em modo servidor o saldo subia na tela e sumia
 * na sincronização. Agora o ciclo completo fica PENDENTE de prova e
 * a sincronização tenta a fonte 'task_cycle' no servidor; cristal
 * local só entra no fallback sem servidor, igual às outras fontes
 * provadas. Sem a fonte no banco ainda, nada fantasma aparece e a
 * pendência continua guardada para quando ela existir. */

export const TASK_CYCLE_CRYSTALS = 50;
const TASK_CYCLE_PENDING_KEY = (uid: string) => `fallou.taskCyclePending.v1.${uid}`;

export interface TaskCyclePending {
  cycleStart: string;
  crystals: number;
  at: number;
}

export function markTaskCycleCrystalPending(uid: string, cycleStart: string): void {
  if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(cycleStart)) return;
  const current = loadTaskCycleCrystalPending(uid);
  if (current?.cycleStart === cycleStart) return;
  writeJson(TASK_CYCLE_PENDING_KEY(uid), {
    cycleStart,
    crystals: TASK_CYCLE_CRYSTALS,
    at: Date.now(),
  } satisfies TaskCyclePending);
}

export function loadTaskCycleCrystalPending(uid: string): TaskCyclePending | null {
  const raw = readJson<TaskCyclePending | null>(TASK_CYCLE_PENDING_KEY(uid), null);
  if (!raw || typeof raw.cycleStart !== 'string' || raw.crystals !== TASK_CYCLE_CRYSTALS) return null;
  return raw;
}

export function clearTaskCycleCrystalPending(uid: string, cycleStart?: string): void {
  const current = loadTaskCycleCrystalPending(uid);
  if (cycleStart && current?.cycleStart !== cycleStart) return;
  try {
    localStorage.removeItem(TASK_CYCLE_PENDING_KEY(uid));
  } catch {
    /* ignora */
  }
}

/**
 * Extrato mesclado (A9): lançamentos do servidor + os só-locais
 * (ex.: recarga de teste neste aparelho) marcados `localOnly`, sem
 * duplicar o que o servidor já registrou (mesmo tipo/valor/rótulo
 * em até 2 minutos é o mesmo lançamento espelhado).
 */
export function mergeLedgerEntries(
  server: readonly LedgerEntry[],
  local: readonly LedgerEntry[],
): LedgerEntry[] {
  const merged: LedgerEntry[] = [...server];
  for (const entry of local) {
    const mirrored = server.some(
      (s) =>
        s.kind === entry.kind &&
        s.amount === entry.amount &&
        s.label === entry.label &&
        Math.abs(s.at - entry.at) <= 120_000,
    );
    if (!mirrored) merged.push({ ...entry, localOnly: true });
  }
  return merged.sort((a, b) => b.at - a.at);
}
