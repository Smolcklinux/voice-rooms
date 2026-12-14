/**
 * Presente grande na sala: TELA CHEIA limpa (Gabriel, 2026-12-13) — só a
 * animação/vídeo, sem janela e sem nada na frente. Quem mandou e quem
 * recebeu aparece no balão flutuante global (GiftAnnounceBalloon).
 * O som sintetizado toca na sala junto. Toque fecha.
 */
import { useEffect, useState } from 'react';
import type { GiftEvent } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { GiftAnimation } from './GiftAnimation';
import { EntryBanner, EntryEffectScene } from './EntryEffect';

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

  // Gabriel (2026-12-13): presente grande é TELA CHEIA limpa — sem janela,
  // sem cartão e NADA na frente da animação (sem nome de quem mandou, sem
  // selo, sem botão). Quem mandou/recebeu aparece no balão flutuante
  // global. Toque em qualquer lugar fecha; o som toca na sala.
  return (
    <div
      className="fixed inset-0 z-[80] bg-black"
      onClick={onClose}
      role="button"
      aria-label="Fechar animação do presente"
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
        <div
          className="absolute inset-0"
          style={{ background: `radial-gradient(90% 62% at 50% 38%, ${def?.color ?? '#7c3aed'}33, transparent 68%), linear-gradient(180deg, #131924, #070a10)` }}
        >
          <GiftAnimation giftId={gift.event.giftId} />
        </div>
      )}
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
