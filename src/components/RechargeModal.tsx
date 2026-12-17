import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { RECHARGE_OPTIONS } from '../lib/gifts';
import CurrencyIcon from './CurrencyIcon';

/**
 * Tela de recarga (cristais para presentes; ouros para pet/renovação) — TEMA PRÓPRIO, diferente do resto do app:
 * tons quentes/dourados escuros (fundo #1e1710, painéis #2b2113, dourado
 * #e0a93e), em vez do tema principal cinza-azulado com roxo.
 * Recarga gratuita da fase de teste (decisão do Gabriel): nenhum pagamento real é feito.
 */
export default function RechargeModal({
  gold,
  kind = 'gold',
  onRecharge,
  onClose,
}: {
  gold: number;
  kind?: 'gold' | 'crystal';
  onRecharge: (amount: number) => void;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.modal, 'recarga');
  const label = kind === 'crystal' ? 'cristais' : 'ouros';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/85 p-4 sm:items-center">
      <div className="w-full max-w-md animate-pop-in rounded-2xl bg-goldbg p-5 ring-1 ring-gold/30">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-goldtext">
          <CurrencyIcon kind={kind} size={26} animated />
          Recarregar {label}
        </h3>
        <p className="mt-1 text-sm text-goldmist">
          Recarga gratuita da fase de teste — nenhum pagamento real é feito e nenhuma cobrança acontece.
        </p>
        <p className="mt-3 text-sm text-goldmist">
          Seu saldo atual:{' '}
          <span className="font-bold text-goldsoft">{gold.toLocaleString('pt-BR')} {label}</span>
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {RECHARGE_OPTIONS.map((amount) => (
            <button
              key={amount}
              onClick={() => onRecharge(amount)}
              className="rounded-xl bg-gold px-4 py-4 font-medium text-goldbg ring-1 ring-goldsoft/50 active:scale-95"
            >
              <span className="flex items-center justify-center gap-1.5">
                <CurrencyIcon kind={kind} size={21} />
                {amount.toLocaleString('pt-BR')}
              </span>
              <span className="block text-xs font-normal opacity-70">{label}</span>
            </button>
          ))}
        </div>
        <button
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-goldpanel py-3 text-sm font-medium text-goldtext ring-1 ring-gold/25 active:scale-95"
        >
          Fechar
        </button>
      </div>
    </div>
  );
}
