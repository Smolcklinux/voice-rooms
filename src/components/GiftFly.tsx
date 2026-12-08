/**
 * Fatia 4 — Presente voando de uma cadeira para outra.
 *
 * Quando alguém na cadeira 1 envia um presente para a cadeira 2, o ícone
 * do presente voa em arco da cadeira de quem enviou até a de quem recebeu
 * (por cima da animação grande em tela cheia, que continua existindo).
 * Se quem enviou ou quem recebeu não está no palco (plateia), não há voo
 * — só a animação grande. Com "reduzir movimento", o voo não aparece.
 */
import type { CSSProperties } from 'react';
import { useEffect } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import { GiftIcon } from './icons';

export interface GiftFlyItem {
  id: number;
  giftId: string;
  /** Centro da cadeira de quem enviou (coordenadas da tela). */
  fromX: number;
  fromY: number;
  /** Centro da cadeira de quem recebeu (coordenadas da tela). */
  toX: number;
  toY: number;
}

export default function GiftFly({ fly, onDone }: { fly: GiftFlyItem; onDone: (id: number) => void }) {
  const def = GIFT_CATALOG.find((g) => g.id === fly.giftId);
  // Com "reduzir movimento" o CSS esconde o voo (display:none) e o
  // onAnimationEnd nunca dispara — sem isso o item ficava preso na
  // lista até outro presente empurrá-lo para fora.
  useEffect(() => {
    let t: number | undefined;
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        t = window.setTimeout(() => onDone(fly.id), 100);
      }
    } catch {
      // ignora
    }
    return () => {
      if (t !== undefined) window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!def) return null;
  const style = {
    left: fly.fromX,
    top: fly.fromY,
    '--dx': `${fly.toX - fly.fromX}px`,
    '--dy': `${fly.toY - fly.fromY}px`,
  } as CSSProperties;
  return (
    <div
      className="fx-gift-fly pointer-events-none fixed z-[60]"
      style={style}
      onAnimationEnd={() => onDone(fly.id)}
      aria-hidden
    >
      <div className="fx-gift-fly-inner drop-shadow-[0_0_14px_rgba(251,191,36,0.75)]">
        <GiftIcon icon={def.icon} color={def.color} size={46} />
      </div>
    </div>
  );
}
