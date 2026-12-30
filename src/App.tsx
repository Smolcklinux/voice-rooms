import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Profile, RoomInfo } from './lib/types';
import {
  getLegacyGuestName,
  loadGoogleSessionProfile,
  loadSessionProfile,
  refreshGoogleProfilePhoto,
  syncSessionProfileToCloud,
  needsForcedRelogin,
  needsTermsAcceptance,
  recordTermsAcceptance,
  accountCreatedAt,
  clearIntentionalLogout,
  ensureAuthCallbackHandled,
  hasIntentionalLogout,
  logoutEverywhere,
} from './lib/auth';
import { KEYS, store } from './lib/store';
import { forgetAvatarHistory, migrateCoinsToGold, migrateLegacyMyRooms, saveProfile } from './lib/profile';
import { remapLocalUid } from './lib/uidAdoption';
import { fetchRoomByCode, fetchRoomFreshForEntry, fetchRoomOrEntryStub, syncProfile } from './lib/roomsApi';
import { OFFICIAL_UID, acknowledgePhotoRemoval, fetchRecentUidPromotions, getBanStatusResult, getPhotoRemovalStatus, getRoomEntryInfo, isBlockedByCloud, isPhotoRemovalActive, photoRemovalAcknowledged, subscribeDirectMessages, syncEquippedLook, syncGoldXp, type BanInfo } from './lib/db';
import { canEnterClosedOfficialRoom, isOfficialRoom, isOfficialRoomOpen, isOfficialRoomOwner } from './lib/officialRooms';
import { redeemPendingGrants } from './lib/admin';
import { subscribePanelEvents } from './lib/realtimeWatch';
import { bumpUnread, dmPreviewText, getContact, isBlocked, isDmThreadOpen, loadAccessories, loadWallet, markAppOpen, migrateFramesWipe, migrateLegacyBubbleOwnership, migrateOldEntryEffects, receiveDm, recordContact, refreshBlockedFromCloud, saveWallet, setDmRequestHandler, setTasksOwner, totalUnread, WALLET_CHANGED_EVENT } from './lib/social';
import { STARTING_GOLD } from './lib/gifts';
import {
  flushPendingPushRegistration,
  installFallouPushBridge,
  notifyUser,
  refreshPushSubscription,
} from './lib/push';
import { parseConversaUid } from './lib/pushBridge';
import RoomInviteModal from './components/RoomInviteModal';
import RoomPasswordGate from './components/RoomPasswordGate';
import { canOpenRoomFromBalloon, decideRoomEntry, entryInfoRoom, gateRoomForDisplay, needsRoomPassword } from './lib/roomPassword';
import GiftAnnounceBalloon from './components/GiftAnnounceBalloon';
import GlobalAnnouncementBubble from './components/GlobalAnnouncementBubble';
import { listPendingRoomInvites, respondRoomInvite, subscribeRoomInvites, type RoomInvite } from './lib/roomInvites';
import { refreshRemarksFromCloud } from './lib/remarks';
import { isAppOwner } from './lib/staff';
import { isAuthCallbackReturn, shouldReleaseBootWait } from './lib/oauthReturn';
import { isBlacklisted } from './lib/roomModeration';
import { isProfileIncomplete } from './lib/profile';
import { claimWelcomeChestOnServer, closeWelcomeChest, reconcileWelcomeChest, registerLocalWelcomeClaim } from './lib/welcome';
import type { PetId } from './lib/personality';
import { startPresenceHeartbeat } from './lib/presence';
import { levelFromXp } from './lib/level';
import type { CelebrationData } from './components/Celebration';
// Celebração (arte das moedas) só carrega quando algo é celebrado.
const Celebration = lazy(() => import('./components/Celebration'));

/** Monta o dado da celebração sem importar o componente (lazy). */
function makeCelebration(
  kind: CelebrationData['kind'],
  title: string,
  subtitle?: string,
): CelebrationData {
  return { kind, title, subtitle, key: Date.now() + Math.random() };
}
import {
  clearPendingInviteCode,
  loadPendingInviteCode,
  normalizeInviteCode,
  redeemPendingInvite,
} from './lib/invite';
import { fetchServerStatement, syncWalletFromServer } from './lib/walletServer';
import {
  PANEL_REWARD_EVENT,
  detectNewPanelRewards,
  loadSeenPanelRewardIds,
  requestOpenWallet,
  saveSeenPanelRewardIds,
} from './lib/panelReward';
import { refreshShopFrames } from './lib/shopFrames';
// A sala (com o motor de voz LiveKit/PeerJS, Lottie e Ludo) só carrega
// quando o usuário entra numa sala — fora dela, o app inicial não paga
// esse peso (otimização do bundle, fatia B).
const RoomView = lazy(() => import('./components/RoomView'));
import BottomNav from './components/BottomNav';
import ErrorBoundary from './components/ErrorBoundary';
import { BACK_PRIORITY, useBackClose } from './lib/useBackClose';
import { toast } from './lib/toast';
import { appBackStack } from './lib/backStack';
import { TabHistory, type TabDirection } from './lib/tabHistory';
import { AvatarBadge, Icon } from './components/icons';
import type { TabId } from './components/BottomNav';
// Planeta é a primeira aba de quem já entrou, mas quem está no
// cadastro/login não precisa baixar Planeta + pet inteiro antes de
// entrar: lazy, pré-carregado assim que o perfil existe/completa.
const Planet = lazy(() => import('./components/Planet'));
// Perf: abas fora da tela inicial só carregam ao abrir (code splitting).
const Festa = lazy(() => import('./components/Festa'));
const EuTab = lazy(() => import('./components/EuTab'));
const Momento = lazy(() => import('./components/Momento'));
const Mensagem = lazy(() => import('./components/Mensagem'));
// Perf: telas que a maioria das aberturas NÃO vê (login/cadastro com os
// textos legais, completar cadastro, teste de personalidade, banido e
// aceite de termos) só carregam quando aparecem — quem já está logado
// não baixa esse peso no JavaScript inicial.
const AuthScreen = lazy(() => import('./components/AuthScreen'));
const CompleteProfile = lazy(() => import('./components/CompleteProfile'));
const PersonalityTest = lazy(() => import('./components/PersonalityTest'));
const BannedScreen = lazy(() => import('./components/BannedScreen'));
const TermsGate = lazy(() => import('./components/TermsGate'));
const LegalPage = lazy(() => import('./components/LegalPage'));
const WelcomeChest = lazy(() => import('./components/WelcomeChest'));
const InviteLanding = lazy(() =>
  import('./components/InvitePanel').then((m) => ({ default: m.InviteLanding })),
);
// Perfil aberto por link compartilhado (/?perfil=UID): lazy, só
// carrega quando alguém chega por esse link.
const DeepLinkProfile = lazy(() => import('./components/UserProfile'));

/** Tela de espera das telas lazy de abertura (mesmo visual do checkingGoogle). */
function BootFallback({ text }: { text: string }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
      <p className="text-lg font-semibold text-paper">Fallou Chat Voice</p>
      <p className="mt-2 text-sm text-faint/70">{text}</p>
    </div>
  );
}

/**
 * Espera visível de tela lazy aberta por toque (baú, perfil):
 * sem isto o toque parece morto enquanto o pedaço do app baixa.
 * Spinner discreto (estrutura quieta), sem cobrir presente grande:
 * z-[65] fica abaixo do vídeo de presente (z-[70]) e do balão (z-[90]).
 */
function OverlayFallback({ text }: { text: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[65] flex flex-col items-center justify-center gap-3 bg-ink/70 px-6 text-center"
    >
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-paper/20 border-t-paper" aria-hidden="true" />
      <p className="text-sm font-medium text-paper">{text}</p>
    </div>
  );
}

/** Espera de aba: esqueleto com texto, para a troca de aba não parecer morta. */
function TabFallback() {
  return (
    <div role="status" aria-live="polite" className="ux-skeleton mx-4 mt-6 flex h-40 items-center justify-center rounded-3xl">
      <p className="flex items-center gap-2 text-sm text-faint/70">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-paper/20 border-t-paper" aria-hidden="true" />
        Carregando…
      </p>
    </div>
  );
}

type View = { kind: 'lobby' } | { kind: 'room'; room: RoomInfo; isHost: boolean };

