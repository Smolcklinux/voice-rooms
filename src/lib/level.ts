/**
 * Nível e XP do usuário (100% local, guardado no perfil).
 * - +20 XP ao entrar numa sala.
 * - +10 XP por presente enviado.
 * - Para subir do nível N para o N+1 são necessários 100 * N XP
 *   (nível 1 → 2: 100 XP; nível 2 → 3: 200 XP; e assim por diante).
 */

export interface LevelInfo {
  level: number;
  /** XP já ganho dentro do nível atual. */
  xpInto: number;
  /** XP necessário para completar o nível atual. */
  xpNeeded: number;
  /** Progresso no nível atual, de 0 a 100. */
  pct: number;
  /** XP total acumulado. */
  totalXp: number;
}

export function levelFromXp(xp: number): LevelInfo {
  let level = 1;
  let remaining = Math.max(0, Math.floor(xp));
  while (remaining >= 100 * level) {
    remaining -= 100 * level;
    level++;
  }
  const xpNeeded = 100 * level;
  return {
    level,
    xpInto: remaining,
    xpNeeded,
    pct: Math.min(100, Math.round((remaining / xpNeeded) * 100)),
    totalXp: Math.max(0, Math.floor(xp)),
  };
}

export const XP_PER_ROOM_JOIN = 20;
export const XP_PER_GIFT = 10;
