import { PET_LOGIN_IMAGE } from '../assets/petLogin';

/**
 * O pet de verdade do Fallou (bolinha peluda lilás de headset) — a mesma
 * arte da tela de login. Corte quadrado centralizado (como o favicon) com
 * flutuação suave; `pet-float` já respeita `prefers-reduced-motion`.
 */
export default function Pet({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`pet-float block shrink-0 overflow-hidden rounded-full ring-1 ring-paper/20 ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Pet do Fallou"
    >
      <img
        src={PET_LOGIN_IMAGE}
        alt=""
        draggable={false}
        className="h-full w-full object-cover"
      />
    </span>
  );
}
