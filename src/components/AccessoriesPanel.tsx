import { useEffect, useState } from 'react';
import type { Profile } from '../lib/types';
import { ACCESSORY_CATEGORIES, refreshUnlockedAccessories, unlockLabel, type AccessoryItem } from '../lib/accessories';
import {
  isOwned,
  loadAccessories,
  loadDayProgress,
  ownAccessory,
  saveAccessories,
  toggleEquip,
  type AccessoriesState,
} from '../lib/social';
import { levelFromXp } from '../lib/level';
import { syncEquippedLook } from '../lib/db';
import { AvatarBadge, Icon } from './icons';

/**
 * Meus acessórios: inventário com 6 abas (Luz traseira, Molduras, Efeitos
 * de Entrada, Assento de Mic, Cartões de Sala, Janela de bate-papo).
 * Arte original em CSS — nada copiado do SoulChill. Regras: um acessório
 * por categoria por vez; tocar veste, tocar de novo remove. Acessórios
 * ganhos subindo de nível, completando o ciclo de tarefas ou na loja
 * (simulada, com moedas — sem pagamento real). FAQ dentro da tela.
 */
export default function AccessoriesPanel({
  profile,
  coins,
  onCoinsChange,
  onClose,
}: {
  profile: Profile;
  coins: number;
  onCoinsChange: (n: number) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(ACCESSORY_CATEGORIES[0].id);
  const [state, setState] = useState<AccessoriesState>(() => loadAccessories());
  const [showFaq, setShowFaq] = useState(false);
  const [toast, setToast] = useState('');
  const level = levelFromXp(profile.xp ?? 0).level;

  useEffect(() => {
    const day = loadDayProgress();
    const cycleDone = day.rewardsGranted || day.hearts >= 60;
    const current = loadAccessories();
    const next = refreshUnlockedAccessories(level, cycleDone, current);
    if (next !== current) {
      saveAccessories(next);
      setState(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const category = ACCESSORY_CATEGORIES.find((c) => c.id === tab) ?? ACCESSORY_CATEGORIES[0];

  const tap = (item: AccessoryItem) => {
    if (!isOwned(tab, item.id)) {
      if (item.unlock.type === 'shop') {
        if (coins < item.unlock.price) {
          showToast('Moedas insuficientes para comprar este acessório.');
          return;
        }
        onCoinsChange(coins - item.unlock.price);
        ownAccessory(tab, item.id);
        setState(loadAccessories());
        showToast(`${item.name} comprado na loja (simulada).`);
        return;
      }
      if (item.unlock.type === 'level') {
        showToast(`Chegue ao nível ${item.unlock.level} para ganhar este acessório.`);
        return;
      }
      if (item.unlock.type === 'cycle') {
        showToast('Complete o ciclo de tarefas (60 corações em 3 dias) para ganhar este acessório.');
        return;
      }
      return;
    }
    const next = toggleEquip(tab, item.id);
    setState(next);
    // Nuvem (migração 015): o visual vestido aparece nos outros aparelhos.
    void syncEquippedLook(profile.uid, next.equipped['frame'], next.equipped['bubble']);
    showToast(
      next.equipped[tab] === item.id ? `${item.name} vestido.` : `${item.name} removido.`,
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="accessories-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-bold text-paper">Meus acessórios</h1>
          <button
            onClick={() => setShowFaq((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Ajuda"
            data-testid="accessories-faq"
          >
            <span className="text-base font-bold">?</span>
          </button>
        </div>
        <div className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-4 pb-3">
          {ACCESSORY_CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setTab(c.id)}
              data-testid={`accessories-tab-${c.id}`}
              className={`shrink-0 rounded-full px-3 py-2 text-sm font-bold active:scale-95 ${
                tab === c.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {showFaq && (
          <div className="mb-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
            <h2 className="font-bold text-paper">O que são os acessórios?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Acessórios são itens visuais do seu perfil e das salas: selos atrás do nome, molduras do avatar,
              animações de entrada, molduras do assento no palco, faixas da sala e bolhas de chat. Eles não
              mudam o áudio nem dão vantagem no jogo — são só estilo.
            </p>
            <h2 className="mt-4 font-bold text-paper">Onde consigo?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Subindo de nível, completando o ciclo de tarefas (60 corações em 3 dias) ou comprando na loja
              com moedas de jogo. A loja é simulada: nenhum pagamento real acontece.
            </p>
            <h2 className="mt-4 font-bold text-paper">Como visto e removo?</h2>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              Toque num acessório que você já tem para vestir. Toque de novo para remover. Só dá para vestir
              um acessório por categoria por vez.
            </p>
          </div>
        )}

        <p className="text-sm text-faint/70">{category.hint}</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {category.items.map((item) => {
            const owned = isOwned(tab, item.id);
            const equipped = state.equipped[tab] === item.id;
            const locked = !owned;
            return (
              <button
                key={item.id}
                onClick={() => tap(item)}
                data-testid={`accessory-${item.id}`}
                className={`flex flex-col items-center rounded-2xl bg-panel p-4 text-center ring-1 active:scale-95 ${
                  equipped ? 'ring-brand' : 'ring-paper/10'
                } ${locked ? 'opacity-70' : ''}`}
              >
                {/* Prévia animada: moldura mostra o anel no avatar de verdade;
                    balão mostra o texto dentro do balão; o resto usa o fundo. */}
                {tab === 'frame' ? (
                  <span className="flex h-20 w-full items-center justify-center rounded-xl bg-ink/40">
                    <AvatarBadge
                      name={profile.name}
                      color={profile.color}
                      size={52}
                      fontSize={22}
                      imageUrl={profile.avatarUrl}
                      frameId={item.id}
                    />
                  </span>
                ) : (
                  <span
                    className={`flex h-20 w-full items-center justify-center rounded-xl text-sm font-bold ${item.animClass ?? ''}`}
                    style={{ background: item.bg, color: item.fg ?? '#eef1f6' }}
                  >
                    {item.badge}
                    {locked && (
                      <span className="ml-2 flex h-6 w-6 items-center justify-center rounded-full bg-ink/60">
                        <Icon name="lock" size={12} />
                      </span>
                    )}
                  </span>
                )}
                <span className="mt-3 text-sm font-bold text-paper">{item.name}</span>
                <span className="mt-0.5 text-xs leading-tight text-faint/70">{item.desc}</span>
                <span
                  className={`mt-2 rounded-full px-3 py-1 text-xs font-bold ${
                    equipped
                      ? 'bg-brand text-paper'
                      : owned
                        ? 'bg-paper/10 text-paper ring-1 ring-paper/20'
                        : 'bg-paper/5 text-faint ring-1 ring-paper/10'
                  }`}
                >
                  {equipped ? 'Vestido — toque para remover' : owned ? 'Vestir' : unlockLabel(item)}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-center text-xs text-faint/50">
          Seu nível: {level} • Moedas: {coins.toLocaleString('pt-BR')}
        </p>
        {tab === 'frame' && (
          <p className="mt-2 text-center text-xs text-faint/50">
            Molduras animadas por artistas do LottieFiles, licença gratuita.
          </p>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
