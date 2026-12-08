import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, GiftEvent, Profile, RoomInfo } from '../lib/types';
import { randomUid } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { XP_PER_GIFT, XP_PER_ROOM_JOIN } from '../lib/level';
import type { PeerState } from '../lib/voice';
import { createVoiceSdk } from '../lib/voice-sdk';
import type { SdkSnapshot, VoiceSdk } from '../lib/voice-sdk';
import { reportGift } from '../lib/roomsApi';
import * as db from '../lib/db';
import {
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
import { applyExtras } from '../lib/roomExtras';
import { wallpaperStyle } from '../lib/wallpapers';
import { displayName } from '../lib/remarks';
import { uploadAudio } from '../lib/cloudinary';
import { loadRoomFx, playEntrySound, playGiftSound, saveRoomFx, unlockFxAudio, type RoomFxPrefs } from '../lib/fx';
import { notifyUser } from '../lib/push';
import GiftOverlay, { EntryOverlay, type BigGift, type EntryFx } from './GiftOverlay';
import GiftFly, { type GiftFlyItem } from './GiftFly';
import RoomInviteSheet from './RoomInviteSheet';
import { GiftAnimation } from './GiftAnimation';
import { AdminBadges } from './AdminBadge';
import { AvatarBadge, Icon } from './icons';
import VoicePlayer from './VoicePlayer';
import VoiceRecorder from './VoiceRecorder';
import RechargeModal from './RechargeModal';
import RoomInfoPanel from './RoomInfoPanel';
import RoomEdit from './RoomEdit';
import UserProfile from './UserProfile';
import ReportSheet from './ReportSheet';
import Ludo from './Ludo';

interface RoomViewProps {
  room: RoomInfo;
  profile: Profile;
  coins: number;
  isHost: boolean;
  onCoinsChange: (n: number) => void;
  onAwardXp: (n: number) => void;
  onLeave: () => void;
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
        <>
          <span className="speaking-wave pointer-events-none absolute inset-0 rounded-full ring-2 ring-goldmist" />
          <span
            className="speaking-wave pointer-events-none absolute inset-0 rounded-full ring-2 ring-goldmist"
            style={{ animationDelay: '0.35s' }}
          />
        </>
      )}
      <button
        onClick={onSelect}
        aria-label={peer.meta.name}
        className={`tile-enter relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden rounded-full ring-2 transition-all duration-300 ${
          peer.speaking ? 'speaking scale-[1.05] ring-goldmist' : 'ring-paper/15'
        } ${selected ? 'ring-brand' : ''}`}
        style={{ background: peer.meta.color + '33' }}
      >
        <AvatarBadge name={peer.meta.name} color={peer.meta.color} size={48} fontSize={20} imageUrl={peer.meta.avatarUrl} />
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

type Tab = 'chat' | 'gifts' | 'ranking';

/** Reações com emoji (pedido do Gabriel): tocam e voam na tela de todo mundo. */
const REACTION_EMOJIS = ['❤️', '😂', '👏', '🔥', '😮', '🎉', '😍', '👍'];

