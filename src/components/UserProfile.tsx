import { useEffect, useRef, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { fetchMyRoom, fetchRooms } from '../lib/roomsApi';
import { getMyRoom, listReceivedGiftsOnCloud, syncProfileFields } from '../lib/db';
import type { Contact, MomentPost, ReceivedGift } from '../lib/social';
import {
  followUser,
  getFollowCounts,
  getUserProfile,
  isBlocked,
  isFollower,
  isFollowing,
  isFriend,
  deleteOwnMoment,
  listMoments,
  loadAccessories,
  loadFollows,
  loadReceivedGifts,
  loadWallet,
  recordVisit,
  requestDm,
  toggleMomentLike,
  unfollowUser,
} from '../lib/social';
import { getRemark } from '../lib/remarks';
import { formatLastSeen, isOnline, useFriendPresence } from '../lib/presence';
import { PresenceLabel } from './Presence';
import { uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { ageFromBirthDate } from '../lib/personality';
import { levelFromXp } from '../lib/level';
import { DISPLAY_TAG_OPTIONS, profileTagFor, type DisplayTagId } from '../lib/staff';
import { sanitizeFrameForUid } from '../lib/accessories';
import { GIFT_CATALOG } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import { RoomCover } from './RoomCover';
import { AdminBadges } from './AdminBadge';
import { FallouStarBadge } from './InvitePanel';
import ProfileMenu from './ProfileMenu';
import AvatarPicker from './AvatarPicker';
import PhotoSourceSheet from './PhotoSourceSheet';
import Pet, { PET_AURAS } from './Pet';
import { PETS } from '../lib/personality';

/**
 * Tag livre não vira selo reservado (check-up 2026-12-16, M5): "Oficial",
 * "Admin", "SVIP", "Staff", "Moderador" e variações (caixa, acento,
 * separador, número no fim, "Super Admin", "Fallou Oficial") são
 * recusadas ao salvar e filtradas ao exibir — selo de equipe só pelo UID.
 */
const RESERVED_TAG_WORDS = new Set([
  'oficial',
  'admin',
  'administrador',
  'administradora',
  'staff',
  'moderador',
  'moderadora',
  'svip',
  'superadmin',
  'supermoderador',
  'fallouoficial',
  'oficialfallou',
]);

function isReservedTag(tag: string): boolean {
  const plain = tag
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const words = plain.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => RESERVED_TAG_WORDS.has(w))) return true;
  const compact = words.join('');
  if (RESERVED_TAG_WORDS.has(compact)) return true;
  // Variação com número colado ("admin123", "oficial1", "svip4").
  const base = compact.replace(/\d+$/, '');
  return base !== compact && RESERVED_TAG_WORDS.has(base);
}

function visibleTags(tags: string[] | undefined): string[] {
  return (tags ?? []).filter((t) => !isReservedTag(t));
}

