import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { useToast } from '../lib/useToast';
import { safeColor } from '../lib/wireGuard';
import type { Language, Profile, RoomInfo } from '../lib/types';
import { AVATAR_COLORS, LANGUAGES, ROOM_THEMES, VIBES, avatarInitial, randomRoomCode } from '../lib/types';
import { fetchMyRoom, fetchRoomOrEntryStub, registerRoom, repairMyRoom, resetRoom, syncProfile } from '../lib/roomsApi';
import { isSupabaseConfigured, setRoomPassword } from '../lib/db';
import { fetchRoomPage, subscribeRoomListChanges } from '../lib/roomListApi';
import {
  ROOM_PAGE_SIZE,
  ROOM_SEARCH_DEBOUNCE_MS,
  mergeRoomPages,
  readRoomListCache,
  roomCoverThumbUrl,
  roomHeatScore,
  roomListCacheKey,
  writeRoomListCache,
  type RoomListQuery,
} from '../lib/roomListPerf';
import { isValidRoomPin, isWeakRoomPin, sanitizeRoomPin } from '../lib/roomPassword';
import { listKnownContacts, loadAccessories, loadBlockedUids } from '../lib/social';
import '../festa.css';
import { filterGameCinemaRooms, isRoomSuspended, roomGameCinemaKind } from '../lib/festaGames';
import { fetchDominoFesta } from '../lib/dominoApi';
import type { DominoFestaInfo } from '../lib/dominoEngine';
import { levelFromXp } from '../lib/level';
import { clearMyRoom, loadMyRoom, saveMyRoom } from '../lib/profile';
import { AvatarBadge, Icon, type IconName } from './icons';
import { AdminBadges, RoomSealBadge } from './AdminBadge';
import Pet from './Pet';
import { RoomCardSkeleton } from './RoomCardSkeleton';
import { isOfficialRoom, isOfficialRoomOpen, isOfficialRoomOwner } from '../lib/officialRooms';
import { coverImageUrl, uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import PhotoEditorSheet from './PhotoEditorSheet';

type PartyCategory = 'todas' | 'musica' | 'bate-papo' | 'cinema' | 'karaoke' | 'namoro' | 'festa' | 'estudo';

const PARTY_CATEGORIES: { key: PartyCategory; label: string; icon: IconName; topic?: string }[] = [
  { key: 'todas', label: 'Todas', icon: 'users' },
  { key: 'musica', label: 'Música', icon: 'music', topic: 'Música' },
  { key: 'bate-papo', label: 'Bate-papo', icon: 'chat', topic: 'Bate-papo' },
  { key: 'cinema', label: 'Cinema', icon: 'film', topic: 'Filmes' },
  { key: 'karaoke', label: 'Karaokê', icon: 'mic', topic: 'Karaokê' },
  { key: 'namoro', label: 'Namoro', icon: 'heart', topic: 'Namoro' },
  { key: 'festa', label: 'Festa', icon: 'sparkles', topic: 'Festa' },
  { key: 'estudo', label: 'Estudo', icon: 'star', topic: 'Estudo' },
];

function topicIcon(topic: string): IconName {
  return PARTY_CATEGORIES.find((c) => c.topic === topic)?.icon ?? 'users';
}

/**
 * Calor da sala: pontuação calculada com dados reais — presentes
 * recebidos na nuvem + pessoas na sala agora. Não é um número inventado
 * da interface; a fórmula é explicada no rodapé da lista.
 */
function heatScore(room: RoomInfo, giftTotal: number): number {
  return roomHeatScore(room, giftTotal);
}

/** Busca sem sensibilidade a acento/caixa: "musica" acha "Música". */
export function foldSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function formatHeat(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 1 : 2).replace('.', ',')}k`;
  return String(value);
}

/**
 * Cadeiras da sala no cartão (modelo final 88). A lista pública só
 * traz a CONTAGEM de gente — identidade de ocupante não viaja — então
 * cadeira ocupada é anônima, vazia é só desenho (span, sem botão
 * fantasma) e sala com senha mostra "?" sem revelar quem está dentro.
 */
function SeatRow({ room, hideOccupants }: { room: RoomInfo; hideOccupants: boolean }) {
  const seats = [4, 8, 12, 15].includes(room.seatCount ?? 0) ? (room.seatCount as number) : 8;
  const shown = Math.min(seats, 8);
  const occupied = Math.min(room.participants ?? 0, seats);
  if (hideOccupants) {
    return (
      <span className="festa88-seats" role="img" aria-label="Ocupantes ocultos até entrar com a senha">
        {Array.from({ length: shown }, (_, i) => (
          <span key={i} className="festa88-seat festa88-seat-hidden" aria-hidden="true">?</span>
        ))}
      </span>
    );
  }
  return (
    <span
      className="festa88-seats"
      role="img"
      aria-label={`${occupied} de ${seats} cadeiras ocupadas`}
    >
      {Array.from({ length: shown }, (_, i) =>
        i < occupied ? (
          <span
            key={i}
            className="festa88-seat festa88-seat-full"
            style={{ background: safeColor(room.color) }}
            aria-hidden="true"
          >
            <Icon name="users" size={12} />
          </span>
        ) : (
          <span key={i} className="festa88-seat festa88-seat-empty" aria-hidden="true">+</span>
        ),
      )}
    </span>
  );
}

function countryCode(lang?: Language): string {
  return lang === 'en' ? 'US' : lang === 'es' ? 'ES' : 'BR';
}

interface RoomCardProps {
  room: RoomInfo;
  profileUid: string;
  known: string | null;
  heat: string;
  testId?: string;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
}

const RoomCard = memo(function RoomCard({ room, profileUid, known, heat, testId, onJoin }: RoomCardProps) {
  const kind = roomGameCinemaKind(room);
  const locked = Boolean(room.isPrivate || room.hasPassword);
  const hideOccupants = Boolean(room.hasPassword) && room.hostUid !== profileUid;
  const thumb = roomCoverThumbUrl(room.coverUrl, 192);
  return (
    <button
      data-testid={testId}
      onClick={() => onJoin(room, room.hostUid === profileUid)}
      className="tab-card festa-room-card flex w-full items-stretch gap-3 overflow-hidden rounded-3xl p-3 text-left transition active:scale-[0.98]"
    >
      <span
        className="festa88-card-cover flex h-[76px] w-[76px] items-center justify-center rounded-2xl"
        style={{ background: `linear-gradient(135deg, ${safeColor(room.cover ?? room.color)}, #141a24)` }}
      >
        {thumb ? (
          <img
            src={thumb}
            alt=""
            width={76}
            height={76}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="text-3xl font-bold text-white/90">
            {(room.name.trim().charAt(0) || 'F').toUpperCase()}
          </span>
        )}
        <span className="absolute left-1.5 top-1.5 rounded-full bg-inkdeep/70 px-1.5 py-0.5 text-[10px] font-semibold text-paper">
          {countryCode(room.language)}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          {kind ? (
            <span className="flex items-center gap-1.5 rounded-full bg-neonemerald/15 px-2 py-0.5 text-[11px] font-semibold text-neonemerald ring-1 ring-neonemerald/30">
              <span className="festa88-live-dot" aria-hidden="true" />
              <Icon name={kind.key === 'cinema' ? 'film' : 'dice'} size={11} />
              {kind.label}
            </span>
          ) : (
            <span
              className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ background: safeColor(room.color) }}
            >
              <Icon name={topicIcon(room.topic)} size={11} />
              {room.topic}
            </span>
          )}
          {room.officialKind && (
            <span className="flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-white">
              <Icon name="shield" size={11} />
              Oficial
            </span>
          )}
          {locked && (
            <span className="flex items-center gap-1 text-[11px] font-semibold text-solargoldsoft">
              <Icon name="lock" size={11} />
              com senha
            </span>
          )}
          <span className="flex items-center gap-1 rounded-full bg-solargold/15 px-2 py-0.5 text-[11px] font-semibold text-solargoldsoft">
            <Icon name="flame" size={11} />
            {heat}
          </span>
        </span>
        <span className="mt-1 block truncate font-bold text-paper">{room.name}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-faint/60">
          <span className="flex items-center gap-1">
            {room.officialKind ? room.hostName : `Host: ${room.hostName}`}
            <AdminBadges uid={room.hostUid ?? ''} size={14} />
            {room.hostUid && <RoomSealBadge role="owner" size={14} showLabel={false} />}
          </span>
          <span>· ID {room.code}</span>
          <span>
            ·{' '}
            {(room.participants ?? 0) > 0
              ? `${(room.participants ?? 0).toLocaleString('pt-BR')} na sala`
              : 'Ninguém agora'}
          </span>
        </span>
        {hideOccupants ? (
          <span className="mt-1.5 block text-[11px] font-medium text-solargoldsoft">
            Ocupantes ocultos até entrar com a senha
          </span>
        ) : known ? (
          <span className="mt-1.5 block truncate text-[11px] font-medium text-voicecyan">{known}</span>
        ) : null}
        <span className="mt-2 flex items-center justify-between gap-2">
          <SeatRow room={room} hideOccupants={hideOccupants} />
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-brand px-3.5 py-2 text-xs font-semibold text-white">
            {kind?.key === 'pk' ? 'Assistir' : 'Entrar'}
            <Icon name="arrowRight" size={13} />
          </span>
        </span>
      </span>
    </button>
  );
});

