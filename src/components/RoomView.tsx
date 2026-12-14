import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, GiftEvent, Profile, RoomInfo } from '../lib/types';
import { safeColor } from '../lib/wireGuard';
import { randomUid } from '../lib/types';
import { GIFT_CATALOG, consumeBagGift } from '../lib/gifts';
import { XP_PER_GIFT, XP_PER_ROOM_JOIN } from '../lib/level';
import type { PeerState } from '../lib/voice';
import { createVoiceSdk } from '../lib/voice-sdk';
import type { SdkSnapshot, VoiceSdk } from '../lib/voice-sdk';
import { fetchRoomByCode, reportGift } from '../lib/roomsApi';
import * as db from '../lib/db';
import {
  loadAccessories,
  loadBlockedUids,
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
import { bubbleClassFor, bubbleStyleFor, waveClassFor } from '../lib/accessories';
import { KEYS } from '../lib/store';
import { chatTagFor, isAppOwner, OWNER_IMMUNITY_NOTICE } from '../lib/staff';
import { applyExtras } from '../lib/roomExtras';
import { wallpaperStyle } from '../lib/wallpapers';
import { displayName } from '../lib/remarks';
import { loadRoomFx, playEntryEffectSound, playGiftSound, saveRoomFx, unlockFxAudio, type RoomFxPrefs } from '../lib/fx';
import { notifyUser } from '../lib/push';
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
import { GiftAnimation } from './GiftAnimation';
import { AdminBadges } from './AdminBadge';
import { AvatarBadge, Icon } from './icons';
import Pet from './Pet';
import PetEmojiCard, { type PetReactionDef } from './PetEmojis';
import { ANIMATED_EMOJIS, AnimatedEmojiButton, AnimatedEmojiView, type AnimatedEmojiDef } from './AnimatedEmoji';
import SeatSheet from './SeatSheet';
import RankSheet, { type WealthHourEntry } from './RankSheet';
import GiftShopSheet from './GiftShopSheet';
import DmSheet from './DmSheet';
import VoicePlayer from './VoicePlayer';
import RechargeModal from './RechargeModal';
import RoomInfoPanel from './RoomInfoPanel';
import RoomEdit from './RoomEdit';
import UserProfile from './UserProfile';
import ReportSheet from './ReportSheet';
import RoomLudo, { LUDO_BOTS, newLudoState, ludoRoll, ludoMove, ludoQuit, botToken, type LudoState } from './RoomLudo';
import { ShopPanel } from './EuPanels';
import TasksPanel from './TasksPanel';
import AccessoriesPanel from './AccessoriesPanel';

interface RoomViewProps {
  room: RoomInfo;
  profile: Profile;
  gold: number;
  isHost: boolean;
  onGoldChange: (n: number) => void;
  onAwardXp: (n: number) => void;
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
  selected,
  volume,
  muted,
  onSelect,
  onAudioEl,
  onAudioBlocked,
}: {
  peer: PeerState;
  isSelf: boolean;
  selected: boolean;
  volume: number;
  muted: boolean;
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

  return (
    <div className="relative w-full">
      {peer.speaking && (
        <span
          className="pointer-events-none absolute inset-0 transition-all duration-150 ease-linear"
          style={{
            transform: `scale(${1 + (peer.audioLevel ?? 0) * 0.18})`,
            opacity: 0.45 + (peer.audioLevel ?? 0) * 0.55,
          }}
        >
          <span className={`absolute inset-0 rounded-full ${waveClassFor(peer.meta.wave) || 'ring-2 ring-goldmist'}`} />
          <span
            className={`absolute inset-0 rounded-full ${waveClassFor(peer.meta.wave) || 'ring-2 ring-goldmist'}`}
            style={{ transform: 'scale(1.18)', opacity: 0.45 }}
          />
        </span>
      )}
      <button
        onClick={onSelect}
        aria-label={peer.meta.name}
        className={`tile-enter relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-full ring-2 transition-all duration-300 ${
          peer.speaking ? 'speaking scale-[1.05] ring-goldmist' : 'ring-paper/15'
        } ${selected ? 'ring-brand' : ''}`}
        style={{ background: peer.meta.color + '33' }}
      >
        <span className="absolute inset-0">
          <AvatarBadge name={peer.meta.name} color={peer.meta.color} imageUrl={peer.meta.avatarUrl} frameId={peer.meta.frame} fill />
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
        <span
          className={`absolute right-0 top-0 flex items-center justify-center rounded-full ring-1 ring-paper/20 ${
            peer.meta.micOn
              ? 'h-5 w-5 bg-inkdeep/80 text-paper'
              : 'h-6 w-6 bg-red-500 text-white'
          }`}
          aria-label={peer.meta.micOn ? 'Microfone ligado' : 'Microfone desligado'}
        >
          <Icon name={peer.meta.micOn ? 'mic' : 'micOff'} size={peer.meta.micOn ? 11 : 13} />
        </span>
        {peer.meta.isHost && (
          <span className="absolute -top-0.5 left-0 flex h-5 w-5 items-center justify-center rounded-full bg-goldmist text-inkdeep ring-1 ring-paper/30">
            <Icon name="crown" size={11} />
          </span>
        )}
      </button>
    </div>
  );
}

type Tab = 'chat' | 'gifts';

/** Reações com emoji (pedido do Gabriel): tocam e voam na tela de todo mundo. */
const REACTION_EMOJIS = ['❤️', '😂', '👏', '🔥', '😮', '🎉', '😍', '👍'];

/** TAG da hierarquia da staff no chat da sala (medalha + texto), antes do nome. */
function StaffChatTag({ uid, roomOwnerUid, displayTag }: { uid?: string; roomOwnerUid?: string; displayTag?: string | null }) {
  const tag = chatTagFor(uid, roomOwnerUid, displayTag);
  if (!tag) return null;
  return (
    <span
      className={`${tag.tagClass} mr-1.5 inline-flex items-center rounded-full px-1.5 py-px align-middle text-[10px] font-black uppercase tracking-wide text-white`}
    >
      <Icon name={tag.medal} size={10} className="mr-0.5 shrink-0" />
      {tag.label}
    </span>
  );
}

export default function RoomView({ room, profile, gold, isHost, onGoldChange, onAwardXp, onLeave, onJoinRoom }: RoomViewProps) {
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
  // Ouvinte entra sem microfone: o mic começa desligado e só liga quando
  // o usuário sobe no palco. Sala só de voz — não há câmera.
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  void camOn;
  const [tab, setTab] = useState<Tab>('chat');
  const [chatText, setChatText] = useState('');
  const [selectedPeer, setSelectedPeer] = useState<string | null>(null);
  const [giftTarget, setGiftTarget] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  // Item 9 — efeitos da sala: chaves do usuário, presente grande em tela
  // cheia, efeito de entrada e folha de configurações.
  const [roomFx, setRoomFx] = useState<RoomFxPrefs>(() => loadRoomFx());
  const [bigGift, setBigGift] = useState<BigGift | null>(null);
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
  const peersRef = useRef<PeerState[]>([]);
  const [showFxSettings, setShowFxSettings] = useState(false);
  // Combo: mesmo presente, do mesmo remetente p/ o mesmo destino, em até 5 s.
  const comboRef = useRef({ key: '', count: 0, at: 0 });
  // Efeito de entrada: quando cada UID foi visto pela primeira vez nesta
  // sala e para quem o efeito já tocou (não repete ao trocar de
  // cadeira/mic; quem sai e volta dispara de novo).
  const entrySeenRef = useRef<Map<string, number> | null>(null);
  const entryShownRef = useRef<Set<string>>(new Set());
  const [showRecharge, setShowRecharge] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState<Set<string>>(new Set());
  const [peerAudio, setPeerAudio] = useState<Record<string, PeerAudioSetting>>({});
  // Chat do Supabase (null = sala só local / sem Supabase: chat via PeerJS).
  const [sbChat, setSbChat] = useState<ChatMessage[] | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  // Sala exibida (com extras locais: capa, anúncio, etiquetas).
  const [roomState, setRoomState] = useState<RoomInfo>(() => applyExtras(room));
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
      const fresh = await fetchRoomByCode(room.code);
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
          coverUrl: fresh.coverUrl ?? cur.coverUrl,
          name: fresh.name,
          welcomeMessage: fresh.welcomeMessage ?? cur.welcomeMessage,
          announcement: fresh.announcement ?? cur.announcement,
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
  const [showGames, setShowGames] = useState(false);
  // Card de jogos da sala (botão Jogos da barra de baixo): lista os jogos.
  const [showGamesCard, setShowGamesCard] = useState(false);
  // Engrenagem no topo: menu da sala (Convidar / Sala / Efeitos / Sair).
  const [showGearMenu, setShowGearMenu] = useState(false);
  // Faixa de digitar do palco: abre pelo botão de chat da barra de ícones
  // (na plateia o campo já está na barra). Fechar o teclado esconde a faixa.
  const [showChatInput, setShowChatInput] = useState(false);
  const chatBlurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Centro de Diversão (3 pontinhos no topo): Loja, acessórios, tarefas, jogos.
  const [showFunCenter, setShowFunCenter] = useState(false);
  const [funPanel, setFunPanel] = useState<'none' | 'shop' | 'accessories' | 'tasks'>('none');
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
  // Folha de ações da cadeira (abre ao tocar numa cadeira): Subir, Convidar,
  // Silenciar, Trancar/Destrancar o assento e Silenciar todos (dono).
  const [seatSheet, setSeatSheet] = useState<{ seat: number; peerId: string | null } | null>(null);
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
  // Seguir a sala: o usuário vira membro da sala (migração 014).
  const [following, setFollowing] = useState(() => isFollowingRoom(room.code, profile.uid));
  const [members, setMembers] = useState<Contact[]>(() => loadRoomFollowersLocal(room.code));
  // Funções estilo SoulChill: administradores da sala, lista negra da sala
  // e saco da sorte (lucky bag) — via canal custom da sala.
  const [roomAdmins, setRoomAdmins] = useState<string[]>([]);
  const [seatCount, setSeatCount] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(`fallou.seatCount.${room.code}`));
      return [4, 8, 12, 15].includes(n) ? n : 8;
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
  const [luckyBag, setLuckyBag] = useState<{ id: string; fromName: string; total: number; parts: number; grabbed: boolean } | null>(null);
  const [showLucky, setShowLucky] = useState(false);
  const [youtube, setYoutube] = useState<{ videoId: string; title: string } | null>(null);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [mutedUids, setMutedUids] = useState<string[]>([]);
  const [inviteOnly, setInviteOnly] = useState(false);
  const [ludo, setLudo] = useState<LudoState | null>(null);
  const [ludoWaiting, setLudoWaiting] = useState<number | null>(null);
  const [ludoInvited, setLudoInvited] = useState<string[]>([]);
  const ludoRef = useRef<LudoState | null>(null);
  ludoRef.current = ludo;
  const isHostRef = useRef(isHost);
  isHostRef.current = isHost;

  const ludoTimerRef = useRef<number | null>(null);
  const ludoInvitedRef = useRef<string[]>([]);
  ludoInvitedRef.current = ludoInvited;
  useEffect(
    () => () => {
      if (ludoTimerRef.current !== null) window.clearInterval(ludoTimerRef.current);
    },
    [],
  );
  const startLudo = () => {
    if (!isHost || ludoTimerRef.current !== null) return;
    setLudoWaiting(10);
    let left = 10;
    const timer = window.setInterval(() => {
      left -= 1;
      setLudoWaiting(left > 0 ? left : null);
      if (left > 0) return;
      window.clearInterval(timer);
      ludoTimerRef.current = null;
      const seated = peersRef.current
        .filter((x) => x.meta.onStage || ludoInvitedRef.current.includes(x.meta.uid))
        .sort((a, b) => a.meta.seat - b.meta.seat)
        .slice(0, 4)
        .map((x) => ({ uid: x.meta.uid, name: x.meta.name }));
      const players = [...seated];
      const bots = [...LUDO_BOTS].sort(() => Math.random() - 0.5);
      while (players.length < 4 && bots.length) players.push(bots.pop()!);
      const state = newLudoState(players);
      setLudo(state);
      engineRef.current?.sendCustom({ kind: 'ludo-state', state });
    }, 1000);
    ludoTimerRef.current = timer;
  };

  // Bots jogam pelo aparelho do dono, dado justo, sem falar nada.
  useEffect(() => {
    if (!isHost || !ludo || ludo.winner !== null) return;
    const current = ludo.players[ludo.turn];
    if (!current?.bot) return;
    const t = window.setTimeout(() => {
      const cur = ludoRef.current;
      if (!cur || cur.winner !== null || !cur.players[cur.turn]?.bot) return;
      const next = cur.rolled ? ludoMove(cur, botToken(cur)) : ludoRoll(cur);
      setLudo(next);
      engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
    }, 1100);
    return () => window.clearTimeout(t);
  }, [isHost, ludo]);
  const [showYoutube, setShowYoutube] = useState(false);
  const [ytLink, setYtLink] = useState('');
  const [wheel, setWheel] = useState<{ names: string[]; winner: string; spinning: boolean } | null>(null);
  const [showTrumpet, setShowTrumpet] = useState(false);
  const [trumpetText, setTrumpetText] = useState('');
  const [bullets, setBullets] = useState<{ id: string; text: string; name: string; top: number }[]>([]);
  const [showBullet, setShowBullet] = useState(false);
  const [bulletText, setBulletText] = useState('');
  const [seatTheme, setSeatTheme] = useState<string>(() => { try { return localStorage.getItem(`fallou.seatTheme.${room.code}`) ?? 'padrao'; } catch { return 'padrao'; } });
  const [treasureClaimed, setTreasureClaimed] = useState(false);
  const [pkPunish, setPkPunish] = useState('');
  const pkPunishRef = useRef('');
  pkPunishRef.current = pkPunish;
  const luckyRef = useRef<{ id: string; total: number; parts: number; grabbedBy: Set<string>; remaining: number } | null>(null);
  // Quem mandou o saco da sorte vigente (só ele distribui o resultado).
  const luckyBagOwnerRef = useRef<{ id: string; fromUid: string } | null>(null);
  const roomAdminsRef = useRef<string[]>([]);
  roomAdminsRef.current = roomAdmins;
  const goldRef = useRef(gold);
  goldRef.current = gold;
  const isRoomAdmin = isHost || roomAdmins.includes(profile.uid);
  useEffect(() => { engineRef.current?.setModerator(isRoomAdmin); }, [isRoomAdmin]);
  // PK local: desafio de presentes de 3 minutos entre dois participantes do palco.
  const [showPk, setShowPk] = useState(false);
  const [pkOpponent, setPkOpponent] = useState<string | null>(null);
  const [pk, setPk] = useState<{
    aName: string;
    bName: string;
    endsAt: number;
    startTotals: Record<string, number>;
  } | null>(null);
  const [pkLeft, setPkLeft] = useState(0);
  const [pkWinner, setPkWinner] = useState<string | null>(null);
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

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const engine = createVoiceSdk({
      roomCode: room.code,
      roomDbId: room.dbId,
      hostUid: room.hostUid,
      profile,
      isHost,
      cb: {
      onSnapshot: (s) => {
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
            if (!seen.has(p.meta.uid)) seen.set(p.meta.uid, now);
            if (p.meta.uid === profile.uid) continue;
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
        setError('Você foi expulso da sala pelo host.');
      },
      onReaction: (event) => {
        setReactionCount((c) => c + 1);
        setEmojiFloats((cur) => [
          ...cur.slice(-5),
          { id: `${Date.now()}-${Math.random()}`, emoji: event.emoji, animId: event.animId, left: 15 + Math.random() * 70 },
        ]);
        window.setTimeout(() => setEmojiFloats((cur) => cur.slice(1)), 2900);
      },
      onStageDenied: () => {
        showToast('O palco está cheio no momento. Tente de novo mais tarde.');
      },
      onCustom: (msg, senderUid) => {
        // Autorização por remetente real (auditoria 2026-12-13): antes
        // qualquer participante disparava cinema/YouTube/blacklist/mute/
        // admins na tela de todo mundo com cliente modificado.
        const senderIsHost = senderUid === room.hostUid || (isHostRef.current && senderUid === profile.uid);
        const senderIsRoomAdmin = senderIsHost || senderUid === '1' || roomAdminsRef.current.includes(senderUid);
        const hostOnly = ['room-admins', 'seat-count', 'seat-theme', 'ludo-state', 'ludo-close'];
        const adminOnly = ['youtube', 'cinema', 'room-blacklist', 'room-mute', 'stage-mode'];
        if (hostOnly.includes(msg.kind) && !senderIsHost && senderUid !== '1') return;
        if (adminOnly.includes(msg.kind) && !senderIsRoomAdmin) return;
        if (msg.kind === 'lucky-result' && luckyBagOwnerRef.current?.fromUid !== senderUid) return;
        if (msg.kind === 'seat-count') {
          if ([4, 8, 12, 15].includes(msg.count)) setSeatCount(msg.count);
        } else if (msg.kind === 'ludo-state') {
          setLudo(msg.state as LudoState);
          setShowGames(true);
        } else if (msg.kind === 'ludo-roll') {
          if (isHostRef.current && ludoRef.current && ludoRef.current.players[ludoRef.current.turn]?.uid === msg.uid) {
            const next = ludoRoll(ludoRef.current);
            setLudo(next);
            engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
          }
        } else if (msg.kind === 'ludo-move') {
          if (isHostRef.current && ludoRef.current && ludoRef.current.players[ludoRef.current.turn]?.uid === msg.uid) {
            const next = ludoMove(ludoRef.current, msg.token);
            setLudo(next);
            engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
          }
        } else if (msg.kind === 'ludo-quit') {
          if (isHostRef.current && ludoRef.current) {
            const next = ludoQuit(ludoRef.current, msg.uid);
            setLudo(next);
            engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
          }
        } else if (msg.kind === 'ludo-close') {
          setLudo(null);
          setShowGames(false);
        } else if (msg.kind === 'room-mute') {
          setMutedUids((cur) => msg.muted ? [...new Set([...cur, msg.uid])] : cur.filter((u) => u !== msg.uid));
          if (msg.uid === profile.uid && !isAppOwner(profile.uid)) {
            if (msg.muted) { setMicOn(false); engineRef.current?.setMic(false); showToast('Você foi mutado pelo dono ou admin da sala'); }
            else showToast('Você foi desmutado, pode falar');
          }
        } else if (msg.kind === 'stage-mode') {
          setInviteOnly(msg.inviteOnly);
          engineRef.current?.setInviteOnly(msg.inviteOnly);
          showToast(msg.inviteOnly ? 'Agora só sobe quem for convidado' : 'Sala aberta: qualquer um pode subir');
        } else if (msg.kind === 'room-blacklist') {
          setBlacklist(msg.list);
          try { localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(msg.list)); } catch { /* ignora */ }
          if (msg.list.some((b) => b.uid === profile.uid && b.until > Date.now()) && !isAppOwner(profile.uid)) {
            showToast('Você foi banido desta sala');
            onLeave();
          }
        } else if (msg.kind === 'cinema') {
          setCinemaMode(msg.on);
          if (msg.on) {
            const self = peersRef.current.find((x) => x.meta.uid === profile.uid);
            if (self?.meta.onStage && (self.meta.seat === 0 || self.meta.seat > 4)) {
              engineRef.current?.leaveSeat();
              setMicOn(false);
              showToast('Modo Cinema: você desceu para a plateia');
            }
          }
          showToast(msg.on ? 'Modo Cinema ligado' : 'Modo Cinema desligado');
        } else if (msg.kind === 'youtube') {
          setYoutube({ videoId: msg.videoId, title: msg.title });
          showToast('Vídeo/música tocando na sala');
        } else if (msg.kind === 'wheel') {
          setWheel({ names: msg.names, winner: msg.winner, spinning: true });
          window.setTimeout(() => setWheel((w) => (w ? { ...w, spinning: false } : w)), 2600);
        } else if (msg.kind === 'bullet') {
          const id = `${Date.now()}-${Math.random()}`;
          setBullets((cur) => [...cur.slice(-7), { id, text: msg.text.slice(0, 60), name: msg.name, top: 12 + Math.random() * 30 }]);
          window.setTimeout(() => setBullets((cur) => cur.filter((b) => b.id !== id)), 7000);
        } else if (msg.kind === 'seat-theme') {
          setSeatTheme(msg.theme);
        } else if (msg.kind === 'room-admins') {
          setRoomAdmins(msg.uids.filter((u) => typeof u === 'string').slice(0, 20));
        } else if (msg.kind === 'lucky-bag') {
          luckyBagOwnerRef.current = { id: msg.id, fromUid: msg.fromUid }; setLuckyBag({ id: msg.id, fromName: msg.fromName, total: msg.total, parts: msg.parts, grabbed: msg.fromUid === profile.uid });
          showToast(`${msg.fromName} mandou um saco da sorte de ${msg.total} ouros!`);
        } else if (msg.kind === 'lucky-grab') {
          // Quem mandou o saco distribui: parte aleatória do restante.
          const bag = luckyRef.current;
          if (!bag || bag.id !== msg.bagId || bag.grabbedBy.has(msg.uid) || bag.remaining <= 0) return;
          bag.grabbedBy.add(msg.uid);
          const left = bag.parts - bag.grabbedBy.size;
          const amount = left <= 0 ? bag.remaining : Math.max(1, Math.floor(Math.random() * (bag.remaining - left)) + 1);
          bag.remaining -= amount;
          engineRef.current?.sendCustom({ kind: 'lucky-result', bagId: bag.id, uid: msg.uid, amount });
        } else if (msg.kind === 'lucky-result' && msg.uid === profile.uid) {
          onGoldChange(goldRef.current + msg.amount);
          showToast(`Você pegou ${msg.amount} ouros do saco da sorte!`);
          setLuckyBag(null);
        }
      },
      onGift: (event) => {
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
            color: def?.color ?? '#a855f7',
            price: event.price * (event.qty ?? 1),
            fromName: event.fromName,
            at: event.at,
          });
        }
        // Item 9 — animação grande em tela cheia + combo + som do presente.
        const key = `${event.giftId}|${event.fromName}|${event.toPeerId}`;
        const now = Date.now();
        const c = comboRef.current;
        if (c.key === key && now - c.at < 5000) c.count += event.qty ?? 1;
        else {
          c.key = key;
          c.count = event.qty ?? 1;
        }
        c.at = now;
        setBigGift({ event, combo: c.count, key: now });
        playGiftSound(event.giftId);
        // Fatia 4 — o presente voa da cadeira de quem enviou até a de quem
        // recebeu. Só quando os dois estão no palco; na plateia não há
        // cadeira para medir, aí fica só a animação grande.
        const all = peersRef.current;
        const from = event.fromPeerId
          ? all.find((p) => p.meta.peerId === event.fromPeerId)
          : all.find((p) => p.meta.name === event.fromName);
        const to = all.find((p) => p.meta.peerId === event.toPeerId);
        const fromSeat = from && from.meta.onStage ? from.meta.seat : null;
        const toSeat = to && to.meta.onStage ? to.meta.seat : null;
        if (fromSeat !== null && toSeat !== null && fromSeat !== toSeat) {
          const fromEl = seatElsRef.current[fromSeat];
          const toEl = seatElsRef.current[toSeat];
          if (fromEl && toEl) {
            const fr = fromEl.getBoundingClientRect();
            const tr = toEl.getBoundingClientRect();
            const fly: GiftFlyItem = {
              id: Date.now() + Math.random(),
              giftId: event.giftId,
              fromX: fr.left + fr.width / 2,
              fromY: fr.top + fr.height * 0.35,
              toX: tr.left + tr.width / 2,
              toY: tr.top + tr.height * 0.35,
            };
            setGiftFlies((cur) => [...cur.slice(-2), fly]);
          }
        }
      },
      onNotice: (msg) => {
        showToast(msg);
      },
      },
    });
    engineRef.current = engine;
    recordJoinedRoom(room.code);
    roomSinceRef.current = Date.now();
    engine.start().catch((e: unknown) => {
      setError('Não consegui conectar à sala. Verifique sua internet e entre de novo. ' + String(e));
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
  const chatRaw = sbChat ?? snap?.chat ?? [];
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
  const chat = [...(chatNotice ? [chatNotice] : []), ...chatRaw.filter((m) => !m.uid || !blockedUids.has(m.uid))];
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

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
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
  const seatPending = snap?.seatPending ?? false;
  // Convites do host para a cadeira: os meus (para aceitar/recusar) e os
  // que eu enviei como host (aguardando resposta).
  const seatInvites = snap?.seatInvites ?? [];
  const sentSeatInvites = snap?.sentSeatInvites ?? [];
  

  // Contagem regressiva do PK (3 minutos).
  useEffect(() => {
    if (!pk) return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((pk.endsAt - Date.now()) / 1000));
      setPkLeft(left);
      if (left <= 0) {
        window.clearInterval(id);
        const totals: Record<string, number> = {};
        for (const e of leaderboardRef.current) totals[e.name] = e.total;
        const scoreA = (totals[pk.aName] ?? 0) - (pk.startTotals[pk.aName] ?? 0);
        const scoreB = (totals[pk.bName] ?? 0) - (pk.startTotals[pk.bName] ?? 0);
        const winner = scoreA === scoreB ? 'Empate!' : scoreA > scoreB ? pk.aName : pk.bName;
        setPkWinner(winner);
        setPk(null);
        const loser = winner === 'Empate!' ? null : winner === pk.aName ? pk.bName : pk.aName;
        showToast(
          winner === 'Empate!'
            ? 'PK terminou em empate!'
            : `${winner} venceu o PK! (${Math.max(scoreA, scoreB)} ouros)${loser && pkPunishRef.current ? ` Punição de ${loser}: ${pkPunishRef.current}` : ''}`,
        );
      }
    }, 500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);

  const toggleSeatLock = (seat: number) => {
    if (!isRoomAdmin) {
      showToast('Só o dono ou admin da sala pode trancar cadeiras.');
      return;
    }
    const locked = lockedSeats.includes(seat);
    if (!locked) {
      const occupant = peers.find((x) => x.meta.onStage && x.meta.seat === seat);
      if (occupant && occupant.meta.peerId !== snap?.selfId && !isAppOwner(occupant.meta.uid)) {
        engineRef.current?.removeFromStage(occupant.meta.peerId);
        showToast(`${occupant.meta.name} foi para a plateia e a cadeira Nº${seat} foi trancada`);
        engineRef.current?.lockSeat(seat, true);
        return;
      }
    }
    engineRef.current?.lockSeat(seat, !locked);
    showToast(locked ? `Cadeira Nº${seat} destrancada` : `Cadeira Nº${seat} trancada`);
  };

  // Fatia 5 — "Convidar" abre a lista de amigos (a cópia do link continua
  // dentro da folha).
  const [showInviteFriends, setShowInviteFriends] = useState(false);

  // Reação com emoji: viaja pelo canal de dados do motor para todo mundo na sala.
  const sendReaction = (emoji: string) => {
    engineRef.current?.sendReaction(emoji);
  };

  /** Reação com emoji animado (Noto): voa na tela de todo mundo na sala. */
  const sendAnimatedReaction = (def: AnimatedEmojiDef) => {
    engineRef.current?.sendReaction(def.emoji, def.id);
    setShowEmojiSheet(false);
  };

  /** Reação com emoji do pet: o emoji voa para todo mundo e o pet sobe na
   * tela com corações — efeito fofo que aquece a sala um pouco. */
  const sendPetReaction = (def: PetReactionDef) => {
    engineRef.current?.sendReaction(def.emoji);
    setPetFloats((cur) => [...cur.slice(-3), { id: `${Date.now()}-${Math.random()}`, left: 15 + Math.random() * 70 }]);
    window.setTimeout(() => setPetFloats((cur) => cur.slice(1)), 2900);
    setPetReactions((c) => c + 1);
    setShowEmojiSheet(false);
  };

  /** Silenciar todos no palco (só o host): muta cada um pelo motor. */
  const muteAllOnStage = () => {
    if (!isRoomAdmin) return;
    let n = 0;
    let ownerSkipped = false;
    for (const p of stage) {
      if (p.meta.peerId === snap?.selfId) continue;
      // Imunidade do UID 1: silenciar todos nunca silencia o dono do app.
      if (isAppOwner(p.meta.uid)) {
        ownerSkipped = true;
        continue;
      }
      engineRef.current?.hostMute(p.meta.peerId);
      n += 1;
    }
    const base =
      n > 0 ? `Todos no palco foram silenciados (${n})` : 'Ninguém no palco para silenciar';
    showToast(ownerSkipped ? `${base}. O dono do app não é silenciado.` : base);
  };

  /** Administradores da sala (estilo SoulChill): o dono nomeia, todos veem. */
  const toggleRoomAdmin = (uid: string, name: string) => {
    if (!isHost) return;
    const next = roomAdmins.includes(uid) ? roomAdmins.filter((u) => u !== uid) : [...roomAdmins, uid];
    setRoomAdmins(next);
    engineRef.current?.sendCustom({ kind: 'room-admins', uids: next });
    showToast(roomAdmins.includes(uid) ? `${name} não é mais admin da sala` : `${name} agora é admin da sala`);
  };

  /** Lista negra da sala: expulsa agora e bloqueia a volta pelo tempo escolhido. */
  const banFromRoom = (uid: string, name: string, peerId: string, hours: number) => {
    if (!isRoomAdmin || isAppOwner(uid)) return;
    const next = [...blacklist.filter((b) => b.uid !== uid), { uid, name, until: Date.now() + hours * 3600_000 }];
    setBlacklist(next);
    try { localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next)); } catch { /* ignora */ }
    engineRef.current?.sendCustom({ kind: 'room-blacklist', list: next });
    engineRef.current?.hostKick(peerId);
    showToast(`${name} foi banido desta sala por ${hours}h`);
  };

  /** Saco da sorte: pago em ouros, quem pegar primeiro leva partes aleatórias. */
  const sendLuckyBag = (total: number, parts: number) => {
    if (gold < total) { showToast('Ouros insuficientes para o saco da sorte'); return; }
    onGoldChange(gold - total);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    luckyRef.current = { id, total, parts, grabbedBy: new Set(), remaining: total };
    luckyBagOwnerRef.current = { id, fromUid: profile.uid };
    engineRef.current?.sendCustom({ kind: 'lucky-bag', id, fromUid: profile.uid, fromName: profile.name, total, parts });
    setShowLucky(false);
  };

  /** YouTube/música junto na sala: host cola o link, todo mundo assiste. */
  const startYoutube = () => {
    let videoId = '';
    try {
      const u = new URL(ytLink.trim());
      const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        videoId = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,20})$/)?.[1] ?? '';
      } else if (host === 'youtu.be') {
        videoId = u.pathname.match(/^\/([A-Za-z0-9_-]{6,20})$/)?.[1] ?? '';
      }
    } catch { videoId = ''; }
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) { showToast('Cole um link válido do YouTube'); return; }
    engineRef.current?.sendCustom({ kind: 'youtube', videoId, title: 'Vídeo da sala', startedAt: Date.now() });
    setShowYoutube(false);
    setYtLink('');
  };

  /** Roleta da sorte: gira entre quem está no palco (sem aposta). */
  const spinWheel = () => {
    const names = stage.map((x) => x.meta.name);
    if (names.length < 2) { showToast('Precisa de pelo menos 2 pessoas no palco'); return; }
    const winner = names[Math.floor(Math.random() * names.length)];
    engineRef.current?.sendCustom({ kind: 'wheel', names, winner });
  };

  /** Megafone: anúncio pago para todos os usuários (DM de cada um). */
  const sendTrumpet = async () => {
    const text = trumpetText.trim();
    if (!text) return;
    if (gold < 500) { showToast('Megafone custa 500 ouros'); return; }
    onGoldChange(gold - 500);
    setShowTrumpet(false);
    setTrumpetText('');
    const all = await db.listRecentProfiles(100);
    const targets = (all ?? []).filter((c) => c.uid !== profile.uid && !c.banned);
    let sent = 0;
    for (const c of targets) {
      const ok = await db.sendDirectMessage(profile.uid, c.uid, `Megafone de ${profile.name}: ${text} (sala ${roomState.code})`);
      if (ok) sent += 1;
    }
    showToast(sent > 0 ? `Megafone enviado para ${sent} pessoas` : 'Megafone não chegou a ninguém agora');
  };

  /** Seguir/deixar de seguir a sala: o usuário vira membro da sala (migração 014). */
  const toggleFollow = () => {
    if (following) {
      void unfollowRoom(room.code, room.dbId, profile.uid);
      setMembers((cur) => cur.filter((c) => c.uid !== profile.uid));
      setFollowing(false);
      showToast('Você deixou de seguir esta sala');
      return;
    }
    const me: Contact = {
      uid: profile.uid,
      name: profile.name,
      color: profile.color,
      avatarUrl: profile.avatarUrl,
      isAdmin: profile.isAdmin,
    };
    void followRoom(room.code, room.dbId, me);
    setMembers((cur) => (cur.some((c) => c.uid === me.uid) ? cur : [...cur, me]));
    setFollowing(true);
    showToast('Você agora é membro desta sala');
  };

  const startPk = () => {
    if (!pkOpponent) return;
    const opp = peers.find((p) => p.meta.peerId === pkOpponent);
    if (!opp) return;
    const startTotals: Record<string, number> = {};
    for (const e of leaderboard) startTotals[e.name] = e.total;
    setPk({ aName: profile.name, bName: opp.meta.name, endsAt: Date.now() + 180_000, startTotals });
    setPkWinner(null);
    setPkLeft(180);
    setShowPk(false);
    showToast(`PK iniciado: você x ${opp.meta.name} — 3 minutos!`);
  };

  const pkScores = pk
    ? {
        a: (leaderboard.find((e) => e.name === pk.aName)?.total ?? 0) - (pk.startTotals[pk.aName] ?? 0),
        b: (leaderboard.find((e) => e.name === pk.bName)?.total ?? 0) - (pk.startTotals[pk.bName] ?? 0),
      }
    : null;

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
    if (!isHost) return;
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
      if (sbChatRef.current !== null && room.dbId) {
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
  useEffect(() => {
    if (!room.dbId || !db.isSupabaseConfigured()) return;
    const roomId = room.dbId;
    void db.joinRoom(roomId, profile.uid, profile.name, isHost);
    void db.deleteOldRoomMessages(roomId);
    void db.listMessages(roomId).then((msgs) => {
      if (msgs) setSbChat(freshOnly(msgs));
    });
    const cleanupId = window.setInterval(() => {
      void db.deleteOldRoomMessages(roomId);
    }, 60000);
    let pollId: number | undefined;
    const fallbackTimer = window.setTimeout(() => {
      pollId = window.setInterval(() => {
        void db.listMessages(roomId).then((msgs) => {
          if (msgs) setSbChat(freshOnly(msgs));
        });
      }, 5000);
    }, 3000);
    const unsubscribe = db.subscribeMessages(
      roomId,
      (msg) => {
        setSbChat((cur) => {
          if (!cur) return [msg];
          if (cur.some((m) => m.id === msg.id)) return cur;
          return [...cur, msg].slice(-200);
        });
      },
      (ok) => {
        if (ok) {
          window.clearTimeout(fallbackTimer);
          if (pollId !== undefined) window.clearInterval(pollId);
        }
      },
    );
    return () => {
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

  // Lista negra: se a pessoa banida voltar e eu for dono/admin, expulsa de novo.
  useEffect(() => {
    if (!isRoomAdmin || blacklist.length === 0) return;
    for (const p of peers) {
      if (p.meta.uid !== profile.uid && !isAppOwner(p.meta.uid) && blacklist.some((b) => b.uid === p.meta.uid && b.until > Date.now())) {
        engineRef.current?.hostKick(p.meta.peerId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peers.map((p) => p.meta.uid).join(','), blacklist, isRoomAdmin]);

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
  const targetPeer =
    otherPeers.find((p) => p.meta.peerId === giftTarget) ??
    otherPeers.find((p) => p.meta.isHost) ??
    otherPeers[0] ??
    null;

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
        color: '#a855f7',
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

  const setPeerVolume = (peerId: string, volume: number) => {
    setPeerAudio((prev) => ({ ...prev, [peerId]: { ...audioFor(peerId), volume } }));
  };

  const togglePeerMuted = (peerId: string) => {
    setPeerAudio((prev) => {
      const cur = audioFor(peerId);
      return { ...prev, [peerId]: { ...cur, muted: !cur.muted } };
    });
  };

  const toggleMic = () => {
    if (!micOn && mutedUids.includes(profile.uid) && !isAppOwner(profile.uid)) {
      showToast('Você foi mutado. Só o dono ou admin da sala pode te desmutar.');
      return;
    }
    const next = !micOn;
    setMicOn(next);
    engineRef.current?.setMic(next);
  };

  // Microfone da barra de baixo: no palco muta/desmuta; na plateia avisa
  // que é preciso subir numa cadeira para falar.
  const toggleCam = () => {
    if (!onStage) { showToast('Suba no palco para ligar a câmera.'); return; }
    const next = !camOn;
    setCamOn(next);
    engineRef.current?.setCam(next);
    showToast(next ? 'Câmera ligada' : 'Câmera desligada');
  };
  void toggleCam;

  const handleMicButton = () => {
    if (onStage) toggleMic();
    else showToast('Suba no palco para falar — toque numa cadeira vazia.');
  };

  const sendChat = () => {
    const text = chatText.trim();
    if (!text) return;
    setChatText('');
    recordMessageSent();
    if (sbChat !== null && room.dbId) {
      // Chat compartilhado: salva no Supabase (o Realtime devolve para todos).
      void db
        .sendMessage(room.dbId, profile.uid, profile.name, text.slice(0, 200), undefined, {
          bubble: loadAccessories().equipped['bubble'],
        })
        .then((msg) => {
        if (msg) {
          setSbChat((cur) => {
            if (!cur) return [msg];
            if (cur.some((m) => m.id === msg.id)) return cur;
            return [...cur, msg].slice(-200);
          });
        } else {
          // Falhou: manda pelo PeerJS como antes.
          engineRef.current?.sendChat(text.slice(0, 200));
        }
      });
      return;
    }
    engineRef.current?.sendChat(text.slice(0, 200));
  };

  const sendGift = (giftId: string, qty = 1, fromBag = false) => {
    const gift = GIFT_CATALOG.find((g) => g.id === giftId);
    const engine = engineRef.current;
    if (!gift || !engine || !targetPeer) return;
    const count = fromBag ? 1 : Math.max(1, Math.min(100, Math.floor(qty) || 1));
    const recipients = giftToAll && !fromBag ? stage.filter((x) => x.meta.peerId !== snap?.selfId) : [targetPeer];
    if (recipients.length === 0) { showToast('Ninguém no palco para receber'); return; }
    const total = fromBag ? 0 : gift.price * count * recipients.length;
    if (fromBag && !consumeBagGift(profile.uid, gift.id)) {
      showToast('Esse presente não está mais na sua bolsa');
      return;
    }
    if (gold < total) {
      showToast('Ouros insuficientes — recarregue para mandar esse presente');
      setShowRecharge(true);
      return;
    }
    onGoldChange(gold - total);
    onAwardXp(XP_PER_GIFT * count);
    recordGiftSent(total);
    for (const targetPeer of recipients) {
      const event: GiftEvent = {
        id: randomUid(),
        giftId: gift.id,
        icon: gift.icon,
        giftName: gift.name,
        price: gift.price,
        fromName: profile.name,
        fromAvatar: profile.avatar,
        fromPeerId: engine.myPeerId,
        toName: targetPeer.meta.name,
        toPeerId: targetPeer.meta.peerId,
        at: Date.now(),
        qty: count,
      };
      engine.sendGift(event);
      void reportGift({
        roomCode: room.code,
        giftId: gift.id,
        fromName: profile.name,
        toName: targetPeer.meta.name,
        price: gift.price * count,
      });
      // Histórico compartilhado: registra o presente no Supabase quando a sala está no banco.
      if (room.dbId) {
        void db.logGift(room.dbId, profile.uid, targetPeer.meta.uid, gift.id, gift.price * count);
      }
    }
    // Push (item 10): avisa quem recebeu o presente (best-effort).
    void notifyUser(targetPeer.meta.uid, profile.uid, 'gift', {
      actorName: profile.name,
      giftName: gift.name,
      count,
      roomName: roomState.name,
    });
    showToast(
      recipients.length > 1
        ? `${gift.name} enviado para todos no palco (${recipients.length})!`
        : count > 1
          ? `${count}× ${gift.name} enviado para ${targetPeer.meta.name}!`
          : `${gift.name} enviado para ${targetPeer.meta.name}!`,
    );
  };

  if (error) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-ink px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-paper/10 text-paper">
          <Icon name="close" size={28} />
        </div>
        <h2 className="mt-4 text-xl font-bold text-paper">Não foi possível entrar na sala</h2>
        <p className="mt-2 max-w-sm text-sm text-faint/70">{error}</p>
        <button
          onClick={onLeave}
          className="mt-6 rounded-full bg-brand px-6 py-3 text-sm font-bold text-paper active:scale-95"
        >
          Voltar ao lobby
        </button>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-full flex-col bg-ink"
      style={wallpaperStyle(roomState.coverUrl)}
      onPointerDown={() => {
        // qualquer toque na sala serve de gesto para desbloquear o áudio
        unlockFxAudio();
        if (audioBlocked.size > 0) unlockAllAudio();
        else engineRef.current?.unlockAudio();
      }}
    >
      {/* topo da sala — toque para abrir as informações da sala */}
      <header className="sticky top-0 z-30 border-b border-paper/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
          <button
            onClick={onLeave}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-95"
            aria-label="Sair da sala"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <button onClick={() => setShowInfo(true)} className="min-w-0 flex-1 text-left active:opacity-80">
            <p className="truncate font-bold text-paper">{roomState.name}</p>
            <p className="truncate text-xs text-faint/60">
              ID da sala: {roomState.code}
            </p>
          </button>
          <button
            onClick={toggleFollow}
            className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ring-1 active:scale-95 ${
              following ? 'bg-paper/10 text-paper ring-paper/20' : 'bg-brand text-paper ring-brand'
            }`}
            aria-label={following ? 'Deixar de seguir esta sala' : 'Seguir esta sala'}
          >
            <Icon name="heart" size={14} />
            {following ? 'Seguindo' : 'Seguir'}
          </button>
          <button
            onClick={() => setShowRank(true)}
            className="flex shrink-0 items-center gap-1 rounded-full bg-paper/10 px-2.5 py-1.5 text-xs font-bold text-mist ring-1 ring-paper/20 active:scale-95"
            aria-label={`Calor da sala: ${heat} (${heatLabel}) — tocar para ver o rank`}
          >
            <Icon name="flame" size={14} className="text-orange-400" />
            {heat.toLocaleString('pt-BR')}
          </button>
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-brand/20 px-2.5 py-1.5 text-xs font-black text-paper ring-1 ring-brand/50" title="Nível da sala">
            Lv.{Math.min(10, 1 + Math.floor(giftCoinsSession / 500))}
          </span>
          {wealthHour[0] && (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-1.5 text-xs font-bold text-amber-200 ring-1 ring-amber-400/50" title="Top 1 da hora">
              <Icon name="crown" size={13} /> {wealthHour[0].name}
            </span>
          )}
          {heat >= 100 && !treasureClaimed && (
            <button onClick={() => { setTreasureClaimed(true); onGoldChange(gold + 50); showToast('Baú do tesouro aberto: +50 ouros!'); }} className="flex shrink-0 items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1.5 text-xs font-black text-inkdeep active:scale-95">
              <Icon name="gift" size={13} /> Baú
            </button>
          )}
          <button
            onClick={() => setShowGearMenu(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-95"
            aria-label="Menu da sala"
          >
            <Icon name="settings" size={18} />
          </button>
          <button
            onClick={() => setShowFunCenter(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-95"
            aria-label="Centro de Diversão"
          >
            <Icon name="dots" size={18} />
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-40 pt-4">
        {joining && (
          <div className="flex items-center gap-3 px-1 py-4">
            <div className="flex h-10 w-10 animate-pulse items-center justify-center rounded-full bg-paper/10 text-mist">
              <Icon name="mic" size={20} />
            </div>
            <div>
              <p className="font-bold text-paper">Entrando na sala...</p>
              <p className="text-sm text-faint/60">Conectando com os participantes.</p>
            </div>
          </div>
        )}

        {/* aviso de áudio bloqueado pelo navegador */}
        {audioBlocked.size > 0 && (
          <button
            onClick={unlockAllAudio}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-paper/10 px-4 py-3 text-sm font-bold text-mist ring-1 ring-paper/30 active:scale-[0.99]"
          >
            <Icon name="volume" size={18} />
            O navegador bloqueou o som — toque aqui para ativar o áudio
          </button>
        )}

        {/* palco: 8 poltronas redondas, nome embaixo de cada uma */}
        {(() => {
          const camPeers = stage.filter((x) => x.meta.camOn && x.stream);
          if (camPeers.length === 0) return null;
          const main = camPeers.find((x) => x.meta.peerId === selectedPeer) ?? camPeers[0];
          return (
            <div className="mt-4 overflow-hidden rounded-3xl bg-inkdeep ring-1 ring-paper/15">
              <div className="relative">
                <video
                  key={main.meta.peerId}
                  ref={(el) => { if (el && el.srcObject !== main.stream) { el.srcObject = main.stream; void el.play().catch(() => undefined); } }}
                  autoPlay
                  playsInline
                  muted
                  className="aspect-video w-full object-cover"
                />
                <span className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-inkdeep/80 px-3 py-1 text-xs font-bold text-paper">
                  <Icon name="video" size={13} /> {main.meta.name} ao vivo
                </span>
              </div>
              {camPeers.length > 1 && (
                <div className="flex gap-2 overflow-x-auto p-2">
                  {camPeers.map((x) => (
                    <button key={x.meta.peerId} onClick={() => setSelectedPeer(x.meta.peerId)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ring-1 active:scale-95 ${main.meta.peerId === x.meta.peerId ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{x.meta.name}</button>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        {cinemaMode && isRoomAdmin && (
          <button
            onClick={() => { setCinemaMode(false); engineRef.current?.sendCustom({ kind: 'cinema', on: false }); showToast('Modo Cinema desligado'); }}
            className="fixed left-3 top-1/3 z-40 flex flex-col items-center gap-1 rounded-2xl bg-panel2/95 px-3 py-3 text-paper shadow-xl ring-1 ring-paper/20 active:scale-95"
            aria-label="Fechar Modo Cinema"
          >
            <Icon name="close" size={20} />
            <span className="text-[10px] font-bold leading-tight">Fechar<br />cinema</span>
          </button>
        )}
        {cinemaMode && (
          <div className="mt-4 overflow-hidden rounded-3xl bg-inkdeep ring-1 ring-paper/15">
            {youtube ? (
              <iframe
                title="Cinema da sala"
                src={`https://www.youtube-nocookie.com/embed/${youtube.videoId}?rel=0&autoplay=1`}
                className="aspect-video w-full"
                allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                sandbox="allow-scripts allow-same-origin allow-presentation"
                allowFullScreen
              />
            ) : (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-brand/60 via-panel2 to-inkdeep px-6 text-center">
                <Icon name="play" size={44} className="text-paper/80" />
                <p className="text-lg font-black text-paper">Cinema</p>
                {isRoomAdmin ? (
                  <button onClick={() => setShowYoutube(true)} className="rounded-full bg-brand px-5 py-2.5 text-sm font-bold text-paper active:scale-95">
                    Colocar vídeo do YouTube
                  </button>
                ) : (
                  <p className="text-sm text-faint/80">Aguardando o dono ou admin colocar o vídeo</p>
                )}
              </div>
            )}
            <div className="flex items-center justify-between px-4 py-2.5">
              <span className="flex items-center gap-1.5 text-xs font-bold text-paper"><Icon name="play" size={13} /> Modo Cinema</span>
              {isRoomAdmin && youtube && (
                <button onClick={() => setShowYoutube(true)} className="text-xs font-bold text-mist underline">Trocar vídeo</button>
              )}
            </div>
          </div>
        )}
        <div className="mt-4 grid grid-cols-4 gap-x-2 gap-y-4 rounded-[24px] bg-gradient-to-b from-panel/80 to-inkdeep/60 px-2 py-4 ring-1 ring-[var(--fallou-border)]">
          {Array.from({ length: cinemaMode ? 5 : seatCount + 1 }, (_, seat) => seat).filter((seat) => !cinemaMode || seat > 0).map((seat) => {
            const p = stage.find((x) => x.meta.seat === seat);
            const locked = lockedSeats.includes(seat);
            if (p) {
              const setting = audioFor(p.meta.peerId);
              return (
                <div
                  key={seat}
                  className={seat === 0 ? 'relative col-span-4 mx-auto flex w-[92px] flex-col items-center' : 'mx-auto flex w-[76px] max-w-full flex-col items-center'}
                  ref={(el) => {
                    seatElsRef.current[seat] = el;
                  }}
                >
                  {seat === 0 && (
                    <>
                      <span aria-hidden="true" className="fallou-eq absolute -left-16 top-8 hidden sm:inline-flex">
                        <span className="h-3" /><span className="h-5" /><span className="h-7" /><span className="h-4" /><span className="h-6" />
                      </span>
                      <span aria-hidden="true" className="fallou-eq absolute -right-16 top-8 hidden sm:inline-flex">
                        <span className="h-6" /><span className="h-4" /><span className="h-7" /><span className="h-5" /><span className="h-3" />
                      </span>
                      <span className="absolute -top-3.5 left-1/2 z-10 flex -translate-x-1/2 items-center justify-center rounded-full bg-gradient-to-b from-solargoldsoft to-solargold p-1 text-inkdeep shadow-[0_0_16px_rgba(245,158,11,0.65)]">
                        <Icon name="crown" size={15} />
                      </span>
                    </>
                  )}
                  <VideoTile
                    peer={p}
                    isSelf={p.meta.peerId === snap?.selfId}
                    selected={selectedPeer === p.meta.peerId}
                    volume={setting.volume}
                    muted={setting.muted}
                    onSelect={() => {
                      // Tocar numa cadeira abre a folha de ações da cadeira.
                      setSeatSheet({ seat, peerId: p.meta.peerId });
                    }}
                    onAudioEl={handleAudioEl}
                    onAudioBlocked={handleAudioBlocked}
                  />
                  <span className="mt-1.5 flex w-full items-center justify-center gap-1 text-center text-xs font-bold text-paper">
                    <span className="min-w-0 truncate">{p.meta.name}</span>
                    <AdminBadges uid={p.meta.uid} size={14} />
                    {roomAdmins.includes(p.meta.uid) && (
                      <span className="shrink-0 rounded-full bg-brand px-1.5 py-px text-[9px] font-black uppercase text-paper">Admin</span>
                    )}
                  </span>
                  {seat === 0 && <span className="mt-0.5 rounded-full bg-gradient-to-r from-solargold to-solargoldsoft px-2 py-px text-[10px] font-black text-inkdeep">Dono(a)</span>}
                </div>
              );
            }
            return (
              <div key={seat} className={seat === 0 ? 'relative col-span-4 mx-auto flex w-[92px] flex-col items-center' : 'relative mx-auto flex w-[76px] max-w-full flex-col items-center'}>
                <button
                  onClick={() => {
                    // Tocar numa cadeira vazia abre a folha de ações da cadeira.
                    setSeatSheet({ seat, peerId: null });
                  }}
                  className={`relative flex aspect-square w-full items-center justify-center rounded-full border-2 border-dashed transition active:scale-95 ${
                    locked
                      ? 'border-paper/10 bg-inkdeep/60 text-faint/50'
                      : 'border-brand/35 bg-gradient-to-b from-white/10 to-white/[0.03] text-[#c4b5fd] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                  }`}
                  aria-label={locked ? `Assento Nº${seat} trancado` : `Assento Nº${seat} livre — tocar para subir`}
                >
                  <Icon name={locked ? 'lock' : 'plus'} size={26} />
                </button>
                <span className="mt-1.5 text-center text-xs font-bold leading-tight text-faint/70">
                  {seat === 0 ? 'Dono(a)' : locked ? 'Trancada' : `Cadeira ${seat}`}
                  {seat !== 0 && !locked && <span className="block text-[10px] font-semibold text-faint/50">Subir</span>}
                </span>
              </div>
            );
          })}
        </div>

        {/* barra de eventos Fallou 2026: Baú, Roda da Sorte e PK */}
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => {
              if (heat >= 100 && !treasureClaimed) {
                setTreasureClaimed(true);
                onGoldChange(gold + 50);
                showToast('Baú do tesouro aberto: +50 ouros!');
              } else if (treasureClaimed) showToast('Baú já aberto nesta sessão.');
              else showToast(`Baú abre com 100 de calor — agora está em ${heat}.`);
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-panel px-3.5 py-2.5 text-sm font-bold text-paper ring-1 ring-solargold/40 active:scale-95"
          >
            <Icon name="gift" size={16} className="text-solargoldsoft" />
            Baú{heat < 100 && !treasureClaimed ? <span className="text-solargoldsoft">: {heat}/100</span> : ''}
          </button>
          <button
            onClick={spinWheel}
            className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-panel px-3.5 py-2.5 text-sm font-bold text-paper ring-1 ring-[var(--fallou-border)] active:scale-95"
          >
            <Icon name="dice" size={16} className="text-[#c4b5fd]" />
            Roda da Sorte
          </button>
          <button
            onClick={() => setShowPk(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-2xl bg-panel px-3.5 py-2.5 text-sm font-bold text-paper ring-1 ring-[var(--fallou-border)] active:scale-95"
          >
            <span className="font-black italic text-voicecyan">PK</span>
            Desafio de presentes
          </button>
        </div>

        {/* plateia estilo SoulChill: só a foto, clique abre o perfil;
            contadores de online e membros à direita */}
        <div className={`${showGames ? 'order-first mb-3 mt-0' : 'mt-3'} flex items-center gap-2 rounded-[22px] bg-panel/70 py-2.5 pl-3 pr-2 ring-1 ring-[var(--fallou-border)]`}>
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1.5 py-1.5">
            {audienceShown.length === 0 && <span className="text-xs font-bold text-faint/60">Plateia vazia</span>}
            <span className="flex shrink-0 items-center gap-1.5 text-xs font-bold text-mist">
              <Icon name="users" size={15} className="text-voicecyan" />
              Plateia • {audienceShown.length} ouvintes
            </span>
            {audienceShown.map((p) => (
              <button key={p.meta.peerId} onClick={() => setProfilePeer({ uid: p.meta.uid, name: p.meta.name, color: p.meta.color, avatarUrl: p.meta.avatarUrl })} className="relative shrink-0 active:scale-90" aria-label={`Ver perfil de ${p.meta.name}`}>
                <AvatarBadge name={p.meta.name} color={p.meta.color} size={38} fontSize={15} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} />
                <span aria-hidden="true" className="fallou-online-dot absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-neonemerald" />
              </button>
            ))}
          </div>
          <button onClick={() => { setAudienceTab('online'); setShowAudience(true); }} className="flex shrink-0 flex-col items-center rounded-full bg-panel px-3 py-1.5 ring-1 ring-paper/20 active:scale-95" aria-label="Quem está online">
            <span className="text-sm font-black leading-none text-paper">{peers.length}</span>
            <span className="text-[9px] font-bold leading-none text-faint/70">online</span>
          </button>
          <button onClick={() => { setAudienceTab('membros'); setShowAudience(true); }} className="flex shrink-0 flex-col items-center rounded-full bg-panel px-3 py-1.5 ring-2 ring-amber-400/70 active:scale-95" aria-label="Membros da sala">
            <span className="text-sm font-black leading-none text-amber-300">{new Set([...members.map((m) => m.uid), room.hostUid, ...peers.map((p) => p.meta.uid)]).size}</span>
            <span className="text-[9px] font-bold leading-none text-faint/70">membros</span>
          </button>
        </div>

        {/* pedidos para subir no palco (só o host vê) */}
        {isRoomAdmin && seatRequests.length > 0 && (
          <div className="mt-3 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/15">
            <p className="flex items-center gap-2 text-sm font-bold text-paper">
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
                    onClick={() => void engineRef.current?.approveSeat(r.uid)}
                    className="rounded-full bg-brand px-4 py-2 text-xs font-bold text-paper active:scale-95"
                  >
                    Aprovar
                  </button>
                  {!isAppOwner(r.uid) && (
                  <button
                    onClick={() => void engineRef.current?.rejectSeat(r.uid)}
                    className="rounded-full bg-paper/10 px-4 py-2 text-xs font-bold text-paper ring-1 ring-paper/20 active:scale-95"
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
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
            <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="mic" size={20} />
                Convite para a cadeira
              </h3>
              <div className="mt-3 space-y-3">
                {seatInvites.map((inv) => (
                  <div key={inv.id} className="rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/10">
                    <p className="text-sm leading-relaxed text-paper">
                      <span className="font-bold">{inv.fromName}</span> te convidou para subir{' '}
                      {inv.seat !== null ? (
                        <>
                          na cadeira <span className="font-bold">Nº{inv.seat + 1}</span>
                        </>
                      ) : (
                        'no palco'
                      )}
                      . Você decide se quer subir ou não.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        onClick={async () => {
                          const ok = (await engineRef.current?.acceptSeatInvite(inv.id)) ?? false;
                          if (ok) {
                            setMicOn(true);
                            showToast('Você subiu no palco!');
                          } else {
                            showToast('Não foi possível subir no palco. Tente de novo.');
                          }
                        }}
                        className="flex-1 rounded-xl bg-brand py-3 text-sm font-bold text-paper active:scale-95"
                      >
                        Aceitar e subir
                      </button>
                      <button
                        onClick={() => {
                          engineRef.current?.declineSeatInvite(inv.id);
                          showToast('Você recusou o convite.');
                        }}
                        className="flex-1 rounded-xl bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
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

        {/* anúncio da sala (palavras do host) */}
        {roomState.announcement && (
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

        {pk && pkScores && (
          <div className="mt-2 rounded-2xl bg-panel px-4 py-3 ring-1 ring-paper/20">
            <p className="flex items-center gap-2 text-sm font-bold text-paper">
              <Icon name="zap" size={16} />
              PK em andamento — {Math.floor(pkLeft / 60)}:{String(pkLeft % 60).padStart(2, '0')}
            </p>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="font-bold text-paper">
                {pk.aName}: {pkScores.a.toLocaleString('pt-BR')}
              </span>
              <span className="text-faint/60">x</span>
              <span className="font-bold text-paper">
                {pk.bName}: {pkScores.b.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-inkdeep ring-1 ring-paper/15">
              <span
                className="bg-brand transition-all duration-700"
                style={{
                  width: `${pkScores.a + pkScores.b === 0 ? 50 : Math.round((pkScores.a / (pkScores.a + pkScores.b)) * 100)}%`,
                }}
              />
              <span className="flex-1 bg-red-500/80 transition-all duration-700" />
            </div>
            <p className="mt-1 text-xs text-faint/60">
              Vale quem receber mais ouros em presentes até o fim do tempo.
            </p>
          </div>
        )}
        {pkWinner && (
          <div className="mt-2 rounded-2xl bg-brand/20 px-4 py-3 text-center ring-1 ring-paper/20">
            <p className="font-bold text-paper">
              {pkWinner === 'Empate!' ? 'PK terminou em empate!' : `${pkWinner} venceu o PK!`}
            </p>
            <button onClick={() => setPkWinner(null)} className="mt-1 text-xs font-bold text-mist underline">
              Fechar
            </button>
          </div>
        )}

        {/* ações sobre o participante selecionado */}
        {selectedPeer && (
          <div className="mt-4 border-y border-paper/10 py-4">
            {(() => {
              const p = peers.find((x) => x.meta.peerId === selectedPeer);
              if (!p) return null;
              const isSelf = p.meta.peerId === snap?.selfId;
              const setting = audioFor(p.meta.peerId);
              return (
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <AvatarBadge name={p.meta.name} color={p.meta.color} size={40} fontSize={18} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate font-bold text-paper">
                        {displayName(p.meta.uid, p.meta.name)}
                        {p.meta.isHost && (
                          <span className="flex items-center gap-1 text-xs font-bold text-mist">
                            <Icon name="home" size={12} />
                            Dono da sala
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-faint/60">
                        {p.meta.onStage ? 'No palco' : 'Na plateia'} •{' '}
                        {p.meta.micOn ? 'Mic ligado' : 'Mic desligado'}
                      </p>
                    </div>
                    {!isSelf && (
                      <button
                        onClick={() => {
                          setProfilePeer({ uid: p.meta.uid, name: p.meta.name, color: p.meta.color, avatarUrl: p.meta.avatarUrl });
                        }}
                        className="flex items-center gap-1.5 rounded-full bg-panel2 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                      >
                        <Icon name="user" size={16} />
                        Perfil
                      </button>
                    )}
                    {!isSelf && (
                      <button
                        onClick={() => {
                          setGiftTarget(p.meta.peerId);
                          setTab('gifts');
                          setSelectedPeer(null);
                        }}
                        className="flex items-center gap-1.5 rounded-full bg-panel2 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                      >
                        <Icon name="gift" size={16} />
                        Presentear
                      </button>
                    )}
                    {!isSelf && (
                      <button
                        onClick={() => {
                          setReportPeer({ uid: p.meta.uid, name: displayName(p.meta.uid, p.meta.name), color: p.meta.color, avatarUrl: p.meta.avatarUrl });
                          setSelectedPeer(null);
                        }}
                        data-testid="room-report-participant-btn"
                        className="flex items-center gap-1.5 rounded-full bg-panel2 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                      >
                        <Icon name="flag" size={16} />
                        Denunciar
                      </button>
                    )}
                    {isHost && !isSelf && isAppOwner(p.meta.uid) && (
                      <span className="rounded-full bg-paper/10 px-4 py-2 text-xs font-bold text-mist ring-1 ring-paper/20">
                        {OWNER_IMMUNITY_NOTICE}
                      </span>
                    )}
                    {isRoomAdmin && !isSelf && (
                      <>
                        {!isAppOwner(p.meta.uid) && (
                        <button
                          onClick={() => {
                            const muted = !mutedUids.includes(p.meta.uid);
                            setMutedUids((cur) => muted ? [...new Set([...cur, p.meta.uid])] : cur.filter((u) => u !== p.meta.uid));
                            engineRef.current?.sendCustom({ kind: 'room-mute', uid: p.meta.uid, muted });
                            if (muted) engineRef.current?.hostMute(p.meta.peerId);
                            showToast(muted ? `${p.meta.name} foi mutado` : `${p.meta.name} foi desmutado`);
                          }}
                          className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold active:scale-95"
                        >
                          <Icon name="micOff" size={15} />
                          {mutedUids.includes(p.meta.uid) ? 'Desmutar' : 'Mutar'}
                        </button>
                        )}
                        {p.meta.onStage && !isAppOwner(p.meta.uid) && (
                          <button
                            onClick={() => {
                              engineRef.current?.removeFromStage(p.meta.peerId);
                              setSelectedPeer(null);
                              showToast(`${p.meta.name} desceu do palco`);
                            }}
                            className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                          >
                            <Icon name="leave" size={15} />
                            Descer do palco
                          </button>
                        )}
                        {!p.meta.onStage &&
                          (sentSeatInvites.some((v) => v.uid === p.meta.uid) ? (
                            <button
                              onClick={() => {
                                engineRef.current?.cancelSeatInvite(p.meta.uid);
                                showToast('Convite cancelado');
                              }}
                              className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                            >
                              <Icon name="close" size={15} />
                              Cancelar convite
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                void engineRef.current?.inviteToSeat({
                                  uid: p.meta.uid,
                                  name: p.meta.name,
                                  avatarUrl: p.meta.avatarUrl,
                                  color: p.meta.color,
                                });
                                showToast(`Convite enviado para ${p.meta.name}`);
                              }}
                              className="flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-bold text-paper active:scale-95"
                            >
                              <Icon name="mic" size={15} />
                              Convidar p/ cadeira
                            </button>
                          ))}
                        {!isAppOwner(p.meta.uid) && (
                        <button
                          onClick={() => {
                            engineRef.current?.hostKick(p.meta.peerId);
                            setSelectedPeer(null);
                            showToast(`${p.meta.name} foi expulso`);
                          }}
                          className="rounded-full bg-paper/15 px-4 py-2 text-sm font-bold text-paper active:scale-95"
                        >
                          Expulsar
                        </button>
                        )}
                      </>
                    )}
                    {isSelf && p.meta.onStage && (
                      <>
                        <button
                          onClick={() => {
                            engineRef.current?.leaveSeat();
                            setSelectedPeer(null);
                            showToast('Você desceu do palco');
                          }}
                          className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                        >
                          <Icon name="leave" size={15} />
                          Descer do palco
                        </button>
                        <button
                          onClick={() => {
                            toggleMic();
                            setSelectedPeer(null);
                          }}
                          className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                        >
                          <Icon name={micOn ? 'micOff' : 'mic'} size={15} />
                          {micOn ? 'Me mutar' : 'Desmutar'}
                        </button>
                      </>
                    )}
                    {isSelf && !p.meta.onStage && (
                      <span className="text-xs leading-relaxed text-faint/60">
                        Você está na plateia — toque numa cadeira vazia para subir.
                      </span>
                    )}
                    {isRoomAdmin && !isSelf && !p.meta.onStage && (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-faint/70">Convidar para a cadeira:</span>
                        {[0, 1, 2, 3, 4, 5, 6, 7]
                          .filter((s) => !stage.some((x) => x.meta.seat === s) && !lockedSeats.includes(s))
                          .map((s) => (
                            <button
                              key={s}
                              onClick={() => {
                                void engineRef.current?.inviteToSeat(
                                  {
                                    uid: p.meta.uid,
                                    name: p.meta.name,
                                    avatarUrl: p.meta.avatarUrl,
                                    color: p.meta.color,
                                  },
                                  s,
                                );
                                setSelectedPeer(null);
                                showToast(`Convite enviado para ${p.meta.name} — cadeira Nº${s + 1}`);
                              }}
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-xs font-bold text-paper active:scale-90"
                              aria-label={`Convidar ${p.meta.name} para a cadeira Nº${s + 1}`}
                            >
                              {s + 1}
                            </button>
                          ))}
                      </span>
                    )}
                    <button
                      onClick={() => setSelectedPeer(null)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-paper/5 text-sm font-bold active:scale-95"
                      aria-label="Fechar"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                  {!isSelf && (
                    <div className="mt-3 border-t border-paper/10 pt-3">
                      <p className="text-xs font-bold text-faint/70">
                        Volume de {p.meta.name}
                      </p>
                      <div className="mt-2 flex items-center gap-3">
                        <button
                          onClick={() => togglePeerMuted(p.meta.peerId)}
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-1 active:scale-90 ${
                            setting.muted
                              ? 'bg-paper/20 text-paper ring-paper/30'
                              : 'bg-paper/10 text-paper ring-paper/20'
                          }`}
                          aria-label={setting.muted ? 'Ativar som deste participante' : 'Silenciar este participante'}
                        >
                          <Icon name={setting.muted ? 'volumeOff' : 'volume'} size={17} />
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(setting.volume * 100)}
                          disabled={setting.muted}
                          onChange={(e) => setPeerVolume(p.meta.peerId, Number(e.target.value) / 100)}
                          className="flex-1 accent-paper disabled:opacity-40"
                          aria-label={`Volume de ${p.meta.name}`}
                        />
                        <span className="w-10 text-right text-xs font-bold text-faint/80">
                          {setting.muted ? 'Mudo' : `${Math.round(setting.volume * 100)}%`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* abas: chat / presentes (o rank saiu daqui — agora é o calor no topo) */}
        <div className="mt-5">
          <div className="flex border-b border-paper/10">
            {(
              [
                ['chat', 'Chat', 'chat'],
                ['gifts', 'Presentes', 'gift'],
              ] as [Tab, string, 'chat' | 'gift'][]
            ).map(([key, label, icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex flex-1 items-center justify-center gap-2 border-b-2 py-3 text-sm font-bold ${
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
                  <p className="text-center text-sm text-faint/50">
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
                      />
                      <div className="min-w-0 break-words rounded-2xl rounded-tl-md bg-inkdeep/70 px-3 py-1.5 ring-1 ring-paper/10 [overflow-wrap:anywhere]">
                      <StaffChatTag uid={m.uid} roomOwnerUid={roomState.hostUid} displayTag={sender?.meta.displayTag} />
                      <span style={{ color: safeColor(m.color) }} className="font-bold">
                        {displayName(m.uid ?? '', m.from)}
                        <AdminBadges uid={m.uid ?? ''} size={13} />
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
              <p className="border-t border-paper/10 py-2 text-center text-xs text-faint/50">
                Na plateia, digite na barra de baixo; no palco, toque no ícone de chat.
              </p>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="py-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-faint/70">
                Presente para:
                {targetPeer && (
                  <span className="flex items-center gap-2 font-bold text-paper">
                    <AvatarBadge name={targetPeer.meta.name} color={targetPeer.meta.color} size={24} fontSize={11} imageUrl={targetPeer.meta.avatarUrl} frameId={targetPeer.meta.frame} />
                    {targetPeer.meta.name}
                  </span>
                )}
                <span>— toque num participante no palco para trocar o destino.</span>
              </p>
              <div className="mt-3 grid grid-cols-5 gap-2">
                {GIFT_CATALOG.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => sendGift(g.id)}
                    disabled={!targetPeer}
                    className="flex flex-col items-center overflow-hidden rounded-xl bg-ink pb-2 ring-1 ring-paper/10 transition active:scale-90 disabled:opacity-40"
                  >
                    <span className="relative block h-16 w-full overflow-hidden bg-panel/60">
                      <GiftAnimation giftId={g.id} preview />
                    </span>
                    <span className="mt-1.5 text-[11px] font-bold text-paper">{g.name}</span>
                    <span className="flex items-center gap-1 text-[11px] font-bold text-mist">
                      <Icon name="coins" size={11} />
                      {g.price}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-faint/50">
                Cada presente tem sua própria animação e som — a prévia aparece no cartão.
                Ao enviar, a animação toca em tela cheia para todo mundo na sala e conta no
                ranking. Suas ouros ficam salvas neste aparelho.
              </p>
            </div>
          )}
        </div>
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
      {bigGift && <GiftOverlay gift={bigGift} onClose={() => setBigGift(null)} />}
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
          locked={lockedSeats.includes(seatSheet.seat)}
          audience={audienceShown.filter((p) => p.meta.peerId !== snap?.selfId)}
          sentSeatInvites={sentSeatInvites}
          onClose={() => setSeatSheet(null)}
          onGoUp={(seat) => {
            if (lockedSeats.includes(seat) && !isAppOwner(profile.uid)) {
              showToast('Este assento está trancado pelo host.');
              return;
            }
            void engineRef.current?.takeSeat(seat);
          }}
          onInvite={(peer, seat) => {
            void engineRef.current?.inviteToSeat(
              { uid: peer.meta.uid, name: peer.meta.name, avatarUrl: peer.meta.avatarUrl, color: peer.meta.color },
              seat,
            );
            showToast(`Convite enviado para ${peer.meta.name} — cadeira Nº${seat}`);
          }}
          onCancelInvite={(uid) => {
            engineRef.current?.cancelSeatInvite(uid);
            showToast('Convite cancelado');
          }}
          onMute={(peerId) => {
            const target = peers.find((x) => x.meta.peerId === peerId);
            if (isAppOwner(target?.meta.uid)) {
              showToast(OWNER_IMMUNITY_NOTICE);
              return;
            }
            if (target) {
              const muted = !mutedUids.includes(target.meta.uid);
              setMutedUids((cur) => muted ? [...new Set([...cur, target.meta.uid])] : cur.filter((u) => u !== target.meta.uid));
              engineRef.current?.sendCustom({ kind: 'room-mute', uid: target.meta.uid, muted });
              if (muted) engineRef.current?.hostMute(peerId);
              showToast(muted ? 'Participante mutado' : 'Participante desmutado');
            }
          }}
          onMuteSelf={toggleMic}
          onMuteAll={muteAllOnStage}
          onToggleLock={toggleSeatLock}
          onTakeDown={(peerId) => {
            if (peerId === snap?.selfId) {
              engineRef.current?.leaveSeat();
              showToast('Você desceu do palco');
              return;
            }
            const target = peers.find((x) => x.meta.peerId === peerId);
            if (isAppOwner(target?.meta.uid)) {
              showToast(OWNER_IMMUNITY_NOTICE);
              return;
            }
            engineRef.current?.removeFromStage(peerId);
            showToast('Desceu do palco');
          }}
          onOpenProfile={(peer) => {
            setProfilePeer({ uid: peer.meta.uid, name: peer.meta.name, color: peer.meta.color, avatarUrl: peer.meta.avatarUrl });
          }}
          onGift={(peer) => {
            setGiftTarget(peer.meta.peerId);
            setTab('gifts');
          }}
          onReport={(peer) => {
            setReportPeer({ uid: peer.meta.uid, name: displayName(peer.meta.uid, peer.meta.name), color: peer.meta.color, avatarUrl: peer.meta.avatarUrl });
          }}
          onMuteLocal={togglePeerMuted}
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
          onToggleFollow={toggleFollow}
          onClose={() => setShowRank(false)}
        />
      )}

      {/* seletor de emojis: emojis animados do pet + reações */}
      {showEmojiSheet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="smile" size={20} />
                Emojis
              </h3>
              <button
                onClick={() => setShowEmojiSheet(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <p className="mt-3 text-xs font-bold text-faint/70">
              Pet do Fallou — toque para soltar na sala e aquecer um pouco:
            </p>
            <div className="mt-2">
              <PetEmojiCard onTap={sendPetReaction} />
            </div>
            <p className="mt-4 text-xs font-bold text-faint/70">
              Emojis animados — toque para soltar na sala, todo mundo vê:
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {ANIMATED_EMOJIS.map((def) => (
                <AnimatedEmojiButton key={def.id} def={def} onTap={sendAnimatedReaction} />
              ))}
            </div>
            <p className="mt-2 text-[10px] text-faint/50">
              Emojis animados: Animated Noto Emoji © Google, licenciado CC BY 4.0.
            </p>
            <p className="mt-4 text-xs font-bold text-faint/70">Reações — todo mundo na sala vê:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => {
                    sendReaction(emoji);
                    setShowEmojiSheet(false);
                  }}
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-ink text-3xl ring-1 ring-paper/10 active:scale-90"
                  aria-label={`Reagir com ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* caixa de presentes (loja como folha, com saldo, quantidade e Enviar) */}
      {showGiftShop && (
        <GiftShopSheet
          gold={gold}
          myUid={profile.uid}
          target={
            giftToAll
              ? { peerId: 'all', name: 'Todos no palco', color: '#7c5cff' }
              : targetPeer
              ? {
                  peerId: targetPeer.meta.peerId,
                  name: targetPeer.meta.name,
                  color: targetPeer.meta.color,
                  avatarUrl: targetPeer.meta.avatarUrl,
                }
              : null
          }
          stagePeers={stage.map((p) => ({
            peerId: p.meta.peerId,
            name: p.meta.name,
            color: p.meta.color,
            avatarUrl: p.meta.avatarUrl,
          }))}
          onSelectTarget={(peerId) => setGiftTarget(peerId)}
          onSend={(giftId, qty, fromBag) => {
            // Fecha a loja na hora: quem mandou vê a animação em tela cheia.
            setShowGiftShop(false);
            sendGift(giftId, qty, fromBag);
          }}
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
            else showToast('Saia desta sala para entrar em outra.');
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
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="settings" size={20} />
                Efeitos da sala
              </h3>
              <button
                onClick={() => setShowFxSettings(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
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
                    <span className="block text-sm font-bold text-paper">{label}</span>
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
                  showToast('Ligue o "Som dos presentes" para ouvir o exemplo');
                  return;
                }
                playGiftSound('crown');
              }}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-panel px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <Icon name="volume" size={16} />
              Ouvir exemplo de som de presente
            </button>
            <button
              onClick={() => {
                if (!roomFx.entrySound) {
                  showToast('Ligue o "Som do efeito de entrada" para ouvir o exemplo');
                  return;
                }
                const equipped = loadAccessories().equipped['entry'];
                playEntryEffectSound(isEntryEffect(equipped) ? (equipped as string) : 'entry-meteoro');
              }}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-panel px-4 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-[0.99]"
            >
              <Icon name="volume" size={16} />
              Ouvir exemplo de som de efeito de entrada
            </button>
            <p className="mt-3 text-center text-xs text-faint/50">
              As chaves valem só para você, neste aparelho.
            </p>
          </div>
        </div>
      )}

      {/* menu da engrenagem no topo: Convidar / Sala / Efeitos / Sair */}
      {showGearMenu && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center" onClick={() => setShowGearMenu(false)}>
          <div className="max-h-[92vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-4 ring-1 ring-paper/15" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="settings" size={20} />
                Menu da sala
              </h3>
              <button
                onClick={() => setShowGearMenu(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => {
                  setShowGearMenu(false);
                  setShowInviteFriends(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="share" size={18} className="text-mist" />
                <span>
                  <span className="block text-sm font-bold text-paper">Convidar</span>
                  <span className="block text-xs text-faint/70">Chame seus amigos para esta sala.</span>
                </span>
              </button>
              {isHost && (
                <button
                  onClick={() => {
                    setShowGearMenu(false);
                    setShowRoomSettings(true);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
                >
                  <Icon name="home" size={18} className="text-mist" />
                  <span>
                    <span className="block text-sm font-bold text-paper">Sala</span>
                    <span className="block text-xs text-faint/70">Tema, papel de parede e mensagem de boas-vindas.</span>
                  </span>
                </button>
              )}
              <button
                onClick={() => {
                  setShowGearMenu(false);
                  setShowFxSettings(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="sparkles" size={18} className="text-mist" />
                <span>
                  <span className="block text-sm font-bold text-paper">Efeitos da sala</span>
                  <span className="block text-xs text-faint/70">Efeito de entrada e som dos presentes.</span>
                </span>
              </button>
              {isRoomAdmin && (
                <button
                  onClick={() => { setShowGearMenu(false); setShowRoomManage(true); }}
                  className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
                >
                  <Icon name="shield" size={18} className="text-mist" />
                  <span>
                    <span className="block text-sm font-bold text-paper">Gerenciar sala</span>
                    <span className="block text-xs text-faint/70">Administradores, lista negra e silenciar todos.</span>
                  </span>
                </button>
              )}
              <button
                onClick={() => { setShowGearMenu(false); setShowLucky(true); }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="gift" size={18} className="text-mist" />
                <span>
                  <span className="block text-sm font-bold text-paper">Saco da sorte</span>
                  <span className="block text-xs text-faint/70">Mande ouros para a sala pegar.</span>
                </span>
              </button>
              {[
                { icon: 'dice' as const, label: 'Roleta da sorte', desc: 'Gira entre quem está no palco.', fn: spinWheel },
                { icon: 'volume' as const, label: 'Megafone', desc: 'Anúncio para todos os usuários • 500 ouros.', fn: () => setShowTrumpet(true) },
                { icon: 'chat' as const, label: 'Comentário voador', desc: 'Sua frase voa pela tela da sala.', fn: () => setShowBullet(true) },
              ].map((item) => (
                <button key={item.label} onClick={() => { setShowGearMenu(false); item.fn(); }} className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]">
                  <Icon name={item.icon} size={18} className="text-mist" />
                  <span>
                    <span className="block text-sm font-bold text-paper">{item.label}</span>
                    <span className="block text-xs text-faint/70">{item.desc}</span>
                  </span>
                </button>
              ))}
              <button
                onClick={onLeave}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="leave" size={18} className="text-mist" />
                <span>
                  <span className="block text-sm font-bold text-paper">Sair</span>
                  <span className="block text-xs text-faint/70">Sair desta sala.</span>
                </span>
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
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper"><Icon name="shield" size={20} /> Gerenciar sala</h3>
              <button onClick={() => setShowRoomManage(false)} className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar"><Icon name="close" size={18} /></button>
            </div>
            <button onClick={muteAllOnStage} className="mt-4 flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]">
              <Icon name="micOff" size={18} className="text-mist" />
              <span className="text-sm font-bold text-paper">Mutar todos no palco</span>
            </button>
            {isHost && (
              <button
                onClick={() => { const next = !inviteOnly; setInviteOnly(next); engineRef.current?.setInviteOnly(next); engineRef.current?.sendCustom({ kind: 'stage-mode', inviteOnly: next }); showToast(next ? 'Só sobe quem for convidado' : 'Sala aberta: qualquer um pode subir'); }}
                className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <span>
                  <span className="block text-sm font-bold text-paper">Só convidados sobem no palco</span>
                  <span className="block text-xs text-faint/70">{inviteOnly ? 'Ligado: dono/admin convida quem sobe.' : 'Desligado: qualquer um pode subir.'}</span>
                </span>
                <span className={`flex h-7 w-12 shrink-0 items-center rounded-full px-1 ${inviteOnly ? 'justify-end bg-brand' : 'justify-start bg-paper/15'}`}>
                  <span className="h-5 w-5 rounded-full bg-paper" />
                </span>
              </button>
            )}
            {isHost && (
              <>
                <p className="mt-5 text-sm font-bold text-paper">Número de cadeiras</p>
                <div className="mt-2 flex gap-2">
                  {[4, 8, 12, 15].map((n) => (
                    <button key={n} onClick={() => { setSeatCount(n); try { localStorage.setItem(`fallou.seatCount.${room.code}`, String(n)); } catch { /* ignora */ } engineRef.current?.sendCustom({ kind: 'seat-count', count: n }); showToast(`Sala agora tem ${n} cadeiras`); }} className={`flex-1 rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${seatCount === n ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{n}</button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-faint/60">12 e 15 são o modo Festa. Quem já está no palco continua.</p>
              </>
            )}
            {isHost && (
              <>
                <p className="mt-5 text-sm font-bold text-paper">Tema das cadeiras</p>
                <div className="mt-2 flex gap-2">
                  {[['padrao','Padrão'],['ouro','Ouro'],['neon','Neon'],['rosa','Rosa']].map(([id,label]) => (
                    <button key={id} onClick={() => { setSeatTheme(id); try { localStorage.setItem(`fallou.seatTheme.${room.code}`, id); } catch { /* ignora */ } engineRef.current?.sendCustom({ kind: 'seat-theme', theme: id }); }} className={`flex-1 rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${seatTheme === id ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{label}</button>
                  ))}
                </div>
              </>
            )}
            <p className="mt-5 text-sm font-bold text-paper">Participantes</p>
            <div className="mt-2 space-y-2">
              {peers.filter((x) => x.meta.uid !== profile.uid).map((x) => (
                <div key={x.meta.peerId} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2 ring-1 ring-paper/10">
                  <AvatarBadge name={x.meta.name} color={x.meta.color} size={32} fontSize={14} imageUrl={x.meta.avatarUrl} />
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-paper">{x.meta.name}{roomAdmins.includes(x.meta.uid) ? ' • Admin' : ''}</span>
                  {isHost && !isAppOwner(x.meta.uid) && (
                    <button onClick={() => toggleRoomAdmin(x.meta.uid, x.meta.name)} className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-bold text-paper ring-1 ring-paper/20 active:scale-95">
                      {roomAdmins.includes(x.meta.uid) ? 'Tirar admin' : 'Virar admin'}
                    </button>
                  )}
                  {!isAppOwner(x.meta.uid) && (
                    <button onClick={() => banFromRoom(x.meta.uid, x.meta.name, x.meta.peerId, 24)} className="rounded-full bg-red-500/20 px-3 py-1.5 text-xs font-bold text-red-300 ring-1 ring-red-500/40 active:scale-95">
                      Banir 24h
                    </button>
                  )}
                </div>
              ))}
              {peers.length <= 1 && <p className="text-sm text-faint/60">Só você na sala agora.</p>}
            </div>
            <p className="mt-5 text-sm font-bold text-paper">Lista negra da sala</p>
            <div className="mt-2 space-y-2">
              {blacklist.filter((b) => b.until > Date.now()).map((b) => (
                <div key={b.uid} className="flex items-center gap-2 rounded-xl bg-panel px-3 py-2 ring-1 ring-paper/10">
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-paper">{b.name}</span>
                  <span className="text-xs text-faint/60">até {new Date(b.until).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  <button onClick={() => { const next = blacklist.filter((y) => y.uid !== b.uid); setBlacklist(next); try { localStorage.setItem(`fallou.roomBlacklist.${room.code}`, JSON.stringify(next)); } catch { /* ignora */ } }} className="rounded-full bg-paper/10 px-3 py-1.5 text-xs font-bold text-paper ring-1 ring-paper/20 active:scale-95">Desbanir</button>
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
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper"><Icon name="gift" size={20} /> Saco da sorte</h3>
              <button onClick={() => setShowLucky(false)} className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90" aria-label="Fechar"><Icon name="close" size={18} /></button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-faint/70">Você paga em ouros e quem estiver na sala pega partes aleatórias. Saldo: <b className="text-paper">{gold.toLocaleString('pt-BR')} ouros</b></p>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {[{ total: 100, parts: 5 }, { total: 500, parts: 10 }, { total: 1000, parts: 10 }].map((o) => (
                <button key={o.total} onClick={() => sendLuckyBag(o.total, o.parts)} disabled={gold < o.total} className="rounded-2xl bg-panel px-3 py-4 text-center ring-1 ring-paper/15 active:scale-95 disabled:opacity-40">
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
          onClick={() => {
            engineRef.current?.sendCustom({ kind: 'lucky-grab', bagId: luckyBag.id, uid: profile.uid, name: profile.name });
            setLuckyBag({ ...luckyBag, grabbed: true });
          }}
          className="fixed bottom-28 right-4 z-40 flex flex-col items-center rounded-3xl bg-brand px-4 py-3 text-paper shadow-2xl ring-2 ring-paper/30 active:scale-95"
        >
          <Icon name="gift" size={26} />
          <span className="text-xs font-black">Pegar!</span>
          <span className="text-[10px] font-bold opacity-80">{luckyBag.total} ouros de {luckyBag.fromName}</span>
        </button>
      )}

      {youtube && !cinemaMode && (
        <div className="mx-auto w-full max-w-3xl px-4 pt-3">
          <div className="overflow-hidden rounded-3xl ring-1 ring-paper/15">
            <iframe
              title="YouTube da sala"
              src={`https://www.youtube-nocookie.com/embed/${youtube.videoId}?rel=0`}
              className="aspect-video w-full"
              allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                sandbox="allow-scripts allow-same-origin allow-presentation"
              allowFullScreen
            />
          </div>
          <button onClick={() => setYoutube(null)} className="mt-1 text-xs font-bold text-faint/70 underline">Fechar vídeo para mim</button>
        </div>
      )}
      {showYoutube && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Modo Cinema</h3>
            <p className="mt-1 text-sm text-faint/70">Cole o link do vídeo ou da música. Todo mundo na sala vê junto.</p>
            <input value={ytLink} onChange={(e) => setYtLink(e.target.value)} placeholder="https://youtube.com/watch?v=..." className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowYoutube(false)} className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
              <button onClick={startYoutube} className="flex-1 rounded-full bg-brand py-3 text-sm font-bold text-paper active:scale-95">Tocar na sala</button>
            </div>
          </div>
        </div>
      )}
      {wheel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-inkdeep/80 p-4" onClick={() => !wheel.spinning && setWheel(null)}>
          <div className="w-full max-w-xs animate-pop-in rounded-3xl bg-panel2 p-6 text-center ring-1 ring-paper/15">
            <p className="text-sm font-bold text-mist">Roleta da sorte</p>
            <div className={`mx-auto mt-4 flex h-36 w-36 items-center justify-center rounded-full bg-brand/20 ring-4 ring-brand ${wheel.spinning ? 'animate-spin' : ''}`} style={{ animationDuration: '0.7s' }}>
              <span className="px-3 text-lg font-black text-paper">{wheel.spinning ? '...' : wheel.winner}</span>
            </div>
            <p className="mt-4 text-sm text-faint/70">{wheel.spinning ? `Girando entre ${wheel.names.join(', ')}` : `${wheel.winner} ganhou a roleta! Toque para fechar.`}</p>
          </div>
        </div>
      )}
      {showTrumpet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Megafone • 500 ouros</h3>
            <p className="mt-1 text-sm text-faint/70">Seu anúncio chega na DM de todos os usuários do Fallou.</p>
            <input value={trumpetText} onChange={(e) => setTrumpetText(e.target.value)} maxLength={120} placeholder="Vem pra minha sala!" className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowTrumpet(false)} className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
              <button onClick={() => void sendTrumpet()} className="flex-1 rounded-full bg-brand py-3 text-sm font-bold text-paper active:scale-95">Anunciar</button>
            </div>
          </div>
        </div>
      )}

      {bullets.map((b) => (
        <div key={b.id} className="bullet-fly pointer-events-none fixed left-0 z-40 whitespace-nowrap rounded-full bg-brand/90 px-4 py-1.5 text-sm font-bold text-paper shadow-xl" style={{ top: `${b.top}%` }}>
          {b.name}: {b.text}
        </div>
      ))}
      {showBullet && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <h3 className="text-lg font-bold text-paper">Comentário voador</h3>
            <input value={bulletText} onChange={(e) => setBulletText(e.target.value)} maxLength={60} placeholder="Escreva algo para voar na sala" className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowBullet(false)} className="flex-1 rounded-full bg-paper/10 py-3 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
              <button onClick={() => { if (bulletText.trim()) engineRef.current?.sendCustom({ kind: 'bullet', text: bulletText.trim(), name: profile.name }); setBulletText(''); setShowBullet(false); }} className="flex-1 rounded-full bg-brand py-3 text-sm font-bold text-paper active:scale-95">Voar!</button>
            </div>
          </div>
        </div>
      )}

      {/* Centro de Diversão (3 pontinhos no topo): só funções que já existem
          no app — Loja, Meus acessórios, Tarefas diárias e Sala de games.
          Nada de família completa nem recarga de verdade (adiados). */}
      {showFunCenter && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="gamepad" size={20} />
                Centro de Diversão
              </h3>
              <button
                onClick={() => setShowFunCenter(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setShowFunCenter(false);
                  if (!isRoomAdmin) { showToast('Só o dono ou admin da sala liga o Modo Cinema'); return; }
                  const next = !cinemaMode;
                  setCinemaMode(next);
                  if (next) {
                    for (const p of peers) {
                      if (p.meta.onStage && (p.meta.seat === 0 || p.meta.seat > 4) && p.meta.uid !== profile.uid && !isAppOwner(p.meta.uid)) {
                        engineRef.current?.removeFromStage(p.meta.peerId);
                      }
                    }
                    const self = peers.find((x) => x.meta.uid === profile.uid);
                    if (self?.meta.onStage && (self.meta.seat === 0 || self.meta.seat > 4)) {
                      engineRef.current?.leaveSeat();
                      setMicOn(false);
                    }
                  }
                  engineRef.current?.sendCustom({ kind: 'cinema', on: next });
                  if (next) setShowYoutube(true);
                }}
                className="flex flex-col items-center gap-2 rounded-xl bg-panel px-4 py-4 ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="play" size={24} className="text-mist" />
                <span className="text-sm font-bold text-paper">{cinemaMode ? 'Sair do Cinema' : 'Modo Cinema'}</span>
              </button>
              <button
                onClick={() => {
                  setShowFunCenter(false);
                  setFunPanel('shop');
                }}
                className="flex flex-col items-center gap-2 rounded-xl bg-panel px-4 py-4 ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="store" size={24} className="text-mist" />
                <span className="text-sm font-bold text-paper">Loja</span>
              </button>
              <button
                onClick={() => {
                  setShowFunCenter(false);
                  setFunPanel('accessories');
                }}
                className="flex flex-col items-center gap-2 rounded-xl bg-panel px-4 py-4 ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="sparkles" size={24} className="text-mist" />
                <span className="text-sm font-bold text-paper">Meus acessórios</span>
              </button>
              <button
                onClick={() => {
                  setShowFunCenter(false);
                  setFunPanel('tasks');
                }}
                className="flex flex-col items-center gap-2 rounded-xl bg-panel px-4 py-4 ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="calendar" size={24} className="text-mist" />
                <span className="text-sm font-bold text-paper">Tarefas diárias</span>
              </button>
              <button
                onClick={() => {
                  setShowFunCenter(false);
                  setShowGamesCard(true);
                }}
                className="flex flex-col items-center gap-2 rounded-xl bg-panel px-4 py-4 ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="dice" size={24} className="text-mist" />
                <span className="text-sm font-bold text-paper">Sala de games</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* telas do Centro de Diversão (as mesmas da aba Eu) */}
      {funPanel === 'shop' && (
        <ShopPanel profile={profile} onClose={() => setFunPanel('none')} />
      )}
      {funPanel === 'accessories' && (
        <AccessoriesPanel profile={profile} onClose={() => setFunPanel('none')} />
      )}
      {funPanel === 'tasks' && (
        <TasksPanel profile={profile} onAwardXp={onAwardXp} onClose={() => setFunPanel('none')} />
      )}

      {/* configuração da sala (engrenagem > Sala) — só o dono edita */}
      {showRoomSettings && (
        <RoomEdit
          room={roomState}
          profile={profile}
          onClose={() => setShowRoomSettings(false)}
          onSaved={(r) => setRoomState(r)}
        />
      )}

      {/* barra de baixo — dois estados (pedido do Gabriel):
          PLATEIA: a barra atual (emoji, campo "Diga..." com enviar, chat
          privado, PK, presentes, jogos) + menu (≡) para o Menu da sala,
          com botões menores para caber tudo sem espremer o campo.
          PALCO: fileira só de ícones — chat (abre o campo de digitar),
          emoji, microfone (sempre visível, muta/desmuta), menu, jogos,
          chat privado, PK, caixa de presentes. O campo de digitar não fica
          fixo na barra do palco: ele abre numa faixa acima dela, larga. */}
      <div className="fixed bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-ink via-ink/95 to-transparent pb-2 pt-4 backdrop-blur-sm">
        {seatPending && (
          <p className="mx-auto max-w-3xl px-4 pt-2 text-center text-[11px] font-bold text-mist">
            Aguardando o host aprovar...
          </p>
        )}
        {onStage && showChatInput && (
          <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 pt-3">
            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full bg-panel px-2 py-1.5 ring-1 ring-paper/10">
              <input
                autoFocus
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    sendChat();
                    setShowChatInput(false);
                  }
                }}
                onFocus={() => {
                  if (chatBlurTimer.current) {
                    clearTimeout(chatBlurTimer.current);
                    chatBlurTimer.current = null;
                  }
                }}
                onBlur={() => {
                  if (chatBlurTimer.current) clearTimeout(chatBlurTimer.current);
                  chatBlurTimer.current = setTimeout(() => setShowChatInput(false), 200);
                }}
                placeholder="Diga algo..."
                maxLength={200}
                className="min-w-0 flex-1 bg-transparent px-2 py-1 text-sm outline-none placeholder:text-faint/40"
                aria-label="Escrever mensagem no chat da sala"
              />
              <button
                onClick={() => {
                  sendChat();
                  setShowChatInput(false);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-mist active:scale-90"
                aria-label="Enviar mensagem"
              >
                <Icon name="send" size={17} />
              </button>
            </div>
            <button
              onClick={() => setShowChatInput(false)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
              aria-label="Fechar o campo de digitar"
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
        {onStage ? (
          <div className="mx-auto flex max-w-3xl items-center justify-between px-3 py-3">
            <button
              onClick={() => setShowChatInput((v) => !v)}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:scale-90 ${
                showChatInput ? 'bg-paper/10 text-mist' : 'text-paper'
              }`}
              aria-label="Escrever no chat"
            >
              <Icon name="chat" size={22} />
            </button>
            <button
              onClick={() => setShowEmojiSheet(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel/70 ring-1 ring-paper/10 text-paper active:scale-90"
              aria-label="Emojis"
            >
              <Icon name="smile" size={22} />
            </button>
            <button
              onClick={handleMicButton}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel/70 ring-1 ring-paper/10 active:scale-90"
              aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
            >
              <Icon name={micOn ? 'mic' : 'micOff'} size={22} className={micOn ? 'text-paper' : 'text-red-400'} />
            </button>
            <button
              onClick={() => setShowGamesCard(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel/70 ring-1 ring-paper/10 text-paper active:scale-90"
              aria-label="Sala de games"
            >
              <Icon name="gamepad" size={24} />
            </button>
            <button
              onClick={() => setShowDm(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel/70 ring-1 ring-paper/10 text-paper active:scale-90"
              aria-label="Mensagens privadas"
            >
              <Icon name="chatText" size={22} />
            </button>
            <button
              onClick={() => setShowPk(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel/70 ring-1 ring-paper/10 text-paper active:scale-90"
              aria-label="PK — desafio de presentes"
            >
              <span className="text-base font-black italic text-mist">PK</span>
            </button>
            <button
              onClick={() => setShowGiftShop(true)}
              className="gift-send-gold flex h-12 w-12 shrink-0 items-center justify-center rounded-full ring-2 ring-solargoldsoft/70 active:scale-90"
              aria-label="Caixa de presentes"
            >
              <Icon name="gift" size={21} />
            </button>
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl items-center gap-1 px-3 py-3">
            <button
              onClick={() => setShowEmojiSheet(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-mist ring-1 ring-paper/15 active:scale-90"
              aria-label="Emojis"
            >
              <Icon name="smile" size={19} />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full bg-panel px-2 py-1 ring-1 ring-paper/10">
              <input
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') sendChat();
                }}
                placeholder="Diga algo..."
                maxLength={200}
                className="min-w-0 flex-1 bg-transparent px-2 py-1 text-sm outline-none placeholder:text-faint/40"
                aria-label="Escrever mensagem no chat da sala"
              />
              <button
                onClick={sendChat}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-mist active:scale-90"
                aria-label="Enviar mensagem"
              >
                <Icon name="send" size={17} />
              </button>
            </div>
            <button
              onClick={() => setShowDm(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
              aria-label="Mensagens privadas"
            >
              <Icon name="chat" size={18} />
            </button>
            <button
              onClick={() => setShowPk(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
              aria-label="PK — desafio de presentes"
            >
              <span className="text-sm font-black italic text-mist">PK</span>
            </button>
            <button
              onClick={() => setShowGiftShop(true)}
              className="gift-send-gold flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-2 ring-solargoldsoft/70 active:scale-90"
              aria-label="Caixa de presentes"
            >
              <Icon name="gift" size={18} />
            </button>
            <button
              onClick={() => setShowGamesCard(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel text-paper ring-1 ring-paper/15 active:scale-90"
              aria-label="Sala de games"
            >
              <Icon name="gamepad" size={20} />
            </button>
          </div>
        )}
      </div>

      {/* modal recarga (tema próprio dourado) */}
      {showRecharge && (
        <RechargeModal
          gold={gold}
          onRecharge={(amount) => {
            onGoldChange(gold + amount);
            setShowRecharge(false);
            showToast(`+${amount} ouros adicionados (recarga simulada)`);
          }}
          onClose={() => setShowRecharge(false)}
        />
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-paper px-4 py-2 text-sm font-bold text-ink shadow-xl">
          {toast}
        </div>
      )}

      {/* painel de informações da sala */}
      {showInfo && (
        <RoomInfoPanel
          room={roomState}
          gold={gold}
          peers={peers}
          leaderboard={leaderboard}
          isHost={isRoomAdmin}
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
        />
      )}

      {/* card de jogos da sala: lista os jogos — Ludo jogável, outros em breve */}
      {showGamesCard && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="dice" size={20} />
                Sala de games
              </h3>
              <button
                onClick={() => setShowGamesCard(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => {
                  setShowGamesCard(false);
                  setShowGames(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left ring-1 ring-paper/10 active:scale-[0.99]"
              >
                <Icon name="dice" size={22} className="text-mist" />
                <span className="flex-1">
                  <span className="block text-sm font-bold text-paper">Ludo</span>
                  <span className="block text-xs text-faint/70">Jogue agora com a sala.</span>
                </span>
                <span className="rounded-full bg-brand px-3 py-1 text-xs font-bold text-paper">Jogar</span>
              </button>
              {(['Damas', 'Quiz'] as const).map((name) => (
                <div
                  key={name}
                  className="flex w-full items-center gap-3 rounded-xl bg-panel px-4 py-3 text-left opacity-50 ring-1 ring-paper/10"
                >
                  <Icon name="dice" size={22} className="text-mist" />
                  <span className="flex-1">
                    <span className="block text-sm font-bold text-paper">{name}</span>
                    <span className="block text-xs text-faint/70">Em breve.</span>
                  </span>
                  <span className="rounded-full bg-paper/10 px-3 py-1 text-xs font-bold text-mist">Em breve</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-center text-xs text-faint/50">Mais jogos chegam em breve.</p>
          </div>
        </div>
      )}

      {/* jogos dentro da sala */}
      {showGames && (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center p-3">
          <div className="pointer-events-auto max-h-[68vh] w-full max-w-md animate-pop-in overflow-y-auto">
            <RoomLudo
              state={ludo}
              myUid={profile.uid}
              isHost={isHost}
              waiting={ludoWaiting}
              onStart={startLudo}
              onRoll={() => {
                if (isHost && ludo) {
                  const next = ludoRoll(ludo);
                  setLudo(next);
                  engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
                } else {
                  engineRef.current?.sendCustom({ kind: 'ludo-roll', uid: profile.uid });
                }
              }}
              onMove={(token) => {
                if (isHost && ludo) {
                  const next = ludoMove(ludo, token);
                  setLudo(next);
                  engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
                  if (next.winner !== null) recordLudoGame();
                } else {
                  engineRef.current?.sendCustom({ kind: 'ludo-move', uid: profile.uid, token });
                }
              }}
              onClose={() => {
                if (isHost) engineRef.current?.sendCustom({ kind: 'ludo-close' });
                setLudo(null);
                setShowGames(false);
              }}
              onQuit={() => {
                if (isHost && ludo) {
                  const next = ludoQuit(ludo, profile.uid);
                  setLudo(next);
                  engineRef.current?.sendCustom({ kind: 'ludo-state', state: next });
                } else {
                  engineRef.current?.sendCustom({ kind: 'ludo-quit', uid: profile.uid });
                }
              }}
              invitees={peers.filter((x) => x.meta.uid !== profile.uid).map((x) => ({ uid: x.meta.uid, name: x.meta.name }))}
              invited={ludoInvited}
              onInvite={(uid) => setLudoInvited((cur) => (cur.includes(uid) ? cur.filter((u) => u !== uid) : [...cur, uid]))}
            />
          </div>
        </div>
      )}

      {/* PK: desafio local de presentes (3 minutos) */}
      {showPk && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="zap" size={20} />
                PK — desafio de presentes
              </h3>
              <button
                onClick={() => setShowPk(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {pk ? (
              <p className="mt-3 text-sm text-mist">
                PK em andamento: {pk.aName} x {pk.bName} — termina em{' '}
                {Math.floor(pkLeft / 60)}:{String(pkLeft % 60).padStart(2, '0')}. Vale quem
                receber mais ouros em presentes.
              </p>
            ) : stage.filter((p) => p.meta.peerId !== snap?.selfId).length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">
                Para um PK é preciso outra pessoa no palco. No momento só você está no palco —
                convide alguém para subir e tente de novo.
              </p>
            ) : (
              <>
                <p className="mt-3 text-sm leading-relaxed text-mist">
                  Escolha quem desafiar no palco. Durante 3 minutos, vale quem receber mais
                  ouros em presentes — o placar usa os presentes reais da sala.
                </p>
                <div className="mt-3 space-y-2">
                  {stage
                    .filter((p) => p.meta.peerId !== snap?.selfId)
                    .map((p) => (
                      <button
                        key={p.meta.peerId}
                        onClick={() => setPkOpponent(p.meta.peerId)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ring-1 active:scale-[0.99] ${
                          pkOpponent === p.meta.peerId
                            ? 'bg-paper/15 ring-paper/40'
                            : 'bg-panel ring-paper/10'
                        }`}
                      >
                        <AvatarBadge name={p.meta.name} color={p.meta.color} size={36} fontSize={15} imageUrl={p.meta.avatarUrl} frameId={p.meta.frame} />
                        <span className="flex-1 truncate font-bold text-paper">{p.meta.name}</span>
                        {p.meta.isHost && <span className="text-xs font-bold text-mist">Host</span>}
                      </button>
                    ))}
                </div>
                <input value={pkPunish} onChange={(e) => setPkPunish(e.target.value)} maxLength={80} placeholder="Punição de quem perder (opcional)" className="mt-3 w-full rounded-xl bg-panel px-4 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-faint/40" />
                <button
                  onClick={startPk}
                  disabled={!pkOpponent}
                  className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-40 active:scale-95"
                >
                  Iniciar PK (3 minutos)
                </button>
              </>
            )}
            {giftLog.length > 0 && (
              <div className="mt-3 rounded-xl bg-panel px-3 py-2 ring-1 ring-paper/10">
                <p className="text-xs font-bold text-mist">Top contribuidores da sessão</p>
                {Object.entries(giftLog.reduce<Record<string, number>>((acc, g) => { if (g.fromName) acc[g.fromName] = (acc[g.fromName] ?? 0) + g.price; return acc; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, total], i) => (
                  <p key={name} className="mt-1 flex justify-between text-sm text-paper"><span>{i + 1}. {name}</span><b>{total.toLocaleString('pt-BR')} ouros</b></p>
                ))}
              </div>
            )}
            <p className="mt-3 text-center text-xs text-faint/50">
              O PK é local: o placar aparece neste aparelho e conta os presentes reais enviados
              na sala.
            </p>
          </div>
        </div>
      )}

      {/* lista da plateia (fotos + nomes) */}
      {showAudience && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-paper">
                <Icon name="users" size={20} />
                {audienceTab === 'online' ? `Online (${peers.length})` : audienceTab === 'membros' ? `Membros (${new Set([...members.map((m) => m.uid), room.hostUid, ...peers.map((p) => p.meta.uid)]).size})` : 'Administradores'}
              </h3>
              <button
                onClick={() => setShowAudience(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="mt-3 flex gap-2">
              {([['online','Online'],['membros','Membros'],['admins','Administradores']] as const).map(([id,label]) => (
                <button key={id} onClick={() => setAudienceTab(id)} className={`rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 active:scale-95 ${audienceTab === id ? 'bg-brand text-paper ring-brand' : 'bg-panel text-mist ring-paper/15'}`}>{label}</button>
              ))}
            </div>
            {audienceTab === 'membros' ? (
              <div className="mt-3 space-y-2">
                {members.length === 0 && <p className="text-sm text-mist">Ninguém segue esta sala ainda.</p>}
                {members.map((m) => (
                  <button key={m.uid} onClick={() => { setProfilePeer(m); setShowAudience(false); }} className="flex w-full items-center gap-3 rounded-xl bg-panel px-3 py-2.5 text-left ring-1 ring-paper/10 active:scale-[0.99]">
                    <AvatarBadge name={m.name} color={m.color} size={36} fontSize={15} imageUrl={m.avatarUrl} />
                    <span className="flex-1 truncate font-bold text-paper">{m.name}</span>
                    <span className="text-xs font-bold text-faint/60">UID {m.uid}</span>
                  </button>
                ))}
              </div>
            ) : (audienceTab === 'admins' ? peers.filter((x) => x.meta.isHost || roomAdmins.includes(x.meta.uid)) : peers).length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">Ninguém aqui agora.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {(audienceTab === 'admins' ? peers.filter((x) => x.meta.isHost || roomAdmins.includes(x.meta.uid)) : peers).map((p) => (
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
                    />
                    <span className="flex flex-1 items-center gap-1.5 truncate font-bold text-paper">
                      <span className="min-w-0 truncate">{displayName(p.meta.uid, p.meta.name)}</span>
                      <AdminBadges uid={p.meta.uid} size={14} />
                    </span>
                    <span className="flex items-center gap-1 text-xs font-bold text-faint/60">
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
          onBlockChange={(uid) => {
            setBlockedTick((t) => t + 1);
            // Bloqueei o host: saio da sala dele.
            if (uid && uid === (room.hostUid ?? hostPeer?.meta.uid)) onLeave();
          }}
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
