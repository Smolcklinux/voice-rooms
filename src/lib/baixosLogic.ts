/**
 * Lógica pura dos baixos do lote 5 (correção total 2026-12-16).
 *
 * Mora separada, sem imports, para os testes de fluxo executarem a
 * lógica de verdade no Node (`tests/lote5-*.test.mjs`) — os módulos de
 * origem (reports/roomInvites/admin) importam Supabase/React com
 * caminho sem extensão e não carregam fora do bundler. Os módulos de
 * origem reexportam daqui, então existe uma implementação só.
 */

/** Janela anti-duplicada de denúncia: mesmo denunciante, alvo e tipo. */
export const REPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export interface ReportLike {
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'room';
  at: number;
}

export function recentDuplicateReport<T extends ReportLike>(
  list: T[],
  input: { reporterUid: string; targetUid: string; targetType: 'user' | 'room' },
  now = Date.now(),
): T | null {
  return (
    list.find(
      (r) =>
        r.reporterUid === input.reporterUid &&
        r.targetUid === input.targetUid &&
        r.targetType === input.targetType &&
        now - r.at < REPORT_COOLDOWN_MS,
    ) ?? null
  );
}

/** Convite de sala vale 24h: depois disso é resíduo, não convite atual. */
export const ROOM_INVITE_TTL_MS = 24 * 60 * 60 * 1000;

export function isRoomInviteFresh(createdAt: string, now = Date.now()): boolean {
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && now - at < ROOM_INVITE_TTL_MS && at <= now + 5 * 60 * 1000;
}

/**
 * Validade da moldura do painel conta da CRIAÇÃO da entrega (igual ao
 * servidor, `created_at + duration_days`), não do resgate. Null = permanente.
 */
export function panelGrantExpiresAt(
  grant: { createdAt: number; durationDays?: number | null },
): number | null {
  if (grant.durationDays == null) return null;
  return grant.createdAt + grant.durationDays * 86_400_000;
}

/** Presente grande pelo TOTAL enviado (100×10 = 1.000), não pelo unitário. */
export function giftTotal(price: number, qty?: number, total?: number): number {
  return total ?? price * Math.max(1, qty ?? 1);
}

export function giftIsBig(price: number, qty?: number, total?: number): boolean {
  return giftTotal(price, qty, total) >= 499;
}
