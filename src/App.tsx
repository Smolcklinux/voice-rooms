import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { beginDmCallStageGuard, endDmCallStageGuard } from './lib/dmCallBlock';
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
  hasIntentionalLogout,
  logoutEverywhere,
} from './lib/auth';
import { KEYS, store } from './lib/store';
import { forgetAvatarHistory, migrateCoinsToGold, migrateLegacyMyRooms, saveProfile } from './lib/profile';
import { remapLocalUid } from './lib/uidAdoption';
import { fetchRoomByCode, syncProfile } from './lib/roomsApi';
import { OFFICIAL_UID, acknowledgePhotoRemoval, fetchRecentUidPromotions, getBanStatus, getPhotoRemovalStatus, isBlockedByCloud, isPhotoRemovalActive, getPeerIdOnCloud, photoRemovalAcknowledged, setMyPeerId, subscribeDirectMessages, syncEquippedLook, syncGoldXp, type BanInfo } from './lib/db';
import { redeemPendingGrants } from './lib/admin';
import { subscribePanelEvents } from './lib/realtimeWatch';
import { bumpUnread, dmPreviewText, getContact, isBlocked, isDmThreadOpen, loadAccessories, loadWallet, markAppOpen, migrateFramesWipe, migrateLegacyBubbleOwnership, migrateOldEntryEffects, receiveDm, recordCallNote, recordContact, refreshBlockedFromCloud, saveWallet, setDmRequestHandler, setTasksOwner, totalUnread, WALLET_CHANGED_EVENT } from './lib/social';
import { STARTING_GOLD } from './lib/gifts';
import { notifyUser, refreshPushSubscription } from './lib/push';
import type { CallTarget, MediaConnection } from './lib/call';
// Perf: PeerJS (chamada 1 a 1) só carrega depois do login, fora do
// JavaScript inicial.
type CallModule = typeof import('./lib/call');
let callModulePromise: Promise<CallModule> | null = null;
function loadCallModule(): Promise<CallModule> {
  callModulePromise ??= import('./lib/call');
  return callModulePromise;
}
import { formatVoiceDuration } from './components/VoicePlayer';
// Chamada 1 a 1 só carrega quando há chamada (pré-carregada no idle).
const CallOverlay = lazy(() => import('./components/CallOverlay'));
import RoomInviteModal from './components/RoomInviteModal';
import RoomPasswordGate from './components/RoomPasswordGate';
import { canOpenRoomFromBalloon, needsRoomPassword } from './lib/roomPassword';
import GiftAnnounceBalloon from './components/GiftAnnounceBalloon';
import GlobalAnnouncementBubble from './components/GlobalAnnouncementBubble';
import { listPendingRoomInvites, respondRoomInvite, subscribeRoomInvites, type RoomInvite } from './lib/roomInvites';
import type { CallUiState } from './components/CallOverlay';
import { refreshRemarksFromCloud } from './lib/remarks';
import { isAppOwner } from './lib/staff';
import { isBlacklisted } from './lib/roomModeration';
import { cleanText, isValidUid, safeColor, safeImageUrl } from './lib/wireGuard';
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
import { syncWalletFromServer } from './lib/walletServer';
// A sala (com o motor de voz LiveKit/PeerJS, Lottie e Ludo) só carrega
// quando o usuário entra numa sala — fora dela, o app inicial não paga
// esse peso (otimização do bundle, fatia B).
const RoomView = lazy(() => import('./components/RoomView'));
import BottomNav from './components/BottomNav';
import { BACK_PRIORITY, useBackClose } from './lib/useBackClose';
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
const WelcomeChest = lazy(() => import('./components/WelcomeChest'));
const InviteLanding = lazy(() =>
  import('./components/InvitePanel').then((m) => ({ default: m.InviteLanding })),
);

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
 * Espera visível de tela lazy aberta por toque (baú, chamada, perfil):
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