interface FestaProps {
  profile: Profile;
  onProfileChange: (p: Profile) => void;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
  onLogout: () => void;
  /** Aba inicial (o Planeta abre direto nos Jogos pelo cartão Games:
   * lista de salas com jogo/Cinema rolando, não Ludo solo). */
  initialTab?: 'popularidade' | 'jogos';
  /** Abrir o formulário de criar sala ao montar (vindo do "Minha sala" da Eu). */
  autoCreate?: boolean;
  onAutoCreateConsumed?: () => void;
}

export default function Festa({ profile, onProfileChange, onJoin, onLogout, initialTab, autoCreate, onAutoCreateConsumed }: FestaProps) {
  const initialCache = readRoomListCache(profile.uid, {
    mode: initialTab ?? 'popularidade',
    sort: 'calor',
    search: '',
    viewerUid: profile.uid,
  });
  const [rooms, setRooms] = useState<RoomInfo[]>(() => initialCache?.rooms ?? []);
  const [loading, setLoading] = useState(() => !initialCache);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(() => initialCache?.nextCursor ?? null);
  const [hasMore, setHasMore] = useState(() => initialCache?.hasMore ?? false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [category, setCategory] = useState<PartyCategory>('todas');
  const [filterInterest, setFilterInterest] = useState('Todas');
  const searchRef = useRef<HTMLInputElement>(null);
  // Aba da Festa: salas por popularidade ou salas com jogo/Cinema
  // rolando (lista, nunca Ludo solo contra parceiro).
  const [partyTab, setPartyTab] = useState<'popularidade' | 'jogos'>(initialTab ?? 'popularidade');
  // Ordenação das salas: calor (Em Alta: gente na sala agora, calor total
  // desempata), riqueza (presentes recebidos), popular (ouvintes) ou
  // novatos (mais recentes). Dado real: participants + giftTotals.
  const [sortFilter, setSortFilter] = useState<'calor' | 'riqueza' | 'popular' | 'novatos'>('calor');
  const [hasLoaded, setHasLoaded] = useState(() => Boolean(initialCache));
  const [giftTotals, setGiftTotals] = useState<Map<string, { total: number; count: number }>>(() => initialCache?.giftTotals ?? new Map());
  const blockedUids = useMemo(() => loadBlockedUids(), []);
  const roomQuery = useMemo<RoomListQuery>(() => ({
    mode: partyTab,
    sort: sortFilter,
    topic: partyTab === 'popularidade' && filterInterest !== 'Todas' ? filterInterest : undefined,
    search: debouncedSearch,
    limit: ROOM_PAGE_SIZE,
    viewerUid: profile.uid,
    blockedUids,
  }), [partyTab, sortFilter, filterInterest, debouncedSearch, profile.uid, blockedUids]);
  const roomQueryKey = roomListCacheKey(profile.uid, roomQuery);
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showMyRoom, setShowMyRoom] = useState<RoomInfo | null>(null);
  useBackClose(showCreate, () => setShowCreate(false), BACK_PRIORITY.sheet, 'criar-sala');
  useBackClose(showProfile, () => setShowProfile(false), BACK_PRIORITY.sheet, 'perfil-festa');
  useBackClose(!!showMyRoom, () => setShowMyRoom(null), BACK_PRIORITY.sheet, 'ja-tem-sala');
  const [, showToast] = useToast();

  const [roomName, setRoomName] = useState('');
  const [roomTopic, setRoomTopic] = useState(ROOM_THEMES[0].topic);
  // Nome editado no modal de perfil: rascunho local, só salvo no botão
  // "Salvar perfil" (antes cada tecla já gravava — apagar o nome deixava
  // o perfil inválido e o app caía na tela "Complete seu cadastro").
  const [nameDraft, setNameDraft] = useState('');
  const [roomPrivate, setRoomPrivate] = useState(false);
  const [roomPin, setRoomPin] = useState('');
  const [roomLanguage, setRoomLanguage] = useState<Language>(profile.language ?? 'pt-BR');
  const [roomVibe, setRoomVibe] = useState(profile.vibe ?? 'Descontraída');
  const [creating, setCreating] = useState(false);
  const [roomCoverUrl, setRoomCoverUrl] = useState<string | undefined>(undefined);
  const [roomCoverPreview, setRoomCoverPreview] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState('');
  const [editingCover, setEditingCover] = useState<File | null>(null);
  const pickRoomCover = async (f: File | null) => {
    if (!f) return;
    setCoverError('');
    if (roomCoverPreview) URL.revokeObjectURL(roomCoverPreview);
    const preview = URL.createObjectURL(f);
    setRoomCoverPreview(preview);
    setUploadingCover(true);
    const uploaded = await uploadImageDetailed(f, 'room');
    setUploadingCover(false);
    if (!uploaded.ok) {
      URL.revokeObjectURL(preview);
      setRoomCoverPreview('');
      setCoverError(uploadFailureMessage(uploaded.reason, uploaded.detail));
      return;
    }
    setRoomCoverUrl(coverImageUrl(uploaded.url));
  };
  // Sala própria vista pelo banco (null = nenhuma; undefined = modo local).
  const [myRoomOnline, setMyRoomOnline] = useState<RoomInfo | null | undefined>(undefined);
  // Reparo da sala só-local: uma tentativa por abertura da aba.
  const repairTriedRef = useRef(false);
  const requestGenerationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadedQueryKeyRef = useRef<string | null>(initialCache ? roomQueryKey : null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  // Dominó (090): mesas frescas do servidor p/ selo rolando/Falta 1.
  // Sem a 090 a lista volta null e a Festa segue como hoje.
  const [dominoByRoom, setDominoByRoom] = useState<Map<string, DominoFestaInfo>>(new Map());
  useEffect(() => {
    let alive = true;
    const loadDomino = async () => {
      const map = await fetchDominoFesta();
      if (alive && map) setDominoByRoom(map);
    };
    void loadDomino();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDomino();
    }, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  const roomsCountRef = useRef(rooms.length);
  useEffect(() => { roomsCountRef.current = rooms.length; }, [rooms.length]);

  const loadFirstPage = useCallback(
    async (options: { force?: boolean; manual?: boolean; silent?: boolean } = {}): Promise<boolean> => {
      const generation = ++requestGenerationRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const sameQuery = loadedQueryKeyRef.current === roomQueryKey;
      setLoadingMore(false);
      if (roomsCountRef.current === 0 && !options.silent) setLoading(true);
      else setRefreshing(true);
      setPageError(false);
      try {
        const page = await fetchRoomPage(
          { ...roomQuery, cursor: null },
          { force: options.force, refreshTotals: options.manual, signal: controller.signal },
        );
        if (generation !== requestGenerationRef.current) return true;
        setRooms((current) =>
          sameQuery && current.length > 0
            ? mergeRoomPages(current, page.rooms, true, page.hasMore)
            : page.rooms,
        );
        setGiftTotals((current) => new Map([...current, ...page.giftTotals]));
        // Se a pessoa já rolou páginas, cursor/hasMore continuam os da
        // última página; reconciliar a primeira não volta a lista.
        if (!sameQuery || roomsCountRef.current <= ROOM_PAGE_SIZE) {
          setNextCursor(page.nextCursor);
          setHasMore(page.hasMore);
        }
        setHasLoaded(true);
        setLoadError(false);
        loadedQueryKeyRef.current = roomQueryKey;
        writeRoomListCache(profile.uid, roomQuery, page);
        return true;
      } catch (error) {
        // Substituída/abortada por outra carga: não é falha desta.
        if (generation !== requestGenerationRef.current) return true;
        if ((error as { name?: string })?.name === 'AbortError') return true;
        // Erro não vira vazio: sem lista mostra tentar de novo; com
        // cache/lista mantém as salas e avisa de forma discreta.
        if (roomsCountRef.current === 0) setLoadError(true);
        else setPageError(true);
        if (options.manual) {
          showToast('Não consegui carregar as salas agora. Confira a internet e tente de novo.', {
            kind: 'error',
            // Repetição aqui é sempre toque direto (botão ou ação do toast).
            reannounceOnDedupe: true,
            action: {
              label: 'Tentar de novo',
              // Recarregar as salas é idempotente; false mantém o toast
              // aberto se falhar de novo (sem fechar um erro renovado).
              onAction: () => loadFirstPageRef.current({ force: true, manual: true }),
            },
          });
        }
        return false;
      } finally {
        if (generation === requestGenerationRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [profile.uid, roomQuery, roomQueryKey, showToast],
  );
  const loadFirstPageRef = useRef(loadFirstPage);
  useEffect(() => { loadFirstPageRef.current = loadFirstPage; }, [loadFirstPage]);

  const load = useCallback(async (): Promise<void> => {
    await loadFirstPage({ force: true, manual: true });
  }, [loadFirstPage]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (!hasMore || !nextCursor || loadingMore || loading) return;
    const generation = requestGenerationRef.current;
    setLoadingMore(true);
    setPageError(false);
    try {
      const page = await fetchRoomPage({ ...roomQuery, cursor: nextCursor });
      if (generation !== requestGenerationRef.current) return;
      setRooms((current) => mergeRoomPages(current, page.rooms));
      setGiftTotals((current) => new Map([...current, ...page.giftTotals]));
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch {
      if (generation === requestGenerationRef.current) setPageError(true);
    } finally {
      if (generation === requestGenerationRef.current) setLoadingMore(false);
    }
  }, [hasMore, nextCursor, loadingMore, loading, roomQuery]);
  const loadMoreRef = useRef(loadMore);
  useEffect(() => { loadMoreRef.current = loadMore; }, [loadMore]);

  // Busca: digitar não dispara consulta por tecla. A resposta antiga
  // é abortada/descartada por geração quando a consulta muda.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), ROOM_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Troca de aba/ordenação/categoria/busca: cache daquela consulta
  // aparece na hora; sem cache, skeleton fiel. A rede reconcilia em
  // segundo plano sem apagar salas já visíveis.
  useEffect(() => {
    const cached = readRoomListCache(profile.uid, roomQuery);
    if (cached) {
      setRooms(cached.rooms);
      setGiftTotals(cached.giftTotals);
      setNextCursor(cached.nextCursor);
      setHasMore(cached.hasMore);
      setHasLoaded(true);
      setLoading(false);
      loadedQueryKeyRef.current = roomQueryKey;
    } else if (loadedQueryKeyRef.current !== roomQueryKey) {
      setNextCursor(null);
      setHasMore(false);
      setHasLoaded(false);
      setLoadingMore(false);
      if (roomsCountRef.current === 0) setLoading(true); else setRefreshing(true);
    }
    setLoadError(false);
    void loadFirstPageRef.current({ silent: Boolean(cached) });
    // roomQuery muda junto com roomQueryKey; a chave é o gatilho.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomQueryKey]);

  // Minha sala é consulta separada e rara: não entra em realtime nem
  // em cada página da lista.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const mine = isSupabaseConfigured() ? await fetchMyRoom(profile.uid) : undefined;
      if (!alive || mine === undefined) return;
      setMyRoomOnline(mine);
      if (
        (mine === null || (mine && !mine.dbId)) &&
        isSupabaseConfigured() &&
        !repairTriedRef.current
      ) {
        repairTriedRef.current = true;
        const repaired = await repairMyRoom(profile.uid);
        if (!alive || !repaired) return;
        setMyRoomOnline(repaired);
        showToast(
          `Sua sala "${repaired.name}" voltou para a nuvem — o código ${repaired.code} agora funciona em qualquer aparelho.`,
          { kind: 'success' },
        );
      }
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.uid]);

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
          showToast(`Sua sala "${repaired.name}" voltou para a nuvem — o código ${repaired.code} agora funciona em qualquer aparelho.`, { kind: 'success' });
        }
      }
      openCreate();
      onAutoCreateConsumed?.();
    })().catch(() => {
      openCreate();
      onAutoCreateConsumed?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCreate]);

  // Lista ao vivo econômica: realtime agrupa eventos por 2,5 s e só
  // reconcilia a primeira página; aba oculta não busca. Sem realtime,
  // polling visível de 20 s; com realtime, conferência rara de 60 s
  // para presença que expirou sem evento.
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let pollId: number | undefined;
    let realtimeOk = false;
    const safetyPoll = window.setInterval(() => {
      if (!document.hidden) void loadFirstPageRef.current({ silent: true });
    }, 60000);
    const fallbackTimer = window.setTimeout(() => {
      if (realtimeOk) return;
      pollId = window.setInterval(() => {
        if (!document.hidden) void loadFirstPageRef.current({ silent: true });
      }, 20000);
    }, 3000);
    const unsubscribe = subscribeRoomListChanges(
      () => {
        if (!document.hidden) void loadFirstPageRef.current({ silent: true });
      },
      (ok) => {
        realtimeOk = ok;
        if (ok) {
          window.clearTimeout(fallbackTimer);
          if (pollId !== undefined) window.clearInterval(pollId);
        }
      },
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      window.clearInterval(safetyPoll);
      if (pollId !== undefined) window.clearInterval(pollId);
      unsubscribe();
      abortRef.current?.abort();
    };
  }, []);

  // Carregar mais ao rolar, sem desenhar a lista inteira. O botão no
  // rodapé continua existindo para quem usa leitor de tela/teclado.
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !document.hidden) {
          void loadMoreRef.current();
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, nextCursor, partyTab]);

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

  const resetMyRoom = async () => {
    const room = showMyRoom;
    if (!room) return;
    let reset; let cloudSaved;
    try {
      ({ room: reset, cloudSaved } = await resetRoom(room, profile.uid));
    } catch {
      showToast('Não consegui resetar a sala agora. Confira a internet e tente de novo.', { kind: 'error' });
      return;
    }
    // A sala continua sendo sua, com o mesmo ID e a mesma privacidade —
    // só as configurações voltam ao padrão.
    saveMyRoom(reset.code);
    setMyRoomOnline(reset);
    setShowMyRoom(null);
    setRooms((cur) => [reset, ...cur.filter((r) => r.code !== reset.code)]);
    showToast(
      cloudSaved
        ? `Configurações resetadas. O ID ${reset.code} e a privacidade (${reset.isPrivate ? 'privada' : 'pública'}) foram mantidos.`
        : 'Reset salvo só neste aparelho — a nuvem não respondeu. Confira a internet e tente de novo.',
      { kind: cloudSaved ? 'success' : 'warning' },
    );
  };

  const createRoom = async () => {
    if (myRoom()) {
      setShowCreate(false);
      setShowMyRoom(myRoom());
      return;
    }
    if (roomPin && (!isValidRoomPin(roomPin) || isWeakRoomPin(roomPin))) {
      showToast('O PIN da sala precisa ter de 4 a 6 dígitos, sem repetição nem sequência.', { kind: 'warning' });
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
      participants: 0,
      language: roomLanguage,
      vibe: roomVibe,
      coverUrl: roomCoverUrl,
    };
    let created;
    try {
      created = await registerRoom(room, profile);
    } catch {
      setCreating(false);
      showToast('Não consegui criar a sala agora. Confira a internet e tente de novo.', { kind: 'error' });
      return;
    }
    // Senha pedida mas não aplicada (sala só local ou já existente):
    // avisa em vez de ignorar o PIN em silêncio (lote 5).
    if (roomPin && (!created.cloudSaved || created.existing)) {
      showToast('A senha não foi ativada agora. Defina a senha em Editar sala quando a sala estiver na nuvem.', { kind: 'warning' });
      setRoomPin('');
    }
    // Senha de 4 dígitos: hash só no servidor. Sem a migração 057,
    // avisa honestamente em vez de fingir que a sala está protegida.
    if (roomPin && created.cloudSaved && !created.existing) {
      const pinResult = await setRoomPassword(created.room.code, roomPin);
      if (pinResult.status === 'ok') {
        created.room.hasPassword = true;
        // Cadeado também na lista local/fallback (lote 1): sem isto a
        // cópia local da sala aparecia sem senha até recarregar da nuvem.
        setRooms((cur) => cur.map((r) => (r.code === created.room.code ? { ...r, hasPassword: true } : r)));
      } else if (pinResult.status === 'missing') {
        showToast('Sala criada, mas a senha só ativa após a atualização do servidor. Por enquanto ela está sem senha.', { kind: 'warning' });
      } else {
        showToast('Sala criada, mas não consegui ativar a senha agora. Defina em Editar sala.', { kind: 'warning' });
      }
      setRoomPin('');
    }
    saveMyRoom(created.room.code);
    if (created.existing) setMyRoomOnline(created.room);
    setCreating(false);
    setShowCreate(false);
    setRoomName('');
    setRoomCoverUrl(undefined); setRoomCoverPreview(''); setCoverError('');
    if (!created.cloudSaved) {
      // A sala existe só neste aparelho — antes o app fingia que estava
      // tudo certo e o código não funcionava em nenhum outro aparelho.
      showToast('Sala criada só neste aparelho — a nuvem não respondeu. Verifique a internet; ao reabrir o app ela tenta salvar de novo.', { kind: 'warning' });
      onJoin(created.room, true);
      return;
    }
    if (created.existing) {
      setShowMyRoom(created.room);
      showToast('Você já tem uma sala — entre nela ou resete as configurações.', { kind: 'info' });
      return;
    }
    onJoin(created.room, true);
  };

  const joinByCode = async () => {
    const c = code.trim().toUpperCase();
    if (!c) {
      // Botão nunca é fantasma: tocar sem código explica o que falta.
      setJoinError('Digite o código numérico da sala para entrar direto.');
      return;
    }
    setJoinError('');
    // Privada+PIN some da busca: a porta mínima devolve o stub
    // sanitizado e a tela do PIN abre pelo portão do App.
    const found = await fetchRoomOrEntryStub(c, profile.uid).catch(() => null);
    if (found && isOfficialRoom(found) && !isOfficialRoomOpen(found) && !(isOfficialRoomOwner(profile.uid) && !(profile.panelRevokedAt && profile.uid !== '1'))) {
      setJoinError('Esta sala oficial está fechada agora.');
      return;
    }
    if (!found) {
      // Código reservado p/ comum: fechada não volta nem por
      // código (fetchRoomByCode barra); mensagem honesta.
      setJoinError(['101', '102', '103'].includes(c)
        && !(isOfficialRoomOwner(profile.uid) && !(profile.panelRevokedAt && profile.uid !== '1'))
        ? 'Esta sala oficial está fechada agora.'
        : 'Sala não encontrada. Confira o ID numérico e tente de novo.');
      return;
    }
    // Quem entra na própria sala pelo código continua sendo o host (antes
    // o isHost vinha sempre false e o dono perdia os controles da sala,
    // inclusive aprovar subidas no palco).
    onJoin(found, found.hostUid === profile.uid);
  };

  const level = levelFromXp(profile.xp ?? 0);

  // A página já vem filtrada/ordenada pela consulta (RPC v2 ou
  // fallback local). Aqui só a trava final de privacidade/moderação,
  // sem reordenar nem varrer busca a cada tecla.
  const roomsWithDomino = dominoByRoom.size === 0 ? rooms
    : rooms.map((r) => (dominoByRoom.has(r.code)
      ? { ...r, domino: dominoByRoom.get(r.code) ?? null } : r));
  const pagedVisibleRooms = roomsWithDomino.filter(
    (r) =>
      (!isOfficialRoom(r) || isOfficialRoomOpen(r)) &&
      !isRoomSuspended(r) &&
      !blockedUids.has(r.hostUid ?? '') &&
      (!r.isPrivate || r.hostUid === profile.uid),
  );
  // Minha sala (inclusive privada) aparece só se casar com a consulta
  // atual — nunca polui busca/categoria/Jogos que não combinam.
  const mineMatchesQuery = (() => {
    const mine = myRoomOnline && dominoByRoom.has(myRoomOnline.code)
      ? { ...myRoomOnline, domino: dominoByRoom.get(myRoomOnline.code) ?? null }
      : myRoomOnline;
    if (!mine || isRoomSuspended(mine) || pagedVisibleRooms.some((r) => r.code === mine.code)) return null;
    if (partyTab === 'jogos' && filterGameCinemaRooms([mine]).length === 0) return null;
    const topic = PARTY_CATEGORIES.find((c) => c.topic === filterInterest || c.label === filterInterest)?.topic;
    if (partyTab !== 'jogos' && topic && mine.topic !== topic) return null;
    const q = foldSearchText(debouncedSearch);
    if (q && ![mine.name, mine.topic, mine.hostName, mine.code].some((v) => foldSearchText(v).includes(q))) return null;
    return mine;
  })();
  const visibleRooms = mineMatchesQuery ? [mineMatchesQuery, ...pagedVisibleRooms] : pagedVisibleRooms;
  const filtered = visibleRooms;

  const filterChip = (active: boolean) =>
    `fallou-chip shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-medium ring-1 active:scale-95 ${
      active
        ? 'fallou-chip-active text-white ring-brand/60'
        : 'bg-panel text-mist ring-[var(--fallou-border)]'
    }`;

  // Fallou 2026: a sala mais quente vira destaque oficial no topo.
  const featured =
    !debouncedSearch && filterInterest === 'Todas' && filtered.length > 1 && (filtered[0].participants ?? 0) > 0
      ? filtered[0]
      : null;
  const gridRooms = featured ? filtered.slice(1) : filtered;

  // Aba Jogos: lista rolável só com salas de jogo/Cinema rolando
  // (sinal ao vivo fresco com gente agora; tema nunca substitui).
  const gameRooms = filterGameCinemaRooms(visibleRooms);

  // Conhecidos dentro agora (final 88): contato real deste aparelho
  // cuja sala conhecida bate com uma sala visível com gente. Sala com
  // senha alheia fica fora — nem o trilho nem o cartão revelam
  // ocupante dela. Tocar entra junto na sala.
  const knownInside = listKnownContacts()
    .filter((c) => c.uid !== profile.uid && !blockedUids.has(c.uid) && c.roomCode)
    .map((contact) => ({
      contact,
      room: visibleRooms.find((r) => r.code === contact.roomCode) ?? null,
    }))
    .filter(
      (x): x is { contact: (typeof x)['contact']; room: RoomInfo } =>
        !!x.room &&
        (x.room.participants ?? 0) > 0 &&
        (!x.room.hasPassword || x.room.hostUid === profile.uid),
    )
    .slice(0, 12);
  const knownNamesByRoom = new Map<string, string[]>();
  for (const { contact, room } of knownInside) {
    knownNamesByRoom.set(room.code, [...(knownNamesByRoom.get(room.code) ?? []), contact.name]);
  }
  const knownLine = (room: RoomInfo): string | null => {
    const names = knownNamesByRoom.get(room.code) ?? [];
    if (names.length === 0) return null;
    if (names.length === 1) return `Você conhece ${names[0]}`;
    if (names.length === 2) return `Você conhece ${names[0]} e ${names[1]}`;
    return `Você conhece ${names[0]}, ${names[1]} e mais ${names.length - 2}`;
  };
  const roomHeatLabel = (room: RoomInfo): string =>
    formatHeat(heatScore(room, (room.dbId ? giftTotals.get(room.dbId)?.total : 0) ?? 0));
  const updatedLabel = refreshing
    ? 'atualizando…'
    : hasLoaded
      ? 'atualizado agora'
      : 'toque em Atualizar lista';
  const listFooter = (
    <>
      <div ref={loadMoreSentinelRef} aria-hidden="true" className="h-1" />
      {loadingMore && <RoomCardSkeleton cards={2} />}
      {pageError && rooms.length > 0 && (
        <div className="mt-3 rounded-2xl bg-panel px-4 py-3 text-center ring-1 ring-paper/10" role="alert">
          <p className="text-sm font-medium text-paper">Não consegui atualizar a lista agora.</p>
          <button
            onClick={() => void (hasMore ? loadMore() : load())}
            className="mt-2 min-h-11 rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-paper active:scale-95"
          >
            Tentar de novo
          </button>
        </div>
      )}
      {hasMore && !loadingMore && (
        <button
          data-testid="festa-load-more-rooms"
          onClick={() => void loadMore()}
          className="mt-3 min-h-11 w-full rounded-2xl bg-panel py-3 text-sm font-medium text-mist ring-1 ring-paper/10 active:scale-[0.98]"
        >
          Carregar mais salas
        </button>
      )}
    </>
  );

  return (
    <div className="tab-shell min-h-full pb-28">
      {/* topo */}
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Pet size={40} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold leading-tight text-paper">Festa</h1>
            <p className="truncate text-xs text-faint/60">Quem está dentro, antes de entrar</p>
          </div>
          <button
            data-testid="btn-profile"
            onClick={() => {
              setNameDraft(profile.name);
              setShowProfile(true);
            }}
            className="shrink-0 rounded-full ring-2 ring-paper/20 active:scale-95"
            aria-label="Editar perfil"
          >
            <AvatarBadge name={profile.name} color={profile.color} size={40} imageUrl={profile.avatarUrl} frameId={loadAccessories().equipped['frame']} ownerUid={profile.uid} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5">
        {/* Botões antigos de volta, rotulados e com respiro: nada de
            ícone no topo com label grudado embaixo (bug do modelo). */}
        <div className="festa88-top-actions">
          <button
            data-testid="btn-create-room"
            onClick={() => void openCreate()}
            className="rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
          >
            <Icon name="plus" size={16} />
            Criar minha sala
          </button>
          <button
            data-testid="btn-refresh-rooms"
            onClick={() => void load()}
            aria-busy={loading || refreshing}
            className={`rounded-full bg-paper/10 px-4 py-2.5 text-sm font-medium ring-1 ring-paper/15 active:scale-95 ${loading || refreshing ? 'festa88-refreshing' : ''}`}
          >
            <Icon name="refresh" size={16} />
            Atualizar lista
          </button>
        </div>

        {/* busca + código */}
        <div className="mt-4 flex flex-col gap-2">
          <div className="tab-card flex items-center gap-2 rounded-2xl px-3 focus-within:ring-2 focus-within:ring-brand/60">
            <span className="text-faint/50">
              <Icon name="search" size={18} />
            </span>
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar sala, tema, host ou ID..."
              aria-label="Buscar sala, tema, host ou ID"
              className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-faint/40"
            />
          </div>
          <div className="flex gap-2">
            <label className="sr-only" htmlFor="festa-room-code">Código da sala (só números)</label>
            <div className="tab-card flex flex-1 items-center gap-2 rounded-2xl px-3 focus-within:ring-2 focus-within:ring-brand/60">
              <span className="font-bold text-faint/50" aria-hidden="true">#</span>
              <input
                id="festa-room-code"
                value={code}
                onChange={(e) => {
                  // ID novo é só números; código antigo com letras
                  // continua aceito para a sala antiga não quebrar.
                  setCode(e.target.value.replace(/[^0-9A-Za-z]/g, '').toUpperCase());
                  if (joinError) setJoinError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void joinByCode();
                }}
                placeholder="ID da sala"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                className="w-full bg-transparent py-3 text-sm font-semibold tracking-[0.15em] outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-faint/40"
              />
            </div>
            <button
              data-testid="btn-join-by-code"
              onClick={() => void joinByCode()}
              className="shrink-0 rounded-2xl bg-panel2 px-4 py-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              Ir para a sala
            </button>
          </div>
        </div>
        {joinError && <p className="mt-2 text-sm text-paper" role="alert">{joinError}</p>}

        {/* Salas oficiais NÃO são fixadas (Gabriel, 2026-12-22):
            fechadas somem; abertas por comando no chat oficial
            aparecem na lista normal abaixo, como qualquer sala. */}

        {/* filtros numa fileira só: Em Alta/Riqueza/Popular/Novatos
            ordenam a Popularidade; Jogos (ponto verde) lista só
            jogo/Cinema rolando. Sem aba duplicada. */}
        <div className="festa88-chips mt-5">
          {(
            [
              ['calor', 'Em Alta'],
              ['riqueza', 'Riqueza'],
              ['popular', 'Popular'],
              ['novatos', 'Novatos'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              data-testid={`festa-sort-${key}`}
              aria-pressed={partyTab === 'popularidade' && sortFilter === key}
              onClick={() => {
                setSortFilter(key);
                setPartyTab('popularidade');
              }}
              className={filterChip(partyTab === 'popularidade' && sortFilter === key)}
            >
              {label}
            </button>
          ))}
          <button
            data-testid="festa-tab-jogos"
            aria-pressed={partyTab === 'jogos'}
            onClick={() => setPartyTab('jogos')}
            className={`${filterChip(partyTab === 'jogos')} flex items-center gap-1.5`}
          >
            <span className="festa88-live-dot" aria-hidden="true" />
            Jogos
          </button>
        </div>

        {/* conhecidos dentro agora: só contato real em sala visível
            sem senha alheia; tocar entra junto. Sem conhecido, a
            seção nem aparece (nada de trilho fantasma). */}
        {knownInside.length > 0 && (
          <section aria-label="Conhecidos dentro agora">
            <div className="mt-5 flex items-baseline justify-between gap-3">
              <h2 className="text-base font-semibold text-mist">Conhecidos dentro agora</h2>
              <span className="shrink-0 text-xs text-voicecyan">tocar entra junto</span>
            </div>
            <div className="festa88-known mt-2">
              {knownInside.map(({ contact, room }) => (
                <button
                  key={contact.uid}
                  data-testid={`festa-known-${contact.uid}`}
                  onClick={() => onJoin(room, room.hostUid === profile.uid)}
                  aria-label={`Entrar na sala ${room.name} com ${contact.name}`}
                  className="active:scale-95"
                >
                  <span className="festa88-known-ring">
                    <AvatarBadge name={contact.name} color={contact.color} size={52} imageUrl={contact.avatarUrl} frameId={contact.frameId} ownerUid={contact.uid} />
                  </span>
                  <span className="w-full truncate text-xs font-semibold text-paper">{contact.name}</span>
                  <span className="w-full truncate text-[11px] text-faint/60">
                    {roomGameCinemaKind(room)?.label.replace(' rolando', '') ?? room.topic}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {partyTab === 'jogos' ? (
          <>
            {/* Jogos = salas com jogo/Cinema rolando (lista rolável).
                Nunca abre tela de Ludo contra parceiro: tocar entra
                na sala onde está rolando. */}
            <div className="mt-6 flex items-baseline justify-between gap-3">
              <h2 className="text-base font-semibold text-mist">Jogos e Cinema</h2>
              {!loading && (
                <span className="shrink-0 text-xs text-faint/60">
                  {hasMore ? `${gameRooms.length} salas carregadas` : gameRooms.length === 1 ? '1 sala agora' : `${gameRooms.length} salas agora`}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-faint/60">
              Só salas com Dominó, Ludo, PK ou Cinema confirmado rolando agora — e mesa de Dominó esperando gente (Falta 1).
              Toque para entrar na sala.
            </p>
            {loading && rooms.length === 0 ? (
              <RoomCardSkeleton cards={4} />
            ) : loadError && rooms.length === 0 ? (
              <div className="mt-4 py-6 text-center" role="alert">
                <div className="mx-auto flex justify-center"><Pet size={88} /></div>
                <p className="mt-3 font-semibold text-paper">Não consegui carregar as salas agora</p>
                <p className="mt-1 text-sm text-faint/60">Confira a internet e tente de novo.</p>
                <button onClick={() => void load()} className="mt-4 min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95">
                  Tentar de novo
                </button>
              </div>
            ) : gameRooms.length === 0 ? (
              <div className="mt-4 py-6 text-center">
                <div className="mx-auto flex justify-center">
                  <Pet size={88} />
                </div>
                <p className="mt-3 font-semibold text-paper">
                  {debouncedSearch ? 'Nenhuma sala de jogo ou Cinema nesta busca' : 'Nenhum jogo ou Cinema rolando agora'}
                </p>
                <p className="mt-1 text-sm text-faint/60">
                  Quando uma sala abrir Dominó, Ludo, PK ou o modo Cinema, ela aparece aqui
                  enquanto estiver rolando.
                </p>
                <div className="festa88-top-actions mt-4 justify-center">
                  <button
                    onClick={() => void load()}
                    className="rounded-full bg-paper/10 px-4 py-2.5 text-sm font-medium ring-1 ring-paper/15 active:scale-95"
                  >
                    <Icon name="refresh" size={16} />
                    Atualizar lista
                  </button>
                  <button
                    onClick={() => setPartyTab('popularidade')}
                    className="rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-paper active:scale-95"
                  >
                    <Icon name="trophy" size={16} />
                    Ver Popularidade
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mt-3 flex flex-col gap-3">
                  {gameRooms.map((room) => (
                    <RoomCard
                      key={room.code}
                      room={room}
                      profileUid={profile.uid}
                      known={knownLine(room)}
                      heat={roomHeatLabel(room)}
                      testId={`festa-jogos-sala-${room.code}`}
                      onJoin={onJoin}
                    />
                  ))}
                </div>
                {listFooter}
              </>
            )}
          </>
        ) : (
          <>
            {/* categorias da Popularidade (função antiga mantida) */}
            <div className="festa88-chips mt-2">
              {PARTY_CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  data-testid={`festa-cat-${c.key}`}
                  aria-pressed={category === c.key}
                  onClick={() => {
                    setCategory(c.key);
                    setFilterInterest(c.topic ?? 'Todas');
                  }}
                  className={`${filterChip(category === c.key)} flex items-center gap-1.5`}
                >
                  <Icon name={c.icon} size={14} />
                  {c.label}
                </button>
              ))}
            </div>

            <div className="mt-6 flex items-baseline justify-between gap-3">
              <h2 className="text-base font-semibold text-mist">Acontecendo agora</h2>
              <span className="flex shrink-0 items-center gap-1.5 text-xs text-faint/60">
                <span className="festa88-live-dot" aria-hidden="true" />
                {updatedLabel}
              </span>
            </div>
            {loading && rooms.length === 0 ? (
              <RoomCardSkeleton cards={4} />
            ) : loadError && rooms.length === 0 ? (
              <div className="mt-4 py-6 text-center" role="alert">
                <div className="mx-auto flex justify-center"><Pet size={88} /></div>
                <p className="mt-3 font-semibold text-paper">Não consegui carregar as salas agora</p>
                <p className="mt-1 text-sm text-faint/60">Confira a internet e tente de novo.</p>
                <button onClick={() => void load()} className="mt-4 min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95">
                  Tentar de novo
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="mt-4 py-6 text-center">
                <div className="mx-auto flex justify-center">
                  <Pet size={88} />
                </div>
                <p className="mt-3 font-semibold text-paper">
                  {debouncedSearch ? 'Nenhuma sala encontrada' : 'Nenhuma sala por aqui ainda'}
                </p>
                <p className="mt-1 text-sm text-faint/60">
                  {debouncedSearch
                    ? 'Confira a busca ou entre direto com o ID numérico da sala.'
                    : rooms.length > 0
                      ? 'Nenhuma sala nesta categoria agora. Veja outra categoria ou crie a sua.'
                      : 'Crie a primeira sala e chame seus amigos com o código.'}
                </p>
              </div>
            ) : (
              <>
                {featured && (
                  <button
                    onClick={() => onJoin(featured, featured.hostUid === profile.uid)}
                    className="fallou-featured relative mt-3 w-full overflow-hidden rounded-[24px] p-4 text-left ring-1 ring-solargold/30 transition active:scale-[0.98]"
                  >
                    {featured.coverUrl && featured.coverUrl.startsWith('http') && (
                      <>
                        <img src={roomCoverThumbUrl(featured.coverUrl, 800)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" loading="lazy" decoding="async" />
                        <span className="absolute inset-0 bg-gradient-to-t from-inkdeep/90 via-inkdeep/40 to-transparent" aria-hidden="true" />
                      </>
                    )}
                    <span className="relative flex flex-wrap items-center gap-2">
                      {roomGameCinemaKind(featured) ? (
                        <span className="flex items-center gap-1.5 rounded-full bg-neonemerald/20 px-2.5 py-1 text-[11px] font-semibold text-neonemerald ring-1 ring-neonemerald/40">
                          <span className="festa88-live-dot" aria-hidden="true" />
                          {roomGameCinemaKind(featured)?.label}
                        </span>
                      ) : (
                        <span className="rounded-full bg-solargold px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-inkdeep">
                          Destaque
                        </span>
                      )}
                      <span className="flex items-center gap-1 rounded-full bg-solargold/15 px-2.5 py-1 text-[11px] font-semibold text-solargoldsoft ring-1 ring-solargold/30">
                        <Icon name="flame" size={12} />
                        {formatHeat(heatScore(featured, (featured.dbId ? giftTotals.get(featured.dbId)?.total : 0) ?? 0))} calor
                      </span>
                      {(featured.isPrivate || featured.hasPassword) && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-solargoldsoft">
                          <Icon name="lock" size={12} />
                          com senha
                        </span>
                      )}
                      <span className="fallou-eq ml-auto" aria-hidden="true">
                        <span className="h-3" /><span className="h-5" /><span className="h-7" />
                        <span className="h-4" /><span className="h-6" /><span className="h-3" />
                      </span>
                    </span>
                    <span className="relative mt-3 block truncate text-xl font-bold text-paper">{featured.name}</span>
                    <span className="relative mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-mist">
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
                        style={{ background: safeColor(featured.color) }}
                      >
                        {featured.topic}
                      </span>
                      <span className="flex items-center gap-1">
                        Host: {featured.hostName}
                        <AdminBadges uid={featured.hostUid ?? ''} size={14} />
                        {featured.hostUid && <RoomSealBadge role="owner" size={14} showLabel={false} />}
                      </span>
                      <span>· ID {featured.code}</span>
                      <span>
                        · {featured.hasPassword || featured.isPrivate ? 'entrada com senha' : 'entrada livre'}
                      </span>
                      <span className="flex items-center gap-1 text-voicecyan">
                        <span className="festa88-live-dot" aria-hidden="true" />
                        {(featured.participants ?? 0).toLocaleString('pt-BR')} na sala
                      </span>
                    </span>
                    <span className="relative mt-3 flex items-end justify-between gap-3">
                      <span className="min-w-0">
                        {featured.hasPassword && featured.hostUid !== profile.uid ? (
                          <span className="mb-1.5 block text-[11px] font-medium text-solargoldsoft">
                            Ocupantes ocultos até entrar com a senha
                          </span>
                        ) : knownLine(featured) ? (
                          <span className="mb-1.5 block truncate text-xs font-semibold text-paper">
                            {knownLine(featured)}
                          </span>
                        ) : null}
                        <SeatRow
                          room={featured}
                          hideOccupants={Boolean(featured.hasPassword) && featured.hostUid !== profile.uid}
                        />
                      </span>
                      <span className="flex shrink-0 items-center gap-2 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white">
                        <Icon name="mic" size={15} />
                        Entrar
                      </span>
                    </span>
                  </button>
                )}
                <div className="mt-3 flex flex-col gap-3">
                  {gridRooms.map((room) => (
                    <RoomCard
                      key={room.code}
                      room={room}
                      profileUid={profile.uid}
                      known={knownLine(room)}
                      heat={roomHeatLabel(room)}
                      onJoin={onJoin}
                    />
                  ))}
                </div>
                {listFooter}
              </>
            )}
          </>
        )}

        <p className="mt-8 text-center text-xs leading-relaxed text-faint/40">
          Fallou Chat Voice • As salas usam conexão direta entre os participantes (WebRTC). Funciona melhor com até
          8 pessoas no palco. Cristais e ouros ficam guardados na sua conta.
        </p>
      </main>

      {/* modal criar sala */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md animate-pop-in overflow-y-auto overscroll-contain rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-semibold text-paper">Criar sua sala</h3>
            <label className="mt-4 block text-xs font-medium text-faint/70">Nome da sala</label>
            <input
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="Ex.: Noite de karaokê"
              maxLength={40}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <label className="mt-4 block text-xs font-medium text-faint/70">Banner da sala (foto)</label>
            {(roomCoverPreview || roomCoverUrl) && (
              <img src={roomCoverPreview || roomCoverUrl} alt="Banner da sala" className="mt-2 h-28 w-full rounded-xl object-cover" />
            )}
            <label className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">
              <Icon name="image" size={16} />
              {uploadingCover ? 'Enviando banner...' : roomCoverUrl ? 'Trocar banner' : 'Enviar banner da sala'}
              <input type="file" accept="image/*" className="hidden" disabled={uploadingCover}
                onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; if (f) setEditingCover(f); }} />
            </label>
            {coverError && (
              <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 ring-1 ring-red-500/30">{coverError}</p>
            )}
            <label className="mt-4 block text-xs font-medium text-faint/70">Tema</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {ROOM_THEMES.map((t) => (
                <button
                  key={t.topic}
                  onClick={() => setRoomTopic(t.topic)}
                  className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                    roomTopic === t.topic ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                  {t.topic}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-medium text-faint/70">Idioma da sala</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  onClick={() => setRoomLanguage(l.code)}
                  className={`rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                    roomLanguage === l.code ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <label className="mt-4 block text-xs font-medium text-faint/70">Vibe da sala</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {VIBES.map((v) => (
                <button
                  key={v}
                  onClick={() => setRoomVibe(v)}
                  className={`rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${
                    roomVibe === v ? 'bg-paper/15 text-paper ring-paper/40' : 'bg-panel text-mist ring-paper/10'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <label className="mt-4 flex cursor-pointer items-center justify-between border-t border-paper/10 py-3">
              <span className="flex items-center gap-2 text-sm font-medium">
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
            <label className="mt-4 block text-xs font-medium text-faint/70">
              PIN da sala (opcional, 4 a 6 dígitos)
            </label>
            <input
              value={roomPin}
              onChange={(e) => setRoomPin(sanitizeRoomPin(e.target.value))}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="4 a 6 dígitos — vazio entra sem PIN"
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-center text-lg font-bold tracking-[0.5em] outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <p className="mt-1 text-xs leading-relaxed text-faint/60">
              Com PIN, outro usuário só entra digitando o PIN. Você, dono, entra direto.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium active:scale-95"
              >
                Cancelar
              </button>
              <button
                onClick={() => void createRoom()}
                disabled={creating || uploadingCover}
                className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper disabled:opacity-50 active:scale-95"
              >
                {uploadingCover ? 'Enviando banner...' : creating ? 'Criando...' : 'Criar e entrar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* modal perfil */}
      {showProfile && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md animate-pop-in overflow-y-auto overscroll-contain rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-semibold text-paper">Seu perfil</h3>
            <div className="mt-4 flex items-center gap-3">
              <AvatarBadge name={profile.name} color={profile.color} size={56} fontSize={24} imageUrl={profile.avatarUrl} frameId={loadAccessories().equipped['frame']} ownerUid={profile.uid} />
              <div>
                <p className="text-sm text-faint/70">
                  {profile.avatarUrl
                    ? 'Sua foto de perfil aparece em todo o app — troque na aba Eu.'
                    : 'Seu avatar é a inicial do seu nome, na cor escolhida abaixo.'}
                </p>
                <p className="mt-1 text-sm text-faint/70">
                  UID: <span className="font-bold text-paper">{profile.uid}</span>
                  {profile.isAdmin && (
                    <span className="ml-2 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-medium text-mist ring-1 ring-paper/20">
                      Administrador
                    </span>
                  )}
                </p>
              </div>
            </div>
            {/* nível e progresso: número GRANDE, legenda pequena embaixo */}
            <div className="mt-4 border-y border-paper/10 py-5 text-center">
              <p className="text-5xl font-bold leading-none text-paper">{level.level}</p>
              <p className="mt-1.5 text-xs font-medium text-faint">Nível</p>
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
            <label className="mt-4 block text-xs font-medium text-faint/70">Nome</label>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value.slice(0, 20))}
              maxLength={20}
              className="mt-1 w-full rounded-xl bg-panel px-4 py-3 text-sm outline-none ring-1 ring-paper/10 focus:ring-paper/40"
            />
            <label className="mt-4 block text-xs font-medium text-faint/70">Cor</label>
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
                  showToast('O nome precisa de ao menos 2 letras.', { kind: 'warning' });
                  return;
                }
                const next = { ...profile, name, avatar: avatarInitial(name) };
                onProfileChange(next);
                setShowProfile(false);
                // Sucesso só com a nuvem confirmando: antes o retorno
                // era descartado e "Perfil salvo" saía mesmo recusado.
                void syncProfile(next).then((r) => {
                  if (r.ok) showToast('Perfil salvo', { kind: 'success' });
                  else {
                    showToast(
                      'Salvo neste aparelho, mas ainda não vale para todo mundo. Confira a internet e salve de novo.',
                      { kind: 'warning' },
                    );
                  }
                });
              }}
              className="mt-5 w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
            >
              Salvar perfil
            </button>
            <button
              onClick={onLogout}
              className="mt-3 w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper active:scale-95"
            >
              Sair da conta
            </button>
          </div>
        </div>
      )}

      {/* modal: você já tem uma sala (limite de 1 sala por usuário) */}
      {showMyRoom && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md animate-pop-in overflow-y-auto overscroll-contain rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-semibold text-paper">Você já tem uma sala</h3>
            <p className="mt-1 text-sm text-faint/70">
              Cada usuário tem 1 sala, com ID permanente. Você pode entrar nela ou resetar as
              configurações — o ID e a privacidade continuam os mesmos.
            </p>
            <div className="mt-4 border-t border-paper/10 pt-4">
              <p className="font-bold text-paper">{showMyRoom.name}</p>
              <p className="mt-1 text-xs text-faint/60">
                {showMyRoom.topic} • ID: {showMyRoom.code} •{' '}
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
                className="w-full rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
              >
                Entrar na minha sala
              </button>
              <button
                onClick={() => void resetMyRoom()}
                className="w-full rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/30 active:scale-95"
              >
                Resetar configurações da sala (o ID continua o mesmo)
              </button>
              <button
                onClick={() => setShowMyRoom(null)}
                className="w-full rounded-xl bg-paper/10 py-3 text-sm font-medium active:scale-95"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {editingCover && (
        <PhotoEditorSheet file={editingCover} title="Enquadre o banner" ratio={16 / 9} outputWidth={1200} outputHeight={675}
          confirmLabel="Usar este banner" hint="Arraste para posicionar e use o zoom. É assim que o banner aparece na sua sala."
          onCancel={() => setEditingCover(null)}
          onConfirm={(cropped) => { setEditingCover(null); void pickRoomCover(cropped); }} />
      )}
    </div>
  );
}
