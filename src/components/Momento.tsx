import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile } from '../lib/types';
import type { Contact, MomentPost } from '../lib/social';
import {
  addMomentComment,
  createMoment,
  deleteOwnMoment,
  deleteOwnMomentComment,
  ensureMomentLocal,
  followUser,
  isFollowing,
  listMoments,
  listStories,
  createStory,
  deleteOwnStory,
  loadSeenStoryIds,
  markStorySeenLocal,
  toggleMomentLike,
  unfollowUser,
} from '../lib/social';
import { isCloudinaryConfigured, momentImageUrl, uploadAudioDetailed, uploadFailureMessage, uploadImageDetailed, uploadVideoDetailed } from '../lib/cloudinary';
import { getProfilesOnCloud, markStoryViewOnCloud } from '../lib/db';
import { PETS } from '../lib/personality';
import VoicePlayer from './VoicePlayer';
import { displayName, getRemark } from '../lib/remarks';
import { randomUid } from '../lib/types';
import { AvatarBadge, Icon } from './icons';
import { SkeletonList } from './Ux';
import { AdminBadges } from './AdminBadge';
import UserProfile from './UserProfile';
import Pet from './Pet';

function timeAgo(at: number): string {
  const diff = Date.now() - at;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} d`;
  return new Date(at).toLocaleDateString('pt-BR');
}

/** Cartão de um post (reusado no feed e no perfil). */
export function MomentCard({
  post,
  me,
  onLike,
  onOpenUser,
  onDeleted,
  onNotice,
}: {
  post: MomentPost;
  me: Profile;
  onLike: (m: MomentPost) => void;
  onOpenUser?: (c: Contact) => void;
  onDeleted?: (postId: string) => void;
  onNotice?: (msg: string) => void;
}) {
  const [showComments, setShowComments] = useState(false);
  const [comment, setComment] = useState('');
  const [comments, setComments] = useState(post.comments);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isMine = post.uid === me.uid;

  // O post pode mudar por fora (curtida, recarga do feed): acompanha os
  // comentários novos em vez de ficar com a lista da primeira montagem.
  useEffect(() => {
    setComments(post.comments);
  }, [post.comments]);

  const sendComment = async () => {
    const text = comment.trim();
    if (!text) return;
    // Post só da nuvem: garante o espelho local antes de comentar, senão
    // o comentário sumia em silêncio (não havia post local para anexar).
    ensureMomentLocal(post);
    const { post: next, cloudSaved } = await addMomentComment(post.id, {
      id: randomUid(),
      uid: me.uid,
      name: me.name,
      text: text.slice(0, 200),
      at: Date.now(),
    }).catch(() => ({ post: null, cloudSaved: false }));
    if (next) setComments(next.comments);
    setComment('');
    if (!cloudSaved) {
      onNotice?.('Comentário salvo só neste aparelho — a nuvem não confirmou. Confira a internet.');
    }
  };

  const deletePost = async () => {
    const { cloudDeleted } = await deleteOwnMoment(post, me.uid).catch(() => ({ cloudDeleted: false }));
    onDeleted?.(post.id);
    onNotice?.(
      cloudDeleted
        ? 'Momento apagado.'
        : 'Momento apagado neste aparelho. A nuvem ainda não confirmou a exclusão para todo mundo.',
    );
  };

  const deleteComment = async (commentId: string) => {
    const target = comments.find((c) => c.id === commentId);
    if (!target) return;
    setComments((cur) => cur.filter((c) => c.id !== commentId));
    const { cloudDeleted } = await deleteOwnMomentComment(post.id, target, me.uid).catch(() => ({ cloudDeleted: false }));
    if (!cloudDeleted) {
      onNotice?.('Comentário apagado neste aparelho. A nuvem ainda não confirmou a exclusão.');
    }
  };

  return (
    <article className="tab-card rounded-3xl p-4">
      <div className="flex items-center gap-3">
        <button
          onClick={() =>
            onOpenUser?.({
              uid: post.uid,
              name: post.authorName,
              color: post.authorColor,
              avatarUrl: post.authorAvatarUrl,
            })
          }
          className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70"
        >
          <span className="relative shrink-0">
            <AvatarBadge
              name={post.authorName}
              color={post.authorColor}
              size={46}
              imageUrl={post.authorAvatarUrl}
              frameId={post.authorFrameId}
            />
            {post.authorPetId && (
              <span className="absolute -bottom-1 -left-1" aria-hidden="true">
                <Pet size={24} petId={post.authorPetId} />
              </span>
            )}
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="block truncate font-bold text-paper">
                {displayName(post.uid, post.authorName)}
              </span>
              <AdminBadges uid={post.uid} size={14} />
            </span>
            <span className="block text-xs text-faint/60">
              {getRemark(post.uid) ? `${post.authorName} • ` : ''}UID {post.uid} • {timeAgo(post.at)}
            </span>
          </span>
        </button>
        {!isMine && onOpenUser && (
          <FollowButton uid={post.uid} name={post.authorName} color={post.authorColor} avatarUrl={post.authorAvatarUrl} me={me} />
        )}
        {isMine && (
          <button
            onClick={() => setConfirmDelete((v) => !v)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-faint/60 active:scale-90 active:bg-paper/10"
            aria-label="Apagar meu momento"
            data-testid={`momento-delete-${post.id}`}
          >
            <Icon name="trash" size={17} />
          </button>
        )}
      </div>
      {isMine && confirmDelete && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl bg-panel2 px-3 py-2.5 ring-1 ring-paper/10">
          <p className="flex-1 text-sm font-medium text-paper">Apagar este momento?</p>
          <button
            onClick={() => setConfirmDelete(false)}
            className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper active:scale-95"
          >
            Cancelar
          </button>
          <button
            onClick={() => void deletePost()}
            className="rounded-full bg-red-500 px-3 py-1.5 text-xs font-semibold text-white active:scale-95"
          >
            Apagar
          </button>
        </div>
      )}

      <p className="mt-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-paper">{post.text}</p>
      {post.imageUrl && (
        <img src={post.imageUrl} alt="" className="mt-3 max-h-[520px] w-full rounded-2xl object-cover ring-1 ring-paper/10" loading="lazy" />
      )}

      <div className="mt-3 flex items-center gap-5 text-sm text-faint">
        <button
          onClick={() => onLike(post)}
          className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-2 active:scale-95 ${post.likedByMe ? 'font-semibold text-hotrose' : ''}`}
          aria-label="Curtir"
        >
          <Icon name="heart" size={18} />
          {post.likes}
        </button>
        <button
          onClick={() => setShowComments((v) => !v)}
          className="flex items-center gap-1.5 active:scale-95"
          aria-label="Comentários"
        >
          <Icon name="chat" size={18} />
          {comments.length}
        </button>
      </div>

      {showComments && (
        <div className="mt-3 border-t border-paper/10 pt-3">
          {comments.length === 0 && (
            <p className="text-sm text-faint/60">Seja o primeiro a comentar.</p>
          )}
          {comments.map((c) => (
            <div key={c.id} className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-mist">
              <p className="min-w-0 flex-1">
                <span className="font-bold text-paper">{displayName(c.uid, c.name)}</span>{' '}
                <AdminBadges uid={c.uid} size={12} /> {c.text}
              </p>
              {c.uid === me.uid && (
                <button
                  onClick={() => void deleteComment(c.id)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-faint/60 active:scale-90 active:bg-paper/10"
                  aria-label="Apagar meu comentário"
                >
                  <Icon name="trash" size={14} />
                </button>
              )}
            </div>
          ))}
          <div className="mt-3 flex items-center gap-2">
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 200))}
              placeholder="Escreva um comentário..."
              className="w-full rounded-full bg-panel2 px-4 py-2.5 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void sendComment();
              }}
            />
            <button
              onClick={() => void sendComment()}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90"
              aria-label="Enviar comentário"
            >
              <Icon name="send" size={18} />
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

