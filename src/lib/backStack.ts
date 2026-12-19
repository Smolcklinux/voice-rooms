/**
 * Pilha única do botão/gesto "voltar" do Fallou.
 *
 * Antes desta pilha, a navegação era só estado React sobre UMA entrada
 * de histórico: apertar voltar no celular saía do navegador de qualquer
 * tela (conversa, sala, loja...). Só o painel /pn empilhava uma entrada
 * própria, com furos (o X do cabeçalho não consumia a entrada, as
 * subvisões não tinham entrada e fechar pelo X deixava entrada morta).
 *
 * Regras (matriz do validador, 2026-12-16):
 * - Pilha única LIFO, um dono só do histórico: este módulo. Nenhum
 *   componente chama pushState/popstate por conta própria (o /pn entra
 *   na pilha comum, sem duplicar).
 * - Cada camada aberta (conversa, sala, perfil, painel, folha, modal,
 *   passo de fluxo) registra um handler; voltar fecha SÓ a camada do
 *   topo e retorna à tela anterior.
 * - Fechar pelo X/botão em tela desregistra a camada: a entrada do
 *   histórico é consumida sem sobrar "voltar morto" (ver sentinela).
 * - Raiz é o Planeta: voltar nele sai do app. Outra aba raiz volta ao
 *   Planeta antes de sair. Sub-aba e filtro NÃO empilham; passo de
 *   fluxo (cadastro, teste do pet, envio do /pn) empilha.
 * - Modal destrutivo: voltar = cancelar, nunca confirmar.
 *
 * Como a sentinela funciona no navegador:
 * Enquanto há camada aberta, mantemos UMA entrada sentinela no topo do
 * histórico. Voltar atravessa a sentinela, o popstate fecha a camada do
 * topo e, se ainda houver camada, empurramos a sentinela de novo. Se a
 * camada foi fechada pelo X, a sentinela continua lá: o próximo voltar
 * cai nela com a pilha vazia e nós atravessamos mais uma vez na hora —
 * para a pessoa é um toque só, saindo da raiz, sem voltar morto.
 * Avançar para dentro da sentinela (pilha vazia) volta silenciosamente
 * para a raiz: avançar nunca reabre tela fechada. Recarregar em cima da
 * sentinela normaliza a entrada como raiz na abertura (installBackStack
 * no main), e entradas mortas de versões antigas (ex.: fallouAdminPanel)
 * são consumidas pela mesma regra da pilha vazia.
 *
 * APK Android: o botão físico/gesto do sistema chama a MESMA pilha via
 * consumeBackPress() (ex.: Capacitor App.addListener('backButton')).
 * Retornou true = uma camada fechou (ou vetou); false = está na raiz e
 * o shell pode sair/minimizar. Nenhuma tela precisa mudar para o APK.
 */

/**
 * Handler de uma camada.
 * - void: fechou, camada sai da pilha.
 * - false: veta o fechamento (a camada fica).
 * - true: consumiu um passo mas a camada continua (ex.: cadeia de
 *   abas — cada voltar desce um degrau e a camada segue registrada
 *   até o React desregistrar ao chegar na raiz).
 */
export type BackHandler = () => boolean | void;

/**
 * Prioridade só desempata o que a ordem de abertura não resolve:
 * aba raiz fica embaixo de tudo e a sala embaixo das folhas dela;
 * modal de confirmação fica por cima.
 * No resto vale LIFO puro pela ordem em que a camada abriu.
 */
export const BACK_PRIORITY = {
  tab: 0,
  room: 10,
  screen: 20,
  step: 25,
  sheet: 30,
  modal: 40,
  overlay: 50,
} as const;

interface BackEntry {
  id: number;
  handler: BackHandler;
  priority: number;
  seq: number;
  label: string;
  /** Aba ativa quando a camada abriu (keep-alive: aba escondida suspende). */
  scope: string | null;
}

/**
 * Adaptador de histórico: o navegador de verdade ou um fake nos testes.
 * A pilha não conhece window — quem conhece é o adaptador.
 */
