import './room-skeleton.css';

/**
 * Skeleton fiel ao cartão real da Festa: mesma capa de 76px, selos,
 * título, host, cadeiras e botão. Nada de grade genérica que depois
 * pula para uma lista de outra altura.
 */
export function RoomCardSkeleton({ cards = 4, variant = 'card' }: { cards?: number; variant?: 'card' | 'compact' }) {
  return (
    <div
      className={`festa-room-skeletons mt-3${variant === 'compact' ? ' festa-room-skeletons-compact' : ''}`}
      role="status"
      aria-label="Carregando salas"
      data-testid="festa-room-skeleton"
    >
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="festa-room-skeleton-card" aria-hidden="true">
          <span className="festa-skeleton-block festa-room-skeleton-cover" />
          <span className="min-w-0 flex-1">
            <span className="flex gap-1.5">
              <span className="festa-skeleton-block h-[22px] w-20 rounded-full" />
              <span className="festa-skeleton-block h-[22px] w-14 rounded-full" />
            </span>
            <span className="festa-skeleton-block mt-2 block h-5 w-3/4 rounded-full" />
            <span className="festa-skeleton-block mt-2 block h-3 w-2/3 rounded-full" />
            <span className="mt-3 flex items-center justify-between gap-2">
              <span className="flex gap-1.5">
                {Array.from({ length: 4 }, (_, seat) => (
                  <span key={seat} className="festa-skeleton-block h-7 w-7 rounded-full" />
                ))}
              </span>
              <span className="festa-skeleton-block h-9 w-24 rounded-full" />
            </span>
          </span>
        </div>
      ))}
      <span className="sr-only">Carregando salas</span>
    </div>
  );
}

