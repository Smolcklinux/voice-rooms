import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import { addCrystals, addGold, loadWallet, saveWallet, spendCrystals, type WalletState } from '../lib/social';
import {
  DAILY_GOLD_EARN_CAP,
  EXCHANGE_CRYSTALS,
  EXCHANGE_GOLD,
  PRICE_LADDER,
  claimPendingLuckyReturn,
  luckyProgress,
  checkinStatus,
  claimCheckinCapped,
  exchangeRemainingCrystals,
  goldEarnRemaining,
  MAX_WALLET_BALANCE,
  loadLedger,
  localDateKey,
  markExchanged,
  mergeLedgerEntries,
  recordLedger,
} from '../lib/economy';
import { Icon } from './icons';
import CurrencyIcon from './CurrencyIcon';
import { RollingNumber } from './Ux';
import Celebration, { celebration, type CelebrationData } from './Celebration';
import {
  claimGoldOnServer,
  creditProvenSource,
  exchangeOnServer,
  fetchServerStatement,
  isGoldServerMode,
  isWalletServerMode,
  spendCrystalsOnServer,
  syncWalletFromServer,
  takeGoldTransitionNotice,
} from '../lib/walletServer';

type Currency = 'crystals' | 'gold';

const CRYSTAL_PACKS = [100, 500, 1000, 5000];
const PAY_METHODS = ['PIX', 'Boleto', 'Google Pay'];

/**
 * Minha carteira: só CRISTAL e OURO. Cristal é a moeda da loja e dos
 * presentes da sala (recarga simulada); ouro é para a loja do pet e
 * renovação de moldura expirada, ganho em tarefas e metas da sala.
 * A moeda de jogo antiga foi removida — o saldo virou ouro na migração.
 * A recarga continua SIMULADA e rotulada como tal — nenhum pagamento real.
 */
