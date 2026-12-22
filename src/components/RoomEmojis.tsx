import { useState } from 'react';
import { AnimatedEmojiView } from './AnimatedEmoji';

/**
 * Emojis de sala do Fallou (Gabriel, 2026-12-22).
 *
 * Dois conjuntos na mesma grade:
 * 1. GIFs personalizados dos pets oficiais (arte do Gemini sobre os
 *    pets anexados, fundo transparente, ~1,8s: surge sobre a foto da
 *    cadeira, faz a ação e some). Beijinho e abraço têm esquerda e
 *    direita para interagir com a cadeira vizinha.
 * 2. Emojis normais animados — Animated Noto Emoji © Google, CC BY 4.0
 *    (ver AnimatedEmoji.tsx; crédito na grade).
 *
 * No fio, tudo viaja como reação com `animId`: `pet:<id>` para os GIFs
 * do pet e o código hexadecimal para os Noto. Quem recebe mostra sobre
 * a cadeira de quem mandou (SeatEmojiOverlay), por ~1,8s.
 */
export interface PetGifEmojiDef {
  id: string;
  label: string;
  /** Emoji de texto que viaja junto (fallback de cliente antigo). */
  emoji: string;
  /** Arquivo em public/pet-emojis/. */
  file: string;
}

export const PET_GIF_EMOJIS: PetGifEmojiDef[] = [
  { id: 'beijinho-esquerda', label: 'Beijinho p/ esquerda', emoji: '😘', file: 'fallou_beijinho_esquerda' },
  { id: 'beijinho-direita', label: 'Beijinho p/ direita', emoji: '😘', file: 'fallou_beijinho_direita' },
  { id: 'abraco-esquerda', label: 'Abraço p/ esquerda', emoji: '🤗', file: 'fallou_abraco_esquerda' },
  { id: 'abraco-direita', label: 'Abraço p/ direita', emoji: '🤗', file: 'fallou_abraco_direita' },
  { id: 'dancando', label: 'Dançando', emoji: '💃', file: 'fallou_dancando' },
  { id: 'rindo', label: 'Rindo', emoji: '😂', file: 'fallou_rindo' },
  { id: 'apaixonado', label: 'Apaixonado', emoji: '😍', file: 'fallou_apaixonado' },
  { id: 'bravo', label: 'Bravo', emoji: '😡', file: 'fallou_bravo' },
  { id: 'aplaudindo', label: 'Aplaudindo', emoji: '👏', file: 'fallou_aplaudindo' },
  { id: 'chorando-rindo', label: 'Chorando de rir', emoji: '🤣', file: 'fallou_chorando_rindo' },
  { id: 'surpreso', label: 'Surpreso', emoji: '😮', file: 'fallou_surpreso' },
  { id: 'dormindo', label: 'Dormindo', emoji: '😴', file: 'fallou_dormindo' },
];

export const PET_GIF_ANIM_IDS = new Set(PET_GIF_EMOJIS.map((d) => `pet:${d.id}`));

export function findPetGifEmoji(animId: string | undefined): PetGifEmojiDef | undefined {
  if (!animId?.startsWith('pet:')) return undefined;
  return PET_GIF_EMOJIS.find((d) => d.id === animId.slice(4));
}

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Botão do GIF do pet na grade: pôster parado (webp leve em SVG); o GIF só
 * (embutido em .svg texto, pois o snapshot-push não aceita binário) só
 * anima no item sob hover/foco — 12 GIFs em loop ao mesmo tempo
 * pesariam no celular fraco. No toque, a animação é na cadeira.
 */
export function PetGifEmojiButton({
  def,
  disabled,
  onTap,
}: {
  def: PetGifEmojiDef;
  disabled?: boolean;
  onTap: (def: PetGifEmojiDef) => void;
}) {
  const [active, setActive] = useState(false);
  const showGif = active && !reducedMotion();
  return (
    <button
      onClick={() => onTap(def)}
      disabled={disabled}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      data-animated={showGif || undefined}
      className="flex flex-col items-center gap-1 rounded-xl bg-ink px-1 py-2 ring-1 ring-paper/10 transition active:scale-90 disabled:opacity-40"
      aria-label={def.label}
    >
      <img
        src={`/pet-emojis/${def.file}${showGif ? '.svg' : '-poster.svg'}`}
        alt=""
        width={52}
        height={52}
        loading="lazy"
        draggable={false}
        className="h-[52px] w-[52px] object-contain"
      />
      <span className="text-[10px] font-medium leading-tight text-mist">{def.label}</span>
    </button>
  );
}

/**
 * Emoji sobre a foto da cadeira de quem mandou (~1,8s e some; quem
 * tira da tela é o pai, com SEAT_EMOJI_MS). GIF do pet maior que a
 * foto, sem roubar toque e sem cobrir o mute (z abaixo dele).
 */
export function SeatEmojiOverlay({ animId, emoji }: { animId?: string; emoji: string }) {
  const pet = findPetGifEmoji(animId);
  return (
    <span
      aria-hidden="true"
      className="seat-emoji-pop pointer-events-none absolute -inset-[18%] z-20 flex items-center justify-center"
    >
      {pet ? (
        <img
          src={`/pet-emojis/${pet.file}${reducedMotion() ? '-poster.svg' : '.svg'}`}
          alt=""
          draggable={false}
          className="h-full w-full object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]"
        />
      ) : animId ? (
        <AnimatedEmojiView animId={animId} size={72} />
      ) : (
        <span className="text-6xl leading-none drop-shadow-[0_4px_10px_rgba(0,0,0,0.45)]">
          {emoji}
        </span>
      )}
    </span>
  );
}
