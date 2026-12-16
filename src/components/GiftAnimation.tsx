/**
 * Cena 3D própria de cada presente (CSS/SVG do Fallou, sem emoji e sem
 * asset de terceiros): o presente desenhado no Gift3D gira/balança em
 * perspectiva sobre um pedestal com anéis orbitais, feixe de luz, halo
 * na cor do presente e sombra de contato que pulsa com a flutuação.
 * Cada presente mantém sua chuva de partículas (pétalas, corações,
 * confetes, bolhas, estrelas...). A mesma cena aparece grande na sala
 * e em miniatura na caixa de presentes. Com "reduzir movimento",
 * mostra só o presente parado, ainda com o acabamento 3D.
 */
import type React from 'react';
import { useEffect, useState } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Posições fixas (determinísticas) para as partículas de cada cena. */
const SPREAD = [6, 18, 30, 42, 54, 66, 78, 88, 12, 24, 36, 48, 60, 72, 84, 94];
const DELAYS = [0, 0.25, 0.5, 0.15, 0.4, 0.65, 0.1, 0.55, 0.3, 0.7, 0.2, 0.45, 0.6, 0.35, 0.8, 0.05];
const DURATIONS = [2.6, 3.1, 2.8, 3.4, 2.9, 3.2, 2.7, 3.0, 3.3, 2.5, 3.1, 2.8, 3.5, 2.6, 3.0, 2.9];
const CONFETTI_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#a855f7', '#fbbf24'];

function Petals({ color }: { color: string }) {
  return (
    <>
      {Array.from({ length: 12 }, (_, i) => (
        <i
          key={i}
          className="fx-petal"
          style={{
            left: `${SPREAD[i]}%`,
            animationDelay: `${DELAYS[i]}s`,
            animationDuration: `${DURATIONS[i]}s`,
            background: i % 3 === 0 ? '#fda4af' : color,
          }}
        />
      ))}
    </>
  );
}

function RisingHearts({ color }: { color: string }) {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <span
          key={i}
          className="fx-rise"
          style={{ left: `${SPREAD[i * 2]}%`, animationDelay: `${DELAYS[i]}s`, animationDuration: `${DURATIONS[i]}s` }}
        >
          <i className="fx-spark" style={{ background: i % 2 === 0 ? color : '#f472b6', width: 10 + (i % 3) * 5, height: 10 + (i % 3) * 5 }} />
        </span>
      ))}
    </>
  );
}

function Confetti() {
  return (
    <>
      {Array.from({ length: 16 }, (_, i) => (
        <i
          key={i}
          className="fx-confetti"
          style={{
            left: `${SPREAD[i]}%`,
            animationDelay: `${DELAYS[i]}s`,
            animationDuration: `${DURATIONS[i]}s`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          }}
        />
      ))}
    </>
  );
}

function Sparkles({ color }: { color: string }) {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <i
          key={i}
          className="fx-spark"
          style={{
            left: `${12 + ((i * 11) % 76)}%`,
            top: `${8 + ((i * 13) % 60)}%`,
            animationDelay: `${DELAYS[i]}s`,
            background: i % 2 === 0 ? color : '#fde68a',
          }}
        />
      ))}
    </>
  );
}

function Bubbles() {
  return (
    <>
      {Array.from({ length: 10 }, (_, i) => (
        <i
          key={i}
          className="fx-bubble"
          style={{ left: `${SPREAD[i]}%`, animationDelay: `${DELAYS[i]}s`, animationDuration: `${DURATIONS[i]}s` }}
        />
      ))}
    </>
  );
}

function Stars() {
  return (
    <>
      {Array.from({ length: 10 }, (_, i) => (
        <i
          key={i}
          className="fx-star"
          style={{
            left: `${8 + ((i * 17) % 84)}%`,
            top: `${6 + ((i * 23) % 55)}%`,
            animationDelay: `${DELAYS[i]}s`,
          }}
        />
      ))}
    </>
  );
}

