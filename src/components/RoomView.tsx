import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import type { ChatMessage, CinemaState, GiftEvent, PkState, Profile, RoomInfo } from '../lib/types';
import { isCustomSenderAuthorized, safeColor } from '../lib/wireGuard';
import {
  KICK_COOLDOWN_MS,
  activeBlacklist,
  applyRoomMute,
  canModerateTarget,
  isBlacklisted,
  isProtectedTarget,
  mergeBlacklist,
  mergeMutedUids,
} from '../lib/roomModeration';
import { randomEventId } from '../lib/types';
import {
  GIFT_CATALOG,
  consumeBagGift,
  giftLockLevel,
  isGiftLocked,
  loadGiftBag,
  recordGiftPopularity,
} from '../lib/gifts';
import { GIFT_ART } from '../assets/giftArt';
import { announceBigGift, isBigGiftAnnouncement } from '../lib/giftAnnounce';
import { loadGiftVideo } from '../lib/giftVideo';
import { enqueueGiftScene, giftScenePlan, giftSceneQueued, queuedSceneCount } from '../lib/giftScene';
import { XP_PER_GIFT, XP_PER_ROOM_JOIN, levelFromXp } from '../lib/level';
import type { PeerState } from '../lib/voice';
import { createVoiceSdk } from '../lib/voice-sdk';
import type { SdkSnapshot, VoiceSdk } from '../lib/voice-sdk';
import { fetchRoomByCode } from '../lib/roomsApi';
import { withTimeout } from '../lib/withTimeout';
import { useToast } from '../lib/useToast';
import * as db from '../lib/db';
import {
  loadAccessories,
  loadBlockedUids,
  loadWallet,
  saveWallet,
  recordContact,
  recordGiftReceived,
  recordGiftSent,
  recordJoinedRoom,
  recordLiveSeconds,
  recordLudoGame,
  recordMessageSent,
  recordStageSeconds,
  type Contact,
} from '../lib/social';
import { bubbleClassFor, bubbleStyleFor, seatFrameCenter, seatFrameScaleFactor, waveClassFor } from '../lib/accessories';
import { KEYS } from '../lib/store';
import { isAppOwner, OWNER_IMMUNITY_NOTICE } from '../lib/staff';
import { applyExtras, roomLevelFromTotals } from '../lib/roomExtras';
import { wallpaperStyle } from '../lib/wallpapers';
import { displayName } from '../lib/remarks';
import { loadRoomFx, playEntryEffectSound, playGiftSound, playLuckyReturnSound, saveRoomFx, unlockFxAudio, type RoomFxPrefs } from '../lib/fx';
import { isEntryVideoEffect } from '../lib/entryVideo';
import { notifyUsers } from '../lib/push';
import {
  followRoom,
  isFollowingRoom,
  loadRoomFollowersLocal,
  refreshRoomFollowersFromCloud,
  unfollowRoom,
} from '../lib/roomFollowers';
import GiftOverlay, { EntryOverlay, type BigGift, type EntryFx } from './GiftOverlay';
import { isEntryEffect, preloadEntryImages } from './EntryEffect';
import GiftFly, { type GiftFlyItem } from './GiftFly';
import RoomInviteSheet from './RoomInviteSheet';
import { AdminBadges, RoomSealBadge } from './AdminBadge';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import Pet from './Pet';
import { type PetReactionDef } from './PetEmojis';
import { AnimatedEmojiView, type AnimatedEmojiDef } from './AnimatedEmoji';
import { ALL_PET_GIF_EMOJIS, SeatEmojiOverlay, type PetGifEmojiDef } from './RoomEmojis';
import RoomEmojiSheet from './RoomEmojiSheet';
import { acceptReceivedEmoji, SEAT_EMOJI_MS, trySendEmoji } from '../lib/roomEmojiGuard';
import SeatSheet from './SeatSheet';
import RankSheet, { type WealthHourEntry } from './RankSheet';
import GiftShopSheet from './GiftShopSheet';
import GiftComboCard from './GiftComboCard';
import { checkGiftRecipients, giftSendFingerprint, type GiftSendOutcome } from '../lib/giftGuard';
import CurrencyIcon from './CurrencyIcon';
import { LUCKY_BAG_MAX_TOTAL, LUCKY_BAG_RESULT_GRACE_MS, LUCKY_BAG_TTL_MS, MEGAPHONE_COST_GOLD, cappedGoldReward, localDateKey, claimExpiredLuckyBagRefunds, claimLuckyBagCredit, claimPendingLuckyReturn, markLuckyBagRefunded, markLuckyBagShareClaimed, markMegaphoneSent, pendingLuckyBagsFor, markTreasureClaimed, megaphoneCooldownRemainingMs, recordLedger, registerLuckyGift, savePendingLuckyBag, splitLuckyBagShares, treasureClaimedToday } from '../lib/economy';
import DmSheet from './DmSheet';
import OfficialRooms from './OfficialRooms';
import { getOfficialLiveState, listOfficialRooms, runOfficialOwnerAction, updateOfficialRoomSettings, type OfficialOwnerAction } from '../lib/officialRoomsApi';
import { OFFICIAL_SEAT_COUNT, isOfficialRoomOwner, officialCatalog } from '../lib/officialRooms';
import {
  claimGoldOnServer,
  clearUncertainGiftAttempt,
  creditProvenSource,
  isGoldServerMode,
  isWalletServerMode,
  loadUncertainGiftAttempt,
  luckyBagClaimOnServer,
  luckyBagRefundOnServer,
  luckyBagSendOnServer,
  megaphoneBeginOnServer,
  megaphoneCancelOnServer,
  megaphoneConfirmOnServer,
  megaphoneSendOnServer,
  sendGiftOnServer,
  attestLudoMatch,
} from '../lib/walletServer';
import VoicePlayer from './VoicePlayer';
import RechargeModal from './RechargeModal';
import RoomInfoPanel from './RoomInfoPanel';
import RoomEdit from './RoomEdit';
import UserProfile from './UserProfile';
import ReportSheet from './ReportSheet';
import { KebabButton, KebabMenu } from './KebabMenu';
import { roomKebabVisibility } from '../lib/kebabMenu';
import { audienceStrip, memberFeeGate, roomHeartState, seatDisplayNumber } from '../lib/roomFinal';
import RoomDomino from './RoomDomino';
import RoomLudo, { LudoBolinha, LudoLobbyView, LUDO_BOTS, LUDO_TURN_SECONDS, LUDO_ABSENT_SKIP_SECONDS, newLudoState, ludoRollWithSource, ludoMove, ludoQuit, ludoSkipTurn, botToken, assumeLudo, bumpLudo, finishLudo, ludoSuccessor, sanitizeLudoState, validateTransition, type LudoState, type LudoPlayerInfo } from './RoomLudo';
import { createLudoLobby, lobbyAccept, lobbyDecline, lobbyFillWithBots, lobbyInvite, lobbyLeave, lobbyPlayers, lobbySeatOf, lobbySit, lobbyStartCountdown, lobbySuccessor, lobbyUnwant, lobbyWant, sanitizeLudoLobby, type LudoLobbyState } from '../lib/ludoLobby';
import GamePopup from './GamePopup';
import { botsMayPlay, declineBotOffer, nextBotOffer, type BotOfferStatus, type BotOfferTracker } from '../lib/gameBots';
import { filterGameSeatNotices, isSeatSystemNotice, seatToastVisible } from '../lib/gameNotices';
import { collapseSeatNotices } from '../lib/gamePopup'; // fusão: 2ª camada (B) fora do jogo
import { planLobbyHostSuccession, planLobbyPruneTick } from '../lib/ludoRoomIntegration';
// Dado do servidor (092/ludoDiceServer) NÃO ativado: inseguro como
// está (fiscal 85, bloqueador 5). Dado local da autoridade, rotulado.
import { maybeRecordLudoFinished } from '../lib/ludoTask';
import { ShopPanel } from './EuPanels';
import TasksPanel from './TasksPanel';
import AccessoriesPanel from './AccessoriesPanel';
import CinemaPlayer from './CinemaPlayer';
import CinemaCatalogSheet from './CinemaCatalogSheet';
import { PK_DURATIONS, PK_PUNISHMENTS, applyGiftToPk, assumePk, cinemaAfterEnd, cinemaScrubTarget, cinemaSeekTarget, cinemaStateFromSender, createPkState, expectedCinemaPosition, finishPk, formatClock, pkLegacyDowngradeBlocked, pkLuckyActive, pkServerReplacementAllowed, pkStateAcceptable, pkStateFromSender, pkStateFromServerTruth, pkTakeoverDecision } from '../lib/pkCinema';
import { fetchPkScoreOnServer, finishPkOnServer, isPkServerRpcKnownPresent, startPkOnServer, type ServerPk } from '../lib/pkServer';

/** Copiar com reserva: clipboard pode nem existir (WebView antiga,
 * contexto sem permissão) — espelha o copyText do perfil. Sem as
 * duas vias, devolve false e quem chamou mostra o ID no aviso. */
async function copyRoomIdText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('sem área de transferência');
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    try {
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
    }
  }
}

interface RoomViewProps {
  room: RoomInfo;
  profile: Profile;
  gold: number;
  crystals: number;
  isHost: boolean;
  onGoldChange: (n: number) => void;
  onCrystalsChange: (n: number) => void;
  onAwardXp: (n: number) => number | null;
  onLeave: () => void;
  /** Entrar noutra sala a partir da folha de mensagens privadas. */
  onJoinRoom?: (room: RoomInfo, isHost: boolean) => void;
}

interface PeerAudioSetting {
  volume: number; // 0 a 1
  muted: boolean;
}

/**
 * Cadeira do palco — sala só de voz: nunca há vídeo, só a foto (ou o
 * selo com a inicial). O som vem exclusivamente do elemento <audio>
 * dedicado de cada participante. Microfone cortado bem visível quando
 * mutado; ondas sonoras animadas ao redor da foto de quem está falando.
 */
function VideoTile({
  peer,
  isSelf,
  volume,
  muted,
  onSelect,
  onAudioEl,
  onAudioBlocked,
  seatEmoji,
}: {
  peer: PeerState;
  isSelf: boolean;
  volume: number;
  muted: boolean;
  /** Emoji de sala sobre a foto (~1,8s): GIF do pet ou emoji normal. */
  seatEmoji?: { key: string; animId?: string; emoji: string } | null;
  onSelect: () => void;
  onAudioEl: (peerId: string, el: HTMLAudioElement | null) => void;
  onAudioBlocked: (peerId: string) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);

  // Quantidade de trilhas de áudio: quando o microfone do outro lado chega
  // depois (ele subiu no palco depois de eu entrar), o play() precisa ser
  // tentado de novo — sem isso, o áudio ficava de um lado só.
  const audioTracks = peer.stream ? peer.stream.getAudioTracks().length : 0;

  useEffect(() => {
    const el = audioRef.current;
    if (!el || isSelf) return;
    el.srcObject = peer.stream;
    el.volume = volume;
    el.muted = muted;
    if (peer.stream && (audioTracks > 0 || el.paused)) {
      void el.play().catch(() => onAudioBlocked(peer.meta.peerId));
    }
  }, [peer.stream, audioTracks, peer.meta.peerId, isSelf, volume, muted, onAudioBlocked]);

  // Cadeira da sala (Gabriel, 2026-12-16): foto preenche a cadeira
  // inteira, moldura encaixada por fora sem corte e mute fora da foto,
  // no canto de cima ao lado da cadeira. Por isso nada aqui recorta:
  // wrapper e botão overflow-visible (quem recorta o círculo da foto é
  // o próprio AvatarBadge), mute é filho do wrapper, acima da
  // moldura (z-30) e sem roubar toque (pointer-events-none). O anel de
  // voz fica entre a moldura e o mute (z-[15]), contido: no volume
  // máximo são ~1.17x a cadeira (~6px por lado em 74px, dentro do
  // vão de 34,7px em 360) e a cadeira falando não escala (grade
  // alinhada). Rodada 2 (Gabriel reprovou a 1: aro dentro da foto):
  // a geometria da moldura pintada é por arte e põe o furo
  // exatamente na borda da foto, ornamento inteiro por fora
  // (seatFrameScaleFactor/seatFrameCenter); quem dá espaço para
  // isso sem cobrir o vizinho é a grade de 3 colunas (Cinema 2x2).
  return (
    <div className="relative aspect-square w-full overflow-visible">
      <button
        onClick={onSelect}
        aria-label={`${peer.meta.name} — microfone ${peer.meta.micOn ? 'ligado' : 'desligado'}`}
        className={`tile-enter absolute inset-0 flex flex-col items-center justify-center overflow-visible rounded-full ring-2 transition-[background-color,border-color,color,opacity,transform] duration-300 ${
          peer.speaking ? 'speaking speaking-seat ring-goldmist' : 'ring-paper/15'
        }`}
        style={{ background: peer.meta.color + '33' }}
      >
        <span className="absolute inset-0">
          <AvatarBadge name={peer.meta.name} color={peer.meta.color} imageUrl={peer.meta.avatarUrl} frameId={peer.meta.frame} ownerUid={peer.meta.uid} fill frameScaleFactor={seatFrameScaleFactor(peer.meta.frame)} frameCenterOverride={seatFrameCenter(peer.meta.frame)} />
        </span>
        {!isSelf && (
          <audio
            ref={(el) => {
              audioRef.current = el;
              onAudioEl(peer.meta.peerId, el);
            }}
            autoPlay
            playsInline
          />
        )}
      </button>
      {peer.speaking && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[15] transition-[background-color,border-color,color,opacity,transform] duration-150 ease-linear"
          style={{
            transform: `scale(${1 + (peer.audioLevel ?? 0) * 0.08})`,
            opacity: 0.6 + (peer.audioLevel ?? 0) * 0.4,
          }}
        >
          <span className={`absolute inset-0 rounded-full ${waveClassFor(peer.meta.wave) || 'ring-[3px] ring-goldmist shadow-[0_0_10px_rgba(201,180,138,0.65)]'}`} />
          <span
            className={`absolute inset-0 rounded-full ${waveClassFor(peer.meta.wave) || 'ring-[3px] ring-goldmist'}`}
            style={{ transform: 'scale(1.08)', opacity: 0.5 }}
          />
        </span>
      )}
      <span
        className={`pointer-events-none absolute -right-2.5 -top-2.5 z-30 flex items-center justify-center rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.45)] ring-2 ring-inkdeep ${
          peer.meta.micOn
            ? 'h-5 w-5 bg-inkdeep/90 text-paper'
            : 'h-6 w-6 bg-red-500 text-white'
        }`}
        aria-hidden="true"
      >
        <Icon name={peer.meta.micOn ? 'mic' : 'micOff'} size={peer.meta.micOn ? 11 : 13} />
      </span>
      {seatEmoji && (
        <SeatEmojiOverlay key={seatEmoji.key} animId={seatEmoji.animId} emoji={seatEmoji.emoji} />
      )}
      {/* Sem coroa por isHost declarado (PeerJS): dono/admin da sala
          aparecem pelo selo de sala junto ao nome (RoomSealBadge),
          só para UID igual ao dono conhecido ou da lista de admins. */}
    </div>
  );
}

/**
 * Áudio de quem está no palco fora da grade visível (caça-bugs
 * B4/B5, lote 3): no Cinema a grade mostra as cadeiras 1–4 e o
 * dono (0), o UID 1 e quem sentou acima da 4 ficavam sem tile —
 * e sem tile não havia <audio>, ou seja, falavam e ninguém ouvia.
 * Idem reduzir o nº de cadeiras com gente acima do limite. Este
 * componente mantém o <audio> (volume/mudo por pessoa valem igual)
 * sem desenhar cadeira nova: ninguém desce do palco por causa do
 * Cinema nem da redução, e todo ocupante continua audível.
 */
function HiddenPeerAudio({
  peer,
  volume,
  muted,
  onAudioEl,
  onAudioBlocked,
}: {
  peer: PeerState;
  volume: number;
  muted: boolean;
  onAudioEl: (peerId: string, el: HTMLAudioElement | null) => void;
  onAudioBlocked: (peerId: string) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioTracks = peer.stream ? peer.stream.getAudioTracks().length : 0;
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = peer.stream;
    el.volume = volume;
    el.muted = muted;
    if (peer.stream && (audioTracks > 0 || el.paused)) {
      void el.play().catch(() => onAudioBlocked(peer.meta.peerId));
    }
  }, [peer.stream, audioTracks, peer.meta.peerId, volume, muted, onAudioBlocked]);
  return (
    <audio
      ref={(el) => {
        audioRef.current = el;
        onAudioEl(peer.meta.peerId, el);
      }}
      autoPlay
      playsInline
      className="hidden"
      aria-hidden="true"
    />
  );
}

type Tab = 'chat' | 'gifts';


/**
 * UID canônico de staff (1–50, sem zeros à esquerda nem formato
 * alternativo): "01"/"1e1" não ganham selo de cargo na sala.
 */
function canonicalStaffUid(uid?: string): string {
  return uid && /^[1-9]\d?$/.test(uid) && Number(uid) <= 50 ? uid : '';
}

/**
 * Papel NA SALA para o selo de sala (máx. 1 selo de cargo +
 * 1 selo de sala por pessoa, sem TAG+AdminBadges+coroa duplicados):
 * dono só quando o UID é o dono conhecido da sala (hostUid do
 * registro) ou sou eu, o host local; admin só quem está na lista de
 * admins da sala (recebida de dono/UID 1 ou nomeada nesta sessão).
 * isHost declarado no PeerJS NÃO cria selo. Limite conhecido: o UID
 * do participante continua declarado no wire — onde AdminBadges já
 * renderizava (cadeira/chat/lista online), a troca é só visual.
 */
type RoomRole = 'owner' | 'admin' | null;
function roomRoleFor(
  uid: string | undefined,
  roomOwnerUid: string | undefined,
  roomAdmins: string[],
  selfHostUid?: string,
  official = false,
): RoomRole {
  if (!uid) return null;
  if (official) {
    // Oficial não tem admin nomeado: só selo de dono UID 1–3.
    return isOfficialRoomOwner(uid) ? 'owner' : null;
  }
  if ((roomOwnerUid && uid === roomOwnerUid) || (selfHostUid && uid === selfHostUid)) return 'owner';
  if (roomAdmins.includes(uid)) return 'admin';
  return null;
}

/** Selo de sala compacto: dono maior, admin da sala menor. */
function RoomRoleSeal({ role, size }: { role: RoomRole; size?: number }) {
  if (!role) return null;
  return (
    <RoomSealBadge
      role={role}
      size={size ?? (role === 'owner' ? 16 : 14)}
      label={role === 'owner' ? 'Dono(a)' : 'Admin'}
    />
  );
}

/** Celebração surpresa do retorno Lucky: explosão, contador subindo e pet comemorando. */
function LuckyReturnBurst({ amount, pending, milestone, giftId, name, mine }: {
  amount: number; pending: number; milestone: number; giftId: string; name: string; mine: boolean;
}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 1100);
      setShown(Math.round(amount * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [amount]);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[34%] z-[76] flex justify-center" aria-live="polite">
      <span className="lucky-return-burst relative flex flex-col items-center rounded-3xl bg-inkdeep/92 px-7 py-4 text-center shadow-[0_0_48px_rgba(245,158,11,0.7)] ring-2 ring-solargold">
        <span className="lucky-coin-rain" aria-hidden="true" />
        <span className="relative flex items-end justify-center">
          <img src={GIFT_ART[giftId]} alt="" className="h-20 w-20 rounded-2xl object-contain" />
          <span className="lucky-pet-party -ml-5"><Pet size={58} /></span>
        </span>
        <span className="mt-1 text-xs font-black text-solargoldsoft">
          {mine ? 'Retorno Lucky surpresa!' : `${name} ganhou retorno no Lucky!`}
        </span>
        <span className="flex items-center gap-1.5 text-4xl font-black text-paper">
          <CurrencyIcon kind="crystal" size={34} animated />
          +{shown.toLocaleString('pt-BR')}
        </span>
        <span className="text-xs font-bold text-mist">
          cristais de volta no combo x{milestone}
          {pending > 0 ? ` • ${pending.toLocaleString('pt-BR')} guardados para amanhã` : ''}
        </span>
      </span>
    </div>
  );
}

// Janela real do combo flutuante (sala V3, designer-2 rodada 3):
// 12 s a partir do envio, renovada a cada toque no combo. A barra
// de tempo e os segundos do botao leem deste mesmo prazo — ao
// zerar, o botao some e so volta abrindo a loja de novo.
const COMBO_WINDOW_MS = 12000;
// Tempo do anel de destaque de quem acabou de chegar na plateia.
const ARRIVAL_RING_MS = 6000;

export default function RoomView({ room, profile, gold, crystals, isHost, onGoldChange, onCrystalsChange, onAwardXp, onLeave, onJoinRoom }: RoomViewProps) {
  const engineRef = useRef<VoiceSdk | null>(null);
  const startedRef = useRef(false);
  const awardedJoinRef = useRef(false);
  // Tarefas diárias: tempo no palco e tempo ao vivo medidos de verdade.
  const stageSinceRef = useRef<number | null>(null);
  const roomSinceRef = useRef<number | null>(null);
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const [snap, setSnap] = useState<SdkSnapshot | null>(null);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(true);
  const joiningRef = useRef(true);
  // Entrada sem texto de "conectando/aguardando" e sem erro falso
  // (Gabriel, 2026-12-17): o esqueleto da sala fica em silêncio
  // enquanto o motor tenta (LiveKit 2x + compatível); erro só quando
  // tudo falhou de verdade. O teto final é generoso para nunca
  // acusar demora de uma conexão que ainda vai pousar.
  useEffect(() => {
    if (!joining) return;
    const timer = window.setTimeout(() => {
      setJoining(false);
      setError('Não consegui conectar à sala. Verifique sua internet, saia e entre de novo.');
    }, 45000);
    return () => window.clearTimeout(timer);
  }, [joining]);
  // Ouvinte entra sem microfone: o mic começa desligado e só liga quando
  // o usuário sobe no palco. Sala só de voz — não há câmera.
  const [micOn, setMicOn] = useState(false);
  // Sequência do toque no mic: rejeição de um toque antigo não
  // reverte o ícone de um toque mais novo.
  const micToggleSeqRef = useRef(0);
  const [tab, setTab] = useState<Tab>('chat');
  const [chatText, setChatText] = useState('');
  const [giftTarget, setGiftTarget] = useState<string | null>(null);
  // Galeria nova: várias pessoas selecionadas no "Para".
  const [giftTargets, setGiftTargets] = useState<string[]>([]);
  // Nome de quem foi selecionado (para avisar QUEM saiu da sala —
  // o peer some da lista e o nome iria junto sem isto).
  const giftTargetNamesRef = useRef<Record<string, string>>({});
  const missingGiftToastRef = useRef<Set<string>>(new Set());
  // Saída da tentativa incerta: fingerprint já avisado uma vez;
  // repetir o envio diferente libera (ver sendGiftLocked).
  const uncertainReleaseRef = useRef<string | null>(null);
  // Combo tocando: selo dourado na sala + linha única no chat atualizando.
  const [comboBanner, setComboBanner] = useState<{ count: number; giftId: string; key: number } | null>(null);
  const [luckyReturn, setLuckyReturn] = useState<{ amount: number; pending: number; milestone: number; giftId: string; name: string; mine: boolean; key: number } | null>(null);
  const [giftChatNotice, setGiftChatNotice] = useState<ChatMessage | null>(null);
  // Item 9 — efeitos da sala: chaves do usuário, presente grande em tela
  // cheia, efeito de entrada e folha de configurações.
  const [roomFx, setRoomFx] = useState<RoomFxPrefs>(() => loadRoomFx());
  const [bigGift, setBigGift] = useState<BigGift | null>(null);
  // Vídeo do presente rodando por completo (Gabriel, 2026-12-14): a
  // cena atual nunca corta nem reinicia; todo presente grande que
  // chega durante ela — inclusive o mesmo de novo, que não tem
  // combo — espera na fila e toca em seguida (B10).
  const bigGiftRef = useRef<BigGift | null>(null);
  const bigGiftQueueRef = useRef<BigGift[]>([]);
  // Contador honesto da fila de cenas pagas esperando (giftScene).
  const [bigGiftQueued, setBigGiftQueued] = useState(0);
  // Combo flutuante: para TODO presente SEM vídeo (Gabriel,
  // 2026-12-15) — ao enviar, a loja fecha sozinha e sobra este botão
  // pequeno no canto para mandar vários em combo. Presente com vídeo
  // não tem combo: a loja fecha e o vídeo roda completo em tela cheia
  // limpa, sem botão por cima.
  const [floatCombo, setFloatCombo] = useState<{
    giftId: string;
    qty: number;
    fromBag: boolean;
    recipientUids: string[];
    count: number;
    endsAt: number;
  } | null>(null);
  const [selectedGiftId, setSelectedGiftId] = useState<string | null>(null);
  const floatComboRef = useRef(floatCombo);
  floatComboRef.current = floatCombo;
  // Trava central de envio de presente (crítico 2026-12-14): toque
  // rápido na galeria/aba Presentes/combo flutuante disparava vários
  // sendGift ao mesmo tempo; todos liam o mesmo saldo, todos passavam
  // na checagem e o débito final era um só — presente de graça. O ref
  // trava na hora (antes de qualquer await); o estado só desabilita os
  // botões na tela. Combo legítimo continua: terminou um envio, o
  // próximo toque envia de novo.
  const giftSendingRef = useRef(false);
  const [giftSending, setGiftSending] = useState(false);
  // Relogio do combo: alimenta a barra de tempo e os segundos do
  // botao (100 ms para a barra andar suave) e apaga o combo no
  // instante em que o prazo real zera.
  const [comboNow, setComboNow] = useState(() => Date.now());
  useEffect(() => {
    if (!floatCombo) return;
    setComboNow(Date.now());
    const tick = window.setInterval(() => setComboNow(Date.now()), 100);
    const t = window.setTimeout(
      () => setFloatCombo(null),
      Math.max(0, floatCombo.endsAt - Date.now()),
    );
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(t);
    };
  }, [floatCombo?.endsAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [entryFx, setEntryFx] = useState<EntryFx | null>(null);
  // Fila de efeitos de entrada (um de cada vez; no máximo 3 esperando).
  const entryQueueRef = useRef<EntryFx[]>([]);
  const entryFxRef = useRef<EntryFx | null>(null);
  // Fatia 4 — presente voando de uma cadeira para outra (além da animação
  // grande em tela cheia, que continua). Elementos das cadeiras do palco
  // (para medir a posição) e participantes atuais (o onGift fecha sobre o
  // primeiro render, por isso o ref).
  const [giftFlies, setGiftFlies] = useState<GiftFlyItem[]>([]);
  const seatElsRef = useRef<Record<number, HTMLDivElement | null>>({});
  // Avatares da plateia (destino/origem do voo quando fora do palco).
  const peerElsRef = useRef<Record<string, HTMLElement | null>>({});
  const peersRef = useRef<PeerState[]>([]);
  const [showFxSettings, setShowFxSettings] = useState(false);
  // Combo: mesmo presente, do mesmo remetente p/ o mesmo destino, em até 5 s.
  const comboRef = useRef({ key: '', count: 0, at: 0 });
  // Efeito de entrada: quando cada UID foi visto pela primeira vez nesta
  // sala e para quem o efeito já tocou (não repete ao trocar de
  // cadeira/mic; quem sai e volta dispara de novo).
  const entrySeenRef = useRef<Map<string, number> | null>(null);
  const entryShownRef = useRef<Set<string>>(new Set());
  // Visitante recem-chegado: UID -> instante em que o anel de
  // destaque apaga. Quem ja estava na sala no primeiro snapshot
  // nao ganha anel (mesma regra do efeito de entrada).
  const [recentArrivals, setRecentArrivals] = useState<Record<string, number>>({});
  const [showRecharge, setShowRecharge] = useState(false);
  // Trava contra toque duplo na recarga gratuita de teste da sala.
  const rechargeBusyRef = useRef(false);
  // Nonce da tentativa de recarga não confirmada: repetir o MESMO
  // pacote reusa o nonce (servidor idempotente, não credita 2x).
  const rechargeNonceRef = useRef<{ amount: number; nonce: string } | null>(null);
  const [audioBlocked, setAudioBlocked] = useState<Set<string>>(new Set());
  const [peerAudio, setPeerAudio] = useState<Record<string, PeerAudioSetting>>({});
  // Chat do Supabase (null = sala só local / sem Supabase: chat via PeerJS).
  const [sbChat, setSbChat] = useState<ChatMessage[] | null>(null);
  // Relógio do TTL do chat (B7): declarado aqui porque a lista
  // exibida filtra por ele antes do efeito do chat da nuvem.
  const [chatNow, setChatNow] = useState(() => Date.now());
  const chatEndRef = useRef<HTMLDivElement>(null);
  // Sala exibida (com extras locais: capa, anúncio, etiquetas).
  const [roomState, setRoomState] = useState<RoomInfo>(() => applyExtras(room));
  // Anúncio da sala: passa quando o usuário chega e de novo a cada
  // 1 minuto (fica 20 s na tela, some, volta no minuto seguinte).
  const [announcementVisible, setAnnouncementVisible] = useState(true);
  useEffect(() => {
    if (!roomState.announcement?.trim()) return;
    setAnnouncementVisible(true);
    let hide = window.setTimeout(() => setAnnouncementVisible(false), 20000);
    const cycle = window.setInterval(() => {
      setAnnouncementVisible(true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => setAnnouncementVisible(false), 20000);
    }, 60000);
    return () => { window.clearTimeout(hide); window.clearInterval(cycle); };
  }, [roomState.announcement]);
  // Capa da sala ao vivo: antes a sala só conhecia a capa de quando entrou
  // — se o dono trocasse a foto com a sala aberta, ninguém via (nem ele).
  // Rebusca a sala na nuvem de tempos em tempos e ao voltar para a aba.
  // 30 s (antes 10 s): a capa muda raramente e o refresh ao voltar para
  // a aba cobre o caso comum — 3x menos consultas sem perder a novidade
  // (otimização, fatia B).
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (document.hidden) return;
      const fresh = await fetchRoomByCode(room.code, profile.uid);
      if (!alive || !fresh) return;
      setRoomState((cur) => {
        if (
          fresh.coverUrl === cur.coverUrl &&
          fresh.name === cur.name &&
          (fresh.welcomeMessage ?? '') === (cur.welcomeMessage ?? '') &&
          (fresh.announcement ?? '') === (cur.announcement ?? '')
        ) {
          return cur;
        }
        return {
          ...cur,
          coverUrl: fresh.coverUrl,
          name: fresh.name,
          welcomeMessage: fresh.welcomeMessage ?? cur.welcomeMessage,
          announcement: fresh.announcement,
        };
      });
    };
    const timer = window.setInterval(() => void refresh(), 30000);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // só ao entrar na sala
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.code]);
  const [showInfo, setShowInfo] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  // Ludo B: tabuleiro/cadeirinhas moram na própria sala (inline).
  // showGames = estou vendo o tabuleiro; minimizado vira bolinha.
  const [showGames, setShowGames] = useState(false);
  const [ludoLobbyHidden, setLudoLobbyHidden] = useState(false);
  // Dominó em duplas (090): folha sobre a sala real; ping pelo fio só
  // manda reler o estado redigido do servidor (nenhum dado da mesa).
  const [showDomino, setShowDomino] = useState(false);
  const [dominoMinimized, setDominoMinimized] = useState(false);
  // Bolinha do Dominó embaixo: quem não joga fica na sala normal e
  // só assiste se tocar nela (sem ocupar cadeira, sem ver mãos).
  const [dominoLive, setDominoLive] = useState(false);
  const [dominoPingSignal, setDominoPingSignal] = useState(0);
  const dominoPingAtRef = useRef(0);
  const dominoToastAtRef = useRef(0);
  const showDominoRef = useRef(false);
  showDominoRef.current = showDomino;
  // Card de jogos da sala (botão Jogos da barra de baixo): lista os jogos.
  const [showGamesCard, setShowGamesCard] = useState(false);
  const [showActivityDrawer, setShowActivityDrawer] = useState(false);
  // Kebab (3 pontinhos) no topo: menu único da sala — unifica a antiga
  // engrenagem e o Centro de Diversão (pedido de Gabriel, 2026-12-19).
  const [showKebabMenu, setShowKebabMenu] = useState(false);
  // Confirmações nomeando o efeito (mutar todos / banir 24h).
  const [confirmMuteAll, setConfirmMuteAll] = useState(false);
  const [confirmBan, setConfirmBan] = useState<{ uid: string; name: string; peerId: string } | null>(null);
  const [showReportRoom, setShowReportRoom] = useState(false);
  const [funPanel, setFunPanel] = useState<'none' | 'shop' | 'accessories' | 'tasks'>('none');
  const [funShopTab, setFunShopTab] = useState('frame');
  // Configuração da sala (tema, papel de parede, boas-vindas) — só o dono edita.
  const [showRoomSettings, setShowRoomSettings] = useState(false);
  // Boas-vindas automáticas: quem já recebeu (para não repetir na sessão).
  const welcomedRef = useRef(new Set<string>());
  // Chat do Supabase por ref (o envio da boas-vindas roda fora do render).
  const sbChatRef = useRef<ChatMessage[] | null>(null);
  // Lista da plateia (fotos + nomes; abre da faixa da plateia).
  const [showAudience, setShowAudience] = useState(false);
  // Reações com emoji — voam na tela de todo mundo na sala (canal de dados do motor).
  const [emojiFloats, setEmojiFloats] = useState<{ id: string; emoji: string; animId?: string; left: number }[]>([]);
  // Emoji de sala sobre a cadeira de quem mandou (~1,8s e some).
  const [seatEmojis, setSeatEmojis] = useState<Record<string, { key: string; animId?: string; emoji: string }>>({});
  const emojiSeenRef = useRef(new Map<string, number>());
  const emojiLastSentRef = useRef(0);
  const [emojiCooldown, setEmojiCooldown] = useState(false);
  // Folha de ações da cadeira (abre ao tocar numa cadeira): Subir, Convidar,
  // Silenciar, Trancar/Destrancar o assento e Silenciar todos (dono).
  const [seatSheet, setSeatSheet] = useState<{ seat: number; peerId: string | null } | null>(null);
  // Subida em andamento (B8): segundo toque avisa em vez de sumir.
  const seatClaimUiRef = useRef(false);
  // Seletor de emojis da barra de baixo (emojis animados do pet + reações).
  const [showEmojiSheet, setShowEmojiSheet] = useState(false);
  // Mensagens privadas dentro da sala (ALL / Friends / Official).
  const [showDm, setShowDm] = useState(false);
  // Caixa de presentes (loja como folha, com saldo, quantidade e Enviar).
  const [showGiftShop, setShowGiftShop] = useState(false);
  // Rank da sala (folha do calor): Riqueza por hora + HOT + membros.
  const [showRank, setShowRank] = useState(false);
  // Pet voando/subindo na tela quando alguém reage com um emoji do pet.
  const [petFloats, setPetFloats] = useState<{ id: string; left: number }[]>([]);
  // Calor da sala: reações com emoji do pet e reações aquecem um pouco.
  const [petReactions, setPetReactions] = useState(0);
  const [reactionCount, setReactionCount] = useState(0);
  // Presentes recebidos nesta sessão (para a "Riqueza por hora" do rank).
  const [giftLog, setGiftLog] = useState<{ toUid: string; toName: string; fromName?: string; price: number; at: number }[]>([]);
  // Curtir/seguir a sala (migração 014): é o coração do topo.
  // Membresia paga é outra coisa e depende da taxa (não definida).
  const [following, setFollowing] = useState(() => isFollowingRoom(room.code, profile.uid));
  const [followBusy, setFollowBusy] = useState(false);
  // Folha do "+ Membro": explica que a taxa ainda não foi definida
  // (sem cobrança falsa — ver lib/roomFinal.ts).
  const [showMemberFee, setShowMemberFee] = useState(false);
  const [members, setMembers] = useState<Contact[]>(() => loadRoomFollowersLocal(room.code));
  // Funções estilo SoulChill: administradores da sala, lista negra da sala
  // e saco da sorte (lucky bag) — via canal custom da sala.
  const [roomAdmins, setRoomAdmins] = useState<string[]>([]);
  // A lista só é "conhecida" depois de recebida do dono/UID 1 ou de o
  // dono nomear alguém nesta sessão. Sem isso, retransmitir a lista
  // vazia inicial apagaria os admins de todo mundo (ver retransmissão).
  const [roomAdminsKnown, setRoomAdminsKnown] = useState(false);
  // Revogados conhecidos (panel_revoked_at): próprio perfil + staff
  // presente buscada na nuvem. Na oficial, revogado não é dono/
  // staff operacional e o estado dele não vale. Sem dado remoto,
  // lista só com o conhecido — servidor continua autoridade.
  const [revokedUids, setRevokedUids] = useState<string[]>(() =>
    profile.panelRevokedAt && profile.uid !== '1' ? [profile.uid] : []);
  const revokedUidsRef = useRef<string[]>(revokedUids);
  revokedUidsRef.current = revokedUids;
  const [seatCount, setSeatCount] = useState<number>(() => {
    // Oficial é sempre 15 cadeiras: localStorage/tamanho velho da
    // lista nunca encolhe a sala oficial.
    if (room.officialKind) return OFFICIAL_SEAT_COUNT;
    try {
      const n = Number(localStorage.getItem(`fallou.seatCount.${room.code}`));
      const local = [4, 8, 12, 15].includes(n) ? n : 8; // padrão 8 no total: dono + 7
      // Teto do servidor (063): sala configurada menor manda na
      // hora; maior que o padrão só com o dono retransmitindo ou
      // sincronizando — o default 15 do banco não vira 15 cadeiras
      // na tela de quem nunca configurou isso.
      return room.seatCount ? Math.min(local, room.seatCount) : local;
    } catch { return 8; }
  });
  const [showRoomManage, setShowRoomManage] = useState(false);
  const [audienceTab, setAudienceTab] = useState<'online' | 'membros' | 'admins'>('online');
  const [blacklist, setBlacklist] = useState<{ uid: string; name: string; until: number }[]>(() => {
    try {
      const raw = localStorage.getItem(`fallou.roomBlacklist.${room.code}`);
      const list = raw ? (JSON.parse(raw) as { uid: string; name: string; until: number }[]) : [];
      return (Array.isArray(list) ? list : []).filter(
        (b) => b && typeof b.uid === 'string' && typeof b.until === 'number' && b.until > Date.now(),
      );
    } catch { return []; }
  });
  const [luckyBag, setLuckyBag] = useState<{ id: string; fromName: string; fromUid: string; total: number; parts: number; grabbed: boolean; expiresAt: number } | null>(null);
  const [showLucky, setShowLucky] = useState(false);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [cinemaCloseConfirm, setCinemaCloseConfirm] = useState(false);
  // Cinema sincronizado: estado autoritativo do controlador (dono/admin).
  const [cinema, setCinema] = useState<CinemaState | null>(null);
  const cinemaRef = useRef<CinemaState | null>(null);
  const cinemaModeRef = useRef(false);
  cinemaModeRef.current = cinemaMode;
  cinemaRef.current = cinema;
  // videoId junto: posição/duração de um vídeo anterior nunca pode
  // ser lida como "o vídeo atual acabou" na posse do Cinema.
  const cinemaInfoRef = useRef({ currentTime: 0, duration: 0, playerState: -1, videoId: '' });
  // Erro do player já tratado para esta instância do estado (sem
  // queimar a fila inteira se o onError repetir para o mesmo vídeo).
  const cinemaErrorHandledRef = useRef('');
  const [cinemaInfo, setCinemaInfo] = useState({ currentTime: 0, duration: 0, playerState: -1 });
  const [cinemaScrub, setCinemaScrub] = useState<number | null>(null);
  // Mutados pelo dono/admin persistem neste aparelho: descer/subir e
  // sair/reentrar não furam o mute (o estado também é retransmitido
  // pelo dono/admin para quem entra depois).
  const [mutedUids, setMutedUids] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`fallou.roomMuted.${room.code}`);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list)
        ? list.filter((u): u is string => typeof u === 'string' && u !== '1').slice(0, 100)
        : [];
    } catch { return []; }
  });
  const [inviteOnly, setInviteOnly] = useState<boolean>(() => {
    // Verdade do servidor (room_get_by_code, 063) quando veio;
    // senão o estado local/fio de hoje.
    if (typeof room.stageInviteOnly === 'boolean') return room.stageInviteOnly;
    try { return localStorage.getItem(`fallou.inviteOnly.${room.code}`) === '1'; } catch { return false; }
  });
  const [ludo, setLudo] = useState<LudoState | null>(null);
  // Lobby B: cadeirinhas embaixo (máx. 4), dono convida, completou
  // 4 -> contagem de 3s -> jogo. Sem parceiro completando a mesa.
  const [ludoLobby, setLudoLobby] = useState<LudoLobbyState | null>(null);
  const ludoLobbyRef = useRef<LudoLobbyState | null>(null);
  ludoLobbyRef.current = ludoLobby;
  const ludoRef = useRef<LudoState | null>(null);
  ludoRef.current = ludo;
  // Fluxo do jogo aberto (lobby ou partida): avisos de sistema de
  // subiu/desceu de cadeira somem (Gabriel, 2026-12-23); chat de
  // gente e erro real continuam. Ref p/ callbacks criados 1x.
  const gameFlowActive = Boolean(
    ludoLobby || (ludo && !ludo.finished && ludo.winner === null)
    || showDomino || dominoLive,
  );
  const gameFlowActiveRef = useRef(false);
  gameFlowActiveRef.current = gameFlowActive;
  const isHostRef = useRef(isHost);
  isHostRef.current = isHost;
  const isRoomOwnerRef = useRef(false);
  isRoomOwnerRef.current = room.officialKind
    ? isOfficialRoomOwner(profile.uid) && !revokedUids.includes(profile.uid)
    : isHost;

  const ludoTimerRef = useRef<number | null>(null);
  const ludoRollBusyRef = useRef(false);
  const ludoLastStateAtRef = useRef(0);
  const ludoAuthorityAbsentSinceRef = useRef<number | null>(null);
  const ludoLobbyHostAbsentRef = useRef<{ key: string; since: number } | null>(null);
  const ludoAttestedFinishRef = useRef<string | null>(null);
  const moderatorUidsNow = () => room.officialKind
    // Oficial: sem admin nomeado — donos UID 1–3 (revogado fora).
    ? ['1', '2', '3'].filter((u) => !revokedUidsRef.current.includes(u))
    : [room.hostUid, ...roomAdminsRef.current, '1'].filter((u): u is string => Boolean(u));
  const presentUidsNow = () => peersRef.current.map((x) => x.meta.uid);
  const ludoAuthorityMine = (st: LudoState | null) =>
    Boolean(st && (st.authorityUid ? st.authorityUid === profile.uid : isRoomOwnerRef.current));
  /**
   * Autoridade do Ludo publica estado novo. Ação ilegal devolve a
   * MESMA referência na engine: aqui ela não vira broadcast nem
   * sobe seq (spam de clique não estende vez nem dessincroniza).
   * Nascimento nasce seq 0 e a posse do sucessor (assumeLudo) já
   * sobe epoch+seq — nenhum dos dois ganha bump de novo, senão o
   * receptor recusaria a transição (seq tem que subir de 1 em 1).
   * Ação comum derivada do estado atual sobe seq uma vez aqui.
   */
  const broadcastLudo = (next: LudoState) => {
    const cur = ludoRef.current;
    if (next === cur) return;
    const sameGame = Boolean(cur && next.id && cur.id === next.id);
    const alreadyVersioned = !sameGame || (next.seq ?? 0) === (cur?.seq ?? 0) + 1;
    if (sameGame && !alreadyVersioned && (next.seq ?? 0) !== (cur?.seq ?? 0)) return;
    const bumped = alreadyVersioned
      ? { ...next, finished: next.finished === true || next.winner !== null }
      : bumpLudo(next);
    ludoRef.current = bumped;
    setLudo(bumped);
    ludoLastStateAtRef.current = Date.now();
    if (bumped.id && bumped.players.some((pl) => pl.uid === profile.uid && !pl.bot)) {
      // Prova da tarefa de Ludo no servidor (072): inicio e fim
      // registrados com presenca viva; sem a RPC, nada quebra.
      if (!bumped.finished && bumped.winner === null) {
        attestLudoMatch('begin', bumped.id, room.code);
      }
      if ((bumped.finished || bumped.winner !== null) && ludoAttestedFinishRef.current !== bumped.id) {
        ludoAttestedFinishRef.current = bumped.id;
        attestLudoMatch('finish', bumped.id, room.code);
      }
    }
    // Tarefa local: só humano da mesa, partida com movimentos de
    // verdade e uma vez por partida (dedupe persistido).
    maybeRecordLudoFinished(bumped, profile.uid, { record: recordLudoGame });
    engineRef.current?.sendCustom({ kind: 'ludo-state', state: bumped });
  };
  useEffect(
    () => () => {
      if (ludoTimerRef.current !== null) window.clearInterval(ludoTimerRef.current);
    },
    [],
  );
  /* ---- Ludo B fusão: lobby das cadeirinhas (autoridade = hostUid
   * vigente; nasce o dono da sala, sucessor assume se ele sair) ---- */
  const ludoLobbyMine = (st: LudoLobbyState | null = ludoLobbyRef.current) =>
    Boolean(st && st.hostUid === profile.uid);
  const broadcastLobby = (next: LudoLobbyState | null) => {
    if (next !== null && next === ludoLobbyRef.current) return;
    ludoLobbyRef.current = next;
    setLudoLobby(next);
    engineRef.current?.sendCustom({ kind: 'ludo-lobby-state', state: next });
  };
  /** Dono aplica ação do lobby e publica; mesa cheia arma a
   * contagem de 3s na hora (lobbyStartCountdown é idempotente). */
  const applyLobby = (next: LudoLobbyState) => {
    if (next.hostUid !== profile.uid || next === ludoLobbyRef.current) return;
    broadcastLobby(lobbyStartCountdown(next, Date.now()));
  };
  /** Dono abre as cadeirinhas (ou reabre depois da partida). */
  const openLudoLobby = async () => {
    // Sala oficial: abrir jogo passa pelo servidor (dono 1-3, auditado).
    if (!(await officialGate('games', null, { game: 'ludo', state: 'open' }))) return;
    setLudoLobbyHidden(false);
    if (ludoLobbyRef.current) {
      // Mesa vigente (minha ou do sucessor): só mostro; retransmito
      // se a autoridade for eu.
      if (ludoLobbyMine()) {
        engineRef.current?.sendCustom({ kind: 'ludo-lobby-state', state: ludoLobbyRef.current });
      }
      return;
    }
    if (!isRoomOwnerRef.current) {
      showToast('Só o dono da sala abre o Ludo — quando ele abrir, desça numa cadeirinha.', { kind: 'info' });
      return;
    }
    broadcastLobby(createLudoLobby(randomEventId(), profile.uid, profile.name));
  };
  const cancelLudoLobby = async () => {
    if (!ludoLobbyMine()) return;
    if (!(await officialGate('games', null, { game: 'ludo', state: 'close' }))) return;
    broadcastLobby(null);
    showToast('Mesa do Ludo cancelada.', { kind: 'info' });
  };
  // Bots (Gabriel, 2026-12-23): só após 10s esperando e ninguém
  // entrar, e como OFERTA — nunca de surpresa. Humano entrou/saiu
  // muda a configuração de vagas e a contagem recomeça; recusou,
  // não oferece de novo p/ a mesma configuração. Sem humano real
  // sentado não oferece nada (bot nunca joga sozinho).
  const botOfferTrackerRef = useRef<BotOfferTracker | null>(null);
  const [botOffer, setBotOffer] = useState<BotOfferStatus | null>(null);
  useEffect(() => {
    if (!ludoLobby || ludoLobby.phase !== 'lobby') {
      botOfferTrackerRef.current = null;
      setBotOffer(null);
      return;
    }
    const tick = () => {
      const cur = ludoLobbyRef.current;
      if (!cur || cur.phase !== 'lobby') return;
      const status = nextBotOffer(botOfferTrackerRef.current, {
        humanUids: cur.seats.filter((x) => x && !x.bot).map((x) => x!.uid),
        emptyCount: cur.seats.filter((x) => x === null).length,
        now: Date.now(),
      });
      botOfferTrackerRef.current = status.tracker;
      setBotOffer(
        status.phase === 'waiting' || status.phase === 'offer' ? status : null,
      );
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [ludoLobby]);
  const acceptLudoBots = () => {
    const cur = ludoLobbyRef.current;
    if (!cur || !ludoLobbyMine(cur)) return;
    // applyLobby arma a contagem de 3s com a mesa completa.
    applyLobby(lobbyFillWithBots(cur, LUDO_BOTS));
  };
  const declineLudoBots = () => {
    if (botOfferTrackerRef.current) {
      botOfferTrackerRef.current = declineBotOffer(botOfferTrackerRef.current);
    }
    setBotOffer(null);
  };
  // Completou 4 -> contagem de 3s -> jogo (só o dono cria a
  // partida, com os 4 humanos na ordem das cadeirinhas; duplas
  // 0+2 x 1+3). Alguém levantar na contagem cancela (engine do
  // lobby volta para 'lobby' e este efeito limpa o timer).
  useEffect(() => {
    if (!ludoLobby || ludoLobby.hostUid !== profile.uid || ludoLobby.phase !== 'countdown' || !ludoLobby.countdownEndsAt) return;
    const lobbyId = ludoLobby.id;
    const delay = Math.max(0, ludoLobby.countdownEndsAt - Date.now());
    const timer = window.setTimeout(() => {
      const cur = ludoLobbyRef.current;
      if (!cur || cur.id !== lobbyId || cur.phase !== 'countdown') return;
      const players = lobbyPlayers(cur);
      if (!players) return;
      broadcastLobby(null);
      ludoAttestedFinishRef.current = null;
      broadcastLudo(newLudoState(players, profile.uid, randomEventId()));
      setShowGames(true);
    }, delay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ludoLobby]);
  /** Rolagem da autoridade: dado criptográfico LOCAL
   * (ludoRollWithSource sem valor de servidor), rotulado na tela
   * como "Dado local (servidor pendente)". A 092/ludoDiceServer
   * NÃO é chamada — insegura como está (fiscal 85 nº 5); só ligar
   * com SQL corrigido e aprovado à parte. */
  const rollLudoAsAuthority = () => {
    const cur = ludoRef.current;
    if (!cur || cur.finished || cur.winner !== null || cur.rolled) return;
    if (!ludoAuthorityMine(cur) || ludoRollBusyRef.current) return;
    ludoRollBusyRef.current = true;
    try {
      const { state } = ludoRollWithSource(cur);
      broadcastLudo(state);
    } finally {
      ludoRollBusyRef.current = false;
    }
  };

  // Tick de 1s do lobby (fusão): autoridade poda convite/querendo
  // vencidos (TTL 30s/60s) e cadeirinha de quem saiu; dono ausente
  // confirmado (4s de folga p/ a lista convergir, como na posse do
  // jogo) -> sucessor determinístico assume (epoch+1) e retransmite;
  // sem sucessor, cada aparelho fecha a própria mesa (sem broadcast
  // de fechamento que qualquer um pudesse forjar).
  useEffect(() => {
    const id = window.setInterval(() => {
      const lobby = ludoLobbyRef.current;
      if (!lobby) {
        ludoLobbyHostAbsentRef.current = null;
        return;
      }
      const present = [...new Set([...presentUidsNow(), profile.uid])];
      if (lobby.hostUid === profile.uid) {
        ludoLobbyHostAbsentRef.current = null;
        const plano = planLobbyPruneTick(lobby, profile.uid, present);
        if (plano.action === 'retransmit') {
          broadcastLobby(lobbyStartCountdown(plano.state, Date.now()));
        }
        return;
      }
      if (present.includes(lobby.hostUid)) {
        ludoLobbyHostAbsentRef.current = null;
        return;
      }
      const key = `${lobby.id}:${lobby.hostUid}:${lobby.hostEpoch}`;
      if (ludoLobbyHostAbsentRef.current?.key !== key) {
        ludoLobbyHostAbsentRef.current = { key, since: Date.now() };
        return;
      }
      if (Date.now() - ludoLobbyHostAbsentRef.current.since < 4000) return;
      const plano = planLobbyHostSuccession(
        lobby, profile.uid, present, moderatorUidsNow(), true,
      );
      if (plano.action === 'retransmit') {
        ludoLobbyHostAbsentRef.current = null;
        showToast('Quem comandava a mesa do Ludo saiu — você assumiu as cadeirinhas.', { kind: 'info' });
        broadcastLobby(lobbyStartCountdown(plano.state, Date.now()));
      } else if (plano.action === 'close') {
        ludoLobbyHostAbsentRef.current = null;
        ludoLobbyRef.current = null;
        setLudoLobby(null);
        showToast('A mesa do Ludo fechou: quem comandava saiu e ninguém assumiu.', { kind: 'info' });
      }
      // 'none': outro é o sucessor — espero o estado novo (epoch+1).
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bots jogam pelo aparelho da autoridade, sem falar nada — mas
  // NUNCA sozinhos (Gabriel, 2026-12-23): sem humano real na
  // partida presente na sala, o bot não joga; passada a folga de
  // ausência, a partida encerra e os bots saem.
  useEffect(() => {
    if (!ludoAuthorityMine(ludo) || !ludo || ludo.finished || ludo.winner !== null) return;
    const present = [...presentUidsNow(), profile.uid];
    if (!botsMayPlay(ludo.players, present)) {
      const t = window.setTimeout(() => {
        const cur = ludoRef.current;
        if (!cur || cur.finished || cur.winner !== null) return;
        if (botsMayPlay(cur.players, [...presentUidsNow(), profile.uid])) return;
        broadcastLudo(finishLudo(cur, 'sem jogador real na sala — os bots saíram.'));
      }, LUDO_ABSENT_SKIP_SECONDS * 1000);
      return () => window.clearTimeout(t);
    }
    const current = ludo.players[ludo.turn];
    if (!current?.bot) return;
    const t = window.setTimeout(() => {
      const cur = ludoRef.current;
      if (!cur || cur.finished || cur.winner !== null || !cur.players[cur.turn]?.bot) return;
      if (!botsMayPlay(cur.players, [...presentUidsNow(), profile.uid])) return;
      if (cur.rolled) broadcastLudo(ludoMove(cur, botToken(cur)));
      else rollLudoAsAuthority();
    }, 1100);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ludo]);

  // Item 26: timer da vez do Ludo. Os LUDO_TURN_SECONDS são da vez
  // INTEIRA (rolar + mover): quem manda é o turnDeadlineAt do
  // estado, não um relógio local reiniciado a cada ação — rolar,
  // tirar 6 sem movimento, spam ilegal ou outro jogador sair não
  // renovam o prazo. A contagem aparece para todo mundo e a
  // autoridade pula a vez de quem ficou sem agir — ou de quem saiu
  // da sala, após a folga de LUDO_ABSENT_SKIP_SECONDS. Pular não é
  // desistir: a pessoa continua na partida. Bots não entram aqui
  // (jogam pelo efeito acima, só na autoridade). Estado antigo sem
  // turnDeadlineAt ganha um prazo local único por vez (chave sem
  // seq/rolled, para rolar não reiniciar nem no legado).
  const [ludoTurnLeft, setLudoTurnLeft] = useState<number | null>(null);
  const ludoTurnRef = useRef<{ key: string; fallbackDeadline: number; absentSince: number | null } | null>(null);
  useEffect(() => {
    const player = ludo?.players[ludo.turn];
    if (!ludo || ludo.finished || ludo.winner !== null || !player || player.bot || player.quit) {
      setLudoTurnLeft(null);
      ludoTurnRef.current = null;
      return;
    }
    const key = `${ludo.id ?? ''}:${ludo.turn}:${ludo.turnDeadlineAt ?? `legacy-${ludo.moves ?? 0}`}`;
    if (ludoTurnRef.current?.key !== key) {
      ludoTurnRef.current = { key, fallbackDeadline: Date.now() + LUDO_TURN_SECONDS * 1000, absentSince: null };
    }
    const tick = () => {
      const cur = ludoRef.current;
      const track = ludoTurnRef.current;
      if (!cur || !track || track.key !== key) return;
      const current = cur.players[cur.turn];
      const deadline = cur.turnDeadlineAt ?? track.fallbackDeadline;
      setLudoTurnLeft(Math.min(
        LUDO_TURN_SECONDS,
        Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
      ));
      if (!ludoAuthorityMine(cur) || !current || current.bot || current.quit) return;
      const present = current.uid === profile.uid || presentUidsNow().includes(current.uid);
      if (!present) {
        if (track.absentSince === null) {
          track.absentSince = Date.now();
        } else if (Date.now() - track.absentSince >= LUDO_ABSENT_SKIP_SECONDS * 1000) {
          ludoTurnRef.current = null;
          broadcastLudo(ludoSkipTurn(cur, 'saiu da sala.'));
          return;
        }
      } else {
        track.absentSince = null;
      }
      if (Date.now() >= deadline) {
        ludoTurnRef.current = null;
        broadcastLudo(ludoSkipTurn(cur, 'ficou sem agir.'));
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ludo]);
  const [showYoutube, setShowYoutube] = useState(false);
  const [showTrumpet, setShowTrumpet] = useState(false);
  const [trumpetSending, setTrumpetSending] = useState(false);
  const [trumpetText, setTrumpetText] = useState('');
  const [bullets, setBullets] = useState<{ id: string; text: string; name: string; top: number }[]>([]);
  const [showBullet, setShowBullet] = useState(false);
  const [bulletText, setBulletText] = useState('');
  const [seatTheme, setSeatTheme] = useState<string>(() => {
    // Oficial: tema vem do servidor (RoomInfo/live state), nunca
    // do localStorage velho deste aparelho.
    if (room.officialKind) return room.seatTheme ?? 'padrao';
    try { return localStorage.getItem(`fallou.seatTheme.${room.code}`) ?? 'padrao'; } catch { return 'padrao'; }
  });
  const [treasureClaimed, setTreasureClaimed] = useState(() => treasureClaimedToday(profile.uid, room.code));
  const [pkPunish, setPkPunish] = useState<string>(PK_PUNISHMENTS[0]);
  const [pkCustomPunish, setPkCustomPunish] = useState('');
  const [pkDuration, setPkDuration] = useState<number>(5);
  const [pkTeamA, setPkTeamA] = useState<string | null>(null);
  const [pkTeamB, setPkTeamB] = useState<string | null>(null);
  const luckyRef = useRef<{ id: string; total: number; parts: number; shares: number[]; claimedShares: Set<number>; grabbedBy: Set<string>; expiresAt: number } | null>(null);
  const luckyClaimedSharesRef = useRef<Set<number>>(new Set());
  const luckySuccessorGrabbedRef = useRef<Set<string>>(new Set());
  const luckyResultReceivedRef = useRef<Set<string>>(new Set());
  // Quem mandou o saco da sorte vigente (só ele distribui o resultado)
  // e qual é o teto dele: resultado maior que o total do saco, de
  // outro saco ou do próprio remetente nunca credita (crítico
  // 2026-12-14 — saco forjado cunhava ouros). Sem prova de débito no
  // servidor (Fase 2), o que segura o estrago é: teto de 1.000 da
  // interface, dedupe por saco, só creditar quem pegou e teto diário
  // de crédito (economy.ts).
  const luckyBagOwnerRef = useRef<{ id: string; fromUid: string; total: number; parts: number; shares?: number[]; expiresAt: number } | null>(null);
  // Sacos já vistos nesta sessão (reenvio do mesmo saco não reabre o
  // botão Pegar) e sacos que EU peguei (resultado sem pegar não credita).
  const luckyBagSeenRef = useRef<Set<string>>(new Set());
  const luckyBagGrabbedRef = useRef<Set<string>>(new Set());
  const roomAdminsRef = useRef<string[]>([]);
  roomAdminsRef.current = roomAdmins;
  const mutedRef = useRef<string[]>([]);
  mutedRef.current = mutedUids;
  const blacklistRef = useRef<{ uid: string; name: string; until: number }[]>([]);
  blacklistRef.current = blacklist;
  const inviteOnlyRef = useRef(false);
  inviteOnlyRef.current = inviteOnly;
  const seatCountRef = useRef(8);
  seatCountRef.current = seatCount;
  const seatThemeRef = useRef('padrao');
  seatThemeRef.current = seatTheme;
  // Estado da sala "conhecido" nesta sessão: só retransmite quem é
  // dono/UID 1 ou já recebeu/agiu neste estado. Sem isso, admin que
  // acabou de entrar retransmitia lista vazia/velha e apagava mute,
  // cadeado ou banimento de todo mundo.
  const stateKnownRef = useRef({ locked: false, muted: false, blacklist: false, stageMode: false, theme: false });
  const lastStateSendRef = useRef(0);
  const goldRef = useRef(gold);
  goldRef.current = gold;
  const isOfficialRoomView = Boolean(room.officialKind);
  const selfRevoked = isOfficialRoomView && profile.uid !== '1'
    && (revokedUids.includes(profile.uid) || Boolean(profile.panelRevokedAt));
  const isOfficialOwner = isOfficialRoomView && isOfficialRoomOwner(profile.uid) && !selfRevoked;
  const isRoomOwner = isOfficialRoomView ? isOfficialOwner : isHost;
  // Oficial: sem admin nomeado — dono UID 1–3 ou staff UID 4–50,
  // revogado conhecido fora. Comum: dono/admin nomeado/UID 1.
  const isRoomAdmin = isOfficialRoomView
    ? !selfRevoked && /^[1-9]\d*$/.test(profile.uid)
      && Number(profile.uid) >= 1 && Number(profile.uid) <= 50
    : isRoomOwner || roomAdmins.includes(profile.uid) || isAppOwner(profile.uid);
  // Configuração/diversão da sala (cadeado, só-convidados, Cinema,
  // PK, roleta, tema/admins): na oficial só dono UID 1–3. Staff
  // UID 4–50 e admin nomeado moderam (mute/ban/desbanir/descer
  // quem não é dono), mas não configuram nem viram dono.
  const canRoomConfig = isOfficialRoomView ? isOfficialOwner : isRoomAdmin;
  const canRoomConfigRef = useRef(canRoomConfig);
  canRoomConfigRef.current = canRoomConfig;
  // Kebab: configurar é do dono; na oficial, UID 1–3 são donos.
  const kebabVisibility = roomKebabVisibility({ isHost: isRoomOwner, isRoomAdmin });
  const roomAuthority = {
    hostUid: isOfficialRoomView ? undefined : room.hostUid ?? (isHost ? profile.uid : undefined),
    adminUids: isOfficialRoomView ? [] : roomAdmins,
    adminsKnown: roomAdminsKnown || isHost,
    official: isOfficialRoomView,
    revokedUids,
  };
  /** Posso moderar este alvo? UID 1 nunca; dono só pelo UID 1. */
  const canModerateUid = (uid: string) =>
    (isHost && !isOfficialRoomView && !isAppOwner(uid) && uid !== profile.uid) ||
    canModerateTarget(profile.uid, uid, roomAuthority);
  const targetProtected = (uid: string) => isProtectedTarget(profile.uid, uid, roomAuthority);
  /**
   * Sala oficial: poder de dono/moderador só vale com ok do
   * servidor (official_room_owner_action, auditado). Recusa ou
   * erro = nada acontece no fio e a pessoa vê o motivo. Sala
   * comum segue o caminho de sempre.
   */
  const officialGate = async (
    action: OfficialOwnerAction,
    targetUid?: string | null,
    payload: Record<string, unknown> = {},
  ): Promise<boolean> => {
    if (!isOfficialRoomView) return true;
    const res = await runOfficialOwnerAction(room.code, action, targetUid, payload)
      .catch(() => null);
    if (!res || res.error || !res.data?.ok) {
      showToast(res?.error ?? 'O servidor não confirmou esta ação na sala oficial. Tente de novo.',
        { kind: 'warning' });
      return false;
    }
    return true;
  };
  // Config que já veio do servidor no RoomInfo é estado conhecido.
  useEffect(() => {
    if (!room.officialKind) return;
    if (typeof room.stageInviteOnly === 'boolean') stateKnownRef.current.stageMode = true;
    if (room.seatTheme) stateKnownRef.current.theme = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ao entrar na oficial, config/mutados/lista negra vêm
  // do servidor (101), não só do fio de quem já estava.
  useEffect(() => {
    if (!room.officialKind) return;
    let alive = true;
    void getOfficialLiveState(room.code).then((res) => {
      if (!alive || res.error || !res.data) return;
      const live = res.data;
      // Anúncio oficial usa description (live.announcement):
      // limpa texto velho de rooms.announcement/catálogo.
      if (typeof live.announcement === 'string') {
        setRoomState((cur) => ({
          ...cur,
          announcement: live.announcement.trim().slice(0, 500) || undefined,
        }));
      }
      // Oficial não tem admin nomeado: live.admins é ignorado.
      setRoomAdmins([]);
      setRoomAdminsKnown(true);
      setMutedUids((cur) => mergeMutedUids(cur, live.muted.map(String), false, true));
      setBlacklist((cur) => mergeBlacklist(cur,
        live.blacklist.map((b) => ({ uid: String(b.uid), name: '', until: Date.parse(b.until) })),
        false, Date.now(), true));
      if (typeof live.config.inviteOnly === 'boolean') {
        setInviteOnly(live.config.inviteOnly);
        engineRef.current?.setInviteOnly(live.config.inviteOnly);
        stateKnownRef.current.stageMode = true;
      }
      if (live.config.seatTheme) {
        setSeatTheme(live.config.seatTheme);
        stateKnownRef.current.theme = true;
      }
      if (Array.isArray(live.config.lockedSeats)) {
        engineRef.current?.setLockedSeats(live.config.lockedSeats);
        stateKnownRef.current.locked = true;
      }
    }).catch(() => { /* sem estado do servidor: vale o fio, sem fingir */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.officialKind, room.code]);
  useEffect(() => {
    engineRef.current?.setModerator(isRoomAdmin);
    engineRef.current?.setRoomAdmins(
      isOfficialRoomView ? [] : roomAdmins,
      roomAdminsKnown || (isRoomOwner && !isOfficialRoomView),
    );
    engineRef.current?.setRevokedUids(revokedUids);
  }, [isRoomAdmin, roomAdmins, roomAdminsKnown, isRoomOwner, isOfficialRoomView, revokedUids]);
  useEffect(() => { engineRef.current?.setSeatCount(isOfficialRoomView ? OFFICIAL_SEAT_COUNT : seatCount); }, [seatCount, isOfficialRoomView]);
  // Dono sincroniza nº de cadeiras/só-convidados com o servidor
  // (063) ao entrar: o room_seat_take confere seat_count e
  // stage_invite_only do banco, e o default do banco (15/aberta)
  // não pode divergir da sala que o dono configurou neste
  // aparelho. Espelho em segundo plano, sem aguardar nada.
  useEffect(() => {
    if (!isHost || room.officialKind || !room.dbId || !db.isSupabaseConfigured()) return;
    persistRoomSetting(
      db.roomSettingsSet(room.code, {
        seatCount: seatCountRef.current,
        stageInviteOnly: inviteOnlyRef.current,
      }),
      'A configuração da sala',
    );
    // só na entrada do dono
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    engineRef.current?.setRoomMuted(mutedUids);
    try { localStorage.setItem(`fallou.roomMuted.${room.code}`, JSON.stringify(mutedUids)); } catch { /* ignora */ }
  }, [mutedUids, room.code]);
  useEffect(() => {
    engineRef.current?.setInviteOnly(inviteOnly);
    try { localStorage.setItem(`fallou.inviteOnly.${room.code}`, inviteOnly ? '1' : '0'); } catch { /* ignora */ }
  }, [inviteOnly, room.code]);
  // PK completo sincronizado: dono/admin inicia e retransmite o
  // estado (pk-state). Com a 073 o PK nasce no servidor e o placar
  // é derivado do gifts_log (room_pk_score): o fio só anuncia o
  // serverPkId; placar/vencedor do fio nunca são aceitos. Sem a 073
  // (legacy), o aparelho autoridade pontua como antes.
  const [showPk, setShowPk] = useState(false);
  const [pk, setPk] = useState<PkState | null>(null);
  const pkRef = useRef<PkState | null>(null);
  pkRef.current = pk;
  const pkAuthorityRef = useRef<string | null>(null);
  const pkGiftIdsRef = useRef<Set<string>>(new Set());
  const pkLastStateAtRef = useRef(0);
  const pkBroadcastTimerRef = useRef<number | null>(null);
  /** Placar do PK sai agrupado (250 ms): combo rápido não inunda o wire. */
  const broadcastPkSoon = () => {
    if (pkBroadcastTimerRef.current !== null) return;
    pkBroadcastTimerRef.current = window.setTimeout(() => {
      pkBroadcastTimerRef.current = null;
      const cur = pkRef.current;
      if (cur && pkAuthorityRef.current === cur.id && canRoomConfigRef.current) {
        engineRef.current?.sendCustom({ kind: 'pk-state', state: cur });
      }
    }, 250);
  };
  const [pkNow, setPkNow] = useState(Date.now());
  const [pkResultDismissed, setPkResultDismissed] = useState<string | null>(null);
  const pkServerRefreshTimerRef = useRef<number | null>(null);
  // Atividade ao vivo para a aba Jogos da Festa (079): dono/admin
  // reporta Cinema/Ludo/PK rolando a cada 30 s; o sinal vale 90 s.
  // Sem a 079 aplicada o reporte é recusado e a sala NÃO aparece na
  // aba Jogos (tema não substitui o sinal): avisa o dono/admin uma
  // vez por atividade, em vez de sumir em silêncio.
  const liveActivityReportedRef = useRef<'ludo' | 'cinema' | 'pk' | null>(null);
  const liveActivityWarnedRef = useRef<string>('');
  const liveActivity: 'ludo' | 'cinema' | 'pk' | null =
    cinemaMode && cinema
      ? 'cinema'
      : ludo && !ludo.finished && ludo.winner === null
        ? 'ludo'
        : pk && !pk.finished
          ? 'pk'
          : null;
  useEffect(() => {
    if (!canRoomConfig) return;
    if (!liveActivity && !liveActivityReportedRef.current) return;
    liveActivityReportedRef.current = liveActivity;
    if (!liveActivity) {
      void db.setRoomLiveActivity(room.code, null);
      return;
    }
    void db.setRoomLiveActivity(room.code, liveActivity).then((ok) => {
      const warnKey = `${room.code}:${liveActivity}`;
      if (!ok && liveActivityWarnedRef.current !== warnKey) {
        liveActivityWarnedRef.current = warnKey;
        showToast(
          'O servidor ainda não confirmou a atividade ao vivo — esta sala pode não aparecer na aba Jogos da Festa.',
          { kind: 'warning' },
        );
      }
    });
    const timer = window.setInterval(() => {
      void db.setRoomLiveActivity(room.code, liveActivity);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [canRoomConfig, liveActivity, room.code]);
  useEffect(
    () => () => {
      if (liveActivityReportedRef.current) {
        liveActivityReportedRef.current = null;
        void db.setRoomLiveActivity(room.code, null);
      }
    },
    [room.code],
  );
  /** Nome cosmético do capitão pela presença da sala; o UID do
   * capitão é sempre o do servidor. */
  const pkCaptainName = (uid: string): string | undefined =>
    uid === profile.uid
      ? profile.name
      : peersRef.current.find((x) => x.meta.uid === uid)?.meta.name;
  /** Adota o PK DO SERVIDOR (073) a partir da resposta do
   * room_pk_score: capitães/janela/placar/vencedor vêm dela, nunca
   * do fio divergente (o fio só anuncia o serverPkId; nome do fio
   * só entra se o UID bater com o capitão do servidor). Resposta
   * de outra sala, ou replay de outro PK por cima do ativo, não
   * entra. */
  const adoptServerPk = (srv: ServerPk, wire?: PkState | null): boolean => {
    const cur = pkRef.current;
    if (srv.roomCode !== room.code) return false;
    if (!pkServerReplacementAllowed(cur, srv, Date.now())) return false;
    const next = pkStateFromServerTruth(srv, {
      roomCode: room.code,
      wire,
      current: cur,
      nameForUid: pkCaptainName,
    });
    if (!next) return false;
    pkRef.current = next;
    setPk(next);
    if (next.authorityUid === profile.uid) pkAuthorityRef.current = next.id;
    else if (pkAuthorityRef.current === next.id) pkAuthorityRef.current = null;
    if (srv.finished) setPkResultDismissed(null);
    return true;
  };
  /** Releitura/encerramento: só o PK já adotado — resposta atrasada
   * de PK limpo/trocado não ressuscita estado na tela. */
  const applyServerPk = (srv: ServerPk): boolean => {
    const cur = pkRef.current;
    if (!cur || cur.serverPkId !== srv.id) return false;
    return adoptServerPk(srv);
  };
  const refreshPkFromServer = (pkId: string, finish = false) => {
    void (finish ? finishPkOnServer(pkId) : fetchPkScoreOnServer(pkId)).then((srv) => {
      if (srv) applyServerPk(srv);
    });
  };
  /** Presente durante PK do servidor: relê o placar derivado
   * (agrupado, combo não vira uma chamada por toque). */
  const refreshPkSoon = () => {
    if (pkServerRefreshTimerRef.current !== null) return;
    pkServerRefreshTimerRef.current = window.setTimeout(() => {
      pkServerRefreshTimerRef.current = null;
      const cur = pkRef.current;
      if (cur?.serverPkId && !cur.finished) refreshPkFromServer(cur.serverPkId);
    }, 600);
  };
  // Placar do servidor relido a cada 3 s durante o PK (presente de
  // quem entrou agora, fim no horário mesmo sem autoridade): depois
  // do endsAt fecha pelo servidor; se o servidor ficar 30 s sem
  // responder após o fim, encerra local com o ÚLTIMO placar do
  // servidor conhecido — nunca com placar vindo do fio.
  useEffect(() => {
    if (!pk?.serverPkId || pk.finished) return;
    const pkId = pk.serverPkId;
    refreshPkFromServer(pkId);
    const id = window.setInterval(() => {
      const cur = pkRef.current;
      if (!cur || cur.serverPkId !== pkId || cur.finished) return;
      if (Date.now() >= cur.endsAt + 30_000) {
        const done = finishPk(cur);
        pkRef.current = done;
        setPk(done);
        setPkResultDismissed(null);
        return;
      }
      refreshPkFromServer(pkId, Date.now() >= cur.endsAt);
    }, 3000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk?.serverPkId, pk?.finished]);
  // Perfil aberto a partir de um participante (para seguir/bloquear).
  const [profilePeer, setProfilePeer] = useState<Contact | null>(null);
  // Denúncia de um participante da sala (item 6 — reusa o ReportSheet).
  const [reportPeer, setReportPeer] = useState<Contact | null>(null);
  // Quem eu bloqueei some do chat e da lista de participantes desta sala.
  const [blockedTick, setBlockedTick] = useState(0);
  const blockedUids = useMemo(() => loadBlockedUids(), [blockedTick]);

  const handleAudioEl = useCallback((peerId: string, el: HTMLAudioElement | null) => {
    if (el) audioEls.current.set(peerId, el);
    else audioEls.current.delete(peerId);
  }, []);

  const handleAudioBlocked = useCallback((peerId: string) => {
    setAudioBlocked((prev) => {
      if (prev.has(peerId)) return prev;
      const next = new Set(prev);
      next.add(peerId);
      return next;
    });
  }, []);

  /** Gesto do usuário: retoma o AudioContext e dá play em todos os áudios remotos. */
  const unlockAllAudio = useCallback(() => {
    const engine = engineRef.current;
    engine?.unlockAudio();
    for (const [id, el] of audioEls.current) {
      void el
        .play()
        .then(() => {
          setAudioBlocked((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        })
        .catch(() => undefined);
    }
  }, []);

  /** Mostra o próximo efeito de entrada da fila (com o som sincronizado). */
  const showNextEntryFx = useCallback(() => {
    const next = entryQueueRef.current.shift() ?? null;
    entryFxRef.current = next;
    setEntryFx(next);
    if (next) playEntryEffectSound(next.effectId);
  }, []);

  /** Enfileira um efeito de entrada (respeita a chave "Efeito de entrada";
   * o som respeita a chave "Som do efeito de entrada" dentro do fx.ts). */
  const queueEntryFx = useCallback((fx: EntryFx) => {
    if (!loadRoomFx().entryEffect) return;
    if (entryFxRef.current) {
      if (entryQueueRef.current.length < 3) entryQueueRef.current.push(fx);
      return;
    }
    entryFxRef.current = fx;
    setEntryFx(fx);
    playEntryEffectSound(fx.effectId);
  }, []);

  // Aquece o pacote de imagens dos efeitos para o primeiro não atrasar.
  useEffect(() => {
    if (loadRoomFx().entryEffect) preloadEntryImages();
  }, []);

  // Lista negra barra na entrada (e expulsão recente também): quem
  // está banido desta sala nem conecta o motor. UID 1 e o dono da
  // própria sala nunca são barrados. A lista local veio da última
  // retransmissão do dono/admin; em outro aparelho, o dono/admin
  // expulsa na hora e retransmite a lista (ver estado da sala).
  const blacklistLocalFresh = () => {
    try {
      const at = Number(localStorage.getItem(`fallou.roomBlacklistAt.${room.code}`));
      return at > 0 && Date.now() - at < 30 * 60_000;
    } catch { return false; }
  };
  useEffect(() => {
    if (isAppOwner(profile.uid) || isHost || isOfficialOwner) return;
    if (blacklistLocalFresh() && isBlacklisted(blacklistRef.current, profile.uid)) {
      setError('Você está banido desta sala. Volte quando o prazo acabar ou o dono/admin desbanir.');
      setJoining(false);
      return;
    }
    try {
      const until = Number(localStorage.getItem(`fallou.kickCooldown.${room.code}`));
      if (until > Date.now()) {
        const min = Math.max(1, Math.ceil((until - Date.now()) / 60000));
        setError(`Você foi expulso desta sala há pouco. Aguarde ${min} min para voltar.`);
        setJoining(false);
      }
    } catch { /* ignora */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    // Banido/expulso não conecta motor nenhum (barra na entrada).
    if (!isAppOwner(profile.uid) && !isHost && !isOfficialOwner) {
      if (blacklistLocalFresh() && isBlacklisted(blacklistRef.current, profile.uid)) return;
      try {
        if (Number(localStorage.getItem(`fallou.kickCooldown.${room.code}`)) > Date.now()) return;
      } catch { /* ignora */ }
    }
    startedRef.current = true;
    const engine = createVoiceSdk({
      roomCode: room.code,
      roomDbId: room.dbId,
      hostUid: room.hostUid,
      // Sala com senha + visitante nunca cai para PeerJS (V27/lote 1).
      hasPassword: room.hasPassword,
      official: Boolean(room.officialKind),
      profile,
      isHost,
      cb: {
      onSnapshot: (s) => {
        // Só o erro transitório de entrada some com o snapshot; erro
        // final com a sala aberta fica até a pessoa sair/entrar.
        if (joiningRef.current) { joiningRef.current = false; setError(''); }
        setSnap(s);
        setJoining(false);
        // Contatos reais: quem está na sala vira contato conhecido (sem quem eu bloqueei).
        for (const p of s.peers) {
          if (p.meta.uid !== profile.uid && !loadBlockedUids().has(p.meta.uid)) {
            recordContact({ uid: p.meta.uid, name: p.meta.name, color: p.meta.color });
          }
        }
        // Efeito de entrada VIP: toca quando alguém ENTRA na sala com um
        // efeito equipado (ouvinte também) — não ao subir no palco, e
        // nunca de novo ao trocar de cadeira/mic.
        const now = Date.now();
        const seen = entrySeenRef.current;
        if (!seen) {
          // Primeiro snapshot: quem já estava na sala não dispara efeito;
          // só o meu próprio efeito toca (acabei de entrar).
          const first = new Map<string, number>();
          for (const p of s.peers) {
            first.set(p.meta.uid, now);
            entryShownRef.current.add(p.meta.uid);
          }
          entrySeenRef.current = first;
          const myEffect = loadAccessories().equipped['entry'];
          if (isEntryEffect(myEffect)) {
            queueEntryFx({ name: profile.name, effectId: myEffect as string, key: now });
          }
        } else {
          const present = new Set<string>();
          for (const p of s.peers) {
            present.add(p.meta.uid);
            const justArrived = !seen.has(p.meta.uid);
            if (justArrived) seen.set(p.meta.uid, now);
            if (p.meta.uid === profile.uid) continue;
            if (justArrived) {
              // Anel de destaque na barrinha de visitantes por
              // alguns segundos (sala V3): a sala ve quem chegou.
              const arrivedUid = p.meta.uid;
              setRecentArrivals((cur) => ({ ...cur, [arrivedUid]: now + ARRIVAL_RING_MS }));
              window.setTimeout(() => {
                setRecentArrivals((cur) => {
                  if (!cur[arrivedUid] || cur[arrivedUid] > Date.now()) return cur;
                  const next = { ...cur };
                  delete next[arrivedUid];
                  return next;
                });
              }, ARRIVAL_RING_MS + 50);
            }
            // O 'look' com o efeito pode chegar um pouco depois de a
            // pessoa aparecer: dispara se ela entrou há menos de 8 s.
            if (
              isEntryEffect(p.meta.entryEffect) &&
              !entryShownRef.current.has(p.meta.uid) &&
              now - (seen.get(p.meta.uid) ?? now) < 8000
            ) {
              entryShownRef.current.add(p.meta.uid);
              queueEntryFx({
                name: p.meta.name,
                effectId: p.meta.entryEffect as string,
                key: now + Math.random(),
              });
            }
          }
          // Quem saiu pode disparar o efeito de novo quando voltar.
          for (const uid of [...seen.keys()]) {
            if (!present.has(uid)) {
              seen.delete(uid);
              entryShownRef.current.delete(uid);
            }
          }
        }
        // Tempo no palco (tarefa "Participar da festa"): mede de verdade.
        if (s.onStage && stageSinceRef.current === null) {
          stageSinceRef.current = Date.now();
        } else if (!s.onStage && stageSinceRef.current !== null) {
          recordStageSeconds((Date.now() - stageSinceRef.current) / 1000);
          stageSinceRef.current = null;
        }
        // +XP por entrar na sala (uma única vez por entrada).
        if (!awardedJoinRef.current) {
          awardedJoinRef.current = true;
          onAwardXp(XP_PER_ROOM_JOIN);
        }
      },
      onError: (msg) => {
        setError(msg);
        setJoining(false);
      },
      onKicked: () => {
        if (isAppOwner(profile.uid)) return; // o dono do app nunca é expulso
        // O SDK já desconectou o motor e limpou a cadeira; aqui some a
        // presença no banco e fica o tempo de espera para voltar à
        // mesma sala (expulso não volta na hora; banimento tem o prazo
        // próprio da lista negra).
        try {
          localStorage.setItem(
            `fallou.kickCooldown.${room.code}`,
            String(Date.now() + KICK_COOLDOWN_MS),
          );
        } catch { /* ignora */ }
        if (room.dbId) void db.leaveRoom(room.dbId, profile.uid);
        setError('Você foi expulso desta sala pelo dono ou admin. Aguarde alguns minutos para voltar.');
        setJoining(false);
      },
      onReaction: (event) => {
        // Anti-spam na recepção: mesmo remetente rápido demais não entra.
        if (!acceptReceivedEmoji(emojiSeenRef.current, event.fromPeerId, Date.now())) return;
        setReactionCount((c) => c + 1);
        const sender = peersRef.current.find((x) => x.meta.peerId === event.fromPeerId);
        // No Cinema a grade só mostra dono + cadeiras 1-4: quem está
        // acima disso flutua na tela em vez de sumir na cadeira oculta.
        const seatVisible = sender?.meta.onStage && !(cinemaModeRef.current && sender.meta.seat > 4);
        if (seatVisible) {
          // Sobre a foto da cadeira de quem mandou, ~1,8s e some.
          const key = `${Date.now()}-${Math.random()}`;
          setSeatEmojis((cur) => ({ ...cur, [event.fromPeerId]: { key, animId: event.animId, emoji: event.emoji } }));
          window.setTimeout(() => {
            setSeatEmojis((cur) => {
              if (cur[event.fromPeerId]?.key !== key) return cur;
              const next = { ...cur };
              delete next[event.fromPeerId];
              return next;
            });
          }, SEAT_EMOJI_MS);
        } else {
          // Plateia (sem cadeira): voa na tela como antes.
          setEmojiFloats((cur) => [
            ...cur.slice(-5),
            { id: `${Date.now()}-${Math.random()}`, emoji: event.emoji, animId: event.animId, left: 15 + Math.random() * 70 },
          ]);
          window.setTimeout(() => setEmojiFloats((cur) => cur.slice(1)), 2900);
        }
      },
      onStageDenied: () => {
        showToast('O palco está cheio no momento. Tente de novo mais tarde.', { kind: 'warning' });
      },
      onCustom: (msg, senderUid) => {
        // Autorização por remetente real (auditoria 2026-12-13): antes
        // qualquer participante disparava cinema/YouTube/blacklist/mute/
        // admins na tela de todo mundo com cliente modificado.
        const senderIsHost = senderUid === room.hostUid
          || (Boolean(room.officialKind) && isOfficialRoomOwner(senderUid)
            && !revokedUidsRef.current.includes(senderUid))
          || (isHostRef.current && senderUid === profile.uid);
        // Estado da sala validado por dono/admin/UID 1 (wireGuard +
        // roomModeration): só-convidados, mutados, lista negra e
        // cadeiras trancadas de dono/admin/UID 1; nº de cadeiras,
        // tema e admins só do dono/UID 1. Forjado por comum cai aqui.
        if (!isCustomSenderAuthorized(msg.kind, senderUid, {
          hostUid: room.officialKind ? undefined : room.hostUid ?? (isHostRef.current ? profile.uid : undefined),
          adminUids: room.officialKind ? [] : roomAdminsRef.current,
          adminsKnown: true,
          official: Boolean(room.officialKind),
          revokedUids: revokedUidsRef.current,
        })) return;
        if (msg.kind === 'domino-ping') {
          const nowPing = Date.now();
          if (nowPing - dominoPingAtRef.current > 800) {
            dominoPingAtRef.current = nowPing;
            setDominoPingSignal((n) => n + 1);
          }
          if (msg.event === 'start' && senderIsHost) setDominoLive(true);
          if (msg.event === 'start' && senderIsHost && !showDominoRef.current
            && nowPing - dominoToastAtRef.current > 30000) {
            dominoToastAtRef.current = nowPing;
            showToast('O Dominó começou na sala — toque na bolinha do Dominó embaixo para assistir.', { kind: 'info' });
          }
        } else if (msg.kind === 'seat-count') {
          if (room.officialKind) setSeatCount(OFFICIAL_SEAT_COUNT);
          else if ([4, 8, 12, 15].includes(msg.count)) setSeatCount(msg.count);
        } else if (msg.kind === 'ludo-state') {
          // Autoridade do Ludo (lote 3): partida nova só do dono/UID 1;
          // mesma partida só da autoridade atual, do dono/UID 1 ou do
          // sucessor determinístico quando a autoridade sumiu. Formato
          // fechado + epoch/seq/prazo no sanitizeLudoState e, na mesma
          // partida, a transição tem que ser UMA ação legal a partir
          // do estado local (validateTransition): teleporte, vencedor
          // forjado, seq pulando, prazo renovado e pulo antes da hora
          // com o jogador presente caem aqui.
          const cur = ludoRef.current;
          const now = Date.now();
          const presentUids = [...presentUidsNow(), profile.uid];
          const clean = sanitizeLudoState(msg.state, cur, now);
          if (!clean) return;
          // Dono/UID 1 ou autoridade vigente do lobby (sucessor que
          // assumiu as cadeirinhas e completou a mesa).
          const senderIsHost = senderUid === room.hostUid || senderUid === '1'
            || senderUid === ludoLobbyRef.current?.hostUid
            || (Boolean(room.officialKind) && isOfficialRoomOwner(senderUid)
              && !revokedUidsRef.current.includes(senderUid));
          const sameGame = Boolean(cur && clean.id && cur.id === clean.id);
          if (!sameGame) {
            if (!clean.id) return;
            if (clean.authorityUid && clean.authorityUid !== senderUid) return;
            if (cur && (clean.seq ?? 0) !== 0) return;
            // Nascimento (seq 0) só do dono/UID 1/autoridade do
            // lobby, já vem fresco do
            // sanitize e quem abre a mesa joga nela. Sem partida
            // local, seq maior é snapshot de quem entrou no meio:
            // vale do dono/UID 1 ou da autoridade do estado — o
            // sucessor que assumiu quando o dono saiu é quem
            // retransmite, e a autoridade declarada tem que ser o
            // próprio remetente (conferido acima).
            if ((clean.seq ?? 0) === 0) {
              if (!senderIsHost) return;
              // Dono pode só abrir a mesa e assistir (fluxo B):
              // joga nela OU é a autoridade declarada da partida.
              const hostPlays = clean.players.some((pl) => pl.uid === senderUid && !pl.bot);
              if (!hostPlays && clean.authorityUid !== senderUid) return;
            } else if (!senderIsHost && clean.authorityUid !== senderUid) return;
          }
          if (sameGame && cur) {
            const authorityHere = cur.authorityUid ? presentUids.includes(cur.authorityUid) : false;
            const successor = ludoSuccessor(cur, presentUids, moderatorUidsNow());
            const epochRose = (clean.authorityEpoch ?? 0) > (cur.authorityEpoch ?? 0);
            if (epochRose) {
              if (clean.authorityUid !== senderUid) return;
              if (!senderIsHost && senderUid !== cur.authorityUid && (authorityHere || senderUid !== successor)) return;
            } else if (!senderIsHost && senderUid !== cur.authorityUid) return;
            const quitDiffs = clean.players.filter((pl, i) => pl.quit && !cur.players[i]?.quit);
            // Parceiro nunca desiste sozinho: quit de parceiro é forja.
            if (quitDiffs.some((pl) => pl.bot)) return;
            // Quit provável: o próprio remetente saiu, ou quem saiu
            // sumiu da sala. Quit voluntário de quem continua na sala
            // chega relayado pela autoridade e não dá para provar
            // aqui (limite da autoridade, dado/prova são do servidor).
            const allowQuitUid = quitDiffs.length === 1
              && (quitDiffs[0].uid === senderUid || !presentUids.includes(quitDiffs[0].uid))
              ? quitDiffs[0].uid
              : undefined;
            if (!validateTransition(cur, clean, { now, presentUids, allowQuitUid })) return;
          }
          const isNewGame = !sameGame;
          if (clean.id && clean.players.some((pl) => pl.uid === profile.uid && !pl.bot)) {
            if (clean.finished || clean.winner !== null) {
              if (ludoAttestedFinishRef.current !== clean.id) {
                ludoAttestedFinishRef.current = clean.id;
                attestLudoMatch('finish', clean.id, room.code);
              }
            } else {
              attestLudoMatch('begin', clean.id, room.code);
            }
          }
          maybeRecordLudoFinished(clean, profile.uid, { record: recordLudoGame });
          ludoRef.current = clean;
          setLudo(clean);
          ludoLastStateAtRef.current = Date.now();
          if (isNewGame) {
            // Fluxo B: só os 4 jogadores mudam para o tabuleiro;
            // quem não joga continua na sala normal com a bolinha
            // AO VIVO para assistir quando quiser.
            const iPlay = clean.players.some((pl) => pl.uid === profile.uid && !pl.bot);
            if (iPlay || isHostRef.current) setShowGames(true);
            else setShowGames(false);
            if (ludoLobbyRef.current) {
              ludoLobbyRef.current = null;
              setLudoLobby(null);
            }
          }
        } else if (msg.kind === 'ludo-lobby-state') {
          // Autoridade vigente publica as cadeirinhas: dono da sala
          // (epoch 0), ela mesma retransmitindo, ou o sucessor
          // determinístico assumindo (epoch+1, dono ausente). null
          // só da autoridade vigente/dono/UID 1 fecha a mesa.
          // Formato fechado + epoch/seq no sanitizeLudoLobby
          // (legado invited string[] aceito, prazo clampado).
          const curLobby = ludoLobbyRef.current;
          if (msg.state === null) {
            const canClose = senderUid === curLobby?.hostUid
              || senderUid === room.hostUid || senderUid === '1';
            if (!canClose) return;
            ludoLobbyRef.current = null;
            setLudoLobby(null);
            return;
          }
          const cleanLobby = sanitizeLudoLobby(msg.state, curLobby);
          if (!cleanLobby || cleanLobby.hostUid !== senderUid) return;
          const presentLobby = [...presentUidsNow(), profile.uid];
          const senderIsRoomHost = senderUid === room.hostUid || senderUid === '1';
          if (!curLobby || curLobby.id !== cleanLobby.id) {
            // Mesa nova só do dono/UID 1; snapshot de sucessão
            // (epoch>0, quem entra no meio) só com o dono ausente.
            const successionSnapshot = cleanLobby.hostEpoch > 0
              && (!room.hostUid || !presentLobby.includes(room.hostUid));
            if (!senderIsRoomHost && !successionSnapshot) return;
          } else if (senderUid !== curLobby.hostUid && !senderIsRoomHost) {
            // Troca de autoridade: só o sucessor determinístico,
            // com o dono anterior ausente e epoch avançando.
            const successor = lobbySuccessor(curLobby, presentLobby, moderatorUidsNow());
            if (presentLobby.includes(curLobby.hostUid)
              || cleanLobby.hostEpoch !== curLobby.hostEpoch + 1
              || senderUid !== successor) return;
          }
          ludoLobbyRef.current = cleanLobby;
          setLudoLobby(cleanLobby);
          // Só mesa NOVA abre a janela; atualização da mesma mesa
          // não desfaz o minimizar de quem voltou pra sala.
          if (!curLobby || curLobby.id !== cleanLobby.id) setLudoLobbyHidden(false);
        } else if (msg.kind === 'ludo-lobby-sit' || msg.kind === 'ludo-lobby-leave'
          || msg.kind === 'ludo-lobby-accept' || msg.kind === 'ludo-lobby-decline'
          || msg.kind === 'ludo-lobby-want' || msg.kind === 'ludo-lobby-unwant') {
          // Pedidos: só a autoridade vigente do lobby aplica, com o
          // nome real de quem está na sala — nunca o do fio. Aceite
          // vencido recusa na lógica (TTL do convite).
          if (!ludoLobbyMine() || !ludoLobbyRef.current) return;
          const who = peersRef.current.find((x) => x.meta.uid === msg.uid);
          const needsPresent = msg.kind === 'ludo-lobby-sit'
            || msg.kind === 'ludo-lobby-accept' || msg.kind === 'ludo-lobby-want';
          if (!who && needsPresent) return;
          const name = who?.meta.name ?? 'Usuário';
          if (msg.kind === 'ludo-lobby-sit') applyLobby(lobbySit(ludoLobbyRef.current, msg.uid, name, msg.seat));
          else if (msg.kind === 'ludo-lobby-leave') applyLobby(lobbyLeave(ludoLobbyRef.current, msg.uid));
          else if (msg.kind === 'ludo-lobby-accept') applyLobby(lobbyAccept(ludoLobbyRef.current, msg.uid, name));
          else if (msg.kind === 'ludo-lobby-decline') applyLobby(lobbyDecline(ludoLobbyRef.current, msg.uid));
          else if (msg.kind === 'ludo-lobby-want') applyLobby(lobbyWant(ludoLobbyRef.current, msg.uid));
          else applyLobby(lobbyUnwant(ludoLobbyRef.current, msg.uid));
        } else if (msg.kind === 'ludo-lobby-invite') {
          // Convite só vale vindo da autoridade vigente do lobby; o
          // estado (com meu UID + prazo em invited) mostra o aceite.
          if (senderUid !== ludoLobbyRef.current?.hostUid
            && senderUid !== room.hostUid && senderUid !== '1') return;
          if (msg.uid === profile.uid) {
            showToast('Você foi convidado para o Ludo — desça numa cadeirinha (convite expira em 30s).', { kind: 'info' });
          }
        } else if (msg.kind === 'ludo-roll') {
          const cur = ludoRef.current;
          if (ludoAuthorityMine(cur) && cur && !cur.finished && cur.players[cur.turn]?.uid === msg.uid) {
            rollLudoAsAuthority();
          }
        } else if (msg.kind === 'ludo-move') {
          const cur = ludoRef.current;
          if (ludoAuthorityMine(cur) && cur && !cur.finished && cur.players[cur.turn]?.uid === msg.uid) {
            broadcastLudo(ludoMove(cur, msg.token));
          }
        } else if (msg.kind === 'ludo-quit') {
          const cur = ludoRef.current;
          if (ludoAuthorityMine(cur) && cur && cur.players.some((pl) => pl.uid === msg.uid && !pl.quit)) {
            broadcastLudo(ludoQuit(cur, msg.uid));
          }
        } else if (msg.kind === 'ludo-close') {
          const cur = ludoRef.current;
          const canClose = senderUid === room.hostUid || senderUid === '1'
            || (Boolean(room.officialKind) && isOfficialRoomOwner(senderUid))
            || senderUid === cur?.authorityUid;
          if (!canClose) return;
          if (cur && !cur.finished && cur.winner === null) {
            // Fechar no meio nunca some sem resultado — e só conta
            // para a tarefa se houve jogo de verdade (moves/dedupe).
            const done = finishLudo(cur, 'a partida foi encerrada pelo dono da sala.');
            ludoRef.current = done;
            setLudo(done);
            maybeRecordLudoFinished(done, profile.uid, { record: recordLudoGame });
            showToast(done.log, { kind: 'info' });
          } else {
            maybeRecordLudoFinished(cur, profile.uid, { record: recordLudoGame });
            setLudo(null);
            setShowGames(false);
          }
        } else if (msg.kind === 'room-mute') {
          // Dono protegido: admin não muta/desmuta o dono (só UID 1).
          if (room.hostUid && msg.uid === room.hostUid && senderUid !== '1' && !(room.officialKind && isOfficialRoomOwner(senderUid))) return;
          if (room.officialKind && !canModerateTarget(senderUid, msg.uid, {
            adminUids: [], official: true, revokedUids: revokedUidsRef.current,
          })) return;
          stateKnownRef.current.muted = true;
          const wasMuted = mutedRef.current.includes(msg.uid);
          setMutedUids((cur) => applyRoomMute(cur, msg.uid, msg.muted, Boolean(room.officialKind)));
          if (msg.uid === profile.uid && !isAppOwner(profile.uid) && wasMuted !== msg.muted) {
            if (msg.muted) { setMicOn(false); engineRef.current?.setMic(false); showToast('Você foi mutado pelo dono ou admin da sala', { kind: 'warning' }); }
            else showToast('Você foi desmutado, pode falar', { kind: 'success' });
          }
        } else if (msg.kind === 'room-mutes') {
          stateKnownRef.current.muted = true;
          const wasMuted = mutedRef.current.includes(profile.uid);
          // Oficial: lista de mutados só SOMA (desmute viaja como
          // room-mute individual) — dono novo com lista parcial não
          // apaga mute que outro dono/staff aplicou.
          const next = mergeMutedUids(mutedRef.current, msg.uids, !room.officialKind && (senderIsHost || senderUid === '1'), Boolean(room.officialKind));
          setMutedUids(next);
          const nowMuted = next.includes(profile.uid);
          if (!isAppOwner(profile.uid) && wasMuted !== nowMuted) {
            if (nowMuted) { setMicOn(false); engineRef.current?.setMic(false); showToast('Você foi mutado pelo dono ou admin da sala', { kind: 'warning' }); }
            else showToast('Você foi desmutado, pode falar', { kind: 'success' });
          }
        } else if (msg.kind === 'locked-seats') {
          stateKnownRef.current.locked = true;
          engineRef.current?.setLockedSeats(msg.seats);
        } else if (msg.kind === 'stage-mode') {
          stateKnownRef.current.stageMode = true;
          if (inviteOnlyRef.current !== msg.inviteOnly && senderUid !== profile.uid) {
            showToast(msg.inviteOnly ? 'Agora só sobe quem for convidado' : 'Sala aberta: qualquer um pode subir', { kind: 'info' });
          }
          setInviteOnly(msg.inviteOnly);
          engineRef.current?.setInviteOnly(msg.inviteOnly);
        } else if (msg.kind === 'room-blacklist') {
          stateKnownRef.current.blacklist = true;
          // Do dono/UID 1 a lista é a verdade (desbanir propaga); de
          // admin só soma banimentos (lista velha não desbane ninguém).
          // Oficial: lista negra só SOMA pelo fio (desbanir viaja
          // como room-unban) — dono novo não apaga ban alheio.
          const next = mergeBlacklist(blacklistRef.current, msg.list, !room.officialKind && (senderIsHost || senderUid === '1'), Date.now(), Boolean(room.officialKind));
          setBlacklist(next);
          try {
            localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next));
            localStorage.setItem(`fallou.roomBlacklistAt.${room.code}`, String(Date.now()));
          } catch { /* ignora */ }
          if (isBlacklisted(next, profile.uid, Date.now(), Boolean(room.officialKind))
              && !isHostRef.current
              && !(room.officialKind && isOfficialRoomOwner(profile.uid))) {
            showToast('Você foi banido desta sala', { kind: 'error' });
            onLeave();
          }
        } else if (msg.kind === 'room-unban') {
          stateKnownRef.current.blacklist = true;
          const next = activeBlacklist(
            blacklistRef.current.filter((b) => b.uid !== msg.uid),
            Date.now(), Boolean(room.officialKind),
          );
          setBlacklist(next);
          try {
            localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next));
            localStorage.setItem(`fallou.roomBlacklistAt.${room.code}`, String(Date.now()));
          } catch { /* ignora */ }
        } else if (msg.kind === 'cinema') {
          setCinemaMode(msg.on);
          if (!msg.on) { cinemaRef.current = null; setCinema(null); }
          // Cinema NÃO desce ninguém (caça-bugs B4, lote 3): dono
          // (cadeira 0), UID 1 e quem está acima da cadeira 4 ficam
          // no palco e continuam audíveis pelo HiddenPeerAudio —
          // antes eram descidos ou ficavam sem tile/sem áudio.
          if (cinemaModeRef.current !== msg.on) showToast(msg.on ? 'Modo Cinema ligado' : 'Modo Cinema desligado', { kind: 'info' });
        } else if (msg.kind === 'youtube') {
          // Compatibilidade com cliente antigo: vira estado de cinema.
          setCinema({ videoId: msg.videoId, title: msg.title, playing: true, positionSec: 0, updatedAt: msg.startedAt, queue: [], controllerUid: senderUid });
          showToast('Vídeo/música tocando na sala', { kind: 'info' });
        } else if (msg.kind === 'cinema-state') {
          // Controlador é quem mandou (V35): estado declarando
          // controllerUid de outra pessoa não entra.
          const cleanCinema = msg.state ? cinemaStateFromSender(msg.state, senderUid) : null;
          if (msg.state && !cleanCinema) return;
          cinemaRef.current = cleanCinema;
          setCinema(cleanCinema);
          // Quem entra no meio do filme cai direto no Cinema.
          if (msg.state) setCinemaMode(true);
        } else if (msg.kind === 'pk-state') {
          if (!msg.state) {
            // Limpar PK só depois do resultado; no meio, ignora.
            if (pkRef.current?.finished) { pkRef.current = null; setPk(null); pkAuthorityRef.current = null; }
          } else if (!pkStateFromSender(msg.state, senderUid)) {
            // Autoridade declarada diferente de quem mandou, ou
            // placar impossível (V35): não entra.
          } else {
            const incoming = pkStateFromSender(msg.state, senderUid)!;
            if (pkLegacyDowngradeBlocked(pkRef.current, incoming, isPkServerRpcKnownPresent())) {
              // Rebaixamento forjável: servidor com a 073 conhecida
              // (ou PK do servidor já nesta tela) não aceita
              // pk-state legacy sem serverPkId — placar/janela do
              // fio de um admin não substituem o PK do servidor.
            } else if (incoming.serverPkId) {
              // PK do servidor (073): placar/contribuidores/fim/vencedor
              // do fio são descartados, e capitães/janela também —
              // o fio só anuncia o serverPkId e o estado exibido
              // nasce da resposta do room_pk_score. Admin forjando
              // 50 milhões, capitão trocado ou janela infinita no
              // pk-state não muda nada em ninguém; sem resposta do
              // servidor, nada é adotado (a retransmissão tenta de
              // novo).
              if (pkRef.current?.serverPkId === incoming.serverPkId) {
                pkLastStateAtRef.current = Date.now();
                refreshPkFromServer(incoming.serverPkId);
              } else {
                const announcedId = incoming.serverPkId;
                void fetchPkScoreOnServer(announcedId).then((srv) => {
                  if (!srv) return;
                  const prevPk = pkRef.current;
                  if (!adoptServerPk(srv, incoming)) return;
                  pkLastStateAtRef.current = Date.now();
                  const adopted = pkRef.current;
                  if (adopted && !adopted.finished && prevPk?.serverPkId !== adopted.serverPkId) {
                    showToast(`PK: ${adopted.teamA.name} x ${adopted.teamB.name} — presentes para os capitães valem pontos!`, { kind: 'info' });
                  }
                });
              }
            } else if (!pkStateAcceptable(pkRef.current, incoming)) {
              // Epoch menor (autoridade antiga) ou placar andando para trás.
            } else {
              // Legacy de verdade: servidor sem a 073 conhecida e
              // sem PK do servidor nesta tela — aparelho autoridade
              // pontua como antes.
              const prevPk = pkRef.current;
              pkLastStateAtRef.current = Date.now();
              if (incoming.authorityUid === profile.uid) pkAuthorityRef.current = incoming.id;
              else if (pkAuthorityRef.current === incoming.id) pkAuthorityRef.current = null;
              pkRef.current = incoming;
              setPk(incoming);
              if (!incoming.finished && prevPk?.id !== incoming.id) {
                showToast(`PK: ${incoming.teamA.name} x ${incoming.teamB.name} — presentes para os capitães valem pontos!`, { kind: 'info' });
              }
              if (incoming.finished && !(prevPk?.id === incoming.id && prevPk.finished)) {
                setPkResultDismissed(null);
              }
            }
          }
        } else if (msg.kind === 'bullet') {
          const id = `${Date.now()}-${Math.random()}`;
          setBullets((cur) => [...cur.slice(-7), { id, text: msg.text.slice(0, 60), name: msg.name, top: 12 + Math.random() * 30 }]);
          window.setTimeout(() => setBullets((cur) => cur.filter((b) => b.id !== id)), 7000);
        } else if (msg.kind === 'seat-theme') {
          stateKnownRef.current.theme = true;
          setSeatTheme(msg.theme);
        } else if (msg.kind === 'room-admins') {
          // Oficial não tem admin nomeado: mensagem ignorada.
          if (room.officialKind) return;
          // Só chega aqui de dono/UID 1 (hostOnly acima): admin forjado
          // não se nomeia nem nomeia ninguém.
          setRoomAdminsKnown(true);
          setRoomAdmins(msg.uids.filter((u) => typeof u === 'string').slice(0, 20));
        } else if (msg.kind === 'lucky-bag') {
          if (luckyBagSeenRef.current.has(msg.id)) return;
          luckyBagSeenRef.current.add(msg.id);
          luckyClaimedSharesRef.current = new Set();
          luckySuccessorGrabbedRef.current = new Set();
          const expiresAt = msg.expiresAt ?? Date.now() + LUCKY_BAG_TTL_MS;
          luckyBagOwnerRef.current = { id: msg.id, fromUid: msg.fromUid, total: msg.total, parts: msg.parts, shares: msg.shares, expiresAt };
          setLuckyBag({ id: msg.id, fromName: msg.fromName, fromUid: msg.fromUid, total: msg.total, parts: msg.parts, grabbed: msg.fromUid === profile.uid, expiresAt });
          showToast(`${msg.fromName} mandou um saco da sorte de ${msg.total} ouros!`, { kind: 'info' });
        } else if (msg.kind === 'lucky-grab') {
          if (msg.uid === profile.uid) return;
          const owner = luckyBagOwnerRef.current;
          if (!owner || owner.id !== msg.bagId || owner.fromUid === msg.uid) return;
          if (Date.now() > owner.expiresAt + LUCKY_BAG_RESULT_GRACE_MS) return;
          const bag = luckyRef.current;
          if (bag && bag.id === msg.bagId) {
            // Sou quem mandou: distribuo a próxima parte pré-comprometida.
            if (bag.grabbedBy.has(msg.uid) || bag.claimedShares.size >= bag.parts) return;
            const shareIndex = bag.shares.findIndex((_, i) => !bag.claimedShares.has(i));
            if (shareIndex < 0) return;
            bag.grabbedBy.add(msg.uid);
            bag.claimedShares.add(shareIndex);
            luckyClaimedSharesRef.current.add(shareIndex);
            markLuckyBagShareClaimed(bag.id, shareIndex);
            engineRef.current?.sendCustom({ kind: 'lucky-result', bagId: bag.id, uid: msg.uid, amount: bag.shares[shareIndex], shareIndex });
            return;
          }
          // Quem mandou saiu: sucessor determinístico distribui as
          // MESMAS partes pré-comprometidas (resultado garantido).
          if (!owner.shares || presentUidsNow().includes(owner.fromUid)) return;
          const present = presentUidsNow().filter((u) => u !== owner.fromUid);
          const mods = moderatorUidsNow().filter((u) => present.includes(u)).sort((a, b) => Number(a) - Number(b));
          const successor = mods[0] ?? [...present].sort((a, b) => Number(a) - Number(b))[0];
          if (successor !== profile.uid || luckySuccessorGrabbedRef.current.has(msg.uid)) return;
          const shareIndex = owner.shares.findIndex((_, i) => !luckyClaimedSharesRef.current.has(i));
          if (shareIndex < 0) return;
          luckySuccessorGrabbedRef.current.add(msg.uid);
          luckyClaimedSharesRef.current.add(shareIndex);
          engineRef.current?.sendCustom({ kind: 'lucky-result', bagId: owner.id, uid: msg.uid, amount: owner.shares[shareIndex], shareIndex });
        } else if (msg.kind === 'lucky-expired') {
          const owner = luckyBagOwnerRef.current;
          if (owner && owner.id === msg.bagId && owner.fromUid === senderUid) {
            setLuckyBag((cur) => (cur && cur.id === msg.bagId ? null : cur));
          }
        } else if (msg.kind === 'lucky-result') {
          if (typeof msg.shareIndex === 'number') luckyClaimedSharesRef.current.add(msg.shareIndex);
          // Com a 055 quem credita é o servidor (lucky_bag_claim);
          // resultado pelo wire não credita de novo nem forja crédito.
          if (isGoldServerMode(profile.uid)) return;
          if (msg.uid !== profile.uid) return;
          const owner = luckyBagOwnerRef.current;
          if (!owner) return;
          const fromOwner = !(owner.id !== msg.bagId || owner.fromUid !== senderUid);
          // Sucessor só vale com o dono do saco fora da sala.
          const fromSuccessor = !fromOwner && owner.id === msg.bagId && !presentUidsNow().includes(owner.fromUid);
          if (!fromOwner && !fromSuccessor) return;
          if (senderUid === profile.uid || owner.fromUid === profile.uid) return;
          if (!luckyBagGrabbedRef.current.has(msg.bagId)) return;
          if (msg.amount > owner.total || msg.amount > LUCKY_BAG_MAX_TOTAL) return;
          if (owner.shares) {
            const okShare = typeof msg.shareIndex === 'number'
              ? owner.shares[msg.shareIndex] === msg.amount
              : owner.shares.includes(msg.amount);
            if (!okShare) return;
          }
          const claim = claimLuckyBagCredit(profile.uid, msg.bagId, msg.amount);
          luckyResultReceivedRef.current.add(msg.bagId);
          if (claim.credited <= 0) {
            if (claim.capped) showToast('Teto diário de 300 ouros já atingido hoje — a parte fica para outra pessoa.', { kind: 'warning' });
            return;
          }
          onGoldChange(loadWallet().gold + claim.credited);
          recordLedger('gold', claim.credited, 'Saco da sorte da sala');
          showToast(claim.capped
            ? `Você pegou ${claim.credited} ouros do saco da sorte (teto diário aplicado).`
            : `Você pegou ${claim.credited} ouros do saco da sorte!`, { kind: claim.capped ? 'warning' : 'success' });
          setLuckyBag((cur) => (cur && cur.id === msg.bagId ? null : cur));
        } else if (msg.kind === 'lucky-return') {
          // Surpresa para a sala inteira: quem ganhou retorno no Lucky
          // é celebrado por todo mundo, com som de vitória.
          const key = Date.now();
          setLuckyReturn({ amount: msg.amount, pending: 0, milestone: msg.milestone, giftId: msg.giftId, name: msg.name, mine: false, key });
          playLuckyReturnSound();
          setGiftChatNotice({
            id: `lucky-return-${key}`,
            from: msg.name,
            avatar: msg.name.charAt(0).toUpperCase(),
            color: '#f59e0b',
            text: `ganhou retorno de ${msg.amount.toLocaleString('pt-BR')} cristais no Lucky!`,
            at: key,
            system: true,
          });
          window.setTimeout(() => setLuckyReturn((cur) => (cur && cur.key === key ? null : cur)), 3400);
        }
      },
      onGift: (event) => {
        // PK do servidor (073): presente não pontua pelo fio — só
        // dispara a releitura do placar derivado do gifts_log, onde
        // cada linha paga conta uma vez (replay não cria linha).
        // PK local (legacy): só a autoridade pontua, e a chave é o
        // event_id provado quando existe (replay com id de fio novo
        // não pontua de novo neste aparelho).
        const pkCur = pkRef.current;
        if (pkCur && !pkCur.finished && (pkCur.serverPkId || pkAuthorityRef.current === pkCur.id)) {
          const giftKey = event.serverEventId
            ? `srv:${event.serverEventId}`
            : `${event.id}|${event.fromPeerId ?? event.fromName}|${event.toPeerId}`;
          if (!pkGiftIdsRef.current.has(giftKey)) {
            pkGiftIdsRef.current.add(giftKey);
            if (pkCur.serverPkId) {
              refreshPkSoon();
            } else {
            const toUidPk = peersRef.current.find((x) => x.meta.peerId === event.toPeerId)?.meta.uid ?? '';
            const fromPeer = event.fromPeerId
              ? peersRef.current.find((x) => x.meta.peerId === event.fromPeerId)
              : peersRef.current.find((x) => x.meta.name === event.fromName);
            const next = applyGiftToPk(pkCur, {
              toUid: toUidPk,
              fromUid: fromPeer?.meta.uid ?? profile.uid,
              fromName: event.fromName,
              price: event.price,
              qty: event.qty ?? 1,
              at: Date.now(),
            });
            if (next !== pkCur) {
              pkRef.current = next;
              setPk(next);
              broadcastPkSoon();
            }
            }
          }
        }
        const def = GIFT_CATALOG.find((g) => g.id === event.giftId);
        // Rank "Riqueza por hora": registra quem recebeu, quanto e quando.
        // O evento traz peerId; o rank casa por UID — resolve aqui (antes
        // gravava o peerId como UID e o avatar do rank nunca resolvia).
        const toUid =
          peersRef.current.find((p) => p.meta.peerId === event.toPeerId)?.meta.uid ?? event.toPeerId;
        setGiftLog((cur) => [
          ...cur.slice(-199),
          { toUid, toName: event.toName, fromName: event.fromName, price: event.price * (event.qty ?? 1), at: event.at },
        ]);
        // Presente recebido por mim: entra na galeria do perfil.
        if (event.toPeerId === engineRef.current?.myPeerId) {
          recordGiftReceived({
            giftId: event.giftId,
            giftName: event.giftName,
            icon: event.icon,
            color: def?.color ?? '#8b5cf6',
            price: event.price * (event.qty ?? 1),
            fromName: event.fromName,
            at: event.at,
          });
        }
        // Combo + som + voo do presente (Gabriel, 2026-12-14): TODOS os
        // presentes voam de quem enviou (cadeira ou base/chat da plateia)
        // até o avatar de quem recebeu; o vídeo em tela cheia limpa toca
        // na chegada. Linha única no chat atualiza com o combo.
        const key = `${event.giftId}|${event.fromName}|${event.toPeerId}`;
        const now = Date.now();
        const c = comboRef.current;
        // Presente com vídeo não acumula combo (Gabriel, 2026-12-14):
        // cada envio é único e nenhum selo de combo cobre o vídeo.
        if (!def?.video && c.key === key && now - c.at < 5000) c.count += event.qty ?? 1;
        else {
          c.key = key;
          c.count = event.qty ?? 1;
        }
        c.at = now;
        // Escada cena x preço: só o vídeo do topo (999+) toca com o
        // som original em tela cheia; todo o resto — inclusive vídeo
        // barato em mini-cena muda — usa o som curto do presente.
        const scenePlan = giftScenePlan({
          price: def?.price ?? event.price,
          qty: event.qty,
          total: event.total,
          video: def?.video,
        });
        if (!scenePlan.fullscreenVideo) playGiftSound(event.giftId);
        // Aquece o vídeo já na chegada do evento: o chunk carrega
        // durante o voo do presente e o overlay abre tocando, sem
        // esperar (nem tela preta) — o loader guarda em cache.
        if (def?.video) void loadGiftVideo(event.giftId)?.catch(() => undefined);
        if (!def?.video && c.count > 1) {
          setComboBanner({ count: c.count, giftId: event.giftId, key: now });
          window.setTimeout(() => {
            setComboBanner((cur) => (cur && cur.key === now ? null : cur));
          }, 3000);
        }
        setGiftChatNotice({
          id: `gift-combo-${key}`,
          from: event.fromName,
          avatar: event.fromAvatar,
          color: def?.color ?? '#8b5cf6',
          text: `mandou ${c.count > 1 ? `${c.count}× ` : ''}${event.giftName} para ${event.toName}`,
          at: now,
          system: true,
        });
        const all = peersRef.current;
        const from = event.fromPeerId
          ? all.find((p) => p.meta.peerId === event.fromPeerId)
          : all.find((p) => p.meta.name === event.fromName);
        const to = all.find((p) => p.meta.peerId === event.toPeerId);
        const centerOf = (peer: typeof from): { x: number; y: number } | null => {
          if (!peer) return null;
          const el =
            (peer.meta.onStage ? seatElsRef.current[peer.meta.seat] : null) ??
            peerElsRef.current[peer.meta.peerId];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height * 0.35 };
        };
        const fromPos = centerOf(from) ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight - 150,
        };
        const toPos = centerOf(to) ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight * 0.3,
        };
        const fly: GiftFlyItem = {
          id: now + Math.random(),
          giftId: event.giftId,
          fromX: fromPos.x,
          fromY: fromPos.y,
          toX: toPos.x,
          toY: toPos.y,
        };
        setGiftFlies((cur) => [...cur.slice(-5), fly]);
        // Cena pela escada (giftScene): voo sem vídeo não enfileira;
        // palco/mini, grande e topo abrem depois do voo. Item 42: a
        // cena ESPERA o voo terminar (1,15s no CSS) — antes abria aos
        // 900ms e o voo sumia atrás dela. Com movimento reduzido não
        // há voo visível, então a cena abre quase na hora.
        if (giftSceneQueued(scenePlan)) {
          const comboCount = c.count;
          window.setTimeout(() => {
            // Chave única por cena: dois envios no mesmo milissegundo
            // não podem colidir (o vídeo remontaria com a mesma key).
            const next: BigGift = {
              event,
              combo: comboCount,
              key: now + Math.random(),
              mergedScenes: 1,
              mergedTotal: scenePlan.total,
            };
            const playing = bigGiftRef.current;
            if (!playing) {
              bigGiftRef.current = next;
              setBigGift(next);
            } else {
              // Fila sem descartar pago (frente presentes): mesma
              // cena funde somando, topo passa na frente do menor
              // que espera, e o contador honesto aparece na cena.
              // A cena que já toca nunca é cortada.
              bigGiftQueueRef.current = enqueueGiftScene(bigGiftQueueRef.current, next);
              setBigGiftQueued(queuedSceneCount(bigGiftQueueRef.current));
            }
          }, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 150 : 1200);
        }
      },
      onNotice: (msg) => {
        // Durante o jogo, aviso de subiu/desceu de cadeira não
        // aparece; qualquer outro aviso continua.
        if (gameFlowActiveRef.current && isSeatSystemNotice(msg)) return;
        showToast(msg, { kind: 'warning' });
      },
      },
    });
    engineRef.current = engine;
    // Estado inicial da sala no motor (os efeitos de sincronização
    // rodam antes de o motor existir na primeira montagem).
    engine.setSeatCount(seatCountRef.current);
    engine.setInviteOnly(inviteOnlyRef.current);
    engine.setRoomMuted(mutedRef.current);
    engine.setRoomAdmins(room.officialKind ? [] : roomAdminsRef.current, isRoomOwner && !room.officialKind);
    engine.setRevokedUids(revokedUidsRef.current);
    engine.setModerator(isRoomAdmin);
    recordJoinedRoom(room.code);
    roomSinceRef.current = Date.now();
    engine.start().then(() => {
      // Dono entrando senta na cadeira dele; na oficial, se outro
      // dono já sentou na 0 (primeiro fica), requestSeat põe este
      // em cadeira comum publicando. Mic negado desfaz p/ ouvinte.
      if (isRoomOwner) void engine.requestSeat().catch(() => {});
    }).catch(() => {
      setError('Não consegui conectar à sala. Verifique sua internet e entre de novo.');
      setJoining(false);
    });
    return () => {
      // Ao sair: fecha os contadores de tempo (palco e ao vivo).
      if (stageSinceRef.current !== null) {
        recordStageSeconds((Date.now() - stageSinceRef.current) / 1000);
        stageSinceRef.current = null;
      }
      if (roomSinceRef.current !== null) {
        recordLiveSeconds((Date.now() - roomSinceRef.current) / 1000);
        roomSinceRef.current = null;
      }
      engine.leave();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Visual equipado (moldura + balão + onda + efeito de entrada) ao vivo: se o usuário vestir/trocar
  // um acessório com a sala aberta, o novo visual viaja pelo canal de
  // dados na hora para todo mundo (broadcastLook), sem reentrar na sala.
  // Antes era um poll a cada 2 s lendo o localStorage; agora é por evento:
  // `fallou:equipped-changed` (troca nesta aba, disparado por
  // saveAccessories) + `storage` (troca em outra aba). Mais rápido que o
  // poll (instantâneo em vez de até 2 s) e sem trabalho periódico.
  useEffect(() => {
    const last = { ...loadAccessories().equipped };
    const check = () => {
      const equipped = loadAccessories().equipped;
      if (equipped['frame'] !== last['frame'] || equipped['bubble'] !== last['bubble'] || equipped['wave'] !== last['wave'] || equipped['entry'] !== last['entry']) {
        last['frame'] = equipped['frame'];
        last['bubble'] = equipped['bubble'];
        last['wave'] = equipped['wave'];
        last['entry'] = equipped['entry'];
        engineRef.current?.broadcastLook();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEYS.accessories) check();
    };
    window.addEventListener('fallou:equipped-changed', check);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('fallou:equipped-changed', check);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    const el = chatEndRef.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, [snap?.chat.length, sbChat?.length]);

  // Chat exibido: do Supabase quando a sala está no banco, senão via PeerJS.
  // Mensagens e participantes de quem eu bloqueei não aparecem.
  const chatRawAll = sbChat ?? snap?.chat ?? [];
  const chatRaw = sbChat ? chatRawAll.filter((m) => chatNow - m.at < 15 * 60 * 1000) : chatRawAll;
  // Aviso do Fallou Oficial no topo do chat da sala (só no chat da nuvem):
  // as mensagens são apagadas sozinhas a cada 15 minutos.
  const chatNotice: ChatMessage | null = sbChat
    ? {
        id: 'chat-cleanup-notice',
        from: 'Fallou Oficial',
        avatar: 'F',
        color: '#f59e0b',
        text: 'Aviso do Fallou Oficial: as mensagens desta sala são apagadas automaticamente a cada 15 minutos, para não sobrecarregar o servidor.',
        at: 0,
        system: true,
      }
    : null;
  // Fusão: dentro do jogo o gameNotices (A) suprime aviso de cadeira;
  // fora dele o collapseSeatNotices (B) colapsa repetidas em 60s.
  const chat = collapseSeatNotices(filterGameSeatNotices(
    [
      ...(chatNotice ? [chatNotice] : []),
      ...chatRaw.filter((m) => !m.uid || !blockedUids.has(m.uid)),
      ...(giftChatNotice ? [giftChatNotice] : []),
    ],
    gameFlowActive,
  ));
  const peersRaw = snap?.peers ?? [];
  const peersFiltered = peersRaw.filter((p) => !blockedUids.has(p.meta.uid));
  // Dono dentro da sala nunca conta 0: se o snapshot do motor ainda não
  // chegou, eu mesmo entro na contagem/plateia.
  const peers = peersFiltered.some((p) => p.meta.uid === profile.uid)
    ? peersFiltered
    : [...peersFiltered, { meta: { peerId: 'self-local', uid: profile.uid, name: profile.name, color: profile.color, avatarUrl: profile.avatarUrl, isHost, onStage: false, seat: 100, micOn: false } } as PeerState];
  // Fatia 4: o onGift (criado uma vez) lê os participantes por este ref.
  useEffect(() => {
    peersRef.current = peers;
  });

  // Revogação de quem está na sala oficial: busca panel_revoked_at
  // da staff presente (e de mim) na nuvem quando o conjunto muda e
  // a cada minuto. Sem Supabase/sem dado, fica o conhecido local —
  // nenhum dado remoto é inventado e o servidor segue autoridade.
  const staffPresentKey = isOfficialRoomView
    ? [...new Set([profile.uid, ...peers.map((x) => x.meta.uid)])]
      .filter((u) => /^[1-9]\d*$/.test(u) && Number(u) <= 50)
      .sort((a, b) => Number(a) - Number(b)).join(',')
    : '';
  useEffect(() => {
    if (!staffPresentKey || !db.isSupabaseConfigured()) return;
    let alive = true;
    const check = () => {
      void db.getProfilesOnCloud(staffPresentKey.split(',')).then((map) => {
        if (!alive || !map) return;
        const found = [...map.values()]
          .filter((c) => c.panelRevokedAt && c.uid !== '1')
          .map((c) => c.uid);
        setRevokedUids((cur) => {
          const next = [...new Set([...cur, ...found])];
          return next.length === cur.length ? cur : next;
        });
      }).catch(() => { /* sem dado novo: vale o conhecido */ });
    };
    check();
    const id = window.setInterval(check, 60_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [staffPresentKey]);

  // Toast profissional: quem desenha é o viewport global único
  // (ToastViewport no main.tsx); aqui só classificamos o kind de cada
  // chamada pelo contexto real — sem render local duplicado.
  const [, showToast] = useToast();
  useEffect(() => {
    if (!room.officialKind || isOfficialRoomOwner(profile.uid)) return;
    let alive = true;
    let left = false;
    // Fail-closed sem expulsar por piscada: fechada precisa de 2
    // leituras seguidas do servidor (a 2ª é pedida em 2 s, sem
    // esperar o poll de 15 s) e erro de leitura repetido 3x seguidas
    // também sai — antes erro era fail-open para sempre e quem
    // estava dentro ficava na sala fechada. Leitura aberta zera tudo.
    let closedStreak = 0;
    let errorStreak = 0;
    let confirmTimer: number | undefined;
    const leaveClosed = (message: string) => {
      if (!alive || left) return;
      left = true;
      showToast(message, { kind: 'warning' });
      onLeave();
    };
    const check = async () => {
      const res = await listOfficialRooms().catch(() => null);
      if (!alive || left) return;
      if (!res || res.error || !res.data) {
        errorStreak += 1;
        if (errorStreak >= 3) {
          leaveClosed('Não consegui confirmar se esta sala oficial continua aberta. Saia e entre de novo quando ela abrir.');
        }
        return;
      }
      errorStreak = 0;
      if (res.data.some((r) => r.kind === room.officialKind && r.is_open)) {
        closedStreak = 0;
        return;
      }
      closedStreak += 1;
      if (closedStreak >= 2) {
        leaveClosed('Esta sala oficial foi fechada pela equipe.');
        return;
      }
      if (confirmTimer !== undefined) window.clearTimeout(confirmTimer);
      confirmTimer = window.setTimeout(() => void check(), 2000);
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    const onChanged = () => void check();
    window.addEventListener('fallou:official-rooms-changed', onChanged);
    return () => { alive = false; window.clearInterval(timer);
      if (confirmTimer !== undefined) window.clearTimeout(confirmTimer);
      window.removeEventListener('fallou:official-rooms-changed', onChanged); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.officialKind, profile.uid]);

  // Item 54: ação de cadeira só comemora depois do resultado — espera com
  // teto, falha vira aviso visível, nunca sucesso prometido antes.
  const seatAction = async (
    action: Promise<boolean> | undefined,
    successMsg: string,
    failMsg: string,
  ): Promise<boolean> => {
    try {
      const ok = action ? await withTimeout(action, 12000) : false;
      if (!ok || seatToastVisible(successMsg, 'success', gameFlowActiveRef.current)) {
        showToast(ok ? successMsg : failMsg, { kind: ok ? 'success' : 'error' });
      }
      return ok;
    } catch {
      showToast(failMsg, { kind: 'error' });
      return false;
    }
  };

  // Totais reais da sala (presentes desta sessão, via PeerJS).
  const leaderboard = snap?.leaderboard ?? [];
  // O leaderboard muda durante o PK; a contagem lê por este ref — o closure
  // do useEffect do PK capturaria o leaderboard do início e todo PK
  // terminaria em empate.
  const leaderboardRef = useRef(leaderboard);
  useEffect(() => {
    leaderboardRef.current = leaderboard;
  });
  const hostPeer = peers.find((p) => p.meta.isHost) ?? null;
  // Estado do SDK de voz: motor ativo, pedidos de palco, assentos trancados.
  const lockedSeats = snap?.lockedSeats ?? [];
  const seatRequests = snap?.seatRequests ?? [];
  // Convites do host para a cadeira: os meus (para aceitar/recusar) e os
  // que eu enviei como host (aguardando resposta).
  const seatInvites = snap?.seatInvites ?? [];
  const sentSeatInvites = snap?.sentSeatInvites ?? [];
  

  // Relógio do PK: contagem na tela de todos; a autoridade encerra no
  // horário e retransmite o estado a cada 8s (quem entra no meio pega
  // o placar atual). O mesmo vale para o cinema do controlador.
  useEffect(() => {
    if (!pk && !cinema) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setPkNow(now);
      const cur = pkRef.current;
      if (cur && !cur.finished) {
        if (pkAuthorityRef.current === cur.id && canRoomConfig) {
          // PK do servidor encerra pelo room_pk_finish (efeito de
          // releitura acima); fim local só no PK legacy.
          if (now >= cur.endsAt && !cur.serverPkId) {
            const done = finishPk(cur);
            pkRef.current = done;
            setPk(done);
            setPkResultDismissed(null);
            engineRef.current?.sendCustom({ kind: 'pk-state', state: done });
          }
        } else {
          // Autoridade saiu/silenciou: sucessor assume; sem sucessor,
          // encerra local no horário — PK nunca congela sem resultado.
          const decision = pkTakeoverDecision({
            state: cur,
            myUid: profile.uid,
            presentUids: presentUidsNow(),
            moderatorUids: moderatorUidsNow(),
            now,
            silentMs: pkLastStateAtRef.current ? now - pkLastStateAtRef.current : 0,
          });
          if (decision === 'assume' && canRoomConfig) {
            const assumed = assumePk(cur, profile.uid);
            pkAuthorityRef.current = assumed.id;
            pkRef.current = assumed;
            setPk(assumed);
            showToast('Quem comandava o PK saiu — você assumiu o placar.', { kind: 'info' });
            engineRef.current?.sendCustom({ kind: 'pk-state', state: assumed });
          } else if (decision === 'finish-local' && !cur.serverPkId) {
            const done = finishPk(cur);
            pkRef.current = done;
            setPk(done);
            setPkResultDismissed(null);
          }
        }
      }
    }, 500);
    const rebroadcast = window.setInterval(() => {
      const cur = pkRef.current;
      if (cur && pkAuthorityRef.current === cur.id && canRoomConfigRef.current) {
        engineRef.current?.sendCustom({ kind: 'pk-state', state: cur });
      }
      const cine = cinemaRef.current;
      const controllerHere = cine ? peersRef.current.some((x) => x.meta.uid === cine.controllerUid) : false;
      const iControl = cine && canRoomConfigRef.current
        && (cine.controllerUid === profile.uid || (!controllerHere && (isRoomOwnerRef.current || roomAdminsRef.current.includes(profile.uid) || profile.uid === '1')));
      if (cine && iControl) {
        const info = cinemaInfoRef.current;
        // Posse perto do fim: o controlador saiu e o onEnded dele
        // nunca veio. Se o vídeo já acabou (playerState 0 ou posição
        // esperada além da duração DESTE vídeo), avança a fila ou
        // pausa no fim — nunca retransmite "tocando" para sempre.
        const expected = expectedCinemaPosition(cine, Date.now());
        const ended =
          cine.playing &&
          info.videoId === cine.videoId &&
          info.duration > 0 &&
          (info.playerState === 0 || info.currentTime >= info.duration || expected >= info.duration);
        if (ended) {
          const next = cinemaAfterEnd({ ...cine, positionSec: info.duration }, Date.now(), profile.uid);
          cinemaRef.current = next;
          setCinema(next);
          engineRef.current?.sendCustom({ kind: 'cinema', on: true });
          engineRef.current?.sendCustom({ kind: 'cinema-state', state: next });
          if (cine.queue.length > 0) showToast('Próximo vídeo da fila do Cinema', { kind: 'info' });
          return;
        }
        const fresh: CinemaState = {
          ...cine,
          positionSec: info.duration > 0 ? info.currentTime : expectedCinemaPosition(cine, Date.now()),
          updatedAt: Date.now(),
          controllerUid: profile.uid,
        };
        cinemaRef.current = fresh;
        setCinema(fresh);
        engineRef.current?.sendCustom({ kind: 'cinema', on: true });
        engineRef.current?.sendCustom({ kind: 'cinema-state', state: fresh });
      }
    }, 8000);
    return () => {
      window.clearInterval(id);
      window.clearInterval(rebroadcast);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk?.id, cinema?.videoId]);

  // Ludo retransmitido para quem entra no meio + posse se a
  // autoridade sair (lote 3): autoridade retransmite a cada 8 s e
  // quando alguém entra; autoridade ausente por 4 s (folga para a
  // lista de presentes convergir) -> sucessor determinístico assume
  // com epoch+1 e avisa. Sem ninguém para assumir não acontece com
  // gente na sala: o sucessor é sempre um humano presente.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (ludoLobbyMine() && ludoLobbyRef.current) {
        engineRef.current?.sendCustom({ kind: 'ludo-lobby-state', state: ludoLobbyRef.current });
      }
      const cur = ludoRef.current;
      if (!cur) return;
      if (ludoAuthorityMine(cur)) {
        ludoAuthorityAbsentSinceRef.current = null;
        engineRef.current?.sendCustom({ kind: 'ludo-state', state: cur });
        return;
      }
      if (cur.finished || cur.winner !== null) return;
      const authorityHere = cur.authorityUid ? presentUidsNow().includes(cur.authorityUid) : isRoomOwnerRef.current;
      const silentMs = ludoLastStateAtRef.current ? Date.now() - ludoLastStateAtRef.current : 0;
      if (authorityHere && silentMs <= 25_000) {
        ludoAuthorityAbsentSinceRef.current = null;
        return;
      }
      if (ludoAuthorityAbsentSinceRef.current === null) {
        ludoAuthorityAbsentSinceRef.current = Date.now();
        return;
      }
      if (Date.now() - ludoAuthorityAbsentSinceRef.current < 4000) return;
      const successor = ludoSuccessor(cur, presentUidsNow(), moderatorUidsNow());
      if (successor === profile.uid) {
        ludoAuthorityAbsentSinceRef.current = null;
        showToast('Quem comandava o Ludo saiu — você assumiu a partida.', { kind: 'info' });
        broadcastLudo(assumeLudo(cur, profile.uid));
      }
    }, 4000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Saco da sorte: expiração com reembolso + retry do pegar (lote 3).
  // Com a 055 o reembolso é transacional no servidor (depois dos 30s
  // de graça); sem ela, o reembolso local de sempre.
  useEffect(() => {
    let alive = true;
    const refundServerBags = async () => {
      const due = pendingLuckyBagsFor(profile.uid).filter(
        (b) => Date.now() > b.expiresAt + LUCKY_BAG_RESULT_GRACE_MS,
      );
      for (const bag of due) {
        const res = await luckyBagRefundOnServer(profile.uid, bag.id);
        if (!alive) return;
        if (res.status === 'server') {
          markLuckyBagRefunded(bag.id);
          onGoldChange(loadWallet().gold);
          if (res.refunded > 0 && !res.duplicate) {
            showToast(`Saco da sorte expirado: ${res.refunded} ouros voltaram para você.`, { kind: 'success' });
          }
        } else if (res.status === 'local') {
          const refunds = claimExpiredLuckyBagRefunds(profile.uid);
          if (refunds.length > 0) {
            const totalRefund = refunds.reduce((sum, r) => sum + r.amount, 0);
            onGoldChange(loadWallet().gold + totalRefund);
            recordLedger('gold', totalRefund, 'Reembolso do saco da sorte');
            showToast(`Saco da sorte expirado: ${totalRefund} ouros voltaram para você.`, { kind: 'success' });
          }
          return;
        }
        // failed: tenta de novo no próximo ciclo, sem marcar local.
      }
    };
    void refundServerBags();
    const id = window.setInterval(() => {
      const now = Date.now();
      const bag = luckyRef.current;
      if (bag && now >= bag.expiresAt) {
        luckyRef.current = null;
        engineRef.current?.sendCustom({ kind: 'lucky-expired', bagId: bag.id, refunded: 0 });
        setLuckyBag((cur) => (cur && cur.id === bag.id ? null : cur));
        if (!isGoldServerMode(profile.uid)) {
          const due = claimExpiredLuckyBagRefunds(profile.uid, now);
          const amount = due.filter((r) => r.bagId === bag.id).reduce((sum, r) => sum + r.amount, 0);
          if (amount > 0) {
            onGoldChange(loadWallet().gold + amount);
            recordLedger('gold', amount, 'Reembolso do saco da sorte');
            showToast(`Saco da sorte expirou: ${amount} ouros não pegos voltaram para você.`, { kind: 'success' });
          }
        }
      }
      void refundServerBags();
      setLuckyBag((cur) => {
        if (!cur) return cur;
        if (now > cur.expiresAt + LUCKY_BAG_RESULT_GRACE_MS) return null;
        if (!cur.grabbed && now > cur.expiresAt) return null;
        return cur;
      });
      // Peguei e o resultado não veio (dono saiu no meio): repete o
      // pegar para o sucessor distribuir a parte pré-comprometida.
      // Com a 055 o crédito é pela RPC, sem retry pelo wire.
      const owner = luckyBagOwnerRef.current;
      if (
        !isGoldServerMode(profile.uid) &&
        owner && owner.fromUid !== profile.uid &&
        luckyBagGrabbedRef.current.has(owner.id) &&
        !luckyResultReceivedRef.current.has(owner.id) &&
        now <= owner.expiresAt + LUCKY_BAG_RESULT_GRACE_MS
      ) {
        engineRef.current?.sendCustom({ kind: 'lucky-grab', bagId: owner.id, uid: profile.uid, name: profile.name });
      }
    }, 3000);
    return () => { alive = false; window.clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSeatLock = async (seat: number) => {
    if (!canRoomConfig) {
      showToast(isOfficialRoomView
        ? 'Na sala oficial, trancar cadeira é só dos donos UID 1, 2 ou 3.'
        : 'Só o dono ou admin da sala pode trancar cadeiras.', { kind: 'warning' });
      return;
    }
    const locked = lockedSeats.includes(seat);
    // Oficial: lista de cadeados só viaja se o estado já era
    // conhecido; senão vale o espelho persistido no servidor e a
    // retransmissão não apaga cadeado que este aparelho não viu.
    const lockedKnownBefore = stateKnownRef.current.locked || lockedSeats.length > 0;
    if (!isOfficialRoomView || lockedKnownBefore) stateKnownRef.current.locked = true;
    if (!locked) {
      const occupant = peers.find((x) => x.meta.onStage && x.meta.seat === seat);
      if (occupant && occupant.meta.peerId !== snap?.selfId) {
        // Trancar cadeira ocupada desce o ocupante de verdade — exceto
        // UID 1 e dono protegido (admin não desce o dono trancando a
        // cadeira dele; só o UID 1 está acima do dono).
        if (!canModerateUid(occupant.meta.uid)) {
          showToast(targetProtected(occupant.meta.uid)
            ? 'Esta cadeira está ocupada por quem você não pode descer.'
            : 'Você não pode descer esta pessoa.', { kind: 'warning' });
          return;
        }
        if (!(await officialGate('config', null, {
          lockedSeats: [...new Set([...lockedSeats, seat])],
          removeUid: occupant.meta.uid,
        }))) return;
        engineRef.current?.removeFromStage(occupant.meta.peerId);
        showToast(`${occupant.meta.name} foi para a plateia e a cadeira Nº${seatDisplayNumber(seat)} foi trancada`, { kind: 'success' });
        persistRoomSetting(db.roomSeatLockSet(room.code, seat, true), 'A tranca da cadeira');
        engineRef.current?.lockSeat(seat, true);
        if (!isOfficialRoomView || lockedKnownBefore) {
          engineRef.current?.sendCustom({ kind: 'locked-seats', seats: [...new Set([...lockedSeats, seat])] });
        }
        return;
      }
    }
    if (!(await officialGate('config', null, {
      lockedSeats: locked ? lockedSeats.filter((x) => x !== seat)
        : [...new Set([...lockedSeats, seat])],
    }))) return;
    // Espelho persistido (063): o room_seat_take confere a tranca
    // no servidor; fio/local continuam mandando na tela na hora.
    persistRoomSetting(db.roomSeatLockSet(room.code, seat, !locked), 'A tranca da cadeira');
    engineRef.current?.lockSeat(seat, !locked);
    if (!isOfficialRoomView || lockedKnownBefore) {
      engineRef.current?.sendCustom({
        kind: 'locked-seats',
        seats: locked ? lockedSeats.filter((s) => s !== seat) : [...new Set([...lockedSeats, seat])],
      });
    }
    showToast(locked ? `Cadeira Nº${seatDisplayNumber(seat)} destrancada` : `Cadeira Nº${seatDisplayNumber(seat)} trancada`, { kind: 'success' });
  };

  // Estado da SALA chega a quem entra depois (lote 2): só-convidados,
  // nº de cadeiras, tema, mutados, lista negra, cadeiras trancadas e
  // admins são retransmitidos na entrada de alguém (peerCount muda) e
  // a cada 8 s. Quem manda: dono/UID 1 manda tudo; admin manda o que
  // é de admin (mutados, lista negra, cadeiras trancadas, só-
  // convidados) e só depois de conhecer aquele estado nesta sessão —
  // admin recém-chegado com lista vazia/velha não apaga nada de
  // ninguém. O receptor valida o remetente (wireGuard/roomModeration)
  // e mescla sem desmutar/desbanir por lista velha de admin.
  const lockedKey = lockedSeats.join(',');
  const peerCount = snap?.peers.length ?? 0;
  const roomAdminsKey = roomAdmins.join(',');
  const mutedKey = mutedUids.join(',');
  const blacklistKey = blacklist.map((b) => `${b.uid}:${b.until}`).join(',');
  useEffect(() => {
    // Só o DONO retransmite o estado do dono (nº de cadeiras, tema,
    // admins): UID 1 de visita com estado local padrão não pode
    // resetar a sala dos outros. UID 1/admin retransmite o estado de
    // admin que já conhece nesta sessão.
    if (!isRoomOwner && !isRoomAdmin) return;
    const send = () => {
      const engine = engineRef.current;
      if (!engine) return;
      // Freio: a ação em si já mandou a mudança na hora; a retransmissão
      // completa é para quem entra depois e não pode estourar o limite
      // do wire (30 mensagens custom/10 s por remetente).
      const now = Date.now();
      if (now - lastStateSendRef.current < 3000) return;
      lastStateSendRef.current = now;
      const known = stateKnownRef.current;
      if (isOfficialRoomView) {
        if (isOfficialOwner) {
          // TODOS os donos presentes retransmitem SÓ o estado que
          // conhecem nesta sessão (recebido, agido ou sincronizado
          // do servidor): dono recém-chegado sem estado conhecido
          // não suprime nem apaga o estado de outro dono, e
          // mute/lista negra mesclam de forma ADITIVA no receptor
          // (desmute/desbanir viajam como ação explícita). Sem
          // 'room-admins': oficial não tem admin nomeado.
          // Cadeiras é sempre 15.
          engine.sendCustom({ kind: 'seat-count', count: OFFICIAL_SEAT_COUNT });
          if (known.theme) engine.sendCustom({ kind: 'seat-theme', theme: seatThemeRef.current });
          if (known.stageMode) engine.sendCustom({ kind: 'stage-mode', inviteOnly: inviteOnlyRef.current });
          if (known.locked) engine.sendCustom({ kind: 'locked-seats', seats: lockedKey ? lockedKey.split(',').map(Number) : [] });
          if (known.muted) engine.sendCustom({ kind: 'room-mutes', uids: mutedRef.current });
          if (known.blacklist) engine.sendCustom({ kind: 'room-blacklist', list: activeBlacklist(blacklistRef.current, Date.now(), true) });
        }
        // Staff oficial NÃO retransmite mute/lista negra
        // periodicamente: só a ação explícita dela viaja (mute/
        // desmute/ban/desbanir na hora). Estado concorrente de
        // staff velho não volta por cima do dono.
        return;
      }
      if (isRoomOwner) {
        if (roomAdminsKnown || roomAdminsKey !== '') {
          engine.sendCustom({
            kind: 'room-admins',
            uids: roomAdminsKey ? roomAdminsKey.split(',') : [],
          });
        }
        engine.sendCustom({ kind: 'seat-count', count: seatCountRef.current });
        engine.sendCustom({ kind: 'seat-theme', theme: seatThemeRef.current });
        engine.sendCustom({ kind: 'stage-mode', inviteOnly: inviteOnlyRef.current });
        engine.sendCustom({ kind: 'locked-seats', seats: lockedKey ? lockedKey.split(',').map(Number) : [] });
        engine.sendCustom({ kind: 'room-mutes', uids: mutedRef.current });
        engine.sendCustom({ kind: 'room-blacklist', list: activeBlacklist(blacklistRef.current, Date.now(), isOfficialRoomView) });
        return;
      }
      // Admin/UID 1 de visita: só o estado que já conhece nesta sessão.
      if (isAppOwner(profile.uid) && roomAdminsKnown) {
        engine.sendCustom({
          kind: 'room-admins',
          uids: roomAdminsKey ? roomAdminsKey.split(',') : [],
        });
      }
      if (known.stageMode) engine.sendCustom({ kind: 'stage-mode', inviteOnly: inviteOnlyRef.current });
      if (known.locked) engine.sendCustom({ kind: 'locked-seats', seats: lockedKey ? lockedKey.split(',').map(Number) : [] });
      if (known.muted) engine.sendCustom({ kind: 'room-mutes', uids: mutedRef.current });
      if (known.blacklist) engine.sendCustom({ kind: 'room-blacklist', list: activeBlacklist(blacklistRef.current, Date.now(), isOfficialRoomView) });
    };
    send();
    const id = window.setInterval(send, 8000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRoomOwner, isOfficialOwner, isOfficialRoomView, isRoomAdmin, roomAdminsKnown, roomAdminsKey, lockedKey, mutedKey, blacklistKey, inviteOnly, seatCount, seatTheme, peerCount]);

  // Fatia 5 — "Convidar" abre a lista de amigos (a cópia do link continua
  // dentro da folha).
  const [showInviteFriends, setShowInviteFriends] = useState(false);

  // Reação com emoji: viaja pelo canal de dados do motor para todo mundo na sala.
  // (Botões rápidos de coração/fogo/raio: não abrem nem fecham o quadrado.)
  const sendReaction = (emoji: string) => {
    if (!emojiGate()) return;
    engineRef.current?.sendReaction(emoji);
  };

  /** Cooldown de envio (1,2s): grade desabilita e toque rápido não empilha. */
  const emojiGate = (): boolean => {
    const now = Date.now();
    if (!trySendEmoji(emojiLastSentRef.current, now)) return false;
    emojiLastSentRef.current = now;
    setEmojiCooldown(true);
    window.setTimeout(() => setEmojiCooldown(false), 1200);
    return true;
  };

  /** Seleção dentro do quadrado de emojis (Gabriel, 2026-12-22): clicar
   * fecha sempre — inclusive em cooldown, quando nada é enviado e o
   * toast avisa. Para mandar outro, toca de novo no botão de emoji. */
  const closeEmojiSheetForPick = (): boolean => {
    setShowEmojiSheet(false);
    if (emojiGate()) return true;
    showToast('Espera um pouquinho para mandar outro emoji…', { kind: 'info' });
    return false;
  };

  const sendSheetReaction = (emoji: string) => {
    if (!closeEmojiSheetForPick()) return;
    engineRef.current?.sendReaction(emoji);
  };

  /** Emoji normal animado (Noto): aparece sobre a minha cadeira p/ todos. */
  const sendAnimatedReaction = (def: AnimatedEmojiDef) => {
    if (!closeEmojiSheetForPick()) return;
    engineRef.current?.sendReaction(def.emoji, def.id);
  };

  /** GIF personalizado do pet: sobre a minha cadeira, ~1,8s, p/ todos. */
  const sendPetGifReaction = (def: PetGifEmojiDef) => {
    if (!closeEmojiSheetForPick()) return;
    engineRef.current?.sendReaction(def.emoji, `pet:${def.id}`);
    setPetReactions((c) => c + 1);
  };

  /** Reação com emoji do pet: o emoji voa para todo mundo e o pet sobe na
   * tela com corações — efeito fofo que aquece a sala um pouco. */
  const sendPetReaction = (def: PetReactionDef) => {
    if (!closeEmojiSheetForPick()) return;
    engineRef.current?.sendReaction(def.emoji);
    setPetFloats((cur) => [...cur.slice(-3), { id: `${Date.now()}-${Math.random()}`, left: 15 + Math.random() * 70 }]);
    window.setTimeout(() => setPetFloats((cur) => cur.slice(1)), 2900);
    setPetReactions((c) => c + 1);
  };

  /** Só convidados sobem no palco (dono): mesmo handler no switch
   *  do kebab e na folha Gerenciar. */
  const officialSlug = room.officialSlug
    ?? (room.officialKind ? officialCatalog(room.officialKind).slug : '');
  const toggleInviteOnly = async () => {
    if (isOfficialRoomView ? !isOfficialOwner : !isRoomOwner) {
      showToast(isOfficialRoomView
        ? 'Na sala oficial, só os donos UID 1, 2 ou 3 mexem no palco.'
        : 'Só o dono da sala mexe no palco.', { kind: 'warning' });
      return;
    }
    const next = !inviteOnly;
    if (isOfficialRoomView) {
      // Oficial: só vale com confirmação do servidor (RPC oficial
      // via updateOfficialRoomSettings), nunca db.roomSettingsSet
      // nem sucesso presumido.
      const res = await updateOfficialRoomSettings(officialSlug, { stageInviteOnly: next })
        .catch(() => null);
      if (!res || res.error) {
        showToast(res?.error ?? 'O servidor não confirmou a mudança do palco. Tente de novo.', { kind: 'error' });
        return;
      }
    }
    stateKnownRef.current.stageMode = true;
    setInviteOnly(next);
    engineRef.current?.setInviteOnly(next);
    if (!isOfficialRoomView) persistRoomSetting(db.roomSettingsSet(room.code, { stageInviteOnly: next }), 'A configuração da sala');
    engineRef.current?.sendCustom({ kind: 'stage-mode', inviteOnly: next });
    showToast(next ? 'Só sobe quem for convidado' : 'Sala aberta: qualquer um pode subir', { kind: 'success' });
  };

  /** Tema das cadeiras: oficial só com confirmação do servidor. */
  const changeSeatTheme = async (id: string) => {
    if (isOfficialRoomView) {
      if (!isOfficialOwner) {
        showToast('Na sala oficial, só os donos UID 1, 2 ou 3 mudam o tema.', { kind: 'warning' });
        return;
      }
      const res = await updateOfficialRoomSettings(officialSlug, { seatTheme: id })
        .catch(() => null);
      if (!res || res.error) {
        showToast(res?.error ?? 'O servidor não confirmou o tema das cadeiras. Tente de novo.', { kind: 'error' });
        return;
      }
      stateKnownRef.current.theme = true;
      setSeatTheme(id);
      engineRef.current?.sendCustom({ kind: 'seat-theme', theme: id });
      showToast('Tema das cadeiras atualizado', { kind: 'success' });
      return;
    }
    stateKnownRef.current.theme = true;
    setSeatTheme(id);
    try { localStorage.setItem(`fallou.seatTheme.${room.code}`, id); } catch { /* ignora */ }
    engineRef.current?.sendCustom({ kind: 'seat-theme', theme: id });
  };

  /**
   * Mutar todos no palco (dono/admin/UID 1): entra na lista de mutados
   * da sala (trava o desmute — só dono/admin desmuta, descer/subir e
   * sair/reentrar não furam) e muta cada um pelo motor. UID 1 nunca;
   * dono da sala só pelo UID 1.
   */
  const muteAllOnStage = async () => {
    if (!isRoomAdmin) return;
    stateKnownRef.current.muted = true;
    const candidates = stage.filter(
      (p) => p.meta.peerId !== snap?.selfId && canModerateUid(p.meta.uid),
    );
    // Oficial: cada mute passa pelo servidor antes do fio.
    const targets: typeof candidates = [];
    for (const p of candidates) {
      if (await officialGate('mute', p.meta.uid)) targets.push(p);
    }
    const next = [...new Set([...mutedRef.current, ...targets.map((p) => p.meta.uid)])]
      .filter((u) => !isAppOwner(u) && !(isOfficialRoomView && isOfficialRoomOwner(u)));
    setMutedUids(next);
    engineRef.current?.sendCustom({ kind: 'room-mutes', uids: next });
    for (const p of targets) engineRef.current?.hostMute(p.meta.peerId);
    const skippedProtected = stage.some(
      (p) => p.meta.peerId !== snap?.selfId && targetProtected(p.meta.uid),
    );
    const base =
      targets.length > 0
        ? `Todos no palco foram mutados (${targets.length}). Só o dono ou admin desmuta.`
        : 'Ninguém no palco para mutar';
    showToast(skippedProtected ? `${base} Quem é protegido não foi mutado.` : base, { kind: targets.length > 0 && !skippedProtected ? 'success' : 'warning' });
    // Espelho persistido (063): cada mute grava no servidor em
    // segundo plano; pré-063 vale só fio/local, sem erro.
    for (const p of targets) {
      persistModeration(db.roomMuteSet(room.code, p.meta.uid, true), 'O silêncio');
    }
  };

  /**
   * Espelho da moderação no servidor (063) sem travar a tela: a
   * ação já valeu pelo fio/local; se o servidor novo recusar,
   * avisa que não persistiu (nunca finge que salvou). Pré-063
   * ('legacy') é o comportamento de hoje, sem aviso.
   */
  const persistModeration = (
    result: Promise<db.RoomModerationPersistResult>,
    what: string,
  ) => {
    void result.then((r) => {
      if (r === 'refused') {
        showToast(`${what} valeu nesta sala agora, mas não foi salvo no servidor. Tente de novo.`, { kind: 'warning' });
      }
    });
  };

  // Mesmo espelho honesto para tranca de cadeira e configuração da
  // sala (063): recusado pelo servidor avisa, nunca sucesso silencioso.
  const persistRoomSetting = persistModeration;

  /** Administradores da sala (estilo SoulChill): o dono nomeia, todos veem. */
  const toggleRoomAdmin = async (uid: string, name: string) => {
    // Sala oficial não tem admin nomeado: donos UID 1–3 e staff
    // UID 4–50 moderam pelo cargo, ninguém é nomeado aqui.
    if (isOfficialRoomView) {
      showToast('Na sala oficial não há admin nomeado: donos UID 1–3 e staff UID 4–50 moderam pelo cargo.', { kind: 'warning' });
      return;
    }
    if (!isRoomOwner) return;
    // UID 1 já pode tudo (não vira admin nomeado) e o dono não é
    // admin da própria sala — o servidor (063) barra os dois também.
    if (isAppOwner(uid) || uid === profile.uid) {
      showToast(isAppOwner(uid) ? OWNER_IMMUNITY_NOTICE : 'Você já é o dono desta sala.', { kind: 'warning' });
      return;
    }
    const makingAdmin = !roomAdmins.includes(uid);
    const next = makingAdmin ? [...roomAdmins, uid] : roomAdmins.filter((u) => u !== uid);
    setRoomAdminsKnown(true);
    setRoomAdmins(next);
    engineRef.current?.sendCustom({ kind: 'room-admins', uids: next });
    // Persiste (063): admin nomeado continua admin quando o dono
    // sai/reentra ou troca de aparelho. Pré-063, só fio/local.
    persistModeration(db.roomAdminSet(room.code, uid, makingAdmin), 'A mudança de admin');
    showToast(makingAdmin ? `${name} agora é admin da sala` : `${name} não é mais admin da sala`, { kind: 'success' });
  };

  /** Lista negra da sala: expulsa agora e bloqueia a volta pelo tempo escolhido. */
  const banFromRoom = async (uid: string, name: string, peerId: string, hours: number) => {
    // Admin não bane o dono da sala; ninguém bane o UID 1.
    if (!isRoomAdmin || !canModerateUid(uid)) return;
    if (!(await officialGate('blacklist', uid, { hours }))) return;
    stateKnownRef.current.blacklist = true;
    const next = activeBlacklist([
      ...blacklistRef.current.filter((b) => b.uid !== uid),
      { uid, name, until: Date.now() + hours * 3600_000 },
    ], Date.now(), isOfficialRoomView);
    setBlacklist(next);
    try {
      localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next));
      localStorage.setItem(`fallou.roomBlacklistAt.${room.code}`, String(Date.now()));
    } catch { /* ignora */ }
    engineRef.current?.sendCustom({ kind: 'room-blacklist', list: next });
    engineRef.current?.hostKick(peerId);
    // Persiste com o MESMO prazo (063): banido não volta por outro
    // aparelho nem sem o dono presente, e vencido o prazo o
    // servidor libera sozinho. Pré-063, só fio/local.
    persistModeration(db.roomBlacklistSet(room.code, uid, true, hours), 'O banimento');
    showToast(`${name} foi banido desta sala por ${hours}h`, { kind: 'success' });
  };

  /** Expulsar: sai agora, volta depois do cooldown (5 min na
   *  oficial, gravado no servidor). Banir é o caminho com prazo. */
  const kickFromRoom = async (uid: string, name: string, peerId: string) => {
    if (!isRoomAdmin || !canModerateUid(uid)) return;
    if (!(await officialGate('kick', uid))) return;
    // Cooldown no servidor (105 preparada; oficial ja grava na 101).
    if (!isOfficialRoomView) void db.roomKickSet(room.code, uid).catch(() => undefined);
    engineRef.current?.hostKick(peerId);
    showToast(`${name} foi expulso desta sala`, { kind: 'success' });
  };

  /** Desbanir propaga para os outros aparelhos na hora. */
  const unbanFromRoom = async (uid: string, name: string) => {
    if (!isRoomAdmin || isAppOwner(uid)) return;
    // Desbanir explícito segue a hierarquia oficial (staff menor
    // não desfaz banimento de staff maior/dono).
    if (isOfficialRoomView && !canModerateUid(uid)) return;
    if (!(await officialGate('unblacklist', uid))) return;
    stateKnownRef.current.blacklist = true;
    const next = activeBlacklist(
      blacklistRef.current.filter((b) => b.uid !== uid), Date.now(), isOfficialRoomView,
    );
    setBlacklist(next);
    try {
      localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next));
      localStorage.setItem(`fallou.roomBlacklistAt.${room.code}`, String(Date.now()));
    } catch { /* ignora */ }
    engineRef.current?.sendCustom({ kind: 'room-unban', uid });
    engineRef.current?.sendCustom({ kind: 'room-blacklist', list: next });
    persistModeration(db.roomBlacklistSet(room.code, uid, false), 'O desbanimento');
    showToast(`${name} foi desbanido desta sala`, { kind: 'success' });
  };

  /**
   * Saco da sorte: pago em ouros, quem pegar primeiro leva partes
   * aleatórias. Teto da interface: 1.000 ouros em até 10 partes (as
   * opções da tela são 100/500/1.000) — o mesmo teto vale no wireGuard
   * para quem recebe. Saldo lido fresco da carteira no débito.
   * Com a 055 o débito e as partes moram no servidor; sem ela vale
   * o limite antigo (teto de 1.000, dedupe e teto diário local).
   */
  const sendLuckyBag = async (total: number, parts: number) => {
    if (!Number.isInteger(total) || total < 1 || total > LUCKY_BAG_MAX_TOTAL) return;
    if (!Number.isInteger(parts) || parts < 1 || parts > 10 || parts > total) return;
    if (luckyRef.current) { showToast('Já há um saco da sorte seu ativo nesta sala.', { kind: 'warning' }); return; }
    const freshGold = loadWallet().gold;
    if (freshGold < total) { showToast('Ouros insuficientes para o saco da sorte', { kind: 'warning' }); return; }
    // Débito e saco no servidor (055): quem pega credita pela RPC,
    // saco forjado sem débito não vale. Sem a 055, fluxo local.
    const server = await luckyBagSendOnServer(
      profile.uid, total, parts, room.code,
      () => splitLuckyBagShares(total, parts),
    );
    if (server.status === 'insufficient') {
      showToast('Ouros insuficientes para o saco da sorte', { kind: 'warning' });
      return;
    }
    if (server.status === 'failed') {
      showToast(server.message, { kind: 'error' });
      return;
    }
    let id: string;
    let shares: number[] | undefined;
    let expiresAt: number;
    if (server.status === 'server') {
      id = server.bagId;
      // Partes sorteadas e escondidas no servidor (072): nao viajam.
      shares = undefined;
      expiresAt = server.expiresAt;
      onGoldChange(server.gold);
    } else {
      onGoldChange(freshGold - total);
      recordLedger('gold', -total, 'Saco da sorte da sala');
      id = randomEventId();
      shares = splitLuckyBagShares(total, parts);
      expiresAt = Date.now() + LUCKY_BAG_TTL_MS;
    }
    luckyBagSeenRef.current.add(id);
    luckyClaimedSharesRef.current = new Set();
    luckyRef.current = { id, total, parts, shares: shares ?? [], claimedShares: new Set(), grabbedBy: new Set(), expiresAt };
    luckyBagOwnerRef.current = { id, fromUid: profile.uid, total, parts, shares, expiresAt };
    // Persistido: parte não pega volta no vencimento, mesmo se sair.
    // No servidor o reembolso e calculado la (total - creditado).
    savePendingLuckyBag({ id, uid: profile.uid, roomCode: room.code, total, shares: shares ?? [], claimedShares: [], expiresAt, refunded: false });
    engineRef.current?.sendCustom({ kind: 'lucky-bag', id, fromUid: profile.uid, fromName: profile.name, total, parts, shares, expiresAt });
    setShowLucky(false);
    showToast(`Saco da sorte de ${total} ouros na sala por ${Math.round(LUCKY_BAG_TTL_MS / 1000)}s — o que ninguém pegar volta para você.`, { kind: 'success' });
  };

  /** Pegar o saco: com a 055 a parte e o crédito vêm do servidor. */
  const grabLuckyBag = async () => {
    if (!luckyBag || luckyBag.grabbed) return;
    const bag = luckyBag;
    luckyBagGrabbedRef.current.add(bag.id);
    setLuckyBag({ ...bag, grabbed: true });
    const server = await luckyBagClaimOnServer(profile.uid, bag.id);
    if (server.status === 'server') {
      engineRef.current?.sendCustom({ kind: 'lucky-grab', bagId: bag.id, uid: profile.uid, name: profile.name });
      onGoldChange(server.gold);
      if (server.credited > 0) {
        showToast(server.capped
          ? `Você pegou ${server.credited} ouros do saco da sorte (teto diário aplicado).`
          : `Você pegou ${server.credited} ouros do saco da sorte!`, { kind: server.capped ? 'warning' : 'success' });
      } else {
        showToast('Teto diário de 300 ouros já atingido hoje.', { kind: 'warning' });
      }
      setLuckyBag((cur) => (cur && cur.id === bag.id ? null : cur));
      return;
    }
    if (server.status === 'failed') {
      showToast(server.message, { kind: 'error' });
      if (/expirou|todas as partes|sem prova/i.test(server.message)) {
        setLuckyBag((cur) => (cur && cur.id === bag.id ? null : cur));
      } else {
        luckyBagGrabbedRef.current.delete(bag.id);
        setLuckyBag((cur) => (cur && cur.id === bag.id ? { ...cur, grabbed: false } : cur));
      }
      return;
    }
    // Sem a 055: pegar pelo wire, como antes.
    engineRef.current?.sendCustom({ kind: 'lucky-grab', bagId: bag.id, uid: profile.uid, name: profile.name });
  };

  /** Cinema sincronizado: dono/admin coloca o vídeo e controla para todos. */
  const broadcastCinema = (next: CinemaState | null) => {
    cinemaRef.current = next;
    setCinema(next);
    engineRef.current?.sendCustom({ kind: 'cinema-state', state: next });
  };
  const closeCinema = async () => {
    setCinemaCloseConfirm(false);
    if (!canRoomConfig) return;
    if (!(await officialGate('cinema', null, { enabled: false }))) return;
    setCinemaMode(false);
    broadcastCinema(null);
    engineRef.current?.sendCustom({ kind: 'cinema', on: false });
    showToast('Modo Cinema desligado', { kind: 'success' });
  };
  /** Liga/desliga o Cinema: so dono/admin (regra de sempre). Ligar
   *  abre a folha do link do YouTube; o telao e as 4 cadeiras sao
   *  os de sempre, ninguem desce do palco (B4). */
  const toggleCinema = async () => {
    if (!canRoomConfig) { showToast(isOfficialRoomView ? 'Na sala oficial, o Cinema é só dos donos UID 1, 2 ou 3.' : 'Só o dono ou admin da sala liga o Modo Cinema', { kind: 'warning' }); return; }
    if (cinemaMode) { setCinemaCloseConfirm(true); return; }
    if (!(await officialGate('cinema', null, { enabled: true }))) return;
    setCinemaMode(true);
    engineRef.current?.sendCustom({ kind: 'cinema', on: true });
    setShowYoutube(true);
  };
  /** Posso assumir o Cinema? Controlador presente manda; sem ele,
   *  dono/admin/UID 1 assume. Comum nunca controla para os outros. */
  const cinemaTakeover = (cur: CinemaState) => {
    if (cur.controllerUid === profile.uid) return true;
    const controllerHere = peersRef.current.some((x) => x.meta.uid === cur.controllerUid);
    return !controllerHere && canRoomConfig;
  };
  const cinemaEnded = () => {
    const cur = cinemaRef.current;
    if (!cur || !cur.playing) return;
    const info = cinemaInfoRef.current;
    if (cinemaTakeover(cur)) {
      const base = info.duration > 0 && info.videoId === cur.videoId ? { ...cur, positionSec: info.duration } : cur;
      broadcastCinema(cinemaAfterEnd(base, Date.now(), profile.uid));
      if (cur.queue.length > 0) showToast('Próximo vídeo da fila do Cinema', { kind: 'info' });
      return;
    }
    // Controlador presente: ele avança para todos, eu só aguardo.
    if (peersRef.current.some((x) => x.meta.uid === cur.controllerUid)) return;
    // Só restaram comuns e o filme acabou: pausa no fim NESTE aparelho
    // (sem dar controle de fechar/avançar a comum e sem cinema zumbi
    // "tocando" para sempre). A fila fica intacta para quando um
    // dono/admin voltar e assumir.
    const paused: CinemaState = {
      ...cur,
      playing: false,
      positionSec: info.duration > 0 && info.videoId === cur.videoId ? info.duration : expectedCinemaPosition(cur, Date.now()),
      updatedAt: Date.now(),
    };
    cinemaRef.current = paused;
    setCinema(paused);
  };
  /** Vídeo não incorporável/removido: quem controla pula para o
   *  próximo da fila (ou pausa no fim). Cada instância do estado só
   *  trata um erro e cada pulo consome um item da fila (máx. 20),
   *  então mesmo se todos errarem não há loop infinito. */
  const cinemaPlayerError = () => {
    const cur = cinemaRef.current;
    if (!cur || !cinemaTakeover(cur)) {
      showToast('Este vídeo não pode ser exibido no Cinema. Tente outro link.', { kind: 'error' });
      return;
    }
    const key = `${cur.videoId}:${cur.updatedAt}`;
    if (cinemaErrorHandledRef.current === key) return;
    cinemaErrorHandledRef.current = key;
    broadcastCinema(cinemaAfterEnd(cur, Date.now(), profile.uid));
    showToast(
      cur.queue.length > 0
        ? 'Este vídeo não pode ser exibido no Cinema. Pulando para o próximo da fila.'
        : 'Este vídeo não pode ser exibido no Cinema. Tente outro link.',
      { kind: 'error' },
    );
  };
  const playCinemaVideo = async (video: { videoId: string; title: string }) => {
    if (!canRoomConfig) { showToast(isOfficialRoomView ? 'Na sala oficial, o Cinema é só dos donos UID 1, 2 ou 3.' : 'Só o dono ou admin da sala controla o Cinema', { kind: 'warning' }); return; }
    if (!(await officialGate('cinema', null, { enabled: true, videoId: video.videoId, playing: true }))) return;
    broadcastCinema({ videoId: video.videoId, title: video.title || 'Vídeo da sala', playing: true, positionSec: 0, updatedAt: Date.now(), queue: cinemaRef.current?.queue ?? [], controllerUid: profile.uid });
    setCinemaMode(true);
    engineRef.current?.sendCustom({ kind: 'cinema', on: true });
    setShowYoutube(false);
  };
  const queueCinemaVideo = async (video: { videoId: string; title: string }) => {
    if (!canRoomConfig) { showToast(isOfficialRoomView ? 'Na sala oficial, o Cinema é só dos donos UID 1, 2 ou 3.' : 'Só o dono ou admin da sala monta a fila', { kind: 'warning' }); return; }
    const cur = cinemaRef.current;
    if (!cur) { void playCinemaVideo(video); return; }
    if (cur.queue.length >= 20) { showToast('A lista já está cheia (20 filmes). Tire algum para pôr outro.', { kind: 'warning' }); return; }
    if (!(await officialGate('cinema', null, { enabled: true, videoId: video.videoId, playing: cur.playing }))) return;
    broadcastCinema({ ...cur, queue: [...cur.queue, { videoId: video.videoId, title: video.title || 'Vídeo da sala' }].slice(0, 20), controllerUid: profile.uid, positionSec: expectedCinemaPosition(cur, Date.now()), updatedAt: Date.now() });
    showToast('Pronto! Este filme entra sozinho quando o atual acabar.', { kind: 'success' });
  };
  const cinemaControl = (patch: Partial<CinemaState>) => {
    const cur = cinemaRef.current;
    if (!cur || !canRoomConfig) return;
    broadcastCinema({
      ...cur,
      ...patch,
      positionSec: patch.positionSec ?? expectedCinemaPosition(cur, Date.now()),
      updatedAt: Date.now(),
      controllerUid: profile.uid,
    });
  };
  /** Soltar/cancelar/perder o foco da barra de busca confirma a
   *  posição uma vez — sem travar a barra no valor arrastado. */
  const commitCinemaScrub = () => {
    if (cinemaScrub !== null) cinemaControl({ positionSec: cinemaScrubTarget(cinemaScrub, cinemaInfoRef.current.duration) });
    setCinemaScrub(null);
  };
  const cinemaNext = () => {
    const cur = cinemaRef.current;
    if (!cur || cur.queue.length === 0 || !canRoomConfig) return;
    const [next, ...rest] = cur.queue;
    broadcastCinema({
      videoId: next.videoId,
      title: next.title,
      playing: true,
      positionSec: 0,
      updatedAt: Date.now(),
      queue: rest,
      controllerUid: profile.uid,
    });
    showToast('Próximo vídeo da fila do Cinema', { kind: 'success' });
  };
  /** Baú do tesouro: +50 ouros, 1x por dia nesta sala, dentro do teto anti-farm. */
  const claimTreasure = async () => {
    if (treasureClaimed) { showToast('Baú já aberto hoje nesta sala.', { kind: 'warning' }); return; }
    if (heat < 100) { showToast(`Baú abre com 100 de calor — agora está em ${heat}.`, { kind: 'warning' }); return; }
    // Baú do tesouro no servidor (055): +50 uma vez por sala/dia,
    // dentro do teto de 300. Sem a 055, fluxo local abaixo.
    const server = await claimGoldOnServer(profile.uid, 'treasure', room.code, 'Baú do tesouro da sala', {
      kind: 'treasure',
      roomCode: room.code,
      heat,
      goal: 100,
      present: true,
      date: localDateKey(),
    });
    if (server.status === 'failed') { showToast(server.message, { kind: 'error' }); return; }
    if (server.status === 'server') {
      const { proof } = server;
      // 'unproven' (065): servidor não provou a conclusão — nada
      // creditado, baú continua fechado, repetir agora não muda.
      if ((proof.status as string) === 'unproven') {
        showToast('O servidor ainda não conseguiu confirmar o calor da sala — nada foi creditado. Tente mais tarde.', { kind: 'warning' });
        return;
      }
      if (proof.status === 'capped') {
        showToast('Teto de ouros de hoje atingido — o baú fica para amanhã.', { kind: 'warning' });
        return;
      }
      markTreasureClaimed(profile.uid, room.code);
      setTreasureClaimed(true);
      onGoldChange(loadWallet().gold);
      showToast(proof.status === 'already'
        ? 'Baú já aberto hoje nesta sala.'
        : `Baú do tesouro aberto: +${proof.credited} ouros!`, { kind: proof.status === 'already' ? 'warning' : 'success' });
      return;
    }
    const reward = cappedGoldReward(50);
    if (reward <= 0) { showToast('Teto de ouros de hoje atingido — o baú fica para amanhã.', { kind: 'warning' }); return; }
    markTreasureClaimed(profile.uid, room.code);
    setTreasureClaimed(true);
    onGoldChange(goldRef.current + reward);
    recordLedger('gold', reward, 'Baú do tesouro da sala');
    showToast(`Baú do tesouro aberto: +${reward} ouros!`, { kind: 'success' });
  };


  /**
   * Megafone (lote 3): só debita com entrega confirmada. Destinatários
   * são listados antes; se ninguém receber, nada é debitado (sem
   * precisar reembolsar). Cooldown anti-spam persistido por conta e
   * trava contra toque duplo durante o envio.
   */
  const sendTrumpet = async () => {
    const text = trumpetText.trim();
    if (!text || trumpetSending) return;
    const cooldown = megaphoneCooldownRemainingMs(profile.uid);
    if (cooldown > 0) {
      showToast(`Megafone em espera anti-spam: tente de novo em ${Math.ceil(cooldown / 60000)} min. Nada foi debitado.`, { kind: 'warning' });
      return;
    }
    if (loadWallet().gold < MEGAPHONE_COST_GOLD) { showToast('Megafone custa 500 ouros', { kind: 'warning' }); return; }
    // Reserva no servidor (055): cooldown e saldo conferidos lá, sem
    // debitar ainda — débito só com entrega confirmada (confirm).
    const begin = await megaphoneBeginOnServer(profile.uid);
    if (begin.status === 'insufficient') { showToast('Megafone custa 500 ouros', { kind: 'warning' }); return; }
    if (begin.status === 'failed') { showToast(begin.message, { kind: 'error' }); return; }
    if (begin.status === 'server' && begin.cooldownSeconds > 0) {
      showToast(`Megafone em espera anti-spam: tente de novo em ${Math.ceil(begin.cooldownSeconds / 60)} min. Nada foi debitado.`, { kind: 'warning' });
      return;
    }
    const serverMegaphone = begin.status === 'server';
    setTrumpetSending(true);
    try {
      // Lote 6 (065): com megaphone_send, o servidor entrega e debita
      // numa chamada só (DM reconhecida, bloqueio respeitado). Sem a
      // RPC ('missing', servidor de hoje) segue o envio DM a DM +
      // confirm abaixo. Falha que não é ausência não repete manual:
      // duplicaria entrega e débito.
      if (serverMegaphone) {
        const delivered = await megaphoneSendOnServer(
          profile.uid,
          `Megafone de ${profile.name}: ${text} (sala ${roomState.code})`,
        );
        if (delivered.status === 'server') {
          if (delivered.sent === 0) {
            // O servidor confirma (debita) antes de contar quem
            // recebeu: zero destinatário com débito é dito como é.
            markMegaphoneSent(profile.uid);
            setShowTrumpet(false);
            setTrumpetText('');
            showToast('O megafone foi debitado, mas não chegou a ninguém agora — confira o extrato.', { kind: 'error' });
            return;
          }
          onGoldChange(loadWallet().gold);
          markMegaphoneSent(profile.uid);
          setShowTrumpet(false);
          setTrumpetText('');
          showToast(
            `Megafone enviado para ${delivered.sent} pessoas (${MEGAPHONE_COST_GOLD} ouros)`,
            { kind: 'success' },
          );
          return;
        }
        if (delivered.status === 'failed') {
          markMegaphoneSent(profile.uid);
          setShowTrumpet(false);
          setTrumpetText('');
          showToast(delivered.message, { kind: 'error' });
          return;
        }
      }
      // Item 53: teto de tempo em tudo — lista com limite, envios em
      // lotes pequenos (nunca 100 pendurados em sequência) e prazo total.
      const all = await withTimeout(db.listRecentProfiles(100), 12000);
      const targets = (all ?? []).filter((c) => c.uid !== profile.uid && !c.banned);
      if (targets.length === 0) {
        if (serverMegaphone) await megaphoneCancelOnServer(profile.uid);
        showToast('Megafone não chegou a ninguém agora — nada foi debitado.', { kind: 'error' });
        return;
      }
      let sent = 0;
      let attempted = 0;
      const deadline = Date.now() + 30000;
      for (let i = 0; i < targets.length; i += 10) {
        if (Date.now() > deadline) break;
        const batch = targets.slice(i, i + 10);
        attempted += batch.length;
        const results = await Promise.allSettled(
          batch.map((c) =>
            withTimeout(
              db.sendDirectMessage(profile.uid, c.uid, `Megafone de ${profile.name}: ${text} (sala ${roomState.code})`),
              8000,
            ),
          ),
        );
        sent += results.filter((r) => r.status === 'fulfilled' && r.value).length;
      }
      if (sent === 0) {
        if (serverMegaphone) await megaphoneCancelOnServer(profile.uid);
        showToast('Megafone não chegou a ninguém agora — nada foi debitado. Confira sua internet e tente de novo.', { kind: 'error' });
        return;
      }
      let debit = MEGAPHONE_COST_GOLD;
      if (serverMegaphone) {
        const confirmed = await megaphoneConfirmOnServer(profile.uid);
        if (confirmed.status === 'failed') {
          markMegaphoneSent(profile.uid);
          setShowTrumpet(false);
          setTrumpetText('');
          showToast(confirmed.message, { kind: 'error' });
          return;
        }
        onGoldChange(confirmed.gold);
      } else {
        const freshGold = loadWallet().gold;
        debit = Math.min(MEGAPHONE_COST_GOLD, freshGold);
        onGoldChange(freshGold - debit);
        recordLedger('gold', -debit, 'Megafone');
      }
      markMegaphoneSent(profile.uid);
      setShowTrumpet(false);
      setTrumpetText('');
      showToast(
        attempted < targets.length
          ? `Megafone enviado para ${sent} pessoas (${debit} ouros). O resto não recebeu desta vez.`
          : `Megafone enviado para ${sent} pessoas (${debit} ouros)`,
        { kind: attempted < targets.length ? 'warning' : 'success' },
      );
    } catch {
      if (serverMegaphone) await megaphoneCancelOnServer(profile.uid);
      showToast('Não consegui enviar o megafone agora — nada foi debitado. Confira sua internet e tente de novo.', { kind: 'error' });
    } finally {
      setTrumpetSending(false);
    }
  };

  /** Seguir/deixar de seguir a sala (item 53): a tela só muda e comemora
   * depois da confirmação; falha mantém o estado e avisa. */
  const toggleFollow = async () => {
    if (followBusy) return;
    setFollowBusy(true);
    try {
      if (following) {
        const ok = await withTimeout(unfollowRoom(room.code, room.dbId, profile.uid), 12000);
        if (!ok) {
          showToast('Não consegui deixar de curtir agora. Confira sua internet e tente de novo.', { kind: 'error' });
          return;
        }
        setMembers((cur) => cur.filter((c) => c.uid !== profile.uid));
        setFollowing(false);
        showToast('Você deixou de curtir esta sala', { kind: 'success' });
        return;
      }
      const me: Contact = {
        uid: profile.uid,
        name: profile.name,
        color: profile.color,
        avatarUrl: profile.avatarUrl,
        isAdmin: profile.isAdmin,
      };
      const ok = await withTimeout(followRoom(room.code, room.dbId, me), 12000);
      if (!ok) {
        showToast('Não consegui curtir esta sala agora. Confira sua internet e tente de novo.', { kind: 'error' });
        return;
      }
      setMembers((cur) => (cur.some((c) => c.uid === me.uid) ? cur : [...cur, me]));
      setFollowing(true);
      showToast('Você curtiu esta sala', { kind: 'success' });
    } catch {
      showToast('Não consegui atualizar agora. Confira sua internet e tente de novo.', { kind: 'error' });
    } finally {
      setFollowBusy(false);
    }
  };

  const startPk = async () => {
    if (!canRoomConfig) { showToast(isOfficialRoomView ? 'Na sala oficial, o PK é só dos donos UID 1, 2 ou 3.' : 'Só o dono ou admin da sala inicia o PK', { kind: 'warning' }); return; }
    const a = peers.find((x) => x.meta.uid === pkTeamA);
    const b = peers.find((x) => x.meta.uid === pkTeamB);
    if (!a || !b || a.meta.uid === b.meta.uid) { showToast('Escolha dois capitães diferentes no palco', { kind: 'warning' }); return; }
    const punishment = (pkCustomPunish.trim() || pkPunish).slice(0, 80);
    // PK nasce no servidor (073): janela/capitães/placar são dele.
    // Recusa do servidor é erro visível, nunca PK local por baixo;
    // só RPC ausente (servidor sem a 073) cai no PK local de hoje.
    const started = await startPkOnServer({
      roomCode: room.code,
      teamAuid: a.meta.uid,
      teamBuid: b.meta.uid,
      durationMin: pkDuration,
      punishment,
    });
    if (started.status === 'failed') { showToast(started.message, { kind: 'error' }); return; }
    // Capitães/janela/placar do estado exibido são os da resposta
    // do servidor (room_pk_start devolve a linha do room_pk_score),
    // não os da escolha local divergente.
    const serverState = started.status === 'server'
      ? pkStateFromServerTruth(started.pk, { roomCode: room.code, nameForUid: pkCaptainName })
      : null;
    if (started.status === 'server' && !serverState) {
      showToast('O servidor respondeu um PK de outra sala — tente de novo.', { kind: 'error' });
      return;
    }
    const state: PkState = serverState ?? createPkState({
      id: randomEventId(),
      now: Date.now(),
      durationMin: pkDuration,
      punishment,
      teamA: { uid: a.meta.uid, name: a.meta.name },
      teamB: { uid: b.meta.uid, name: b.meta.name },
      authorityUid: profile.uid,
    });
    pkGiftIdsRef.current = new Set();
    pkAuthorityRef.current = state.id;
    pkRef.current = state;
    setPk(state);
    setPkResultDismissed(null);
    engineRef.current?.sendCustom({ kind: 'pk-state', state });
    setShowPk(false);
    showToast(`PK iniciado: ${a.meta.name} x ${b.meta.name} — ${pkDuration} min!`, { kind: 'success' });
  };
  const endPkNow = () => {
    const cur = pkRef.current;
    if (!cur || cur.finished) return;
    // Autoridade encerra; moderador com autoridade ausente assume e encerra.
    const authorityHere = cur.authorityUid ? presentUidsNow().includes(cur.authorityUid) : false;
    const wasMine = pkAuthorityRef.current === cur.id;
    if (!wasMine && !(canRoomConfig && !authorityHere)) return;
    if (isOfficialRoomView && !isOfficialOwner) return;
    if (cur.serverPkId) {
      // Encerra no servidor e exibe o placar final derivado dele;
      // sem resposta, erro visível — fim local forjado não entra.
      void finishPkOnServer(cur.serverPkId).then((srv) => {
        if (!srv) {
          showToast('Não consegui encerrar o PK no servidor — confira a internet e tente de novo.', { kind: 'error' });
          return;
        }
        pkAuthorityRef.current = cur.id;
        if (applyServerPk(srv) && pkRef.current) {
          engineRef.current?.sendCustom({ kind: 'pk-state', state: pkRef.current });
        }
      });
      return;
    }
    pkAuthorityRef.current = cur.id;
    const done = { ...finishPk(cur), authorityUid: profile.uid, authorityEpoch: (cur.authorityEpoch ?? 0) + (wasMine ? 0 : 1) };
    pkRef.current = done;
    setPk(done);
    setPkResultDismissed(null);
    engineRef.current?.sendCustom({ kind: 'pk-state', state: done });
  };
  const clearPk = () => {
    if (pkRef.current && !pkRef.current.finished) { endPkNow(); return; }
    if (pkRef.current && pkAuthorityRef.current === pkRef.current.id && canRoomConfig) {
      engineRef.current?.sendCustom({ kind: 'pk-state', state: null });
    }
    pkAuthorityRef.current = null;
    pkRef.current = null;
    setPk(null);
  };
  const pkLeft = pk ? Math.max(0, Math.ceil((pk.endsAt - pkNow) / 1000)) : 0;
  const pkLucky = pk ? pkLuckyActive(pk, pkNow) : false;
  const pkLuckyIn = pk && !pk.finished && pkNow < pk.luckyStartsAt ? Math.ceil((pk.luckyStartsAt - pkNow) / 1000) : 0;

  const onStage = snap?.onStage ?? false;
  const selfMeta = peers.find((p) => p.meta.peerId === snap?.selfId)?.meta;

  // Sincroniza o indicador de mic com o estado real do engine: quem já
  // entra no palco começa com o mic ligado, e um mute pelo host também
  // precisa refletir no botão.
  useEffect(() => {
    if (!selfMeta) return;
    setMicOn(selfMeta.micOn);
  }, [selfMeta?.micOn]);

  // Chat do Supabase por ref (o envio da boas-vindas roda fora do render).
  useEffect(() => {
    sbChatRef.current = sbChat;
  }, [sbChat]);

  // Membros da sala: puxa da nuvem (quando configurada) e mescla com os locais.
  useEffect(() => {
    void refreshRoomFollowersFromCloud(room.code, room.dbId).then((list) => {
      if (list) setMembers(list);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mensagem automática de boas-vindas: quando alguém entra na sala, o
  // dono envia o texto configurado no chat (uma vez por pessoa, por
  // sessão). Sem texto configurado, não aparece nada. Quem já estava na
  // sala quando o dono entrou não recebe (só quem entra depois).
  const peerIdsKey = peers.map((p) => p.meta.peerId).join(',');
  const seenPeerIdsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!isRoomOwner) return;
    if (isOfficialRoomView && profile.uid !== '1') return;
    const welcome = roomState.welcomeMessage?.trim();
    const seen = seenPeerIdsRef.current;
    const current = new Set(peers.map((p) => p.meta.peerId));
    for (const id of [...seen]) if (!current.has(id)) seen.delete(id);
    if (!welcome) {
      for (const id of current) seen.add(id);
      return;
    }
    for (const p of peers) {
      if (seen.has(p.meta.peerId)) continue;
      seen.add(p.meta.peerId);
      if (p.meta.peerId === snap?.selfId) continue;
      if (welcomedRef.current.has(p.meta.peerId)) continue;
      welcomedRef.current.add(p.meta.peerId);
      if (room.dbId && db.isSupabaseConfigured()) {
        void db.sendMessage(room.dbId, profile.uid, profile.name, welcome.slice(0, 200));
      } else {
        engineRef.current?.sendChat(welcome.slice(0, 200));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerIdsKey]);

  // Chat e presença no Supabase (quando a sala existe no banco): o chat passa
  // a ser compartilhado entre aparelhos, com Realtime e polling de fallback.
  // Sem Supabase (ou sala só local), o chat continua via PeerJS. Voz/vídeo
  // não mudam: continuam P2P pelo engine.
  // Chat da sala apaga sozinho a cada 15 minutos (para não sobrecarregar
  // o servidor): só mostra mensagens recentes e limpa as antigas no banco.
  const CHAT_TTL_MS = 15 * 60 * 1000;
  const freshOnly = (msgs: ChatMessage[]) => msgs.filter((m) => Date.now() - m.at < CHAT_TTL_MS);
  // TTL reaplicado com a sala aberta (caça-bugs B7): relógio de 30 s
  // faz a tela soltar mensagem que passou de 15 min, sem recarregar.
  useEffect(() => {
    const id = window.setInterval(() => setChatNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!room.dbId || !db.isSupabaseConfigured()) return;
    const roomId = room.dbId;
    void db.joinRoom(roomId, profile.uid, profile.name);
    // Presença viva (063): sem heartbeat, a contagem do lobby
    // (90 s) zera e a cadeira de quem está sentado vira "velha"
    // para o room_seat_take de outra pessoa. 15 s, silencioso.
    const heartbeat = window.setInterval(() => void db.heartbeatRoom(roomId), 15_000);
    void db.deleteOldRoomMessages(roomId);
    // Corrida na entrada (B7): histórico e realtime FUNDem por id —
    // mensagem realtime que chega antes do histórico não some quando
    // ele carrega, e histórico que falha não cancela a busca: o
    // polling continua até a primeira carga dar certo (antes, com
    // realtime OK e listMessages falho, o histórico nunca vinha).
    let historyLoaded = false;
    let realtimeOk = false;
    const mergeChat = (incoming: ChatMessage[]) =>
      setSbChat((cur) => {
        const byId = new Map((cur ?? []).map((m) => [m.id, m]));
        for (const m of incoming) if (!byId.has(m.id)) byId.set(m.id, m);
        return freshOnly([...byId.values()].sort((a, b) => a.at - b.at)).slice(-200);
      });
    const loadHistory = () =>
      void db.listMessages(roomId).then((msgs) => {
        if (!msgs) return;
        historyLoaded = true;
        mergeChat(msgs);
      });
    loadHistory();
    const cleanupId = window.setInterval(() => {
      void db.deleteOldRoomMessages(roomId);
      // Poda local junto: estado não guarda mensagem vencida.
      setSbChat((cur) => (cur ? freshOnly(cur) : cur));
    }, 60000);
    let pollId: number | undefined;
    const fallbackTimer = window.setTimeout(() => {
      pollId = window.setInterval(() => {
        if (historyLoaded && realtimeOk) {
          if (pollId !== undefined) window.clearInterval(pollId);
          return;
        }
        if (!historyLoaded) loadHistory();
        else if (!realtimeOk) {
          void db.listMessages(roomId).then((msgs) => {
            if (msgs) mergeChat(msgs);
          });
        }
      }, 5000);
    }, 3000);
    const unsubscribe = db.subscribeMessages(
      roomId,
      (msg) => mergeChat([msg]),
      (ok) => {
        realtimeOk = ok;
        if (ok && historyLoaded) {
          window.clearTimeout(fallbackTimer);
          if (pollId !== undefined) window.clearInterval(pollId);
        }
      },
    );
    return () => {
      window.clearInterval(heartbeat);
      window.clearTimeout(fallbackTimer);
      window.clearInterval(cleanupId);
      if (pollId !== undefined) window.clearInterval(pollId);
      unsubscribe();
      void db.leaveRoom(roomId, profile.uid);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sobe/desce do palco: atualiza a presença no Supabase.
  useEffect(() => {
    if (!room.dbId || !db.isSupabaseConfigured()) return;
    void db.setMemberSpeaker(room.dbId, profile.uid, onStage);
  }, [onStage]);

  // Moderação persistida sincronizada (063/064): ao entrar e a cada
  // mudança no servidor (Realtime), admins/mutados/lista negra do
  // banco MESCLAM (união) com o estado do fio/local — admin nomeado
  // volta sem o dono presente, banido em outro aparelho é barrado,
  // mute segura o microfone. União nunca substitui: pré-064 a RLS
  // devolve vazio e vazio não apaga estado conhecido; remoção
  // (desbanir/desmutar/tirar admin) propaga pelo fio de quem agiu
  // (room-unban/room-mute/room-admins) e pela próxima entrada.
  // UID 1 nunca entra em lista nenhuma (fetch já filtra).
  useEffect(() => {
    if (!room.dbId || !db.isSupabaseConfigured()) return;
    const roomId = room.dbId;
    let alive = true;
    let timer: number | undefined;
    const sync = () => {
      void db.fetchRoomModeration(roomId).then((mod) => {
        if (!alive || !mod) return;
        if (mod.adminUids.length > 0 && !room.officialKind) {
          setRoomAdminsKnown(true);
          setRoomAdmins((cur) =>
            [...new Set([...cur, ...mod.adminUids])]
              .filter((u) => !isAppOwner(u))
              .slice(0, 20));
        }
        if (mod.mutedUids.length > 0) {
          stateKnownRef.current.muted = true;
          const wasMuted = mutedRef.current.includes(profile.uid);
          const next = mergeMutedUids(mutedRef.current, mod.mutedUids, false, Boolean(room.officialKind));
          setMutedUids(next);
          if (!isAppOwner(profile.uid) && !wasMuted && next.includes(profile.uid)) {
            setMicOn(false);
            engineRef.current?.setMic(false);
            showToast('Você foi mutado pelo dono ou admin da sala', { kind: 'warning' });
          }
        }
        if (mod.blacklist.length > 0) {
          stateKnownRef.current.blacklist = true;
          const next = mergeBlacklist(blacklistRef.current, mod.blacklist, false, Date.now(), Boolean(room.officialKind));
          setBlacklist(next);
          try {
            localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next));
            localStorage.setItem(`fallou.roomBlacklistAt.${room.code}`, String(Date.now()));
          } catch { /* ignora */ }
          if (isBlacklisted(next, profile.uid, Date.now(), Boolean(room.officialKind))
              && !isRoomOwnerRef.current && !isAppOwner(profile.uid)) {
            showToast('Você foi banido desta sala', { kind: 'error' });
            onLeave();
          }
        }
      });
    };
    sync();
    const unsubscribe = db.subscribeRoomModeration(roomId, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 400);
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // Lista negra barra a volta: se a pessoa banida entrar (outro
  // aparelho, lista ainda não retransmitida para ela) e eu for
  // dono/admin, expulso de novo — com repetição espaçada enquanto ela
  // estiver presente, sem inundar o wire.
  const blacklistKickAtRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (!isRoomAdmin || blacklist.length === 0) return;
    const sweep = () => {
      for (const p of peersRef.current) {
        if (p.meta.uid === profile.uid || !canModerateUid(p.meta.uid)) continue;
        if (!isBlacklisted(blacklistRef.current, p.meta.uid)) continue;
        const last = blacklistKickAtRef.current.get(p.meta.uid) ?? 0;
        if (Date.now() - last < 5000) continue;
        blacklistKickAtRef.current.set(p.meta.uid, Date.now());
        engineRef.current?.hostKick(p.meta.peerId);
        // Staff oficial não retransmite a lista periodicamente;
        // dono (e admin de sala comum) reforça a lista no fio.
        if (!isOfficialRoomView || isOfficialOwner) {
          engineRef.current?.sendCustom({ kind: 'room-blacklist', list: activeBlacklist(blacklistRef.current, Date.now(), isOfficialRoomView) });
        }
      }
    };
    sweep();
    const id = window.setInterval(sweep, 5000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peers.map((p) => p.meta.uid).join(','), blacklist, isRoomAdmin]);

  // Mute do dono/admin não fura: se eu estou mutado e o microfone
  // aparece ligado (subi de novo, snapshot sincronizou), desliga.
  useEffect(() => {
    if (mutedUids.includes(profile.uid) && !isAppOwner(profile.uid) && micOn) {
      setMicOn(false);
      engineRef.current?.setMic(false);
    }
  }, [mutedUids, micOn, profile.uid]);

  const stage = peers.filter((p) => p.meta.onStage);
  const audience = peers.filter((p) => !p.meta.onStage);
  const self = peers.find((p) => p.meta.peerId === snap?.selfId);
  // A foto de quem está na plateia não pode sumir — nem a minha: se estou
  // na plateia e não apareço na lista, entro nela aqui.
  const audienceShown =
    !self || self.meta.onStage || audience.some((p) => p.meta.peerId === self.meta.peerId)
      ? audience
      : [...audience, self];
  // Presente nunca vai para si mesmo: o destino só pode ser outro
  // participante. Sozinho na sala não há destino — o envio fica desabilitado.
  const otherPeers = peers.filter((p) => p.meta.peerId !== snap?.selfId);
  const giftToAll = giftTarget === 'all';
  // Nível de riqueza (Aristocracia) para a trava dos exclusivos na aba
  // Presentes — mesma fonte da galeria e do sendGift.
  const giftWealthLevel = levelFromXp(loadWallet().totalGiftSpent).level;
  // Destino escolhido explicitamente que saiu da sala NÃO cai para
  // outra pessoa em silêncio (presente para a pessoa errada): fica
  // sem destino até escolher de novo. O padrão dono/primeiro só
  // vale quando nada foi escolhido ainda (e aparece selecionado).
  const targetPeer =
    giftTarget && giftTarget !== 'all'
      ? (otherPeers.find((p) => p.meta.peerId === giftTarget) ?? null)
      : (otherPeers.find((p) => p.meta.isHost) ?? otherPeers[0] ?? null);
  // Destinatário consistente (item 75): galeria e aba Presentes aceitam
  // qualquer outro participante, no palco ou na plateia — nunca a si.
  const giftEligiblePeers = otherPeers;
  // Seleção CRUA para a loja (validador lote 2): quem saiu continua
  // na seleção, a loja mostra o aviso e barra o envio — filtrar
  // aqui mandava para menos gente/outra pessoa sem aviso. Só sem
  // seleção nenhuma entra o destino padrão visível.
  const selectedGiftPeerIds =
    giftTargets.length > 0
      ? giftTargets
      : targetPeer
        ? [targetPeer.meta.peerId]
        : [];
  // Avisa quem saiu da seleção (uma vez por pessoa): sem isto a
  // pessoa só descobria na loja, sem saber quem foi.
  useEffect(() => {
    const missing = giftTargets.filter(
      (id) => !otherPeers.some((p) => p.meta.peerId === id),
    );
    for (const id of missing) {
      if (missingGiftToastRef.current.has(id)) continue;
      missingGiftToastRef.current.add(id);
      const name = giftTargetNamesRef.current[id];
      showToast(
        name
          ? `${name} saiu da sala e continua na seleção do presente — confira quem vai receber antes de enviar.`
          : 'Alguém selecionado para o presente saiu da sala — confira quem vai receber antes de enviar.',
        { kind: 'warning' },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [giftTargets, peers]);

  // Calor da sala: gente online + presentes da sessão + reações. O calor
  // aparece no topo (chama + número); tocar nele abre a folha do rank com
  // Riqueza por hora e HOT. Emojis do pet e reações aquecem um pouco.
  const giftCoinsSession = giftLog.reduce((s, g) => s + g.price, 0);
  const heat = Math.round(peers.length * 10 + giftCoinsSession / 10 + petReactions * 3 + reactionCount);
  const heatLabel = heat < 30 ? 'Fria' : heat < 80 ? 'Morna' : heat < 150 ? 'Quente' : 'Pegando fogo';
  const wealthHour: WealthHourEntry[] = useMemo(() => {
    const since = Date.now() - 3600_000;
    const byUid = new Map<string, WealthHourEntry>();
    for (const g of giftLog) {
      if (g.at < since) continue;
      const cur = byUid.get(g.toUid) ?? {
        uid: g.toUid,
        name: g.toName,
        color: '#8b5cf6',
        total: 0,
        count: 0,
      };
      cur.total += g.price;
      cur.count += 1;
      byUid.set(g.toUid, cur);
    }
    for (const e of byUid.values()) {
      const p = peers.find((x) => x.meta.uid === e.uid);
      if (p) {
        e.name = p.meta.name;
        e.color = p.meta.color;
        e.avatarUrl = p.meta.avatarUrl;
      }
    }
    return [...byUid.values()].sort((a, b) => b.total - a.total);
  }, [giftLog, peers]);

  const audioFor = (peerId: string): PeerAudioSetting =>
    peerAudio[peerId] ?? { volume: 1, muted: false };

  // Item 45: volume/mudo por participante, só para mim — aplicado no
  // <audio> da cadeira (VideoTile), vale nos dois motores de voz.
  const setPeerVolume = (peerId: string, volume: number) => {
    const clamped = Math.min(1, Math.max(0, volume));
    setPeerAudio((prev) => ({
      ...prev,
      [peerId]: { volume: clamped, muted: prev[peerId]?.muted ?? false },
    }));
  };

  const togglePeerMuted = (peerId: string) => {
    setPeerAudio((prev) => {
      const cur = prev[peerId] ?? { volume: 1, muted: false };
      return { ...prev, [peerId]: { ...cur, muted: !cur.muted } };
    });
  };

  const toggleMic = () => {
    if (!micOn && mutedUids.includes(profile.uid) && !isAppOwner(profile.uid)) {
      showToast('Você foi mutado. Só o dono ou admin da sala pode te desmutar.', { kind: 'warning' });
      return;
    }
    const prev = micOn;
    const next = !micOn;
    const seq = ++micToggleSeqRef.current;
    // Otimista para responder na hora, mas o ícone NÃO mente: se o
    // motor recusar (permissão/aparelho/rede), volta ao estado real
    // e a pessoa é avisada — antes ficava "ligado" sem voz.
    setMicOn(next);
    void (async () => {
      const ok = await engineRef.current?.setMic(next).catch(() => false);
      if (ok || seq !== micToggleSeqRef.current) return;
      setMicOn(prev);
      showToast(
        next
          ? 'Não consegui ligar seu microfone. Ele continua desligado — confira a permissão e toque de novo.'
          : 'Não consegui desligar seu microfone. Ele continua ligado — toque de novo.',
        { kind: 'error' },
      );
    })();
  };


  // Microfone da barra de baixo: no palco muta/desmuta; na plateia avisa
  // que é preciso subir numa cadeira para falar.
  const handleMicButton = () => {
    if (onStage) toggleMic();
    else showToast('Suba no palco para falar — toque numa cadeira vazia.', { kind: 'warning' });
  };

  // Lote sala: Subir na barra da plateia senta na primeira cadeira
  // livre que a pessoa pode ocupar (nunca a 0 para comum, nunca
  // trancada para comum). Mic nasce mutado, dono direto (SDK).
  const goUpFirstFree = () => {
    const total = isOfficialRoomView ? OFFICIAL_SEAT_COUNT : seatCount;
    const taken = new Set(stage.map((x) => x.meta.seat));
    const canSeat0 = isRoomOwner || isAppOwner(profile.uid);
    const seat = Array.from({ length: total }, (_, i) => i).find(
      (i) => !taken.has(i) && (i !== 0 || canSeat0)
        && !(lockedSeats.includes(i) && !canRoomConfig && !isAppOwner(profile.uid)),
    );
    if (seat === undefined) {
      showToast('Não há cadeira livre para você agora — espere alguém descer.', { kind: 'warning' });
      return;
    }
    void (engineRef.current?.takeSeat(seat) ?? Promise.resolve())
      .catch(() => showToast('Não consegui subir no palco agora. Tente de novo.', { kind: 'error' }));
  };
  const goDownStage = () => {
    void seatAction(
      engineRef.current?.leaveSeat(),
      'Você desceu do palco',
      'Não consegui descer do palco agora. Tente de novo.',
    );
  };

  const sendChat = () => sendChatText(chatText);
  // Mesmo envio do chat da sala, reutilizado dentro do Dominó
  // (chat durante o jogo, sem sair da mesa).
  const sendChatText = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setChatText((cur) => (cur.trim() === text ? '' : cur));
    if (room.dbId && db.isSupabaseConfigured()) {
      // Corrida na entrada (B7): sala que existe no banco manda pela
      // nuvem desde o primeiro toque, mesmo com o histórico ainda
      // carregando (sbChat null) — antes ia pelo wire e sumia da
      // própria tela quando o histórico chegava.
      // Item 53: mensagem que falha NÃO some em silêncio — o texto volta
      // para o campo (se ele estiver livre) e o erro aparece na tela.
      const restore = () => {
        setChatText((cur) => (cur.trim() ? cur : text));
        showToast('Sua mensagem não foi enviada. O texto voltou para o campo — confira a internet e tente de novo.', { kind: 'error' });
      };
      void withTimeout(
        db.sendMessage(room.dbId, profile.uid, profile.name, text.slice(0, 200), undefined, {
          bubble: loadAccessories().equipped['bubble'],
        }),
        12000,
      )
        .then((msg) => {
          if (!msg) {
            restore();
            return;
          }
          recordMessageSent();
          setSbChat((cur) => {
            if (!cur) return [msg];
            if (cur.some((m) => m.id === msg.id)) return cur;
            return [...cur, msg].filter((m) => Date.now() - m.at < 15 * 60 * 1000).slice(-200);
          });
        })
        .catch(restore);
      return;
    }
    engineRef.current?.sendChat(text.slice(0, 200));
    recordMessageSent();
  };

  // Envio de verdade — só roda pela trava do sendGift abaixo, um de
  // cada vez. Nunca chamar direto de botão/combo.
  const sendGiftLocked = async (
    giftId: string,
    qty = 1,
    fromBag = false,
    recipientIds?: string[],
    comboTap = false,
  ): Promise<GiftSendOutcome> => {
    const gift = GIFT_CATALOG.find((g) => g.id === giftId);
    const engine = engineRef.current;
    if (!gift || !engine) return false;
    // Presente com vídeo não tem combo (Gabriel, 2026-12-14): trava
    // central, nenhum caminho (galeria, aba Presentes, flutuante)
    // envia toque de combo nele.
    if (comboTap && gift.video) return false;
    // Mochila de presentes é fantasma (frente presentes): ninguém
    // ganha presente de bolsa e a bolsa local editada enviaria sem
    // débito no servidor. Fail-closed aqui, na porta única de envio:
    // sem débito provado no servidor, não envia — a aba Mochila saiu
    // da loja e este bloqueio cobre qualquer caminho antigo/combo.
    if (fromBag) {
      const message = 'Presente de mochila ainda não existe no servidor — nada foi enviado nem debitado. Envie pela loja de presentes da sala.';
      showToast(message, { kind: 'warning' });
      return { ok: false, message };
    }
    // Gesto do envio desbloqueia o áudio para a música do presente tocar.
    unlockFxAudio();
    const count = fromBag ? 1 : Math.max(1, Math.min(100, Math.floor(qty) || 1));
    // Reconferência de presença imediatamente antes do envio: se
    // alguém selecionado saiu da sala, o envio inteiro é barrado —
    // nunca manda para menos gente cobrando outro total em silêncio
    // (A10/lote 2). Vale também para o combo flutuante.
    if (recipientIds?.length) {
      const check = checkGiftRecipients(
        recipientIds,
        otherPeers.map((x) => x.meta.peerId),
      );
      if (!check.ok) {
        const names = check.missingIds
          .map((id) => giftTargetNamesRef.current[id])
          .filter(Boolean);
        const message =
          names.length > 0
            ? `${names.join(', ')} saiu da sala — nada foi debitado. Confira quem vai receber e tente de novo.`
            : 'Alguém selecionado saiu da sala — nada foi debitado. Confira quem vai receber e tente de novo.';
        showToast(message, { kind: 'warning' });
        return { ok: false, message };
      }
    }
    const recipients = recipientIds?.length
      ? otherPeers.filter((x) => recipientIds.includes(x.meta.peerId))
      : giftToAll && !fromBag
        ? stage.filter((x) => x.meta.peerId !== snap?.selfId)
        : targetPeer
          ? [targetPeer]
          : [];
    if (recipients.length === 0) {
      showToast('Ninguém mais na sala para receber', { kind: 'warning' });
      return false;
    }
    // Trava do exclusivo AQUI, no envio — não só na galeria. A aba
    // Presentes da sala e o combo flutuante chamam sendGift direto:
    // sem isto, quem não tem Aristocracia Lv.3+ mandava Aviãozinho de
    // Ouro (e Castelo/Alianças) por fora da trava. Da mochila continua
    // liberado: presente ganho em evento é de graça e já é da pessoa
    // (mesma regra da galeria).
    if (
      !fromBag &&
      isGiftLocked(gift, levelFromXp(loadWallet().totalGiftSpent).level)
    ) {
      showToast(`Presente exclusivo: libera na Aristocracia nível ${giftLockLevel(gift)}. Envie presentes para subir de nível e desbloquear.`, { kind: 'warning' });
      return false;
    }
    // Valida TODOS os destinatários antes de registrar qualquer um no
    // banco (mesma regra da trigger falou_valid_uid): sem isto, um
    // destinatário inválido no meio da lista deixava os anteriores
    // registrados sem débito nem animação, e tentar de novo duplicava.
    const validUid = (uid: string) => {
      const n = Number(uid);
      return Number.isInteger(n) && ((n >= 1 && n <= 50) || n >= 100000);
    };
    if (!validUid(profile.uid) || recipients.some((r) => !validUid(r.meta.uid))) {
      showToast('Um dos destinatários está com ID inválido — nada foi enviado nem debitado.', { kind: 'error' });
      return false;
    }
    const total = fromBag ? 0 : gift.price * count * recipients.length;
    if (fromBag) {
      const have = loadGiftBag(profile.uid).find((b) => b.giftId === gift.id)?.qty ?? 0;
      if (have < recipients.length) {
        showToast('Esse presente não está mais na sua mochila', { kind: 'warning' });
        return false;
      }
    }
    // Fase 2 fatia B: presente pago tenta o débito no servidor
    // (gift_send_server valida preço, debita e registra numa
    // transação). Sem a migração 054, cai no fluxo local abaixo.
    // Erro de rede NÃO cai para débito local: o servidor pode ter
    // debitado e a resposta se perdido — a chave pendente faz a
    // repetição devolver a prova sem debitar de novo.
    let serverProof: { crystals: number; luckyPaid: number; luckyPending: number; luckyMilestone: number; eventId?: string; eventIds?: Record<string, string>; roomIsPublic?: boolean; roomHasPassword?: boolean } | null = null;
    if (!fromBag && total > 0) {
      // Saída da tentativa incerta (validador lote 2): sem ela, um
      // presente não confirmado travava TODOS os outros para sempre
      // neste aparelho (ex.: destinatário saiu de vez e repetir o
      // mesmo envio é impossível). Envio diferente do incerto: o
      // primeiro toque avisa para conferir saldo/extrato; repetir
      // o toque libera a trava — a chave pendente do envio antigo
      // continua guardada, então repetir AQUELE envio um dia ainda
      // devolve a prova sem debitar de novo.
      const uncertain = loadUncertainGiftAttempt(profile.uid);
      if (uncertain) {
        // Fingerprint inclui a sala (mesma conta do
        // sendGiftOnServer); o formato sem sala reconhece
        // tentativa incerta gravada antes dessa mudança.
        const recipientUids = recipients.map((r) => r.meta.uid);
        const fingerprint = giftSendFingerprint(gift.id, count, recipientUids, room.dbId);
        const legacyFingerprint = giftSendFingerprint(gift.id, count, recipientUids);
        if (
          uncertain.fingerprint !== fingerprint &&
          uncertain.fingerprint !== legacyFingerprint
        ) {
          if (uncertainReleaseRef.current !== uncertain.fingerprint) {
            uncertainReleaseRef.current = uncertain.fingerprint;
            const message =
              'Um presente anterior não foi confirmado e pode ter debitado. Confira seu saldo/extrato; se já conferiu, toque em enviar de novo para liberar novos presentes.';
            showToast(message, { kind: 'warning' });
            return { ok: false, uncertain: true, message };
          }
          clearUncertainGiftAttempt(profile.uid, uncertain.fingerprint);
          uncertainReleaseRef.current = null;
          showToast('Tentativa anterior liberada — confira o extrato se o presente antigo debitou.', { kind: 'warning' });
        }
      }
      const sent = await sendGiftOnServer(profile.uid, {
        roomId: room.dbId,
        giftId: gift.id,
        qty: count,
        toUids: recipients.map((r) => r.meta.uid),
        expectedTotal: total,
        // Recusa de presença: renova join (preserva cadeira) +
        // heartbeat e o envio repete 1x com a mesma chave.
        refreshPresence: room.dbId
          ? async () => {
              await db.joinRoom(room.dbId as string, profile.uid, profile.name);
              await db.heartbeatRoom(room.dbId as string);
            }
          : undefined,
      });
      if (sent.status === 'insufficient') {
        showToast('Cristais insuficientes — recarregue para mandar esse presente', { kind: 'warning' });
        if (!comboTap) setShowRecharge(true);
        return false;
      }
      if (sent.status === 'failed') {
        showToast(sent.message, { kind: 'error' });
        // Repassa uncertain/message à loja (GiftSendOutcome): falha
        // incerta nunca vira "nada foi debitado" na tela (A10).
        return { ok: false, uncertain: sent.uncertain === true, message: sent.message };
      }
      if (sent.status === 'server') serverProof = sent.proof;
    }
    // Saldo FRESCO da carteira (não a prop do render): vale para
    // multi-destinatário, x10/x100 e combo — o total já multiplica
    // preço x quantidade x destinatários. A prop pode estar velha
    // (compra na loja, crédito de convite/painel) e era ela que o
    // toque rápido reusava para mandar sem saldo.
    if (!serverProof && loadWallet().crystals < total) {
      showToast('Cristais insuficientes — recarregue para mandar esse presente', { kind: 'warning' });
      if (!comboTap) setShowRecharge(true);
      return false;
    }
    // Registro no banco ANTES de debitar/enviar: se a trigger recusar
    // (ex.: Pipoca de Ouro/Coroa Real antes da migração 039), mostra o
    // erro real e nada é debitado nem animado à toa. Com a prova do
    // servidor o registro já entrou na mesma transação; presente da
    // mochila no modo servidor não registra direto (INSERT fechado).
    if (!serverProof && room.dbId && !(fromBag && isWalletServerMode(profile.uid))) {
      for (const recipient of recipients) {
        const err = await Promise.race([
          db.logGift(room.dbId, profile.uid, recipient.meta.uid, gift.id, gift.price * count),
          new Promise<string>((resolve) =>
            window.setTimeout(() => resolve('tempo esgotado, confira a internet'), 12000),
          ),
        ]);
        if (err) {
          showToast('Não consegui registrar o presente agora — nada foi debitado. Confira sua internet e tente de novo.', { kind: 'error' });
          return false;
        }
      }
    }
    // Reconferência com saldo fresco DEPOIS do registro no banco e
    // ANTES de debitar/animar: se o saldo caiu durante o await (ex.:
    // compra na loja em paralelo), nada é debitado nem enviado. O
    // registro no banco continua antes do débito, como antes.
    const balanceNow = loadWallet().crystals;
    if (!serverProof && balanceNow < total) {
      showToast('Cristais insuficientes — recarregue para mandar esse presente', { kind: 'warning' });
      if (!comboTap) setShowRecharge(true);
      return false;
    }
    if (fromBag) {
      for (let i = 0; i < recipients.length; i++) consumeBagGift(profile.uid, gift.id);
    }
    // Lucky de retorno fixo: só unidade PAGA conta (mochila grátis
    // não gera retorno). O registro no banco já passou acima; aqui
    // debita, credita o retorno garantido dentro do teto do dia e
    // guarda o excedente para amanhã, tudo no extrato.
    let luckyPaid = 0;
    let luckyPending = 0;
    let luckyMilestone = 0;
    if (serverProof) {
      // Retorno Lucky já calculado e creditado no servidor.
      luckyPaid = serverProof.luckyPaid;
      luckyPending = serverProof.luckyPending;
      luckyMilestone = serverProof.luckyMilestone;
      if (luckyPaid > 0) recordLedger('crystal', luckyPaid, `Retorno fixo Lucky: ${gift.name}`);
    } else if (gift.lucky && !fromBag) {
      const pendingPaid = claimPendingLuckyReturn(profile.uid);
      if (pendingPaid > 0) recordLedger('crystal', pendingPaid, 'Retorno Lucky pendente');
      const ret = registerLuckyGift(profile.uid, gift.id, gift.price, count * recipients.length);
      luckyPaid = pendingPaid + ret.paid;
      luckyPending = ret.pending;
      luckyMilestone = ret.milestonesReached[ret.milestonesReached.length - 1] ?? 0;
      if (ret.paid > 0) recordLedger('crystal', ret.paid, `Retorno fixo Lucky: ${gift.name}`);
    }
    if (total > 0) recordLedger('crystal', -total, `Presente: ${gift.name}`);
    // Débito sobre o saldo fresco reconferido acima — nunca sobre a
    // prop velha do render (era o presente de graça do toque rápido).
    onCrystalsChange(serverProof ? serverProof.crystals : balanceNow - total + luckyPaid);
    onAwardXp(XP_PER_GIFT * count);
    recordGiftSent(total);
    // Meu presente também pontua pelo servidor: relê o placar do PK.
    if (pkRef.current?.serverPkId) refreshPkSoon();
    recordGiftPopularity(profile.uid, gift.id, count * recipients.length);
    if (luckyMilestone > 0 && (luckyPaid > 0 || luckyPending > 0)) {
      const key = Date.now();
      setLuckyReturn({ amount: luckyPaid, pending: luckyPending, milestone: luckyMilestone, giftId: gift.id, name: profile.name, mine: true, key });
      playLuckyReturnSound();
      setGiftChatNotice({
        id: `lucky-return-${key}`,
        from: profile.name,
        avatar: profile.avatar,
        color: '#f59e0b',
        text: luckyPaid > 0 ? `ganhou retorno de ${luckyPaid.toLocaleString('pt-BR')} cristais no Lucky!` : `fechou o marco Lucky x${luckyMilestone} — retorno guardado para amanhã pelo teto do dia!`,
        at: key,
        system: true,
      });
      engine.sendCustom({ kind: 'lucky-return', giftId: gift.id, amount: luckyPaid, milestone: luckyMilestone, name: profile.name });
      window.setTimeout(() => setLuckyReturn((cur) => (cur && cur.key === key ? null : cur)), 3400);
    }
    for (const recipient of recipients) {
      const event: GiftEvent = {
        id: randomEventId(),
        giftId: gift.id,
        icon: gift.icon,
        giftName: gift.name,
        price: gift.price,
        fromName: profile.name,
        fromAvatar: profile.avatar,
        fromPeerId: engine.myPeerId,
        toName: recipient.meta.name,
        toPeerId: recipient.meta.peerId,
        at: Date.now(),
        qty: count,
        total: gift.price * count,
        // Prova do servidor por destinatário (073): cada evento
        // carrega o event_id da linha DESTE destinatário, e quem
        // recebe exige to_uid no gift_event_verify. Sem o mapa
        // (servidor anterior à 073) só envio para 1 pessoa tem
        // prova certa — multi sem mapa fica sem prova (fail
        // closed; ordem: aplicar a 073 antes deste cliente).
        serverEventId:
          serverProof?.eventIds?.[recipient.meta.uid] ??
          (recipients.length === 1 ? serverProof?.eventId : undefined),
      };
      engine.sendGift(event);
    }
    // Balão flutuante global: só no envio inicial, nunca a cada toque do
    // combo (sem spam). Um anúncio por envio, alvo principal.
    // Sala privada/com senha nunca anuncia para o app inteiro (S3):
    // o balão levaria nomes, fotos e o código da sala para todos.
    if (
      !comboTap &&
      isBigGiftAnnouncement(gift.id, count) &&
      !room.isPrivate && !room.hasPassword &&
      // Oficial fechada nunca anuncia (levaria código/nomes p/ todos).
      (!room.officialKind || room.officialIsOpen === true) &&
      // Com prova do servidor (065), a publicidade da sala é a dele:
      // sala privada/com senha nunca anuncia, mesmo se a tela local
      // estiver desatualizada.
      serverProof?.roomIsPublic !== false &&
      serverProof?.roomHasPassword !== true
    ) {
      announceBigGift({
        // Id do anúncio = evento provado DO destinatário anunciado
        // (quem recebe verifica com to_uid); sem prova (servidor de
        // hoje) segue o id local de sempre.
        id:
          serverProof?.eventIds?.[recipients[0].meta.uid] ??
          (recipients.length === 1 ? serverProof?.eventId : undefined) ??
          randomEventId(),
        fromUid: profile.uid,
        fromName: profile.name,
        fromAvatarUrl: profile.avatarUrl,
        toUid: recipients[0].meta.uid,
        toName: recipients[0].meta.name,
        toAvatarUrl: recipients[0].meta.avatarUrl,
        giftId: gift.id,
        qty: count,
        total: gift.price * count,
        roomCode: room.code,
        roomPublic: true,
        at: Date.now(),
      });
    }
    // Enviou, a loja fecha sozinha (GiftShopSheet) — sempre. Sem
    // vídeo (qualquer preço, Gabriel 2026-12-15): fica só o botão
    // Combo flutuante na sala para mandar vários. Com vídeo: sem
    // combo, vídeo limpo em tela cheia — e um combo anterior sai da
    // frente para nada ficar por cima do vídeo.
    if (!comboTap && !gift.video) {
      setFloatCombo({
        giftId: gift.id,
        qty: count,
        fromBag,
        recipientUids: recipients.map((r) => r.meta.uid),
        count,
        endsAt: Date.now() + COMBO_WINDOW_MS,
      });
    } else if (!comboTap && gift.video) {
      setFloatCombo(null);
    }
    if (!comboTap) {
      // Push para TODOS os destinatários (antes só o primeiro recebia).
      void notifyUsers(recipients.map((r) => r.meta.uid), profile.uid, 'gift', {
        actorName: profile.name,
        giftName: gift.name,
        count,
        roomName: roomState.name,
      });
      const comboHint = gift.video ? '' : ' Toque em Combo para mandar mais.';
      showToast(
        recipients.length > 1
          ? `${gift.name} enviado para ${recipients.length} pessoas!${comboHint}`
          : count > 1
            ? `${count}× ${gift.name} enviado para ${recipients[0].meta.name}!`
            : `${gift.name} enviado para ${recipients[0].meta.name}!${comboHint}`,
        { kind: 'success' },
      );
    }
    if (luckyMilestone > 0) {
      showToast(
        luckyPaid > 0
          ? `Surpresa! Retorno Lucky de +${luckyPaid.toLocaleString('pt-BR')} cristais!`
          : 'Retorno Lucky guardado para amanhã pelo teto diário.',
        { kind: luckyPaid > 0 ? 'success' : 'warning' },
      );
    }
    return true;
  };

  /**
   * Porta única de envio (galeria, aba Presentes e combo flutuante
   * passam por aqui): um envio por vez. Toque repetido enquanto o
   * registro no banco/débito não termina é ignorado (false, sem
   * contar combo); o toque seguinte, já com o anterior concluído,
   * envia normalmente — combo sequencial legítimo preservado.
   */
  const sendGift = async (
    giftId: string,
    qty = 1,
    fromBag = false,
    recipientIds?: string[],
    comboTap = false,
  ): Promise<GiftSendOutcome> => {
    if (giftSendingRef.current) return false;
    giftSendingRef.current = true;
    setGiftSending(true);
    try {
      return await sendGiftLocked(giftId, qty, fromBag, recipientIds, comboTap);
    } finally {
      giftSendingRef.current = false;
      setGiftSending(false);
    }
  };

  /**
   * Recarga gratuita da fase de teste (decisão do Gabriel,
   * 2026-12-16) — MESMO caminho da carteira (WalletPanel.recharge):
   * no modo servidor credita pela fonte provada 'test_recharge'
   * (um nonce por clique, bônus de primeira recarga no banco);
   * soma só local seria fantasma e sumiria na sincronização.
   * Sem servidor (fallback local), credita neste aparelho com o
   * bônus de 20% da primeira, igual à carteira.
   */
  const rechargeInRoom = async (amount: number) => {
    if (rechargeBusyRef.current) return;
    rechargeBusyRef.current = true;
    try {
      const first = !loadWallet().firstRechargeDone;
      // Tentativa não confirmada do MESMO pacote reusa o nonce: o
      // servidor pode ter creditado e a resposta se perdido — com
      // nonce novo creditaria de novo e o texto "nada foi
      // creditado" seria falso (validador lote 2).
      const pending = rechargeNonceRef.current;
      const nonce =
        pending && pending.amount === amount
          ? pending.nonce
          : typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : // UUID v4 manual: o servidor exige 36 chars; nonce
              // curto de reserva matava a recarga em WebView velha.
              'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
                const r = Math.floor(Math.random() * 16);
                return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
              });
      rechargeNonceRef.current = { amount, nonce };
      const credit = await creditProvenSource(
        profile.uid,
        'test_recharge',
        `${amount}:${nonce}`,
      );
      if (credit.status === 'failed') {
        showToast(
          'Não consegui confirmar a recarga — ela pode ter creditado. Confira seu saldo e toque de novo no mesmo pacote: repetir não credita duas vezes.',
          { kind: 'warning' },
        );
        return;
      }
      rechargeNonceRef.current = null;
      if (credit.status === 'server') {
        const w = loadWallet();
        saveWallet({ ...w, crystals: credit.crystals, firstRechargeDone: true });
        onCrystalsChange(credit.crystals);
        setShowRecharge(false);
        showToast(
          first && credit.credited > amount
            ? `Recarga gratuita de teste: +${credit.credited.toLocaleString('pt-BR')} cristais (inclui bônus de primeira recarga)`
            : `Recarga gratuita de teste: +${credit.credited.toLocaleString('pt-BR')} cristais`,
          { kind: 'success' },
        );
        return;
      }
      // Fallback local (servidor nunca visto neste aparelho).
      const bonus = first ? Math.floor(amount * 0.2) : 0;
      const w = loadWallet();
      const next = w.crystals + amount + bonus;
      saveWallet({ ...w, crystals: next, firstRechargeDone: true });
      recordLedger('crystal', amount + bonus, 'Recarga gratuita de teste');
      onCrystalsChange(next);
      setShowRecharge(false);
      showToast(
        first
          ? `Recarga gratuita de teste: +${amount + bonus} cristais (inclui bônus de primeira recarga)`
          : `Recarga gratuita de teste: +${amount} cristais`,
        { kind: 'success' },
      );
    } finally {
      rechargeBusyRef.current = false;
    }
  };

  /* Voltar do celular nas folhas inline da sala (pilha única): fecha a
   * folha do topo e continua na sala; sem folha, o voltar sai da sala
   * (camada da sala no App). Folha de componente (loja, cadeira, DM,
   * perfil...) se registra sozinha. Cinema é modo da sala sincronizado
   * e não empilha: voltar sai da sala. */
  // Pré-carrega os GIFs dos pets ao abrir a grade: o primeiro toque
  // não espera a rede no meio dos 1,8s na cadeira.
  useEffect(() => {
    if (!showEmojiSheet) return;
    for (const def of ALL_PET_GIF_EMOJIS) {
      const img = new Image();
      img.src = `/pet-emojis/${def.file}.svg`;
    }
  }, [showEmojiSheet]);
  useBackClose(showEmojiSheet, () => setShowEmojiSheet(false), BACK_PRIORITY.sheet, 'emojis-sala');
  useBackClose(showFxSettings, () => setShowFxSettings(false), BACK_PRIORITY.sheet, 'efeitos-sala');
  useBackClose(showRoomManage, () => setShowRoomManage(false), BACK_PRIORITY.sheet, 'gerenciar-sala');
  useBackClose(confirmMuteAll, () => setConfirmMuteAll(false), BACK_PRIORITY.modal, 'confirmar-mutar-todos');
  useBackClose(!!confirmBan, () => setConfirmBan(null), BACK_PRIORITY.modal, 'confirmar-banir');
  useBackClose(showLucky, () => setShowLucky(false), BACK_PRIORITY.sheet, 'saco-da-sorte');
  useBackClose(showYoutube, () => setShowYoutube(false), BACK_PRIORITY.sheet, 'cinema-folha');
  useBackClose(showTrumpet, () => setShowTrumpet(false), BACK_PRIORITY.sheet, 'megafone');
  useBackClose(showBullet, () => setShowBullet(false), BACK_PRIORITY.sheet, 'comentario-voador');
  useBackClose(showGamesCard, () => setShowGamesCard(false), BACK_PRIORITY.sheet, 'jogos-sala');
  useBackClose(showActivityDrawer, () => setShowActivityDrawer(false), BACK_PRIORITY.sheet, 'atividades-sala');
  useBackClose(showDomino, () => setShowDomino(false), BACK_PRIORITY.sheet, 'domino');
  useBackClose(showPk, () => setShowPk(false), BACK_PRIORITY.sheet, 'pk');
  useBackClose(showAudience, () => setShowAudience(false), BACK_PRIORITY.sheet, 'plateia');
  useBackClose(
    !!pk?.finished && pkResultDismissed !== pk.id,
    () => { if (pk) setPkResultDismissed(pk.id); },
    BACK_PRIORITY.modal,
    'resultado-pk',
  );
  useBackClose(
    seatInvites.length > 0,
    () => {
      const inv = seatInvites[0];
      if (inv) {
        void seatAction(
          engineRef.current?.declineSeatInvite(inv.id),
          'Você recusou o convite.',
          'Não consegui recusar o convite agora. Tente de novo.',
        );
      }
    },
    BACK_PRIORITY.modal,
    'convite-cadeira',
  );
  // Ludo B: voltar só minimiza para a bolinha (mesa/partida
  // continuam); encerrar é botão em tela do dono, não o voltar.
  useBackClose(
    showGames || Boolean(ludoLobby && !ludoLobbyHidden),
    () => {
      setShowGames(false);
      setLudoLobbyHidden(true);
    },
    BACK_PRIORITY.sheet,
    'ludo',
  );

  if (error) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-paper/10 text-paper">
          <Icon name="close" size={28} />
        </div>
        <h2 className="mt-4 text-xl font-semibold text-paper">Não foi possível entrar na sala</h2>
        <p className="mt-2 max-w-sm text-sm text-faint/70">{error}</p>
        <button
          onClick={onLeave}
          className="mt-6 rounded-full bg-brand px-6 py-3 text-sm font-semibold text-paper active:scale-95"
        >
          Voltar ao lobby
        </button>
      </div>
    );
  }

  // Respiro superior da grade conforme a necessidade: pt-10 só
  // quando a cadeira 0 ocupada veste moldura pintada na geometria
  // da rodada 2 (ornamento vaza até ~34px para cima em 92px:
  // Chamas/Cristal). Cinema não tem cadeira 0 e o card já tem pt-8
  // para mute/selo/ornamento, então pt-2 basta; dono sem moldura
  // pintada precisa cobrir o selo de sala externo (-14px), pt-4; cadeira
  // do dono vazia, só respiro, pt-3. Moldura desconhecida conta
  // como pintada (seguro, sem corte).
  const ownerSeatPeer = stage.find((p) => p.meta.seat === 0);
  const ownerSeatPaintedFrame =
    !!ownerSeatPeer?.meta.frame &&
    !['frame-purple', 'frame-gold', 'frame-hearts', 'frame-rainbow', 'frame-fofo', 'frame-neon-vivo', 'frame-natal', 'frame-oficial'].includes(ownerSeatPeer.meta.frame);
  const seatGridTopPad = cinemaMode ? 'pt-2' : ownerSeatPaintedFrame ? 'pt-10' : ownerSeatPeer ? 'pt-4' : 'pt-3';
  // Quem está no palco fora da grade visível (B4 Cinema 1–4 sem o
  // dono/UID 1/acima da 4; B5 redução de cadeiras com ocupante
  // acima do limite): continua audível pelo HiddenPeerAudio e
  // aparece na faixa "também no palco" — reduzir cadeira ou ligar
  // o Cinema nunca corta o áudio de quem já estava sentado.
  const roomLevel = roomLevelFromTotals(leaderboard.reduce((sum, e) => sum + e.total, 0)).level;
  const visibleSeatNumbers = Array.from({ length: cinemaMode ? 5 : seatCount }, (_, seat) => seat).filter(
    (seat) => !cinemaMode || seat > 0,
  );
  const visibleStagePeerIds = new Set(
    visibleSeatNumbers
      .map((seat) => stage.find((x) => x.meta.seat === seat)?.meta.peerId)
      .filter((id): id is string => Boolean(id)),
  );
  const hiddenStagePeers = stage.filter(
    (x) => x.meta.peerId !== snap?.selfId && !visibleStagePeerIds.has(x.meta.peerId),
  );

  return (
    <div
      className="flex min-h-full flex-col bg-ink"
      style={wallpaperStyle(roomState.coverUrl) ?? { backgroundImage: 'radial-gradient(90px 90px at 18% 12%, rgba(255,255,255,0.10) 98%, transparent), radial-gradient(90px 90px at 42% 12%, rgba(255,255,255,0.08) 98%, transparent), radial-gradient(90px 90px at 66% 12%, rgba(255,255,255,0.08) 98%, transparent), radial-gradient(90px 90px at 88% 12%, rgba(255,255,255,0.10) 98%, transparent), linear-gradient(115deg, #4a3566 0%, #33315e 34%, #1d4e5e 72%, #14665f 100%)' }}
      onPointerDown={() => {
        // qualquer toque na sala serve de gesto para desbloquear o áudio
        unlockFxAudio();
        if (audioBlocked.size > 0) unlockAllAudio();
        else engineRef.current?.unlockAudio();
      }}
    >
      {/* Topo da sala final 96/100 (Gabriel, 30/12): nome + ID à
          esquerda (ID copia no toque), coração/"+ Membro" bem no
          meio, três pontinhos por dentro e engrenagem sempre no
          cantinho extremo. Sem Sair, sem Cinema e sem foguinho no
          topo — sair fica no menu de pontinhos (e no voltar do
          celular), Cinema na fileira inferior, calor no rank. */}
      <header className="sticky top-0 z-30">
        <div className="relative mx-auto flex min-h-[64px] max-w-3xl items-center gap-1.5 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 shrink items-center gap-2">
            <button onClick={() => setShowInfo(true)} data-testid="room-name-info-btn" className="flex min-h-11 max-w-full items-center gap-1 rounded-xl px-1 text-left active:opacity-80" aria-label={`Informações da sala ${roomState.name}`}>
              <span className="block max-w-[7rem] truncate text-xl font-bold leading-tight text-paper">{roomState.name}</span>
              <Icon name="info" size={15} className="shrink-0 text-paper/70" />
            </button>
            <button
              onClick={() => { void copyRoomIdText(roomState.code).then((ok) => showToast(ok ? 'ID da sala copiado' : `Não consegui copiar. ID da sala: ${roomState.code}`, { kind: ok ? 'success' : 'error' })); }}
              className="flex min-h-6 max-w-full items-center gap-1 border-l border-paper/30 pl-2 text-left text-[13px] text-paper/85 active:opacity-80"
              aria-label={`Copiar ID da sala ${roomState.code}`}
              data-testid="room-copy-id-btn"
            >
              <span className="truncate">ID da sala: {roomState.code}</span>
              <Icon name="copy" size={12} className="shrink-0" />
            </button>
          </div>
          {/* Meio do topo: coração -> "+ Membro" -> vazio (membro). */}
          <div className="ml-auto flex shrink-0 items-center justify-center" data-testid="room-heart-slot">
            {(() => {
              const heartState = roomHeartState({ isOwner: isRoomOwner, liked: following });
              if (heartState === 'membro') return null;
              if (heartState === 'curtiu') {
                return (
                  <button
                    onClick={() => setShowMemberFee(true)}
                    className="pointer-events-auto flex min-h-12 shrink-0 items-center gap-1 rounded-full bg-brand px-4 text-sm font-bold text-paper shadow-[0_8px_24px_rgba(124,58,237,0.45)] ring-1 ring-brand active:scale-95"
                    aria-label="Virar membro da sala"
                    data-testid="room-member-btn"
                  >
                    + Membro
                  </button>
                );
              }
              return (
                <button
                  onClick={() => void toggleFollow()}
                  disabled={followBusy}
                  className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-hotrose/25 px-3.5 text-hotrose ring-1 ring-hotrose/30 active:scale-95 disabled:opacity-50"
                  aria-label="Curtir esta sala"
                  data-testid="room-heart-btn"
                >
                  <Icon name="heart" size={18} />
                  <span className="text-sm font-semibold leading-none">Curtir</span>
                </button>
              );
            })()}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <KebabButton
              label="Menu da sala"
              expanded={showKebabMenu}
              controlsId="menu-sala"
              onClick={() => setShowKebabMenu(true)}
              testId="room-kebab-btn"
            />
            {/* Engrenagem sempre no cantinho extremo: configuração
                geral da sala para todos (Gabriel, 30/12) — dono edita
                capa/fundo, tema/assuntos, anúncio e PIN; quem não é
                dono abre efeitos/sons, informações e Sair da sala. */}
            <button
              onClick={() => (isRoomOwner ? setShowRoomSettings(true) : setShowFxSettings(true))}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/45 text-paper ring-1 ring-paper/10 active:scale-90"
              aria-label="Configurações da sala"
              data-testid="room-gear-btn"
            >
              <Icon name="settings" size={20} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-60 pt-4">
        {joining && (
          <div className="flex items-center justify-center gap-3 px-1 py-6" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-14 w-14 animate-pulse rounded-full bg-paper/10" style={{ animationDelay: `${i * 150}ms` }} />
            ))}
          </div>
        )}
        {/* Sala abre direto (fluxo B): sem mensagem de carregando;
            palco, banner e cadeirinhas já nascem na tela. */}

        {/* aviso de áudio bloqueado pelo navegador */}
        {audioBlocked.size > 0 && (
          <button
            onClick={unlockAllAudio}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-medium text-mist ring-1 ring-paper/30 active:scale-[0.99]"
          >
            <Icon name="volume" size={18} />
            O navegador bloqueou o som — toque aqui para ativar o áudio
          </button>
        )}

        {/* palco: 8 poltronas redondas, nome embaixo de cada uma */}
        {cinemaMode && canRoomConfig && (
          <button
            onClick={() => setCinemaCloseConfirm(true)}
            className="fixed left-3 top-1/3 z-40 flex flex-col items-center gap-1 rounded-2xl bg-panel2/95 px-3 py-3 text-paper shadow-xl ring-1 ring-paper/20 active:scale-95"
            aria-label="Fechar Modo Cinema"
          >
            <Icon name="close" size={20} />
            <span className="text-[11px] font-medium leading-tight">Fechar<br />cinema</span>
          </button>
        )}
        {cinemaMode && (
          <div className="mt-4">
            {/* cabeçalho do Cinema igual ao desenho aprovado */}
            <div className="mb-3 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-xl font-semibold text-paper">Cinema • {room.name}</h2>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-medium text-faint">
                  <span className="rounded-md bg-panel px-2 py-0.5 ring-1 ring-[var(--fallou-border)]">ID: {room.code}</span>
                  <span className="flex items-center gap-1">
                    <Icon name="users" size={13} /> {(snap?.peers.length ?? 1).toLocaleString('pt-BR')} assistindo
                  </span>
                </p>
              </div>
              <div className="relative shrink-0">
                <Pet size={56} />
                <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-solargoldsoft to-solargold text-inkdeep shadow-[0_0_14px_rgba(245,158,11,0.55)]">
                  <Icon name="popcorn" size={15} />
                </span>
              </div>
            </div>
          <div className="overflow-hidden rounded-[24px] bg-inkdeep shadow-[0_18px_44px_rgba(0,0,0,0.5),0_0_28px_rgba(124,58,237,0.22)] ring-1 ring-brand/40">
            {cinema ? (
              <CinemaPlayer
                state={cinema}
                onInfo={(info) => {
                  cinemaInfoRef.current = { ...info, videoId: cinema.videoId };
                  setCinemaInfo((cur) => (Math.abs(cur.currentTime - info.currentTime) >= 1 || cur.duration !== info.duration ? info : cur));
                }}
                onEnded={cinemaEnded}
                onError={cinemaPlayerError}
              />
            ) : (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 bg-panel px-6 text-center">
                <Icon name="play" size={44} className="text-paper/80" />
                <p className="text-lg font-semibold text-paper">Cinema</p>
                {canRoomConfig ? (
                  <button onClick={() => setShowYoutube(true)} aria-label="Colocar o primeiro vídeo do YouTube no Cinema" className="min-h-11 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-paper active:scale-95">
                    Colocar vídeo do YouTube
                  </button>
                ) : (
                  <p className="text-sm text-faint/80">Aguardando o dono ou admin colocar o vídeo</p>
                )}
              </div>
            )}
            <div className="px-4 py-3">
              {canRoomConfig && (
                <button
                  onClick={() => setShowYoutube(true)}
                  className="mb-2.5 flex w-full items-center gap-2.5 rounded-2xl bg-panel px-4 py-3 text-left text-sm font-semibold text-faint ring-1 ring-[var(--fallou-border)] active:scale-[0.99]"
                >
                  <Icon name="search" size={17} />
                  Procurar vídeo ou colar link...
                </button>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-xs font-semibold text-mist ring-1 ring-[var(--fallou-border)]">
                  <Icon name="share" size={12} className="text-voicecyan" /> Sincronizado • Todos assistem juntos
                </span>
                {cinema && (
                  <span className="text-xs font-medium text-faint">
                    {formatClock(cinemaInfo.currentTime)}{cinemaInfo.duration > 0 ? ` / ${formatClock(cinemaInfo.duration)}` : ''}
                  </span>
                )}
              </div>
              {cinema && canRoomConfig && (
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    onClick={() => cinemaControl({ playing: !cinema.playing })}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-white active:scale-90"
                    aria-label={cinema.playing ? 'Pausar para todos' : 'Tocar para todos'}
                  >
                    <Icon name={cinema.playing ? 'pause' : 'play'} size={18} />
                  </button>
                  <button onClick={() => cinemaControl({ positionSec: cinemaSeekTarget(cinemaRef.current ?? cinema, -10, cinemaInfo.duration, Date.now()) })} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 py-2 text-xs font-semibold text-paper ring-1 ring-paper/15 active:scale-95" aria-label="Voltar 10 segundos para todos">‹‹ 10s</button>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, Math.floor(cinemaInfo.duration))}
                    value={cinemaScrub ?? Math.min(Math.floor(cinemaInfo.currentTime), Math.max(1, Math.floor(cinemaInfo.duration)))}
                    onChange={(e) => setCinemaScrub(Number(e.target.value))}
                    onPointerUp={commitCinemaScrub}
                    onPointerCancel={() => setCinemaScrub(null)}
                    onBlur={commitCinemaScrub}
                    onKeyUp={commitCinemaScrub}
                    className="min-w-0 flex-1 accent-[#8b5cf6]"
                    aria-label="Posição do vídeo do Cinema para todos"
                  />
                  <button onClick={() => cinemaControl({ positionSec: cinemaSeekTarget(cinemaRef.current ?? cinema, 10, cinemaInfo.duration, Date.now()) })} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 py-2 text-xs font-semibold text-paper ring-1 ring-paper/15 active:scale-95" aria-label="Avançar 10 segundos para todos">10s ››</button>
                  <button
                    onClick={cinemaNext}
                    disabled={cinema.queue.length === 0}
                    className="min-h-11 shrink-0 rounded-full bg-solargold/20 px-3 py-2 text-xs font-semibold text-solargoldsoft ring-1 ring-solargold/40 disabled:opacity-40 active:scale-95"
                  >
                    Próximo
                  </button>
                </div>
              )}
              {cinema && !canRoomConfig && (
                <p className="mt-1.5 text-xs text-faint/70">O dono/admin controla play, pausa e busca — seu vídeo acompanha sozinho.</p>
              )}
              {cinema && cinema.queue.length > 0 && (
                <div className="mt-2.5 space-y-1">
                  <p className="text-xs font-semibold text-mist">A seguir na fila</p>
                  {cinema.queue.map((v, i) => (
                    <div key={`${v.videoId}-${i}`} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2 text-xs text-paper ring-1 ring-paper/10">
                      <span className="font-semibold text-voicecyan">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{v.title}</span>
                      {canRoomConfig && (
                        <button
                          onClick={() => cinemaControl({ queue: cinema.queue.filter((_, qi) => qi !== i) })}
                          aria-label={`Tirar ${v.title} da fila do Cinema`}
                          className="min-h-11 shrink-0 px-2 font-medium text-faint underline"
                        >
                          Tirar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="flex gap-1.5" aria-label="Reações rápidas do cinema">
                  {([['heart', '❤️', 'coração'], ['flame', '🔥', 'fogo'], ['zap', '⚡', 'raio']] as const).map(([icon, emoji, label]) => (
                    <button
                      key={icon}
                      onClick={() => sendReaction(emoji)}
                      className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-hotrose ring-1 ring-paper/15 active:scale-90"
                      aria-label={`Reagir ao filme com ${label}`}
                    >
                      <Icon name={icon} size={16} />
                    </button>
                  ))}
                </div>
                {canRoomConfig && (
                  <button
                    onClick={() => setShowYoutube(true)}
                    aria-label={cinema ? 'Trocar o vídeo do Cinema ou mexer na fila' : 'Colocar um vídeo no Cinema'}
                    className="min-h-11 px-2 text-xs font-medium text-mist underline"
                  >
                    {cinema ? 'Trocar vídeo / fila' : 'Colocar vídeo'}
                  </button>
                )}
              </div>
            </div>
          </div>
          </div>
        )}
        {hiddenStagePeers.map((p) => {
          const setting = audioFor(p.meta.peerId);
          return (
            <HiddenPeerAudio
              key={p.meta.peerId}
              peer={p}
              volume={setting.volume}
              muted={setting.muted}
              onAudioEl={handleAudioEl}
              onAudioBlocked={handleAudioBlocked}
            />
          );
        })}
        {hiddenStagePeers.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Também no palco, fora da grade">
            <span className="text-xs font-medium text-faint/70">Também no palco:</span>
            {hiddenStagePeers.map((p) => (
              <button
                key={p.meta.peerId}
                onClick={() => setSeatSheet({ seat: p.meta.seat, peerId: p.meta.peerId })}
                className="flex min-h-11 items-center gap-1.5 rounded-full bg-panel px-3 py-1.5 text-xs font-semibold text-paper ring-1 ring-paper/15 active:scale-95"
                aria-label={`${p.meta.name} no palco, microfone ${p.meta.micOn ? 'ligado' : 'desligado'} — tocar para ações`}
              >
                <AvatarBadge name={p.meta.name} color={p.meta.color} size={22} fontSize={10} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} ownerUid={p.meta.uid} />
                <span className="max-w-[7rem] truncate">{p.meta.name}</span>
                {(() => {
                  const role = roomRoleFor(p.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView);
                  return role ? <RoomSealBadge role={role} size={14} showLabel={false} /> : null;
                })()}
                <Icon name={p.meta.micOn ? 'mic' : 'micOff'} size={13} className={p.meta.micOn ? 'text-paper' : 'text-red-400'} />
              </button>
            ))}
          </div>
        )}
        {/* Grade da sala (rodada 2, Gabriel 2026-12-16): 3 colunas
            (Cinema 2x2), porque o furo da moldura exatamente na
            borda da foto vaza 9–32px de ornamento por lado e a
            grade de 4 colunas (vão de 11,5px em 390, 8px em 360)
            só comportava isso encolhendo a arte para dentro da
            foto — o que ele reprovou. Foto comum de 74px centrada
            num bloco de 92px (nome mais largo). Conta do passo
            (centro a centro, medido no Chromium): conteúdo da
            grade = vw − 32 (px-4 do main) − 16 (px-2 da grade);
            coluna = (conteúdo − 2×14 de gap-x-3.5)/3, ou seja
            104,7px em 390 e 94,7px em 360; passo = coluna + gap
            = 118,7/108,7px e vão entre fotos de 74px =
            44,7/34,7px — maior que o maior vazamento lateral
            opaco (Ondas de Som, 31,4px em 74px; Pulso 29,9;
            Selo 27,3), com margem de 3,3px em 360. (98,7px, que
            apareceu na validação, é a largura da coluna com o
            gap-x-2 antigo, sem somar o gap: não é o passo.)
            Ornamento de vizinhos largos se cruza no vão, mas a
            ponta opaca não alcança o disco da foto vizinha nem
            em 360. Nas pontas, a Ondas de Som chega a 2,9px da
            borda da tela em 360 (7,9px em 390): cruza a borda do
            painel, sem sair da tela e sem rolagem horizontal.
            Custo: dono+14
            cadeiras viram 5 fileiras em vez de 4 e o palco fica
            mais longo (gap-y-8 cobre o vazamento de cima, até
            ~27px; nome a mt-4 da foto). Respiro superior
            condicional (seatGridTopPad): pt-10 só com moldura
            pintada na cadeira 0; Cinema pt-2 (card pt-8 cobre
            mute/selo/ornamento); dono sem pintada pt-4; vazio
            pt-3. relative z-0 cria o stacking context da grade:
            mute/selo z-30 ficam dentro dela e nunca passam sobre
            o header sticky (também z-30) ao rolar. Sem overflow-x
            clip de propósito: o vazamento lateral cabe nas margens
            (px-2 da grade + px-4 do main) sem rolar a tela em
            360/390, e clip amputaria o ornamento das pontas. */}
        <div className={`relative z-0 mt-4 grid gap-y-8 rounded-[28px] px-3 ${seatGridTopPad} ring-1 ${cinemaMode ? 'grid-cols-2 gap-x-3 pb-4 bg-transparent ring-transparent' : 'grid-cols-4 gap-x-1 gap-y-7 pb-6 bg-black/45 shadow-[0_18px_44px_rgba(0,0,0,0.35)] backdrop-blur-md ring-white/10'}`}>
          {/* seatCount é o TOTAL de cadeiras (4/8/12/15): dono no índice
              0 e as demais em 1..seatCount-1 (máx. 14). Antes era
              seatCount+1 e desenhava uma cadeira a mais (ex.: índice 15
              na sala de 15), que o motor/banco não aceitam. */}
          {Array.from({ length: cinemaMode ? 5 : seatCount }, (_, seat) => seat).filter((seat) => !cinemaMode || seat > 0).map((seat) => {
            const p = stage.find((x) => x.meta.seat === seat);
            const locked = lockedSeats.includes(seat);
            // Cadeira 0 é posição, não prova de posse: só rotula
            // Dono(a) quem é o dono conhecido da sala.
            const seatOccupantIsOwner =
              !!p &&
              ((!!roomState.hostUid && p.meta.uid === roomState.hostUid) ||
                (isRoomOwner && p.meta.peerId === snap?.selfId)
                || (isOfficialRoomView && isOfficialRoomOwner(p.meta.uid)));
            if (p) {
              const setting = audioFor(p.meta.peerId);
              return (
                <div
                  key={seat}
                  className={cinemaMode ? 'relative flex w-full flex-col items-center rounded-[20px] bg-white/[0.05] px-2 pb-3 pt-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_rgba(0,0,0,0.35)] ring-1 ring-white/10' : 'relative mx-auto flex w-[64px] max-w-full flex-col items-center'}
                  ref={(el) => {
                    seatElsRef.current[seat] = el;
                  }}
                >
                  {seat === 0 && seatOccupantIsOwner && (
                    <>
                      {/* Selo de sala do dono (substitui a coroa):
                          fora da foto, acima da moldura (z-30), sem
                          roubar toque. É o único selo de sala dele
                          nesta cadeira — junto ao nome fica só o
                          selo de cargo, se houver. */}
                      <span className="pointer-events-none absolute -top-3.5 left-1/2 z-30 flex -translate-x-1/2 items-center justify-center rounded-full bg-inkdeep/85 p-0.5 shadow-[0_0_16px_rgba(245,158,11,0.45)] ring-2 ring-inkdeep">
                        <RoomSealBadge role="owner" size={20} showLabel={false} />
                      </span>
                    </>
                  )}
                  {/* Foto da cadeira comum de 74px centrada no bloco
                      de 92px (o bloco largo é para o nome; quem
                      recebe toque é o botão da foto, 74px). Dono
                      92px. Cinema no MESMO diâmetro da comum (74px,
                      .cinema-seat-photo) centrada no card 2x2, com
                      pt-8 para o ornamento de cima (até ~27px) e o
                      mute ficarem dentro do card. */}
                  <div className={cinemaMode && seat !== 0 ? 'cinema-seat-photo relative mx-auto shrink-0' : 'relative w-[64px] shrink-0'}>
                  <VideoTile
                    peer={p}
                    isSelf={p.meta.peerId === snap?.selfId}
                    volume={setting.volume}
                    muted={setting.muted}
                    onSelect={() => {
                      // Tocar numa cadeira abre a folha de ações da cadeira.
                      setSeatSheet({ seat, peerId: p.meta.peerId });
                    }}
                    onAudioEl={handleAudioEl}
                    onAudioBlocked={handleAudioBlocked}
                    seatEmoji={seatEmojis[p.meta.peerId] ?? null}
                  />
                    <span aria-hidden="true" className="pointer-events-none absolute -right-1 top-0 z-30 flex h-5 min-w-5 items-center justify-center rounded-full bg-inkdeep/90 px-1 text-[10px] font-bold text-paper ring-1 ring-paper/25">
                      {seatDisplayNumber(seat)}
                    </span>
                  </div>
                  {/* Nome acima do ornamento da moldura (z-20) com
                      fundo legível, a mt-4 da foto: o ornamento de
                      baixo vaza 13–25px e a ponta central das mais
                      largas (Selo/Cristal) passa atrás da pill, sem
                      cobrir o texto. Pill de 102px (inner 98px;
                      vizinhas ficam a 6,7px uma da outra em 360,
                      passo de 108,7px): nome comum a 11,5px e
                      nome com mais de 16 caracteres a 10px, para
                      os 20 caracteres do cadastro caberem em até
                      2 linhas sem truncar no line-clamp-2 —
                      inclusive "Wagner Wenceslau Www" (93,1px a
                      10px na primeira linha), nome sem espaços e
                      20 letras largas (10 W = 95,3px a 10px).
                      Altura reservada de 2 linhas (min-h-[30px])
                      para a fileira alinhar; selos Admin/Dono em
                      linha centrada abaixo, sem espremer o nome.
                      No Cinema a pill é limitada a 112px para não
                      esticar pelo card inteiro. */}
                  <span className={`relative z-20 mt-4 flex flex-col items-center justify-center gap-y-0.5 rounded-2xl bg-inkdeep/70 px-0.5 py-1 text-center font-semibold text-paper ${p.meta.name.length > 16 ? 'text-[10px] leading-[13px]' : 'text-[11.5px] leading-[15px]'} ${cinemaMode && seat !== 0 ? 'w-full max-w-[112px]' : 'w-[78px]'}`}>
                    <span className="flex min-h-[30px] w-full items-center justify-center">
                      <span className="min-w-0 break-words [overflow-wrap:anywhere] line-clamp-2">{p.meta.name}</span>
                    </span>
                    {(() => {
                      const role = roomRoleFor(p.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView);
                      // Cadeira 0 do dono: o selo de sala já está no
                      // topo da cadeira; aqui só o cargo (sem repetir).
                      const showRoomSeal = role && !(seat === 0 && seatOccupantIsOwner);
                      if (!canonicalStaffUid(p.meta.uid) && !showRoomSeal) return null;
                      return (
                        <span className="flex max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5">
                          <AdminBadges uid={canonicalStaffUid(p.meta.uid)} size={14} />
                          {showRoomSeal && <RoomRoleSeal role={role} />}
                        </span>
                      );
                    })()}
                  </span>
                </div>
              );
            }
            return (
              <div key={seat} className={cinemaMode ? 'relative flex w-full flex-col items-center rounded-[20px] bg-white/[0.05] px-2 pb-3 pt-8 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_rgba(0,0,0,0.35)] ring-1 ring-white/10' : 'relative mx-auto flex w-[64px] max-w-full flex-col items-center'}>
                <button
                  onClick={() => {
                    // Tocar numa cadeira vazia abre a folha de ações da cadeira.
                    setSeatSheet({ seat, peerId: null });
                  }}
                  className={`relative flex aspect-square items-center justify-center rounded-full border-2 border-dashed transition active:scale-95 ${cinemaMode && seat !== 0 ? 'cinema-seat-photo mx-auto shrink-0' : 'w-[64px] shrink-0'} ${
                    locked
                      ? 'border-paper/15 bg-black/30 text-faint/50'
                      : 'border-white/35 bg-transparent text-[#c4b5fd]'
                  }`}
                  aria-label={locked ? `Assento Nº${seatDisplayNumber(seat)} trancado` : seat === 0 ? 'Assento Nº1 do dono — tocar para ações' : `Assento Nº${seatDisplayNumber(seat)} livre — tocar para sentar`}
                >
                  {locked ? <Icon name="lock" size={24} /> : <Icon name="armchair" size={34} className="text-[#a78bfa] drop-shadow-[0_4px_10px_rgba(124,58,237,0.55)]" />}
                  <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1 z-30 -translate-x-1/2 text-[13px] font-semibold text-paper/90">
                    {seatDisplayNumber(seat)}
                  </span>
                </button>
                <span className={`mt-2.5 flex min-h-[38px] w-full flex-col items-center justify-start text-center text-[13px] leading-tight ${seat === 0 ? 'font-semibold text-paper' : 'font-medium text-faint/80'}`}>
                  {seat === 0 ? 'Dono' : locked ? 'Trancada' : 'Sentar'}
                </span>
              </div>
            );
          })}
        </div>

        {/* Ludo em JANELA POP-UP na frente da sala (Gabriel,
            2026-12-23): não fica embaixo da sala. Minimizar/fechar
            volta pra sala e a bolinha reabre; a sala não desmonta,
            então voz e chat continuam. Quem não joga assiste pela
            bolinha AO VIVO quando quiser. */}
        {(() => {
          const playerInfo: Record<string, LudoPlayerInfo> = {};
          for (const peer of peers) {
            playerInfo[peer.meta.uid] = {
              name: peer.meta.name,
              avatarUrl: peer.meta.avatarUrl,
              color: peer.meta.color,
              speaking: peer.speaking,
              micOn: peer.meta.uid === profile.uid ? micOn : peer.meta.micOn,
              muted: mutedUids.includes(peer.meta.uid),
              // Moldura real equipada (AvatarBadge na cadeirinha).
              frameId: peer.meta.frame,
              uid: peer.meta.uid,
            };
          }
          const iPlayLudo = Boolean(ludo?.players.some((pl) => pl.uid === profile.uid && !pl.bot));
          if (ludoLobby && !ludoLobbyHidden) {
            const lobbyMine = ludoLobby.hostUid === profile.uid;
            return (
              <GamePopup
                title="Ludo em duplas"
                subtitle="Janela na frente da sala · mic e chat livres"
                onMinimize={() => setLudoLobbyHidden(true)}
                onClose={() => setLudoLobbyHidden(true)}
              >
                <LudoLobbyView
                  compact
                  lobby={ludoLobby}
                  myUid={profile.uid}
                  isHost={lobbyMine}
                  roomName={roomState.name}
                  roomCode={roomState.code}
                  coverUrl={roomState.coverUrl}
                  peopleAbove={peers
                    .filter((x) => x.meta.uid !== profile.uid && lobbySeatOf(ludoLobby, x.meta.uid) === -1)
                    .map((x) => ({ uid: x.meta.uid, name: x.meta.name }))}
                  playerInfo={playerInfo}
                  onSit={(seat) => {
                    if (lobbyMine) applyLobby(lobbySit(ludoLobby, profile.uid, profile.name, seat));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-sit', uid: profile.uid, seat });
                  }}
                  onLeaveSeat={() => {
                    if (lobbyMine) applyLobby(lobbyLeave(ludoLobby, profile.uid));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-leave', uid: profile.uid });
                  }}
                  onInvite={(uid) => {
                    if (!lobbyMine) return;
                    applyLobby(lobbyInvite(ludoLobby, profile.uid, uid));
                    engineRef.current?.sendCustom({ kind: 'ludo-lobby-invite', uid });
                  }}
                  onAccept={() => {
                    if (lobbyMine) applyLobby(lobbyAccept(ludoLobby, profile.uid, profile.name));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-accept', uid: profile.uid });
                  }}
                  onDecline={() => {
                    if (lobbyMine) applyLobby(lobbyDecline(ludoLobby, profile.uid));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-decline', uid: profile.uid });
                  }}
                  onWant={() => {
                    if (lobbyMine) applyLobby(lobbyWant(ludoLobby, profile.uid));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-want', uid: profile.uid });
                  }}
                  onUnwant={() => {
                    if (lobbyMine) applyLobby(lobbyUnwant(ludoLobby, profile.uid));
                    else engineRef.current?.sendCustom({ kind: 'ludo-lobby-unwant', uid: profile.uid });
                  }}
                  onCancel={cancelLudoLobby}
                  onMinimize={() => setLudoLobbyHidden(true)}
                  botOffer={botOffer && (botOffer.phase === 'waiting' || botOffer.phase === 'offer')
                    ? { phase: botOffer.phase, secondsLeft: botOffer.secondsLeft, emptyCount: botOffer.emptyCount }
                    : null}
                  onAcceptBots={acceptLudoBots}
                  onDeclineBots={declineLudoBots}
                />
              </GamePopup>
            );
          }
          if (ludo && showGames) {
            return (
              <GamePopup
                title="Ludo em duplas"
                subtitle="Janela na frente da sala · mic e chat livres"
                onMinimize={() => setShowGames(false)}
                onClose={() => setShowGames(false)}
              >
                <RoomLudo
                  compact
                  inPopup
                  diceSource="local"
                  state={ludo}
                  myUid={profile.uid}
                  isHost={isHost}
                  canManage={isHost || ludoAuthorityMine(ludo)}
                  turnLeft={ludoTurnLeft}
                  spectator={!iPlayLudo}
                  playerInfo={playerInfo}
                  micOn={micOn}
                  onStart={() => { setShowGames(false); openLudoLobby(); }}
                  onRoll={() => {
                    if (ludoAuthorityMine(ludo)) rollLudoAsAuthority();
                    else engineRef.current?.sendCustom({ kind: 'ludo-roll', uid: profile.uid });
                  }}
                  onMove={(token) => {
                    if (ludoAuthorityMine(ludo)) broadcastLudo(ludoMove(ludo, token));
                    else engineRef.current?.sendCustom({ kind: 'ludo-move', uid: profile.uid, token });
                  }}
                  onClose={() => setShowGames(false)}
                  onEnd={() => {
                    const cur = ludoRef.current;
                    if (!cur || cur.finished || cur.winner !== null) return;
                    if (isHost || ludoAuthorityMine(cur)) {
                      const done = finishLudo(cur, 'a partida foi encerrada pelo dono da sala.');
                      broadcastLudo(done);
                      showToast(done.log, { kind: 'info' });
                    }
                  }}
                  onQuit={() => {
                    if (ludoAuthorityMine(ludo)) broadcastLudo(ludoQuit(ludo, profile.uid));
                    else engineRef.current?.sendCustom({ kind: 'ludo-quit', uid: profile.uid });
                  }}
                  onToggleMic={toggleMic}
                  onEmoji={() => setShowEmojiSheet((v) => !v)}
                />
              </GamePopup>
            );
          }
          return null;
        })()}

        {/* Quem assiste (final 96/100): faixa sem texto, só as
            fotinhas reais de quem está assistindo (5 + "+N"), e à
            direita online/membros clicáveis. Tocar numa fotinha
            abre o perfil; "+N"/online abrem quem está online;
            membros abre a lista de membros. */}
        <div className="mt-3 flex items-center gap-2 rounded-full bg-black/50 py-1.5 pl-2 pr-2 shadow-[0_12px_30px_rgba(0,0,0,0.30)] backdrop-blur-md ring-1 ring-white/10" data-testid="room-audience-strip">
          <div className="flex min-w-0 flex-1 items-center py-0.5" aria-label={`${audienceShown.length} assistindo`}>
            {(() => {
              const strip = audienceStrip(audienceShown, 5);
              return (
                <>
                  {strip.visible.map((p, i) => {
                    const justArrived = (recentArrivals[p.meta.uid] ?? 0) > Date.now();
                    return (
                      <button
                        key={p.meta.peerId}
                        ref={(el) => { peerElsRef.current[p.meta.peerId] = el; }}
                        onClick={() => setProfilePeer({ uid: p.meta.uid, name: p.meta.name, color: p.meta.color, avatarUrl: p.meta.avatarUrl })}
                        className={`relative flex min-h-11 min-w-11 shrink-0 items-center justify-center active:scale-90 ${i > 0 ? '-ml-3' : ''}`}
                        style={{ zIndex: i + 1 }}
                        aria-label={justArrived ? `${p.meta.name} acabou de chegar — ver perfil` : `Ver perfil de ${p.meta.name}`}
                      >
                        {justArrived && (
                          <span aria-hidden="true" className="pointer-events-none absolute inset-0 animate-pulse rounded-full ring-2 ring-neonemerald shadow-[0_0_14px_rgba(16,185,129,0.75)]" />
                        )}
                        <span className="rounded-full ring-2 ring-ink">
                          <AvatarBadge name={p.meta.name} color={p.meta.color} size={38} fontSize={15} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} ownerUid={p.meta.uid} />
                        </span>
                        <span aria-hidden="true" className="fallou-online-dot absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-neonemerald" />
                      </button>
                    );
                  })}
                  {strip.overflow > 0 && (
                    <button
                      onClick={() => { setAudienceTab('online'); setShowAudience(true); }}
                      className="relative -ml-3 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-panel px-2 text-sm font-bold text-paper ring-2 ring-ink active:scale-95"
                      style={{ zIndex: strip.visible.length + 1 }}
                      aria-label={`Mais ${strip.overflow} assistindo — ver quem está online`}
                      data-testid="room-audience-overflow"
                    >
                      +{strip.overflow}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
          <button onClick={() => { setAudienceTab('online'); setShowAudience(true); }} className="flex min-h-11 shrink-0 items-center justify-center rounded-full bg-black/45 px-3.5 text-sm font-semibold text-neonemerald active:scale-95" aria-label={`Quem está online: ${peers.length}`}>
            {peers.length} online
          </button>
          <button onClick={() => { setAudienceTab('membros'); setShowAudience(true); }} className="flex min-h-11 shrink-0 items-center justify-center rounded-full px-3.5 text-sm font-semibold text-amber-300 ring-2 ring-amber-400/70 active:scale-95" aria-label="Membros da sala">
            {new Set([...members.map((m) => m.uid), room.hostUid, ...peers.map((p) => p.meta.uid)]).size} membros
          </button>
        </div>

        {/* pedidos para subir no palco (só o host vê) */}
        {isRoomAdmin && seatRequests.length > 0 && (
          <div className="mt-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/15">
            <p className="flex items-center gap-2 text-sm font-medium text-paper">
              <Icon name="users" size={16} />
              Pedidos para subir ({seatRequests.length})
            </p>
            <div className="mt-2 space-y-2">
              {seatRequests.map((r) => (
                <div key={r.uid} className="flex items-center gap-3">
                  <AvatarBadge
                    name={r.name}
                    color={r.color}
                    size={32}
                    fontSize={14}
                    imageUrl={r.avatarUrl}
                  />
                  <span className="flex-1 truncate text-sm font-bold text-paper">{r.name}</span>
                  <button
                    onClick={() => void seatAction(engineRef.current?.approveSeat(r.uid), `${r.name} subiu no palco`, `Não consegui aprovar ${r.name} agora. Tente de novo.`)}
                    className="rounded-full bg-brand px-4 py-2 text-xs font-semibold text-paper active:scale-95"
                  >
                    Aprovar
                  </button>
                  {!isAppOwner(r.uid) && (
                  <button
                    onClick={() => void seatAction(engineRef.current?.rejectSeat(r.uid), `Pedido de ${r.name} recusado`, `Não consegui recusar o pedido de ${r.name} agora. Tente de novo.`)}
                    className="rounded-full bg-paper/10 px-4 py-2 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                  >
                    Recusar
                  </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* convite do host para a cadeira — eu decido aceitar ou recusar */}
        {seatInvites.length > 0 && (
          <div className="fixed inset-0 z-[90] flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center" role="dialog" aria-label="Convite para a cadeira">
            <div className="max-h-[88dvh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
                <Icon name="mic" size={20} />
                Convite para a cadeira
              </h3>
              <div className="mt-3 space-y-3">
                {seatInvites.map((inv) => (
                  <div key={inv.id} className="rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
                    <div className="flex items-center gap-3">
                      {(() => {
                        const inviter = peers.find((x) => x.meta.uid === inv.fromUid);
                        return (
                          <AvatarBadge
                            name={inv.fromName}
                            color={inviter?.meta.color ?? '#8b5cf6'}
                            size={44}
                            fontSize={18}
                            imageUrl={inviter?.meta.avatarUrl}
                          />
                        );
                      })()}
                    <p className="text-sm leading-relaxed text-paper">
                      <span className="font-bold">{inv.fromName}</span> te convidou para subir{' '}
                      {inv.seat !== null ? (
                        <>
                          na cadeira <span className="font-medium">Nº{inv.seat}</span>
                        </>
                      ) : (
                        'no palco'
                      )}
                      . Você decide se quer subir ou não.
                    </p>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button
                        onClick={async () => {
                          await seatAction(
                            engineRef.current?.acceptSeatInvite(inv.id),
                            'Você subiu no palco!',
                            'Não foi possível subir no palco. Tente de novo.',
                          );
                          // Sem chute otimista: snapshot selfMeta.micOn sincroniza com motor.
                        }}
                        className="flex-1 rounded-xl bg-brand py-3 text-sm font-semibold text-paper active:scale-95"
                      >
                        Aceitar e subir
                      </button>
                      <button
                        onClick={() => void seatAction(
                          engineRef.current?.declineSeatInvite(inv.id),
                          'Você recusou o convite.',
                          'Não consegui recusar o convite agora. Tente de novo.',
                        )}
                        className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95"
                      >
                        Recusar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-center text-xs text-faint/50">
                Ao aceitar, seu microfone é ligado e você sobe no palco.
              </p>
            </div>
          </div>
        )}

        {room.officialKind === 'support' && room.officialIsOpen && (
          <OfficialRooms profile={profile} onJoinRoom={onJoinRoom} />
        )}

        {/* anúncio da sala (palavras do host) */}
        {roomState.announcement && announcementVisible && (
          <div className="mt-4 flex items-center gap-2 overflow-hidden rounded-full bg-inkdeep/70 py-2 pl-3 ring-1 ring-paper/10">
            <Icon name="volume" size={15} className="shrink-0 text-goldmist" />
            <div className="min-w-0 flex-1 overflow-hidden">
              <p className="room-marquee flex w-max whitespace-nowrap text-sm text-mist">
                <span className="pr-16">{roomState.announcement}</span>
                <span className="pr-16" aria-hidden="true">{roomState.announcement}</span>
              </p>
            </div>
          </div>
        )}

        {pk && !pk.finished && (
          <div className={`mt-2 rounded-[20px] px-4 py-3 ring-1 ${pkLucky ? 'pk-lucky-glow bg-gradient-to-r from-solargold/25 via-panel to-hotrose/25 ring-solargold/60' : 'bg-panel ring-brand/40'}`}>
            <p className="flex flex-wrap items-center gap-2 text-sm font-black text-paper">
              <span className="rounded-full bg-gradient-to-r from-brand to-hotrose px-2.5 py-0.5 text-xs font-black italic text-white">PK</span>
              {formatClock(pkLeft)}
              {pkLucky ? (
                <span className="pk-lucky-pulse rounded-full bg-solargold px-2.5 py-0.5 text-xs font-black text-inkdeep">
                  MOMENTO DE SORTE — pontos em dobro!
                </span>
              ) : pkLuckyIn > 0 ? (
                <span className="rounded-full bg-paper/10 px-2.5 py-0.5 text-xs font-bold text-solargoldsoft ring-1 ring-solargold/40">
                  Momento de sorte em {formatClock(pkLuckyIn)} (x2)
                </span>
              ) : null}
              {canRoomConfig && (
                <button onClick={endPkNow} className="ml-auto text-xs font-medium text-mist underline">Encerrar</button>
              )}
            </p>
            <div className="mt-2.5 flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-black text-voicecyan">
                {pk.teamA.name}: {pk.scoreA.toLocaleString('pt-BR')}
              </span>
              <span className="shrink-0 text-xs font-black italic text-faint">VS</span>
              <span className="min-w-0 truncate text-right font-black text-hotrose">
                {pk.teamB.name}: {pk.scoreB.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="relative mt-2 flex h-4 overflow-hidden rounded-full bg-inkdeep ring-1 ring-paper/15" aria-label="Cabo de guerra do PK">
              <span
                className="bg-gradient-to-r from-voicecyan to-brand transition-[background-color,border-color,color,opacity,transform] duration-700"
                style={{ width: `${pk.scoreA + pk.scoreB === 0 ? 50 : Math.round((pk.scoreA / (pk.scoreA + pk.scoreB)) * 100)}%` }}
              />
              <span className="flex-1 bg-gradient-to-r from-hotrose to-hotrosedeep transition-[background-color,border-color,color,opacity,transform] duration-700" />
              <span className="absolute left-1/2 top-1/2 h-5 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" />
            </div>
            <p className="mt-1.5 text-xs text-faint/70">
              Presente para {pk.teamA.name} pontua para o time dele; para {pk.teamB.name}, para o dela.
              {pk.punishment ? ` Quem perder: ${pk.punishment}.` : ''}
            </p>
            {pk.contributors.length > 0 && (
              <p className="mt-1 truncate text-xs text-mist">
                Top: {pk.contributors.slice(0, 3).map((c) => `${c.name} (${c.points.toLocaleString('pt-BR')})`).join(' • ')}
              </p>
            )}
          </div>
        )}
        {pk?.finished && pkResultDismissed !== pk.id && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-inkdeep/80 p-4">
            <div className="w-full max-w-md animate-pop-in rounded-3xl bg-panel2 p-6 text-center ring-1 ring-solargold/50">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b from-solargoldsoft to-solargold text-inkdeep shadow-[0_0_28px_rgba(245,158,11,0.55)]">
                <Icon name="crown" size={28} />
              </span>
              <h3 className="mt-3 text-xl font-black text-paper">
                {pk.winner === 'draw' ? 'PK terminou em empate!' : `${pk.winner === 'a' ? pk.teamA.name : pk.teamB.name} venceu o PK!`}
              </h3>
              <p className="mt-2 text-sm font-medium text-mist">
                <span className="text-voicecyan">{pk.teamA.name}: {pk.scoreA.toLocaleString('pt-BR')}</span>
                {' x '}
                <span className="text-hotrose">{pk.teamB.name}: {pk.scoreB.toLocaleString('pt-BR')}</span>
              </p>
              {pk.winner !== 'draw' && pk.punishment && (
                <p className="mt-3 rounded-2xl bg-hotrose/15 px-4 py-3 text-sm font-bold text-paper ring-1 ring-hotrose/40">
                  Punição de {pk.winner === 'a' ? pk.teamB.name : pk.teamA.name}: {pk.punishment}
                </p>
              )}
              {pk.contributors.length > 0 && (
                <div className="mt-4 grid grid-cols-2 gap-3 text-left">
                  {(['a', 'b'] as const).map((team) => (
                    <div key={team} className="rounded-2xl bg-panel px-3 py-2.5 ring-1 ring-paper/10">
                      <p className={`text-xs font-black ${team === 'a' ? 'text-voicecyan' : 'text-hotrose'}`}>
                        Top do time {team === 'a' ? pk.teamA.name : pk.teamB.name}
                      </p>
                      {pk.contributors.filter((c) => c.team === team).slice(0, 3).map((c, i) => (
                        <p key={c.uid} className="mt-1 flex justify-between gap-2 text-xs text-paper">
                          <span className="truncate">{i + 1}. {c.name}</span>
                          <b>{c.points.toLocaleString('pt-BR')}</b>
                        </p>
                      ))}
                      {pk.contributors.filter((c) => c.team === team).length === 0 && (
                        <p className="mt-1 text-xs text-faint/60">Ninguém pontuou</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <button
                onClick={() => { setPkResultDismissed(pk.id); if (pkAuthorityRef.current === pk.id) clearPk(); }}
                className="mt-5 w-full rounded-2xl bg-brand py-3 text-sm font-semibold text-white active:scale-95"
              >
                Fechar resultado
              </button>
            </div>
          </div>
        )}

        {/* abas: chat / presentes (o rank saiu daqui — agora é o calor no topo) */}
        <div className="mt-4 rounded-[24px] bg-black/45 px-4 pb-2 shadow-[0_18px_44px_rgba(0,0,0,0.32)] backdrop-blur-md ring-1 ring-white/10">
          <div className="flex border-b border-paper/10">
            {(
              [
                ['chat', 'Chat da sala', 'chat'],
                ['gifts', 'Presentes', 'gift'],
              ] as [Tab, string, 'chat' | 'gift'][]
            ).map(([key, label, icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex min-h-11 flex-1 items-center justify-center gap-2 border-b-2 py-3.5 text-base font-medium ${
                  tab === key ? 'border-paper text-paper' : 'border-transparent text-faint/60'
                }`}
              >
                <Icon name={icon} size={16} />
                {label}
              </button>
            ))}
          </div>

          {tab === 'chat' && (
            <div className="flex h-64 flex-col">
              <div className="flex-1 overflow-y-auto py-3">
                {chat.length === 0 && (
                  <p className="py-10 text-center text-[15px] text-faint/70">
                    Ninguém falou nada ainda. Diga oi!
                  </p>
                )}
                {chat.map((m) => {
                  if (m.system) {
                    return (
                      <p key={m.id} className="py-1 text-center">
                        <span className="inline-block rounded-full bg-inkdeep/70 px-3 py-1 text-xs text-mist/80 ring-1 ring-paper/10">
                          {m.text}
                        </span>
                      </p>
                    );
                  }
                  // Balão ao vivo de quem falou: mensagem sem balão próprio
                  // (enviada antes de vestir, ou por um caminho que não levou
                  // o balão) usa o balão que a pessoa está vestindo agora —
                  // o mesmo que o wire já faz ao receber.
                  const bubble =
                    m.bubble ?? peers.find((p) => p.meta.uid === m.uid)?.meta.bubble;
                  const sender = peers.find((p) => p.meta.uid === m.uid);
                  return (
                    <div key={m.id} className="flex items-start gap-2 py-1 text-sm leading-snug">
                      <AvatarBadge
                        name={m.from}
                        color={safeColor(m.color)}
                        size={28}
                        fontSize={12}
                        imageUrl={sender?.meta.avatarUrl}
                        frameId={sender?.meta.frame}
                        ownerUid={sender?.meta.uid}
                      />
                      <div className="min-w-0 break-words rounded-2xl rounded-tl-md bg-inkdeep/70 px-3 py-1.5 ring-1 ring-paper/10 [overflow-wrap:anywhere]">
                      {(() => {
                        const role = roomRoleFor(m.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView);
                        return role ? <span className="mr-1.5 inline-flex align-middle"><RoomRoleSeal role={role} /></span> : null;
                      })()}
                      <span style={{ color: safeColor(m.color) }} className="font-bold">
                        {displayName(m.uid ?? '', m.from)}{' '}
                        <AdminBadges uid={canonicalStaffUid(m.uid)} size={13} />
                        {m.level ? ` • Nv.${m.level}` : ''}:
                      </span>{' '}
                      {m.audioUrl ? (
                        <span className="mt-0.5 block">
                          <VoicePlayer url={m.audioUrl} duration={m.audioDuration} />
                        </span>
                      ) : bubbleClassFor(bubble) || bubbleStyleFor(bubble) ? (
                        <span
                          className={`inline-block rounded-xl px-2.5 py-1 ${bubbleClassFor(bubble)}`}
                          style={bubbleStyleFor(bubble)}
                        >
                          {m.text}
                        </span>
                      ) : (
                        <span className="text-paper">{m.text}</span>
                      )}
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="py-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-faint/70">
                Presente para:
                {targetPeer && (
                  <span className="flex items-center gap-2 font-bold text-paper">
                    <AvatarBadge name={targetPeer.meta.name} color={targetPeer.meta.color} size={24} fontSize={11} imageUrl={targetPeer.meta.avatarUrl} frameId={targetPeer.meta.frame} ownerUid={targetPeer.meta.uid} />
                    {targetPeer.meta.name}
                  </span>
                )}
                <span>— toque num participante da sala para trocar o destino.</span>
              </p>
              <div className="mt-3 grid grid-cols-5 gap-2">
                {[...GIFT_CATALOG].sort((a, b) => a.price - b.price).map((g) => {
                  const isLocked = isGiftLocked(g, giftWealthLevel);
                  return (
                  <button
                    key={g.id}
                    onClick={() => setSelectedGiftId(g.id)}
                    disabled={!targetPeer || giftSending}
                    className={`flex flex-col items-center overflow-hidden rounded-xl bg-ink pb-2 transition active:scale-90 disabled:opacity-40 ${selectedGiftId === g.id ? 'ring-2 ring-violet-400' : 'ring-1 ring-paper/10'}`}
                  >
                    <span className="gift-pedestal relative flex h-16 w-full items-center justify-center overflow-hidden">
                      {GIFT_ART[g.id] ? (
                        <img
                          src={GIFT_ART[g.id]}
                          alt={g.name}
                          loading="lazy"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          className={`gift-art-dissolve h-16 w-16 object-contain ${isLocked ? 'opacity-55' : ''}`}
                        />
                      ) : (
                        <GiftIcon icon={g.icon} color={g.color} size={44} />
                      )}
                    </span>
                    <span className="mt-1.5 text-[11px] font-semibold text-paper">{g.name}</span>
                    <span className="flex items-center gap-1 text-[11px] font-medium text-mist">
                      {isLocked ? (
                        <>
                          <Icon name="lock" size={10} className="text-cyan-300" /> Aristocracia Lv.{giftLockLevel(g)}+
                        </>
                      ) : (
                        <>
                          <CurrencyIcon kind="crystal" size={13} />
                          {g.price.toLocaleString('pt-BR')}
                        </>
                      )}
                    </span>
                  </button>
                  );
                })}
              </div>
              {selectedGiftId && (
                <button
                  type="button"
                  disabled={!targetPeer || giftSending}
                  onClick={() => void sendGift(selectedGiftId)}
                  className="mt-3 w-full rounded-2xl bg-violet-500 py-3 text-sm font-bold text-white transition active:scale-[0.98] disabled:opacity-40"
                >
                  Enviar {GIFT_CATALOG.find((g) => g.id === selectedGiftId)?.name} para {targetPeer?.meta.name ?? 'quem você escolher'}
                </button>
              )}
              <p className="mt-3 text-xs leading-relaxed text-faint/50">
                Toque num presente para selecionar e depois em Enviar — nada é gasto no toque de seleção.
                Ao enviar, ele voa até quem recebeu, presente grande abre a animação em
                tela cheia para todo mundo na sala e conta no ranking. Presente custa
                cristal.
              </p>
            </div>
          )}
        </div>
        {/* Espaço extra com o cartão de combo aberto: a última
            mensagem rola para cima do cartão, sem ficar tampada. */}
        {floatCombo && !bigGift && <div className="h-28 shrink-0" aria-hidden="true" />}
      </main>

      {/* reações com emoji voando na tela (de todo mundo na sala) */}
      <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
        {emojiFloats.map((f) => (
          <span key={f.id} className="gift-float absolute bottom-24 text-5xl" style={{ left: `${f.left}%` }}>
            {f.animId ? <AnimatedEmojiView animId={f.animId} size={64} /> : f.emoji}
          </span>
        ))}
        {petFloats.map((f) => (
          <span key={f.id} className="gift-float absolute bottom-24 flex flex-col items-center" style={{ left: `${f.left}%` }}>
            <span className="text-3xl">❤️</span>
            <Pet size={56} />
          </span>
        ))}
      </div>

      {/* item 9 — animação grande do presente + efeito de entrada */}
      {comboBanner && !bigGift && (
        <div className="pointer-events-none fixed inset-x-0 top-[30%] z-[75] flex justify-center" aria-live="polite">
          <span key={comboBanner.key} className="gift-combo-banner flex items-center gap-2 rounded-full bg-inkdeep/85 px-5 py-2 text-xl font-black italic text-cyan-300 shadow-[0_0_28px_rgba(139,92,246,0.6)] ring-1 ring-brand/70">
            <img src={GIFT_ART[comboBanner.giftId]} alt="" className="gift-art-dissolve h-9 w-9 object-contain" />
            Combo x{comboBanner.count}
          </span>
        </div>
      )}
      {luckyReturn && !bigGift && <LuckyReturnBurst key={luckyReturn.key} amount={luckyReturn.amount} pending={luckyReturn.pending} milestone={luckyReturn.milestone} giftId={luckyReturn.giftId} name={luckyReturn.name} mine={luckyReturn.mine} />}
      {bigGift && (
        <GiftOverlay
          gift={bigGift}
          queuedCount={bigGiftQueued}
          onClose={() => {
            const queued = bigGiftQueueRef.current.shift() ?? null;
            bigGiftRef.current = queued;
            setBigGift(queued);
            setBigGiftQueued(queuedSceneCount(bigGiftQueueRef.current));
          }}
        />
      )}
      {/* Cartão de combo (Refinado A): todo presente sem vídeo — loja
          fechada ao enviar e este cartão acima da barra da sala, com
          arte no pedestal, nome/destinatário, ×N, preço por toque,
          botão Combo! e barra ciano diminuindo com segundos sobre o
          prazo real; ao zerar some e só volta abrindo a loja de novo.
          A barra debaixo da sala segue normal durante o combo. */}
      {floatCombo && !bigGift && (
        <GiftComboCard
          giftId={floatCombo.giftId}
          giftName={GIFT_CATALOG.find((g) => g.id === floatCombo.giftId)?.name ?? 'Presente'}
          count={floatCombo.count}
          endsAt={floatCombo.endsAt}
          pricePerTap={
            (GIFT_CATALOG.find((g) => g.id === floatCombo.giftId)?.price ?? 0) *
            floatCombo.qty *
            Math.max(1, floatCombo.recipientUids.length)
          }
          fromBag={floatCombo.fromBag}
          recipientNames={otherPeers
            .filter((x) => floatCombo.recipientUids.includes(x.meta.uid))
            .map((x) => x.meta.name)}
          nowMs={comboNow}
          windowMs={COMBO_WINDOW_MS}
          disabled={giftSending}
          onTap={() => {
            const fc = floatComboRef.current;
            if (!fc) return;
            unlockFxAudio();
            // Combo por UID (B11): quem saiu e voltou tem peerId novo
            // e continua recebendo — resolve o peer atual no toque.
            const currentIds = otherPeers.filter((x) => fc.recipientUids.includes(x.meta.uid)).map((x) => x.meta.peerId);
            // Combo barrado se alguém saiu: não manda para menos
            // gente em silêncio nem conta combo de envio que falhou.
            if (currentIds.length < fc.recipientUids.length) {
              setFloatCombo(null);
              showToast('Alguém do combo saiu da sala — combo encerrado, nada foi debitado.', { kind: 'warning' });
              return;
            }
            void sendGift(fc.giftId, fc.qty, fc.fromBag, currentIds, true).then((outcome) => {
              const ok = outcome === true || (typeof outcome === 'object' && outcome.ok);
              if (!ok) return;
              setFloatCombo((cur) =>
                cur
                  ? { ...cur, count: cur.count + (cur.fromBag ? 1 : cur.qty), endsAt: Date.now() + COMBO_WINDOW_MS }
                  : cur,
              );
            });
          }}
        />
      )}
      {giftFlies.map((fly) => (
        <GiftFly key={fly.id} fly={fly} onDone={(id) => setGiftFlies((cur) => cur.filter((f) => f.id !== id))} />
      ))}
      {showInviteFriends && (
        <RoomInviteSheet
          roomName={roomState.name}
          roomCode={roomState.code}
          profile={profile}
          onClose={() => setShowInviteFriends(false)}
        />
      )}

      {/* folha de ações da cadeira (abre ao tocar numa cadeira) */}
      {seatSheet && (
        <SeatSheet
          seat={seatSheet.seat}
          peer={peers.find((p) => p.meta.peerId === seatSheet.peerId) ?? null}
          isSelf={seatSheet.peerId === snap?.selfId}
          isHost={isRoomAdmin}
          selfUid={profile.uid}
          peerProtected={(() => {
            const occupant = peers.find((p) => p.meta.peerId === seatSheet.peerId);
            return occupant ? targetProtected(occupant.meta.uid) : false;
          })()}
          peerMuted={(() => { const occ = peers.find((x) => x.meta.peerId === seatSheet.peerId); return occ ? mutedUids.includes(occ.meta.uid) : false; })()}
          selfMuted={mutedUids.includes(profile.uid)}
          locked={lockedSeats.includes(seatSheet.seat)}
          audience={audienceShown.filter((p) => p.meta.peerId !== snap?.selfId
            && !(isOfficialRoomView && seatSheet.seat === 0 && !isOfficialRoomOwner(p.meta.uid)))}
          sentSeatInvites={sentSeatInvites}
          onClose={() => setSeatSheet(null)}
          onGoUp={(seat) => {
            if (seat === 0 && !isRoomOwner && !isAppOwner(profile.uid)) {
              showToast(isOfficialRoomView
                ? 'A cadeira do dono da sala oficial é só para UID 1, 2 ou 3.'
                : 'A cadeira do dono é só do dono da sala.', { kind: 'warning' });
              return;
            }
            if (lockedSeats.includes(seat) && !canRoomConfig && !isAppOwner(profile.uid)) {
              showToast('Esta cadeira está trancada pelo dono ou admin da sala.', { kind: 'warning' });
              return;
            }
            // Cadeira que acabou de ser ocupada (caça-bugs B8): erro
            // visível na hora, nunca folha fechando em silêncio.
            const occupant = stage.find((x) => x.meta.seat === seat && x.meta.peerId !== snap?.selfId);
            if (occupant) {
              showToast(`Esta cadeira acabou de ser ocupada por ${occupant.meta.name}. Escolha outra cadeira livre.`, { kind: 'warning' });
              return;
            }
            if (seatClaimUiRef.current) return;
            seatClaimUiRef.current = true;
            // Sem teto falso: demora de servidor nunca vira erro com a
            // pessoa já sentada (Gabriel, 2026-12-17). O SDK avisa só
            // falha real final (microfone, tranca, convite).
            void (engineRef.current?.takeSeat(seat) ?? Promise.resolve())
              .catch(() => showToast('Não consegui subir no palco agora. Tente de novo.', { kind: 'error' }))
              .finally(() => { seatClaimUiRef.current = false; });
          }}
          onInvite={(peer, seat) => {
            if (isOfficialRoomView && seat === 0 && !isOfficialRoomOwner(peer.meta.uid)) {
              showToast('Na sala oficial, a cadeira do dono é só para UID 1, 2 ou 3.', { kind: 'warning' });
              return;
            }
            if (seat === 0 && !isRoomOwner && !isAppOwner(profile.uid)) {
              showToast('A cadeira do dono só o dono da sala pode oferecer.', { kind: 'warning' });
              return;
            }
            void seatAction(
              engineRef.current?.inviteToSeat(
                { uid: peer.meta.uid, name: peer.meta.name, avatarUrl: peer.meta.avatarUrl, color: peer.meta.color },
                seat,
              ),
              `Convite enviado para ${peer.meta.name} — cadeira Nº${seatDisplayNumber(seat)}`,
              `Não consegui convidar ${peer.meta.name} agora. Tente de novo.`,
            );
          }}
          onCancelInvite={(uid) => {
            void seatAction(
              engineRef.current?.cancelSeatInvite(uid),
              'Convite cancelado',
              'Não consegui cancelar o convite agora. Tente de novo.',
            );
          }}
          onMute={async (peerId) => {
            const target = peers.find((x) => x.meta.peerId === peerId);
            if (target && !canModerateUid(target.meta.uid)) {
              showToast(isAppOwner(target.meta.uid) ? OWNER_IMMUNITY_NOTICE : 'O dono da sala só pode ser mutado pelo dono do app.', { kind: 'warning' });
              return;
            }
            if (target) {
              const muted = !mutedUids.includes(target.meta.uid);
              if (!(await officialGate(muted ? 'mute' : 'unmute', target.meta.uid))) return;
              stateKnownRef.current.muted = true;
              setMutedUids((cur) => applyRoomMute(cur, target.meta.uid, muted, isOfficialRoomView));
              engineRef.current?.sendCustom({ kind: 'room-mute', uid: target.meta.uid, muted });
              // Silenciar é só o microfone: a pessoa FICA na cadeira
              // (descer é o botão próprio). Persiste no servidor
              // (063) para o token de voz travar a publicação e o
              // mute sobreviver a sair/reentrar; pré-063, fio/local.
              if (muted) engineRef.current?.hostMute(peerId);
              persistModeration(
                db.roomMuteSet(room.code, target.meta.uid, muted),
                muted ? 'O silêncio' : 'O desmute',
              );
              showToast(muted ? 'Participante mutado' : 'Participante desmutado', { kind: 'success' });
            }
          }}
          onMuteSelf={toggleMic}
          onMuteAll={() => setConfirmMuteAll(true)}
          onToggleLock={toggleSeatLock}
          canToggleLock={canRoomConfig}
          onTakeDown={async (peerId) => {
            if (peerId === snap?.selfId) {
              void seatAction(
                engineRef.current?.leaveSeat(),
                'Você desceu do palco',
                'Não consegui descer do palco agora. Tente de novo.',
              );
              return;
            }
            const target = peers.find((x) => x.meta.peerId === peerId);
            if (target && !canModerateUid(target.meta.uid)) {
              showToast(isAppOwner(target.meta.uid) ? OWNER_IMMUNITY_NOTICE : 'O dono da sala só pode ser descido pelo dono do app.', { kind: 'warning' });
              return;
            }
            if (target && !(await officialGate('stage_remove', target.meta.uid))) return;
            if (engineRef.current) {
              engineRef.current.removeFromStage(peerId);
              if (seatToastVisible('Desceu do palco', 'success', gameFlowActiveRef.current)) {
                showToast('Desceu do palco', { kind: 'success' });
              }
            } else {
              showToast('Não consegui descer do palco agora. Tente de novo.', { kind: 'error' });
            }
          }}
          onOpenProfile={(peer) => {
            setProfilePeer({ uid: peer.meta.uid, name: peer.meta.name, color: peer.meta.color, avatarUrl: peer.meta.avatarUrl });
          }}
          onGift={(peer) => {
            giftTargetNamesRef.current[peer.meta.peerId] = peer.meta.name;
            setGiftTarget(peer.meta.peerId);
            setTab('gifts');
          }}
          onReport={(peer) => {
            setReportPeer({ uid: peer.meta.uid, name: displayName(peer.meta.uid, peer.meta.name), color: peer.meta.color, avatarUrl: peer.meta.avatarUrl });
          }}
          onMuteLocal={togglePeerMuted}
          canInviteToThisSeat={seatSheet.seat !== 0 || isRoomOwner || isAppOwner(profile.uid)}
          canGoUpToThisSeat={!(seatSheet.seat === 0 && !isRoomOwner && !isAppOwner(profile.uid))
            && !(lockedSeats.includes(seatSheet.seat) && !canRoomConfig && !isAppOwner(profile.uid))}
          onKick={(peer) => { void kickFromRoom(peer.meta.uid, peer.meta.name, peer.meta.peerId); }}
          peerVolume={seatSheet.peerId ? audioFor(seatSheet.peerId) : undefined}
          onPeerVolume={setPeerVolume}
        />
      )}

      {/* folha do rank da sala (calor): Riqueza por hora + HOT + membros */}
      {showRank && (
        <RankSheet
          heat={heat}
          heatLabel={heatLabel}
          onlineCount={peers.length}
          wealthHour={wealthHour}
          members={members}
          following={following}
          onToggleFollow={() => void toggleFollow()}
          onClose={() => setShowRank(false)}
        />
      )}

      {/* quadrado de emojis categorizado: categorias arrastam p/ lado,
          grade rola p/ baixo, clicar fecha e o botão reabre */}
      <RoomEmojiSheet
        open={showEmojiSheet}
        cooldown={emojiCooldown}
        onClose={() => setShowEmojiSheet(false)}
        onPetGif={sendPetGifReaction}
        onPetReaction={sendPetReaction}
        onAnimated={sendAnimatedReaction}
        onReaction={sendSheetReaction}
      />

      {/* caixa de presentes (loja como folha, com saldo, quantidade e Enviar) */}
      {showGiftShop && (
        <GiftShopSheet
          crystals={crystals}
          myUid={profile.uid}
          xp={profile.xp ?? 0}
          stagePeers={giftEligiblePeers.map((p) => ({
            peerId: p.meta.peerId,
            name: p.meta.name,
            color: p.meta.color,
            avatarUrl: p.meta.avatarUrl,
          }))}
          selectedIds={selectedGiftPeerIds}
          onToggleTarget={(peerId) => {
            const peer = giftEligiblePeers.find((p) => p.meta.peerId === peerId);
            if (peer) giftTargetNamesRef.current[peerId] = peer.meta.name;
            setGiftTargets((cur) => {
              // Base crua; tocar em alguém presente com o aviso de
              // quem saiu na tela é a reescolha consciente que
              // limpa os ausentes (sem isso a seleção travava:
              // ausente não aparece na lista para desmarcar).
              const present = cur.filter((id) =>
                giftEligiblePeers.some((p) => p.meta.peerId === id),
              );
              const base =
                cur.length > 0
                  ? present
                  : targetPeer
                    ? [targetPeer.meta.peerId]
                    : [];
              return base.includes(peerId)
                ? base.filter((id) => id !== peerId)
                : [...base, peerId];
            });
          }}
          onSelectAllTargets={() => {
            for (const p of giftEligiblePeers) {
              giftTargetNamesRef.current[p.meta.peerId] = p.meta.name;
            }
            setGiftTargets(giftEligiblePeers.map((p) => p.meta.peerId));
          }}
          onSend={(giftId, qty, fromBag, comboTap) =>
            sendGift(
              giftId,
              qty,
              fromBag,
              selectedGiftPeerIds,
              comboTap,
            )
          }
          onRecharge={() => {
            setShowGiftShop(false);
            setShowRecharge(true);
          }}
          onClose={() => setShowGiftShop(false)}
        />
      )}

      {/* mensagens privadas dentro da sala (ALL / Friends / Official) */}
      {showDm && (
        <DmSheet
          profile={profile}
          onJoinRoom={(r, h) => {
            setShowDm(false);
            if (onJoinRoom) onJoinRoom(r, h);
            else showToast('Saia desta sala para entrar em outra.', { kind: 'warning' });
          }}
          onClose={() => setShowDm(false)}
        />
      )}
      {entryFx && <EntryOverlay entry={entryFx} onClose={showNextEntryFx} />}

      {/* item 9 — configurações de efeitos da sala */}
      {showFxSettings && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
                <Icon name="settings" size={20} />
                Configurações da sala
              </h3>
              <button
                onClick={() => setShowFxSettings(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {(
                [
                  ['entryEffect', 'Efeito de entrada', 'Animação quando alguém entra na sala com efeito equipado.'],
                  ['entrySound', 'Som do efeito de entrada', 'Som sincronizado com a animação. Desligado, nenhum som de efeito de entrada toca.'],
                  ['giftSound', 'Som dos presentes', 'Som junto com a animação do presente, em volume baixo.'],
                ] as const
              ).map(([key, label, desc]) => (
                <button
                  key={key}
                  role="switch"
                  aria-checked={roomFx[key]}
                  onClick={() => {
                    const next = { ...roomFx, [key]: !roomFx[key] };
                    setRoomFx(next);
                    saveRoomFx(next);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-paper">{label}</span>
                    <span className="block text-xs leading-relaxed text-faint/70">{desc}</span>
                  </span>
                  <span
                    className={`flex h-7 w-12 shrink-0 items-center rounded-full px-1 transition ${
                      roomFx[key] ? 'justify-end bg-brand' : 'justify-start bg-paper/20'
                    }`}
                  >
                    <span className="h-5 w-5 rounded-full bg-paper shadow" />
                  </span>
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                if (!roomFx.giftSound) {
                  showToast('Ligue o "Som dos presentes" para ouvir o exemplo', { kind: 'warning' });
                  return;
                }
                playGiftSound('crown');
              }}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-panel px-4 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <Icon name="volume" size={16} />
              Ouvir exemplo de som de presente
            </button>
            <button
              onClick={() => {
                if (!roomFx.entrySound) {
                  showToast('Ligue o "Som do efeito de entrada" para ouvir o exemplo', { kind: 'warning' });
                  return;
                }
                const equipped = loadAccessories().equipped['entry'];
                // Efeito em vídeo tem som original próprio (toca na
                // entrada); o exemplo usa o som sintetizado do Meteoro.
                playEntryEffectSound(
                  isEntryEffect(equipped) && !isEntryVideoEffect(equipped)
                    ? (equipped as string)
                    : 'entry-meteoro',
                );
              }}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-panel px-4 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <Icon name="volume" size={16} />
              Ouvir exemplo de som de efeito de entrada
            </button>
            <p className="mt-3 text-center text-xs text-faint/50">
              As chaves valem só para você.
            </p>
            <button
              onClick={() => { setShowFxSettings(false); setShowInfo(true); }}
              data-testid="room-fx-info"
              className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-paper/10 px-4 py-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95"
            >
              <Icon name="info" size={18} />
              Informações da sala
            </button>
            <button
              onClick={onLeave}
              data-testid="room-fx-leave"
              className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-red-500/15 px-4 py-3 text-sm font-bold text-red-300 ring-1 ring-red-400/40 active:scale-95"
            >
              <Icon name="leave" size={18} />
              Sair da sala
            </button>
          </div>
        </div>
      )}

      {cinemaCloseConfirm && canRoomConfig && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Desligar o Cinema?" data-testid="cinema-close-confirm">
          <div className="w-full max-w-sm rounded-3xl bg-panel p-5 ring-1 ring-paper/15">
            <p className="text-base font-semibold text-paper">Desligar o Cinema para todo mundo?</p>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">O filme para para a sala toda. A voz continua normal.</p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setCinemaCloseConfirm(false)} data-testid="cinema-close-keep" className="min-h-11 flex-1 rounded-xl bg-paper/10 px-3 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95">
                Continuar assistindo
              </button>
              <button onClick={() => void closeCinema()} data-testid="cinema-close-off" className="min-h-11 flex-1 rounded-xl bg-brand px-3 text-sm font-semibold text-paper active:scale-95">
                Desligar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kebab único da sala (3 pontinhos): funde a antiga engrenagem
          e o Centro de Diversão num menu só, agrupado (Gabriel,
          2026-12-19). Nenhuma função dos dois menus some: Sala,
          Diversão em grade, preferências, configurar (só dono),
          moderação (dono/admin/UID 1) e Sair vermelho separado.
          Cinema aparece para comum desativado com o motivo, em vez
          de sumir ou devolver negação depois do toque. */}
      {showKebabMenu && (
        <KebabMenu
          id="menu-sala"
          title="Menu da sala"
          subtitle={`${roomState.name} · ID ${roomState.code}`}
          testId="room-kebab-sheet"
          onClose={() => setShowKebabMenu(false)}
          groups={[
            {
              id: 'sala',
              label: 'Sala',
              items: [
                { id: 'info', icon: 'info', label: 'Informações da sala', hint: isOfficialRoomView ? 'Donos, equipe e membros' : 'Dono, administradores e membros', chevron: true, testId: 'room-kebab-info', onClick: () => setShowInfo(true) },
                { id: 'convidar', icon: 'share', label: 'Convidar amigos', hint: 'Chame seus amigos para esta sala', chevron: true, testId: 'room-kebab-invite', onClick: () => setShowInviteFriends(true) },
                { id: 'quem-esta', icon: 'users', label: 'Quem está na sala', hint: isOfficialRoomView ? 'Online, membros, donos e equipe' : 'Online, membros e administradores', chevron: true, onClick: () => { setAudienceTab('online'); setShowAudience(true); } },
                { id: 'rank', icon: 'flame', label: 'Rank da sala', hint: `Calor agora: ${heat.toLocaleString('pt-BR')} · Nível da sala Lv.${Math.min(10, 1 + Math.floor(giftCoinsSession / 500))}`, chevron: true, testId: 'room-kebab-rank', onClick: () => setShowRank(true) },
                { id: 'copiar-id', icon: 'copy', label: 'Copiar ID da sala', hint: `ID ${roomState.code}`, testId: 'room-kebab-copy-id', onClick: () => { void copyRoomIdText(roomState.code).then((ok) => showToast(ok ? 'ID da sala copiado' : `Não consegui copiar. ID da sala: ${roomState.code}`, { kind: ok ? 'success' : 'error' })); } },
                {
                  id: 'denunciar',
                  icon: 'flag',
                  label: 'Denunciar esta sala',
                  hint: 'Spam, assédio ou conteúdo impróprio',
                  chevron: true,
                  testId: 'room-kebab-report',
                  // Nunca a própria sala, nunca a sala do UID 1.
                  hidden: isRoomOwner || isOfficialRoomView || !(roomState.hostUid ?? hostPeer?.meta.uid) || isAppOwner(roomState.hostUid ?? hostPeer?.meta.uid ?? ''),
                  onClick: () => setShowReportRoom(true),
                },
              ],
            },
            {
              id: 'diversao',
              label: 'Diversão',
              render: () => (
                <div className="grid grid-cols-4 gap-2">
                  {[
                    {
                      id: 'cinema',
                      icon: 'film' as const,
                      label: 'Cinema',
                      sub: cinemaMode
                        ? canRoomConfig
                          ? 'Desligar'
                          : 'Ligado'
                        : canRoomConfig
                          ? 'YouTube'
                          : isOfficialRoomView ? 'Só donos' : 'Só dono/admin',
                      disabled: !canRoomConfig,
                      testId: 'room-kebab-cinema',
                      fn: toggleCinema,
                    },
                    ...(canRoomConfig && cinemaMode
                      ? [{ id: 'cinema-video', icon: 'play' as const, label: 'Vídeo e fila', sub: 'Trocar o filme', disabled: false, testId: 'room-kebab-cinema-video', fn: () => setShowYoutube(true) }]
                      : []),
                    { id: 'games', icon: 'dice' as const, label: 'Jogos', sub: 'Ludo e Dominó', disabled: false, testId: 'room-kebab-games', fn: () => setShowGamesCard(true) },
                    { id: 'pk', icon: 'zap' as const, label: 'PK', sub: 'Desafio', disabled: false, testId: 'room-kebab-pk', fn: () => setShowPk(true) },
                    { id: 'loja', icon: 'store' as const, label: 'Loja', sub: 'Presentes', disabled: false, testId: 'room-kebab-shop', fn: () => setFunPanel('shop') },
                    { id: 'mochila', icon: 'sparkles' as const, label: 'Mochila', sub: 'Seus itens', disabled: false, testId: 'room-kebab-backpack', fn: () => setFunPanel('accessories') },
                    { id: 'tarefas', icon: 'calendar' as const, label: 'Tarefas', sub: 'Diárias', disabled: false, testId: 'room-kebab-tasks', fn: () => setFunPanel('tasks') },
                    { id: 'bau', icon: 'gift' as const, label: 'Baú', sub: heat >= 100 && !treasureClaimed ? 'Abrir agora' : treasureClaimed ? 'Já aberto' : `Calor ${heat}/100`, disabled: false, testId: 'room-kebab-bau', fn: () => void claimTreasure() },
                    { id: 'saco', icon: 'gift' as const, label: 'Saco da sorte', sub: 'Ouros p/ sala', disabled: false, testId: 'room-kebab-lucky', fn: () => setShowLucky(true) },
                    { id: 'megafone', icon: 'volume' as const, label: 'Megafone', sub: '500 ouros', disabled: false, testId: 'room-kebab-trumpet', fn: () => setShowTrumpet(true) },
                    { id: 'comentario', icon: 'chat' as const, label: 'Comentário', sub: 'Voador', disabled: false, testId: 'room-kebab-bullet', fn: () => setShowBullet(true) },
                  ].map((tile) => (
                    <button
                      key={tile.id}
                      type="button"
                      disabled={tile.disabled}
                      data-testid={tile.testId}
                      aria-label={tile.disabled ? `${tile.label} — ${tile.sub}` : tile.label}
                      onClick={() => { setShowKebabMenu(false); tile.fn(); }}
                      className="flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-2xl bg-panel px-1 py-2 text-center ring-1 ring-paper/10 active:scale-[0.97] disabled:opacity-50"
                    >
                      <Icon name={tile.icon} size={22} className="text-mist" />
                      <span className="text-[11px] font-semibold leading-tight text-paper">{tile.label}</span>
                      <span className="text-[10px] leading-tight text-faint/70">{tile.sub}</span>
                    </button>
                  ))}
                </div>
              ),
            },
            {
              id: 'preferencias',
              label: 'Minhas preferências',
              items: [
                { id: 'efeitos', icon: 'sparkles', label: 'Efeitos e sons', hint: 'Efeito de entrada e som dos presentes — só para você', chevron: true, testId: 'room-kebab-fx', onClick: () => setShowFxSettings(true) },
              ],
            },
            {
              id: 'configurar',
              label: 'Configurar sala',
              hidden: !kebabVisibility.configure,
              items: [
                { id: 'editar', icon: 'home', label: 'Editar sala', hint: 'Capa, título, tema, boas-vindas, anúncio e senha', chevron: true, testId: 'room-kebab-edit', onClick: () => setShowRoomSettings(true) },
                {
                  id: 'so-convidados',
                  icon: 'users',
                  label: 'Só convidados sobem no palco',
                  hint: inviteOnly ? 'Ligado: dono/admin convida quem sobe' : 'Desligado: qualquer um pode subir',
                  switchChecked: inviteOnly,
                  testId: 'room-kebab-invite-only',
                  onClick: toggleInviteOnly,
                },
                { id: 'cadeiras', icon: 'armchair', label: 'Número e tema das cadeiras', hint: `${seatCount} cadeiras agora`, chevron: true, testId: 'room-kebab-seats', onClick: () => setShowRoomManage(true) },
              ],
            },
            {
              id: 'moderacao',
              label: 'Moderação',
              hidden: !kebabVisibility.moderation,
              items: [
                { id: 'gerenciar', icon: 'shield', label: 'Gerenciar sala', hint: isOfficialRoomView ? 'Lista negra e silenciar todos' : 'Administradores, lista negra e silenciar todos', chevron: true, testId: 'room-kebab-manage', onClick: () => setShowRoomManage(true) },
                { id: 'mutar-todos', icon: 'micOff', label: 'Mutar todos no palco', hint: 'Pede confirmação antes de mutar', testId: 'room-kebab-mute-all', onClick: () => setConfirmMuteAll(true) },
                { id: 'participantes', icon: 'users', label: 'Participantes e lista negra', hint: isOfficialRoomView ? 'Banir 24h e desbanir' : 'Virar admin, banir 24h e desbanir', chevron: true, testId: 'room-kebab-participants', onClick: () => setShowRoomManage(true) },
              ],
            },
            {
              id: 'sair',
              danger: true,
              items: [
                { id: 'sair', icon: 'leave', label: 'Sair da sala', hint: 'Voltar para a Festa', danger: true, testId: 'room-kebab-leave', onClick: onLeave },
              ],
            },
          ]}
        />
      )}

      {/* "+ Membro": a taxa ainda não foi definida (decisão de
          Gabriel) — nada é cobrado, nada debita e ninguém vira
          membro pago tocando aqui. Quando a taxa existir, valor e
          moeda aparecem nesta folha antes de qualquer pagamento. */}
      {showMemberFee && (
        <div className="fixed inset-0 z-[68] flex items-end justify-center bg-inkdeep/80 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:items-center" onClick={() => setShowMemberFee(false)}>
          <div role="dialog" aria-modal="true" aria-label="Virar membro da sala" className="w-full max-w-md rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15" onClick={(e) => e.stopPropagation()}>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
              <Icon name="heart" size={20} className="text-hotrose" />
              Membro de {roomState.name}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-faint/85">
              Você já curtiu esta sala. Virar membro é o próximo passo, pagando a taxa da sala —
              mas essa taxa ainda não foi definida, então <strong className="text-paper">nada será cobrado agora</strong> e
              você ainda não virou membro pago.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-faint/85">
              Quando a taxa existir, o valor e a moeda aparecem aqui, com seu saldo, antes de
              qualquer pagamento. Se o pagamento falhar, nada é debitado.
            </p>
            {!memberFeeGate().feeDefined && (
              <p className="mt-3 rounded-2xl bg-paper/5 px-3 py-2 text-xs font-medium text-faint/80 ring-1 ring-paper/10">
                Taxa de membro: ainda não definida.
              </p>
            )}
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => { setShowMemberFee(false); void toggleFollow(); }}
                disabled={followBusy}
                className="min-h-12 flex-1 rounded-full bg-paper/10 text-sm font-medium text-paper ring-1 ring-paper/15 active:scale-95 disabled:opacity-50"
              >
                Deixar de curtir
              </button>
              <button onClick={() => setShowMemberFee(false)} className="min-h-12 flex-1 rounded-full bg-brand text-sm font-semibold text-paper active:scale-95" data-testid="room-member-fee-close">
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Confirmação nomeando o efeito: mutar todos / banir 24h.
          Antes os dois aconteciam num toque só, sem volta fácil. */}
      {confirmMuteAll && (
        <div className="fixed inset-0 z-[68] flex items-end justify-center bg-inkdeep/80 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:items-center" onClick={() => setConfirmMuteAll(false)}>
          <div role="alertdialog" aria-modal="true" aria-label="Mutar todos no palco?" className="w-full max-w-md rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-paper">Mutar todos no palco?</h3>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">
              Quem está no palco fica sem falar até o dono ou um admin desmutar. Você e quem é protegido não são mutados.
            </p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setConfirmMuteAll(false)} className="min-h-11 flex-1 rounded-full bg-paper/10 text-sm font-medium text-paper active:scale-95">Cancelar</button>
              <button
                onClick={() => { setConfirmMuteAll(false); muteAllOnStage(); }}
                data-testid="room-confirm-mute-all"
                className="min-h-11 flex-1 rounded-full bg-red-500 text-sm font-semibold text-paper active:scale-95"
              >
                Mutar todos
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmBan && (
        <div className="fixed inset-0 z-[68] flex items-end justify-center bg-inkdeep/80 p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:items-center" onClick={() => setConfirmBan(null)}>
          <div role="alertdialog" aria-modal="true" aria-label={`Banir ${confirmBan.name} por 24 horas?`} className="w-full max-w-md rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-semibold text-paper">Banir {confirmBan.name} por 24h?</h3>
            <p className="mt-1 text-sm leading-relaxed text-faint/80">
              {confirmBan.name} sai da sala agora e não consegue voltar por 24 horas. Dá para desbanir antes na lista negra.
            </p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setConfirmBan(null)} className="min-h-11 flex-1 rounded-full bg-paper/10 text-sm font-medium text-paper active:scale-95">Cancelar</button>
              <button
                onClick={() => { const target = confirmBan; setConfirmBan(null); banFromRoom(target.uid, target.name, target.peerId, 24); }}
                data-testid="room-confirm-ban"
                className="min-h-11 flex-1 rounded-full bg-red-500 text-sm font-semibold text-paper active:scale-95"
              >
                Banir 24h
              </button>
            </div>
          </div>
        </div>
      )}

      {/* gerenciar sala: admins, lista negra, silenciar todos */}
      {showRoomManage && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper"><Icon name="shield" size={20} /> Gerenciar sala</h3>
              <button onClick={() => setShowRoomManage(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar"><Icon name="close" size={18} /></button>
            </div>
            <button onClick={() => setConfirmMuteAll(true)} className="mt-4 flex min-h-[52px] w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]">
              <Icon name="micOff" size={18} className="text-mist" />
              <span className="text-sm font-medium text-paper">Mutar todos no palco</span>
            </button>
            {isRoomOwner && (
              <button
                onClick={toggleInviteOnly}
                className="mt-2 flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <span>
                  <span className="block text-sm font-medium text-paper">Só convidados sobem no palco</span>
                  <span className="block text-xs text-faint/70">{inviteOnly ? 'Ligado: dono/admin convida quem sobe.' : 'Desligado: qualquer um pode subir.'}</span>
                </span>
                <span className={`flex h-7 w-12 shrink-0 items-center rounded-full px-1 ${inviteOnly ? 'justify-end bg-brand' : 'justify-start bg-paper/15'}`}>
                  <span className="h-5 w-5 rounded-full bg-paper" />
                </span>
              </button>
            )}
            {isHost && !isOfficialRoomView && (
              <>
                <p className="mt-5 text-sm font-medium text-paper">Número de cadeiras</p>
                <div className="mt-2 flex gap-2">
                  {[4, 8, 12, 15].map((n) => {
                    const need = n === 12 ? 3 : n === 15 ? 5 : 1;
                    const locked = roomLevel < need;
                    return (
                    <button key={n} disabled={locked} onClick={() => { setSeatCount(n); try { localStorage.setItem(`fallou.seatCount.${room.code}`, String(n)); } catch { /* ignora */ } persistRoomSetting(db.roomSettingsSet(room.code, { seatCount: n }), 'O número de cadeiras'); engineRef.current?.sendCustom({ kind: 'seat-count', count: n }); showToast(`Sala agora tem ${n} cadeiras no total`, { kind: 'success' }); }} className={`min-h-11 flex-1 rounded-full px-2 py-2 text-sm font-medium ring-1 active:scale-95 disabled:opacity-45 ${seatCount === n ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{n}{locked ? ` · Lv.${need}` : ''}</button>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-faint/60">Padrão 8 no total: dono em cima + 4 + 3 centradas. Nível da sala libera 12 (Lv.3) e 15 (Lv.5). Quem já está no palco continua.</p>
              </>
            )}
            {isRoomOwner && (
              <>
                <p className="mt-5 text-sm font-medium text-paper">Tema das cadeiras</p>
                <div className="mt-2 flex gap-2">
                  {[['padrao','Padrão'],['ouro','Ouro'],['neon','Neon'],['rosa','Rosa']].map(([id,label]) => (
                    <button key={id} onClick={() => { void changeSeatTheme(id); }} className={`min-h-11 flex-1 rounded-full px-3 py-2 text-sm font-medium ring-1 active:scale-95 ${seatTheme === id ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{label}</button>
                  ))}
                </div>
              </>
            )}
            <p className="mt-5 text-sm font-medium text-paper">Participantes</p>
            <div className="mt-2 space-y-2">
              {peers.filter((x) => x.meta.uid !== profile.uid).map((x) => (
                <div key={x.meta.peerId} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2 ring-1 ring-paper/10">
                  <AvatarBadge name={x.meta.name} color={x.meta.color} size={32} fontSize={14} imageUrl={x.meta.avatarUrl} />
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-bold text-paper">
                    <span className="min-w-0 truncate">{x.meta.name}</span>
                    <RoomRoleSeal role={roomRoleFor(x.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView)} />
                  </span>
                  {!isOfficialRoomView && isRoomOwner && !isAppOwner(x.meta.uid) && (
                    <button onClick={() => toggleRoomAdmin(x.meta.uid, x.meta.name)} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95">
                      {roomAdmins.includes(x.meta.uid) ? 'Tirar admin' : 'Virar admin'}
                    </button>
                  )}
                  {canModerateUid(x.meta.uid) && (
                    <button onClick={() => void kickFromRoom(x.meta.uid, x.meta.name, x.meta.peerId)} data-testid="room-kick" className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 py-1.5 text-xs font-semibold text-paper ring-1 ring-paper/20 active:scale-95">
                      Expulsar
                    </button>
                  )}
                  {canModerateUid(x.meta.uid) && (
                    <button onClick={() => setConfirmBan({ uid: x.meta.uid, name: x.meta.name, peerId: x.meta.peerId })} className="min-h-11 shrink-0 rounded-full bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-300 ring-1 ring-red-500/40 active:scale-95">
                      Banir 24h
                    </button>
                  )}
                </div>
              ))}
              {peers.length <= 1 && <p className="text-sm text-faint/60">Só você na sala agora.</p>}
            </div>
            <p className="mt-5 text-sm font-medium text-paper">Lista negra da sala</p>
            <div className="mt-2 space-y-2">
              {blacklist.filter((b) => b.until > Date.now()).map((b) => (
                <div key={b.uid} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2 ring-1 ring-paper/10">
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-paper">{b.name}</span>
                  <span className="text-xs text-faint/60">até {new Date(b.until).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  {(!isOfficialRoomView || canModerateUid(b.uid)) && (
                    <button onClick={() => void unbanFromRoom(b.uid, b.name)} className="min-h-11 shrink-0 rounded-full bg-paper/10 px-3 py-1.5 text-xs font-medium text-paper ring-1 ring-paper/20 active:scale-95">Desbanir</button>
                  )}
                </div>
              ))}
              {blacklist.filter((b) => b.until > Date.now()).length === 0 && <p className="text-sm text-faint/60">Ninguém banido desta sala.</p>}
            </div>
          </div>
        </div>
      )}

      {/* saco da sorte: escolher valor */}
      {showLucky && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper"><Icon name="gift" size={20} /> Saco da sorte</h3>
              <button onClick={() => setShowLucky(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar"><Icon name="close" size={18} /></button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-faint/70">Você paga em ouros e quem estiver na sala pega partes aleatórias. Saldo: <b className="text-paper">{gold.toLocaleString('pt-BR')} ouros</b></p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {[{ total: 100, parts: 5 }, { total: 500, parts: 10 }, { total: 1000, parts: 10 }].map((o) => (
                <button key={o.total} onClick={() => void sendLuckyBag(o.total, o.parts)} disabled={gold < o.total} className="rounded-2xl bg-panel px-3 py-4 text-center ring-1 ring-paper/15 active:scale-95 disabled:opacity-40">
                  <span className="block text-lg font-black text-paper">{o.total}</span>
                  <span className="block text-xs text-faint/60">ouros • {o.parts} partes</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* saco da sorte esperando pegar */}
      {luckyBag && !luckyBag.grabbed && (
        <button
          onClick={() => { void grabLuckyBag(); }}
          className="fixed bottom-28 right-4 z-40 flex flex-col items-center rounded-3xl bg-brand px-4 py-3 text-paper shadow-2xl ring-2 ring-paper/30 active:scale-95"
        >
          <Icon name="gift" size={26} />
          <span className="text-xs font-black">Pegar!</span>
          <span className="text-[11px] font-bold opacity-80">{luckyBag.total} ouros de {luckyBag.fromName}</span>
        </button>
      )}

      {cinema && !cinemaMode && (
        <div className="mx-auto w-full max-w-3xl px-4 pt-3">
          <div className="overflow-hidden rounded-[24px] ring-1 ring-brand/40">
            <CinemaPlayer
              state={cinema}
              onInfo={(info) => { cinemaInfoRef.current = { ...info, videoId: cinema.videoId }; }}
              onEnded={cinemaEnded}
              onError={cinemaPlayerError}
            />
          </div>
          <p className="mt-1 text-center text-xs font-medium text-faint/70">Cinema sincronizado da sala</p>
        </div>
      )}
      {showYoutube && (
        <CinemaCatalogSheet
          cinema={cinema}
          onPlay={playCinemaVideo}
          onQueue={queueCinemaVideo}
          onRemoveQueue={(i) => cinema && cinemaControl({ queue: cinema.queue.filter((_, qi) => qi !== i) })}
          onClose={() => setShowYoutube(false)}
        />
      )}
      {showTrumpet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-semibold text-paper">Megafone • 500 ouros</h3>
            <p className="mt-1 text-sm text-faint/70">Seu anúncio chega na DM de todos os usuários do Fallou.</p>
            <input value={trumpetText} onChange={(e) => setTrumpetText(e.target.value)} maxLength={120} placeholder="Vem pra minha sala!" className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowTrumpet(false)} className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
              <button onClick={() => void sendTrumpet()} disabled={trumpetSending} className="flex-1 rounded-full bg-brand py-3 text-sm font-semibold text-paper active:scale-95 disabled:opacity-40">{trumpetSending ? 'Enviando...' : 'Anunciar'}</button>
            </div>
          </div>
        </div>
      )}

      {bullets.map((b) => (
        <div key={b.id} className="bullet-fly pointer-events-none fixed left-0 z-40 whitespace-nowrap rounded-full bg-brand/90 px-4 py-1.5 text-sm font-semibold text-paper shadow-xl" style={{ top: `${b.top}%` }}>
          {b.name}: {b.text}
        </div>
      ))}
      {showBullet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-semibold text-paper">Comentário voador</h3>
            <input value={bulletText} onChange={(e) => setBulletText(e.target.value)} maxLength={60} placeholder="Escreva algo para voar na sala" className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowBullet(false)} className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-medium text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
              <button onClick={() => { if (bulletText.trim()) engineRef.current?.sendCustom({ kind: 'bullet', text: bulletText.trim(), name: profile.name }); setBulletText(''); setShowBullet(false); }} className="flex-1 rounded-full bg-brand py-3 text-sm font-semibold text-paper active:scale-95">Voar!</button>
            </div>
          </div>
        </div>
      )}

      {/* telas abertas pelo kebab da sala (as mesmas da aba Eu) */}
      {funPanel === 'shop' && (
        <ShopPanel profile={profile} initialTab={funShopTab} onClose={() => setFunPanel('none')} />
      )}
      {funPanel === 'accessories' && (
        <AccessoriesPanel profile={profile} onClose={() => setFunPanel('none')} onOpenShop={(tab) => { setFunShopTab(tab ?? 'frame'); setFunPanel('shop'); }} />
      )}
      {funPanel === 'tasks' && (
        <TasksPanel
          profile={profile}
          onAwardXp={onAwardXp}
          onClose={() => setFunPanel('none')}
          onGo={(taskId) => {
            setFunPanel('none');
            if (taskId === 'friends') setTab('chat');
            else if (taskId === 'ludo') setShowGamesCard(true);
            else if (taskId === 'tip-spend') setShowGiftShop(true);
          }}
        />
      )}

      {/* configuração da sala (engrenagem > Sala) — só o dono edita */}
      {showRoomSettings && (
        <RoomEdit
          room={roomState}
          profile={profile}
          onClose={() => setShowRoomSettings(false)}
          onSaved={(r) => setRoomState(r)}
          onLeave={onLeave}
        />
      )}

      {/* Barra inferior Versão 3 lapidada (Gabriel, 30/12):
          botão Atividades com ícone + rótulo visível DENTRO da
          barra principal (um toque abre Jogos/Cinema/PK na
          gaveta), sem Subir na linha de atividades — voz só no
          mic central, com legenda dinâmica Subir/Mutado/Falando.
          Atividade rodando vira micro-pílula contextual.
          Alinhamento (ref. 98142): Conversar/Atividades/Emoji/
          Presente todos h-12 na mesma linha de centro óptico;
          mic 60px elevado (base quase alinhada, topo escapando
          da barra) com a legenda em pílula absoluta sobreposta,
          sem empurrar o botão; ícones Gemini em 80% (presente roxo), campo Conversar sem ícone. */}
      <div className="pointer-events-none fixed bottom-0 left-0 right-0 z-30 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6 [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_nav]:pointer-events-auto">
        <div className="mx-auto max-w-3xl px-3">
          {showActivityDrawer && (
            <nav className="mb-2 flex items-center gap-1 rounded-[24px] bg-black/60 p-3 ring-1 ring-paper/15 backdrop-blur-xl" aria-label="Atividades da sala" data-testid="room-activity-drawer">
              <button onClick={() => { setShowActivityDrawer(false); setShowGamesCard(true); }} className="flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-sm font-semibold text-paper active:scale-95" aria-label="Jogos da sala: Ludo e Dominó">Jogos</button>
              <button onClick={() => { setShowActivityDrawer(false); toggleCinema(); }} data-testid="room-cinema-bar-btn" aria-pressed={cinemaMode} aria-label={canRoomConfig ? (cinemaMode ? 'Cinema ligado — tocar para desligar' : 'Ligar o Cinema da sala') : (isOfficialRoomView ? 'Cinema — só os donos UID 1, 2 ou 3 ligam' : 'Cinema — só o dono ou admin da sala liga')} className={`flex min-h-11 flex-1 items-center justify-center gap-1 rounded-full px-2 text-sm font-semibold active:scale-95 ${cinemaMode ? 'bg-brand/25 text-paper ring-1 ring-voicecyan' : 'text-paper ring-1 ring-brand/60'}`}>
                <Icon name="play" size={13} className="text-voicecyan" />
                Cinema
                {cinemaMode && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-neonemerald" />}
              </button>
              <button onClick={() => { setShowActivityDrawer(false); setShowDm(true); }} className="flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-sm font-semibold text-paper active:scale-95" aria-label="Mensagens privadas">DM</button>
              <button onClick={() => { setShowActivityDrawer(false); setShowPk(true); }} className="flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-sm font-semibold text-paper active:scale-95" aria-label="PK — desafio de presentes">PK</button>
            </nav>
          )}
          {/* Micro-pilulas ao vivo centradas acima da barra (referencia:
              "Cinema • Ao vivo" com play ciano) + Descer no palco. */}
          {(onStage || cinemaMode || (pk && !pk.finished) || ((ludo && !ludo.finished && ludo.winner === null) || dominoLive)) && (
            <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
            {onStage && (
              <button onClick={goDownStage} data-testid="room-go-down" className="flex min-h-9 items-center rounded-full bg-black/60 px-3.5 text-xs font-semibold text-red-400 ring-1 ring-red-400/40 backdrop-blur-md active:scale-95" aria-label="Descer do palco">Descer</button>
            )}
            {cinemaMode && (
              <button onClick={() => setShowActivityDrawer(true)} data-testid="room-activity-live-pill" className="flex min-h-9 items-center gap-2 rounded-full bg-[#241b3a]/90 py-1 pl-4 pr-1.5 text-sm font-medium text-paper shadow-[0_10px_26px_rgba(0,0,0,0.4)] backdrop-blur-md active:scale-95" aria-label="Cinema ao vivo — abrir atividades">
                Cinema • Ao vivo
                <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full bg-voicecyan text-inkdeep"><Icon name="play" size={13} /></span>
              </button>
            )}
            {pk && !pk.finished && (
              <button onClick={() => setShowPk(true)} data-testid="room-activity-live-pill" className="flex min-h-9 items-center gap-2 rounded-full bg-[#241b3a]/90 px-4 text-sm font-medium text-paper backdrop-blur-md active:scale-95" aria-label="PK ao vivo — abrir desafio">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-neonemerald" />
                PK • Ao vivo
              </button>
            )}
            {((ludo && !ludo.finished && ludo.winner === null) || dominoLive) && (
              <button onClick={() => setShowGamesCard(true)} data-testid="room-activity-live-pill" className="flex min-h-9 items-center gap-2 rounded-full bg-[#241b3a]/90 px-4 text-sm font-medium text-paper backdrop-blur-md active:scale-95" aria-label="Jogo ao vivo — abrir jogos">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-neonemerald" />
                Jogos • Ao vivo
              </button>
            )}
            </div>
          )}
          <div className="flex items-center gap-2 rounded-[36px] bg-black/60 p-3 shadow-[0_16px_40px_rgba(0,0,0,0.5)] ring-1 ring-paper/15 backdrop-blur-xl" data-testid="room-bottom-bar">
            <div className="flex h-12 min-w-0 flex-1 items-center gap-1 rounded-full bg-white/10 px-3 ring-1 ring-paper/10">
              <input value={chatText} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') sendChat(); }} placeholder="Conversar…" maxLength={200} className="h-full min-w-0 flex-1 bg-transparent px-1 text-[15px] text-paper outline-none placeholder:text-faint/70" aria-label="Conversar — escrever no chat da sala" />
              {chatText.trim() && (
                <button onClick={sendChat} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-voicecyan active:scale-90" aria-label="Enviar mensagem"><Icon name="send" size={18} /></button>
              )}
            </div>
            <button onClick={() => setShowActivityDrawer((v) => !v)} data-testid="room-activity-drawer-btn" aria-expanded={showActivityDrawer} aria-haspopup="dialog" className="relative flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-full text-paper active:scale-95" aria-label="Atividades da sala: Jogos, Cinema e PK">
              <span aria-hidden="true" className="flex translate-y-[1px] flex-col items-center gap-[1px]">
                <img src="/icons-barra/atividades.webp" alt="" draggable={false} className="h-8 w-8 opacity-80" />
                <span className="text-[9px] font-semibold leading-[10px]">Atividades</span>
              </span>
              {(cinemaMode || (pk && !pk.finished) || dominoLive || (ludo && !ludo.finished && ludo.winner === null)) && (
                <span aria-hidden="true" className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-voicecyan ring-2 ring-black/60" />
              )}
            </button>
            <div className="relative h-12 w-[60px] shrink-0">
              {onStage ? (
                <button onClick={handleMicButton} data-testid="room-mic-main" className={`absolute left-0 top-0 flex h-[60px] w-[60px] -translate-y-[14px] items-center justify-center rounded-full shadow-[0_0_26px_rgba(6,182,212,0.45)] active:scale-95 ${micOn ? '' : 'ring-2 ring-red-400 shadow-[0_0_22px_rgba(248,113,113,0.5)]'}`} aria-label={micOn ? 'Falando — tocar para mutar' : 'Mutado — toque para falar'} aria-pressed={micOn}>
                  <img src="/icons-barra/microfone.webp" alt="" draggable={false} className={`h-[60px] w-[60px] opacity-80 ${micOn ? '' : 'grayscale'}`} />
                </button>
              ) : (
                <button onClick={goUpFirstFree} data-testid="room-go-up" className="absolute left-0 top-0 flex h-[60px] w-[60px] -translate-y-[14px] items-center justify-center rounded-full shadow-[0_0_26px_rgba(6,182,212,0.45)] active:scale-95" aria-label="Subir no palco para falar">
                  <img src="/icons-barra/microfone.webp" alt="" draggable={false} className="h-[60px] w-[60px] opacity-80" />
                </button>
              )}
              <span data-testid="room-mic-legend" aria-hidden="true" className={`pointer-events-none absolute left-1/2 top-[40px] z-10 -translate-x-1/2 rounded-full bg-[#062a33] px-1.5 py-[3px] text-[9px] font-bold leading-none ring-1 ${onStage && !micOn ? 'text-red-400 ring-red-400/50' : 'text-voicecyan ring-voicecyan/40'}`}>{onStage ? (micOn ? 'Falando' : 'Mutado') : 'Subir'}</span>
            </div>
            <button onClick={() => setShowEmojiSheet((v) => !v)} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full active:scale-95" aria-label="Emoji" aria-expanded={showEmojiSheet} aria-haspopup="dialog">
              <img src="/icons-barra/emoji.webp" alt="" draggable={false} className="h-12 w-12 opacity-80" />
            </button>
            <button onClick={() => setShowGiftShop(true)} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full active:scale-95" aria-label="Presente — caixa de presentes">
              <img src="/icons-barra/presente.webp" alt="" draggable={false} className="h-12 w-12 opacity-80" />
            </button>
          </div>
        </div>
      </div>

      {/* modal recarga (tema próprio dourado) */}
      {showRecharge && (
        <RechargeModal
          gold={crystals}
          kind="crystal"
          onRecharge={(amount) => void rechargeInRoom(amount)}
          onClose={() => setShowRecharge(false)}
        />
      )}

      {/* painel de informações da sala */}
      {showInfo && (
        <RoomInfoPanel
          room={roomState}
          uid={profile.uid}
          gold={gold}
          peers={peers}
          leaderboard={leaderboard}
          // Editar a sala é só do dono — admin abria a edição e o
          // servidor recusava com erro genérico (B15). Moderação do
          // admin continua nos outros caminhos (isRoomAdmin).
          isHost={isRoomOwner}
          onClose={() => setShowInfo(false)}
          onEdit={() => {
            setShowInfo(false);
            setShowEdit(true);
          }}
          onGoldChange={onGoldChange}
          onToast={showToast}
        />
      )}

      {/* edição da própria sala */}
      {showEdit && (
        <RoomEdit
          room={roomState}
          profile={profile}
          onClose={() => setShowEdit(false)}
          onSaved={(r) => setRoomState(r)}
          onLeave={onLeave}
        />
      )}

      {/* card de jogos da sala: só jogo jogável (sem item morto) */}
      {showGamesCard && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
                <Icon name="dice" size={20} />
                Jogos da sala
              </h3>
              <button
                onClick={() => setShowGamesCard(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => {
                  setShowGamesCard(false);
                  if (ludo && !ludo.finished && ludo.winner === null) setShowGames(true);
                  else if (ludoLobby) setLudoLobbyHidden(false);
                  else openLudoLobby();
                }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="dice" size={22} className="text-mist" />
                <span className="flex-1">
                  <span className="block text-sm font-medium text-paper">Ludo</span>
                  <span className="block text-xs text-faint/70">Cadeirinhas para 4, em duplas, sem captura.</span>
                </span>
                <span className="rounded-full bg-brand px-3 py-1 text-xs font-medium text-paper">Jogar</span>
              </button>
              <button
                onClick={() => {
                  setShowGamesCard(false);
                  setShowGames(false);
                  setLudoLobbyHidden(true);
                  setDominoMinimized(false); setShowDomino(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="dice" size={22} className="text-mist" />
                <span className="flex-1">
                  <span className="block text-sm font-medium text-paper">Dominó em duplas</span>
                  <span className="block text-xs text-faint/70">Dono da sala abre e escolhe a meta. Sem aposta; bots só após 10s esperando, com 2+ humanos.</span>
                </span>
                <span className="rounded-full bg-brand px-3 py-1 text-xs font-medium text-paper">Abrir mesa</span>
              </button>
              <button
                onClick={() => {
                  setShowGamesCard(false);
                  toggleCinema();
                }}
                disabled={!canRoomConfig}
                data-testid="room-games-cinema-btn"
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99] disabled:opacity-60"
              >
                <Icon name="play" size={22} className="text-mist" />
                <span className="flex-1">
                  <span className="block text-sm font-medium text-paper">Cinema</span>
                  <span className="block text-xs text-faint/70">{cinemaMode ? 'Cinema ligado nesta sala.' : canRoomConfig ? 'Filme do YouTube para todos assistirem juntos.' : isOfficialRoomView ? 'Só os donos UID 1, 2 ou 3 ligam o Cinema.' : 'Só o dono ou admin liga o Cinema.'}</span>
                </span>
                <span className={`rounded-full px-3 py-1 text-xs font-medium ${canRoomConfig ? 'bg-brand text-paper' : 'bg-paper/10 text-faint ring-1 ring-paper/20'}`}>{cinemaMode ? 'Ligado' : canRoomConfig ? 'Abrir' : isOfficialRoomView ? 'Só donos' : 'Só dono/admin'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bolinha do Ludo (fluxo B): quem não joga — ou minimizou —
          continua na sala normal e toca aqui para assistir sem
          ocupar cadeira. Fica acima da barra de chat. */}
      {((ludo && !ludo.finished && ludo.winner === null && !showGames)
        || (ludoLobby && ludoLobbyHidden)) && (
        <div className={`fixed ${dominoLive && !showDomino ? 'bottom-48' : 'bottom-28'} right-4 z-40`}>
          <LudoBolinha
            label={ludo && !showGames ? 'AO VIVO' : `${ludoLobby?.seats.filter(Boolean).length ?? 0}/4`}
            onClick={() => {
              if (ludo && !ludo.finished && ludo.winner === null) setShowGames(true);
              else setLudoLobbyHidden(false);
            }}
          />
        </div>
      )}

      {/* Dominó em duplas (090): folha sobre a sala real — barra da
          sala e barra original continuam; fechar não encerra a
          partida (servidor guarda a mesa e o bot segura a cadeira). */}
      {showDomino && (
        <GamePopup
          title="Dominó em duplas"
          subtitle="Janela na frente da sala — mic e chat continuam livres"
          onMinimize={() => { setShowDomino(false); setDominoMinimized(true); }}
          onClose={() => { setShowDomino(false); setDominoMinimized(true); }}
        >
            <RoomDomino
              roomCode={room.code}
              myUid={profile.uid}
              isRoomOwnerHint={isOfficialRoomView ? isOfficialOwner : room.hostUid ? room.hostUid === profile.uid : isHost}
              peers={peers.map((x) => ({
                uid: x.meta.uid,
                name: x.meta.name,
                avatarUrl: x.meta.avatarUrl,
                color: x.meta.color,
                frame: x.meta.frame,
                micOn: x.meta.uid === profile.uid ? micOn : x.meta.micOn,
                onStage: x.meta.onStage,
              }))}
              pingSignal={dominoPingSignal}
              onClose={() => setShowDomino(false)}
              onPing={(event) => engineRef.current?.sendCustom({ kind: 'domino-ping', event })}
              myMicOn={micOn}
              onToggleMic={toggleMic}
              onReaction={sendReaction}
              roomChat={chat.filter((m) => !m.system && m.text)
                .map((m) => ({ id: m.id, from: m.from, text: m.text }))}
              onSendRoomChat={sendChatText}
              onLiveChange={setDominoLive}
            />
        </GamePopup>
      )}



      {/* Bolinha do Dominó embaixo (Gabriel): só os 4 jogadores mudam
          para a tela do jogo; os outros ficam na sala normal e, se
          quiserem, tocam na bolinha para assistir sem ocupar cadeira
          e sem ver mão alheia. */}
      {(dominoLive || dominoMinimized) && !showDomino && (
        <button
          type="button"
          onClick={() => { setDominoMinimized(false); setShowDomino(true); }}
          aria-label="Dominó acontecendo na sala — tocar para assistir ao jogo sem ocupar cadeira"
          className="fixed bottom-28 right-4 z-40 flex h-16 w-16 animate-pop-in flex-col items-center justify-center rounded-full bg-[#0d3b34] text-[#f4f1e8] shadow-xl ring-2 ring-[#e8d5a3] active:scale-95"
        >
          <span aria-hidden="true" className="grid grid-cols-2 gap-[3px]">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="h-[7px] w-[7px] rounded-full bg-[#e8d5a3]" />
            ))}
          </span>
          <span className="mt-1 text-[10px] font-extrabold leading-none">Dominó</span>
          <span className="absolute right-1 top-1 h-2.5 w-2.5 animate-pulse rounded-full bg-green-400" aria-hidden="true" />
        </button>
      )}

      {/* PK completo: capitães, duração, punição e momento de sorte */}
      {showPk && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[88vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-[24px] bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
                <span className="rounded-full bg-gradient-to-r from-brand to-hotrose px-2.5 py-0.5 text-xs font-semibold italic text-white">PK</span>
                Desafio de presentes
              </h3>
              <button onClick={() => setShowPk(false)} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar">
                <Icon name="close" size={18} />
              </button>
            </div>
            {pk && !pk.finished ? (
              <div className="mt-3 text-sm text-mist">
                <p>
                  PK em andamento: <b className="text-voicecyan">{pk.teamA.name}</b> x{' '}
                  <b className="text-hotrose">{pk.teamB.name}</b> — termina em {formatClock(pkLeft)}.
                </p>
                <p className="mt-1">Presente para um capitão pontua para o time dele. No momento de sorte, vale o dobro.</p>
                {canRoomConfig && (
                  <button onClick={() => { endPkNow(); setShowPk(false); }} className="mt-4 w-full rounded-2xl bg-hotrose/20 py-3 text-sm font-semibold text-hotrose ring-1 ring-hotrose/50 active:scale-95">
                    Encerrar PK agora
                  </button>
                )}
              </div>
            ) : !canRoomConfig ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">
                {isOfficialRoomView ? 'Na sala oficial, só os donos UID 1, 2 ou 3 iniciam o PK.' : 'Só o dono ou admin da sala inicia o PK.'} Quando começar, envie presentes para o seu
                capitão favorito: cada presente vira ponto para o time dele, e no momento de sorte vale o dobro.
              </p>
            ) : stage.length < 2 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">
                Para um PK são precisas duas pessoas no palco como capitães. Convide alguém para subir e tente de novo.
              </p>
            ) : (
              <>
                <p className="mt-3 text-sm leading-relaxed text-mist">
                  Escolha os dois capitães no palco. Presente para um capitão pontua para o time dele;
                  no momento de sorte (anunciado na tela) os pontos valem o dobro.
                </p>
                {([['a', pkTeamA, setPkTeamA, 'Time A', 'text-voicecyan'], ['b', pkTeamB, setPkTeamB, 'Time B', 'text-hotrose']] as const).map(([side, selected, setter, label, color]) => (
                  <div key={side} className="mt-4">
                    <p className={`text-xs font-medium ${color}`}>{label} — capitão</p>
                    <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                      {stage.map((p) => (
                        <button
                          key={p.meta.peerId}
                          onClick={() => setter(p.meta.uid)}
                          className={`flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 ring-1 active:scale-95 ${
                            selected === p.meta.uid ? 'bg-paper/15 ring-paper/50' : 'bg-panel ring-paper/10'
                          }`}
                        >
                          <AvatarBadge name={p.meta.name} color={p.meta.color} size={28} fontSize={12} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} ownerUid={p.meta.uid} />
                          <span className="max-w-24 truncate text-sm font-bold text-paper">{p.meta.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="mt-4 text-xs font-medium text-mist">Duração</p>
                <div className="mt-2 flex gap-2">
                  {PK_DURATIONS.map((d) => (
                    <button
                      key={d}
                      onClick={() => setPkDuration(d)}
                      className={`flex-1 rounded-full py-2.5 text-sm font-semibold ring-1 active:scale-95 ${
                        pkDuration === d ? 'bg-brand text-white ring-brand' : 'bg-panel text-mist ring-paper/10'
                      }`}
                    >
                      {d} min
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-xs font-medium text-mist">Punição de quem perder</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {PK_PUNISHMENTS.map((pun) => (
                    <button
                      key={pun}
                      onClick={() => { setPkPunish(pun); setPkCustomPunish(''); }}
                      className={`rounded-full px-3 py-2 text-xs font-medium ring-1 active:scale-95 ${
                        pkPunish === pun && !pkCustomPunish ? 'bg-hotrose/25 text-paper ring-hotrose/60' : 'bg-panel text-mist ring-paper/10'
                      }`}
                    >
                      {pun}
                    </button>
                  ))}
                </div>
                <input
                  value={pkCustomPunish}
                  onChange={(e) => setPkCustomPunish(e.target.value)}
                  maxLength={80}
                  placeholder="Ou escreva uma punição personalizada"
                  className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40"
                />
                <button
                  onClick={startPk}
                  disabled={!pkTeamA || !pkTeamB || pkTeamA === pkTeamB}
                  className="mt-4 w-full rounded-2xl bg-gradient-to-r from-brand via-hotrose to-hotrosedeep py-3.5 text-sm font-semibold text-white shadow-[0_10px_28px_rgba(244,63,94,0.35)] disabled:opacity-40 active:scale-95"
                >
                  Iniciar PK de {pkDuration} minutos
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* lista da plateia (fotos + nomes) */}
      {showAudience && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-paper">
                <Icon name="users" size={20} />
                {audienceTab === 'online' ? `Online (${peers.length})` : audienceTab === 'membros' ? `Membros (${new Set([...members.map((m) => m.uid), room.hostUid, ...peers.map((p) => p.meta.uid)]).size})` : isOfficialRoomView ? 'Donos e equipe' : 'Administradores'}
              </h3>
              <button
                onClick={() => setShowAudience(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-3 flex gap-2">
              {([['online','Online'],['membros','Membros'],['admins', isOfficialRoomView ? 'Donos e equipe' : 'Administradores']] as const).map(([id,label]) => (
                <button key={id} onClick={() => setAudienceTab(id)} className={`rounded-full px-3.5 py-1.5 text-xs font-medium ring-1 active:scale-95 ${audienceTab === id ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{label}</button>
              ))}
            </div>
            {audienceTab === 'membros' ? (
              <div className="mt-3 space-y-2">
                {members.length === 0 && <p className="text-sm text-mist">Ninguém segue esta sala ainda.</p>}
                {members.map((m) => (
                  <button key={m.uid} onClick={() => { setProfilePeer(m); setShowAudience(false); }} className="flex w-full items-center gap-3 rounded-xl bg-panel px-3 py-2.5 text-left ring-1 ring-paper/10 active:scale-[0.99]">
                    <AvatarBadge name={m.name} color={m.color} size={36} fontSize={15} imageUrl={m.avatarUrl} />
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 font-bold text-paper">
                      <span className="min-w-0 truncate">{m.name}</span>
                      <RoomRoleSeal role={roomRoleFor(m.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView)} />
                    </span>
                    <span className="text-xs font-semibold text-faint/60">UID {m.uid}</span>
                  </button>
                ))}
              </div>
            ) : (audienceTab === 'admins' ? peers.filter((x) => isOfficialRoomView ? /^[1-9]\d*$/.test(x.meta.uid) && Number(x.meta.uid) <= 50 && !revokedUids.includes(x.meta.uid) : roomRoleFor(x.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, false)) : peers).length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">Ninguém aqui agora.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {(audienceTab === 'admins' ? peers.filter((x) => isOfficialRoomView ? /^[1-9]\d*$/.test(x.meta.uid) && Number(x.meta.uid) <= 50 && !revokedUids.includes(x.meta.uid) : roomRoleFor(x.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, false)) : peers).map((p) => (
                  <button
                    key={p.meta.peerId}
                    onClick={() => {
                      setProfilePeer({ uid: p.meta.uid, name: p.meta.name, color: p.meta.color, avatarUrl: p.meta.avatarUrl });
                      setShowAudience(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl bg-panel px-3 py-2.5 text-left ring-1 ring-paper/10 active:scale-[0.99]"
                  >
                    <AvatarBadge
                      name={p.meta.name}
                      color={p.meta.color}
                      size={36}
                      fontSize={15}
                      imageUrl={p.meta.avatarUrl}
                      frameId={p.meta.frame}
                      ownerUid={p.meta.uid}
                    />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 font-medium text-paper">
                      <span className="min-w-0 truncate">{displayName(p.meta.uid, p.meta.name)}</span>
                      <AdminBadges uid={canonicalStaffUid(p.meta.uid)} size={14} />
                      <RoomRoleSeal role={roomRoleFor(p.meta.uid, roomState.hostUid, roomAdmins, isHost ? profile.uid : undefined, isOfficialRoomView)} />
                    </span>
                    <span className="flex items-center gap-1 text-xs font-medium text-faint/60">
                      <Icon name={p.meta.micOn ? 'mic' : 'micOff'} size={13} />
                      {p.meta.micOn ? 'Mic ligado' : 'Ouvindo'}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <p className="mt-3 text-center text-xs text-faint/50">
              Toque numa pessoa para ver o perfil, presentear ou denunciar.
            </p>
          </div>
        </div>
      )}

      {profilePeer && (
        <UserProfile
          contact={profilePeer}
          me={profile}
          onBack={() => setProfilePeer(null)}
          onFollowChange={() => undefined}
          onJoinRoom={(r) => {
            setProfilePeer(null);
            if (onJoinRoom) onJoinRoom(r, r.hostUid === profile.uid);
            else showToast('Saia desta sala para entrar em outra.', { kind: 'warning' });
          }}
          onBlockChange={(uid) => {
            setBlockedTick((t) => t + 1);
            // Bloqueei o host: saio da sala dele.
            if (uid && uid === (room.hostUid ?? hostPeer?.meta.uid)) onLeave();
          }}
        />
      )}

      {showReportRoom && (roomState.hostUid ?? hostPeer?.meta.uid) && (
        <ReportSheet
          targetUid={(roomState.hostUid ?? hostPeer?.meta.uid) as string}
          targetName={roomState.name}
          targetType="room"
          reporterUid={profile.uid}
          onClose={() => setShowReportRoom(false)}
        />
      )}

      {reportPeer && (
        <ReportSheet
          targetUid={reportPeer.uid}
          targetName={displayName(reportPeer.uid, reportPeer.name)}
          targetType="user"
          reporterUid={profile.uid}
          onClose={() => setReportPeer(null)}
        />
      )}
    </div>
  );
}
