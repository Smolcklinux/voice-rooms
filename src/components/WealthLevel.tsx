import { useState } from 'react';
import type { Profile } from '../lib/types';
import { collectLevelItem, isOwned, loadWallet } from '../lib/social';
import { ACCESSORY_CATEGORIES, LEVEL_FRAME_DAYS } from '../lib/accessories';
import { levelFromXp } from '../lib/level';
import { Icon } from './icons';

interface Privilege {
  level: number;
  name: string;
  desc: string;
  icon: 'star' | 'chat' | 'mic' | 'music' | 'gem' | 'sparkles' | 'eye' | 'crown';
}

/** Privilégios por nível de riqueza — nomes nossos, sem copiar textos do SoulChill. */
const PRIVILEGES: Privilege[] = [
  { level: 2, name: 'Selo de nível', desc: 'Seu nível aparece ao lado do nome no chat.', icon: 'star' },
  { level: 3, name: 'Bolha de chat colorida', desc: 'Sua bolha no chat ganha cor própria.', icon: 'chat' },
  { level: 5, name: 'Efeito de microfone dourado', desc: 'Seu microfone brilha em dourado no palco.', icon: 'mic' },
  { level: 8, name: 'Cartão de sala especial', desc: 'Um cartão exclusivo para a sua sala.', icon: 'music' },
  { level: 10, name: 'Moldura de avatar dourada', desc: 'Moldura dourada ao redor do seu avatar.', icon: 'gem' },
  { level: 15, name: 'Efeito de entrada', desc: 'Uma animação quando você entra na sala.', icon: 'sparkles' },
  { level: 20, name: 'Sala invisível no ranking', desc: 'Sua sala some do ranking geral.', icon: 'eye' },
  { level: 25, name: 'Selo de parceiro', desc: 'Selo de parceiro ao lado do seu nome.', icon: 'crown' },
];

/**
 * Nível de Riqueza ("Wealth Level"): sobe com o valor gasto em presentes.
 * Mostra o nível atual com barra de progresso, quanto falta de exp e a
 * grade de privilégios desbloqueados e bloqueados por nível.
 */
export default function WealthLevel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const [wallet] = useState(() => loadWallet());
  const [toast, setToast] = useState('');
  const [, setTick] = useState(0);
  const info = levelFromXp(wallet.totalGiftSpent);
  const remaining = info.xpNeeded - info.xpInto;
  // Itens de nível usam o nível de atividade (XP do perfil), não o de riqueza.
  const xpLevel = levelFromXp(profile.xp ?? 0).level;
  const levelItems = ACCESSORY_CATEGORIES.flatMap((c) =>
    c.items.filter((i) => i.unlock.type === 'level').map((i) => ({ ...i, category: c.id, categoryLabel: c.label })),
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="wealth-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-bold text-paper">Nível de Riqueza</h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        <div className="border-b border-paper/10 pb-5 text-center">
          <p className="text-5xl font-bold leading-none text-paper">{info.level}</p>
          <p className="mt-1.5 text-xs font-bold text-faint">Nível de Riqueza</p>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-paper/10">
            <div className="h-full rounded-full bg-paper/70" style={{ width: `${info.pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-mist">
            {info.xpInto} / {info.xpNeeded} exp — faltam {remaining} exp para o nível {info.level + 1}
          </p>
          <p className="mt-1 text-xs text-faint">
            {wallet.totalGiftSpent.toLocaleString('pt-BR')} cristais já gastos em presentes • a riqueza sobe com
            presentes enviados
          </p>
        </div>

        <h2 className="mt-5 text-base font-bold text-paper">Privilégios por nível</h2>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {PRIVILEGES.map((p) => {
            const unlocked = info.level >= p.level;
            return (
              <div
                key={p.name}
                className={`flex flex-col items-center rounded-2xl px-2 py-4 text-center ring-1 ${
                  unlocked ? 'bg-panel ring-paper/10' : 'bg-panel/50 ring-paper/5 opacity-60'
                }`}
              >
                <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name={p.icon} size={22} />
                  {!unlocked && (
                    <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-panel text-faint ring-1 ring-paper/20">
                      <Icon name="lock" size={11} />
                    </span>
                  )}
                </span>
                <p className="mt-2 text-xs font-bold leading-tight text-paper">{p.name}</p>
                <p className="mt-1 text-[11px] leading-tight text-faint/70">
                  {unlocked ? 'Desbloqueado' : `Desbloqueia Lv${p.level}`}
                </p>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-faint/60">
          Os privilégios são cosméticos e de progressão por atividade — não há cobrança real nem benefícios pagos
          nesta versão.
        </p>

        <h2 className="mt-6 text-base font-bold text-paper">Itens de nível</h2>
        <p className="mt-1 text-xs leading-relaxed text-faint/70">
          Seu nível de atividade: {xpLevel}. Colete aqui — depois de coletar, o item vai para a mochila.
          Moldura coletada vale {LEVEL_FRAME_DAYS} dias.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {levelItems.map((item) => {
            const owned = isOwned(item.category, item.id);
            const canCollect = !owned && xpLevel >= (item.unlock.type === 'level' ? item.unlock.level : 99);
            return (
              <div
                key={item.id}
                className="flex flex-col items-center rounded-2xl bg-panel p-4 text-center ring-1 ring-paper/10"
              >
                <span
                  className="flex h-14 w-full items-center justify-center rounded-xl text-sm font-bold"
                  style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                >
                  {item.badge}
                </span>
                <p className="mt-2 text-sm font-bold text-paper">{item.name}</p>
                <p className="text-xs text-faint/70">
                  {item.categoryLabel} • Nível {item.unlock.type === 'level' ? item.unlock.level : '?'}
                </p>
                <button
                  onClick={() => {
                    if (collectLevelItem(item.category, item.id, xpLevel)) {
                      setTick((t) => t + 1);
                      setToast(
                        item.category === 'frame'
                          ? `${item.name} coletada — vale ${LEVEL_FRAME_DAYS} dias. Veja na mochila.`
                          : `${item.name} coletado — veja na mochila.`,
                      );
                      window.setTimeout(() => setToast(''), 3000);
                    }
                  }}
                  disabled={!canCollect}
                  className="mt-3 w-full rounded-full bg-brand py-2 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
                >
                  {owned ? 'Coletado' : canCollect ? 'Coletar' : `Bloqueado — Nível ${item.unlock.type === 'level' ? item.unlock.level : '?'}`}
                </button>
              </div>
            );
          })}
        </div>
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