function Scene({ giftId, color, preview: _preview }: { giftId: string; color: string; preview: boolean }) {
  switch (giftId) {
    case 'rose':
      return <Petals color={color} />;
    case 'heart':
      return <RisingHearts color={color} />;
    case 'kiss':
      return (
        <>
          {Array.from({ length: 6 }, (_, i) => (
            <span
              key={i}
              className="fx-rise"
              style={{ left: `${SPREAD[i * 2]}%`, animationDelay: `${DELAYS[i]}s`, animationDuration: `${DURATIONS[i]}s` }}
            >
              <i className="fx-spark" style={{ background: color, width: 12 + (i % 2) * 6, height: 12 + (i % 2) * 6 }} />
            </span>
          ))}
          <RisingHearts color="#f472b6" />
        </>
      );
    case 'beer':
      return (
        <>
          <Bubbles />
        </>
      );
    case 'cake':
      return <Confetti />;
    case 'crown':
      return (
        <>
          <span className="fx-rays" />
          <Sparkles color={color} />
        </>
      );
    case 'car':
      return (
        <>
          <span className="fx-road" />
          <span className="fx-speed fx-speed-1" />
          <span className="fx-speed fx-speed-2" />
          <span className="fx-speed fx-speed-3" />
        </>
      );
    case 'rocket':
      return (
        <>
          <Stars />
          <span className="fx-flame" />
        </>
      );
    case 'diamond':
      return <Sparkles color="#7dd3fc" />;
    case 'castle':
    case 'sovereign-throne':
      return (
        <>
          <span className="fx-rays" />
          <span className="fx-glow" />
          <Sparkles color={color} />
        </>
      );
    case 'pet-yacht':
      return (
        <>
          <Bubbles />
          <Sparkles color="#22d3ee" />
        </>
      );
    case 'pet-island':
      return (
        <>
          <span className="fx-mist fx-mist-a" />
          <span className="fx-mist fx-mist-b" />
          <Sparkles color={color} />
        </>
      );
    case 'neon-limo':
      return (
        <>
          <span className="fx-road" />
          <span className="fx-speed fx-speed-1" />
          <span className="fx-speed fx-speed-2" />
          <span className="fx-speed fx-speed-3" />
          <Sparkles color={color} />
        </>
      );
    case 'gold-helicopter':
      return (
        <>
          <Sparkles color="#fbbf24" />
          <Stars />
        </>
      );
    case 'fallou-planet':
      return (
        <>
          <Stars />
          <Sparkles color="#c4b5fd" />
        </>
      );
    default:
      return <Confetti />;
  }
}

/** Entrada em cena dos 6 exclusivos (Gabriel, 2026-12-14, arte Gemini). */
const EXCLUSIVE_ENTRANCE: Record<string, string> = {
  'pet-yacht': 'excl-yacht',
  'neon-limo': 'excl-limo',
  'gold-helicopter': 'excl-heli',
  'pet-island': 'excl-island',
  'sovereign-throne': 'excl-throne',
  'fallou-planet': 'excl-planet',
};

function tiltClass(giftId: string): string {
  if (EXCLUSIVE_ENTRANCE[giftId]) return EXCLUSIVE_ENTRANCE[giftId];
  switch (giftId) {
    case 'heart':
    case 'kiss':
      return 'gift3d-beat';
    case 'diamond':
      return 'gift3d-spin';
    case 'crown':
    case 'sovereign-throne':
    case 'fallou-planet':
      return 'gift3d-shine';
    case 'rocket':
    case 'gold-helicopter':
      return 'gift3d-launch';
    case 'castle':
    case 'pet-island':
      return 'gift3d-rise';
    case 'car':
    case 'neon-limo':
      return 'gift3d-drive-bob';
    default:
      return 'gift3d-sway';
  }
}

let palcoCache = '';
export function GiftAnimation({ giftId, preview = false }: { giftId: string; preview?: boolean }) {
  const [palco, setPalco] = useState(palcoCache);
  useEffect(() => {
    if (palcoCache) return;
    let alive = true;
    void import('../assets/giftSceneArt').then((m) => {
      palcoCache = m.GIFT_SCENE_ART.palco;
      if (alive) setPalco(palcoCache);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  if (!def) return null;
  const size = preview ? 56 : 216;
  const art = GIFT_ART[def.id];
  const still = reducedMotion();
  return (
    <div
      className={`fx-scene gift3d-scene${preview ? ' fx-preview gift3d-preview' : ''}`}
      style={{ '--gift-color': def.color } as React.CSSProperties}
      aria-hidden
    >
      {palco && (
        <img src={palco} alt="" draggable={false} className="gift3d-palco" />
      )}
      {!still && <Scene giftId={giftId} color={def.color} preview={preview} />}
      <span className="gift3d-orbit gift3d-orbit-a"><i /></span>
      <span className="gift3d-orbit gift3d-orbit-b"><i /></span>
      <div className="gift3d-stage">
        <div className={`gift3d-body ${still ? '' : tiltClass(giftId)}`}>
          {/* Arte REAL do presente (a mesma da loja): antes a cena
              desenhava um ícone genérico pelo campo icon — o Iate do
              Pet virava um carro, o Helicóptero um foguete, a Ilha um
              castelo e o Planeta Fallou uma caixa de presente. */}
          {art ? (
            <img
              src={art}
              alt=""
              draggable={false}
              width={size}
              height={size}
              className={`gift3d-art${EXCLUSIVE_ENTRANCE[def.id] ? ' gift3d-art-exclusive' : ''}`}
            />
          ) : (
            <span aria-hidden="true" />
          )}
          <span className="gift3d-sheen" />
        </div>
      </div>
      <span className="gift3d-shadow" />
    </div>
  );
}

/* O efeito de entrada mora em EntryEffect.tsx (efeitos VIP novos). */
