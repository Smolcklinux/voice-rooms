import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import type { Profile } from '../lib/types';
import { collectLevelItem, isOwned, loadWallet } from '../lib/social';
import { ACCESSORY_CATEGORIES, LEVEL_FRAME_DAYS } from '../lib/accessories';
import { levelFromXp } from '../lib/level';
import { Icon } from './icons';
import Celebration, { celebration, type CelebrationData } from './Celebration';

interface Milestone {
  level: number;
  name: string;
  desc: string;
  icon: 'star' | 'gem' | 'crown' | 'sparkles';
}

/**
 * Marcos REAIS do Nível de Riqueza (nada prometido que o app não faz):
 * presentes exclusivos com trava de nível destravam no Lv.3 e os mais
 * caros no Lv.5 (minWealthLevel no catálogo); os títulos são os da tela
 * Aristocracia. Sem selo, bolha, trono ou sala invisível inventados.
 */
const MILESTONES: Milestone[] = [
  { level: 2, name: 'Título Barão', desc: 'Primeiro título da Aristocracia.', icon: 'star' },
  { level: 3, name: 'Presentes exclusivos', desc: 'Destrava os presentes com trava Lv.3 na galeria.', icon: 'gem' },
  { level: 5, name: 'Título Visconde', desc: 'Segundo título da Aristocracia.', icon: 'star' },
  { level: 5, name: 'Presentes mais caros', desc: 'Destrava Trono do Soberano e Planeta Fallou.', icon: 'crown' },
  { level: 10, name: 'Título Conde', desc: 'Terceiro título da Aristocracia.', icon: 'sparkles' },
  { level: 15, name: 'Título Duque', desc: 'Quarto título da Aristocracia.', icon: 'sparkles' },
  { level: 20, name: 'Título Rei', desc: 'Título máximo da Aristocracia.', icon: 'crown' },
];

/**
 * Nível de Riqueza ("Wealth Level"): sobe com o valor gasto em presentes.
 * Mostra o nível atual com barra de progresso, quanto falta de exp e a
 * grade de marcos reais desbloqueados e bloqueados por nível.
 */
export default function WealthLevel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'nivel-riqueza');
  const [wallet] = useState(() => loadWallet());
  const [toast, setToast] = useState('');
  const [party, setParty] = useState<CelebrationData | null>(null);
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
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">Nível de Riqueza</h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        <div className="border-b border-paper/10 pb-5 text-center">
          <p className="text-5xl font-bold leading-none text-paper">{info.level}</p>
          <p className="mt-1.5 text-xs font-medium text-faint">Nível de Riqueza</p>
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

        <h2 className="mt-5 text-base font-semibold text-paper">Marcos por nível</h2>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {MILESTONES.map((p) => {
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
                <p className="mt-2 text-xs font-semibold leading-tight text-paper">{p.name}</p>
                <p className="mt-1 text-[11px] leading-tight text-faint/70">
                  {unlocked ? 'Desbloqueado' : `Desbloqueia Lv${p.level}`}
                </p>
                <p className="mt-1 text-[11px] leading-tight text-faint/60">{p.desc}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-xs leading-relaxed text-faint/60">
          A riqueza sobe com presentes enviados e destrava os presentes exclusivos da galeria e os
          títulos da Aristocracia. Não há cobrança real nem benefício pago nesta versão.
        </p>

        <h2 className="mt-6 text-base font-semibold text-paper">Itens de nível</h2>
        <p className="mt-1 text-xs leading-relaxed text-faint/70">
          Seu nível de atividade: {xpLevel}. Colete aqui — depois de coletar, o item vai para a mochila.
          Moldura e bolha coletadas valem {LEVEL_FRAME_DAYS} dias e renovam com ouros na mochila.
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
                  className="flex h-14 w-full items-center justify-center rounded-xl text-sm font-medium"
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
                        item.category === 'frame' || item.category === 'bubble'
                          ? `${item.name} coletada — vale ${LEVEL_FRAME_DAYS} dias. Veja na mochila.`
                          : `${item.name} coletado — veja na mochila.`,
                      );
                      window.setTimeout(() => setToast(''), 3000);
                      setParty(celebration('star', 'Item coletado!', item.name));
                    }
                  }}
                  disabled={!canCollect}
                  className="mt-3 w-full rounded-full bg-brand py-2 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                >
                  {owned ? 'Coletado' : canCollect ? 'Coletar' : `Bloqueado — Nível ${item.unlock.type === 'level' ? item.unlock.level : '?'}`}
                </button>
              </div>
            );
          })}
        </div>
      </main>

      <Celebration data={party} onDone={() => setParty(null)} />
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
