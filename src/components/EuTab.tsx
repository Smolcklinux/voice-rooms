import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { levelFromXp } from '../lib/level';
import { fetchMyRoom } from '../lib/roomsApi';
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
import { requestCall } from '../lib/call';
import { ACCESSORY_CATEGORIES } from '../lib/accessories';
import { AvatarBadge, Icon } from './icons';
import { AdminBadges } from './AdminBadge';
import RoomEdit from './RoomEdit';
import FollowList from './FollowList';
import BlockedList from './BlockedList';
import NotificationsPanel from './NotificationsPanel';
import { loadNotifPrefs, pushStatus } from '../lib/push';
import ModerationPanel from './ModerationPanel';
import TasksPanel from './TasksPanel';
import WealthLevel from './WealthLevel';
import WalletPanel from './WalletPanel';
import AvatarPicker from './AvatarPicker';
import AccessoriesPanel from './AccessoriesPanel';
import UserProfile from './UserProfile';
import {
  AristocracyPanel,
  FamilyPanel,
  MedalsPanel,
  ShopPanel,
  SvipPanel,
} from './EuPanels';

interface EuTabProps {
  profile: Profile;
  coins: number;
  onProfileChange: (p: Profile) => void;
  onCoinsChange: (n: number) => void;
  onAwardXp: (n: number) => void;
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
  | 'followers'
  | 'blocked'
  | 'notifications'
  | 'moderation'
  | 'avatar'
  | 'settings'
  | 'visitors'
  | 'calls'
  | 'invite'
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
  coins,
  onProfileChange,
  onCoinsChange,
  onAwardXp,
  onJoinRoom,
  onLogout,
  onGoMomento,
  onCreateRoom,
}: EuTabProps) {
  const [toast, setToast] = useState('');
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

  const level = levelFromXp(profile.xp ?? 0);
  const wallet = loadWallet();
  const wealth = levelFromXp(wallet.totalGiftSpent);
  const follows = loadFollows();
  const friendsCount = follows.following.filter((c) => isFriend(c.uid)).length;
  const family = loadFamily();

  // Moldura de avatar vestida (acessório), se houver.
  const accessories = loadAccessories();
  const frameItem = (() => {
    const cat = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame');
    const equipped = accessories.equipped['frame'];
    return cat?.items.find((i) => i.id === equipped) ?? null;
  })();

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

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const openVisitors = async () => {
    setPanel('visitors');
    setVisitors(await listVisitors(profile.uid));
  };

  const openCalls = () => {
    setCalls(listCallHistory());
    setPanel('calls');
  };

  const sendFeedback = () => {
    const text = feedbackText.trim();
    if (text.length < 2) {
      showToast('Escreva sua dúvida ou sugestão.');
      return;
    }
    const next = [{ text: text.slice(0, 500), at: Date.now() }, ...feedback].slice(0, 20);
    setFeedback(next);
    store.setJson(KEYS.feedback, next);
    setFeedbackText('');
    showToast('Obrigado pelo feedback!');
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
    <div className="min-h-full bg-ink pb-24">
      <header className="border-b border-paper/10 bg-ink/90">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-paper">Eu</h1>
          </div>
          <button
            onClick={() => setPanel('wallet')}
            className="flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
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
        {/* identidade: foto, nome, UID e selos */}
        <div className="flex items-center gap-4">
          <button
            onClick={() => setPanel('avatar')}
            aria-label="Trocar foto do perfil"
            className="shrink-0 rounded-full active:scale-95"
            style={frameItem ? { boxShadow: `0 0 0 3px ${frameItem.bg}, 0 0 0 6px rgba(238,241,246,0.15)` } : undefined}
          >
            <AvatarBadge
              name={profile.name}
              color={profile.color}
              size={72}
              fontSize={30}
              imageUrl={profile.avatarUrl}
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
              <Icon name="chevronLeft" size={18} className="shrink-0 rotate-180 text-faint" />
            </button>
            <p className="mt-0.5 text-sm text-faint/70">
              UID: <span className="font-bold text-paper">{profile.uid}</span>
              {profile.isAdmin && (
                <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-bold text-mist ring-1 ring-paper/20">
                  Administrador
                </span>
              )}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => setPanel('wealth')}
                className="rounded-full bg-paper/10 px-3 py-1 text-xs font-bold text-mist ring-1 ring-paper/20 active:scale-95"
              >
                Riqueza Lv.{wealth.level}
              </button>
              <button
                onClick={() => setPanel('wealth')}
                className="rounded-full bg-paper/10 px-3 py-1 text-xs font-bold text-mist ring-1 ring-paper/20 active:scale-95"
              >
                Popularidade Lv.{level.level}
              </button>
            </div>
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
              className="rounded-2xl bg-panel px-2 py-3 ring-1 ring-paper/10 active:scale-95"
            >
              <p className="text-lg font-bold text-paper">{s.value.toLocaleString('pt-BR')}</p>
              <p className="mt-0.5 text-[11px] font-bold leading-tight text-faint">{s.label}</p>
            </button>
          ))}
        </div>

        {/* carteira */}
        <button
          onClick={() => setPanel('wallet')}
          data-testid="eu-wallet-card"
          className="mt-4 flex w-full items-center gap-3 rounded-2xl bg-panel p-4 text-left ring-1 ring-paper/10 active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="wallet" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold text-paper">Minha carteira</span>
            <span className="block text-sm text-faint/70">
              {wallet.crystals.toLocaleString('pt-BR')} cristais • {wallet.gold.toLocaleString('pt-BR')} ouros
            </span>
          </span>
          <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
        </button>

        {/* grade 1: Nível, SVIP, Aristocracia, Família, Loja, CP, Medalha */}
        <div className="mt-3 grid grid-cols-4 gap-2 rounded-2xl bg-panel p-3 ring-1 ring-paper/10">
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
              <span className="text-[11px] font-bold leading-tight text-paper">{s.label}</span>
            </button>
          ))}
        </div>

        {/* grade 2: Tarefas, Minha sala, Meus acessórios, Momento */}
        <div className="mt-3 grid grid-cols-4 gap-2 rounded-2xl bg-panel p-3 ring-1 ring-paper/10">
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
              <span className="text-[11px] font-bold leading-tight text-paper">{s.label}</span>
            </button>
          ))}
        </div>

        {/* minha sala */}
        {myRoom && (
          <div className="mt-3 overflow-hidden rounded-2xl bg-panel ring-1 ring-paper/10">
            {myRoom.coverUrl ? (
              <img src={myRoom.coverUrl} alt="" className="h-28 w-full object-cover" />
            ) : (
              <div
                className="flex h-28 w-full items-center justify-center text-3xl font-bold text-white"
                style={{ background: `linear-gradient(135deg, ${myRoom.cover ?? myRoom.color}, #141a24)` }}
              >
                {(myRoom.name.trim().charAt(0) || 'F').toUpperCase()}
              </div>
            )}
            <div className="p-4">
              <p className="flex items-center gap-2 font-bold text-paper">
                <Icon name="music" size={18} />
                Minha sala
              </p>
              <p className="mt-1 truncate text-sm text-faint/70">
                {myRoom.name} • Código: {myRoom.code}
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => onJoinRoom(myRoom!, true)}
                  className="flex-1 rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
                >
                  Entrar na sala
                </button>
                <button
                  onClick={() => setShowEditRoom(true)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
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
              <span className="block font-bold text-paper">Histórico de chamadas</span>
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
              <span className="block font-bold text-paper">Meu convite</span>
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
              <span className="block font-bold text-paper">Perguntas &amp; Feedback</span>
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
            <span className="block font-bold text-paper">Família</span>
            <span className="block text-sm text-faint/70">
              {family ? family.name : 'Você ainda não tem família — crie a sua'}
            </span>
          </span>
          <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
        </button>
      </main>

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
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
            className="w-full max-w-lg rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">Configurações</p>
            <button
              onClick={() => setPanel('blocked')}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="shield" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-bold text-paper">Usuários bloqueados</span>
                <span className="block text-sm text-faint/70">
                  {loadBlocked().length === 0
                    ? 'Ninguém bloqueado'
                    : `${loadBlocked().length} ${loadBlocked().length === 1 ? 'usuário bloqueado' : 'usuários bloqueados'}`}
                </span>
              </span>
            </button>
            <button
              onClick={() => setPanel('notifications')}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
            >
              <Icon name="bell" size={20} className="text-mist" />
              <span className="flex-1">
                <span className="block font-bold text-paper">Notificações</span>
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
            {profile.isAdmin && (
              <button
                onClick={() => setPanel('moderation')}
                className="flex w-full items-center gap-3 rounded-2xl p-3 text-left active:bg-paper/5"
              >
                <Icon name="flag" size={20} className="text-mist" />
                <span className="flex-1">
                  <span className="block font-bold text-paper">Moderação</span>
                  <span className="block text-sm text-faint/70">Analisar denúncias de usuários</span>
                </span>
              </button>
            )}
            <button
              onClick={onLogout}
              className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
            >
              Sair da conta
            </button>
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-bold text-faint active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* visitantes */}
      {panel === 'visitors' && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={() => setPanel('none')}>
          <div
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">Meus Visitantes</p>
            {visitors.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-faint/70">
                Ninguém visitou seu perfil ainda. Quando alguém abrir seu perfil, a visita aparece aqui.
              </p>
            ) : (
              visitors.map((v) => (
                <div key={`${v.uid}-${v.at}`} className="flex items-center gap-3 rounded-2xl p-2">
                  <AvatarBadge name={v.name} color={v.color ?? '#a855f7'} size={44} imageUrl={v.avatarUrl} />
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
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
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
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">Histórico de chamadas</p>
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
                      requestCall({ uid: c.uid, name: c.name, color: c.color, avatarUrl: c.avatarUrl })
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
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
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
            className="w-full max-w-lg rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">Meu convite</p>
            <p className="px-2 text-sm text-faint/70">
              {myRoom
                ? `Convide amigos para a sua sala “${myRoom.name}”.`
                : 'Convide amigos para o Fallou Chat Voice.'}
            </p>
            <div className="mt-3 rounded-2xl bg-panel2 p-3 ring-1 ring-paper/10">
              <p className="break-all text-sm font-bold text-paper">{inviteLink}</p>
            </div>
            <button
              onClick={() => void copyText(inviteLink, 'Link copiado!')}
              className="mt-3 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
            >
              Copiar link do convite
            </button>
            <button
              onClick={() => void copyText(profile.uid, 'UID copiado!')}
              className="mt-2 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
            >
              Copiar meu UID ({profile.uid})
            </button>
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-bold text-faint active:scale-95"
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
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">Perguntas &amp; Feedback</p>
            <div className="space-y-3 px-2 text-sm leading-relaxed text-faint/80">
              <p>
                <span className="font-bold text-paper">Como entro numa sala?</span>
                <br />
                Na aba Festa, toque numa sala ao vivo ou digite o código da sala.
              </p>
              <p>
                <span className="font-bold text-paper">Por que não escuto ninguém?</span>
                <br />
                Só quem está no palco fala. Peça para subir ou toque em “Ativar som” se aparecer.
              </p>
              <p>
                <span className="font-bold text-paper">Como mando presentes?</span>
                <br />
                Dentro da sala, toque no presente e escolha um. Presentes usam moedas.
              </p>
            </div>
            <label className="mt-4 block px-2 text-xs font-bold text-faint/70">
              Mande sua dúvida ou sugestão
            </label>
            <textarea
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value.slice(0, 500))}
              rows={3}
              placeholder="Escreva aqui..."
              className="mt-1 w-full resize-none rounded-xl bg-panel2 px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <button
              onClick={sendFeedback}
              className="mt-2 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
            >
              Enviar feedback
            </button>
            {feedback.length > 0 && (
              <p className="mt-3 px-2 text-xs text-faint/60">
                {feedback.length} {feedback.length === 1 ? 'feedback enviado' : 'feedbacks enviados'} neste aparelho.
              </p>
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-2 w-full rounded-xl py-3 text-sm font-bold text-faint active:scale-95"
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
            className="w-full max-w-lg rounded-t-3xl bg-panel p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="px-2 pb-2 pt-1 text-base font-bold text-paper">CP — Parceiro</p>
            {cp ? (
              <p className="px-2 text-sm leading-relaxed text-faint/80">
                Seu CP é <span className="font-bold text-paper">{cp.name}</span> — quem mais enviou
                presentes para você ({cp.total.toLocaleString('pt-BR')} moedas). O trono de parceiro
                da sua sala é dele.
              </p>
            ) : (
              <p className="px-2 text-sm leading-relaxed text-faint/80">
                Você ainda não tem um CP. Seu parceiro será quem mais enviar presentes para você —
                ele ocupa o trono de parceiro da sua sala.
              </p>
            )}
            <button
              onClick={() => setPanel('none')}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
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
      {panel === 'moderation' && (
        <ModerationPanel me={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'tasks' && (
        <TasksPanel profile={profile} onAwardXp={onAwardXp} onClose={() => setPanel('none')} />
      )}
      {panel === 'wealth' && (
        <WealthLevel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'wallet' && (
        <WalletPanel profile={profile} coins={coins} onCoinsChange={onCoinsChange} onClose={() => setPanel('none')} />
      )}
      {panel === 'svip' && <SvipPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'aristocracy' && (
        <AristocracyPanel profile={profile} onClose={() => setPanel('none')} />
      )}
      {panel === 'family' && <FamilyPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'shop' && (
        <ShopPanel coins={coins} onCoinsChange={onCoinsChange} onClose={() => setPanel('none')} />
      )}
      {panel === 'medals' && <MedalsPanel profile={profile} onClose={() => setPanel('none')} />}
      {panel === 'accessories' && (
        <AccessoriesPanel
          profile={profile}
          coins={coins}
          onCoinsChange={onCoinsChange}
          onClose={() => setPanel('none')}
        />
      )}
      {panel === 'avatar' && (
        <AvatarPicker profile={profile} onProfileChange={onProfileChange} onClose={() => setPanel('none')} />
      )}
    </div>
  );
}
