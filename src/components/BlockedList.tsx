import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import type { Profile } from '../lib/types';
import {
  loadBlocked,
  refreshBlockedFromCloud,
  unblockUser,
  type BlockedUser,
} from '../lib/social';
import { getRemark } from '../lib/remarks';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges } from './AdminBadge';

/**
 * Usuários bloqueados (Parte 5).
 *
 * Quem eu bloqueei some das bolhas do Planeta, da busca, das listas, do
 * feed Momento e das mensagens para MIM e não pode entrar na minha sala.
 * O filtro é do meu lado: sem trava no servidor, a pessoa ainda pode ver
 * meus posts públicos — o texto da tela diz exatamente isso, sem
 * prometer o que o código não cumpre. Aqui dá para desbloquear.
 */
export default function BlockedList({ me, onClose }: { me: Profile; onClose: () => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'bloqueados');
  const [blocked, setBlocked] = useState<BlockedUser[]>(() => loadBlocked());

  useEffect(() => {
    void refreshBlockedFromCloud(me.uid).then((next) => {
      if (next) setBlocked(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doUnblock = async (uid: string) => {
    await unblockUser(uid, me.uid);
    setBlocked(loadBlocked());
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="blocked-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">
            Usuários bloqueados · {blocked.length}
          </h1>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-2">
        <p className="py-3 text-sm leading-relaxed text-faint/70">
          Quem está aqui some das suas listas, do Planeta e das suas mensagens, e não pode entrar
          na sua sala. Seus posts públicos ainda podem aparecer para a pessoa. Toque em
          Desbloquear para reverter.
        </p>
        {blocked.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-base font-semibold text-paper">Ninguém bloqueado</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              Para bloquear alguém, abra o perfil da pessoa e toque nos três pontinhos no canto
              superior direito.
            </p>
          </div>
        )}
        {blocked.map((b) => (
          <div key={b.uid} className="flex items-center gap-3 border-b border-paper/5 py-3">
            <AvatarBadge name={b.name} color={b.color} size={52} imageUrl={b.avatarUrl} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 truncate font-medium text-paper">
                <span className="min-w-0 truncate">{getRemark(b.uid) ?? b.name}</span>
                <AdminBadges uid={b.uid} size={13} />
              </span>
              <span className="block text-xs text-faint/70">
                {getRemark(b.uid) ? `${b.name} • ` : ''}UID {b.uid}
                {b.at ? ` • desde ${new Date(b.at).toLocaleDateString('pt-BR')}` : ''}
              </span>
            </span>
            <button
              onClick={() => void doUnblock(b.uid)}
              data-testid={`unblock-btn-${b.uid}`}
              className="shrink-0 rounded-full bg-paper/10 px-4 py-2 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Desbloquear
            </button>
          </div>
        ))}
      </main>
    </div>
  );
}
