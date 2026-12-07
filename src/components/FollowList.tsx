import { useEffect, useMemo, useRef, useState } from 'react';
import type { Profile } from '../lib/types';
import type { Contact } from '../lib/social';
import {
  blockUser,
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
import { levelFromXp } from '../lib/level';
import { AvatarBadge, Icon } from './icons';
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
 * - Busca única "Search Name/UID": digitar nome ou os 8 dígitos do UID
 *   encontra usuários reais — do Supabase (tabela profiles) quando
 *   configurado, ou dos contatos conhecidos neste aparelho quando não.
 *   Nunca inventa usuários: sem resultado, estado vazio honesto.
 * - Seguir / Deixar de seguir funciona na hora (local + Supabase).
 * - Tocar numa pessoa abre o perfil dela (UserProfile).
 */
export default function FollowList({ me, onClose }: { me: Profile; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('following');
  const [follows, setFollows] = useState<FollowState>(() => loadFollows());
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Contact[] | null>(null);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [confirmUid, setConfirmUid] = useState<string | null>(null);
  const queryRef = useRef('');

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
    const t = window.setTimeout(() => {
      void searchUsers(q, me.uid).then((list) => {
        if (queryRef.current !== q) return;
        setResults(list);
        setSearching(false);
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
    if (isFollowing(c.uid)) {
      await unfollowUser(c.uid, me.uid);
    } else {
      await followUser(c, me.uid);
    }
    setFollows(loadFollows());
    void getFollowCounts(me.uid, me.uid).then((n) => {
      if (n) setCounts(n);
    });
  };

  const doBlock = async (c: Contact) => {
    await blockUser(c, me.uid);
    setConfirmUid(null);
    setFollows(loadFollows());
    void getFollowCounts(me.uid, me.uid).then((n) => {
      if (n) setCounts(n);
    });
  };

  const title =
    tab === 'friends'
      ? `Amigos · ${friends.length}`
      : tab === 'following'
        ? `Seguindo · ${counts?.following ?? follows.following.length}`
        : `Seguidores · ${counts?.followers ?? follows.followers.length}`;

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
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-paper">{title}</h1>
        </div>
        <div className="mx-auto flex max-w-3xl gap-1 px-4 pb-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              data-testid={`follow-tab-${t.id}`}
              className={`rounded-full px-4 py-2 text-sm font-bold active:scale-95 ${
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
              placeholder="Search Name/UID"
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
            <p className="text-base font-bold text-paper">Ninguém encontrado</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              Não achei nenhum usuário com esse nome ou UID. Confira os dígitos e tente de novo —
              a busca só encontra pessoas reais do app.
            </p>
          </div>
        )}
        {!showingSearch && list.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-base font-bold text-paper">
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
          const level = levelFromXp(c.xp ?? 0);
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
                <AvatarBadge name={c.name} color={c.color} size={52} imageUrl={c.avatarUrl} />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-paper">{c.name}</span>
                  <span className="block text-xs text-faint/70">
                    UID {c.uid} • Nível {level.level}
                    {follower && following ? ' • Amigos' : follower ? ' • Segue você' : ''}
                  </span>
                </span>
              </button>
              {confirmUid === c.uid ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => void doBlock(c)}
                    data-testid={`block-confirm-${c.uid}`}
                    className="rounded-full bg-red-500 px-3 py-2 text-xs font-bold text-paper active:scale-95"
                  >
                    Bloquear
                  </button>
                  <button
                    onClick={() => setConfirmUid(null)}
                    className="rounded-full bg-paper/10 px-3 py-2 text-xs font-bold text-paper active:scale-95"
                  >
                    Voltar
                  </button>
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-1.5">
                  {tab === 'followers' && !following ? (
                    <button
                      onClick={() => void toggleFollow(c)}
                      data-testid={`follow-btn-${c.uid}`}
                      className="rounded-full bg-brand px-3 py-2 text-xs font-bold text-paper active:scale-95"
                    >
                      Seguir de volta
                    </button>
                  ) : (
                    <button
                      onClick={() => void toggleFollow(c)}
                      data-testid={`follow-btn-${c.uid}`}
                      className={`rounded-full px-3 py-2 text-xs font-bold ring-1 active:scale-95 ${
                        following
                          ? 'bg-paper/10 text-paper ring-paper/20'
                          : 'bg-brand text-paper ring-transparent'
                      }`}
                    >
                      {following ? 'Deixar de seguir' : 'Seguir'}
                    </button>
                  )}
                  <button
                    onClick={() => setConfirmUid(c.uid)}
                    data-testid={`block-btn-${c.uid}`}
                    className="rounded-full px-2 py-2 text-xs font-bold text-red-300/90 active:scale-95"
                    aria-label={`Bloquear ${c.name}`}
                  >
                    Bloquear
                  </button>
                </span>
              )}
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
        />
      )}
    </div>
  );
}