export default function RoomView({ room, profile, coins, isHost, onCoinsChange, onAwardXp, onLeave }: RoomViewProps) {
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
  // Quem já estava no palco no snapshot anterior (p/ detectar quem subiu).
  const stagePeersRef = useRef<Set<string> | null>(null);
  const [showRecharge, setShowRecharge] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState<Set<string>>(new Set());
  const [peerAudio, setPeerAudio] = useState<Record<string, PeerAudioSetting>>({});
  // Chat do Supabase (null = sala só local / sem Supabase: chat via PeerJS).
  const [sbChat, setSbChat] = useState<ChatMessage[] | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  // Sala exibida (com extras locais: capa, anúncio, etiquetas).
  const [roomState, setRoomState] = useState<RoomInfo>(() => applyExtras(room));
  const [showInfo, setShowInfo] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showGames, setShowGames] = useState(false);
  // Engrenagem no topo: menu da sala (Convidar / Sala / Efeitos / Sair).
  const [showGearMenu, setShowGearMenu] = useState(false);
  // Configuração da sala (tema, papel de parede, boas-vindas) — só o dono edita.
  const [showRoomSettings, setShowRoomSettings] = useState(false);
  // Boas-vindas automáticas: quem já recebeu (para não repetir na sessão).
  const welcomedRef = useRef(new Set<string>());
  // Chat do Supabase por ref (o envio da boas-vindas roda fora do render).
  const sbChatRef = useRef<ChatMessage[] | null>(null);
  // Lista da plateia (fotos + nomes; abre da faixa da plateia).
  const [showAudience, setShowAudience] = useState(false);
  // Reações com emoji — voam na tela de todo mundo na sala (canal de dados do motor).
  const [showReactions, setShowReactions] = useState(false);
  const [emojiFloats, setEmojiFloats] = useState<{ id: string; emoji: string; left: number }[]>([]);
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
        // Item 9 — efeito de entrada: alguém subiu no palco com efeito
        // equipado (ignora o primeiro snapshot, que já tem o palco cheio).
        const stageNow = new Set(
          s.peers.filter((p) => p.meta.onStage).map((p) => p.meta.peerId),
        );
        const prevStage = stagePeersRef.current;
        stagePeersRef.current = stageNow;
        if (prevStage) {
          for (const p of s.peers) {
            if (p.meta.onStage && !prevStage.has(p.meta.peerId) && p.meta.entryEffect) {
              if (loadRoomFx().entryEffect) {
                setEntryFx({ name: p.meta.name, effectId: p.meta.entryEffect, key: Date.now() });
                playEntrySound();
              }
              break;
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
        setError('Você foi expulso da sala pelo host.');
      },
      onReaction: (event) => {
        setEmojiFloats((cur) => [
          ...cur.slice(-5),
          { id: `${Date.now()}-${Math.random()}`, emoji: event.emoji, left: 15 + Math.random() * 70 },
        ]);
        window.setTimeout(() => setEmojiFloats((cur) => cur.slice(1)), 2900);
      },
      onStageDenied: () => {
        showToast('O palco está cheio no momento. Tente de novo mais tarde.');
      },
      onGift: (event) => {
        const def = GIFT_CATALOG.find((g) => g.id === event.giftId);
        // Presente recebido por mim: entra na galeria do perfil.
        if (event.toPeerId === engineRef.current?.myPeerId) {
          recordGiftReceived({
            giftId: event.giftId,
            giftName: event.giftName,
            icon: event.icon,
            color: def?.color ?? '#a855f7',
            price: event.price,
            fromName: event.fromName,
            at: event.at,
          });
        }
        // Item 9 — animação grande em tela cheia + combo + som do presente.
        const key = `${event.giftId}|${event.fromName}|${event.toPeerId}`;
        const now = Date.now();
        const c = comboRef.current;
        if (c.key === key && now - c.at < 5000) c.count += 1;
        else {
          c.key = key;
          c.count = 1;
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
        const fromSeat = from && from.meta.seat >= 0 && from.meta.seat < 8 ? from.meta.seat : null;
        const toSeat = to && to.meta.seat >= 0 && to.meta.seat < 8 ? to.meta.seat : null;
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [snap?.chat.length, sbChat?.length]);

  // Chat exibido: do Supabase quando a sala está no banco, senão via PeerJS.
  // Mensagens e participantes de quem eu bloqueei não aparecem.
  const chatRaw = sbChat ?? snap?.chat ?? [];
  const chat = chatRaw.filter((m) => !m.uid || !blockedUids.has(m.uid));
  const peersRaw = snap?.peers ?? [];
  const peers = peersRaw.filter((p) => !blockedUids.has(p.meta.uid));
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
  const topGifter = leaderboard[0] ?? null;
  const hostPeer = peers.find((p) => p.meta.isHost) ?? null;
  // Estado do SDK de voz: motor ativo, pedidos de palco, assentos trancados.
  const lockedSeats = snap?.lockedSeats ?? [];
  const seatRequests = snap?.seatRequests ?? [];
  const seatPending = snap?.seatPending ?? false;
  // Convites do host para a cadeira: os meus (para aceitar/recusar) e os
  // que eu enviei como host (aguardando resposta).
  const seatInvites = snap?.seatInvites ?? [];
  const sentSeatInvites = snap?.sentSeatInvites ?? [];
  const engineKind = snap?.engine ?? 'peerjs';

  // Contagem regressiva do PK (3 minutos).
  useEffect(() => {
    if (!pk) return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((pk.endsAt - Date.now()) / 1000));
      setPkLeft(left);
      if (left <= 0) {
        window.clearInterval(id);
        const totals: Record<string, number> = {};
        for (const e of leaderboard) totals[e.name] = e.total;
        const scoreA = (totals[pk.aName] ?? 0) - (pk.startTotals[pk.aName] ?? 0);
        const scoreB = (totals[pk.bName] ?? 0) - (pk.startTotals[pk.bName] ?? 0);
        const winner = scoreA === scoreB ? 'Empate!' : scoreA > scoreB ? pk.aName : pk.bName;
        setPkWinner(winner);
        setPk(null);
        showToast(
          winner === 'Empate!'
            ? 'PK terminou em empate!'
            : `${winner} venceu o PK! (${Math.max(scoreA, scoreB)} moedas)`,
        );
      }
    }, 500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk]);

  const toggleSeatLock = (seat: number) => {
    if (!isHost) {
      showToast('Só o host pode trancar ou destrancar assentos.');
      return;
    }
    const locked = lockedSeats.includes(seat);
    engineRef.current?.lockSeat(seat, !locked);
    showToast(locked ? `Assento Nº${seat + 1} destrancado` : `Assento Nº${seat + 1} trancado`);
  };

  const unlockAllSeats = () => {
    if (!isHost) return;
    for (const s of lockedSeats) engineRef.current?.lockSeat(s, false);
    showToast('Todos os assentos foram destrancados');
  };

  // Fatia 5 — "Convidar" abre a lista de amigos (a cópia do link continua
  // dentro da folha).
  const [showInviteFriends, setShowInviteFriends] = useState(false);

  // Reação com emoji: viaja pelo canal de dados do motor para todo mundo na sala.
  const sendReaction = (emoji: string) => {
    engineRef.current?.sendReaction(emoji);
    setShowReactions(false);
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
  useEffect(() => {
    if (!room.dbId || !db.isSupabaseConfigured()) return;
    const roomId = room.dbId;
    void db.joinRoom(roomId, profile.uid, profile.name, isHost);
    void db.listMessages(roomId).then((msgs) => {
      if (msgs) setSbChat(msgs);
    });
    let pollId: number | undefined;
    const fallbackTimer = window.setTimeout(() => {
      pollId = window.setInterval(() => {
        void db.listMessages(roomId).then((msgs) => {
          if (msgs) setSbChat(msgs);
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

  const stage = peers.filter((p) => p.meta.seat < 8);
  const audience = peers.filter((p) => p.meta.seat >= 8);
  const self = peers.find((p) => p.meta.peerId === snap?.selfId);
  // A foto de quem está na plateia não pode sumir — nem a minha: se estou
  // na plateia e não apareço na lista, entro nela aqui.
  const audienceShown =
    !self || self.meta.onStage || audience.some((p) => p.meta.peerId === self.meta.peerId)
      ? audience
      : [...audience, self];
  const targetPeer =
    peers.find((p) => p.meta.peerId === giftTarget) ??
    peers.find((p) => p.meta.isHost && p.meta.peerId !== snap?.selfId) ??
    peers.find((p) => p.meta.peerId !== snap?.selfId) ??
    self ??
    null;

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
    const next = !micOn;
    setMicOn(next);
    engineRef.current?.setMic(next);
  };

  /** Sobe no palco tocando numa cadeira vazia (o host senta direto; a
   * plateia pede aquele assento ao host) ou aceitando um convite — não há
   * mais botão "Subir no microfone". O microfone só é pedido neste momento. */
  const goOnStageHint = () => {
    showToast('Toque numa cadeira vazia para subir no palco.');
  };

  const sendChat = () => {
    const text = chatText.trim();
    if (!text) return;
    setChatText('');
    recordMessageSent();
    if (sbChat !== null && room.dbId) {
      // Chat compartilhado: salva no Supabase (o Realtime devolve para todos).
      void db.sendMessage(room.dbId, profile.uid, profile.name, text.slice(0, 200)).then((msg) => {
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

  // Mensagem de voz (item 7): o áudio sobe p/ o Cloudinary e só o link trafega.
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const sendVoice = async (blob: Blob, duration: number) => {
    if (uploadingVoice) return;
    setUploadingVoice(true);
    const url = await uploadAudio(blob);
    setUploadingVoice(false);
    if (!url) {
      showToast('Não consegui enviar o áudio. Verifique sua internet e tente de novo.');
      return;
    }
    recordMessageSent();
    if (sbChat !== null && room.dbId) {
      // Chat compartilhado: salva no Supabase (o Realtime devolve para todos).
      const msg = await db.sendMessage(room.dbId, profile.uid, profile.name, '', {
        url,
        duration,
      });
      if (msg) {
        setSbChat((cur) => [...(cur ?? []), msg].slice(-200));
        return;
      }
    }
    engineRef.current?.sendVoiceMessage(url, duration);
  };

  const sendGift = (giftId: string) => {
    const gift = GIFT_CATALOG.find((g) => g.id === giftId);
    const engine = engineRef.current;
    if (!gift || !engine || !targetPeer) return;
    if (coins < gift.price) {
      showToast('Moedas insuficientes — recarregue para mandar esse presente');
      setShowRecharge(true);
      return;
    }
    onCoinsChange(coins - gift.price);
    onAwardXp(XP_PER_GIFT);
    recordGiftSent(gift.price);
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
    };
    engine.sendGift(event);
    // Push (item 10): avisa quem recebeu o presente (best-effort).
    void notifyUser(
      targetPeer.meta.uid,
      profile.uid,
      'gift',
      'Presente recebido',
      `${profile.name} te enviou ${gift.name} na sala ${roomState.name}.`,
      '/',
    );
    void reportGift({
      roomCode: room.code,
      giftId: gift.id,
      fromName: profile.name,
      toName: targetPeer.meta.name,
      price: gift.price,
    });
    // Histórico compartilhado: registra o presente no Supabase quando a sala está no banco.
    if (room.dbId) {
      void db.logGift(room.dbId, profile.uid, targetPeer.meta.uid, gift.id, gift.price);
    }
    showToast(`${gift.name} enviado para ${targetPeer.meta.name}!`);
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
              ID da sala: {roomState.code} • {peers.length} na sala
              {engineKind === 'peerjs' ? ' • modo compatível' : ''} • toque para ver informações
            </p>
          </button>
          <button
            onClick={() => setShowRecharge(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
          <button
            onClick={() => setShowGearMenu(true)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-95"
            aria-label="Menu da sala"
          >
            <Icon name="settings" size={18} />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-40 pt-4">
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

        {/* host + trono do parceiro — o destaque do host é só exibição
            (não é assento: tocar nele abre as ações do dono da sala) */}
        <div className="mt-3 flex items-start justify-center gap-6">
          <button
            onClick={() => {
              if (hostPeer) setSelectedPeer(hostPeer.meta.peerId);
            }}
            className="flex w-24 flex-col items-center text-center active:opacity-80"
            aria-label={hostPeer ? `Dono da sala: ${hostPeer.meta.name} — tocar para ver ações` : 'Host entrando...'}
          >
            {hostPeer ? (
              <>
                <div className="relative">
                  <AvatarBadge name={hostPeer.meta.name} color={hostPeer.meta.color} size={72} fontSize={30} imageUrl={hostPeer.meta.avatarUrl} />
                  <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-paper text-ink">
                    <Icon name="crown" size={13} />
                  </span>
                </div>
                <p className="mt-2 w-full truncate text-sm font-bold text-paper">{hostPeer.meta.name}</p>
                <p className="text-[11px] font-bold text-mist">Host</p>
                <p className="mt-0.5 flex items-center justify-center gap-1 text-[10px] font-bold text-mist">
                  <Icon name="home" size={11} />
                  Dono da sala
                </p>
              </>
            ) : (
              <>
                <div className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-panel ring-1 ring-paper/10">
                  <Icon name="crown" size={28} className="text-faint/50" />
                </div>
                <p className="mt-2 text-sm font-bold text-paper">Host</p>
                <p className="text-[11px] text-faint/50">entrando...</p>
              </>
            )}
          </button>
          <div className="flex w-24 flex-col items-center text-center">
            <div className="flex h-[72px] w-[72px] flex-col items-center justify-center rounded-2xl bg-paper/10 ring-2 ring-paper/30">
              <Icon name="crown" size={28} className="text-mist" />
              <span className="mt-0.5 text-[10px] font-bold text-mist">Parceiro</span>
            </div>
            <p className="mt-2 w-full truncate text-sm font-bold text-paper">
              {topGifter ? topGifter.name : 'Parceiro'}
            </p>
            <p className="text-[11px] text-faint/60">
              {topGifter ? 'Maior presenteado da sala' : 'Trono vazio'}
            </p>
          </div>
        </div>

        {/* palco: 8 poltronas redondas, nome embaixo de cada uma */}
        <div className="mt-4 grid grid-cols-4 gap-x-2 gap-y-3">
          {Array.from({ length: 8 }, (_, seat) => {
            const p = stage.find((x) => x.meta.seat === seat);
            const locked = lockedSeats.includes(seat);
            if (p) {
              const setting = audioFor(p.meta.peerId);
              return (
                <div
                  key={seat}
                  className="flex flex-col items-center"
                  ref={(el) => {
                    seatElsRef.current[seat] = el;
                  }}
                >
                  <VideoTile
                    peer={p}
                    isSelf={p.meta.peerId === snap?.selfId}
                    selected={selectedPeer === p.meta.peerId}
                    volume={setting.volume}
                    muted={setting.muted}
                    onSelect={() => {
                      // Tocar na própria cadeira desce do palco.
                      if (p.meta.peerId === snap?.selfId) {
                        engineRef.current?.leaveSeat();
                        showToast('Você desceu do palco');
                        return;
                      }
                      setSelectedPeer(p.meta.peerId);
                    }}
                    onAudioEl={handleAudioEl}
                    onAudioBlocked={handleAudioBlocked}
                  />
                  <span className="mt-1.5 flex w-full items-center justify-center gap-1 text-center text-xs font-bold text-paper">
                    <span className="min-w-0 truncate">{p.meta.name}</span>
                    <AdminBadges uid={p.meta.uid} size={14} />
                  </span>
                  {p.meta.isHost && (
                    <span className="mt-0.5 flex items-center justify-center gap-1 text-[10px] font-bold text-mist">
                      <Icon name="home" size={10} />
                      Dono da sala
                    </span>
                  )}
                </div>
              );
            }
            return (
              <div key={seat} className="relative flex flex-col items-center">
                <button
                  onClick={() => {
                    if (locked) {
                      showToast('Este assento está trancado pelo host.');
                      return;
                    }
                    // Tocar numa cadeira vazia senta nela (host senta direto;
                    // plateia pede aquele assento ao host). Quem já está no
                    // palco troca de cadeira.
                    void engineRef.current?.takeSeat(seat);
                  }}
                  className={`relative flex aspect-square w-full items-center justify-center rounded-full ring-1 transition active:scale-95 ${
                    locked
                      ? 'bg-inkdeep/60 text-faint/50 ring-paper/10'
                      : 'bg-panel/70 text-mist ring-paper/15'
                  }`}
                  aria-label={locked ? `Assento Nº${seat + 1} trancado` : `Assento Nº${seat + 1} livre — tocar para subir`}
                >
                  <Icon name={locked ? 'lock' : 'armchair'} size={26} />
                </button>
                {isHost && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSeatLock(seat);
                    }}
                    className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-inkdeep/80 text-paper ring-1 ring-paper/20 active:scale-90"
                    aria-label={locked ? `Destrancar assento Nº${seat + 1}` : `Trancar assento Nº${seat + 1}`}
                  >
                    <Icon name={locked ? 'unlock' : 'lock'} size={11} />
                  </button>
                )}
                <span className="mt-1.5 text-xs font-bold text-faint/70">Nº{seat + 1}</span>
              </div>
            );
          })}
        </div>

        {/* plateia: fotos dos ouvintes + contador (toque abre a lista) */}
        <div className="mt-3 flex justify-end">
          <button
            onClick={() => setShowAudience(true)}
            className="flex items-center gap-2 rounded-full bg-inkdeep/70 py-1.5 pl-2 pr-3 ring-1 ring-paper/20 active:scale-95"
            aria-label={`Plateia: ${audienceShown.length} ouvintes — tocar para ver a lista`}
          >
            <span className="flex -space-x-2">
              {audienceShown.slice(0, 5).map((p) => (
                <AvatarBadge
                  key={p.meta.peerId}
                  name={p.meta.name}
                  color={p.meta.color}
                  size={26}
                  fontSize={11}
                  imageUrl={p.meta.avatarUrl}
                />
              ))}
              {audienceShown.length === 0 && (
                <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-panel ring-1 ring-paper/20">
                  <Icon name="users" size={13} className="text-faint/60" />
                </span>
              )}
            </span>
            <span className="flex items-center gap-1 text-sm font-bold text-paper">
              <Icon name="users" size={15} />
              {audienceShown.length}
            </span>
            <span className="text-xs font-bold text-faint/70">na plateia</span>
          </button>
        </div>

        {/* pedidos para subir no palco (só o host vê) */}
        {isHost && seatRequests.length > 0 && (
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
                  <button
                    onClick={() => void engineRef.current?.rejectSeat(r.uid)}
                    className="rounded-full bg-paper/10 px-4 py-2 text-xs font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                  >
                    Recusar
                  </button>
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
          <p className="mt-4 rounded-xl bg-inkdeep/70 px-4 py-3 text-sm text-mist ring-1 ring-paper/10">
            {roomState.announcement}
          </p>
        )}

        {/* barra de ferramentas: chat, reações, microfone, jogos, PK, presentes */}
        <div className="mt-4 flex items-center justify-between gap-1 rounded-2xl bg-panel px-2 py-2 ring-1 ring-paper/10">
          {(
            [
              ['chat', 'Chat', 'chat', () => setTab('chat')],
              ['reacoes', 'Reações', 'heart', () => setShowReactions((v) => !v)],
              ['mic', 'Microfone', 'mic', () => (onStage ? toggleMic() : goOnStageHint())],
              ['jogos', 'Jogos', 'dice', () => setShowGames(true)],
              ['pk', 'PK', 'zap', () => setShowPk(true)],
              ['presentes', 'Presentes', 'gift', () => setTab('gifts')],
            ] as const
          ).map(([key, label, icon, action]) => (
            <button
              key={key}
              onClick={action}
              className="flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-bold text-mist active:scale-95"
            >
              <Icon name={icon} size={20} />
              {label}
              {key === 'pk' && pk && (
                <span className="text-[10px] font-bold text-paper">
                  {Math.floor(pkLeft / 60)}:{String(pkLeft % 60).padStart(2, '0')}
                </span>
              )}
            </button>
          ))}
        </div>
        {showReactions && (
          <div className="mt-2 flex flex-wrap gap-2 rounded-2xl bg-panel px-3 py-3 ring-1 ring-paper/10">
            <span className="w-full text-xs font-bold text-faint/70">Toque para reagir — todo mundo na sala vê:</span>
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                onClick={() => sendReaction(emoji)}
                className="flex h-12 w-12 items-center justify-center rounded-xl bg-ink text-3xl ring-1 ring-paper/10 active:scale-90"
                aria-label={`Reagir com ${emoji}`}
              >
                {emoji}
              </button>
            ))}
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
            <p className="mt-1 text-xs text-faint/60">
              Vale quem receber mais moedas em presentes até o fim do tempo.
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
                    <AvatarBadge name={p.meta.name} color={p.meta.color} size={40} fontSize={18} imageUrl={p.meta.avatarUrl} />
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
                        {p.meta.seat < 8 ? 'No palco' : 'Na plateia'} •{' '}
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
                    {isHost && !isSelf && (
                      <>
                        <button
                          onClick={() => {
                            engineRef.current?.hostMute(p.meta.peerId);
                            showToast(`${p.meta.name} foi mutado`);
                          }}
                          className="flex items-center gap-1.5 rounded-full bg-paper/10 px-4 py-2 text-sm font-bold active:scale-95"
                        >
                          <Icon name="micOff" size={15} />
                          Mutar
                        </button>
                        {p.meta.seat < 8 && (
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
                        {p.meta.seat >= 8 &&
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
                      </>
                    )}
                    {isSelf && p.meta.seat < 8 && (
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
                    {isSelf && p.meta.seat >= 8 && (
                      <span className="text-xs leading-relaxed text-faint/60">
                        Você está na plateia — toque numa cadeira vazia para subir.
                      </span>
                    )}
                    {isHost && !isSelf && p.meta.seat >= 8 && (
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

        {/* abas: chat / presentes / ranking */}
        <div className="mt-5">
          <div className="flex border-b border-paper/10">
            {(
              [
                ['chat', 'Chat', 'chat'],
                ['gifts', 'Presentes', 'gift'],
                ['ranking', 'Ranking', 'trophy'],
              ] as [Tab, string, 'chat' | 'gift' | 'trophy'][]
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
                {chat.map((m) =>
                  m.system ? (
                    <p key={m.id} className="py-1 text-center text-xs text-mist/70">
                      {m.text}
                    </p>
                  ) : (
                    <div key={m.id} className="py-1 text-sm leading-snug">
                      <span style={{ color: m.color }} className="font-bold">
                        {displayName(m.uid ?? '', m.from)}
                        {m.level ? ` • Nv.${m.level}` : ''}:
                      </span>{' '}
                      {m.audioUrl ? (
                        <span className="mt-0.5 block">
                          <VoicePlayer url={m.audioUrl} duration={m.audioDuration} />
                        </span>
                      ) : (
                        <span className="text-paper">{m.text}</span>
                      )}
                    </div>
                  ),
                )}
                <div ref={chatEndRef} />
              </div>
              <div className="flex items-center gap-2 border-t border-paper/10 py-3">
                <VoiceRecorder onSend={sendVoice} disabled={uploadingVoice} onActiveChange={setVoiceActive} />
                {!voiceActive && (
                  <>
                    <input
                      value={chatText}
                      onChange={(e) => setChatText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') sendChat();
                      }}
                      placeholder="Escreva uma mensagem..."
                      maxLength={200}
                      className="flex-1 rounded-full bg-ink px-4 py-2.5 text-sm outline-none ring-1 ring-paper/10 placeholder:text-faint/40 focus:ring-paper/40"
                    />
                    <button
                      onClick={sendChat}
                      className="flex items-center gap-1.5 rounded-full bg-panel2 px-5 text-sm font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                    >
                      <Icon name="send" size={15} />
                      Enviar
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="py-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-faint/70">
                Presente para:
                {targetPeer && (
                  <span className="flex items-center gap-2 font-bold text-paper">
                    <AvatarBadge name={targetPeer.meta.name} color={targetPeer.meta.color} size={24} fontSize={11} imageUrl={targetPeer.meta.avatarUrl} />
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
                ranking. Suas moedas ficam salvas neste aparelho.
              </p>
            </div>
          )}

          {tab === 'ranking' && (
            <div className="py-4">
              {(snap?.leaderboard ?? []).length === 0 ? (
                <p className="py-4 text-center text-sm text-faint/50">
                  Ninguém recebeu presentes ainda. Seja o primeiro!
                </p>
              ) : (
                <ol className="divide-y divide-paper/10">
                  {(snap?.leaderboard ?? []).map((entry, i) => (
                    <li key={entry.name} className="flex items-center gap-3 py-3">
                      <span className="w-8 text-center text-sm font-bold text-faint/80">
                        {i + 1}º
                      </span>
                      <AvatarBadge name={entry.name} color={entry.color} size={32} fontSize={14} imageUrl={entry.avatarUrl} />
                      <span className="flex-1 truncate font-bold text-paper">{entry.name}</span>
                      <span className="flex items-center gap-1 text-sm font-bold text-mist">
                        <Icon name="coins" size={14} />
                        {entry.total.toLocaleString('pt-BR')}
                      </span>
                      <span className="text-xs text-faint/60">{entry.count} presentes</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-3 text-xs text-faint/50">
                Ranking da sala em tempo real, somando todos os presentes recebidos.
              </p>
            </div>
          )}
        </div>
      </main>

      {/* reações com emoji voando na tela (de todo mundo na sala) */}
      <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
        {emojiFloats.map((f) => (
          <span key={f.id} className="gift-float absolute bottom-24 text-5xl" style={{ left: `${f.left}%` }}>
            {f.emoji}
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
      {entryFx && <EntryOverlay entry={entryFx} onClose={() => setEntryFx(null)} />}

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
                  ['entryEffect', 'Efeito de entrada', 'Animação quando alguém sobe ao palco com efeito equipado.'],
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
            <p className="mt-3 text-center text-xs text-faint/50">
              As chaves valem só para você, neste aparelho.
            </p>
          </div>
        </div>
      )}

      {/* menu da engrenagem no topo: Convidar / Sala / Efeitos / Sair */}
      {showGearMenu && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-paper/15">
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

      {/* configuração da sala (engrenagem > Sala) — só o dono edita */}
      {showRoomSettings && (
        <RoomEdit
          room={roomState}
          profile={profile}
          onClose={() => setShowRoomSettings(false)}
          onSaved={(r) => setRoomState(r)}
        />
      )}

      {/* barra de baixo: só mutar (no palco), destrancar (host) e a linha de
          status — subir é tocando numa cadeira vazia; convidar, sair e
          presente foram para a engrenagem / barra de cima */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-paper/10 bg-ink/95 backdrop-blur">
        {(onStage || isHost) && (
          <div className="mx-auto flex max-w-3xl items-center justify-center gap-2 px-4 pb-1 pt-3">
            {onStage && (
              <button
                onClick={toggleMic}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-paper ring-1 active:scale-90 ${
                  micOn ? 'bg-paper/10 ring-paper/20' : 'bg-paper/15 ring-paper/30'
                }`}
                aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
              >
                <Icon name={micOn ? 'mic' : 'micOff'} size={20} />
              </button>
            )}
            {isHost && (
              <button
                onClick={unlockAllSeats}
                className="flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-paper/10 px-3 text-xs font-bold text-paper ring-1 ring-paper/20 active:scale-95"
                aria-label="Destrancar assentos"
              >
                <Icon name="unlock" size={16} />
                Destrancar
              </button>
            )}
          </div>
        )}
        <div className="mx-auto flex max-w-3xl items-center justify-center gap-2 px-4 pb-2 pt-0.5">
          <p className="flex items-center gap-1.5 text-[11px] text-faint/40">
            {onStage ? (
              <>{micOn ? 'Mic ligado' : 'Mic desligado'}</>
            ) : seatPending ? (
              'Aguardando o host aprovar...'
            ) : (
              'Você está na plateia — escuta e usa o chat'
            )}
            {isHost && (
              <span className="flex items-center gap-1 text-mist">
                <Icon name="home" size={11} />
                Você é o dono da sala
              </span>
            )}
          </p>
        </div>
      </div>

      {/* modal recarga (tema próprio dourado) */}
      {showRecharge && (
        <RechargeModal
          coins={coins}
          onRecharge={(amount) => {
            onCoinsChange(coins + amount);
            setShowRecharge(false);
            showToast(`+${amount} moedas adicionadas (recarga simulada)`);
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
          coins={coins}
          peers={peers}
          leaderboard={leaderboard}
          isHost={isHost}
          onClose={() => setShowInfo(false)}
          onEdit={() => {
            setShowInfo(false);
            setShowEdit(true);
          }}
          onCoinsChange={onCoinsChange}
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

      {/* jogos dentro da sala */}
      {showGames && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-inkdeep/80 p-4 sm:items-center">
          <div className="max-h-[85vh] w-full max-w-md animate-pop-in overflow-y-auto">
            <Ludo onClose={() => setShowGames(false)} onGamePlayed={() => recordLudoGame()} />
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
                receber mais moedas em presentes.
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
                  moedas em presentes — o placar usa os presentes reais da sala.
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
                        <AvatarBadge name={p.meta.name} color={p.meta.color} size={36} fontSize={15} imageUrl={p.meta.avatarUrl} />
                        <span className="flex-1 truncate font-bold text-paper">{p.meta.name}</span>
                        {p.meta.isHost && <span className="text-xs font-bold text-mist">Host</span>}
                      </button>
                    ))}
                </div>
                <button
                  onClick={startPk}
                  disabled={!pkOpponent}
                  className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-bold text-paper disabled:opacity-40 active:scale-95"
                >
                  Iniciar PK (3 minutos)
                </button>
              </>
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
                Plateia ({audienceShown.length})
              </h3>
              <button
                onClick={() => setShowAudience(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
                aria-label="Fechar"
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {audienceShown.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-mist">
                Ninguém na plateia agora — só quem está no palco.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {audienceShown.map((p) => (
                  <button
                    key={p.meta.peerId}
                    onClick={() => {
                      setSelectedPeer(p.meta.peerId);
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
