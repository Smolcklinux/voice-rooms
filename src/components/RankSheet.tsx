import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Contact } from '../lib/social';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges } from './AdminBadge';

/**
 * Folha do rank da sala — abre ao tocar no indicador de calor no topo.
 * Dois ranks: "Riqueza por hora" (presentes/cristais recebidos na última hora,
 * desta sessão) e "HOT" (de acordo com a quantidade de pessoas online
 * assistindo a live). Abaixo, os membros da sala (quem segue a sala).
 */
export interface WealthHourEntry {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  total: number;
  count: number;
}

interface RankSheetProps {
  heat: number;
  heatLabel: string;
  onlineCount: number;
  wealthHour: WealthHourEntry[];
  members: Contact[];
  following: boolean;
  onToggleFollow: () => void;
  onClose: () => void;
}

export default function RankSheet({
  heat,
  heatLabel,
  onlineCount,
  wealthHour,
  members,
  following,
  onToggleFollow,
  onClose,
}: RankSheetProps) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'ranking');
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
      <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="flame" size={20} className="text-orange-400" />
            Rank da sala
          </h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        {/* calor da sala */}
        <div className="mt-4 rounded-2xl bg-panel px-4 py-4 text-center ring-1 ring-paper/10">
          <p className="flex items-center justify-center gap-2 text-3xl font-bold text-paper">
            <Icon name="flame" size={26} className="text-orange-400" />
            {heat.toLocaleString('pt-BR')}
          </p>
          <p className="mt-1 text-sm font-medium text-mist">Calor da sala — {heatLabel}</p>
          <p className="mt-1 text-xs leading-relaxed text-faint/70">
            {onlineCount} {onlineCount === 1 ? 'pessoa online' : 'pessoas online'} assistindo agora.
            Presentes, reações e emojis do pet aquecem a sala e sobem o calor.
          </p>
        </div>

        {/* riqueza por hora */}
        <h4 className="mt-5 text-sm font-semibold text-paper">Riqueza por hora</h4>
        <p className="text-xs text-faint/60">Quem mais recebeu presentes na última hora.</p>
        {wealthHour.length === 0 ? (
          <p className="mt-2 rounded-2xl bg-panel px-4 py-3 text-center text-sm text-faint/60 ring-1 ring-paper/10">
            Ninguém recebeu presentes na última hora.
          </p>
        ) : (
          <ol className="mt-2 divide-y divide-paper/10 rounded-2xl bg-panel px-4 ring-1 ring-paper/10">
            {wealthHour.map((e, i) => (
              <li key={e.uid} className="flex items-center gap-3 py-3">
                <span className="w-7 text-center text-sm font-bold text-faint/80">{i + 1}º</span>
                <AvatarBadge name={e.name} color={e.color} size={32} fontSize={14} imageUrl={e.avatarUrl} />
                <span className="flex min-w-0 flex-1 items-center gap-1 truncate font-medium text-paper">
                  <span className="min-w-0 truncate">{e.name}</span>
                  <AdminBadges uid={e.uid} size={13} />
                </span>
                <span className="flex items-center gap-1 text-sm font-bold text-mist">
                  <Icon name="coins" size={14} />
                  {e.total.toLocaleString('pt-BR')}
                </span>
                <span className="text-xs text-faint/60">{e.count} presentes</span>
              </li>
            ))}
          </ol>
        )}

        {/* HOT */}
        <h4 className="mt-5 text-sm font-semibold text-paper">HOT</h4>
        <p className="text-xs text-faint/60">Quanto mais gente online assistindo, mais quente a sala.</p>
        <div className="mt-2 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
          <p className="flex items-center justify-between text-sm">
            <span className="font-medium text-paper">
              <Icon name="users" size={15} className="mr-1 inline" />
              {onlineCount} online
            </span>
            <span className="font-medium text-mist">{heatLabel}</span>
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper/10">
            <div
              className="h-full rounded-full bg-solargold transition-[background-color,border-color,color,opacity,transform]"
              style={{ width: `${Math.min(100, Math.round((heat / 200) * 100))}%` }}
            />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-faint/60">
            O calor sobe com pessoas online, presentes e reações. Uma sala com muita gente
            assistindo aparece como HOT para todo mundo.
          </p>
        </div>

        {/* membros da sala */}
        <div className="mt-5 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-paper">Membros da sala ({members.length})</h4>
          <button
            onClick={onToggleFollow}
            className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium active:scale-95 ${
              following ? 'bg-paper/10 text-paper ring-1 ring-paper/20' : 'bg-brand text-paper'
            }`}
          >
            <Icon name="heart" size={14} />
            {following ? 'Seguindo' : 'Seguir a sala'}
          </button>
        </div>
        {members.length === 0 ? (
          <p className="mt-2 rounded-2xl bg-panel px-4 py-3 text-center text-sm text-faint/60 ring-1 ring-paper/10">
            Ninguém segue esta sala ainda — seja o primeiro.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {members.map((m) => (
              <li key={m.uid} className="flex items-center gap-3 rounded-xl bg-panel px-3 py-2.5 ring-1 ring-paper/10">
                <AvatarBadge name={m.name} color={m.color} size={36} fontSize={15} imageUrl={m.avatarUrl} />
                <span className="flex min-w-0 flex-1 items-center gap-1 truncate font-medium text-paper">
                  <span className="min-w-0 truncate">{m.name}</span>
                  <AdminBadges uid={m.uid} size={13} />
                </span>
                <span className="text-xs text-faint/60">UID {m.uid}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
