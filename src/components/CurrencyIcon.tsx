import { CRYSTAL_ART, GOLD_ART } from '../assets/currencyArt';
import '../moedas.css';

/**
 * Moeda oficial do Fallou (artes do Gemini aprovadas por Gabriel em
 * 2026-12-14): cristal ciano/roxo com patinha e moeda de ouro em relevo
 * com patinha e estrela.
 *
 * `animated` é o destaque grande (carteira): cristal flutua e cintila,
 * ouro gira com feixe de luz — só transform/opacity, liso no celular e
 * desligado em prefers-reduced-motion (ver src/moedas.css).
 * Nos tamanhos pequenos (saldos e preços) a arte vai estática, para não
 * pesar nem distrair.
 */
export default function CurrencyIcon({
  kind,
  size = 20,
  animated = false,
  className = '',
}: {
  kind: 'crystal' | 'gold';
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`fallou-coin fallou-coin-${kind}${animated ? ' fallou-coin-animated' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {animated && <span className="fallou-coin-glow" />}
      <img
        src={kind === 'crystal' ? CRYSTAL_ART : GOLD_ART}
        alt=""
        draggable={false}
        decoding="async"
      />
      {animated && kind === 'crystal' && (
        <>
          <span className="fallou-coin-sparkle fallou-coin-sparkle-1" />
          <span className="fallou-coin-sparkle fallou-coin-sparkle-2" />
          <span className="fallou-coin-sparkle fallou-coin-sparkle-3" />
        </>
      )}
      {animated && kind === 'gold' && <span className="fallou-coin-shine" />}
      {animated && <span className="fallou-coin-shadow" />}
    </span>
  );
}
