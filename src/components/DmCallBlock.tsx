import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AvatarBadge, Icon, type IconName } from './icons';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { REPORT_REASONS, type ReportReason } from '../lib/reports';
import {
  blockDmPeer,
  dmBlockEligibility,
  dmReportEligibility,
  startDmCall,
  submitDmReport,
  unblockDmPeer,
  type DmPeer,
} from '../lib/dmCallBlock';

/**
 * Chamada 1 a 1 + bloquear/denunciar da conversa privada
 * (combinado A, 2026-12-17 — as duas frentes que as 7 telas não
 * desenharam). Componentes novos e separados: quem integra troca o
 * botão de ligar atual do cabeçalho da DM por <DmCallButton> e põe
 * <DmSafetyMenuButton> ao lado; nenhum dos dois desenha barra
 * inferior (a barra padrão do app continua única, fora daqui).
 *
 * Tudo funcional sobre a infraestrutura existente (lib/dmCallBlock):
 * chamada PeerJS com palco fechado no cliente e no servidor,
 * bloqueio local+nuvem, denúncia na fila do painel. Imunidade do
 * UID 1 na tela: bloquear aparece desabilitado com o motivo (nunca
 * um botão que finge), denunciar continua possível sem punição
 * automática. Alvos de 44px+, sem emoji, Esc/voltar fecham a folha.
 */

export type { DmPeer };

interface DmCallBlockCommonProps {
  myUid: string;
  peer: DmPeer;
  /** Aviso curto para a tela mostrar (toast do app). */
  onNotice?: (message: string) => void;
}

/* ---------------- folha base (menu, confirmação, denúncia) ---------------- */

function DmSheet({
  title,
  label,
  onClose,
  children,
}: {
  title: string;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.modal, label);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-inkdeep/80 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="dm-safety-sheet"
        className="max-h-[92dvh] w-full max-w-md animate-pop-in overflow-y-auto rounded-t-3xl bg-panel2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] outline-none ring-1 ring-paper/15 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="min-w-0 truncate text-lg font-semibold text-paper">{title}</h3>
          <button
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function DmSheetRow({
  icon,
  title,
  hint,
  danger,
  disabled,
  testId,
  onClick,
}: {
  icon: IconName;
  title: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  testId: string;
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ring-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 ${
        disabled
          ? 'cursor-not-allowed bg-panel opacity-60 ring-paper/10'
          : danger
            ? 'bg-red-500/10 ring-red-400/30 active:scale-[0.99]'
            : 'bg-panel ring-paper/10 active:scale-[0.99]'
      }`}
    >
      <Icon name={icon} size={20} className={danger && !disabled ? 'text-red-300' : 'text-mist'} />
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${danger && !disabled ? 'text-red-200' : 'text-paper'}`}>
          {title}
        </span>
        {hint && <span className="block text-xs leading-relaxed text-faint/70">{hint}</span>}
      </span>
    </button>
  );
}

function DmPeerLine({ peer, caption }: { peer: DmPeer; caption: string }) {
  return (
    <div className="mt-4 flex items-center gap-3">
      <AvatarBadge name={peer.name} color={peer.color} size={48} imageUrl={peer.avatarUrl} />
      <span className="min-w-0">
        <span className="block truncate font-medium text-paper">{peer.name}</span>
        <span className="block text-xs text-faint/60">{caption}</span>
      </span>
    </div>
  );
}

/* ---------------- botão de ligar (cabeçalho da DM) ---------------- */

/**
 * Ligação de voz 1 a 1. Fecha o palco (cliente + servidor) antes de
 * discar e avisa com honestidade quando o servidor não confirmou.
 * Pessoa bloqueada: o botão some da conversa (banner assume) — aqui
 * ele só desabilita, para nunca ligar para quem eu bloqueei.
 */
