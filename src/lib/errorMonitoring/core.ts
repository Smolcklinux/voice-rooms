// Fallou — núcleo do monitoramento: dedupe, rate-limit, amostragem,
// fila offline limitada e o controlador testável (sem DOM/rede).
// monitor.ts é só a cola do navegador; aqui dá para provar em teste:
// PII envenenada não sai, opt-out = zero envio + fila apagada,
// dedupe/rate-limit seguram loop.
import {
  buildScrubbedEvent,
  classifyCause,
  rescrubEvent,
  toWireEvent,
  type ClassifiedErrorInput,
  type ErrorKind,
  type ScrubbedErrorEvent,
  type WireErrorEvent,
} from './scrub.ts';

export interface MonitorLimits {
  dedupeWindowMs: number;
  maxDistinctPerSession: number;
  maxEventsPerMinute: number;
  maxEventsPerHour: number;
  /** Amostragem de REPETIÇÕES (0..1). Primeira ocorrência sempre vai. */
  repeatSampleRate: number;
  queueMaxEvents: number;
  queueMaxBytes: number;
  queueTtlMs: number;
}

export const DEFAULT_LIMITS: MonitorLimits = {
  dedupeWindowMs: 5 * 60_000,
  maxDistinctPerSession: 20,
  maxEventsPerMinute: 5,
  maxEventsPerHour: 30,
  repeatSampleRate: 1,
  queueMaxEvents: 20,
  queueMaxBytes: 32_768,
  queueTtlMs: 24 * 3600_000,
};

export type CaptureDecision =
  | { action: 'send'; event: ScrubbedErrorEvent }
  | { action: 'aggregate'; event: ScrubbedErrorEvent }
  | { action: 'drop'; reason: 'distinct-cap' | 'rate-limit' | 'sampled-out' };

export class DedupeGate {
  private seen = new Map<string, { event: ScrubbedErrorEvent; windowStart: number }>();
  private sendTimes: number[] = [];
  private limits: MonitorLimits;

  constructor(limits: MonitorLimits = DEFAULT_LIMITS) {
    this.limits = limits;
  }

  decide(event: ScrubbedErrorEvent, nowMs: number): CaptureDecision {
    const prior = this.seen.get(event.fingerprint);
    if (prior && nowMs - prior.windowStart < this.limits.dedupeWindowMs) {
      prior.event.count = Math.min(prior.event.count + 1, 1000);
      return { action: 'aggregate', event: prior.event };
    }
    if (!prior && this.seen.size >= this.limits.maxDistinctPerSession) {
      return { action: 'drop', reason: 'distinct-cap' };
    }
    if (prior && !this.sampledIn(event.fingerprint, nowMs)) {
      prior.windowStart = nowMs;
      prior.event = event;
      return { action: 'drop', reason: 'sampled-out' };
    }
    if (!this.takeRateToken(nowMs)) return { action: 'drop', reason: 'rate-limit' };
    this.seen.set(event.fingerprint, { event, windowStart: nowMs });
    return { action: 'send', event };
  }

  pendingAggregates(): ScrubbedErrorEvent[] {
    return [...this.seen.values()].map((s) => s.event).filter((e) => e.count > 1);
  }

  markAggregateSent(fingerprint: string, nowMs: number): void {
    const entry = this.seen.get(fingerprint);
    if (!entry) return;
    entry.event = { ...entry.event, count: 1 };
    entry.windowStart = nowMs;
  }

  clear(): void {
    this.seen.clear();
    this.sendTimes = [];
  }

  private sampledIn(fingerprint: string, nowMs: number): boolean {
    const rate = this.limits.repeatSampleRate;
    if (rate >= 1) return true;
    if (rate <= 0) return false;
    const hourBucket = Math.floor(nowMs / 3600_000);
    let h = 0;
    const input = `${fingerprint}:${hourBucket}`;
    for (let i = 0; i < input.length; i++) h = (Math.imul(h, 31) + input.charCodeAt(i)) >>> 0;
    return h / 0xffffffff < rate;
  }

