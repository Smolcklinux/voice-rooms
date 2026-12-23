/**
 * Toast profissional do Fallou — fundação única (2026-12-19).
 *
 * Antes: ~18 renders locais de pílula branca, cada tela com seu timer de
 * 2,6s, sem tipo/fila/dedupe/ação/fechar/pausa e z-index espalhado
 * (50–96) colidindo com barra inferior, combo, vídeo e balão.
 *
 * Agora: um store só (este arquivo, lógica pura e testável sem React) e
 * um viewport só (src/components/ToastViewport.tsx, montado no main.tsx).
 * O `useToast()` antigo continua existindo como shim compatível: as
 * centenas de chamadas `showToast(msg)` caem aqui sem mudar de texto,
 * condição ou regra — legado sem `kind` é `info`, nunca inferido por
 * regex do texto (erro nunca vira sucesso por adivinhação).
 *
 * Comportamento:
 * - 1 visível por vez, fila de espera com no máximo 3;
 * - prioridade erro > aviso > sucesso/info/pendente na fila; erro novo
 *   preempta sucesso/info já lido (≥600ms na tela), que volta para a
 *   frente da fila com o tempo restante preservado — nunca preempta
 *   pendente, persistente ou toast com ação;
 * - dedupe por kind+mensagem+detalhe (ou dedupeKey): repetição vira
 *   contador ×N e renova o tempo com teto, sem empilhar cópias;
 * - duração por tipo e tamanho do texto (ver toastDurationMs);
 * - pausa com restante mínimo ao retomar (hover/foco/toque segurado/
 *   aba oculta/vídeo em tela cheia seguram o relógio). Motivo de
 *   interação (hover/foco/toque/ação) pertence ao toast visível que o
 *   criou e é limpo ao dispensar/promover/segurar/desmontar — mouseleave,
 *   blur e pointerup nem sempre disparam quando o elemento sai da tela,
 *   e motivo preso nunca pode travar o relógio do próximo toast (ele
 *   sempre expira). Só aba oculta e vídeo são motivos globais;
 * - ação opcional só com handler real: se o handler devolver `false`
 *   ou rejeitar, o toast fica (dá para tentar de novo); sucesso fecha.
 *   Nada de "Desfazer" decorativo — quem chama passa o handler de verdade;
 * - anúncio para leitor de tela separado do visual (live regions
 *   persistentes no viewport), com prefixo do tipo; erro é assertive,
 *   o resto é polite. Foco nunca é roubado pelo toast.
 */

import { captureToastError } from './errorMonitoring/monitor.ts';

export type ToastKind = 'success' | 'error' | 'warning' | 'info' | 'pending';

export interface ToastAction {
  label: string;
  /** Handler real e idempotente. `false`/rejeição mantém o toast aberto. */
  onAction: () => boolean | void | Promise<boolean | void>;
}

export interface ToastOptions {
  kind?: ToastKind;
  /** Segunda linha opcional (detalhe). A mensagem principal é o título. */
  detail?: string;
  /** Sobrescreve a duração calculada. Ignorado se `persistent`. */
  durationMs?: number;
  /** Não some sozinho: só fecha no X, na ação ou via dismiss/update. */
  persistent?: boolean;
  action?: ToastAction;
  /** Chave de dedupe explícita (padrão: kind+mensagem+detalhe). */
  dedupeKey?: string;
  /**
   * Dedupe reanuncia para o leitor de tela. Só para repetição causada
   * por ação direta da pessoa (ex.: tocou de novo e falhou de novo);
   * repetição automática não passa isto e não vira spam de anúncio —
   * só o contador ×N sobe.
   */
  reannounceOnDedupe?: boolean;
}

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  detail?: string;
  count: number;
  action?: ToastAction;
  persistent: boolean;
  /** Duração resolvida; `null` = persistente (sem relógio). */
  durationMs: number | null;
}

export interface ToastAnnouncement {
  seq: number;
  politeness: 'polite' | 'assertive';
  text: string;
}

export interface ToastSnapshot {
  current: ToastItem | null;
  queued: number;
  announcement: ToastAnnouncement | null;
  /** Segurado (ex.: vídeo de presente em tela cheia): nem mostra nem anuncia. */
  held: boolean;
}

