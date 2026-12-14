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
/** Pet escolhido para EXIBIÇÃO no Estúdio (separado do pet de
 * personalidade do teste, que continua em fallou.myPet). */
export function myDisplayPetId(): string | null {
  try {
    const pet = localStorage.getItem('fallou.petDisplay');
    if (pet && PET_IMAGES[pet]) return pet;
  } catch { /* ignora */ }
  return null;
}

export function myPetImage(): string {
  try {
    const pet = myDisplayPetId() ?? localStorage.getItem('fallou.myPet');
    if (pet && PET_IMAGES[pet]) return PET_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_LOGIN_IMAGE;
}

/** Pet oficial de corpo inteiro do universo do usuário (pedestal do Estúdio). */
export function myPetFullImage(petId?: string | null): string {
  try {
    const pet = petId ?? myDisplayPetId() ?? localStorage.getItem('fallou.myPet');
    if (pet && PET_FULL_IMAGES[pet]) return PET_FULL_IMAGES[pet];
  } catch { /* ignora */ }
  return PET_FULL_IMAGES.carismatico;
}

/** Aura de cada pet oficial: brilho discreto e parado atrás dele. */
export const PET_AURAS: Record<string, string> = {
  carismatico: '#a855f7',
  astuto: '#22c55e',
  apaixonado: '#ec4899',
  energetico: '#f59e0b',
  misterioso: '#3b82f6',
  ousado: '#ef4444',
  calmo: '#38bdf8',
};

export function myPetAura(): string {
  try {
    const aura = localStorage.getItem('fallou.petAura');
    if (aura && PET_AURAS[aura]) return PET_AURAS[aura];
  } catch { /* ignora */ }
  return PET_AURAS.carismatico;
}

/**
 * Encaixe limpo de cada equipamento, POR PET (Gabriel, 2026-12-14:
 * "para cada pet é diferente" e bonitinho igual à grade aprovada).
 * Valores em % do palco quadrado do Estúdio, conferidos em composições
 * renderizadas item a item: coroa entre as orelhas, fone nas laterais
 * sem cobrir os olhos, óculos nos olhos, asas abertas atrás, capuz com
 * rosto visível, capa nos ombros na frente, cachecol no pescoço.
 * Os outros 5 pets têm arte menor no quadro e olhos mais baixos, por
 * isso escala e deslocamento próprios.
 */
export type PetSlotFit = { top: number; width: number; squash?: number };
export const PET_FIT: Record<string, { petW: number; petTop: number; slots: Record<string, PetSlotFit> }> = {
  carismatico: {
    petW: 70, petTop: 18,
    slots: {
      asas: { top: 19, width: 96 }, capa: { top: 62, width: 64 },
      capuz: { top: 12, width: 67 }, fone: { top: 7, width: 80 },
      coroa: { top: 7.5, width: 32 }, oculos: { top: 38, width: 56 },
      cachecol: { top: 66, width: 62, squash: 0.72 },
    },
  },
  astuto: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 22, width: 102 }, capa: { top: 66, width: 68 },
      capuz: { top: 15, width: 72 }, fone: { top: 10, width: 86 },
      coroa: { top: 10.5, width: 34 }, oculos: { top: 42.5, width: 60 },
      cachecol: { top: 70, width: 66, squash: 0.72 },
    },
  },
  apaixonado: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 22, width: 102 }, capa: { top: 66, width: 68 },
      capuz: { top: 15, width: 72 }, fone: { top: 10, width: 86 },
      coroa: { top: 10, width: 34 }, oculos: { top: 42, width: 60 },
      cachecol: { top: 70, width: 66, squash: 0.72 },
    },
  },
  energetico: {
    petW: 78, petTop: 13,
    slots: {
      asas: { top: 21, width: 102 }, capa: { top: 65, width: 68 },
      capuz: { top: 14, width: 72 }, fone: { top: 9, width: 86 },
      coroa: { top: 9, width: 34 }, oculos: { top: 41, width: 60 },
      cachecol: { top: 69, width: 66, squash: 0.72 },
    },
  },
  misterioso: {
    petW: 78, petTop: 15,
    slots: {
      asas: { top: 23, width: 102 }, capa: { top: 67, width: 68 },
      capuz: { top: 16, width: 72 }, fone: { top: 11, width: 86 },
      coroa: { top: 11.5, width: 34 }, oculos: { top: 44, width: 60 },
      cachecol: { top: 71, width: 66, squash: 0.72 },
    },
  },
  ousado: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 22, width: 102 }, capa: { top: 66, width: 68 },
      capuz: { top: 15, width: 72 }, fone: { top: 10, width: 86 },
      coroa: { top: 10, width: 34 }, oculos: { top: 42, width: 60 },
      cachecol: { top: 70, width: 66, squash: 0.72 },
    },
  },
};

