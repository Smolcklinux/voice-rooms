/**
 * Item 9 — Animação de cada presente.
 *
 * A cena grande de cada presente é uma animação Lottie gratuita do
 * LottieFiles (https://lottiefiles.com/free-animations/gifts), baixada e
 * guardada em `public/animated-gifts/` — nunca hotlink. Autores, páginas
 * e licença em `public/animated-gifts/ATRIBUICAO.txt`; a licença de todas
 * é a Lottie Simple License (uso gratuito, inclusive comercial;
 * atribuição não obrigatória, mas recomendada — por isso o crédito na
 * loja de presentes). O player é o `lottie-web` light, o mesmo dos
 * emojis animados.
 *
 * A mesma cena aparece em tamanho grande na sobreposição da sala e em
 * miniatura (prévia) na loja de presentes. Se o JSON falhar ou não
 * carregar, cai para a cena original em CSS/SVG puro que já existia
 * (pétalas, corações subindo, carro atravessando a tela, etc.).
 * Com "reduzir movimento" ativado, mostra só o ícone parado.
 */
import { useEffect, useRef, useState } from 'react';
import lottie from 'lottie-web/build/player/lottie_light';
import { GIFT_CATALOG } from '../lib/gifts';
import { GiftIcon } from './icons';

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
          <GiftIcon icon="heart" color={i % 2 === 0 ? color : '#f472b6'} size={18 + (i % 3) * 10} />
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

function Scene({ giftId, color, preview }: { giftId: string; color: string; preview: boolean }) {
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
              <GiftIcon icon="kiss" color={color} size={22 + (i % 2) * 12} />
            </span>
          ))}
          <RisingHearts color="#f472b6" />
        </>
      );
    case 'beer':
      return (
        <>
          <Bubbles />
          <span className="fx-clink-l">
            <GiftIcon icon="beer" color={color} size={preview ? 34 : 64} />
          </span>
          <span className="fx-clink-r">
            <GiftIcon icon="beer" color="#fbbf24" size={preview ? 34 : 64} />
          </span>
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
          <span className="fx-car">
            <GiftIcon icon="car" color={color} size={preview ? 44 : 84} />
          </span>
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
      return (
        <>
          <span className="fx-glow" />
          <Sparkles color={color} />
        </>
      );
    default:
      return <Confetti />;
  }
}

function centerClass(giftId: string): string {
  switch (giftId) {
    case 'heart':
      return 'fx-center fx-beat';
    case 'crown':
      return 'fx-center fx-shine';
    case 'diamond':
      return 'fx-center fx-spin-slow';
    case 'rocket':
      return 'fx-center fx-launch';
    case 'castle':
      return 'fx-center fx-castle-rise';
    case 'car':
      return 'fx-center fx-car-bob';
    case 'cake':
      return 'fx-center fx-bob';
    default:
      return 'fx-center fx-pop';
  }
}

export function GiftAnimation({ giftId, preview = false }: { giftId: string; preview?: boolean }) {
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  const [lottieFailed, setLottieFailed] = useState(false);
  const [lottieLoaded, setLottieLoaded] = useState(false);
  // Se a mesma instância passar a mostrar outro presente, recomeça a
  // tentativa do Lottie em vez de herdar o estado do presente anterior.
  useEffect(() => {
    setLottieFailed(false);
    setLottieLoaded(false);
  }, [giftId]);
  if (!def) return null;
  const size = preview ? 52 : 132;
  if (reducedMotion()) {
    return (
      <div className="fx-scene" aria-hidden>
        <div className="fx-center">
          <GiftIcon icon={def.icon} color={def.color} size={size} />
        </div>
      </div>
    );
  }
  // Sem arquivo Lottie para este presente, ou o JSON falhou: cena
  // original em CSS/SVG (o fallback que já existia).
  if (!(giftId in GIFT_LOTTIE_FILES) || lottieFailed) {
    return (
      <div className={`fx-scene${preview ? ' fx-preview' : ''}`} aria-hidden>
        <Scene giftId={giftId} color={def.color} preview={preview} />
        <div className={centerClass(giftId)}>
          <GiftIcon icon={def.icon} color={def.color} size={size} />
        </div>
      </div>
    );
  }
  return (
    <div className={`fx-scene${preview ? ' fx-preview' : ''}`} aria-hidden>
      {!lottieLoaded && (
        <div className="fx-center">
          <GiftIcon icon={def.icon} color={def.color} size={size} />
        </div>
      )}
      <LottieGiftScene
        giftId={giftId}
        onLoaded={() => setLottieLoaded(true)}
        onFailed={() => setLottieFailed(true)}
      />
    </div>
  );
}

