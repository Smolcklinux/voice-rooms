import { useCallback, useEffect, useState } from 'react';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUS_LABEL,
  listAdminFeedback,
  setAdminFeedbackStatus,
  setAdminFeedbackWhatsapp,
  whatsappFeedbackUrl,
  type FeedbackMessage,
  type FeedbackStatus,
} from '../lib/feedback';
import { Icon } from './icons';

/**
 * Fila de Perguntas, feedback e sugestões do painel completo.
 * O responsável de marketing encaminha para o WhatsApp pessoal do
 * Gabriel pelo botão de cada item — só quando o número foi cadastrado
 * pelo UID 1. O número nunca aparece escrito na tela.
 */
export default function AdminFeedbackQueue({
  showNotice,
}: {
  showNotice: (msg: string) => void;
}) {
  const [items, setItems] = useState<FeedbackMessage[] | null>(null);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [whatsappConfigured, setWhatsappConfigured] = useState(false);
  const [whatsappNumber, setWhatsappNumber] = useState<string | null>(null);
  const [canConfigure, setCanConfigure] = useState(false);
  const [numberDraft, setNumberDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'todos' | FeedbackStatus>('todos');
  const [limit, setLimit] = useState(100);

  const load = useCallback(async () => {
    const result = await listAdminFeedback(limit);
    if (!result.ok) {
      setError(result.error);
      setUnavailable(result.missing === true);
      setItems([]);
      return;
    }
    setError('');
    setUnavailable(false);
    setItems(result.items);
    setWhatsappConfigured(result.whatsappConfigured);
    setWhatsappNumber(result.whatsappNumber);
    setCanConfigure(result.canConfigureWhatsapp);
  }, [limit]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeStatus = async (item: FeedbackMessage, status: FeedbackStatus) => {
    if (busyId) return;
    setBusyId(item.id);
    const result = await setAdminFeedbackStatus(item.id, status);
    setBusyId(null);
    if (!result.ok) {
      showNotice(result.error);
      return;
    }
    setItems((current) =>
      (current ?? []).map((row) => (row.id === item.id ? { ...row, status } : row)),
    );
    showNotice(`Feedback marcado como ${FEEDBACK_STATUS_LABEL[status].toLowerCase()}.`);
  };

  const openWhatsapp = async (item: FeedbackMessage) => {
    if (busyId) return;
    const url = whatsappFeedbackUrl(whatsappNumber, item);
    if (!url) {
      showNotice('WhatsApp ainda não cadastrado no painel. Nada foi aberto.');
      return;
    }
    setBusyId(item.id);
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      setBusyId(null);
      showNotice('O navegador bloqueou a abertura do WhatsApp. Nada foi marcado como encaminhado.');
      return;
    }
    setBusyId(null);
    if (item.status === 'novo') await changeStatus(item, 'encaminhado');
  };

  const saveNumber = async () => {
    if (configBusy) return;
    const digits = numberDraft.replace(/\D/g, '');
    const needsConfirm =
      (whatsappConfigured && !confirmConfig) ||
      (digits.length > 0 && !digits.startsWith('55') && !confirmConfig);
    if (needsConfirm) {
      setConfirmConfig(true);
      showNotice(
        !digits
          ? 'Toque de novo para confirmar apagar o WhatsApp do painel.'
          : digits.startsWith('55')
            ? 'Toque de novo para confirmar trocar o WhatsApp cadastrado.'
            : 'Esse número não começa com 55 (Brasil). Confira o DDI e toque de novo para confirmar.',
      );
      return;
    }
    setConfigBusy(true);
    const result = await setAdminFeedbackWhatsapp(numberDraft);
    setConfigBusy(false);
    if (!result.ok) {
      showNotice(result.error);
      return;
    }
    setNumberDraft('');
    setConfirmConfig(false);
    showNotice(
      result.configured
        ? 'WhatsApp cadastrado só para o painel. O número não aparece para usuários.'
        : 'WhatsApp removido do painel. O botão de encaminhar some.',
    );
    await load();
  };

  const pending = (items ?? []).filter((item) => item.status === 'novo').length;

  return (
    <div className="pn-section" data-testid="pn-feedback-queue">
      <h1 className="pn-h1">Perguntas e feedback</h1>
      <p className="pn-lead">
        Fila do marketing: leia, encaminhe para o WhatsApp pessoal do Gabriel
        e marque o andamento. Usuário comum não vê esta fila nem o número.
      </p>

      {error && (
        <p className="pn-alert pn-alert-inline text-sm text-amber-200" role="alert">
          {error}
        </p>
      )}

      {unavailable ? (
        <button type="button" className="pn-btn-secondary" onClick={() => void load()}>
          Tentar de novo
        </button>
      ) : (
      <>
      <div className="pn-card">
        <p className="font-bold text-paper">WhatsApp de encaminhamento</p>
        <p className="mt-1 text-sm leading-relaxed text-faint/85">
          {whatsappConfigured
            ? 'Cadastrado. O botão de cada feedback abre o WhatsApp com a mensagem pronta; o número não fica escrito na tela.'
            : 'Ainda não cadastrado. Sem número, nenhum botão de WhatsApp aparece.'}
        </p>
        {canConfigure ? (
          <>
            <label className="mt-3 block text-xs font-semibold text-faint/80">
              Número com DDI e DDD (só o UID 1 cadastra; vazio apaga)
            </label>
            <input
              value={numberDraft}
              onChange={(e) => {
                setNumberDraft(e.target.value.slice(0, 24));
                setConfirmConfig(false);
              }}
              inputMode="tel"
              autoComplete="off"
              placeholder="DDI + DDD + número"
              data-testid="pn-feedback-whatsapp-input"
              className="mt-1 w-full rounded-xl bg-panel2 px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <button
              type="button"
              disabled={configBusy}
              onClick={() => void saveNumber()}
              data-testid="pn-feedback-whatsapp-save"
              className="pn-btn-primary mt-3 disabled:opacity-60"
            >
              {configBusy
                ? 'Salvando…'
                : confirmConfig
                  ? 'Confirmar agora'
                  : numberDraft.trim()
                    ? 'Salvar WhatsApp do painel'
                    : 'Apagar WhatsApp do painel'}
            </button>
          </>
        ) : (
          <p className="mt-2 text-sm text-faint/75">
            Só o UID 1 cadastra ou apaga esse número.
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="font-bold text-paper">
          {items === null
            ? 'Carregando fila…'
            : pending > 0
              ? `${pending} ${pending === 1 ? 'novo esperando' : 'novos esperando'}`
              : 'Nenhum feedback novo'}
        </p>
        <button type="button" className="pn-btn-secondary" onClick={() => void load()}>
          Atualizar fila
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar fila">
        {(['todos', 'novo', 'encaminhado', 'resolvido', 'arquivado'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            aria-pressed={statusFilter === status}
            className={statusFilter === status ? 'pn-btn-primary' : 'pn-btn-secondary'}
          >
            {status === 'todos' ? 'Todos' : FEEDBACK_STATUS_LABEL[status]}
          </button>
        ))}
        {limit < 200 && (items?.length ?? 0) >= limit && (
          <button type="button" className="pn-btn-secondary" onClick={() => setLimit(200)}>
            Carregar mais
          </button>
        )}
      </div>

      {items !== null && items.length === 0 && !error && (
        <p className="pn-empty">Nenhuma pergunta, feedback ou sugestão ainda.</p>
      )}

      <div className="mt-3 space-y-3">
        {(items ?? [])
          .filter((item) => statusFilter === 'todos' || item.status === statusFilter)
          .map((item) => {
          const category = FEEDBACK_CATEGORIES.find((c) => c.id === item.category)?.label ?? 'Feedback';
          const canOpen = whatsappConfigured && Boolean(whatsappFeedbackUrl(whatsappNumber, item));
          return (
            <article key={item.id} className="pn-card" data-testid="pn-feedback-item">
              <div className="flex flex-wrap items-center gap-2">
                <span className="pn-badge pn-badge-cyan">{category}</span>
                <span className="pn-badge">{FEEDBACK_STATUS_LABEL[item.status]}</span>
                <span className="text-xs text-faint/75">
                  {new Date(item.createdAt).toLocaleString('pt-BR')}
                </span>
              </div>
              <p className="mt-2 font-bold text-paper">
                {item.authorName || 'Usuário'} <span className="text-sm font-medium text-faint/80">UID {item.authorUid}</span>
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-paper/90">
                {item.body}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {canOpen && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void openWhatsapp(item)}
                    data-testid="pn-feedback-whatsapp-open"
                    className="pn-btn-primary disabled:opacity-60"
                  >
                    <Icon name="chatText" size={16} />
                    Abrir no WhatsApp
                  </button>
                )}
                {item.status !== 'resolvido' && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void changeStatus(item, 'resolvido')}
                    className="pn-btn-secondary disabled:opacity-60"
                  >
                    Marcar resolvido
                  </button>
                )}
                {item.status !== 'arquivado' && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void changeStatus(item, 'arquivado')}
                    className="pn-btn-secondary disabled:opacity-60"
                  >
                    Arquivar
                  </button>
                )}
                {item.status !== 'novo' && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void changeStatus(item, 'novo')}
                    className="pn-btn-secondary disabled:opacity-60"
                  >
                    Voltar para novo
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      </>
      )}
    </div>
  );
}