function FollowButton({
  uid,
  name,
  color,
  avatarUrl,
  me,
}: {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
  me: Profile;
}) {
  const [following, setFollowing] = useState(() => isFollowing(uid));
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (following) {
        await unfollowUser(uid, me.uid);
        setFollowing(false);
      } else {
        await followUser({ uid, name, color, avatarUrl }, me.uid);
        setFollowing(true);
      }
    } catch {
      // mantém o estado anterior; tocar de novo tenta outra vez
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={() => void toggle()}
      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ring-1 active:scale-95 ${
        following ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-brand text-paper ring-transparent'
      }`}
    >
      {following ? 'Seguindo' : 'Seguir'}
    </button>
  );
}


/* ---------------- Stories (24h) ---------------- */

interface StoryGroup { uid: string; name: string; color: string; avatarUrl?: string; petId?: string; frameId?: string; items: MomentPost[]; allSeen: boolean; }

function groupStories(stories: MomentPost[], seen: Set<string>, myUid: string): StoryGroup[] {
  const map = new Map<string, StoryGroup>();
  for (const st of [...stories].sort((a, b) => a.at - b.at)) {
    const g = map.get(st.uid) ?? {
      uid: st.uid, name: st.authorName, color: st.authorColor,
      avatarUrl: st.authorAvatarUrl, petId: st.authorPetId, frameId: st.authorFrameId,
      items: [], allSeen: true,
    };
    g.items.push(st);
    if (!seen.has(st.id)) g.allSeen = false;
    map.set(st.uid, g);
  }
  // Não vistos primeiro; o meu por último na fileira (o botão + é o primeiro).
  return [...map.values()].sort((a, b) =>
    Number(a.uid === myUid) - Number(b.uid === myUid) ||
    Number(a.allSeen) - Number(b.allSeen) ||
    (b.items[b.items.length - 1]?.at ?? 0) - (a.items[a.items.length - 1]?.at ?? 0));
}

function petColor(petId?: string): string {
  return PETS.find((p) => p.id === petId)?.color ?? '#8b5cf6';
}

function StoriesRow({ profile, groups, onOpen, onAdd }: {
  profile: Profile; groups: StoryGroup[]; onOpen: (g: StoryGroup) => void; onAdd: () => void;
}) {
  const mine = groups.find((g) => g.uid === profile.uid);
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-1" aria-label="Stories de hoje">
      <div className="flex gap-4">
        <button onClick={onAdd} data-testid="story-add" className="flex w-[72px] shrink-0 flex-col items-center gap-1.5 active:scale-95" aria-label="Adicionar seu story">
          <span className="relative">
            <AvatarBadge name={profile.name} color={profile.color} size={62} imageUrl={profile.avatarUrl} frameId={profile.frameId} />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-brand text-paper ring-2 ring-ink">
              <Icon name="plus" size={15} />
            </span>
          </span>
          <span className="w-full truncate text-center text-[11px] font-medium text-mist">Seu story</span>
        </button>
        {groups.filter((g) => g.uid !== profile.uid || mine).map((g) => (
          <button key={g.uid} onClick={() => onOpen(g)} data-testid={`story-${g.uid}`}
            className="flex w-[72px] shrink-0 flex-col items-center gap-1.5 active:scale-95"
            aria-label={`Ver story de ${g.name}${g.allSeen ? ' (já visto)' : ''}`}>
            <span className="rounded-full p-[3px]" style={{
              background: g.allSeen
                ? 'rgba(238,241,246,0.18)'
                : `conic-gradient(from 210deg, ${petColor(g.petId)}, #06b6d4, #ec4899, ${petColor(g.petId)})`,
            }}>
              <span className="block rounded-full bg-ink p-[2px]">
                <AvatarBadge name={g.name} color={g.color} size={58} imageUrl={g.avatarUrl} frameId={g.frameId} />
              </span>
            </span>
            <span className={`w-full truncate text-center text-[11px] ${g.allSeen ? 'text-faint/60' : 'font-semibold text-paper'}`}>
              {g.uid === profile.uid ? 'Você' : displayName(g.uid, g.name)}
            </span>
          </button>
        ))}
        {groups.length === 0 && (
          <p className="flex items-center text-sm text-faint/60">Nenhum story hoje. Toque em Seu story para publicar o primeiro.</p>
        )}
      </div>
    </div>
  );
}