/* ---------------- animação Lottie (LottieFiles) ---------------- */

/** Arquivo Lottie (em public/animated-gifts/) de cada presente. */
const GIFT_LOTTIE_FILES: Record<string, string> = {
  rose: 'rose.json',
  heart: 'heart.json',
  kiss: 'kiss.json',
  beer: 'beer.json',
  cake: 'cake.json',
  crown: 'crown.json',
  car: 'car.json',
  rocket: 'rocket.json',
  diamond: 'diamond.json',
  castle: 'castle.json',
};

/** Cache dos JSONs Lottie já buscados (um por presente). */
const giftLottieCache = new Map<string, Promise<unknown>>();

function loadGiftLottie(giftId: string): Promise<unknown> {
  const cached = giftLottieCache.get(giftId);
  if (cached) return cached;
  const file = GIFT_LOTTIE_FILES[giftId];
  const p = fetch(`/animated-gifts/${file}`).then((r) => {
    if (!r.ok) throw new Error(`presente animado ${giftId} não encontrado`);
    return r.json() as Promise<unknown>;
  });
  // Falha não fica cacheada: sem isso, um download que falhou uma vez
  // (rede fora do ar) deixava o presente em fallback para sempre, até
  // recarregar o app.
  p.catch(() => {
    if (giftLottieCache.get(giftId) === p) giftLottieCache.delete(giftId);
  });
  giftLottieCache.set(giftId, p);
  return p;
}

/** Cena Lottie de um presente. Avisa quando carregou ou quando falhou. */
function LottieGiftScene({
  giftId,
  onLoaded,
  onFailed,
}: {
  giftId: string;
  onLoaded: () => void;
  onFailed: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hostRef.current) return;
    let alive = true;
    let anim: ReturnType<typeof lottie.loadAnimation> | null = null;
    loadGiftLottie(giftId)
      .then((data) => {
        if (!alive || !hostRef.current) return;
        anim = lottie.loadAnimation({
          container: hostRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData: data as object,
        });
        onLoaded();
      })
      .catch(() => {
        if (alive) onFailed();
      });
    return () => {
      alive = false;
      anim?.destroy();
    };
    // onLoaded/onFailed são estáveis por instância do pai; recarregar
    // aqui a cada render do pai reiniciaria a animação sem necessidade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftId]);
  return <div ref={hostRef} className="absolute inset-0" aria-hidden />;
}

/* ---------------- efeito de entrada ---------------- */

const ENTRY_THEMES: Record<string, { bg: string; colors: string[] }> = {
  'entry-glow': { bg: 'radial-gradient(circle, rgba(251,191,36,0.35), transparent 65%)', colors: ['#fbbf24', '#f59e0b', '#fde68a'] },
  'entry-stars': { bg: 'radial-gradient(circle, rgba(124,58,237,0.4), transparent 65%)', colors: ['#a78bfa', '#7c3aed', '#e9d5ff'] },
  'entry-confetti': { bg: 'radial-gradient(circle, rgba(236,72,153,0.35), transparent 65%)', colors: ['#ec4899', '#f59e0b', '#10b981', '#3b82f6'] },
  'entry-wave': { bg: 'radial-gradient(circle, rgba(14,165,233,0.35), transparent 65%)', colors: ['#0ea5e9', '#14b8a6', '#7dd3fc'] },
};

export function EntryEffectScene({ effectId }: { effectId: string }) {
  const theme = ENTRY_THEMES[effectId] ?? ENTRY_THEMES['entry-glow'];
  if (reducedMotion()) return null;
  return (
    <div className="fx-scene" aria-hidden>
      <span className="fx-entry-glow" style={{ background: theme.bg }} />
      {Array.from({ length: 14 }, (_, i) => (
        <i
          key={i}
          className="fx-confetti"
          style={{
            left: `${SPREAD[i]}%`,
            animationDelay: `${DELAYS[i]}s`,
            animationDuration: `${DURATIONS[i]}s`,
            background: theme.colors[i % theme.colors.length],
          }}
        />
      ))}
    </div>
  );
}
