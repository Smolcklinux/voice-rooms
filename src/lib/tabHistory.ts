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
 * - A cadeia sobrevive a recarregar/atualizar o app na mesma sessão
 *   do navegador (sessionStorage): sem isso, um reload no meio do
 *   caminho — inclusive o reload automático de versão nova —
 *   colapsava a cadeia para [planeta, aba atual] e o voltar do Eu
 *   caía direto no Planeta, pulando Mensagens/Festa (smoke
 *   2026-12-19). Login/logout limpa (reset).
 */

export type TabDirection = 'forward' | 'back' | 'none';

/** Ordem oficial da barra inferior (Planeta, Festa, Momentos, Mensagens, Eu). */
export const TAB_ORDER = ['planeta', 'festa', 'momento', 'mensagem', 'eu'] as const;

export type TabHistoryId = (typeof TAB_ORDER)[number];

const MAX_ENTRIES = 12;

/** Onde a cadeia mora entre reloads da mesma sessão (sessionStorage). */
export interface TabHistoryStorage {
  read(): string | null;
  write(value: string): void;
  clear(): void;
}

function isTabId(value: unknown): value is TabHistoryId {
  return typeof value === 'string' && (TAB_ORDER as readonly string[]).includes(value);
}

/** Valida a cadeia gravada: só abas oficiais, sem repetir vizinha, com teto. */
function parseStack(raw: string | null): TabHistoryId[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const stack: TabHistoryId[] = [];
    for (const item of parsed) {
      if (!isTabId(item)) return null;
      if (stack[stack.length - 1] !== item) stack.push(item);
    }
    if (stack.length === 0) return null;
    // Cadeia terminando na raiz não ressuscita passado; sem raiz,
    // a raiz entra embaixo para o último voltar cair no Planeta.
    if (stack[stack.length - 1] === 'planeta') return ['planeta'];
    if (stack[0] !== 'planeta') stack.unshift('planeta');
    return stack.slice(-MAX_ENTRIES);
  } catch {
    return null;
  }
}

export class TabHistory {
  private stack: TabHistoryId[];
  private storage: TabHistoryStorage | null;

  constructor(initial: TabHistoryId = 'planeta', storage: TabHistoryStorage | null = null) {
    this.storage = storage;
    // Recarregar/atualizar na mesma sessão restaura a cadeia e a aba
    // atual: o voltar continua descendo degrau a degrau.
    this.stack = parseStack(storage?.read() ?? null) ?? [initial];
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

  private persist(): void {
    try {
      this.storage?.write(JSON.stringify(this.stack));
    } catch {
      // Storage cheio/bloqueado: a cadeia segue em memória nesta sessão.
    }
  }

  /** Registra a visita a uma aba. Retorna a direção da transição. */
  visit(tab: TabHistoryId): TabDirection {
    if (tab === this.current) return 'none';
    const direction = tabDirection(this.current, tab);
    // Planeta é a raiz: tocar nele manualmente limpa a cadeia — o
    // próximo voltar sai, em vez de ressuscitar a aba anterior.
    if (tab === 'planeta') {
      this.stack = ['planeta'];
      this.persist();
      return direction;
    }
    this.stack.push(tab);
    if (this.stack.length > MAX_ENTRIES) {
      // Mantém a atual e as visitas mais recentes.
      this.stack = this.stack.slice(this.stack.length - MAX_ENTRIES);
    }
    this.persist();
    return direction;
  }

  /**
   * Consome um voltar: devolve a aba anterior (que vira atual) ou
   * null na raiz — aí quem decide sair é a pilha de camadas/shell.
   */
  back(): TabHistoryId | null {
    if (!this.canGoBack) return null;
    this.stack.pop();
    this.persist();
    return this.current;
  }

  /** Recomeça da raiz (login, logout, conta trocada). */
  reset(tab: TabHistoryId = 'planeta'): void {
    this.stack = [tab];
    try {
      this.storage?.clear();
    } catch {
      // idem persist: sem storage, a memória já foi limpa.
    }
  }
}

/** Direção do toque pela ordem da barra: direita avança, esquerda volta. */
export function tabDirection(from: TabHistoryId, to: TabHistoryId): TabDirection {
  const a = TAB_ORDER.indexOf(from);
  const b = TAB_ORDER.indexOf(to);
  if (a === b) return 'none';
  return b > a ? 'forward' : 'back';
}
