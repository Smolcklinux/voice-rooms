/**
 * Histórico de abas do Fallou (Gabriel, 2026-12-19).
 *
 * Antes: voltar de qualquer aba caía sempre no Planeta — e, na prática
 * relatada por Gabriel, fechava o navegador. Agora a troca de aba
 * registra a aba anterior: Planeta -> Festa -> Mensagens -> Eu e o
 * voltar do celular refaz o caminho (Eu -> Mensagens -> Festa ->
 * Planeta) antes de sair. A pilha de camadas (backStack.ts) continua
 * dona do histórico do navegador; este módulo só decide QUAL aba o
 * handler da camada "aba" mostra.
 *
 * Regras:
 * - Visitar a aba atual de novo não duplica entrada.
 * - Voltar consome a entrada: a aba anterior vira atual e a que saiu
 *   não volta por "avançar" (avançar nunca reabre tela fechada).
 * - Pilha com teto: as entradas mais antigas caem, a atual fica.
 * - Direção da transição: toque segue a ordem da barra; voltar é
 *   sempre o gesto inverso (conteúdo entra pela esquerda).
 */

export type TabDirection = 'forward' | 'back' | 'none';

/** Ordem oficial da barra inferior (Planeta, Festa, Momentos, Mensagens, Eu). */
export const TAB_ORDER = ['planeta', 'festa', 'momento', 'mensagem', 'eu'] as const;

export type TabHistoryId = (typeof TAB_ORDER)[number];

const MAX_ENTRIES = 12;

export class TabHistory {
  private stack: TabHistoryId[];

  constructor(initial: TabHistoryId = 'planeta') {
    this.stack = [initial];
  }

  get current(): TabHistoryId {
    return this.stack[this.stack.length - 1];
  }

  /** Há aba anterior para o voltar consumir? */
  get canGoBack(): boolean {
    return this.stack.length > 1;
  }

  get depth(): number {
    return this.stack.length;
  }

  snapshot(): TabHistoryId[] {
    return [...this.stack];
  }

  /** Registra a visita a uma aba. Retorna a direção da transição. */
  visit(tab: TabHistoryId): TabDirection {
    if (tab === this.current) return 'none';
    const direction = tabDirection(this.current, tab);
    // Planeta é a raiz: tocar nele manualmente limpa a cadeia — o
    // próximo voltar sai, em vez de ressuscitar a aba anterior.
    if (tab === 'planeta') {
      this.stack = ['planeta'];
      return direction;
    }
    this.stack.push(tab);
    if (this.stack.length > MAX_ENTRIES) {
      // Mantém a atual e as visitas mais recentes.
      this.stack = this.stack.slice(this.stack.length - MAX_ENTRIES);
    }
    return direction;
  }

  /**
   * Consome um voltar: devolve a aba anterior (que vira atual) ou
   * null na raiz — aí quem decide sair é a pilha de camadas/shell.
   */
  back(): TabHistoryId | null {
    if (!this.canGoBack) return null;
    this.stack.pop();
    return this.current;
  }

  /** Recomeça da raiz (login, logout, conta trocada). */
  reset(tab: TabHistoryId = 'planeta'): void {
    this.stack = [tab];
  }
}

/** Direção do toque pela ordem da barra: direita avança, esquerda volta. */
export function tabDirection(from: TabHistoryId, to: TabHistoryId): TabDirection {
  const a = TAB_ORDER.indexOf(from);
  const b = TAB_ORDER.indexOf(to);
  if (a === b) return 'none';
  return b > a ? 'forward' : 'back';
}
