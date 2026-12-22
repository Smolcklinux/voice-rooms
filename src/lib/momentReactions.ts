/* Reações-pets dos Momentos — lógica pura, sem rede nem storage.
 *
 * Regra da casa (RPC 067 ausente em produção): o servidor é a única
 * fonte da verdade. Otimista pode aparecer, mas se o servidor não
 * confirmar, o delta meu é desfeito — nada de sucesso falso, nada
 * de espelho local fingindo contagem. Reload/polling com RPC
 * respondendo substitui o estado (inclusive zero e remoção);
 * RPC falhando mantém só o último estado confirmado em memória e
 * nunca ressuscita reação guardada no aparelho.
 */

export const MOMENT_REACTIONS = [
  { pet: 'carismatico', label: 'Amou' },
  { pet: 'apaixonado', label: 'Apaixonou' },
  { pet: 'energetico', label: 'Animou' },
  { pet: 'misterioso', label: 'Brilhou' },
  { pet: 'ousado', label: 'Coragem' },
  { pet: 'astuto', label: 'Genial' },
] as const;
export type ReactionPet = (typeof MOMENT_REACTIONS)[number]['pet'];

export interface ReactionState {
  counts: Partial<Record<ReactionPet, number>>;
  mine?: ReactionPet;
}

export function isReactionPet(value: unknown): value is ReactionPet {
  return MOMENT_REACTIONS.some((r) => r.pet === value);
}

function bump(
  counts: Partial<Record<ReactionPet, number>>,
  pet: ReactionPet,
  delta: number,
): Partial<Record<ReactionPet, number>> {
  const next = { ...counts };
  const value = Math.max(0, (next[pet] ?? 0) + delta);
  if (value > 0) next[pet] = value;
  else delete next[pet];
  return next;
}

/** Toque otimista: mesmo pet tira, pet diferente troca, sem reação põe. */
export function optimisticReaction(
  cur: ReactionState,
  pet: ReactionPet,
): { nextMine: ReactionPet | null; state: ReactionState } {
  const nextMine = cur.mine === pet ? null : pet;
  let counts = cur.counts;
  if (cur.mine) counts = bump(counts, cur.mine, -1);
  if (nextMine) counts = bump(counts, nextMine, +1);
  return { nextMine, state: { counts, mine: nextMine ?? undefined } };
}

/**
 * Servidor não confirmou: desfaz SÓ o meu delta sobre o estado
 * atual. Reação de outro usuário que chegou (realtime/polling)
 * enquanto a minha estava pendente continua de pé, e `mine` só
 * volta ao anterior se ainda for o otimista que eu pus.
 */
export function revertReaction(
  current: ReactionState,
  prevMine: ReactionPet | undefined,
  optimisticMine: ReactionPet | null,
): ReactionState {
  let counts = current.counts;
  if (optimisticMine) counts = bump(counts, optimisticMine, -1);
  if (prevMine) counts = bump(counts, prevMine, +1);
  const mineStillOptimistic = (current.mine ?? null) === optimisticMine;
  return {
    counts,
    mine: mineStillOptimistic ? prevMine : current.mine,
  };
}

/**
 * Merge do reload/polling. `cloud === null` = RPC não respondeu
 * (ausente, sem sessão ou rede): mantém o confirmado em memória,
 * sem inventar nada do aparelho. RPC respondendo manda, mesmo
 * quando o post não vem no mapa (zero reações / minha removida
 * em outro aparelho). Post com reação minha pendente não é
 * sobrescrito: quem resolve é a confirmação/reversão dela.
 */
export function mergeCloudReactions(
  cur: Record<string, ReactionState>,
  postIds: string[],
  cloud: Map<string, ReactionState> | null,
  pendingIds: ReadonlySet<string>,
): Record<string, ReactionState> {
  if (!cloud) return cur;
  const next = { ...cur };
  for (const id of postIds) {
    if (id.startsWith('local-') || pendingIds.has(id)) continue;
    next[id] = cloud.get(id) ?? { counts: {} };
  }
  return next;
}

export type ReactionEventType = 'INSERT' | 'UPDATE' | 'DELETE';

/**
 * Delta de realtime de OUTRO usuário sobre o estado atual.
 * Devolve null quando não dá para aplicar com segurança (eco da
 * minha própria reação — já otimista/confirmada — ou linha antiga
 * sem o pet, ex.: DELETE com replica identity só de chave): quem
 * chama relê as contagens no servidor, que é quem manda.
 */
export function applyRealtimeReaction(
  cur: ReactionState,
  eventType: ReactionEventType,
  oldPet: unknown,
  newPet: unknown,
  isMine: boolean,
): ReactionState | null {
  if (isMine) return null;
  if (eventType === 'INSERT') {
    if (!isReactionPet(newPet)) return null;
    return { counts: bump(cur.counts, newPet, +1), mine: cur.mine };
  }
  if (eventType === 'DELETE') {
    if (!isReactionPet(oldPet)) return null;
    return { counts: bump(cur.counts, oldPet, -1), mine: cur.mine };
  }
  // UPDATE: troca de pet precisa dos dois lados.
  if (!isReactionPet(oldPet) || !isReactionPet(newPet)) return null;
  if (oldPet === newPet) return cur;
  return {
    counts: bump(bump(cur.counts, oldPet, -1), newPet, +1),
    mine: cur.mine,
  };
}

export type ReactionFailureKind =
  | 'unavailable' // RPC 067 ainda não existe neste servidor
  | 'auth' // sessão não verificada
  | 'rejected' // servidor respondeu false (oculto/expirado/inexistente)
  | 'local-post' // momento ainda só neste aparelho
  | 'offline' // sem nuvem configurada
  | 'network'; // qualquer outra falha de transporte/servidor

export function classifyReactionError(error: unknown): ReactionFailureKind {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  const code = String(e.code ?? '');
  const message = String(e.message ?? error ?? '');
  if (
    code === 'PGRST202'
    || code === '42883'
    || /set_moment_reaction|moment_reaction_counts|schema cache|does not exist|Could not find the function/i.test(message)
  ) {
    return 'unavailable';
  }
  if (code === '42501' || /sess[aã]o verificada/i.test(message)) return 'auth';
  return 'network';
}

/** Aviso honesto: diz que NÃO foi, nunca "guardada neste aparelho". */
export function reactionFailureMessage(
  kind: ReactionFailureKind,
  removing: boolean,
): string {
  const notDone = removing
    ? 'Não consegui tirar sua reação'
    : 'Sua reação não foi enviada';
  switch (kind) {
    case 'unavailable':
      return `${notDone}: as reações ainda não estão liberadas no servidor. Tente de novo mais tarde.`;
    case 'auth':
      return `${notDone}: sua sessão não foi verificada. Entre de novo e tente outra vez.`;
    case 'rejected':
      return `${notDone}: o servidor não aceitou (momento oculto, expirado ou apagado).`;
    case 'local-post':
      return `${notDone}: este momento ainda não foi confirmado na nuvem.`;
    case 'offline':
      return `${notDone}: sem nuvem neste aparelho agora.`;
    default:
      return `${notDone}: o servidor não confirmou. Confira a internet e tente de novo.`;
  }
}
