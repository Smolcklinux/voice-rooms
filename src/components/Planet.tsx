import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile, RoomInfo } from '../lib/types';
import { fetchMyRoom, fetchRoomByCode } from '../lib/roomsApi';
import { fetchRoomPage } from '../lib/roomListApi';
import { readRoomListCache, writeRoomListCache } from '../lib/roomListPerf';
import { isOfficialRoom, isOfficialRoomOpen } from '../lib/officialRooms';
import { RoomCardSkeleton } from './RoomCardSkeleton';
import { getProfilesOnCloud, listOnlineUsers, listRecentProfiles } from '../lib/db';
import {
  followUser,
  listKnownContacts,
  loadBlockedUids,
  loadFollows,
  purgeGhostContacts,
  recordCloudContact,
  refreshBlockedFromCloud,
  refreshFollowsFromCloud,
  searchUsers,
  unfollowUser,
  type Contact,
  type FollowState,
} from '../lib/social';
import { PETS, ageFromBirthDate, petCompatBonus } from '../lib/personality';
import { isValidCountry } from '../lib/countries';
import { registrationMissingFields } from '../lib/registrationDecision';
import { displayName } from '../lib/remarks';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import { AdminBadges } from './AdminBadge';
import { FallouStarIcon } from './InvitePanel';
import Pet, { PET_AURAS } from './Pet';
import { RoomCover } from './RoomCover';
// Perf: perfil de outro usuário só carrega ao tocar numa pessoa.
const UserProfile = lazy(() => import('./UserProfile'));
import './planeta.css';

/**
 * Tela Planeta — primeira tela do app (pedido do Gabriel, 2026-12-16):
 * abas Popular / Descobrir / Novatos no topo, na primeira dobra, e logo
 * abaixo o PALCO: quem tem turma abre vendo gente conhecida online
 * (amigos/seguindo reais) com "Entrar junto" na sala pública dela;
 * quem não tem conhecido online (ou é novato) vê gente e salas reais
 * para conhecer — a tela nunca abre vazia nem inventa pessoa.
 * Modelo final 88: fallou-motion/criativa-2x/planeta/final — casa
 * (turma/novato), Combinam com seu pet, sala viva, filtros,
 * constelação dos 6 numa fileira; abaixo da dobra salas do Popular,
 * lista completa, matchmaking, Sala de Voz e Games. Sem botão
 * fantasma: todo botão age sobre dado real ou não entra na tela.
 *
 * O globo continua abaixo do palco: céu estrelado escuro, bolhas de
 * usuários reais em órbitas circulares, girando sem parar (com
 * flutuação suave). Tocar numa bolha abre o perfil da pessoa.
 *
 * HONESTIDADE DOS DADOS (regra do app):
 * - As bolhas são USUÁRIOS REAIS: quem está dentro de uma sala PÚBLICA
 *   agora, com presença recente (room_members na nuvem). Dono de sala
 *   não conta online para sempre e sala privada não aparece no globo.
 *   Nunca inventamos usuários: sem ninguém, o globo mostra o estado
 *   vazio honesto ("planeta árido"), não bolhas falsas.
 * - "Online agora" é a contagem real desses usuários. Sem ninguém, não
 *   há número.
 * - A % de compatibilidade é uma SUGESTÃO CALCULADA NESTE APARELHO a
 *   partir de idioma, interesses e vibe — não é um dado do outro
 *   usuário nem uma medida real de afinidade. A fórmula está em
 *   `compatForUser` e é explicada na tela.
 * - Palco: conhecidos = quem eu sigo ou me segue (follows reais,
 *   local + nuvem) E está online agora; "Entrar junto" só entra em
 *   sala pública real onde a pessoa está (roomCode da presença).
 *   Sem conhecido online, o palco mostra gente online/recente e a
 *   sala pública com mais gente — nunca conhecido fingido.
 * - Aba Popular: salas públicas com gente agora, ordenadas por quem
 *   está falando (participants real); o globo da aba é quem está
 *   online agora. Sala com senha aparece com cadeado, sem revelar
 *   quem está dentro além do que a lista pública já mostra.
 * - Aba Descobrir: gente para conhecer (online + recentes), ordenada
 *   pela sugestão de compatibilidade explicada na tela.
 * - Aba Novatos: contas mais recentes (created_at real no Supabase;
 *   sem ele, os contatos conhecidos deste aparelho).
 * - O filtro de gênero usa o campo `gender` do perfil. Quem escolheu
 *   "outro"/"prefiro-nao-dizer" ou não informou aparece só em "Todos"
 *   (dito na folha de filtros, S19 lote 5).
 */

interface PlanetProps {
  profile: Profile;
  onJoin: (room: RoomInfo, isHost: boolean) => void;
  onGoFesta: () => void;
  onGoGames: () => void;
}

export type PlanetTab = 'popular' | 'discover' | 'newcomer';

export const PLANET_TABS: { key: PlanetTab; label: string }[] = [
  { key: 'popular', label: 'Popular' },
  { key: 'discover', label: 'Descobrir' },
  { key: 'newcomer', label: 'Novatos' },
];
type QuickFilter = 'all' | 'same-pet' | 'online';
type FilterType = 'compat';
type GenderFilter = 'todos' | 'masculino' | 'feminino';

interface FilterState {
  type: FilterType;
  gender: GenderFilter;
}

const DEFAULT_FILTER: FilterState = { type: 'compat', gender: 'todos' };


/** Estrelas do céu: posições determinísticas (semente fixa). */

/**
 * Compatibilidade com outro usuário (30–82%): 3 fatores reais — mesmo
 * idioma, interesse em comum e mesma vibe, 15 pontos cada, mais o
 * bônus do pet. Sem fator em comum, o número é baixo de verdade —
 * nada de começar em 80% para todo mundo.
 */
export function compatForUser(u: Contact, me: Profile): number {
  const petBonus = petCompatBonus(me.petId, u.petId);
  let matches = 0;
  if ((u.language ?? 'pt-BR') === (me.language ?? 'pt-BR')) matches += 1;
  if ((me.interests ?? []).some((i) => (u.interests ?? []).includes(i))) matches += 1;
  if ((u.vibe ?? 'Descontraída') === (me.vibe ?? 'Descontraída')) matches += 1;
  // Teto honesto 82 (final 88): nem com tudo em comum passa disso.
  return Math.min(82, 30 + matches * 15 + petBonus);
}

/**
 * Compatibilidade com uma sala (30–78%): 4 fatores reais — mesmo idioma,
 * interesse em comum (tema da sala), mesma vibe e sala com gente agora.
 * Cada fator vale 12 pontos; sem fator, 30%.
 */
export function compatFor(room: RoomInfo, profile: Profile): number {
  let matches = 0;
  if ((room.language ?? 'pt-BR') === (profile.language ?? 'pt-BR')) matches += 1;
  if ((profile.interests ?? []).includes(room.topic)) matches += 1;
  if ((room.vibe ?? 'Descontraída') === (profile.vibe ?? 'Descontraída')) matches += 1;
  if ((room.participants ?? 0) > 0) matches += 1;
  return 30 + matches * 12;
}


/**
 * Filtros do Planeta sobre UMA base só (a da aba): Popular = quem está
 * online agora, Descobrir = online + recentes, Novatos = contas
 * recentes. O filtro rápido e o gênero cortam essa mesma base — antes
 * "Online" trocava a base sem avisar, "Mesmo Pet" contava só online ou
 * só novatos (contador não batia com as bolhas) e trocar de aba com
 * filtro ativo abria vazio sem explicação.
 */
export function planetBase(tab: PlanetTab, online: Contact[], recent: Contact[]): Contact[] {
  if (tab === 'newcomer') return recent;
  // Popular também mostra gente real recente quando ninguém está
  // online: antes a aba abria vazia mesmo existindo conta novata.
  // Online vem primeiro; recente NÃO ganha bolinha de online.
  const seen = new Set(online.map((u) => u.uid));
  return [...online, ...recent.filter((u) => !seen.has(u.uid))];
}

/**
 * Novatos/Descobrir: nuvem primeiro + contatos reais já encontrados
 * neste aparelho que a nuvem ainda não devolveu (perfil comum sem
 * linha/termos na nuvem sumia de tudo). Conhecido local não vira
 * online, não ressuscita bloqueado/foto removida e cadastro sem pet
 * não entra como pessoa completa.
 *
 * Fantasma local (2026-12-19): contato gravado neste aparelho com
 * UID que não existe na nuvem (ex.: PUDIM UID100001 ao lado do
 * PUDIM UID 1 real; a sequência nem tinha emitido 100001) não pode
 * aparecer como pessoa. Quando a nuvem respondeu a conferência dos
 * UIDs locais (`cloudConfirmedUids`), extra local fora desse
 * conjunto fica fora. Sem resposta da nuvem (offline), o conjunto
 * vem null e o conhecido local continua aparecendo como antes.
 */
