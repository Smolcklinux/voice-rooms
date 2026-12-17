import { GIFT_ART } from '../assets/giftArt';
import CurrencyIcon from './CurrencyIcon';
import './gift-refinado.css';

/**
 * Cartão de combo na sala (Refinado A, 2026-12-17): depois de enviar
 * presente SEM vídeo a loja fecha e fica este cartão acima da barra
 * da sala — arte sem quadrado sobre pedestal, nome + destinatário,
 * contador ×N, preço por toque, botão Combo! violeta e barra ciano (Refinado A; sem laranja/dourado)
 * diminuindo com os segundos restantes. Ao expirar, some e só volta
 * abrindo a loja de novo (quem controla é o RoomView). Presente com
 * vídeo nunca mostra este cartão: toca em tela cheia limpa.
 */
interface GiftComboCardProps {
  giftId: string;
  giftName: string;
  count: number;
  endsAt: number;
  /** Cristais debitados a cada toque (preço × quantidade × pessoas). */
  pricePerTap: number;
  fromBag: boolean;
  recipientNames: string[];
  /** Relógio do RoomView (comboNow): barra e segundos leem do prazo real. */
  nowMs: number;
  windowMs: number;
  disabled: boolean;
  onTap: () => void;
}

export default function GiftComboCard({
  giftId,
  giftName,
  count,
  endsAt,
  pricePerTap,
  fromBag,
  recipientNames,
  nowMs,
  windowMs,
  disabled,
  onTap,
}: GiftComboCardProps) {
  const remainingMs = Math.min(windowMs, Math.max(0, endsAt - nowMs));
  if (remainingMs <= 0) return null;
  const seconds = Math.ceil(remainingMs / 1000);
  const pct = Math.min(100, Math.max(0, (remainingMs / windowMs) * 100));
  const dest =
    recipientNames.length === 0
      ? ''
      : recipientNames.length === 1
        ? ` para ${recipientNames[0]}`
        : ` para ${recipientNames[0]} e mais ${recipientNames.length - 1}`;

  return (
    <div className="gift-combo-card fixed inset-x-3 bottom-[96px] z-[80] mx-auto max-w-md animate-pop-in rounded-[22px] px-3 pb-3 pt-2.5">
      <div className="flex items-center gap-3">
        <span className="gift-pedestal h-14 w-14 shrink-0" aria-hidden="true">
          {GIFT_ART[giftId] && (
            <img
              src={GIFT_ART[giftId]}
              alt=""
              draggable={false}
              className="gift-art-dissolve h-14 w-14 object-contain"
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold leading-tight text-paper">
            {giftName}
            {dest}
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-violet-300">
            ×{count}
            {fromBag ? (
              <span className="text-mist">· da mochila, sem custo por toque</span>
            ) : (
              <>
                <span className="text-mist">·</span>
                <CurrencyIcon kind="crystal" size={14} />
                {pricePerTap.toLocaleString('pt-BR')} por toque
              </>
            )}
          </span>
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={onTap}
          aria-label={`Combo x${count} — tocar para mandar mais`}
          className="min-h-11 shrink-0 rounded-full bg-brand px-5 py-2.5 text-sm font-black text-white shadow-[0_8px_22px_rgba(139,92,246,0.55)] active:scale-90 disabled:opacity-60"
        >
          Combo!
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2.5">
        <span
          className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-label="Tempo restante do combo"
          aria-valuemin={0}
          aria-valuemax={windowMs / 1000}
          aria-valuenow={seconds}
        >
          <span
            className="gift-combo-bar-fill block h-full rounded-full bg-voicecyan"
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className="min-w-7 text-right text-sm font-bold tabular-nums text-cyan-300">
          {seconds}s
        </span>
      </div>
    </div>
  );
}
