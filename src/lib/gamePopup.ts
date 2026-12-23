/**
 * Janela de jogo + colapso de aviso de cadeira — FUSÃO (fiscal
 * 2026-12-23). Do Criador B entram SÓ: estado da janela/bolinha e
 * `collapseSeatNotices` como SEGUNDA camada fora do jogo (dentro do
 * jogo quem suprime é o `gameNotices.ts` do Criador A).
 * NÃO entrou do B: auto-preenchimento de bots por timer
 * (`lobbyFillBots` — bot é OFERTA opt-in do A, ver gameBots.ts),
 * `SeatNoticeGate` (duplicaria o gameNotices) e o `botsMayPlay`
 * duplicado (o oficial é o do gameBots.ts do A).
 */

export type GameWindowState = 'open' | 'minimized' | 'closed';
export type GameWindowAction =
  | 'open'        // abrir/reabrir pela bolinha ou pelo card de jogos
  | 'minimize'    // botão – : vira bolinha, partida continua
  | 'close'       // botão × : fecha a JANELA (não a partida) -> bolinha
  | 'game-started'// contagem acabou: janela abre na frente p/ jogadores
  | 'game-ended'; // partida acabou/cancelada: janela some de vez

export function gameWindowNext(
  cur: GameWindowState,
  action: GameWindowAction,
  hasLiveGame: boolean,
): GameWindowState {
  switch (action) {
    case 'open':
    case 'game-started':
      return hasLiveGame ? 'open' : cur;
    case 'minimize':
    case 'close':
      // Fechar a janela com partida viva = minimizar (bolinha).
      // Sem partida viva, fecha de verdade.
      return hasLiveGame ? 'minimized' : 'closed';
    case 'game-ended':
      return 'closed';
  }
}

/** Bolinha aparece só com partida/mesa viva e janela não aberta. */
export const showGameBolinha = (st: GameWindowState, hasLiveGame: boolean): boolean =>
  hasLiveGame && st !== 'open';

/* ---------------- anti-spam "desceu para a cadeira" ---------------- */

export interface ChatLike {
  id: string;
  uid?: string;
  from?: string;
  text: string;
  at: number;
  system?: boolean;
}

const SEAT_NOTICE_RE = /desceu para a cadeira|sentou na cadeira|levantou da cadeirinha|desceu para a cadeirinha/i;

/**
 * Rede de segurança na exibição do chat: colapsa avisos de cadeira
 * repetidos (mesma pessoa + mesmo texto) dentro da janela, e nunca
 * deixa dois idênticos seguidos. Mensagem normal de usuário nunca
 * é tocada.
 */
export function collapseSeatNotices<T extends ChatLike>(msgs: T[], windowMs = 60_000): T[] {
  const out: T[] = [];
  const lastAt = new Map<string, number>();
  for (const m of msgs) {
    if (m.system && SEAT_NOTICE_RE.test(m.text)) {
      const key = `${m.uid ?? m.from ?? ''}|${m.text.trim().toLowerCase()}`;
      const prev = lastAt.get(key);
      if (prev !== undefined && Math.abs(m.at - prev) <= windowMs) continue;
      lastAt.set(key, m.at);
    }
    out.push(m);
  }
  return out;
}

