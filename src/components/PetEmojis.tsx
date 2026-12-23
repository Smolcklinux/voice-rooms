import { useState } from 'react';
import Pet from './Pet';

/**
 * Emojis animados do pet (o pet de verdade do Fallou, da tela de login).
 * Cada um é o pet com um selinho de emoji: joinha, abraço, coração e
 * apaixonado — cada um com sua própria animação. Tocar solta o efeito fofo
 * na sala (corações + o pet subindo na tela, como as reações) e aquece a
 * sala um pouco.
 */
export type PetReactionKind = 'joinha' | 'abraco' | 'coracao' | 'apaixonado';

export interface PetReactionDef {
  kind: PetReactionKind;
  label: string;
  /** Emoji que viaja para todo mundo na sala (canal de dados do motor). */
  emoji: string;
  /** Classe de animação do card. */
  anim: string;
}

export const PET_REACTIONS: PetReactionDef[] = [
  { kind: 'joinha', label: 'Joinha', emoji: '👍', anim: 'pet-wiggle' },
  { kind: 'abraco', label: 'Abraço', emoji: '🤗', anim: 'pet-hug' },
  { kind: 'coracao', label: 'Coração', emoji: '❤️', anim: 'pet-beat' },
  { kind: 'apaixonado', label: 'Apaixonado', emoji: '😍', anim: 'pet-float' },
];

export function PetEmojiButton({
  def,
  size = 52,
  disabled,
  onTap,
}: {
  def: PetReactionDef;
  size?: number;
  disabled?: boolean;
  onTap: (def: PetReactionDef) => void;
}) {
  // Item 24 do check-up 2026-12-16: os 4 pets da grade ficam parados
  // (pôster); só o sob hover/foco anima. No toque, a reação animada
  // acontece na sala.
  const [active, setActive] = useState(false);
  return (
    <button
      onClick={() => onTap(def)}
      disabled={disabled}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      data-animated={active || undefined}
      className="flex flex-col items-center gap-1.5 active:scale-90 disabled:opacity-40"
      aria-label={def.label}
    >
      <span className={`relative block ${active ? def.anim : ''}`}>
        <Pet size={size} />
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-panel text-base ring-1 ring-paper/20">
          {def.emoji}
        </span>
      </span>
      <span className="text-[11px] font-medium text-mist">{def.label}</span>
    </button>
  );
}

/** Card com os 4 emojis animados do pet. */
export default function PetEmojiCard({ onTap, disabled }: { onTap: (def: PetReactionDef) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-around gap-2 rounded-2xl bg-panel px-3 py-3 ring-1 ring-paper/10">
      {PET_REACTIONS.map((def) => (
        <PetEmojiButton key={def.kind} def={def} disabled={disabled} onTap={onTap} />
      ))}
    </div>
  );
}
