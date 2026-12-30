/**
 * Sala final 96/100 (Gabriel, 30/12) — lógica pura dos estados do
 * topo, da faixa de quem assiste e da numeração das cadeiras.
 *
 * Regra do coração (meio do topo):
 * 1. Antes de curtir: só o coração com "Curtir".
 * 2. Depois de curtir: o coração some e "+ Membro" ocupa o lugar.
 * 3. Já membro (dono da sala ou membro pago confirmado): o meio
 *    fica vazio; restam os três pontinhos e a engrenagem no canto.
 *
 * A taxa de membro NÃO foi definida (valor/moeda são decisão de
 * Gabriel). Enquanto ela não existir, nada cobra, nada debita e
 * tocar em "+ Membro" não concede membresia paga — só explica.
 */

/** Taxa de membro: ainda não definida. Não inventar valor/moeda. */
export const ROOM_MEMBER_FEE: null = null;

export type RoomHeartState = 'antes' | 'curtiu' | 'membro';

export function roomHeartState(input: {
  /** Dono da sala (ou dono da sala oficial): já é membro por definição. */
  isOwner: boolean;
  /** Curtiu/segue a sala (registro real existente, migração 014). */
  liked: boolean;
  /** Membresia paga confirmada pelo servidor — hoje ninguém tem,
   *  porque a taxa nem foi definida; o campo existe para quando
   *  o pagamento real entrar, sem mudar a regra da tela. */
  paidMember?: boolean;
}): RoomHeartState {
  if (input.isOwner || input.paidMember) return 'membro';
  return input.liked ? 'curtiu' : 'antes';
}

/**
 * Portão da taxa: sem taxa definida, a tela nunca cobra nem concede
 * membresia. Quando Gabriel definir valor/moeda e o servidor
 * confirmar o pagamento, é aqui que o portão abre.
 */
export function memberFeeGate(): {
  feeDefined: boolean;
  canCharge: boolean;
  grantsMembership: boolean;
} {
  const feeDefined = ROOM_MEMBER_FEE !== null;
  return { feeDefined, canCharge: feeDefined, grantsMembership: feeDefined };
}

/**
 * Faixa de quem assiste: só fotinhas, sem texto. Mostra as primeiras
 * `max` e o resto vira "+N" (tocar abre quem está online).
 */
export function audienceStrip<T>(
  items: readonly T[],
  max = 5,
): { visible: T[]; overflow: number } {
  const visible = items.slice(0, Math.max(0, max));
  return { visible, overflow: Math.max(0, items.length - visible.length) };
}

/**
 * Número que a pessoa vê na cadeira: dono é a 1, depois 2, 3… até 8
 * na sala padrão. O índice interno do motor/banco continua 0-based;
 * só a exibição soma 1 (os avisos do SDK já faziam isso).
 */
export function seatDisplayNumber(seatIndex: number): number {
  return seatIndex + 1;
}
