/**
 * Diamantes/cristais do painel como recompensa — Fase A (30/12/2026),
 * sem migração: o servidor já registra a entrega (admin_grants) e o
 * crédito (wallet_ledger, reason_code 'panel_grant', rótulo atual
 * 'Cristais do Fallou Oficial'). Este módulo é o contrato puro da
 * correção:
 *
 * - Detecção pelo EXTRATO do servidor, não pela pendência: com a
 *   carteira migrada, o trigger credita e marca claimed_at antes de
 *   o app olhar, então a lista de pendentes volta vazia e a
 *   celebração antiga nunca disparava no caminho principal.
 * - Cada lançamento de recompensa celebra UMA vez por conta neste
 *   aparelho (ids vistos persistidos por UID). A primeira leitura
 *   grava a base sem celebrar o passado.
 * - Rótulo honesto no extrato por mapeamento de exibição; o motivo
 *   escolhido no painel vai na DM oficial (Fase A) — entrar no
 *   ledger é Fase B (SQL separada, não feita aqui).
 *
 * Sem imports: testável direto no Node, igual ao pushBridge.
 */

export const PANEL_REWARD_EVENT = 'fallou:panel-reward';

/** Rótulo que a ponte 094 grava hoje no wallet_ledger. */
export const PANEL_REWARD_LEDGER_LABEL = 'Cristais do Fallou Oficial';
/** Rótulo de exibição (e o que a Fase B gravaria no ledger). */
export const PANEL_REWARD_DISPLAY_LABEL = 'Recompensa do Fallou Oficial';

export interface PanelRewardEntryLike {
  id: string;
  kind: string;
  amount: number;
  label: string;
}

/**
 * É um lançamento de recompensa do painel? Só cristal positivo com o
 * rótulo do servidor (atual ou o da Fase B, com motivo depois do
 * travessão). Valor/rótulo vêm do extrato do servidor — payload de
 * Realtime forjado não celebra nada, ele é só gatilho de releitura.
 */
export function isPanelRewardEntry(entry: PanelRewardEntryLike): boolean {
  if (!entry || entry.kind !== 'crystal') return false;
  if (!Number.isInteger(entry.amount) || entry.amount <= 0) return false;
  const label = typeof entry.label === 'string' ? entry.label.trim() : '';
  return (
    label === PANEL_REWARD_LEDGER_LABEL ||
    label === PANEL_REWARD_DISPLAY_LABEL ||
    label.startsWith(`${PANEL_REWARD_DISPLAY_LABEL} —`) ||
    label.startsWith(`${PANEL_REWARD_DISPLAY_LABEL}:`)
  );
}

/** Rótulo do extrato na tela: genérico do servidor vira recompensa. */
export function displayLedgerLabel(label: string): string {
  const clean = typeof label === 'string' ? label.trim() : '';
  return clean === PANEL_REWARD_LEDGER_LABEL
    ? PANEL_REWARD_DISPLAY_LABEL
    : label;
}

const SEEN_CAP = 500;

export interface PanelRewardDetection {
  /** Lançamentos novos para celebrar agora (vazio na base inicial). */
  fresh: PanelRewardEntryLike[];
  /** Total de cristais dos lançamentos novos. */
  freshTotal: number;
  /** Conjunto de ids vistos atualizado, para persistir. */
  seen: string[];
  /** true = primeira leitura nesta conta/aparelho (base gravada). */
  baseline: boolean;
}

/**
 * Compara o extrato com os ids já vistos. `seen === null` é a
 * primeira leitura: grava a base e NÃO celebra o passado (quem
 * recebeu ontem e abre hoje num aparelho novo vê DM/extrato, sem
 * festa atrasada). Replay/reabrir/trocar de conta não repetem: os
 * ids são por conta e persistem. Entradas duplicadas no mesmo
 * extrato contam uma vez.
 */
export function detectNewPanelRewards(
  entries: readonly PanelRewardEntryLike[],
  seen: readonly string[] | null,
): PanelRewardDetection {
  const rewards: PanelRewardEntryLike[] = [];
  const inStatement = new Set<string>();
  for (const entry of entries) {
    if (!isPanelRewardEntry(entry)) continue;
    if (typeof entry.id !== 'string' || entry.id.length === 0) continue;
    if (inStatement.has(entry.id)) continue;
    inStatement.add(entry.id);
    rewards.push(entry);
  }
  if (seen === null) {
    return {
      fresh: [],
      freshTotal: 0,
      seen: rewards.map((e) => e.id).slice(0, SEEN_CAP),
      baseline: true,
    };
  }
  const seenSet = new Set(seen);
  const fresh = rewards.filter((e) => !seenSet.has(e.id));
  // Novos primeiro (extrato vem do mais recente), depois os antigos
  // ainda presentes; o teto nunca expulsa um id que o extrato de 50
  // ainda mostra, então nada volta a celebrar por evicção.
  const merged: string[] = [];
  const mergedSet = new Set<string>();
  for (const id of [...rewards.map((e) => e.id), ...seen]) {
    if (mergedSet.has(id)) continue;
    mergedSet.add(id);
    merged.push(id);
    if (merged.length >= SEEN_CAP) break;
  }
  return {
    fresh,
    freshTotal: fresh.reduce((sum, e) => sum + e.amount, 0),
    seen: merged,
    baseline: false,
  };
}

/* ---------------- ids vistos, por conta neste aparelho ---------------- */

const SEEN_KEY = (uid: string) => `fallou.panelRewardSeen.v1:${uid}`;
const UID_RE = /^[1-9]\d{0,11}$/;

