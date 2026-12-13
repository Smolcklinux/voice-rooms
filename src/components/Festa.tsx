import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import type { Language, Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, LANGUAGES, ROOM_THEMES, VIBES, avatarInitial, randomRoomCode } from '../lib/types';
import { deleteRoom, fetchMyRoom, fetchRoomByCode, fetchRooms, registerRoom, repairMyRoom, syncProfile } from '../lib/roomsApi';
import { isSupabaseConfigured, roomGiftTotals, subscribeRooms } from '../lib/db';
import { loadAccessories, loadBlockedUids } from '../lib/social';
import { levelFromXp } from '../lib/level';
import { clearMyRoom, loadMyRoom, saveMyRoom } from '../lib/profile';
import { AvatarBadge, Icon } from './icons';
import { SkeletonGrid } from './Ux';
import { AdminBadges } from './AdminBadge';
import Pet from './Pet';
// O Ludo só carrega quando a aba Jogos abre — fora dela, o lobby não
// paga esse peso (otimização do bundle, fatia B).
const Ludo = lazy(() => import('./Ludo'));

interface FestaProps {
  profile: Profile;
  onProfileChange: (p: Profile) => void;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
  onLogout: () => void;
  /** Aba inicial (o Planeta abre direto nos Jogos pelo cartão Games). */
  initialTab?: 'popularidade' | 'jogos';
  /** Abrir o formulário de criar sala ao montar (vindo do "Minha sala" da Eu). */
  autoCreate?: boolean;
  onAutoCreateConsumed?: () => void;
}

