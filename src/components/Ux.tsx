import { useEffect, useRef, useState } from 'react';

/**
 * Princípios de UX/animação pedidos pelo Gabriel (2026-12-12, imagem dos
 * 19 princípios) — os que combinam com o Fallou, sem pesar o app:
 * 1. Números rolando (RollingNumber: saldo da carteira conta até o valor)
 * 2. Entrada em sequência (.ux-stagger no CSS: listas sobem em cascata)
 * 3/9. Exagero + efeito elástico (.ux-pop: cartões passam um pouquinho
 *      do tamanho e assentam, como mola)
 * 7. Rolagem com encaixe (.ux-snap-x nas fileiras de abas)
 * 10/13. Ilusão de trabalho + tela esqueleto (SkeletonList no lugar de
 *      "Carregando..." — a tela já mostra o formato do que vem)
 * 11. Limite de Doherty (resposta ao toque em ~120ms, transition global
 *      de botão no CSS)
 * 15/16. Von Restorff + cegueira à mudança (contador de não lidas pulsa;
 *      o canal oficial fixo tem destaque próprio)
 * 17. Movimento interrompível (tudo em CSS transition/animation curta;
 *      o RollingNumber cancela e recomeça do valor atual se mudar no meio)
 * Tudo desligado com "reduzir movimento" do aparelho.
 */

/** Número que rola do valor antigo até o novo (saldo, contadores). */
export function RollingNumber({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  const rafRef = useRef(0);

  useEffect(() => {
    const from = fromRef.current;
    if (from === value) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      fromRef.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const duration = 650;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(from + (value - from) * eased);
      fromRef.current = current;
      setShown(current);
      if (t < 1) rafRef.current = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [value]);

  return (
    <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {shown.toLocaleString('pt-BR')}
    </span>
  );
}

/** Tela esqueleto: linhas no formato da lista que está carregando. */
export function SkeletonList({ rows = 5 }: { rows?: number }) {
  return (
    <div className="ux-stagger" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-paper/5 py-3">
          <span className="ux-skeleton h-[52px] w-[52px] shrink-0 rounded-full" />
          <span className="min-w-0 flex-1">
            <span className="ux-skeleton block h-4 w-2/5 rounded-full" />
            <span className="ux-skeleton mt-2 block h-3 w-3/4 rounded-full" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Esqueleto em grade (cartões de sala/loja carregando). */
export function SkeletonGrid({ cards = 4 }: { cards?: number }) {
  return (
    <div className="ux-stagger mt-3 grid grid-cols-2 gap-3" aria-hidden="true">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl bg-panel ring-1 ring-paper/10">
          <span className="ux-skeleton block h-24 w-full" />
          <span className="block px-3 py-3">
            <span className="ux-skeleton block h-4 w-3/4 rounded-full" />
            <span className="ux-skeleton mt-2 block h-3 w-1/2 rounded-full" />
          </span>
        </div>
      ))}
    </div>
  );
}
