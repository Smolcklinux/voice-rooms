import { useEffect, useRef } from 'react';
import { appBackStack, BACK_PRIORITY, type BackHandler } from './backStack';

export { BACK_PRIORITY };

/**
 * Liga uma camada aberta à pilha única do voltar (ver backStack.ts).
 *
 * Uso: `useBackClose(aberto, fechar)` — enquanto `aberto`, o voltar do
 * celular fecha esta camada (se ela for o topo); fechar pelo X/botão em
 * tela desregistra e consome a entrada, sem voltar morto. Handler que
 * retorna false veta o fechamento (ex.: chamada em andamento, envio do
 * /pn pela metade abrindo a folha de saída).
 *
 * Componente que só monta quando aberto usa `useBackClose(true, onClose)`.
 * Sub-aba e filtro não chamam isto; passo de fluxo chama por passo.
 */
export function useBackClose(
  active: boolean,
  handler: BackHandler,
  priority: number = BACK_PRIORITY.screen,
  label = '',
): void {
  // Handler sempre o mais recente, sem re-registrar a camada (re-registrar
  // mudaria a posição dela na pilha a cada render do pai).
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    if (!active) return;
    return appBackStack().register(() => handlerRef.current(), priority, label);
  }, [active, priority, label]);
}
