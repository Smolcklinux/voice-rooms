import { useCallback } from 'react';
import { toastStore } from './toast';
import type { ToastOptions } from './toast';

export type { ToastKind, ToastOptions, ToastAction } from './toast';
export { toast } from './toast';

export type ShowToast = (msg: string, opts?: ToastOptions) => string;

/**
 * Shim compatível do toast profissional (2026-12-19).
 *
 * A assinatura antiga `[string, showToast]` continua valendo para as
 * centenas de chamadas existentes, mas quem desenha é o viewport global
 * único (ToastViewport, montado no main.tsx): a string devolvida é
 * sempre vazia, então os renders locais antigos (`{toast && ...}`) que
 * ainda não foram removidos simplesmente não desenham mais nada — sem
 * duplicar com o global. O `durationMs` legado é aceito e ignorado: a
 * duração agora é por tipo/tamanho do texto (ver lib/toast.ts).
 *
 * Chamadas novas podem classificar: `showToast(msg, { kind: 'error' })`
 * ou usar `toast.success/error/warning/info/pending` de lib/toast.
 * Legado sem kind é `info` — tipo nunca é inferido do texto.
 */
export function useToast(_legacyDurationMs?: number): [string, ShowToast] {
  const showToast = useCallback<ShowToast>((msg, opts) => toastStore.show(msg, opts), []);
  return ['', showToast];
}
