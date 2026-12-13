/**
 * Arte 3D própria dos presentes do Fallou.
 *
 * Cada presente é um SVG desenhado aqui (formas, facetas, gradientes,
 * brilho especular e sombra de contato) — nenhum asset, fonte ou desenho
 * de terceiros e nenhum emoji. A profundidade vem das camadas: cópia
 * escura deslocada (extrusão), faces claras/escuras e luz no topo.
 * A cena animada (órbitas, pedestal, perspectiva) mora no GiftAnimation.
 */
import { useId } from 'react';

type P = { g: (n: string) => string; color: string };

function Rose({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="58" rx="13" ry="3" fill="#000" opacity=".28" />
      <path d="M32 34c0 8-1 14-3 22" stroke="#15803d" strokeWidth="3.4" strokeLinecap="round" fill="none" />
      <path d="M30 46c-7-1-11-5-12-11 6 0 11 3 12 11z" fill={`url(#${g('leaf')})`} />
      <path d="M31 50c6-2 9-6 10-12-6 1-10 5-10 12z" fill={`url(#${g('leaf')})`} opacity=".85" />
      {/* pétalas externas em camadas (fundo escuro -> frente clara) */}
      <g fill={`url(#${g('petalD')})`}>
        <ellipse cx="19" cy="24" rx="9" ry="12" transform="rotate(-38 19 24)" />
        <ellipse cx="45" cy="24" rx="9" ry="12" transform="rotate(38 45 24)" />
        <ellipse cx="32" cy="15" rx="10" ry="12" />
      </g>
      <g fill={`url(#${g('petal')})`}>
        <ellipse cx="23" cy="27" rx="8.5" ry="11" transform="rotate(-26 23 27)" />
        <ellipse cx="41" cy="27" rx="8.5" ry="11" transform="rotate(26 41 27)" />
        <ellipse cx="32" cy="30" rx="10" ry="11" />
      </g>
      <path d="M32 17c5 0 8 3.4 8 7.6 0 5-3.6 8.4-8 8.4s-8-3.4-8-8.4c0-4.2 3-7.6 8-7.6z" fill={`url(#${g('petalL')})`} />
      <path d="M32 21c3 0 5 2 5 4.6 0 3-2.2 5-5 5s-5-2-5-5c0-2.6 2-4.6 5-4.6z" fill="#9f1239" />
      <path d="M32 24.2c1.7 0 2.8 1.1 2.8 2.5 0 1.6-1.2 2.7-2.8 2.7s-2.8-1.1-2.8-2.7c0-1.4 1.1-2.5 2.8-2.5z" fill="#fb7185" />
      <ellipse cx="25" cy="19" rx="5" ry="2.6" fill="#fff" opacity=".35" transform="rotate(-24 25 19)" />
    </>
  );
}

function Heart({ g }: P) {
  const d = 'M32 55C18 43 9 34.5 9 24.6 9 16.8 14.8 11 21.6 11c4.2 0 8.2 2.2 10.4 5.8C34.2 13.2 38.2 11 42.4 11 49.2 11 55 16.8 55 24.6 55 34.5 46 43 32 55z';
  return (
    <>
      <ellipse cx="32" cy="58" rx="15" ry="3.2" fill="#000" opacity=".28" />
      <path d={d} fill="#831843" transform="translate(0 3.2)" />
      <path d={d} fill={`url(#${g('main')})`} />
      <path d="M32 55C18 43 9 34.5 9 24.6 9 16.8 14.8 11 21.6 11c4.2 0 8.2 2.2 10.4 5.8V55z" fill="#fff" opacity=".14" />
      <ellipse cx="21" cy="20" rx="6.5" ry="3.6" fill="#fff" opacity=".55" transform="rotate(-28 21 20)" />
      <circle cx="45" cy="17" r="1.8" fill="#fff" opacity=".8" />
    </>
  );
}

