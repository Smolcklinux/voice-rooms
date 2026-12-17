import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../lib/useToast';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { Profile, RoomInfo } from '../lib/types';
import { fetchRoomByCode, fetchRooms } from '../lib/roomsApi';
import { listOnlineUsers, listRecentProfiles } from '../lib/db';
import {
  followUser,
  listKnownContacts,
  loadBlockedUids,
  loadFollows,
  recordCloudContact,
  refreshBlockedFromCloud,
  refreshFollowsFromCloud,
  searchUsers,
  unfollowUser,
  type Contact,
  type FollowState,
} from '../lib/social';
import { PETS, petCompatBonus } from '../lib/personality';
import { displayName } from '../lib/remarks';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import { AdminBadges } from './AdminBadge';
import { FallouStarIcon } from './InvitePanel';
import Pet, { PET_AURAS } from './Pet';
import { RoomCover } from './RoomCover';
// Perf: perfil de outro usuário só carrega ao tocar numa pessoa.
const UserProfile = lazy(() => import('./UserProfile'));

/**
 * Tela Planeta — primeira tela do app (pedido do Gabriel, 2026-12-16):
 * abas Popular / Descobrir / Novatos no topo, na primeira dobra, e logo
 * abaixo o PALCO: quem tem turma abre vendo gente conhecida online
 * (amigos/seguindo reais) com "Entrar junto" na sala pública dela;
 * quem não tem conhecido online (ou é novato) vê gente e salas reais
 * para conhecer — a tela nunca abre vazia nem inventa pessoa.
 * Modelo aprovado: fallou-motion/primeira-tela-apk/rodada2-palco/
 * 2-palco-vivo/refinado2 (palco vivo). Marca, nome e textos do Fallou.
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

interface Orbit {
  radius: number; // fração da metade da largura do globo
  speed: number; // radianos por segundo (todos no mesmo sentido)
  phase: number; // ângulo inicial (radianos)
  size: number; // px do avatar
}

/**
 * Órbitas em 3 anéis bem separados, bolhas igualmente espaçadas em cada
 * anel e todas girando no mesmo sentido — ninguém passa por cima de
 * ninguém (antes cada bolha tinha velocidade/sentido próprios e elas se
 * cruzavam). Arrastar o dedo gira o planeta inteiro (rotação extra).
 */
function orbitsFor(count: number): Orbit[] {
  const rings = [
    { radius: 0.36, size: 44 },
    { radius: 0.54, size: 50 },
    { radius: 0.72, size: 56 },
  ];
  // Mesma velocidade para todos e ângulos igualmente divididos no círculo
  // inteiro: a distância entre as bolhas nunca muda, então nome/selo de
  // uma nunca cobre o da outra, nem depois de minutos girando.
  return Array.from({ length: count }, (_, i) => {
    const ring = rings[i % rings.length];
    return {
      radius: ring.radius,
      speed: 0.045,
      phase: (i / Math.max(count, 1)) * Math.PI * 2,
      size: ring.size,
    };
  });
}

