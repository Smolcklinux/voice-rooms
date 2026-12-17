import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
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
import CurrencyIcon from './CurrencyIcon';
import AvatarPicker from './AvatarPicker';
import AccessoriesPanel from './AccessoriesPanel';
import PetStudio from './PetStudio';
import UserProfile from './UserProfile';
import {
  AristocracyPanel,
  FamilyPanel,
  MedalsPanel,
  ShopPanel,
  StaffSealLarge,
  SvipPanel,
} from './EuPanels';
import { accountDeletionBlockReason, deleteAccount } from '../lib/account';
import { useAdminPanelAccess } from '../lib/admin';
import { findAccessory, isExpiringSoon, isTimedCategory } from '../lib/accessories';
import { CountryFlag } from './CountryFlag';
import { PETS } from '../lib/personality';
import { checkinStatus, exchangeRemainingCrystals } from '../lib/economy';
import { fetchInviteProgress } from '../lib/invite';
import { syncOwnedFromServer } from '../lib/walletServer';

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
  | 'shop-pet'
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
  const panelReturnRef = useRef<Panel>('none');
  const closePanel = () => {
    const back = panelReturnRef.current;
    panelReturnRef.current = 'none';
    setPanel(back);
  };
  const openPanelFrom = (from: Panel, next: Panel) => {
    panelReturnRef.current = from;
    setPanel(next);
  };
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [visitCount, setVisitCount] = useState(0);
  const [visitors, setVisitors] = useState<ProfileVisitor[]>([]);
  const [calls, setCalls] = useState<CallHistoryEntry[]>([]);
  const [feedback, setFeedback] = useState<FeedbackItem[]>(() => loadFeedback());
  const [feedbackText, setFeedbackText] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [inviteOpened, setInviteOpened] = useState<number | null>(null);
  // Exclusão de conta (configurações): confirmação forte em dois passos.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  // Sair pede confirmação (um toque ao lado de "Excluir" saía sem querer)
  // e o Não perturbe mora em estado para a tela mostrar o novo valor na
  // hora, em vez de ler localStorage no render e fechar sem retorno.
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  const [dnd, setDnd] = useState(() => {
    try { return localStorage.getItem(`fallou.dnd:${profile.uid}`) === '1'; } catch { return false; }
  });
  // Ocultar idade (B4): só vira "Oculta" depois que a nuvem confirma;
  // enquanto salva, a tela mantém o estado confirmado e trava o toque.
  const [hideAgeSaving, setHideAgeSaving] = useState(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  // Moderação (denúncias) é ação de staff: painel retirado some com ela.
  const panelAccess = useAdminPanelAccess(profile.uid, Boolean(profile.isAdmin));
  useBackClose(
    panel === 'settings' || panel === 'visitors' || panel === 'calls' ||
      panel === 'invite' || panel === 'feedback' || panel === 'cp',
    closePanel,
    BACK_PRIORITY.screen,
    'painel-eu-inline',
  );
  useBackClose(
    deleteOpen,
    () => {
      if (deleteBusy) return false;
      if (deleteStep === 2) {
        setDeleteStep(1);
        return;
      }
      setDeleteOpen(false);
      setPanel('settings');
    },
    BACK_PRIORITY.modal,
    'excluir-conta',
  );
  useBackClose(logoutConfirm, () => setLogoutConfirm(false), BACK_PRIORITY.modal, 'confirmar-sair');

  const level = levelFromXp(profile.xp ?? 0);
  const wallet = loadWallet();
  // Riqueza = presentes ENVIADOS; Carisma = presentes RECEBIDOS.
  // Rótulos separados, mesma escala de nível. O Carisma daqui soma o
  // espelho local de presentes recebidos (últimos 100 registrados
  // neste aparelho) — sem inventar total que o app não tem.
  const wealth = levelFromXp(wallet.totalGiftSpent);
  const receivedGifts = loadReceivedGifts();
  const charisma = levelFromXp(receivedGifts.reduce((a, g) => a + (g.price || 0), 0));
  const follows = loadFollows();
  const friendsCount = follows.following.filter((c) => isFriend(c.uid)).length;
  const family = loadFamily();

  // Moldura de avatar vestida (acessório) — anel animado no AvatarBadge.
  const myAccessories = loadAccessories();
  const myFrameId = myAccessories.equipped['frame'];
  // Mochila-Casa: contagem e aviso de vencimento nos cartões do Eu.
  const backpackCount = Object.values(myAccessories.owned).reduce((n, ids) => n + ids.length, 0);
  const expiringCount = Object.entries(myAccessories.expires ?? {}).filter(([key, exp]) => {
    const category = key.split(':')[0];
    return isTimedCategory(category) && (isExpiringSoon(exp) || exp <= Date.now());
  }).length;
  void refreshTick;

  // CP (parceiro): quem mais enviou presentes para mim.
  const cp = (() => {
    const totals = new Map<string, { name: string; total: number }>();
    for (const g of receivedGifts) {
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
    void fetchInviteProgress(profile.uid)
      .then((pr) => { if (pr.fromServer) setInviteOpened(pr.openedChests.length); })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // Posse do servidor relida ao abrir o Eu, para a contagem da
  // mochila e o aviso "vencendo" não ficarem velhos (Mochila-Casa).
  useEffect(() => {
    void syncOwnedFromServer(profile.uid).then((res) => {
      if (res.status === 'server') setRefreshTick((t) => t + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.uid]);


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

  // Modelo A (84) aprovado: estado real na linha, sem número inventado.
  const checkin = checkinStatus();
  const checkinDay = ((Math.max(1, checkin.claimedToday ? checkin.streak : checkin.streak + 1) - 1) % 7) + 1;
  const myPetName = PETS.find((pet) => pet.id === profile.petId)?.name;
  const shelf = ([
    { category: 'frame', label: 'Moldura vestida' },
    { category: 'entry', label: 'Entrada ativa' },
    { category: 'bubble', label: 'Bolha de chat' },
    { category: 'pet', label: myPetName ? `No seu ${myPetName}` : 'No seu pet' },
  ] as const).map(({ category, label }) => {
    const id = category === 'pet'
      ? (profile.petEquipped?.[0] ?? myAccessories.equipped['pet'])
      : myAccessories.equipped[category];
    const item = id ? findAccessory(category, id) : null;
    const exp = id ? myAccessories.expires?.[`${category}:${id}`] : undefined;
    const days = exp ? Math.ceil((exp - Date.now()) / 86_400_000) : null;
    return {
      category,
      label,
      name: item?.name ?? 'Nada equipado',
      state: !item
        ? 'equipar na mochila'
        : days === null
          ? 'permanente'
          : days <= 0
            ? 'vencido — renovar'
            : `vence em ${days} ${days === 1 ? 'dia' : 'dias'}`,
    };
  });

  // Grade nomeada completa: nada do Eu antigo some (SVIP, Aristocracia,
  // CP e Nível Social recolocados por decisão de Gabriel).
  const shortcuts: { label: string; icon: 'sparkles' | 'image' | 'play' | 'store' | 'star' | 'shield' | 'gem' | 'users' | 'heart' | 'medal' | 'calendar' | 'home' | 'zap'; onClick: () => void; testId?: string }[] = [
    { label: 'Mochila', icon: 'sparkles', onClick: () => setPanel('accessories') },
    { label: 'Molduras', icon: 'image', onClick: () => setPanel('accessories') },
    { label: 'Entradas', icon: 'play', onClick: () => setPanel('accessories') },
    { label: 'Loja', icon: 'store', onClick: () => setPanel('shop'), testId: 'eu-shop-card' },
    { label: 'Nível Social', icon: 'star', onClick: () => setPanel('wealth') },
    { label: 'SVIP', icon: 'shield', onClick: () => setPanel('svip') },
    { label: 'Aristocracia', icon: 'gem', onClick: () => setPanel('aristocracy') },
    { label: 'Família', icon: 'users', onClick: () => setPanel('family') },
    { label: 'CP', icon: 'heart', onClick: () => setPanel('cp') },
    { label: 'Medalha', icon: 'medal', onClick: () => setPanel('medals') },
    { label: 'Tarefas', icon: 'calendar', onClick: () => setPanel('tasks') },
    {
      label: 'Minha sala',
      icon: 'home',
      onClick: () => {
        if (myRoom) setShowEditRoom(true);
        else if (onCreateRoom) onCreateRoom();
        else showToast('Crie sua sala na aba Festa.');
      },
    },
    {
      label: 'Momento',
      icon: 'zap',
      onClick: () => {
        if (onGoMomento) onGoMomento();
        else showToast('Abra a aba Momento para publicar.');
      },
    },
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
        {/* Casa do pet (modelo A): foto cheia com moldura em volta e
            nome abrem o perfil; pet oficial da pessoa é o anfitrião. */}
        <section className="em-casa" aria-label="Sua casa no Fallou">
          <div className="flex items-start gap-3">
            <button
              onClick={() => setPanel('profile')}
              data-testid="eu-open-profile-photo"
              aria-label="Abrir meu perfil"
              className="shrink-0 rounded-full active:scale-95"
            >
              <AvatarBadge
                name={profile.name}
                color={profile.color}
                size={80}
                fontSize={32}
                imageUrl={profile.avatarUrl}
                frameId={myFrameId}
                petId={profile.petId}
              />
            </button>
            <div className="min-w-0 flex-1 pt-1">
              <button
                onClick={() => setPanel('profile')}
                data-testid="eu-open-profile"
                className="flex min-h-11 max-w-full items-center gap-1 text-left active:scale-[0.98]"
              >
                <span className="break-words text-xl font-bold leading-tight text-paper">{profile.name}</span>
                <FallouStarBadge />
                <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
              </button>
              <p className="text-sm text-faint/80">
                UID {profile.uid}
              </p>
              {/* Selo real ÚNICO e legível (30px dono): sem repetir o
                  mesmo selo ao lado do nome e embaixo. */}
              <StaffSealLarge uid={profile.uid} isAdmin={profile.isAdmin} className="mt-2" />
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-paper">
                {profile.country && <CountryFlag country={profile.country} size={22} />}
                <span>{[profile.country, myPetName ? `Pet ${myPetName}` : null].filter(Boolean).join(' · ')}</span>
              </p>
            </div>
          </div>

          {/* Palco da casa: o pet oficial da pessoa, grande, é o
              anfitrião; o balão dele diz o estado do dia. Toque no
              palco abre o Estúdio — só o próprio pet. */}
          <div className="em-palco">
            <button
              onClick={() => setPanel('pet-studio')}
              data-testid="eu-open-pet-studio"
              aria-label="Abrir o Estúdio do Pet, só o seu pet"
              className="em-pet-palco shrink-0 active:scale-95"
            >
              <span className="em-pet-arte"><Pet size={132} /></span>
              <span className="em-pet-estudio">Estúdio do Pet<small>só o seu pet</small></span>
            </button>
            <div className="em-balao">
              <p className="font-semibold text-paper">Sua casa está pronta.</p>
              <p className="mt-0.5 text-sm leading-relaxed text-faint/90">
                Toque no seu nome ou na foto para abrir seu perfil e editar.
                {checkin.claimedToday
                  ? ' Check-in de hoje já feito.'
                  : ` Check-in de hoje esperando: +${checkin.nextGold} ouros.`}
                {myRoom ? ' Sua sala está pronta para entrar.' : ' Crie sua sala quando quiser.'}
              </p>
            </div>
          </div>

          {/* Riqueza enviou × Carisma recebeu, rotulados pela origem. */}
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button onClick={() => setPanel('wealth')} className="em-nivel em-nivel-riqueza active:scale-[0.99]">
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#c4b5fd]">Riqueza</span>
                <span className="font-bold text-paper">Lv. {wealth.level}</span>
              </span>
              <span className="mt-0.5 block text-xs text-faint/90">presentes que você enviou</span>
              <span className="em-nivel-barra">
                <span style={{ width: `${wealth.pct}%` }} />
              </span>
              <span className="mt-2 block text-[11px] text-faint/80">toque para ver como sobe</span>
            </button>
            <button onClick={() => setPanel('profile')} className="em-nivel em-nivel-carisma active:scale-[0.99]">
              <span className="flex items-center justify-between gap-2">
                <span className="font-semibold text-voicecyan">Carisma</span>
                <span className="font-bold text-paper">Lv. {charisma.level}</span>
              </span>
              <span className="mt-0.5 block text-xs text-faint/90">presentes que você recebeu</span>
              <span className="em-nivel-barra">
                <span style={{ width: `${charisma.pct}%` }} />
              </span>
              <span className="mt-2 block text-[11px] text-faint/80">dos recebidos registrados aqui</span>
            </button>
          </div>
          <button onClick={() => setPanel('wealth')} className="mt-2.5 flex min-h-11 w-full items-center justify-between rounded-2xl bg-inkdeep/40 px-3 text-left ring-1 ring-paper/10 active:scale-[0.99]">
            <span className="text-sm font-semibold text-voicecyan">Nível Social Lv. {level.level}</span>
            <span className="text-xs text-faint">{level.xpInto}/{level.xpNeeded} XP</span>
          </button>
        </section>

        {/* Loja do pet embaixo do pet: acessórios vestindo certo. */}
        <section className="em-card mt-4 flex items-center gap-3 p-4" aria-label="Loja do pet">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center"><Pet size={56} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-paper">Loja do Pet</h2>
            <p className="text-sm text-faint/90">Acessórios do seu pet em ouros · saldo {wallet.gold.toLocaleString('pt-BR')}</p>
          </div>
          <button onClick={() => setPanel('shop-pet')} data-testid="eu-pet-shop" className="min-h-11 shrink-0 rounded-full bg-brand px-4 text-sm font-semibold text-paper active:scale-95">Abrir loja</button>
        </section>

        {/* Amigos | Seguindo | Seguidores | Visitantes */}
        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
          {[
            { label: 'Amigos', value: friendsCount, onClick: () => setPanel('followers') },
            { label: 'Seguindo', value: counts?.following ?? follows.following.length, onClick: () => setPanel('followers') },
            { label: 'Seguidores', value: counts?.followers ?? follows.followers.length, onClick: () => setPanel('followers') },
            { label: 'Visitantes', value: visitCount, onClick: () => void openVisitors() },
          ].map((stat) => (
            <button
              key={stat.label}
              onClick={stat.onClick}
              data-testid={`eu-stat-${stat.label}`}
              className="em-card min-h-11 px-1 py-3 active:scale-95"
            >
              <p className="text-lg font-bold text-paper">{stat.value.toLocaleString('pt-BR')}</p>
              <p className="mt-0.5 text-[11px] font-medium leading-tight text-faint">{stat.label}</p>
            </button>
          ))}
        </div>

        {/* Carteira resumida cheia: saldos e as três ações do painel. */}
        <section className="em-card em-card-ciano mt-4 p-4" aria-label="Minha carteira">
          <div className="flex items-center gap-3">
            <CurrencyIcon kind="crystal" size={40} animated />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-paper">Minha carteira</h2>
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-faint/90">
                <CurrencyIcon kind="crystal" size={16} />
                <span>{wallet.crystals.toLocaleString('pt-BR')} cristais</span>
                <span aria-hidden="true">·</span>
                <CurrencyIcon kind="gold" size={16} />
                <span>{wallet.gold.toLocaleString('pt-BR')} ouros</span>
              </p>
            </div>
            <button
              onClick={() => setPanel('wallet')}
              data-testid="eu-wallet-card"
              className="min-h-11 shrink-0 rounded-full bg-brand px-4 text-sm font-semibold text-paper active:scale-95"
            >
              Recarregar
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => setPanel('wallet')} className="min-h-11 rounded-2xl bg-paper/10 px-3 py-2 text-left active:scale-[0.98]">
              <span className="block text-sm font-semibold text-paper">Troca 100 = 70</span>
              <span className="block text-[11px] text-faint/90">cristal para ouro · restam {exchangeRemainingCrystals().toLocaleString('pt-BR')} hoje</span>
            </button>
            <button onClick={() => setPanel('wallet')} className="min-h-11 rounded-2xl bg-paper/10 px-3 py-2 text-left active:scale-[0.98]">
              <span className="block text-sm font-semibold text-paper">Extrato</span>
              <span className="block text-[11px] text-faint/90">entradas e saídas da carteira</span>
            </button>
          </div>
        </section>

        {/* Hoje em 1 toque, com o estado real em cada cartão. */}
        <h2 className="em-secao">Hoje · 1 toque</h2>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <button onClick={() => setPanel('wallet')} className="em-card min-h-11 p-3 text-left active:scale-[0.98]">
            <span className="inline-block rounded-full bg-voicecyan/15 px-2 py-0.5 text-[11px] font-bold text-voicecyan">
              {checkin.claimedToday ? 'feito hoje' : `+${checkin.nextGold} ouros`}
            </span>
            <span className="mt-2 block font-semibold leading-tight text-paper">Check-in</span>
            <span className="mt-0.5 block text-xs leading-snug text-faint/90">Dia {checkinDay} de 7 · tarefas do dia</span>
          </button>
          <div className="em-card p-3">
            <button
              onClick={() => {
                if (myRoom) onJoinRoom(myRoom, true);
                else if (onCreateRoom) onCreateRoom();
                else showToast('Crie sua sala na aba Festa.');
              }}
              className="block min-h-11 w-full text-left active:scale-[0.98]"
            >
              <span className="inline-block rounded-full bg-brand/20 px-2 py-0.5 text-[11px] font-bold text-mist">
                {myRoom ? 'pronta' : 'criar'}
              </span>
              <span className="mt-2 block font-semibold leading-tight text-paper">Minha sala</span>
              <span className="mt-0.5 block truncate text-xs leading-snug text-faint/90">
                {myRoom ? `Entrar agora · ${myRoom.name}` : 'Criar sua sala de voz'}
              </span>
            </button>
            {myRoom && (
              <button onClick={() => setShowEditRoom(true)} className="mt-1 min-h-11 text-xs font-semibold text-[#c4b5fd] active:scale-95">
                Editar capa e senha
              </button>
            )}
          </div>
          <button
            onClick={() => setPanel('invite-earn')}
            data-testid="eu-invite-earn-card"
            className="em-card min-h-11 p-3 text-left active:scale-[0.98]"
          >
            <span className="inline-block rounded-full bg-voicecyan/15 px-2 py-0.5 text-[11px] font-bold text-voicecyan">
              {inviteOpened === null ? 'seu link' : `${inviteOpened} de 7 baús`}
            </span>
            <span className="mt-2 block font-semibold leading-tight text-paper">Convide e Ganhe</span>
            <span className="mt-0.5 block text-xs leading-snug text-faint/90">Seu link e recompensas</span>
          </button>
        </div>

        {/* Prateleira do pet: equipados reais, com prazo quando há. */}
        <div className="mt-5 flex items-center justify-between gap-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-faint">Prateleira do pet</h2>
          <button
            onClick={() => setPanel('accessories')}
            data-testid="eu-backpack-card"
            className="min-h-11 shrink-0 text-sm font-semibold text-[#c4b5fd] active:scale-95"
          >
            ver mochila ({backpackCount}{expiringCount > 0 ? ` · ${expiringCount} vencendo` : ''}) ›
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {shelf.map((slot) => (
            <button
              key={slot.category}
              onClick={() => setPanel(slot.category === 'pet' ? 'pet-studio' : 'accessories')}
              className="em-card min-h-11 p-2.5 text-left active:scale-[0.98]"
            >
              {slot.category === 'pet' ? (
                <span className="flex h-11 items-center justify-center"><Pet size={44} /></span>
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand/15 text-mist">
                  <Icon name={slot.category === 'frame' ? 'image' : slot.category === 'entry' ? 'play' : 'chat'} size={20} />
                </span>
              )}
              <span className="mt-1.5 block break-words text-xs font-semibold leading-tight text-paper">{slot.name}</span>
              <span className="mt-0.5 block text-[11px] leading-tight text-faint/90">{slot.label} · {slot.state}</span>
            </button>
          ))}
        </div>

        {/* Atalhos nomeados, incluindo SVIP/Aristocracia/CP/Nível Social. */}
        <h2 className="em-secao">Atalhos</h2>
        <div className="em-card mt-2 grid grid-cols-4 gap-2 p-3">
          {shortcuts.map((shortcut) => (
            <button
              key={shortcut.label}
              onClick={shortcut.onClick}
              data-testid={shortcut.testId ?? `eu-shortcut-${shortcut.label}`}
              className="flex min-h-11 flex-col items-center gap-1.5 rounded-2xl px-1 py-3 active:scale-95"
            >
              <span className="em-atalho-icone">
                <Icon name={shortcut.icon} size={22} />
              </span>
              <span className="text-center text-[11px] font-medium leading-tight text-paper">{shortcut.label}</span>
            </button>
          ))}
        </div>

        {/* minha sala: capa, entrar e editar (função antiga mantida) */}
        {myRoom && (
          <div className="mt-4 overflow-hidden rounded-3xl bg-panel ring-1 ring-paper/10">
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
              <p className="mt-1 truncate text-sm text-faint/80">
                {myRoom.name} • Código: {myRoom.code}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => onJoinRoom(myRoom, true)}
                  className="min-h-11 flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Entrar na sala
                </button>
                <button
                  onClick={() => setShowEditRoom(true)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                >
                  <Icon name="edit" size={16} />
                  Editar sala
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Família honesta, chamadas, convite e feedback. */}
        <div className="mt-4 space-y-2">
          <button
            onClick={() => setPanel('family')}
            data-testid="eu-family-card"
            className="em-card flex min-h-11 w-full items-center gap-3 p-4 text-left active:scale-[0.99]"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-paper">Família{family ? ` · ${family.name}` : ''}</span>
              <span className="block text-sm text-faint/90">
                Por enquanto só neste aparelho — ainda não aparece em outros celulares.
              </span>
            </span>
            <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
          </button>
          <button
            onClick={openCalls}
            data-testid="eu-calls-row"
            className="em-card flex min-h-11 w-full items-center gap-3 p-4 text-left active:scale-[0.99]"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-paper">Chamadas e visitantes</span>
              <span className="block text-sm text-faint/90">Histórico de chamadas e quem abriu seu perfil</span>
            </span>
            <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
          </button>
          <button
            onClick={() => setPanel('invite')}
            data-testid="eu-invite-row"
            className="em-card flex min-h-11 w-full items-center gap-3 p-4 text-left active:scale-[0.99]"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-paper">Meu convite</span>
              <span className="block text-sm text-faint/90">Link da sua sala para convidar amigos</span>
            </span>
            <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
          </button>
          <button
            onClick={() => setPanel('feedback')}
            data-testid="eu-feedback-row"
            className="em-card flex min-h-11 w-full items-center gap-3 p-4 text-left active:scale-[0.99]"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-paper">Perguntas e feedback</span>
              <span className="block text-sm text-faint/90">Dúvidas e sugestões sobre o app</span>
            </span>
            <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
          </button>
        </div>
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
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-semibold text-paper">Configurações</p>
            <button
              onClick={() => openPanelFrom('settings', 'blocked')}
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
              onClick={() => {
                const next = !dnd;
                try { localStorage.setItem(`fallou.dnd:${profile.uid}`, next ? '1' : '0'); } catch { /* estado ainda mostra a escolha */ }
                setDnd(next);
                showToast(next ? 'Não perturbe ativado.' : 'Não perturbe desativado.');
              }}
              aria-pressed={dnd}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="bell" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Não perturbe</span>
                <span className="block text-sm text-faint/70">{dnd ? 'Ativado — sem aviso de mensagem nova e sem tocar chamada (fica registrada como perdida)' : 'Desativado — mensagens e chamadas avisam normalmente'}</span>
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${dnd ? 'bg-brand text-paper' : 'bg-paper/10 text-faint'}`}>
                {dnd ? 'Ativado' : 'Desativado'}
              </span>
            </button>
            <button
              disabled={hideAgeSaving}
              aria-busy={hideAgeSaving}
              onClick={() => {
                if (hideAgeSaving) return;
                const previousHideAge = profile.hideAge;
                const next = { ...profile, hideAge: !profile.hideAge };
                setHideAgeSaving(true);
                // Sem otimismo: nada muda na tela (nem no perfil salvo)
                // antes de a nuvem confirmar — "Oculta" sem confirmação
                // era o bug B4. Falhou/sem rede: reverte o hideAge sobre
                // o perfil mais recente e avisa, sem desfazer outras
                // edições feitas enquanto salvava.
                void syncProfile(next)
                  .then((r) => {
                    if (r.ok) {
                      onProfileChange({ ...profileRef.current, hideAge: next.hideAge });
                      showToast(next.hideAge ? 'Idade oculta para outros usuários.' : 'Idade visível para outros usuários.');
                    } else {
                      onProfileChange({ ...profileRef.current, hideAge: previousHideAge });
                      showToast('Não consegui salvar na nuvem — a idade continua como estava. Confira a internet e tente de novo.');
                    }
                  })
                  .catch(() => {
                    onProfileChange({ ...profileRef.current, hideAge: previousHideAge });
                    showToast('Não consegui salvar na nuvem — a idade continua como estava. Confira a internet e tente de novo.');
                  })
                  .finally(() => setHideAgeSaving(false));
              }}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5 disabled:opacity-60"
            >
              <Icon name="shield" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-medium text-paper">Mostrar minha idade no perfil</span>
                <span className="block text-sm text-faint/70">{hideAgeSaving ? 'Salvando na nuvem…' : profile.hideAge ? 'Oculta para outros usuários' : 'Visível para outros usuários'}</span>
              </span>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${profile.hideAge ? 'bg-paper/10 text-faint' : 'bg-brand text-paper'}`}>
                {hideAgeSaving ? 'Salvando…' : profile.hideAge ? 'Oculta' : 'Visível'}
              </span>
            </button>
            <button
              onClick={() => openPanelFrom('settings', 'notifications')}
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
              onClick={() => openPanelFrom('settings', 'privacy')}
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
                onClick={() => openPanelFrom('settings', 'moderation')}
                className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
              >
                <Icon name="flag" size={20} className="text-mist" />
                <span className="flex-1">
                  <span className="block font-medium text-paper">Moderação</span>
                  <span className="block text-sm text-faint/70">Analisar denúncias de usuários</span>
                </span>
              </button>
            )}
            {logoutConfirm ? (
              <div className="mt-2 rounded-xl bg-paper/5 p-3 ring-1 ring-paper/15">
                <p className="text-sm font-medium text-paper">Sair da conta neste aparelho?</p>
                <p className="mt-1 text-xs leading-relaxed text-faint/70">
                  Você volta para a tela de acesso e precisa entrar de novo para usar o Fallou aqui.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => setLogoutConfirm(false)}
                    className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
                  >
                    Continuar no Fallou
                  </button>
                  <button
                    onClick={onLogout}
                    data-testid="eu-logout-confirm"
                    className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                  >
                    Sair mesmo
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setLogoutConfirm(true)}
                className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
              >
                Sair da conta
              </button>
            )}
            <button
              onClick={openDeleteAccount}
              data-testid="eu-delete-account-btn"
              className="mt-2 w-full rounded-xl bg-red-500/10 py-3 text-sm font-semibold text-red-400 ring-1 ring-red-500/30 active:scale-95"
            >
              Excluir minha conta
            </button>
            <button
              onClick={closePanel}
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
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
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
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-bold text-paper">{v.name}</span>
                      <AdminBadges uid={v.uid} size={14} />
                    </span>
                    <span className="block text-xs text-faint/70">UID {v.uid}</span>
                  </span>
                  <span className="text-xs text-faint/60">{timeAgo(v.at)}</span>
                </div>
              ))
            )}
            <button
              onClick={closePanel}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* histórico de chamadas */}
      {panel === 'calls' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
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
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-bold text-paper">{c.name}</span>
                      <AdminBadges uid={c.uid} size={14} />
                    </span>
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
              onClick={closePanel}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* meu convite */}
      {panel === 'invite' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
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
              onClick={closePanel}
              className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* perguntas & feedback */}
      {panel === 'feedback' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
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
              onClick={closePanel}
              className="mt-2 w-full rounded-xl py-3 text-sm font-medium text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* CP (parceiro) */}
      {panel === 'cp' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={closePanel}>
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
              onClick={closePanel}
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
            country: profile.country,
            petId: profile.petId,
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
        <FollowList me={profile} onClose={closePanel} />
      )}
      {panel === 'blocked' && (
        <BlockedList me={profile} onClose={closePanel} />
      )}
      {panel === 'notifications' && (
        <NotificationsPanel me={profile} onClose={closePanel} />
      )}
      {panel === 'privacy' && (
        <PrivacyPanel profile={profile} onClose={closePanel} />
      )}
      {panel === 'moderation' && panelAccess.access && (
        <Suspense fallback={<PanelFallback text="Abrindo a moderação…" />}><ModerationPanel me={profile} onClose={closePanel} /></Suspense>
      )}
      {panel === 'tasks' && (
        <TasksPanel profile={profile} onAwardXp={onAwardXp} onClose={closePanel} />
      )}
      {panel === 'wealth' && (
        <WealthLevel profile={profile} onClose={closePanel} />
      )}
      {panel === 'wallet' && (
        <WalletPanel profile={profile} onClose={closePanel} />
      )}
      {panel === 'svip' && <SvipPanel profile={profile} onClose={closePanel} />}
      {panel === 'aristocracy' && (
        <AristocracyPanel profile={profile} onClose={closePanel} />
      )}
      {panel === 'family' && <FamilyPanel profile={profile} onClose={closePanel} />}
      {(panel === 'shop' || panel === 'shop-pet') && (
        <ShopPanel initialTab={panel === 'shop-pet' ? 'pet' : 'frame'} profile={profile} onClose={() => { setPanel('none'); setRefreshTick((t) => t + 1); }} />
      )}
      {panel === 'medals' && <MedalsPanel profile={profile} onClose={closePanel} />}
      {panel === 'invite-earn' && (
        <Suspense fallback={<PanelFallback text="Abrindo seu convite…" />}>
          <InvitePanel profile={profile} onClose={closePanel} />
        </Suspense>
      )}
      {panel === 'pet-studio' && (
        <PetStudio
          profile={profile}
          onClose={closePanel}
          onOpenShop={() => openPanelFrom('pet-studio', 'shop')}
        />
      )}
      {panel === 'accessories' && (
        <AccessoriesPanel
          profile={profile}
          onClose={() => { closePanel(); setRefreshTick((t) => t + 1); }}
          onOpenShop={() => openPanelFrom('accessories', 'shop')}
        />
      )}
      {panel === 'avatar' && (
        <AvatarPicker profile={profile} onProfileChange={onProfileChange} onClose={closePanel} />
      )}
    </div>
  );
}
