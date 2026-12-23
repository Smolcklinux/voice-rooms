// Fallou — cola do navegador do monitoramento ZERO-MENSAGEM.
// Liga em main.tsx ANTES do render. DESLIGADO por padrão (fail-closed):
// só liga com VITE_ERROR_MONITORING=on, e só depois de política/base
// legal publicadas (condição 6 do fiscal — ver docs/POLITICA-E-BASE-LEGAL.md).
// Opt-out do aparelho e DNT/GPC sempre vencem o env. Sem SDK, sem
// operador novo, sem Sentry: transporte é o endpoint próprio.
import {
  DEFAULT_LIMITS,
  MonitorController,
  envRate,
  type QueueStorage,
} from './core.ts';
import {
  classifyCause,
  classifiedLogLine,
  mapDbContext,
  type ErrorCause,
  type ErrorKind,
  type WireErrorEvent,
} from './scrub.ts';

const OPT_OUT_KEY = 'fallou.errorMonitoring.optOut.v1';
const QUEUE_KEY = 'fallou.errorMonitoring.queue.v2';
const OWN_ENDPOINT = '/api/client-errors';
const FLUSH_INTERVAL_MS = 60_000;

export function isErrorMonitoringOptedOut(): boolean {
  try {
    if (window.localStorage.getItem(OPT_OUT_KEY) === '1') return true;
  } catch {
    return true; // sem storage: fail-closed
  }
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

export function setErrorMonitoringOptOut(optOut: boolean): void {
  try {
    if (optOut) window.localStorage.setItem(OPT_OUT_KEY, '1');
    else window.localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    // Sem storage a captura já está fail-closed.
  }
  if (optOut) {
    // Apaga a fila na hora, mesmo se o controlador nem foi instalado.
    try {
      window.localStorage.removeItem(QUEUE_KEY);
    } catch {
      // idem
    }
    controller?.handleOptOut();
  }
}

const localStorageQueue: QueueStorage = {
  read: () => window.localStorage.getItem(QUEUE_KEY),
  write: (value) => window.localStorage.setItem(QUEUE_KEY, value),
  clear: () => window.localStorage.removeItem(QUEUE_KEY),
};

let controller: MonitorController | null = null;
let installed = false;

async function sendBatch(events: WireErrorEvent[]): Promise<boolean> {
  try {
    const res = await fetch(OWN_ENDPOINT, {
      method: 'POST',
      credentials: 'omit', // sem cookie/Authorization: servidor não sabe quem é
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    });
    // 4xx (inclusive 429 do teto global): descartado de vez, sem loop.
    return res.ok || (res.status >= 400 && res.status < 500);
  } catch {
    return false;
  }
}

/** Erro cru global/React. A mensagem nunca entra no evento. */
export function captureError(
  reason: unknown,
  kind: ErrorKind = 'window',
): void {
  // componentStack do React nunca é lido: nome de componente não sai.
  controller?.captureRaw(reason, kind);
}

/**
 * logDbError ligado (condição 2): contexto-frase fixa do código vira
 * código fechado pelo mapa; causa/código vêm de
 * classifyMomentCloudError (já classificado na casa). A frase e a
 * mensagem crua não saem do aparelho.
 */
export function captureDbError(
  context: string,
  failure: { kind: string; code?: string },
): void {
  controller?.captureClassified({
    kind: 'db',
    context: mapDbContext(context),
    cause: failure.kind,
    code: failure.code ?? '',
    name: 'PostgrestError',
  });
}

/**
 * Voz ligada (condição 2): cada console.warn de voice-sdk chama aqui
 * com código fechado. Devolve a linha de console segura (contexto +
 * causa + código) para substituir o e.message cru de hoje.
 */
export function captureVoiceError(
  context: string,
  error?: unknown,
  causeOverride?: ErrorCause,
): string {
  const { cause, code } = error !== undefined
    ? classifyCause(error)
    : { cause: 'unknown' as ErrorCause, code: '' };
  const finalCause = causeOverride ?? cause;
  controller?.captureClassified({
    kind: 'voice',
    context,
    cause: finalCause,
    code,
    name: error instanceof Error ? error.name : 'Error',
    stack: error instanceof Error ? error.stack : undefined,
  });
  return classifiedLogLine(context, finalCause, code);
}

/** Toast de erro contado só por tipo — texto/detalhe nunca são lidos. */
export function captureToastError(isUpdate = false): void {
  controller?.captureClassified({
    kind: 'toast',
    context: isUpdate ? 'toast.error-update' : 'toast.error',
    cause: 'unknown',
    code: '',
    name: 'Error',
  });
}

export function installErrorMonitoring(): () => void {
  if (installed || typeof window === 'undefined') return () => undefined;
  const env = import.meta.env;
  const enabled = env.VITE_ERROR_MONITORING === 'on';
  if (!enabled) {
    // Kill switch por env: fila de sessão anterior não sai depois.
    try {
      window.localStorage.removeItem(QUEUE_KEY);
    } catch {
      // sem storage, nada a apagar
    }
    return () => undefined;
  }
  installed = true;
  controller = new MonitorController({
    enabled,
    isOptedOut: isErrorMonitoringOptedOut,
    transport: sendBatch,
    storage: localStorageQueue,
    context: () => ({
      route: window.location.pathname,
      release: typeof env.VITE_APP_RELEASE === 'string' ? env.VITE_APP_RELEASE : 'unknown',
      userAgent: navigator.userAgent,
      viewportWidth: window.innerWidth,
      online: navigator.onLine,
    }),
    limits: {
      ...DEFAULT_LIMITS,
      repeatSampleRate: envRate(
        env.VITE_ERROR_REPEAT_SAMPLE_RATE as string | undefined,
        DEFAULT_LIMITS.repeatSampleRate,
      ),
    },
  });

  const onError = (event: ErrorEvent) => {
    if (event.target && event.target !== window) return; // recurso: ignora
    captureError(event.error ?? event.message, 'window');
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    captureError(event.reason, 'unhandledrejection');
  };
  const onOnline = () => void controller?.flush();
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') void controller?.flush();
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);
  const timer = window.setInterval(() => void controller?.flush(), FLUSH_INTERVAL_MS);
  void controller.flush();

  return () => {
    installed = false;
    controller = null;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibility);
    window.clearInterval(timer);
  };
}
