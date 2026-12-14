import { useEffect, useState } from 'react';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { PET_IMAGES } from '../assets/pets';
import { PET_FULL_IMAGES } from '../assets/petFull';
import { petItemsByIds } from '../lib/accessories';

/**
 * Mascote do app para ESTE usuário: depois do teste de personalidade,
 * o pet dele substitui o pet padrão em todo o app (só ele vê assim).
 * Estúdio do Pet: vários itens vestidos ao mesmo tempo, em camadas
 * (asas e capa atrás, capuz, fone, coroa, óculos e cachecol na frente).
 */
export function myPetImage(): string {
  try {
    const pet = localStorage.getItem('fallou.myPet');
    if (pet && PET_IMAGES[pet]) return PET_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_LOGIN_IMAGE;
}

/** Pet oficial de corpo inteiro do universo do usuário (pedestal do Estúdio). */
export function myPetFullImage(petId?: string | null): string {
  try {
    const pet = petId ?? localStorage.getItem('fallou.myPet');
    if (pet && PET_FULL_IMAGES[pet]) return PET_FULL_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_FULL_IMAGES.carismatico;
}

/** Auras do Estúdio do Pet (chips de humor): cor do anel/brilho do pet. */
export const PET_AURAS: Record<string, string> = {
  carismatico: '#a855f7',
  apaixonado: '#ec4899',
  energetico: '#f59e0b',
  calmo: '#38bdf8',
};

export function myPetAura(): string {
  try {
    const aura = localStorage.getItem('fallou.petAura');
    if (aura && PET_AURAS[aura]) return PET_AURAS[aura];
  } catch { /* ignora */ }
  return PET_AURAS.carismatico;
}

function equippedPetItems(): string[] {
  try {
    const raw = localStorage.getItem('fallou.social.accessories.v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { petEquipped?: string[]; equipped?: Record<string, string> };
    if (Array.isArray(parsed.petEquipped) && parsed.petEquipped.length) return parsed.petEquipped;
    return parsed.equipped?.pet ? [parsed.equipped.pet] : [];
  } catch {
    return [];
  }
}

export default function Pet({
  size = 40,
  className = '',
  accessoryId,
  accessoryIds,
  aura,
  fullBody = false,
  petId,
}: {
  size?: number;
  className?: string;
  /** Prévia da loja: força um acessório; sem ele, usa os vestidos. */
  accessoryId?: string | null;
  /** Estúdio do Pet: força a combinação em prévia. */
  accessoryIds?: string[] | null;
  /** Cor da aura em prévia (Estúdio); sem ela, usa a salva. */
  aura?: string;
  /** Pedestal do Estúdio: pet oficial de corpo inteiro, itens no corpo. */
  fullBody?: boolean;
  /** Universo do pet (Estúdio); sem ele, usa o salvo do usuário. */
  petId?: string | null;
}) {
  const [equipped, setEquipped] = useState<string[]>(() => equippedPetItems());
  const [savedAura, setSavedAura] = useState<string>(() => myPetAura());
  useEffect(() => {
    const update = () => {
      setEquipped(equippedPetItems());
      setSavedAura(myPetAura());
    };
    window.addEventListener('fallou:equipped-changed', update);
    return () => window.removeEventListener('fallou:equipped-changed', update);
  }, []);
  const ids =
    accessoryIds !== undefined
      ? (accessoryIds ?? [])
      : accessoryId !== undefined
        ? accessoryId ? [accessoryId] : []
        : equipped;
  const items = petItemsByIds(ids);
  const behind = items.filter((i) => i.petSlot === 'asas' || i.petSlot === 'capa');
  const front = items.filter((i) => i.petSlot !== 'asas' && i.petSlot !== 'capa');
  const auraColor = aura ?? savedAura;
  if (fullBody) {
    // Palco quadrado: pet oficial ocupando o centro, itens em camadas
    // ajustadas ao corpo inteiro (posições em .pet-full-layer-* no CSS).
    const layer = (item: (typeof items)[number]) => (
      <img
        key={item.id}
        src={item.image}
        alt=""
        aria-hidden="true"
        draggable={false}
        loading="lazy"
        decoding="async"
        className={`pet-full-layer pet-full-layer-${item.petSlot} ${item.animClass ?? ''}`}
      />
    );
    return (
      <span
        className={`pet-float relative block shrink-0 ${className}`}
        style={{ width: size, height: size }}
        role="img"
        aria-label="Seu pet do Fallou"
      >
        {behind.map(layer)}
        <img
          src={myPetFullImage(petId)}
          alt=""
          draggable={false}
          className="absolute inset-x-0 top-[16%] z-[1] mx-auto w-[78%] object-contain"
          style={{ filter: `drop-shadow(0 0 ${Math.max(8, size / 7)}px ${auraColor}66)` }}
        />
        {front.map(layer)}
      </span>
    );
  }
  return (
    <span
      className={`pet-float relative block shrink-0 ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="Seu pet do Fallou"
    >
      {behind.map((item) => (
        <img
          key={item.id}
          src={item.image}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="lazy"
          decoding="async"
          className={`pet-layer pet-layer-${item.petSlot} ${item.animClass ?? ''}`}
        />
      ))}
      <span
        className="relative z-[1] block h-full w-full overflow-hidden rounded-full"
        style={{ boxShadow: `0 0 0 1px ${auraColor}66, 0 0 ${Math.max(6, size / 4)}px ${auraColor}55` }}
      >
        <img src={myPetImage()} alt="" draggable={false} className="h-full w-full object-cover" />
      </span>
      {front.map((item) => (
        <img
          key={item.id}
          src={item.image}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="lazy"
          decoding="async"
          className={`pet-layer pet-layer-${item.petSlot} ${item.animClass ?? ''}`}
        />
      ))}
    </span>
  );
}
