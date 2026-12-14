/**
 * Item 9 — Sobreposição grande do presente na sala (tela cheia) + efeito de entrada.
 *
 * Quando um presente é recebido, a sala inteira vê: a animação daquele
 * presente, o nome de quem enviou em destaque, o nome de quem recebeu e o
 * contador de combo (x2, x3...) quando o mesmo presente vem em sequência.
 * O som (sintetizado) toca junto. Toque fecha. Presentes caros (499+) ganham
 * brilho dourado e ficam mais tempo na tela.
 */
import { useEffect, useState } from 'react';
import type { GiftEvent } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { GiftAnimation } from './GiftAnimation';
import { EntryBanner, EntryEffectScene } from './EntryEffect';
import { Icon } from './icons';

export interface BigGift {
  event: GiftEvent;
  combo: number;
  key: number;
}

export default function GiftOverlay({ gift, onClose }: { gift: BigGift; onClose: () => void }) {
  const def = GIFT_CATALOG.find((g) => g.id === gift.event.giftId);
  const [giftVideo, setGiftVideo] = useState('');
  useEffect(() => {
    const loaders: Record<string, () => Promise<string>> = {
      castle: () => import('../assets/casteloVideo').then((m) => m.CASTELO_VIDEO),
      diamond: () => import('../assets/aliancasVideo').then((m) => m.ALIANCAS_VIDEO),
      kiss: () => import('../assets/buqueVideo').then((m) => m.BUQUE_VIDEO),
      beer: () => import('../assets/petDjVideo').then((m) => m.PET_DJ_VIDEO),
    };
    const load = loaders[gift.event.giftId];
    if (!load) return;
    let alive = true;
    void load().then((src) => {
      if (alive) setGiftVideo(src);
    });
    return () => { alive = false; };
  }, [gift.event.giftId]);
  const price = def?.price ?? gift.event.price;
  const isBig = price >= 499;
  useEffect(() => {
    const t = window.setTimeout(onClose, isBig ? 4600 : 3600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gift.key]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-inkdeep/75 backdrop-blur-[3px]"
      onClick={onClose}
      role="button"
      aria-label="Fechar animação do presente"
    >
      <div
        className={`relative h-[82vh] w-full max-w-3xl overflow-hidden rounded-[32px] ring-1 ring-paper/15 ${isBig ? 'fx-gold-frame' : ''}`}
        style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}33, transparent 68%), linear-gradient(180deg, rgba(28,37,52,.72), rgba(11,15,22,.92))` }}
        onClick={(e) => e.stopPropagation()}
      >
        {def?.video ? (
          <video
            src={giftVideo || undefined}
            autoPlay
            muted
            playsInline
            loop
            className="absolute inset-0 h-full w-full object-cover"
            aria-label={`${def?.name ?? 'Presente'} entregue pelo pet`}
          />
        ) : (
          <GiftAnimation giftId={gift.event.giftId} />
        )}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center px-6 pb-8 pt-16 text-center" style={{ background: 'linear-gradient(transparent, rgba(11,15,22,.88) 55%)' }}>
          <span className="rounded-full bg-inkdeep/60 px-4 py-1 text-xs font-bold tracking-wide text-mist ring-1 ring-paper/20">
            {gift.event.giftName}{(gift.event.qty ?? 1) > 1 ? ` x${gift.event.qty}` : ''} • {(price * (gift.event.qty ?? 1)).toLocaleString('pt-BR')} ouros
          </span>
          <p className="mt-4 max-w-full truncate text-3xl font-black text-paper drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            {gift.event.fromName}
          </p>
          <p className="mt-1 text-sm font-bold text-mist drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
            enviou {isBig ? 'um presente especial' : 'um presente'} para
          </p>
          <p className="mt-1 max-w-full truncate text-3xl font-black text-mist drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            {gift.event.toName}
          </p>
          {gift.combo >= 2 && (
            <span className="fx-combo mt-4 flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-lg font-black text-paper shadow-xl">
              <Icon name="zap" size={18} />
              Combo x{gift.combo}
            </span>
          )}
        </div>
        <button
          onClick={onClose}
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-inkdeep/60 text-paper ring-1 ring-paper/20 active:scale-90"
          aria-label="Fechar"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    </div>
  );
}

export interface EntryFx {
  name: string;
  effectId: string;
  key: number;
}

/**
 * Efeito de entrada VIP: a animação do efeito (~3,8 s) sobre a sala com
 * a faixa do nome de quem entrou. Não bloqueia o toque. Com movimento
 * reduzido, mostra só a faixa (sem a cena animada).
 */
export function EntryOverlay({ entry, onClose }: { entry: EntryFx; onClose: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onClose, 3900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.key]);

  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return (
    <div className="fxe-overlay" aria-hidden>
      {!reduced && <EntryEffectScene effectId={entry.effectId} particles />}
      <div className="mt-2 flex justify-center px-4">
        <EntryBanner name={entry.name} effectId={entry.effectId} />
      </div>
    </div>
  );
}
