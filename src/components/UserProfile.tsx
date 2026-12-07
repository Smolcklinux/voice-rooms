import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { fetchRooms } from '../lib/roomsApi';
import { getMyRoom } from '../lib/db';
import type { Contact, MomentPost } from '../lib/social';
import {
  followUser,
  getFollowCounts,
  getUserProfile,
  isBlocked,
  isFollower,
  isFollowing,
  listMoments,
  toggleMomentLike,
  unfollowUser,
} from '../lib/social';
import { getRemark } from '../lib/remarks';
import { requestCall } from '../lib/call';
import { levelFromXp } from '../lib/level';
import { AvatarBadge, Icon } from './icons';
import ProfileMenu from './ProfileMenu';

/**
 * Perfil de outro usuário (aberto da lista de seguidores, da busca ou do feed).
 * O UID é o identificador para encontrar qualquer pessoa: avatar, nome,
 * UID, níveis, estatísticas e os momentos dele. Seguir / Deixar de seguir
 * funciona aqui também. Nunca inventa dados — sem Supabase, as contagens
 * mostram só o que este aparelho conhece.
 */
export default function UserProfile({
  contact,
  me,
  onBack,
  onFollowChange,
  onBlockChange,
  onJoinRoom,
}: {
  contact: Contact;
  me: Profile;
  onBack: () => void;
  onFollowChange: () => void;
  /** Chamado quando o bloqueio muda (para a tela de trás atualizar as listas). Recebe o UID bloqueado/desbloqueado. */
  onBlockChange?: (uid?: string) => void;
  /** Quando presente, mostra "Entrar na sala" se a pessoa tiver sala pública. */
  onJoinRoom?: (room: RoomInfo) => void;
}) {
  const [person, setPerson] = useState<Contact>(contact);
  const [following, setFollowing] = useState(() => isFollowing(contact.uid));
  const [follower] = useState(() => isFollower(contact.uid));
  const [blocked, setBlocked] = useState(() => isBlocked(contact.uid));
  const [showMenu, setShowMenu] = useState(false);
  const [remarkTick, setRemarkTick] = useState(0);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [moments, setMoments] = useState<MomentPost[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const isMe = contact.uid === me.uid;

  useEffect(() => {
    let alive = true;
    void getUserProfile(contact.uid).then((p) => {
      if (alive && p) setPerson(p);
    });
    void getFollowCounts(contact.uid, me.uid).then((c) => {
      if (alive && c) setCounts(c);
    });
    void listMoments(me.uid).then((all) => {
      if (!alive) return;
      setMoments(all.filter((m) => m.uid === contact.uid));
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sala pública da pessoa (para o botão "Entrar na sala" do globo).
  useEffect(() => {
    if (!onJoinRoom) return;
    let alive = true;
    void (async () => {
      const cloud = await getMyRoom(contact.uid);
      if (!alive) return;
      if (cloud && !cloud.isPrivate) {
        setRoom(cloud);
        return;
      }
      const all = await fetchRooms();
      if (!alive) return;
      setRoom(all.find((r) => r.hostUid === contact.uid && !r.isPrivate) ?? null);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact.uid]);

  const level = levelFromXp(person.xp ?? 0);

  const toggleFollow = async () => {
    if (following) {
      await unfollowUser(person.uid, me.uid);
      setFollowing(false);
    } else {
      await followUser(person, me.uid);
      setFollowing(true);
    }
    onFollowChange();
  };

  const like = async (m: MomentPost) => {
    const next = await toggleMomentLike(m, me.uid);
    setMoments((cur) => cur.map((x) => (x.id === m.id ? next : x)));
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-ink pb-24">
      <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onBack}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="userprofile-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-paper">Perfil</h1>
          {!isMe && (
            <button
              onClick={() => setShowMenu(true)}
              data-testid="userprofile-menu-btn"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              aria-label="Opções do perfil"
            >
              <Icon name="settings" size={20} />
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-6">
        <div className="flex flex-col items-center text-center">
          <AvatarBadge name={person.name} color={person.color} size={96} fontSize={40} imageUrl={person.avatarUrl} />
          <p key={remarkTick} className="mt-4 text-xl font-bold text-paper">
            {/* Apelido no lugar do nome (só eu vejo); original pequeno embaixo. */}
            {getRemark(contact.uid) ?? person.name}
          </p>
          {getRemark(contact.uid) && (
            <p className="mt-0.5 text-xs text-faint/60">Nome original: {person.name}</p>
          )}
          <p className="mt-1 text-sm text-faint/70">
            UID: <span className="font-bold text-paper">{person.uid}</span>
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm">
            <span className="rounded-full bg-paper/10 px-3 py-1 font-bold text-mist ring-1 ring-paper/20">
              Nível {level.level}
            </span>
            {following && follower && (
              <span className="rounded-full bg-brand/20 px-3 py-1 font-bold text-paper ring-1 ring-brand/40">
                Vocês são amigos
              </span>
            )}
            {follower && !following && (
              <span className="rounded-full bg-paper/10 px-3 py-1 font-bold text-mist ring-1 ring-paper/20">
                Segue você
              </span>
            )}
          </p>

          {!isMe ? (
            <>
              {blocked ? (
                <p className="mt-5 max-w-xs text-sm leading-relaxed text-faint/70">
                  Você bloqueou esta pessoa. Para desbloquear, use o menu (engrenagem) no topo
                  ou a lista “Usuários bloqueados” na aba Eu.
                </p>
              ) : (
                <>
                  <button
                    onClick={() => void toggleFollow()}
                    data-testid="userprofile-follow-btn"
                    className={`mt-5 w-full max-w-xs rounded-xl py-3 text-sm font-bold active:scale-95 ${
                      following ? 'bg-paper/10 text-paper ring-1 ring-paper/20' : 'bg-brand text-paper'
                    }`}
                  >
                    {following ? 'Deixar de seguir' : 'Seguir'}
                  </button>
                  {/* Ligação 1 a 1 (item 8). */}
                  <button
                    onClick={() =>
                      requestCall({
                        uid: person.uid,
                        name: person.name,
                        color: person.color,
                        avatarUrl: person.avatarUrl,
                      })
                    }
                    data-testid="userprofile-call-btn"
                    className="mt-3 flex w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                  >
                    <Icon name="phone" size={17} />
                    Ligar
                  </button>
                </>
              )}
            </>
          ) : (
            <p className="mt-5 text-sm text-faint/70">Este é o seu perfil.</p>
          )}

          {!isMe && onJoinRoom && room && (
            <button
              onClick={() => onJoinRoom(room)}
              data-testid="userprofile-join-room-btn"
              className="mt-3 w-full max-w-xs rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Entrar na sala “{room.name}”
            </button>
          )}
        </div>

        <div className="mt-7 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">
              {counts ? counts.following.toLocaleString('pt-BR') : '—'}
            </p>
            <p className="mt-0.5 text-xs font-bold text-faint">Seguindo</p>
          </div>
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">
              {counts ? counts.followers.toLocaleString('pt-BR') : '—'}
            </p>
            <p className="mt-0.5 text-xs font-bold text-faint">Seguidores</p>
          </div>
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">{moments.length}</p>
            <p className="mt-0.5 text-xs font-bold text-faint">Momentos</p>
          </div>
        </div>
        {!counts && (
          <p className="mt-2 text-center text-xs text-faint/50">
            As contagens completas aparecem quando o Supabase está configurado.
          </p>
        )}

        <h2 className="mt-8 text-base font-bold text-paper">
          Momentos · {moments.length}
        </h2>
        {!loaded && <p className="mt-3 text-sm text-faint/70">Carregando momentos...</p>}
        {loaded && moments.length === 0 && (
          <p className="mt-3 text-sm text-faint/70">
            {person.name} ainda não publicou nenhum momento.
          </p>
        )}
        <div className="mt-3 space-y-4">
          {moments.map((m) => (
            <article key={m.id} className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
              <p className="text-xs text-faint/60">
                {new Date(m.at).toLocaleString('pt-BR', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-paper">{m.text}</p>
              {m.imageUrl && (
                <img src={m.imageUrl} alt="" className="mt-3 w-full rounded-xl object-cover" />
              )}
              <div className="mt-3 flex items-center gap-5 text-sm text-faint">
                <button
                  onClick={() => void like(m)}
                  className={`flex items-center gap-1.5 active:scale-95 ${m.likedByMe ? 'font-bold text-paper' : ''}`}
                  aria-label="Curtir"
                >
                  <Icon name="heart" size={18} />
                  {m.likes}
                </button>
                <span className="flex items-center gap-1.5">
                  <Icon name="chat" size={18} />
                  {m.comments.length}
                </span>
                <span className="flex items-center gap-1.5">
                  <Icon name="eye" size={18} />
                  {m.views}
                </span>
              </div>
            </article>
          ))}
        </div>
      </main>

      {/* Menu do perfil (engrenagem): apelido, bloquear, denunciar, compartilhar, copiar UID. */}
      {showMenu && !isMe && (
        <ProfileMenu
          contact={person}
          me={me}
          onClose={() => setShowMenu(false)}
          onBlockChange={(uid) => {
            setBlocked(isBlocked(person.uid));
            setFollowing(false);
            onFollowChange();
            onBlockChange?.(uid);
            // Bloqueou: fecha o perfil como antes.
            if (uid && isBlocked(uid)) onBack();
          }}
          onRemarkChange={() => setRemarkTick((t) => t + 1)}
        />
      )}
    </div>
  );
}
