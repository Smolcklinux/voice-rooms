/**
 * Fatia 5 — Convite de sala recebido: aparece no lobby quando um amigo me
 * convida para a sala dele. "Entrar na sala" abre a sala direto, sem
 * digitar código; "Recusar" dispensa o convite.
 */
import type { RoomInvite } from '../lib/roomInvites';
import { Icon } from './icons';

export default function RoomInviteModal({
  invite,
  onAccept,
  onDecline,
}: {
  invite: RoomInvite;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 text-center ring-1 ring-paper/15">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand/20 text-mist ring-1 ring-brand/40">
          <Icon name="share" size={26} />
        </div>
        <h3 className="mt-3 text-lg font-semibold text-paper">Convite para a sala</h3>
        <p className="mt-2 text-sm leading-relaxed text-faint/80">
          <span className="font-bold text-paper">{invite.fromName}</span> te convidou para a sala{' '}
          <span className="font-bold text-paper">{invite.roomName}</span>.
        </p>
        <div className="mt-5 flex gap-2">
          <button
            onClick={onDecline}
            className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Recusar
          </button>
          <button
            onClick={onAccept}
            className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
          >
            Entrar na sala
          </button>
        </div>
      </div>
    </div>
  );
}