export default function App() {
  const [profile, setProfile] = useState<Profile | null>(() => {
    migrateLegacyMyRooms();
    return loadSessionProfile();
  });
  // Espelho do perfil para os callbacks do PeerJS (efeito criado uma vez).
  const profileRef = useRef<Profile | null>(profile);
  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);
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
  const [festaTab, setFestaTab] = useState<'popularidade' | 'jogos'>('popularidade');
  /** "Minha sala" (aba Eu) abre a Festa já no formulário de criar sala. */
  const [festaAutoCreate, setFestaAutoCreate] = useState(false);
  const [joinNotice, setJoinNotice] = useState('');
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
      setTab('mensagem');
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
          const ban = profile.uid === '1' ? null : await getBanStatus(profile.uid);
          if (!alive) return;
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
          if (!alive || received.labels.length === 0) continue;
          // Saldo já subiu (saveWallet avisa a carteira): celebra os
          // cristais e avisa o resto (moldura) no balão do Fallou Oficial.
          if (received.crystals > 0) {
            setLevelParty(
              makeCelebration(
                'crystal',
                `+${received.crystals.toLocaleString('pt-BR')} cristais`,
                'Você recebeu do Fallou Oficial.',
              ),
            );
          }
          showGrantToast(`Você recebeu do Fallou Oficial: ${received.labels.join(', ')}.`);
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

  // Volta do OAuth do Google: sem sessão local, verifica a sessão do Supabase.
  const [checkingGoogle, setCheckingGoogle] = useState(() => profile === null);

  useEffect(() => {
    if (profile) {
      setCheckingGoogle(false);
      return;
    }
    let alive = true;
    // Nunca tela preta esperando o servidor (Gabriel, 2026-12-16): se a
    // verificação passar de 7s, mostra a tela de acesso e a sessão, se
    // chegar depois, entra sozinha.
    const timer = window.setTimeout(() => {
      if (alive) setCheckingGoogle(false);
    }, 7000);
    // Logout intencional (lote 1): sessão antiga não reloga sozinha.
    // Só a volta de um login Google novo (code/access_token na URL)
    // restaura — e limpa a marca.
    const oauthReturn = /[?&#](code|access_token)=/.test(window.location.href);
    if (hasIntentionalLogout() && !oauthReturn) {
      setCheckingGoogle(false);
      return;
    }
    if (oauthReturn) clearIntentionalLogout();
    void loadGoogleSessionProfile().then((p) => {
      if (!alive) return;
      window.clearTimeout(timer);
      if (p) setProfile(p);
      setCheckingGoogle(false);
    });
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
        () => import('./components/CallOverlay'),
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
    setJoinNotice('Sua foto de perfil não subiu. Você pode trocar a foto na aba Eu.');
    window.setTimeout(() => setJoinNotice(''), 5000);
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
    void fetchRoomByCode(code).then((room) => {
      if (!room) {
        setJoinNotice('Sala do convite não encontrada. Confira o código e tente de novo.');
        window.setTimeout(() => setJoinNotice(''), 3000);
        return;
      }
      joinRoom(room, room.hostUid === profile.uid);
    });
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
        setTab('planeta');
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
  }, [profile]);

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
    setTab('planeta');
  };

  /** Entrar numa sala — barrado quando há bloqueio entre mim e o dono,
   * e quando estou banido (checagem na hora, além do vigia de 1 min). */
  const joinRoom = (room: RoomInfo, isHost: boolean, passwordOk = false) => {
    // Lista velha/fallback sem cadeado não furam a senha (lote 1):
    // antes de entrar como visitante, confere a sala fresca no
    // servidor (hasPassword/isPrivate/dono atuais). Vale para Festa,
    // Planeta/matchmaking, código, convite, link e balão — todos
    // passam por aqui. Dono e UID 1 entram direto, sem espera.
    if (!passwordOk && profile && profile.uid !== '1' && room.hostUid !== profile.uid) {
      void fetchRoomByCode(room.code).then((fresh) => {
        if (!fresh) {
          // Sem confirmação, a tela da sala NÃO abre (fail-closed),
          // mesmo que a lista velha diga "pública": ela pode ter
          // ganhado senha/ficado privada depois da lista, e abrir com
          // o objeto velho expunha chat/tela sem passe. Erro honesto
          // e a pessoa toca de novo para tentar outra vez.
          setJoinNotice('Não consegui conferir esta sala agora. Tente de novo.');
          window.setTimeout(() => setJoinNotice(''), 4000);
          return;
        }
        joinRoomGate(fresh, fresh.hostUid === profile.uid, passwordOk);
      }).catch(() => {
        setJoinNotice('Não consegui conferir esta sala agora. Confira a internet e tente de novo.');
        window.setTimeout(() => setJoinNotice(''), 4000);
      });
      return;
    }
    joinRoomGate(room, isHost, passwordOk);
  };

  const joinRoomGate = (room: RoomInfo, isHost: boolean, passwordOk = false) => {
    // Senha da sala (4 dígitos do dono): vale para qualquer usuário
    // comum, por qualquer caminho (Festa, Planeta, código, convite,
    // balão, perfil) — todos passam por aqui. Dono e UID 1 entram
    // direto; os demais só com a senha conferida no servidor.
    if (!passwordOk && needsRoomPassword(room, profile?.uid)) {
      setPasswordRoom({ room, isHost });
      return;
    }
    if (profile && profile.uid !== '1') {
      void getBanStatus(profile.uid).then((ban) => {
        if (ban) {
          setBanInfo(ban);
          return;
        }
        joinRoomChecked(room, isHost);
      }).catch(() => {
        setJoinNotice('Não consegui conferir sua conta agora. Toque de novo para tentar entrar.');
        window.setTimeout(() => setJoinNotice(''), 4000);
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
    if (!isHost && !isAppOwner(profile?.uid) && profile) {
      try {
        const raw = localStorage.getItem(`fallou.roomBlacklist.${room.code}`);
        const list = raw ? (JSON.parse(raw) as { uid: string; name: string; until: number }[]) : [];
        // Só barra na porta com lista fresca (30 min): lista velha pode
        // ser de antes de um desbanir — aí entra e o estado
        // retransmitido pelo dono/admin decide na hora.
        const listAt = Number(localStorage.getItem(`fallou.roomBlacklistAt.${room.code}`));
        const listFresh = listAt > 0 && Date.now() - listAt < 30 * 60_000;
        if (listFresh && Array.isArray(list) && isBlacklisted(list, profile.uid)) {
          setJoinNotice('Você está banido desta sala.');
          window.setTimeout(() => setJoinNotice(''), 3000);
          return;
        }
        const kickUntil = Number(localStorage.getItem(`fallou.kickCooldown.${room.code}`));
        if (kickUntil > Date.now()) {
          const min = Math.max(1, Math.ceil((kickUntil - Date.now()) / 60000));
          setJoinNotice(`Você foi expulso desta sala há pouco. Aguarde ${min} min para voltar.`);
          window.setTimeout(() => setJoinNotice(''), 3000);
          return;
        }
      } catch { /* ignora */ }
    }
    // Imunidade do UID 1: bloqueio (antigo ou forjado) nunca barra o dono
    // do app de entrar em qualquer sala.
    if (isHost || !room.hostUid || isAppOwner(profile?.uid)) {
      setView({ kind: 'room', room, isHost });
      return;
    }
    // Eu bloqueei o dono: a sala nem deveria aparecer, mas a checagem aqui cobre qualquer caminho.
    if (isBlocked(room.hostUid)) {
      setJoinNotice('Você bloqueou o dono desta sala.');
      window.setTimeout(() => setJoinNotice(''), 3000);
      return;
    }
    // O dono me bloqueou (checado na nuvem quando configurada): não entra.
    void isBlockedByCloud(room.hostUid, profile?.uid ?? '').then((blocked) => {
      if (blocked) {
        setJoinNotice('O dono desta sala bloqueou você.');
        window.setTimeout(() => setJoinNotice(''), 3000);
        return;
      }
      // Convite de sala (item 10): quem entra avisa o dono, que pode ter
      // o tipo "convite" desligado — o envio em si é best-effort.
      if (room.hostUid && room.hostUid !== profile?.uid) {
        void notifyUser(room.hostUid, profile?.uid, 'invite', {
          actorName: profile?.name ?? 'Um usuário',
          roomName: room.name,
          variant: 'entered',
        });
      }
      setView({ kind: 'room', room, isHost });
    }).catch(() => {
      setJoinNotice('Não consegui entrar agora. Confira a internet e tente de novo.');
      window.setTimeout(() => setJoinNotice(''), 4000);
    });
  };

  /** Fatia 5 — aceitar um convite de sala: entra direto, sem digitar código. */
  const currentRoomInvite = roomInvites[0] ?? null;
  const acceptRoomInvite = () => {
    const inv = roomInvites[0];
    if (!inv) return;
    setRoomInvites((cur) => cur.slice(1));
    void respondRoomInvite(inv.id, true);
    void fetchRoomByCode(inv.roomCode).then((room) => {
      if (!room) {
        setJoinNotice('Sala do convite não encontrada. Confira o código e tente de novo.');
        window.setTimeout(() => setJoinNotice(''), 3000);
        return;
      }
      joinRoom(room, room.hostUid === profile?.uid);
    }).catch(() => {
      setJoinNotice('Não consegui abrir a sala do convite. Tente de novo.');
      window.setTimeout(() => setJoinNotice(''), 4000);
    });
  };
  /**
   * Balão flutuante de presente grande: clique entra na sala onde o
   * presente foi mandado (mesmo fluxo do convite/código). Sala privada
   * de outra pessoa não entra e avisa; bloqueio/ban seguem no joinRoom.
   */
  const openAnnouncedRoom = (roomCode: string) => {
    if (view.kind === 'room' && view.room.code === roomCode) {
      setJoinNotice('Você já está nesta sala.');
      window.setTimeout(() => setJoinNotice(''), 3000);
      return;
    }
    void fetchRoomByCode(roomCode).then((room) => {
      if (!room) {
        setJoinNotice('Sala do presente não encontrada.');
        window.setTimeout(() => setJoinNotice(''), 3000);
        return;
      }
      // Balão nunca abre sala privada/com senha de outra pessoa —
      // nem oferece a tela de senha (lote 1). Dono/UID 1 diretos.
      if (!canOpenRoomFromBalloon(room, profile?.uid)) {
        setJoinNotice('Essa sala não está aberta para entrada pelo balão.');
        window.setTimeout(() => setJoinNotice(''), 3000);
        return;
      }
      joinRoom(room, room.hostUid === profile?.uid);
    }).catch(() => {
      setJoinNotice('Não consegui abrir essa sala agora. Tente de novo.');
      window.setTimeout(() => setJoinNotice(''), 4000);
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
    setTab(t);
    setDmUnreadTotal(totalUnread());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- chamada de voz 1 a 1 (item 8) ---------------- */
  const [callUi, setCallUi] = useState<CallUiState>({
    status: 'idle',
    peerUid: '',
    peerName: '',
    peerColor: '',
    incoming: false,
    muted: false,
    speaker: true,
    seconds: 0,
  });
  const callUiRef = useRef(callUi);
  useEffect(() => {
    callUiRef.current = callUi;
  }, [callUi]);
  // Vigia de versão nova: dentro de sala ou em chamada, a atualização
  // automática espera a pessoa sair (ninguém cai da voz no meio).
  useEffect(() => {
    document.body.dataset.fallouBusy =
      view.kind === 'room' || callUi.status !== 'idle' ? '1' : '0';
  }, [view.kind, callUi.status]);
  const callPeerRef = useRef<ReturnType<CallModule['createCallPeer']> | null>(null);
  const callConnRef = useRef<MediaConnection | null>(null);
  const callStreamRef = useRef<MediaStream | null>(null);
  const callTimeoutRef = useRef<number | null>(null);
  const callRingingRef = useRef<number | null>(null);
  const callDurationRef = useRef<number | null>(null);
  // Item 80: prazo único da chamada tocando (quem liga e quem recebe
  // usam o mesmo, senão um lado desiste antes do prazo do outro).
  const CALL_RING_SECONDS = 45;
  const ringtoneRef = useRef<ReturnType<CallModule['createRingtone']> | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const clearCallTimeout = () => {
    if (callTimeoutRef.current !== null) {
      window.clearTimeout(callTimeoutRef.current);
      callTimeoutRef.current = null;
    }
    if (callRingingRef.current !== null) {
      window.clearInterval(callRingingRef.current);
      callRingingRef.current = null;
    }
  };
  const clearCallDuration = () => {
    if (callDurationRef.current !== null) {
      window.clearInterval(callDurationRef.current);
      callDurationRef.current = null;
    }
  };
  const stopCallMedia = () => {
    callStreamRef.current?.getTracks().forEach((t) => t.stop());
    callStreamRef.current = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
  };
  const startDurationTimer = () => {
    clearCallDuration();
    callDurationRef.current = window.setInterval(() => {
      setCallUi((cur) => (cur.status === 'in-call' ? { ...cur, seconds: cur.seconds + 1 } : cur));
    }, 1000);
  };
  const showCallNotice = (msg: string) => {
    setJoinNotice(msg);
    window.setTimeout(() => setJoinNotice(''), 3000);
  };

  type CallEndReason = 'ended' | 'declined' | 'no-answer' | 'offline' | 'missed' | 'ringing-expired' | 'mic-denied';
  const endCall = (reason: CallEndReason, target?: CallTarget) => {
    void endDmCallStageGuard();
    const cur = callUiRef.current;
    if (cur.status === 'idle') return;
    const me = profileRef.current;
    const peer: CallTarget = target ?? {
      uid: cur.peerUid,
      name: cur.peerName,
      color: cur.peerColor,
      avatarUrl: cur.peerAvatarUrl,
    };
    // Marca encerrada antes de fechar a conexão: o 'close' que vem depois não faz nada.
    setCallUi({
      status: 'idle',
      peerUid: '',
      peerName: '',
      peerColor: '',
      incoming: false,
      muted: false,
      speaker: true,
      seconds: 0,
    });
    clearCallTimeout();
    clearCallDuration();
    ringtoneRef.current?.stop();
    const conn = callConnRef.current;
    callConnRef.current = null;
    try {
      conn?.close();
    } catch {
      // ignora
    }
    stopCallMedia();
    if (!me) return;
    if (reason === 'no-answer') {
      showCallNotice('Sem resposta.');
      recordCallNote(peer.uid, 'Chamada não atendida', me.uid);
    } else if (reason === 'declined' && !cur.incoming) {
      showCallNotice('A chamada foi recusada.');
      recordCallNote(peer.uid, 'Chamada recusada', me.uid);
    } else if (reason === 'offline') {
      showCallNotice('Usuário offline.');
    } else if (reason === 'ringing-expired' && cur.incoming) {
      // Item 80: expiração visível, não só registro silencioso.
      showCallNotice(`Chamada de ${peer.name} expirou — ficou como perdida.`);
      recordCallNote(peer.uid, 'Chamada perdida', peer.uid);
    } else if (reason === 'missed' && cur.incoming) {
      recordCallNote(peer.uid, 'Chamada perdida', peer.uid);
    } else if (reason === 'ended' && cur.status === 'in-call') {
      recordCallNote(peer.uid, `Chamada de voz • ${formatVoiceDuration(cur.seconds)}`, me.uid);
    } else if (reason === 'mic-denied') {
      showCallNotice('Não consegui acessar o microfone.');
    }
  };

  /** Ligar para um usuário (botão na DM e no perfil). */
  const startCall = async (target: CallTarget) => {
    const me = profileRef.current;
    if (!me) return;
    if (callUiRef.current.status !== 'idle') {
      showCallNotice('Você já está em uma chamada.');
      return;
    }
    if (target.uid === me.uid) return;
    // Leitura fresca do status (sem narrowing do TS no guard acima).
    const isCalling = () => callUiRef.current.status === 'calling';
    setCallUi({
      status: 'calling',
      peerUid: target.uid,
      peerName: target.name,
      peerColor: target.color,
      peerAvatarUrl: target.avatarUrl,
      incoming: false,
      muted: false,
      speaker: true,
      seconds: 0,
    });
    // Timeout desde o clique: buscar peer, pedir microfone e conectar
    // contam nos 45 s — nada de esperar minutos com "Chamando...".
    clearCallTimeout();
    callTimeoutRef.current = window.setTimeout(() => {
      if (callUiRef.current.status === 'calling') endCall('no-answer', target);
    }, CALL_RING_SECONDS * 1000);
    // Sem peer na nuvem = o outro lado não está com o app aberto (ou sem Supabase).
    const peerId = await getPeerIdOnCloud(target.uid);
    if (!peerId || !isCalling()) {
      if (isCalling()) endCall('offline', target);
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (isCalling()) endCall('mic-denied', target);
      return;
    }
    if (!isCalling()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    callStreamRef.current = stream;
    const peer = callPeerRef.current;
    if (!peer) {
      if (isCalling()) endCall('offline', target);
      return;
    }
    let conn: MediaConnection;
    try {
      conn = peer.call(peerId, stream, {
        metadata: {
          fromUid: me.uid,
          fromName: me.name,
          fromColor: me.color,
          fromAvatarUrl: me.avatarUrl,
        },
      });
    } catch {
      if (isCalling()) endCall('offline', target);
      return;
    }
    callConnRef.current = conn;
    ringtoneRef.current?.start();
    conn.on('stream', (remote) => {
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remote;
        void remoteAudioRef.current.play().catch(() => undefined);
      }
      ringtoneRef.current?.stop();
      clearCallTimeout();
      setCallUi((cur) => (cur.status === 'calling' ? { ...cur, status: 'in-call' } : cur));
      startDurationTimer();
    });
    conn.on('close', () => {
      const cur = callUiRef.current;
      if (cur.status === 'calling') endCall('declined', target);
      else if (cur.status === 'in-call') endCall('ended', target);
    });
    conn.on('error', () => {
      const cur = callUiRef.current;
      if (cur.status === 'calling') endCall('offline', target);
      else if (cur.status === 'in-call') endCall('ended', target);
    });
  };

  /** Chamada chegando: toca e mostra aceite/recusa (recusa automática se ocupado ou bloqueado). */
  const handleIncomingCall = (call: MediaConnection) => {
    const meta = (call.metadata ?? {}) as {
      fromUid?: string;
      fromName?: string;
      fromColor?: string;
      fromAvatarUrl?: string;
      callRefused?: unknown;
    };
    // B9: chamada já recusada pelo call.ts (forja com meu UID ou
    // anti-spam de toque) chega aqui com a flag no metadata e a
    // conexão fechada — ignora por completo, sem tela de ringing,
    // sem ringtone e sem registro de perdida.
    if (meta.callRefused === true) return;
    // Identidade vem do peerId real da conexão
    // (fallou-call-<uid>-<aleatório>), não do metadata alegado — sem
    // isso qualquer um ligava como UID 1.
    const peerUid = String(call.peer ?? '').match(/^fallou-call-([1-9]|[1-4]\d|50|[1-9]\d{5,})(?:-[A-Za-z0-9]{8,32})?$/)?.[1] ?? '';
    const fromUid = isValidUid(peerUid) && meta.fromUid === peerUid ? peerUid : '';
    const meUid = profileRef.current?.uid;
    const dndOn = meUid ? localStorage.getItem(`fallou.dnd:${meUid}`) === '1' : false;
    if (fromUid && dndOn && callUiRef.current.status === 'idle' && !isBlocked(fromUid)) {
      // Não perturbe: a chamada não toca nem abre tela; fica registrada
      // como perdida na DM para a pessoa ver depois.
      try {
        call.close();
      } catch {
        // ignora
      }
      recordCallNote(fromUid, 'Chamada perdida (não perturbe)', fromUid);
      return;
    }
    if (!fromUid || callUiRef.current.status !== 'idle' || isBlocked(fromUid)) {
      try {
        call.close();
      } catch {
        // ignora
      }
      return;
    }
    callConnRef.current = call;
    setCallUi({
      status: 'ringing',
      peerUid: fromUid,
      peerName: cleanText(meta.fromName, 20, 'Alguém'),
      peerColor: safeColor(meta.fromColor),
      peerAvatarUrl: safeImageUrl(meta.fromAvatarUrl),
      incoming: true,
      muted: false,
      speaker: true,
      seconds: 0,
      ringingLeft: CALL_RING_SECONDS,
    });
    ringtoneRef.current?.start();
    // Item 80: contagem visível do prazo para atender; ao zerar, a
    // chamada expira com aviso e fica registrada como perdida.
    const ringingEndsAt = Date.now() + CALL_RING_SECONDS * 1000;
    clearCallTimeout();
    callRingingRef.current = window.setInterval(() => {
      if (callUiRef.current.status !== 'ringing') return;
      const left = Math.max(0, Math.ceil((ringingEndsAt - Date.now()) / 1000));
      setCallUi((cur) => (cur.status === 'ringing' && cur.ringingLeft !== left ? { ...cur, ringingLeft: left } : cur));
    }, 500);
    callTimeoutRef.current = window.setTimeout(() => {
      if (callUiRef.current.status === 'ringing') endCall('ringing-expired');
    }, CALL_RING_SECONDS * 1000);
    call.on('close', () => {
      const cur = callUiRef.current;
      if (cur.status === 'ringing') endCall('missed');
      else if (cur.status === 'in-call') endCall('ended');
    });
    call.on('error', () => {
      if (callUiRef.current.status !== 'idle') endCall('ended');
    });
  };

  const acceptingCallRef = useRef(false);
  const acceptCall = async () => {
    void beginDmCallStageGuard();
    const conn = callConnRef.current;
    if (!conn || callUiRef.current.status !== 'ringing' || acceptingCallRef.current) return;
    acceptingCallRef.current = true;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      acceptingCallRef.current = false;
      endCall('mic-denied');
      return;
    }
    acceptingCallRef.current = false;
    if (callUiRef.current.status !== 'ringing' || callConnRef.current !== conn) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    callStreamRef.current = stream;
    ringtoneRef.current?.stop();
    clearCallTimeout();
    conn.on('stream', (remote) => {
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remote;
        void remoteAudioRef.current.play().catch(() => undefined);
      }
      setCallUi((cur) => (cur.status === 'ringing' ? { ...cur, status: 'in-call', ringingLeft: undefined } : cur));
      startDurationTimer();
    });
    conn.answer(stream);
  };

  const toggleCallMute = () => {
    const track = callStreamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = !track.enabled;
    setCallUi((cur) => ({ ...cur, muted: !(track?.enabled ?? true) }));
  };

  const toggleCallSpeaker = () => {
    const next = !callUiRef.current.speaker;
    if (remoteAudioRef.current) remoteAudioRef.current.volume = next ? 1 : 0.25;
    setCallUi((cur) => ({ ...cur, speaker: next }));
  };

  // Kick do banimento: se cair na tela de banido no meio de uma chamada
  // 1 a 1, encerra a chamada também (a sala já desmonta sozinha).
  useEffect(() => {
    if (!profile && callUiRef.current.status !== 'idle') endCall('ended');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);
  useEffect(() => {
    if (banInfo && callUiRef.current.status !== 'idle') endCall('ended');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [banInfo]);

  // Peer persistente de chamadas 1 a 1: criado ao logar, destruído ao sair.
  useEffect(() => {
    if (!profile) return;
    let stopped = false;
    let peer: ReturnType<CallModule['createCallPeer']> | null = null;
    let mod: CallModule | null = null;
    void loadCallModule().then((loaded) => {
      if (stopped) return;
      mod = loaded;
      if (!ringtoneRef.current) ringtoneRef.current = loaded.createRingtone();
      loaded.setCallRequestHandler((c) => void startCall(c));
      peer = loaded.createCallPeer(profile.uid);
      callPeerRef.current = peer;
      peer.on('open', (id: string) => {
        // Id aleatório por sessão: grava o id REAL aberto, para quem
        // ligar descobrir pela nuvem (nunca um id previsível novo).
        void setMyPeerId(profile.uid, id);
      });
      peer.on('call', (call) => handleIncomingCall(call));
      peer.on('error', (err) => {
        if (err?.type === 'peer-unavailable' && callUiRef.current.status === 'calling') {
          endCall('offline');
        }
      });
    });
    return () => {
      stopped = true;
      mod?.setCallRequestHandler(null);
      try {
        peer?.destroy();
      } catch {
        // ignora
      }
      callPeerRef.current = null;
    };
    // só ao entrar/sair da conta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);

  /* ---------------- voltar do celular (pilha única, backStack.ts) ----------------
   * Raiz é o Planeta: voltar nele sai do app; outra aba volta ao Planeta.
   * Sala, senha, convite, baú e celebração são camadas acima da aba.
   * Chamada tocando/chamando: voltar recusa/cancela; em chamada, veta —
   * ninguém cai da ligação por um voltar sem querer (desligar é o botão). */
  const inAppProper =
    !!profile && !banInfo && !isProfileIncomplete(profile) && !!profile.petId &&
    !needsTermsAcceptance(profile.uid);
  useBackClose(inAppProper && tab !== 'planeta', () => setTab('planeta'), BACK_PRIORITY.tab, 'aba');
  useBackClose(
    inAppProper && view.kind === 'room',
    () => setView({ kind: 'lobby' }),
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
      if (profile) closeWelcomeChest(profile.uid);
      setWelcomeChestOpen(false);
    },
    BACK_PRIORITY.modal,
    'bau-boas-vindas',
  );
  useBackClose(
    callUi.status !== 'idle',
    () => {
      if (callUi.status === 'ringing') endCall('declined');
      else if (callUi.status === 'calling') endCall('ended');
      else return false;
    },
    BACK_PRIORITY.call,
    'chamada',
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
          <p className="mt-2 text-sm text-faint/70">Verificando sua sessão...</p>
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
            setTab('planeta');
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
            onLeave={() => setView({ kind: 'lobby' })}
            onJoinRoom={joinRoom}
          />
        </Suspense>
          <GiftAnnounceBalloon onOpenRoom={openAnnouncedRoom} />
      <GlobalAnnouncementBubble key={profile.uid} uid={profile.uid} />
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
        {joinNotice && (
          <div className="pointer-events-none fixed bottom-24 left-1/2 z-[65] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-center text-sm font-semibold text-ink shadow-xl">
            {joinNotice}
          </div>
        )}
        {callUi.status !== 'idle' && (
          <Suspense fallback={<OverlayFallback text="Abrindo a chamada…" />}>
            <CallOverlay
              call={callUi}
              audioRef={remoteAudioRef}
              onAccept={() => void acceptCall()}
              onDecline={() => endCall('declined')}
              onEnd={() => endCall('ended')}
              onToggleMute={toggleCallMute}
              onToggleSpeaker={toggleCallSpeaker}
            />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <div className="min-h-full">
      {joinNotice && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[75] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-center text-sm font-semibold text-ink shadow-xl">
          {joinNotice}
        </div>
      )}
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
      {tab === 'planeta' && (
        <Suspense fallback={<TabFallback />}>
          <Planet
            profile={profile}
            onJoin={joinRoom}
            onGoFesta={() => {
              setFestaTab('popularidade');
              setTab('festa');
            }}
            onGoGames={() => {
              setFestaTab('jogos');
              setTab('festa');
            }}
          />
        </Suspense>
      )}
      {tab === 'festa' && (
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
      )}
      {tab === 'momento' && (
        <Suspense fallback={<TabFallback />}>
          <Momento profile={profile} onJoinRoom={(room) => joinRoom(room, room.hostUid === profile.uid)} />
        </Suspense>
      )}
      {tab === 'mensagem' && (
        <Suspense fallback={<TabFallback />}>
        <Mensagem
          profile={profile}
          onJoinRoom={joinRoom}
          openDmUid={pendingDmUid}
          onDmOpened={() => setPendingDmUid(null)}
        />
        </Suspense>
      )}
      {tab === 'eu' && (
        <Suspense fallback={<TabFallback />}>
        <EuTab
          profile={profile}
          onProfileChange={updateProfile}
          onAwardXp={awardXp}
          onJoinRoom={joinRoom}
          onLogout={logout}
          onGoMomento={() => setTab('momento')}
          onCreateRoom={() => {
            setFestaAutoCreate(true);
            setFestaTab('popularidade');
            setTab('festa');
          }}
        />
        </Suspense>
      )}
      {dmToast && (
        <div className="toast-slide-down fixed left-1/2 top-3 z-[62] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl bg-panel2/95 shadow-2xl ring-1 ring-paper/20 backdrop-blur">
          <button
            onClick={() => {
              if (dmToast.fromUid !== OFFICIAL_UID) setPendingDmUid(dmToast.fromUid);
              setDmToast(null);
              setView({ kind: 'lobby' });
              setTab('mensagem');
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
      <BottomNav tab={tab} onTab={goTab} mensagemBadge={dmUnreadTotal} />
      {currentRoomInvite && (
        <RoomInviteModal
          invite={currentRoomInvite}
          onAccept={acceptRoomInvite}
          onDecline={declineRoomInvite}
        />
      )}
      {callUi.status !== 'idle' && (
        <Suspense fallback={<OverlayFallback text="Abrindo a chamada…" />}>
          <CallOverlay
            call={callUi}
            audioRef={remoteAudioRef}
            onAccept={() => void acceptCall()}
            onDecline={() => endCall('declined')}
            onEnd={() => endCall('ended')}
            onToggleMute={toggleCallMute}
            onToggleSpeaker={toggleCallSpeaker}
          />
        </Suspense>
      )}
    </div>
  );
}
