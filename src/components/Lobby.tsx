import { useEffect, useState } from 'react';
import type { Language, Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, LANGUAGES, ROOM_THEMES, VIBES, avatarInitial, randomRoomCode } from '../lib/types';
import { deleteRoom, fetchMyRoom, fetchRoomByCode, fetchRooms, registerRoom, syncProfile } from '../lib/roomsApi';
import { isSupabaseConfigured, subscribeRooms } from '../lib/db';
import { levelFromXp } from '../lib/level';
import { clearMyRoom, loadMyRoom, saveMyRoom } from '../lib/profile';
import { AvatarBadge, Icon } from './icons';
import Mascot from './Mascot';
import RechargeModal from './RechargeModal';

interface LobbyProps {
  profile: Profile;
  coins: number;
  onProfileChange: (p: Profile) => void;
  onCoinsChange: (n: number) => void;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
  onLogout: () => void;
}

const PROVIDER_LABEL: Record<string, string> = {
  email: 'E-mail',
  google: 'Google',
  apple: 'Apple',
};

export default function Lobby({ profile, coins, onProfileChange, onCoinsChange, onJoin, onLogout }: LobbyProps) {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterInterest, setFilterInterest] = useState('Todas');
  const [filterLanguage, setFilterLanguage] = useState<'all' | Language>('all');
  const [filterVibe, setFilterVibe] = useState('Todas');
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showRecharge, setShowRecharge] = useState(false);
  const [showMyRoom, setShowMyRoom] = useState<RoomInfo | null>(null);
  const [toast, setToast] = useState('');

  const [roomName, setRoomName] = useState('');
  const [roomTopic, setRoomTopic] = useState(ROOM_THEMES[0].topic);
  const [roomPrivate, setRoomPrivate] = useState(false);
  const [roomLanguage, setRoomLanguage] = useState<Language>(profile.language ?? 'pt-BR');
  const [roomVibe, setRoomVibe] = useState(profile.vibe ?? 'Descontraída');
  const [creating, setCreating] = useState(false);
  // Sala própria vista pelo banco (null = nenhuma; undefined = modo local).
  const [myRoomOnline, setMyRoomOnline] = useState<RoomInfo | null | undefined>(undefined);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    const [all, mine] = await Promise.all([
      fetchRooms(),
      isSupabaseConfigured() ? fetchMyRoom(profile.uid) : Promise.resolve(undefined),
    ]);
    setRooms(all);
    if (mine !== undefined) setMyRoomOnline(mine);
    if (!silent) setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  // Lista ao vivo: Realtime do Supabase; se não confirmar em 3 s, polling leve
  // a cada 5 s só enquanto o lobby estiver aberto. Sem Supabase, nada muda.
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let pollId: number | undefined;
    const fallbackTimer = window.setTimeout(() => {
      pollId = window.setInterval(() => void load(true), 5000);
    }, 3000);
    const unsubscribe = subscribeRooms(
      () => void load(true),
      (ok) => {
        if (ok) {
          window.clearTimeout(fallbackTimer);
          if (pollId !== undefined) window.clearInterval(pollId);
        }
      },
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      if (pollId !== undefined) window.clearInterval(pollId);
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  /** Sala que este usuário já criou (limite de 1 sala por usuário). */
  const myRoom = (): RoomInfo | null => {
    if (myRoomOnline !== undefined) return myRoomOnline;
    const code = loadMyRoom();
    if (!code) return null;
    return rooms.find((r) => r.code === code) ?? null;
  };

  const openCreate = async () => {
    // Se a sala registrada não existe mais na lista, o registro está obsoleto.
    const existing = myRoom();
    if (existing) {
      setShowMyRoom(existing);
      return;
    }
    if (loadMyRoom()) clearMyRoom();
    setShowCreate(true);
  };

  const deleteMyRoom = async () => {
    const room = showMyRoom;
    if (!room) return;
    await deleteRoom(room.code, profile.uid);
    clearMyRoom();
    setMyRoomOnline(null);
    setShowMyRoom(null);
    setRooms((cur) => cur.filter((r) => r.code !== room.code));
    showToast('Sala excluída. Você pode criar outra.');
  };

  const createRoom = async () => {
    if (myRoom()) {
      setShowCreate(false);
      setShowMyRoom(myRoom());
      return;
    }
    const name = roomName.trim() || `${profile.name} — Sala de ${roomTopic}`;
    setCreating(true);
    const theme = ROOM_THEMES.find((t) => t.topic === roomTopic) ?? ROOM_THEMES[0];
    const room: RoomInfo = {
      code: randomRoomCode(),
      name,
      topic: roomTopic,
      color: theme.color,
      isPrivate: roomPrivate,
      hostName: profile.name,
      hostUid: profile.uid,
      createdAt: Date.now(),
      participants: 1,
      language: roomLanguage,
      vibe: roomVibe,
    };
    const created = await registerRoom(room, profile);
    saveMyRoom(created.room.code);
    if (created.existing) setMyRoomOnline(created.room);
    setCreating(false);
    setShowCreate(false);
    setRoomName('');
    if (created.existing) {
      setShowMyRoom(created.room);
      showToast('Você já tem uma sala — entre nela ou exclua para criar outra.');
      return;
    }
    onJoin(created.room, true);
  };

  const joinByCode = async () => {
    const c = code.trim().toUpperCase();
    if (!c) return;
    setJoinError('');
    const found = await fetchRoomByCode(c);
    if (!found) {
      setJoinError('Sala não encontrada. Confira o código e tente de novo.');
      return;
    }
    onJoin(found, found.hostName === profile.name && false);
  };

  const recharge = (amount: number) => {
    onCoinsChange(coins + amount);
    setShowRecharge(false);
    showToast(`+${amount} moedas adicionadas (recarga simulada)`);
  };

  const level = levelFromXp(profile.xp ?? 0);

  const filtered = rooms.filter(
    (r) =>
      (r.name.toLowerCase().includes(search.toLowerCase()) ||
        r.topic.toLowerCase().includes(search.toLowerCase())) &&
      (filterInterest === 'Todas' || r.topic === filterInterest) &&
      (filterLanguage === 'all' || (r.language ?? 'pt-BR') === filterLanguage) &&
      (filterVibe === 'Todas' || (r.vibe ?? 'Descontraída') === filterVibe),
  );

  const filterChip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs font-bold ring-1 active:scale-95 ${
      active ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
    }`;

  return (
    <div className="min-h-full bg-ink pb-24">
      {/* topo */}
      <header className="sticky top-0 z-30 border-b border-paper/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Mascot size={40} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight text-paper">Fallou Chat Voice</h1>
            <p className="text-xs text-faint/60">Salas de voz e vídeo ao vivo</p>
          </div>
          <button
            data-testid="btn-coins"
            onClick={() => setShowRecharge(true)}
            className="flex items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
          <button
            data-testid="btn-profile"
            onClick={() => setShowProfile(true)}
            className="rounded-full ring-2 ring-paper/20 active:scale-95"
            aria-label="Editar perfil"
          >
            <AvatarBadge name={profile.name} color={profile.color} size={40} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* usuário + ações */}
        <div>
          <p className="text-lg font-bold text-paper">{profile.name}</p>
          <p className="mt-1 text-sm text-mist/80">
            Nível {level.level} • {level.xpNeeded - level.xpInto} XP para o próximo nível
          </p>
          <p className="mt-1 text-sm text-mist/80">
            Entre numa sala ao vivo, suba no palco, converse por voz e vídeo e mande presentes para quem você curtir.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              data-testid="btn-create-room"
              onClick={() => void openCreate()}
              className="flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-paper active:scale-95"
            >
              <Icon name="plus" size={16} />
              Criar sala
            </button>
            <button
              onClick={() => void load()}
              className="flex items-center gap-2 rounded-full bg-paper/10 px-4 py-2.5 text-sm font-bold ring-1 ring-paper/15 active:scale-95"
            >
              <Icon name="switchCamera" size={16} />
              Atualizar lista
            </button>
          </div>
        </div>

        {/* busca + código */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="flex flex-1 items-center gap-2 rounded-xl bg-panel px-3 ring-1 ring-paper/10 focus-within:ring-paper/40">
            <span className="text-faint/50">
              <Icon name="search" size={18} />
            </span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar sala por nome ou tema..."
              className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-faint/40"
            />
          </div>
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Código"
              maxLength={6}
              className="w-32 rounded-xl bg-panel px-4 py-3 text-center text-sm font-bold tracking-[0.2em] outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
            />
            <button
              onClick={() => void joinByCode()}
              className="rounded-xl bg-panel2 px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Entrar
            </button>
          </div>
        </div>
        {joinError && <p className="mt-2 text-sm text-paper">{joinError}</p>}

        {/* filtros por interesse, idioma e vibe (dados do cadastro) */}
        <div className="mt-6 border-t border-paper/10 pt-4">
          <p className="text-xs font-bold text-faint/70">Interesse</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {['Todas', ...ROOM_THEMES.map((t) => t.topic)].map((t) => (
              <button key={t} onClick={() => setFilterInterest(t)} className={filterChip(filterInterest === t)}>
                {t}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs font-bold text-faint/70">Idioma</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={() => setFilterLanguage('all')} className={filterChip(filterLanguage === 'all')}>
              Todos
            </button>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                onClick={() => setFilterLanguage(l.code)}
                className={filterChip(filterLanguage === l.code)}
              >
                {l.label}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs font-bold text-faint/70">Vibe</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {['Todas', ...VIBES].map((v) => (
              <button key={v} onClick={() => setFilterVibe(v)} className={filterChip(filterVibe === v)}>
                {v}
              </button>
            ))}
          </div>
        </div>

        {/* lista de salas */}
        <h2 className="mt-6 text-base font-bold text-mist">Salas ao vivo</h2>
        {loading ? (
          <p className="mt-4 text-sm text-faint/60">Carregando salas...</p>
        ) : filtered.length === 0 ? (
          <div className="mt-4 py-6 text-center">
            <div className="mx-auto flex justify-center">
              <Mascot size={88} />
            </div>
            <p className="mt-3 font-bold text-paper">Nenhuma sala por aqui ainda</p>
            <p className="mt-1 text-sm text-faint/60">
              Crie a primeira sala e chame seus amigos com o código.
            </p>
          </div>
        ) : (
          <div className="mt-2 divide-y divide-paper/10 border-t border-paper/10">
            {filtered.map((room) => (
              <button
                key={room.code}
                onClick={() => onJoin(room, false)}
                className="group flex w-full items-start gap-3 py-4 text-left transition hover:bg-paper/[0.04] active:bg-paper/[0.06]"
              >
                <AvatarBadge name={room.name} color={room.color ?? '#a855f7'} size={48} fontSize={20} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-paper">{room.name}</p>
                  <p className="text-xs text-faint/60">
                    {room.topic} • Host: {room.hostName}
                  </p>
                  <p className="mt-1 text-xs text-faint/60">
                    {LANGUAGES.find((l) => l.code === (room.language ?? 'pt-BR'))?.label ?? 'Português'} •{' '}
                    {room.vibe ?? 'Descontraída'}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="flex items-center gap-1.5 rounded-full bg-paper/10 px-2 py-0.5 font-bold text-paper">
                      <span className="h-1.5 w-1.5 rounded-full bg-paper/60" />
                      AO VIVO
                    </span>
                    {room.isPrivate && (
                      <span className="flex items-center gap-1 rounded-full bg-paper/10 px-2 py-0.5 text-faint/80">
                        <Icon name="lock" size={12} />
                        Privada
                      </span>
                    )}
                    <span className="text-faint/60">Código: {room.code}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        <p className="mt-8 text-center text-xs leading-relaxed text-faint/40">
          Fallou Chat Voice • As salas usam conexão direta entre os participantes (WebRTC). Funciona melhor com até
          8 pessoas no palco. Presentes e moedas são simulados no seu aparelho.
        </p>
      </main>

      {/* modal criar sala */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Criar sua sala</h3>
            <label className="mt-4 block text-xs font-bold text-faint/70">Nome da sala</label>
            <input
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="Ex.: Noite de karaokê"
              maxLength={40}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <label className="mt-4 block text-xs font-bold text-faint/70">Tema</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {ROOM_THEMES.map((t) => (
                <button
                  key={t.topic}
                  onClick={() => setRoomTopic(t.topic)}
                  className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomTopic === t.topic ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                  {t.topic}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-bold text-faint/70">Idioma da sala</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  onClick={() => setRoomLanguage(l.code)}
                  className={`rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomLanguage === l.code ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-bold text-faint/70">Vibe da sala</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {VIBES.map((v) => (
                <button
                  key={v}
                  onClick={() => setRoomVibe(v)}
                  className={`rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomVibe === v ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <label className="mt-4 flex cursor-pointer items-center justify-between border-t border-paper/10 py-3">
              <span className="flex items-center gap-2 text-sm font-bold">
                <Icon name="lock" size={16} />
                Sala privada (só entra com o código)
              </span>
              <input
                type="checkbox"
                checked={roomPrivate}
                onChange={(e) => setRoomPrivate(e.target.checked)}
                className="h-5 w-5 accent-paper"
              />
            </label>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-bold active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={() => void createRoom()}
                disabled={creating}
                className="flex-1 rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-50 active:scale-95"
              >
                {creating ? 'Criando...' : 'Criar e entrar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* modal perfil */}
      {showProfile && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Seu perfil</h3>
            <div className="mt-4 flex items-center gap-3">
              <AvatarBadge name={profile.name} color={profile.color} size={56} fontSize={24} />
              <div>
                <p className="text-sm text-faint/70">
                  Seu avatar é a inicial do seu nome, na cor escolhida abaixo.
                </p>
                <p className="mt-1 text-sm text-faint/70">
                  UID: <span className="font-bold text-paper">{profile.uid}</span>
                  {profile.isAdmin && (
                    <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-bold text-mist ring-1 ring-paper/20">
                      Administrador
                    </span>
                  )}
                </p>
                <p className="mt-1 text-sm text-faint/70">
                  Conta: {PROVIDER_LABEL[profile.provider] ?? profile.provider}
                  {profile.email ? ` • ${profile.email}` : ''}
                </p>
              </div>
            </div>
            {/* nível e progresso: número GRANDE, legenda pequena embaixo */}
            <div className="mt-4 border-y border-paper/10 py-5 text-center">
              <p className="text-5xl font-bold leading-none text-paper">{level.level}</p>
              <p className="mt-1.5 text-xs font-bold text-faint">Nível</p>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-paper/10">
                <div className="h-full rounded-full bg-paper/70" style={{ width: `${level.pct}%` }} />
              </div>
              <p className="mt-2 text-xs text-mist">
                {level.xpInto} / {level.xpNeeded} XP — faltam {level.xpNeeded - level.xpInto} XP para o
                nível {level.level + 1}
              </p>
              <p className="mt-1 text-xs text-faint">
                {level.totalXp} XP no total • +20 XP por sala, +10 XP por presente enviado
              </p>
            </div>
            <label className="mt-4 block text-xs font-bold text-faint/70">Nome</label>
            <input
              value={profile.name}
              onChange={(e) => {
                const name = e.target.value.slice(0, 20);
                onProfileChange({ ...profile, name, avatar: avatarInitial(name) });
              }}
              maxLength={20}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <label className="mt-4 block text-xs font-bold text-faint/70">Cor</label>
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
            <button
              onClick={() => {
                setShowProfile(false);
                void syncProfile(profile);
                showToast('Perfil salvo');
              }}
              className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
            >
              Salvar perfil
            </button>
            <button
              onClick={onLogout}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper active:scale-95"
            >
              Sair da conta
            </button>
          </div>
        </div>
      )}

      {/* modal: você já tem uma sala (limite de 1 sala por usuário) */}
      {showMyRoom && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Você já tem uma sala</h3>
            <p className="mt-1 text-sm text-faint/70">
              Cada usuário pode criar no máximo 1 sala por vez. Para criar outra, exclua a atual.
            </p>
            <div className="mt-4 border-t border-paper/10 pt-4">
              <p className="font-bold text-paper">{showMyRoom.name}</p>
              <p className="mt-1 text-xs text-faint/60">
                {showMyRoom.topic} • Código: {showMyRoom.code} •{' '}
                {LANGUAGES.find((l) => l.code === (showMyRoom.language ?? 'pt-BR'))?.label} •{' '}
                {showMyRoom.vibe ?? 'Descontraída'}
              </p>
            </div>
            <div className="mt-5 flex flex-col gap-2">
              <button
                onClick={() => {
                  const room = showMyRoom;
                  setShowMyRoom(null);
                  onJoin(room, true);
                }}
                className="w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
              >
                Entrar na minha sala
              </button>
              <button
                onClick={() => void deleteMyRoom()}
                className="w-full rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/30 active:scale-95"
              >
                Excluir sala e criar outra
              </button>
              <button
                onClick={() => setShowMyRoom(null)}
                className="w-full rounded-xl bg-paper/10 py-3 text-sm font-bold active:scale-95"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* modal recarga (tema próprio dourado) */}
      {showRecharge && (
        <RechargeModal coins={coins} onRecharge={recharge} onClose={() => setShowRecharge(false)} />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