export interface HistoryAdapter {
  /** Empurra a entrada sentinela no topo do histórico. */
  pushSentinel(): void;
  /** Atravessa uma entrada para trás (sair, na raiz). */
  goBack(): void;
  /** Marca a entrada atual como raiz do app (abertura/recarregar). */
  normalizeRoot(): void;
  /** Escuta travessias; informa se o destino é a sentinela. */
  onPop(cb: (destinationIsSentinel: boolean) => void): () => void;
}

export class BackStack {
  private entries: BackEntry[] = [];
  private seq = 0;
  private nextId = 1;
  /** A entrada atual do histórico é a nossa sentinela. */
  private sentinelArmed = false;
  /**
   * Voltando da sentinela para a raiz por causa de um avançar: a
   * travessia seguinte é nossa, não um voltar da pessoa — não pode
   * cair na regra de consumir entrada e sair do app.
   */
  private returningFromForward = false;
  private installed = false;
  private adapter: HistoryAdapter;
  /** Aba visível agora; camada de outra aba fica suspensa (keep-alive). */
  private activeScope: string | null = null;

  /** Troca a aba visível: camadas das outras abas não roubam o voltar. */
  setActiveScope(scope: string | null): void {
    this.activeScope = scope;
  }

  constructor(adapter: HistoryAdapter) {
    this.adapter = adapter;
  }

  /** Liga o popstate e normaliza a raiz. Idempotente. */
  install(): void {
    if (this.installed) return;
    this.installed = true;
    this.adapter.normalizeRoot();
    this.adapter.onPop((isSentinel) => this.handlePop(isSentinel));
  }

  /**
   * Registra uma camada aberta. Devolve a função de desregistrar —
   * chamar ao fechar pelo X/botão em tela (consome a entrada: nenhum
   * voltar morto sobra, ver cabeçalho do módulo).
   */
  register(handler: BackHandler, priority: number = BACK_PRIORITY.screen, label = ''): () => void {
    this.install();
    const entry: BackEntry = {
      id: this.nextId++,
      handler,
      priority,
      seq: ++this.seq,
      label,
      // A camada da aba em si é global: vale em qualquer aba visível.
      scope: priority === BACK_PRIORITY.tab ? null : this.activeScope,
    };
    this.entries.push(entry);
    this.ensureSentinel();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.entries = this.entries.filter((e) => e.id !== entry.id);
      // Não mexemos no histórico aqui: se a pilha esvaziou, a sentinela
      // fica armada e o próximo voltar a consome saindo da raiz num
      // toque só. Se ainda há camada, a sentinela já está no lugar.
    };
  }

  /** Quantas camadas estão abertas (testes/diagnóstico). */
  get depth(): number {
    return this.entries.length;
  }

  /** Rótulos das camadas, da base ao topo (testes/diagnóstico). */
  snapshot(): string[] {
    return [...this.entries]
      .sort((a, b) => a.priority - b.priority || a.seq - b.seq)
      .map((e) => e.label || `#${e.id}`);
  }

  /**
   * Um toque de voltar vindo de fora do histórico (botão físico/gesto
   * do APK). true = consumido por uma camada; false = raiz, pode sair.
   */
  consumeBackPress(): boolean {
    const top = this.top();
    if (!top) return false;
    this.entries = this.entries.filter((e) => e.id !== top.id);
    const result = this.runHandler(top);
    if (result === false || result === true) {
      // Veto ou passo consumido com camada persistente: fica na pilha.
      this.entries.push(top);
    }
    return true;
  }

  /** Camadas que podem responder ao voltar agora (aba visível ou globais). */
  private visibleEntries(): BackEntry[] {
    if (this.activeScope === null) return this.entries;
    return this.entries.filter((e) => e.scope === null || e.scope === this.activeScope);
  }

  private top(): BackEntry | null {
    let best: BackEntry | null = null;
    for (const e of this.visibleEntries()) {
      if (
        !best ||
        e.priority > best.priority ||
        (e.priority === best.priority && e.seq > best.seq)
      ) {
        best = e;
      }
    }
    return best;
  }

  private ensureSentinel(): void {
    if (this.sentinelArmed) return;
    this.adapter.pushSentinel();
    this.sentinelArmed = true;
  }

  private runHandler(entry: BackEntry): boolean | void {
    try {
      return entry.handler();
    } catch (err) {
      // Handler quebrado não pode prender a pessoa na tela: a camada
      // conta como fechada e o próximo voltar segue a pilha.
      console.error(`[fallou:voltar] handler "${entry.label}" falhou`, err);
      return undefined;
    }
  }

  private handlePop(destinationIsSentinel: boolean): void {
    if (destinationIsSentinel) {
      // Avançar para dentro da sentinela. Com camada aberta, ela volta
      // a ser a entrada atual; sem camada, avançar não reabre nada —
      // retorna silenciosamente para a raiz.
      if (this.visibleEntries().length === 0) {
        this.sentinelArmed = false;
        this.returningFromForward = true;
        this.adapter.goBack();
      } else {
        this.sentinelArmed = true;
      }
      return;
    }
    // Travessia para trás: saímos da sentinela (ou de uma entrada
    // morta/raiz repetida de recarregar ou de versão antiga).
    this.sentinelArmed = false;
    if (this.returningFromForward) {
      this.returningFromForward = false;
      // Só engole a travessia se nada abriu no meio-tempo; com camada
      // aberta, ela conta como um voltar normal.
      if (this.visibleEntries().length === 0) return;
    }
    if (this.visibleEntries().length === 0) {
      // Raiz: consome esta entrada e sai de verdade num toque só.
      this.adapter.goBack();
      return;
    }
    const top = this.top() as BackEntry;
    this.entries = this.entries.filter((e) => e.id !== top.id);
    const result = this.runHandler(top);
    if (result === false || result === true) {
      this.entries.push(top);
    }
    // Ainda há camada aberta: rearma a sentinela para o próximo voltar.
    // Pilha vazia: já estamos na entrada raiz — o próximo voltar sai
    // direto, sem sentinela no caminho.
    if (this.visibleEntries().length > 0) this.ensureSentinel();
  }
}