export default function Festa({ profile, onProfileChange, onJoin, onLogout, initialTab, autoCreate, onAutoCreateConsumed }: FestaProps) {
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterInterest, setFilterInterest] = useState('Todas');
  // Aba da Festa: salas por popularidade ou jogos.
  const [partyTab, setPartyTab] = useState<'popularidade' | 'jogos'>(initialTab ?? 'popularidade');
  // Ordenação das salas: riqueza (presentes recebidos), popular (ouvintes) ou novatos (mais recentes).
  const [sortFilter, setSortFilter] = useState<'riqueza' | 'popular' | 'novatos'>('popular');
  const [giftTotals, setGiftTotals] = useState<Map<string, { total: number; count: number }>>(new Map());
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showMyRoom, setShowMyRoom] = useState<RoomInfo | null>(null);
  const [toast, showToast] = useToast();

  const [roomName, setRoomName] = useState('');
  const [roomTopic, setRoomTopic] = useState(ROOM_THEMES[0].topic);
  // Nome editado no modal de perfil: rascunho local, só salvo no botão
  // "Salvar perfil" (antes cada tecla já gravava — apagar o nome deixava
  // o perfil inválido e o app caía na tela "Complete seu cadastro").
  const [nameDraft, setNameDraft] = useState('');
  const [roomPrivate, setRoomPrivate] = useState(false);
  const [roomLanguage, setRoomLanguage] = useState<Language>(profile.language ?? 'pt-BR');
  const [roomVibe, setRoomVibe] = useState(profile.vibe ?? 'Descontraída');
  const [creating, setCreating] = useState(false);
  // Sala própria vista pelo banco (null = nenhuma; undefined = modo local).
  const [myRoomOnline, setMyRoomOnline] = useState<RoomInfo | null | undefined>(undefined);
  // Reparo da sala só-local: uma tentativa por abertura da aba (o polling
  // de 5 s não pode ficar tentando gravar na nuvem sem parar).
  const repairTriedRef = useRef(false);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
    const [all, mine, totals] = await Promise.all([
      fetchRooms(),
      isSupabaseConfigured() ? fetchMyRoom(profile.uid) : Promise.resolve(undefined),
      isSupabaseConfigured() ? roomGiftTotals() : Promise.resolve(null),
    ]);
    setRooms(all);
    if (mine !== undefined) setMyRoomOnline(mine);
    // Sala criada só neste aparelho (nuvem falhou na criação): tenta gravar
    // na nuvem com o mesmo código antes que o usuário perceba que o código
    // não funciona em outro aparelho.
    if ((mine === null || (mine && !mine.dbId)) && isSupabaseConfigured() && !repairTriedRef.current) {
      repairTriedRef.current = true;
      const repaired = await repairMyRoom(profile.uid);
      if (repaired) {
        setMyRoomOnline(repaired);
        setRooms((cur) => [repaired, ...cur.filter((r) => r.code !== repaired.code)]);
        showToast(`Sua sala "${repaired.name}" voltou para a nuvem — o código ${repaired.code} agora funciona em qualquer aparelho.`);
      }
    }
    if (totals) setGiftTotals(totals);
    } catch {
      // lista atual continua na tela; o próximo refresh tenta de novo
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  // "Minha sala" (aba Eu) abre o formulário de criar sala aqui. Antes de
  // abrir, tenta recuperar uma sala só-local na nuvem — sem isso, o
  // openCreate apagaria o registro local achando que estava obsoleto.
  useEffect(() => {
    if (!autoCreate) return;
    void (async () => {
      if (isSupabaseConfigured()) {
        const repaired = await repairMyRoom(profile.uid);
        if (repaired) {
          setMyRoomOnline(repaired);
          setRooms((cur) => [repaired, ...cur.filter((r) => r.code !== repaired.code)]);
          showToast(`Sua sala "${repaired.name}" voltou para a nuvem — o código ${repaired.code} agora funciona em qualquer aparelho.`);
        }
      }
      openCreate();
      onAutoCreateConsumed?.();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCreate]);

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
    // Nunca apagar o registro local enquanto a lista ainda está carregando:
    // sem isso, uma sala só-local (ex.: "Pudim" 49HBYS) era apagada antes de
    // o reparo na nuvem acontecer.
    if (loadMyRoom() && !loading) clearMyRoom();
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
    if (!created.cloudSaved) {
      // A sala existe só neste aparelho — antes o app fingia que estava
      // tudo certo e o código não funcionava em nenhum outro aparelho.
      showToast('Sala criada só neste aparelho — a nuvem não respondeu. Verifique a internet; ao reabrir o app ela tenta salvar de novo.');
      onJoin(created.room, true);
      return;
    }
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
    // Quem entra na própria sala pelo código continua sendo o host (antes
    // o isHost vinha sempre false e o dono perdia os controles da sala,
    // inclusive aprovar subidas no palco).
    onJoin(found, found.hostUid === profile.uid);
  };

  const level = levelFromXp(profile.xp ?? 0);

  const blockedUids = loadBlockedUids();
  const filtered = rooms
    // Salas de quem eu bloqueei não aparecem; sala privada só aparece
    // para o dono (as locais de outra conta neste aparelho ficam fora).
    .filter((r) => !blockedUids.has(r.hostUid ?? '') && (!r.isPrivate || r.hostUid === profile.uid))
    .filter(
      (r) =>
        (r.name.toLowerCase().includes(search.toLowerCase()) ||
          r.topic.toLowerCase().includes(search.toLowerCase())) &&
        (filterInterest === 'Todas' || r.topic === filterInterest),
    )
    .sort((a, b) => {
      if (sortFilter === 'novatos') return b.createdAt - a.createdAt;
      if (sortFilter === 'riqueza') {
        const ta = (a.dbId ? giftTotals.get(a.dbId)?.total : 0) ?? 0;
        const tb = (b.dbId ? giftTotals.get(b.dbId)?.total : 0) ?? 0;
        return tb - ta || (b.participants ?? 1) - (a.participants ?? 1);
      }
      return (b.participants ?? 1) - (a.participants ?? 1) || b.createdAt - a.createdAt;
    });

  const countryCode = (lang?: Language): string =>
    lang === 'en' ? 'US' : lang === 'es' ? 'ES' : 'BR';

  const filterChip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs font-bold ring-1 active:scale-95 ${
      active ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
    }`;

  return (
    <div className="tab-shell min-h-full pb-28">
      {/* topo */}
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Pet size={40} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight text-paper">Festa</h1>
            <p className="text-xs text-faint/60">Salas ao vivo, jogos e gente nova</p>
          </div>
          <button
            data-testid="btn-profile"
            onClick={() => {
              setNameDraft(profile.name);
              setShowProfile(true);
            }}
            className="rounded-full ring-2 ring-paper/20 active:scale-95"
            aria-label="Editar perfil"
          >
            <AvatarBadge name={profile.name} color={profile.color} size={40} imageUrl={profile.avatarUrl} frameId={loadAccessories().equipped['frame']} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* ações rápidas */}
        <div className="flex flex-wrap gap-2">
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

        {/* busca + código */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="tab-card flex flex-1 items-center gap-2 rounded-2xl px-3 focus-within:ring-2 focus-within:ring-brand/60">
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

        {/* abas Jogos / Popularidade */}
        <div className="mt-6 flex gap-1 rounded-full bg-panel p-1 ring-1 ring-paper/10">
          {(
            [
              ['popularidade', 'Popularidade', 'trophy'],
              ['jogos', 'Jogos', 'dice'],
            ] as const
          ).map(([key, label, icon]) => (
            <button
              key={key}
              data-testid={`festa-tab-${key}`}
              onClick={() => setPartyTab(key)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-full py-2 text-sm font-bold active:scale-95 ${
                partyTab === key ? 'bg-paper/15 text-paper' : 'text-faint/60'
              }`}
            >
              <Icon name={icon} size={16} />
              {label}
            </button>
          ))}
        </div>

        {partyTab === 'jogos' ? (
          <div className="mt-4">
            <Suspense
              fallback={
                <p className="py-8 text-center text-sm text-faint/60">Carregando jogos…</p>
              }
            >
              <Ludo />
            </Suspense>
            <div className="tab-card mt-3 flex items-center gap-3 rounded-3xl px-4 py-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-paper/10 text-mist">
                <Icon name="gamepad" size={22} />
              </span>
              <div>
                <p className="font-bold text-paper">Mais jogos a caminho</p>
                <p className="text-sm text-faint/60">
                  Damas, quiz e outros jogos chegam nas próximas partes.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* ordenação: Riqueza / Popular / Novatos */}
            <div className="mt-5 flex flex-wrap gap-2">
              {(
                [
                  ['riqueza', 'Riqueza'],
                  ['popular', 'Popular'],
                  ['novatos', 'Novatos'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  data-testid={`festa-sort-${key}`}
                  onClick={() => setSortFilter(key)}
                  className={filterChip(sortFilter === key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* filtro por tema */}
            <div className="mt-3 flex flex-wrap gap-2">
              {['Todas', ...ROOM_THEMES.map((t) => t.topic)].map((t) => (
                <button key={t} onClick={() => setFilterInterest(t)} className={filterChip(filterInterest === t)}>
                  {t}
                </button>
              ))}
            </div>

            {/* cartões de sala */}
            <h2 className="mt-6 text-base font-bold text-mist">Salas ao vivo</h2>
            {loading ? (
              <SkeletonGrid cards={4} />
            ) : filtered.length === 0 ? (
              <div className="mt-4 py-6 text-center">
                <div className="mx-auto flex justify-center">
                  <Pet size={88} />
                </div>
                <p className="mt-3 font-bold text-paper">Nenhuma sala por aqui ainda</p>
                <p className="mt-1 text-sm text-faint/60">
                  Crie a primeira sala e chame seus amigos com o código.
                </p>
              </div>
            ) : (
              <div className="ux-stagger mt-3 grid grid-cols-2 gap-3">
                {filtered.map((room) => (
                  <button
                    key={room.code}
                    onClick={() => onJoin(room, room.hostUid === profile.uid)}
                    className="tab-card overflow-hidden rounded-3xl text-left transition active:scale-[0.98]"
                  >
                    {/* capa: selo com inicial na cor da sala */}
                    <div
                      className="relative flex h-24 items-center justify-center"
                      style={{
                        background: `linear-gradient(135deg, ${room.cover ?? room.color ?? '#a855f7'}, #141a24)`,
                      }}
                    >
                      <span className="text-4xl font-bold text-white/90">
                        {(room.name.trim().charAt(0) || 'F').toUpperCase()}
                      </span>
                      <span className="absolute left-2 top-2 rounded-full bg-inkdeep/70 px-2 py-0.5 text-[11px] font-bold text-paper">
                        {countryCode(room.language)}
                      </span>
                      {room.isPrivate && (
                        <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-inkdeep/70 text-paper">
                          <Icon name="lock" size={12} />
                        </span>
                      )}
                      <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-inkdeep/70 px-2 py-0.5 text-[11px] font-bold text-paper">
                        <span className="h-1.5 w-1.5 rounded-full bg-paper/80" />
                        {(room.participants ?? 1).toLocaleString('pt-BR')} ouvindo
                      </span>
                    </div>
                    <div className="px-3 py-2.5">
                      <p className="truncate font-bold text-paper">{room.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
                          style={{ background: room.color ?? '#a855f7' }}
                        >
                          {room.topic}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-faint/60">
                          Host: {room.hostName}
                          <AdminBadges uid={room.hostUid ?? ''} size={12} />
                        </span>
                      </p>
                      <p className="mt-1 text-[11px] text-faint/50">Código: {room.code}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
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
              <AvatarBadge name={profile.name} color={profile.color} size={56} fontSize={24} imageUrl={profile.avatarUrl} frameId={loadAccessories().equipped['frame']} />
              <div>
                <p className="text-sm text-faint/70">
                  {profile.avatarUrl
                    ? 'Sua foto de perfil aparece em todo o app — troque na aba Eu.'
                    : 'Seu avatar é a inicial do seu nome, na cor escolhida abaixo.'}
                </p>
                <p className="mt-1 text-sm text-faint/70">
                  UID: <span className="font-bold text-paper">{profile.uid}</span>
                  {profile.isAdmin && (
                    <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-bold text-mist ring-1 ring-paper/20">
                      Administrador
                    </span>
                  )}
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
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value.slice(0, 20))}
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
                const name = nameDraft.trim();
                if (name.length < 2) {
                  showToast('O nome precisa de ao menos 2 letras.');
                  return;
                }
                const next = { ...profile, name, avatar: avatarInitial(name) };
                onProfileChange(next);
                setShowProfile(false);
                void syncProfile(next);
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
                Resetar configurações da sala (o ID continua o mesmo)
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

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
