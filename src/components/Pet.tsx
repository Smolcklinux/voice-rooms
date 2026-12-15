import { useEffect, useState } from 'react';
import { PET_LOGIN_IMAGE } from '../assets/petLogin';
import { PET_IMAGES } from '../assets/pets';
import { PET_FULL_IMAGES } from '../assets/petFull';
import { petItemsByIds } from '../lib/accessories';
import { KEYS, store } from '../lib/store';

/**
 * Mascote do app para ESTE usuário: depois do teste de personalidade,
 * o pet dele substitui o pet padrão em todo o app (só ele vê assim).
 * Estúdio do Pet: vários itens vestidos ao mesmo tempo, em camadas
 * (asas e capa atrás, capuz, fone, coroa, óculos e cachecol na frente).
 */
/** Pet escolhido para EXIBIÇÃO no Estúdio (separado do pet de
 * personalidade do teste, que continua em fallou.myPet). */
// Todas as chaves do pet são POR CONTA (store com sufixo do UID da
// sessão): antes eram globais e o pet/aura/itens de uma conta vazavam
// para outra no mesmo aparelho. Sem sessão, nada de pet de ninguém.
function hasSession(): boolean {
  return Boolean(store.getString(KEYS.session));
}

export function myDisplayPetId(): string | null {
  if (!hasSession()) return null;
  const pet = store.getString(KEYS.petDisplay);
  return pet && PET_IMAGES[pet] ? pet : null;
}

export function myPetId(): string | null {
  if (!hasSession()) return null;
  const pet = store.getString(KEYS.myPet);
  return pet && PET_IMAGES[pet] ? pet : null;
}

export function myPetImage(): string {
  const pet = myDisplayPetId() ?? myPetId();
  return pet && PET_IMAGES[pet] ? PET_IMAGES[pet] : PET_LOGIN_IMAGE;
}

/** Pet oficial de corpo inteiro do universo do usuário (pedestal do Estúdio). */
export function myPetFullImage(petId?: string | null): string {
  const pet = petId ?? myDisplayPetId() ?? myPetId();
  return pet && PET_FULL_IMAGES[pet] ? PET_FULL_IMAGES[pet] : PET_FULL_IMAGES.carismatico;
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

export function myPetAuraId(): string | null {
  if (!hasSession()) return null;
  const aura = store.getString(KEYS.petAura);
  return aura && PET_AURAS[aura] ? aura : null;
}

export function myPetAura(): string {
  const aura = myPetAuraId();
  return aura ? PET_AURAS[aura] : PET_AURAS.carismatico;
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
      asas: { top: 20, width: 94 }, capa: { top: 60, width: 68 },
      capuz: { top: 13, width: 65 }, fone: { top: 6, width: 82 },
      coroa: { top: 7, width: 34 }, oculos: { top: 37, width: 58 },
      cachecol: { top: 64, width: 66, squash: 0.5 },
    },
  },
  astuto: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 23, width: 98 }, capa: { top: 64, width: 72 },
      capuz: { top: 16, width: 70 }, fone: { top: 9, width: 88 },
      coroa: { top: 10, width: 36 }, oculos: { top: 41.5, width: 62 },
      cachecol: { top: 68, width: 70, squash: 0.5 },
    },
  },
  apaixonado: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 23, width: 98 }, capa: { top: 64, width: 72 },
      capuz: { top: 16, width: 70 }, fone: { top: 9, width: 88 },
      coroa: { top: 9.5, width: 36 }, oculos: { top: 41, width: 62 },
      cachecol: { top: 68, width: 70, squash: 0.5 },
    },
  },
  energetico: {
    petW: 78, petTop: 13,
    slots: {
      asas: { top: 22, width: 98 }, capa: { top: 63, width: 72 },
      capuz: { top: 15, width: 70 }, fone: { top: 8, width: 88 },
      coroa: { top: 8.5, width: 36 }, oculos: { top: 40, width: 62 },
      cachecol: { top: 67, width: 70, squash: 0.5 },
    },
  },
  misterioso: {
    petW: 78, petTop: 15,
    slots: {
      asas: { top: 24, width: 98 }, capa: { top: 65, width: 72 },
      capuz: { top: 17, width: 70 }, fone: { top: 10, width: 88 },
      coroa: { top: 11, width: 36 }, oculos: { top: 43, width: 62 },
      cachecol: { top: 69, width: 70, squash: 0.5 },
    },
  },
  ousado: {
    petW: 78, petTop: 14,
    slots: {
      asas: { top: 23, width: 98 }, capa: { top: 64, width: 72 },
      capuz: { top: 16, width: 70 }, fone: { top: 9, width: 88 },
      coroa: { top: 9.5, width: 36 }, oculos: { top: 41, width: 62 },
      cachecol: { top: 68, width: 70, squash: 0.5 },
    },
  },
};

