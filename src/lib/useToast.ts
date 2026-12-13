import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Toast temporário (mensagem que some sozinha) — substitui as cópias do
 * padrão `setToast(msg); setTimeout(() => setToast(''), 2600)` espalhadas
 * pelos painéis. Diferenças para o padrão antigo:
 * - toast novo cancela o timer do anterior (antes, o timer velho apagava
 *   o toast novo antes da hora);
 * - desmontar a tela cancela o timer (nada de setState após o unmount).
 */
export function useToast(durationMs = 2600): [string, (msg: string) => void] {
  const [toast, setToast] = useState('');
  const timerRef = useRef<number | undefined>(undefined);

  const showToast = useCallback(
    (msg: string) => {
      setToast(msg);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setToast(''), durationMs);
    },
    [durationMs],
  );

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return [toast, showToast];
}
