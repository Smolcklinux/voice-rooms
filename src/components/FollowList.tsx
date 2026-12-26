import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import type { Contact } from '../lib/social';
import {
  followUser,
  getFollowCounts,
  isFollower,
  isFollowing,
  loadFollows,
  refreshBlockedFromCloud,
  refreshFollowsFromCloud,
  searchUsers,
  unfollowUser,
  type FollowState,
} from '../lib/social';
import { getRemark } from '../lib/remarks';
import { levelFromXp } from '../lib/level';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges } from './AdminBadge';
import UserProfile from './UserProfile';

type Tab = 'friends' | 'following' | 'followers';

const TABS: { id: Tab; label: string }[] = [
  { id: 'friends', label: 'Amigos' },
  { id: 'following', label: 'Seguindo' },
  { id: 'followers', label: 'Seguidores' },
];

/**
 * Amigos / Seguindo / Seguidores (Parte 3 — prioridade).
 *
 * - 3 abas com contadores reais (das relações).
 * - Busca única "Buscar por nome ou UID": digitar nome ou o UID
 *   encontra usuários reais — do Supabase (tabela profiles) quando
 *   configurado, ou dos contatos conhecidos neste aparelho quando não.
 *   Nunca inventa usuários: sem resultado, estado vazio honesto.
 * - Seguir / Deixar de seguir funciona na hora (local + Supabase).
 * - Tocar numa pessoa abre o perfil dela (UserProfile).
 */