/** null = nunca leu o extrato nesta conta/aparelho (base pendente). */
export function loadSeenPanelRewardIds(uid: string): string[] | null {
  if (!UID_RE.test(uid)) return null;
  try {
    const raw = localStorage.getItem(SEEN_KEY(uid));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (id): id is string => typeof id === 'string' && id.length > 0,
    );
  } catch {
    return null;
  }
}

export function saveSeenPanelRewardIds(
  uid: string,
  ids: readonly string[],
): void {
  if (!UID_RE.test(uid)) return;
  try {
    localStorage.setItem(SEEN_KEY(uid), JSON.stringify(ids.slice(0, SEEN_CAP)));
  } catch {
    // Sem armazenamento a celebração pode repetir no próximo ciclo;
    // nunca quebra o app por isso.
  }
}

/* ---------------- textos honestos (DM oficial + painel) ---------------- */

export type PanelRewardWalletState =
  /** Carteira no servidor e cabe no teto: já creditou na inserção. */
  | 'migrated'
  /** Carteira ainda no aparelho: entra ao abrir/sincronizar. */
  | 'not-migrated'
  /** Migrada, mas não cabe no teto: fica guardada, sem cortar. */
  | 'over-cap'
  /** Snapshot não confirmou o estado: texto neutro, sem prometer. */
  | 'unknown';

function cleanReason(reason: string | undefined): string {
  return (reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/**
 * DM do Fallou Oficial com o motivo escolhido no painel e o estado
 * real do crédito. Antes dizia sempre "entram quando você abrir o
 * app" — errado para conta migrada (já entraram) e sem motivo.
 */
export function panelRewardDmText(input: {
  amount: number;
  reason?: string;
  state: PanelRewardWalletState;
}): string {
  const amount = input.amount.toLocaleString('pt-BR');
  const reason = cleanReason(input.reason);
  const motivo = reason ? ` Motivo: ${reason}.` : '';
  const extrato = 'Veja em Eu → Minha carteira → Extrato.';
  switch (input.state) {
    case 'migrated':
      return `Você recebeu ${amount} cristais de recompensa do Fallou Oficial — já estão no seu saldo.${motivo} ${extrato}`;
    case 'not-migrated':
      return `Você recebeu ${amount} cristais de recompensa do Fallou Oficial.${motivo} Eles entram no seu saldo quando você abrir o app e sua carteira sincronizar. ${extrato}`;
    case 'over-cap':
      return `Você recebeu ${amount} cristais de recompensa do Fallou Oficial.${motivo} Sua carteira está no teto, então eles ficam guardados e entram quando houver espaço — nada é cortado. ${extrato}`;
    default:
      return `Você recebeu ${amount} cristais de recompensa do Fallou Oficial.${motivo} Confira seu saldo em Eu → Minha carteira; o lançamento fica no Extrato.`;
  }
}

/** Confirmação para quem enviou no painel, no mesmo estado real. */
export function panelRewardSentNote(state: PanelRewardWalletState): string {
  switch (state) {
    case 'migrated':
      return 'Já entrou no saldo da pessoa (carteira no servidor) e aparece no extrato dela.';
    case 'not-migrated':
      return 'Entra no saldo quando a pessoa abrir o app e a carteira sincronizar.';
    case 'over-cap':
      return 'A carteira da pessoa está no teto: fica guardado e entra quando houver espaço, sem cortar valor.';
    default:
      return 'O estado da carteira da pessoa não foi confirmado no snapshot; a entrega está registrada e entra conforme a carteira dela.';
  }
}

/**
 * Estado da carteira do alvo a partir do snapshot que o painel já
 * carrega (saldo real só o UID 1 vê). Sem snapshot, 'unknown' —
 * nunca inventa "já entrou".
 */
export function panelRewardWalletState(input: {
  crystalsBalance: number | null | undefined;
  walletStatus: string | null | undefined;
  amount: number;
  maxBalance: number;
}): PanelRewardWalletState {
  if (typeof input.crystalsBalance === 'number') {
    return input.crystalsBalance + input.amount > input.maxBalance
      ? 'over-cap'
      : 'migrated';
  }
  if (input.walletStatus === 'not_migrated') return 'not-migrated';
  return 'unknown';
}

/* ---------------- toque no push abre a carteira ---------------- */

const OPEN_WALLET_KEY = 'fallou.openWallet.v1';

/**
 * Push de recompensa (?carteira=1): o App registra o pedido e vai
 * para a aba Eu; o EuTab consome ao montar e abre Minha carteira.
 * Escopado por UID e com validade curta: pedido velho ou de outra
 * conta nunca abre carteira sozinho depois.
 */
export function requestOpenWallet(uid: string): void {
  if (!UID_RE.test(uid)) return;
  try {
    sessionStorage.setItem(
      OPEN_WALLET_KEY,
      JSON.stringify({ uid, at: Date.now() }),
    );
  } catch {
    // sem sessionStorage, o toque cai na aba Eu (ainda útil)
  }
}

export function consumeOpenWalletRequest(uid: string): boolean {
  try {
    const raw = sessionStorage.getItem(OPEN_WALLET_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(OPEN_WALLET_KEY);
    const parsed = JSON.parse(raw) as { uid?: unknown; at?: unknown };
    return (
      parsed.uid === uid &&
      typeof parsed.at === 'number' &&
      Date.now() - parsed.at < 5 * 60_000
    );
  } catch {
    return false;
  }
}
