import { useState } from 'react';
import type { Profile } from '../lib/types';
import { loadWallet } from '../lib/social';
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
  void profile;
  const info = levelFromXp(wallet.totalGiftSpent);
  const remaining = info.xpNeeded - info.xpInto;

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
            {wallet.totalGiftSpent.toLocaleString('pt-BR')} moedas já gastas em presentes • a riqueza sobe com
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
      </main>
    </div>
  );
}