export default function FollowList({ me, onClose, onJoinRoom }: { me: Profile; onClose: () => void; onJoinRoom?: (room: RoomInfo) => void }) {
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'seguir-seguidores');
  const [tab, setTab] = useState<Tab>('following');
  const [follows, setFollows] = useState<FollowState>(() => loadFollows());
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Contact[] | null>(null);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const queryRef = useRef('');
  const [searchError, setSearchError] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);

  useEffect(() => {
    void refreshFollowsFromCloud(me.uid).then((next) => {
      if (next) setFollows(next);
    });
    void refreshBlockedFromCloud(me.uid);
    void getFollowCounts(me.uid, me.uid).then((c) => {
      if (c) setCounts(c);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const q = query.trim();
    queryRef.current = q;
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchError(false);
    const t = window.setTimeout(() => {
      void searchUsers(q, me.uid).then((list) => {
        if (queryRef.current !== q) return;
        setResults(list);
      }).catch(() => {
        // Sem catch, uma rejeição prendia a tela em "Buscando..." (S16).
        if (queryRef.current !== q) return;
        setResults([]);
        setSearchError(true);
      }).finally(() => {
        if (queryRef.current === q) setSearching(false);
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [query, me.uid]);

  const friends = useMemo(
    () =>
      follows.following.filter((c) => follows.followers.some((f) => f.uid === c.uid)),
    [follows],
  );

  const list: Contact[] =
    tab === 'friends' ? friends : tab === 'following' ? follows.following : follows.followers;

  const showingSearch = query.trim().length > 0;
  const shown = showingSearch ? results ?? [] : list;

  const toggleFollow = async (c: Contact) => {
    if (toggling) return; // toque duplo não segue→des-segue nem repete push
    setToggling(c.uid);
    try {
    if (isFollowing(c.uid)) {
      await unfollowUser(c.uid, me.uid);
    } else {
      await followUser(c, me.uid);
    }
    setFollows(loadFollows());
    void getFollowCounts(me.uid, me.uid).then((n) => {
      if (n) setCounts(n);
    }).catch(() => undefined);
    } finally { setToggling(null); }
  };

  // Título bate com a lista mostrada (a contagem da nuvem pode incluir
  // bloqueado que some da lista — S16). counts segue só como reserva.
  const title =
    tab === 'friends'
      ? `Amigos · ${friends.length}`
      : tab === 'following'
        ? `Seguindo · ${follows.following.length}`
        : `Seguidores · ${follows.followers.length}`;
  void counts;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="follow-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">{title}</h1>
        </div>
        <div className="mx-auto flex max-w-3xl gap-1 px-4 pb-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              data-testid={`follow-tab-${t.id}`}
              className={`rounded-full px-4 py-2 text-sm font-medium active:scale-95 ${
                tab === t.id ? 'bg-paper/15 text-paper ring-1 ring-paper/30' : 'text-faint/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-3">
          <div className="flex items-center gap-2 rounded-full bg-panel px-4 py-3 ring-1 ring-paper/10 focus-within:ring-paper/40">
            <Icon name="search" size={18} className="shrink-0 text-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nome ou UID"
              data-testid="follow-search"
              className="w-full bg-transparent text-sm text-paper outline-none placeholder:text-faint/50"
            />
            {query && (
              <button onClick={() => setQuery('')} aria-label="Limpar busca" className="text-faint">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-2">
        {showingSearch && searching && (
          <p className="py-8 text-center text-sm text-faint/70">Buscando...</p>
        )}
        {showingSearch && !searching && results !== null && results.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-base font-semibold text-paper">Ninguém encontrado</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              {searchError
                ? 'A busca falhou agora (rede). Isso não quer dizer que a pessoa não existe — tente de novo.'
                : 'Não achei nenhum usuário com esse nome ou UID. Confira os dígitos e tente de novo — a busca só encontra pessoas reais do app.'}
            </p>
          </div>
        )}
        {!showingSearch && list.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-base font-semibold text-paper">
              {tab === 'friends'
                ? 'Nenhum amigo ainda'
                : tab === 'following'
                  ? 'Você não segue ninguém ainda'
                  : 'Ninguém segue você ainda'}
            </p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              {tab === 'followers'
                ? 'Quando alguém seguir você, aparece aqui. Conheça pessoas nas salas e no feed Momento.'
                : 'Use a busca acima por nome ou UID, ou conheça pessoas nas salas e no feed Momento.'}
            </p>
          </div>
        )}

        {shown.map((c) => {
          const following = isFollowing(c.uid);
          const follower = isFollower(c.uid);
          const level = c.xp == null ? null : levelFromXp(c.xp); // sem xp não inventa Nível 1
          const remark = getRemark(c.uid);
          return (
            <div
              key={c.uid}
              className="flex items-center gap-3 border-b border-paper/5 py-3"
            >
              <button
                onClick={() => setSelected(c)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70"
                data-testid={`follow-user-${c.uid}`}
              >
                <AvatarBadge name={c.name} color={c.color} size={52} imageUrl={c.avatarUrl} frameId={c.frameId} ownerUid={c.uid} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="block truncate font-bold text-paper">{remark ?? c.name}</span>
                    <AdminBadges uid={c.uid} isAdmin={c.isAdmin} size={14} />
                  </span>
                  <span className="block text-xs text-faint/70">
                    {remark ? `${c.name} • ` : ''}UID {c.uid}{level ? ` • Nível ${level.level}` : ''}
                    {follower && following ? ' • Amigos' : follower ? ' • Segue você' : ''}
                  </span>
                </span>
              </button>
              <span className="flex shrink-0 items-center gap-1.5">
                {tab === 'followers' && !following ? (
                  <button
                    onClick={() => void toggleFollow(c)} disabled={toggling === c.uid}
                    data-testid={`follow-btn-${c.uid}`}
                    className="rounded-full bg-brand px-3 py-2 text-xs font-semibold text-paper active:scale-95"
                  >
                    Seguir de volta
                  </button>
                ) : (
                  <button
                    onClick={() => void toggleFollow(c)} disabled={toggling === c.uid}
                    data-testid={`follow-btn-${c.uid}`}
                    className={`rounded-full px-3 py-2 text-xs font-medium ring-1 active:scale-95 ${
                      following
                        ? 'bg-paper/10 text-paper ring-paper/20'
                        : 'bg-brand text-paper ring-transparent'
                    }`}
                  >
                    {following ? 'Deixar de seguir' : 'Seguir'}
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </main>

      {selected && (
        <UserProfile
          contact={selected}
          me={me}
          onBack={() => setSelected(null)}
          onFollowChange={() => setFollows(loadFollows())}
          onBlockChange={() => setFollows(loadFollows())}
          onJoinRoom={onJoinRoom}
        />
      )}
    </div>
  );
}