function Kiss({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="52" rx="17" ry="3.4" fill="#000" opacity=".28" />
      <path d="M4 31c7-9 16-11 28-4 12-7 21-5 28 4-3 13-14 21-28 21S7 44 4 31z" fill="#881337" transform="translate(0 3)" />
      <path d="M4 30c7-10 16-12 28-4 12-8 21-6 28 4-4 3-9 4.4-14 4.2-5-.2-9.6-1.6-14-4-4.4 2.4-9 3.8-14 4C13 34.4 8 33 4 30z" fill={`url(#${g('main')})`} />
      <path d="M5 31.5c8 3.4 17 3.2 27-.8 10 4 19 4.2 27 .8-3.4 11.6-14 18.5-27 18.5S8.4 43.1 5 31.5z" fill={`url(#${g('lipL')})`} />
      <path d="M12 36c6 5 13 7.4 20 7.4" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity=".45" />
      <ellipse cx="20" cy="24" rx="6" ry="2.4" fill="#fff" opacity=".4" transform="rotate(-16 20 24)" />
    </>
  );
}

function Beer({ g }: P) {
  return (
    <>
      <ellipse cx="30" cy="58" rx="15" ry="3.2" fill="#000" opacity=".3" />
      <path d="M44 24h4a8 8 0 0 1 0 16h-4" fill="none" stroke="#d97706" strokeWidth="5" />
      <path d="M44 24h4a8 8 0 0 1 0 16h-4" fill="none" stroke="#fbbf24" strokeWidth="2.4" />
      <path d="M15 18h30l-2.4 34a5 5 0 0 1-5 4.6H22.4a5 5 0 0 1-5-4.6L15 18z" fill={`url(#${g('main')})`} />
      <path d="M15 18h30l-.7 9H15.7L15 18z" fill="#fff7ed" opacity=".9" />
      <g fill="#fff7ed">
        <circle cx="19" cy="16" r="6" /><circle cx="28" cy="12.5" r="7" /><circle cx="37" cy="13.5" r="6.4" /><circle cx="44" cy="17" r="5" />
      </g>
      <g fill="#fff" opacity=".5">
        <circle cx="24" cy="42" r="2.2" /><circle cx="32" cy="36" r="1.7" /><circle cx="27" cy="49" r="1.5" /><circle cx="37" cy="45" r="2" />
      </g>
      <path d="M20 24l1.6 27" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" opacity=".38" />
      <path d="M17.8 52h24.4" stroke="#92400e" strokeWidth="2.6" strokeLinecap="round" opacity=".65" />
    </>
  );
}

function Cake({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="57" rx="22" ry="4" fill="#000" opacity=".3" />
      <ellipse cx="32" cy="54" rx="23" ry="4.6" fill={`url(#${g('plate')})`} />
      <path d="M13 38h38v11a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V38z" fill={`url(#${g('main')})`} />
      <ellipse cx="32" cy="38" rx="19" ry="4.4" fill="#fbcfe8" />
      <path d="M18 27h28v9a3.6 3.6 0 0 1-3.6 3.6H21.6A3.6 3.6 0 0 1 18 36v-9z" fill={`url(#${g('tier2')})`} />
      <ellipse cx="32" cy="27" rx="14" ry="3.8" fill="#fdf2f8" />
      <g fill="#fff" opacity=".85">
        <circle cx="22" cy="45" r="1.7" /><circle cx="32" cy="47" r="1.7" /><circle cx="42" cy="45" r="1.7" /><circle cx="27" cy="33" r="1.4" /><circle cx="37" cy="33" r="1.4" />
      </g>
      {[24, 32, 40].map((x) => (
        <g key={x}>
          <rect x={x - 1.6} y="16" width="3.2" height="9" rx="1.4" fill="#7c3aed" />
          <path d={`M${x} 8c2.2 2.6 2.6 4.6 0 7-2.6-2.4-2.2-4.4 0-7z`} fill={`url(#${g('flame')})`} />
        </g>
      ))}
      <path d="M16 41v8" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".3" />
    </>
  );
}