/* ---------------- adaptador do navegador ---------------- */

const MARKER = 'fallouBack';

function markerOf(state: unknown): string | null {
  if (state && typeof state === 'object') {
    const value = (state as Record<string, unknown>)[MARKER];
    if (typeof value === 'string') return value;
    // Entrada morta do painel /pn de versão antiga: trata como raiz
    // repetida, consumida pela regra da pilha vazia.
    if ((state as Record<string, unknown>).fallouAdminPanel) return 'root';
  }
  return null;
}

function browserAdapter(): HistoryAdapter {
  return {
    pushSentinel() {
      const state =
        window.history.state && typeof window.history.state === 'object'
          ? { ...(window.history.state as Record<string, unknown>) }
          : {};
      state[MARKER] = 'sentinel';
      // Sem URL: mantém caminho e parâmetros (?sala, ?convite, OAuth).
      window.history.pushState(state, '');
    },
    goBack() {
      window.history.back();
    },
    normalizeRoot() {
      // Recarregar em cima da sentinela (ou da entrada morta do /pn):
      // esta entrada vira a raiz; o voltar seguinte consome a entrada
      // anterior pela regra da pilha vazia e sai num toque.
      if (markerOf(window.history.state) === 'root') return;
      const state =
        window.history.state && typeof window.history.state === 'object'
          ? { ...(window.history.state as Record<string, unknown>) }
          : {};
      delete state.fallouAdminPanel;
      state[MARKER] = 'root';
      window.history.replaceState(state, '');
    },
    onPop(cb) {
      const listener = (event: PopStateEvent) => {
        cb(markerOf(event.state) === 'sentinel');
      };
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    },
  };
}

let browserStack: BackStack | null = null;

/** A pilha única do app no navegador (criada sob demanda). */
export function appBackStack(): BackStack {
  browserStack ??= new BackStack(browserAdapter());
  return browserStack;
}

/**
 * Liga a pilha na abertura do app (main.tsx): normaliza recarregar em
 * cima da sentinela/entrada morta antes de qualquer camada abrir.
 */
export function installBackStack(): void {
  if (typeof window === 'undefined') return;
  appBackStack().install();
}

/**
 * Porta do APK: botão físico/gesto chama aqui; false = raiz, o shell
 * decide sair/minimizar. No navegador quem chama é o popstate.
 */
export function consumeBackPress(): boolean {
  if (typeof window === 'undefined') return false;
  return appBackStack().consumeBackPress();
}
