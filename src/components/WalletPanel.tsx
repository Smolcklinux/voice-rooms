import { useState } from 'react';
import type { Profile } from '../lib/types';
import {
  loadWallet,
  recordCrystalsSpentToday,
  saveWallet,
  spendCrystals,
  type WalletState,
} from '../lib/social';
import { Icon } from './icons';

type Currency = 'crystals' | 'gold' | 'coins';

const CRYSTAL_PACKS = [100, 500, 1000, 5000];
const PAY_METHODS = ['PIX', 'Boleto', 'Google Pay'];

/**
 * Minha carteira: abas cristal / ouros / moedas de jogo, saldo, bônus de
 * primeira recarga e opções de recarga (Boleto, PIX, Google Pay).
 * A recarga continua SIMULADA e rotulada como tal — nenhum pagamento real.
 */
export default function WalletPanel({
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
  const [tab, setTab] = useState<Currency>('crystals');
  const [wallet, setWallet] = useState<WalletState>(() => loadWallet());
  const [method, setMethod] = useState('PIX');
  const [toast, setToast] = useState('');
  void profile;

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  };

  const update = (w: WalletState) => {
    setWallet(w);
    saveWallet(w);
  };

  /** Recarga simulada de cristais (com bônus de 20% na primeira vez). */
  const recharge = (pack: number) => {
    const first = !wallet.firstRechargeDone;
    const bonus = first ? Math.floor(pack * 0.2) : 0;
    update({
      ...wallet,
      crystals: wallet.crystals + pack + bonus,
      firstRechargeDone: true,
    });
    showToast(
      first
        ? `Recarga simulada: +${pack + bonus} cristais (inclui bônus de primeira recarga)`
        : `Recarga simulada: +${pack} cristais`,
    );
  };

  /** Troca moedas por ouros (100 moedas = 10 ouros), simulada. */
  const exchangeCoins = () => {
    if (coins < 100) {
      showToast('Você precisa de pelo menos 100 moedas para trocar.');
      return;
    }
    onCoinsChange(coins - 100);
    update({ ...wallet, gold: wallet.gold + 10 });
    showToast('Troca simulada: 100 moedas viraram 10 ouros.');
  };

  /** Troca cristais por moedas (1 cristal = 10 moedas). Conta para o exp diário. */
  const exchangeCrystals = () => {
    if (wallet.crystals < 10) {
      showToast('Você precisa de pelo menos 10 cristais para trocar.');
      return;
    }
    if (!spendCrystals(10)) return;
    recordCrystalsSpentToday(10);
    onCoinsChange(coins + 100);
    setWallet(loadWallet());
    showToast('Troca simulada: 10 cristais viraram 100 moedas.');
  };

  const balance =
    tab === 'crystals' ? wallet.crystals : tab === 'gold' ? wallet.gold : coins;
  const label = tab === 'crystals' ? 'cristais' : tab === 'gold' ? 'ouros' : 'moedas de jogo';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="wallet-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-bold text-paper">Minha carteira</h1>
        </div>
        <div className="mx-auto flex max-w-3xl gap-1 px-4 pb-3">
          {(
            [
              { id: 'crystals', label: 'Cristal' },
              { id: 'gold', label: 'Ouros' },
              { id: 'coins', label: 'Moedas de jogo' },
            ] as { id: Currency; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              data-testid={`wallet-tab-${t.id}`}
              className={`rounded-full px-4 py-2 text-sm font-bold active:scale-95 ${
                tab === t.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        <div className="rounded-2xl bg-panel p-5 text-center ring-1 ring-paper/10">
          <p className="text-4xl font-bold text-paper">{balance.toLocaleString('pt-BR')}</p>
          <p className="mt-1 text-sm font-bold text-faint">{label}</p>
          {tab === 'crystals' && wallet.voiceMatchVouchers > 0 && (
            <p className="mt-2 text-xs text-mist">
              Vales de Match de Voz: {wallet.voiceMatchVouchers} (ganhos nas tarefas)
            </p>
          )}
        </div>

        {tab === 'crystals' && (
          <div className="mt-4">
            {!wallet.firstRechargeDone && (
              <div className="mb-3 rounded-2xl bg-goldbg p-4 ring-1 ring-gold/30">
                <p className="flex items-center gap-2 font-bold text-goldtext">
                  <Icon name="gift" size={18} className="text-gold" />
                  Bônus de primeira recarga
                </p>
                <p className="mt-1 text-sm text-goldmist">
                  Na sua primeira recarga simulada você ganha +20% de cristais.
                </p>
              </div>
            )}
            <p className="text-sm font-bold text-paper">Recarregar cristais</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {CRYSTAL_PACKS.map((pack) => (
                <button
                  key={pack}
                  onClick={() => recharge(pack)}
                  data-testid={`wallet-recharge-${pack}`}
                  className="rounded-xl bg-panel px-4 py-4 font-bold text-paper ring-1 ring-paper/10 active:scale-95"
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <Icon name="gem" size={16} />
                    {pack.toLocaleString('pt-BR')}
                  </span>
                  <span className="block text-xs font-normal text-faint">cristais</span>
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm font-bold text-paper">Forma de pagamento (simulada)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {PAY_METHODS.map((m) => (
                <button
                  key={m}
                  onClick={() => setMethod(m)}
                  className={`rounded-full px-4 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    method === m ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint/60">
              Recarga simulada para demonstração — nenhum pagamento real é feito e nenhuma cobrança acontece,
              qualquer que seja a forma escolhida ({method}).
            </p>
            <button
              onClick={exchangeCrystals}
              className="mt-4 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Trocar 10 cristais por 100 moedas
            </button>
          </div>
        )}

        {tab === 'gold' && (
          <div className="mt-4">
            <p className="text-sm leading-relaxed text-faint/70">
              Ouros são a moeda de troca do app: você consegue trocando moedas de jogo.
            </p>
            <button
              onClick={exchangeCoins}
              className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
            >
              Trocar 100 moedas por 10 ouros
            </button>
            <p className="mt-2 text-center text-xs text-faint/50">
              Seu saldo de moedas: {coins.toLocaleString('pt-BR')}
            </p>
          </div>
        )}

        {tab === 'coins' && (
          <div className="mt-4">
            <p className="text-sm leading-relaxed text-faint/70">
              Moedas de jogo: você ganha 1.000 ao criar a conta, em presentes e nas tarefas. Use para enviar
              presentes nas salas e comprar acessórios na loja.
            </p>
            <p className="mt-3 text-sm text-mist">
              Total já gasto em presentes:{' '}
              <span className="font-bold text-paper">
                {wallet.totalGiftSpent.toLocaleString('pt-BR')} moedas
              </span>
            </p>
          </div>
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
