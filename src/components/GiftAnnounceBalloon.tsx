import { useEffect, useRef, useState } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import {
  LOCAL_ANNOUNCE_EVENT,
  sanitizeGiftAnnouncement,
  subscribeGiftAnnouncements,
  type GiftAnnouncement,
} from '../lib/giftAnnounce';
import { AvatarBadge, GiftIcon } from './icons';

/**
 * Balão flutuante global de presente grande (Gabriel, 2026-12-13): passa
 * voando no topo da tela, da direita para a esquerda, em todas as abas e
 * dentro de qualquer sala. Mostra foto + nome de quem mandou, "mandou um
 * {presente} para" e foto + nome de quem recebeu. Clique entra na sala
 * onde o presente foi mandado.
 *
 * Fila: um balão por vez (~9 s de voo); se vierem vários, esperam na fila
 * (máx. 5). Anti-spam no receptor: mesmo remetente só anuncia de novo
 * depois de 15 s, e evento repetido (mesmo id) nunca mostra duas vezes.
 * Com movimento reduzido, o balão aparece parado no topo e some.
 */

const FLIGHT_MS = 9000;
const REDUCED_MS = 6000;
const SENDER_COOLDOWN_MS = 15_000;
const MAX_QUEUE = 5;

export default function GiftAnnounceBalloon({
  onOpenRoom,
}: {
  onOpenRoom: (roomCode: string) => void;
}) {
  const [queue, setQueue] = useState<GiftAnnouncement[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const lastBySenderRef = useRef<Map<string, number>>(new Map());
  const current = queue[0] ?? null;

  useEffect(() => {
    const accept = (raw: unknown) => {
      const ann = sanitizeGiftAnnouncement(raw);
      if (!ann) return;
      if (seenRef.current.has(ann.id)) return;
      const now = Date.now();
      const last = lastBySenderRef.current.get(ann.fromUid) ?? 0;
      if (now - last < SENDER_COOLDOWN_MS) return;
      seenRef.current.add(ann.id);
      if (seenRef.current.size > 200) {
        seenRef.current = new Set([...seenRef.current].slice(-100));
      }
      lastBySenderRef.current.set(ann.fromUid, now);
      setQueue((cur) => (cur.length >= MAX_QUEUE ? cur : [...cur, ann]));
    };
    const offCloud = subscribeGiftAnnouncements(accept);
    const onLocal = (e: Event) => accept((e as CustomEvent).detail);
    window.addEventListener(LOCAL_ANNOUNCE_EVENT, onLocal);
    return () => {
      offCloud();
      window.removeEventListener(LOCAL_ANNOUNCE_EVENT, onLocal);
    };
  }, []);

  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (!current) return;
    const t = window.setTimeout(
      () => setQueue((cur) => cur.slice(1)),
      reduced ? REDUCED_MS : FLIGHT_MS,
    );
    return () => window.clearTimeout(t);
  }, [current, reduced]);

  if (!current) return null;
  const def = GIFT_CATALOG.find((g) => g.id === current.giftId);
  const giftName = def?.name ?? 'presente especial';

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[90] overflow-hidden" aria-live="polite">
      <button
        key={current.id}
        onClick={() => {
          setQueue((cur) => cur.slice(1));
          onOpenRoom(current.roomCode);
        }}
        className={`gift-announce-balloon pointer-events-auto flex items-center gap-2.5 rounded-full py-2 pl-2 pr-4 text-left ring-1 ring-solargold/50 ${
          reduced ? 'gift-announce-reduced mx-auto' : ''
        }`}
        aria-label={`${current.fromName} mandou um ${giftName} para ${current.toName}. Toque para entrar na sala.`}
      >
        <AvatarBadge name={current.fromName} color="#8b5cf6" size={38} imageUrl={current.fromAvatarUrl} />
        <span className="min-w-0 text-[13px] leading-tight text-paper">
          <span className="font-black">{current.fromName}</span>{' '}
          <span className="text-mist">mandou um</span>{' '}
          <span className="font-black text-solargoldsoft">
            {giftName}
            {current.qty > 1 ? ` x${current.qty}` : ''}
          </span>{' '}
          <span className="text-mist">para</span>{' '}
          <span className="font-black">{current.toName}</span>
        </span>
        <span className="relative shrink-0">
          <AvatarBadge name={current.toName} color="#ec4899" size={38} imageUrl={current.toAvatarUrl} />
          <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-inkdeep ring-1 ring-solargold/60">
            <GiftIcon icon={def?.icon ?? 'castle'} color={def?.color ?? '#f59e0b'} size={13} />
          </span>
        </span>
      </button>
    </div>
  );
}
