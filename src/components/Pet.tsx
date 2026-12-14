import { useEffect, useState } from 'react';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { PET_IMAGES } from '../assets/pets';
import { findAccessory } from '../lib/accessories';

/**
 * Mascote do app para ESTE usuário: depois do teste de personalidade,
 * o pet dele substitui o pet padrão em todo o app (só ele vê assim).
 * Fallou 2026: o acessório do pet vestido (loja) aparece por cima dele.
 */
export function myPetImage(): string {
  try {
    const pet = localStorage.getItem('fallou.myPet');
    if (pet && PET_IMAGES[pet]) return PET_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_LOGIN_IMAGE;
}

function equippedPetAccessory(): string | undefined {
  try {
    const raw = localStorage.getItem('fallou.social.accessories.v1');
    if (!raw) return undefined;
    const id = (JSON.parse(raw) as { equipped?: Record<string, string> }).equipped?.pet;
    return id && findAccessory('pet', id) ? id : undefined;
  } catch {
    return undefined;
  }
}

export default function Pet({
  size = 40,
  className = '',
  accessoryId,
}: {
  size?: number;
  className?: string;
  /** Prévia da loja: força um acessório; sem ele, usa o vestido. */
  accessoryId?: string | null;
}) {
  const [equipped, setEquipped] = useState<string | undefined>(() => equippedPetAccessory());
  useEffect(() => {
    const update = () => setEquipped(equippedPetAccessory());
    window.addEventListener('fallou:equipped-changed', update);
    return () => window.removeEventListener('fallou:equipped-changed', update);
  }, []);
  const item = findAccessory('pet', accessoryId === undefined ? (equipped ?? '') : (accessoryId ?? ''));
  return (
    <span
      className={`pet-float relative block shrink-0 ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Seu pet do Fallou"
    >
      <span className="block h-full w-full overflow-hidden rounded-full ring-1 ring-paper/20">
        <img src={myPetImage()} alt="" draggable={false} className="h-full w-full object-cover" />
      </span>
      {item?.image && (
        <img
          src={item.image}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="lazy"
          decoding="async"
          className={`pet-accessory-img ${item.animClass ?? ''}`}
        />
      )}
    </span>
  );
}
