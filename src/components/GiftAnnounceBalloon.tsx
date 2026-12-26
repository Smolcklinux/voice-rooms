import { useEffect, useRef, useState } from 'react';
import { GIFT_CATALOG } from '../lib/gifts';
import {
  GiftAnnounceGuard,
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
 * (máx. 5 entradas). Mesmo remetente+presente+destinatário funde
 * somando a quantidade; acima do teto, o excedente vira contador
 * honesto no balão atual ("+N presentes grandes") em vez de cair
 * em silêncio. Anti-spam no receptor: mesmo remetente só anuncia de novo
 * depois de 15 s, e evento repetido (mesmo id) nunca mostra duas vezes.
 * Com movimento reduzido, o balão aparece parado no topo e some.
 */

const FLIGHT_MS = 9000;
const REDUCED_MS = 6000;
const MAX_QUEUE = 5;

export default function GiftAnnounceBalloon({
  onOpenRoom,
}: {
  onOpenRoom: (roomCode: string) => void;
}) {
  const [queue, setQueue] = useState<GiftAnnouncement[]>([]);
  const [overflow, setOverflow] = useState(0);
  const [balaoArt, setBalaoArt] = useState('');
  useEffect(() => {
    let alive = true;
    void import('../assets/giftSceneArt').then((m) => {
      if (alive) setBalaoArt(m.GIFT_SCENE_ART.balao);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const guardRef = useRef(new GiftAnnounceGuard());
  const queueRef = useRef<GiftAnnouncement[]>([]);
  const applyQueue = (next: GiftAnnouncement[]) => {
    queueRef.current = next;
    setQueue(next);
    if (next.length === 0) setOverflow(0);
  };
  const current = queue[0] ?? null;

  useEffect(() => {
    const accept = (raw: unknown) => {
      const ann = sanitizeGiftAnnouncement(raw);
      if (!ann || !guardRef.current.accept(ann)) return;
      const cur = queueRef.current;
      const same = cur.findIndex(
        (q) => q.fromUid === ann.fromUid && q.giftId === ann.giftId && q.toUid === ann.toUid,
      );
      if (same >= 0) {
        // Fusão: quantidade soma, nenhum anúncio pago some.
        applyQueue(cur.map((q, i) =>
          i === same ? { ...q, qty: q.qty + ann.qty, total: (q.total ?? 0) + (ann.total ?? 0) } : q,
        ));
      } else if (cur.length >= MAX_QUEUE) {
        setOverflow((n) => n + 1);
      } else {
        applyQueue([...cur, ann]);
      }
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
      () => applyQueue(queueRef.current.slice(1)),
      reduced ? REDUCED_MS : FLIGHT_MS,
    );
    return () => window.clearTimeout(t);
  }, [current, reduced]);

  // Sem selo de cargo aqui de propósito: o payload do balão traz
  // fromUid/toUid declarados no broadcast e o componente não recebe
  // a prova do evento (verifyGiftEventOnServer aceita 'legacy' sem
  // prova e o veredito não chega até aqui) — selo pelo UID declarado
  // seria falsificável. Só entra selo quando o payload provado
  // (gift_event_verify) expuser essa prova ao balão.
  if (!current) return null;
  const def = GIFT_CATALOG.find((g) => g.id === current.giftId);
  const giftName = def?.name ?? 'presente especial';

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[90] overflow-hidden" aria-live="polite">
      <button
        key={current.id}
        onClick={() => {
          applyQueue(queueRef.current.slice(1));
          onOpenRoom(current.roomCode);
        }}
        className={`gift-announce-balloon pointer-events-auto flex min-h-[72px] max-w-[calc(100vw-1.5rem)] items-center gap-2.5 rounded-full py-4 pl-6 pr-7 text-left ring-1 ring-solargold/50 ${
          reduced ? 'gift-announce-reduced mx-auto' : ''
        }`}
        style={balaoArt ? { backgroundImage: `url(${balaoArt})` } : undefined}
        aria-label={`${current.fromName} mandou um ${giftName} para ${current.toName}. Toque para entrar na sala.`}
      >
        <span className="shrink-0">
          <AvatarBadge name={current.fromName} color="#8b5cf6" size={38} imageUrl={current.fromAvatarUrl} />
        </span>
        {/* Item 47: nomes longos truncam com reticências em vez de
            deformar o balão; o texto completo fica no aria-label. */}
        <span className="flex min-w-0 items-center gap-1 text-[13px] leading-tight text-paper">
          <span className="min-w-0 max-w-[7.5rem] truncate font-black">{current.fromName}</span>
          <span className="shrink-0 text-mist">mandou um</span>
          <span className="min-w-0 max-w-[9rem] truncate font-black text-solargoldsoft">
            {giftName}
            {current.qty > 1 ? ` x${current.qty}` : ''}
          </span>
          <span className="shrink-0 text-mist">para</span>
          <span className="min-w-0 max-w-[7.5rem] truncate font-black">{current.toName}</span>
          {overflow > 0 && (
            <span className="shrink-0 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-bold text-paper">
              +{overflow} {overflow === 1 ? 'presente grande' : 'presentes grandes'}
            </span>
          )}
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
