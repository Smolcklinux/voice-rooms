/**
 * Fatia 4 — Presente voando de uma cadeira para outra.
 *
 * Quando alguém na cadeira 1 envia um presente para a cadeira 2, o ícone
 * do presente voa em arco da cadeira de quem enviou até a de quem recebeu.
 * Item 42: a cena grande ESPERA o voo (1,15s) terminar antes de abrir —
 * o voo não passa por cima dela, para o presente grande ficar limpo.
 * Regra do Gabriel (2026-12-14): TODOS os presentes voam — da cadeira de
 * quem enviou ou da base/chat (plateia) até o avatar de quem recebeu,
 * com brilho na chegada; vídeo em tela cheia toca na chegada.
 * Com "reduzir movimento", o voo não aparece.
 */
import type { CSSProperties } from 'react';
import { useEffect } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import './gift-refinado.css';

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
      <div className="fx-gift-fly-inner relative">
        <img
          src={GIFT_ART[def.id]}
          alt=""
          draggable={false}
          className="gift-art-dissolve h-16 w-16 object-contain drop-shadow-[0_0_18px_rgba(139,92,246,0.85)]"
        />
        <span className="fx-gift-fly-sparkles" aria-hidden="true" />
      </div>
    </div>
  );
}
