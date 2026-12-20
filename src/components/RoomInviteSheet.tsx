/**
 * Fatia 5 — Folha "Convidar" da sala: lista os amigos (quem eu sigo +
 * seguidores) para escolher quem convidar. O convite chega para o amigo
 * dentro do app e por push, e ele entra direto na sala. Sem Supabase,
 * a folha oferece copiar o link da sala (comportamento antigo).
 */
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useState } from 'react';
import type { Profile } from '../lib/types';
import type { Contact } from '../lib/social';
import { loadBlockedUids, loadFollows, refreshFollowsFromCloud } from '../lib/social';
import { notifyUser } from '../lib/push';
import { sendRoomInvite } from '../lib/roomInvites';
import { AvatarBadge, Icon } from './icons';
import { copyTextRobust, roomLink, shareFallbackText, shareText } from '../lib/nativeShell';

export default function RoomInviteSheet({
  roomName,
  roomCode,
  profile,
  onClose,
}: {
  roomName: string;
  roomCode: string;
  profile: Profile;
  onClose: () => void;
}) {
  useBackClose(true, onClose, BACK_PRIORITY.sheet, 'convidar-sala');
  const [friends, setFriends] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const [noCloud, setNoCloud] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const [sending, setSending] = useState<Set<string>>(new Set());
  const [copyError, setCopyError] = useState(false);

  useEffect(() => {
    let alive = true;
    void refreshFollowsFromCloud(profile.uid)
      .then((cloud) => {
        if (!alive) return;
        // Sem nuvem, a lista local ainda vale — mas o convite dentro do
        // app não chega; a folha avisa e oferece copiar o link.
        if (!cloud) setNoCloud(true);
        const s = loadFollows();
        const blocked = loadBlockedUids();
        const map = new Map<string, Contact>();
        for (const c of [...s.following, ...s.followers]) {
          if (c.uid === profile.uid || blocked.has(c.uid)) continue;
          if (!map.has(c.uid)) map.set(c.uid, c);
        }
        setFriends([...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setLoading(false);
      });
    return () => {
      alive = false;
    };
    // só ao abrir a folha
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Link https do host oficial (não a origem atual: em
  // prévia/deploy temporário o convite apontaria para o lugar
  // errado). No APK, tocar no link volta para o aplicativo e o
  // App entra na sala (?sala=); sem o aplicativo, abre no navegador.
  const inviteText = `Entre na sala ${roomName} no Fallou Chat Voice! ID da sala: ${roomCode}`;
  const inviteUrl = roomLink(roomCode);

  const copyLink = async () => {
    if (await copyTextRobust(shareFallbackText(inviteText, inviteUrl))) {
      setCopied(true);
      setCopyError(false);
      window.setTimeout(() => setCopied(false), 2500);
    } else {
      // Sem acesso à área de transferência: avisa e o código
      // continua visível na folha para copiar na mão.
      setCopied(false);
      setCopyError(true);
    }
  };

  const shareLink = async () => {
    const outcome = await shareText({ title: 'Fallou Chat Voice', text: inviteText, url: inviteUrl });
    if (outcome !== 'shared' && outcome !== 'cancelled') await copyLink();
  };

  const inviteFriend = async (friend: Contact) => {
    // Toque duplo mandava push duplicado (a linha já era deduplicada).
    if (sending.has(friend.uid) || invited.has(friend.uid)) return;
    setSending((cur) => new Set(cur).add(friend.uid));
    setInviteError(false);
    const invite = await sendRoomInvite(roomCode, roomName, profile.uid, profile.name, friend.uid)
      .catch(() => null)
      .finally(() => setSending((cur) => {
        const next = new Set(cur);
        next.delete(friend.uid);
        return next;
      }));
    if (invite) {
      setInvited((cur) => new Set(cur).add(friend.uid));
      // Push (item 10): o toque na notificação abre a sala direto.
      void notifyUser(friend.uid, profile.uid, 'invite', {
        actorName: profile.name,
        roomName,
        roomCode,
        variant: 'invited',
      });
    } else {
      // Sem Supabase, o convite dentro do app não tem como chegar — antes
      // o toque não fazia nada e parecia que o botão estava quebrado.
      setInviteError(true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
            <Icon name="share" size={20} />
            Convidar amigos
          </h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper ring-1 ring-paper/20 active:scale-90"
            aria-label="Fechar"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="mt-1 text-sm text-faint/70">
          Escolha um amigo para convidar para a sala <span className="font-bold text-paper">{roomName}</span>.
        </p>

        <button
          onClick={() => void shareLink()}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-paper active:scale-[0.99]"
        >
          <Icon name="share" size={16} />
          Compartilhar link da sala
        </button>
        <button
          onClick={() => void copyLink()}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-paper/10 px-4 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-[0.99]"
        >
          <Icon name="share" size={16} />
          {copied ? 'Link copiado!' : 'Copiar link da sala'}
        </button>
        <p className="mt-2 text-center text-xs text-faint/50">ID da sala: {roomCode}</p>
        {copyError && (
          <p role="alert" className="mt-2 text-center text-xs font-medium text-red-300">
            Não consegui copiar automaticamente. Copie o ID da sala acima na mão.
          </p>
        )}

        {noCloud && (
          <p className="mt-3 rounded-xl bg-paper/5 px-3 py-2 text-center text-xs text-faint/70 ring-1 ring-paper/10">
            Sem conexão com a nuvem agora — o convite dentro do app pode não chegar. Copie o link acima.
          </p>
        )}

        {inviteError && (
          <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-center text-xs font-medium text-red-300 ring-1 ring-red-500/30">
            Não consegui enviar o convite agora (sem conexão com a nuvem). Copie o link da sala acima e mande para seu amigo.
          </p>
        )}

        {loading ? (
          <p className="mt-4 py-6 text-center text-sm text-faint/60">Carregando amigos...</p>
        ) : friends.length === 0 ? (
          <p className="mt-4 rounded-xl bg-paper/5 px-4 py-6 text-center text-sm text-faint/70 ring-1 ring-paper/10">
            Você ainda não tem amigos aqui. Siga alguém na aba Eu ou no Planeta para convidar.
          </p>
        ) : (
          <ul className="mt-4 max-h-72 space-y-1 overflow-y-auto">
            {friends.map((f) => {
              const wasInvited = invited.has(f.uid);
              return (
                <li key={f.uid} className="flex items-center gap-3 rounded-xl px-2 py-2">
                  <AvatarBadge name={f.name} color={f.color} size={44} imageUrl={f.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-paper">{f.name}</span>
                    <span className="block text-xs text-faint/60">UID {f.uid}</span>
                  </span>
                  <button
                    onClick={() => void inviteFriend(f)}
                    disabled={wasInvited || sending.has(f.uid)}
                    className={`shrink-0 rounded-full px-4 py-2 text-xs font-medium active:scale-95 ${
                      wasInvited
                        ? 'bg-paper/10 text-mist ring-1 ring-paper/20'
                        : 'bg-brand text-paper'
                    }`}
                  >
                    {wasInvited ? 'Convidado' : sending.has(f.uid) ? 'Convidando...' : 'Convidar'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
