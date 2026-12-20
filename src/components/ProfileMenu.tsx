import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import type { Profile } from '../lib/types';
import type { Contact } from '../lib/social';
import { blockUser, isBlocked, unblockUser } from '../lib/social';
import { getRemark, setRemark } from '../lib/remarks';
import { profileKebabVisibility } from '../lib/kebabMenu';
import { Icon } from './icons';
import { KebabMenu } from './KebabMenu';
import ReportSheet from './ReportSheet';
import { isAppOwner } from '../lib/staff';
import { copyTextRobust, profileLink, shareFallbackText, shareText } from '../lib/nativeShell';

type View = 'menu' | 'nickname' | 'block-confirm' | 'report';

/**
 * Menu kebab (3 pontinhos) do perfil de outro usuário — Gabriel,
 * 2026-12-19. Grupos: Relação, Personalizar, Compartilhar e
 * Segurança (vermelho, separado, por último).
 *
 * - Deixar de seguir (só se segue).
 * - Definir apelido (só visível para você; aparece no lugar do nome
 *   nas listas, no chat, nas bolhas e no perfil, com o nome
 *   original embaixo).
 * - Compartilhar perfil (navigator.share, com copiar de reserva)
 *   e copiar UID.
 * - Denunciar e bloquear/desbloquear (bloquear com confirmação).
 * - UID 1: denunciar/bloquear nem aparecem, em nenhuma camada.
 * Fecha tocando fora, no X, com Escape ou voltar do celular.
 */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

