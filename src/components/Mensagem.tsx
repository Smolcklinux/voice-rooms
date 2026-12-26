import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Contact } from '../lib/social';
import {
  deleteAllMyDMs,
  clearLocalDmThread,
  deleteDmWith,
  getContact,
  getUserProfile,
  isFriend,
  listKnownContacts,
  loadAccessories,
  loadAllDmThreads,
  loadBlockedUids,
  loadDmThread,
  loadFamily,
  loadFollows,
  loadJoinedRooms,
  loadUnread,
  dmPreviewText,
  mergeDmThreads,
  receiveDm,
  recordCloudContact,
  recordMessageSent,
  retryDm,
  sendDm,
  sendDmVoice,
  setOpenDmThread,
  setUnread,
} from '../lib/social';
import { fetchMyRoom, fetchRooms } from '../lib/roomsApi';
import {
  canRunOfficialRoomCommand, canSeeOfficialHelp, officialHelpText,
  parseOfficialCommand,
} from '../lib/officialRooms';
import { evictOfficialRoomVoice, runOfficialRoomCommand } from '../lib/officialRoomsApi';
import { displayName, loadRemarks } from '../lib/remarks';
import {
  OFFICIAL_UID,
  getLastDirectMessage,
  getLastRoomMessageOnCloud,
  getProfilesOnCloud,
  listAllUids,
  listDirectMessages,
  listJoinedRoomsOnCloud,
  listMessages,
  markDirectMessagesRead,
  sendDirectMessage,
  adminClearOfficial,
  canSendSignedStaffMessage,
  checkDmCloudSession,
  DM_UNLINKED_MESSAGE,
  subscribeDirectMessages,
} from '../lib/db';
import { canBroadcastOfficial, resolveAdminPanelAccess, adminRoleLabel, useAdminPanelAccess } from '../lib/admin';
// Perf: painel /pn (só UID 1–3) e perfil só carregam quando abertos.
const AdminPanel = lazy(() => import('./AdminPanel'));
import { bubbleClassFor, bubbleStyleFor, sanitizeFrameForUid } from '../lib/accessories';
import { uploadAudio } from '../lib/cloudinary';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges, OfficialBadge } from './AdminBadge';
import { SkeletonList } from './Ux';
import { formatLastSeen, useFriendPresence } from '../lib/presence';
import { useToast } from '../lib/useToast';
import { PresenceDot, PresenceLabel } from './Presence';
import VoicePlayer, { formatVoiceDuration } from './VoicePlayer';
import VoiceRecorder from './VoiceRecorder';
import { DmBlockedBanner, DmSafetyMenuButton } from './DmCallBlock';
import { DmOwnerAntiImitationCard } from './DmGiftOwner';
import { canonicalUid } from '../lib/staff';
import { isDmPeerBlocked } from '../lib/dmCallBlock';
import { PET_IMAGES } from '../assets/pets';
import Pet from './Pet';
import { PETS, type PetId } from '../lib/personality';
const UserProfile = lazy(() => import('./UserProfile'));

type Tab = 'all' | 'friends' | 'official';

interface Thread {
  key: string;
  kind: 'room' | 'dm' | 'official';
  title: string;
  subtitle: string;
  avatarName: string;
  avatarColor: string;
  avatarUrl?: string;
  at: number;
  room?: RoomInfo;
  contact?: Contact;
}

/** Ordem da lista de conversas: Fallou Oficial FIXO no topo (Gabriel,
 * 2026-12-12 — mensagem de usuário nunca empurra o oficial para baixo);
 * o resto pela mensagem mais recente. */
function sortThreads(list: Thread[]): Thread[] {
  return [...list].sort((a, b) => {
    if (a.kind === 'official' && b.kind !== 'official') return -1;
    if (b.kind === 'official' && a.kind !== 'official') return 1;
    return b.at - a.at;
  });
}