export const TOAST_QUEUE_MAX = 3;
/** Ao retomar de uma pausa, nunca restam menos que isto para ler. */
export const TOAST_MIN_RESUME_MS = 1400;
/** Erro só preempta o que já ficou pelo menos isto na tela. */
export const TOAST_PREEMPT_MIN_AGE_MS = 600;

const BASE_DURATION_MS: Record<ToastKind, number> = {
  success: 4000,
  info: 4000,
  warning: 5200,
  error: 6400,
  pending: 0, // pendente é persistente por padrão (ver abaixo)
};

export function toastPriority(kind: ToastKind): number {
  if (kind === 'error') return 3;
  if (kind === 'warning') return 2;
  return 1;
}

/**
 * Duração honesta por tipo e tamanho: texto longo ganha tempo de leitura
 * (erro nunca é cortado antes de dar para ler), toast com ação ganha
 * tempo de decidir. `null` = persistente.
 */
export function toastDurationMs(
  kind: ToastKind,
  message: string,
  detail: string | undefined,
  opts: Pick<ToastOptions, 'durationMs' | 'persistent' | 'action'> = {},
): number | null {
  if (opts.persistent) return null;
  if (kind === 'pending' && opts.durationMs === undefined) return null;
  if (opts.durationMs !== undefined) return Math.max(1200, opts.durationMs);
  const chars = message.length + (detail?.length ?? 0);
  const extra = Math.min(4200, Math.max(0, chars - 60) * 45);
  let ms = BASE_DURATION_MS[kind] + extra;
  if (opts.action) ms = Math.max(ms, 9000);
  return ms;
}

const KIND_PREFIX: Record<ToastKind, string> = {
  success: 'Sucesso',
  error: 'Erro',
  warning: 'Aviso',
  info: 'Informação',
  pending: 'Aguarde',
};

export function toastAnnouncementText(
  item: Pick<ToastItem, 'kind' | 'message' | 'detail'> & { count?: number },
): string {
  const base = `${KIND_PREFIX[item.kind]}: ${item.message}`;
  const withDetail = item.detail ? `${base} ${item.detail}` : base;
  return item.count && item.count > 1 ? `${withDetail} Repetido ${item.count} vezes.` : withDetail;
}

interface Entry {
  item: ToastItem;
  dedupeKey: string;
  remainingMs: number | null;
  deadline: number | null;
  shownAt: number;
  actionRunning: boolean;
  /** Mudou (update/dedupe direto) enquanto segurado: anuncia ao soltar. */
  announcePending: boolean;
}

/** Motivos globais: valem mesmo sem toast visível e sobrevivem à troca. */
const GLOBAL_PAUSE_REASONS = new Set(['held', 'hidden']);

export interface ToastStoreDeps {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class ToastStore {
  private current: Entry | null = null;
  private queue: Entry[] = [];
  private listeners = new Set<() => void>();
  private snapshot: ToastSnapshot = { current: null, queued: 0, announcement: null, held: false };
  private announcement: ToastAnnouncement | null = null;
  private announcementSeq = 0;
  /** Motivo → id do toast dono (null = global: aba oculta/vídeo). */
  private pauseReasons = new Map<string, string | null>();
  private held = false;
  private timer: unknown = null;
  private nextId = 1;

  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(deps: ToastStoreDeps = {}) {
    this.now = deps.now ?? (() => Date.now());
    this.setTimer = deps.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => window.clearTimeout(h as number));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ToastSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = {
      current: this.current ? { ...this.current.item } : null,
      queued: this.queue.length,
      announcement: this.announcement,
      held: this.held,
    };
    for (const listener of this.listeners) listener();
  }

  private announce(entry: Entry): void {
    entry.announcePending = false;
    this.announcementSeq += 1;
    this.announcement = {
      seq: this.announcementSeq,
      politeness: entry.item.kind === 'error' ? 'assertive' : 'polite',
      text: toastAnnouncementText(entry.item),
    };
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }

  /** (Re)arma o relógio do toast visível, se ele tiver relógio e não estiver pausado. */
  private armTimer(): void {
    this.stopTimer();
    const entry = this.current;
    if (!entry || entry.remainingMs === null || this.pauseReasons.size > 0) {
      if (entry) entry.deadline = null;
      return;
    }
    entry.deadline = this.now() + entry.remainingMs;
    const id = entry.item.id;
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (this.current?.item.id === id) this.dismiss(id);
    }, entry.remainingMs);
  }

  /**
   * Limpa motivos de interação (hover/foco/toque/ação). Eles pertencem
   * ao elemento que saiu da tela; mouseleave/blur/pointerup podem nunca
   * disparar no unmount/troca, e motivo preso travaria o próximo toast
   * para sempre. Motivos globais (aba oculta/vídeo) ficam.
   */
  private dropInteractionPauses(): boolean {
    let dropped = false;
    for (const [reason, owner] of this.pauseReasons) {
      if (owner !== null) {
        this.pauseReasons.delete(reason);
        dropped = true;
      }
    }
    return dropped;
  }

  /**
   * Viewport desmontou ou a janela perdeu o foco: nenhum hover/foco/
   * toque continua existindo, então o relógio volta a andar e o toast
   * expira em vez de ficar preso pausado.
   */
  clearInteractionPauses(): void {
    if (this.dropInteractionPauses()) this.armTimer();
  }

  private promote(entry: Entry): void {
    // Toast novo nasce sem pausa de interação do anterior: se o cursor/
    // foco/toque ainda estiver sobre ele, o viewport pausa de novo pelo
    // elemento novo; se não estiver, ele expira normalmente.
    this.dropInteractionPauses();
    this.current = entry;
    entry.shownAt = this.now();
    // remainingMs já nasce com a duração e é preservado se o toast foi
    // preemptado e voltou da fila — promover não renova o relógio.
    this.announce(entry);
    this.armTimer();
  }

  private promoteNext(): void {
    if (this.current || this.held) return;
    const next = this.queue.shift();
    if (next) this.promote(next);
  }

  show(message: string, opts: ToastOptions = {}): string {
    const text = message.trim();
    if (!text) return '';
    const kind = opts.kind ?? 'info';
    // Diagnóstico zero-mensagem: conta só o tipo, nunca o texto.
    if (kind === 'error') captureToastError();
    const dedupeKey = opts.dedupeKey ?? `${kind}|${text}|${opts.detail ?? ''}`;

    // Dedupe: repetição do mesmo aviso vira contador, não cópia nova.
    const existing =
      (this.current?.dedupeKey === dedupeKey ? this.current : undefined) ??
      this.queue.find((e) => e.dedupeKey === dedupeKey);
    if (existing) {
      existing.item = { ...existing.item, count: existing.item.count + 1 };
      if (existing === this.current && existing.remainingMs !== null && existing.item.durationMs !== null) {
        const refreshed = Math.min(existing.item.durationMs, 3000);
        const left = existing.deadline !== null ? existing.deadline - this.now() : existing.remainingMs;
        existing.remainingMs = Math.max(left, refreshed);
        this.armTimer();
      }
      // Reanúncio só quando quem chama declara ação direta da pessoa;
      // repetição automática só sobe o contador, sem spam no leitor.
      // Durante vídeo segurado, o anúncio espera o vídeo soltar.
      if (opts.reannounceOnDedupe && existing === this.current) {
        if (this.held) existing.announcePending = true;
        else this.announce(existing);
      }
      this.emit();
      return existing.item.id;
    }

    const durationMs = toastDurationMs(kind, text, opts.detail, opts);
    const entry: Entry = {
      item: {
        id: `toast-${this.nextId++}`,
        kind,
        message: text,
        detail: opts.detail,
        count: 1,
        action: opts.action,
        persistent: durationMs === null,
        durationMs,
      },
      dedupeKey,
      remainingMs: durationMs,
      deadline: null,
      shownAt: 0,
      actionRunning: false,
      announcePending: false,
    };

    if (!this.current && !this.held) {
      this.promote(entry);
      this.emit();
      return entry.item.id;
    }

    // Erro preempta sucesso/info já lido; o preemptado volta à fila
    // com o tempo restante (mínimo de leitura garantido na volta).
    const cur = this.current;
    if (
      kind === 'error' &&
      !this.held && // durante vídeo nada promove nem anuncia por cima
      cur &&
      (cur.item.kind === 'success' || cur.item.kind === 'info') &&
      !cur.item.action &&
      !cur.item.persistent &&
      this.now() - cur.shownAt >= TOAST_PREEMPT_MIN_AGE_MS
    ) {
      const left = cur.deadline !== null ? cur.deadline - this.now() : (cur.remainingMs ?? 0);
      cur.remainingMs = Math.max(left, TOAST_MIN_RESUME_MS);
      cur.deadline = null;
      this.queue.unshift(cur);
      this.trimQueue();
      this.promote(entry);
      this.emit();
      return entry.item.id;
    }

    // Fila por prioridade, FIFO dentro da mesma prioridade.
    const prio = toastPriority(kind);
    const at = this.queue.findIndex((e) => toastPriority(e.item.kind) < prio);
    if (at === -1) this.queue.push(entry);
    else this.queue.splice(at, 0, entry);
    const dropped = this.trimQueue();
    this.emit();
    return dropped === entry ? '' : entry.item.id;
  }

  /** Fila de espera com no máximo TOAST_QUEUE_MAX: sai o de menor prioridade, mais antigo. */
  private trimQueue(): Entry | null {
    let dropped: Entry | null = null;
    while (this.queue.length > TOAST_QUEUE_MAX) {
      let worst = 0;
      for (let i = 1; i < this.queue.length; i++) {
        if (toastPriority(this.queue[i].item.kind) <= toastPriority(this.queue[worst].item.kind)) {
          worst = i;
        }
      }
      dropped = this.queue.splice(worst, 1)[0];
    }
    return dropped;
  }

  /**
   * Atualiza um toast existente (ex.: pendente → sucesso/erro quando a
   * operação confirma). Recalcula duração e reanuncia se estiver visível.
   */
  update(id: string, message: string, opts: ToastOptions = {}): boolean {
    const entry =
      this.current?.item.id === id ? this.current : this.queue.find((e) => e.item.id === id);
    const text = message.trim();
    if (!entry || !text) return false;
    const kind = opts.kind ?? entry.item.kind;
    if (kind === 'error') captureToastError(true);
    const detail = opts.detail;
    const durationMs = toastDurationMs(kind, text, detail, opts);
    entry.item = {
      ...entry.item,
      kind,
      message: text,
      detail,
      action: opts.action,
      persistent: durationMs === null,
      durationMs,
    };
    entry.dedupeKey = opts.dedupeKey ?? `${kind}|${text}|${detail ?? ''}`;
    entry.remainingMs = durationMs;
    if (entry === this.current) {
      entry.shownAt = this.now();
      // Segurado pelo vídeo: o texto novo só é anunciado quando o
      // toast voltar a aparecer — nunca antes de mostrar.
      if (this.held) entry.announcePending = true;
      else this.announce(entry);
      this.armTimer();
    }
    this.emit();
    return true;
  }

  dismiss(id?: string): void {
    if (id === undefined || this.current?.item.id === id) {
      if (!this.current) return;
      this.stopTimer();
      this.current = null;
      // Fechar com hover/foco/toque ativo (X, Esc, swipe, ação, timer):
      // o elemento sai e os eventos de saída podem nunca vir — limpa
      // os motivos para o próximo toast (ou o futuro) não nascer preso.
      this.dropInteractionPauses();
      this.promoteNext();
      this.emit();
      return;
    }
    const before = this.queue.length;
    this.queue = this.queue.filter((e) => e.item.id !== id);
    if (this.queue.length !== before) this.emit();
  }

  clear(): void {
    this.stopTimer();
    this.current = null;
    this.queue = [];
    this.dropInteractionPauses();
    this.emit();
  }

  /**
   * Roda a ação do toast visível. O relógio pausa durante a ação;
   * handler que devolve `false` ou rejeita mantém o toast (com tempo
   * mínimo para tentar de novo), sucesso fecha. Clique duplo não roda
   * duas vezes.
   */
  async runAction(id: string): Promise<boolean> {
    const entry = this.current;
    if (!entry || entry.item.id !== id || !entry.item.action || entry.actionRunning) return false;
    entry.actionRunning = true;
    this.pause('action', id);
    try {
      const result = await entry.item.action.onAction();
      entry.actionRunning = false;
      // Resume com dono: se este toast foi dispensado durante a ação e
      // outro já está rodando a dele, não solta a pausa do outro.
      this.resume('action', id);
      if (result === false) {
        this.ensureMinRemaining(id, 2500);
        return false;
      }
      if (this.current?.item.id === id) this.dismiss(id);
      return true;
    } catch {
      entry.actionRunning = false;
      this.resume('action', id);
      this.ensureMinRemaining(id, 2500);
      return false;
    }
  }

  private ensureMinRemaining(id: string, ms: number): void {
    const entry = this.current;
    if (!entry || entry.item.id !== id || entry.remainingMs === null) return;
    const left = entry.deadline !== null ? entry.deadline - this.now() : entry.remainingMs;
    if (left < ms) {
      entry.remainingMs = ms;
      this.armTimer();
    }
  }

  /**
   * Pausa o relógio (hover, foco dentro, toque segurado, aba oculta…).
   * Motivo de interação pertence ao toast visível (`toastId` quando o
   * viewport sabe qual elemento é; sem toast visível, é ignorado em
   * vez de prender o próximo). Aba oculta/vídeo são globais.
   */
  pause(reason: string, toastId?: string): void {
    if (this.pauseReasons.has(reason)) return;
    let owner: string | null;
    if (GLOBAL_PAUSE_REASONS.has(reason)) {
      owner = null;
    } else {
      if (!this.current) return;
      if (toastId !== undefined && toastId !== this.current.item.id) return;
      owner = this.current.item.id;
    }
    const wasRunning = this.pauseReasons.size === 0;
    this.pauseReasons.set(reason, owner);
    const entry = this.current;
    if (wasRunning && entry && entry.deadline !== null) {
      entry.remainingMs = Math.max(0, entry.deadline - this.now());
      entry.deadline = null;
      this.stopTimer();
    }
  }

  resume(reason: string, toastId?: string): void {
    const owner = this.pauseReasons.get(reason);
    if (owner === undefined) return;
    // Saída tardia de um elemento já trocado não solta a pausa que o
    // toast novo criou com o mesmo nome de motivo.
    if (toastId !== undefined && owner !== null && owner !== toastId) return;
    this.pauseReasons.delete(reason);
    if (this.pauseReasons.size > 0) return;
    const entry = this.current;
    if (entry && entry.remainingMs !== null) {
      entry.remainingMs = Math.max(entry.remainingMs, TOAST_MIN_RESUME_MS);
    }
    this.armTimer();
  }

  /**
   * Segura tudo (vídeo de presente em tela cheia limpa: nada na frente).
   * O visível pausa e some; novos esperam na fila sem anunciar. Ao
   * soltar, volta com tempo mínimo de leitura.
   */
  setHeld(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    if (held) {
      this.pause('held');
      // O elemento some da tela: hover/foco/toque dele não existem
      // mais e os eventos de saída podem nunca vir. Limpa agora para
      // o toast expirar normalmente quando o vídeo soltar.
      this.dropInteractionPauses();
    } else {
      this.resume('held');
      // Update/dedupe direto durante o vídeo: anuncia agora, junto
      // com a volta do toast à tela — nunca antes de mostrar.
      if (this.current?.announcePending) this.announce(this.current);
      this.promoteNext();
    }
    this.emit();
  }
}

/** Store único do app. */
export const toastStore = new ToastStore();

/** API direta para código novo (e para quem não está num componente). */
export const toast = {
  show: (message: string, opts?: ToastOptions) => toastStore.show(message, opts),
  success: (message: string, opts?: Omit<ToastOptions, 'kind'>) =>
    toastStore.show(message, { ...opts, kind: 'success' }),
  error: (message: string, opts?: Omit<ToastOptions, 'kind'>) =>
    toastStore.show(message, { ...opts, kind: 'error' }),
  warning: (message: string, opts?: Omit<ToastOptions, 'kind'>) =>
    toastStore.show(message, { ...opts, kind: 'warning' }),
  info: (message: string, opts?: Omit<ToastOptions, 'kind'>) =>
    toastStore.show(message, { ...opts, kind: 'info' }),
  /** Pendente honesto: fica até update/dismiss — nunca finge que terminou. */
  pending: (message: string, opts?: Omit<ToastOptions, 'kind'>) =>
    toastStore.show(message, { ...opts, kind: 'pending' }),
  update: (id: string, message: string, opts?: ToastOptions) => toastStore.update(id, message, opts),
  dismiss: (id?: string) => toastStore.dismiss(id),
};
