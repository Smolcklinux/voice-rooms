import { useState } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import { AvatarBadge, Icon } from './icons';
import { GiftAnimation } from './GiftAnimation';

/**
 * Loja de presentes como folha (como o print do SoulChill que o Gabriel
 * mandou): mostra o saldo, a grade de presentes com preços, a quantidade
 * (×1, ×3 ou ×5) e o botão Enviar. Reaproveita o catálogo e a prévia
 * animada que já existiam na aba de presentes.
 */
export interface GiftTarget {
  peerId: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

interface GiftShopSheetProps {
  coins: number;
  target: GiftTarget | null;
  stagePeers: GiftTarget[];
  onSelectTarget: (peerId: string) => void;
  onSend: (giftId: string, qty: number) => void;
  onRecharge: () => void;
  onClose: () => void;
}

const QUANTITIES = [1, 3, 5];

export default function GiftShopSheet({
  coins,
  target,
  stagePeers,
  onSelectTarget,
  onSend,
  onRecharge,
  onClose,
}: GiftShopSheetProps) {
  const [selectedGift, setSelectedGift] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const gift = GIFT_CATALOG.find((g) => g.id === selectedGift) ?? null;
  const total = gift ? gift.price * qty : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
            <Icon name="gift" size={20} />
            Caixa de presentes
          </h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* destino: quem recebe */}
        <p className="mt-3 text-sm text-faint/70">Presente para:</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {stagePeers.length === 0 && (
            <span className="text-sm font-bold text-paper">Ninguém no palco ainda.</span>
          )}
          {stagePeers.map((p) => (
            <button
              key={p.peerId}
              onClick={() => onSelectTarget(p.peerId)}
              className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ring-1 active:scale-95 ${
                target?.peerId === p.peerId
                  ? 'bg-brand text-paper ring-brand'
                  : 'bg-panel text-paper ring-paper/15'
              }`}
            >
              <AvatarBadge name={p.name} color={p.color} size={22} fontSize={10} imageUrl={p.avatarUrl} />
              {p.name}
            </button>
          ))}
        </div>

        {/* grade de presentes */}
        <div className="mt-4 grid grid-cols-4 gap-2">
          {GIFT_CATALOG.map((g) => (
            <button
              key={g.id}
              onClick={() => setSelectedGift(g.id)}
              disabled={!target}
              className={`flex flex-col items-center overflow-hidden rounded-xl bg-ink pb-2 ring-2 transition active:scale-90 disabled:opacity-40 ${
                selectedGift === g.id ? 'ring-brand' : 'ring-paper/10'
              }`}
            >
              <span className="relative block h-16 w-full overflow-hidden bg-panel/60">
                <GiftAnimation giftId={g.id} preview />
              </span>
              <span className="mt-1.5 text-[11px] font-bold text-paper">{g.name}</span>
              <span className="flex items-center gap-1 text-[11px] font-bold text-mist">
                <Icon name="coins" size={11} />
                {g.price}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-faint/50">
          Cada presente tem sua própria animação e som — a prévia aparece no cartão.
          Ao enviar, a animação toca em tela cheia para todo mundo na sala.
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-faint/40">
          Animações por artistas do LottieFiles, licença gratuita.
        </p>

        {/* saldo + quantidade + enviar */}
        <div className="mt-4 flex items-center gap-2 border-t border-paper/10 pt-4">
          <span className="flex items-center gap-1.5 text-sm font-bold text-paper">
            <Icon name="coins" size={16} className="text-mist" />
            {coins.toLocaleString('pt-BR')}
          </span>
          <button
            onClick={onRecharge}
            className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            Recarregar
          </button>
          <span className="flex-1" />
          <span className="flex items-center gap-1 rounded-full bg-paper/10 p-1 ring-1 ring-paper/15">
            {QUANTITIES.map((q) => (
              <button
                key={q}
                onClick={() => setQty(q)}
                className={`rounded-full px-3 py-1 text-xs font-bold active:scale-95 ${
                  qty === q ? 'bg-brand text-paper' : 'text-mist'
                }`}
              >
                ×{q}
              </button>
            ))}
          </span>
          <button
            onClick={() => {
              if (gift) onSend(gift.id, qty);
            }}
            disabled={!gift || !target || coins < total}
            className="rounded-full bg-brand px-6 py-2.5 text-sm font-bold text-paper disabled:opacity-40 active:scale-95"
          >
            Enviar{total > 0 ? ` • ${total.toLocaleString('pt-BR')}` : ''}
          </button>
        </div>
        {gift && coins < total && (
          <p className="mt-2 text-center text-xs font-bold text-red-300">
            Moedas insuficientes — recarregue para mandar {qty > 1 ? `${qty}× ${gift.name}` : gift.name}.
          </p>
        )}
      </div>
    </div>
  );
}
