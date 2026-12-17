import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile, RoomInfo } from '../lib/types';
import { Icon } from './icons';
import Mensagem from './Mensagem';

/**
 * Mensagens privadas dentro da sala — abre a lista de conversas (ALL /
 * Friends / Official, como o print do SoulChill que o Gabriel mandou),
 * reaproveitando a aba Mensagem que já existe. Abrir uma conversa mostra
 * a conversa em tela cheia (como na aba); fechar volta para a folha.
 */
export default function DmSheet({
  profile,
  onJoinRoom,
  onClose,
}: {
  profile: Profile;
  onJoinRoom: (room: RoomInfo, isHost: boolean) => void;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'dm-na-sala');
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80"
      onClick={onClose}
    >
      <div
        className="max-h-[88vh] w-full max-w-3xl animate-pop-in overflow-y-auto rounded-t-3xl bg-ink ring-1 ring-paper/15"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-paper/10 bg-ink/95 px-4 py-3 backdrop-blur">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="chat" size={20} />
            Mensagens privadas
          </h3>
          <button
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <Mensagem profile={profile} onJoinRoom={onJoinRoom} />
      </div>
    </div>
  );
}
