/**
 * Limite de espera único do Fallou (check-up 2026-12-16, lote 2).
 * Nenhuma espera de rede fica pendurada para sempre: passou do limite,
 * rejeita com erro em pt-BR e a tela libera o botão/loading mostrando
 * o caminho de tentar de novo.
 */
export class TimeoutError extends Error {
  constructor(message = 'A conexão demorou demais. Confira sua internet e tente de novo.') {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms = 12000, message?: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, limit]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/** fetch com teto de espera (abort de verdade, não só desistir de esperar). */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  ms = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const signal =
    init.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal;
  return fetch(input, { ...init, signal }).finally(() => clearTimeout(timer));
}