export default function ProfileMenu({
  contact,
  me,
  onClose,
  onBlockChange,
  onRemarkChange,
  following,
  onToggleFollow,
  initialView = 'menu',
}: {
  contact: Contact;
  me: Profile;
  onClose: () => void;
  /** Chamado quando o bloqueio muda (para a tela de trás atualizar as listas). Recebe o UID. */
  onBlockChange?: (uid?: string) => void;
  /** Chamado quando o apelido muda (para o perfil atualizar o nome exibido). */
  onRemarkChange?: () => void;
  following?: boolean;
  onToggleFollow?: () => void;
  initialView?: 'menu' | 'report';
}) {
  const [view, setView] = useState<View>(initialView);
  const [blocked, setBlocked] = useState(() => isBlocked(contact.uid));
  const [nickname, setNickname] = useState(() => getRemark(contact.uid) ?? '');
  const [savingNick, setSavingNick] = useState(false);
  const [notice, setNotice] = useState('');

  // A folha do kebab registra o próprio voltar; os subfluxos
  // (apelido/confirmação) registram aqui. Denúncia se registra sozinha.
  useBackClose(
    view === 'nickname' || view === 'block-confirm',
    onClose,
    BACK_PRIORITY.sheet,
    'menu-perfil-subfluxo',
  );
  useEffect(() => {
    if (view !== 'nickname' && view !== 'block-confirm') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, onClose]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 2200);
  };

  const saveNickname = async () => {
    if (savingNick) return;
    setSavingNick(true);
    try {
      await setRemark(contact.uid, nickname, me.uid);
      onRemarkChange?.();
      setView('menu');
      showNotice(nickname.trim() ? 'Apelido salvo' : 'Apelido removido');
    } catch {
      showNotice('Não consegui salvar o apelido agora. Tente de novo.');
    } finally {
      setSavingNick(false);
    }
  };

  const removeNickname = async () => {
    if (savingNick) return;
    setSavingNick(true);
    try {
      await setRemark(contact.uid, '', me.uid);
      setNickname('');
      onRemarkChange?.();
      setView('menu');
      showNotice('Apelido removido');
    } catch {
      showNotice('Não consegui remover o apelido agora. Tente de novo.');
    } finally {
      setSavingNick(false);
    }
  };

  // Imunidade do UID 1 em nenhuma camada: bloquear/denunciar o dono
  // nem aparece no menu.
  const isOwner = isAppOwner(contact.uid);
  const security = profileKebabVisibility({ isOwner });

  const doBlock = async () => {
    if (isOwner) return;
    try {
      await blockUser(contact, me.uid);
      setBlocked(true);
      setView('menu');
      onBlockChange?.(contact.uid);
      onClose();
    } catch {
      showNotice('Não consegui bloquear agora. Confira a internet e tente de novo.');
    }
  };

  const doUnblock = async () => {
    try {
      await unblockUser(contact.uid, me.uid);
      setBlocked(false);
      onBlockChange?.(contact.uid);
      showNotice('Usuário desbloqueado');
    } catch {
      showNotice('Não consegui desbloquear agora. Confira a internet e tente de novo.');
    }
  };

  const shareProfile = async () => {
    // Link https do host com ?perfil=UID: no APK o App Link volta
    // para dentro do aplicativo e o App abre este perfil; sem o
    // aplicativo, abre o Fallou no navegador no mesmo perfil.
    const text = `Conheça ${contact.name} no Fallou Chat Voice! UID: ${contact.uid}`;
    const url = profileLink(contact.uid);
    const outcome = await shareText({ title: 'Fallou Chat Voice', text, url });
    if (outcome === 'shared' || outcome === 'cancelled') return;
    const ok = await copyTextRobust(shareFallbackText(text, url));
    showNotice(ok ? 'Perfil copiado' : 'Não consegui copiar — tente de novo');
  };

  const copyUid = async () => {
    const ok = await copyText(contact.uid);
    showNotice(ok ? 'UID copiado' : 'Não consegui copiar — tente de novo');
  };

  const display = getRemark(contact.uid) ?? contact.name;
  const subtitle = `UID ${contact.uid}${getRemark(contact.uid) ? ` · Nome original: ${contact.name}` : ''}`;

  return (
    <>
      {(view === 'menu' || view === 'report') && (
        <KebabMenu
          id="menu-perfil"
          title={display}
          subtitle={subtitle}
          testId="profilemenu-sheet"
          notice={notice}
          onClose={onClose}
          groups={[
            {
              id: 'relacao',
              label: 'Relação',
              hidden: !(following && onToggleFollow),
              items: [
                {
                  id: 'deixar-de-seguir',
                  icon: 'close',
                  label: 'Deixar de seguir',
                  hint: `Parar de acompanhar ${display}`,
                  testId: 'profilemenu-unfollow-btn',
                  onClick: () => onToggleFollow?.(),
                },
              ],
            },
            {
              id: 'personalizar',
              label: 'Personalizar',
              items: [
                {
                  id: 'apelido',
                  icon: 'edit',
                  label: 'Definir apelido',
                  hint: getRemark(contact.uid)
                    ? `Apelido atual: ${getRemark(contact.uid)}`
                    : 'Um nome só seu para esta pessoa',
                  chevron: true,
                  keepOpen: true,
                  testId: 'profilemenu-nickname-btn',
                  onClick: () => setView('nickname'),
                },
              ],
            },
            {
              id: 'compartilhar',
              label: 'Compartilhar',
              items: [
                {
                  id: 'compartilhar-perfil',
                  icon: 'share',
                  label: 'Compartilhar perfil',
                  hint: 'Envia o nome e o UID para quem você escolher',
                  keepOpen: true,
                  testId: 'profilemenu-share-btn',
                  onClick: () => void shareProfile(),
                },
                {
                  id: 'copiar-uid',
                  icon: 'copy',
                  label: 'Copiar UID',
                  hint: `UID ${contact.uid}`,
                  keepOpen: true,
                  testId: 'profilemenu-copyuid-btn',
                  onClick: () => void copyUid(),
                },
              ],
            },
            {
              id: 'seguranca',
              label: 'Segurança',
              danger: true,
              hidden: !security.report && !security.block,
              items: [
                {
                  id: 'denunciar',
                  icon: 'flag',
                  label: 'Denunciar',
                  hint: 'Spam, assédio ou conteúdo impróprio',
                  chevron: true,
                  keepOpen: true,
                  hidden: !security.report,
                  testId: 'profilemenu-report-btn',
                  onClick: () => setView('report'),
                },
                blocked
                  ? {
                      id: 'desbloquear',
                      icon: 'unlock' as const,
                      label: 'Desbloquear',
                      hint: 'Voltar a ver os posts e mensagens',
                      keepOpen: true,
                      hidden: !security.block,
                      testId: 'profilemenu-unblock-btn',
                      onClick: () => void doUnblock(),
                    }
                  : {
                      id: 'bloquear',
                      icon: 'shield' as const,
                      label: 'Bloquear',
                      hint: 'Não ver mais os posts e mensagens dele',
                      danger: true,
                      chevron: true,
                      keepOpen: true,
                      hidden: !security.block,
                      testId: 'profilemenu-block-btn',
                      onClick: () => setView('block-confirm'),
                    },
              ],
            },
          ]}
        />
      )}

      {(view === 'nickname' || view === 'block-confirm') && (
        <div
          className="fixed inset-0 z-[68] flex items-end justify-center bg-inkdeep/80 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:items-center"
          onClick={onClose}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={view === 'nickname' ? `Apelido de ${display}` : `Bloquear ${display}?`}
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">{display}</h3>
              <button
                onClick={onClose}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar menu"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-0.5 text-xs text-faint/60">{subtitle}</p>

            {view === 'nickname' ? (
              <div className="mt-4">
                <label className="text-xs font-medium text-faint/70">
                  Apelido — só você vê este nome
                </label>
                <input
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value.slice(0, 20))}
                  placeholder={`Ex.: ${contact.name.split(' ')[0]}`}
                  maxLength={20}
                  data-testid="profilemenu-nickname-input"
                  className="mt-2 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                />
                <p className="mt-2 text-xs leading-relaxed text-faint/60">
                  O apelido aparece no lugar do nome nas listas, no chat, nas bolhas e no perfil.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => void saveNickname()}
                    disabled={savingNick}
                    data-testid="profilemenu-nickname-save"
                    className="min-h-11 flex-1 rounded-full bg-brand text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                  >
                    {savingNick ? 'Salvando...' : 'Salvar apelido'}
                  </button>
                  <button
                    onClick={() => setView('menu')}
                    className="min-h-11 flex-1 rounded-full bg-paper/10 text-sm font-medium text-paper active:scale-95"
                  >
                    Voltar
                  </button>
                </div>
                {getRemark(contact.uid) && (
                  <button
                    onClick={() => void removeNickname()}
                    data-testid="profilemenu-nickname-remove"
                    className="mt-2 min-h-11 w-full rounded-full text-sm font-semibold text-red-300/90 active:scale-95"
                  >
                    Remover apelido
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-4">
                <p className="text-sm font-medium text-paper">Bloquear {display}?</p>
                <p className="mt-1 text-sm leading-relaxed text-faint/80">
                  Você não verá mais os posts e mensagens dele, e ele não poderá entrar na sua sala.
                </p>
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => setView('menu')}
                    className="min-h-11 flex-1 rounded-full bg-paper/10 text-sm font-medium text-paper active:scale-95"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={() => void doBlock()}
                    data-testid="profilemenu-block-confirm"
                    className="min-h-11 flex-1 rounded-full bg-red-500 text-sm font-semibold text-paper active:scale-95"
                  >
                    Bloquear
                  </button>
                </div>
              </div>
            )}

            {notice && (
              <p className="mt-3 text-center text-sm font-medium text-mist" role="status">
                {notice}
              </p>
            )}
          </div>
        </div>
      )}

      {view === 'report' && !isOwner && (
        <ReportSheet
          targetUid={contact.uid}
          targetName={display}
          targetType="user"
          reporterUid={me.uid}
          onClose={() => setView('menu')}
        />
      )}
    </>
  );
}
