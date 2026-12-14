import { useState } from 'react';
import { GIFT_CATALOG, GIFT_CATEGORIES, loadGiftBag } from '../lib/gifts';
import { loadWallet } from '../lib/social';
import { levelFromXp } from '../lib/level';
import type { GiftCategoryId } from '../lib/types';
import { AvatarBadge, Icon } from './icons';
import { GiftAnimation } from './GiftAnimation';

/**
 * Caixa de presentes Fallou 2026 (layout aprovado): bottom sheet sobre a
 * sala, destinatário, abas Casal/Lucky/Novos/Exclusivos/VIP/Aristocracia/
 * Universo Pet/Bolsa, grade 3 colunas com raridade, combos x1/x10/x100
 * (multiplicam custo e envio), saldo de ouros e Enviar dourado pulsante.
 */
export interface GiftTarget {
  peerId: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

interface GiftShopSheetProps {
  gold: number;
  myUid: string;
  target: GiftTarget | null;
  stagePeers: GiftTarget[];
  onSelectTarget: (peerId: string) => void;
  onSend: (giftId: string, qty: number, fromBag?: boolean) => void;
  onRecharge: () => void;
  onClose: () => void;
}

const QUANTITIES = [1, 10, 100];

function giftRarity(price: number): { label: string; cls: string } {
  if (price >= 999) return { label: 'LUXO', cls: 'rarity-lendario' };
  if (price >= 299) return { label: 'ÉPICO', cls: 'rarity-epico' };
  if (price >= 99) return { label: 'RARO', cls: 'rarity-raro' };
  return { label: 'COMUM', cls: 'bg-panel2 text-mist ring-1 ring-[var(--fallou-border)]' };
}

export default function GiftShopSheet({
  gold,
  myUid,
  target,
  stagePeers,
  onSelectTarget,
  onSend,
  onRecharge,
  onClose,
}: GiftShopSheetProps) {
  const [selectedGift, setSelectedGift] = useState<string | null>('castle');
  const [qty, setQty] = useState(1);
  const [tab, setTab] = useState<GiftCategoryId | 'bolsa'>('pet');
  const bag = loadGiftBag(myUid);
  const wealthLevel = levelFromXp(loadWallet().totalGiftSpent).level;
  const exclusiveLocked = (cats: string[]) => cats.includes('exclusivos') && wealthLevel < 3;
  const gift = GIFT_CATALOG.find((g) => g.id === selectedGift) ?? null;
  const fromBag = tab === 'bolsa';
  const recipients = target?.peerId === 'all' ? Math.max(1, stagePeers.length) : 1;
  const total = gift && !fromBag ? gift.price * qty * recipients : 0;
  const shown =
    tab === 'bolsa'
      ? bag
          .map((b) => ({ def: GIFT_CATALOG.find((g) => g.id === b.giftId), qty: b.qty, from: b.from }))
          .filter((b) => b.def)
      : GIFT_CATALOG.filter((g) => g.categories.includes(tab)).map((def) => ({
          def,
          qty: 0,
          from: '',
        }));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/70" onClick={onClose}>
      <div
        className="max-h-[88vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-t-[28px] bg-[#101623] px-4 pb-5 pt-2 ring-1 ring-[var(--fallou-border)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-paper/25" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-mist">Enviar Presente para:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {stagePeers.length === 0 && (
                <span className="text-sm font-bold text-paper">Ninguém no palco ainda.</span>
              )}
              {stagePeers.length > 1 && (
                <button
                  onClick={() => onSelectTarget('all')}
                  className={`rounded-full px-3 py-2 text-xs font-bold ring-1 active:scale-95 ${target?.peerId === 'all' ? 'bg-gradient-to-r from-brand to-branddeep text-white ring-brand' : 'bg-panel text-paper ring-[var(--fallou-border)]'}`}
                >
                  Todos no palco
                </button>
              )}
              {stagePeers.map((p) => (
                <button
                  key={p.peerId}
                  onClick={() => onSelectTarget(p.peerId)}
                  className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-xs font-bold ring-1 active:scale-95 ${
                    target?.peerId === p.peerId
                      ? 'bg-panel2 text-white ring-brand shadow-[0_0_16px_rgba(139,92,246,0.4)]'
                      : 'bg-panel text-paper ring-[var(--fallou-border)]'
                  }`}
                >
                  <AvatarBadge name={p.name} color={p.color} size={26} fontSize={11} imageUrl={p.avatarUrl} />
                  {p.name}
                </button>
              ))}
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* categorias */}
        <div className="ux-snap-x -mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1">
          {[...GIFT_CATEGORIES, { id: 'bolsa' as const, label: 'Bolsa' }].map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setTab(c.id);
                setSelectedGift(null);
              }}
              className={`fallou-chip flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold ring-1 active:scale-95 ${
                tab === c.id
                  ? 'fallou-chip-active text-white ring-brand/60'
                  : 'bg-panel text-mist ring-[var(--fallou-border)]'
              }`}
            >
              {c.id === 'pet' && <Icon name="paw" size={14} />}
              {c.label}
              {c.id === 'bolsa' && bag.length > 0 ? ` (${bag.reduce((a, b) => a + b.qty, 0)})` : ''}
            </button>
          ))}
        </div>

        {tab === 'bolsa' && shown.length === 0 && (
          <p className="mt-4 rounded-2xl bg-panel px-4 py-5 text-center text-sm leading-relaxed text-faint/70">
            Sua bolsa está vazia. Presentes que você ganhar em eventos do app
            caem aqui — e enviar da bolsa é de graça.
          </p>
        )}

        {/* grade 3 colunas com raridade */}
        <div className="mt-3 grid grid-cols-3 gap-2.5">
          {shown.map(({ def: g, qty: bagQty }) => {
            if (!g) return null;
            const rarity = giftRarity(g.price);
            const selected = selectedGift === g.id;
            return (
              <button
                key={g.id}
                onClick={() => setSelectedGift(g.id)}
                disabled={!target || (!fromBag && exclusiveLocked(g.categories))}
                className={`gift-card-3d relative flex flex-col items-center overflow-hidden rounded-[18px] pb-2.5 ring-1 transition active:scale-95 disabled:opacity-40 ${
                  selected
                    ? 'gift-card-3d-selected ring-solargold'
                    : 'ring-[var(--fallou-border)]'
                }`}
              >
                <span className={`rarity-badge ${rarity.cls} absolute left-0 top-0 z-10 rounded-br-xl rounded-tl-[18px]`}>
                  {rarity.label}
                </span>
                {g.video && (
                  <span className="absolute right-0 top-0 z-10 flex items-center gap-1 rounded-bl-xl rounded-tr-[18px] bg-gradient-to-r from-brand to-branddeep px-2 py-1 text-[9px] font-black uppercase tracking-wide text-white shadow-[0_4px_14px_rgba(124,58,237,0.55)]">
                    <Icon name="play" size={9} /> Vídeo
                  </span>
                )}
                <span className="relative block h-[86px] w-full overflow-hidden">
                  <GiftAnimation giftId={g.id} preview />
                </span>
                <span className="mt-1 px-1 text-center text-[12px] font-black leading-tight text-paper">{g.name}</span>
                {!fromBag && exclusiveLocked(g.categories) && (
                  <span className="text-[10px] font-bold text-amber-300">Aristocracia Lv.3+</span>
                )}
                <span className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-mist">
                  {fromBag ? (
                    <>×{bagQty} na bolsa</>
                  ) : (
                    <>
                      <Icon name="coins" size={12} className="text-solargoldsoft" />
                      {g.price.toLocaleString('pt-BR')} Ouros
                    </>
                  )}
                </span>
                {selected && rarity.label === 'LUXO' && (
                  <span className="rarity-badge rarity-lendario mt-1.5">LUXO • Especial</span>
                )}
              </button>
            );
          })}
        </div>

        {/* rodapé: saldo + combo + enviar dourado */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--fallou-border)] pt-4">
          <div>
            <p className="text-sm font-bold text-paper">
              Saldo: <span className="text-solargoldsoft">{gold.toLocaleString('pt-BR')} Ouros</span>
            </p>
            <button onClick={onRecharge} className="text-xs font-semibold text-mist underline underline-offset-2 active:scale-95">
              Recarregar Ouros
            </button>
          </div>
          <span className="ml-auto flex items-center gap-1 rounded-2xl bg-inkdeep/70 p-1 ring-1 ring-[var(--fallou-border)]">
            {QUANTITIES.map((q) => (
              <button
                key={q}
                onClick={() => setQty(q)}
                className={`rounded-xl px-3.5 py-2 text-sm font-black active:scale-95 ${
                  qty === q ? 'bg-gradient-to-r from-brand to-branddeep text-white shadow-[0_6px_16px_rgba(124,58,237,0.45)]' : 'text-mist'
                }`}
              >
                x{q}
              </button>
            ))}
          </span>
          <button
            onClick={() => {
              if (gift) onSend(gift.id, fromBag ? 1 : qty, fromBag);
            }}
            disabled={!gift || !target || (!fromBag && gold < total)}
            className="gift-send-gold flex items-center gap-2 rounded-2xl px-6 py-3 text-base font-black disabled:opacity-40 active:scale-95"
          >
            Enviar
            <Icon name="gift" size={18} />
          </button>
        </div>
        {gift && !fromBag && (
          <p className={`mt-2 text-center text-xs font-bold ${gold < total ? 'text-red-300' : 'text-faint'}`}>
            {gold < total
              ? `Ouros insuficientes para ${qty}x ${gift.name} (${total.toLocaleString('pt-BR')} ouros).`
              : `Total: ${total.toLocaleString('pt-BR')} ouros${recipients > 1 ? ` para ${recipients} pessoas no palco` : ''}.`}
          </p>
        )}
      </div>
    </div>
  );
}
