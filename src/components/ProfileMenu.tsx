import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useState } from 'react';
import type { Profile } from '../lib/types';
import type { Contact } from '../lib/social';
import { blockUser, isBlocked, unblockUser } from '../lib/social';
import { getRemark, setRemark } from '../lib/remarks';
import { Icon } from './icons';
import ReportSheet from './ReportSheet';
import { isAppOwner } from '../lib/staff';

type View = 'menu' | 'nickname' | 'block-confirm' | 'report';

/**
 * Menu do perfil de outro usuário (Parte 5b) — como nos apps grandes:
 * engrenagem no canto superior direito do perfil abre este bottom sheet.
 *
 * - Definir apelido (só visível para você; aparece no lugar do nome nas
 *   listas, no chat, nas bolhas e no perfil, com o nome original embaixo).
 * - Bloquear / Desbloquear (com confirmação ao bloquear).
 * - Denunciar (fluxo do item 6).
 * - Compartilhar perfil (copia o texto do perfil).
 * - Copiar UID (copia o UID numérico).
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
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'menu-perfil');
  const [view, setView] = useState<View>(initialView);
  const [blocked, setBlocked] = useState(() => isBlocked(contact.uid));
  const [nickname, setNickname] = useState(() => getRemark(contact.uid) ?? '');
  const [savingNick, setSavingNick] = useState(false);
  const [notice, setNotice] = useState('');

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
  // nem aparece no menu (antes bloquear aparecia desativado e
  // denunciar continuava clicável contra ele).
  const isOwner = isAppOwner(contact.uid);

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
    const text = `Conheça ${contact.name} no Fallou Chat Voice! UID: ${contact.uid} — https://voice-rooms-nine.vercel.app`;
    const ok = await copyText(text);
    showNotice(ok ? 'Perfil copiado' : 'Não consegui copiar — tente de novo');
  };

  const copyUid = async () => {
    const ok = await copyText(contact.uid);
    showNotice(ok ? 'UID copiado' : 'Não consegui copiar — tente de novo');
  };

  const display = getRemark(contact.uid) ?? contact.name;

  return (
    <>
      <div className="fixed inset-0 z-[70] flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
        <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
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
          <p className="mt-0.5 text-xs text-faint/60">
            UID {contact.uid}
            {getRemark(contact.uid) ? ` • Nome original: ${contact.name}` : ''}
          </p>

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
                  className="flex-1 rounded-full bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
                >
                  {savingNick ? 'Salvando...' : 'Salvar apelido'}
                </button>
                <button
                  onClick={() => setView('menu')}
                  className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
                >
                  Voltar
                </button>
              </div>
              {getRemark(contact.uid) && (
                <button
                  onClick={() => void removeNickname()}
                  data-testid="profilemenu-nickname-remove"
                  className="mt-2 w-full rounded-full py-2.5 text-sm font-semibold text-red-300/90 active:scale-95"
                >
                  Remover apelido
                </button>
              )}
            </div>
          ) : view === 'block-confirm' ? (
            <div className="mt-4">
              <p className="text-sm font-medium text-paper">Bloquear {display}?</p>
              <p className="mt-1 text-sm leading-relaxed text-faint/80">
                Você não verá mais os posts e mensagens dele, e ele não poderá entrar na sua sala.
              </p>
              <div className="mt-4 flex gap-2">
                <button
                  onClick={() => setView('menu')}
                  className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => void doBlock()}
                  data-testid="profilemenu-block-confirm"
                  className="flex-1 rounded-full bg-red-500 py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Bloquear
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-1">
              {following && onToggleFollow && (
                <button
                  onClick={() => { onToggleFollow(); onClose(); }}
                  data-testid="profilemenu-unfollow-btn"
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                    <Icon name="close" size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-paper">Deixar de seguir</span>
                    <span className="block text-xs text-faint/70">Parar de acompanhar {display}</span>
                  </span>
                </button>
              )}
              <button
                onClick={() => setView('nickname')}
                data-testid="profilemenu-nickname-btn"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name="edit" size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-paper">Definir apelido</span>
                  <span className="block truncate text-xs text-faint/70">
                    {getRemark(contact.uid)
                      ? `Apelido atual: ${getRemark(contact.uid)}`
                      : 'Um nome só seu para esta pessoa'}
                  </span>
                </span>
              </button>
              {isOwner ? null : blocked ? (
                <button
                  onClick={() => void doUnblock()}
                  data-testid="profilemenu-unblock-btn"
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                    <Icon name="unlock" size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-paper">Desbloquear</span>
                    <span className="block text-xs text-faint/70">Voltar a ver os posts e mensagens</span>
                  </span>
                </button>
              ) : (
                <button
                  onClick={() => setView('block-confirm')}
                  data-testid="profilemenu-block-btn"
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99] disabled:opacity-50"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-red-300/90">
                    <Icon name="shield" size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-red-300">Bloquear</span>
                    <span className="block text-xs text-faint/70">
                      Não ver mais os posts e mensagens dele
                    </span>
                  </span>
                </button>
              )}
              {!isOwner && (
              <button
                onClick={() => setView('report')}
                data-testid="profilemenu-report-btn"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name="flag" size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-paper">Denunciar</span>
                  <span className="block text-xs text-faint/70">Spam, assédio ou conteúdo impróprio</span>
                </span>
              </button>
              )}
              <button
                onClick={() => void shareProfile()}
                data-testid="profilemenu-share-btn"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name="share" size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-paper">Compartilhar perfil</span>
                  <span className="block text-xs text-faint/70">Copia o nome e o UID para enviar</span>
                </span>
              </button>
              <button
                onClick={() => void copyUid()}
                data-testid="profilemenu-copyuid-btn"
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left min-h-[56px] ring-1 ring-transparent hover:bg-panel active:scale-[0.99]"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name="copy" size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-paper">Copiar UID</span>
                  <span className="block text-xs text-faint/70">UID {contact.uid}</span>
                </span>
              </button>
            </div>
          )}

          {notice && (
            <p className="mt-3 text-center text-sm font-medium text-mist" role="status">
              {notice}
            </p>
          )}
        </div>
      </div>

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
