/**
 * Efeitos de entrada VIP (zip enviado por Gabriel em 2026-12-12): os 10
 * efeitos novos que substituem os antigos (brilho/estrelas/confete/onda).
 *
 * - As animações CSS vivem em src/efeitos-entrada.css (importado aqui,
 *   então só baixa junto com este componente lazy).
 * - As imagens (WebP em base64) vivem em src/assets/entryImages.ts e são
 *   carregadas SOB DEMANDA via dynamic import — nada disso pesa no
 *   carregamento inicial. Os 3 efeitos em SVG renderizam na hora.
 * - A cena é desenhada em 360x200; quem usa escala com transform
 *   (prévia da loja/mochila) ou mostra em tamanho real (sala).
 * - `animate=false` congela a cena no meio da animação (prévia parada).
 */
import { useEffect, useRef, useState } from 'react';
import { playEntryEffectSound } from '../lib/fx';
import { isEntryVideoEffect, loadEntryVideo } from '../lib/entryVideo';
import {
  ENTRADA_METEORO_PET_POSTER,
  ENTRADA_TAPETE_REAL_POSTER,
  ENTRADA_PORTAL_GALACTICO_POSTER,
} from '../assets/entryVideoPosters';
import '../efeitos-entrada.css';

export interface EntryEffectMeta {
  /** Fundo da faixa com o nome de quem entrou. */
  bannerBg: string;
  bannerBorder: string;
  /** Cores das partículas da sala. */
  particles: string[];
  /** Chaves de imagem necessárias (vazio = efeito em SVG). */
  images: string[];
  /** Efeito em vídeo (Gemini): toca o vídeo completo na sala. */
  video?: boolean;
  /** Pôster (quadro real) para a prévia parada. */
  poster?: string;
}