export function mergePlanetRecent(
  cloud: Contact[],
  known: Contact[],
  myUid: string,
  blocked: Set<string>,
  cloudConfirmedUids?: ReadonlySet<string> | null,
): Contact[] {
  const seen = new Set<string>();
  const out: Contact[] = [];
  for (const c of cloud) {
    if (c.uid === myUid || blocked.has(c.uid) || seen.has(c.uid)) continue;
    seen.add(c.uid);
    out.push(c);
  }
  const now = Date.now();
  const extras = known.filter((c) => {
    const uidNum = Number(c.uid);
    const staff = uidNum >= 1 && uidNum <= 50;
    return (
      c.uid !== myUid &&
      !blocked.has(c.uid) &&
      !seen.has(c.uid) &&
      // UID comum local sem linha confirmada na nuvem é fantasma
      // deste aparelho, não pessoa do Fallou: fora da lista.
      // Staff 1–50 é isenta: a RLS pós-087 esconde staff incompleta
      // do usuário comum, e ausência visível não é inexistência.
      (!cloudConfirmedUids || staff || cloudConfirmedUids.has(c.uid)) &&
      !c.banned &&
      c.name.trim().length >= 2 &&
      !/^UID \d+$/.test(c.name.trim()) &&
      Boolean(c.petId) &&
      // Mesmo piso de completude da nuvem: gênero, 18+ (ou idade
      // oculta) e termos. Conhecido antigo sem createdAt recente não
      // polui Novatos; staff segue a isenção das listas públicas.
      (staff ||
        (Boolean(c.gender) &&
          (c.hideAge === true || (c.age != null && c.age >= 18)) &&
          Boolean(c.termsAcceptedAt) &&
          c.createdAt != null &&
          now - c.createdAt <= 30 * 86400000))
    );
  });
  extras.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  for (const c of extras) {
    seen.add(c.uid);
    out.push({
      ...c,
      roomCode: undefined,
      roomName: undefined,
      roomTopic: undefined,
      // Foto removida pela staff nunca volta do cache local.
      avatarUrl: c.photoRemovedAt ? undefined : c.avatarUrl,
      coverPhotos: c.photoRemovedAt ? [] : c.coverPhotos,
    });
  }
  return out;
}

/**
 * Gente conhecida online para o palco: quem eu sigo OU me segue
 * (relações reais) e está online agora. Amigo (mútuo) vem antes de
 * só-seguindo/seguidor; quem está numa sala pública vem antes de quem
 * está só no Planeta, e sala mais cheia primeiro — o botão quente
 * "Entrar junto" aponta para a primeira pessoa em sala.
 */
export function stageKnownOnline(
  online: Contact[],
  follows: FollowState,
  roomParticipants: Map<string, number>,
): Contact[] {
  const following = new Set(follows.following.map((c) => c.uid));
  const followers = new Set(follows.followers.map((c) => c.uid));
  const known = online.filter((u) => following.has(u.uid) || followers.has(u.uid));
  const score = (u: Contact) =>
    (u.roomCode ? 1000 + (roomParticipants.get(u.roomCode) ?? 0) : 0) +
    (following.has(u.uid) && followers.has(u.uid) ? 100 : 0);
  return [...known].sort((a, b) => score(b) - score(a));
}

/** Salas do Popular: públicas com gente agora, mais movimentadas primeiro. */
export function sortPopularRooms(rooms: RoomInfo[]): RoomInfo[] {
  return rooms
    .filter((r) => !r.isPrivate && (r.participants ?? 0) > 0)
    .sort((a, b) => (b.participants ?? 0) - (a.participants ?? 0));
}

/** "chegou hoje / ontem / há X dias" a partir do created_at real. */
export function newcomerWhen(createdAt: number | undefined, now = Date.now()): string | null {
  if (!createdAt || !Number.isFinite(createdAt)) return null;
  const days = Math.floor((now - createdAt) / 86400000);
  if (days <= 0) return 'chegou hoje';
  if (days === 1) return 'chegou ontem';
  if (days < 30) return `chegou há ${days} dias`;
  return null;
}

export function applyPlanetFilters(
  base: Contact[],
  quick: QuickFilter,
  gender: GenderFilter,
  onlineUids: Set<string>,
  myPetId?: string,
): Contact[] {
  let list = base;
  if (quick === 'online') list = list.filter((u) => onlineUids.has(u.uid));
  if (quick === 'same-pet') list = myPetId ? list.filter((u) => u.petId === myPetId) : [];
  if (gender !== 'todos') list = list.filter((u) => u.gender === gender);
  return list;
}

