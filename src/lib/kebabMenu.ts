/**
 * Lógica pura do menu kebab (3 pontinhos) do Fallou — sem React,
 * testável em Node (tests/kebab-menu.test.mjs).
 *
 * Regras da casa (Gabriel, 2026-12-19):
 * - Um kebab aberto por vez no app inteiro (registro global).
 * - Grupo/item destrutivo sempre por último, separado dos demais.
 * - Item escondido (hidden) nem entra; grupo vazio nem aparece —
 *   nada de botão fantasma.
 * - Item desativado mostra o motivo no lugar da dica.
 */

export interface KebabItemLike {
  id: string;
  danger?: boolean;
  hidden?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  hint?: string;
}

export interface KebabGroupLike<I extends KebabItemLike = KebabItemLike> {
  id: string;
  danger?: boolean;
  hidden?: boolean;
  items?: I[];
  /** Grupo com conteúdo próprio (grade de tiles, switches). */
  hasCustom?: boolean;
}

/**
 * Filtra o que não deve aparecer e ordena o destrutivo para o fim:
 * dentro do grupo, itens danger vão depois dos comuns; grupos
 * danger vão depois de todos os grupos comuns. Ordem estável.
 */
export function visibleKebabGroups<G extends KebabGroupLike>(
  groups: G[],
): G[] {
  const visible = groups
    .filter((g) => !g.hidden)
    .map((g) => {
      const items = (g.items ?? []).filter((i) => !i.hidden);
      const ordered = [
        ...items.filter((i) => !i.danger),
        ...items.filter((i) => i.danger),
      ];
      return { ...g, items: ordered };
    })
    .filter((g) => g.hasCustom || (g.items?.length ?? 0) > 0);
  return [
    ...visible.filter((g) => !g.danger),
    ...visible.filter((g) => g.danger),
  ];
}

/** Texto secundário da linha: desativado mostra o motivo, nunca some. */
export function kebabItemHint(item: KebabItemLike): string | undefined {
  if (item.disabled) return item.disabledReason ?? item.hint;
  return item.hint;
}

/** Quais grupos do kebab da sala cada papel enxerga. */
export function roomKebabVisibility(role: {
  isHost: boolean;
  isRoomAdmin: boolean;
}): { configure: boolean; moderation: boolean } {
  return {
    // Editar a sala e o palco são só do dono (RoomEdit recusa admin).
    configure: role.isHost,
    // Dono, admin nomeado e UID 1 (isRoomAdmin já inclui o dono).
    moderation: role.isRoomAdmin,
  };
}

/** Segurança no perfil alheio: UID 1 nunca é denunciado nem bloqueado. */
export function profileKebabVisibility(role: { isOwner: boolean }): {
  report: boolean;
  block: boolean;
} {
  return { report: !role.isOwner, block: !role.isOwner };
}

/* ------------------------------------------------------------------ */
/* Registro global: um kebab aberto por vez                            */
/* ------------------------------------------------------------------ */

let activeKebab: { id: string; close: () => void } | null = null;

/**
 * Registra este kebab como o aberto; se outro estava aberto, fecha
 * ele antes. Devolve a função de liberar o registro (desmontar).
 */
export function claimKebab(id: string, close: () => void): () => void {
  if (activeKebab && activeKebab.id !== id) {
    const previous = activeKebab;
    activeKebab = null;
    previous.close();
  }
  activeKebab = { id, close };
  return () => {
    if (activeKebab?.id === id) activeKebab = null;
  };
}

export function activeKebabId(): string | null {
  return activeKebab?.id ?? null;
}

/** Fecha o kebab aberto (opcionalmente poupando um id). */
export function closeActiveKebab(exceptId?: string): void {
  if (activeKebab && activeKebab.id !== exceptId) {
    const current = activeKebab;
    activeKebab = null;
    current.close();
  }
}
