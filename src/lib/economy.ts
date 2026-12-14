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
}

const LEDGER_KEY = 'fallou.ledger.v1';
const EARN_KEY = 'fallou.economy.earn.v1';
const CHECKIN_KEY = 'fallou.economy.checkin.v1';
const LEDGER_MAX = 200;

/** Teto de ouro ganho por dia em tarefas + presença (anti-farm). */
export const DAILY_GOLD_EARN_CAP = 300;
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
  { label: 'Moldura nova (7 dias)', price: '90–150 cristais' },
  { label: 'Efeito de entrada', price: '70–120 cristais' },
  { label: 'Item do pet', price: '60–120 ouros' },
  { label: 'Renovar moldura (7 dias)', price: '45–75 ouros' },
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
  const list = readJson<LedgerEntry[]>(LEDGER_KEY, []);
  return Array.isArray(list) ? list.filter((e) => e && Number.isFinite(e.amount)) : [];
}

/** Registra no extrato local (data, tipo, valor). */
export function recordLedger(kind: CurrencyKind, amount: number, label: string): void {
  if (!Number.isFinite(amount) || amount === 0) return;
  const entry: LedgerEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    kind,
    amount: Math.floor(amount),
    label,
  };
  writeJson(LEDGER_KEY, [entry, ...loadLedger()].slice(0, LEDGER_MAX));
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
  const raw = readJson<EarnState>(EARN_KEY, { date: todayKey(), goldEarned: 0, exchangedCrystals: 0 });
  return raw.date === todayKey() ? raw : { date: todayKey(), goldEarned: 0, exchangedCrystals: 0 };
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
  const allowed = Math.min(Math.max(0, Math.floor(requested)), goldEarnRemaining());
  if (allowed > 0) {
    const s = loadEarn();
    s.goldEarned += allowed;
    writeJson(EARN_KEY, s);
  }
  return allowed;
}

export function exchangeRemainingCrystals(): number {
  return Math.max(0, EXCHANGE_DAILY_CRYSTAL_CAP - loadEarn().exchangedCrystals);
}

export function markExchanged(crystals: number): void {
  const s = loadEarn();
  s.exchangedCrystals += Math.max(0, Math.floor(crystals));
  writeJson(EARN_KEY, s);
}

interface CheckinState {
  lastDate: string;
  streak: number;
}

export function checkinStatus(): { claimedToday: boolean; streak: number; nextGold: number } {
  const s = readJson<CheckinState>(CHECKIN_KEY, { lastDate: '', streak: 0 });
  const today = todayKey();
  const yesterday = localDateKey(new Date(Date.now() - 86400000));
  const streak = s.lastDate === today || s.lastDate === yesterday ? s.streak : 0;
  const nextDay = s.lastDate === today ? streak : streak + 1;
  return {
    claimedToday: s.lastDate === today,
    streak,
    nextGold: CHECKIN_GOLD[(Math.max(1, nextDay) - 1) % CHECKIN_GOLD.length],
  };
}

/** Marca o check-in de hoje e devolve o ouro da sequência (0 se já fez). */
export function claimCheckin(): number {
  const status = checkinStatus();
  if (status.claimedToday) return 0;
  const streak = status.streak + 1;
  writeJson(CHECKIN_KEY, { lastDate: todayKey(), streak } satisfies CheckinState);
  return CHECKIN_GOLD[(streak - 1) % CHECKIN_GOLD.length];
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
  const units = Math.max(0, Math.min(LUCKY_CYCLE_UNITS, Math.floor(unitsInCycle)));
  const p = Math.max(0, Math.floor(price));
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
  let progress = ((Math.floor(progressBefore) % LUCKY_CYCLE_UNITS) + LUCKY_CYCLE_UNITS) % LUCKY_CYCLE_UNITS;
  let left = Math.max(0, Math.floor(unitsAdded));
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

export interface LuckyProgress {
  progress: number;
  nextMilestone: number;
  unitsLeft: number;
  /** Cristais que caem ao fechar o próximo marco. */
  nextReturn: number;
  returnedToday: number;
  pending: number;
  dailyCap: number;
}

export function luckyProgress(uid: string, giftId: string, price: number): LuckyProgress {
  const s = loadLucky(uid);
  const progress = Math.max(0, Math.min(199, Math.floor(s.progress[giftId]) || 0));
  const nextMilestone = Math.floor(progress / 10) * 10 + 10;
  return {
    progress,
    nextMilestone,
    unitsLeft: nextMilestone - progress,
    nextReturn: luckyEntitlement(price, nextMilestone) - luckyEntitlement(price, progress),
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
