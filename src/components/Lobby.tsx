import { useEffect, useState } from 'react';
import type { Language, Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, LANGUAGES, ROOM_THEMES, VIBES, avatarInitial, randomRoomCode } from '../lib/types';
import { deleteLocalRoom, fetchRooms, registerRoom } from '../lib/roomsApi';
import { RECHARGE_OPTIONS } from '../lib/gifts';
import { clearMyRoom, loadMyRoom, saveMyRoom } from '../lib/profile';
import { AvatarBadge, Icon } from './icons';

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

  const load = async () => {
    setLoading(true);
    setRooms(await fetchRooms());
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  /** Sala que este usuário já criou (limite de 1 sala por usuário). */
  const myRoom = (): RoomInfo | null => {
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
    deleteLocalRoom(room.code);
    clearMyRoom();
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
    await registerRoom(room);
    saveMyRoom(room.code);
    setCreating(false);
    setShowCreate(false);
    setRoomName('');
    onJoin(room, true);
  };

  const joinByCode = async () => {
    const c = code.trim().toUpperCase();
    if (!c) return;
    setJoinError('');
    const all = await fetchRooms();
    const found = all.find((r) => r.code.toUpperCase() === c);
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
      active ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
    }`;

  return (
    <div className="min-h-full bg-ink pb-24">
      {/* topo */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
            <Icon name="mic" size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight text-white">Fallou Chat Voice</h1>
            <p className="text-xs text-purple-200/60">Salas de voz e vídeo ao vivo</p>
          </div>
          <button
            onClick={() => setShowRecharge(true)}
            className="flex items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
          <button
            onClick={() => setShowProfile(true)}
            className="rounded-full ring-2 ring-white/20 active:scale-95"
            aria-label="Editar perfil"
          >
            <AvatarBadge name={profile.name} color={profile.color} size={40} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* boas-vindas */}
        <div className="rounded-2xl bg-panel p-5 ring-1 ring-white/10">
          <p className="text-lg font-bold text-white">Olá, {profile.name}</p>
          <p className="mt-1 text-sm text-purple-100/80">
            Entre numa sala ao vivo, suba no palco, converse por voz e vídeo e mande presentes para quem você curtir.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              data-testid="btn-create-room"
              onClick={() => void openCreate()}
              className="flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-white active:scale-95"
            >
              <Icon name="plus" size={16} />
              Criar sala
            </button>
            <button
              onClick={() => void load()}
              className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-sm font-bold ring-1 ring-white/15 active:scale-95"
            >
              <Icon name="switchCamera" size={16} />
              Atualizar lista
            </button>
          </div>
        </div>

        {/* busca + código */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="flex flex-1 items-center gap-2 rounded-xl bg-panel px-3 ring-1 ring-white/10 focus-within:ring-brand">
            <span className="text-purple-200/50">
              <Icon name="search" size={18} />
            </span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar sala por nome ou tema..."
              className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-purple-200/40"
            />
          </div>
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Código da sala"
              maxLength={6}
              className="w-32 rounded-xl bg-panel px-4 py-3 text-center text-sm font-bold tracking-[0.2em] outline-none ring-1 ring-white/10 placeholder:text-purple-200/40 focus:ring-brand"
            />
            <button
              onClick={() => void joinByCode()}
              className="rounded-xl bg-brand px-4 py-3 text-sm font-bold text-white active:scale-95"
            >
              Entrar
            </button>
          </div>
        </div>
        {joinError && <p className="mt-2 text-sm text-rose-300">{joinError}</p>}

        {/* filtros por interesse, idioma e vibe (dados do cadastro) */}
        <div className="mt-4 rounded-2xl bg-panel p-4 ring-1 ring-white/10">
          <p className="text-xs font-bold text-purple-200/70">INTERESSE</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {['Todas', ...ROOM_THEMES.map((t) => t.topic)].map((t) => (
              <button key={t} onClick={() => setFilterInterest(t)} className={filterChip(filterInterest === t)}>
                {t}
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs font-bold text-purple-200/70">IDIOMA</p>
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
          <p className="mt-3 text-xs font-bold text-purple-200/70">VIBE</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {['Todas', ...VIBES].map((v) => (
              <button key={v} onClick={() => setFilterVibe(v)} className={filterChip(filterVibe === v)}>
                {v}
              </button>
            ))}
          </div>
        </div>

        {/* lista de salas */}
        <h2 className="mt-6 flex items-center gap-2 text-base font-bold text-purple-100">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
          Salas ao vivo
        </h2>
        {loading ? (
          <p className="mt-4 text-sm text-purple-200/60">Carregando salas...</p>
        ) : filtered.length === 0 ? (
          <div className="mt-4 rounded-2xl bg-panel p-6 text-center ring-1 ring-white/10">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-purple-200/60">
              <Icon name="mic" size={24} />
            </div>
            <p className="mt-3 font-bold text-white">Nenhuma sala por aqui ainda</p>
            <p className="mt-1 text-sm text-purple-200/60">
              Crie a primeira sala e chame seus amigos com o código.
            </p>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filtered.map((room) => (
              <button
                key={room.code}
                onClick={() => onJoin(room, false)}
                className="group rounded-2xl bg-panel p-4 text-left ring-1 ring-white/10 transition hover:bg-panel2 hover:ring-brand/60 active:scale-[0.98]"
              >
                <div className="flex items-start gap-3">
                  <AvatarBadge name={room.name} color={room.color ?? '#a855f7'} size={48} fontSize={20} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-white">{room.name}</p>
                    <p className="text-xs text-purple-200/60">
                      {room.topic} • Host: {room.hostName}
                    </p>
                    <p className="mt-1 text-xs text-purple-200/60">
                      {LANGUAGES.find((l) => l.code === (room.language ?? 'pt-BR'))?.label ?? 'Português'} •{' '}
                      {room.vibe ?? 'Descontraída'}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2 py-0.5 font-bold text-rose-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                        AO VIVO
                      </span>
                      {room.isPrivate && (
                        <span className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-purple-200/80">
                          <Icon name="lock" size={12} />
                          Privada
                        </span>
                      )}
                      <span className="text-purple-200/60">Código: {room.code}</span>
                    </div>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        <p className="mt-8 text-center text-xs leading-relaxed text-purple-200/40">
          Fallou Chat Voice • As salas usam conexão direta entre os participantes (WebRTC). Funciona melhor com até
          8 pessoas no palco. Presentes e moedas são simulados no seu aparelho.
        </p>
      </main>

      {/* modal criar sala */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold text-white">Criar sua sala</h3>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">NOME DA SALA</label>
            <input
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="Ex.: Noite de karaokê"
              maxLength={40}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
            />
            <label className="mt-4 block text-xs font-bold text-purple-200/70">TEMA</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {ROOM_THEMES.map((t) => (
                <button
                  key={t.topic}
                  onClick={() => setRoomTopic(t.topic)}
                  className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomTopic === t.topic ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                  {t.topic}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">IDIOMA DA SALA</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  onClick={() => setRoomLanguage(l.code)}
                  className={`rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomLanguage === l.code ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">VIBE DA SALA</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {VIBES.map((v) => (
                <button
                  key={v}
                  onClick={() => setRoomVibe(v)}
                  className={`rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomVibe === v ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <label className="mt-4 flex cursor-pointer items-center justify-between rounded-xl bg-panel px-4 py-3 ring-1 ring-white/10">
              <span className="flex items-center gap-2 text-sm font-bold">
                <Icon name="lock" size={16} />
                Sala privada (só entra com o código)
              </span>
              <input
                type="checkbox"
                checked={roomPrivate}
                onChange={(e) => setRoomPrivate(e.target.checked)}
                className="h-5 w-5 accent-fuchsia-500"
              />
            </label>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="flex-1 rounded-xl bg-white/10 py-3 text-sm font-bold active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={() => void createRoom()}
                disabled={creating}
                className="flex-1 rounded-xl bg-brand py-3 text-sm font-bold text-white disabled:opacity-50 active:scale-95"
              >
                {creating ? 'Criando...' : 'Criar e entrar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* modal perfil */}
      {showProfile && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold text-white">Seu perfil</h3>
            <div className="mt-4 flex items-center gap-3">
              <AvatarBadge name={profile.name} color={profile.color} size={56} fontSize={24} />
              <div>
                <p className="text-sm text-purple-200/70">
                  Seu avatar é a inicial do seu nome, na cor escolhida abaixo.
                </p>
                <p className="mt-1 text-sm text-purple-200/70">
                  UID: <span className="font-bold text-white">{profile.uid}</span>
                  {profile.isAdmin && (
                    <span className="ml-2 rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-bold text-amber-300 ring-1 ring-amber-400/40">
                      Administrador
                    </span>
                  )}
                </p>
                <p className="mt-1 text-sm text-purple-200/70">
                  Conta: {PROVIDER_LABEL[profile.provider] ?? profile.provider}
                  {profile.email ? ` • ${profile.email}` : ''}
                </p>
              </div>
            </div>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">NOME</label>
            <input
              value={profile.name}
              onChange={(e) => {
                const name = e.target.value.slice(0, 20);
                onProfileChange({ ...profile, name, avatar: avatarInitial(name) });
              }}
              maxLength={20}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
            />
            <label className="mt-4 block text-xs font-bold text-purple-200/70">COR</label>
            <div className="mt-2 flex gap-2">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => onProfileChange({ ...profile, color: c })}
                  className={`h-9 w-9 rounded-full ring-2 active:scale-90 ${
                    profile.color === c ? 'ring-white' : 'ring-transparent'
                  }`}
                  style={{ background: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
            <button
              onClick={() => {
                setShowProfile(false);
                showToast('Perfil salvo');
              }}
              className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-bold text-white active:scale-95"
            >
              Salvar perfil
            </button>
            <button
              onClick={onLogout}
              className="mt-3 w-full rounded-xl bg-white/10 py-3 text-sm font-bold text-rose-300 active:scale-95"
            >
              Sair da conta
            </button>
          </div>
        </div>
      )}

      {/* modal: você já tem uma sala (limite de 1 sala por usuário) */}
      {showMyRoom && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold text-white">Você já tem uma sala</h3>
            <p className="mt-1 text-sm text-purple-200/70">
              Cada usuário pode criar no máximo 1 sala por vez. Para criar outra, exclua a atual.
            </p>
            <div className="mt-4 rounded-xl bg-panel p-4 ring-1 ring-white/10">
              <p className="font-bold text-white">{showMyRoom.name}</p>
              <p className="mt-1 text-xs text-purple-200/60">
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
                className="w-full rounded-xl bg-brand py-3 text-sm font-bold text-white active:scale-95"
              >
                Entrar na minha sala
              </button>
              <button
                onClick={() => void deleteMyRoom()}
                className="w-full rounded-xl bg-rose-500/20 py-3 text-sm font-bold text-rose-300 ring-1 ring-rose-500/40 active:scale-95"
              >
                Excluir sala e criar outra
              </button>
              <button
                onClick={() => setShowMyRoom(null)}
                className="w-full rounded-xl bg-white/10 py-3 text-sm font-bold active:scale-95"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* modal recarga */}
      {showRecharge && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold text-white">Recarregar moedas</h3>
            <p className="mt-1 text-sm text-purple-200/70">
              Recarga simulada para demonstração — nenhum pagamento real é feito e nenhuma cobrança acontece.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {RECHARGE_OPTIONS.map((amount) => (
                <button
                  key={amount}
                  onClick={() => recharge(amount)}
                  className="rounded-xl bg-amber-400/15 px-4 py-4 font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <Icon name="coins" size={16} />
                    {amount.toLocaleString('pt-BR')}
                  </span>
                  <span className="block text-xs font-normal text-amber-200/60">moedas</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowRecharge(false)}
              className="mt-4 w-full rounded-xl bg-white/10 py-3 text-sm font-bold active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-white px-4 py-2 text-sm font-bold text-black shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