function AppInner() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    migrateLegacyMyRooms();
    return loadSessionProfile();
  });
  // Espelho do perfil para os callbacks do PeerJS (efeito criado uma vez).
  const profileRef = useRef<Profile | null>(profile);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
  // Vitrine dinâmica de molduras (painel /pn > Loja, 097): sem a
  // migração, volta 'missing' e o catálogo fixo manda, sem travar.
  useEffect(() => {
    void refreshShopFrames(profile?.uid ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);
  // OUROS (moeda do jogo): saldo vive na carteira. Na primeira abertura
  // desta versão, as moedas antigas viram ouro (100 moedas = 10 ouros) e
  // conta realmente nova começa com STARTING_GOLD.
  const [crystals, setCrystals] = useState<number>(() => loadWallet().crystals);
  /** Celebração de subida de nível (estrela), uma por cruzamento. */
  const [levelParty, setLevelParty] = useState<CelebrationData | null>(null);
  const [welcomeChestOpen, setWelcomeChestOpen] = useState(false);
  const [gold, setGold] = useState<number>(() => {
    migrateCoinsToGold();
    const w = loadWallet();
    if (!w.goldStarted) {
      const fresh =
        w.gold === 0 && w.crystals === 0 && w.totalGiftSpent === 0 && w.totalCrystalsSpent === 0 && !w.firstRechargeDone;
      const next = { ...w, gold: w.gold + (fresh ? STARTING_GOLD : 0), goldStarted: true };
      saveWallet(next);
      return next.gold;
    }
    return w.gold;
  });
  // Saldo vivo: carteira/loja/tarefas/convite na aba Eu gravam a
  // carteira e disparam o sinal; o saldo que vai para a sala acompanha
  // na hora, sem fechar e reabrir o app.
  useEffect(() => {
    const onWallet = (e: Event) => {
      const detail = (e as CustomEvent<{ crystals?: number; gold?: number }>).detail;
      if (Number.isFinite(detail?.crystals)) setCrystals(Math.max(0, Math.floor(detail.crystals as number)));
      if (Number.isFinite(detail?.gold)) setGold(Math.max(0, Math.floor(detail.gold as number)));
    };
    window.addEventListener(WALLET_CHANGED_EVENT, onWallet);
    return () => window.removeEventListener(WALLET_CHANGED_EVENT, onWallet);
  }, []);
  // Migração única das molduras: remove todas, exceto a Oficial do UID 1.
  // Migração única dos efeitos de entrada antigos: saíram do catálogo
  // quando os 10 efeitos VIP novos entraram (2026-12-12).
  useEffect(() => {
    if (!profile) return;
    migrateOldEntryEffects();
    // Bolha permanente antiga vira 31 dias sem custo (transição 071).
    migrateLegacyBubbleOwnership();
    if (migrateFramesWipe(profile.uid)) {
      const acc = loadAccessories();
      void syncEquippedLook(profile.uid, acc.equipped['frame'], acc.equipped['bubble']);
    }
    // Moldura que expirou vestida: limpa a cópia na nuvem para os outros
    // também pararem de ver a moldura no perfil.
    try {
      if (localStorage.getItem('fallou.frames.prunedEquipped.v1')) {
        localStorage.removeItem('fallou.frames.prunedEquipped.v1');
        const acc = loadAccessories();
        void syncEquippedLook(profile.uid, acc.equipped['frame'], acc.equipped['bubble']);
      }
    } catch {
      // ignora
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);
  const [view, setView] = useState<View>({ kind: 'lobby' });
  const [tab, setTab] = useState<TabId>('planeta');
  /* Histórico de abas (Gabriel, 2026-12-19): voltar refaz o caminho
     Planeta -> Festa -> Mensagens -> Eu ao contrário, sem fechar o
     navegador. A pilha de camadas (backStack) segue dona do histórico
     do navegador; aqui só decidimos qual aba o voltar mostra.
     Abas visitadas ficam montadas escondidas (keep-alive): trocar de
     aba não remonta tela pesada nem perde rolagem/estado. */
  const [tabHistory] = useState(() => {
    appBackStack().setActiveScope('planeta');
    return new TabHistory();
  });
  const [canTabBack, setCanTabBack] = useState(false);
  const tabRef = useRef<TabId>('planeta');
  const viewRef = useRef<View>({ kind: 'lobby' });
  useEffect(() => { viewRef.current = view; }, [view]);
  const tabScrollRef = useRef<Partial<Record<TabId, number>>>({});
  const [visitedTabs, setVisitedTabs] = useState<TabId[]>(['planeta']);
  const [tabAnimDir, setTabAnimDir] = useState<TabDirection>('none');
  const navigateTab = useCallback((t: TabId) => {
    // Dentro da sala, scrollY é da sala: salvar por cima apagava a
    // rolagem do lobby da aba de origem (ex.: DM aberta de dentro
    // da sala). Só salva rolagem vindo do lobby.
    if (typeof window !== 'undefined' && viewRef.current.kind === 'lobby') {
      tabScrollRef.current[tabRef.current] = window.scrollY;
    }
    setTabAnimDir(tabHistory.visit(t));
    setCanTabBack(tabHistory.canGoBack);
    appBackStack().setActiveScope(t);
    tabRef.current = t;
    setVisitedTabs((prev) => (prev.includes(t) ? prev : [...prev, t]));
    setTab(t);
  }, [tabHistory]);
  const resetTabs = useCallback(() => {
    tabHistory.reset();
    setCanTabBack(false);
    appBackStack().setActiveScope('planeta');
    tabRef.current = 'planeta';
    tabScrollRef.current = {};
    setVisitedTabs(['planeta']);
    setTabAnimDir('none');
    setTab('planeta');
  }, [tabHistory]);
  // Rolagem de cada aba restaurada ao voltar para ela.
  useEffect(() => {
    const y = tabScrollRef.current[tab] ?? 0;
    const raf = requestAnimationFrame(() => window.scrollTo(0, y));
    return () => cancelAnimationFrame(raf);
  }, [tab]);
  /* Sala ocupa a tela toda e desmonta o lobby: sem salvar aqui, sair
     da sala devolvia a aba de origem no topo. Entrar salva a rolagem
     da aba atual; sair restaura depois que o lobby remontar (rAF
     duplo: o primeiro só agenda, o segundo já tem layout). Trocar de
     sala por dentro da sala não sobrescreve: só salva vindo do lobby. */
  const enterRoomView = useCallback((room: RoomInfo, isHost: boolean) => {
    if (typeof window !== 'undefined' && view.kind === 'lobby') {
      tabScrollRef.current[tabRef.current] = window.scrollY;
    }
    setView({ kind: 'room', room, isHost });
  }, [view.kind]);
  const leaveRoomView = useCallback(() => {
    const originTab = tabRef.current;
    const y = tabScrollRef.current[originTab] ?? 0;
    setView({ kind: 'lobby' });
    if (typeof window !== 'undefined' && y > 0) {
      const restore = () => {
        // Só restaura se a pessoa continua no lobby da aba de origem
        // (logout/banimento no meio não rola a tela errada).
        if (tabRef.current === originTab && viewRef.current.kind === 'lobby') {
          window.scrollTo(0, y);
        }
      };
      requestAnimationFrame(() => requestAnimationFrame(restore));
      // Lista remontada ainda curta (cache frio/dado async): o
      // primeiro scrollTo prende no fim; uma segunda tentativa
      // curta alcança o ponto quando o conteúdo cresce.
      window.setTimeout(() => {
        if (window.scrollY < y - 4) restore();
      }, 350);
    }
  }, []);
  const [festaTab, setFestaTab] = useState<'popularidade' | 'jogos'>('popularidade');
  /** "Minha sala" (aba Eu) abre a Festa já no formulário de criar sala. */
  const [festaAutoCreate, setFestaAutoCreate] = useState(false);
  // Toast profissional global (2026-12-19): os avisos passageiros de
  // entrada (antigo joinNotice) vão para o toast global — fila,
  // dedupe, duração por tipo e anúncio acessível num viewport só,
  // sem timer local apagando o aviso seguinte. Canais especializados
  // NÃO migram (toast genérico seria regressão): DM nova (avatar,
  // prévia e Abrir), recibo do Fallou Oficial (grantToast), balões
  // de presente grande/anúncio global, tela de banido, senha,
  // convite, termos/cadastro e atualização (AppUpdateWatcher).
  /** Sala com senha aguardando os 4 dígitos (janela própria). */
  const [passwordRoom, setPasswordRoom] = useState<{ room: RoomInfo; isHost: boolean } | null>(null);
  /** Fatia 5 — convites de sala recebidos (mais recente primeiro). */
  const [roomInvites, setRoomInvites] = useState<RoomInvite[]>([]);
  /** DM pedida pelo botão "Mandar mensagem" do perfil (abre na aba Mensagem). */
  const [pendingDmUid, setPendingDmUid] = useState<string | null>(null);
  const [legacyName] = useState<string | null>(() => getLegacyGuestName());
  // "Mandar mensagem" no perfil: abre a aba Mensagem na DM com a pessoa.
  useEffect(() => {
    if (!profile) return;
    setDmRequestHandler((c) => {
      recordContact(c);
      setPendingDmUid(c.uid);
      // Sair da sala antes de trocar de aba: quando o perfil foi aberto
      // DENTRO da sala, só trocar a aba não bastava — a sala ocupa a tela
      // toda e a aba Mensagem nunca montava, então a DM não abria.
      setView({ kind: 'lobby' });
      navigateTab('mensagem');
    });
    return () => setDmRequestHandler(null);
    // só ao entrar/sair da conta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Presença online (migração 018): com a conta logada, marca
  // `profiles.last_seen_at` na abertura e 1x por minuto — é o que os
  // amigos veem como "online" / "visto por último" na DM e no perfil.
  // Sem Supabase ou sem a coluna, falha em silêncio (best-effort).
  useEffect(() => {
    if (!profile) return;
    // Dentro da sala, o heartbeat continua mesmo com a aba em segundo
    // plano: sem isso, last_seen_at envelhecia e a contagem do
    // lobby/globo derrubava quem estava na sala após 10 min.
    return startPresenceHeartbeat(profile.uid, {
      keepAliveWhenHidden: view.kind === 'room',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid, view.kind]);

  /* ---------------- banimento + entregas do painel /pn (migração 020) ----------------
   * Chega NA HORA, sem recarregar:
   * 1. Realtime (subscribePanelEvents): INSERT em admin_grants e UPDATE
   *    na minha linha de profiles disparam a conferência no ato —
   *    cristais creditam com celebração e a tela de banido substitui o
   *    app (sai da sala/voz) no mesmo instante. Pré-requisito no banco:
   *    migração 050 (publication); sem ela, vale o item 2.
   * 2. Polling curto de reserva: a cada 15 s com a aba visível e ao
   *    voltar para a aba/foco/ficar online — cobre Realtime caído ou
   *    migração ainda não aplicada (antes eram 60 s, e só com a aba
   *    visível: era o "só vejo recarregando").
   * Conferências nunca se atropelam: se um evento chega no meio de uma,
   * roda mais uma logo depois (sem resgate duplicado — o claim no banco
   * já é condicional). O UID 1 é isento da tela de banido. */
  const [banInfo, setBanInfo] = useState<BanInfo | null>(null);
  // Aceite dos Termos registrado (data/hora/versão): conta antiga ou
  // versão nova dos textos pede novo aceite antes de entrar.
  const [termsTick, setTermsTick] = useState(0);
  const [grantToast, setGrantToast] = useState('');
  const grantToastTimerRef = useRef<number | null>(null);
  const showGrantToast = useCallback((msg: string) => {
    setGrantToast(msg);
    if (grantToastTimerRef.current !== null) window.clearTimeout(grantToastTimerRef.current);
    grantToastTimerRef.current = window.setTimeout(() => setGrantToast(''), 8000);
  }, []);
  useEffect(() => {
    if (!profile) {
      setBanInfo(null);
      return;
    }
    let alive = true;
    let running = false;
    let queued = false;
    let polls = 0;
    const check = async (full: boolean) => {
      if (running) {
        queued = true;
        return;
      }
      running = true;
      try {
        do {
          queued = false;
          const status = profile.uid === '1'
            ? { known: true as const, ban: null }
            : await getBanStatusResult(profile.uid);
          if (!alive) return;
          // Desconhecido não levanta tela de banido nem resgata entrega.
          if (!status.known) continue;
          const ban = status.ban;
          setBanInfo(ban);
          if (ban) continue;
          // Remoção de foto pela staff: na conferência completa (abertura,
          // evento de perfil e ~1x por minuto), não em todo polling curto.
          if (full) {
            const removal = await getPhotoRemovalStatus(profile.uid);
            if (
              alive &&
              isPhotoRemovalActive(removal) &&
              !photoRemovalAcknowledged(profile.uid, removal.removedAt)
            ) {
              const cur = profileRef.current;
              // Ack SÓ depois de limpar o perfil persistido de verdade:
              // gravar o ack com profileRef velho/nulo deixava a foto na
              // conta local e o sync seguinte a reenviava para a nuvem.
              // Sem perfil atual confiável, tenta de novo no próximo ciclo.
              if (cur && cur.uid === profile.uid) {
                if (cur.avatarUrl || (cur.coverPhotos?.length ?? 0) > 0) {
                  const removedUrls = [cur.avatarUrl, ...(cur.coverPhotos ?? [])];
                  const next = { ...cur, avatarUrl: undefined, coverPhotos: [] };
                  profileRef.current = next;
                  setProfile(next);
                  saveProfile(next);
                  // DEPOIS do saveProfile (que guarda a foto antiga no
                  // histórico): a removida não fica em "Avatares
                  // anteriores" para voltar por "Foto existente".
                  forgetAvatarHistory(removedUrls);
                  showGrantToast('Sua foto de perfil foi removida pela moderação do Fallou.');
                }
                acknowledgePhotoRemoval(profile.uid, removal.removedAt);
              }
            }
          }
          const received = await redeemPendingGrants(profile.uid);
          if (!alive) continue;
          // Recompensa do painel (Fase A): com a carteira migrada, o
          // servidor credita na inserção e marca claimed_at antes de
          // o app olhar — pendentes volta vazio e a celebração pelo
          // resgate nunca disparava. A detecção é pelo EXTRATO do
          // servidor (valor provado no banco; Realtime/polling são só
          // gatilho): lançamento novo celebra uma vez por conta neste
          // aparelho, primeira leitura grava a base sem festa do
          // passado. Cristal resgatado no servidor neste ciclo já
          // está no extrato relido abaixo, então não soma de novo;
          // cristal só-local (fallback) e base inicial celebram pelo
          // resgate. Sem extrato (offline/sem RPC), vale o resgate.
          const statement = await fetchServerStatement(profile.uid);
          if (!alive) continue;
          let celebrate = received.localCrystals;
          let freshReward = false;
          if (statement) {
            const detection = detectNewPanelRewards(
              statement,
              loadSeenPanelRewardIds(profile.uid),
            );
            saveSeenPanelRewardIds(profile.uid, detection.seen);
            freshReward = detection.freshTotal > 0;
            celebrate += detection.baseline
              ? received.serverCrystals
              : detection.freshTotal;
          } else {
            celebrate += received.serverCrystals;
          }
          if (freshReward || received.serverCrystals > 0) {
            // Saldo espelhado acompanha na hora (saveWallet avisa a
            // tela) e a carteira aberta relê o extrato pelo evento.
            await syncWalletFromServer(profile.uid);
            if (!alive) continue;
            window.dispatchEvent(
              new CustomEvent(PANEL_REWARD_EVENT, {
                detail: { uid: profile.uid },
              }),
            );
          }
          if (celebrate > 0) {
            setLevelParty(
              makeCelebration(
                'crystal',
                `+${celebrate.toLocaleString('pt-BR')} cristais`,
                'Recompensa do Fallou Oficial — já está no seu saldo e no extrato da carteira.',
              ),
            );
          }
          const otherLabels = received.labels.filter(
            (label) => !/^\d[\d.]* cristais$/.test(label),
          );
          if (celebrate > 0 && otherLabels.length > 0) {
            showGrantToast(
              `Você recebeu do Fallou Oficial: +${celebrate.toLocaleString('pt-BR')} cristais de recompensa e ${otherLabels.join(', ')}.`,
            );
          } else if (celebrate > 0) {
            showGrantToast(
              `+${celebrate.toLocaleString('pt-BR')} cristais — recompensa do Fallou Oficial. Veja em Eu → Minha carteira → Extrato.`,
            );
          } else if (otherLabels.length > 0) {
            showGrantToast(`Você recebeu do Fallou Oficial: ${otherLabels.join(', ')}.`);
          }
        } while (queued && alive);
      } catch {
        // Rede falhou: não trava o vigia; o próximo ciclo tenta de novo.
      } finally {
        running = false;
      }
    };
    void check(true);
    const offRealtime = subscribePanelEvents(profile.uid, (kind) => {
      void check(kind === 'profile');
    });
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      polls += 1;
      void check(polls % 4 === 0);
    }, 15_000);
    const onVisible = () => {
      if (!document.hidden) void check(true);
    };
    const onFocus = () => void check(false);
    const onOnline = () => void check(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      offRealtime();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
    // só ao entrar/sair da conta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Convide e Ganhe: link ?convite=CÓDIGO mostra o banner de convite
  // para quem ainda não tem conta; o código fica guardado e o crédito
  // de 1.000 cristais entra depois do cadastro completo (perfil + pet).
  const [inviteCode] = useState<string>(() => {
    try {
      return normalizeInviteCode(new URLSearchParams(window.location.search).get('convite'));
    } catch {
      return '';
    }
  });
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const inviteRedeemRef = useRef(false);
  useEffect(() => {
    if (!profile || !profile.petId || isProfileIncomplete(profile)) return;
    // Convite só credita DEPOIS do cadastro completo E do aceite dos
    // Termos (antes creditava com a tela de aceite ainda aberta) e só
    // para conta nova 18+: conta antiga que loga neste aparelho não
    // consome o código guardado de outra pessoa.
    if (needsTermsAcceptance(profile.uid)) return;
    if ((profile.age ?? 0) < 18) return;
    if (!loadPendingInviteCode()) return;
    const createdAt = accountCreatedAt(profile.uid);
    if (createdAt != null && Date.now() - createdAt > 7 * 86_400_000) {
      clearPendingInviteCode();
      return;
    }
    if (inviteRedeemRef.current) return;
    inviteRedeemRef.current = true;
    void redeemPendingInvite(profile.uid).then((result) => {
      if (!result) return;
      if (result.ok && result.crystals > 0) {
        setLevelParty(
          makeCelebration(
            'crystal',
            `+${result.crystals.toLocaleString('pt-BR')} cristais`,
            'Convite aceito. Bem-vindo ao Fallou.',
          ),
        );
        showGrantToast(
          `Convite aceito: você ganhou ${result.crystals.toLocaleString('pt-BR')} cristais.`,
        );
      } else if (!result.ok && !result.retry) {
        showGrantToast(result.error);
      }
    });
    // termsTick: reavalia logo após o aceite dos Termos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, termsTick]);

  // Volta do OAuth do Google / link de e-mail: troca o ?code= pela sessão
  // e, sem sessão local (ou com volta nova já logado, ex.: re-login do
  // painel), verifica a sessão do Supabase. Com volta na URL a tela de
  // espera aparece mesmo já logado — nada de piscar o lobby com a conta
  // antiga enquanto o exchange roda.
  const [checkingGoogle, setCheckingGoogle] = useState(
    () => profile === null || isAuthCallbackReturn(window.location.href),
  );
  // Rede lenta na volta do login: a espera continua, mas diz o porquê
  // (nunca tela preta/muda, Gabriel 2026-12-16).
  const [bootSlow, setBootSlow] = useState(false);

  useEffect(() => {
    const oauthReturn = isAuthCallbackReturn(window.location.href);
    if (profile && !oauthReturn) {
      setCheckingGoogle(false);
      return;
    }
    let alive = true;
    let authReturnSettled = false;
    const startedAt = Date.now();
    // Nunca tela preta esperando o servidor (Gabriel, 2026-12-16): na
    // abertura normal, se a verificação passar de 7s, mostra a tela de
    // acesso e a sessão, se chegar depois, entra sozinha. COM volta de
    // auth na URL é diferente: liberar aos 7s com o exchange ainda
    // voando (fetch do Supabase tem teto de 15s) deixava tocar em
    // Google e nascer um segundo OAuth, cuja limpeza de verifier podia
    // apagar o verifier novo. Então a espera só libera quando a volta
    // assenta — ou no teto de AUTH_RETURN_BOOT_WAIT_CAP_MS, com aviso
    // honesto de conexão lenta na tela.
    let timer = 0;
    const armTimer = (ms: number) => {
      timer = window.setTimeout(() => {
        if (!alive) return;
        if (
          shouldReleaseBootWait({
            authReturn: oauthReturn,
            authReturnSettled,
            elapsedMs: Date.now() - startedAt,
          })
        ) {
          setCheckingGoogle(false);
          return;
        }
        setBootSlow(true);
        armTimer(5000);
      }, ms);
    };
    armTimer(7000);
    void (async () => {
      try {
        // Exchange primeiro (uma vez só, deduplicado): erro de volta
        // (cancelou, link expirado, outro aparelho) vira aviso na tela
        // de acesso, nunca tela preta nem loop de novo disparo.
        const outcome = await ensureAuthCallbackHandled();
        if (!alive) return;
        const freshLogin = outcome.ok && outcome.kind !== 'none';
        // Logout intencional (lote 1): sessão antiga não reloga
        // sozinha. Só a volta CONCLUÍDA de um login novo restaura — e
        // limpa a marca. Volta com erro/cancelamento mantém o logout.
        if (freshLogin) clearIntentionalLogout();
        if (!profile && hasIntentionalLogout() && !freshLogin) {
          window.clearTimeout(timer);
          setCheckingGoogle(false);
          return;
        }
        // Já logado e volta falhou/cancelou: fica na conta atual, sem
        // trocar de perfil por cima de um erro.
        if (profile && !freshLogin) {
          window.clearTimeout(timer);
          setCheckingGoogle(false);
          return;
        }
        const p = await loadGoogleSessionProfile();
        if (!alive) return;
        window.clearTimeout(timer);
        if (p) setProfile(p);
        setCheckingGoogle(false);
      } finally {
        // A partir daqui a volta assentou: o timer pode liberar.
        authReturnSettled = true;
      }
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // só na abertura do app
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Baú de boas-vindas (regra do Gabriel, 2026-12-16): SÓ pessoa nova,
  // depois do cadastro. Recarregar com o baú aberto sem resgatar não
  // perde a recompensa: ele reaparece até resgatar ou dispensar de
  // propósito. Entrar numa conta que já existia nunca marca pendente
  // nem abre baú; pendente antigo é resolvido em silêncio. Resgate
  // só-local registra no servidor em silêncio, sem abrir baú.
  useEffect(() => {
    if (!profile?.petId) return;
    if (reconcileWelcomeChest(profile.uid)) setWelcomeChestOpen(true);
    void registerLocalWelcomeClaim(profile.uid, profile.petId as PetId);
  }, [profile?.uid, profile?.petId]);

  // Cadastro/entrar direto sem espera: pré-carrega a PRÓXIMA tela em
  // paralelo, em vez de baixar o chunk só depois do toque.
  // - Sem sessão, enquanto confere o Google: tela de acesso.
  // - Perfil incompleto/sem pet: teste de personalidade e Planeta.
  // - Já dentro do app: abas e overlays no tempo ocioso (troca de aba
  //   instantânea), pulando quem está economizando dados/rede lenta.
  useEffect(() => {
    if (!profile) {
      const t = window.setTimeout(() => {
        void import('./components/AuthScreen').catch(() => undefined);
      }, 250);
      return () => window.clearTimeout(t);
    }
    if (isProfileIncomplete(profile) || !profile.petId) {
      void import('./components/PersonalityTest').catch(() => undefined);
      void import('./components/Planet').catch(() => undefined);
      return;
    }
    const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } })
      .connection;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;
    let cancelled = false;
    const timers: number[] = [];
    const idle = window.setTimeout(() => {
      const chunks = [
        () => import('./components/Festa'),
        () => import('./components/Mensagem'),
        () => import('./components/Momento'),
        () => import('./components/EuTab'),
        () => import('./components/Celebration'),
      ];
      chunks.forEach((load, i) => {
        timers.push(
          window.setTimeout(() => {
            if (!cancelled) void load().catch(() => undefined);
          }, i * 400),
        );
      });
    }, 1500);
    timers.push(idle);
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid, profile?.petId]);

  // Foto do cadastro que terminou de enviar depois de entrar: aplica
  // no perfil atual (mesma conta) e espelha na nuvem, sem recarregar.
  const applyLatePhoto = useCallback((uid: string, avatarUrl: string) => {
    const cur = profileRef.current;
    if (!cur || cur.uid !== uid || cur.avatarUrl === avatarUrl) return;
    const next = { ...cur, avatarUrl };
    profileRef.current = next;
    setProfile(next);
    saveProfile(next);
    void syncProfile(next);
  }, []);

  // Foto do cadastro que falhou depois de entrar (B16 lote 5): aviso
  // visível dentro do app, igual para AuthScreen e CompleteProfile.
  const notifyLatePhotoError = useCallback(() => {
    toast.warning('Sua foto de perfil não subiu. Você pode trocar a foto na aba Eu.');
  }, []);

  // Link de convite (/?sala=CÓDIGO): abre a sala direto ao abrir o app.
  // Antes o parâmetro era ignorado e o convidado caía no lobby — o código
  // "dava erro" na prática porque nada acontecia.
  const inviteHandledRef = useRef(false);
  useEffect(() => {
    if (!profile || inviteHandledRef.current) return;
    inviteHandledRef.current = true;
    let code = '';
    try {
      code = new URLSearchParams(window.location.search).get('sala') ?? '';
    } catch {
      code = '';
    }
    code = code.trim().toUpperCase();
    if (!code) return;
    try {
      // Preserva o state: ele carrega o marcador da pilha do voltar.
      window.history.replaceState(window.history.state, '', window.location.pathname);
    } catch {
      // segue mesmo assim
    }
    void fetchRoomOrEntryStub(code, profile.uid).then((room) => {
      if (!room) {
        toast.error('Sala do convite não encontrada. Confira o código e tente de novo.');
        return;
      }
      joinRoom(room, room.hostUid === profile.uid);
    });
    // só na abertura do app, depois do login
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Link de perfil compartilhado (/?perfil=UID): abre o perfil da
  // pessoa dentro do app (no APK o App Link traz para cá; no
  // navegador, idem). Antes o compartilhamento levava só para a
  // página inicial e a pessoa tinha de caçar o UID na mão.
  const [deepProfileUid, setDeepProfileUid] = useState('');
  const deepProfileHandledRef = useRef(false);
  useEffect(() => {
    if (!profile || deepProfileHandledRef.current) return;
    deepProfileHandledRef.current = true;
    let uid = '';
    try {
      const url = new URL(window.location.href);
      uid = (url.searchParams.get('perfil') ?? '').trim();
      if (uid) {
        url.searchParams.delete('perfil');
        // Preserva o state: ele carrega o marcador da pilha do voltar.
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      uid = '';
    }
    if (/^[0-9]{1,12}$/.test(uid)) setDeepProfileUid(uid);
    // só na abertura do app, depois do login
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Conta criada antes do Supabase (ou offline): espelha o perfil na nuvem
  // quando as chaves estiverem configuradas (corrige o UID se houve colisão).
  // Roda uma vez por conta logada (vale também para quem entrou com Google).
  const bootedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!profile) return;
    if (bootedUidRef.current === profile.uid) return;
    bootedUidRef.current = profile.uid;
    // Carteira é por conta: ao trocar de conta sem recarregar, o ouro
    // exibido recarrega da carteira DESTA conta (nunca herda a anterior).
    migrateCoinsToGold();
    const w = loadWallet();
    if (!w.goldStarted) {
      const fresh =
        w.gold === 0 && w.crystals === 0 && w.totalGiftSpent === 0 && w.totalCrystalsSpent === 0 && !w.firstRechargeDone;
      const next = { ...w, gold: w.gold + (fresh ? STARTING_GOLD : 0), goldStarted: true };
      saveWallet(next);
      setGold(next.gold);
    } else {
      setGold(w.gold);
    }
    setTasksOwner(profile.uid);
    // Carteira no servidor (054): sincroniza saldo e créditos
    // provados na abertura; sem a migração, segue local.
    void syncWalletFromServer(profile.uid);
    markAppOpen();
    void refreshBlockedFromCloud(profile.uid);
    void refreshRemarksFromCloud(profile.uid);
    // Notificações push (item 10): revalida a inscrição na abertura do app.
    void refreshPushSubscription(profile.uid);
    void syncSessionProfileToCloud(profile).then(async (next) => {
      if (next) setProfile(next);
      // Relogin forçado único: quem não vinculou a conta sai uma vez e
      // entra de novo (o login vincula). UID 1/vinculado nunca sai.
      if (await needsForcedRelogin(next ?? profile)) {
        logoutEverywhere();
        setProfile(null);
        setView({ kind: 'lobby' });
        resetTabs();
      }
    });
    // Foto do Google: quem já tinha conta local (criada antes do OAuth
    // real) nunca teve a foto buscada, porque loadGoogleSessionProfile só
    // roda sem sessão local — busca de novo a cada abertura (só Google).
    if (profile.provider === 'google') {
      void refreshGoogleProfilePhoto(profile).then((next) => {
        if (next) setProfile(next);
      });
    }
  }, [profile, resetTabs]);

  // Ponte híbrida window.FallouPush (APK/UnifiedPush): instalada já
  // na abertura para o lado nativo poder entregar o registro do
  // distribuidor; sem login/ativação ele fica pendente local e só
  // salva depois (flush abaixo, com a sessão da pessoa).
  useEffect(() => {
    installFallouPushBridge();
  }, []);
  useEffect(() => {
    if (!profile) return;
    void flushPendingPushRegistration(profile.uid);
  }, [profile?.uid]);

  // Push de mensagem (botão Responder / toque): /?conversa=UID abre
  // a DM com a pessoa na aba Mensagens. Sem este tratador o toque
  // caía no lobby e a conversa nunca abria. Legado ?dm=UID idem.
  const conversaHandledRef = useRef<string>('');
  useEffect(() => {
    if (!profile) return;
    let target: string | null = null;
    try {
      target = parseConversaUid(window.location.search);
    } catch {
      target = null;
    }
    if (!target) return;
    const key = `${profile.uid}:${target}`;
    if (conversaHandledRef.current === key) return;
    conversaHandledRef.current = key;
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    } catch {
      // segue mesmo assim
    }
    if (target === profile.uid) return;
    setPendingDmUid(target);
    setView({ kind: 'lobby' });
    navigateTab('mensagem');
    // só na abertura/navegação do push, depois do login
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Push de recompensa (toque): /?carteira=1 abre Eu → Minha
  // carteira, onde saldo e extrato mostram o lançamento. O pedido
  // vai por sessionStorage escopado porque a aba Eu é lazy e pode
  // ainda não estar montada quando o link é tratado.
  const carteiraHandledRef = useRef<string>('');
  useEffect(() => {
    if (!profile) return;
    let wantsWallet = false;
    try {
      wantsWallet =
        new URLSearchParams(window.location.search).get('carteira') === '1';
    } catch {
      wantsWallet = false;
    }
    if (!wantsWallet) return;
    if (carteiraHandledRef.current === profile.uid) return;
    carteiraHandledRef.current = profile.uid;
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    } catch {
      // segue mesmo assim
    }
    requestOpenWallet(profile.uid);
    setView({ kind: 'lobby' });
    navigateTab('eu');
    // só na abertura/navegação do push, depois do login
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Troca de ID no painel atualiza em tudo, sem reabrir o app: a cada
  // minuto (só com a aba visível) confere a lista de promoções — a
  // própria conta adota o UID novo e os contatos/DMs de quem foi
  // promovido são remapeados neste aparelho. Perf: antes cada minuto
  // rodava a sincronização COMPLETA do perfil (promoção + upsert +
  // vínculo, mesmo com a aba escondida); agora a lista leve vem
  // primeiro e a sincronização completa só roda se a minha promoção
  // estiver nela, ou a cada 5 minutos como rede de segurança.
  useEffect(() => {
    if (!profile) return;
    let stopped = false;
    let running = false;
    let ticks = 0;
    const check = async () => {
      if (running || document.hidden) return;
      running = true;
      try {
        ticks += 1;
        const promotions = await fetchRecentUidPromotions();
        if (stopped) return;
        const mine = promotions.some((promo) => promo.oldUid === profile.uid);
        if (mine || ticks % 5 === 0) {
          const next = await syncSessionProfileToCloud(profile).catch(() => null);
          if (stopped) return;
          if (next && next.uid !== profile.uid) {
            setProfile(next);
            return;
          }
        }
        if (promotions.length === 0) return;
        for (const promo of promotions) {
          if (promo.oldUid !== profile.uid) remapLocalUid(promo.oldUid, promo.newUid);
        }
        setDmUnreadTotal(totalUnread());
        window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: '' } }));
      } finally {
        running = false;
      }
    };
    const timer = window.setInterval(() => void check(), 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // setDmUnreadTotal é declarado abaixo (estado de DM): o efeito só
    // roda depois da montagem, quando a função já existe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  /* ---------------- notificações de DM (item 13): assinatura global ----------------
   * Antes, a DM só chegava ao vivo com a conversa aberta — sem contador e
   * sem aviso. Agora o app assina as DMs na abertura: cada mensagem nova
   * é salva na thread local (receiveDm), soma 1 nas não lidas (bolinha
   * vermelha na aba Mensagem) e mostra um aviso "fulano te mandou uma
   * mensagem" no topo da tela. A conversa aberta limpa o contador na hora
   * (DmSheet). Quem eu bloqueei não avisa. */
  const [dmToast, setDmToast] = useState<{ fromUid: string; name: string; text: string; color?: string; avatarUrl?: string } | null>(null);
  const [dmUnreadTotal, setDmUnreadTotal] = useState<number>(() => totalUnread());
  useEffect(() => {
    if (!profile) return;
    setDmUnreadTotal(totalUnread());
    const off = subscribeDirectMessages(profile.uid, (msg) => {
      // Canal oficial (Fallou Oficial, UID 0): entra na thread oficial,
      // soma nas não lidas do canal e avisa como Fallou Oficial — nunca
      // como DM do UID 1. Para o próprio UID 1 (ele transmitiu), só
      // guarda o histórico, sem aviso nem contador.
      if (msg.fromUid === OFFICIAL_UID) {
        receiveDm(OFFICIAL_UID, msg);
        if (profile.uid !== '1') {
          bumpUnread('official');
          setDmUnreadTotal(totalUnread());
          if (!isDmThreadOpen('official')) {
            setDmToast({ fromUid: OFFICIAL_UID, name: 'Fallou Oficial', text: dmPreviewText(msg.text) });
          }
          window.setTimeout(() => {
            setDmToast((cur) => (cur && cur.fromUid === OFFICIAL_UID ? null : cur));
          }, 6000);
        }
        // (toast suprimido quando o canal oficial já está aberto)
        window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: OFFICIAL_UID } }));
        return;
      }
      if (isBlocked(msg.fromUid)) return;
      // Salva na thread local na hora (antes só somava as não lidas): a
      // DM aparece ao abrir a conversa sem precisar recarregar — mesmo
      // quando a aba Mensagem não estava montada. receiveDm ignora
      // duplicata (a assinatura da conversa aberta também chama ele).
      receiveDm(msg.fromUid, msg);
      bumpUnread(`dm:${msg.fromUid}`);
      setDmUnreadTotal(totalUnread());
      window.dispatchEvent(new CustomEvent('fallou:dm-updated', { detail: { uid: msg.fromUid } }));
      const contact = getContact(msg.fromUid);
      if (localStorage.getItem(`fallou.dnd:${profile.uid}`) === '1') return;
      if (isDmThreadOpen(`dm:${msg.fromUid}`)) return;
      setDmToast({
        fromUid: msg.fromUid,
        name: contact?.name ?? `UID ${msg.fromUid}`,
        text: dmPreviewText(msg.text),
        color: contact?.color,
        avatarUrl: contact?.avatarUrl,
      });
      window.setTimeout(() => {
        setDmToast((cur) => (cur && cur.fromUid === msg.fromUid ? null : cur));
      }, 6000);
    });
    const refresh = () => setDmUnreadTotal(totalUnread());
    window.addEventListener('fallou:dm-updated', refresh);
    return () => {
      off();
      window.removeEventListener('fallou:dm-updated', refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  // Fatia 5 — convites de sala recebidos: busca os pendentes ao entrar e
  // assina os novos ao vivo. O modal aparece no lobby; dentro de uma sala,
  // o convite espera na fila até eu sair. Quem eu bloqueei não convida.
  useEffect(() => {
    if (!profile) return;
    let alive = true;
    void listPendingRoomInvites(profile.uid).then((list) => {
      if (!alive) return;
      setRoomInvites(list.filter((inv) => !isBlocked(inv.fromUid)));
    });
    const off = subscribeRoomInvites(profile.uid, (inv) => {
      if (isBlocked(inv.fromUid)) return;
      setRoomInvites((cur) => (cur.some((x) => x.id === inv.id) ? cur : [inv, ...cur]));
    });
    return () => {
      alive = false;
      off();
    };
    // só ao entrar/trocar de conta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  const updateProfile = (p: Profile) => {
    setProfile(p);
    saveProfile(p);
    // Pet por conta (chave com UID da sessão), sem vazar entre contas.
    if (p.petId) store.setString(KEYS.myPet, p.petId);
  };

  const updateCrystals = (n: number) => {
    const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    setCrystals(safe);
    const w = loadWallet();
    saveWallet({ ...w, crystals: safe, totalCrystalsSpent: w.totalCrystalsSpent + Math.max(0, w.crystals - safe) });
  };

  const updateGold = (n: number) => {
    const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    setGold(safe);
    const w = loadWallet();
    saveWallet({ ...w, gold: safe });
    if (profile) void syncGoldXp(profile.uid, safe, profile.xp ?? 0);
  };

  /**
   * Soma XP ao perfil logado (nível/progresso, 100% local). Se cruzar
   * de nível, celebra com estrela UMA vez (salto de vários níveis vira
   * uma celebração com o nível final) e devolve o nível novo — quem
   * chamou (tarefa) usa isso para não empilhar outra celebração.
   * Base é o profileRef atualizado na hora: dois ganhos seguidos
   * (combo de presente) não leem XP velho nem celebram em dobro.
   */
  const awardXp = (n: number): number | null => {
    const cur = profileRef.current;
    if (!cur || !Number.isFinite(n) || n <= 0) return null;
    const before = levelFromXp(cur.xp ?? 0).level;
    const next = { ...cur, xp: (cur.xp ?? 0) + Math.floor(n) };
    profileRef.current = next;
    setProfile(next);
    saveProfile(next);
    void syncGoldXp(next.uid, gold, next.xp ?? 0);
    const after = levelFromXp(next.xp ?? 0).level;
    if (after <= before) return null;
    setLevelParty(
      makeCelebration('star', `Nível ${after}!`, 'Você subiu de nível no Fallou.'),
    );
    return after;
  };

  const logout = () => {
    // Sair de verdade (V16): apaga sessão local e chaves sb-* de forma
    // síncrona e marca logout intencional — nada reloga sozinho.
    logoutEverywhere();
    setProfile(null);
    setView({ kind: 'lobby' });
    resetTabs();
  };

  /** Entrar numa sala — barrado quando há bloqueio entre mim e o dono,
   * e quando estou banido (checagem na hora, além do vigia de 1 min). */
  const joinRoom = (room: RoomInfo, isHost: boolean, passwordOk = false) => {
    if (!profile) return;
    // Dono preservado por qualquer caminho (pill do próprio perfil
    // inclusive): isHost de quem chamou OU hostUid batendo. Dono e
    // UID 1 nunca caem na tela do PIN da sala.
    const iAmHost = isHost || room.hostUid === profile.uid;
    const officialOwnerEntry = isOfficialRoom(room)
      && canEnterClosedOfficialRoom(profile.uid, profile.panelRevokedAt);
    if (iAmHost || profile.uid === '1' || officialOwnerEntry || !room.dbId && iAmHost) {
      // Dono/UID 1 também conferem a sala fresca (2026-12-18):
      // pular esta etapa era o caminho da sala fantasma só-local
      // abrir a tela e só quebrar no token de voz.
      void fetchRoomFreshForEntry(room, profile).then(({ room: fresh, error }) => {
        if (!fresh) {
          toast.error(error ?? 'Não consegui conferir esta sala agora. Tente de novo.');
          return;
        }
        joinRoomGate(fresh, fresh.hostUid === profile.uid, passwordOk);
      }).catch(() => {
        toast.error('Não consegui conferir esta sala agora. Confira a internet e tente de novo.');
      });
      return;
    }
    // Visitante (inclusive logo após desbloquear): a porta mínima
    // do servidor decide com dado fresco — passe de 45 min entra
    // sem PIN de novo, seguidor em privada sem PIN entra, com PIN
    // sem passe abre a tela sanitizada, banido recusa genérica.
    // Objeto velho de quem chamou nunca entra: autorizada, a sala
    // é a do entry_info/busca fresca; sem confirmação, erro honesto.
    void (async () => {
      const entry = await getRoomEntryInfo(room.code).catch(() => null);
      const decision = decideRoomEntry(room, entry, profile.uid, passwordOk);
      if (decision.action === 'denied') {
        toast.warning('Você não pode entrar nesta sala agora.');
        return;
      }
      if (decision.action === 'gate') {
        if (passwordOk) {
          // PIN acabou de conferir mas o servidor não autoriza:
          // não entra com objeto velho nem reabre o PIN em loop.
          toast.error('Não consegui confirmar sua entrada nesta sala agora. Toque de novo para tentar.');
          return;
        }
        setPasswordRoom({ room: decision.room, isHost: false });
        return;
      }
      if (decision.action === 'private-no-pin') {
        toast.warning('Esta sala é privada. Siga o dono da sala ou peça um convite para entrar.');
        return;
      }
      if (decision.action === 'enter-authorized' && entry) {
        // Sala fresca completa: a busca comum esconde a privada
        // alheia mesmo de quem tem passe/é seguidor, então o
        // entry_info autorizado traz nome/dono/id do servidor —
        // é esse dbId que liga membros/heartbeat/chat/cadeiras.
        // Sem dbId em sala privada não entra em stub quebrado:
        // erro honesto e toque de novo.
        const fresh = await fetchRoomByCode(room.code, profile.uid).catch(() => null);
        if (!fresh && isOfficialRoom(room) && !canEnterClosedOfficialRoom(profile.uid, profile.panelRevokedAt)) {
          toast.warning('Esta sala oficial está fechada agora.');
          return;
        }
        const target = fresh && fresh.code === entry.code
          ? { ...fresh, name: entry.name ?? fresh.name,
              hostUid: entry.hostUid ?? fresh.hostUid,
              hostName: entry.hostName ?? fresh.hostName,
              isPrivate: entry.isPrivate, hasPassword: entry.hasPassword,
              dbId: entry.roomId ?? fresh.dbId }
          : entryInfoRoom(entry, room);
        if (target.isPrivate && !target.dbId) {
          toast.error('Não consegui confirmar sua entrada nesta sala agora. Toque de novo para tentar.');
          return;
        }
        joinRoomGate(target, target.hostUid === profile.uid, true);
        return;
      }
      // check-fresh: pública sem PIN (ou ponte ausente) — sala
      // fresca da busca; sem confirmação não entra (fail-closed).
      const fresh = await fetchRoomByCode(room.code, profile.uid).catch(() => null);
      if (!fresh) {
        if (room.hasPassword && !passwordOk) {
          setPasswordRoom({ room: gateRoomForDisplay(room, profile.uid), isHost: false });
          return;
        }
        toast.error('Não consegui conferir esta sala agora. Tente de novo.');
        return;
      }
      joinRoomGate(fresh, fresh.hostUid === profile.uid, passwordOk);
    })().catch(() => {
      toast.error('Não consegui conferir esta sala agora. Confira a internet e tente de novo.');
    });
  };

  // Pill "estou em festa" de superfície sem onJoinRoom (perfil
  // aberto de Mensagens/Momentos/FollowList/RoomView/deep-link):
  // o App escuta o evento, confirma com ack e entra pelo mesmo
  // portão. Sem isto a pill era fantasma nessas superfícies.
  const joinRoomRef = useRef(joinRoom);
  joinRoomRef.current = joinRoom;
  useEffect(() => {
    const onJoinRequest = (event: Event) => {
      const room = (event as CustomEvent<{ room?: RoomInfo }>).detail?.room;
      if (!room?.code) return;
      window.dispatchEvent(new CustomEvent('fallou:join-room-ack'));
      joinRoomRef.current(room, room.hostUid === profileRef.current?.uid);
    };
    window.addEventListener('fallou:join-room', onJoinRequest);
    return () => window.removeEventListener('fallou:join-room', onJoinRequest);
  }, []);

  const joinRoomGate = (roomIn: RoomInfo, isHostIn: boolean, passwordOk = false) => {
    if (!(isOfficialRoom(roomIn) && isOfficialRoomOwner(profile?.uid) && !(profile?.panelRevokedAt && profile?.uid !== '1')) && isOfficialRoom(roomIn) && !isOfficialRoomOpen(roomIn)) {
      toast.warning('Esta sala oficial está fechada agora.');
      return;
    }
    // Oficial entra sempre na forma da plataforma (pública, sem
    // senha, 15 cadeiras, sem hostUid) e ninguém é "host" dela:
    // UID 1–3 são donos na operação, o dono no banco é a plataforma.
    const room = isOfficialRoom(roomIn)
      ? { ...roomIn, isPrivate: false, hasPassword: false, seatCount: 15, hostUid: undefined, hostName: 'Fallou Oficial' }
      : roomIn;
    const isHost = isOfficialRoom(roomIn) ? false : isHostIn;
    // Banimento só da sala (074): sala suspensa não abre para ninguém,
    // nem o dono — mas o usuário dono continua normal no resto do app.
    // UID 1 entra para fiscalizar.
    if (!isAppOwner(profile?.uid) && room.roomBannedUntil &&
        (room.roomBannedUntil === 'infinity' || Date.parse(room.roomBannedUntil) > Date.now())) {
      toast.warning(room.roomBanReason
        ? `Esta sala está suspensa: ${room.roomBanReason}`
        : 'Esta sala está suspensa pela moderação.');
      return;
    }
    // PIN da sala (4 a 6 dígitos do dono): vale para qualquer usuário
    // comum, por qualquer caminho (Festa, Planeta, código, convite,
    // balão, perfil) — todos passam por aqui. Dono e UID 1 entram
    // direto; os demais só com o PIN conferido no servidor.
    if (!passwordOk && needsRoomPassword(room, profile?.uid)) {
      setPasswordRoom({ room, isHost });
      return;
    }
    if (profile && profile.uid !== '1') {
      void getBanStatusResult(profile.uid).then((status) => {
        if (!status.known) {
          toast.error('Não consegui conferir sua conta agora. Toque de novo para tentar entrar.');
          return;
        }
        if (status.ban) {
          setBanInfo(status.ban);
          return;
        }
        joinRoomChecked(room, isHost);
      }).catch(() => {
        toast.error('Não consegui conferir sua conta agora. Toque de novo para tentar entrar.');
      });
      return;
    }
    joinRoomChecked(room, isHost);
  };

  const joinRoomChecked = (room: RoomInfo, isHost: boolean) => {
    // Lista negra da sala barra na entrada (lote 2): quem está banido
    // nem abre a sala; expulsão recente também espera o prazo. A lista
    // local veio da retransmissão do dono/admin; UID 1 e o dono da
    // própria sala nunca são barrados.
    if (!isHost && !isAppOwner(profile?.uid) && !(isOfficialRoom(room) && isOfficialRoomOwner(profile?.uid)) && profile) {
      try {
        const raw = localStorage.getItem(`fallou.roomBlacklist.${room.code}`);
        const list = raw ? (JSON.parse(raw) as { uid: string; name: string; until: number }[]) : [];
        // Só barra na porta com lista fresca (30 min): lista velha pode
        // ser de antes de um desbanir — aí entra e o estado
        // retransmitido pelo dono/admin decide na hora.
        const listAt = Number(localStorage.getItem(`fallou.roomBlacklistAt.${room.code}`));
        const listFresh = listAt > 0 && Date.now() - listAt < 30 * 60_000;
        if (listFresh && Array.isArray(list) && isBlacklisted(list, profile.uid, Date.now(), isOfficialRoom(room))) {
          toast.warning('Você está banido desta sala.');
          return;
        }
        const kickUntil = Number(localStorage.getItem(`fallou.kickCooldown.${room.code}`));
        if (kickUntil > Date.now()) {
          const min = Math.max(1, Math.ceil((kickUntil - Date.now()) / 60000));
          toast.warning(`Você foi expulso desta sala há pouco. Aguarde ${min} min para voltar.`);
          return;
        }
      } catch { /* ignora */ }
    }
    // Imunidade do UID 1: bloqueio (antigo ou forjado) nunca barra o dono
    // do app de entrar em qualquer sala.
    if (isHost || !room.hostUid || isAppOwner(profile?.uid)) {
      enterRoomView(room, isHost);
      return;
    }
    // Eu bloqueei o dono: a sala nem deveria aparecer, mas a checagem aqui cobre qualquer caminho.
    if (isBlocked(room.hostUid)) {
      toast.warning('Você bloqueou o dono desta sala.');
      return;
    }
    // O dono me bloqueou (checado na nuvem quando configurada): não entra.
    void isBlockedByCloud(room.hostUid, profile?.uid ?? '').then((blocked) => {
      if (blocked) {
        toast.warning('O dono desta sala bloqueou você.');
        return;
      }
      // Convite de sala (item 10): quem entra avisa o dono, que pode ter
      // o tipo "convite" desligado — o envio em si é best-effort.
      if (room.hostUid && room.hostUid !== profile?.uid) {
        void notifyUser(room.hostUid, profile?.uid, 'invite', {
          actorName: profile?.name ?? 'Um usuário',
          roomName: room.name,
          roomCode: room.code,
          variant: 'entered',
        });
      }
      enterRoomView(room, isHost);
    }).catch(() => {
      toast.error('Não consegui entrar agora. Confira a internet e tente de novo.');
    });
  };

  /** Fatia 5 — aceitar um convite de sala: entra direto, sem digitar código. */
  const currentRoomInvite = roomInvites[0] ?? null;
  const acceptRoomInvite = () => {
    const inv = roomInvites[0];
    if (!inv) return;
    setRoomInvites((cur) => cur.slice(1));
    void respondRoomInvite(inv.id, true);
    void fetchRoomOrEntryStub(inv.roomCode, profile?.uid).then((room) => {
      if (!room) {
        toast.error('Sala do convite não encontrada. Confira o código e tente de novo.');
        return;
      }
      joinRoom(room, room.hostUid === profile?.uid);
    }).catch(() => {
      toast.error('Não consegui abrir a sala do convite. Tente de novo.');
    });
  };
  /**
   * Balão flutuante de presente grande: clique entra na sala onde o
   * presente foi mandado (mesmo fluxo do convite/código). Sala privada
   * de outra pessoa não entra e avisa; bloqueio/ban seguem no joinRoom.
   */
  const openAnnouncedRoom = (roomCode: string) => {
    if (view.kind === 'room' && view.room.code === roomCode) {
      toast.info('Você já está nesta sala.');
      return;
    }
    void fetchRoomByCode(roomCode, profile?.uid).then((room) => {
      if (!room) {
        toast.error('Sala do presente não encontrada.');
        return;
      }
      // Balão nunca abre sala privada/com senha de outra pessoa —
      // nem oferece a tela de senha (lote 1). Dono/UID 1 diretos.
      if (!canOpenRoomFromBalloon(room, profile?.uid)) {
        toast.warning('Essa sala não está aberta para entrada pelo balão.');
        return;
      }
      joinRoom(room, room.hostUid === profile?.uid);
    }).catch(() => {
      toast.error('Não consegui abrir essa sala agora. Tente de novo.');
    });
  };

  const declineRoomInvite = () => {
    const inv = roomInvites[0];
    if (!inv) return;
    setRoomInvites((cur) => cur.slice(1));
    void respondRoomInvite(inv.id, false);
  };

  /** Troca de aba pela navegação inferior (Festa sempre abre em Popularidade). */
  const goTab = useCallback((t: TabId) => {
    if (t === 'festa') setFestaTab('popularidade');
    navigateTab(t);
    setDmUnreadTotal(totalUnread());
  }, [navigateTab]);

  // Vigia de versão nova: dentro de sala, atualização automática espera sair.
  useEffect(() => {
    document.body.dataset.fallouBusy = view.kind === 'room' ? '1' : '0';
  }, [view.kind]);

  /* ---------------- voltar do celular (pilha única, backStack.ts) ----------------
   * Voltar refaz o caminho das abas (tabHistory.ts): Eu -> Mensagens ->
   * Festa -> Planeta; no Planeta (raiz) o próximo voltar sai. Sala,
   * senha, convite, baú e celebração são camadas acima da aba. */
  const inAppProper =
    !!profile && !banInfo && !isProfileIncomplete(profile) && !!profile.petId &&
    !needsTermsAcceptance(profile.uid);
  useBackClose(
    inAppProper && (canTabBack || tab !== 'planeta'),
    () => {
      if (typeof window !== 'undefined') tabScrollRef.current[tabRef.current] = window.scrollY;
      const prev = tabHistory.back() ?? 'planeta';
      if (prev === 'planeta') tabHistory.reset();
      setCanTabBack(tabHistory.canGoBack);
      appBackStack().setActiveScope(prev);
      tabRef.current = prev;
      setTabAnimDir('back');
      setVisitedTabs((cur) => (cur.includes(prev) ? cur : [...cur, prev]));
      setTab(prev);
      // Camada persistente: cada voltar desce um degrau da cadeia;
      // no Planeta (raiz) a camada fecha e o próximo voltar sai.
      return prev === 'planeta' ? undefined : true;
    },
    BACK_PRIORITY.tab,
    'aba',
  );
  useBackClose(
    inAppProper && view.kind === 'room',
    leaveRoomView,
    BACK_PRIORITY.room,
    'sala',
  );
  useBackClose(!!passwordRoom, () => setPasswordRoom(null), BACK_PRIORITY.modal, 'senha-da-sala');
  useBackClose(
    !!currentRoomInvite && view.kind === 'lobby',
    declineRoomInvite,
    BACK_PRIORITY.modal,
    'convite-de-sala',
  );
  useBackClose(
    welcomeChestOpen && !!profile?.petId,
    () => {
      // Voltar do celular só ESCONDE o baú: a recompensa continua
      // guardada e ele reaparece na próxima entrada (estado 'seen'
      // intacto). Dispensar para sempre é só o "Fechar sem resgatar"
      // confirmado em dois passos dentro do próprio baú — antes, um
      // voltar distraído custava os 1.000 cristais + moldura.
      setWelcomeChestOpen(false);
      toast.info('Seu baú de boas-vindas ficou guardado e reaparece na próxima entrada.');
    },
    BACK_PRIORITY.modal,
    'bau-boas-vindas',
  );
  useBackClose(
    !profile && !!inviteCode && !inviteDismissed,
    () => setInviteDismissed(true),
    BACK_PRIORITY.screen,
    'convite-landing',
  );

  // Sem sessão: tela de acesso (login/cadastro).
  if (!profile) {
    if (checkingGoogle) {
      return (
        <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
          <p className="text-lg font-semibold text-paper">Fallou Chat Voice</p>
          <p className="mt-2 text-sm text-faint/70">
            {bootSlow
              ? 'A conexão está lenta. Aguardando a confirmação do seu login — não é preciso tocar de novo.'
              : 'Verificando sua sessão...'}
          </p>
        </div>
      );
    }
    if (inviteCode && !inviteDismissed) {
      return (
        <Suspense fallback={<BootFallback text="Carregando seu convite..." />}>
          <InviteLanding
            code={inviteCode}
            onCreateAccount={() => setInviteDismissed(true)}
            onSkip={() => setInviteDismissed(true)}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <AuthScreen
          legacyName={legacyName}
          onLatePhoto={applyLatePhoto}
          onLatePhotoError={notifyLatePhotoError}
          onAuth={(p) => {
            setProfile(p);
            setView({ kind: 'lobby' });
            resetTabs();
          }}
        />
      </Suspense>
    );
  }

  // Banido (migração 020): a tela de banido substitui o app inteiro —
  // inclusive a sala aberta (desmontar a sala é o kick da voz).
  if (banInfo) {
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <BannedScreen ban={banInfo} onLogout={logout} />
      </Suspense>
    );
  }

  // Perfil incompleto (ex.: primeiro login com Google, sem gênero/idade/
  // nome): tela "Complete seu cadastro" antes de entrar no app. Sem pular.
  if (isProfileIncomplete(profile)) {
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <CompleteProfile
          profile={profile}
          requireTermsAcceptance={needsTermsAcceptance(profile.uid)}
          onAcceptTerms={() => {
            recordTermsAcceptance(profile.uid);
            setTermsTick((t) => t + 1);
          }}
          onLatePhoto={applyLatePhoto}
          onLatePhotoError={notifyLatePhotoError}
          onLogout={logout}
          onComplete={async (next) => {
            // Nuvem confirma ANTES de entrar: cadastro recusado
            // (UID 1 ocupado/aposentado, sessão não verificada)
            // fica na tela de completar com o erro específico e os
            // dados preservados, nunca entra fingindo sucesso.
            const synced = await syncProfile(next);
            if (!synced.ok) return synced.error;
            updateProfile(next);
            return null;
          }}
        />
      </Suspense>
    );
  }

  // Teste de personalidade obrigatório: quem ainda não tem pet faz agora
  // (conta antiga inclusive, uma única vez — depois o pet fica salvo).
  // B7 (lote 5): gate tem saída — "Voltar" na primeira pergunta sai e
  // troca de conta, em vez de prender quem entrou com a conta errada.
  if (!profile.petId) {
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <PersonalityTest
          onBack={logout}
          onDone={(petId) => {
            store.setString(KEYS.myPet, petId);
            const next = { ...profile, petId };
            updateProfile(next);
            void syncProfile(next);
          }}
        />
      </Suspense>
    );
  }

  // Aceite dos Termos/Política ainda não registrado nesta versão.
  void termsTick;
  if (needsTermsAcceptance(profile.uid)) {
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <TermsGate
          onAccept={() => {
            recordTermsAcceptance(profile.uid);
            setTermsTick((t) => t + 1);
          }}
          onLogout={logout}
        />
      </Suspense>
    );
  }

  // Dentro da sala: a sala ocupa a tela toda (sem navegação inferior);
  // ao sair, volta para a aba em que estava.
  if (view.kind === 'room') {
    return (
      <>
        <ErrorBoundary label="a sala" fullScreen>
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-ink">
              <p className="text-base font-semibold text-paper">Entrando na sala…</p>
              <p className="text-sm text-faint/60">Carregando a sala e a voz.</p>
            </div>
          }
        >
          <RoomView
            key={view.room.code + (view.isHost ? '-host' : '')}
            room={view.room}
            profile={profile}
            gold={gold}
            crystals={crystals}
            isHost={view.isHost}
            onGoldChange={updateGold}
            onCrystalsChange={updateCrystals}
            onAwardXp={awardXp}
            onLeave={leaveRoomView}
            onJoinRoom={joinRoom}
          />
        </Suspense>
        </ErrorBoundary>
          <GiftAnnounceBalloon onOpenRoom={openAnnouncedRoom} />
      <GlobalAnnouncementBubble key={profile.uid} uid={profile.uid} />
      {passwordRoom && (
        <RoomPasswordGate
          room={passwordRoom.room}
          onCancel={() => setPasswordRoom(null)}
          onUnlocked={() => {
            const target = passwordRoom;
            setPasswordRoom(null);
            joinRoom(target.room, target.isHost, true);
          }}
        />
      )}
        {welcomeChestOpen && profile.petId && (
          <Suspense fallback={<OverlayFallback text="Abrindo seu baú…" />}>
            <WelcomeChest
              petId={profile.petId as PetId}
              onClaim={async () => (await claimWelcomeChestOnServer(profile.uid, profile.petId as PetId)) !== 'failed'}
              onClose={() => { closeWelcomeChest(profile.uid); setWelcomeChestOpen(false); }}
            />
          </Suspense>
        )}
        {levelParty && (
          <Suspense fallback={<OverlayFallback text="Carregando…" />}>
            <Celebration data={levelParty} onDone={() => setLevelParty(null)} />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="min-h-full">
      {/* Ordem no topo: DM z-[62] primeiro; grant z-[61] desce para
          baixo dela quando as duas aparecem juntas (sem se cobrirem). */}
      {grantToast && (
        <button
          onClick={() => setGrantToast('')}
          className={`fixed left-1/2 z-[61] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl bg-paper px-4 py-3 text-left text-ink shadow-xl active:scale-[0.98] ${dmToast ? 'top-28' : 'top-3'}`}
        >
          <span className="block text-xs font-medium opacity-60">Fallou Oficial</span>
          <span className="block text-sm">{grantToast}</span>
        </button>
      )}
      {visitedTabs.includes('planeta') && (
        <div
          className={`tab-panel ${tab === 'planeta' && tabAnimDir !== 'none' ? `tab-panel-enter-${tabAnimDir}` : ''}`}
          hidden={tab !== 'planeta'}
          aria-hidden={tab !== 'planeta'}
        >
        <ErrorBoundary label="o Planeta">
        <Suspense fallback={<TabFallback />}>
          <Planet
            profile={profile}
            onJoin={joinRoom}
            onGoFesta={() => {
              setFestaTab('popularidade');
              navigateTab('festa');
            }}
            onGoGames={() => {
              setFestaTab('jogos');
              navigateTab('festa');
            }}
          />
        </Suspense>
        </ErrorBoundary>
        </div>
      )}
      {visitedTabs.includes('festa') && (
        <div
          className={`tab-panel ${tab === 'festa' && tabAnimDir !== 'none' ? `tab-panel-enter-${tabAnimDir}` : ''}`}
          hidden={tab !== 'festa'}
          aria-hidden={tab !== 'festa'}
        >
        <ErrorBoundary label="a Festa">
        <Suspense fallback={<TabFallback />}>
        <Festa
          key={festaTab}
          initialTab={festaTab}
          autoCreate={festaAutoCreate}
          onAutoCreateConsumed={() => setFestaAutoCreate(false)}
          profile={profile}
          onProfileChange={updateProfile}
          onJoin={joinRoom}
          onLogout={logout}
        />
        </Suspense>
        </ErrorBoundary>
        </div>
      )}
      {visitedTabs.includes('momento') && (
        <div
          className={`tab-panel ${tab === 'momento' && tabAnimDir !== 'none' ? `tab-panel-enter-${tabAnimDir}` : ''}`}
          hidden={tab !== 'momento'}
          aria-hidden={tab !== 'momento'}
        >
        <ErrorBoundary label="os Momentos">
        <Suspense fallback={<TabFallback />}>
          <Momento profile={profile} onJoinRoom={(room) => joinRoom(room, room.hostUid === profile.uid)} />
        </Suspense>
        </ErrorBoundary>
        </div>
      )}
      {visitedTabs.includes('mensagem') && (
        <div
          className={`tab-panel ${tab === 'mensagem' && tabAnimDir !== 'none' ? `tab-panel-enter-${tabAnimDir}` : ''}`}
          hidden={tab !== 'mensagem'}
          aria-hidden={tab !== 'mensagem'}
        >
        <ErrorBoundary label="as Mensagens">
        <Suspense fallback={<TabFallback />}>
        <Mensagem
          profile={profile}
          onJoinRoom={joinRoom}
          openDmUid={pendingDmUid}
          onDmOpened={() => setPendingDmUid(null)}
        />
        </Suspense>
        </ErrorBoundary>
        </div>
      )}
      {visitedTabs.includes('eu') && (
        <div
          className={`tab-panel ${tab === 'eu' && tabAnimDir !== 'none' ? `tab-panel-enter-${tabAnimDir}` : ''}`}
          hidden={tab !== 'eu'}
          aria-hidden={tab !== 'eu'}
        >
        <ErrorBoundary label="o Eu">
        <Suspense fallback={<TabFallback />}>
        <EuTab
          profile={profile}
          onProfileChange={updateProfile}
          onAwardXp={awardXp}
          onJoinRoom={joinRoom}
          onLogout={logout}
          onGoMomento={() => navigateTab('momento')}
          onGoTask={(taskId) => navigateTab(taskId === 'friends' ? 'mensagem' : 'festa')}
          onCreateRoom={() => {
            setFestaAutoCreate(true);
            setFestaTab('popularidade');
            navigateTab('festa');
          }}
        />
        </Suspense>
        </ErrorBoundary>
        </div>
      )}
      {dmToast && (
        <div className="toast-slide-down fixed left-1/2 top-3 z-[62] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl bg-panel2/95 shadow-2xl ring-1 ring-paper/20 backdrop-blur">
          <button
            onClick={() => {
              if (dmToast.fromUid !== OFFICIAL_UID) setPendingDmUid(dmToast.fromUid);
              setDmToast(null);
              setView({ kind: 'lobby' });
              navigateTab('mensagem');
              setDmUnreadTotal(totalUnread());
            }}
            className="flex w-full items-center gap-3 px-4 py-3 text-left active:scale-[0.99]"
          >
            <span className="relative shrink-0">
              <AvatarBadge
                name={dmToast.name}
                color={dmToast.color ?? '#7C5CFF'}
                size={46}
                imageUrl={dmToast.avatarUrl}
              />
              <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand text-paper ring-2 ring-panel2">
                <Icon name="chat" size={11} />
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-brand">
                Nova mensagem
                {dmToast.fromUid === OFFICIAL_UID && (
                  <span className="rounded-full bg-brand px-1.5 py-px text-[11px] font-medium normal-case tracking-normal text-paper">
                    Oficial
                  </span>
                )}
              </span>
              <span className="block truncate text-sm font-bold text-paper">{dmToast.name}</span>
              <span className="block truncate text-sm text-mist">
                {dmToast.text || 'Mensagem de voz'}
              </span>
            </span>
            <span className="shrink-0 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-paper">
              Abrir
            </span>
          </button>
          <span className="toast-timer block h-1 bg-brand" />
        </div>
      )}
      <GiftAnnounceBalloon onOpenRoom={openAnnouncedRoom} />
      <GlobalAnnouncementBubble key={profile.uid} uid={profile.uid} />
      {welcomeChestOpen && profile.petId && (
        <Suspense fallback={<OverlayFallback text="Abrindo seu baú…" />}>
          <WelcomeChest
            petId={profile.petId as PetId}
            onClaim={async () => (await claimWelcomeChestOnServer(profile.uid, profile.petId as PetId)) !== 'failed'}
            onClose={() => { closeWelcomeChest(profile.uid); setWelcomeChestOpen(false); }}
          />
        </Suspense>
      )}
      <Celebration data={levelParty} onDone={() => setLevelParty(null)} />
      {/* Portão de senha NO LOBBY (bloqueante lote 1): tocar em sala
          com senha na Festa/Planeta/código/convite/link abre a tela
          de senha aqui — antes ela só existia dentro da sala e o
          toque não fazia nada. */}
      {passwordRoom && (
        <RoomPasswordGate
          room={passwordRoom.room}
          onCancel={() => setPasswordRoom(null)}
          onUnlocked={() => {
            const target = passwordRoom;
            setPasswordRoom(null);
            joinRoom(target.room, target.isHost, true);
          }}
        />
      )}
      {deepProfileUid && (
        <Suspense fallback={<OverlayFallback text="Abrindo perfil…" />}>
          <DeepLinkProfile
            contact={getContact(deepProfileUid) ?? { uid: deepProfileUid, name: '', color: '#7C5CFF' }}
            me={profile}
            onBack={() => setDeepProfileUid('')}
            onFollowChange={() => undefined}
            onJoinRoom={(room) => joinRoom(room, room.hostUid === profile.uid)}
          />
        </Suspense>
      )}
      <BottomNav tab={tab} onTab={goTab} mensagemBadge={dmUnreadTotal} />
      {currentRoomInvite && (
        <RoomInviteModal
          invite={currentRoomInvite}
          onAccept={acceptRoomInvite}
          onDecline={declineRoomInvite}
        />
      )}
    </div>
  );
}


/**
 * Páginas públicas sem login (/termos, /privacidade, /excluir-conta):
 * leitura antes do cadastro e link direto para as lojas. Todo o
 * resto segue para o app normal.
 */
export default function App() {
  const path =
    typeof window !== 'undefined'
      ? window.location.pathname.replace(/\/+$/, '') || '/'
      : '/';
  const kind =
    path === '/termos'
      ? ('terms' as const)
      : path === '/privacidade'
        ? ('privacy' as const)
        : path === '/excluir-conta'
          ? ('delete' as const)
          : null;
  if (kind) {
    return (
      <Suspense fallback={<BootFallback text="Carregando..." />}>
        <LegalPage kind={kind} />
      </Suspense>
    );
  }
  return <AppInner />;
}