  private takeRateToken(nowMs: number): boolean {
    this.sendTimes = this.sendTimes.filter((t) => nowMs - t < 3600_000);
    const lastMinute = this.sendTimes.filter((t) => nowMs - t < 60_000).length;
    if (lastMinute >= this.limits.maxEventsPerMinute) return false;
    if (this.sendTimes.length >= this.limits.maxEventsPerHour) return false;
    this.sendTimes.push(nowMs);
    return true;
  }
}

export interface QueueStorage {
  read(): string | null;
  write(value: string): void;
  clear(): void;
}

interface QueuedItem {
  queuedAt: number;
  event: ScrubbedErrorEvent;
}

/** Fila offline limitada; só guarda evento JÁ limpo (v2, sem mensagem). */
export class OfflineQueue {
  private storage: QueueStorage;
  private limits: MonitorLimits;

  constructor(storage: QueueStorage, limits: MonitorLimits = DEFAULT_LIMITS) {
    this.storage = storage;
    this.limits = limits;
  }

  enqueue(event: ScrubbedErrorEvent, nowMs: number): boolean {
    const items = this.load(nowMs);
    const existing = items.findIndex((i) => i.event.fingerprint === event.fingerprint);
    if (existing >= 0) {
      items[existing].event.count = Math.min(items[existing].event.count + event.count, 1000);
      items[existing].queuedAt = nowMs;
    } else {
      items.push({ queuedAt: nowMs, event });
    }
    return this.save(items);
  }

  drain(max: number, nowMs: number): ScrubbedErrorEvent[] {
    const items = this.load(nowMs);
    const out = items.slice(0, max).map((i) => i.event);
    this.save(items.slice(max));
    return out;
  }

  size(nowMs: number): number {
    return this.load(nowMs).length;
  }

  clear(): void {
    try {
      this.storage.clear();
    } catch {
      // Storage indisponível: fila vira no-op, app nunca quebra.
    }
  }

  private load(nowMs: number): QueuedItem[] {
    try {
      const raw = this.storage.read();
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // Fila de versão anterior pode trazer components/fn/minutos:
      // rescrub reconstrói pela allowlist e descarta o resto (v1 com
      // message continua recusado). Nada legado volta a sair.
      const out: QueuedItem[] = [];
      for (const i of parsed) {
        if (!i || typeof i !== 'object') continue;
        const item = i as QueuedItem;
        if (typeof item.queuedAt !== 'number' ||
            nowMs - item.queuedAt >= this.limits.queueTtlMs) continue;
        const event = rescrubEvent(item.event);
        if (event) out.push({ queuedAt: item.queuedAt, event });
      }
      return out;
    } catch {
      return [];
    }
  }

  private save(items: QueuedItem[]): boolean {
    let trimmed = items.slice(-this.limits.queueMaxEvents);
    try {
      let serialized = JSON.stringify(trimmed);
      while (serialized.length > this.limits.queueMaxBytes && trimmed.length > 1) {
        trimmed = trimmed.slice(1);
        serialized = JSON.stringify(trimmed);
      }
      if (serialized.length > this.limits.queueMaxBytes) return false;
      this.storage.write(serialized);
      return true;
    } catch {
      return false;
    }
  }
}

export function envRate(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 0), 1);
}

/* ------------------------------------------------------------------ */
/* Controlador (testável sem navegador)                                */
/* ------------------------------------------------------------------ */

export interface MonitorContext {
  route: string;
  release: string;
  userAgent: string;
  viewportWidth: number;
  online: boolean;
}

export interface MonitorDeps {
  /** Fail-closed: false (sem env) = nada captura, nada envia, fila some. */
  enabled: boolean;
  isOptedOut: () => boolean;
  /** true = entregue/descartado de vez; false = reenfileirar com backoff. */
  /** Só payload wire atravessa: sem fingerprint/components/fn/minutos. */
  transport: (events: WireErrorEvent[]) => Promise<boolean>;
  storage: QueueStorage;
  context: () => MonitorContext;
  now?: () => number;
  limits?: MonitorLimits;
}

const MAX_BATCH = 10;

export class MonitorController {
  private deps: MonitorDeps;
  private gate: DedupeGate;
  private queue: OfflineQueue;
  private capturing = false;
  private consecutiveFailures = 0;
  private nextAttemptAt = 0;

