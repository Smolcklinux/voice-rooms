/**
 * Cota do plano gratuito do LiveKit Cloud (Build): 5.000 minutos de
 * participante por mês, teto duro (sem overage — ao atingir, novas
 * conexões falham até o mês virar). Este módulo conta só os nossos
 * próprios minutos de sala (1 participante = nós mesmos), em
 * localStorage, por mês — é uma estimativa honesta, não o medidor
 * oficial do LiveKit (que fica no painel do Cloud).
 *
 * Quando bate 80% (4.000 min), o SDK avisa uma vez no mês. Quando a
 * cota acaba, o SDK nem tenta o LiveKit: entra direto no modo
 * compatível (PeerJS). Nada aqui quebra o app se o localStorage
 * estiver indisponível.
 */

export const LIVEKIT_FREE_MINUTES_PER_MONTH = 5000;
export const LIVEKIT_QUOTA_WARN_MINUTES = 4000;

const KEY = 'fallou.livekit.quota.v1';

interface QuotaState {
  month: string;
  minutes: number;
  warned: boolean;
}

function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function fresh(): QuotaState {
  return { month: monthKey(), minutes: 0, warned: false };
}

function load(): QuotaState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return fresh();
    const parsed = JSON.parse(raw) as Partial<QuotaState>;
    if (parsed.month !== monthKey() || typeof parsed.minutes !== 'number') return fresh();
    return { month: monthKey(), minutes: parsed.minutes, warned: parsed.warned === true };
  } catch {
    return fresh();
  }
}

function save(state: QuotaState): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // localStorage indisponível — a contagem só não persiste
  }
}

/** Minutos de LiveKit já usados neste mês (neste aparelho). */
export function quotaUsedMinutes(): number {
  return load().minutes;
}

/** Minutos restantes da franquia gratuita neste mês (neste aparelho). */
export function quotaRemainingMinutes(): number {
  return Math.max(0, LIVEKIT_FREE_MINUTES_PER_MONTH - load().minutes);
}

/** A cota gratuita deste mês acabou (pela nossa contagem local). */
export function quotaExhausted(): boolean {
  return load().minutes >= LIVEKIT_FREE_MINUTES_PER_MONTH;
}

/** Já bateu 80% e o aviso do mês ainda não foi mostrado. */
export function quotaShouldWarn(): boolean {
  const state = load();
  return state.minutes >= LIVEKIT_QUOTA_WARN_MINUTES && !state.warned;
}

/** Marca o aviso dos 80% como já mostrado neste mês. */
export function markQuotaWarned(): void {
  const state = load();
  state.warned = true;
  save(state);
}

/** Soma minutos de sala com o LiveKit ligado (chamado 1x por minuto). */
export function recordLiveKitMinutes(n: number): void {
  if (n <= 0) return;
  const state = load();
  state.minutes += n;
  save(state);
}
