import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import { REPORT_REASONS, submitReport, type ReportReason } from '../lib/reports';
import { Icon } from './icons';

/**
 * Folha de denúncia (item 6 — o fluxo de envio).
 *
 * Motivo + detalhes curtos. Envia para a nuvem quando configurada;
 * sem ela, guarda neste aparelho e avisa que ainda não foi sincronizada
 * (a Moderação do admin só vê denúncias da nuvem).
 */
export default function ReportSheet({
  targetUid,
  targetName,
  targetType,
  reporterUid,
  onClose,
  onSubmitted,
}: {
  targetUid: string;
  targetName: string;
  targetType: 'user' | 'room';
  reporterUid: string;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.modal, 'denuncia');
  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<'synced' | 'local' | 'duplicate' | null>(null);

  const send = async () => {
    if (sending || sent) return;
    setSending(true);
    const { synced, duplicate } = await submitReport({
      reporterUid,
      targetUid,
      targetType,
      targetName,
      reason,
      details,
    });
    setSending(false);
    setSent(duplicate ? 'duplicate' : synced ? 'synced' : 'local');
    onSubmitted?.();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="flag" size={20} />
            Denunciar {targetName}
          </h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {sent ? (
          <div className="mt-4">
            <p className="flex items-center gap-2 text-sm font-medium text-paper">
              <Icon name="check" size={18} className="text-mist" />
              {sent === 'duplicate' ? 'Você já denunciou este caso.' : 'Denúncia enviada.'}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint/80">
              {sent === 'duplicate'
                ? 'Sua denúncia das últimas 24 horas já está registrada — não criamos outra igual. Nossa equipe vai analisar.'
                : sent === 'synced'
                ? 'Nossa equipe vai analisar e tomar as medidas necessárias.'
                : 'Ela ficou guardada só neste aparelho (a Moderação ainda não a vê). Na próxima denúncia, com a nuvem disponível, tentamos enviar as pendentes de novo.'}
            </p>
            <button
              onClick={onClose}
              data-testid="report-done-btn"
              className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm leading-relaxed text-faint/70">
              Conte o que aconteceu. A denúncia é anônima para a pessoa denunciada.
            </p>
            <div className="mt-4 space-y-2">
              {REPORT_REASONS.map((r) => (
                <button
                  key={r.value}
                  onClick={() => setReason(r.value)}
                  data-testid={`report-reason-${r.value}`}
                  className={`flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left ring-1 active:scale-[0.99] ${
                    reason === r.value ? 'bg-paper/15 ring-paper/40' : 'bg-panel ring-paper/10'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-2 ${
                      reason === r.value ? 'bg-brand ring-brand' : 'ring-paper/30'
                    }`}
                  >
                    {reason === r.value && <Icon name="check" size={12} className="text-paper" />}
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-paper">{r.label}</span>
                    <span className="block text-xs text-faint/70">{r.hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value.slice(0, 200))}
              placeholder="Descreva o que aconteceu (opcional, até 200 caracteres)"
              rows={3}
              data-testid="report-details"
              className="mt-3 w-full resize-none rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            <button
              onClick={() => void send()}
              disabled={sending}
              data-testid="report-submit-btn"
              className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
            >
              {sending ? 'Enviando...' : 'Enviar denúncia'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
