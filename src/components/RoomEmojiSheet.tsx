import { useRef, useState } from 'react';
import { Icon } from './icons';
import { ANIMATED_EMOJIS, AnimatedEmojiButton, type AnimatedEmojiDef, type EmojiCategory } from './AnimatedEmoji';
import { ALL_PET_GIF_EMOJIS, PetGifEmojiButton, type PetGifEmojiDef } from './RoomEmojis';
import { PET_REACTIONS, PetEmojiButton, type PetReactionDef } from './PetEmojis';

/**
 * Quadrado de emojis da sala (Gabriel, 2026-12-22 — variante B).
 *
 * Antes: uma folha única sem teto de altura e sem rolagem empilhava
 * pets + card do pet + Noto + reações (>900px); no celular o topo
 * (título, X e os emojis novos) saía da tela e não tinha como chegar
 * nele — "aba bugada, emojis novos em cima confuso".
 *
 * Agora: quadrado arredondado com altura limitada à tela, categorias
 * numa tira que arrasta para o lado (Pets/Dança/Festa/Risos/Amor/
 * Reações) e grade que rola para baixo dentro do quadrado. Clicar em
 * qualquer emoji fecha (quem fecha é o pai, na primeira linha do
 * handler — mesmo em cooldown); para mandar outro, toca de novo no
 * botão de emoji da barra, que reabre na última categoria.
 */

type SheetCategory = 'pets' | EmojiCategory;

const CATEGORIES: { id: SheetCategory; label: string }[] = [
  { id: 'pets', label: 'Pets' },
  { id: 'danca', label: 'Dança' },
  { id: 'festa', label: 'Festa' },
  { id: 'risos', label: 'Risos' },
  { id: 'amor', label: 'Amor' },
  { id: 'reacoes', label: 'Reações' },
];

/** Reações de texto: voam na tela de todo mundo (efeito antigo, mantido). */
export const SHEET_REACTION_EMOJIS = [
  '❤️', '😂', '👏', '🔥', '😮', '🎉', '😍', '👍',
  '🥳', '🤣', '😘', '🤗', '💃', '🎶', '✨', '💯',
  '🙏', '👌', '💪', '🌈', '🚀', '🎁', '🍻', '⭐',
  '💎', '👑', '🍀', '💜', '🫶',
];

export default function RoomEmojiSheet({
  open,
  cooldown,
  onClose,
  onPetGif,
  onPetReaction,
  onAnimated,
  onReaction,
}: {
  open: boolean;
  cooldown: boolean;
  onClose: () => void;
  onPetGif: (def: PetGifEmojiDef) => void;
  onPetReaction: (def: PetReactionDef) => void;
  onAnimated: (def: AnimatedEmojiDef) => void;
  onReaction: (emoji: string) => void;
}) {
  // Fica montado (o pai só alterna `open`): reabrir volta na última categoria.
  const [category, setCategory] = useState<SheetCategory>('pets');
  const railRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  if (!open) return null;

  const pickCategory = (id: SheetCategory, el: HTMLButtonElement) => {
    setCategory(id);
    // A categoria escolhida entra inteira na tira e a grade volta ao topo.
    el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    bodyRef.current?.scrollTo({ top: 0 });
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-inkdeep/80 p-3 sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Emojis da sala"
        className="flex h-[min(78dvh,600px)] w-full max-w-md animate-pop-in flex-col overflow-hidden rounded-[28px] bg-panel2 ring-1 ring-paper/15"
      >
        <div className="flex items-center justify-between px-4 pb-1 pt-3">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="smile" size={20} />
            Emojis
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar emojis"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* Categorias: arrasta para o lado para selecionar. */}
        <div
          ref={railRef}
          role="tablist"
          aria-label="Categorias de emojis"
          className="shop-scroll flex snap-x gap-2 overflow-x-auto overscroll-x-contain px-4 py-2 [touch-action:pan-x]"
        >
          {CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={(e) => pickCategory(cat.id, e.currentTarget)}
                className={`h-10 shrink-0 snap-start rounded-full px-4 text-sm font-semibold transition active:scale-95 ${
                  active
                    ? 'bg-brand text-white shadow-[0_6px_18px_rgba(139,92,246,0.45)]'
                    : 'bg-ink text-mist ring-1 ring-paper/10'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {cooldown && (
          <p className="px-4 pb-1 text-[11px] text-faint/70" role="status">
            Espera um pouquinho para mandar outro emoji…
          </p>
        )}

        {/* Grade: rola para baixo dentro do quadrado. */}
        <div
          ref={bodyRef}
          className="shop-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-1 [touch-action:pan-y]"
        >
          {category === 'pets' ? (
            <>
              <p className="text-xs font-medium text-faint/70">
                Pets do Fallou — aparece sobre a sua cadeira, todo mundo vê:
              </p>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {ALL_PET_GIF_EMOJIS.map((def) => (
                  <PetGifEmojiButton key={def.id} def={def} onTap={onPetGif} />
                ))}
              </div>
              <p className="mt-4 text-xs font-medium text-faint/70">
                Reações do pet — o pet sobe na tela com corações:
              </p>
              <div className="mt-2 grid grid-cols-4 gap-2 rounded-2xl bg-panel px-2 py-3 ring-1 ring-paper/10">
                {PET_REACTIONS.map((def) => (
                  <PetEmojiButton key={def.kind} def={def} onTap={onPetReaction} />
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="text-xs font-medium text-faint/70">
                Emojis animados — sobre a sua cadeira, todo mundo vê:
              </p>
              <div className="mt-2 grid grid-cols-5 gap-2">
                {ANIMATED_EMOJIS.filter((def) => def.category === category).map((def) => (
                  <AnimatedEmojiButton key={def.id} def={def} size={40} onTap={onAnimated} />
                ))}
              </div>
              {category === 'reacoes' && (
                <>
                  <p className="mt-4 text-xs font-medium text-faint/70">
                    Voam na tela — todo mundo na sala vê:
                  </p>
                  <div className="mt-2 grid grid-cols-5 gap-2">
                    {SHEET_REACTION_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => onReaction(emoji)}
                        className="flex aspect-square w-full items-center justify-center rounded-2xl bg-ink text-3xl ring-1 ring-paper/10 transition active:scale-90"
                        aria-label={`Reagir com ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <p className="mt-3 text-[11px] text-faint/50">
                Emojis animados: Animated Noto Emoji © Google, licenciado CC BY 4.0.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