export function DmCallButton({
  myUid,
  peer,
  blocked,
  onNotice,
}: DmCallBlockCommonProps & { blocked?: boolean }) {
  const [dialing, setDialing] = useState(false);
  if (peer.uid === myUid) return null;

  const call = async () => {
    if (dialing || blocked) return;
    setDialing(true);
    try {
      const { started, guard } = await startDmCall(peer, myUid);
      if (!started) {
        onNotice?.('Desbloqueie a pessoa para poder ligar para ela.');
        return;
      }
      if (guard.server === 'closed') {
        onNotice?.('Microfone do palco fechado no servidor — a sala não ouve esta chamada.');
      } else if (guard.server === 'kept-owner') {
        onNotice?.(
          'Microfone da sala fechado neste aparelho. Como dono da sala, sua permissão de palco continua no servidor.',
        );
      } else if (guard.server === 'failed') {
        onNotice?.(
          'Microfone da sala fechado neste aparelho. O servidor não confirmou o fechamento do palco.',
        );
      }
    } finally {
      setDialing(false);
    }
  };

  return (
    <button
      onClick={() => void call()}
      disabled={dialing || blocked}
      data-testid="dm-call-btn"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 disabled:opacity-40 active:scale-90"
      aria-label={blocked ? `Ligação indisponível: ${peer.name} está bloqueado` : `Ligar para ${peer.name}`}
      title={blocked ? 'Pessoa bloqueada' : 'Chamada de voz'}
    >
      <Icon name="phone" size={19} />
    </button>
  );
}

/* ---------------- confirmação de bloqueio ---------------- */