export const ENTRY_EFFECT_META: Record<string, EntryEffectMeta> = {
  'entry-meteoro-pet': {
    bannerBg: 'linear-gradient(90deg, rgba(59,7,100,.95), rgba(67,20,7,.95), rgba(120,53,15,.9))',
    bannerBorder: 'rgba(251,191,36,.75)',
    particles: ['#fb923c', '#fef08a', '#c084fc', '#fbbf24'],
    images: [],
    video: true,
    poster: ENTRADA_METEORO_PET_POSTER,
  },
  'entry-tapete-real-pet': {
    bannerBg: 'linear-gradient(90deg, rgba(76,5,25,.95), rgba(59,7,100,.95), rgba(69,26,3,.9))',
    bannerBorder: 'rgba(251,191,36,.65)',
    particles: ['#fef08a', '#fbbf24', '#f43f5e', '#ffffff'],
    images: [],
    video: true,
    poster: ENTRADA_TAPETE_REAL_POSTER,
  },
  'entry-portal-galactico-pet': {
    bannerBg: 'linear-gradient(90deg, rgba(46,16,101,.95), rgba(76,29,149,.95), rgba(8,47,73,.9))',
    bannerBorder: 'rgba(34,211,238,.7)',
    particles: ['#22d3ee', '#c084fc', '#fbbf24', '#ffffff'],
    images: [],
    video: true,
    poster: ENTRADA_PORTAL_GALACTICO_POSTER,
  },
  'entry-meteoro': {
    bannerBg: 'linear-gradient(90deg, rgba(59,7,100,.95), rgba(67,20,7,.95), rgba(120,53,15,.9))',
    bannerBorder: 'rgba(251,191,36,.75)',
    particles: ['#fb923c', '#fef08a', '#c084fc', '#ef4444'],
    images: ['meteor', 'pet'],
  },
  'entry-ovo': {
    bannerBg: 'linear-gradient(90deg, rgba(59,7,100,.95), rgba(30,27,75,.95), rgba(74,4,78,.9))',
    bannerBorder: 'rgba(192,132,252,.75)',
    particles: ['#e9d5ff', '#fef08a', '#c084fc', '#fbbf24'],
    images: ['pet', 'eggBottom', 'eggTop'],
  },
  'entry-hypercar': {
    bannerBg: 'linear-gradient(90deg, rgba(88,28,135,.95), rgba(49,46,129,.95), rgba(120,53,15,.9))',
    bannerBorder: 'rgba(251,191,36,.6)',
    particles: ['#fbbf24', '#c084fc', '#38bdf8', '#f8fafc'],
    images: ['supercar'],
  },
  'entry-moto': {
    bannerBg: 'linear-gradient(90deg, rgba(8,51,68,.95), rgba(15,23,42,.95), rgba(74,4,78,.9))',
    bannerBorder: 'rgba(34,211,238,.65)',
    particles: ['#22d3ee', '#e879f9', '#38bdf8', '#f8fafc'],
    images: ['cyberbike'],
  },
  'entry-dragao': {
    bannerBg: 'linear-gradient(90deg, rgba(69,10,10,.95), rgba(69,26,3,.95), rgba(113,63,18,.9))',
    bannerBorder: 'rgba(251,191,36,.7)',
    particles: ['#fbbf24', '#ef4444', '#fb923c', '#fef08a'],
    images: ['dragon'],
  },
  'entry-helicoptero': {
    bannerBg: 'linear-gradient(90deg, rgba(15,23,42,.95), rgba(24,24,27,.95), rgba(69,26,3,.9))',
    bannerBorder: 'rgba(251,191,36,.65)',
    particles: ['#fef08a', '#fbbf24', '#e2e8f0'],
    images: ['heli'],
  },
  'entry-treno': {
    bannerBg: 'linear-gradient(90deg, rgba(69,10,10,.95), rgba(2,44,34,.95), rgba(69,26,3,.9))',
    bannerBorder: 'rgba(252,211,77,.7)',
    particles: ['#ffffff', '#fef08a', '#ef4444', '#4ade80'],
    images: ['sleigh'],
  },
  'entry-fenix': {
    bannerBg: 'linear-gradient(90deg, rgba(69,10,10,.95), rgba(124,45,18,.95), rgba(120,53,15,.9))',
    bannerBorder: 'rgba(251,146,60,.6)',
    particles: ['#fb923c', '#fef08a', '#ef4444'],
    images: [],
  },
  'entry-nave': {
    bannerBg: 'linear-gradient(90deg, rgba(8,51,68,.95), rgba(15,23,42,.95), rgba(74,4,78,.9))',
    bannerBorder: 'rgba(34,211,238,.6)',
    particles: ['#22d3ee', '#e879f9', '#818cf8'],
    images: [],
  },
  'entry-tapete': {
    bannerBg: 'linear-gradient(90deg, rgba(76,5,25,.95), rgba(59,7,100,.95), rgba(69,26,3,.9))',
    bannerBorder: 'rgba(251,191,36,.65)',
    particles: ['#fef08a', '#fbbf24', '#f43f5e', '#ffffff'],
    images: [],
  },
};

/** É um dos 10 efeitos novos? (Efeito velho/desconhecido é ignorado.) */
export function isEntryEffect(effectId?: string | null): boolean {
  return !!effectId && effectId in ENTRY_EFFECT_META;
}

/* Imagens sob demanda, com cache do módulo já baixado. */
let imagesPromise: Promise<Record<string, string>> | null = null;
let imagesCache: Record<string, string> | null = null;

export function preloadEntryImages(): void {
  if (!imagesPromise) {
    imagesPromise = import('../assets/entryImages')
      .then((m) => {
        imagesCache = m.ENTRY_IMAGES;
        return m.ENTRY_IMAGES;
      })
      .catch(() => ({}));
  }
}

function useEntryImages(needed: boolean): Record<string, string> | null {
  const [images, setImages] = useState<Record<string, string> | null>(imagesCache);
  useEffect(() => {
    if (!needed || images) return;
    preloadEntryImages();
    let alive = true;
    void imagesPromise?.then((imgs) => {
      if (alive) setImages(imgs);
    });
    return () => {
      alive = false;
    };
  }, [needed, images]);
  return images;
}

