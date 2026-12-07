import { useEffect, useState } from 'react';
import type { Profile, RoomInfo } from '../lib/types';
import { AVATARS, AVATAR_COLORS, ROOM_THEMES, randomRoomCode } from '../lib/types';
import { fetchRooms, registerRoom } from '../lib/roomsApi';
import { RECHARGE_OPTIONS } from '../lib/gifts';
import { saveMyRoom } from '../lib/profile';

interface LobbyProps {
  profile: Profile;
  coins: number;
  onProfileChange: (p: Profile) => void;
  onCoinsChange: (n: number) => void;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
}

export default function Lobby({ profile, coins, onProfileChange, onCoinsChange, onJoin }: LobbyProps) {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showRecharge, setShowRecharge] = useState(false);
  const [toast, setToast] = useState('');

  const [roomName, setRoomName] = useState('');
  const [roomTopic, setRoomTopic] = useState(ROOM_THEMES[0].topic);
  const [roomPrivate, setRoomPrivate] = useState(false);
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

  const createRoom = async () => {
    const name = roomName.trim() || `${profile.name} — Sala de ${roomTopic}`;
    setCreating(true);
    const theme = ROOM_THEMES.find((t) => t.topic === roomTopic) ?? ROOM_THEMES[0];
    const room: RoomInfo = {
      code: randomRoomCode(),
      name,
      topic: roomTopic,
      emoji: theme.emoji,
      isPrivate: roomPrivate,
      hostName: profile.name,
      createdAt: Date.now(),
      participants: 1,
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
      (!r.isPrivate || true) &&
      (r.name.toLowerCase().includes(search.toLowerCase()) ||
        r.topic.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <div className="min-h-full bg-gradient-to-b from-[#150b28] via-ink to-ink pb-24">
      {/* topo */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/85 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-brand to-brand2 text-2xl shadow-lg shadow-purple-900/50">
            🎙️
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate bg-gradient-to-r from-fuchsia-300 via-purple-300 to-pink-300 bg-clip-text text-xl font-black leading-tight text-transparent">
              Fallou Chat Voice
            </h1>
            <p className="text-xs text-purple-200/60">Salas de voz e vídeo ao vivo</p>
          </div>
          <button
            onClick={() => setShowRecharge(true)}
            className="coin-pop flex items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
          >
            🪙 {coins.toLocaleString('pt-BR')}
          </button>
          <button
            onClick={() => setShowProfile(true)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-2xl ring-2 ring-white/20 active:scale-95"
            style={{ background: profile.color }}
            aria-label="Editar perfil"
          >
            {profile.avatar}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* boas-vindas */}
        <div className="rounded-3xl bg-gradient-to-br from-purple-600/40 via-fuchsia-600/25 to-pink-600/30 p-5 ring-1 ring-white/10">
          <p className="text-lg font-bold">Olá, {profile.name} 👋</p>
          <p className="mt-1 text-sm text-purple-100/80">
            Entre numa sala ao vivo, suba no palco, converse por voz e vídeo e mande presentes para quem você curtir.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => setShowCreate(true)}
              className="rounded-full bg-gradient-to-r from-brand to-brand2 px-5 py-2.5 text-sm font-bold shadow-lg shadow-fuchsia-900/50 active:scale-95"
            >
              ➕ Criar sala
            </button>
            <button
              onClick={() => void load()}
              className="rounded-full bg-white/10 px-4 py-2.5 text-sm font-bold ring-1 ring-white/15 active:scale-95"
            >
              🔄 Atualizar lista
            </button>
          </div>
        </div>

        {/* busca + código */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="🔍 Buscar sala por nome ou tema..."
            className="flex-1 rounded-2xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 placeholder:text-purple-200/40 focus:ring-brand"
          />
          <div className="flex gap-2">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Código da sala"
              maxLength={6}
              className="w-32 rounded-2xl bg-panel px-4 py-3 text-center text-sm font-bold tracking-[0.2em] outline-none ring-1 ring-white/10 placeholder:text-purple-200/40 focus:ring-brand"
            />
            <button
              onClick={() => void joinByCode()}
              className="rounded-2xl bg-brand px-4 py-3 text-sm font-bold active:scale-95"
            >
              Entrar
            </button>
          </div>
        </div>
        {joinError && <p className="mt-2 text-sm text-rose-300">{joinError}</p>}

        {/* lista de salas */}
        <h2 className="mt-6 text-base font-bold text-purple-100">🔴 Salas ao vivo</h2>
        {loading ? (
          <p className="mt-4 text-sm text-purple-200/60">Carregando salas...</p>
        ) : filtered.length === 0 ? (
          <div className="mt-4 rounded-3xl bg-panel p-6 text-center ring-1 ring-white/10">
            <p className="text-4xl">🎙️</p>
            <p className="mt-2 font-bold">Nenhuma sala por aqui ainda</p>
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
                className="group rounded-3xl bg-panel p-4 text-left ring-1 ring-white/10 transition hover:bg-panel2 hover:ring-brand/60 active:scale-[0.98]"
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-purple-600/60 to-pink-600/50 text-2xl">
                    {room.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold">{room.name}</p>
                    <p className="text-xs text-purple-200/60">
                      {room.topic} • Host: {room.hostName}
                    </p>
                    <div className="mt-2 flex items-center gap-2 text-xs">
                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-bold text-rose-300">
                        ● AO VIVO
                      </span>
                      {room.isPrivate && (
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-purple-200/80">🔒 Privada</span>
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
          <div className="w-full max-w-md animate-pop-in rounded-3xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold">Criar sua sala 🎙️</h3>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">NOME DA SALA</label>
            <input
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="Ex.: Noite de karaokê"
              maxLength={40}
              className="mt-1 w-full rounded-2xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
            />
            <label className="mt-4 block text-xs font-bold text-purple-200/70">TEMA</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {ROOM_THEMES.map((t) => (
                <button
                  key={t.topic}
                  onClick={() => setRoomTopic(t.topic)}
                  className={`rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    roomTopic === t.topic ? 'bg-brand text-white ring-brand' : 'bg-panel text-purple-100 ring-white/10'
                  }`}
                >
                  {t.emoji} {t.topic}
                </button>
              ))}
            </div>
            <label className="mt-4 flex cursor-pointer items-center justify-between rounded-2xl bg-panel px-4 py-3 ring-1 ring-white/10">
              <span className="text-sm font-bold">🔒 Sala privada (só entra com o código)</span>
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
                className="flex-1 rounded-2xl bg-white/10 py-3 text-sm font-bold active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={() => void createRoom()}
                disabled={creating}
                className="flex-1 rounded-2xl bg-gradient-to-r from-brand to-brand2 py-3 text-sm font-bold disabled:opacity-50 active:scale-95"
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
          <div className="w-full max-w-md animate-pop-in rounded-3xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold">Seu perfil</h3>
            <label className="mt-4 block text-xs font-bold text-purple-200/70">NOME</label>
            <input
              value={profile.name}
              onChange={(e) => onProfileChange({ ...profile, name: e.target.value.slice(0, 20) })}
              maxLength={20}
              className="mt-1 w-full rounded-2xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-white/10 focus:ring-brand"
            />
            <label className="mt-4 block text-xs font-bold text-purple-200/70">AVATAR</label>
            <div className="mt-2 grid grid-cols-8 gap-1.5">
              {AVATARS.map((a) => (
                <button
                  key={a}
                  onClick={() => onProfileChange({ ...profile, avatar: a })}
                  className={`flex h-9 items-center justify-center rounded-xl text-xl ring-1 active:scale-90 ${
                    profile.avatar === a ? 'bg-brand/40 ring-brand' : 'bg-panel ring-white/10'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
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
              className="mt-5 w-full rounded-2xl bg-gradient-to-r from-brand to-brand2 py-3 text-sm font-bold active:scale-95"
            >
              Salvar perfil
            </button>
          </div>
        </div>
      )}

      {/* modal recarga */}
      {showRecharge && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-3xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold">🪙 Recarregar moedas</h3>
            <p className="mt-1 text-sm text-purple-200/70">
              Recarga simulada para demonstração — nenhum pagamento real é feito e nenhuma cobrança acontece.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {RECHARGE_OPTIONS.map((amount) => (
                <button
                  key={amount}
                  onClick={() => recharge(amount)}
                  className="rounded-2xl bg-amber-400/15 px-4 py-4 font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
                >
                  🪙 {amount.toLocaleString('pt-BR')}
                  <span className="block text-xs font-normal text-amber-200/60">moedas</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowRecharge(false)}
              className="mt-4 w-full rounded-2xl bg-white/10 py-3 text-sm font-bold active:scale-95"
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