export function DmBlockConfirmSheet({
  myUid,
  peer,
  onClose,
  onBlockedChange,
  onNotice,
}: DmCallBlockCommonProps & {
  onClose: () => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const eligibility = dmBlockEligibility(myUid, peer.uid);

  const confirm = async () => {
    if (busy || !eligibility.allowed) return;
    setBusy(true);
    const done = await blockDmPeer(peer, myUid);
    setBusy(false);
    if (done) {
      onBlockedChange(true);
      onNotice?.(`${peer.name} foi bloqueado. Você pode desbloquear quando quiser.`);
      onClose();
    } else {
      onNotice?.('Não consegui bloquear agora. Tente de novo.');
    }
  };

  return (
    <DmSheet title={`Bloquear ${peer.name}?`} label="bloquear-dm" onClose={onClose}>
      <DmPeerLine peer={peer} caption={`UID ${peer.uid}`} />
      {eligibility.refusal === 'owner' ? (
        <p className="mt-4 flex gap-2 rounded-2xl bg-panel px-4 py-3 text-sm leading-relaxed text-faint/80 ring-1 ring-paper/10">
          <Icon name="shield" size={18} className="mt-0.5 shrink-0 text-mist" />
          Esta é a conta do dono da plataforma e ela não pode ser bloqueada. Se algo
          aconteceu, você ainda pode denunciar — a denúncia fica registrada para análise.
        </p>
      ) : (
        <>
          <ul className="mt-4 space-y-2 text-sm leading-relaxed text-faint/80">
            <li className="flex gap-2">
              <Icon name="check" size={16} className="mt-0.5 shrink-0 text-mist" />
              A pessoa some das suas mensagens, listas e busca, e para de te seguir.
            </li>
            <li className="flex gap-2">
              <Icon name="check" size={16} className="mt-0.5 shrink-0 text-mist" />
              Ela não entra na sua sala nem vê seus Momentos.
            </li>
            <li className="flex gap-2">
              <Icon name="check" size={16} className="mt-0.5 shrink-0 text-mist" />
              A pessoa não é avisada, e você pode desbloquear quando quiser em Eu, nos bloqueados.
            </li>
          </ul>
          <div className="mt-5 flex gap-3">
            <button
              onClick={onClose}
              data-testid="dm-block-cancel-btn"
              className="min-h-[48px] flex-1 rounded-2xl bg-paper/10 px-4 text-sm font-semibold text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-95"
            >
              Cancelar
            </button>
            <button
              onClick={() => void confirm()}
              disabled={busy}
              data-testid="dm-block-confirm-btn"
              className="min-h-[48px] flex-1 rounded-2xl bg-red-500 px-4 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-200 disabled:opacity-50 active:scale-95"
            >
              {busy ? 'Bloqueando...' : 'Bloquear'}
            </button>
          </div>
        </>
      )}
    </DmSheet>
  );
}

/* ---------------- denúncia a partir da DM ---------------- */

export function DmReportSheet({
  myUid,
  peer,
  blocked,
  onClose,
  onBlockedChange,
  onNotice,
}: DmCallBlockCommonProps & {
  blocked?: boolean;
  onClose: () => void;
  onBlockedChange?: (blocked: boolean) => void;
}) {
  const [reason, setReason] = useState<ReportReason>('assedio');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<'synced' | 'local' | 'duplicate' | null>(null);
  const eligibility = dmReportEligibility(myUid, peer.uid);
  const canAlsoBlock = !blocked && dmBlockEligibility(myUid, peer.uid).allowed;

  const send = async () => {
    if (sending || sent || !eligibility.allowed) return;
    setSending(true);
    const result = await submitDmReport({ myUid, peer, reason, details });
    if (alsoBlock && canAlsoBlock) {
      const done = await blockDmPeer(peer, myUid);
      if (done) onBlockedChange?.(true);
    }
    setSending(false);
    setSent(result.duplicate ? 'duplicate' : result.synced ? 'synced' : 'local');
    if (!result.duplicate) onNotice?.('Denúncia registrada. Obrigado por avisar.');
  };

  return (
    <DmSheet title={`Denunciar ${peer.name}`} label="denunciar-dm" onClose={onClose}>
      <DmPeerLine peer={peer} caption={`UID ${peer.uid}`} />
      {sent ? (
        <div className="mt-4">
          <p className="flex items-center gap-2 text-sm font-medium text-paper">
            <Icon name="check" size={18} className="text-mist" />
            {sent === 'duplicate' ? 'Você já denunciou este caso.' : 'Denúncia enviada.'}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-faint/80">
            {sent === 'duplicate'
              ? 'Sua denúncia das últimas 24 horas já está registrada — não criamos outra igual.'
              : sent === 'synced'
                ? 'Nossa equipe vai analisar e tomar as medidas necessárias.'
                : 'Ela ficou guardada só neste aparelho (a Moderação ainda não a vê). Na próxima denúncia, com a nuvem disponível, tentamos enviar as pendentes de novo.'}
            {eligibility.ownerTarget &&
              ' Por ser a conta do dono da plataforma, nenhuma punição automática nasce desta denúncia; ela fica registrada para análise.'}
          </p>
          <button
            onClick={onClose}
            data-testid="dm-report-done-btn"
            className="mt-5 min-h-[48px] w-full rounded-2xl bg-brand px-4 text-sm font-semibold text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-95"
          >
            Fechar
          </button>
        </div>
      ) : (
        <>
          <p className="mt-3 text-sm leading-relaxed text-faint/70">
            Conte o que aconteceu. A denúncia é anônima para a pessoa denunciada.
            {eligibility.ownerTarget &&
              ' Esta é a conta do dono da plataforma: a denúncia fica registrada para análise, sem punição automática.'}
          </p>
          <div className="mt-4 space-y-2" role="radiogroup" aria-label="Motivo da denúncia">
            {REPORT_REASONS.map((r) => (
              <button
                key={r.value}
                role="radio"
                aria-checked={reason === r.value}
                onClick={() => setReason(r.value)}
                data-testid={`dm-report-reason-${r.value}`}
                className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ring-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-[0.99] ${
                  reason === r.value ? 'bg-paper/15 ring-paper/40' : 'bg-panel ring-paper/10'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ring-2 ${
                    reason === r.value ? 'bg-brand ring-brand' : 'ring-paper/30'
                  }`}
                >
                  {reason === r.value && <Icon name="check" size={12} className="text-paper" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-paper">{r.label}</span>
                  <span className="block text-xs text-faint/70">{r.hint}</span>
                </span>
              </button>
            ))}
          </div>
          <label className="mt-4 block text-xs font-medium text-faint/70" htmlFor="dm-report-details">
            Detalhes (opcional, até 200 caracteres)
          </label>
          <textarea
            id="dm-report-details"
            value={details}
            onChange={(e) => setDetails(e.target.value.slice(0, 200))}
            placeholder="Descreva o que aconteceu"
            rows={3}
            data-testid="dm-report-details"
            className="mt-2 w-full resize-none rounded-2xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
          />
          {canAlsoBlock && (
            <button
              role="checkbox"
              aria-checked={alsoBlock}
              onClick={() => setAlsoBlock((v) => !v)}
              data-testid="dm-report-also-block"
              className="mt-3 flex min-h-[48px] w-full items-center gap-3 rounded-2xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-[0.99]"
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ring-2 ${
                  alsoBlock ? 'bg-brand ring-brand' : 'ring-paper/30'
                }`}
              >
                {alsoBlock && <Icon name="check" size={12} className="text-paper" />}
              </span>
              <span className="text-sm text-paper">Também bloquear {peer.name}</span>
            </button>
          )}
          <button
            onClick={() => void send()}
            disabled={sending}
            data-testid="dm-report-submit-btn"
            className="mt-4 min-h-[48px] w-full rounded-2xl bg-brand px-4 text-sm font-semibold text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 disabled:opacity-50 active:scale-95"
          >
            {sending ? 'Enviando...' : 'Enviar denúncia'}
          </button>
        </>
      )}
    </DmSheet>
  );
}

/* ---------------- menu de segurança da conversa ---------------- */

type DmSafetyView = 'menu' | 'block' | 'report';

/**
 * Botão de opções (três pontos) do cabeçalho da DM: ligar, ver
 * perfil, denunciar e bloquear/desbloquear numa folha só, sem
 * empilhar telas. Contra o UID 1, bloquear aparece desabilitado
 * com o motivo e denunciar segue disponível.
 */
export function DmSafetyMenuButton({
  myUid,
  peer,
  blocked,
  onBlockedChange,
  onNotice,
  onOpenProfile,
  onDeleteConversation,
}: DmCallBlockCommonProps & {
  blocked: boolean;
  onBlockedChange: (blocked: boolean) => void;
  onOpenProfile?: () => void;
  onDeleteConversation?: () => void;
}) {
  const [view, setView] = useState<DmSafetyView | null>(null);
  const [unblocking, setUnblocking] = useState(false);
  if (peer.uid === myUid) return null;

  const blockEligibility = dmBlockEligibility(myUid, peer.uid);
  const close = () => setView(null);

  const unblock = async () => {
    if (unblocking) return;
    setUnblocking(true);
    const done = await unblockDmPeer(peer.uid, myUid);
    setUnblocking(false);
    if (done) {
      onBlockedChange(false);
      onNotice?.(`${peer.name} foi desbloqueado.`);
      close();
    } else {
      onNotice?.('Não consegui desbloquear agora. Tente de novo.');
    }
  };

  return (
    <>
      <button
        onClick={() => setView('menu')}
        data-testid="dm-safety-menu-btn"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-90 active:bg-paper/10"
        aria-label={`Opções da conversa com ${peer.name}`}
        aria-haspopup="dialog"
      >
        <Icon name="dots" size={20} />
      </button>

      {view === 'menu' && (
        <DmSheet title={peer.name} label="opcoes-dm" onClose={close}>
          <DmPeerLine
            peer={peer}
            caption={blocked ? `UID ${peer.uid} · bloqueado por você` : `UID ${peer.uid}`}
          />
          <div className="mt-5 space-y-2">
            {onOpenProfile && (
              <DmSheetRow
                icon="user"
                title="Ver perfil"
                testId="dm-menu-profile"
                onClick={() => {
                  close();
                  onOpenProfile();
                }}
              />
            )}
            {onDeleteConversation && (
              <DmSheetRow icon="trash" title="Excluir esta conversa" testId="dm-menu-delete" danger onClick={() => { close(); onDeleteConversation(); }} />
            )}
            <DmSheetRow
              icon="flag"
              title="Denunciar"
              hint={
                dmReportEligibility(myUid, peer.uid).ownerTarget
                  ? 'Fica registrada para análise, sem punição automática'
                  : 'Anônimo para a pessoa denunciada'
              }
              testId="dm-menu-report"
              onClick={() => setView('report')}
            />
            {blocked ? (
              <DmSheetRow
                icon="unlock"
                title={unblocking ? 'Desbloqueando...' : 'Desbloquear'}
                hint="A pessoa volta a poder te encontrar e entrar na sua sala"
                testId="dm-menu-unblock"
                onClick={() => void unblock()}
              />
            ) : blockEligibility.allowed ? (
              <DmSheetRow
                icon="lock"
                title="Bloquear"
                hint="Some das suas mensagens e não entra na sua sala"
                danger
                testId="dm-menu-block"
                onClick={() => setView('block')}
              />
            ) : (
              <DmSheetRow
                icon="shield"
                title="Bloquear indisponível"
                hint="A conta do dono da plataforma não pode ser bloqueada"
                disabled
                testId="dm-menu-block-owner"
              />
            )}
          </div>
        </DmSheet>
      )}

      {view === 'block' && (
        <DmBlockConfirmSheet
          myUid={myUid}
          peer={peer}
          onClose={close}
          onBlockedChange={onBlockedChange}
          onNotice={onNotice}
        />
      )}
      {view === 'report' && (
        <DmReportSheet
          myUid={myUid}
          peer={peer}
          blocked={blocked}
          onClose={close}
          onBlockedChange={onBlockedChange}
          onNotice={onNotice}
        />
      )}
    </>
  );
}

/* ---------------- faixa de pessoa bloqueada na conversa ---------------- */

/**
 * Substitui o composer quando a pessoa está bloqueada: explica o
 * estado e oferece desbloquear ou denunciar sem sair da conversa.
 * Não desenha barra inferior — fica no lugar do campo de mensagem.
 */
export function DmBlockedBanner({
  myUid,
  peer,
  onBlockedChange,
  onNotice,
}: DmCallBlockCommonProps & { onBlockedChange: (blocked: boolean) => void }) {
  const [reportOpen, setReportOpen] = useState(false);
  const [unblocking, setUnblocking] = useState(false);

  const unblock = async () => {
    if (unblocking) return;
    setUnblocking(true);
    const done = await unblockDmPeer(peer.uid, myUid);
    setUnblocking(false);
    if (done) {
      onBlockedChange(false);
      onNotice?.(`${peer.name} foi desbloqueado.`);
    } else {
      onNotice?.('Não consegui desbloquear agora. Tente de novo.');
    }
  };

  return (
    <div
      data-testid="dm-blocked-banner"
      className="border-t border-paper/10 bg-ink/95 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <p className="flex items-center justify-center gap-2 text-center text-sm font-medium text-paper">
        <Icon name="lock" size={16} className="text-mist" />
        Você bloqueou {peer.name}
      </p>
      <p className="mx-auto mt-1 max-w-sm text-center text-xs leading-relaxed text-faint/70">
        Vocês não trocam mensagens nem chamadas enquanto o bloqueio estiver ativo.
      </p>
      <div className="mx-auto mt-3 flex max-w-sm gap-3">
        <button
          onClick={() => setReportOpen(true)}
          data-testid="dm-blocked-report-btn"
          className="min-h-[48px] flex-1 rounded-2xl bg-paper/10 px-4 text-sm font-semibold text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 active:scale-95"
        >
          Denunciar
        </button>
        <button
          onClick={() => void unblock()}
          disabled={unblocking}
          data-testid="dm-blocked-unblock-btn"
          className="min-h-[48px] flex-1 rounded-2xl bg-brand px-4 text-sm font-semibold text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-paper/60 disabled:opacity-50 active:scale-95"
        >
          {unblocking ? 'Desbloqueando...' : 'Desbloquear'}
        </button>
      </div>
      {reportOpen && (
        <DmReportSheet
          myUid={myUid}
          peer={peer}
          blocked
          onClose={() => setReportOpen(false)}
          onBlockedChange={onBlockedChange}
          onNotice={onNotice}
        />
      )}
    </div>
  );
}
