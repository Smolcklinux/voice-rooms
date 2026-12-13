import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { PET_IMAGES } from '../assets/pets';

/**
 * Mascote do app para ESTE usuário: depois do teste de personalidade,
 * o pet dele substitui o pet padrão em todo o app (só ele vê assim).
 */
export function myPetImage(): string {
  try {
    const pet = localStorage.getItem('fallou.myPet');
    if (pet && PET_IMAGES[pet]) return PET_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_LOGIN_IMAGE;
}

export default function Pet({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`pet-float block shrink-0 overflow-hidden rounded-full ring-1 ring-paper/20 ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Seu pet do Fallou"
    >
      <img src={myPetImage()} alt="" draggable={false} className="h-full w-full object-cover" />
    </span>
  );
}