const SLOT_ASPECT: Record<string, number> = {
  asas: 0.54, capa: 0.64, capuz: 1.22, fone: 0.89, coroa: 0.92, oculos: 0.39, cachecol: 0.57,
};

/** Centro exato onde o item pousa neste pet (% do palco) — a equipagem
 * animada de cada equipamento termina aqui, não num ponto genérico. */
export function petSlotLanding(petId: string, slot: string): { x: number; y: number; width: number } {
  const fit = (PET_FIT[petId] ?? PET_FIT.carismatico).slots[slot] ?? { top: 30, width: 50 };
  return { x: 50, y: fit.top + (fit.width * (SLOT_ASPECT[slot] ?? 0.8)) / 2, width: fit.width };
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
  const [, setDisplayTick] = useState(0);
  useEffect(() => {
    const update = () => {
      setEquipped(equippedPetItems());
      setSavedAura(myPetAura());
      setDisplayTick((n) => n + 1);
    };
    window.addEventListener('fallou:equipped-changed', update);
    return () => window.removeEventListener('fallou:equipped-changed', update);
  }, []);
  const ids =
    accessoryIds !== undefined
      ? (accessoryIds ?? [])
      : accessoryId !== undefined
        ? accessoryId ? [accessoryId] : []
        : petId
          ? [] // pet de outra pessoa sem itens informados: nunca veste os MEUS
          : equipped;
  const items = petItemsByIds(ids);
  // Só as asas ficam atrás; a capa veste na frente, nos ombros (grade).
  const behind = items.filter((i) => i.petSlot === 'asas');
  const front = items.filter((i) => i.petSlot !== 'asas');
  const auraColor = aura ?? (petId ? (PET_AURAS[petId] ?? PET_AURAS.carismatico) : savedAura);
  if (fullBody) {
    // Palco quadrado: encaixe por pet e por item (PET_FIT), igual à
    // grade aprovada. Com capuz, a coroa sobe para sentar sobre ele.
    const shownId = petId && PET_FIT[petId] ? petId : 'carismatico';
    const fit = PET_FIT[shownId];
    const hasCapuz = items.some((i) => i.petSlot === 'capuz');
    const layer = (item: (typeof items)[number]) => {
      const slotFit = fit.slots[item.petSlot ?? ''] ?? { top: 30, width: 50 };
      const top = item.petSlot === 'coroa' && hasCapuz ? slotFit.top - 2 : slotFit.top;
      return (
        <img
          key={item.id}
          src={item.image}
          alt=""
          aria-hidden="true"
          draggable={false}
          loading="lazy"
          decoding="async"
          className={`pet-full-layer pet-full-layer-${item.petSlot} ${item.animClass ?? ''}`}
          style={{
            top: `${top}%`,
            width: `${slotFit.width}%`,
            ...(slotFit.squash ? { transform: `scaleY(${slotFit.squash})`, transformOrigin: 'top center' } : {}),
          }}
        />
      );
    };
    return (
      <span
        className={`relative block shrink-0 ${className}`}
        style={{ width: size, height: size }}
        role="img"
        aria-label="Seu pet do Fallou"
      >
        {behind.map(layer)}
        <img
          src={myPetFullImage(petId)}
          alt=""
          draggable={false}
          className="absolute inset-x-0 z-[1] mx-auto object-contain"
          style={{
            top: `${fit.petTop}%`,
            width: `${fit.petW}%`,
            filter: `drop-shadow(0 10px 18px rgba(0,0,0,.45)) drop-shadow(0 0 ${Math.max(5, size / 14)}px ${auraColor}2e)`,
          }}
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
        <img src={petId && PET_IMAGES[petId] ? PET_IMAGES[petId] : myPetImage()} alt="" draggable={false} className="h-full w-full object-cover" />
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
