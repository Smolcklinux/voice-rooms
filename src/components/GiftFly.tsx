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