function Crown({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="56" rx="19" ry="3.6" fill="#000" opacity=".3" />
      <path d="M8 44l-2.4-24 13 9L32 12l13.4 17 13-9L56 44H8z" fill={`url(#${g('main')})`} />
      <path d="M8 44l-2.4-24 13 9L32 12v32H8z" fill="#fff" opacity=".16" />
      <path d="M32 12l13.4 17 13-9L56 44H32V12z" fill="#92400e" opacity=".22" />
      <path d="M8 44h48l-2 8a3 3 0 0 1-3 2.4H13A3 3 0 0 1 10 52L8 44z" fill={`url(#${g('band')})`} />
      <g>
        <circle cx="6" cy="17" r="3.4" fill="#fde68a" /><circle cx="32" cy="9" r="3.8" fill="#fde68a" /><circle cx="58" cy="17" r="3.4" fill="#fde68a" />
        <circle cx="32" cy="34" r="4.6" fill="#e11d48" /><circle cx="18" cy="38" r="3.4" fill="#2563eb" /><circle cx="46" cy="38" r="3.4" fill="#059669" />
        <circle cx="30.4" cy="32.4" r="1.4" fill="#fff" opacity=".85" />
        {[16, 24, 32, 40, 48].map((x) => <circle key={x} cx={x} cy="49" r="1.9" fill="#fff7ed" />)}
      </g>
    </>
  );
}

function Car({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="53" rx="25" ry="3.6" fill="#000" opacity=".35" />
      <path d="M13 34l5.4-11A6 6 0 0 1 23.8 20h13a7 7 0 0 1 5.6 2.8L49 34z" fill={`url(#${g('main')})`} />
      <path d="M18 33l4.2-8.6A3.4 3.4 0 0 1 25.3 23h5.2V33H18z" fill="#bae6fd" />
      <path d="M33.5 23h3.4a4 4 0 0 1 3.2 1.7L45 33H33.5V23z" fill="#7dd3fc" />
      <path d="M5 42c0-4.4 3.4-7 8-7.6l38-1.2c5 .4 8 3 8 7.2V47a3 3 0 0 1-3 3h-3.4a8.5 8.5 0 0 0-16.6 0H27a8.5 8.5 0 0 0-16.6 0H8a3 3 0 0 1-3-3v-5z" fill={`url(#${g('body')})`} />
      <path d="M6 40h52" stroke="#fff" strokeWidth="2" opacity=".35" />
      <circle cx="55" cy="40" r="2.6" fill="#fef08a" /><circle cx="8.5" cy="40" r="2.2" fill="#fecaca" />
      {[18.7, 44.3].map((x) => (
        <g key={x}>
          <circle cx={x} cy="49" r="7" fill="#111827" /><circle cx={x} cy="49" r="4" fill="#9ca3af" /><circle cx={x} cy="49" r="1.7" fill="#e5e7eb" />
        </g>
      ))}
      <path d="M14 37c8-1.6 24-2 38-.6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" fill="none" opacity=".4" />
    </>
  );
}

function Rocket({ g }: P) {
  return (
    <>
      <path d="M32 43c4.6 4.8 5.4 10 0 17-5.4-7-4.6-12.2 0-17z" fill={`url(#${g('flame')})`} />
      <path d="M32 47c2.4 2.8 2.8 5.6 0 9.4-2.8-3.8-2.4-6.6 0-9.4z" fill="#fef08a" />
      <path d="M22 34c-5.4 2-9 7-10 14 4.6-.6 8.6-2.4 11.4-5.4L22 34z" fill="#dc2626" />
      <path d="M42 34c5.4 2 9 7 10 14-4.6-.6-8.6-2.4-11.4-5.4L42 34z" fill="#b91c1c" />
      <path d="M32 3c7.4 6.4 11 15 11 24.6 0 6.8-2.2 12.4-6 16.4H27c-3.8-4-6-9.6-6-16.4C21 18 24.6 9.4 32 3z" fill={`url(#${g('main')})`} />
      <path d="M32 3c7.4 6.4 11 15 11 24.6 0 6.8-2.2 12.4-6 16.4h-5V3z" fill="#6d28d9" opacity=".28" />
      <path d="M21.4 24h21.2" stroke="#7c3aed" strokeWidth="3" opacity=".55" />
      <circle cx="32" cy="22" r="6.4" fill="#312e81" /><circle cx="32" cy="22" r="4.8" fill={`url(#${g('glass')})`} />
      <ellipse cx="30" cy="20" rx="2.4" ry="1.4" fill="#fff" opacity=".8" transform="rotate(-24 30 20)" />
      <path d="M25 10c-1.8 4-2.6 8.4-2.4 13" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity=".55" />
    </>
  );
}