const SPREAD = [4, 12, 20, 28, 36, 44, 52, 60, 68, 76, 84, 92, 16, 80];
const DELAYS = [0, 0.25, 0.1, 0.4, 0.15, 0.5, 0.05, 0.35, 0.2, 0.45, 0.12, 0.3, 0.55, 0.08];
const DURATIONS = [2.6, 3.1, 2.8, 3.3, 2.7, 3.0, 2.9, 3.2, 2.6, 3.1, 2.8, 3.0, 2.7, 3.3];

function Particles({ colors }: { colors: string[] }) {
  return (
    <>
      {SPREAD.map((left, i) => (
        <i
          key={i}
          className="fx-confetti"
          style={{
            left: `${left}%`,
            animationDelay: `${DELAYS[i]}s`,
            animationDuration: `${DURATIONS[i]}s`,
            background: colors[i % colors.length],
          }}
        />
      ))}
    </>
  );
}

function imgStyle(extra: React.CSSProperties = {}): React.CSSProperties {
  return { pointerEvents: 'none', userSelect: 'none', ...extra };
}

/** O desenho animado do efeito (360x200, sem a faixa do nome). */
export function EntryEffectScene({
  effectId,
  animate = true,
  particles = false,
}: {
  effectId: string;
  animate?: boolean;
  particles?: boolean;
}) {
  const meta = ENTRY_EFFECT_META[effectId];
  const images = useEntryImages(!!meta && meta.images.length > 0);
  if (!meta) return null;
  const img = (key: string) => images?.[key];
  const ready = meta.images.length === 0 || !!images;

  return (
    <div
      className={`fxe-scene relative flex items-center justify-center ${animate ? '' : 'fxe-frozen'}`}
      style={{ width: 360, height: 200 }}
      aria-hidden
    >
      {particles && <Particles colors={meta.particles} />}
      {!ready ? null : meta.video ? (
        <img
          src={meta.poster}
          alt=""
          className="h-full w-auto rounded-2xl object-cover"
          style={imgStyle({ filter: 'drop-shadow(0 14px 28px rgba(0,0,0,0.85))' })}
        />
      ) : effectId === 'entry-meteoro' ? (
        <div className="relative flex flex-col items-center justify-center" style={{ width: 340, height: 190 }}>
          <img
            src={img('meteor')}
            alt=""
            className="fxe-meteor absolute z-20"
            style={imgStyle({ width: 260, height: 'auto' })}
          />
          <div
            className="fxe-shockwave absolute z-10 rounded-full"
            style={{
              width: 112,
              height: 112,
              border: '4px solid #fcd34d',
              boxShadow: '0 0 40px rgba(251,146,60,0.9)',
            }}
          />
          <div className="fxe-pet-reveal relative z-20 flex flex-col items-center">
            <img
              src={img('pet')}
              alt=""
              style={imgStyle({ width: 130, height: 'auto', filter: 'drop-shadow(0 10px 24px rgba(168,85,247,0.8))' })}
            />
          </div>
          <div
            className="fxe-logo relative z-30 rounded-full px-4 py-0.5 shadow-lg"
            style={{
              marginTop: -8,
              background: 'linear-gradient(90deg,#7e22ce,#c026d3,#f59e0b)',
              border: '1px solid rgba(253,230,138,.8)',
            }}
          >
            <span className="text-sm font-black tracking-widest text-white" style={{ textShadow: '0 1px 4px rgba(0,0,0,.5)' }}>
              FALLOU
            </span>
          </div>
        </div>
      ) : effectId === 'entry-ovo' ? (
        <div className="relative flex flex-col items-center justify-center" style={{ width: 300, height: 195 }}>
          <div className="fxe-egg-wobble relative flex items-center justify-center" style={{ width: 140, height: 165 }}>
            <img
              src={img('pet')}
              alt=""
              className="fxe-pet-hatch absolute z-10"
              style={imgStyle({ top: 4, width: 124, height: 'auto', filter: 'drop-shadow(0 10px 22px rgba(192,132,252,0.85))' })}
            />
            <img
              src={img('eggBottom')}
              alt=""
              className="absolute inset-0 z-20 h-full w-full object-contain"
              style={imgStyle()}
            />
            <img
              src={img('eggTop')}
              alt=""
              className="fxe-egg-top absolute inset-0 z-30 h-full w-full object-contain"
              style={imgStyle()}
            />
          </div>
        </div>
      ) : effectId === 'entry-hypercar' ? (
        <div className="fxe-car relative flex flex-col items-center justify-center" style={{ width: 360 }}>
          <div
            style={{
              position: 'absolute', bottom: 6, width: '82%', height: 22, zIndex: 0,
              background: 'radial-gradient(ellipse at center, rgba(168,85,247,0.75) 0%, rgba(15,23,42,0.85) 55%, transparent 78%)',
              filter: 'blur(6px)',
            }}
          />
          <div
            className="fxe-headlight"
            style={{
              position: 'absolute', right: -10, bottom: '34%', width: 90, height: 44, zIndex: 3, pointerEvents: 'none',
              background: 'radial-gradient(ellipse at left center, rgba(224,242,254,0.85) 0%, rgba(168,85,247,0.35) 45%, transparent 75%)',
              filter: 'blur(5px)',
            }}
          />
          <img
            src={img('supercar')}
            alt=""
            className="relative z-10 h-auto w-full"
            style={imgStyle({ filter: 'drop-shadow(0 14px 24px rgba(0,0,0,0.85))' })}
          />
        </div>
      ) : effectId === 'entry-moto' ? (
        <div className="fxe-car relative flex flex-col items-center justify-center" style={{ width: 330 }}>
          <div
            style={{
              position: 'absolute', bottom: 4, width: '78%', height: 18, zIndex: 0,
              background: 'radial-gradient(ellipse at center, rgba(34,211,238,0.75) 0%, rgba(232,121,249,0.5) 55%, transparent 80%)',
              filter: 'blur(6px)',
            }}
          />
          <img
            src={img('cyberbike')}
            alt=""
            className="relative z-10 h-auto w-full"
            style={imgStyle({ filter: 'drop-shadow(0 14px 22px rgba(0,0,0,0.85))' })}
          />
        </div>
      ) : effectId === 'entry-dragao' ? (
        <div className="fxe-phoenix relative flex flex-col items-center justify-center" style={{ width: 340 }}>
          <div
            style={{
              position: 'absolute', inset: '10%', zIndex: 0,
              background: 'radial-gradient(circle, rgba(251,191,36,0.35) 0%, transparent 70%)',
              filter: 'blur(12px)',
            }}
          />
          <img
            src={img('dragon')}
            alt=""
            className="relative z-10 h-auto w-full"
            style={imgStyle({ filter: 'drop-shadow(0 14px 26px rgba(239,68,68,0.55))' })}
          />
        </div>
      ) : effectId === 'entry-helicoptero' ? (
        <div className="fxe-heli relative flex flex-col items-center justify-center" style={{ width: 350 }}>
          <div
            className="fxe-headlight"
            style={{
              position: 'absolute', right: '8%', bottom: -14, width: 130, height: 60, zIndex: 1,
              background: 'radial-gradient(ellipse at top left, rgba(254,249,195,0.65) 0%, transparent 75%)',
              filter: 'blur(6px)',
            }}
          />
          <img
            src={img('heli')}
            alt=""
            className="relative z-10 h-auto w-full"
            style={imgStyle({ filter: 'drop-shadow(0 16px 26px rgba(0,0,0,0.85))' })}
          />
        </div>
      ) : effectId === 'entry-treno' ? (
        <div className="fxe-sleigh relative flex flex-col items-center justify-center" style={{ width: 330 }}>
          <div
            style={{
              position: 'absolute', bottom: 2, width: '82%', height: 20, zIndex: 0,
              background: 'radial-gradient(ellipse at center, rgba(251,191,36,0.6) 0%, transparent 75%)',
              filter: 'blur(6px)',
            }}
          />
          <img
            src={img('sleigh')}
            alt=""
            className="relative z-10 h-auto w-full"
            style={imgStyle({ filter: 'drop-shadow(0 14px 24px rgba(0,0,0,0.85))' })}
          />
        </div>
      ) : effectId === 'entry-fenix' ? (
        <div className="fxe-phoenix flex justify-center" style={{ width: 260 }}>
          <svg viewBox="0 0 240 160" className="h-auto w-full" style={{ filter: 'drop-shadow(0 10px 24px rgba(249,115,22,0.7))' }}>
            <defs>
              <linearGradient id="fxePhxFire" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#dc2626" />
                <stop offset="55%" stopColor="#f97316" />
                <stop offset="100%" stopColor="#fef08a" />
              </linearGradient>
            </defs>
            <g className="fxe-wing">
              <path d="M120,84 C84,42 36,28 16,52 C42,58 62,72 78,86 C48,80 28,88 20,104 C50,98 84,96 112,94 Z" fill="url(#fxePhxFire)" stroke="#fef9c3" strokeWidth="1.2" />
              <path d="M120,84 C156,42 204,28 224,52 C198,58 178,72 162,86 C192,80 212,88 220,104 C190,98 156,96 128,94 Z" fill="url(#fxePhxFire)" stroke="#fef9c3" strokeWidth="1.2" />
            </g>
            <path d="M120,38 C128,54 134,76 120,126 C106,76 112,54 120,38 Z" fill="#fef08a" stroke="#ea580c" strokeWidth="1.5" />
            <path d="M110,116 L120,152 L130,116 Z" fill="#f97316" />
            <circle cx="116" cy="54" r="2.2" fill="#7f1d1d" />
            <circle cx="124" cy="54" r="2.2" fill="#7f1d1d" />
          </svg>
        </div>
      ) : effectId === 'entry-nave' ? (
        <div className="fxe-ufo flex justify-center" style={{ width: 260 }}>
          <svg viewBox="0 0 240 160" className="h-auto w-full" style={{ filter: 'drop-shadow(0 10px 24px rgba(34,211,238,0.65))' }}>
            <defs>
              <linearGradient id="fxeUfoBeam" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#e879f9" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon className="fxe-beam" points="92,70 148,70 184,156 56,156" fill="url(#fxeUfoBeam)" />
            <ellipse cx="120" cy="56" rx="34" ry="22" fill="#38bdf8" opacity="0.65" stroke="#e0f2fe" strokeWidth="1.5" />
            <ellipse cx="120" cy="64" rx="78" ry="18" fill="#1e1b4b" stroke="#22d3ee" strokeWidth="2.5" />
            <circle cx="72" cy="64" r="3.5" fill="#e879f9" />
            <circle cx="96" cy="68" r="3.5" fill="#fef08a" />
            <circle cx="120" cy="70" r="3.5" fill="#22d3ee" />
            <circle cx="144" cy="68" r="3.5" fill="#fef08a" />
            <circle cx="168" cy="64" r="3.5" fill="#e879f9" />
          </svg>
        </div>
      ) : effectId === 'entry-tapete' ? (
        <div className="flex flex-col items-center" style={{ width: 300 }}>
          <svg viewBox="0 0 260 120" className="h-auto w-full">
            <g className="fxe-crown">
              <path d="M98,46 L104,22 L118,34 L130,14 L142,34 L156,22 L162,46 Z" fill="#fbbf24" stroke="#fef9c3" strokeWidth="1.5" strokeLinejoin="round" />
              <circle cx="130" cy="34" r="4" fill="#e11d48" />
            </g>
            <g className="fxe-carpet">
              <polygon points="40,74 220,74 246,110 14,110" fill="#9f1239" stroke="#fbbf24" strokeWidth="2.4" />
              <line x1="48" y1="80" x2="212" y2="80" stroke="#fde047" strokeWidth="1.2" strokeDasharray="6 4" />
            </g>
          </svg>
        </div>
      ) : null}
    </div>
  );
}

