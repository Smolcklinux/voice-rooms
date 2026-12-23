/**
 * Janela pop-up do jogo (Ludo/Dominó) NA FRENTE da sala — FUSÃO
 * vencedora (fiscal 2026-12-23: base Criador A 84 + casca Criador B).
 *
 * Casca do B: janela ancorada no TOPO, parando antes da barra de
 * baixo — sala visível atrás e mic/chat/emoji USÁVEIS com o jogo
 * aberto. O overlay tela cheia do A (inset-0 z-60, cobria mic/chat)
 * foi descartado; sem backdrop, tocar fora interage com a sala
 * (não minimiza sozinho — minimizar é o botão –).
 *
 * - Minimizar (–) / Fechar (×): volta pra sala; a bolinha reabre.
 *   Fechar a JANELA nunca encerra a partida nem expulsa ninguém —
 *   encerrar continua sendo o botão próprio dentro do jogo.
 * - A sala NÃO desmonta: voz e chat continuam com jogo aberto,
 *   minimizado ou fechado.
 * - z-[55]: acima da sala/barra de chat, abaixo de presente em tela
 *   cheia/toast. Na integração, conferir vs painel de emojis e
 *   anúncio oficial (ver README da fusão).
 * Serve Ludo e Dominó: quem muda é o filho, a casca é a mesma.
 */
import type { ReactNode } from 'react';
import { Icon } from './icons';

export default function GamePopup({
  title,
  subtitle,
  onMinimize,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  /** Volta pra sala; bolinha reabre o jogo. */
  onMinimize: () => void;
  /** Fecha a janela e volta pra sala (bolinha reabre). */
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-x-0 top-0 z-[55] flex justify-center px-2 pt-[calc(8px+env(safe-area-inset-top,0px))]"
      role="dialog"
      aria-label={title}
    >
      <div className="flex max-h-[calc(100dvh-132px)] w-full max-w-md animate-pop-in flex-col overflow-hidden rounded-[26px] bg-panel2 shadow-[0_24px_60px_rgba(0,0,0,0.55)] ring-1 ring-paper/20">
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand/25 text-paper">
            <Icon name="dice" size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold leading-tight text-paper">{title}</span>
            {subtitle && (
              <span className="block truncate text-[11px] leading-tight text-faint/80">{subtitle}</span>
            )}
          </span>
          <button
            type="button"
            onClick={onMinimize}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Minimizar o jogo e voltar para a sala (a bolinha reabre)"
          >
            <span aria-hidden="true" className="block h-[3px] w-4 rounded-full bg-current" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar a janela do jogo e voltar para a sala (a bolinha reabre)"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{children}</div>
      </div>
    </div>
  );
}

/** Bolinha flutuante (do B): reabre a janela; pulsa quando é minha vez.
 * O Ludo já tem a LudoBolinha própria; esta serve ao Dominó/genérico. */
export function GameBolinha({
  label,
  myTurn,
  onClick,
}: {
  label: string;
  myTurn?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-0.5 rounded-full bg-brand px-3.5 py-2.5 text-paper shadow-2xl ring-2 ring-paper/30 active:scale-95 ${myTurn ? 'animate-pulse' : ''}`}
      aria-label={`Reabrir jogo (${label})`}
    >
      <Icon name="dice" size={22} />
      <span className="text-[10px] font-extrabold leading-none">{label}</span>
    </button>
  );
}