/** Horário da última mensagem: hoje = HH:mm, ontem, ou dd/mm. */
function formatThreadTime(at: number): string {
  if (!at) return '';
  const d = new Date(at);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function dayLabel(at: number): string {
  const d = new Date(at); const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Hoje';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
}
function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/** Foto do canal Fallou Oficial (Gabriel, 2026-12-17): o pet
 * institucional anterior — Carismático oficial, arte que já existe no
 * app (`PET_IMAGES.carismatico`, a mesma dos stickers). O selo oficial
 * NUNCA é o avatar: ele entra só pequeno, como etiqueta ao lado do
 * nome (OfficialBadge), para canal não virar medalha ambulante. */
const OFFICIAL_PET_AVATAR = PET_IMAGES.carismatico;

/** Selo legível por faixa (combinado A): dono 30px na lista e 24px
 * no cabeçalho da conversa, equipe 22px, staff 19px — arte real do
 * Gemini com etiqueta de cargo, um selo só por pessoa. Deriva do UID
 * canônico (nunca de nome/foto): "01"/"1e1" não viram dono. */
function sealSizeForUid(uid: string, place: 'list' | 'header' = 'list'): number {
  const n = canonicalUid(uid);
  if (n === 1) return place === 'header' ? 24 : 30;
  if (n !== null && n >= 2 && n <= 3) return 22;
  if (n !== null && n >= 4 && n <= 50) return 19;
  return 18;
}

/** Conexão real do aparelho (offline honesto do combinado A): sem
 * inventar presença nem "enviado" — a tela avisa e mostra o salvo. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Foto do canal: img direta (o AvatarBadge só aceita URL https da
 * nuvem e rejeitaria a arte embutida do pet). Quadrada de canal,
 * preenchendo o espaço inteiro — pessoa continua redonda. */
function OfficialPetAvatar({ size }: { size: number }) {
  return (
    <img
      src={OFFICIAL_PET_AVATAR}
      alt="Pet Carismático, foto do canal Fallou Oficial"
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      className="shrink-0 select-none rounded-2xl object-cover ring-2 ring-brand/60"
      style={{ width: size, height: size }}
    />
  );
}

const OFFICIAL_WELCOME =
  'Bem-vindo ao Fallou Chat Voice! Aqui você recebe avisos do app. As conversas com pessoas aparecem quando você conhece alguém nas salas ou no Momento.';

/** Transmissões oficiais já enviadas pelo UID 1 (guardadas neste aparelho). */
const OFFICIAL_SENT_KEY = 'fallou.official.sent.v1';
function loadOfficialSent(): { id: string; text: string; at: number }[] {
  try {
    const raw = localStorage.getItem(OFFICIAL_SENT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.text === 'string') : [];
  } catch {
    return [];
  }
}
function saveOfficialSent(text: string): { id: string; text: string; at: number } {
  const item = { id: `official-${Date.now()}`, text, at: Date.now() };
  try {
    localStorage.setItem(OFFICIAL_SENT_KEY, JSON.stringify([...loadOfficialSent(), item].slice(-50)));
  } catch {
    // ignora — a transmissão segue para as DMs mesmo assim
  }
  return item;
}

/**
 * Aba Mensagem: conversas REAIS — nada inventado.
 * - Salas em que você já entrou (com a última mensagem do chat da sala).
 * - Contatos (quem você segue / seguidores) com mensagens diretas locais.
 * - Canal oficial do app (avisos do sistema).
 * Abrir uma conversa mostra o histórico real ou o estado vazio honesto.
 */
export default function Mensagem({
  profile,
  onJoinRoom,
  openDmUid,
  onDmOpened,
}: {
  profile: Profile;
  onJoinRoom: (room: RoomInfo, isHost: boolean) => void;
  /** UID da DM pedida pelo botão "Mandar mensagem" do perfil (abre a conversa). */
  openDmUid?: string | null;
  /** Chamado depois de abrir a DM pedida (para limpar o pedido). */
  onDmOpened?: () => void;
}) {
  const [tab, setTab] = useState<Tab>('all');
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Thread | null>(null);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [unread, setUnreadState] = useState<Record<string, number>>(() => loadUnread());
  // Excluir todas as conversas (DMs): confirmação antes de apagar.
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  useBackClose(showDeleteConfirm, () => setShowDeleteConfirm(false), BACK_PRIORITY.modal, 'confirmar-excluir-conversas');
  const [deleting, setDeleting] = useState(false);
  // Apagar UMA conversa direto da lista (Gabriel, 2026-12-17): só DM
  // com pessoa — o canal Fallou Oficial nunca ganha lixeira aqui.
  const [deleteTarget, setDeleteTarget] = useState<Thread | null>(null);
  useBackClose(!!deleteTarget, () => setDeleteTarget(null), BACK_PRIORITY.modal, 'confirmar-apagar-conversa-lista');
  const [deletingTarget, setDeletingTarget] = useState(false);
  // Seguir/deixar de seguir dentro do perfil aberto daqui precisa
  // atualizar as listas (antes elas só recarregavam ao trocar de aba).
  const [followTick, setFollowTick] = useState(0);
  const online = useOnline();
  const [, showToast] = useToast();
  const family = loadFamily();
  // Exclusão que a nuvem recusou (S5): o social anuncia, a tela
  // avisa — nunca fechar modal/conversa como se tivesse excluído.
  useEffect(() => {
    const onFailed = () =>
      showToast('Não consegui excluir agora — a nuvem não confirmou. Confira a internet e tente de novo; nada foi apagado.', { kind: 'error' });
    window.addEventListener('fallou:dm-delete-failed', onFailed);
    return () => window.removeEventListener('fallou:dm-delete-failed', onFailed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    const blocked = loadBlockedUids();
    const follows = loadFollows();
    const contacts = new Map<string, Contact>();
    for (const c of [...follows.following, ...follows.followers, ...listKnownContacts()]) {
      if (c.uid !== profile.uid && !blocked.has(c.uid)) contacts.set(c.uid, c);
    }
    const localThreads = loadAllDmThreads();
    const subtitleOf = (m: { text: string; audioUrl?: string; audioDuration?: number }) =>
      m.audioUrl
        ? `Mensagem de voz • ${formatVoiceDuration(m.audioDuration ?? 0)}`
        : dmPreviewText(m.text);
    const dmThreadOf = (c: Contact, lastMsg: { text: string; audioUrl?: string; audioDuration?: number; at: number }): Thread => ({
      key: `dm:${c.uid}`,
      kind: 'dm',
      title: c.name,
      subtitle: subtitleOf(lastMsg),
      avatarName: c.name,
      avatarColor: c.color,
      avatarUrl: c.avatarUrl,
      at: lastMsg.at,
      contact: c,
    });
    const officialThreadOf = (last: { text: string; at: number } | undefined): Thread => ({
      key: 'official',
      kind: 'official',
      title: 'Fallou Oficial',
      subtitle: last ? last.text : OFFICIAL_WELCOME,
      avatarName: 'Fallou',
      avatarColor: '#7c3aed',
      // Foto do canal = pet institucional (Carismático), nunca o selo.
      avatarUrl: OFFICIAL_PET_AVATAR,
      at: last?.at ?? 0,
    });

    // 1) LOCAL NA HORA: a lista aparece já com o que está no aparelho,
    // sem esperar a nuvem (antes eram ~20 consultas em série antes de
    // mostrar qualquer conversa — a aba ficava "Carregando...").
    // Salas da carga anterior ficam até a nuvem confirmar (sem piscar).
    const localOut: Thread[] = [];
    for (const c of contacts.values()) {
      const local = localThreads[c.uid] ?? [];
      if (local.length > 0) localOut.push(dmThreadOf(c, local[local.length - 1]));
    }
    const officialLocal = localThreads[OFFICIAL_UID] ?? [];
    localOut.push(officialThreadOf(officialLocal[officialLocal.length - 1]));
    setThreads((prev) =>
      sortThreads([...prev.filter((t) => t.kind === 'room'), ...localOut]),
    );
    setLoading(false);

    // 2) NUVEM EM PARALELO: completa/atualiza a lista quando chegar.
    // Para a lista só interessa a ÚLTIMA mensagem de cada conversa —
    // antes buscava o histórico de 200 por contato. Perfis (visual
    // vestido) vão numa consulta só. Se a nuvem falhar, a lista local
    // continua na tela.
    const load = async () => {
      const contactList = [...contacts.values()];
      const [myRoom, cloudJoined, allRooms, freshProfiles, lastDms, lastOfficialCloud] =
        await Promise.all([
          fetchMyRoom(profile.uid),
          listJoinedRoomsOnCloud(profile.uid),
          fetchRooms(),
          getProfilesOnCloud(contactList.map((c) => c.uid)),
          Promise.all(contactList.slice(0, 60).map((c) => getLastDirectMessage(profile.uid, c.uid).catch(() => null))),
          getLastDirectMessage(profile.uid, OFFICIAL_UID),
        ]);
      if (!alive) return;
      const out: Thread[] = [];
      // Salas em que já entrou (última mensagem de cada uma, em paralelo).
      const joinedCodes = new Set(loadJoinedRooms());
      if (myRoom) joinedCodes.add(myRoom.code);
      for (const r of cloudJoined ?? []) joinedCodes.add(r.code);
      const myRooms = allRooms.filter((r) => joinedCodes.has(r.code) && !blocked.has(r.hostUid ?? ''));
      const lastRoomMsgs = await Promise.all(
        myRooms.map((r) => (r.dbId ? getLastRoomMessageOnCloud(r.dbId) : Promise.resolve(null))),
      );
      if (!alive) return;
      myRooms.forEach((r, i) => {
        const last = lastRoomMsgs[i];
        out.push({
          key: `room:${r.code}`,
          kind: 'room',
          title: r.name,
          subtitle: last
            ? last.audioUrl
              ? `${last.from}: Mensagem de voz • ${formatVoiceDuration(last.audioDuration ?? 0)}`
              : `${last.from}: ${dmPreviewText(last.text)}`
            : 'Sala que você participou — sem mensagens ainda',
          avatarName: r.name,
          avatarColor: r.color,
          at: last?.at ?? r.createdAt,
          room: r,
        });
      });
      // Contatos: última mensagem = a mais nova entre local e nuvem.
      contactList.forEach((c, i) => {
        const fresh = freshProfiles?.get(c.uid);
        if (fresh) {
          // A nuvem manda também na foto/nome/cor: antes só moldura e
          // balão atualizavam, e a foto removida pela staff (ou trocada)
          // ficava congelada na lista de conversas para sempre.
          c.name = fresh.name;
          c.color = fresh.color;
          c.avatarUrl = fresh.avatarUrl;
          c.coverPhotos = fresh.coverPhotos;
          c.photoRemovedAt = fresh.photoRemovedAt;
          // Moldura conferida (C1): Oficial só no UID 1, Constelação
          // do baú só a do pet da pessoa.
          c.petId = fresh.petId ?? c.petId;
          c.frameId = sanitizeFrameForUid(c.uid, fresh.frameId, { petId: c.petId });
          c.bubbleId = fresh.bubbleId;
          recordCloudContact(fresh);
        }
        const local = localThreads[c.uid] ?? [];
        const localLast = local[local.length - 1];
        const cloudLast = lastDms[i];
        const lastMsg =
          cloudLast && (!localLast || cloudLast.at > localLast.at) ? cloudLast : localLast;
        if (lastMsg) out.push(dmThreadOf(c, lastMsg));
      });
      // Canal oficial (UID 0): idem.
      const officialLocalLast = officialLocal[officialLocal.length - 1];
      const lastOfficial =
        lastOfficialCloud && (!officialLocalLast || lastOfficialCloud.at > officialLocalLast.at)
          ? lastOfficialCloud
          : officialLocalLast;
      out.push(officialThreadOf(lastOfficial));
      const sorted = sortThreads(out);
      out.length = 0;
      out.push(...sorted);
      if (alive) setThreads(out);
    };
    void load().catch(() => { /* lista local continua; próximo abrir tenta de novo */ });
    return () => {
      alive = false;
    };
    // recarrega também quando seguir/deixar de seguir muda as listas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followTick]);

  // Não lidas ao vivo: DM nova com a aba aberta atualiza a bolinha da lista
  // (antes só recarregava ao trocar de aba).
  useEffect(() => {
    const refresh = () => setUnreadState(loadUnread());
    window.addEventListener('fallou:dm-updated', refresh);
    return () => window.removeEventListener('fallou:dm-updated', refresh);
  }, []);

  const openThread = (t: Thread) => {
    setOpen(t);
    if ((unread[t.key] ?? 0) > 0) {
      setUnread(t.key, 0);
      setUnreadState(loadUnread());
      window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: t.contact?.uid } }));
    }
  };

  /** Excluir todas as conversas (DMs): apaga na nuvem e no aparelho. */
  const confirmDeleteAllDMs = async () => {
    if (deleting) return;
    setDeleting(true);
    let ok = false;
    try {
      ok = await deleteAllMyDMs(profile.uid);
    } finally {
      setDeleting(false);
    }
    // Sem confirmação da nuvem (S5): modal fica aberto e o toast do
    // evento fallou:dm-delete-failed explica — nada some fingindo.
    if (!ok) return;
    setOpen(null);
    setShowDeleteConfirm(false);
    // Recarrega a lista: as DMs somem; salas e avisos ficam.
    setFollowTick((t) => t + 1);
  };

  /** Apagar só a conversa escolhida na lista (nunca o Oficial). */
  const confirmDeleteTarget = async () => {
    if (deletingTarget || !deleteTarget || deleteTarget.kind !== 'dm' || !deleteTarget.contact) return;
    setDeletingTarget(true);
    let ok = false;
    try {
      ok = await deleteDmWith(profile.uid, deleteTarget.contact.uid);
    } finally {
      setDeletingTarget(false);
    }
    if (!ok) return; // toast do evento explica; modal fica
    setDeleteTarget(null);
    setFollowTick((t) => t + 1);
  };

  // DM pedida pelo botão "Mandar mensagem" do perfil: abre a conversa com
  // a pessoa (cria a thread na hora quando ainda não há mensagens).
  useEffect(() => {
    if (!openDmUid || loading) return;
    const existing = threads.find((t) => t.kind === 'dm' && t.contact?.uid === openDmUid);
    if (existing) {
      openThread(existing);
      onDmOpened?.();
      return;
    }
    let alive = true;
    void (async () => {
      const c =
        getContact(openDmUid) ??
        (await getUserProfile(openDmUid)) ?? {
          // Contato desconhecido (ex.: perfil apagado da nuvem): abre a
          // conversa mesmo assim com o UID, em vez de falhar em silêncio.
          uid: openDmUid,
          name: `Usuário ${openDmUid}`,
          color: '#8b5cf6',
        };
      if (!alive) {
        onDmOpened?.();
        return;
      }
      openThread({
        key: `dm:${c.uid}`,
        kind: 'dm',
        title: c.name,
        subtitle: '',
        avatarName: c.name,
        avatarColor: c.color,
        avatarUrl: c.avatarUrl,
        at: Date.now(),
        contact: c,
      });
      onDmOpened?.();
    })();
    return () => {
      alive = false;
    };
    // só quando chega um pedido novo de DM
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDmUid, loading]);

  const friends = useMemo(() => {
    // Amigos = follow mútuo (S14, mesmo critério do FollowList):
    // seguindo ∩ seguidores. Contato conhecido de sala/Planeta não
    // é amigo só por ter aparecido neste aparelho.
    const follows = loadFollows();
    const blocked = loadBlockedUids();
    const followerUids = new Set(follows.followers.map((c) => c.uid));
    const map = new Map<string, Contact>();
    for (const c of follows.following) {
      if (c.uid !== profile.uid && !blocked.has(c.uid) && followerUids.has(c.uid)) map.set(c.uid, c);
    }
    return [...map.values()];
  }, [profile.uid, followTick]);

  // Apelidos e históricos locais lidos UMA vez por carga (antes cada item
  // da lista relia/reparseava o JSON inteiro do localStorage).
  const remarks = useMemo(() => loadRemarks(), [followTick, threads]);
  const nameOf = (uid: string, name: string) => remarks[uid]?.remark?.trim() || name;
  const allLocalThreads = useMemo(() => loadAllDmThreads(), [followTick, threads]);

  const friendUids = new Set(friends.map((c) => c.uid));
  const shown =
    tab === 'all'
      ? threads
      : tab === 'official'
        ? threads.filter((t) => t.kind === 'official')
        : threads.filter((t) => t.kind === 'dm' && t.contact && friendUids.has(t.contact.uid));

  return (
    <div className="tab-shell em-mensagens min-h-full pb-28">
      <header className="tab-header">
        <div className="em-msg-topo mx-auto max-w-3xl px-4 py-2.5">
          <h1 className="em-msg-titulo">Mensagens</h1>
          {/* Filtro compacto (combinado A): sem fileira de abas
              gastando altura, sem perder Amigos/Oficial. */}
          <div className="em-filtro" role="group" aria-label="Filtrar conversas">
            {(
              [
                { id: 'all', label: 'Todas' },
                { id: 'friends', label: 'Amigos' },
                { id: 'official', label: 'Oficial' },
              ] as { id: Tab; label: string }[]
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                data-testid={`msg-tab-${t.id}`}
                aria-pressed={tab === t.id}
              >
                {t.label}
              </button>
            ))}
          </div>
          {threads.some((t) => t.kind === 'dm') && (
          <button
            onClick={() => setShowDeleteConfirm(true)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint/50 active:scale-90 active:bg-paper/10"
            aria-label="Excluir conversas"
            title="Excluir conversas"
          >
            <Icon name="trash" size={20} />
          </button>
          )}
        </div>
      </header>

      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={() => setShowDeleteConfirm(false)}>
          <div
            role="dialog" aria-label="Excluir todas as conversas"
            className="em-apagar-folha ux-pop w-full max-w-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-lg font-bold text-paper">Excluir todas as conversas?</p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              Isso apaga as conversas com pessoas, para você e para a outra pessoa. Não dá para desfazer.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              O canal Fallou Oficial fica — não entra nisso, ele fica fixo no topo.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                className="em-apagar-cancelar active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={() => void confirmDeleteAllDMs()}
                disabled={deleting}
                className="em-apagar-perigo active:scale-95 disabled:opacity-50"
              >
                {deleting ? 'Excluindo...' : 'Excluir todas'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && deleteTarget.kind === 'dm' && deleteTarget.contact && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={() => setDeleteTarget(null)}>
          <div role="dialog" aria-label="Apagar esta conversa" className="em-apagar-folha ux-pop w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg font-bold text-paper">Apagar esta conversa?</p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              Isso apaga as mensagens com <b className="text-paper">{deleteTarget.title}</b> para você e para a outra pessoa. Não dá para desfazer.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              O canal <b className="text-paper">Fallou Oficial</b> não entra nisso — ele fica fixo no topo.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button onClick={() => setDeleteTarget(null)} className="em-apagar-cancelar active:scale-95">Cancelar</button>
              <button onClick={() => void confirmDeleteTarget()} disabled={deletingTarget} className="em-apagar-perigo active:scale-95 disabled:opacity-50">
                {deletingTarget ? 'Apagando...' : 'Apagar conversa'}
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-3xl px-4 pt-2">
        {!online && (
          <div role="status" className="em-aviso-offline mb-3">
            <span className="shrink-0 text-voicecyan"><Icon name="chat" size={22} /></span>
            <div className="min-w-0">
            <p className="text-sm font-semibold text-paper">Sem conexão agora</p>
            <p className="mt-0.5 text-xs leading-relaxed text-faint/80">
              Mostrando as conversas salvas neste aparelho. Presença e mensagens novas
              só voltam quando a conexão voltar — nada aqui finge estar ao vivo.
            </p>
            <button
              onClick={() => setFollowTick((t) => t + 1)}
              className="mt-2 min-h-11 rounded-full bg-brand px-5 text-sm font-semibold text-paper active:scale-95"
            >
              Tentar de novo
            </button>
            </div>
          </div>
        )}
        {loading && <SkeletonList rows={6} />}
        {!loading && tab === 'friends' && (
          <p className="px-1 pb-2 text-[13px] leading-relaxed text-faint/80">
            Amigo é quem segue você de volta. Quem você só conheceu numa sala fica em Todas.
          </p>
        )}
        {!loading && tab !== 'friends' && shown.length === 0 && (
          <div className="py-12 text-center">
            <div className="mx-auto flex justify-center">
              <Pet size={88} />
            </div>
            <p className="mt-3 text-base font-semibold text-paper">Nenhuma conversa ainda</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              Entre numa sala e converse no chat — a conversa da sala aparece aqui depois.
            </p>
          </div>
        )}

        {tab === 'friends' && shown.length === 0 ? (
          <div className="ux-stagger">
            {friends.map((c) => {
              const dms = allLocalThreads[c.uid] ?? [];
              const lastMsg = dms[dms.length - 1];
              return (
                <div key={c.uid} className="flex items-center gap-3 border-b border-paper/5 py-3">
                  <button
                    onClick={() => setSelected(c)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70"
                  >
                    <AvatarBadge name={c.name} color={c.color} size={52} imageUrl={c.avatarUrl} frameId={sanitizeFrameForUid(c.uid, c.frameId, { petId: c.petId })} ownerUid={c.uid} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="block truncate font-bold text-paper">
                          {nameOf(c.uid, c.name)}
                        </span>
                        <AdminBadges uid={c.uid} isAdmin={c.isAdmin} size={sealSizeForUid(c.uid)} />
                        <OfficialBadge uid={c.uid} />
                      </span>
                      <span className="block text-xs leading-relaxed text-faint/70 [overflow-wrap:anywhere]">
                        {remarks[c.uid]?.remark?.trim() ? `${c.name} • ` : ''}Amigo · UID {c.uid}
                        {lastMsg
                          ? ` • ${lastMsg.audioUrl ? `Mensagem de voz • ${formatVoiceDuration(lastMsg.audioDuration ?? 0)}` : dmPreviewText(lastMsg.text)}`
                          : ' • Toque para conversar'}
                      </span>
                    </span>
                  </button>
                  <button
                    onClick={() =>
                      openThread({
                        key: `dm:${c.uid}`,
                        kind: 'dm',
                        title: c.name,
                        subtitle: '',
                        avatarName: c.name,
                        avatarColor: c.color,
                        avatarUrl: c.avatarUrl,
                        at: Date.now(),
                        contact: c,
                      })
                    }
                    className="em-amigo-chat active:scale-90"
                    aria-label={`Conversar com ${c.name}`}
                  >
                    <Icon name="chat" size={18} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="ux-stagger">
          {shown.map((t) => {
            const isOfficial = t.kind === 'official';
            const isOwner = t.kind === 'dm' && t.contact?.uid === '1';
            return (
            <div
              key={t.key}
              className={
                isOfficial
                  ? // Cartão de canal fixo no topo (combinado A): alfinete +
                    // FIXO + pet institucional de foto; selo oficial só
                    // pequeno como etiqueta ao lado do nome, nunca avatar.
                    'em-oficial-card mb-2 flex w-full items-center gap-3 px-3 py-3'
                  : isOwner
                    ? 'em-thread-dono mb-1 flex w-full items-center gap-3 px-3 py-3'
                    : 'em-thread-row flex w-full items-center gap-3 px-2 py-3'
              }
            >
              <button
                onClick={() => openThread(t)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-80"
                data-testid={`msg-thread-${t.key}`}
              >
              {isOfficial ? (
                <OfficialPetAvatar size={52} />
              ) : (
                <AvatarBadge name={t.avatarName} color={t.avatarColor} size={52} imageUrl={t.avatarUrl} frameId={t.contact ? sanitizeFrameForUid(t.contact.uid, t.contact.frameId, { petId: t.contact.petId }) : undefined} ownerUid={t.contact?.uid} />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* Dono nunca trunca: nome inteiro quebra de linha se
                      precisar; os demais cortam com reticências. */}
                  <span className={isOwner ? 'font-bold text-paper [overflow-wrap:anywhere]' : 'truncate font-bold text-paper'}>
                    {t.kind === 'dm' && t.contact ? nameOf(t.contact.uid, t.title) : t.title}
                  </span>
                  {t.kind === 'dm' && t.contact && (
                    <AdminBadges uid={t.contact.uid} isAdmin={t.contact.isAdmin} size={sealSizeForUid(t.contact.uid)} />
                  )}
                  {t.kind === 'dm' && t.contact && <OfficialBadge uid={t.contact.uid} size={18} />}
                  {t.kind === 'room' && family && t.room?.hostUid === profile.uid && (
                    <span className="shrink-0 rounded-full bg-brand/20 px-2 py-0.5 text-[11px] font-semibold text-paper ring-1 ring-brand/40">
                      Família {family.name}
                    </span>
                  )}
                  {isOfficial && (
                    <>
                      <OfficialBadge size={18} />
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink/60 px-2 py-0.5 text-[11px] font-bold tracking-wide text-voicecyan ring-1 ring-voicecyan/50">
                        <Icon name="pin" size={12} /> FIXO
                      </span>
                    </>
                  )}
                </span>
                {isOfficial && (
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-faint/70">
                    Canal da plataforma · só leitura
                  </span>
                )}
                {/* Prévia inteira legível: até 2 linhas quebrando, em vez
                    de uma linha truncada que esconde o sentido. */}
                <span className={`block text-sm leading-snug [overflow-wrap:anywhere] [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden ${(unread[t.key] ?? 0) > 0 ? 'font-semibold text-paper' : 'text-faint/70'}`}>{t.subtitle}</span>
                {t.kind === 'room' && t.room && online && typeof t.room.participants === 'number' && t.room.participants > 0 && (
                  <span className="flex items-center gap-1 text-xs text-voicecyan">
                    <Icon name="mic" size={13} /> {t.room.participants} {t.room.participants === 1 ? 'pessoa' : 'pessoas'} na sala agora
                    {t.room.hasPassword ? ' · pede PIN' : ''}
                  </span>
                )}
              </span>
              </button>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={`text-[11px] ${(unread[t.key] ?? 0) > 0 ? 'font-bold text-neonemerald' : 'text-faint/50'}`}>{formatThreadTime(t.at)}</span>
                {(unread[t.key] ?? 0) > 0 && (
                  <span className="ux-badge-pulse flex h-6 min-w-6 items-center justify-center rounded-full bg-neonemerald px-1.5 text-xs font-bold text-ink">
                    {unread[t.key]}
                  </span>
                )}
              </span>
                {t.kind === 'dm' && t.contact && (
                  <button
                    onClick={() => setDeleteTarget(t)}
                    data-testid={`msg-delete-${t.contact.uid}`}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-faint/60 active:scale-90 active:bg-red-500/15 active:text-red-300"
                    aria-label={`Apagar conversa com ${t.title}`}
                    title="Apagar conversa"
                  >
                    <Icon name="trash" size={18} />
                  </button>
                )}
                {t.kind === 'room' && t.room && (
                  <button
                    onClick={() => onJoinRoom(t.room!, t.room!.hostUid === profile.uid)}
                    data-testid={`msg-room-enter-${t.room.code}`}
                    className="em-entrar-sala flex min-h-11 items-center rounded-full bg-brand px-4 text-sm font-semibold text-paper active:scale-95"
                    aria-label={`Entrar na sala ${t.title}`}
                  >
                    Entrar
                  </button>
                )}
            </div>
            );
          })}
          {tab === 'friends' && friends.filter((c) => !shown.some((t) => t.contact?.uid === c.uid)).map((c) => (
            <div key={`friend-${c.uid}`} className="flex items-center gap-3 border-b border-paper/5 py-3">
              <AvatarBadge name={c.name} color={c.color} size={52} imageUrl={c.avatarUrl} frameId={sanitizeFrameForUid(c.uid, c.frameId, { petId: c.petId })} ownerUid={c.uid} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5"><span className="truncate font-bold text-paper">{nameOf(c.uid, c.name)}</span><AdminBadges uid={c.uid} isAdmin={c.isAdmin} size={sealSizeForUid(c.uid)} /><OfficialBadge uid={c.uid} /></span>
                <span className="block text-xs text-faint/70">Amigo · UID {c.uid} · toque para conversar</span>
              </span>
              <button onClick={() => openThread({ key: `dm:${c.uid}`, kind: 'dm', title: c.name, subtitle: '', avatarName: c.name, avatarColor: c.color, avatarUrl: c.avatarUrl, at: Date.now(), contact: c })}
                className="em-amigo-chat active:scale-90" aria-label={`Conversar com ${c.name}`}>
                <Icon name="chat" size={18} />
              </button>
            </div>
          ))}
          </div>
        )}
        {!loading && tab === 'friends' && (
          <div className="em-convite-amigos">
            <img src={OFFICIAL_PET_AVATAR} alt="Pet Carismático" loading="lazy" decoding="async" draggable={false} />
            <p className="mt-3 text-base font-bold text-paper">Conheça gente nas salas</p>
            <p className="mx-auto mt-1.5 max-w-xs text-[13px] leading-relaxed text-faint/80">
              Siga quem você curtir no Planeta ou numa sala. Quando a pessoa seguir você também, ela aparece aqui como amiga.
            </p>
          </div>
        )}
      </main>

      {open && (
        <ThreadView
          key={open.key}
          thread={open}
          profile={profile}
          onClose={() => setOpen(null)}
          onThreadDeleted={() => setFollowTick((t) => t + 1)}
          onJoinRoom={onJoinRoom}
          onOpenUser={setSelected}
        />
      )}
      {selected && (
        <Suspense fallback={null}><UserProfile contact={selected} me={profile} onBack={() => setSelected(null)} onFollowChange={() => setFollowTick((t) => t + 1)} onJoinRoom={(room) => onJoinRoom(room, room.hostUid === profile.uid)} /></Suspense>
      )}
    </div>
  );
}

function ThreadView({
  thread,
  profile,
  onClose,
  onThreadDeleted,
  onJoinRoom,
  onOpenUser,
}: {
  thread: Thread;
  profile: Profile;
  onClose: () => void;
  /** Chamado depois de apagar só esta conversa (recarrega a lista). */
  onThreadDeleted?: () => void;
  onJoinRoom: (room: RoomInfo, isHost: boolean) => void;
  onOpenUser: (c: Contact) => void;
}) {
  interface ThreadMsg {
    id: string;
    fromUid?: string;
    from: string;
    text: string;
    audioUrl?: string;
    audioDuration?: number;
    at: number;
    status?: 'sending' | 'sent' | 'failed';
    readAt?: number;
  }
  // Histórico LOCAL já no primeiro render (sem tela vazia piscando);
  // a nuvem funde em seguida no efeito, sem duplicar.
  const [messages, setMessages] = useState<ThreadMsg[]>(() => {
    if (thread.kind === 'official') {
      const localSent =
        profile.uid === '1'
          ? loadOfficialSent().map((s) => ({ id: s.id, fromUid: OFFICIAL_UID, text: s.text, at: s.at }))
          : [];
      const local = mergeDmThreads(loadDmThread(OFFICIAL_UID), localSent);
      return [
        { id: 'official-1', from: 'Fallou Oficial', text: OFFICIAL_WELCOME, at: 0 },
        ...local.map((m) => ({ id: m.id, fromUid: OFFICIAL_UID, from: 'Fallou Oficial', text: m.text, at: m.at })),
      ];
    }
    if (thread.kind === 'dm' && thread.contact) {
      const c = thread.contact;
      return loadDmThread(c.uid).map((m) => ({
        id: m.id,
        fromUid: m.fromUid,
        from: m.fromUid === profile.uid ? profile.name : c.name,
        text: m.text,
        audioUrl: m.audioUrl,
        audioDuration: m.audioDuration,
        at: m.at,
        status: m.status,
        readAt: m.readAt,
      }));
    }
    return [];
  });
  // Balão vestido meu e nomes de exibição: uma leitura só, não por
  // mensagem (antes loadAccessories/displayName relia o localStorage
  // inteiro para cada bolha, a cada render).
  const myBubbleId = useMemo(() => loadAccessories().equipped['bubble'], []);
  const senderNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) {
      const uid = m.fromUid ?? '';
      if (!map.has(uid)) map.set(uid, displayName(uid, m.from));
    }
    return map;
  }, [messages]);
  const [loading, setLoading] = useState(thread.kind === 'room');
  // Rascunho local por conversa (P1): fica só neste aparelho,
  // rotulado na tela; enviar limpa. Nunca sincroniza sozinho.
  const draftKey = thread.kind === 'dm' && thread.contact
    ? `fallou.dmDraft:${profile.uid}:${thread.contact.uid}`
    : thread.kind === 'official'
      ? `fallou.dmDraft:${profile.uid}:official`
      : null;
  const [text, setText] = useState(() => {
    if (!draftKey) return '';
    try { return (localStorage.getItem(draftKey) ?? '').slice(0, 500); } catch { return ''; }
  });
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (text) localStorage.setItem(draftKey, text.slice(0, 500));
      else localStorage.removeItem(draftKey);
    } catch { /* aparelho sem espaço: rascunho só na tela */ }
  }, [draftKey, text]);
  const [sendingOfficial, setSendingOfficial] = useState(false);
  // Resultado da última transmissão oficial (quantos receberam).
  const [officialStatus, setOfficialStatus] = useState('');
  // Painel de administração (/pn no canal oficial: completo UID 1–3,
  // limitado UID 4–50; usuário comum não tem o campo).
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  // Painel retirado (migração 024): sem acesso confirmado na nuvem, o
  // campo do canal oficial nem aparece e /pn não abre nada. UID 1 é
  // completo na hora. Só confere no canal oficial (DM não espera rede).
  const panelAccess = useAdminPanelAccess(profile.uid, thread.kind === 'official');
  const online = useOnline();
  const [voiceError, setVoiceError] = useState('');
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [viewportH, setViewportH] = useState<number | undefined>(undefined);
  useEffect(() => { const vv = window.visualViewport; if (!vv) return; const update = () => setViewportH(vv.height); update(); vv.addEventListener('resize', update); vv.addEventListener('scroll', update); return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); }; }, []);
  const [showGift, setShowGift] = useState(false);
  // Presente na DM (frente presentes): não existe débito de presente
  // fora de sala no servidor, então o botão leva de verdade para a
  // sala pública da pessoa, onde o presente é enviado com débito
  // provado. Sem sala pública, diz isso — sem prévia fantasma.
  const [dmGiftRoom, setDmGiftRoom] = useState<
    | { status: 'loading' }
    | { status: 'found'; room: RoomInfo }
    | { status: 'none' }
    | { status: 'error' }
  >({ status: 'loading' });
  const openDmGift = () => {
    setShowGift(true);
    if (thread.kind !== 'dm' || !thread.contact) return;
    const peerUid = thread.contact.uid;
    setDmGiftRoom({ status: 'loading' });
    void fetchRooms()
      .then((all) => {
        // Sala privada de outra pessoa não vaza nem aqui (mesma
        // regra do perfil): só sala pública entra no caminho.
        const found = all.find((r) => r.hostUid === peerUid && !r.isPrivate);
        setDmGiftRoom(found ? { status: 'found', room: found } : { status: 'none' });
      })
      .catch(() => setDmGiftRoom({ status: 'error' }));
  };
  // Excluir SÓ esta conversa (DM): confirmação antes de apagar.
  const [showDeleteOneConfirm, setShowDeleteOneConfirm] = useState(false);
  const [peerBlocked, setPeerBlocked] = useState(() => thread.kind === 'dm' && thread.contact ? isDmPeerBlocked(thread.contact.uid) : false);
  const [dmNotice, setDmNotice] = useState('');
  const [ownerCardDismissed, setOwnerCardDismissed] = useState(false);
  useBackClose(true, onClose, BACK_PRIORITY.screen, 'conversa');
  useBackClose(showStickers, () => setShowStickers(false), BACK_PRIORITY.sheet, 'figurinhas');
  useBackClose(showGift, () => setShowGift(false), BACK_PRIORITY.sheet, 'presente-privado');
  useBackClose(showDeleteOneConfirm, () => setShowDeleteOneConfirm(false), BACK_PRIORITY.modal, 'confirmar-excluir-conversa');
  const [deletingOne, setDeletingOne] = useState(false);
  const [, showDeleteToast] = useToast();
  // Sessão sem vínculo (089 final): aviso honesto na conversa, sem
  // travar entrada nem fingir envio. UID 1 fica fora: o oficial dele
  // é pelo e-mail verificado do dono, não pelo vínculo comum.
  useEffect(() => {
    if (profile.uid === '1' || thread.kind === 'room') return;
    let alive = true;
    void checkDmCloudSession(profile.uid).then((linked) => {
      if (alive && linked === false) setDmNotice(DM_UNLINKED_MESSAGE);
    });
    const onUnlinked = () => setDmNotice(DM_UNLINKED_MESSAGE);
    window.addEventListener('fallou:dm-unlinked', onUnlinked);
    return () => {
      alive = false;
      window.removeEventListener('fallou:dm-unlinked', onUnlinked);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onFailed = () =>
      showDeleteToast('Não consegui excluir agora — a nuvem não confirmou. Confira a internet e tente de novo; nada foi apagado.', { kind: 'error' });
    window.addEventListener('fallou:dm-delete-failed', onFailed);
    return () => window.removeEventListener('fallou:dm-delete-failed', onFailed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Rolagem da conversa (caça-bugs S1): abre no fim, mensagem nova
  // entra visível; quem rolou para cima lendo histórico não é
  // arrastado — ganha botão "mensagens novas" para descer.
  const mainRef = useRef<HTMLElement | null>(null);
  const stickToBottomRef = useRef(true);
  const initialScrollDoneRef = useRef(false);
  const lastMsgIdRef = useRef<string | null>(null);
  const [unseenBelow, setUnseenBelow] = useState(0);
  const scrollToBottom = (smooth = false) => {
    const el = mainRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    stickToBottomRef.current = true;
    setUnseenBelow(0);
  };
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last) return;
    const isNewLast = lastMsgIdRef.current !== last.id;
    const firstLoad = !initialScrollDoneRef.current;
    lastMsgIdRef.current = last.id;
    const mine = last.fromUid === profile.uid;
    // Histórico da nuvem fundindo (mesma última, mais mensagens
    // acima) também desce se eu estava no fim — senão o fim foge.
    if (!isNewLast && !firstLoad && !stickToBottomRef.current) return;
    if (firstLoad || stickToBottomRef.current || mine) {
      initialScrollDoneRef.current = true;
      // Depois do paint (histórico da nuvem/fotos mudam a altura).
      requestAnimationFrame(() => scrollToBottom(false));
    } else if (isNewLast) {
      setUnseenBelow((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // Conversa aberta: registra a chave para o contador de não lidas e
  // o toast global não tratarem como nova o que está sendo lido agora.
  useEffect(() => {
    setOpenDmThread(thread.key);
    return () => setOpenDmThread(null);
  }, [thread.key]);

  // Presença online no cabeçalho da DM: SÓ para amigos (follow mútuo).
  // Quem não é amigo não vê nada — nem a consulta é feita. Sem registro
  // (migração 018 ainda não aplicada), o subtítulo continua o UID.
  const dmFriend = thread.kind === 'dm' && !!thread.contact && isFriend(thread.contact.uid);
  const presence = useFriendPresence(thread.contact?.uid, dmFriend);
  const presenceText = dmFriend ? formatLastSeen(presence.lastSeenAt, presence.now) : '';

  /** Excluir só esta conversa (DM): apaga na nuvem e no aparelho. */
  const confirmDeleteOneDm = async () => {
    if (deletingOne || thread.kind !== 'dm' || !thread.contact) return;
    setDeletingOne(true);
    let ok = false;
    try {
      ok = await deleteDmWith(profile.uid, thread.contact.uid);
    } finally {
      setDeletingOne(false);
    }
    // Nuvem recusou (S5): conversa e confirmação ficam, toast avisa.
    if (!ok) return;
    setShowDeleteOneConfirm(false);
    onThreadDeleted?.();
    onClose();
  };

  useEffect(() => {
    if (thread.kind === 'official') {
      // Canal da conta Fallou Oficial (UID 0): boas-vindas + tudo que
      // chegou dela na nuvem (transmissões e avisos de entrega), fundido
      // com o espelho local. Para o UID 1, o histórico local do que ele
      // transmitiu entra junto (deduplicado por conteúdo com a nuvem).
      const toOfficial = (list: { id: string; text: string; at: number }[]): ThreadMsg[] =>
        list.map((m) => ({ id: m.id, fromUid: OFFICIAL_UID, from: 'Fallou Oficial', text: m.text, at: m.at }));
      const localSent =
        profile.uid === '1'
          ? loadOfficialSent().map((s) => ({ id: s.id, fromUid: OFFICIAL_UID, text: s.text, at: s.at }))
          : [];
      const local = mergeDmThreads(loadDmThread(OFFICIAL_UID), localSent);
      // Marcar como lida em paralelo com a busca do histórico.
      void markDirectMessagesRead(OFFICIAL_UID, profile.uid);
      void (async () => {
        const cloud = await listDirectMessages(profile.uid, OFFICIAL_UID, 200).catch(() => null);
        if (cloud) {
          const merged = mergeDmThreads(local, cloud);
          setMessages([
            { id: 'official-1', from: 'Fallou Oficial', text: OFFICIAL_WELCOME, at: 0 },
            ...toOfficial(merged),
          ]);
        }
      })();
      // Ao vivo: transmissão nova entra no canal aberto e zera as não lidas.
      return subscribeDirectMessages(profile.uid, (cloudMsg) => {
        if (cloudMsg.fromUid !== OFFICIAL_UID) return;
        receiveDm(OFFICIAL_UID, cloudMsg);
        setMessages((cur) =>
          cur.some((m) => m.id === cloudMsg.id)
            ? cur
            : [
                ...cur,
                {
                  id: cloudMsg.id,
                  fromUid: OFFICIAL_UID,
                  from: 'Fallou Oficial',
                  text: cloudMsg.text,
                  at: cloudMsg.at,
                },
              ],
        );
        void markDirectMessagesRead(OFFICIAL_UID, profile.uid);
        setUnread('official', 0);
        window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: OFFICIAL_UID } }));
      });
    }
    if (thread.kind === 'dm' && thread.contact) {
      const c = thread.contact;
      const toView = (list: { id: string; fromUid: string; text: string; audioUrl?: string; audioDuration?: number; at: number; status?: 'sending' | 'sent' | 'failed'; readAt?: number }[]) =>
        list.map((m) => ({
          id: m.id,
          fromUid: m.fromUid,
          from: m.fromUid === profile.uid ? profile.name : c.name,
          text: m.text,
          audioUrl: m.audioUrl,
          audioDuration: m.audioDuration,
          at: m.at,
          status: m.status,
          readAt: m.readAt,
        }));
      // Histórico local já está na tela; a nuvem completa em seguida
      // (migração 015) e marcar como lida vai em paralelo.
      void markDirectMessagesRead(c.uid, profile.uid);
      void (async () => {
        const cloud = await listDirectMessages(profile.uid, c.uid, 200).catch(() => null);
        if (cloud) setMessages(toView(mergeDmThreads(loadDmThread(c.uid), cloud)));
      })();
      // Ao vivo: DM que chega da nuvem entra na conversa aberta.
      return subscribeDirectMessages(profile.uid, (cloudMsg) => {
        if (cloudMsg.fromUid !== c.uid) return;
        receiveDm(c.uid, cloudMsg);
        setMessages((cur) => {
          if (cur.some((m) => m.id === cloudMsg.id)) return cur;
          return [
            ...cur,
            {
              id: cloudMsg.id,
              fromUid: cloudMsg.fromUid,
              from: c.name,
              text: cloudMsg.text,
              audioUrl: cloudMsg.audioUrl,
              audioDuration: cloudMsg.audioDuration,
              at: cloudMsg.at,
            },
          ];
        });
        void markDirectMessagesRead(c.uid, profile.uid);
        // A conversa está aberta: zera o contador de não lidas na hora
        // (a assinatura global do App já somou 1 — este limpa depois dela).
        setUnread(`dm:${c.uid}`, 0);
        window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: c.uid } }));
      });
    }
    if (thread.kind === 'room' && thread.room?.dbId) {
      void listMessages(thread.room.dbId, 100).then((list) => {
        setMessages(
          (list ?? []).map((m) => ({
            id: m.id,
            from: m.from,
            text: m.text,
            audioUrl: m.audioUrl,
            audioDuration: m.audioDuration,
            at: m.at,
          })),
        );
        setLoading(false);
      }).catch(() => setLoading(false));
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // DM aberta recarrega quando chega mensagem nova.
  useEffect(() => {
    if (thread.kind !== 'dm' || !thread.contact) return;
    const uid = thread.contact.uid;
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ uid?: string }>).detail;
      if (detail?.uid !== uid) return;
      const local = loadDmThread(uid);
      setMessages((cur) => {
        const byId = new Map(cur.map((m) => [m.id, m]));
        for (const m of local) {
          const existing =
            byId.get(m.id) ??
            cur.find(
              (x) =>
                x.fromUid === m.fromUid && x.text === m.text && Math.abs(x.at - m.at) < 15000,
            );
          if (existing) {
            byId.delete(existing.id);
            byId.set(m.id, { ...existing, id: m.id, status: m.status ?? existing.status, readAt: m.readAt ?? existing.readAt });
          } else {
            byId.set(m.id, {
              id: m.id,
              fromUid: m.fromUid,
              from: m.fromUid === profile.uid ? profile.name : thread.contact!.name,
              text: m.text,
              audioUrl: m.audioUrl,
              audioDuration: m.audioDuration,
              at: m.at,
              status: m.status,
              readAt: m.readAt,
            });
          }
        }
        return [...byId.values()].sort((a, b) => a.at - b.at);
      });
    };
    window.addEventListener('fallou:dm-updated', onUpdated);
    return () => window.removeEventListener('fallou:dm-updated', onUpdated);
  }, [thread.kind, thread.contact?.uid]);

  // Quem anuncia no canal oficial (check-up 2026-12-16, A2): o UID 1
  // transmite COMO Fallou Oficial; UID 2–3 com painel completo ativo
  // anunciam assinando cargo e nome, nunca como Fallou Oficial.
  const asOfficial = canBroadcastOfficial(profile.uid);
  const signedRole =
    !asOfficial && panelAccess.access === 'full' && (profile.uid === '2' || profile.uid === '3')
      ? (adminRoleLabel(profile.uid) ?? 'Super Admin')
      : null;

  const send = () => {
    // Canal oficial: /pn abre o painel de administração (completo para
    // UID 1–3, limitado para UID 4–50; usuário comum nem tem o campo,
    // então /pn não faz nada para ele). UID 4–50 digitando outra coisa
    // recebe o aviso, nada é transmitido.
    if (thread.kind === 'official') {
      const body = text.trim();
      if (!body || sendingOfficial) return;
      if (body.toLowerCase() === '/clear') {
        setText('');
        if (!asOfficial) {
          setOfficialStatus('Só o UID 1 pode usar o /clear no canal oficial.');
          return;
        }
        setOfficialStatus('Limpando o canal oficial...');
        void adminClearOfficial().then((r) => {
          if (r.ok) {
            try { localStorage.removeItem(OFFICIAL_SENT_KEY); } catch { /* ignora */ }
            clearLocalDmThread(OFFICIAL_UID);
            setUnread('official', 0);
            window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: OFFICIAL_UID } }));
            setMessages([{ id: 'official-1', from: 'Fallou Oficial', text: OFFICIAL_WELCOME, at: 0 }]);
            setOfficialStatus(`Canal oficial limpo para todos (${r.count ?? 0} mensagens apagadas).`);
          } else {
            setOfficialStatus(r.error ?? 'Não consegui limpar. Confira a conexão.');
          }
        }).catch(() => setOfficialStatus('Não consegui limpar. Confira a conexão e tente de novo.'));
        return;
      }
      if (body.toLowerCase() === '/pn') {
        setText('');
        // Confere de novo na hora: painel retirado não abre nada.
        void resolveAdminPanelAccess(profile.uid).then((access) => {
          if (access) setShowAdminPanel(true);
          else setOfficialStatus('Seu acesso ao painel de administração foi retirado.');
        }).catch(() => setOfficialStatus('Não consegui conferir seu acesso agora. Tente de novo.'));
        return;
      }
      // Comandos das salas oficiais (Gabriel, 2026-12-22): só no
      // chat oficial, nunca transmitidos. Abrir/fechar UID 1–3;
      // /help ADM/dono/staff UID 1–50. Servidor reconfere tudo.
      const officialCommand = parseOfficialCommand(body);
      if (officialCommand) {
        setText('');
        if (officialCommand.action === 'help') {
          if (!canSeeOfficialHelp(profile.uid)) {
            setOfficialStatus('O /help é só para ADM/dono no chat oficial.');
            return;
          }
          setSendingOfficial(true);
          void runOfficialRoomCommand('/help').then((res) => {
            setMessages((cur) => [...cur, {
              id: `official-help-${Date.now()}`, fromUid: OFFICIAL_UID,
              from: 'Fallou Oficial', text: res.data?.help ?? officialHelpText(), at: Date.now(),
            }]);
            setOfficialStatus('Comandos listados acima. Nada foi transmitido.');
          }).catch(() => setOfficialStatus('Comandos: ' + officialHelpText()))
            .finally(() => setSendingOfficial(false));
          return;
        }
        if (!canRunOfficialRoomCommand(profile.uid)) {
          setOfficialStatus('Só ADM/dono (UID 1–3) abre ou fecha sala oficial por comando.');
          return;
        }
        setSendingOfficial(true);
        setOfficialStatus('Executando comando da sala oficial...');
        void runOfficialRoomCommand(officialCommand.command).then(async (res) => {
          if (res.error || !res.data) {
            setOfficialStatus(res.error ?? 'Não consegui executar o comando agora.');
            return;
          }
          let message = res.data.message;
          // Fechar no banco não derruba quem já está no LiveKit:
          // a API oficial-close-evict remove não-donos e preserva
          // UID 1–3. Falha aqui é mostrada, nunca sucesso fingido.
          if (res.data.action === 'close' && res.data.code) {
            // Evict idempotente: tenta até 3x com pequena espera
            // enquanto houver erro ou failed>0. Status honesto no
            // fim — nunca "voz encerrada" se ainda ficou gente.
            let evict = await evictOfficialRoomVoice(res.data.code)
              .catch(() => null);
            for (let attempt = 1; attempt < 3
              && (!evict || evict.error || (evict.data?.failed ?? 0) > 0); attempt += 1) {
              setOfficialStatus(`${message} Derrubando a voz de quem ficou (tentativa ${attempt + 1} de 3)...`);
              await new Promise((r) => window.setTimeout(r, 1200 * attempt));
              evict = await evictOfficialRoomVoice(res.data.code)
                .catch(() => null);
            }
            if (!evict || evict.error || (evict.data?.failed ?? 0) > 0) {
              const failed = evict?.data?.failed ?? 0;
              message += failed > 0
                ? ` A sala fechou, mas ${failed} participante(s) ainda estão na voz depois de 3 tentativas. Feche de novo para tentar derrubar o resto.`
                : ` A sala fechou, mas a voz não caiu para todos: ${evict?.error ?? 'sem resposta do servidor'} (3 tentativas). Feche de novo para tentar de novo.`;
            } else if ((evict.data?.removed ?? 0) > 0) {
              message += ` Voz encerrada para ${evict.data?.removed} participante(s); donos UID 1–3 preservados.`;
            } else {
              message += ' Ninguém além dos donos UID 1–3 estava na voz.';
            }
          }
          setOfficialStatus(message);
          window.dispatchEvent(new CustomEvent('fallou:official-rooms-changed'));
        }).catch(() => setOfficialStatus('Não consegui executar o comando. Confira a conexão.'))
          .finally(() => setSendingOfficial(false));
        return;
      }
      if (body.startsWith('/')) {
        setText('');
        setOfficialStatus(canSeeOfficialHelp(profile.uid)
          ? 'Comando não reconhecido. Digite /help para ver todos os comandos.'
          : 'Comando não reconhecido no canal oficial.');
        return;
      }
      if (!asOfficial && !signedRole) {
        setOfficialStatus(
          'Só o UID 1 transmite como Fallou Oficial. UID 2 e 3 anunciam assinando com cargo e nome. Digite /pn para abrir o painel.',
        );
        return;
      }
      setSendingOfficial(true);
      setOfficialStatus(asOfficial ? 'Transmitindo...' : 'Enviando anúncio assinado...');
      // UID 1: histórico local da transmissão oficial. UID 2–3: o
      // anúncio já nasce assinado na própria tela, igual ao que todo
      // mundo recebe — nunca aparece como Fallou Oficial.
      const announcement = signedRole ? `[${signedRole}] ${profile.name}: ${body}` : body;
      const item = asOfficial
        ? saveOfficialSent(body)
        : { id: `signed-${Date.now()}`, text: announcement, at: Date.now() };
      setMessages((cur) => [
        ...cur,
        {
          id: item.id,
          // Assinado do UID 2–3 nasce como ele mesmo, nunca como
          // oficial — nem no espelho local desta tela (089).
          fromUid: asOfficial ? OFFICIAL_UID : profile.uid,
          from: asOfficial ? 'Fallou Oficial' : `[${signedRole}] ${profile.name}`,
          text: announcement,
          at: item.at,
        },
      ]);
      setText('');
      void (async () => {
       try {
        // Fan-out para TODAS as contas, incluindo a de quem enviou.
        // UID 1 vai pelo canal oficial (UID 0, Fallou Oficial sem
        // expor o UID 1); UID 2–3 vai como ele mesmo, assinado com
        // cargo e nome — o servidor (089) recusa from_uid 0 para
        // qualquer outro ator. Falha para alguém tenta de novo uma
        // vez; o resultado aparece na tela — nunca falha em silêncio.
        // Anúncio assinado de UID 2/3 só com ator verificado no
        // servidor (089 final): recusa conhecida desfaz o espelho
        // local, devolve o texto e ninguém recebe fingido.
        if (!asOfficial) {
          const verified = await canSendSignedStaffMessage(profile.uid);
          if (verified === false) {
            setMessages((cur) => cur.filter((m) => m.id !== item.id));
            setText(body);
            setOfficialStatus('Anúncio assinado exige conta da equipe verificada (e-mail confirmado e painel ativo). Ninguém recebeu.');
            return;
          }
        }
        const uids = await listAllUids();
        if (uids.length === 0) {
          setOfficialStatus('Não consegui listar os usuários — ninguém recebeu. Confira a internet e envie de novo.');
          setSendingOfficial(false);
          return;
        }
        let delivered = 0;
        const failed: string[] = [];
        for (let i = 0; i < uids.length; i += 20) {
          await Promise.all(
            uids.slice(i, i + 20).map(async (u) => {
              const first = await sendDirectMessage(asOfficial ? OFFICIAL_UID : profile.uid, u, announcement, undefined, asOfficial ? { official: true } : undefined).catch(() => false);
              if (first) delivered += 1;
              else failed.push(u);
            }),
          );
        }
        if (failed.length > 0) {
          const retry = [...failed];
          failed.length = 0;
          for (let i = 0; i < retry.length; i += 20) {
            await Promise.all(
              retry.slice(i, i + 20).map(async (u) => {
                const second = await sendDirectMessage(asOfficial ? OFFICIAL_UID : profile.uid, u, announcement, undefined, asOfficial ? { official: true } : undefined).catch(() => false);
                if (second) delivered += 1;
                else failed.push(u);
              }),
            );
          }
        }
        setOfficialStatus(
          failed.length === 0
            ? `${asOfficial ? 'Transmissão' : 'Anúncio assinado'} entregue para ${delivered} ${delivered === 1 ? 'usuário' : 'usuários'}.`
            : `Entregue para ${delivered} de ${uids.length} usuários. Falhou para: ${failed.join(', ')}.`,
        );
       } catch {
        setOfficialStatus('O envio falhou no meio. Confira a internet e envie de novo.');
       } finally {
        setSendingOfficial(false);
       }
      })();
      return;
    }
    if (thread.kind !== 'dm' || !thread.contact) return;
    const body = text.trim();
    if (!body) return;
    const msg = sendDm(thread.contact.uid, body, profile.uid);
    setMessages((cur) =>
      cur.some((m) => m.id === msg.id)
        ? cur
        : [...cur, { id: msg.id, fromUid: msg.fromUid, from: profile.name, text: msg.text, at: msg.at, status: msg.status }],
    );
    recordMessageSent();
    setText('');
  };

  const sendSticker = (petId: PetId) => {
    if (thread.kind !== 'dm' || !thread.contact) return;
    const msg = sendDm(thread.contact.uid, `[pet-sticker:${petId}]`, profile.uid);
    setMessages((cur) =>
      cur.some((m) => m.id === msg.id)
        ? cur
        : [...cur, { id: msg.id, fromUid: msg.fromUid, from: profile.name, text: msg.text, at: msg.at, status: msg.status }],
    );
    recordMessageSent();
    setShowStickers(false);
  };

  // Mensagem de voz na DM (item 7): o áudio sobe p/ o Cloudinary e só o link é guardado.
  const sendVoiceDm = async (blob: Blob, duration: number) => {
    if (uploadingVoice || !thread.contact) return;
    setVoiceError('');
    setUploadingVoice(true);
    const url = await uploadAudio(blob).catch(() => null);
    setUploadingVoice(false);
    if (!url) {
      setVoiceError('Não consegui enviar o áudio. Verifique sua internet e tente de novo.');
      return;
    }
    const msg = sendDmVoice(thread.contact.uid, url, duration, profile.uid);
    setMessages((cur) =>
      cur.some((m) => m.id === msg.id)
        ? cur
        : [
            ...cur,
            {
              id: msg.id,
              fromUid: msg.fromUid,
              from: profile.name,
              text: '',
              audioUrl: msg.audioUrl,
              audioDuration: msg.audioDuration,
              at: msg.at,
              status: msg.status,
            },
          ],
    );
    recordMessageSent();
  };

  return (
    <div className="fixed inset-x-0 top-0 z-50 flex flex-col bg-ink" style={{ height: viewportH ? viewportH + 'px' : '100dvh' }}>
      <header className="border-b border-paper/10 bg-ink/95">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-paper active:scale-90 active:bg-paper/10"
            aria-label="Voltar"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          {thread.contact ? (
          <button
            onClick={() => thread.contact && onOpenUser(thread.contact)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70"
            aria-label={`Ver perfil de ${thread.title}`}
          >
            <span className="relative shrink-0">
              {thread.kind === 'official' ? (
                <OfficialPetAvatar size={44} />
              ) : (
                <AvatarBadge name={thread.avatarName} color={thread.avatarColor} size={40} imageUrl={thread.avatarUrl} frameId={thread.contact ? sanitizeFrameForUid(thread.contact.uid, thread.contact.frameId, { petId: thread.contact.petId }) : undefined} ownerUid={thread.contact?.uid} />
              )}
              {online && <PresenceDot lastSeenAt={presence.lastSeenAt} now={presence.now} />}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-medium text-paper">
                {/* Dono (UID 1) sem truncar, igual na lista. */}
                <span className={thread.contact?.uid === '1' ? 'block [overflow-wrap:anywhere]' : 'block truncate'}>
                  {thread.kind === 'dm' && thread.contact
                    ? displayName(thread.contact.uid, thread.title)
                    : thread.title}
                </span>
                {thread.kind === 'dm' && thread.contact && (
                  <AdminBadges uid={thread.contact.uid} isAdmin={thread.contact.isAdmin} size={sealSizeForUid(thread.contact.uid, 'header')} />
                )}
                {thread.kind === 'official' ? <OfficialBadge size={18} /> : thread.contact && <OfficialBadge uid={thread.contact.uid} size={18} />}
              </span>
              {!online && thread.kind === 'dm' ? (
                <span className="block text-xs text-faint/60">Sem conexão — presença indisponível</span>
              ) : presenceText ? (
                <PresenceLabel lastSeenAt={presence.lastSeenAt} now={presence.now} />
              ) : (
                <span className="block text-xs text-faint/60">
                  {thread.kind === 'room'
                    ? 'Chat da sala'
                    : thread.kind === 'official'
                      ? 'Canal da plataforma · só leitura'
                      : thread.contact?.uid === '1'
                        ? 'Dono do Fallou'
                        : `UID ${thread.contact?.uid ?? ''}`}
                </span>
              )}
            </span>
          </button>
          ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="relative shrink-0">
              {thread.kind === 'official' ? (
                <OfficialPetAvatar size={44} />
              ) : (
                <AvatarBadge name={thread.avatarName} color={thread.avatarColor} size={40} imageUrl={thread.avatarUrl} />
              )}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-medium text-paper">
                <span className="block truncate">{thread.title}</span>
                {thread.kind === 'official' && (
                  <>
                    <OfficialBadge size={18} />
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink/60 px-2 py-0.5 text-[11px] font-bold tracking-wide text-voicecyan ring-1 ring-voicecyan/50">
                      <Icon name="pin" size={12} /> FIXO
                    </span>
                  </>
                )}
              </span>
              <span className="block text-xs text-faint/60">
                {thread.kind === 'official' ? 'Canal da plataforma · só leitura' : 'Chat da sala'}
              </span>
            </span>
          </div>
          )}
          {/* Fallou não tem chamadas: cabeçalho da DM só tem opções de segurança. */}
          {thread.kind === 'dm' && thread.contact && (
            <>
              <DmSafetyMenuButton myUid={profile.uid} peer={thread.contact} blocked={peerBlocked} onBlockedChange={setPeerBlocked} onNotice={setDmNotice} onOpenProfile={() => thread.contact && onOpenUser(thread.contact)} onDeleteConversation={() => setShowDeleteOneConfirm(true)} />
            </>
          )}
        </div>
      </header>

      <main ref={mainRef} data-testid="dm-thread-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
          stickToBottomRef.current = nearBottom;
          if (nearBottom) setUnseenBelow(0);
        }}
        className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-4"
        style={{ background: 'radial-gradient(circle at 15% 10%, rgba(139,92,246,0.10), transparent 45%), radial-gradient(circle at 85% 90%, rgba(6,182,212,0.08), transparent 45%)' }}>
        {!online && (
          <div role="status" className="mb-3 rounded-2xl bg-panel px-4 py-3 text-center ring-1 ring-voicecyan/40">
            <p className="text-sm font-semibold text-paper">Sem conexão agora</p>
            <p className="mt-0.5 text-xs leading-relaxed text-faint/80">
              Você está vendo o histórico salvo neste aparelho. Mensagem enviada agora
              fica marcada como não enviada até a conexão voltar.
            </p>
          </div>
        )}
        {/* Cartão anti-imitação do dono (selo grande real) no topo da
            conversa com o UID 1; nome inteiro + selo 24px no cabeçalho. */}
        {thread.kind === 'dm' && thread.contact?.uid === '1' && !ownerCardDismissed && (<div className="mb-3"><DmOwnerAntiImitationCard uid={thread.contact.uid} ownerName={thread.title} onDismiss={() => setOwnerCardDismissed(true)} /></div>)}
        {loading && <p className="py-8 text-center text-sm text-faint/70">Carregando histórico...</p>}
        {!loading && messages.length === 0 && (
          <div className="py-12 text-center">
            <div className="mx-auto flex justify-center">
              <Pet size={80} />
            </div>
            <p className="mt-3 text-base font-semibold text-paper">Nenhuma mensagem ainda</p>
            <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-faint/70">
              {thread.kind === 'room'
                ? 'Ninguém escreveu no chat desta sala ainda. Entre na sala e seja o primeiro.'
                : 'Envie a primeira mensagem abaixo.'}
            </p>
          </div>
        )}
        <div className="space-y-1.5 pb-4">
          {messages.map((m, mi) => {
            const mine = m.fromUid === profile.uid;
            const prev = messages[mi - 1];
            const newDay = m.at > 0 && (!prev || prev.at === 0 || new Date(prev.at).toDateString() !== new Date(m.at).toDateString());
            const grouped = !!prev && prev.fromUid === m.fromUid && !newDay && m.at - prev.at < 5 * 60 * 1000;
            // Balão de chat vestido: o meu ou o do contato (loja, migração 015).
            const bubbleId = mine ? myBubbleId : thread.contact?.bubbleId;
            const isSticker = /^\[pet-sticker:(astuto|carismatico|apaixonado|energetico|misterioso|ousado)\]$/.test(m.text.trim());
            return (
              <div key={m.id} className="contents">
              {newDay && (
                <div className="flex justify-center py-2" aria-label={dayLabel(m.at)}>
                  <span className="rounded-full bg-panel px-3 py-1 text-[11px] font-semibold text-faint ring-1 ring-paper/10">{dayLabel(m.at)}</span>
                </div>
              )}
              <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'} ${grouped ? '' : 'mt-2'}`}>
                <div
                  className={isSticker
                    ? 'max-w-[80%]'
                    : `em-bolha max-w-[80%] break-words px-3.5 py-2.5 text-sm leading-relaxed shadow-sm [overflow-wrap:anywhere] ${grouped ? 'rounded-[19px]' : mine ? 'rounded-[19px] rounded-br-md' : 'rounded-[19px] rounded-bl-md'} ${
                        mine ? 'em-bolha-minha bg-brand text-paper' : 'em-bolha-dela bg-panel text-paper ring-1 ring-paper/10'
                      } ${bubbleClassFor(bubbleId)}`}
                  style={isSticker ? undefined : bubbleStyleFor(bubbleId)}
                >
                  {!mine && thread.kind === 'room' && (
                    <p className="mb-0.5 text-xs font-semibold text-faint">
                      {senderNames.get(m.fromUid ?? '') ?? m.from}
                    </p>
                  )}
                  {m.audioUrl ? (
                    <VoicePlayer url={m.audioUrl} duration={m.audioDuration} />
                  ) : isSticker ? (
                    <img
                      src={PET_IMAGES[m.text.trim().slice(13, -1)]}
                      alt="Sticker do pet"
                      className="pet-float h-28 w-28 rounded-3xl object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    m.text
                  )}
                {m.at > 0 && (
                  <span className={`mt-1 flex items-center justify-end gap-1 text-[10px] leading-none ${mine ? 'text-paper/75' : 'text-faint/60'}`}>
                    {clockTime(m.at)}
                    {mine && thread.kind === 'dm' && m.status === 'sending' && <span aria-label="Enviando">…</span>}
                    {mine && thread.kind === 'dm' && m.status !== 'failed' && m.status !== 'sending' && !m.readAt && (
                      // Um check só: 'sent' é a nuvem confirmando o
                      // envio, não entrega no aparelho do outro (S4).
                      <span className="flex" aria-label="Enviado"><Icon name="check" size={13} /></span>
                    )}
                    {mine && thread.kind === 'dm' && m.readAt && (
                      <span className="flex text-voicecyan" aria-label="Lido"><Icon name="check" size={13} /><span className="-ml-2"><Icon name="check" size={13} /></span></span>
                    )}
                  </span>
                )}
              </div>
              {mine && thread.kind === 'dm' && m.status === 'failed' && (
                <span className="mt-0.5 flex items-center gap-2 px-1 text-[11px]">
                  <span className="font-bold text-red-300">Não enviado</span>
                  <button onClick={() => thread.contact && retryDm(thread.contact.uid, m.id, profile.uid)}
                    className="flex min-h-11 items-center font-semibold text-paper underline active:scale-95">Reenviar</button>
                </span>
              )}
              </div>
              </div>
            );
          })}
        </div>
      </main>

      {unseenBelow > 0 && (
        <button
          onClick={() => scrollToBottom(true)}
          data-testid="dm-new-messages-btn"
          className="absolute bottom-28 left-1/2 z-10 -translate-x-1/2 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-paper shadow-lg ring-1 ring-paper/25 active:scale-95"
        >
          {unseenBelow === 1 ? '1 mensagem nova' : `${unseenBelow} mensagens novas`} — tocar para ver
        </button>
      )}
      {dmNotice && <p role="status" className="mx-auto w-full max-w-3xl px-4 py-2 text-center text-sm font-medium text-paper bg-panel ring-1 ring-paper/15">{dmNotice}</p>}
      <footer className="em-composer border-t border-paper/10 pb-6">
        {voiceError && (
          <p className="mx-auto max-w-3xl px-4 pt-2 text-center text-xs text-red-300">{voiceError}</p>
        )}
        {thread.kind === 'official' && officialStatus && (
          <p className="mx-auto max-w-3xl px-4 pt-2 text-center text-xs font-medium text-faint/80">
            {officialStatus}
          </p>
        )}
        {thread.kind === 'dm' && showStickers && (
          <div className="mx-auto max-w-3xl px-4 pt-3">
            <p className="text-xs font-medium text-faint">Stickers do pet — toque para enviar</p>
            <div className="mt-2 grid grid-cols-6 gap-2">
              {PETS.map((pet) => (
                <button
                  key={pet.id}
                  onClick={() => sendSticker(pet.id)}
                  className="overflow-hidden rounded-2xl ring-1 ring-[var(--fallou-border)] transition active:scale-90"
                  aria-label={`Enviar sticker do pet ${pet.name}`}
                >
                  <img src={PET_IMAGES[pet.id]} alt="" className="aspect-square w-full object-cover" loading="lazy" decoding="async" />
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Composer 360px (combinado A): microfone 44 + stickers 44 +
            campo flexível + enviar 48, todos sempre visíveis com o
            teclado aberto; o campo encolhe, os botões não somem.
            Botão de presente (44px) ao lado dos stickers, sem
            expulsar microfone nem enviar. */}
        {thread.kind === 'official' && asOfficial && (
          <div className="mx-auto max-w-3xl px-4 pt-3">
            <div className="em-uid1-box" role="note">
              <p className="text-[13px] leading-relaxed text-faint/90">
                <b className="text-paper">Só você (UID 1) vê esta parte.</b> Você transmite como
                Fallou Oficial e é o único que pode limpar o canal para todos com{' '}
                <b className="font-mono text-paper">/clear</b>. Nenhum outro UID apaga o Oficial.
              </p>
            </div>
          </div>
        )}
        {draftKey && text.trim() && (
          <p className="mx-auto max-w-3xl px-4 pt-2 text-center text-[11px] font-medium text-faint/70" data-testid="dm-draft-local-note">
            Rascunho salvo neste aparelho — só você vê, ele não foi enviado.
          </p>
        )}
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-3">
          {thread.kind === 'dm' && peerBlocked && thread.contact ? (
            <DmBlockedBanner myUid={profile.uid} peer={thread.contact} onBlockedChange={setPeerBlocked} onNotice={setDmNotice} />
          ) : thread.kind === 'dm' ? (
            <>
              <VoiceRecorder onSend={sendVoiceDm} disabled={uploadingVoice} onActiveChange={setVoiceActive} />
              {!voiceActive && (
                <button
                  onClick={() => setShowStickers((v) => !v)}
                  className={`em-composer-btn active:scale-90 ${showStickers ? 'em-composer-btn-on' : ''}`}
                  aria-pressed={showStickers}
                  aria-label="Stickers do pet"
                >
                  <Icon name="paw" size={20} />
                </button>
              )}
              {!voiceActive && (
                <>
                  {/* Presente no privado: botão real. Não há débito
                      de cristal no servidor fora de sala
                      (gift_send_server exige sala), então a folha
                      leva para a sala pública da pessoa para
                      presentear lá — sem prévia fantasma. */}
                  <button
                    onClick={openDmGift}
                    data-testid="dm-gift-btn"
                    aria-expanded={showGift}
                    aria-label="Presente nesta conversa"
                    className="em-presente-btn active:scale-90"
                  >
                    <Icon name="gift" size={20} />
                  </button>
                  <input
                    value={text}
                    onChange={(e) => setText(e.target.value.slice(0, 500))}
                    placeholder="Escreva uma mensagem..."
                    enterKeyHint="send"
                    autoComplete="off"
                    className="min-h-11 min-w-0 flex-1 rounded-full bg-panel px-4 py-3 text-base outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') send();
                    }}
                  />
                  <button
                    onClick={send}
                    disabled={!text.trim()}
                    className="em-enviar flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90 disabled:opacity-40"
                    aria-label="Enviar"
                  >
                    <Icon name="send" size={18} />
                  </button>
                </>
              )}
            </>
          ) : thread.kind === 'room' && thread.room ? (
            <button
              onClick={() => onJoinRoom(thread.room!, thread.room!.hostUid === profile.uid)}
              className="min-h-11 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
            >
              Entrar na sala para conversar
            </button>
          ) : thread.kind === 'official' && panelAccess.access ? (
            <>
              <input
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, 500))}
                enterKeyHint="send"
                autoComplete="off"
                    placeholder={
                  asOfficial
                    ? 'Transmitir como Fallou Oficial... (/clear limpa, /pn painel)'
                    : signedRole
                      ? `Anunciar como [${signedRole}] ${profile.name}... (/pn abre o painel)`
                      : 'Digite /pn para abrir o painel'
                }
                className="min-h-11 min-w-0 flex-1 rounded-full bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') send();
                }}
              />
              <button
                onClick={send}
                disabled={sendingOfficial || !text.trim()}
                className="em-enviar flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90 disabled:opacity-40"
                aria-label="Transmitir"
              >
                <Icon name="send" size={18} />
              </button>
            </>
          ) : (
            <p className="w-full py-2 text-center text-[13px] leading-relaxed text-faint/70">
              Este é o canal oficial do app — não recebe respostas.
              <br />Sem lixeira aqui: o Oficial fica.
            </p>
          )}
        </div>
      </footer>

      {showGift && thread.kind === 'dm' && thread.contact && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60" onClick={() => setShowGift(false)}>
          <div
            role="dialog"
            aria-label="Presente nesta conversa"
            data-testid="dm-gift-sheet"
            className="em-presente-folha max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-base font-semibold text-paper">Presente para {displayName(thread.contact.uid, thread.title)}</p>
            <p className="mt-1 text-sm leading-relaxed text-faint/90">
              Presente se envia na sala de voz, com débito confirmado
              no servidor. Aqui na conversa nada é cobrado.
            </p>
            {dmGiftRoom.status === 'loading' && (
              <p className="mt-4 text-center text-sm font-medium text-faint/90" role="status">
                Procurando a sala de {displayName(thread.contact.uid, thread.title)}…
              </p>
            )}
            {dmGiftRoom.status === 'found' && (
              <>
                <p className="mt-3 rounded-2xl bg-panel px-4 py-3 text-sm leading-relaxed text-paper ring-1 ring-[var(--fallou-border)]">
                  Sala de {displayName(thread.contact.uid, thread.title)}: <b>{dmGiftRoom.room.name}</b>
                  {dmGiftRoom.room.hasPassword ? ' · pede senha para entrar' : ''}
                </p>
                <button
                  onClick={() => {
                    setShowGift(false);
                    onJoinRoom(dmGiftRoom.room, dmGiftRoom.room.hostUid === profile.uid);
                  }}
                  data-testid="dm-gift-join-room"
                  className="mt-4 min-h-11 w-full rounded-full bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Entrar na sala para presentear
                </button>
              </>
            )}
            {dmGiftRoom.status === 'none' && (
              <p className="mt-4 text-center text-sm leading-relaxed text-faint/90" role="status">
                {displayName(thread.contact.uid, thread.title)} não tem sala pública agora.
                Quando a pessoa estiver numa sala, o presente sai por lá —
                ou combine aqui e vocês se encontram numa sala.
              </p>
            )}
            {dmGiftRoom.status === 'error' && (
              <>
                <p className="mt-4 text-center text-sm leading-relaxed text-faint/90" role="alert">
                  Não consegui procurar a sala agora. Confira a internet e tente de novo.
                </p>
                <button
                  onClick={openDmGift}
                  className="mt-4 min-h-11 w-full rounded-full bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Procurar de novo
                </button>
              </>
            )}
            <button
              onClick={() => setShowGift(false)}
              className="mt-3 min-h-11 w-full rounded-full bg-panel py-3 text-sm font-semibold text-paper ring-1 ring-[var(--fallou-border)] active:scale-95"
            >
              Voltar para a conversa
            </button>
          </div>
        </div>
      )}
      {showDeleteOneConfirm && thread.kind === 'dm' && thread.contact && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={() => setShowDeleteOneConfirm(false)}>
          <div
            role="dialog" aria-label="Apagar esta conversa"
            className="em-apagar-folha w-full max-w-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-lg font-bold text-paper">Apagar esta conversa?</p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              Isso apaga as mensagens com <b className="text-paper">{thread.title}</b> para você e para a outra pessoa. Não dá para desfazer.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint/90">
              O canal <b className="text-paper">Fallou Oficial</b> não entra nisso — ele fica fixo no topo.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                onClick={() => setShowDeleteOneConfirm(false)}
                className="em-apagar-cancelar active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDeleteOneDm}
                disabled={deletingOne}
                className="em-apagar-perigo active:scale-95 disabled:opacity-50"
              >
                {deletingOne ? 'Apagando...' : 'Apagar conversa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdminPanel && panelAccess.access && (
        <Suspense fallback={null}><AdminPanel me={profile} onClose={() => setShowAdminPanel(false)} /></Suspense>
      )}
    </div>
  );
}
