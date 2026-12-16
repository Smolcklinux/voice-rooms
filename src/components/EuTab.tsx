import { lazy, Suspense, useEffect, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Profile, RoomInfo } from '../lib/types';
import { levelFromXp } from '../lib/level';
import { fetchMyRoom, syncProfile } from '../lib/roomsApi';
import {
  getFollowCounts,
  getVisitCount,
  isFriend,
  listCallHistory,
  listVisitors,
  loadAccessories,
  loadBlocked,
  loadFamily,
  loadFollows,
  loadReceivedGifts,
  loadWallet,
  type CallHistoryEntry,
  type ProfileVisitor,
} from '../lib/social';
import { KEYS, store } from '../lib/store';
import { AvatarBadge, Icon } from './icons';
import { RoomCover } from './RoomCover';
import { AdminBadges } from './AdminBadge';
import RoomEdit from './RoomEdit';
import FollowList from './FollowList';
import BlockedList from './BlockedList';
import NotificationsPanel from './NotificationsPanel';
import PrivacyPanel from './PrivacyPanel';
import { loadNotifPrefs, pushStatus } from '../lib/push';
// Perf: painel de moderação (só staff) carrega ao abrir.
const ModerationPanel = lazy(() => import('./ModerationPanel'));
const InvitePanel = lazy(() => import('./InvitePanel'));
import { FallouStarBadge } from './InvitePanel';
import TasksPanel from './TasksPanel';
import WealthLevel from './WealthLevel';
import Pet from './Pet';
import WalletPanel from './WalletPanel';
import AvatarPicker from './AvatarPicker';
import AccessoriesPanel from './AccessoriesPanel';
import PetStudio from './PetStudio';
import UserProfile from './UserProfile';
import {
  AristocracyPanel,
  FamilyPanel,
  MedalsPanel,
  ShopPanel,
  SvipPanel,
} from './EuPanels';
import { accountDeletionBlockReason, deleteAccount } from '../lib/account';
import { useAdminPanelAccess } from '../lib/admin';

/** Espera visível de painel lazy: toque não parece morto enquanto baixa. */
function PanelFallback({ text }: { text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[75] flex flex-col items-center justify-center gap-3 bg-ink/70 px-6 text-center"
    >
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-paper/20 border-t-paper" aria-hidden="true" />
      <p className="text-sm font-medium text-paper">{text}</p>
    </div>
  );
}

interface EuTabProps {
  profile: Profile;
  onProfileChange: (p: Profile) => void;
  onAwardXp: (n: number) => number | null;
  onJoinRoom: (room: RoomInfo, isHost: boolean) => void;
  onLogout: () => void;
  /** Vai para a aba Momento (atalho "Momento" da grade). */
  onGoMomento?: () => void;
  /** Abre a criação de sala (atalho "Minha sala" quando ainda não há sala). */
  onCreateRoom?: () => void;
}

type Panel =
  | 'none'
  | 'tasks'
  | 'wealth'
  | 'wallet'
  | 'svip'
  | 'aristocracy'
  | 'family'
  | 'shop'
  | 'medals'
  | 'accessories'
  | 'pet-studio'
  | 'followers'
  | 'blocked'
  | 'notifications'
  | 'privacy'
  | 'moderation'
  | 'avatar'
  | 'settings'
  | 'visitors'
  | 'calls'
  | 'invite'
  | 'invite-earn'
  | 'feedback'
  | 'cp'
  | 'profile';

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

interface FeedbackItem {
  text: string;
  at: number;
}

function loadFeedback(): FeedbackItem[] {
  return store.getJson<FeedbackItem[]>(KEYS.feedback, []);
}

/**
 * Aba Eu reorganizada (como o print do SoulChill — só a estrutura):
 * engrenagem no topo; foto, nome, UID e selos; Amigos | Seguindo |
 * Seguidores | Meus Visitantes; carteira; grades de atalhos; chamadas,
 * convite e feedback embaixo. Nada sumiu — os painéis antigos continuam
 * nos atalhos e na engrenagem. A página de perfil dedicada abre ao tocar
 * no nome ou na setinha (UserProfile).
 */