  constructor(deps: MonitorDeps) {
    this.deps = deps;
    const limits = deps.limits ?? DEFAULT_LIMITS;
    this.gate = new DedupeGate(limits);
    this.queue = new OfflineQueue(deps.storage, limits);
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  active(): boolean {
    return this.deps.enabled && !this.deps.isOptedOut();
  }

  /** Opt-out/kill-switch: fila apagada na hora, agregados esquecidos. */
  handleOptOut(): void {
    this.queue.clear();
    this.gate.clear();
    this.consecutiveFailures = 0;
    this.nextAttemptAt = 0;
  }

  queueSize(): number {
    return this.queue.size(this.now());
  }

  /**
   * Ponto classificado (db/voz/toast): quem chama passa só código
   * fechado + causa + código sanitizável. Não há parâmetro de
   * mensagem/texto — por construção, não por promessa.
   */
  captureClassified(input: {
    kind: ErrorKind;
    context: string;
    cause?: unknown;
    code?: unknown;
    name?: unknown;
    stack?: unknown;
  }): void {
    this.capture({ ...input });
  }

  /**
   * Erro cru (window/rejection/react): extrai só classe (allowlist) +
   * stack (frames). A mensagem é lida apenas para descartar ruído
   * conhecido e classificar a causa — nunca entra no evento.
   */
  captureRaw(reason: unknown, kind: ErrorKind): void {
    if (!this.active() || this.capturing) return;
    let name = 'Error';
    let stack: string | undefined;
    let message = '';
    if (reason instanceof Error) {
      name = reason.name;
      stack = reason.stack;
      message = reason.message;
    } else if (typeof reason === 'string') {
      name = 'NonErrorRejection';
      message = reason;
    } else {
      name = 'NonErrorRejection';
    }
    if (message === 'Script error.' && !stack) return;
    if (message.startsWith('ResizeObserver loop')) return;
    const { cause, code } = classifyCause(reason);
    const context =
      kind === 'react'
        ? 'global.render'
        : kind === 'unhandledrejection'
          ? 'global.unhandledrejection'
          : 'global.window';
    this.capture({ kind, context, cause, code, name, stack });
  }

  private capture(input: ClassifiedErrorInput): void {
    if (!this.active() || this.capturing) return;
    this.capturing = true;
    try {
      const ctx = this.deps.context();
      const event = buildScrubbedEvent({
        ...input,
        route: ctx.route,
        release: ctx.release,
        userAgent: ctx.userAgent,
        viewportWidth: ctx.viewportWidth,
        online: ctx.online,
      });
      const decision = this.gate.decide(event, this.now());
      if (decision.action === 'send') void this.deliver([decision.event]);
    } catch {
      // Monitoramento nunca quebra o app nem gera novo erro.
    } finally {
      this.capturing = false;
    }
  }

  async flush(): Promise<void> {
    if (!this.active()) {
      // Desligado/opt-out: nada sai depois, nem fila de sessão anterior.
      this.handleOptOut();
      return;
    }
    const now = this.now();
    const aggregates = this.gate.pendingAggregates();
    const queued = this.queue.drain(MAX_BATCH, now);
    const all = [...queued, ...aggregates];
    const batch = all.slice(0, MAX_BATCH);
    for (const event of all.slice(MAX_BATCH)) this.queue.enqueue(event, now);
    for (const event of aggregates) this.gate.markAggregateSent(event.fingerprint, now);
    if (batch.length > 0) await this.deliver(batch);
  }

  private async deliver(events: ScrubbedErrorEvent[]): Promise<void> {
    if (!this.active() || events.length === 0) return;
    const now = this.now();
    if (!this.deps.context().online || now < this.nextAttemptAt) {
      for (const event of events) this.queue.enqueue(event, now);
      return;
    }
    let ok = false;
    try {
      ok = await this.deps.transport(events.slice(0, MAX_BATCH).map(toWireEvent));
    } catch {
      ok = false;
    }
    if (!this.active()) {
      // Opt-out durante o envio: não reenfileira nada.
      this.handleOptOut();
      return;
    }
    if (ok) {
      this.consecutiveFailures = 0;
      return;
    }
    this.consecutiveFailures += 1;
    this.nextAttemptAt = now + Math.min(30_000 * 2 ** this.consecutiveFailures, 5 * 60_000);
    for (const event of events) this.queue.enqueue(event, now);
  }
}
