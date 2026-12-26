import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useToast } from '../lib/useToast';
import { GENDER_OPTIONS } from '../lib/types';
import { fetchMyRoom, fetchRooms } from '../lib/roomsApi';
import {
  getBanStatus,
  getMyRoom,
  getPartyStatus,
  listReceivedGiftsOnCloud,
  listVisibleMomentsByUserOnCloud,
  syncProfileFields,
} from '../lib/db';
import type { Contact, MomentPost, ReceivedGift } from '../lib/social';
import {
  WALLET_CHANGED_EVENT,
  deleteOwnMoment,
  followUser,
  getFollowCounts,
  getUserProfile,
  isBlocked,
  isFollower,
  isFollowing,
  isFriend,
  listMomentsResult,
  loadAccessories,
  loadMomentsLocal,
  momentCloudFailureMessage,
  retryPendingMoments,
  loadFamily,
  loadFollows,
  loadReceivedGifts,
  loadWallet,
  recordGiftSent,
  requestDm,
  spendCrystals,
  toggleMomentLike,
  unblockUser,
  unfollowUser,
} from '../lib/social';
import { isPendingDuplicatedInCloud } from '../lib/momentSync';
import { getRemark } from '../lib/remarks';
import { formatLastSeen, isOnline, useFriendPresence } from '../lib/presence';
import { uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { optimizedImageUrl } from '../lib/imageDelivery';
import { PETS, ageFromBirthDate } from '../lib/personality';
import {
  partyPillLabel,
  partyRoomStub,
  requestRoomJoin,
  shouldPollParty,
  type PartyStatus,
} from '../lib/roomPassword';
import { levelFromXp } from '../lib/level';
import { DISPLAY_TAG_OPTIONS, canonicalUid, isAppOwner, profileTagFor, type DisplayTagId } from '../lib/staff';
import { findAccessory, sanitizeFrameForUid } from '../lib/accessories';
import { safeImageUrl } from '../lib/wireGuard';
import { copyTextRobust, profileLink, shareFallbackText, shareText } from '../lib/nativeShell';
import { isSupabaseConfigured } from '../lib/supabase';
import { GIFT_CATALOG, giftLockLevel, isGiftLocked, recordGiftPopularity } from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { sendGiftOnServer } from '../lib/walletServer';
import { claimPendingLuckyReturn, recordLedger, registerLuckyGift } from '../lib/economy';
import { notifyUser } from '../lib/push';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import { RoomCover } from './RoomCover';
import { AdminBadges, SealBadge } from './AdminBadge';
import { FallouStarBadge } from './InvitePanel';
import { CountryFlag } from './CountryFlag';
import ProfileMenu from './ProfileMenu';
import { KebabButton, KebabMenu } from './KebabMenu';
import AvatarPicker from './AvatarPicker';
import PhotoSourceSheet from './PhotoSourceSheet';
import PhotoEditorSheet from './PhotoEditorSheet';
import Pet, { PET_AURAS } from './Pet';
import '../perfil-palco.css';

// Loja de presentes e família carregam ao abrir (toque não parece
// morto: Suspense mostra espera visível). Carteira fica só na aba Eu
// (Gabriel, 2026-12-17) — o perfil não mostra saldo nem abre carteira.
const GiftShopSheet = lazy(() => import('./GiftShopSheet'));
const FamilyPanel = lazy(() =>
  import('./EuPanels').then((m) => ({ default: m.FamilyPanel })),
);

type ProfileTier = 'dono' | 'super' | 'equipe' | 'comum';

function tierForUid(uid: string): ProfileTier {
  const n = canonicalUid(uid);
  if (n === 1) return 'dono';
  if (n === 2 || n === 3) return 'super';
  if (n !== null && n >= 4 && n <= 50) return 'equipe';
  return 'comum';
}

function shownPhoto(url: string | undefined | null): string | undefined {
  return safeImageUrl(url) ?? undefined;
}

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

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Perfil Palco do Pet (base Designer 1, 78 — aprovado por Gabriel em
 * 2026-12-16, com Cartão Quieto e Vitrine Social): palco com o pet
 * oficial grande como marca e presença legível, foto real preenchendo
 * com a moldura em volta sem cobrir o rosto (sem pet duplicado sobre
 * a foto), nome+UID, chips (bandeirinha desenhada, idade/oculta,
 * gênero travado), bio que colapsa sem buraco,
 * ações nomeadas Seguir/Denunciar (próprio: Editar/Compartilhar;
 * carteira só na aba Eu), sala ao vivo com Entrar
 * pelo portão do App (privada não vaza, com senha não mostra
 * ocupantes), nível com progresso dentro, conquistas/momentos,
 * presentes recentes, família se tiver e medalhas mais abaixo, com
 * respiro final, hierarquia UID 1 > 2/3 > staff > comum com selo
 * real do Gemini na faixa e banido todo cinza
 * só com Voltar. Tudo funcional entre aparelhos: seguir, DM real,
 * presente pelo servidor, entrar, editar, compartilhar, família,
 * momentos, denunciar/bloquear — erro sempre visível.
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
  /** Quando presente, "Entrar na sala" usa o portão do App (senha/ban/lista negra). Sem ele, o perfil pede a entrada ao App pelo evento fallou:join-room — o mesmo portão. */
  onJoinRoom?: (room: RoomInfo) => void;
  /** Só para o próprio perfil: chamado quando o dono edita nome, capa, bio ou avatar. */
  onProfileChange?: (p: Profile) => void;
}) {
  const [person, setPerson] = useState<Contact>(contact);
  const [personLoaded, setPersonLoaded] = useState(false);
  const [following, setFollowing] = useState(() => isFollowing(contact.uid));
  const [follower, setFollower] = useState(() => isFollower(contact.uid));
  const [blocked, setBlocked] = useState(() => isBlocked(contact.uid));
  const [followBusy, setFollowBusy] = useState(false);
  const [showMenu, setShowMenu] = useState<false | 'menu' | 'report'>(false);
  const [showOwnMenu, setShowOwnMenu] = useState(false);
  const [remarkTick, setRemarkTick] = useState(0);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [countsError, setCountsError] = useState(false);
  const [friendsCount, setFriendsCount] = useState<number | null>(null);
  const [moments, setMoments] = useState<MomentPost[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [momentsError, setMomentsError] = useState(false);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  // "Estou em festa" (ponte 093): vem do servidor, só para quem
  // segue a pessoa; sala trancada não vaza nome/dono aqui.
  const [party, setParty] = useState<PartyStatus | null>(null);
  // Busca da sala: só afirma "não tem sala" depois de procurar de
  // verdade (check-up 2026-12-16, item 59); falha vira texto honesto.
  const [roomCheck, setRoomCheck] = useState<'loading' | 'done' | 'error'>('loading');
  const [gifts, setGifts] = useState<ReceivedGift[]>([]);
  const [giftsState, setGiftsState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [showAllGifts, setShowAllGifts] = useState(false);
  const [subTab, setSubTab] = useState<'profile' | 'moments'>('profile');
  const [confirmDeleteMoment, setConfirmDeleteMoment] = useState<string | null>(null);
  const [coverIdx, setCoverIdx] = useState(0);
  const [editingCover, setEditingCover] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  // Prévia imediata da foto escolhida (object URL local) + erro fixo
  // na tela: escolher a capa nunca mais parece travado em
  // "Enviando..." sem mudar nada (Gabriel, 2026-12-17).
  const [coverPreview, setCoverPreview] = useState('');
  const [coverError, setCoverError] = useState('');
  const [editingCoverFile, setEditingCoverFile] = useState<File | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState('');
  const [bioExpanded, setBioExpanded] = useState(false);
  const [showAvatarPicker, setShowAvatarPicker] = useState(false);
  const [avatarAutoOpen, setAvatarAutoOpen] = useState<'gallery' | 'camera' | undefined>(undefined);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [showPhotoSource, setShowPhotoSource] = useState(false);
  const [showGiftShop, setShowGiftShop] = useState(false);
  const [showFamily, setShowFamily] = useState(false);
  const [walletTick, setWalletTick] = useState(0);
  const [banned, setBanned] = useState<boolean>(
    () => Boolean((contact as Contact & { banned?: boolean }).banned) && !isAppOwner(contact.uid),
  );
  // Toast profissional global (2026-12-19): sem pílula/timer locais;
  // cada chamada classifica o tipo pelo contexto (success/error/
  // warning/info). Erro honesto e textos preservados.
  const [, showToast] = useToast();
  // Voltar: fecha modal interno primeiro; sem modal, volta do perfil.
  useBackClose(true, onBack, BACK_PRIORITY.screen, 'perfil');
  useBackClose(editingName, () => setEditingName(false), BACK_PRIORITY.modal, 'editar-nome');
  useBackClose(showTagPicker, () => setShowTagPicker(false), BACK_PRIORITY.sheet, 'tags');
  useBackClose(
    !!confirmDeleteMoment,
    () => setConfirmDeleteMoment(null),
    BACK_PRIORITY.modal,
    'confirmar-apagar-momento',
  );
  const fileRef = useRef<HTMLInputElement | null>(null);
  const editRef = useRef<HTMLDivElement | null>(null);
  const isMe = contact.uid === me.uid;
  const tier = tierForUid(person.uid);
  // B17 (lote 5): edição local feita nesta abertura não é sobrescrita
  // pela resposta tardia da abertura; capa/me relidos ao fim do upload.
  const dirtyRef = useRef(false);
  const coversRef = useRef<string[]>([]);
  const meRef = useRef(me);
  meRef.current = me;

  // Presença: amigos (follow mútuo) como antes; dono e Super Admin
  // têm presença pública no palco ("Dono online agora" — modelo
  // aprovado). Comum que não é amigo não gera nem a consulta.
  const isFriendView = !isMe && following && follower;
  const presenceEnabled = isFriendView || tier === 'dono' || tier === 'super';
  const presence = useFriendPresence(contact.uid, presenceEnabled && !banned);
  // last_seen_at que já veio com o perfil da nuvem vale até a
  // consulta de presença responder (sem piscar "offline").
  const effectiveLastSeen =
    presence.lastSeenAt ?? (person as Contact & { lastSeenAt?: number }).lastSeenAt ?? null;
  const presenceOnline = isOnline(effectiveLastSeen, presence.now);

  const loadGifts = useCallback(async () => {
    setGiftsState('loading');
    try {
      const cloud = await listReceivedGiftsOnCloud(contact.uid);
      if (cloud === null) {
        // Sem nuvem: no próprio perfil o espelho local é a fonte;
        // no de outra pessoa, falha é erro visível, nunca "zero".
        if (isMe) {
          setGifts(loadReceivedGifts());
          setGiftsState('ok');
        } else if (isSupabaseConfigured()) {
          setGiftsState('error');
        } else {
          setGifts([]);
          setGiftsState('ok');
        }
        return;
      }
      const mapped: ReceivedGift[] = cloud.map((g) => {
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
      setGiftsState('ok');
    } catch {
      setGiftsState(isMe ? 'ok' : 'error');
      if (isMe) setGifts(loadReceivedGifts());
    }
  }, [contact.uid, isMe]);

  const loadRoom = useCallback(async () => {
    setRoomCheck('loading');
    try {
      const cloud = (await getMyRoom(contact.uid)) ?? (isMe ? await fetchMyRoom(contact.uid) : null);
      if (cloud) {
        // Sala privada de outra pessoa não vaza pelo perfil: nem
        // nome, nem código, nem ocupantes (só dono e UID 1 veem).
        if (cloud.isPrivate && !isMe && !isAppOwner(meRef.current.uid)) {
          setRoom(null);
          setRoomCheck('done');
          return;
        }
        setRoom(cloud);
        setRoomCheck('done');
        return;
      }
      const all = await fetchRooms();
      const found = all.find((r) => r.hostUid === contact.uid && !r.isPrivate) ?? null;
      setRoom(found);
      setRoomCheck(!found && typeof navigator !== 'undefined' && !navigator.onLine ? 'error' : 'done');
    } catch {
      setRoomCheck('error');
    }
  }, [contact.uid, isMe]);

  const refreshSocial = useCallback(async () => {
    const [p, c] = await Promise.all([
      getUserProfile(contact.uid).catch(() => null),
      // Contagens de seguidores/seguindo só no próprio perfil: no
      // alheio elas não aparecem, então nem são buscadas.
      isMe
        ? getFollowCounts(contact.uid, meRef.current.uid).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (p && !dirtyRef.current) {
      setPerson(p);
      const cloudBanned = Boolean((p as Contact & { banned?: boolean }).banned);
      if (cloudBanned && !isAppOwner(contact.uid)) setBanned(true);
    }
    setPersonLoaded(true);
    if (c) {
      setCounts(c);
      setCountsError(false);
    } else if (isMe) {
      setCountsError(true);
    }
    setFollowing(isFollowing(contact.uid));
    setFollower(isFollower(contact.uid));
    setBlocked(isBlocked(contact.uid));
    if (isMe) {
      const follows = loadFollows();
      setFriendsCount(follows.following.filter((x) => isFriend(x.uid)).length);
    }
  }, [contact.uid, isMe]);

  useEffect(() => {
    let alive = true;
    void refreshSocial();
    // Banimento conferido no servidor ao abrir (o contato em cache
    // pode estar velho); UID 1 nunca está banido (getBanStatus).
    if (!isMe) {
      void getBanStatus(contact.uid)
        .then((ban) => {
          if (alive && ban) setBanned(true);
        })
        .catch(() => undefined);
    }
    // Momentos DESTA pessoa por consulta própria (S8), não a janela do feed.
    void (async () => {
      const mine = await listVisibleMomentsByUserOnCloud(contact.uid).catch(() => null);
      if (!alive) return;
      if (mine) {
        // Meu pendente só-local aparece no meu perfil com selo/retry,
        // mesmo com a consulta da nuvem funcionando (ele ainda não está lá).
        const pendingMine = contact.uid === me.uid
          ? loadMomentsLocal().filter((m) => m.uid === me.uid && m.kind !== 'story'
              && (m.cloudSaved === false || (m.cloudSaved === undefined && m.id.startsWith('local-'))) && !m.hidden
              // Já pousou na nuvem (UUID/candidato único): a cópia da
              // nuvem representa o post; pendente não duplica no perfil.
              && !isPendingDuplicatedInCloud(m, mine))
          : [];
        const merged = new Map<string, MomentPost>();
        for (const m of [...pendingMine, ...mine]) merged.set(m.id, m);
        setMoments([...merged.values()].sort((a, b) => b.at - a.at));
        setLoaded(true);
        return;
      }
      const result = await listMomentsResult(me.uid).catch(() => null);
      if (!alive) return;
      if (!result) {
        setMomentsError(true);
      } else {
        setMoments(result.posts.filter((m) => m.uid === contact.uid));
        if (!result.cloudOk || isSupabaseConfigured()) setMomentsError(true);
      }
      setLoaded(true);
    })();
    void loadGifts(); void loadRoom();
    const loadParty = () => {
      // Poll pausa com a aba oculta; voltar relê na hora (onVisible).
      if (!shouldPollParty(document.hidden)) return;
      void getPartyStatus(contact.uid)
        .then((st) => { if (alive) setParty(st); })
        .catch(() => undefined);
    };
    loadParty();
    const partyTimer = window.setInterval(loadParty, 30_000);
    // Sem precisar recarregar: voltar para a aba relê perfil,
    // contagens, presentes e sala; nível acompanha o evento da carteira.
    const onVisible = () => {
      if (!document.hidden) {
        void refreshSocial();
        void loadGifts(); void loadRoom(); loadParty();
      }
    };
    const onWallet = () => setWalletTick((t) => t + 1);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(WALLET_CHANGED_EVENT, onWallet);
    return () => {
      alive = false;
      window.clearInterval(partyTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(WALLET_CHANGED_EVENT, onWallet);
    };
    // só na abertura do perfil
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const level = levelFromXp(person.xp ?? 0);
  const xpKnown = person.xp !== undefined || personLoaded;
  // Riqueza = presentes ENVIADOS (só sei a minha, da minha carteira);
  // Carisma = presentes RECEBIDOS (derivado abaixo, dos presentes
  // carregados). Rótulos separados no próprio e no alheio; a Riqueza
  // de outra pessoa não é inventada — aparece como "—".
  const wallet = useMemo(() => loadWallet(), [walletTick]);
  const wealth = isMe ? levelFromXp(wallet.totalGiftSpent) : null;
  // País e pet do próprio perfil vêm do cadastro (me) se o contato/
  // nuvem vier sem eles — bandeirinha e rótulo do pet não somem.
  const shownCountry = person.country ?? (isMe ? me.country : undefined);
  const shownPetId = person.petId ?? (isMe ? me.petId : undefined);
  const covers = (person.coverPhotos ?? []).map((u) => safeImageUrl(u)).filter((u): u is string => Boolean(u));
  coversRef.current = covers;
  const cover = covers.length > 0 ? covers[Math.min(coverIdx, covers.length - 1)] : null;
  const shownAge = isMe
    ? (ageFromBirthDate(me.birthDate) ?? me.age ?? null)
    : (person.hideAge ? null : (person.age ?? null));
  const ageHidden = !isMe && person.hideAge === true;
  const genderLabel = GENDER_OPTIONS.find((g) => g.value === person.gender)?.label;
  const petDef = PETS.find((p) => p.id === shownPetId);
  const displayName = (getRemark(contact.uid) ?? person.name).trim() || 'Usuário';
  // Família ainda é só local (loadFamily, neste aparelho): não há
  // fonte na nuvem para a família de outra pessoa. No perfil alheio
  // ela não aparece — nada de nome inventado/sem fonte.
  const family = isMe ? loadFamily() : null;

  // Moldura exibida conferida (C1): Oficial só no UID 1, Constelação
  // do baú só a do pet da pessoa, vencida não aparece.
  const myAccessories = isMe ? loadAccessories() : null;
  const myFrameId = myAccessories?.equipped['frame'];
  const shownFrameId = isMe
    ? sanitizeFrameForUid(me.uid, myFrameId, {
        petId: me.petId,
        expiresAt: myFrameId ? myAccessories?.expires?.[`frame:${myFrameId}`] : undefined,
      })
    : sanitizeFrameForUid(person.uid, person.frameId, { petId: person.petId });
  const panelFrame =
    shownFrameId === 'frame-selo-oficial' || shownFrameId === 'frame-constelacao'
      ? findAccessory('frame', shownFrameId)
      : null;

  const saveMyProfile = (next: Profile, successToast?: string) => {
    dirtyRef.current = true;
    setPerson((cur) => ({ ...cur, ...next, uid: cur.uid }));
    onProfileChange?.(next);
    void syncProfileFields(next).then((synced) => {
      if (synced.ok) {
        if (successToast) showToast(successToast, { kind: 'success' });
      } else {
        showToast(`Salvo neste aparelho, mas ainda não vale para todo mundo: ${synced.error}`, { kind: 'warning' });
      }
    }).catch(() => showToast('Salvo neste aparelho, mas ainda não vale para todo mundo. Tente de novo.', { kind: 'warning' }));
  };

  const toggleFollow = async () => {
    if (followBusy) return;
    setFollowBusy(true);
    try {
      if (following) {
        await unfollowUser(person.uid, me.uid);
        setFollowing(false);
        setCounts((c) => (c ? { ...c, followers: Math.max(0, c.followers - 1) } : c));
        showToast(`Você deixou de seguir ${person.name}.`, { kind: 'info' });
      } else {
        await followUser(person, me.uid);
        setFollowing(true);
        setCounts((c) => (c ? { ...c, followers: c.followers + 1 } : c));
        showToast(follower ? `Agora vocês são amigos, ${person.name} e você.` : `Você está seguindo ${person.name}.`, { kind: 'success' });
      }
      onFollowChange();
    } catch {
      showToast('Não consegui atualizar agora. Confira a internet e tente de novo.', { kind: 'error' });
    } finally {
      setFollowBusy(false);
    }
  };

  const doUnblock = async () => {
    try {
      await unblockUser(person.uid, me.uid);
      setBlocked(false);
      onBlockChange?.(person.uid);
      showToast(`${person.name} desbloqueado.`, { kind: 'success' });
    } catch {
      showToast('Não consegui desbloquear agora. Confira a internet e tente de novo.', { kind: 'error' });
    }
  };

  const shareProfile = async () => {
    // Link https do host com ?perfil=UID: volta para dentro do APK
    // (App Link) e abre este perfil; sem o aplicativo, abre no
    // navegador no mesmo perfil. Reserva: copiar texto + link.
    const text = `Conheça ${person.name} no Fallou Chat Voice! UID: ${person.uid}`;
    const url = profileLink(person.uid);
    const outcome = await shareText({ title: 'Fallou Chat Voice', text, url });
    if (outcome === 'shared' || outcome === 'cancelled') return;
    const ok = await copyTextRobust(shareFallbackText(text, url));
    showToast(ok ? 'Perfil copiado para compartilhar.' : 'Não consegui compartilhar agora. Tente de novo.', { kind: ok ? 'success' : 'error' });
  };

  // Entrada pela pill ou pelo cartão da sala: handler do App
  // quando a superfície passa; senão evento com ack para o App;
  // sem ack, fallback visível (copia código + aviso). Nunca
  // fantasma em Mensagens/Momentos/FollowList/RoomView/deep-link.
  const requestJoin = (target: RoomInfo) => {
    void requestRoomJoin(target, {
      onJoinRoom,
      dispatch: (r) =>
        window.dispatchEvent(new CustomEvent('fallou:join-room', { detail: { room: r } })),
      // requestRoomJoin chama waitAck ANTES do dispatch: o ack
      // do App é síncrono e se perdia se o listener registrasse
      // depois. Ack resolve na hora; sem ack em 350 ms, fallback.
      waitAck: () =>
        new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            window.removeEventListener('fallou:join-room-ack', ack);
            window.clearTimeout(timer);
            resolve(value);
          };
          const ack = () => finish(true);
          const timer = window.setTimeout(() => finish(false), 350);
          window.addEventListener('fallou:join-room-ack', ack, { once: true });
        }),
      copyCode: copyText,
      notify: (message) => showToast(message, { kind: 'info' }),
    });
  };

  const joinParty = () => {
    if (!party) return;
    if (!party.canEnter && !isMe && !isAppOwner(me.uid)) {
      showToast('Você não pode entrar nesta sala agora.', { kind: 'warning' });
      return;
    }
    const stub = partyRoomStub(party, {
      meUid: me.uid,
      targetUid: contact.uid,
      myRoomCode: room?.code ?? null,
    });
    if (!stub) return;
    requestJoin(stub);
  };

  const joinRoom = () => {
    if (!room) return;
    requestJoin(room);
  };

  /**
   * Presentear pelo perfil: mesmo caminho do servidor da sala
   * (gift_send_server valida preço, debita e registra numa
   * transação; a pessoa vê no perfil dela em qualquer aparelho e
   * recebe push). Sem sala, sem animação de palco — o presente
   * chega registrado. Mochila só dentro da sala (lá a animação
   * roda para a pessoa); aqui nada é consumido em silêncio.
   */
  const sendGiftFromProfile = async (
    giftId: string,
    qty: number,
    fromBag: boolean,
  ): Promise<{ ok: boolean; uncertain?: boolean; message?: string }> => {
    const gift = GIFT_CATALOG.find((g) => g.id === giftId);
    if (!gift) return { ok: false, message: 'Presente não encontrado — nada foi debitado.' };
    if (fromBag) {
      return {
        ok: false,
        message: 'Presente da mochila só pode ser enviado dentro da sala, para a pessoa ver a animação. Nada foi consumido.',
      };
    }
    if (isGiftLocked(gift, levelFromXp(loadWallet().totalGiftSpent).level)) {
      return {
        ok: false,
        message: `Presente exclusivo: libera na Aristocracia nível ${giftLockLevel(gift)}. Nada foi debitado.`,
      };
    }
    const count = Math.max(1, Math.min(100, Math.floor(qty) || 1));
    const total = gift.price * count;
    if (loadWallet().crystals < total) {
      return { ok: false, message: 'Cristais insuficientes — recarregue na carteira para mandar esse presente.' };
    }
    const sent = await sendGiftOnServer(me.uid, {
      giftId: gift.id,
      qty: count,
      toUids: [person.uid],
      expectedTotal: total,
    });
    if (sent.status === 'insufficient') {
      return { ok: false, message: 'Cristais insuficientes — recarregue na carteira para mandar esse presente.' };
    }
    if (sent.status === 'failed') {
      return { ok: false, uncertain: sent.uncertain === true, message: sent.message };
    }
    let luckyPaid = 0;
    let luckyPending = 0;
    if (sent.status === 'server') {
      luckyPaid = sent.proof.luckyPaid;
      luckyPending = sent.proof.luckyPending;
      if (luckyPaid > 0) recordLedger('crystal', luckyPaid, `Retorno fixo Lucky: ${gift.name}`);
    } else {
      // Sem nuvem/migração: débito local honesto, sem fingir que
      // chegou em outro aparelho.
      if (!spendCrystals(total, `Presente: ${gift.name}`)) {
        return { ok: false, message: 'Cristais insuficientes — nada foi debitado.' };
      }
      if (gift.lucky) {
        const pendingPaid = claimPendingLuckyReturn(me.uid);
        if (pendingPaid > 0) recordLedger('crystal', pendingPaid, 'Retorno Lucky pendente');
        const ret = registerLuckyGift(me.uid, gift.id, gift.price, count);
        luckyPaid = pendingPaid + ret.paid;
        luckyPending = ret.pending;
        if (ret.paid > 0) recordLedger('crystal', ret.paid, `Retorno fixo Lucky: ${gift.name}`);
      }
    }
    recordGiftSent(total);
    recordGiftPopularity(me.uid, gift.id, count);
    setWalletTick((t) => t + 1);
    void notifyUser(person.uid, me.uid, 'gift', {
      actorName: me.name,
      giftName: gift.name,
      count,
    });
    showToast(
      sent.status === 'server'
        ? `${count > 1 ? `${count}× ` : ''}${gift.name} enviado para ${person.name}!`
        : `${gift.name} enviado neste aparelho. Sem nuvem agora, ${person.name} não recebe em outro aparelho.`,
      { kind: sent.status === 'server' ? 'success' : 'warning' },
    );
    if (luckyPaid > 0) {
      window.setTimeout(() => showToast(`Surpresa! Retorno Lucky de +${luckyPaid.toLocaleString('pt-BR')} cristais!`, { kind: 'success' }), 1200);
    } else if (luckyPending > 0) {
      window.setTimeout(() => showToast('Retorno Lucky guardado para amanhã pelo teto diário.', { kind: 'info' }), 1200);
    }
    return { ok: true };
  };

  const like = async (m: MomentPost) => {
    try {
      const next = await toggleMomentLike(m, me.uid);
      setMoments((cur) => cur.map((x) => (x.id === m.id ? next : x)));
    } catch {
      showToast('Não consegui curtir agora. Tente de novo.', { kind: 'error' });
    }
  };

  const deleteMoment = async (m: MomentPost) => {
    setConfirmDeleteMoment(null);
    const { cloudDeleted } = await deleteOwnMoment(m, me.uid).catch(() => ({ cloudDeleted: false }));
    setMoments((cur) => cur.filter((x) => x.id !== m.id));
    showToast(
      cloudDeleted
        ? 'Momento apagado.'
        : 'Momento apagado neste aparelho. A exclusão ainda não foi confirmada para todo mundo.',
      { kind: cloudDeleted ? 'success' : 'warning' },
    );
  };

  const retryMoment = async (m: MomentPost): Promise<boolean> => {
    const r = await retryPendingMoments(
      { uid: me.uid, name: me.name, color: me.color, avatarUrl: me.avatarUrl },
      { onlyId: m.id },
    ).catch(() => null);
    if (r && (r.sent > 0 || r.adopted > 0)) {
      setMoments((cur) => cur.map((x) => (x.id === m.id ? { ...x, cloudSaved: true } : x)));
      showToast('Momento confirmado na nuvem.', { kind: 'success' });
      return true;
    } else {
      showToast(momentCloudFailureMessage(r?.lastKind ?? m.cloudErrorKind ?? 'unknown', 'Momento'), {
        kind: 'error',
        action: { label: 'Tentar de novo', onAction: () => retryMoment(m) },
        reannounceOnDedupe: true,
      });
      return false;
    }
  };

  const confirmName = () => {
    const name = nameDraft.trim();
    if (name.length < 2) {
      showToast('O nome precisa de ao menos 2 letras.', { kind: 'warning' });
      return;
    }
    if (name.length > 20) {
      showToast('O nome tem no máximo 20 letras.', { kind: 'warning' });
      return;
    }
    saveMyProfile({ ...me, name }, 'Nome atualizado');
    setEditingName(false);
  };

  const confirmBio = () => {
    saveMyProfile({ ...me, bio: bioDraft.trim().slice(0, 140) || undefined }, 'Assinatura atualizada');
    setEditingBio(false);
  };

  const onCoverFile = async (file: File | undefined) => {
    if (!file || !isMe || uploadingCover) return;
    if (covers.length >= 3) {
      setCoverError('No máximo 3 fotos de capa. Remova uma para trocar.');
      showToast('No máximo 3 fotos de capa.', { kind: 'warning' });
      return;
    }
    // Prévia na hora, no palco e na miniatura, antes de qualquer
    // rede: a pessoa vê a foto que escolheu enquanto sobe.
    let preview = '';
    try {
      preview = URL.createObjectURL(file);
    } catch {
      preview = '';
    }
    setCoverPreview(preview);
    setCoverError('');
    setUploadingCover(true);
    try {
      const result = await uploadImageDetailed(file, 'cover').catch(
        () => ({ ok: false as const, reason: 'network' as const, detail: undefined }),
      );
      if (!result.ok) {
        const message = uploadFailureMessage(result.reason, result.detail);
        setCoverError(`${message} Toque em Adicionar para tentar de novo.`);
        showToast(message, { kind: 'error' });
        return;
      }
      const safeCover = safeImageUrl(result.url);
      if (!safeCover) {
        const message = 'Não consegui validar a foto de capa enviada. Tente outra foto.';
        setCoverError(message);
        showToast(message, { kind: 'error' });
        return;
      }
      const current = coversRef.current;
      if (current.length >= 3) {
        setCoverError('No máximo 3 fotos de capa. Remova uma para trocar.');
        showToast('No máximo 3 fotos de capa.', { kind: 'warning' });
        return;
      }
      const next = [...current, safeCover];
      saveMyProfile({ ...meRef.current, coverPhotos: next }, 'Foto de capa adicionada');
      setCoverIdx(next.length - 1);
    } catch {
      const message = 'Não consegui trocar a foto de capa agora. Toque em Adicionar para tentar de novo.';
      setCoverError(message);
      showToast(message, { kind: 'error' });
    } finally {
      // Aconteça o que acontecer, o botão sai do "Enviando...".
      setUploadingCover(false);
      setCoverPreview('');
      if (preview) URL.revokeObjectURL(preview);
    }
  };

  const removeCover = (idx: number) => {
    const next = covers.filter((_, i) => i !== idx);
    saveMyProfile({ ...me, coverPhotos: next });
    setCoverIdx(0);
    setCoverError('');
  };

  /* ---------- derivados honestos (só dado real, nada inventado) ---------- */

  const roomLive = Boolean(room && (room.participants ?? 0) > 0 && !room.isPrivate && !room.hasPassword);
  const presenceView: { text: string; dot: string } | null = (() => {
    if (banned) return null;
    if (isMe) return { text: 'Você está online agora', dot: 'perfil-presenca-online' };
    if (tier === 'dono' && presenceOnline) return { text: 'Dono online agora', dot: 'perfil-presenca-dono' };
    if (tier === 'super' && presenceOnline) return { text: 'Super Admin online', dot: 'perfil-presenca-online' };
    if (roomLive) return { text: 'Em sala agora', dot: 'perfil-presenca-sala' };
    if (isFriendView) {
      const text = formatLastSeen(effectiveLastSeen, presence.now);
      if (text) {
        return {
          text: text === 'online' ? 'Online agora' : `Visto ${text.replace(/^visto /, '')}`,
          dot: presenceOnline ? 'perfil-presenca-online' : 'perfil-presenca-off',
        };
      }
    }
    return null;
  })();

  // Medalhas só merecidas, derivadas de dado público real.
  const medals: { name: string; icon: 'home' | 'medal' | 'image' | 'gift' | 'users' | 'star' }[] = [];
  if (room) medals.push({ name: 'Dono de sala', icon: 'home' });
  if (level.level >= 10) medals.push({ name: 'Nível 10', icon: 'medal' });
  else if (level.level >= 5) medals.push({ name: 'Nível 5', icon: 'medal' });
  if (moments.length > 0) medals.push({ name: 'Primeiro Momento', icon: 'image' });
  if (gifts.length > 0) medals.push({ name: 'Recebeu presentes', icon: 'gift' });
  if (isMe && wallet.totalGiftSpent > 0) medals.push({ name: 'Primeiro presente enviado', icon: 'gift' });
  if (isMe && friendsCount !== null && friendsCount > 0) medals.push({ name: 'Amigo de verdade', icon: 'users' });
  if (following && follower) medals.push({ name: 'Vocês são amigos', icon: 'users' });

  // Conquistas oficiais do painel/servidor, separadas de medalha.
  const official: { title: string; desc: string }[] = [];
  if (tier === 'dono') {
    official.push(
      { title: 'Moldura Oficial', desc: 'Só do UID 1 — louros do dono, ninguém compra nem recebe.' },
      { title: 'Chat oficial', desc: 'Fallou Oficial — as transmissões do dono chegam para todo mundo.' },
      { title: 'Distribuir cristais', desc: 'Só o UID 1 distribui cristais e envia a Moldura Oficial.' },
    );
  } else if (tier === 'super') {
    official.push({
      title: 'Painel completo',
      desc: 'Concedido pelo Fallou: painel completo (UID 2/3), igual ao dono — exceto distribuir cristais e enviar a Moldura Oficial.',
    });
  } else if (tier === 'equipe') {
    official.push({
      title: 'Equipe Fallou',
      desc: 'Concedido pelo Fallou: equipe (UID 4–50) — só remove foto e Momentos fora das regras.',
    });
  }
  if (panelFrame && tier !== 'dono') {
    official.push({
      title: 'Moldura única concedida',
      desc: `Concedida pelo painel do Fallou: ${panelFrame.name}. Não está à venda.`,
    });
  }
  const starActive = (person.starUntil ?? 0) > Date.now();
  if (starActive) {
    official.push({
      title: 'Fallou Star',
      desc: `Conquistado no Convide e Ganhe, ativo até ${new Date(person.starUntil as number).toLocaleDateString('pt-BR')}.`,
    });
  }

  // Presentes recebidos agregados: pintados, nomeados, com contagem
  // e total — presente não recebido nunca aparece (nada de ×0).
  const giftAgg = useMemo(() => {
    const map = new Map<string, { giftId: string; name: string; icon: string; color: string; count: number; total: number }>();
    for (const g of gifts) {
      const cur = map.get(g.giftId) ?? { giftId: g.giftId, name: g.giftName, icon: g.icon, color: g.color, count: 0, total: 0 };
      cur.count += 1;
      cur.total += g.price;
      map.set(g.giftId, cur);
    }
    return [...map.values()].sort((a, b) => b.total - a.total || b.count - a.count);
  }, [gifts]);
  const giftsTotal = giftAgg.reduce((a, g) => a + g.total, 0);
  // Presentes recebidos recentes: os últimos de verdade, do mais
  // novo para o mais antigo (Gabriel, 2026-12-17).
  const recentGifts = useMemo(() => [...gifts].sort((a, b) => b.at - a.at), [gifts]);
  // Carisma: nível pelo valor dos presentes recebidos já carregados
  // (mesma escala da Riqueza). Limite honesto: a lista carregada tem
  // teto (nuvem: últimos 50; próprio: espelho local + nuvem), então
  // com 50+ o total é o dos presentes mostrados, dito na tela.
  // Carregando/erro: null → "Carisma —", nunca nível inventado.
  const charisma = giftsState === 'ok' ? levelFromXp(giftsTotal) : null;

  // CP (combinado A, mesma regra da aba Eu): quem mais enviou
  // presentes para mim, somado dos presentes recebidos já carregados.
  // Só no próprio perfil; carregando/erro/sem presente → "CP —",
  // nunca nome inventado.
  const cp = (() => {
    if (!isMe || giftsState !== 'ok') return null;
    const totals = new Map<string, { name: string; total: number }>();
    for (const g of gifts) {
      if (!g.fromName) continue;
      const cur = totals.get(g.fromName) ?? { name: g.fromName, total: 0 };
      cur.total += g.price;
      totals.set(g.fromName, cur);
    }
    let best: { name: string; total: number } | null = null;
    for (const v of totals.values()) if (!best || v.total > best.total) best = v;
    return best;
  })();

  // Novato: primeiros passos honestos pelo que já é verdade — só no
  // próprio perfil (guia de quem chegou, não vitrine do alheio).
  const isNovato =
    isMe &&
    tier === 'comum' &&
    level.level <= 2 &&
    (person.createdAt === undefined || Date.now() - person.createdAt < 45 * 864e5);
  const firstSteps = [
    { label: 'Foto e pet no perfil', done: Boolean(person.avatarUrl && shownPetId) },
    { label: 'Publicar um Momento', done: moments.length > 0 },
    { label: 'Receber um presente ou um seguidor', done: gifts.length > 0 || (counts?.followers ?? 0) > 0 },
  ];
  const stepsDone = firstSteps.filter((s) => s.done).length;

  const staffTag = profileTagFor(person.uid, person.uid === '1' ? person.displayTag : null);
  const canPickTag = isMe && person.uid === '1';

  /* ---------- banido/oculto: todo cinza, só Voltar ---------- */
  if (banned && !isMe) {
    return (
      <div className="perfil-rolagem fixed inset-0 z-[60] overflow-y-auto bg-ink" data-testid="userprofile-banned">
        <header className="sticky top-0 z-10 border-b border-paper/10 bg-ink/95 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
            <button
              onClick={onBack}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              aria-label="Voltar"
              data-testid="userprofile-back"
            >
              <Icon name="chevronLeft" size={20} />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">Perfil</h1>
          </div>
        </header>
        <main className="mx-auto max-w-3xl px-4 pt-10 text-center">
          <div className="perfil-banido mx-auto flex flex-col items-center">
            {person.petId ? (
              <Pet size={104} petId={person.petId} accessoryIds={[]} />
            ) : (
              <span className="flex h-24 w-24 items-center justify-center rounded-full bg-panel text-3xl font-bold text-faint ring-1 ring-paper/15">
                {(person.name.trim().charAt(0) || 'F').toUpperCase()}
              </span>
            )}
          </div>
          <p className="mt-5 text-xl font-bold text-paper">Perfil indisponível</p>
          <p className="mt-1 text-sm text-faint/80">
            UID: <span className="font-bold text-paper">{person.uid}</span>
          </p>
          <div className="perfil-cartao mx-auto mt-6 max-w-sm p-4 text-left">
            <p className="flex items-center gap-2 font-semibold text-paper">
              <Icon name="shield" size={18} className="text-faint" />
              Conta suspensa
            </p>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">
              Este perfil não está disponível. Foto, bio, presentes, família e momentos ficam ocultos.
            </p>
          </div>
          <button
            onClick={onBack}
            className="mx-auto mt-6 flex min-h-[48px] w-full max-w-sm items-center justify-center rounded-xl bg-paper/10 px-4 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
          >
            Voltar
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="perfil-rolagem fixed inset-0 z-[60] overflow-y-auto bg-ink">
      <header className="sticky top-0 z-20 border-b border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2">
          <button
            onClick={onBack}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Voltar"
            data-testid="userprofile-back"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-paper">Perfil</h1>
          {/* Kebab (3 pontinhos) nos dois perfis. No próprio ele
              substitui o compartilhar do topo (duplicado com o botão
              nomeado); no alheio abre relação/apelido/compartilhar/
              segurança — nunca denunciar/bloquear o UID 1. */}
          {isMe ? (
            <KebabButton
              label="Opções do meu perfil: editar, compartilhar ou copiar UID"
              expanded={showOwnMenu}
              controlsId="menu-perfil-proprio"
              onClick={() => setShowOwnMenu(true)}
              testId="userprofile-own-menu-btn"
            />
          ) : (
            <KebabButton
              label={
                tier === 'dono'
                  ? following
                    ? 'Opções do perfil do dono: deixar de seguir, apelido, compartilhar ou copiar UID'
                    : 'Opções do perfil do dono: apelido, compartilhar ou copiar UID'
                  : following
                    ? 'Opções do perfil: deixar de seguir, apelido, compartilhar, copiar UID, denunciar ou bloquear'
                    : 'Opções do perfil: apelido, compartilhar, copiar UID, denunciar ou bloquear'
              }
              expanded={showMenu !== false}
              controlsId="menu-perfil"
              onClick={() => setShowMenu('menu')}
              testId="userprofile-menu-btn"
            />
          )}
        </div>
      </header>

      <main className="relative mx-auto max-w-3xl px-4 pt-3">
        {/* ---------- Palco do Pet ---------- */}
        <section
          className={`perfil-palco ${tier === 'dono' ? 'perfil-palco-dono' : ''} px-4 pb-4 pt-5`}
          data-testid="userprofile-stage"
        >
          {((isMe && coverPreview) || cover) && (
            <img
              src={(isMe && coverPreview) || optimizedImageUrl(safeImageUrl(cover as string))}
              alt=""
              aria-hidden
              onError={() => coverPreview && setCoverPreview('')}
              className="perfil-palco-capa"
              data-testid="userprofile-cover-blur"
            />
          )}
          {((isMe && coverPreview) || cover) && <span className="perfil-palco-veu" aria-hidden />}
          <div className="relative flex items-end justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-col items-center">
              <button
                onClick={() => isMe && setShowPhotoSource(true)}
                disabled={!isMe}
                className="relative shrink-0 rounded-full active:scale-95 disabled:opacity-100"
                aria-label={isMe ? 'Trocar foto do perfil' : undefined}
                data-testid="userprofile-photo-btn"
              >
                {/* Foto real preenchendo, moldura em volta sem cobrir
                    o rosto; nenhum pet duplicado sobre a foto. */}
                <AvatarBadge
                  name={person.name}
                  color={person.color}
                  size={104}
                  fontSize={42}
                  imageUrl={shownPhoto(person.avatarUrl)}
                  frameId={shownFrameId}
                  ownerUid={person.uid}
                />
                {isMe && (
                  <span
                    aria-hidden
                    className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-brand text-paper ring-2 ring-ink"
                  >
                    <Icon name="camera" size={15} />
                  </span>
                )}
              </button>
              {presenceView && (
                <p
                  className="mt-3 inline-flex min-h-[32px] items-center gap-2 whitespace-nowrap rounded-full bg-ink/70 px-3 py-1 text-[11px] font-semibold text-paper ring-1 ring-paper/20"
                  data-testid="userprofile-presence"
                >
                  <span className={`perfil-presenca-ponto ${presenceView.dot}`} aria-hidden />
                  {presenceView.text}
                </p>
              )}
            </div>
            {petDef && (
              <div className="flex shrink-0 flex-col items-center" data-testid="userprofile-pet">
                <Pet
                  size={104}
                  fullBody
                  petId={isMe ? undefined : (person.petDisplayId ?? person.petId)}
                  accessoryIds={isMe ? undefined : (person.petEquipped ?? [])}
                  aura={person.petAura ? PET_AURAS[person.petAura] : undefined}
                />
                <p className="mt-1 inline-flex min-h-[30px] items-center gap-1.5 rounded-full bg-ink/70 px-3 py-1 text-xs font-semibold text-paper ring-1 ring-paper/20">
                  <Icon name="paw" size={13} />
                  Pet {petDef.name}
                </p>
              </div>
            )}
          </div>
          {(covers.length > 1 || isMe) && (
            <div className="relative mt-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {covers.length > 1 &&
                  covers.map((c, i) => (
                    <button
                      key={c}
                      onClick={() => setCoverIdx(i)}
                      aria-label={`Foto de capa ${i + 1}`}
                      className="flex h-11 w-8 items-center justify-center"
                    >
                      <span className={`h-1.5 rounded-full ${i === coverIdx ? 'w-5 bg-paper' : 'w-1.5 bg-paper/50'}`} />
                    </button>
                  ))}
              </div>
              {isMe && (
                <button
                  onClick={() => setEditingCover((v) => !v)}
                  className="flex min-h-[44px] items-center rounded-full bg-ink/70 px-3 text-xs font-semibold text-paper ring-1 ring-paper/25 active:scale-95"
                >
                  {editingCover ? 'Concluir capa' : 'Editar capa'}
                </button>
              )}
            </div>
          )}
          {isMe && editingCover && (
            <div className="relative mt-2 flex flex-wrap gap-2">
              {covers.map((c, i) => (
                <div key={c} className="relative h-14 w-14 overflow-hidden rounded-xl ring-2 ring-paper/60">
                  <img src={optimizedImageUrl(safeImageUrl(c))} alt="" className="h-full w-full object-cover" />
                  <button
                    onClick={() => removeCover(i)}
                    aria-label="Remover foto de capa"
                    className="absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-sm font-bold text-paper"
                  >
                    ×
                  </button>
                </div>
              ))}
              {coverPreview && (
                <div className="relative h-14 w-14 overflow-hidden rounded-xl ring-2 ring-brand">
                  <img src={coverPreview} alt="Foto de capa escolhida, enviando" onError={() => setCoverPreview('')} className="h-full w-full object-cover" />
                  <span className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center text-[10px] font-semibold text-paper">
                    Enviando...
                  </span>
                </div>
              )}
              {covers.length < 3 && (
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploadingCover}
                  className="flex h-14 min-w-14 flex-col items-center justify-center rounded-xl bg-ink/70 px-2 text-paper ring-1 ring-paper/40 active:scale-95 disabled:opacity-60"
                  aria-label="Adicionar foto de capa"
                >
                  <Icon name="plus" size={18} />
                  <span className="whitespace-nowrap text-[11px] font-semibold leading-tight">
                    {uploadingCover ? 'Enviando...' : 'Adicionar'}
                  </span>
                </button>
              )}
            </div>
          )}
          {isMe && coverError && (
            <p
              role="alert"
              className="relative mt-2 rounded-xl bg-red-500/15 px-3 py-2 text-xs font-medium text-red-200 ring-1 ring-red-400/40"
            >
              {coverError}
            </p>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]; if (f) setEditingCoverFile(f);
              e.target.value = '';
            }}
          />
        </section>

        {/* ---------- identidade ---------- */}
        <div key={remarkTick} className="mt-4 flex flex-col items-center text-center">
          <div className="flex max-w-full flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
            <p className="min-w-0 break-words text-[21px] font-bold leading-tight text-paper">{displayName}</p>
            <AdminBadges uid={person.uid} isAdmin={person.isAdmin} />
            <FallouStarBadge until={person.starUntil ?? (isMe ? undefined : 0)} />
            {isMe && (
              <button
                onClick={() => {
                  setNameDraft(person.name);
                  setEditingName(true);
                }}
                data-testid="userprofile-edit-name-btn"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist active:scale-90"
                aria-label="Editar o nome de exibição"
              >
                <Icon name="edit" size={15} />
              </button>
            )}
          </div>
          {getRemark(contact.uid) && (
            <p className="mt-0.5 text-xs text-faint/70">Nome original: {person.name}</p>
          )}
          {party?.inParty && !banned && (
            <button
              onClick={joinParty}
              data-testid="userprofile-party-pill"
              aria-label="Em festa. Tocar para entrar na sala."
              className="relative mt-0.5 inline-flex min-h-[44px] items-center px-1 active:opacity-70"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full bg-paper/5 px-2.5 py-1 text-xs leading-none text-faint ring-1 ring-paper/15">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {partyPillLabel(party, isMe)}
              </span>
            </button>
          )}
          <p className="mt-1 text-sm text-faint/80">
            UID: <span className="font-bold text-paper">{person.uid}</span>
          </p>

          {/* Faixa da hierarquia com o selo real dentro (20px): a
              faixa é o rótulo, sem terceira marca duplicada. */}
          {tier === 'dono' && (
            <p
              className="perfil-faixa-dono mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-bold tracking-wide"
              data-testid="userprofile-tier-faixa"
            >
              <SealBadge kind="dono" label="Dono do Fallou" aria="Dono do Fallou verificado" size={20} showLabel={false} />
              CEO · DONO DO FALLOU
            </p>
          )}
          {tier === 'super' && (
            <p
              className="perfil-faixa-super mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-bold tracking-wide"
              data-testid="userprofile-tier-faixa"
            >
              <SealBadge kind="equipe" label="Super Admin" aria="Super Admin verificado" size={20} showLabel={false} />
              SUPER ADMIN · PAINEL COMPLETO
            </p>
          )}
          {/* Equipe (UID 4–50) não tem faixa: selo grande + cargo. */}
          {tier === 'equipe' && (
            <p className="mt-3" data-testid="userprofile-staff-seal">
              <SealBadge
                kind="staff"
                label={(canonicalUid(person.uid) ?? 99) <= 10 ? 'Admin' : 'Moderador'}
                aria={(canonicalUid(person.uid) ?? 99) <= 10 ? 'Admin da Equipe Fallou verificado' : 'Moderador da Equipe Fallou verificado'}
                size={20}
                labelClassName="bg-[#1e3a5f] text-[#bfdbfe] ring-[#3b82f6]/50"
              />
            </p>
          )}
          {isMe && staffTag && tier === 'comum' && (
            <span className={`${staffTag.tagClass} mt-3 inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white`}>
              <Icon name={staffTag.medal} size={11} className="mr-1 shrink-0" />
              {staffTag.label}
            </span>
          )}
          {canPickTag && (
            <button
              onClick={() => setShowTagPicker(true)}
              className="mt-2 inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-semibold text-faint ring-1 ring-paper/20 active:scale-95"
            >
              {staffTag ? `TAG exibida: ${staffTag.label} — trocar` : 'Escolher TAG exibida'}
            </button>
          )}

          {/* chips: bandeirinha desenhada, idade/oculta, gênero
              travado, nível rotulado, equipe menor */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5" data-testid="userprofile-chips">
            {shownCountry && (
              <span className="perfil-chip">
                <CountryFlag country={shownCountry} size={24} />
                {shownCountry}
              </span>
            )}
            {shownAge != null && <span className="perfil-chip">{shownAge} anos</span>}
            {ageHidden && (
              <span className="perfil-chip">
                <Icon name="eyeOff" size={13} />
                Idade oculta
              </span>
            )}
            {isMe && person.hideAge && shownAge != null && (
              <span className="perfil-chip">
                <Icon name="eyeOff" size={13} />
                Idade oculta para outros
              </span>
            )}
            {genderLabel && (
              <span className="perfil-chip" title="Gênero escolhido no cadastro, não pode ser alterado">
                {genderLabel}
                <Icon name="lock" size={12} aria-label="travado" />
              </span>
            )}
            {!isMe && follower && !following && <span className="perfil-chip">Segue você</span>}
          </div>

          {/* bio que colapsa sem buraco */}
          {person.bio?.trim() ? (
            <div className="mt-3 max-w-md">
              <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed text-mist ${bioExpanded ? '' : 'line-clamp-3'}`}>
                {person.bio}
              </p>
              {person.bio.length > 140 && (
                <button
                  onClick={() => setBioExpanded((v) => !v)}
                  className="mt-1 min-h-[44px] px-2 text-xs font-semibold text-[#c4b5fd] active:scale-95"
                >
                  {bioExpanded ? 'Ver menos' : 'Ver mais'}
                </button>
              )}
            </div>
          ) : isMe ? (
            <button
              onClick={() => {
                setBioDraft('');
                setEditingBio(true);
                editRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="mt-3 min-h-[44px] rounded-full px-3 text-sm font-semibold text-[#c4b5fd] ring-1 ring-brand/40 active:scale-95"
            >
              Adicionar assinatura
            </button>
          ) : null}
        </div>

        {/* ---------- estatísticas ----------
            Próprio: Seguidores / Seguindo / Amigos. Alheio: sem
            seguidores/seguindo — só Presentes recebidos. */}
        <div
          className={`mt-5 grid gap-2 text-center ${isMe ? 'grid-cols-3' : 'grid-cols-1'}`}
          data-testid="userprofile-stats"
        >
          {isMe && (
            <>
              <div className="perfil-cartao px-2 py-3">
                <p className="text-lg font-bold text-paper">
                  {counts ? counts.followers.toLocaleString('pt-BR') : '—'}
                </p>
                <p className="mt-0.5 text-xs font-medium text-faint">Seguidores</p>
              </div>
              <div className="perfil-cartao px-2 py-3">
                <p className="text-lg font-bold text-paper">
                  {counts ? counts.following.toLocaleString('pt-BR') : '—'}
                </p>
                <p className="mt-0.5 text-xs font-medium text-faint">Seguindo</p>
              </div>
            </>
          )}
          <div className="perfil-cartao px-2 py-3">
            <p className="text-lg font-bold text-paper">
              {isMe
                ? friendsCount != null
                  ? friendsCount.toLocaleString('pt-BR')
                  : '—'
                : giftsState === 'ok'
                  ? `${gifts.length}${gifts.length >= 50 ? '+' : ''}`
                  : '—'}
            </p>
            <p className="mt-0.5 text-xs font-medium text-faint">{isMe ? 'Amigos' : 'Presentes'}</p>
          </div>
        </div>
        {isMe && countsError && !counts && (
          <p className="mt-2 text-center text-xs text-faint/70">
            Não foi possível carregar seguidores agora.{' '}
            <button onClick={() => void refreshSocial()} className="min-h-[44px] px-1 font-semibold text-[#c4b5fd]">
              Tentar de novo
            </button>
          </p>
        )}

        {/* ---------- ações nomeadas ---------- */}
        {!isMe ? (
          blocked ? (
            <div className="perfil-cartao mt-4 p-4 text-center">
              <p className="text-sm leading-relaxed text-faint/85">
                Você bloqueou esta pessoa. Seguir fica indisponível até desbloquear.
              </p>
              <button
                onClick={() => void doUnblock()}
                data-testid="userprofile-unblock-btn"
                className="mt-3 min-h-[48px] w-full rounded-xl bg-paper/10 px-4 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
              >
                Desbloquear {person.name}
              </button>
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  onClick={() => void toggleFollow()}
                  disabled={followBusy}
                  data-testid="userprofile-follow-btn"
                  className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-semibold active:scale-95 disabled:opacity-60 ${
                    following ? 'bg-paper/10 text-paper ring-1 ring-paper/25' : 'bg-brand text-paper'
                  }`}
                >
                  <Icon name={following ? 'check' : 'plus'} size={16} />
                  {followBusy ? 'Aguarde...' : following ? 'Parar de seguir' : 'Seguir'}
                </button>
                {following ? (
                  <button
                    onClick={() => requestDm(person)}
                    data-testid="userprofile-message-btn"
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-brand px-2 text-sm font-semibold text-paper active:scale-95"
                  >
                    <Icon name="chat" size={16} />
                    Mandar mensagem
                  </button>
                ) : tier !== 'dono' ? (
                  <button
                    onClick={() => setShowMenu('report')}
                    data-testid="userprofile-report-btn"
                    className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-paper/10 px-2 text-sm font-semibold text-red-300 ring-1 ring-paper/20 active:scale-95"
                  >
                    <Icon name="flag" size={16} />
                    Denunciar
                  </button>
                ) : (
                  <span className="flex min-h-[48px] items-center justify-center rounded-xl bg-paper/5 px-2 text-sm font-semibold text-faint ring-1 ring-paper/15">
                    Dono do Fallou
                  </span>
                )}
              </div>
              {following && tier !== 'dono' && (
                <button
                  onClick={() => setShowMenu('report')}
                  data-testid="userprofile-report-btn-following"
                  className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-red-300 ring-1 ring-paper/15 active:scale-95"
                >
                  <Icon name="flag" size={15} />
                  Denunciar
                </button>
              )}
            </>
          )
        ) : (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                onClick={() => editRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                data-testid="userprofile-edit-btn"
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-brand px-3 text-sm font-semibold text-paper active:scale-95"
              >
                <Icon name="edit" size={16} />
                Editar perfil
              </button>
              <button
                onClick={() => void shareProfile()}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-paper/10 px-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
              >
                <Icon name="share" size={16} />
                Compartilhar
              </button>
            </div>
          </>
        )}

        {/* ---------- sala ao vivo ---------- */}
        {room ? (
          <section
            className="mt-4 overflow-hidden rounded-[20px] bg-voicecyan/10 ring-1 ring-voicecyan/40"
            data-testid="userprofile-room-card"
          >
            <div className="flex items-center gap-3 p-3">
              <RoomCover
                coverUrl={safeImageUrl(room.coverUrl)}
                name={room.name}
                color={room.color}
                className="h-14 w-14 shrink-0 rounded-2xl text-xl"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#67e8f9]">
                  <span className={`perfil-presenca-ponto ${roomLive ? 'perfil-presenca-sala' : 'perfil-presenca-off'}`} aria-hidden />
                  {roomLive ? 'Sala ao vivo agora' : isMe ? 'Minha sala' : 'Sala'}
                  {room.isPrivate && <Icon name="eyeOff" size={12} aria-label="privada" />}
                </p>
                <p className="mt-0.5 truncate font-bold text-paper">{room.name}</p>
                <p className="truncate text-xs text-faint/85">
                  {room.isPrivate
                    ? 'Sala privada'
                    : roomLive && !room.hasPassword
                      ? `${room.participants} ${room.participants === 1 ? 'pessoa' : 'pessoas'} na sala agora`
                      : `Código: ${room.code}`}
                </p>
              </div>
            </div>
            <button
              onClick={joinRoom}
              data-testid="userprofile-join-room-btn"
              className="flex min-h-[48px] w-full items-center justify-center gap-2 bg-voicecyan/20 px-4 text-sm font-bold text-[#a5f3fc] active:scale-[0.99]"
            >
              <Icon name="armchair" size={17} />
              Entrar na sala
            </button>
          </section>
        ) : roomCheck === 'error' ? (
          <p className="mt-4 text-center text-sm text-faint/80">
            Não foi possível verificar a sala agora.{' '}
            <button onClick={() => void loadRoom()} className="min-h-[44px] px-1 font-semibold text-[#c4b5fd]">
              Tentar de novo
            </button>
          </p>
        ) : roomCheck === 'loading' ? (
          <p className="mt-4 text-center text-sm text-faint/70">Procurando a sala...</p>
        ) : null}

        {/* ---------- abas Perfil / Momentos ---------- */}
        <div className="mt-6 flex gap-1 border-b border-paper/10" role="tablist" aria-label="Seções do perfil">
          {(
            ([
                  { id: 'profile', label: 'Perfil' },
                  { id: 'moments', label: `Momentos · ${moments.length}` },
                ]) as { id: 'profile' | 'moments'; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              data-testid={`userprofile-tab-${t.id}`}
              className={`min-h-[48px] px-4 text-sm font-semibold active:scale-95 ${
                subTab === t.id ? 'border-b-2 border-paper text-paper' : 'text-faint/80'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'moments' ? (
          <div className="space-y-4 pt-4">
            {!loaded && <p className="py-8 text-center text-sm text-faint/80">Carregando momentos...</p>}
            {loaded && moments.length === 0 && (
              <div className="flex flex-col items-center py-8 text-center">
                {petDef && <Pet size={72} petId={person.petId} accessoryIds={[]} />}
                <p className="mt-3 max-w-xs text-sm leading-relaxed text-faint/85">
                  {momentsError
                    ? 'Não consegui carregar os momentos agora (rede) — isso não quer dizer que não haja nenhum.'
                    : isMe
                      ? 'Você ainda não publicou nenhum momento. Publique na aba Momentos.'
                      : `${person.name} ainda não publicou nenhum momento.`}
                </p>
              </div>
            )}
            {loaded && momentsError && moments.length > 0 && (
              <p className="text-center text-xs leading-relaxed text-faint/70">
                Não consegui conferir todos os momentos agora (rede) — esta lista pode estar incompleta.
              </p>
            )}
            {moments.map((m) => (
              <article key={m.id} className="perfil-cartao p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-faint/70">{timeAgo(m.at)}</p>
                  {isMe && m.uid === me.uid && (
                    <button
                      onClick={() => setConfirmDeleteMoment((cur) => (cur === m.id ? null : m.id))}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint/70 active:scale-90 active:bg-paper/10"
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
                      className="min-h-[44px] rounded-full bg-paper/10 px-3 text-xs font-semibold text-paper active:scale-95"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() => void deleteMoment(m)}
                      className="min-h-[44px] rounded-full bg-red-500 px-3 text-xs font-bold text-white active:scale-95"
                    >
                      Apagar
                    </button>
                  </div>
                )}
                {isMe && m.uid === me.uid && (m.cloudSaved === false || (m.cloudSaved === undefined && m.id.startsWith('local-'))) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-panel2 px-3 py-2 ring-1 ring-hotrose/40" role="status">
                    <span className="text-xs font-bold text-paper">Só neste aparelho</span>
                    <span className="min-w-0 flex-1 text-xs leading-relaxed text-faint">A nuvem ainda não confirmou este momento.</span>
                    <button
                      onClick={() => void retryMoment(m)}
                      data-testid={`perfil-momento-tentar-enviar-${m.id}`}
                      className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-brand px-3.5 text-xs font-semibold text-paper active:scale-95"
                    >
                      <Icon name="refresh" size={14} /> Tentar enviar
                    </button>
                  </div>
                )}
                {m.text && (
                  <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-paper">{m.text}</p>
                )}
                {shownPhoto(m.imageUrl) && (
                  <img src={shownPhoto(m.imageUrl)} alt="" loading="lazy" className="mt-3 w-full rounded-xl object-cover" />
                )}
                <div className="mt-2 flex items-center gap-2 text-sm text-faint">
                  <button
                    onClick={() => void like(m)}
                    className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-2 active:scale-95 ${m.likedByMe ? 'font-semibold text-paper' : ''}`}
                    aria-label={m.likedByMe ? 'Descurtir' : 'Curtir'}
                    aria-pressed={m.likedByMe}
                  >
                    <Icon name="heart" size={18} />
                    {m.likes}
                  </button>
                  <span className="flex min-h-[44px] items-center gap-1.5 px-2" aria-label={`${m.comments.length} comentários`}>
                    <Icon name="chat" size={18} />
                    {m.comments.length}
                  </span>
                  <span className="flex min-h-[44px] items-center gap-1.5 px-2" aria-label={`${m.views} visualizações`}>
                    <Icon name="eye" size={18} />
                    {m.views}
                  </span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="pt-4">
            {/* nível: progresso, riqueza, carisma, CP e primeiros passos
                tudo dentro deste cartão — nada solto (Gabriel, 2026-12-17) */}
            <section className="perfil-cartao p-4" data-testid="userprofile-level-card">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand/20 ring-1 ring-brand/40">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-[#c4b5fd]">Nível</span>
                  <span className="text-base font-bold leading-none text-paper">{xpKnown ? level.level : '—'}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2 text-sm font-bold text-paper">
                    Nível Social
                    <span className="shrink-0 text-xs font-semibold text-faint">
                      {xpKnown ? `Nível ${level.level} → ${level.level + 1}` : 'Carregando...'}
                    </span>
                  </p>
                  <div className="perfil-nivel-barra mt-2" role="progressbar" aria-valuenow={level.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progresso para o próximo nível">
                    <div className="perfil-nivel-preenchimento" style={{ width: `${xpKnown ? level.pct : 0}%` }} />
                  </div>
                  <p className="mt-1.5 flex items-baseline justify-between gap-2 text-xs text-faint/85">
                    <span>{xpKnown ? `${level.xpInto.toLocaleString('pt-BR')} / ${level.xpNeeded.toLocaleString('pt-BR')} XP` : 'Buscando o nível...'}</span>
                    {xpKnown && <span className="shrink-0">Faltam {(level.xpNeeded - level.xpInto).toLocaleString('pt-BR')} XP</span>}
                  </p>
                </div>
              </div>
              {/* Riqueza × Carisma: rótulos separados, dado real.
                  Riqueza = enviados (só a própria); Carisma =
                  recebidos carregados (teto dito quando 50+). */}
              <div className="mt-3 grid grid-cols-2 gap-2" data-testid="userprofile-wealth-charisma">
                <div className="rounded-2xl bg-paper/5 px-3 py-2.5 ring-1 ring-paper/10" data-testid="userprofile-wealth-chip">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-paper">
                    <Icon name="gem" size={13} />
                    Riqueza {wealth ? `nível ${wealth.level}` : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-snug text-faint/85">
                    {wealth
                      ? `Presentes que você enviou · ${wallet.totalGiftSpent.toLocaleString('pt-BR')} cristais`
                      : 'Presentes que enviou — só a própria pessoa vê'}
                  </p>
                </div>
                <div className="rounded-2xl bg-paper/5 px-3 py-2.5 ring-1 ring-paper/10" data-testid="userprofile-charisma-chip">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-paper">
                    <Icon name="heart" size={13} />
                    Carisma {charisma ? `nível ${charisma.level}` : '—'}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-snug text-faint/85">
                    {charisma
                      ? `${isMe ? 'Presentes que você recebeu' : 'Presentes recebidos'} · ${giftsTotal.toLocaleString('pt-BR')} cristais${gifts.length >= 50 ? ' (últimos 50 presentes)' : ''}`
                      : giftsState === 'error'
                        ? 'Presentes recebidos — não consegui carregar agora'
                        : 'Presentes recebidos — carregando...'}
                  </p>
                </div>
              </div>
              {isMe && (
                <p className="mt-3 flex items-center gap-1.5 text-xs leading-relaxed text-faint/85" data-testid="userprofile-cp">
                  <Icon name="heart" size={13} className="shrink-0 text-[#67e8f9]" />
                  {cp ? (
                    <span>
                      <span className="font-bold text-paper">CP: {cp.name}</span> — quem mais
                      enviou presentes para você ({cp.total.toLocaleString('pt-BR')} cristais
                      em presentes{gifts.length >= 50 ? ', nos últimos 50 presentes' : ''}).
                    </span>
                  ) : giftsState === 'ok' ? (
                    <span>
                      <span className="font-bold text-paper">CP —</span> ainda ninguém te
                      enviou presentes; quem mais enviar aparece aqui.
                    </span>
                  ) : (
                    <span>
                      <span className="font-bold text-paper">CP —</span>{' '}
                      {giftsState === 'error'
                        ? 'não consegui carregar os presentes recebidos agora.'
                        : 'carregando os presentes recebidos...'}
                    </span>
                  )}
                </p>
              )}
            {/* primeiros passos dentro do nível, não soltos */}
            {isNovato && (
              <div className="mt-3 border-t border-paper/10 pt-3" data-testid="userprofile-first-steps">
                <p className="flex items-center justify-between text-sm font-bold text-paper">
                  Primeiros passos
                  <span className="text-xs font-semibold text-faint">{stepsDone} de 3</span>
                </p>
                <ul className="mt-2 space-y-1">
                  {firstSteps.map((s) => (
                    <li key={s.label} className="flex min-h-[36px] items-center gap-2 text-sm">
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${s.done ? 'bg-brand text-paper' : 'bg-paper/10 text-faint'}`}>
                        <Icon name={s.done ? 'check' : 'plus'} size={13} />
                      </span>
                      <span className={s.done ? 'font-medium text-paper' : 'text-faint/85'}>{s.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            </section>


            {/* conquistas × momentos */}
            <div className="mt-3 grid grid-cols-2 items-start gap-3">
              <section className="perfil-cartao min-w-0 p-3.5" data-testid="userprofile-conquistas">
                <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-faint">
                  <Icon name="trophy" size={15} className="text-[#c4b5fd]" />
                  Conquistas
                </h2>
                {official.length > 0 ? (
                  <ul className="mt-2.5 space-y-3">
                    {official.map((o) => (
                      <li key={o.title} className="min-w-0">
                        <p className="flex items-start gap-1.5 text-sm font-bold leading-snug text-paper">
                          <Icon name="shield" size={15} className="mt-0.5 shrink-0 text-[#c4b5fd]" />
                          <span className="min-w-0">{o.title}</span>
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-faint/85">{o.desc}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2.5 text-xs leading-relaxed text-faint/80">
                    Nenhuma conquista ainda. Conquista oficial só vem do painel do Fallou — não se compra.
                  </p>
                )}
              </section>

              <section className="perfil-cartao min-w-0 p-3.5" data-testid="userprofile-moments-preview">
                <h2 className="flex items-baseline justify-between gap-1 text-xs font-bold uppercase tracking-wider text-faint">
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="image" size={15} className="text-[#c4b5fd]" />
                    Momentos
                  </span>
                  <button
                    onClick={() => setSubTab('moments')}
                    className="min-h-[44px] shrink-0 px-1 text-xs font-bold normal-case tracking-normal text-[#c4b5fd]"
                  >
                    Ver
                  </button>
                </h2>
                {!loaded ? (
                  <p className="mt-1 text-xs text-faint/80">Carregando...</p>
                ) : moments.length === 0 ? (
                  <div className="flex items-center gap-2">
                    {petDef && <Pet size={40} petId={person.petId} accessoryIds={[]} />}
                    <p className="min-w-0 text-xs leading-relaxed text-faint/85">
                      {momentsError ? 'Não consegui carregar agora.' : 'Nenhum momento ainda.'}
                    </p>
                  </div>
                ) : (
                  <button
                    onClick={() => setSubTab('moments')}
                    className="mt-1 grid w-full grid-cols-3 gap-1.5 active:scale-[0.99]"
                    aria-label={`Ver ${moments.length} momentos de ${person.name}`}
                  >
                    {moments.slice(0, 3).map((m) =>
                      shownPhoto(m.imageUrl) ? (
                        <img
                          key={m.id}
                          src={shownPhoto(m.imageUrl)}
                          alt=""
                          loading="lazy"
                          className="aspect-square w-full rounded-lg object-cover ring-1 ring-paper/15"
                        />
                      ) : (
                        <span
                          key={m.id}
                          className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-panel2 p-1 text-center text-[10px] font-medium leading-tight text-mist ring-1 ring-paper/15"
                        >
                          <span className="line-clamp-3">{m.text || 'Momento'}</span>
                        </span>
                      ),
                    )}
                  </button>
                )}
              </section>

            </div>

              <section className="perfil-cartao mt-3 min-w-0 p-4" data-testid="userprofile-recent-gifts">
                <h2 className="flex items-baseline justify-between gap-1 text-xs font-bold uppercase tracking-wider text-faint">
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="gift" size={15} className="text-[#67e8f9]" />
                    Presentes recebidos recentes
                  </span>
                  {recentGifts.length > 4 && (
                    <button
                      onClick={() => setShowAllGifts((v) => !v)}
                      className="min-h-[44px] shrink-0 px-1 text-xs font-bold normal-case tracking-normal text-[#c4b5fd]"
                    >
                      {showAllGifts ? 'Ver menos' : 'Ver todos'}
                    </button>
                  )}
                </h2>
                {giftsState === 'loading' ? (
                  <p className="mt-2.5 text-xs text-faint/80">Carregando presentes...</p>
                ) : giftsState === 'error' ? (
                  <p className="mt-2.5 text-xs leading-relaxed text-faint/85">
                    Não consegui carregar os presentes agora.{' '}
                    <button onClick={() => void loadGifts()} className="min-h-[44px] px-1 font-bold text-[#c4b5fd]">
                      Tentar de novo
                    </button>
                  </p>
                ) : recentGifts.length === 0 ? (
                  <div className="mt-2">
                    <p className="text-xs leading-relaxed text-faint/85">
                      {isMe
                        ? 'Nenhum presente recebido ainda. Quando alguém te presentear, aparece aqui, do mais recente para o mais antigo.'
                        : `Nenhum presente recebido ainda. Seja a primeira pessoa a presentear ${person.name}.`}
                    </p>
                    {!isMe && !blocked && (
                      <button
                        onClick={() => setShowGiftShop(true)}
                        className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-voicecyan/15 px-2 text-xs font-bold text-[#67e8f9] ring-1 ring-voicecyan/50 active:scale-95"
                      >
                        <Icon name="gift" size={15} />
                        Presentear
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <ul className="mt-2.5 space-y-2.5">
                      {(showAllGifts ? recentGifts.slice(0, 12) : recentGifts.slice(0, 4)).map((g, i) => (
                        <li key={`${g.giftId}-${g.at}-${i}`} className="flex min-w-0 items-center gap-2.5">
                          {GIFT_ART[g.giftId] ? (
                            <img
                              src={GIFT_ART[g.giftId]}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="h-10 w-10 shrink-0 rounded-xl object-cover ring-1 ring-paper/15"
                            />
                          ) : (
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-paper/5 ring-1 ring-paper/15">
                              <GiftIcon icon={g.icon} color={g.color} size={22} />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-paper">{g.giftName}</span>
                            <span className="block truncate text-xs text-faint/85">
                              {g.fromName ? `de ${g.fromName} · ` : ''}{timeAgo(g.at)}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-faint">
                            {g.price.toLocaleString('pt-BR')} cristais
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 border-t border-paper/10 pt-2 text-xs font-semibold text-mist">
                      Total recebido: {giftsTotal.toLocaleString('pt-BR')} cristais
                      {gifts.length >= 50 ? ' (últimos 50 presentes)' : ''}
                    </p>
                  </>
                )}
              </section>


            {/* família: só a própria, se tiver (Gabriel, 2026-12-17);
                alheia não tem fonte na nuvem e não é inventada */}
            {family && (
              <section className="perfil-cartao mt-3 min-w-0 p-4" data-testid="userprofile-family">
                <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-faint">
                  <Icon name="users" size={15} className="text-[#c4b5fd]" />
                  Família
                </h2>
                <button
                  onClick={() => setShowFamily(true)}
                  className="mt-2 flex min-h-[48px] w-full items-center gap-2 text-left active:scale-[0.99]"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/20 text-[#c4b5fd] ring-1 ring-brand/40">
                    <Icon name="users" size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-paper">{family.name}</span>
                    <span className="block text-xs leading-snug text-faint/85">
                      Toque para abrir · por enquanto só neste aparelho
                    </span>
                  </span>
                </button>
              </section>
            )}

            {/* medalhas mais abaixo, fora do cartão de nível */}
            <section className="perfil-cartao mt-3 p-4" data-testid="userprofile-medals">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-faint">
                <Icon name="medal" size={15} className="text-amber-200" />
                Medalhas
              </h2>
              {medals.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {medals.map((m) => (
                    <span key={m.name} className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/35">
                      <Icon name={m.icon} size={13} />
                      {m.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs leading-relaxed text-faint/75">
                  Ainda sem medalhas — elas aparecem aqui quando forem conquistadas de verdade.
                </p>
              )}
            </section>

            {/* assinatura (edição do próprio) — sem tags nem cor do avatar */}
            <div ref={editRef} className="scroll-mt-20">
              <div className="mt-6 flex items-center gap-2">
                <h2 className="text-base font-semibold text-paper">Assinatura</h2>
                {isMe && !editingBio && (
                  <button
                    onClick={() => {
                      setBioDraft(person.bio ?? '');
                      setEditingBio(true);
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist active:scale-90"
                    aria-label="Editar assinatura"
                  >
                    <Icon name="edit" size={14} />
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
                  <p className="mt-1 text-right text-xs text-faint/70">{bioDraft.length}/140</p>
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={confirmBio}
                      className="min-h-[48px] flex-1 rounded-xl bg-brand text-sm font-bold text-paper active:scale-95"
                    >
                      Salvar
                    </button>
                    <button
                      onClick={() => setEditingBio(false)}
                      className="min-h-[48px] flex-1 rounded-xl bg-paper/10 text-sm font-semibold text-paper active:scale-95"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-sm leading-relaxed text-faint/85">
                  {person.bio?.trim() ? person.bio : isMe ? 'Você ainda não escreveu uma assinatura.' : 'Sem assinatura.'}
                </p>
              )}

            </div>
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
            <p className="mt-1 text-right text-xs text-faint/70">{nameDraft.length}/20</p>
            <div className="mt-4 flex gap-3">
              <button
                onClick={() => setEditingName(false)}
                className="min-h-[48px] flex-1 rounded-xl bg-paper/10 text-sm font-semibold text-paper active:scale-95"
              >
                CANCELAR
              </button>
              <button
                onClick={confirmName}
                className="min-h-[48px] flex-1 rounded-xl bg-brand text-sm font-bold text-paper active:scale-95"
              >
                CONFIRMAR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Menu do perfil: apelido, bloquear, denunciar, compartilhar,
          copiar UID — nunca contra o UID 1 (nem abre para ele). */}
      {/* Kebab do próprio perfil: editar, compartilhar e copiar o
          UID. Configurações/sair/excluir continuam na engrenagem da
          aba Eu — nenhum callback deles chega ao UserProfile hoje,
          então nada disso entra aqui como botão fantasma. */}
      {showOwnMenu && isMe && (
        <KebabMenu
          id="menu-perfil-proprio"
          title={person.name}
          subtitle={`UID ${person.uid}`}
          testId="userprofile-own-sheet"
          onClose={() => setShowOwnMenu(false)}
          groups={[
            {
              id: 'meu-perfil',
              label: 'Meu perfil',
              items: [
                {
                  id: 'editar-perfil',
                  icon: 'edit',
                  label: 'Editar perfil',
                  hint: 'Nome, bio, foto e capa',
                  testId: 'userprofile-own-edit',
                  onClick: () =>
                    editRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                },
                {
                  id: 'compartilhar-perfil',
                  icon: 'share',
                  label: 'Compartilhar perfil',
                  hint: 'Envia o nome e o UID para quem você escolher',
                  testId: 'userprofile-share-btn',
                  onClick: () => void shareProfile(),
                },
                {
                  id: 'copiar-meu-uid',
                  icon: 'copy',
                  label: 'Copiar meu UID',
                  hint: `UID ${person.uid}`,
                  testId: 'userprofile-own-copy-uid',
                  onClick: () =>
                    void copyText(person.uid).then((ok) =>
                      showToast(ok ? 'UID copiado' : 'Não consegui copiar — tente de novo', { kind: ok ? 'success' : 'error' }),
                    ),
                },
              ],
            },
          ]}
        />
      )}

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
            if (uid && isBlocked(uid)) onBack();
          }}
          onRemarkChange={() => setRemarkTick((t) => t + 1)}
          following={following}
          onToggleFollow={() => void toggleFollow()}
          initialView={showMenu === 'report' ? 'report' : 'menu'}
        />
      )}

      {/* Presentear: loja real, envio pelo servidor */}
      {showGiftShop && !isMe && (
        <Suspense
          fallback={
            <div role="status" className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/70 text-sm font-semibold text-paper">
              Abrindo a loja de presentes...
            </div>
          }
        >
          <GiftShopSheet
            crystals={wallet.crystals}
            myUid={me.uid}
            xp={me.xp ?? 0}
            stagePeers={[{
              peerId: person.uid,
              name: person.name,
              color: person.color,
              avatarUrl: shownPhoto(person.avatarUrl),
            }]}
            selectedIds={[person.uid]}
            onToggleTarget={() => showToast(`${person.name} é quem vai receber o presente.`, { kind: 'info' })}
            onSelectAllTargets={() => undefined}
            onSend={(giftId, qty, fromBag) => sendGiftFromProfile(giftId, qty, fromBag)}
            onRecharge={() => {
              // Carteira só na aba Eu (Gabriel, 2026-12-17).
              showToast('Recarregue na aba Eu, em Minha carteira.', { kind: 'info' });
            }}
            onClose={() => setShowGiftShop(false)}
          />
        </Suspense>
      )}

      {/* Família por cima do perfil (z próprio) */}
      {showFamily && isMe && (
        <div className="relative z-[70]">
          <Suspense
            fallback={
              <div role="status" className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/80 text-sm font-semibold text-paper">
                Abrindo a família...
              </div>
            }
          >
            <FamilyPanel profile={me} onClose={() => setShowFamily(false)} />
          </Suspense>
        </div>
      )}

      {showAvatarPicker && isMe && (
        <AvatarPicker
          autoOpen={avatarAutoOpen}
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
            const safeAvatar = safeImageUrl(url);
            if (!safeAvatar) {
              showToast('Não consegui validar essa foto. Escolha outra.', { kind: 'error' });
              return;
            }
            saveMyProfile({ ...me, avatarUrl: safeAvatar }, 'Foto de perfil atualizada');
            setShowPhotoSource(false);
          }}
          onPickGallery={() => {
            setShowPhotoSource(false);
            setAvatarAutoOpen('gallery');
            setShowAvatarPicker(true);
          }}
          onPickCamera={() => {
            setShowPhotoSource(false);
            setAvatarAutoOpen('camera');
            setShowAvatarPicker(true);
          }}
          onClose={() => setShowPhotoSource(false)}
        />
      )}

      {editingCoverFile && isMe && (
        <PhotoEditorSheet
          file={editingCoverFile}
          title="Enquadre a capa"
          ratio={16 / 9}
          outputWidth={1200}
          outputHeight={675}
          confirmLabel="Usar esta capa"
          hint="Arraste para posicionar e use o zoom. É assim que a capa aparece no seu perfil."
          onCancel={() => setEditingCoverFile(null)}
          onConfirm={(cropped) => { setEditingCoverFile(null); void onCoverFile(cropped); }}
        />
      )}

      {/* Seletor de TAG (só o UID 1, no próprio perfil) */}
      {showTagPicker && isMe && person.uid === '1' && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 px-4 pb-6" onClick={() => setShowTagPicker(false)}>
          <div
            className="w-full max-w-sm rounded-2xl bg-ink p-5 ring-1 ring-paper/15"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-base font-semibold text-paper">Qual TAG mostrar?</p>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">
              Todo mundo vê a TAG que você escolher — no seu perfil e no chat da sala.
              “Nenhuma” esconde só a TAG: a faixa de dono e o selo continuam visíveis.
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
                      saveMyProfile(
                        { ...me, displayTag },
                        opt.id === 'none'
                          ? 'TAG escondida. A faixa de dono continua visível.'
                          : opt.id === 'auto'
                            ? 'TAG automática.'
                            : `TAG "${opt.label}" ativada para todo mundo.`,
                      );
                      setShowTagPicker(false);
                    }}
                    className={`min-h-[48px] w-full rounded-xl px-4 text-left text-sm font-semibold active:scale-[0.98] ${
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
