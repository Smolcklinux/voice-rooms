import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, GENDER_OPTIONS, avatarInitial } from '../lib/types';
import { levelFromXp } from '../lib/level';
import { fetchMyRoom, repairMyRoom, syncProfile } from '../lib/roomsApi';
import { listReceivedGiftsOnCloud } from '../lib/db';
import { GIFT_CATALOG } from '../lib/gifts';
import {
  getFollowCounts,
  isFriend,
  listMoments,
  loadAccessories,
  loadBlocked,
  loadFamily,
  loadFollows,
  loadReceivedGifts,
  loadWallet,
  familyRank,
  toggleMomentLike,
  type MomentPost,
  type ReceivedGift,
} from '../lib/social';
import { ACCESSORY_CATEGORIES } from '../lib/accessories';
import { AvatarBadge, GiftIcon, Icon } from './icons';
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
import { MomentCard } from './Momento';
import {
  AristocracyPanel,
  DynamicsPanel,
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
  /** Chamado quando "Minha sala" é tocado e o usuário não tem sala (abre a criação). */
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
  | 'dynamics'
  | 'followers'
  | 'blocked'
  | 'notifications'
  | 'moderation'
  | 'avatar';

/**
 * Aba Eu completa (Parte 3): avatar com foto, UID, níveis (Riqueza e
 * Popularidade), estatísticas reais (amigos/seguindo/seguidores/visitantes),
 * a própria sala, família, galeria de presentes recebidos de verdade,
 * grade de atalhos, carteira e os momentos do próprio usuário.
 * SVIP e Aristocracia são progressão por atividade — sem cobrança real.
 */
export default function EuTab({
  profile,
  coins,
  onProfileChange,
  onCoinsChange,
  onAwardXp,
  onJoinRoom,
  onLogout,
  onCreateRoom,
}: EuTabProps) {
  const [toast, setToast] = useState('');
  const [myRoom, setMyRoom] = useState<RoomInfo | null>(null);
  const [showEditRoom, setShowEditRoom] = useState(false);
  const [panel, setPanel] = useState<Panel>('none');
  const [subTab, setSubTab] = useState<'profile' | 'moments'>('profile');
  const [myMoments, setMyMoments] = useState<MomentPost[]>([]);
  const [counts, setCounts] = useState<{ following: number; followers: number } | null>(null);
  const [gifts, setGifts] = useState<ReceivedGift[]>(() => loadReceivedGifts());

  const level = levelFromXp(profile.xp ?? 0);
  const wallet = loadWallet();
  const wealth = levelFromXp(wallet.totalGiftSpent);
  const follows = loadFollows();
  const friendsCount = follows.following.filter((c) => isFriend(c.uid)).length;
  const family = loadFamily();
  const giftsValue = gifts.reduce((s, g) => s + g.price, 0);

  // Moldura de avatar vestida (acessório), se houver.
  const accessories = loadAccessories();
  const frameItem = (() => {
    const cat = ACCESSORY_CATEGORIES.find((c) => c.id === 'frame');
    const equipped = accessories.equipped['frame'];
    return cat?.items.find((i) => i.id === equipped) ?? null;
  })();

  useEffect(() => {
    void fetchMyRoom(profile.uid).then(async (r) => {
      if (r) {
        setMyRoom(r);
        return;
      }
      // Sem sala na nuvem mas com sala só-local neste aparelho: tenta
      // recuperar na nuvem com o mesmo código antes de concluir que o
      // usuário não tem sala.
      const repaired = await repairMyRoom(profile.uid);
      if (repaired) {
        setMyRoom(repaired);
        showToast(`Sua sala "${repaired.name}" voltou para a nuvem — o código ${repaired.code} agora funciona em qualquer aparelho.`);
      }
    });
    void getFollowCounts(profile.uid, profile.uid).then((c) => {
      if (c) setCounts(c);
    });
    void listMoments(profile.uid).then((all) => {
      setMyMoments(all.filter((m) => m.uid === profile.uid));
    });
    void listReceivedGiftsOnCloud(profile.uid).then((cloud) => {
      if (!cloud) return;
      const mapped: ReceivedGift[] = cloud.map((g) => {
        const def = GIFT_CATALOG.find((d) => d.id === g.giftId);
        return {
          giftId: g.giftId,
          giftName: def?.name ?? g.giftName,
          icon: def?.icon ?? 'gift',
          color: def?.color ?? '#a855f7',
          price: g.price,
          fromName: g.fromName,
          at: g.at,
        };
      });
      const local = loadReceivedGifts();
      const seen = new Set(local.map((g) => `${g.giftId}-${g.at}-${g.fromName}`));
      setGifts([...local, ...mapped.filter((g) => !seen.has(`${g.giftId}-${g.at}-${g.fromName}`))]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const likeMoment = async (m: MomentPost) => {
    const next = await toggleMomentLike(m, profile.uid);
    setMyMoments((cur) => cur.map((x) => (x.id === m.id ? next : x)));
  };

  const shortcuts: { id: Panel; label: string; icon: 'star' | 'shield' | 'gem' | 'users' | 'store' | 'medal' | 'calendar' | 'music' | 'sparkles' | 'zap' }[] = [
    { id: 'wealth', label: 'Nível', icon: 'star' },
    { id: 'svip', label: 'SVIP', icon: 'shield' },
    { id: 'aristocracy', label: 'Aristocracia', icon: 'gem' },
    { id: 'family', label: 'Família', icon: 'users' },
    { id: 'shop', label: 'Loja', icon: 'store' },
    { id: 'medals', label: 'Medalha', icon: 'medal' },
    { id: 'tasks', label: 'Tarefas', icon: 'calendar' },
    { id: 'dynamics', label: 'Dinâmica', icon: 'zap' },
    { id: 'accessories', label: 'Meus acessórios', icon: 'sparkles' },
    { id: 'wealth', label: 'Minha sala', icon: 'music' },
  ];

  return (
    <div className="min-h-full bg-ink pb-24">
      <header className="border-b border-paper/10 bg-ink/90">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold leading-tight text-paper">Eu</h1>
            <p className="text-xs text-faint/60">Seu perfil no Fallou Chat Voice</p>
          </div>
          <button
            onClick={() => setPanel('wallet')}
            className="flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* cabeçalho do perfil */}
        <div className="flex items-center gap-4">
          <span
            className="shrink-0 rounded-full"
            style={frameItem ? { boxShadow: `0 0 0 3px ${frameItem.bg}, 0 0 0 6px rgba(238,241,246,0.15)` } : undefined}
          >
            <AvatarBadge
              name={profile.name}
              color={profile.color}
              size={72}
              fontSize={30}
              imageUrl={profile.avatarUrl}
            />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold text-paper">{profile.name}</p>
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
              <button
                onClick={() => setPanel('avatar')}
                className="rounded-full bg-paper/10 px-3 py-1 text-xs font-bold text-mist ring-1 ring-paper/20 active:scale-95"
              >
                Editar avatar
              </button>
            </div>
          </div>
        </div>

        {/* estatísticas reais */}
        <div className="mt-5 grid grid-cols-4 gap-2 text-center">
          {[
            { label: 'Amigos', value: friendsCount, onClick: () => setPanel('followers') },
            { label: 'Seguindo', value: counts?.following ?? follows.following.length, onClick: () => setPanel('followers') },
            { label: 'Seguidores', value: counts?.followers ?? follows.followers.length, onClick: () => setPanel('followers') },
            { label: 'Visitantes', value: 0, onClick: undefined },
          ].map((s) => (
            <button
              key={s.label}
              onClick={s.onClick}
              disabled={!s.onClick}
              data-testid={`eu-stat-${s.label}`}
              className="rounded-2xl bg-panel px-2 py-3 ring-1 ring-paper/10 active:scale-95 disabled:opacity-100"
            >
              <p className="text-lg font-bold text-paper">{s.value.toLocaleString('pt-BR')}</p>
              <p className="mt-0.5 text-[11px] font-bold text-faint">{s.label}</p>
            </button>
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-faint/50">
          Visitantes: 0 — ainda não há registro de visitas ao perfil.
        </p>

        {/* abas Perfil / Momentos */}
        <div className="mt-5 flex gap-1 border-b border-paper/10">
          {(
            [
              { id: 'profile', label: 'Perfil' },
              { id: 'moments', label: `Momentos · ${myMoments.length}` },
            ] as { id: 'profile' | 'moments'; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              data-testid={`eu-tab-${t.id}`}
              className={`px-4 py-2.5 text-sm font-bold active:scale-95 ${
                subTab === t.id ? 'border-b-2 border-paper text-paper' : 'text-faint/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'moments' ? (
          <div className="space-y-4 pt-4">
            {myMoments.length === 0 && (
              <p className="py-8 text-center text-sm text-faint/70">
                Você ainda não publicou nenhum momento. Vá na aba Momento e publique o primeiro.
              </p>
            )}
            {myMoments.map((m) => (
              <MomentCard key={m.id} post={m} me={profile} onLike={(x) => void likeMoment(x)} />
            ))}
          </div>
        ) : (
          <>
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

            {/* família */}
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
                  {family ? `${family.name} • Rank ${familyRank(1, giftsValue)}` : 'Você ainda não tem família — crie a sua'}
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>

            {/* galeria de presentes */}
            <div className="mt-3 rounded-2xl bg-panel p-4 ring-1 ring-paper/10">
              <p className="flex items-center gap-2 font-bold text-paper">
                <Icon name="gift" size={18} />
                Galeria de presentes
              </p>
              {gifts.length === 0 ? (
                <p className="mt-2 text-sm text-faint/70">
                  Nenhum presente recebido ainda. Quando alguém enviar um presente para você numa sala, ele
                  aparece aqui.
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-4 gap-2">
                  {gifts.slice(0, 12).map((g, i) => (
                    <div key={`${g.giftId}-${g.at}-${i}`} className="flex flex-col items-center rounded-xl bg-panel2 p-2 ring-1 ring-paper/10">
                      <GiftIcon icon={g.icon} color={g.color} size={28} />
                      <span className="mt-1 w-full truncate text-center text-[11px] font-bold text-paper">
                        {g.giftName}
                      </span>
                      <span className="w-full truncate text-center text-[10px] text-faint/70">
                        de {g.fromName}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* atalhos */}
            <div className="mt-5 grid grid-cols-5 gap-2">
              {shortcuts.map((s, i) => (
                <button
                  key={`${s.id}-${i}`}
                  onClick={() => {
                    if (s.label === 'Minha sala') {
                      // Antes: só abria o editor quando já havia sala; sem
                      // sala, o botão não fazia NADA. Agora, sem sala, vai
                      // criar uma.
                      if (myRoom) setShowEditRoom(true);
                      else onCreateRoom?.();
                    } else setPanel(s.id);
                  }}
                  data-testid={`eu-shortcut-${s.label}`}
                  className="flex flex-col items-center gap-1.5 rounded-2xl bg-panel px-1 py-3 ring-1 ring-paper/10 active:scale-95"
                >
                  <Icon name={s.icon} size={20} className="text-mist" />
                  <span className="text-[11px] font-bold leading-tight text-paper">{s.label}</span>
                </button>
              ))}
            </div>

            {/* editar nome */}
            <label className="mt-6 block text-xs font-bold text-faint/70">Nome</label>
            <input
              value={profile.name}
              onChange={(e) => {
                const name = e.target.value.slice(0, 20);
                onProfileChange({ ...profile, name, avatar: avatarInitial(name) });
              }}
              maxLength={20}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <label className="mt-4 block text-xs font-bold text-faint/70">Cor do avatar</label>
            <div className="mt-2 flex gap-2">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => onProfileChange({ ...profile, color: c })}
                  className={`h-9 w-9 rounded-full ring-2 active:scale-90 ${
                    profile.color === c ? 'ring-paper' : 'ring-transparent'
                  }`}
                  style={{ background: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
            <label className="mt-4 block text-xs font-bold text-faint/70">
              Gênero <span className="font-normal">(escolhido no cadastro — não pode ser alterado)</span>
            </label>
            <div
              data-testid="eu-gender-locked"
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm text-mist ring-1 ring-paper/10"
            >
              {GENDER_OPTIONS.find((g) => g.value === profile.gender)?.label ?? 'Não informado'}
            </div>
            <label className="mt-4 block text-xs font-bold text-faint/70">
              Idade <span className="font-normal">(informada no cadastro — não pode ser alterada)</span>
            </label>
            <div
              data-testid="eu-age-locked"
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm text-mist ring-1 ring-paper/10"
            >
              {profile.age != null ? `${profile.age} anos` : (profile.ageRange ?? 'Não informada')}
            </div>
            <button
              onClick={() => {
                void syncProfile(profile);
                showToast('Perfil salvo');
              }}
              className="mt-6 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
            >
              Salvar perfil
            </button>

            <button
              onClick={() => setPanel('blocked')}
              data-testid="eu-blocked-card"
              className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-panel p-4 text-left ring-1 ring-paper/10 active:scale-[0.99]"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
                <Icon name="shield" size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-paper">Usuários bloqueados</span>
                <span className="block text-sm text-faint/70">
                  {loadBlocked().length === 0
                    ? 'Ninguém bloqueado'
                    : `${loadBlocked().length} ${loadBlocked().length === 1 ? 'usuário bloqueado' : 'usuários bloqueados'}`}
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>

            <button
              onClick={() => setPanel('notifications')}
              data-testid="eu-notifications-card"
              className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-panel p-4 text-left ring-1 ring-paper/10 active:scale-[0.99]"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
                <Icon name="bell" size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-paper">Notificações</span>
                <span className="block text-sm text-faint/70">
                  {pushStatus() === 'on'
                    ? 'Ativadas — seguidores, presentes, convites e mensagens'
                    : pushStatus() === 'denied'
                      ? 'Permissão negada no navegador'
                      : pushStatus() === 'unsupported'
                        ? 'Não suportado neste aparelho'
                        : loadNotifPrefs().enabled
                          ? 'Ativando — falta a chave do servidor'
                          : 'Desativadas — seguir, presente, convite e mensagem'}
                </span>
              </span>
              <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
            </button>

            {profile.isAdmin && (
              <button
                onClick={() => setPanel('moderation')}
                data-testid="eu-moderation-card"
                className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-panel p-4 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-mist">
                  <Icon name="flag" size={20} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-paper">Moderação</span>
                  <span className="block text-sm text-faint/70">
                    Analisar denúncias de usuários
                  </span>
                </span>
                <Icon name="chevronLeft" size={18} className="rotate-180 text-faint" />
              </button>
            )}

            <button
              onClick={onLogout}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
            >
              Sair da conta
            </button>
          </>
        )}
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
      {panel === 'dynamics' && (
        <DynamicsPanel coins={coins} onCoinsChange={onCoinsChange} onClose={() => setPanel('none')} />
      )}
      {panel === 'avatar' && (
        <AvatarPicker profile={profile} onProfileChange={onProfileChange} onClose={() => setPanel('none')} />
      )}
    </div>
  );
}
