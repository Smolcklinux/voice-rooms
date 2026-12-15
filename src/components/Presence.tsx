import { formatLastSeen, isOnline } from '../lib/presence';

/**
 * Presença online na UI — bolinha verde + texto "visto por último".
 * Só aparece para amigos (quem chama já verificou `isFriend`); sem
 * registro de presença, não renderiza nada.
 */

/** Bolinha verde do lado do avatar quando a pessoa está online. */
export function PresenceDot({ lastSeenAt, now }: { lastSeenAt: number | null; now: number }) {
  if (!isOnline(lastSeenAt, now)) return null;
  return (
    <span
      className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-green-500 ring-2 ring-ink"
      aria-label="Online"
      title="Online"
    />
  );
}

/**
 * Texto de status: "online" (verde) ou "online há X min" / "online há
 * X h" / "ontem" / "dd/mm" (cinza). Sem registro, não renderiza nada.
 */
export function PresenceLabel({
  lastSeenAt,
  now,
  className,
}: {
  lastSeenAt: number | null;
  now: number;
  className?: string;
}) {
  const text = formatLastSeen(lastSeenAt, now);
  if (!text) return null;
  const online = isOnline(lastSeenAt, now);
  return (
    <span className={className ?? `block text-xs ${online ? 'font-medium text-green-500' : 'text-faint/60'}`}>
      {text}
    </span>
  );
}