export default function EuTab({
  profile,
  onProfileChange,
  onAwardXp,
  onJoinRoom,
  onLogout,
  onGoMomento,
  onCreateRoom,
}: EuTabProps) {
  const [toast, showToast] = useToast();
  const [myRoom, setMyRoom] = useState<RoomInfo | null>(null);
  const [showEditRoom, setShowEditRoom] = useState(false);
  const [panel, setPanel] = useState<Panel>('none');
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [visitCount, setVisitCount] = useState(0);
  const [visitors, setVisitors] = useState<ProfileVisitor[]>([]);
  const [calls, setCalls] = useState<CallHistoryEntry[]>([]);
  const [feedback, setFeedback] = useState<FeedbackItem[]>(() => loadFeedback());
  const [feedbackText, setFeedbackText] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  // Exclusão de conta (configurações): confirmação forte em dois passos.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  // Moderação (denúncias) é ação de staff: painel retirado some com ela.
  const panelAccess = useAdminPanelAccess(profile.uid, Boolean(profile.isAdmin));

  const level = levelFromXp(profile.xp ?? 0);
  const wallet = loadWallet();
  const wealth = levelFromXp(wallet.totalGiftSpent);
  const follows = loadFollows();
  const friendsCount = follows.following.filter((c) => isFriend(c.uid)).length;
  const family = loadFamily();

  // Moldura de avatar vestida (acessório) — anel animado no AvatarBadge.
  const myFrameId = loadAccessories().equipped['frame'];

  // CP (parceiro): quem mais enviou presentes para mim.
  const cp = (() => {
    const totals = new Map<string, { name: string; total: number }>();
    for (const g of loadReceivedGifts()) {
      const cur = totals.get(g.fromName) ?? { name: g.fromName, total: 0 };
      cur.total += g.price;
      totals.set(g.fromName, cur);
    }
    let best: { name: string; total: number } | null = null;
    for (const v of totals.values()) if (!best || v.total > best.total) best = v;
    return best;
  })();

  useEffect(() => {
    void fetchMyRoom(profile.uid).then((r) => {
      if (r) setMyRoom(r);
    });
    void getFollowCounts(profile.uid, profile.uid).then((c) => {
      if (c) setCounts(c);
    });
    void getVisitCount(profile.uid).then((n) => setVisitCount(n));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);


  const openDeleteAccount = () => {
    setPanel('none');
    setDeleteStep(1);
    setDeleteUnderstood(false);
    setDeleteError('');
    setDeleteOpen(true);
  };

  const confirmDeleteAccount = async () => {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError('');
    const result = await deleteAccount(profile.uid).catch(() => ({
      ok: false as const,
      error: 'Não consegui excluir agora. Confira a internet e tente de novo.',
    }));
    setDeleteBusy(false);
    if (!result.ok) {
      // Falhou na nuvem: nada foi apagado, a conta continua logada.
      setDeleteError(result.error);
      return;
    }
    setDeleteOpen(false);
    // Mesmo caminho de "Sair da conta": volta para a tela de login.
    onLogout();
  };

  const openVisitors = async () => {
    setPanel('visitors');
    setVisitors(await listVisitors(profile.uid).catch(() => []));
  };

  const openCalls = () => {
    setCalls(listCallHistory());
    setPanel('calls');
  };

  // Item 58: feedback ainda NÃO tem canal de envio — salva só neste
  // aparelho e a tela diz isso, sem prometer que a equipe recebeu.
  const saveFeedbackLocally = () => {
    const text = feedbackText.trim();
    if (text.length < 2) {
      showToast('Escreva sua dúvida ou sugestão.');
      return;
    }
    const next = [{ text: text.slice(0, 500), at: Date.now() }, ...feedback].slice(0, 20);
    setFeedback(next);
    store.setJson(KEYS.feedback, next);
    setFeedbackText('');
    showToast('Feedback salvo neste aparelho. Ele ainda não foi enviado para a equipe.');
  };

  const inviteLink = myRoom
    ? `https://voice-rooms-nine.vercel.app/?sala=${myRoom.code}`
    : 'https://voice-rooms-nine.vercel.app/';

  const copyText = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg);
    } catch {
      showToast('Não consegui copiar.');
    }
  };

  const grid1: { id: Panel | 'cp'; label: string; icon: 'star' | 'shield' | 'gem' | 'users' | 'store' | 'heart' | 'medal' }[] = [
    { id: 'wealth', label: 'Nível', icon: 'star' },
    { id: 'svip', label: 'SVIP', icon: 'shield' },
    { id: 'aristocracy', label: 'Aristocracia', icon: 'gem' },
    { id: 'family', label: 'Família', icon: 'users' },
    { id: 'shop', label: 'Loja', icon: 'store' },
    { id: 'cp', label: 'CP', icon: 'heart' },
    { id: 'medals', label: 'Medalha', icon: 'medal' },
  ];

  const grid2: { id: 'tasks' | 'room' | 'accessories' | 'momento'; label: string; icon: 'calendar' | 'home' | 'sparkles' | 'zap'; badge?: number }[] = [
    { id: 'tasks', label: 'Tarefas', icon: 'calendar' },
    { id: 'room', label: 'Minha sala', icon: 'home' },
    { id: 'accessories', label: 'Meus acessórios', icon: 'sparkles' },
    { id: 'momento', label: 'Momento', icon: 'zap' },
  ];

  return (
    <div className="tab-shell min-h-full pb-28">
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-paper">Eu</h1>
          </div>
          <button
            onClick={() => setPanel('settings')}
            data-testid="eu-settings-btn"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
            aria-label="Configurações"
          >
            <Icon name="settings" size={20} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* identidade: altar social Fallou 2026 — foto emoldurada,
            pet companheiro ao lado e barras de nível */}
        <div className="fallou-featured relative overflow-hidden rounded-[24px] p-4 ring-1 ring-brand/25">
        <div className="flex items-center gap-4">
          <button
            onClick={() => setPanel('avatar')}
            aria-label="Trocar foto do perfil"
            className="shrink-0 rounded-full active:scale-95"
          >
            <AvatarBadge
              name={profile.name}
              color={profile.color}
              size={84}
              fontSize={34}
              imageUrl={profile.avatarUrl}
              frameId={myFrameId}
              petId={profile.petId}
            />
          </button>
          <div className="min-w-0 flex-1">
            <button
              onClick={() => setPanel('profile')}
              data-testid="eu-open-profile"
              className="flex max-w-full items-center gap-1 text-left active:scale-[0.98]"
            >
              <span className="truncate text-lg font-bold text-paper">{profile.name}</span>
              <AdminBadges uid={profile.uid} isAdmin={profile.isAdmin} />
              <FallouStarBadge />
              <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
            </button>
            <p className="mt-0.5 text-sm text-faint/70">
              UID: <span className="font-bold text-paper">{profile.uid}</span>
              {profile.isAdmin && (
                <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-medium text-mist ring-1 ring-paper/20">
                  Administrador
                </span>
              )}
            </p>
          </div>
          <button
            onClick={() => setPanel('pet-studio')}
            data-testid="eu-open-pet-studio"
            aria-label="Editar seu pet"
            className="shrink-0 text-center active:scale-95"
          >
            <Pet size={64} />
            <p className="mt-1 text-[11px] font-medium text-[#c4b5fd]">
              Seu pet
            </p>
          </button>
        </div>
        <div className="mt-4 grid gap-2.5">
          <button onClick={() => setPanel('wealth')} className="text-left active:scale-[0.99]">
            <span className="flex items-center justify-between text-xs font-semibold">
              <span className="text-voicecyan">Nível Social Lv.{level.level}</span>
              <span className="text-faint">{level.xpInto}/{level.xpNeeded} XP</span>
            </span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-inkdeep/70">
              <span
                className="block h-full rounded-full bg-voicecyan"
                style={{ width: `${level.pct}%` }}
              />
            </span>
          </button>
          <button onClick={() => setPanel('wealth')} className="text-left active:scale-[0.99]">
            <span className="flex items-center justify-between text-xs font-semibold">
              <span className="text-solargoldsoft">Riqueza Lv.{wealth.level}</span>
              <span className="text-faint">{wealth.xpInto}/{wealth.xpNeeded}</span>
            </span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-inkdeep/70">
              <span
                className="block h-full rounded-full bg-solargold"
                style={{ width: `${wealth.pct}%` }}
              />
            </span>
          </button>
        </div>
        </div>

        {/* Amigos | Seguindo | Seguidores | Meus Visitantes */}
        <div className="mt-5 grid grid-cols-4 gap-2 text-center">
          {[
            { label: 'Amigos', value: friendsCount, onClick: () => setPanel('followers') },
            { label: 'Seguindo', value: counts?.following ?? follows.following.length, onClick: () => setPanel('followers') },
            { label: 'Seguidores', value: counts?.followers ?? follows.followers.length, onClick: () => setPanel('followers') },
            { label: 'Meus Visitantes', value: visitCount, onClick: () => void openVisitors() },
          ].map((s) => (
            <button
              key={s.label}
              onClick={s.onClick}
              data-testid={`eu-stat-${s.label}`}
              className="tab-card rounded-3xl px-2 py-3 active:scale-95"
            >
              <p className="text-lg font-bold text-paper">{s.value.toLocaleString('pt-BR')}</p>
              <p className="mt-0.5 text-[11px] font-medium leading-tight text-faint">{s.label}</p>
            </button>
          ))}
        </div>

        {/* carteira */}
        <button
          onClick={() => setPanel('wallet')}
          data-testid="eu-wallet-card"
          className="tab-card mt-4 flex w-full items-center gap-3 rounded-3xl p-4 text-left active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="wallet" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-paper">Minha carteira</span>
            <span className="block text-sm text-faint/70">
              {wallet.crystals.toLocaleString('pt-BR')} cristais • {wallet.gold.toLocaleString('pt-BR')} ouros
            </span>
          </span>
          <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
        </button>

        {/* Convide e Ganhe (Gabriel, 2026-12-14) */}
        <button
          onClick={() => setPanel('invite-earn')}
          data-testid="eu-invite-earn-card"
          className="mt-4 flex w-full items-center gap-3 rounded-3xl bg-panel p-4 text-left ring-1 ring-amber-400/40 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/20 text-amber-300">
            <Icon name="gift" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-paper">Convide e Ganhe</span>
            <span className="block text-sm text-faint">
              Seu link, baús de recompensa e o selo Fallou Star
            </span>
          </span>
          <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
        </button>

        {/* grade 1: Nível, SVIP, Aristocracia, Família, Loja, CP, Medalha */}
        <div className="tab-card mt-3 grid grid-cols-4 gap-2 rounded-3xl p-3">
          {grid1.map((s) => (
            <button
              key={s.id}
              onClick={() => setPanel(s.id as Panel)}
              data-testid={`eu-shortcut-${s.label}`}
              className="flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 active:scale-95"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-paper/10 text-mist">
                <Icon name={s.icon} size={22} />
              </span>
              <span className="text-[11px] font-medium leading-tight text-paper">{s.label}</span>
            </button>
          ))}
        </div>

        {/* grade 2: Tarefas, Minha sala, Meus acessórios, Momento */}
        <div className="tab-card mt-3 grid grid-cols-4 gap-2 rounded-3xl p-3">
          {grid2.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                if (s.id === 'room') {
                  if (myRoom) setShowEditRoom(true);
                  else if (onCreateRoom) onCreateRoom();
                  else showToast('Crie sua sala na aba Festa.');
                } else if (s.id === 'momento') {
                  if (onGoMomento) onGoMomento();
                  else showToast('Abra a aba Momento para publicar.');
                } else {
                  setPanel(s.id);
                }
              }}
              data-testid={`eu-shortcut-${s.label}`}
              className="flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 active:scale-95"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-paper/10 text-mist">
                <Icon name={s.icon} size={22} />
              </span>
              <span className="text-[11px] font-medium leading-tight text-paper">{s.label}</span>
            </button>
          ))}
        </div>

        {/* minha sala */}
        {myRoom && (
          <div className="mt-3 overflow-hidden rounded-2xl bg-panel ring-1 ring-paper/10">
            <RoomCover
              coverUrl={myRoom.coverUrl}
              name={myRoom.name}
              color={myRoom.cover ?? myRoom.color}
              className="h-28 w-full text-3xl"
            />
            <div className="p-4">
              <p className="flex items-center gap-2 font-medium text-paper">
                <Icon name="music" size={18} />
                Minha sala
              </p>
              <p className="mt-1 truncate text-sm text-faint/70">
                {myRoom.name} • Código: {myRoom.code}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => onJoinRoom(myRoom!, true)}
                  className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Entrar na sala
                </button>
                <button
                  onClick={() => setShowEditRoom(true)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                >
                  <Icon name="edit" size={16} />
                  Editar sala
                </button>
              </div>
            </div>
          </div>
        )}

        {/* chamadas, convite e feedback */}
        <div className="mt-3 overflow-hidden rounded-2xl bg-panel ring-1 ring-paper/10">
          <button
            onClick={openCalls}
            data-testid="eu-calls-row"
            className="flex w-full items-center gap-3 border-b border-paper/10 p-4 text-left active:bg-paper/5"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name="phone" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-paper">Histórico de chamadas</span>
              <span className="block text-sm text-faint/70">Suas chamadas de voz 1 a 1</span>
            </span>
            <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
          </button>
          <button
            onClick={() => setPanel('invite')}
            data-testid="eu-invite-row"
            className="flex w-full items-center gap-3 border-b border-paper/10 p-4 text-left active:bg-paper/5"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name="send" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-paper">Meu convite</span>
              <span className="block text-sm text-faint/70">Convide amigos para o Fallou Chat Voice</span>
            </span>
            <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
          </button>
          <button
            onClick={() => setPanel('feedback')}
            data-testid="eu-feedback-row"
            className="flex w-full items-center gap-3 p-4 text-left active:bg-paper/5"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name="chat" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-paper">Perguntas &amp; Feedback</span>
              <span className="block text-sm text-faint/70">Dúvidas e sugestões sobre o app</span>
            </span>
            <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
          </button>
        </div>

        {/* família (resumo — o painel completo abre na grade) */}
        <button
          onClick={() => setPanel('family')}
          data-testid="eu-family-card"
          className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-panel p-4 text-left ring-1 ring-paper/10 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="users" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-paper">Família</span>
            <span className="block text-sm text-faint/70">
              {family ? family.name : 'Você ainda não tem família — crie a sua'}
            </span>
          </span>
          <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
        </button>
      </main>

      {toast && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[85] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-center text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}

      {showEditRoom && myRoom && (
        <RoomEdit
          room={myRoom}
          profile={profile}
          onClose={() => setShowEditRoom(false)}
          onSaved={(r) => {
            setMyRoom(r);
            showToast('Sala atualizada');
          }}
        />
      )}

      {/* folha de configurações (engrenagem) */}
      {panel === 'settings' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Configurações</p>
            <button
              onClick={() => setPanel('blocked')}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="shield" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Usuários bloqueados</span>
                <span className="block text-sm text-faint/70">
                  {loadBlocked().length === 0
                    ? 'Ninguém bloqueado'
                    : `${loadBlocked().length} ${loadBlocked().length === 1 ? 'usuário bloqueado' : 'usuários bloqueados'}`}
                </span>
              </span>
            </button>
            <button
              onClick={() => { const on = localStorage.getItem(`fallou.dnd:${profile.uid}`) === '1'; localStorage.setItem(`fallou.dnd:${profile.uid}`, on ? '0' : '1'); setPanel('none'); }}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="bell" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Não perturbe</span>
                <span className="block text-sm text-faint/70">{localStorage.getItem(`fallou.dnd:${profile.uid}`) === '1' ? 'Ativado — sem aviso de mensagem nova e sem tocar chamada (fica registrada como perdida)' : 'Desativado — mensagens e chamadas avisam normalmente'}</span>
              </span>
            </button>
            <button
              onClick={() => { const next = { ...profile, hideAge: !profile.hideAge }; onProfileChange(next); void syncProfile(next); }}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="shield" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Mostrar minha idade no perfil</span>
                <span className="block text-sm text-faint/70">{profile.hideAge ? 'Oculta para outros usuários' : 'Visível para outros usuários'}</span>
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${profile.hideAge ? 'bg-paper/10 text-faint' : 'bg-brand text-paper'}`}>
                {profile.hideAge ? 'Oculta' : 'Visível'}
              </span>
            </button>
            <button
              onClick={() => setPanel('notifications')}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="bell" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Notificações</span>
                <span className="block text-sm text-faint/70">
                  {pushStatus() === 'on'
                    ? 'Ativadas'
                    : pushStatus() === 'denied'
                      ? 'Permissão negada no navegador'
                      : loadNotifPrefs().enabled
                        ? 'Ativando — falta a chave do servidor'
                        : 'Desativadas'}
                </span>
              </span>
            </button>
            <button
              onClick={() => setPanel('privacy')}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="shield" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Privacidade e seus dados</span>
                <span className="block text-sm text-faint/70">
                  Baixar meus dados, empresas parceiras e contato
                </span>
              </span>
            </button>
            {profile.isAdmin && panelAccess.access && (
              <button
                onClick={() => setPanel('moderation')}
                className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
              >
                <Icon name="flag" size={20} className="text-mist" />
                <span className="flex-1">
                  <span className="block font-medium text-paper">Moderação</span>
                  <span className="block text-sm text-faint/70">Analisar denúncias de usuários</span>
                </span>
              </button>
            )}
            <button
              onClick={onLogout}
              className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Sair da conta
            </button>
            <button
              onClick={openDeleteAccount}
              data-testid="eu-delete-account-btn"
              className="mt-2 w-full rounded-xl bg-red-500/10 py-3 text-sm font-semibold text-red-400 ring-1 ring-red-500/30 active:scale-95"
            >
              Excluir minha conta
            </button>
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* exclusão de conta: confirmação forte em dois passos */}
      {deleteOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70"
          onClick={() => {
            if (!deleteBusy) setDeleteOpen(false);
          }}
        >
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-5 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            {accountDeletionBlockReason(profile.uid) ? (
              <>
                <p className="text-base font-semibold text-paper">Excluir minha conta</p>
                <p className="mt-3 text-sm leading-relaxed text-mist/80">
                  {accountDeletionBlockReason(profile.uid)}
                </p>
                <button
                  onClick={() => setDeleteOpen(false)}
                  data-testid="eu-delete-close"
                  className="mt-5 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
                >
                  Entendi
                </button>
              </>
            ) : deleteStep === 1 ? (
              <>
                <p className="text-base font-semibold text-paper">Excluir minha conta</p>
                <p className="mt-2 text-sm leading-relaxed text-mist/80">
                  Você está prestes a apagar sua conta do Fallou Chat Voice{' '}
                  <span className="font-semibold text-paper">para sempre</span>. Some tudo, sem volta:
                </p>
                <ul className="mt-3 space-y-1.5 text-sm leading-relaxed text-mist/80">
                  <li>• Seu perfil, foto, nome e UID {profile.uid}</li>
                  <li>• Sua sala e as mensagens dela</li>
                  <li>• Suas mensagens privadas e conversas</li>
                  <li>• Suas publicações, curtidas e comentários do Momento</li>
                  <li>• Seguidores, amigos e pessoas que você segue</li>
                  <li>• Presentes, tarefas, bloqueios e denúncias feitas por você</li>
                  <li>• Saldo de cristais e ouros e todos os itens da mochila</li>
                </ul>
                <p className="mt-3 text-sm leading-relaxed text-mist/80">
                  Não dá para recuperar depois. Se um dia voltar, será uma conta nova, do zero.
                </p>
                <button
                  onClick={() => setDeleteStep(2)}
                  data-testid="eu-delete-continue"
                  className="mt-5 w-full rounded-xl bg-red-500/10 py-3 text-sm font-semibold text-red-400 ring-1 ring-red-500/40 active:scale-95"
                >
                  Continuar para excluir
                </button>
                <button
                  onClick={() => setDeleteOpen(false)}
                  data-testid="eu-delete-cancel"
                  className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
                >
                  Cancelar, manter minha conta
                </button>
              </>
            ) : (
              <>
                <p className="text-base font-semibold text-paper">Tem certeza absoluta?</p>
                <p className="mt-2 text-sm leading-relaxed text-mist/80">
                  Ao tocar em "Excluir para sempre", sua conta e seus dados são apagados dos servidores e
                  deste aparelho na hora. Essa ação{' '}
                  <span className="font-semibold text-paper">não pode ser desfeita</span>.
                </p>
                <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl bg-ink/40 px-4 py-3 ring-1 ring-paper/10">
                  <input
                    type="checkbox"
                    data-testid="eu-delete-checkbox"
                    checked={deleteUnderstood}
                    onChange={(e) => setDeleteUnderstood(e.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-red-500"
                  />
                  <span className="text-sm leading-relaxed text-mist/80">
                    Entendi que minha conta, meus dados, meu saldo e meus itens serão apagados para sempre.
                  </span>
                </label>
                {deleteError && (
                  <p data-testid="eu-delete-error" className="mt-3 text-sm leading-relaxed text-red-400">
                    {deleteError}
                  </p>
                )}
                <button
                  onClick={() => void confirmDeleteAccount()}
                  data-testid="eu-delete-confirm"
                  disabled={!deleteUnderstood || deleteBusy}
                  className="mt-5 w-full rounded-xl bg-red-500 py-3 text-sm font-semibold text-white active:scale-95 disabled:opacity-40"
                >
                  {deleteBusy ? 'Excluindo sua conta...' : 'Excluir para sempre'}
                </button>
                <button
                  onClick={() => {
                    setDeleteStep(1);
                    setDeleteError('');
                  }}
                  disabled={deleteBusy}
                  className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95 disabled:opacity-40"
                >
                  Voltar
                </button>
                <button
                  onClick={() => setDeleteOpen(false)}
                  data-testid="eu-delete-cancel"
                  disabled={deleteBusy}
                  className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95 disabled:opacity-40"
                >
                  Cancelar, manter minha conta
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* visitantes */}
      {panel === 'visitors' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Meus Visitantes</p>
            {visitors.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-faint/70">
                Ninguém visitou seu perfil ainda. Quando alguém abrir seu perfil, a visita aparece aqui.
              </p>
            ) : (
              visitors.map((v) => (
                <div key={`${v.uid}-${v.at}`} className="flex items-center gap-3 rounded-2xl p-2">
                  <AvatarBadge name={v.name} color={v.color ?? '#8b5cf6'} size={44} imageUrl={v.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-paper">{v.name}</span>
                    <span className="block text-xs text-faint/70">UID {v.uid}</span>
                  </span>
                  <span className="text-xs text-faint/60">{timeAgo(v.at)}</span>
                </div>
              ))
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* histórico de chamadas */}
      {panel === 'calls' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Histórico de chamadas</p>
            {calls.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-faint/70">
                Nenhuma chamada de voz 1 a 1 ainda. Ligue para alguém pelo perfil ou pela DM.
              </p>
            ) : (
              calls.map((c) => (
                <div key={`${c.uid}-${c.at}`} className="flex items-center gap-3 rounded-2xl p-2">
                  <AvatarBadge name={c.name} color={c.color} size={44} imageUrl={c.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-paper">{c.name}</span>
                    <span className="block truncate text-xs text-faint/70">
                      {c.text} • {timeAgo(c.at)}
                    </span>
                  </span>
                  <button
                    onClick={() =>
                      void import('../lib/call').then((m) => m.requestCall({ uid: c.uid, name: c.name, color: c.color, avatarUrl: c.avatarUrl }))
                    }
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-paper active:scale-90"
                    aria-label={`Ligar para ${c.name}`}
                  >
                    <Icon name="phone" size={18} />
                  </button>
                </div>
              ))
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* meu convite */}
      {panel === 'invite' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Meu convite</p>
            <p className="px-2 text-sm text-faint/70">
              {myRoom
                ? `Convide amigos para a sua sala “${myRoom.name}”.`
                : 'Convide amigos para o Fallou Chat Voice.'}
            </p>
            <div className="mt-3 rounded-2xl bg-panel2 p-3 ring-1 ring-paper/10">
              <p className="break-all text-sm font-semibold text-paper">{inviteLink}</p>
            </div>
            <button
              onClick={() => void copyText(inviteLink, 'Link copiado!')}
              className="mt-3 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
            >
              Copiar link do convite
            </button>
            <button
              onClick={() => void copyText(profile.uid, 'UID copiado!')}
              className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Copiar meu UID ({profile.uid})
            </button>
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* perguntas & feedback */}
      {panel === 'feedback' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Perguntas &amp; Feedback</p>
            <div className="space-y-3 px-2 text-sm leading-relaxed text-faint/80">
              <p>
                <span className="font-semibold text-paper">Como entro numa sala?</span>
                <br />
                Na aba Festa, toque numa sala ao vivo ou digite o código da sala.
              </p>
              <p>
                <span className="font-semibold text-paper">Por que não escuto ninguém?</span>
                <br />
                Só quem está no palco fala. Peça para subir ou toque em “Ativar som” se aparecer.
              </p>
              <p>
                <span className="font-semibold text-paper">Como mando presentes?</span>
                <br />
                Dentro da sala, toque no presente e escolha um. Presentes da sala custam cristais; ouros são para a loja do pet, renovação de moldura e jogos.
              </p>
            </div>
            <label className="mt-4 block px-2 text-xs font-medium text-faint/70">
              Escreva sua dúvida ou sugestão
            </label>
            <p className="mt-1 px-2 text-xs leading-relaxed text-faint/60">
              Ainda não temos um canal para receber isso: o texto fica salvo só neste aparelho e a equipe não recebe.
            </p>
            <textarea
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value.slice(0, 500))}
              rows={3}
              placeholder="Escreva aqui..."
              className="mt-1 w-full resize-none rounded-xl bg-panel2 px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <button
              onClick={saveFeedbackLocally}
              className="mt-2 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
            >
              Salvar neste aparelho
            </button>
            {feedback.length > 0 && (
              <p className="mt-3 px-2 text-xs text-faint/60">
                {feedback.length} {feedback.length === 1 ? 'feedback salvo' : 'feedbacks salvos'} neste aparelho — ainda não {feedback.length === 1 ? 'enviado' : 'enviados'} para a equipe.
              </p>
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* CP (parceiro) */}
      {panel === 'cp' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">CP — Parceiro</p>
            {cp ? (
              <p className="px-2 text-sm leading-relaxed text-faint/80">
                Seu CP é <span className="font-medium text-paper">{cp.name}</span> — quem mais enviou
                presentes para você ({cp.total.toLocaleString('pt-BR')} cristais em presentes).
              </p>
            ) : (
              <p className="px-2 text-sm leading-relaxed text-faint/80">
                Você ainda não tem um CP. Seu parceiro será quem mais enviar presentes para você
                nas salas.
              </p>
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* página de perfil dedicada (abre no nome/setinha) */}
      {panel === 'profile' && (
        <UserProfile
          contact={{
            uid: profile.uid,
            name: profile.name,
            color: profile.color,
            avatarUrl: profile.avatarUrl,
            xp: profile.xp,
            gender: profile.gender,
            interests: profile.interests,
            coverPhotos: profile.coverPhotos,
            bio: profile.bio,
            tags: profile.tags,
            isAdmin: profile.isAdmin,
            displayTag: profile.displayTag ?? undefined,
          }}
          me={profile}
          onBack={() => {
            setPanel('none');
            setRefreshTick((t) => t + 1);
          }}
          onFollowChange={() => undefined}
          onJoinRoom={(room) => onJoinRoom(room, room.hostUid === profile.uid)}
          onProfileChange={(next) => {
            onProfileChange(next);
            setRefreshTick((t) => t + 1);
          }}
        />
      )}

      {panel === 'followers' && (
        <FollowList me={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'blocked' && (
        <BlockedList me={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'notifications' && (
        <NotificationsPanel me={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'privacy' && (
        <PrivacyPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'moderation' && panelAccess.access && (
        <Suspense fallback={<PanelFallback text="Abrindo a moderação…" />}><ModerationPanel me={profile} onClose={() => setPanel('none')} /></Suspense>
      )}
      {panel === 'tasks' && (
        <TasksPanel profile={profile} onAwardXp={onAwardXp} onClose={() => setPanel('none')} />
      )}
      {panel === 'wealth' && (
        <WealthLevel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'wallet' && (
        <WalletPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'svip' && <SvipPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'aristocracy' && (
        <AristocracyPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'family' && <FamilyPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'shop' && (
        <ShopPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'medals' && <MedalsPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'invite-earn' && (
        <Suspense fallback={<PanelFallback text="Abrindo seu convite…" />}>
          <InvitePanel profile={profile} onClose={() => setPanel('none')} />
        </Suspense>
      )}
      {panel === 'pet-studio' && (
        <PetStudio
          profile={profile}
          onClose={() => setPanel('none')}
          onOpenShop={() => setPanel('shop')}
        />
      )}
      {panel === 'accessories' && (
        <AccessoriesPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'avatar' && (
        <AvatarPicker profile={profile} onProfileChange={onProfileChange} onClose={() => setPanel('none')} />
      )}
    </div>
  );
}