function StoryViewer({ group, profile, onClose, onSeen, onDeleted, onNotice }: {
  group: StoryGroup; profile: Profile; onClose: () => void;
  onSeen: (id: string) => void; onDeleted: (id: string) => void; onNotice: (m: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const item = group.items[Math.min(index, group.items.length - 1)];
  const duration = item?.mediaType === 'video' ? 15000 : 6000;

  useEffect(() => { setProgress(0); }, [index]);
  useEffect(() => {
    if (!item) return;
    onSeen(item.id);
    void markStoryViewOnCloud(item.id, profile.uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);
  useEffect(() => {
    if (paused || !item) return;
    const started = Date.now() - progress * duration;
    const t = window.setInterval(() => {
      const p = (Date.now() - started) / duration;
      if (p >= 1) {
        window.clearInterval(t);
        if (index < group.items.length - 1) setIndex(index + 1);
        else onClose();
      } else setProgress(p);
    }, 50);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, paused, item?.id]);

  if (!item) return null;
  const next = () => (index < group.items.length - 1 ? setIndex(index + 1) : onClose());
  const prev = () => setIndex(Math.max(0, index - 1));
  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black" role="dialog" aria-label={`Story de ${group.name}`}>
      <div className="relative mx-auto flex h-full w-full max-w-md flex-col overflow-hidden sm:my-4 sm:rounded-[28px]"
        style={{ background: `linear-gradient(160deg, ${petColor(group.petId)}55, #0b0e14 55%)` }}>
        {item.mediaType === 'image' && item.imageUrl && (
          <img src={item.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {item.mediaType === 'video' && item.imageUrl && (
          <video src={item.imageUrl} className="absolute inset-0 h-full w-full object-cover" autoPlay playsInline loop={false}
            onEnded={next} />
        )}
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 to-transparent" aria-hidden="true" />
        <div className="absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-black/70 to-transparent" aria-hidden="true" />
        {/* barras de progresso */}
        <div className="relative z-10 flex gap-1.5 px-3 pt-3">
          {group.items.map((st, i) => (
            <span key={st.id} className="h-1 flex-1 overflow-hidden rounded-full bg-paper/30">
              <span className="block h-full rounded-full bg-paper" style={{ width: i < index ? '100%' : i === index ? `${Math.round(progress * 100)}%` : '0%' }} />
            </span>
          ))}
        </div>
        <div className="relative z-10 flex items-center gap-2.5 px-3 py-3">
          <AvatarBadge name={group.name} color={group.color} size={38} imageUrl={group.avatarUrl} frameId={group.frameId} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 font-semibold text-paper">
              <span className="truncate">{displayName(group.uid, group.name)}</span>
              <AdminBadges uid={group.uid} size={13} />
            </span>
            <span className="block text-xs text-paper/70">{timeAgo(item.at)} • some em 24h</span>
          </span>
          {group.uid === profile.uid && (
            <span className="flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-xs font-medium text-paper" aria-label={`${item.views} visualizações`}>
              <Icon name="eye" size={14} /> {item.views}
            </span>
          )}
          {group.uid === profile.uid && (
            <button aria-label="Apagar este story" className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-paper active:scale-90"
              onClick={() => void deleteOwnStory(item, profile.uid).then(({ cloudDeleted }) => {
                onDeleted(item.id);
                onNotice(cloudDeleted ? 'Story apagado.' : 'Story apagado neste aparelho. A nuvem ainda não confirmou.');
                onClose();
              })}>
              <Icon name="trash" size={17} />
            </button>
          )}
          <button onClick={onClose} aria-label="Fechar story" className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-paper active:scale-90">
            <Icon name="close" size={18} />
          </button>
        </div>
        {/* toque: esquerda volta, direita avança; segurar pausa */}
        <button aria-label="Story anterior" className="absolute bottom-0 left-0 top-24 z-[5] w-1/3"
          onClick={prev} onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} />
        <button aria-label="Próximo story" className="absolute bottom-0 right-0 top-24 z-[5] w-2/3"
          onClick={next} onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} />
        <div className="pointer-events-none relative z-10 mt-auto px-5 pb-8">
          {item.mediaType === 'audio' && item.imageUrl && (
            <div className="pointer-events-auto mb-4 flex justify-center"><Pet size={110} petId={group.petId} /></div>
          )}
          {item.mediaType === 'text' && (
            <p className="mb-2 text-center text-2xl font-bold leading-snug text-paper">{item.text}</p>
          )}
          {item.mediaType !== 'text' && item.text.trim() && (
            <p className="text-center text-base font-semibold leading-relaxed text-paper">{item.text}</p>
          )}
          {item.mediaType === 'audio' && item.imageUrl && (
            <div className="pointer-events-auto mt-3 flex justify-center">
              <VoicePlayer url={item.imageUrl} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Aba Momento: feed de publicações da comunidade.
 * Posts locais + do Supabase quando configurado. Criar post com texto e
 * foto opcional (foto vai para o Cloudinary; sem as chaves, só texto).
 */
export default function Momento({ profile }: { profile: Profile }) {
  const [posts, setPosts] = useState<MomentPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [composing, setComposing] = useState(false);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [toast, showToast] = useToast();
  const [selected, setSelected] = useState<Contact | null>(null);
  const [visibleCount, setVisibleCount] = useState(20);
  const [stories, setStories] = useState<MomentPost[]>([]);
  const [seenStories, setSeenStories] = useState<Set<string>>(() => loadSeenStoryIds());
  const [openStory, setOpenStory] = useState<StoryGroup | null>(null);
  const [composingStory, setComposingStory] = useState(false);
  const [storyText, setStoryText] = useState('');
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [storyPreview, setStoryPreview] = useState('');
  const [publishingStory, setPublishingStory] = useState(false);
  const cloudConfigured = isCloudinaryConfigured();

  const refresh = () => {
    void listStories(profile.uid).then(setStories).catch(() => undefined);
    void listMoments(profile.uid)
      .then(async (all) => {
        // Pet/moldura do autor no card (consulta única, best-effort).
        const profiles = await getProfilesOnCloud([...new Set(all.map((p) => p.uid))]).catch(() => null);
        if (profiles) {
          for (const post of all) {
            const c = profiles.get(post.uid);
            if (c) { post.authorPetId = c.petId; post.authorFrameId = c.frameId; }
          }
        }
        setPosts(all);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    refresh();
    // Momento aberto atualiza sozinho: polling leve a cada 30 s e ao
    // voltar para a aba (post/curtida/comentário novo sem reabrir).
    const poll = window.setInterval(() => {
      if (!document.hidden) refresh();
    }, 30000);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const photoPreviewRef = useRef('');
  const pickPhoto = (f: File | null) => {
    setPhoto(f);
    if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current);
    photoPreviewRef.current = f ? URL.createObjectURL(f) : '';
    setPhotoPreview(photoPreviewRef.current);
  };
  // Revoga a prévia ao sair da aba (sem vazar o blob na memória).
  useEffect(
    () => () => {
      if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current);
    },
    [],
  );

  const publish = async () => {
    const body = text.trim();
    if (!body && !photo) return;
    setUploading(true);
    let imageUrl: string | undefined;
    if (photo) {
      const result = await uploadImageDetailed(photo).catch(() => ({ ok: false as const, reason: 'network' as const, detail: undefined }));
      if (result.ok) imageUrl = momentImageUrl(result.url);
      else showToast(`${uploadFailureMessage(result.reason)} — post publicado só com texto.`);
    }
    let post;
    try {
      post = await createMoment(
        { uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl },
        body || ' ',
        imageUrl,
      );
    } catch {
      setUploading(false);
      showToast('Não consegui publicar agora. Confira a internet e tente de novo.');
      return;
    }
    setUploading(false);
    setPosts((cur) => [post, ...cur.filter((p) => p.id !== post.id)]);
    setText('');
    pickPhoto(null);
    setComposing(false);
    showToast(
      post.cloudSaved
        ? 'Momento publicado'
        : 'Salvo só neste aparelho — a nuvem não confirmou. Confira a internet e publique de novo.',
    );
  };

  const storyGroups = useMemo(
    () => groupStories(stories, seenStories, profile.uid),
    [stories, seenStories, profile.uid],
  );

  const publishStory = async () => {
    if (publishingStory) return;
    if (!storyFile && !storyText.trim()) return;
    setPublishingStory(true);
    let mediaUrl: string | undefined;
    let mediaType: 'image' | 'video' | 'audio' | 'text' = 'text';
    if (storyFile) {
      const kind = storyFile.type.startsWith('video/') ? 'video'
        : storyFile.type.startsWith('audio/') ? 'audio' : 'image';
      const result = kind === 'video' ? await uploadVideoDetailed(storyFile)
        : kind === 'audio' ? await uploadAudioDetailed(storyFile)
        : await uploadImageDetailed(storyFile);
      if (!result.ok) {
        setPublishingStory(false);
        showToast(uploadFailureMessage(result.reason, result.detail));
        return;
      }
      mediaUrl = kind === 'image' ? momentImageUrl(result.url) : result.url;
      mediaType = kind;
    }
    try {
      const post = await createStory(
        { uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl, petId: profile.petId, frameId: profile.frameId },
        storyText, mediaUrl, mediaType,
      );
      setStories((cur) => [post, ...cur.filter((x) => x.id !== post.id)]);
      setStoryText(''); setStoryFile(null); setStoryPreview(''); setComposingStory(false);
      showToast(post.cloudSaved
        ? 'Story publicado — some em 24h'
        : 'Story salvo só neste aparelho — a nuvem ainda não confirmou (atualização do servidor pendente).');
    } catch {
      showToast('Não consegui publicar o story agora. Confira a internet e tente de novo.');
    } finally {
      setPublishingStory(false);
    }
  };

  const like = async (m: MomentPost) => {
    const next = await toggleMomentLike(m, profile.uid).catch(() => null);
    if (!next) {
      showToast('Não consegui curtir agora. Confira a internet e tente de novo.');
      return;
    }
    setPosts((cur) => cur.map((x) => (x.id === m.id ? next : x)));
    if (!next.likeSynced) {
      showToast('Não consegui registrar a curtida na nuvem. Confira a internet e tente de novo.');
    }
  };

  return (
    <div className="tab-shell min-h-full pb-28">
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-paper">Momento</h1>
            <p className="text-xs text-faint/60">Stories de hoje e publicações da comunidade</p>
          </div>
          <button
            onClick={() => setComposing((v) => !v)}
            data-testid="momento-new"
            className="flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-paper active:scale-95"
          >
            <Icon name="plus" size={16} />
            Publicar
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-4">
        <StoriesRow profile={profile} groups={storyGroups} onOpen={setOpenStory} onAdd={() => setComposingStory((v) => !v)} />
        {composingStory && (
          <div className="tab-card rounded-3xl p-4" data-testid="story-composer">
            <p className="font-semibold text-paper">Novo story</p>
            <p className="mt-0.5 text-xs text-faint/60">Foto, vídeo curto, áudio ou só texto. Some em 24 horas.</p>
            {storyPreview && storyFile?.type.startsWith('video/') ? (
              <video src={storyPreview} className="mt-3 max-h-72 w-full rounded-2xl object-cover" controls playsInline />
            ) : storyPreview && storyFile?.type.startsWith('image/') ? (
              <img src={storyPreview} alt="Pré-visualização do story" className="mt-3 max-h-72 w-full rounded-2xl object-cover" />
            ) : null}
            <input
              value={storyText}
              onChange={(e) => setStoryText(e.target.value.slice(0, 200))}
              placeholder="Escreva uma legenda..."
              data-testid="story-text"
              className="mt-3 w-full rounded-full bg-panel2 px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-paper/10 px-4 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                <Icon name="camera" size={17} /> Câmera
                <input type="file" accept="image/*,video/*" capture="environment" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; setStoryFile(f); setStoryPreview(f ? URL.createObjectURL(f) : ''); }} />
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-paper/10 px-4 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                <Icon name="image" size={17} /> Galeria
                <input type="file" accept="image/*,video/*,audio/*" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; setStoryFile(f); setStoryPreview(f ? URL.createObjectURL(f) : ''); }} />
              </label>
              {storyFile && <span className="min-w-0 flex-1 truncate text-xs text-faint/70">{storyFile.name}</span>}
              <button onClick={() => void publishStory()} disabled={publishingStory || (!storyFile && !storyText.trim())}
                data-testid="story-publish"
                className="ml-auto min-h-[44px] rounded-full bg-brand px-5 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95">
                {publishingStory ? 'Publicando...' : 'Publicar story'}
              </button>
            </div>
          </div>
        )}
        {composing && (
          <div className="tab-card rounded-3xl p-4">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 500))}
              rows={3}
              maxLength={500}
              placeholder="O que está acontecendo?"
              data-testid="momento-text"
              className="w-full resize-none rounded-xl bg-panel2 px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            {photoPreview && (
              <img src={photoPreview} alt="Pré-visualização" className="mt-3 w-full rounded-xl object-cover" />
            )}
            <div className="mt-3 flex items-center gap-2">
              <label
                className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                  cloudConfigured ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-paper/5 text-faint/50 ring-paper/10'
                }`}
              >
                <Icon name="image" size={16} />
                {photo ? 'Trocar foto' : 'Foto'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={!cloudConfigured}
                  onChange={(e) => pickPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              {!cloudConfigured && (
                <span className="text-xs text-faint/60">Fotos precisam do Cloudinary configurado.</span>
              )}
              <span className="flex-1 text-right text-xs text-faint/50">{text.length}/500</span>
              <button
                onClick={() => void publish()}
                disabled={uploading || (!text.trim() && !photo)}
                data-testid="momento-publish"
                className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
              >
                {uploading ? 'Enviando...' : 'Publicar'}
              </button>
            </div>
          </div>
        )}

        {loading && <SkeletonList rows={4} />}
        {!loading && posts.length === 0 && (
          <div className="py-12 text-center">
            <div className="mx-auto flex justify-center">
              <Pet size={88} />
            </div>
            <p className="mt-3 text-base font-semibold text-paper">Nenhum momento ainda</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              Seja o primeiro a publicar: toque em Publicar e conte o que está acontecendo.
            </p>
          </div>
        )}
        <div className="ux-stagger space-y-4">
          {posts.slice(0, visibleCount).map((p) => (
            <MomentCard
              key={p.id}
              post={p}
              me={profile}
              onLike={(m) => void like(m)}
              onOpenUser={setSelected}
              onDeleted={(id) => setPosts((cur) => cur.filter((x) => x.id !== id))}
              onNotice={showToast}
            />
          ))}
        </div>
        {posts.length > visibleCount && (
          <button
            onClick={() => setVisibleCount((n) => n + 20)}
            className="mx-auto block rounded-full bg-paper/10 px-5 py-2.5 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
          >
            Ver mais momentos
          </button>
        )}
      </main>

      {openStory && (
        <StoryViewer group={openStory} profile={profile} onClose={() => setOpenStory(null)}
          onSeen={(id) => { markStorySeenLocal(id); setSeenStories(loadSeenStoryIds()); }}
          onDeleted={(id) => setStories((cur) => cur.filter((x) => x.id !== id))}
          onNotice={showToast} />
      )}
      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[80] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}

      {selected && (
        <UserProfile contact={selected} me={profile} onBack={() => setSelected(null)} onFollowChange={() => undefined} />
      )}
    </div>
  );
}