function Diamond({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="57" rx="14" ry="3" fill="#000" opacity=".28" />
      <polygon points="18,10 46,10 57,25 32,55 7,25" fill={`url(#${g('main')})`} />
      <polygon points="18,10 32,10 25,25 7,25" fill="#e0f2fe" opacity=".9" />
      <polygon points="32,10 46,10 57,25 39,25" fill="#7dd3fc" opacity=".85" />
      <polygon points="25,25 39,25 32,55" fill="#38bdf8" opacity=".75" />
      <polygon points="7,25 25,25 32,55" fill="#0284c7" opacity=".55" />
      <polygon points="39,25 57,25 32,55" fill="#0369a1" opacity=".5" />
      <path d="M7 25h50M18 10l7 15 7-15 7 15 7-15" stroke="#f0f9ff" strokeWidth="1.6" fill="none" opacity=".9" />
      <path d="M50 5l1.2 3.8L55 10l-3.8 1.2L50 15l-1.2-3.8L45 10l3.8-1.2L50 5z" fill="#fff" />
      <circle cx="16" cy="16" r="1.8" fill="#fff" />
    </>
  );
}

function Castle({ g }: P) {
  return (
    <>
      <ellipse cx="32" cy="57" rx="23" ry="3.8" fill="#000" opacity=".32" />
      <rect x="10" y="26" width="11" height="28" rx="2" fill={`url(#${g('tower')})`} />
      <rect x="43" y="26" width="11" height="28" rx="2" fill={`url(#${g('tower')})`} />
      <rect x="24" y="18" width="16" height="36" rx="2" fill={`url(#${g('main')})`} />
      <path d="M8 27l7.5-11L23 27z" fill="#7c3aed" /><path d="M41 27l7.5-11L56 27z" fill="#6d28d9" />
      <path d="M22 19l10-14 10 14z" fill={`url(#${g('roof')})`} />
      <path d="M32 5v-3" stroke="#e9d5ff" strokeWidth="1.8" /><path d="M32 2l7 2.2-7 2.4z" fill="#ec4899" />
      <g fill="#fde68a">
        <rect x="13.6" y="33" width="3.8" height="6" rx="1.9" /><rect x="46.6" y="33" width="3.8" height="6" rx="1.9" />
        <rect x="30" y="24" width="4" height="6.4" rx="2" />
      </g>
      <path d="M27 54V44a5 5 0 0 1 10 0v10z" fill="#2e1065" />
      <path d="M32 39v15" stroke="#a78bfa" strokeWidth="1.6" />
      <g stroke="#ddd6fe" strokeWidth="1.3" opacity=".4">
        <path d="M12 44h7M45 44h7M26 36h12" />
      </g>
      <path d="M25 20v32" stroke="#fff" strokeWidth="2.4" opacity=".28" />
    </>
  );
}

const PALETTES: Record<string, [string, string, string]> = {
  rose: ['#fb7185', '#e11d48', '#881337'],
  heart: ['#f9a8d4', '#ec4899', '#9d174d'],
  kiss: ['#fda4af', '#f43f5e', '#9f1239'],
  beer: ['#fcd34d', '#f59e0b', '#b45309'],
  cake: ['#f9a8d4', '#ec4899', '#be185d'],
  crown: ['#fde68a', '#f59e0b', '#b45309'],
  car: ['#fca5a5', '#ef4444', '#991b1b'],
  rocket: ['#ddd6fe', '#8b5cf6', '#5b21b6'],
  diamond: ['#bae6fd', '#38bdf8', '#0369a1'],
  castle: ['#d8b4fe', '#a855f7', '#6b21a8'],
};

