import { memo } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';

/** Abas da navegação inferior (estrutura inspirada no SoulChill, marca e textos próprios). */
export type TabId = 'planeta' | 'festa' | 'momento' | 'mensagem' | 'eu';

const TABS: { id: TabId; label: string; icon: IconName; testId: string }[] = [
  { id: 'planeta', label: 'Planeta', icon: 'globe', testId: 'nav-planeta' },
  { id: 'festa', label: 'Festa', icon: 'music', testId: 'nav-festa' },
  { id: 'momento', label: 'Momento', icon: 'camera', testId: 'nav-momento' },
  { id: 'mensagem', label: 'Mensagem', icon: 'chat', testId: 'nav-mensagem' },
  { id: 'eu', label: 'Eu', icon: 'user', testId: 'nav-eu' },
];

export default memo(function BottomNav({
  tab,
  onTab,
  mensagemBadge,
}: {
  tab: TabId;
  onTab: (t: TabId) => void;
  /** Contador de DMs não lidas — bolinha vermelha na aba Mensagem. */
  mensagemBadge?: number;
}) {
  return (
    <nav className="pointer-events-none fixed bottom-0 left-0 right-0 z-40 px-3 pb-3">
      <div className="bottom-nav-pill pointer-events-auto mx-auto flex max-w-md items-stretch justify-around rounded-[26px] px-1.5 py-1.5">
        {TABS.map((t) => {
          const active = tab === t.id;
          const badge = t.id === 'mensagem' ? (mensagemBadge ?? 0) : 0;
          return (
            <button
              key={t.id}
              data-testid={t.testId}
              onClick={() => onTab(t.id)}
              className={`relative flex w-16 flex-col items-center gap-0.5 rounded-[20px] py-1.5 text-[11px] font-bold transition active:scale-95 ${
                active ? 'bottom-nav-active text-[#c4b5fd]' : 'text-faint/55'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <span className="relative">
                <Icon name={t.icon} size={22} />
                {badge > 0 && (
                  <span className="absolute -right-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              {t.label}
              {active && (
                <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-voicecyan shadow-[0_0_8px_rgba(6,182,212,0.9)]" />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
});