export default function WalletPanel({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'carteira');
  const [tab, setTab] = useState<Currency>('crystals');
  const [wallet, setWallet] = useState<WalletState>(() => loadWallet());
  const [method, setMethod] = useState('PIX');
  const [toast, showToast] = useToast(3000);
  const [ledger, setLedger] = useState(() => loadLedger());
  const [checkin, setCheckin] = useState(() => checkinStatus());
  const [lucky, setLucky] = useState(() => luckyProgress(profile.uid, 'lucky-clover', 10));
  const [party, setParty] = useState<CelebrationData | null>(null);
  const [serverMode, setServerMode] = useState(() => isWalletServerMode(profile.uid));
  const [serverLedger, setServerLedger] = useState(false);
  const busyRef = useRef(false);

  // Extrato do servidor relido depois de ação na própria carteira:
  // saldo e extrato batem na hora, sem fechar e reabrir (A9).
  const refreshStatement = async () => {
    const statement = await fetchServerStatement(profile.uid);
    if (statement) {
      // Servidor + só-locais marcados: nada some do extrato em
      // silêncio ao trocar para o extrato do servidor (A9).
      setLedger(mergeLedgerEntries(statement, loadLedger()));
      setServerLedger(true);
    } else if (!serverLedger) {
      setLedger(loadLedger());
    }
  };

  // Ao abrir: sincroniza o saldo do servidor (054), paga o retorno
  // Lucky pendente e mostra o extrato do servidor quando houver.
  // Sem a 054, tudo segue local como antes.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const sync = await syncWalletFromServer(profile.uid);
      if (!alive) return;
      if (sync.status === 'server') {
        setServerMode(true);
        setCheckin(checkinStatus());
        const notice = sync.goldNotice ?? takeGoldTransitionNotice(profile.uid);
        if (notice) {
          takeGoldTransitionNotice(profile.uid);
          showToast(
            `Ouro agora guardado no servidor: saldo ajustado de ${notice.from.toLocaleString('pt-BR')} para ${notice.to.toLocaleString('pt-BR')} ouros (ouro só do aparelho, sem prova, não migra).`,
          );
        }
        const credit = await creditProvenSource(profile.uid, 'lucky');
        if (!alive) return;
        if (credit.status === 'server' && credit.credited > 0) {
          showToast(`Retorno Lucky guardado: +${credit.credited.toLocaleString('pt-BR')} cristais`);
          setParty(celebration('crystal', `+${credit.credited.toLocaleString('pt-BR')} cristais`, 'Retorno fixo Lucky que estava guardado para hoje.'));
        }
        const statement = await fetchServerStatement(profile.uid);
        if (!alive) return;
        if (statement) {
          setLedger(mergeLedgerEntries(statement, loadLedger()));
          setServerLedger(true);
        }
        setWallet(loadWallet());
        return;
      }
      // Falha de rede NÃO é modo local: pagar o Lucky pendente no
      // aparelho aqui criava cristal fantasma que sumia na próxima
      // sincronização boa (A4). Só o fallback sem servidor paga local.
      if (sync.status === 'failed' || isWalletServerMode(profile.uid)) {
        if (luckyProgress(profile.uid, 'lucky-clover', 10).pending > 0) {
          showToast('Sem conexão para confirmar o retorno Lucky guardado — nada foi creditado agora, ele continua guardado.');
        }
        setWallet(loadWallet());
        return;
      }
      const paid = claimPendingLuckyReturn(profile.uid);
      if (paid > 0) {
        addCrystals(paid, 'Retorno fixo Lucky pendente');
        setWallet(loadWallet());
        setLedger(loadLedger());
        setLucky(luckyProgress(profile.uid, 'lucky-clover', 10));
        showToast(`Retorno Lucky de ontem: +${paid.toLocaleString('pt-BR')} cristais`);
        setParty(celebration('crystal', `+${paid.toLocaleString('pt-BR')} cristais`, 'Retorno fixo Lucky que estava guardado para hoje.'));
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.uid]);


  const update = (w: WalletState) => {
    setWallet(w);
    saveWallet(w);
  };

  /**
   * Recarga gratuita da fase de teste (decisão do Gabriel,
   * 2026-12-16): clicar credita de verdade, sem pagamento real.
   * No modo servidor o crédito entra pela fonte provada
   * 'test_recharge' (pacote validado no banco, bônus de primeira
   * recarga uma vez só) — crédito só local sumiria na próxima
   * sincronização e não pagaria presente. Sem servidor (fallback
   * local), credita neste aparelho como sempre.
   */
  const rechargeBusyRef = useRef(false);
  const rechargeNonceRef = useRef<{ pack: number; nonce: string } | null>(null);
  const recharge = async (pack: number) => {
    if (rechargeBusyRef.current) return;
    rechargeBusyRef.current = true;
    try {
      const first = !loadWallet().firstRechargeDone;
      // Mesmo caminho da recarga da sala: tentativa não confirmada
      // do MESMO pacote reusa o nonce (servidor idempotente, não
      // credita 2x) e a falha nunca afirma "nada foi creditado" —
      // o servidor pode ter creditado e a resposta se perdido.
      const pending = rechargeNonceRef.current;
      const nonce =
        pending && pending.pack === pack
          ? pending.nonce
          : typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : // UUID v4 manual: o servidor exige 36 chars; nonce
              // curto de reserva matava a recarga em WebView velha.
              'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
                const r = Math.floor(Math.random() * 16);
                return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
              });
      rechargeNonceRef.current = { pack, nonce };
      const credit = await creditProvenSource(profile.uid, 'test_recharge', `${pack}:${nonce}`);
      if (credit.status === 'failed') {
        showToast(
          'Não consegui confirmar a recarga — ela pode ter creditado. Confira seu saldo e toque de novo no mesmo pacote: repetir não credita duas vezes.',
        );
        return;
      }
      rechargeNonceRef.current = null;
      if (credit.status === 'server') {
        const credited = credit.credited;
        const w = loadWallet();
        update({ ...w, crystals: credit.crystals, firstRechargeDone: true });
        await refreshStatement();
        showToast(
          first && credited > pack
            ? `Recarga gratuita de teste: +${credited.toLocaleString('pt-BR')} cristais (inclui bônus de primeira recarga)`
            : `Recarga gratuita de teste: +${credited.toLocaleString('pt-BR')} cristais`,
        );
        setParty(celebration('crystal', `+${credited.toLocaleString('pt-BR')} cristais`, 'Recarga gratuita da fase de teste — nenhum pagamento real foi feito.'));
        return;
      }
      // Fallback local (servidor nunca visto neste aparelho).
      const bonus = first ? Math.floor(pack * 0.2) : 0;
      const w = loadWallet();
      update({
        ...w,
        crystals: w.crystals + pack + bonus,
        firstRechargeDone: true,
      });
      recordLedger('crystal', pack + bonus, 'Recarga gratuita de teste');
      setLedger(loadLedger());
      showToast(
        first
          ? `Recarga gratuita de teste: +${pack + bonus} cristais (inclui bônus de primeira recarga)`
          : `Recarga gratuita de teste: +${pack} cristais`,
      );
      setParty(celebration('crystal', `+${(pack + bonus).toLocaleString('pt-BR')} cristais`, 'Recarga gratuita da fase de teste — nenhum pagamento real foi feito.'));
    } finally {
      rechargeBusyRef.current = false;
    }
  };

  const doCheckin = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
    // Servidor primeiro (055): sequência, valor e teto moram lá.
    const server = await claimGoldOnServer(profile.uid, 'checkin', '', 'Check-in diário', {
      kind: 'checkin',
      date: localDateKey(),
    });
    if (server.status === 'failed') {
      showToast(server.message);
      return;
    }
    if (server.status === 'server') {
      const { proof } = server;
      setWallet(loadWallet());
      setCheckin(checkinStatus());
      if (proof.status === 'unproven') {
        // 065: servidor não provou — nada creditado nem marcado.
        showToast('O servidor ainda não conseguiu confirmar o check-in — nada foi creditado. Tente mais tarde.');
        return;
      }
      if (proof.status === 'already') {
        showToast('Check-in de hoje já feito.');
        return;
      }
      if (proof.status === 'capped') {
        showToast('Teto de 300 ouros de hoje já atingido — o check-in fica guardado para amanhã, sem perder a sequência.');
        return;
      }
      const cut = proof.requested > proof.credited;
      showToast(
        cut
          ? `Check-in feito: +${proof.credited} ouros (o teto diário cortou ${proof.requested - proof.credited})`
          : `Check-in feito: +${proof.credited} ouros`,
      );
      setParty(
        celebration(
          'gold',
          `+${proof.credited} ouros`,
          `Check-in do dia ${proof.streak} da sequência.${cut ? ' O teto diário de 300 ouros cortou parte do prêmio.' : ''}`,
        ),
      );
      await refreshStatement();
      return;
    }
    // Sem a 055: fluxo local de sempre, dentro do teto de 300/dia.
    const claim = claimCheckinCapped();
    if (claim.status === 'already') return;
    if (claim.status === 'capped') {
      showToast('Teto de 300 ouros de hoje já atingido — o check-in fica guardado para amanhã, sem perder a sequência.');
      return;
    }
    addGold(claim.gold, 'Check-in diário');
    setWallet(loadWallet());
    setLedger(loadLedger());
    setCheckin(checkinStatus());
    const cut = claim.requested > claim.gold;
    showToast(
      cut
        ? `Check-in feito: +${claim.gold} ouros (o teto diário cortou ${claim.requested - claim.gold})`
        : `Check-in feito: +${claim.gold} ouros`,
    );
    setParty(
      celebration(
        'gold',
        `+${claim.gold} ouros`,
        `Check-in do dia ${claim.streak} da sequência.${cut ? ' O teto diário de 300 ouros cortou parte do prêmio.' : ''}`,
      ),
    );
    } finally {
      busyRef.current = false;
    }
  };

  const doExchange = async () => {
    if (busyRef.current) return;
    // Ouro no teto: não debita cristal para creditar 0/parcial (A13).
    if (loadWallet().gold + EXCHANGE_GOLD > MAX_WALLET_BALANCE) {
      showToast('Seu ouro está no limite da carteira — a troca não foi feita e nenhum cristal foi debitado.');
      return;
    }
    busyRef.current = true;
    try {
    // Troca transacional no servidor (055): débito, crédito e teto
    // de 500/dia na mesma transação.
    const exchanged = await exchangeOnServer(profile.uid);
    if (exchanged.status === 'server') {
      setServerMode(true);
      if (!exchanged.duplicate) markExchanged(EXCHANGE_CRYSTALS);
      setWallet(loadWallet());
      await refreshStatement();
      showToast(`Trocou ${EXCHANGE_CRYSTALS} cristais por ${EXCHANGE_GOLD} ouros`);
      setParty(celebration('gold', `+${EXCHANGE_GOLD} ouros`, `Troca de ${EXCHANGE_CRYSTALS} cristais.`));
      return;
    }
    if (exchanged.status === 'insufficient') {
      showToast('Cristais insuficientes para trocar');
      return;
    }
    if (exchanged.status === 'failed') {
      showToast(exchanged.message);
      return;
    }
    if (exchangeRemainingCrystals() < EXCHANGE_CRYSTALS) {
      showToast('Limite de troca de hoje atingido');
      return;
    }
    // Débito no servidor (054) com chave por troca do dia: repetir
    // após falha de rede não debita duas vezes nem paga ouro dobrado.
    const exchangeCount = Math.floor((500 - exchangeRemainingCrystals()) / EXCHANGE_CRYSTALS);
    const spent = await spendCrystalsOnServer(
      profile.uid,
      EXCHANGE_CRYSTALS,
      'Troca de cristais por ouros',
      `exchange:${new Date().toDateString()}:${exchangeCount}`,
    );
    if (spent.status === 'insufficient') {
      showToast('Cristais insuficientes para trocar');
      return;
    }
    if (spent.status === 'failed') {
      showToast('Não consegui confirmar a troca agora — tente de novo.');
      return;
    }
    if (spent.status === 'local' && !spendCrystals(EXCHANGE_CRYSTALS, 'Troca de cristais por ouros')) {
      showToast('Cristais insuficientes para trocar');
      return;
    }
    if (spent.status === 'server') setServerMode(true);
    markExchanged(EXCHANGE_CRYSTALS);
    addGold(EXCHANGE_GOLD, 'Troca de cristais');
    setWallet(loadWallet());
    await refreshStatement();
    showToast(`Trocou ${EXCHANGE_CRYSTALS} cristais por ${EXCHANGE_GOLD} ouros`);
    setParty(celebration('gold', `+${EXCHANGE_GOLD} ouros`, `Troca de ${EXCHANGE_CRYSTALS} cristais.`));
    } finally {
      busyRef.current = false;
    }
  };

  const balance = tab === 'crystals' ? wallet.crystals : wallet.gold;
  const label = tab === 'crystals' ? 'cristais' : 'ouros';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="wallet-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 text-lg font-semibold text-paper">Minha carteira</h1>
        </div>
        <div className="mx-auto flex max-w-3xl gap-1 px-4 pb-3">
          {(
            [
              { id: 'crystals', label: 'Cristal' },
              { id: 'gold', label: 'Ouros' },
            ] as { id: Currency; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              data-testid={`wallet-tab-${t.id}`}
              className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium active:scale-95 ${
                tab === t.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
              }`}
            >
              <CurrencyIcon kind={t.id === 'crystals' ? 'crystal' : 'gold'} size={18} />
              {t.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        <div className="rounded-2xl bg-panel p-5 text-center ring-1 ring-paper/10">
          <div className="mb-2 flex justify-center py-2">
            <CurrencyIcon
              key={tab}
              kind={tab === 'crystals' ? 'crystal' : 'gold'}
              size={104}
              animated
            />
          </div>
          <p className="text-4xl font-bold text-paper"><RollingNumber value={balance} /></p>
          <p className="mt-1 text-sm font-bold text-faint">{label}</p>
          {tab === 'gold' && isGoldServerMode(profile.uid) && (
            <p className="mt-1 text-xs text-mist">
              Ouro guardado no servidor: check-in, tarefas, loja do pet e renovação contam aqui.
            </p>
          )}
          {tab === 'crystals' && wallet.voiceMatchVouchers > 0 && (
            <p className="mt-2 text-xs text-mist">
              Vales de Match de Voz: {wallet.voiceMatchVouchers} (guardados na carteira — o Match de Voz ainda não abriu)
            </p>
          )}
        </div>

        {tab === 'crystals' && (
          <div className="mt-4">
            {!wallet.firstRechargeDone && (
              <div className="mb-3 rounded-2xl bg-goldbg p-4 ring-1 ring-gold/30">
                <p className="flex items-center gap-2 font-medium text-goldtext">
                  <Icon name="gift" size={18} className="text-gold" />
                  Bônus de primeira recarga
                </p>
                <p className="mt-1 text-sm text-goldmist">
                  Na sua primeira recarga gratuita da fase de teste você ganha +20% de cristais.
                </p>
              </div>
            )}
            <p className="text-sm font-medium text-paper">Recarregar cristais</p>
            <p className="mt-0.5 text-xs text-mist">Recarga gratuita da fase de teste — nenhum pagamento real é feito.</p>
            <div className="ux-stagger mt-2 grid grid-cols-2 gap-2">
              {CRYSTAL_PACKS.map((pack) => (
                <button
                  key={pack}
                  onClick={() => recharge(pack)}
                  data-testid={`wallet-recharge-${pack}`}
                  className="rounded-xl bg-panel px-4 py-4 font-medium text-paper ring-1 ring-paper/10 active:scale-95"
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <CurrencyIcon kind="crystal" size={22} />
                    {pack.toLocaleString('pt-BR')}
                  </span>
                  <span className="block text-xs font-normal text-faint">cristais</span>
                </button>
              ))}
            </div>
            <p className="mt-4 text-sm font-medium text-paper">Forma de pagamento (simulada na fase de teste)</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {PAY_METHODS.map((m) => (
                <button
                  key={m}
                  onClick={() => setMethod(m)}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-medium ring-1 active:scale-95 ${
                    method === m ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-faint/60">
              Os pacotes mostram a quantidade de cristais, sem preço em reais: a recarga é
              simulada para demonstração — nenhum pagamento real é feito e nenhuma cobrança
              acontece, qualquer que seja a forma escolhida ({method}).
            </p>
          </div>
        )}

        {tab === 'gold' && (
          <div className="mt-4">
            <p className="text-sm leading-relaxed text-faint/70">
              Ouros você ganha nas tarefas diárias e nas metas da sala. Use na loja do pet e para
              renovar molduras expiradas. Presentes da sala custam cristais.
            </p>
            <p className="mt-3 text-sm text-mist">
              Total já gasto em presentes:{' '}
              <span className="font-bold text-paper">
                {wallet.totalGiftSpent.toLocaleString('pt-BR')} cristais
              </span>
            </p>
          </div>
        )}
        <section className="mt-6 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
          <p className="font-medium text-paper">Como funciona</p>
          <p className="mt-1 text-sm leading-relaxed text-faint/80">
            Cristal é a moeda premium: presentes, molduras novas, entradas e loja.
            Ouro é a moeda de jogo: loja do pet, renovação de moldura expirada, saco da sorte e megafone.
            Ouro nunca vira cristal.
          </p>
          <div className="mt-3 space-y-1.5">
            {PRICE_LADDER.map((row) => (
              <p key={row.label} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-faint/80">{row.label}</span>
                <span className="shrink-0 font-bold text-paper">{row.price}</span>
              </p>
            ))}
          </div>
        </section>

        <section className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
          <p className="font-medium text-paper">Como ganhar mais</p>
          <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-faint/80">
            <li>Check-in diário e tarefas diárias pagam ouros (teto de {DAILY_GOLD_EARN_CAP} ouros/dia; hoje restam {goldEarnRemaining().toLocaleString('pt-BR')}).</li>
            <li>Metas da sala, baú do tesouro e eventos pagam ouros.</li>
            <li>Convide e Ganhe: quem entra pelo seu link ganha 1.000 cristais e você abre baús.</li>
            <li>Cristais entram por recarga simulada e recompensas — não se fabricam jogando.</li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={doCheckin}
              disabled={checkin.claimedToday}
              data-testid="wallet-checkin"
              className="flex min-h-11 items-center gap-1.5 rounded-full bg-solargold px-4 py-2 text-sm font-semibold text-inkdeep active:scale-95 disabled:opacity-40"
            >
              <CurrencyIcon kind="gold" size={16} />
              {checkin.claimedToday
                ? 'Check-in de hoje feito'
                : goldEarnRemaining() <= 0
                  ? 'Check-in: teto de ouros de hoje cheio (toque para guardar a sequência)'
                  : `Check-in: +${Math.min(checkin.nextGold, goldEarnRemaining())} ouros`}
            </button>
            <button
              onClick={doExchange}
              data-testid="wallet-exchange"
              className="flex min-h-11 items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-medium text-paper ring-1 ring-paper/25 active:scale-95"
            >
              Trocar {EXCHANGE_CRYSTALS} cristais por {EXCHANGE_GOLD} ouros
            </button>
          </div>
          <p className="mt-2 text-xs text-faint/60">
            A troca tem limite diário e o valor em ouros é menor que o de cristais.
            Sequência de check-in: {checkin.streak} dia(s).
          </p>
        </section>

        <section className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-solargold/30">
          <p className="font-medium text-paper">Presentes Lucky: retorno fixo garantido</p>
          <p className="mt-1 text-sm leading-relaxed text-faint/80">
            Manda presente Lucky em combo na sala e o retorno cai de surpresa,
            com explosão de cristais. É garantido, sem sorte — só não tem contagem
            regressiva: a emoção é o momento inesperado.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-faint/60">
            Tem um limite diário de retorno; o que passar fica guardado
            para amanhã{!serverMode && lucky.pending > 0 ? ' — e já tem retorno guardado esperando você' : ''}, sem
            mostrar o valor antes: a surpresa faz parte.
            Troca cristal para ouro: restam {exchangeRemainingCrystals().toLocaleString('pt-BR')} cristais de troca hoje.
          </p>
        </section>

        <section className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
          <p className="font-medium text-paper">Extrato{serverLedger ? ' do servidor' : ''}</p>
          {ledger.length > 30 && (
            <p className="mt-1 text-xs text-faint/60">Mostrando as 30 movimentações mais recentes.</p>
          )}
          {ledger.length === 0 ? (
            <p className="mt-2 text-sm text-faint/70">Nenhuma movimentação ainda. Ganhos e gastos aparecem aqui com data e valor.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {ledger.slice(0, 30).map((e) => (
                <p key={e.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate text-paper">{e.label}</span>
                    <span className="block text-xs text-faint/60">
                      {new Date(e.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                      {e.localOnly ? ' • neste aparelho' : ''}
                    </span>
                  </span>
                  <span className={`flex shrink-0 items-center gap-1 font-bold ${e.amount > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    <CurrencyIcon kind={e.kind} size={15} />
                    {e.amount > 0 ? '+' : ''}{e.amount.toLocaleString('pt-BR')}
                  </span>
                </p>
              ))}
            </div>
          )}
        </section>
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
      <Celebration data={party} onDone={() => setParty(null)} />
    </div>
  );
}