export function Gift3DIcon({ icon, color, size = 32 }: { icon: string; color: string; size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const g = (n: string) => `g3d-${uid}-${n}`;
  const [light, mid, dark] = PALETTES[icon] ?? [color, color, color];
  const p: P = { g, color };
  const body =
    icon === 'rose' ? <Rose {...p} /> :
    icon === 'heart' ? <Heart {...p} /> :
    icon === 'kiss' ? <Kiss {...p} /> :
    icon === 'beer' ? <Beer {...p} /> :
    icon === 'cake' ? <Cake {...p} /> :
    icon === 'crown' ? <Crown {...p} /> :
    icon === 'car' ? <Car {...p} /> :
    icon === 'rocket' ? <Rocket {...p} /> :
    icon === 'diamond' ? <Diamond {...p} /> :
    icon === 'castle' ? <Castle {...p} /> : (
      <>
        <ellipse cx="32" cy="56" rx="15" ry="3.4" fill="#000" opacity=".3" />
        <rect x="14" y="26" width="36" height="28" rx="4" fill={`url(#${g('main')})`} />
        <rect x="11" y="18" width="42" height="10" rx="3" fill={dark} />
        <rect x="29" y="18" width="6" height="36" fill="#fde68a" />
        <circle cx="25" cy="13" r="6" fill="none" stroke="#fde68a" strokeWidth="3.4" />
        <circle cx="39" cy="13" r="6" fill="none" stroke="#f59e0b" strokeWidth="3.4" />
      </>
    );
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id={g('main')} x1="0" y1="0" x2="0.7" y2="1">
          <stop offset="0" stopColor={light} /><stop offset=".52" stopColor={mid} /><stop offset="1" stopColor={dark} />
        </linearGradient>
        <linearGradient id={g('petal')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fda4af" /><stop offset="1" stopColor="#be123c" />
        </linearGradient>
        <linearGradient id={g('petalD')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e11d48" /><stop offset="1" stopColor="#881337" />
        </linearGradient>
        <radialGradient id={g('petalL')} cx=".38" cy=".3" r=".85">
          <stop offset="0" stopColor="#fecdd3" /><stop offset=".55" stopColor="#f43f5e" /><stop offset="1" stopColor="#9f1239" />
        </radialGradient>
        <linearGradient id={g('leaf')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4ade80" /><stop offset="1" stopColor="#166534" />
        </linearGradient>
        <linearGradient id={g('lipL')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fb7185" /><stop offset="1" stopColor="#be123c" />
        </linearGradient>
        <linearGradient id={g('tier2')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbcfe8" /><stop offset="1" stopColor="#db2777" />
        </linearGradient>
        <linearGradient id={g('plate')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e0e7ff" /><stop offset="1" stopColor="#818cf8" />
        </linearGradient>
        <linearGradient id={g('flame')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fef08a" /><stop offset=".55" stopColor="#f97316" /><stop offset="1" stopColor="#dc2626" />
        </linearGradient>
        <linearGradient id={g('band')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbbf24" /><stop offset="1" stopColor="#92400e" />
        </linearGradient>
        <linearGradient id={g('body')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f87171" /><stop offset=".55" stopColor="#dc2626" /><stop offset="1" stopColor="#7f1d1d" />
        </linearGradient>
        <radialGradient id={g('glass')} cx=".35" cy=".3" r=".9">
          <stop offset="0" stopColor="#e0f2fe" /><stop offset="1" stopColor="#0284c7" />
        </radialGradient>
        <linearGradient id={g('tower')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#c084fc" /><stop offset="1" stopColor="#7e22ce" />
        </linearGradient>
        <linearGradient id={g('roof')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e879f9" /><stop offset="1" stopColor="#86198f" />
        </linearGradient>
      </defs>
      {body}
    </svg>
  );
}
