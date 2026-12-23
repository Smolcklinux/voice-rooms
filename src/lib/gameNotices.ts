/**
 * Avisos de cadeira durante o jogo (Gabriel, 2026-12-23): ao
 * entrar no Ludo/Dominó NÃO ficar aparecendo mensagem de que
 * desceu/subiu para cadeira. Suprime SÓ aviso de sistema/toast de
 * sucesso sobre subir/descer de cadeira/palco enquanto o fluxo do
 * jogo está aberto (lobby ou partida). Chat de gente nunca é
 * tocado, erro continua aparecendo (falha real não some), e fora
 * do jogo tudo volta ao normal.
 */

const SEAT_NOTICE_RE =
  /\b(subiu|desceu|sentou|levantou|voltou)\b[^.!?]*\b(palco|cadeira|cadeirinha|plateia)\b|\bfoi para a plateia\b|\bcadeira\s*n[ºo°]?\s*\d+\b[^.!?]*\b(subiu|desceu|sentou)\b/i;

export const isSeatSystemNotice = (text: unknown): boolean =>
  typeof text === 'string' && SEAT_NOTICE_RE.test(text);

export interface NoticeMessageLike {
  text: string;
  system?: boolean;
}

/**
 * Filtra o chat exibido: com o jogo aberto, some o aviso de
 * SISTEMA de subiu/desceu de cadeira. Mensagem de usuário
 * (system !== true) passa sempre, mesmo falando de cadeira.
 * Sem jogo aberto devolve a MESMA lista (chat intacto).
 */
export function filterGameSeatNotices<T extends NoticeMessageLike>(
  messages: T[],
  gameActive: boolean,
): T[] {
  if (!gameActive) return messages;
  return messages.filter((m) => !(m.system && isSeatSystemNotice(m.text)));
}

/**
 * Toast de ação de cadeira pode aparecer? Durante o jogo, toast
 * de sucesso/info de subiu/desceu some; erro/aviso de falha real
 * ("Não consegui subir...") continua — quem chamou não fica sem
 * saber que falhou.
 */
export function seatToastVisible(
  text: string,
  kind: 'success' | 'info' | 'warning' | 'error' | undefined,
  gameActive: boolean,
): boolean {
  if (!gameActive) return true;
  if (kind === 'error') return true;
  return !isSeatSystemNotice(text);
}