const SLOT_ASPECT: Record<string, number> = {
  asas: 0.536, capa: 0.643, capuz: 1.219, fone: 0.89, coroa: 0.919, oculos: 0.388, cachecol: 0.792,
};

/** Proporção real (altura/largura) da arte de CADA item — headset e
 * fone neon dividem o lugar "fone", mas as artes têm alturas
 * diferentes; pousar pelo lugar genérico errava o centro de um deles. */
export const PET_ITEM_ASPECT: Record<string, number> = {
  'pet-headset-dourado': 0.862, 'pet-fone-neon': 0.911,
  'pet-coroa-real': 0.919, 'pet-oculos-cyber': 0.388,
  'pet-asas-anjo': 0.536, 'pet-capuz-misterioso': 1.219,
  'pet-capa-estelar': 0.643, 'pet-cachecol-vip': 0.792,
};

/** Centro exato onde o item pousa neste pet (% do palco) — a equipagem
 * animada de cada equipamento termina aqui, não num ponto genérico.
 * Leva em conta a proporção da arte DESTE item, o achatamento do
 * cachecol e a coroa subindo sobre o capuz, igual ao item já vestido:
 * sem isso o voo pousava fora do encaixe e dava um salto no fim. */
export function petSlotLanding(
  petId: string,
  slot: string,
  itemId?: string,
  hasCapuz = false,
): { x: number; y: number; width: number; squash: number } {
  const fit = (PET_FIT[petId] ?? PET_FIT.carismatico).slots[slot] ?? { top: 30, width: 50 };
  const top = slot === 'coroa' && hasCapuz ? fit.top - 2 : fit.top;
  const squash = fit.squash ?? 1;
  const aspect = (itemId && PET_ITEM_ASPECT[itemId]) || SLOT_ASPECT[slot] || 0.8;
  return { x: 50, y: top + (fit.width * aspect * squash) / 2, width: fit.width, squash };
}

function equippedPetItems(): string[] {
  // Mochila DESTA conta: a chave crua sem sufixo não existe mais (o
  // store grava com :uid), e ler a global fazia o pet vestido sumir
  // para o próprio dono e vazar entre contas no mesmo aparelho.
  if (!hasSession()) return [];
  const parsed = store.getJson<{ petEquipped?: string[]; equipped?: Record<string, string> }>(
    KEYS.accessories,
    {},
  );
  if (Array.isArray(parsed.petEquipped) && parsed.petEquipped.length) return parsed.petEquipped;
  return parsed.equipped?.pet ? [parsed.equipped.pet] : [];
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
  // Com item ATRÁS (asas), a composição é a do palco também fora do
  // Estúdio: no pet pequeno o círculo é uma foto OPACA que cobre as
  // asas inteiras — só as pontas vazavam para fora do círculo, tortas
  // e cortadas pelos contêineres (Eu/sala/Planeta/perfil ao sair da
  // sala). Com o pet transparente de corpo inteiro, as asas abrem
  // atrás dele igual à grade aprovada, em qualquer tamanho.
  if (fullBody || behind.length > 0) {
    // Palco quadrado: encaixe por pet e por item (PET_FIT), igual à
    // grade aprovada. Com capuz, a coroa sobe para sentar sobre ele.
    // Sem petId, o encaixe é o do MEU pet (antes caía sempre no
    // carismático e vestia os itens no corpo errado dos outros 5).
    const ownId = myDisplayPetId() ?? myPetId();
    const shownId =
      petId && PET_FIT[petId] ? petId : ownId && PET_FIT[ownId] ? ownId : 'carismatico';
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
            // Achatamento (cachecol) pela ALTURA, não por transform: a
            // animação de brilho do item anima transform e apagava o
            // scaleY, deixando o cachecol alto cobrindo o corpo.
            ...(slotFit.squash
              ? {
                  height: `${slotFit.width * (PET_ITEM_ASPECT[item.id] ?? 0.8) * slotFit.squash}%`,
                  objectFit: 'fill' as const,
                }
              : {}),
          }}
        />
      );
    };
    return (
      <span
        className={`${fullBody ? '' : 'pet-float '}relative block shrink-0 ${className}`}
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
