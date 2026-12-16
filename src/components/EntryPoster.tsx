import type { AccessoryItem } from '../lib/accessories';

/**
 * Pôster parado de um efeito de entrada na grade (loja e mochila).
 *
 * Item 25 do check-up 2026-12-16: a prévia de verdade (cena/imagens/
 * vídeo do EntryEffect) monta SÓ no cartão selecionado. Os demais
 * mostram este pôster estático — fundo do catálogo + convite para
 * tocar — sem baixar cena, imagens nem vídeo de todos os cartões de
 * uma vez no celular fraco. Estrutura quieta; o momento é a prévia
 * do selecionado.
 */
export default function EntryPoster({
  item,
  hint = 'Toque para ver a prévia',
}: {
  item: AccessoryItem;
  hint?: string;
}) {
  return (
    <span
      data-testid={`entry-poster-${item.id}`}
      className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-xl"
      style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
    >
      <span className="flex items-center gap-1.5 rounded-full bg-inkdeep/55 px-2.5 py-1 text-[11px] font-medium text-paper">
        <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
        </svg>
        {hint}
      </span>
    </span>
  );
}
