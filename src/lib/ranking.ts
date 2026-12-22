import { getSupabase } from './supabase';

/**
 * Ranking do Fallou (Gabriel, 2026-12-22): página própria aberta pelo
 * atalho no Eu — Riqueza, Carisma e Popularidade, Semana/Mês/Total.
 *
 * Só dado real, agregado no servidor (api/leaderboard.ts?ranking=):
 * - Riqueza = cristais em presentes ENVIADOS em sala pública sem senha;
 * - Carisma = cristais em presentes RECEBIDOS em sala pública sem senha;
 * - Popularidade = seguidores ganhos no período (Total: todos).
 * Semana = últimos 7 dias, Mês = últimos 30 dias. O celular recebe só
 * top 50 por categoria + a própria posição — nada de baixar o
 * histórico inteiro no Redmi fraco, e sala privada não vaza gasto.
 */

export type RankingCategory = 'riqueza' | 'carisma' | 'popularidade';
export type RankingPeriod = 'semana' | 'mes' | 'total';

export interface RankingEntry {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  frameId?: string;
  petId?: string;
  /** Cristais (riqueza/carisma) ou seguidores (popularidade). */
  score: number;
  /** Presentes no período (riqueza/carisma). */
  count: number;
  position: number;
}

export interface RankingData {
  period: RankingPeriod;
  byCategory: Record<RankingCategory, RankingEntry[]>;
  mine: Record<RankingCategory, RankingEntry | null>;
  totals: Record<RankingCategory, number>;
  /** Verdadeiro se o servidor bateu o teto de leitura. */
  truncated: boolean;
}

function isEntry(v: unknown): v is RankingEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.uid === 'string' &&
    typeof e.name === 'string' &&
    typeof e.score === 'number' &&
    typeof e.position === 'number'
  );
}

/**
 * Busca o ranking do período. Null = sem sessão/servidor/falha (a tela
 * mostra erro com tentar de novo, nunca lista inventada).
 */
export async function fetchRanking(period: RankingPeriod): Promise<RankingData | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data: sessionData } = await sb.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return null;
    const res = await fetch(`/api/leaderboard?ranking=${period}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ranking?: Partial<RankingData> };
    const r = body.ranking;
    if (!r?.byCategory || !r.mine || !r.totals) return null;
    const categories: RankingCategory[] = ['riqueza', 'carisma', 'popularidade'];
    for (const c of categories) {
      if (!Array.isArray(r.byCategory[c]) || !r.byCategory[c].every(isEntry)) return null;
      if (r.mine[c] !== null && !isEntry(r.mine[c])) return null;
      if (typeof r.totals[c] !== 'number') return null;
    }
    return {
      period,
      byCategory: r.byCategory,
      mine: r.mine,
      totals: r.totals,
      truncated: r.truncated === true,
    };
  } catch {
    return null;
  }
}