/** Estrelas do céu: posições determinísticas (semente fixa). */
function starField(count: number): { left: string; top: string; size: number; opacity: number }[] {
  let seed = 42;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => ({
    left: `${(rnd() * 100).toFixed(1)}%`,
    top: `${(rnd() * 100).toFixed(1)}%`,
    size: rnd() < 0.85 ? 1 : 2,
    opacity: 0.25 + rnd() * 0.55,
  }));
}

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
  return Math.min(92, 30 + matches * 15 + petBonus);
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
  if (tab === 'popular') return online;
  const seen = new Set(online.map((u) => u.uid));
  return [...online, ...recent.filter((u) => !seen.has(u.uid))];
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
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [online, setOnline] = useState<Contact[]>([]);
  const [recent, setRecent] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  // Descobrir é a aba de abertura: o palco acima dela já mostra a turma
  // conhecida online; a aba ajuda quem chegou a encontrar gente nova.
  const [tab, setTab] = useState<PlanetTab>('discover');
  const [follows, setFollows] = useState<FollowState>(() => loadFollows());
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [filter, setFilter] = useState<FilterState>(DEFAULT_FILTER);
  const [showFilter, setShowFilter] = useState(false);
  // Folha de filtros aberta é camada; o filtro em si não empilha.
  useBackClose(showFilter, () => setShowFilter(false), BACK_PRIORITY.sheet, 'filtros-planeta');
  const [draft, setDraft] = useState<FilterState>(DEFAULT_FILTER);
  // S19 (lote 5): "Compatibilidade" explica o que é, em vez de span morto.
  const [showCompatInfo, setShowCompatInfo] = useState(false);
  // Fatia 6 — busca de usuário por nome ou UID (lupa no topo).
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Contact[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [notice, setNotice] = useState('');
  // Falha de rede ≠ planeta vazio: sem isto o catch mostrava "Ninguém por aqui" offline (S11).
  const [loadError, setLoadError] = useState(false);
  const [toast] = useToast();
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

  const globeRef = useRef<HTMLDivElement>(null);
  const bubbleRefs = useRef<(HTMLButtonElement | null)[]>([]);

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
      const allRooms = await fetchRooms();
      if (!alive) return;
      setRooms(allRooms);

      // Quem está online: só a nuvem sabe (presença recente no app). Sem nuvem, ninguém é inventado como online — dono de
      // sala local não conta online para sempre.
      const cloudOnline = await listOnlineUsers();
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
      const cloudRecent = await listRecentProfiles();
      if (!alive) return;
      if (cloudOnline && cloudRecent) setLoadError(false);
      if (cloudRecent) {
        const mine = cloudRecent.filter((c) => c.uid !== profile.uid);
        for (const c of mine) recordCloudContact(c);
        setRecent(mine);
      } else if (!silent) {
        setRecent(listKnownContacts().filter((c) => c.uid !== profile.uid));
      }
     } catch {
      // Falha de rede NÃO é "ninguém por aqui": marca o erro para o
      // vazio dizer que não conseguiu carregar (S11).
      if (alive && !silent) setLoadError(true);
     } finally {
      if (alive && !silent) setLoading(false);
     }
    };
    void load();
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
  const publicRooms = rooms.filter((r) => !r.isPrivate && !blockedUids.has(r.hostUid ?? ''));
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

  const toggleFollow = async (c: Contact) => {
    if (followingUids.has(c.uid)) await unfollowUser(c.uid, profile.uid);
    else await followUser(c, profile.uid);
    setFollows(loadFollows());
  };

  const joinRoom = (room: RoomInfo) => {
    onJoin(room, room.hostUid === profile.uid);
  };

  /** Matchmaking simples e local: entra numa sala pública com gente. */
  const matchmakingRef = useRef(false);
  const matchmake = async (mode: 'voice' | 'soulmate') => {
    if (matchmakingRef.current) return;
    matchmakingRef.current = true;
    try {
    // Voz: sala com mais gente agora. Alma gêmea: a mais compatível.
    const pick =
      mode === 'soulmate'
        ? ranked[0]
        : [...liveRooms].sort((a, b) => (b.participants ?? 0) - (a.participants ?? 0))[0];
    if (!pick) {
      setNotice(
        'Não há nenhuma sala pública com gente agora. Crie a sua sala na aba Festa ou volte mais tarde.',
      );
      return;
    }
    // Confere na hora: a sala pode ter fechado/ficado privada/esvaziado
    // desde que a lista carregou.
    const fresh = await fetchRoomByCode(pick.code).catch(() => null);
    if (!fresh || fresh.isPrivate || (fresh.participants ?? 0) === 0) {
      setNotice('Essa sala acabou de fechar ou esvaziar. Toque de novo para achar outra com gente.');
      setRooms((cur) => cur.filter((r) => r.code !== pick.code));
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
  const quickCounts = useMemo(
    () => ({
      all: applyPlanetFilters(base, 'all', filter.gender, onlineUids, profile.petId).length,
      'same-pet': applyPlanetFilters(base, 'same-pet', filter.gender, onlineUids, profile.petId).length,
      online: applyPlanetFilters(base, 'online', filter.gender, onlineUids, profile.petId).length,
    }),
    [base, filter.gender, onlineUids, profile.petId],
  );
  const filteredTotal = quickCounts[quickFilter];
  /** Lista filtrada inteira da aba (globo mostra 12; a lista abaixo, todas). */
  const filteredList = useMemo(() => {
    const list = applyPlanetFilters(base, quickFilter, filter.gender, onlineUids, profile.petId);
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
  }, [tab, quickFilter, base, onlineUids, filter, profile.petId, roomParticipants]);
  const visible = useMemo(() => filteredList.slice(0, 12), [filteredList]);

  const stars = useMemo(() => starField(70), []);
  const orbits = useMemo(() => orbitsFor(visible.length), [visible]);

  /* ---------- rotação do globo (rAF, sem re-render a cada quadro) ----------
   * Girando sozinho devagar; arrastar o dedo gira o planeta na mão, com
   * inércia ao soltar. O arrasto horizontal não rouba a rolagem vertical
   * da página (touch-action: pan-y) nem o toque nas bolhas (só vira
   * arrasto depois de mover 8px). */
  const spinRef = useRef({ offset: 0, velocity: 0, dragging: false, lastX: 0, moved: 0 });
  useEffect(() => {
    const el = globeRef.current;
    if (!el || visible.length === 0) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let start = performance.now();
    let raf = 0;
    let last = start;
    let lastPaint = 0;
    let pausedAt: number | null = null;
    // Fora da tela (rolou para baixo) o globo não pinta: celular fraco.
    let onScreen = true;
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            onScreen = entries[0]?.isIntersecting ?? true;
          })
        : null;
    io?.observe(el);
    const frame = (now: number) => {
      // Aba oculta ou globo fora da tela: sem rAF contínuo — confere
      // 2-3x/s e desloca o relógio para as bolhas não saltarem ao voltar.
      if (document.hidden || !onScreen) {
        if (pausedAt === null) pausedAt = now;
        raf = window.setTimeout(() => {
          raf = requestAnimationFrame(frame);
        }, 400);
        return;
      }
      if (pausedAt !== null) {
        start += now - pausedAt;
        pausedAt = null;
        last = now;
      }
      // Girando sozinho, ~30 quadros/s bastam; arrastando, taxa cheia.
      if (!spinRef.current.dragging && now - lastPaint < 33) {
        raf = requestAnimationFrame(frame);
        return;
      }
      lastPaint = now;
      const t = (now - start) / 1000;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const spin = spinRef.current;
      if (!spin.dragging && spin.velocity !== 0) {
        spin.offset += spin.velocity * dt;
        spin.velocity *= Math.pow(0.12, dt); // inércia desacelerando
        if (Math.abs(spin.velocity) < 0.02) spin.velocity = 0;
      }
      const w = el.clientWidth;
      const h = el.clientHeight;
      const cx = w / 2;
      const cy = h / 2;
      for (let i = 0; i < visible.length; i++) {
        const btn = bubbleRefs.current[i];
        if (!btn) continue;
        const o = orbits[i];
        const angle = o.phase + (reduced ? 0 : t * o.speed) + spinRef.current.offset;
        const rx = o.radius * (w / 2);
        const ry = rx * 0.55;
        const x = cx + rx * Math.cos(angle);
        const y = cy + ry * Math.sin(angle) + (reduced ? 0 : Math.sin(t * 0.8 + o.phase) * 3);
        const depth = Math.sin(angle); // +1 = na frente (embaixo), -1 = atrás (em cima)
        const depth01 = (depth + 1) / 2;
        const scale = 0.78 + 0.22 * depth01;
        btn.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(3)})`;
        btn.style.opacity = (0.7 + 0.3 * depth01).toFixed(2);
        btn.style.zIndex = String(10 + Math.round(depth * 10));
      }
      // Reduced-motion: sem giro/flutuação automáticos, o rAF contínuo é
      // desperdício — só roda durante arrasto/inércia; parado, confere
      // 4x/s se o usuário começou a arrastar.
      if (reduced && !spin.dragging && spin.velocity === 0) {
        raf = window.setTimeout(() => {
          raf = requestAnimationFrame(frame);
        }, 250);
      } else {
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(raf);
      io?.disconnect();
    };
  }, [visible, orbits]);

  const featured = visible[0] ?? null;
  const bestUid = featured?.uid ?? null;
  const featuredRoom = featured?.roomCode
    ? publicRooms.find((r) => r.code === featured.roomCode) ?? null
    : null;
  const myPet = PETS.find((p) => p.id === profile.petId) ?? null;
  const totallyEmpty = !loading && onlineVisible.length === 0 && recentVisible.length === 0;
  const filteredEmpty = !loading && visible.length === 0 && !totallyEmpty;
  /** Sem gente nenhuma e sem sala com gente: o palco vira o estado vazio
   * honesto com saída, e o globo some para não duplicar o vazio. */
  const stageOnlyEmpty = totallyEmpty && popularRooms.length === 0;
  const tabSubtitle = loading
    ? 'Procurando quem está por aqui...'
    : loadError && onlineVisible.length === 0
      ? 'Não consegui conferir quem está online agora'
    : tab === 'popular'
      ? popularRooms.length === 0
        ? 'Nenhuma sala pública com gente agora'
        : `${popularRooms.length} ${popularRooms.length === 1 ? 'sala pública com gente agora' : 'salas públicas com gente agora'}`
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
            className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
          >
            <Icon name="search" size={19} />
          </button>
          <button
            onClick={openFilter}
            data-testid="btn-filter"
            aria-label="Filtrar usuários"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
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
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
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

        {/* PALCO (modelo Palco Vivo refinado 2): conhecidos online logo
            ao abrir; sem conhecido, gente/salas reais para conhecer. */}
        <section
          data-testid="planet-stage"
          aria-label={knownOnline.length > 0 ? 'Sua turma online agora' : 'Gente para conhecer agora'}
          className="mt-3 rounded-3xl p-4 ring-1 ring-brand/30"
          style={{
            background:
              'radial-gradient(ellipse 90% 80% at 50% 0%, rgba(139,92,246,0.22) 0%, transparent 65%), linear-gradient(180deg, #171e2c 0%, #131924 100%)',
            boxShadow: '0 18px 42px rgba(0,0,0,0.34)',
          }}
        >
          {loading ? (
            <div className="flex items-center gap-3 py-2">
              <Pet size={52} />
              <div>
                <p className="font-bold text-paper">Procurando sua turma...</p>
                <p className="text-sm text-faint/70">Conferindo quem está online agora.</p>
              </div>
            </div>
          ) : stagePeople.length === 0 && !stageHotRoom ? (
            <div className="flex flex-col items-center px-2 py-2 text-center">
              <Pet size={64} />
              <p className="mt-2 font-bold text-paper">
                {loadError ? 'Não consegui carregar o Planeta' : 'Ainda não tem gente por aqui'}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-faint/70">
                {loadError
                  ? 'Parece falha de rede — não dá para afirmar que não há ninguém. Confira a internet e volte a esta aba.'
                  : 'Quando alguém entrar, aparece aqui no palco. Abra sua sala e seja a primeira pessoa da casa.'}
              </p>
              <div className="mt-4 grid w-full grid-cols-2 gap-3">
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
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[17px] font-bold leading-tight text-paper">
                    {knownOnline.length > 0
                      ? 'Sua turma em casa'
                      : hasAnyKnown
                        ? 'Nenhum conhecido online'
                        : 'Gente para conhecer'}
                  </h2>
                </div>
                {onlineVisible.length > 0 && (
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-paper/10 px-2.5 py-1 text-xs font-semibold text-paper ring-1 ring-paper/15">
                    <span className="fallou-online-dot h-2.5 w-2.5 rounded-full bg-neonemerald" aria-hidden="true" />
                    {onlineVisible.length} online
                  </span>
                )}
              </div>

              <p className="mt-1 text-sm text-faint/80">
                {knownOnline.length > 0
                  ? `${knownOnline.length} ${knownOnline.length === 1 ? 'conhecido online agora' : 'conhecidos online agora'}`
                  : 'Sem compromisso: entre numa sala ou siga alguém para virar sua turma.'}
              </p>
              {stagePeople.length > 0 && (
                <div className="mt-4 grid grid-cols-4 gap-2">
                  {stagePeople.slice(0, 4).map((u) => {
                    const pet = PETS.find((p) => p.id === u.petId) ?? null;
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
                        className="flex min-w-0 flex-col items-center gap-1 active:scale-95"
                      >
                        <span
                          className="relative block rounded-full"
                          style={{
                            boxShadow: pet
                              ? `0 0 0 2px ${pet.color}99, 0 0 18px ${pet.color}44`
                              : '0 0 0 2px rgba(238,241,246,0.18)',
                          }}
                        >
                          <AvatarBadge name={u.name} color={u.color} size={58} imageUrl={u.avatarUrl} frameId={u.frameId} />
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
              )}
              {stagePeople.length > 4 && (
                <p className="mt-2 text-center text-xs text-faint/70">
                  +{stagePeople.length - 4} {knownOnline.length > 0 ? 'conhecidos online' : 'pessoas para conhecer'} abaixo
                </p>
              )}

              {stageHotRoom ? (
                <button
                  data-testid="stage-join"
                  onClick={() => joinRoom(stageHotRoom)}
                  className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 py-3.5 text-sm font-bold text-paper active:scale-[0.98]"
                >
                  <Icon name="users" size={19} />
                  <span className="min-w-0 truncate">
                    {stageHotPerson
                      ? `Entrar junto com ${displayName(stageHotPerson.uid, stageHotPerson.name)}`
                      : `Entrar na sala · ${stageHotRoom.name}`}
                  </span>
                  {stageHotRoom.hasPassword && (
                    <span className="flex shrink-0 items-center gap-1 rounded-full bg-paper/20 px-2 py-0.5 text-[11px] font-semibold">
                      <Icon name="lock" size={11} /> senha
                    </span>
                  )}
                  <span className="shrink-0 text-sm font-semibold text-paper/85">
                    {stageHotRoom.participants ?? 0} falando
                  </span>
                </button>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  onClick={() => setTab(knownOnline.length > 0 ? 'popular' : 'newcomer')}
                  className="min-h-11 rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                >
                  {knownOnline.length > 0 ? 'Ver o Popular' : 'Ver Novatos'}
                </button>
                <button
                  onClick={onGoFesta}
                  className="flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
                >
                  <Icon name="home" size={16} />
                  Abrir minha sala
                </button>
              </div>
            </>
          )}
        </section>

        {/* Aba Popular: salas públicas movimentadas agora. */}
        {tab === 'popular' && !loading && (
          <section className="mt-4" aria-label="Salas populares agora" data-testid="planet-popular-rooms">
            <h2 className="text-base font-bold text-paper">Salas movimentadas agora</h2>
            {popularRooms.length === 0 ? (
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
                onClick={() => setQuickFilter(key)}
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

        {/* globo: céu estrelado + bolhas em órbita */}
        <div
          ref={globeRef}
          className="relative h-[360px] cursor-grab touch-pan-y select-none overflow-hidden rounded-3xl ring-1 ring-paper/10 active:cursor-grabbing"
          style={{
            background:
              'radial-gradient(circle at 50% 48%, rgba(139,92,246,0.14) 0%, transparent 58%), radial-gradient(ellipse 90% 70% at 50% 45%, #171e2c 0%, #131924 58%, #0b0e14 100%)',
            boxShadow: 'inset 0 0 70px rgba(6,182,212,0.08), 0 18px 42px rgba(0,0,0,0.34)',
          }}
          onPointerDown={(e) => {
            const spin = spinRef.current;
            spin.dragging = true;
            spin.lastX = e.clientX;
            spin.moved = 0;
            spin.velocity = 0;
          }}
          onPointerMove={(e) => {
            const spin = spinRef.current;
            if (!spin.dragging) return;
            const dx = e.clientX - spin.lastX;
            spin.lastX = e.clientX;
            spin.moved += Math.abs(dx);
            if (spin.moved > 8) {
              spin.offset += dx * 0.006;
              spin.velocity = dx * 0.006 * 60;
            }
          }}
          onPointerUp={() => {
            spinRef.current.dragging = false;
          }}
          onPointerCancel={() => {
            spinRef.current.dragging = false;
          }}
          onClickCapture={(e) => {
            // Arrastou de verdade: não abre o perfil da bolha ao soltar.
            if (spinRef.current.moved > 8) {
              e.preventDefault();
              e.stopPropagation();
              spinRef.current.moved = 0;
            }
          }}
        >
          {stars.map((s, i) => (
            <span
              key={i}
              className="pointer-events-none absolute rounded-full bg-paper"
              style={{ left: s.left, top: s.top, width: s.size, height: s.size, opacity: s.opacity }}
            />
          ))}
          {/* constelações e anéis de órbita */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-70" viewBox="0 0 400 430" preserveAspectRatio="none" aria-hidden="true">
            <polyline points="34,92 66,66 92,104 58,128 34,92" fill="none" stroke="rgba(139,92,246,0.35)" strokeWidth="1" />
            <polyline points="318,58 352,82 382,54" fill="none" stroke="rgba(6,182,212,0.35)" strokeWidth="1" />
            <polyline points="286,356 322,322 356,348 382,310" fill="none" stroke="rgba(139,92,246,0.3)" strokeWidth="1" />
            <circle cx="34" cy="92" r="3" fill="#8b5cf6" />
            <circle cx="92" cy="104" r="2.5" fill="#06b6d4" />
            <circle cx="352" cy="82" r="3" fill="#06b6d4" />
            <circle cx="322" cy="322" r="2.5" fill="#8b5cf6" />
          </svg>
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-[46%] w-[94%] -translate-x-1/2 -translate-y-1/2 rotate-[-8deg] rounded-[50%] border border-brand/25" />
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-[66%] w-[72%] -translate-x-1/2 -translate-y-1/2 rotate-[10deg] rounded-[50%] border border-voicecyan/20" />
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-[84%] w-[52%] -translate-x-1/2 -translate-y-1/2 rotate-[-18deg] rounded-[50%] border border-paper/10" />

          {loading ? (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-faint/60">
              Procurando quem está online...
            </p>
          ) : totallyEmpty ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <Pet size={72} />
              <p className="mt-3 font-medium text-paper">{loadError ? 'Não consegui carregar o Planeta' : 'Ninguém por aqui ainda'}</p>
              <p className="mt-1 text-sm text-faint/60">
                {loadError
                  ? 'Parece falha de rede — não dá para afirmar que não há ninguém. Confira a internet e volte a esta aba para tentar de novo.'
                  : 'Quando houver salas públicas abertas, os donos aparecem aqui girando no globo. Crie a primeira.'}
              </p>
              <button
                onClick={onGoFesta}
                className="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
              >
                Criar minha sala
              </button>
            </div>
          ) : filteredEmpty ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <Pet size={72} />
              <p className="mt-3 font-medium text-paper">Você está em um planeta árido</p>
              <p className="mt-1 text-sm leading-relaxed text-faint/60">
                {quickFilter === 'same-pet'
                  ? profile.petId
                    ? `Nenhum pet ${myPet?.name ?? ''} nesta lista (${tab === 'newcomer' ? 'Novatos' : tab === 'popular' ? 'Popular' : 'Descobrir'})${filter.gender !== 'todos' ? ' com esse gênero' : ''} agora. Limpe os filtros para ver todo mundo.`
                    : 'Faça o teste de personalidade para descobrir seu pet e encontrar quem tem o mesmo.'
                  : quickFilter === 'online'
                    ? tab === 'newcomer'
                      ? 'Nenhum novato está com o app aberto agora. Toque em Ver todos para ver os novatos recentes.'
                      : 'Ninguém está com o app aberto agora. Quando alguém entrar, aparece aqui.'
                    : 'Ninguém passa nesse filtro agora. Limpe os filtros para ver todo mundo.'}
              </p>
              <button
                onClick={() => {
                  setQuickFilter('all');
                  setFilter(DEFAULT_FILTER);
                }}
                className="mt-4 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
              >
                {'Limpar filtros e ver todos'}
              </button>
            </div>
          ) : (
            visible.map((u, i) => {
              const compat = compatForUser(u, profile);
              const orbit = orbits[i];
              const isBest = u.uid === bestUid;
              const pet = PETS.find((p) => p.id === u.petId) ?? null;
              const isOnline = onlineVisible.some((onlineUser) => onlineUser.uid === u.uid);
              return (
                <button
                  key={u.uid}
                  ref={(el) => {
                    bubbleRefs.current[i] = el;
                  }}
                  onClick={() => setSelected(u)}
                  data-testid={`globe-bubble-${u.uid}`}
                  className="absolute left-0 top-0 flex flex-col items-center gap-1 active:scale-95"
                  aria-label={`Ver perfil de ${u.name}, compatibilidade ${compat}%${pet ? `, pet ${pet.name}` : ''}`}
                >
                  <span
                    className="relative block rounded-full"
                    style={{
                      boxShadow: isBest
                        ? '0 0 0 2px rgba(6,182,212,0.95), 0 0 0 5px rgba(139,92,246,0.55), 0 0 24px rgba(139,92,246,0.65)'
                        : pet
                          ? `0 0 0 2px ${pet.color}99, 0 0 16px ${pet.color}55`
                          : '0 0 0 2px rgba(238,241,246,0.18)',
                    }}
                  >
                    <AvatarBadge
                      name={u.name}
                      color={u.color}
                      size={orbit.size}
                      imageUrl={u.avatarUrl}
                      frameId={u.frameId}
                    />
                    {isOnline && (
                      <span className="fallou-online-dot absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-neonemerald" aria-hidden="true" />
                    )}
                    {u.petId && u.uid !== profile.uid && (
                      <span className="absolute -bottom-1 -left-1" aria-hidden="true">
                        <Pet size={26} petId={u.petDisplayId ?? u.petId} accessoryIds={u.petEquipped ?? []} aura={u.petAura ? PET_AURAS[u.petAura] : undefined} />
                      </span>
                    )}
                  </span>
                  <span className="flex max-w-[96px] items-center justify-center gap-0.5 text-[11px] font-medium leading-tight text-paper">
                    <span className="min-w-0 truncate">{displayName(u.uid, u.name)}</span>
                    <AdminBadges uid={u.uid} size={11} />
                    <FallouStarIcon until={u.starUntil} size={13} />
                  </span>
                  <span className="flex max-w-[96px] items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold leading-tight text-paper ring-1 ring-paper/20">
                    <Icon name="sparkles" size={10} />
                    <span className="min-w-0 truncate">
                      {compat}%{pet ? ` ${pet.name}` : ''}
                    </span>
                  </span>
                </button>
              );
            })
          )}
          {filteredTotal > visible.length && (
            <p className="absolute bottom-8 left-1/2 z-30 -translate-x-1/2 rounded-full bg-ink/80 px-3 py-1 text-[11px] font-semibold text-paper ring-1 ring-paper/20" data-testid="planet-hidden-count">
              Mostrando {visible.length} de {filteredTotal} (+{filteredTotal - visible.length} no globo)
            </p>
          )}
          <p className="pointer-events-none absolute bottom-2 left-0 right-0 z-30 text-center text-[11px] text-faint/50">
            Arraste para girar o planeta • toque numa bolha para ver o perfil
          </p>
        </div>

        {/* destaque do Planeta: perfil e entrada direta na sala real */}
        {featured && (
          <section className="tab-card mt-3 rounded-[24px] p-4 ring-1 ring-brand/25" aria-label="Pessoa em destaque no Planeta">
            <div className="flex items-center gap-3">
              <span className="relative shrink-0 rounded-full" style={{ boxShadow: '0 0 0 2px rgba(6,182,212,0.9), 0 0 20px rgba(6,182,212,0.35)' }}>
                <AvatarBadge name={featured.name} color={featured.color} size={58} imageUrl={featured.avatarUrl} frameId={featured.frameId} />
                {onlineVisible.some((u) => u.uid === featured.uid) && (
                  <span className="fallou-online-dot absolute bottom-0 right-0 h-4 w-4 rounded-full bg-neonemerald" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 font-bold text-paper">
                  <span className="truncate">{displayName(featured.uid, featured.name)}</span>
                  <AdminBadges uid={featured.uid} size={14} />
                  <FallouStarIcon until={featured.starUntil} size={16} />
                  <span className="shrink-0 text-faint">•</span>
                  <span className="flex shrink-0 items-center gap-1 text-brand">
                    <Icon name="sparkles" size={15} />
                    {compatForUser(featured, profile)}% compatível
                  </span>
                </p>
                <p className="mt-1 flex items-center gap-2 truncate text-sm text-faint">
                  <span className="fallou-eq" aria-hidden="true">
                    {[14, 22, 10, 26, 16, 24, 12].map((h, i) => <span key={i} style={{ height: h }} />)}
                  </span>
                  <span className="truncate">
                    {featured.roomName
                      ? `Na sala: ${featured.roomName}`
                      : featured.petId
                        ? `Pet ${PETS.find((p) => p.id === featured.petId)?.name ?? ''} no Planeta`
                        : 'Descoberto agora no Planeta'}
                  </span>
                </p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                onClick={() => setSelected(featured)}
                className="rounded-2xl bg-panel2 py-3 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95"
              >
                Perfil
              </button>
              <button
                onClick={() => (featuredRoom ? joinRoom(featuredRoom) : onGoFesta())}
                className="flex items-center justify-center gap-2 rounded-2xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
              >
                {featuredRoom ? 'Ir para Sala' : 'Ver salas'}
                <Icon name="arrowRight" size={17} />
              </button>
            </div>
          </section>
        )}

        {/* Lista da aba: todas as pessoas do filtro (o globo mostra 12).
            Seguir guarda a pessoa na sua turma do palco; Entrar junto só
            aparece para sala pública real onde ela está agora. */}
        {!loading && filteredList.length > 0 && (
          <section className="mt-5" aria-label="Pessoas desta aba" data-testid="planet-people-list">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-base font-bold text-paper">
                {tab === 'popular'
                  ? 'Quem está online agora'
                  : tab === 'discover'
                    ? 'Pessoas para conhecer'
                    : 'Novatos recentes'}
              </h2>
              <span className="shrink-0 text-xs text-faint/70">
                {filteredList.length} {filteredList.length === 1 ? 'pessoa' : 'pessoas'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-faint/60">
              {tab === 'newcomer'
                ? 'Novatos são as contas mais recentes do app. Seguir guarda a pessoa na sua turma do palco.'
                : 'Seguir guarda a pessoa na sua turma do palco. A % é uma sugestão calculada neste aparelho a partir de idioma, interesses, vibe e pet — não é um dado do outro usuário.'}
            </p>
            <ul className="mt-3 space-y-2">
              {filteredList.slice(0, 20).map((u) => {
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
                      <AvatarBadge name={u.name} color={u.color} size={46} imageUrl={u.avatarUrl} frameId={u.frameId} />
                      {isOnline && (
                        <span className="fallou-online-dot absolute -bottom-0.5 -left-0.5 h-4 w-4 rounded-full bg-neonemerald ring-[3px] ring-[#131924]" aria-hidden="true" />
                      )}
                    </button>
                    <button onClick={() => setSelected(u)} className="min-w-0 flex-1 text-left">
                      <span className="flex items-center gap-1 truncate text-sm font-semibold text-paper">
                        <span className="min-w-0 truncate">{displayName(u.uid, u.name)}</span>
                        <AdminBadges uid={u.uid} size={12} />
                        <FallouStarIcon until={u.starUntil} size={14} />
                        {knownUids.has(u.uid) && (
                          <span className="shrink-0 rounded-full bg-brand/25 px-2 py-0.5 text-[10px] font-semibold text-[#c4b5fd] ring-1 ring-brand/40">
                            sua turma
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-faint/80">
                        {sub}
                        {pet ? ` · pet ${pet.name}` : ''}
                        {tab !== 'newcomer' ? ` · ${compatForUser(u, profile)}%` : ''}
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
              <p className="mt-2 text-center text-xs text-faint/60">
                Mostrando 20 de {filteredList.length} pessoas neste filtro.
              </p>
            )}
          </section>
        )}
        </>
        )}

        {notice && (
          <div className="mt-4 rounded-2xl bg-panel2 p-4 ring-1 ring-paper/15">
            <p className="text-sm leading-relaxed text-paper">{notice}</p>
            <button
              onClick={onGoFesta}
              className="mt-3 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95"
            >
              Ir para a Festa
            </button>
          </div>
        )}


        {/* cartões de matchmaking */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            onClick={() => void matchmake('voice')}
            className="tab-card rounded-3xl p-4 text-left active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-voicecyan/15 text-voicecyan ring-1 ring-voicecyan/25">
              <Icon name="globe" size={22} />
            </span>
            <span className="mt-3 block text-base font-semibold text-paper">Chamada de Voz</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Entrar numa sala pública aberta
            </span>
            <span className="mt-3 block text-xs font-medium text-mist">
              {liveRooms.length === 0
                ? 'Nenhuma sala com gente agora'
                : `${liveRooms.length} ${liveRooms.length === 1 ? 'sala com gente agora' : 'salas com gente agora'}`}
            </span>
            <span className="mt-2 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">
              Iniciar
            </span>
          </button>
          <button
            onClick={() => void matchmake('soulmate')}
            className="tab-card rounded-3xl p-4 text-left active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-hotrose/15 ring-1 ring-hotrose/25">
              <GiftIcon icon="heart" color="#ec4899" size={24} />
            </span>
            <span className="mt-3 block text-base font-semibold text-paper">Alma gêmea</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-faint/70">
              Fale com a sala mais compatível com você
            </span>
            <span className="mt-3 block text-xs font-medium text-mist">
              {compatRooms === 0
                ? 'Nenhuma sala compatível'
                : `${compatRooms} ${compatRooms === 1 ? 'sala compatível' : 'salas compatíveis'}`}
            </span>
            <span className="mt-2 inline-block rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">
              Iniciar
            </span>
          </button>
        </div>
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
            <span className="block text-xs text-faint/70">Ludo e mais jogos na Festa</span>
          </span>
          <span className="rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-paper">Jogar</span>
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
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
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
                A % em cada bolha é uma sugestão calculada neste aparelho a partir de idioma,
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
              {applyPlanetFilters(base, quickFilter, draft.gender, onlineUids, profile.petId).length}{' '}
              {applyPlanetFilters(base, quickFilter, draft.gender, onlineUids, profile.petId).length === 1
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

      {toast && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-center text-sm font-semibold text-ink shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