/** Faixa com o nome de quem entrou (desenho do zip: gradiente por efeito). */
export function EntryBanner({ name, effectId }: { name: string; effectId: string }) {
  const meta = ENTRY_EFFECT_META[effectId];
  if (!meta) return null;
  const initials = name.trim().slice(0, 2).toUpperCase() || 'FA';
  return (
    <div
      className="fxe-banner flex items-center gap-3 rounded-2xl px-4 py-2 shadow-2xl"
      style={{ background: meta.bannerBg, border: `1px solid ${meta.bannerBorder}`, backdropFilter: 'blur(8px)' }}
    >
      <div
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-white"
        style={{ background: '#9333ea', border: '2px solid #fcd34d' }}
      >
        {initials}
      </div>
      <div className="min-w-0 text-left">
        <p className="max-w-[220px] truncate text-sm font-extrabold text-white">{name}</p>
        <p className="text-[11px] text-slate-200">Acabou de entrar na sala!</p>
      </div>
    </div>
  );
}

/**
 * Prévia do efeito para a loja e a mochila: cena congelada no meio da
 * animação; tocando (loja), toca a animação em miniatura com o som
 * sincronizado e volta para a prévia parada. Na mochila é só a prévia
 * parada (`interactive={false}`), porque tocar no cartão veste o item.
 */