function timeAgo(at: number): string {
  const s = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (s < 60) return 'agora';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} d`;
  return new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

/**
 * Página de perfil dedicada (só abre quando alguém toca no nome ou na
 * setinha — na aba Eu é o próprio usuário; nas listas é outro usuário).
 * Estrutura como o print do SoulChill, sem copiar marca/nome/logo/textos:
 * capa com até 3 fotos (carrossel), avatar, nome com lápis para editar
 * (só o dono), UID, selos/níveis, estatísticas, abas Profile/Momentos,
 * assinatura, tags, "Meu nível", sala de bate-papo e galeria de presentes.
 * Outro usuário: sem lápis e sem edição; com Seguir/Deixar de seguir e
 * Mandar mensagem. Abrir o perfil de outro usuário registra a visita.
 */
export default function UserProfile({
  contact,
  me,
  onBack,
  onFollowChange,
  onBlockChange,
  onJoinRoom,
  onProfileChange,
}: {
  contact: Contact;
  me: Profile;
  onBack: () => void;
  onFollowChange: () => void;
  /** Chamado quando o bloqueio muda (para a tela de trás atualizar as listas). Recebe o UID bloqueado/desbloqueado. */
  onBlockChange?: (uid?: string) => void;
  /** Quando presente, mostra "Entrar na sala" se a pessoa tiver sala pública. */
  onJoinRoom?: (room: RoomInfo) => void;
  /** Só para o próprio perfil: chamado quando o dono edita nome, capa, bio, tags ou avatar. */
  onProfileChange?: (p: Profile) => void;
}) {
  const [person, setPerson] = useState<Contact>(contact);
  const [following, setFollowing] = useState(() => isFollowing(contact.uid));
  const [follower] = useState(() => isFollower(contact.uid));
  const [blocked, setBlocked] = useState(() => isBlocked(contact.uid));
  const [showMenu, setShowMenu] = useState(false);
  const [remarkTick, setRemarkTick] = useState(0);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [friendsCount, setFriendsCount] = useState<number | null>(null);
  const [moments, setMoments] = useState<MomentPost[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  // Busca da sala: só afirma "não tem sala" depois de procurar de
  // verdade (check-up 2026-12-16, item 59); falha vira texto honesto.
  const [roomCheck, setRoomCheck] = useState<'loading' | 'done' | 'error'>('loading');
  const [gifts, setGifts] = useState<ReceivedGift[]>([]);
  const [subTab, setSubTab] = useState<'profile' | 'moments'>('profile');
  /** Momento meu aguardando confirmação de apagar (igual ao feed). */
  const [confirmDeleteMoment, setConfirmDeleteMoment] = useState<string | null>(null);
  const [coverIdx, setCoverIdx] = useState(0);
  const [editingCover, setEditingCover] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState('');
  const [newTag, setNewTag] = useState('');
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [showPhotoSource, setShowPhotoSource] = useState(false);
  const [toast, setToast] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const isMe = contact.uid === me.uid;

  // Presença online no perfil: SÓ para amigos (seguem um ao outro).
  // Quem não é amigo não vê nada — nem a consulta é feita.
  const isFriendView = !isMe && following && follower;
  const presence = useFriendPresence(contact.uid, isFriendView);
  const presenceText = isFriendView ? formatLastSeen(presence.lastSeenAt, presence.now) : '';

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => {
    let alive = true;
    // Abrir o perfil de outro usuário registra a visita (Meus Visitantes).
    if (!isMe) recordVisit(contact.uid, me);
    void getUserProfile(contact.uid).then((p) => { if (alive && p) setPerson(p); }).catch(() => undefined);
    void getFollowCounts(contact.uid, me.uid).then((c) => { if (alive && c) setCounts(c); }).catch(() => undefined);
    if (isMe) {
      const follows = loadFollows();
      setFriendsCount(follows.following.filter((c) => isFriend(c.uid)).length);
    }
    void listMoments(me.uid).then((all) => {
      if (!alive) return;
      setMoments(all.filter((m) => m.uid === contact.uid));
      setLoaded(true);
    }).catch(() => { if (alive) setLoaded(true); });
    void listReceivedGiftsOnCloud(contact.uid).then((cloud) => {
      if (!alive) return;
      const mapped: ReceivedGift[] = (cloud ?? []).map((g) => {
        const def = GIFT_CATALOG.find((d) => d.id === g.giftId);
        return {
          giftId: g.giftId,
          giftName: def?.name ?? g.giftName,
          icon: def?.icon ?? 'gift',
          color: def?.color ?? '#8b5cf6',
          price: g.price,
          fromName: g.fromName,
          at: g.at,
        };
      });
      if (isMe) {
        const local = loadReceivedGifts();
        const seen = new Set(local.map((g) => `${g.giftId}-${g.at}-${g.fromName}`));
        setGifts([...local, ...mapped.filter((g) => !seen.has(`${g.giftId}-${g.at}-${g.fromName}`))]);
      } else {
        setGifts(mapped);
      }
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
    // só na abertura do perfil
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sala da pessoa (para o botão "Entrar na sala" e a seção da sala).
  // Busca sempre — mesmo sem onJoinRoom (perfil aberto da DM, por
  // exemplo) — antes de dizer que a pessoa não tem sala (item 59).
  useEffect(() => {
    let alive = true;
    setRoomCheck('loading');
    void (async () => {
      const cloud = (await getMyRoom(contact.uid)) ?? (isMe ? await fetchMyRoom(contact.uid) : null);
      if (!alive) return;
      if (cloud) {
        setRoom(cloud);
        setRoomCheck('done');
        return;
      }
      const all = await fetchRooms();
      if (!alive) return;
      const found = all.find((r) => r.hostUid === contact.uid && !r.isPrivate) ?? null;
      setRoom(found);
      // Sem sala na lista e sem internet, a busca não prova nada:
      // texto honesto em vez de afirmar que não tem sala.
      setRoomCheck(!found && typeof navigator !== 'undefined' && !navigator.onLine ? 'error' : 'done');
    })().catch(() => {
      if (alive) setRoomCheck('error');
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact.uid]);

  const level = levelFromXp(person.xp ?? 0);
  // Riqueza = presentes ENVIADOS por mim: só sei a minha. No perfil de
  // outra pessoa o valor era o MEU (bug) — sem dado dela, mostra "—".
  const wealth = isMe ? levelFromXp(loadWallet().totalGiftSpent) : null;
  const covers = person.coverPhotos ?? [];
  const cover = covers.length > 0 ? covers[Math.min(coverIdx, covers.length - 1)] : null;
  const shownAge = isMe
    ? (ageFromBirthDate(me.birthDate) ?? me.age ?? null)
    : (person.hideAge ? null : (person.age ?? null));
  const ageColor = person.gender === 'feminino' ? '#ec4899' : person.gender === 'masculino' ? '#3b82f6' : '#8b5cf6';
  const ageRainbow = person.gender === 'outro';

  /** Salva uma edição do próprio perfil: aplica já na tela e avisa com o
   * erro real se a nuvem não confirmar (antes a falha era invisível e a
   * foto nova não chegava para sala/Planeta/DM dos outros). */
  const saveMyProfile = (next: Profile) => {
    setPerson((cur) => ({ ...cur, ...next, uid: cur.uid }));
    onProfileChange?.(next);
    void syncProfileFields(next).then((synced) => {
      if (!synced.ok) {
        showToast(`Salvo neste aparelho, mas ainda não vale para todo mundo: ${synced.error}`);
      }
    }).catch(() => showToast('Salvo neste aparelho, mas ainda não vale para todo mundo. Tente de novo.'));
  };

  const toggleFollow = async () => {
    try {
      if (following) {
        await unfollowUser(person.uid, me.uid);
        setFollowing(false);
      } else {
        await followUser(person, me.uid);
        setFollowing(true);
      }
      onFollowChange();
    } catch {
      showToast('Não consegui atualizar agora. Confira a internet e tente de novo.');
    }
  };

  const like = async (m: MomentPost) => {
    try {
      const next = await toggleMomentLike(m, me.uid);
      setMoments((cur) => cur.map((x) => (x.id === m.id ? next : x)));
    } catch {
      showToast('Não consegui curtir agora. Tente de novo.');
    }
  };

  // Apagar momento meu da lista do perfil, igual ao feed (Momento):
  // lixeira, confirmação e aviso honesto se a nuvem não confirmar.
  const deleteMoment = async (m: MomentPost) => {
    setConfirmDeleteMoment(null);
    const { cloudDeleted } = await deleteOwnMoment(m, me.uid).catch(() => ({ cloudDeleted: false }));
    setMoments((cur) => cur.filter((x) => x.id !== m.id));
    showToast(
      cloudDeleted
        ? 'Momento apagado.'
        : 'Momento apagado neste aparelho. A exclusão ainda não foi confirmada para todo mundo.',
    );
  };

  const confirmName = () => {
    const name = nameDraft.trim();
    if (name.length < 2) {
      showToast('O nome precisa de ao menos 2 letras.');
      return;
    }
    if (name.length > 20) {
      showToast('O nome tem no máximo 20 letras.');
      return;
    }
    saveMyProfile({ ...me, name });
    setEditingName(false);
    showToast('Nome atualizado');
  };

  const confirmBio = () => {
    saveMyProfile({ ...me, bio: bioDraft.trim().slice(0, 140) || undefined });
    setEditingBio(false);
    showToast('Assinatura atualizada');
  };

  const addTag = () => {
    const tag = newTag.trim().slice(0, 20);
    if (!tag) return;
    if (isReservedTag(tag)) {
      showToast('Essa tag é reservada para a equipe do Fallou. Escolha outra.');
      return;
    }
    // Salvar também limpa tag reservada antiga que esteja guardada.
    const tags = visibleTags(me.tags);
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      setNewTag('');
      return;
    }
    if (tags.length >= 6) {
      showToast('No máximo 6 tags.');
      return;
    }
    tags.push(tag);
    saveMyProfile({ ...me, tags });
    setNewTag('');
  };

  const removeTag = (tag: string) => {
    saveMyProfile({ ...me, tags: visibleTags(me.tags).filter((t) => t !== tag) });
  };

  const onCoverFile = async (file: File | undefined) => {
    if (!file || !isMe) return;
    if (covers.length >= 3) {
      showToast('No máximo 3 fotos de capa.');
      return;
    }
    setUploadingCover(true);
    const result = await uploadImageDetailed(file).catch(
      () => ({ ok: false as const, reason: 'network' as const, detail: undefined }),
    );
    setUploadingCover(false);
    if (!result.ok) {
      showToast(uploadFailureMessage(result.reason, result.detail));
      return;
    }
    const next = [...covers, result.url];
    saveMyProfile({ ...me, coverPhotos: next });
    setCoverIdx(next.length - 1);
    showToast('Foto de capa adicionada');
  };

  const removeCover = (idx: number) => {
    const next = covers.filter((_, i) => i !== idx);
    saveMyProfile({ ...me, coverPhotos: next });
    setCoverIdx(0);
  };

  // Moldura exibida conferida (C1): Oficial só no UID 1, Constelação
  // do baú só a do pet da pessoa, vencida não aparece (a validade da
  // minha moldura vem da mochila deste aparelho).
  const myAccessories = isMe ? loadAccessories() : null;
  const myFrameId = myAccessories?.equipped['frame'];
  const shownFrameId = isMe
    ? sanitizeFrameForUid(me.uid, myFrameId, {
        petId: me.petId,
        expiresAt: myFrameId ? myAccessories?.expires?.[`frame:${myFrameId}`] : undefined,
      })
    : sanitizeFrameForUid(person.uid, person.frameId, { petId: person.petId });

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
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">Perfil</h1>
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

      {/* capa com até 3 fotos (carrossel) — a foto aparece inteira: o fundo
          é a mesma foto desfocada e a foto em si vai com object-contain,
          então retrato não é mais cortado em cima/embaixo. */}
      <div className="relative h-64 w-full overflow-hidden bg-panel">
        {cover ? (
          <>
            <img
              src={cover}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl brightness-[0.55]"
            />
            <img src={cover} alt="" className="relative h-full w-full object-contain" />
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-panel2 to-ink">
            <span className="text-4xl font-bold text-white/30">
              {(person.name.trim().charAt(0) || 'F').toUpperCase()}
            </span>
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-transparent to-transparent" />
        {covers.length > 1 && (
          <>
            <button
              onClick={() => setCoverIdx((i) => (i - 1 + covers.length) % covers.length)}
              className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-paper active:scale-90"
              aria-label="Foto anterior"
            >
              <Icon name="chevronLeft" size={18} />
            </button>
            <button
              onClick={() => setCoverIdx((i) => (i + 1) % covers.length)}
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-paper active:scale-90"
              aria-label="Próxima foto"
            >
              <Icon name="chevronLeft" size={18} className="rotate-180" />
            </button>
            <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5">
              {covers.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setCoverIdx(i)}
                  aria-label={`Foto ${i + 1}`}
                  className={`h-1.5 rounded-full ${i === coverIdx ? 'w-5 bg-paper' : 'w-1.5 bg-paper/50'}`}
                />
              ))}
            </div>
          </>
        )}
        {isMe && (
          <button
            onClick={() => setEditingCover((v) => !v)}
            className="absolute right-3 top-3 rounded-full bg-black/50 px-3 py-1.5 text-xs font-medium text-paper active:scale-95"
          >
            {editingCover ? 'Concluir' : 'Editar capa'}
          </button>
        )}
        {isMe && editingCover && (
          <div className="absolute bottom-2 left-2 right-2 flex gap-2">
            {covers.map((c, i) => (
              <div key={c} className="relative h-12 w-12 overflow-hidden rounded-xl ring-2 ring-paper/60">
                <img src={c} alt="" className="h-full w-full object-cover" />
                <button
                  onClick={() => removeCover(i)}
                  aria-label="Remover foto de capa"
                  className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-xs font-medium text-paper"
                >
                  ×
                </button>
              </div>
            ))}
            {covers.length < 3 && (
              <button
                onClick={() => fileRef.current?.click()}
                disabled={uploadingCover}
                className="flex h-12 min-w-12 flex-col items-center justify-center rounded-xl bg-black/50 px-1.5 text-paper ring-1 ring-paper/40 active:scale-95 disabled:opacity-60"
                aria-label="Adicionar foto de capa"
              >
                <Icon name="plus" size={18} />
                <span className="whitespace-nowrap text-[11px] font-medium leading-tight">{uploadingCover ? 'Enviando...' : 'Adicionar'}</span>
              </button>
            )}
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void onCoverFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      {/* Bloco de identidade NA FRENTE DA CAPA: a FOTO DE PERFIL (avatar)
          sobreposta na borda de baixo da capa, com o nome e o lápis.
          `relative z-10`: a capa é `relative` e pintava por cima do
          `<main>` estático onde eles se sobrepõem — o topo do avatar
          ficava escondido atrás da borda da capa. */}
      <main className="relative z-10 mx-auto -mt-10 max-w-3xl px-4">
        <div className="flex flex-col items-center text-center">
          <button
            onClick={() => isMe && setShowPhotoSource(true)}
            disabled={!isMe}
            className="relative shrink-0 rounded-full ring-4 ring-ink active:scale-95 disabled:opacity-100"
            aria-label={isMe ? 'Trocar foto do perfil' : undefined}
          >
            <AvatarBadge
              name={person.name}
              color={person.color}
              size={96}
              fontSize={40}
              imageUrl={person.avatarUrl}
              frameId={shownFrameId}
            />
            {isMe && (
              <span
                aria-hidden
                className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-brand text-paper ring-2 ring-ink"
              >
                <Icon name="camera" size={14} />
              </span>
            )}
          </button>

          {/* nome + lápis + selos */}
          <div key={remarkTick} className="mt-3 flex max-w-full items-center gap-1.5">
            <p className="truncate text-xl font-bold text-paper">
              {(getRemark(contact.uid) ?? person.name).trim() || 'Usuário'}
            </p>
            {(() => {
              // TAG escolhida só vale para o UID 1 (A1): UID 2–3 mostram
              // sempre o cargo automático deles, sem seletor que promete
              // e não entrega.
              const staffTag = profileTagFor(
                person.uid,
                person.uid === '1' ? person.displayTag : null,
              );
              const canPickTag = isMe && person.uid === '1';
              if (!staffTag) {
                return canPickTag ? (
                  <button
                    onClick={() => setShowTagPicker(true)}
                    className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium text-faint/60 ring-1 ring-paper/20 active:scale-95"
                  >
                    Escolher TAG
                  </button>
                ) : null;
              }
              const inner = (
                <>
                  <Icon name={staffTag.medal} size={11} className="mr-1 shrink-0" />
                  {staffTag.label}
                </>
              );
              return canPickTag ? (
                <button
                  onClick={() => setShowTagPicker(true)}
                  className={`${staffTag.tagClass} inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white active:scale-95`}
                >
                  {inner}
                </button>
              ) : (
                <span
                  className={`${staffTag.tagClass} inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white`}
                >
                  {inner}
                </span>
              );
            })()}
            {/* Verificado depois da TAG, não antes. */}
            <AdminBadges uid={person.uid} isAdmin={person.isAdmin} />
            {/* Selo Fallou Star visível para todo mundo, não só no Eu. */}
            <FallouStarBadge until={person.starUntil ?? (isMe ? undefined : 0)} />
            {isMe && (
              <button
                onClick={() => {
                  setNameDraft(person.name);
                  setEditingName(true);
                }}
                data-testid="userprofile-edit-name-btn"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist active:scale-90"
                aria-label="Editar o nome de exibição"
              >
                <Icon name="edit" size={14} />
              </button>
            )}
          </div>
          {getRemark(contact.uid) && (
            <p className="mt-0.5 text-xs text-faint/60">Nome original: {person.name}</p>
          )}
          <p className="mt-1.5 flex flex-wrap items-center justify-center gap-2 text-sm text-faint/70">
            <span>
              UID: <span className="font-bold text-paper">{person.uid}</span>
            </span>
            {shownAge != null && (
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-semibold ring-2"
                style={ageRainbow ? { color: '#fff', textShadow: '0 1px 3px rgba(0,0,0,.55)', background: 'linear-gradient(90deg,#ef4444,#f97316,#eab308,#22c55e,#3b82f6,#8b5cf6)', ['--tw-ring-color' as string]: '#8b5cf6' } : { color: ageColor, ['--tw-ring-color' as string]: ageColor, background: `${ageColor}22` }}
              >
                {shownAge} anos
              </span>
            )}
            {person.country && (
              <span className="rounded-full bg-paper/10 px-2 py-0.5 text-xs font-medium text-mist">
                {person.country}
              </span>
            )}
          </p>
          {/* Presença online: só para amigos. Bolinha verde quando online. */}
          {presenceText && (
            <p className="mt-1.5 flex items-center justify-center gap-1.5 text-sm">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  isOnline(presence.lastSeenAt, presence.now) ? 'bg-green-500' : 'bg-faint/40'
                }`}
                aria-label={isOnline(presence.lastSeenAt, presence.now) ? 'Online' : 'Offline'}
              />
              <PresenceLabel lastSeenAt={presence.lastSeenAt} now={presence.now} />
            </p>
          )}
          {person.petId && (
            <p className="mt-3 flex items-center gap-2 rounded-full bg-panel px-3 py-1.5 text-sm font-semibold text-paper ring-1 ring-paper/15" data-testid="userprofile-pet">
              <Pet
                size={34}
                petId={isMe ? undefined : (person.petDisplayId ?? person.petId)}
                accessoryIds={isMe ? undefined : (person.petEquipped ?? [])}
                aura={person.petAura ? PET_AURAS[person.petAura] : undefined}
              />
              Pet {PETS.find((p) => p.id === person.petId)?.name ?? ''}
            </p>
          )}
          <p className="mt-2 flex items-center gap-2 text-sm">
            <span className="rounded-full bg-paper/10 px-3 py-1 font-semibold text-mist ring-1 ring-paper/20">
              Riqueza Lv.{wealth ? wealth.level : '—'}
            </span>
            <span className="rounded-full bg-paper/10 px-3 py-1 font-semibold text-mist ring-1 ring-paper/20">
              Popularidade Lv.{level.level}
            </span>
            {following && follower && (
              <span className="rounded-full bg-brand/20 px-3 py-1 font-semibold text-paper ring-1 ring-brand/40">
                Vocês são amigos
              </span>
            )}
            {follower && !following && (
              <span className="rounded-full bg-paper/10 px-3 py-1 font-semibold text-mist ring-1 ring-paper/20">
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
                    className={`mt-5 w-full max-w-xs rounded-xl py-3 text-sm font-medium active:scale-95 ${
                      following ? 'bg-paper/10 text-paper ring-1 ring-paper/20' : 'bg-brand text-paper'
                    }`}
                  >
                    {following ? 'Deixar de seguir' : 'Seguir'}
                  </button>
                  <button
                    onClick={() => requestDm(person)}
                    data-testid="userprofile-message-btn"
                    className="mt-3 flex w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                  >
                    <Icon name="chat" size={17} />
                    Mandar mensagem
                  </button>
                  <button
                    onClick={() =>
                      void import('../lib/call').then((m) => m.requestCall({
                        uid: person.uid,
                        name: person.name,
                        color: person.color,
                        avatarUrl: person.avatarUrl,
                      }))
                    }
                    data-testid="userprofile-call-btn"
                    className="mt-3 flex w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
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
              className="mt-3 w-full max-w-xs rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Entrar na sala “{room.name}”
            </button>
          )}
        </div>

        {/* estatísticas */}
        <div className="mt-7 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">
              {friendsCount != null ? friendsCount.toLocaleString('pt-BR') : '—'}
            </p>
            <p className="mt-0.5 text-xs font-medium text-faint">Amigos</p>
          </div>
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">
              {counts ? counts.following.toLocaleString('pt-BR') : '—'}
            </p>
            <p className="mt-0.5 text-xs font-medium text-faint">Seguindo</p>
          </div>
          <div className="rounded-2xl bg-panel px-2 py-4 ring-1 ring-paper/10">
            <p className="text-xl font-bold text-paper">
              {counts ? counts.followers.toLocaleString('pt-BR') : '—'}
            </p>
            <p className="mt-0.5 text-xs font-medium text-faint">Seguidores</p>
          </div>
        </div>
        {!counts && (
          <p className="mt-2 text-center text-xs text-faint/50">
            Não foi possível carregar as contagens agora.
          </p>
        )}

        {/* abas Profile / Momentos */}
        <div className="mt-6 flex gap-1 border-b border-paper/10">
          {(
            [
              { id: 'profile', label: 'Perfil' },
              { id: 'moments', label: `Momentos · ${moments.length}` },
            ] as { id: 'profile' | 'moments'; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              data-testid={`userprofile-tab-${t.id}`}
              className={`px-4 py-2.5 text-sm font-medium active:scale-95 ${
                subTab === t.id ? 'border-b-2 border-paper text-paper' : 'text-faint/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'moments' ? (
          <div className="space-y-4 pt-4">
            {!loaded && <p className="py-8 text-center text-sm text-faint/70">Carregando momentos...</p>}
            {loaded && moments.length === 0 && (
              <p className="py-8 text-center text-sm text-faint/70">
                {person.name} ainda não publicou nenhum momento.
              </p>
            )}
            {moments.map((m) => (
              <article key={m.id} className="rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-faint/60">{timeAgo(m.at)}</p>
                  {isMe && m.uid === me.uid && (
                    <button
                      onClick={() => setConfirmDeleteMoment((cur) => (cur === m.id ? null : m.id))}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-faint/60 active:scale-90 active:bg-paper/10"
                      aria-label="Apagar meu momento"
                      data-testid={`perfil-momento-delete-${m.id}`}
                    >
                      <Icon name="trash" size={17} />
                    </button>
                  )}
                </div>
                {isMe && confirmDeleteMoment === m.id && (
                  <div className="mt-3 flex items-center gap-2 rounded-2xl bg-panel2 px-3 py-2.5 ring-1 ring-paper/10">
                    <p className="flex-1 text-sm font-semibold text-paper">Apagar este momento?</p>
                    <button
                      onClick={() => setConfirmDeleteMoment(null)}
                      className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper active:scale-95"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() => void deleteMoment(m)}
                      className="rounded-full bg-red-500 px-3 py-1.5 text-xs font-semibold text-white active:scale-95"
                    >
                      Apagar
                    </button>
                  </div>
                )}
                <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-paper">{m.text}</p>
                {m.imageUrl && (
                  <img src={m.imageUrl} alt="" className="mt-3 w-full rounded-xl object-cover" />
                )}
                <div className="mt-3 flex items-center gap-5 text-sm text-faint">
                  <button
                    onClick={() => void like(m)}
                    className={`flex items-center gap-1.5 active:scale-95 ${m.likedByMe ? 'font-medium text-paper' : ''}`}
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
        ) : (
          <div className="pt-5">
            {/* assinatura */}
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-paper">Assinatura</h2>
              {isMe && !editingBio && (
                <button
                  onClick={() => {
                    setBioDraft(person.bio ?? '');
                    setEditingBio(true);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-paper/10 text-mist active:scale-90"
                  aria-label="Editar assinatura"
                >
                  <Icon name="edit" size={13} />
                </button>
              )}
            </div>
            {editingBio ? (
              <div className="mt-2">
                <textarea
                  value={bioDraft}
                  onChange={(e) => setBioDraft(e.target.value.slice(0, 140))}
                  rows={2}
                  placeholder="Escreva algo sobre você..."
                  className="w-full resize-none rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
                />
                <p className="mt-1 text-right text-xs text-faint/60">{bioDraft.length}/140</p>
                <div className="mt-2 flex gap-2">
                  <button
                    onClick={confirmBio}
                    className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-semibold text-paper active:scale-95"
                  >
                    Salvar
                  </button>
                  <button
                    onClick={() => setEditingBio(false)}
                    className="flex-1 rounded-xl bg-paper/10 py-2.5 text-sm font-medium text-paper active:scale-95"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-1 text-sm leading-relaxed text-faint/80">
                {person.bio?.trim() ? person.bio : 'O usuário não escreveu nada.'}
              </p>
            )}

            {/* tags */}
            <h2 className="mt-6 text-base font-semibold text-paper">Tags</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {visibleTags(person.tags).map((t) => (
                <span
                  key={t}
                  className="flex items-center gap-1 rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper ring-1 ring-paper/20"
                >
                  {t}
                  {isMe && (
                    <button
                      onClick={() => removeTag(t)}
                      aria-label={`Remover tag ${t}`}
                      className="text-faint"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {isMe && (
                <span className="flex items-center gap-1 rounded-full bg-paper/5 px-2 py-1 ring-1 ring-paper/20">
                  <input
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value.slice(0, 20))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addTag();
                    }}
                    placeholder="Adicionar tag"
                    className="w-24 bg-transparent text-xs font-medium text-paper outline-none placeholder:text-faint/50"
                  />
                  <button onClick={addTag} aria-label="Adicionar tag" className="text-mist">
                    <Icon name="plus" size={14} />
                  </button>
                </span>
              )}
              {visibleTags(person.tags).length === 0 && !isMe && (
                <span className="text-sm text-faint/60">Sem tags.</span>
              )}
            </div>

            {/* meu nível */}
            <h2 className="mt-6 text-base font-semibold text-paper">Meu nível</h2>
            <div className="mt-2 grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-panel p-3 text-center ring-1 ring-paper/10">
                <p className="text-lg font-bold text-paper">Lv.{wealth ? wealth.level : '—'}</p>
                <p className="mt-0.5 text-xs font-medium text-faint">Riqueza</p>
              </div>
              <div className="rounded-2xl bg-panel p-3 text-center ring-1 ring-paper/10">
                <p className="text-lg font-bold text-paper">Lv.{level.level}</p>
                <p className="mt-0.5 text-xs font-medium text-faint">Popularidade</p>
              </div>
              <div className="rounded-2xl bg-panel p-3 text-center ring-1 ring-paper/10">
                <p className="text-lg font-semibold text-paper">{gifts.length}</p>
                <p className="mt-0.5 text-xs font-medium text-faint">Presentes</p>
              </div>
            </div>

            {/* sala de bate-papo */}
            <h2 className="mt-6 text-base font-semibold text-paper">Sala de bate-papo</h2>
            {room ? (
              <button
                onClick={() => onJoinRoom?.(room)}
                disabled={!onJoinRoom}
                className="mt-2 flex w-full items-center gap-3 overflow-hidden rounded-2xl bg-panel text-left ring-1 ring-paper/10 active:scale-[0.99] disabled:opacity-100"
              >
                <RoomCover
                  coverUrl={room.coverUrl}
                  name={room.name}
                  color={room.color}
                  className="h-16 w-16 shrink-0 text-xl"
                />
                <span className="min-w-0 flex-1 py-3 pr-3">
                  <span className="block truncate font-bold text-paper">{room.name}</span>
                  <span className="block text-xs text-faint/70">
                    Código: {room.code} • {room.isPrivate ? 'Privada' : 'Pública'}
                  </span>
                </span>
                {onJoinRoom && (
                  <Icon name="chevronLeft" size={18} className="mr-3 rotate-180 text-faint" />
                )}
              </button>
            ) : (
              <p className="mt-2 text-sm text-faint/70">
                {roomCheck === 'loading'
                  ? 'Procurando a sala...'
                  : roomCheck === 'error'
                    ? 'Não foi possível verificar a sala agora. Confira a internet e tente de novo.'
                    : isMe
                      ? 'Você ainda não tem uma sala.'
                      : `${person.name} não tem sala aberta no momento.`}
              </p>
            )}

            {/* parede de presentes: acende conforme recebe cada um */}
            <h2 className="mt-6 text-base font-semibold text-paper">Parede de presentes</h2>
            <p className="mt-1 text-xs text-faint/70">{new Set(gifts.map((g) => g.giftId)).size} de {GIFT_CATALOG.length} presentes acesos</p>
            <div className="mt-2 grid grid-cols-5 gap-2">
              {GIFT_CATALOG.map((def) => {
                const got = gifts.some((g) => g.giftId === def.id);
                return (
                  <div key={def.id} className={`flex flex-col items-center rounded-xl p-2 ring-1 ${got ? 'bg-panel ring-brand/50' : 'bg-panel/50 opacity-40 ring-paper/10'}`}>
                    {/* Arte REAL do presente (a mesma da loja/animação): o
                        ícone genérico fazia o Iate virar carro, o
                        Helicóptero foguete e o Planeta estrela. */}
                    {GIFT_ART[def.id] ? (
                      <img
                        src={GIFT_ART[def.id]}
                        alt={def.name}
                        loading="lazy"
                        decoding="async"
                        className="h-11 w-11 rounded-lg object-cover"
                      />
                    ) : (
                      <GiftIcon icon={def.icon} color={def.color} size={26} />
                    )}
                    <span className="mt-1 w-full truncate text-center text-[11px] font-semibold text-paper">{def.name}</span>
                  </div>
                );
              })}
            </div>
            <h2 className="mt-6 text-base font-semibold text-paper">Presentes recebidos</h2>
            {gifts.length === 0 ? (
              <p className="mt-2 text-sm text-faint/70">
                Nenhum presente recebido ainda.
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-4 gap-2">
                {gifts.slice(0, 12).map((g, i) => (
                  <div
                    key={`${g.giftId}-${g.at}-${i}`}
                    className="flex flex-col items-center rounded-xl bg-panel p-2 ring-1 ring-paper/10"
                  >
                    {GIFT_ART[g.giftId] ? (
                      <img
                        src={GIFT_ART[g.giftId]}
                        alt={g.giftName}
                        loading="lazy"
                        decoding="async"
                        className="h-12 w-12 rounded-lg object-cover"
                      />
                    ) : (
                      <GiftIcon icon={g.icon} color={g.color} size={28} />
                    )}
                    <span className="mt-1 w-full truncate text-center text-[11px] font-semibold text-paper">
                      {g.giftName}
                    </span>
                    <span className="w-full truncate text-center text-[11px] text-faint/70">
                      de {g.fromName}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* dados travados (só no próprio perfil) */}
            {isMe && (
              <div className="mt-6">
                <p className="mt-4 text-xs font-medium text-faint/70">Cor do avatar</p>
                <div className="mt-2 flex gap-2">
                  {(['#8b5cf6', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#ec4899'] as const).map((c) => (
                    <button
                      key={c}
                      onClick={() => saveMyProfile({ ...me, color: c })}
                      className={`h-9 w-9 rounded-full ring-2 active:scale-90 ${
                        me.color === c ? 'ring-paper' : 'ring-transparent'
                      }`}
                      style={{ background: c }}
                      aria-label={`Cor ${c}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* diálogo: editar o nome de exibição */}
      {editingName && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-6" onClick={() => setEditingName(false)}>
          <div
            className="w-full max-w-sm rounded-3xl bg-panel p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-paper">Editar o nome de exibição</h2>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value.slice(0, 20))}
              maxLength={20}
              autoFocus
              className="mt-4 w-full rounded-xl bg-panel2 px-4 py-3 text-sm font-medium text-paper outline-none ring-1 ring-paper/20 focus:ring-paper/50"
            />
            <p className="mt-1 text-right text-xs text-faint/60">{nameDraft.length}/20</p>
            <div className="mt-4 flex gap-3">
              <button
                onClick={() => setEditingName(false)}
                className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
              >
                CANCELAR
              </button>
              <button
                onClick={confirmName}
                className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
              >
                CONFIRMAR
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-[90] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}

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

      {showAvatarPicker && isMe && (
        <AvatarPicker
          profile={me}
          onProfileChange={(next) => {
            saveMyProfile(next);
            setShowAvatarPicker(false);
          }}
          onClose={() => setShowAvatarPicker(false)}
        />
      )}

      {showPhotoSource && isMe && (
        <PhotoSourceSheet
          profile={person}
          onPickExisting={(url) => {
            saveMyProfile({ ...me, avatarUrl: url });
            setShowPhotoSource(false);
            showToast('Foto de perfil atualizada');
          }}
          onPickGallery={() => {
            setShowPhotoSource(false);
            setShowAvatarPicker(true);
          }}
          onClose={() => setShowPhotoSource(false)}
        />
      )}

      {/* Seletor de TAG (só o UID 1, no próprio perfil): a TAG escolhida
          aparece para todo mundo — no perfil e no chat da sala. */}
      {showTagPicker && isMe && person.uid === '1' && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 px-4 pb-6" onClick={() => setShowTagPicker(false)}>
          <div
            className="w-full max-w-sm rounded-2xl bg-ink p-5 ring-1 ring-paper/15"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-base font-semibold text-paper">Qual TAG mostrar?</p>
            <p className="mt-1 text-sm leading-relaxed text-faint/70">
              Todo mundo vê a TAG que você escolher — no seu perfil e no chat da sala.
              “Nenhuma” esconde só a TAG: o check de verificado continua visível.
            </p>
            <div className="mt-4 space-y-2">
              {DISPLAY_TAG_OPTIONS.map((opt) => {
                const current = person.displayTag ?? 'auto';
                const active = current === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      const displayTag = opt.id === 'auto' ? null : (opt.id as DisplayTagId);
                      saveMyProfile({ ...me, displayTag });
                      setShowTagPicker(false);
                      showToast(
                        opt.id === 'none'
                          ? 'TAG escondida. O check de verificado continua visível.'
                          : opt.id === 'auto'
                            ? 'TAG automática.'
                            : `TAG "${opt.label}" ativada para todo mundo.`,
                      );
                    }}
                    className={`w-full rounded-xl px-4 py-3 text-left text-sm font-medium active:scale-[0.98] ${
                      active ? 'bg-brand text-paper' : 'bg-panel text-paper ring-1 ring-paper/15'
                    }`}
                  >
                    {opt.label}
                    {active ? ' (atual)' : ''}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