export default function Planet({
  profile,
  onJoin,
  onGoFesta,
  onGoGames,
}: PlanetProps) {
  const initialRoomCache = readRoomListCache(profile.uid, {
    mode: 'popularidade',
    sort: 'popular',
    search: '',
    viewerUid: profile.uid,
  });
  const [rooms, setRooms] = useState<RoomInfo[]>(() => initialRoomCache?.rooms ?? []);
  const [online, setOnline] = useState<Contact[]>([]);
  const [recent, setRecent] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  // Descobrir é a aba de abertura: o palco acima dela já mostra a turma
  // conhecida online; a aba ajuda quem chegou a encontrar gente nova.
  const [tab, setTab] = useState<PlanetTab>('discover');
  const [follows, setFollows] = useState<FollowState>(() => loadFollows());
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [petFilter, setPetFilter] = useState<string | null>(null);
  const [showAllPeople, setShowAllPeople] = useState(false);
  const [filter, setFilter] = useState<FilterState>(DEFAULT_FILTER);
  const [showFilter, setShowFilter] = useState(false);
  // Folha de filtros aberta é camada; o filtro em si não empilha.
  useBackClose(showFilter, () => setShowFilter(false), BACK_PRIORITY.sheet, 'filtros-planeta');
  const [draft, setDraft] = useState<FilterState>(DEFAULT_FILTER);
  // S19 (lote 5): "Compatibilidade" explica o que é, em vez de span morto.
  const [showCompatInfo, setShowCompatInfo] = useState(false);
  const [showCompatExplain, setShowCompatExplain] = useState(false);
  const peopleListRef = useRef<HTMLElement | null>(null);
  // Fatia 6 — busca de usuário por nome ou UID (lupa no topo).
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Contact[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [notice, setNotice] = useState('');
  // Falha de rede ≠ planeta vazio: sem isto o catch mostrava "Ninguém por aqui" offline (S11).
  const [loadError, setLoadError] = useState(false);
  const [profileSyncError, setProfileSyncError] = useState('');
  const [profileSyncing, setProfileSyncing] = useState(false);
  const retryProfileSyncRef = useRef<(() => void) | null>(null);
  const noticeRef = useRef<HTMLDivElement | null>(null);
  const [blockedTick, setBlockedTick] = useState(0);
  const blockedUids = useMemo(() => loadBlockedUids(), [blockedTick]);

  /** Quem eu bloqueei não aparece no globo nem na contagem (nem pela nuvem). */
  const onlineVisible = useMemo(
    () => online.filter((u) => !blockedUids.has(u.uid)),
    [online, blockedUids],
  );
  const recentVisible = useMemo(
    () => recent.filter((u) => !blockedUids.has(u.uid)),
    [recent, blockedUids],
  );


  useEffect(() => {
    let alive = true;
    void refreshBlockedFromCloud(profile.uid);
    // Relações reais para o palco (seguindo/seguidores da nuvem).
    void refreshFollowsFromCloud(profile.uid).then((next) => {
      if (alive && next) setFollows(next);
    });
    const load = async (silent = false) => {
     try {
      if (silent) {
        void refreshFollowsFromCloud(profile.uid).then((next) => {
          if (alive && next) setFollows(next);
        });
      }
      // Salas em página pequena + presença/recentes em paralelo:
      // nada de esperar a lista inteira para começar a mostrar gente.
      const roomQuery = {
        mode: 'popularidade' as const,
        sort: 'popular' as const,
        search: '',
        limit: 24,
        viewerUid: profile.uid,
        blockedUids: loadBlockedUids(),
      };
      const [roomPage, cloudOnline, cloudRecent] = await Promise.all([
        fetchRoomPage(roomQuery).catch(() => null),
        listOnlineUsers(),
        listRecentProfiles(),
      ]);
      if (!alive) return;
      if (roomPage) {
        setRooms(roomPage.rooms);
        writeRoomListCache(profile.uid, roomQuery, roomPage);
      }
      // Quem está online: só a nuvem sabe (presença recente no app). Sem nuvem, ninguém é inventado como online — dono de
      // sala local não conta online para sempre.
      if (!alive) return;
      if (!cloudOnline && !silent) setLoadError(true);
      if (cloudOnline) {
        const mine = cloudOnline.filter((c) => c.uid !== profile.uid);
        for (const c of mine) recordCloudContact(c);
        setOnline(mine);
      } else if (!silent) {
        setOnline([]);
      }

      // Novatos: contas mais recentes da nuvem; sem ela, os contatos
      // conhecidos neste aparelho.
      if (cloudOnline && cloudRecent) setLoadError(false);
      const mine = cloudRecent
        ? cloudRecent.filter((c) => c.uid !== profile.uid)
        : [];
      for (const c of mine) recordCloudContact(c);
      // Conferência anti-fantasma: conhecido local que a lista da
      // nuvem não devolveu só entra se o UID dele existir de verdade
      // em profiles. Sem resposta (offline), mantém o comportamento
      // antigo e o conhecido local aparece.
      const known = listKnownContacts();
      const cloudUids = new Set(mine.map((c) => c.uid));
      const candidateUids = known
        .filter((c) => c.uid !== profile.uid && !cloudUids.has(c.uid))
        .map((c) => c.uid);
      let cloudConfirmedUids: ReadonlySet<string> | null = null;
      if (candidateUids.length > 0) {
        const verified = await getProfilesOnCloud(candidateUids);
        if (!alive) return;
        if (verified) {
          cloudConfirmedUids = new Set(verified.keys());
          // Fantasma confirmado sai do cache de vez: não volta por
          // Mensagem/Festa/busca neste aparelho.
          purgeGhostContacts(candidateUids.filter((uid) => !verified.has(uid)));
        }
      }
      if (cloudRecent || !silent) {
        setRecent(
          mergePlanetRecent(mine, known, profile.uid, loadBlockedUids(), cloudConfirmedUids),
        );
      }
     } catch {
      // Falha de rede NÃO é "ninguém por aqui": marca o erro para o
      // vazio dizer que não conseguiu carregar (S11).
      if (alive && !silent) setLoadError(true);
     } finally {
      if (alive && !silent) setLoading(false);
     }
    };
    // O próprio perfil sobe ao abrir o Planeta (1x, não no poll):
    // conta comum cuja linha não nasceu na nuvem se repara aqui e
    // passa a aparecer para os outros. Falha vira aviso visível com
    // retry, nunca silêncio. Cadastro incompleto diz o que falta.
    const syncOwnProfile = async (force = false) => {
      const missing = [
        ...registrationMissingFields(profile, {
          ageFromBirthDate,
          isValidCountry,
        }),
        ...(profile.petId ? [] : ['teste do pet']),
      ];
      if (missing.length > 0) {
        if (alive) {
          setProfileSyncError(
            `Complete seu cadastro para aparecer no Planeta: falta ${missing.join(', ')}.`,
          );
        }
        return;
      }
      if (alive) setProfileSyncing(true);
      try {
        const { syncSessionProfileToCloud } = await import('../lib/auth');
        const next = await syncSessionProfileToCloud(profile, { force });
        if (!alive) return;
        let notice = '';
        try {
          notice = localStorage.getItem('fallou.reloginNotice') ?? '';
          if (notice) localStorage.removeItem('fallou.reloginNotice');
        } catch { /* ignora */ }
        if (next && next.uid !== profile.uid) {
          setProfileSyncError('Seu ID foi corrigido no servidor. Feche e abra o app para continuar com o ID certo.');
        } else {
          setProfileSyncError(notice);
        }
      } catch {
        if (alive) {
          setProfileSyncError('Não consegui sincronizar seu perfil com a nuvem agora. Confira a conexão e toque em tentar de novo.');
        }
      } finally {
        if (alive) setProfileSyncing(false);
      }
    };
    retryProfileSyncRef.current = () => {
      void syncOwnProfile(true).then(() => load(true));
    };
    void load();
    void syncOwnProfile().then(() => load(true));
    // Planeta aberto atualiza sozinho: polling leve a cada 30 s e ao
    // voltar para a aba (quem entrou/saiu aparece sem reabrir a tela).
    const poll = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 30000);
    const onVisible = () => {
      if (!document.hidden) void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fatia 6 — busca com debounce: 2+ caracteres, por nome ou UID.
  // Sem Supabase, busca nos contatos conhecidos deste aparelho.
  useEffect(() => {
    const q = searchQuery.trim();
    if (!showSearch || q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const t = window.setTimeout(() => {
      void searchUsers(q, profile.uid)
        .then((list) => {
          if (cancelled) return; // resposta fora de ordem: descarta
          setSearchResults(list);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, showSearch]);


  /** Salas públicas abertas (matchmaking nunca entra em sala privada nem em sala de quem eu bloqueei). */
  // Oficial fechada não aparece no Planeta (popular/matchmaking/
  // palco): só aberta entra na lista normal, como na Festa.
  const publicRooms = rooms.filter(
    (r) => !r.isPrivate && !blockedUids.has(r.hostUid ?? '')
      && (!isOfficialRoom(r) || isOfficialRoomOpen(r)),
  );
  // Matchmaking só manda para sala pública com gente agora — nunca para
  // sala privada, vazia ou antiga sem ninguém.
  const liveRooms = publicRooms.filter((r) => (r.participants ?? 0) > 0);
  const ranked = [...liveRooms].sort((a, b) => compatFor(b, profile) - compatFor(a, profile));
  const compatRooms = ranked.filter((r) => compatFor(r, profile) >= 66).length;
  /** Aba Popular: salas públicas movimentadas agora (mais gente primeiro). */
  const popularRooms = sortPopularRooms(publicRooms);
  const roomParticipants = useMemo(
    () => new Map(publicRooms.map((r) => [r.code, r.participants ?? 0])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rooms, blockedUids],
  );
  /** Palco: conhecidos (seguindo/seguidores reais) online agora. */
  const knownOnline = useMemo(
    () => stageKnownOnline(onlineVisible, follows, roomParticipants),
    [onlineVisible, follows, roomParticipants],
  );
  const knownUids = useMemo(() => new Set(knownOnline.map((u) => u.uid)), [knownOnline]);
  const followingUids = useMemo(
    () => new Set(follows.following.map((c) => c.uid)),
    [follows],
  );
  const hasAnyKnown = follows.following.length + follows.followers.length > 0;
  /** Sem conhecido online: gente real para conhecer (online, depois recentes). */
  const meetPeople = useMemo(() => {
    const seen = new Set<string>();
    const relationUids = new Set([
      ...follows.following.map((c) => c.uid),
      ...follows.followers.map((c) => c.uid),
    ]);
    const out: Contact[] = [];
    for (const u of [...onlineVisible, ...recentVisible]) {
      if (seen.has(u.uid) || relationUids.has(u.uid)) continue;
      seen.add(u.uid);
      out.push(u);
    }
    return out.sort((a, b) => compatForUser(b, profile) - compatForUser(a, profile));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineVisible, recentVisible, follows, profile.petId]);
  const stagePeople = knownOnline.length > 0 ? knownOnline : meetPeople;
  const stageHotPerson = stagePeople.find((u) => u.roomCode && publicRooms.some((r) => r.code === u.roomCode)) ?? null;
  const stageHotRoom = stageHotPerson?.roomCode
    ? publicRooms.find((r) => r.code === stageHotPerson.roomCode) ?? null
    : popularRooms[0] ?? null;
  /** Combinam com seu pet: gente real fora da fileira do palco,
   * ordenada pela compatibilidade (teto 82). Sem gente, a seção
   * não entra — nada de cartão vazio nem botão fantasma. */
  const combinamPeople = useMemo(() => {
    const onStage = new Set(stagePeople.slice(0, 4).map((u) => u.uid));
    return meetPeople.filter((u) => !onStage.has(u.uid)).slice(0, 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetPeople, knownOnline]);
  const liveRoom = popularRooms[0] ?? null;

  const toggleFollow = async (c: Contact) => {
    if (followingUids.has(c.uid)) await unfollowUser(c.uid, profile.uid);
    else await followUser(c, profile.uid);
    setFollows(loadFollows());
  };

  const joinRoom = (room: RoomInfo) => {
    onJoin(room, room.hostUid === profile.uid);
  };

  // Lote sala: "Minha sala" abre a sala de verdade (antes só trocava
  // para a aba Festa). Sem sala ainda, aí sim vai para a Festa criar.
  const openMyRoom = async () => {
    const mine = rooms.find((r) => r.hostUid === profile.uid)
      ?? await fetchMyRoom(profile.uid).catch(() => null);
    if (mine) { onJoin(mine, true); return; }
    onGoFesta();
  };

  /** Matchmaking simples e local: entra numa sala pública com gente. */
  const matchmakingRef = useRef(false);
  const matchmake = async (mode: 'voice' | 'soulmate') => {
    if (matchmakingRef.current) return;
    matchmakingRef.current = true;
    try {
    // Voz: sala com mais gente agora. Combinou com meu pet: a mais
    // compatível. Sala sem senha vem primeiro: matchmake não deve
    // cair num pedido de senha se há sala aberta com gente.
    const openLive = liveRooms.filter((r) => !r.hasPassword);
    const pool = openLive.length > 0 ? openLive : liveRooms;
    const pick =
      mode === 'soulmate'
        ? [...pool].sort((a, b) => compatFor(b, profile) - compatFor(a, profile))[0]
        : [...pool].sort((a, b) => (b.participants ?? 0) - (a.participants ?? 0))[0];
    if (!pick) {
      // Destino real, não clique morto: sem sala com gente, o botão
      // leva para a Festa (o cartão já avisa isso no rótulo).
      setNotice('');
      onGoFesta();
      return;
    }
    // Confere na hora: a sala pode ter fechado/ficado privada/esvaziado
    // desde que a lista carregou.
    const fresh = await fetchRoomByCode(pick.code, profile.uid).catch(() => null);
    if (!fresh || fresh.isPrivate || (isOfficialRoom(fresh) && !isOfficialRoomOpen(fresh)) || (fresh.participants ?? 0) === 0) {
      setNotice('Essa sala acabou de fechar ou esvaziar. Toque de novo para achar outra com gente.');
      setRooms((cur) => cur.filter((r) => r.code !== pick.code));
      window.setTimeout(() => noticeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      return;
    }
    setNotice('');
    joinRoom(fresh);
    } finally {
      matchmakingRef.current = false;
    }
  };

  /* ---------- filtros do globo ---------- */

  const openFilter = () => {
    setDraft(filter);
    setShowCompatInfo(false);
    setShowFilter(true);
  };

  /** Bolhas visíveis: aba define a base; filtro rápido + gênero cortam a mesma base. */
  const onlineUids = useMemo(() => new Set(onlineVisible.map((u) => u.uid)), [onlineVisible]);
  const base = useMemo(
    () => planetBase(tab, onlineVisible, recentVisible),
    [tab, onlineVisible, recentVisible],
  );
  /** Contador de cada chip = quantos aparecem ao tocar nele (com o gênero atual). */
  // Contadores que batem (final 88): sobre a mesma base + gênero,
  // sem o filtro de pet — Todos é a soma da constelação e Mesmo Pet
  // é a contagem do pet da pessoa nela. Tocar num chip limpa o pet,
  // então o resultado é exatamente o número do chip.
  const quickCounts = useMemo(
    () => ({
      all: applyPlanetFilters(base, 'all', filter.gender, onlineUids, profile.petId).length,
      'same-pet': applyPlanetFilters(base, 'same-pet', filter.gender, onlineUids, profile.petId).length,
      online: applyPlanetFilters(base, 'online', filter.gender, onlineUids, profile.petId).length,
    }),
    [base, filter.gender, onlineUids, profile.petId],
  );
  /** Lista filtrada inteira da aba (globo mostra 12; a lista abaixo, todas). */
  const filteredList = useMemo(() => {
    const list = applyPlanetFilters(base, quickFilter, filter.gender, onlineUids, profile.petId).filter((u) => !petFilter || u.petId === petFilter);
    const sorted = [...list];
    if (tab === 'popular') {
      // Movimento real: quem está na sala pública mais cheia primeiro.
      sorted.sort(
        (a, b) =>
          (b.roomCode ? roomParticipants.get(b.roomCode) ?? 0 : 0) -
            (a.roomCode ? roomParticipants.get(a.roomCode) ?? 0 : 0) ||
          compatForUser(b, profile) - compatForUser(a, profile),
      );
    } else if (tab === 'discover' || quickFilter !== 'all') {
      sorted.sort((a, b) => compatForUser(b, profile) - compatForUser(a, profile));
    } else {
      sorted.sort(
        (a, b) => (b.createdAt ?? Number(b.uid)) - (a.createdAt ?? Number(a.uid)),
      );
    }
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, quickFilter, base, onlineUids, filter, profile.petId, roomParticipants, petFilter]);
  const myPet = PETS.find((p) => p.id === profile.petId) ?? null;
  const totallyEmpty = !loading && onlineVisible.length === 0 && recentVisible.length === 0;
  const filteredEmpty = !loading && filteredList.length === 0 && !totallyEmpty;
  /** Sem gente nenhuma e sem sala com gente: o palco vira o estado vazio
   * honesto com saída, e o globo some para não duplicar o vazio. */
  const stageOnlyEmpty = totallyEmpty && popularRooms.length === 0;
  const tabSubtitle = loading
    ? 'Procurando quem está por aqui...'
    : loadError && onlineVisible.length === 0
      ? 'Não consegui conferir quem está online agora'
    : tab === 'popular'
      ? `${popularRooms.length} ${popularRooms.length === 1 ? 'sala com gente agora' : 'salas com gente agora'} · ${onlineVisible.length} online · ${recentVisible.length} ${recentVisible.length === 1 ? 'conta recente' : 'contas recentes'}`
      : tab === 'discover'
        ? `${planetBase('discover', onlineVisible, recentVisible).length} pessoas para conhecer · ${onlineVisible.length} online agora`
        : `${recentVisible.length} ${recentVisible.length === 1 ? 'conta recente' : 'contas recentes'} · ${onlineVisible.length} online agora`;

  return (
    <div className="tab-shell min-h-full pb-28">
      {/* topo */}
      <header className="tab-header">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Pet size={42} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold leading-tight text-paper">Planeta</h1>
            <p className="truncate text-xs text-faint/70">
              {myPet ? `Universo do pet ${myPet.name}` : 'Encontre sua turma ao vivo'}
            </p>
          </div>
          <button
            onClick={() => setShowSearch((v) => !v)}
            data-testid="btn-search"
            aria-label="Buscar usuário por nome ou UID"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
          >
            <Icon name="search" size={19} />
          </button>
          <button
            onClick={openFilter}
            data-testid="btn-filter"
            aria-label="Filtrar usuários"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
          >
            <Icon name="filter" size={19} />
          </button>
        </div>
        {showSearch && (
          <div className="mx-auto max-w-3xl px-4 pb-3">
            <div className="flex items-center gap-2 rounded-full bg-paper/10 px-4 py-2.5 ring-1 ring-paper/20">
              <Icon name="search" size={18} className="shrink-0 text-faint/60" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nome ou UID"
                autoFocus
                enterKeyHint="search"
                className="min-w-0 flex-1 bg-transparent text-sm font-medium text-paper outline-none placeholder:text-faint/50"
                aria-label="Buscar usuário por nome ou UID"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  className="-mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {/* Fatia 6 — resultados da busca: foto, nome e UID; tocar abre o perfil. */}
        {showSearch && searchQuery.trim().length >= 2 && (
          <div className="mb-4 rounded-3xl bg-panel p-3 ring-1 ring-paper/10">
            <p className="px-2 pb-2 pt-1 text-xs font-medium text-faint/60">
              Usuários
            </p>
            {searching ? (
              <p className="px-2 py-4 text-center text-sm text-faint/60">Buscando...</p>
            ) : searchResults.length === 0 ? (
              <p className="px-2 py-4 text-center text-sm text-faint/60">
                Nenhum usuário encontrado para “{searchQuery.trim()}”.
              </p>
            ) : (
              <ul>
                {searchResults.map((c) => (
                  <li key={c.uid}>
                    <button
                      onClick={() => {
                        setSelected(c);
                        setShowSearch(false);
                        setSearchQuery('');
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left active:bg-paper/5"
                    >
                      <AvatarBadge name={c.name} color={c.color} size={44} imageUrl={c.avatarUrl} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 truncate text-sm font-medium text-paper">
                          <span className="min-w-0 truncate">{displayName(c.uid, c.name)}</span>
                          <AdminBadges uid={c.uid} size={13} />
                          <FallouStarIcon until={c.starUntil} size={15} />
                        </span>
                        <span className="block text-xs text-faint/60">UID {c.uid}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {/* Abas da primeira tela (Gabriel, 2026-12-16): Popular /
            Descobrir / Novatos no topo, na primeira dobra. */}
        <div
          className="flex gap-1 rounded-full bg-panel p-1 ring-1 ring-paper/10"
          role="tablist"
          aria-label="Abas do Planeta"
        >
          {PLANET_TABS.map(({ key, label }) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              data-testid={`planet-tab-${key}`}
              onClick={() => setTab(key)}
              className={`fallou-chip min-h-11 flex-1 rounded-full px-2 text-sm font-semibold active:scale-95 ${
                tab === key ? 'fallou-chip-active text-paper' : 'text-faint/70'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-faint/70" role="status">
          {tabSubtitle}
        </p>
        {profileSyncError && (
          <div className="mt-3 rounded-2xl bg-panel2 p-3 ring-1 ring-hotrose/40" role="alert">
            <p className="text-sm leading-relaxed text-paper">{profileSyncError}</p>
            <button
              onClick={() => retryProfileSyncRef.current?.()}
              disabled={profileSyncing}
              className="mt-2 min-h-11 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-paper active:scale-95 disabled:opacity-60"
            >
              {profileSyncing ? 'Sincronizando...' : 'Tentar sincronizar de novo'}
            </button>
          </div>
        )}

        {/* CASA (final 88): o pet recebe, a turma conhecida online
            aparece logo ao abrir; novato sem turma vê gente real
            para conhecer — nunca vazio, nunca conhecido fingido. */}
        <section
          data-testid="planet-stage"
          aria-label={knownOnline.length > 0 ? 'Sua turma online agora' : 'Gente para conhecer agora'}
          className="mt-3"
        >
          {loading ? (
            <div className="planet-hero flex items-center gap-3 rounded-3xl p-4 ring-1 ring-brand/30">
              <Pet size={56} />
              <div>
                <p className="font-bold text-paper">Procurando sua turma...</p>
                <p className="text-sm text-faint/70">Conferindo quem está online agora.</p>
              </div>
            </div>
          ) : stagePeople.length === 0 && !stageHotRoom ? (
            <div className="planet-hero flex flex-col items-center rounded-3xl px-4 py-5 text-center ring-1 ring-brand/30">
              <Pet size={64} />
              <p className="mt-2 font-bold text-paper">
                {loadError ? 'Não consegui carregar o Planeta' : 'Ainda não tem gente por aqui'}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-faint/70">
                {loadError
                  ? 'Parece falha de rede — não dá para afirmar que não há ninguém. Confira a internet e volte a esta aba.'
                  : 'Quando alguém entrar, aparece aqui em casa. Abra sua sala e seja a primeira pessoa da casa.'}
              </p>
              <div className="mt-4 grid w-full grid-cols-2 gap-3">
                <button
                  onClick={onGoFesta}
                  className="min-h-11 rounded-2xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                >
                  Abrir minha sala
                </button>
                {tab !== 'newcomer' ? (
                  <button
                    onClick={() => setTab('newcomer')}
                    className="min-h-11 rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                  >
                    Ver Novatos
                  </button>
                ) : (
                  <button
                    onClick={onGoGames}
                    className="min-h-11 rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                  >
                    Ver Games
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="planet-hero flex items-center gap-3 rounded-3xl p-4 ring-1 ring-brand/30">
                <span className="shrink-0 rounded-full ring-2 ring-brand/60">
                  <Pet size={64} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="inline-block rounded-2xl rounded-bl-sm bg-paper/10 px-3 py-1.5 text-[13px] font-medium leading-snug text-paper ring-1 ring-paper/15">
                    {knownOnline.length > 0
                      ? 'Sua turma já chegou. Entra, a casa é sua.'
                      : hasAnyKnown
                        ? 'Sua turma está descansando. Vamos conhecer gente?'
                        : 'Bem-vindo à casa nova! Eu te apresento.'}
                  </p>
                  <h2 className="mt-2 text-lg font-bold leading-tight text-paper">
                    {knownOnline.length > 0
                      ? 'Sua turma em casa'
                      : hasAnyKnown
                        ? 'Nenhum conhecido online'
                        : 'Vamos conhecer gente?'}
                  </h2>
                  <p className="mt-1 flex items-center gap-1.5 text-[13px] text-faint/85">
                    {onlineVisible.length > 0 && (
                      <span className="fallou-online-dot h-2.5 w-2.5 shrink-0 rounded-full bg-neonemerald" aria-hidden="true" />
                    )}
                    {knownOnline.length > 0
                      ? `${knownOnline.length} ${knownOnline.length === 1 ? 'conhecido online' : 'conhecidos online'} · ${onlineVisible.length} no Fallou agora`
                      : onlineVisible.length > 0
                        ? `${onlineVisible.length} online · sua turma começa no Seguir`
                        : `${stagePeople.length} ${stagePeople.length === 1 ? 'pessoa' : 'pessoas'} para conhecer · sua turma começa no Seguir`}
                  </p>
                </div>
              </div>

              {stagePeople.length > 0 && (
                <>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <h3 className="text-base font-bold text-paper">
                      {knownOnline.length > 0
                        ? 'Conhecidos online'
                        : stagePeople.some((u) => onlineUids.has(u.uid))
                          ? 'Gente online para conhecer'
                          : 'Gente para conhecer'}
                    </h3>
                    <button
                      data-testid="stage-see-all"
                      onClick={() => {
                        setTab('discover');
                        setQuickFilter('all');
                        setPetFilter(null);
                        window.setTimeout(
                          () => peopleListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                          60,
                        );
                      }}
                      className="min-h-11 shrink-0 rounded-full px-2 text-sm font-semibold text-[#c4b5fd] active:scale-95"
                    >
                      Ver todos
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {stagePeople.slice(0, 4).map((u) => {
                      const pet = PETS.find((x) => x.id === u.petId) ?? null;
                      const isOnline = onlineUids.has(u.uid);
                      const where = u.roomName
                        ? u.roomName
                        : isOnline
                          ? 'no Planeta'
                          : (newcomerWhen(u.createdAt) ?? (pet ? `pet ${pet.name}` : 'no Fallou'));
                      return (
                        <button
                          key={u.uid}
                          data-testid={`stage-person-${u.uid}`}
                          onClick={() => setSelected(u)}
                          aria-label={`Ver perfil de ${u.name}, ${where}${isOnline ? ', online agora' : ''}`}
                          className="flex min-h-11 min-w-0 flex-col items-center gap-1 active:scale-95"
                        >
                          <span
                            className="relative block rounded-full"
                            style={{
                              boxShadow: pet
                                ? `0 0 0 2px ${pet.color}99, 0 0 18px ${pet.color}44`
                                : '0 0 0 2px rgba(238,241,246,0.18)',
                            }}
                          >
                            <AvatarBadge name={u.name} color={u.color} size={58} imageUrl={u.avatarUrl} frameId={u.frameId} ownerUid={u.uid} />
                            {isOnline && (
                              <span
                                className="fallou-online-dot absolute -bottom-0.5 -left-0.5 h-[18px] w-[18px] rounded-full bg-neonemerald ring-[3px] ring-[#131924]"
                                aria-hidden="true"
                              />
                            )}
                            {u.petId && (
                              <span className="absolute -bottom-1 -right-1" aria-hidden="true">
                                <Pet size={24} petId={u.petDisplayId ?? u.petId} accessoryIds={u.petEquipped ?? []} aura={u.petAura ? PET_AURAS[u.petAura] : undefined} />
                              </span>
                            )}
                          </span>
                          <span className="flex w-full items-center justify-center gap-0.5 text-[13px] font-semibold leading-tight text-paper">
                            <span className="min-w-0 truncate">{displayName(u.uid, u.name)}</span>
                            <AdminBadges uid={u.uid} size={11} />
                          </span>
                          <span className="w-full truncate text-center text-[11px] leading-tight text-faint/80">
                            {where}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {stagePeople.length > 4 && (
                    <p className="mt-2 text-center text-xs text-faint/70">
                      +{stagePeople.length - 4} {knownOnline.length > 0 ? 'conhecidos online' : 'pessoas para conhecer'} na lista abaixo
                    </p>
                  )}
                </>
              )}

              {stageHotRoom ? (
                <div className="planet-cta-row mt-4">
                  <button
                    data-testid="stage-join"
                    onClick={() => joinRoom(stageHotRoom)}
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-brand px-3 py-3 text-sm font-bold leading-snug text-paper active:scale-[0.98]"
                  >
                    <Icon name="mic" size={18} />
                    <span className="min-w-0">
                      {stageHotPerson
                        ? `Entrar junto com ${displayName(stageHotPerson.uid, stageHotPerson.name)}`
                        : `Entrar na sala ${stageHotRoom.name}`}
                      {` · ${stageHotRoom.participants ?? 0} falando`}
                      {stageHotRoom.hasPassword ? ' · com senha' : ''}
                    </span>
                  </button>
                  <button
                    onClick={() => void openMyRoom()}
                    data-testid="planet-my-room"
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-panel2 px-3 py-3 text-sm font-semibold text-paper ring-1 ring-paper/15 active:scale-95"
                  >
                    <Icon name="home" size={17} />
                    Minha sala
                  </button>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    onClick={() => void openMyRoom()}
                    data-testid="planet-my-room"
                    className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-brand px-3 py-3 text-sm font-bold text-paper active:scale-[0.98]"
                  >
                    <Icon name="home" size={17} />
                    Abrir minha sala
                  </button>
                  <button
                    onClick={() => setTab(tab === 'popular' ? 'newcomer' : 'popular')}
                    className="min-h-[52px] rounded-2xl bg-panel2 px-3 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                  >
                    {tab === 'popular' ? 'Ver Novatos' : 'Ver o Popular'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Combinam com seu pet (final 88): sugestão calculada neste
            aparelho, teto 82. Entrar junto só em sala pública real
            onde a pessoa está; senão Seguir real. */}
        {!loading && combinamPeople.length > 0 && (
          <section className="mt-5" aria-label="Combinam com seu pet" data-testid="planet-combinam">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-paper">Combinam com seu pet</h2>
              <button
                data-testid="compat-how"
                aria-expanded={showCompatExplain}
                onClick={() => setShowCompatExplain((v) => !v)}
                className="min-h-11 shrink-0 rounded-full px-2 text-sm font-semibold text-[#c4b5fd] active:scale-95"
              >
                Como calculamos?
              </button>
            </div>
            {showCompatExplain && (
              <p className="mt-1 rounded-2xl bg-panel p-3 text-xs leading-relaxed text-faint/80 ring-1 ring-paper/10">
                A % é uma sugestão calculada neste aparelho: começa em 30 e soma idioma,
                interesse em comum e vibe (15 cada), mais o bônus do pet — com teto de 82%.
                Não é um dado do outro usuário nem medida real de afinidade.
              </p>
            )}
            <ul className="mt-2 space-y-2">
              {combinamPeople.map((u) => {
                const pet = PETS.find((x) => x.id === u.petId) ?? null;
                const isOnline = onlineUids.has(u.uid);
                const room = u.roomCode
                  ? publicRooms.find((r) => r.code === u.roomCode) ?? null
                  : null;
                const following = followingUids.has(u.uid);
                const sub = [
                  pet ? `Pet ${pet.name}` : null,
                  u.roomName
                    ? `sala ${u.roomName}`
                    : u.vibe
                      ? u.vibe.toLowerCase()
                      : isOnline
                        ? 'online no Planeta'
                        : newcomerWhen(u.createdAt),
                ].filter(Boolean).join(' · ');
                return (
                  <li key={u.uid} className="tab-card flex items-center gap-3 rounded-3xl p-3 ring-1 ring-paper/10">
                    <button
                      onClick={() => setSelected(u)}
                      aria-label={`Ver perfil de ${u.name}`}
                      className="relative shrink-0 rounded-full active:scale-95"
                    >
                      <AvatarBadge name={u.name} color={u.color} size={50} imageUrl={u.avatarUrl} frameId={u.frameId} ownerUid={u.uid} />
                      {isOnline && (
                        <span className="fallou-online-dot absolute -bottom-0.5 -left-0.5 h-4 w-4 rounded-full bg-neonemerald ring-[3px] ring-[#131924]" aria-hidden="true" />
                      )}
                      {u.petId && (
                        <span className="absolute -bottom-1 -right-1" aria-hidden="true">
                          <Pet size={24} petId={u.petDisplayId ?? u.petId} accessoryIds={u.petEquipped ?? []} aura={u.petAura ? PET_AURAS[u.petAura] : undefined} />
                        </span>
                      )}
                    </button>
                    <button onClick={() => setSelected(u)} className="min-h-11 min-w-0 flex-1 text-left">
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate text-sm font-bold text-paper">{displayName(u.uid, u.name)}</span>
                        <AdminBadges uid={u.uid} size={12} />
                        <span className="planet-compat-chip shrink-0">{compatForUser(u, profile)}% compatível</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-faint/80">{sub}</span>
                    </button>
                    {room ? (
                      <button
                        data-testid={`combinam-join-${u.uid}`}
                        onClick={() => joinRoom(room)}
                        className="min-h-11 shrink-0 rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-paper active:scale-95"
                      >
                        Entrar junto
                      </button>
                    ) : (
                      <button
                        data-testid={`combinam-follow-${u.uid}`}
                        aria-pressed={following}
                        onClick={() => void toggleFollow(u)}
                        className={`min-h-11 shrink-0 rounded-full px-4 py-2.5 text-sm font-semibold ring-1 active:scale-95 ${
                          following
                            ? 'bg-paper/10 text-mist ring-paper/20'
                            : 'bg-panel2 text-paper ring-brand/50'
                        }`}
                      >
                        {following ? 'Seguindo' : 'Seguir'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Sala viva (final 88): a pública mais movimentada agora.
            Sem sala com gente, a faixa não entra. */}
        {!loading && liveRoom && (
          <div className="planet-live-strip mt-3 flex items-center gap-3 rounded-3xl p-3.5" data-testid="planet-live-room">
            <span className="fallou-eq shrink-0" aria-hidden="true">
              {[12, 20, 9, 24, 14].map((h, i) => <span key={i} style={{ height: h }} />)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold text-paper">Sala {liveRoom.name}</p>
              <p className="mt-0.5 truncate text-xs text-faint/80">
                {liveRoom.participants ?? 0} falando agora · pública{liveRoom.hasPassword ? ', com senha' : ', sem senha'}
              </p>
            </div>
            <button
              data-testid="live-room-join"
              onClick={() => joinRoom(liveRoom)}
              className="min-h-11 shrink-0 rounded-full px-3 text-sm font-bold text-voicecyan active:scale-95"
            >
              Entrar
            </button>
          </div>
        )}

        {/* filtros rápidos do Fallou 2026: todos, mesmo pet e online */}
        {!stageOnlyEmpty && (
        <>
        <div className="mb-3 mt-4 flex gap-2 pb-1" aria-label="Filtros rápidos do Planeta">
          {(
            [
              ['all', 'Todos', null],
              ['same-pet', 'Mesmo Pet', 'paw'],
              ['online', 'Online', null],
            ] as const
          ).map(([key, label, icon]) => {
            const active = quickFilter === key;
            const count = quickCounts[key];
            return (
              <button
                key={key}
                data-testid={`planet-quick-${key}`}
                onClick={() => { setQuickFilter(key); setPetFilter(null); }}
                aria-pressed={active}
                className={`fallou-chip flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 py-2.5 text-[13px] font-medium ring-1 active:scale-95 ${
                  active
                    ? 'fallou-chip-active text-paper ring-brand/60'
                    : 'bg-panel text-mist ring-paper/15'
                }`}
              >
                {icon ? <Icon name={icon} size={17} /> : null}
                {key === 'online' && (
                  <span className="fallou-online-dot h-2.5 w-2.5 rounded-full bg-neonemerald" aria-hidden="true" />
                )}
                {label}
                {count !== null && (
                  <span className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none ${active ? 'bg-paper/20 text-paper' : 'bg-paper/10 text-faint'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Constelação dos 6 pets oficiais numa fileira só (final 88):
            tocar filtra a lista; contagem real da base da aba +
            gênero, somando o chip Todos. Pet com zero continua
            tocável e mostra o vazio explicado — sem botão morto. */}
        <section aria-label="Constelação dos seis pets" data-testid="planet-constellation" className="rounded-3xl bg-panel p-3.5 ring-1 ring-paper/10">
          <div className="flex items-center justify-between gap-3">
            <h2 className="min-w-0 text-[15px] font-bold text-paper">
              Constelação dos pets <span className="text-xs font-medium text-faint/70">· toque para filtrar</span>
            </h2>
            {petFilter && (
              <button onClick={() => setPetFilter(null)} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 text-xs font-semibold text-paper ring-1 ring-paper/20 active:scale-95">Limpar pet</button>
            )}
          </div>
          <div className="planet-constellation-grid mt-2">
            {PETS.map((pet) => {
              const count = applyPlanetFilters(base, 'all', filter.gender, onlineUids, profile.petId).filter((u) => u.petId === pet.id).length;
              const active = petFilter === pet.id;
              return (
                <button key={pet.id} data-testid={`constellation-pet-${pet.id}`} aria-pressed={active}
                  aria-label={`Filtrar pelo pet ${pet.name}: ${count} ${count === 1 ? 'pessoa' : 'pessoas'} nesta aba`}
                  onClick={() => { setPetFilter(active ? null : pet.id); setQuickFilter('all'); }}
                  className={`flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-0.5 py-2 ring-1 active:scale-95 ${active ? 'bg-brand/25 ring-brand/60' : 'bg-panel2 ring-paper/10'}`}
                  style={{ boxShadow: `inset 0 0 0 1px ${pet.color}33` }}>
                  <Pet size={32} petId={pet.id} />
                  <span className="w-full truncate text-center text-[10px] font-semibold leading-tight text-paper">{pet.name}</span>
                  <span className="text-[11px] leading-tight text-faint/80">{count}</span>
                </button>
              );
            })}
          </div>
          {loading ? (
            <p className="py-4 text-center text-sm text-faint/60">Procurando sua turma...</p>
          ) : filteredEmpty ? (
            <div className="flex flex-col items-center px-2 py-4 text-center">
              <p className="font-medium text-paper">Constelação apagada neste filtro</p>
              <p className="mt-1 text-sm text-faint/60">Ninguém passa nesse filtro agora. Limpe para ver todo mundo.</p>
              <button onClick={() => { setQuickFilter('all'); setFilter(DEFAULT_FILTER); setPetFilter(null); setTab('discover'); }} className="mt-3 min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95">Limpar filtros e ver todos</button>
            </div>
          ) : null}
        </section>

        {/* Abaixo da dobra (final 88): salas do Popular, públicas
            com gente agora, mais movimentadas primeiro. */}
        {(popularRooms.length > 0 || tab === 'popular') && (
          <section className="mt-5" aria-label="Salas movimentadas agora" data-testid="planet-popular-rooms">
            <h2 className="text-base font-bold text-paper">Salas do Popular</h2>
            {loading && rooms.length === 0 ? (
              <RoomCardSkeleton cards={3} variant="compact" />
            ) : popularRooms.length === 0 ? (
              <div className="tab-card mt-2 rounded-3xl p-4 text-center ring-1 ring-paper/10">
                <p className="font-medium text-paper">Nenhuma sala movimentada agora</p>
                <p className="mt-1 text-sm text-faint/70">
                  Quando uma sala pública tiver gente falando, ela aparece aqui.
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    onClick={onGoFesta}
                    className="min-h-11 rounded-2xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                  >
                    Abrir minha sala
                  </button>
                  <button
                    onClick={() => setTab('newcomer')}
                    className="min-h-11 rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                  >
                    Ver Novatos
                  </button>
                </div>
              </div>
            ) : (
              <>
                <ul className="mt-2 space-y-2">
                  {popularRooms.slice(0, 5).map((room) => (
                    <li key={room.code} className="tab-card flex items-center gap-3 rounded-3xl p-3 ring-1 ring-paper/10">
                      <RoomCover
                        coverUrl={room.coverUrl}
                        name={room.name}
                        color={room.color}
                        className="h-12 w-12 shrink-0 rounded-2xl text-lg"
                        thumbWidth={192}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate font-semibold text-paper">
                          <span className="min-w-0 truncate">{room.name}</span>
                          {room.hasPassword && (
                            <span className="flex shrink-0 items-center gap-1 rounded-full bg-paper/10 px-2 py-0.5 text-[11px] font-semibold text-mist ring-1 ring-paper/15">
                              <Icon name="lock" size={11} /> com senha
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-faint/80">
                          <span className="fallou-online-dot h-2 w-2 shrink-0 rounded-full bg-neonemerald" aria-hidden="true" />
                          {room.participants ?? 0} falando · dono {room.hostName}
                        </p>
                      </div>
                      <button
                        data-testid={`popular-join-${room.code}`}
                        onClick={() => joinRoom(room)}
                        className="min-h-11 shrink-0 rounded-full bg-brand px-4 py-2.5 text-sm font-semibold text-paper active:scale-95"
                      >
                        Entrar
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  onClick={onGoFesta}
                  className="mt-2 flex min-h-11 w-full items-center justify-center gap-1 rounded-2xl bg-panel py-3 text-sm font-medium text-mist ring-1 ring-paper/10 active:scale-[0.98]"
                >
                  Ver todas as salas
                  <Icon name="arrowRight" size={16} />
                </button>
              </>
            )}
          </section>
        )}

        {/* Lista completa da aba: todas as pessoas do filtro. Seguir
            guarda a pessoa na sua turma; Entrar junto só aparece para
            sala pública real onde ela está agora. */}
        {!loading && filteredList.length > 0 && (
          <section ref={peopleListRef} className="mt-5 scroll-mt-4" aria-label="Pessoas desta aba" data-testid="planet-people-list">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-base font-bold text-paper">Lista completa</h2>
              <span className="shrink-0 text-xs text-faint/70">
                {filteredList.length} {filteredList.length === 1 ? 'pessoa' : 'pessoas'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-faint/60">
              {tab === 'newcomer'
                ? 'Novatos recentes: as contas mais novas do app. Seguir guarda a pessoa na sua turma do palco.'
                : tab === 'popular'
                  ? 'Quem está por aqui agora. Seguir guarda a pessoa na sua turma do palco; a % é sugestão calculada neste aparelho (teto 82).'
                  : 'Pessoas para conhecer. Seguir guarda a pessoa na sua turma do palco; a % é sugestão calculada neste aparelho (teto 82).'}
            </p>
            <ul className="mt-3 space-y-2">
              {(showAllPeople ? filteredList : filteredList.slice(0, 20)).map((u) => {
                const pet = PETS.find((p) => p.id === u.petId) ?? null;
                const isOnline = onlineUids.has(u.uid);
                const room = u.roomCode
                  ? publicRooms.find((r) => r.code === u.roomCode) ?? null
                  : null;
                const following = followingUids.has(u.uid);
                const sub = u.roomName
                  ? `na ${u.roomName}`
                  : isOnline
                    ? 'online no Planeta'
                    : (newcomerWhen(u.createdAt) ?? 'no Fallou');
                return (
                  <li key={u.uid} className="tab-card flex items-center gap-3 rounded-3xl p-3 ring-1 ring-paper/10">
                    <button
                      onClick={() => setSelected(u)}
                      aria-label={`Ver perfil de ${u.name}`}
                      className="relative shrink-0 rounded-full active:scale-95"
                    >
                      <AvatarBadge name={u.name} color={u.color} size={46} imageUrl={u.avatarUrl} frameId={u.frameId} ownerUid={u.uid} />
                      {isOnline && (
                        <span className="fallou-online-dot absolute -bottom-0.5 -left-0.5 h-4 w-4 rounded-full bg-neonemerald ring-[3px] ring-[#131924]" aria-hidden="true" />
                      )}
                    </button>
                    <button data-testid={`constellation-person-${u.uid}`} onClick={() => setSelected(u)} className="min-h-11 min-w-0 flex-1 text-left">
                      <span className="flex items-center gap-1 truncate text-sm font-semibold text-paper">
                        <span className="min-w-0 truncate">{displayName(u.uid, u.name)}</span>
                        <AdminBadges uid={u.uid} size={12} />
                        <FallouStarIcon until={u.starUntil} size={14} />
                        {tab !== 'newcomer' && (
                          <span className="planet-compat-chip shrink-0">{compatForUser(u, profile)}% compatível</span>
                        )}
                        {knownUids.has(u.uid) && (
                          <span className="shrink-0 rounded-full bg-brand/25 px-2 py-0.5 text-[10px] font-semibold text-[#c4b5fd] ring-1 ring-brand/40">
                            sua turma
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-faint/80">
                        {sub}
                        {pet ? ` · pet ${pet.name}` : ''}
                      </span>
                    </button>
                    {room && (
                      <button
                        data-testid={`person-join-${u.uid}`}
                        onClick={() => joinRoom(room)}
                        className="min-h-11 shrink-0 rounded-full bg-brand px-3 py-2 text-xs font-semibold text-paper active:scale-95"
                      >
                        Entrar junto
                      </button>
                    )}
                    <button
                      data-testid={`person-follow-${u.uid}`}
                      aria-pressed={following}
                      onClick={() => void toggleFollow(u)}
                      className={`min-h-11 shrink-0 rounded-full px-3 py-2 text-xs font-semibold ring-1 active:scale-95 ${
                        following
                          ? 'bg-paper/10 text-mist ring-paper/20'
                          : 'bg-panel2 text-paper ring-brand/50'
                      }`}
                    >
                      {following ? 'Seguindo' : 'Seguir'}
                    </button>
                  </li>
                );
              })}
            </ul>
            {filteredList.length > 20 && (
              <div className="mt-2 text-center">
                <p className="text-xs text-faint/60" data-testid="planet-hidden-count">
                  Mostrando {showAllPeople ? filteredList.length : 20} de {filteredList.length} pessoas neste filtro.
                </p>
                <button
                  onClick={() => setShowAllPeople((v) => !v)}
                  data-testid="planet-show-all-people"
                  aria-expanded={showAllPeople}
                  className="mt-1 min-h-11 rounded-full bg-paper/10 px-4 py-2 text-xs font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
                >
                  {showAllPeople ? 'Mostrar menos' : 'Ver todas as pessoas'}
                </button>
              </div>
            )}
          </section>
        )}
        </>
        )}

        {/* cartões de matchmaking */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            onClick={() => void matchmake('voice')}
            className="tab-card rounded-3xl p-4 text-left active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-voicecyan/15 text-voicecyan ring-1 ring-voicecyan/25">
              <Icon name="paw" size={22} />
            </span>
            <span className="mt-3 block text-base font-semibold text-paper">Meu pet me leva</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Entrar numa sala pública aberta
            </span>
            <span className="mt-3 block text-xs font-medium text-mist">
              {liveRooms.length === 0
                ? 'Nenhuma sala com gente agora'
                : `${liveRooms.length} ${liveRooms.length === 1 ? 'sala com gente agora' : 'salas com gente agora'}`}
            </span>
            <span className="mt-2 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">
              {liveRooms.length === 0 ? 'Ver salas na Festa' : 'Iniciar'}
            </span>
          </button>
          <button
            onClick={() => void matchmake('soulmate')}
            className="tab-card rounded-3xl p-4 text-left active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-hotrose/15 ring-1 ring-hotrose/25">
              <GiftIcon icon="heart" color="#ec4899" size={24} />
            </span>
            <span className="mt-3 block text-base font-semibold text-paper">Combinou com meu pet</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Fale com a sala mais compatível com você
            </span>
            <span className="mt-3 block text-xs font-medium text-mist">
              {liveRooms.length === 0
                ? 'Nenhuma sala com gente agora'
                : compatRooms === 0
                  ? 'Sala mais próxima do seu pet'
                  : `${compatRooms} ${compatRooms === 1 ? 'sala compatível' : 'salas compatíveis'}`}
            </span>
            <span className="mt-2 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">
              {liveRooms.length === 0 ? 'Ver salas na Festa' : 'Iniciar'}
            </span>
          </button>
        </div>
        {notice && (
          <div ref={noticeRef} className="mt-4 rounded-2xl bg-panel2 p-4 ring-1 ring-paper/15" role="alert">
            <p className="text-sm leading-relaxed text-paper">{notice}</p>
            <button
              onClick={onGoFesta}
              className="mt-3 min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
            >
              Ir para a Festa
            </button>
          </div>
        )}
        <button
          onClick={onGoFesta}
          className="tab-card mt-3 flex w-full items-center gap-3 rounded-3xl p-4 text-left active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="users" size={22} />
          </span>
          <span className="flex-1">
            <span className="block text-base font-semibold text-paper">Sala de Voz</span>
            <span className="block text-xs text-faint/70">Ver todas as salas e criar a sua</span>
          </span>
          <span className="shrink-0 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">Ver salas</span>
        </button>

        {/* Games */}
        <button
          onClick={onGoGames}
          className="tab-card mt-3 flex w-full items-center gap-3 rounded-3xl p-4 text-left active:scale-[0.99]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper/10 text-mist">
            <Icon name="dice" size={22} />
          </span>
          <span className="flex-1">
            <span className="block text-base font-semibold text-paper">Games</span>
            <span className="block text-xs text-faint/70">Salas de Jogos e Cinema com gente agora</span>
          </span>
          <span className="rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">Ver salas</span>
        </button>

        <p className="mt-8 text-center text-xs leading-relaxed text-faint/40">
          Fallou Chat Voice • Entre como ouvinte, suba ao palco quando quiser e encontre sua turma ao vivo.
        </p>
      </main>

      {/* folha de filtros */}
      {showFilter && (
        <div className="fixed inset-0 z-50">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={() => setShowFilter(false)}
            aria-hidden="true"
          />
          <div
            data-testid="filter-sheet"
            className="absolute bottom-0 left-0 right-0 mx-auto max-h-[85dvh] max-w-3xl overflow-y-auto overscroll-contain rounded-t-3xl bg-panel px-5 pb-8 pt-4 animate-pop-in"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-paper">Filtrar usuário(a)</h2>
              <button
                onClick={() => setShowFilter(false)}
                aria-label="Fechar filtros"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <p className="mt-5 text-sm font-medium text-faint/80">Tipos de filtro</p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                data-testid="filter-compat-info"
                aria-expanded={showCompatInfo}
                onClick={() => setShowCompatInfo((v) => !v)}
                className="flex flex-1 items-center justify-center gap-2 rounded-full bg-paper/15 px-4 py-3 text-sm font-medium text-paper ring-1 ring-paper/40 active:scale-95"
              >
                <Icon name="heart" size={16} />
                Compatibilidade
              </button>
            </div>
            {showCompatInfo && (
              <p className="mt-2 text-xs leading-relaxed text-faint/60">
                A % em cada pessoa é uma sugestão calculada neste aparelho a partir de idioma,
                interesses, vibe e pet — não é um dado do outro usuário.
              </p>
            )}

            <p className="mt-5 text-sm font-medium text-faint/80">Gênero</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(
                [
                  ['todos', 'Todos', 'users'],
                  ['masculino', 'Homem', 'user'],
                  ['feminino', 'Mulher', 'user'],
                ] as const
              ).map(([value, label, icon]) => (
                <button
                  key={value}
                  onClick={() => setDraft((d) => ({ ...d, gender: value as GenderFilter }))}
                  data-testid={`filter-gender-${value}`}
                  className={`flex flex-col items-center gap-2 rounded-2xl px-2 py-4 ring-1 active:scale-95 ${
                    draft.gender === value
                      ? 'bg-paper/15 text-paper ring-paper/40'
                      : 'bg-panel2 text-mist ring-paper/10'
                  }`}
                >
                  <Icon name={icon} size={22} />
                  <span className="text-sm font-medium">{label}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-faint/60">
              Quem escolheu “Não binário” ou “Prefiro não dizer” — ou não informou o gênero —
              aparece só em “Todos”.
            </p>

            <p className="mt-4 text-center text-sm text-faint/70" role="status">
              {applyPlanetFilters(base, quickFilter, draft.gender, onlineUids, profile.petId).filter((u) => !petFilter || u.petId === petFilter).length}{' '}
              {applyPlanetFilters(base, quickFilter, draft.gender, onlineUids, profile.petId).filter((u) => !petFilter || u.petId === petFilter).length === 1
                ? 'pessoa passa nesse filtro'
                : 'pessoas passam nesse filtro'}
            </p>
            <button
              onClick={() => {
                setFilter(draft);
                setShowFilter(false);
              }}
              data-testid="filter-apply"
              className="mt-6 w-full rounded-2xl bg-brand py-3.5 text-sm font-semibold text-paper active:scale-95"
            >
              Concluído
            </button>
          </div>
        </div>
      )}

      {selected && (
        <Suspense
          fallback={
            <div role="status" aria-live="polite" className="fixed inset-0 z-[65] flex flex-col items-center justify-center gap-3 bg-ink/70 px-6 text-center">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-paper/20 border-t-paper" aria-hidden="true" />
              <p className="text-sm font-medium text-paper">Abrindo o perfil…</p>
            </div>
          }
        >
        <UserProfile
          contact={selected}
          me={profile}
          onBack={() => setSelected(null)}
          onFollowChange={() => setFollows(loadFollows())}
          onBlockChange={() => setBlockedTick((t) => t + 1)}
          onJoinRoom={(room) => onJoin(room, room.hostUid === profile.uid)}
        />
        </Suspense>
      )}

    </div>
  );
}