export function EntryEffectPreview({
  effectId,
  interactive = true,
}: {
  effectId: string;
  interactive?: boolean;
}) {
  const [playing, setPlaying] = useState(0);
  const [videoSrc, setVideoSrc] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const isVideo = isEntryVideoEffect(effectId);

  const play = () => {
    if (isVideo) {
      // Prévia silenciosa: miniatura muda em loop; tocar de novo para.
      if (playing > 0) {
        setPlaying(0);
        return;
      }
      setPlaying(1);
      const load = loadEntryVideo(effectId);
      if (load) {
        void load.then((src) => setVideoSrc(src)).catch(() => undefined);
      }
      return;
    }
    setPlaying((n) => n + 1);
    playEntryEffectSound(effectId, { force: true });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPlaying(0), 3900);
  };

  const scene = isVideo ? (
    <>
      {playing > 0 && videoSrc ? (
        <video
          src={videoSrc}
          poster={ENTRY_EFFECT_META[effectId]?.poster}
          autoPlay
          muted
          loop
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
          aria-label="Prévia silenciosa do efeito de entrada"
        />
      ) : (
        <img
          src={ENTRY_EFFECT_META[effectId]?.poster}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          style={imgStyle()}
        />
      )}
      {interactive && playing === 0 && (
        <span className="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-inkdeep/70 text-paper ring-1 ring-paper/30">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
          </svg>
        </span>
      )}
    </>
  ) : (
    <>
      <span
        className="absolute left-1/2 top-1/2 block"
        style={{ transform: 'translate(-50%, -50%) scale(0.44)' }}
      >
        <EntryEffectScene key={playing} effectId={effectId} animate={playing > 0} />
      </span>
      {interactive && playing === 0 && (
        <span className="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-inkdeep/70 text-paper ring-1 ring-paper/30">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
          </svg>
        </span>
      )}
    </>
  );

  if (!interactive) {
    return (
      <span className="relative block h-24 w-full overflow-hidden rounded-xl bg-ink/40">
        {scene}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={play}
      className="relative block h-24 w-full overflow-hidden rounded-xl bg-ink/40 active:scale-[0.98]"
      aria-label="Ver prévia do efeito de entrada"
      data-testid={`entry-preview-${effectId}`}
    >
      {scene}
    </button>
  );
}
