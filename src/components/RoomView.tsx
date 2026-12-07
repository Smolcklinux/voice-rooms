import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, GiftEvent, Profile, RoomInfo } from '../lib/types';
import { randomUid } from '../lib/types';
import { GIFT_CATALOG } from '../lib/gifts';
import { XP_PER_GIFT, XP_PER_ROOM_JOIN } from '../lib/level';
import { VoiceEngine } from '../lib/voice';
import type { PeerState, RoomSnapshot } from '../lib/voice';
import { reportGift } from '../lib/roomsApi';
import * as db from '../lib/db';
import { AvatarBadge, GiftIcon, Icon } from './icons';
import RechargeModal from './RechargeModal';

interface RoomViewProps {
  room: RoomInfo;
  profile: Profile;
  coins: number;
  isHost: boolean;
  onCoinsChange: (n: number) => void;
  onAwardXp: (n: number) => void;
  onLeave: () => void;
}

interface FloatGift {
  id: string;
  icon: string;
  color: string;
  left: number;
}

interface PeerAudioSetting {
  volume: number; // 0 a 1
  muted: boolean;
}

/**
 * Correção de áudio (problema relatado no teste):
 * - O vídeo remoto é SEMPRE mudo (só imagem). O som vem exclusivamente do
 *   elemento <audio> dedicado de cada participante — antes o vídeo e o áudio
 *   tocavam a mesma trilha ao mesmo tempo.
 * - O código antigo dependia só do atributo autoPlay e nunca chamava play().
 *   No Chrome do Android, quando o participante entra minutos depois do
 *   último toque, o autoplay com som é bloqueado e o elemento fica pausado
 *   em silêncio para sempre. Agora o play() é chamado explicitamente, a
 *   falha é detectada e aparece o botão "Ativar som" (gesto do usuário),
 *   que retoma o AudioContext e dá play em todos os áudios.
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
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = peer.stream;
    if (peer.stream) {
      // vídeo sempre mudo: autoplay com som nunca é bloqueado para vídeo mudo
      void el.play().catch(() => undefined);
    }
  }, [peer.stream]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || isSelf) return;
    el.srcObject = peer.stream;
    el.volume = volume;
    el.muted = muted;
    if (peer.stream) {
      void el.play().catch(() => onAudioBlocked(peer.meta.peerId));
    }
  }, [peer.stream, isSelf, volume, muted, onAudioBlocked]);

  const hasVideo = peer.stream && peer.meta.camOn && peer.stream.getVideoTracks().some((t) => t.enabled);

  return (
    <button
      onClick={onSelect}
      className={`tile-enter relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-2xl ring-2 transition-all duration-300 ${
        peer.speaking ? 'speaking scale-[1.04]' : 'ring-paper/10'
      } ${selected ? 'ring-brand' : ''}`}
      style={{ background: peer.meta.color + '33' }}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <AvatarBadge name={peer.meta.name} color={peer.meta.color} size={52} fontSize={22} />
      )}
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
      <span className="absolute bottom-1 left-1 right-1 flex items-center justify-center gap-1 truncate rounded-full bg-inkdeep/70 px-2 py-0.5 text-center text-[11px] font-bold">
        {peer.meta.isHost && <Icon name="crown" size={12} className="shrink-0 text-mist" />}
        <span className="truncate">{peer.meta.name}</span>
      </span>
      <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-inkdeep/70 text-paper">
        <Icon name={peer.meta.micOn ? 'mic' : 'micOff'} size={13} />
      </span>
    </button>
  );
}

type Tab = 'chat' | 'gifts' | 'ranking';

export default function RoomView({ room, profile, coins, isHost, onCoinsChange, onAwardXp, onLeave }: RoomViewProps) {
  const engineRef = useRef<VoiceEngine | null>(null);
  const startedRef = useRef(false);
  const awardedJoinRef = useRef(false);
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const [snap, setSnap] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(true);
  // Ouvinte entra sem microfone/câmera: mic e câmera começam desligados
  // e só ligam quando o usuário sobe no palco.
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [tab, setTab] = useState<Tab>('chat');
  const [chatText, setChatText] = useState('');
  const [selectedPeer, setSelectedPeer] = useState<string | null>(null);
  const [giftTarget, setGiftTarget] = useState<string | null>(null);
  const [floats, setFloats] = useState<FloatGift[]>([]);
  const [toast, setToast] = useState('');
  const [showRecharge, setShowRecharge] = useState(false);
  const [copied, setCopied] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState<Set<string>>(new Set());
  const [peerAudio, setPeerAudio] = useState<Record<string, PeerAudioSetting>>({});
  // Chat do Supabase (null = sala só local / sem Supabase: chat via PeerJS).
  const [sbChat, setSbChat] = useState<ChatMessage[] | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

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
    const engine = new VoiceEngine(room.code, profile, isHost, {
      onSnapshot: (s) => {
        setSnap(s);
        setJoining(false);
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
      onStageDenied: () => {
        showToast('O palco está cheio no momento. Tente de novo mais tarde.');
      },
      onGift: (event) => {
        const def = GIFT_CATALOG.find((g) => g.id === event.giftId);
        setFloats((f) => [
          ...f,
          {
            id: event.id + '-' + randomUid(),
            icon: event.icon,
            color: def?.color ?? '#a855f7',
            left: 15 + Math.random() * 70,
          },
        ]);
        window.setTimeout(() => {
          setFloats((f) => f.slice(1));
        }, 2900);
      },
    });
    engineRef.current = engine;
    engine.start().catch((e: unknown) => {
      setError('Não consegui conectar à sala. Verifique sua internet e entre de novo. ' + String(e));
      setJoining(false);
    });
    return () => {
      engine.leave();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [snap?.chat.length, sbChat?.length]);

  // Chat exibido: do Supabase quando a sala está no banco, senão via PeerJS.
  const chat = sbChat ?? snap?.chat ?? [];

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const peers = snap?.peers ?? [];
  const onStage = snap?.onStage ?? false;
  const selfMeta = peers.find((p) => p.meta.peerId === snap?.selfId)?.meta;

  // Sincroniza os indicadores de mic/câmera com o estado real do engine:
  // quem já entra no palco (host) começa com mic/câmera ligados, e um
  // mute pelo host também precisa refletir nos botões.
  useEffect(() => {
    if (!selfMeta) return;
    setMicOn(selfMeta.micOn);
    setCamOn(selfMeta.camOn);
  }, [selfMeta?.micOn, selfMeta?.camOn]);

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

  const toggleCam = () => {
    const next = !camOn;
    setCamOn(next);
    engineRef.current?.setCam(next);
  };

  /** Sobe no palco: pede microfone e câmera só neste momento. */
  const goOnStage = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    // otimista: mic/câmera aparecem ligados na hora
    setMicOn(true);
    setCamOn(true);
    const ok = await engine.goOnStage();
    if (!ok) {
      setMicOn(false);
      setCamOn(false);
      showToast('Não consegui acessar o microfone. Permita o acesso e tente de novo.');
    }
  };

  const testSound = () => {
    engineRef.current?.unlockAudio();
    engineRef.current?.playTestTone();
    showToast('Tom de teste tocado — você ouviu o som?');
  };

  const sendChat = () => {
    const text = chatText.trim();
    if (!text) return;
    setChatText('');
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
    const event: GiftEvent = {
      id: randomUid(),
      giftId: gift.id,
      icon: gift.icon,
      giftName: gift.name,
      price: gift.price,
      fromName: profile.name,
      fromAvatar: profile.avatar,
      toName: targetPeer.meta.name,
      toPeerId: targetPeer.meta.peerId,
      at: Date.now(),
    };
    engine.sendGift(event);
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

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Código da sala: ' + room.code);
    }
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
      onPointerDown={() => {
        // qualquer toque na sala serve de gesto para desbloquear o áudio
        if (audioBlocked.size > 0) unlockAllAudio();
        else engineRef.current?.unlockAudio();
      }}
    >
      {/* topo da sala */}
      <header className="sticky top-0 z-30 border-b border-paper/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
          <button
            onClick={onLeave}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-95"
            aria-label="Sair da sala"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-paper">{room.name}</p>
            <p className="truncate text-xs text-faint/60">
              {room.topic} • {peers.length} na sala • Código{' '}
              <button onClick={() => void copyCode()} className="font-bold text-mist">
                {room.code} {copied ? 'Copiado' : ''}
              </button>
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-paper/10 px-2.5 py-1 text-xs font-bold text-paper">
            <span className="h-1.5 w-1.5 rounded-full bg-paper/60" />
            AO VIVO
          </span>
          <button
            onClick={() => setShowRecharge(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-paper/10 px-3 py-1.5 text-sm font-bold text-mist ring-1 ring-paper/20 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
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

        {/* palco */}
        <div className="mt-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-faint/80">
            <Icon name="users" size={16} />
            Palco ({stage.length}/8)
          </h2>
          <span className="text-xs text-faint/50">toque num participante para interagir</span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {stage.map((p) => {
            const setting = audioFor(p.meta.peerId);
            return (
              <VideoTile
                key={p.meta.peerId}
                peer={p}
                isSelf={p.meta.peerId === snap?.selfId}
                selected={selectedPeer === p.meta.peerId}
                volume={setting.volume}
                muted={setting.muted}
                onSelect={() => setSelectedPeer(p.meta.peerId)}
                onAudioEl={handleAudioEl}
                onAudioBlocked={handleAudioBlocked}
              />
            );
          })}
        </div>

        {/* plateia */}
        {audience.length > 0 && (
          <>
            <h2 className="mt-5 flex items-center gap-2 text-sm font-bold text-faint/80">
              <Icon name="users" size={16} />
              Plateia ({audience.length})
            </h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {audience.map((p) => (
                <button
                  key={p.meta.peerId}
                  onClick={() => setSelectedPeer(p.meta.peerId)}
                  className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm font-bold ring-1 active:scale-95 ${
                    selectedPeer === p.meta.peerId ? 'bg-paper/10 ring-brand' : 'bg-panel ring-paper/10'
                  } ${p.speaking ? 'speaking' : ''}`}
                >
                  <AvatarBadge name={p.meta.name} color={p.meta.color} size={26} fontSize={12} />
                  {p.meta.name}
                  {!p.meta.micOn && <Icon name="micOff" size={14} className="text-paper" />}
                </button>
              ))}
            </div>
          </>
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
                    <AvatarBadge name={p.meta.name} color={p.meta.color} size={40} fontSize={18} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate font-bold text-paper">
                        {p.meta.name}
                        {p.meta.isHost && (
                          <span className="flex items-center gap-1 text-xs font-bold text-mist">
                            <Icon name="crown" size={13} />
                            Host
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
                    <p key={m.id} className="py-1 text-sm leading-snug">
                      <span style={{ color: m.color }} className="font-bold">
                        {m.from}:
                      </span>{' '}
                      <span className="text-paper">{m.text}</span>
                    </p>
                  ),
                )}
                <div ref={chatEndRef} />
              </div>
              <div className="flex gap-2 border-t border-paper/10 py-3">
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
              </div>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="py-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-faint/70">
                Presente para:
                {targetPeer && (
                  <span className="flex items-center gap-2 font-bold text-paper">
                    <AvatarBadge name={targetPeer.meta.name} color={targetPeer.meta.color} size={24} fontSize={11} />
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
                    className="flex flex-col items-center rounded-xl bg-ink px-1 py-3 ring-1 ring-paper/10 transition active:scale-90 disabled:opacity-40"
                  >
                    <GiftIcon icon={g.icon} color={g.color} size={34} />
                    <span className="mt-1 text-[11px] font-bold text-paper">{g.name}</span>
                    <span className="flex items-center gap-1 text-[11px] font-bold text-mist">
                      <Icon name="coins" size={11} />
                      {g.price}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-faint/50">
                O presente anima na tela de todo mundo na sala e conta no ranking. Suas moedas ficam salvas neste
                aparelho.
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
                      <AvatarBadge name={entry.name} color={entry.color} size={32} fontSize={14} />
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

      {/* presentes flutuando */}
      <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
        {floats.map((f) => (
          <span key={f.id} className="gift-float absolute bottom-24" style={{ left: `${f.left}%` }}>
            <GiftIcon icon={f.icon} color={f.color} size={48} />
          </span>
        ))}
      </div>

      {/* controles fixos */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-paper/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-center gap-3 px-4 py-3">
          {onStage ? (
            <>
              <button
                onClick={toggleMic}
                className={`flex h-12 w-12 items-center justify-center rounded-full text-paper ring-1 active:scale-90 ${
                  micOn ? 'bg-paper/10 ring-paper/20' : 'bg-paper/15 ring-paper/30'
                }`}
                aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
              >
                <Icon name={micOn ? 'mic' : 'micOff'} size={20} />
              </button>
              <button
                onClick={toggleCam}
                className={`flex h-12 w-12 items-center justify-center rounded-full text-paper ring-1 active:scale-90 ${
                  camOn ? 'bg-paper/10 ring-paper/20' : 'bg-paper/15 ring-paper/30'
                }`}
                aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'}
              >
                <Icon name={camOn ? 'video' : 'videoOff'} size={20} />
              </button>
              <button
                onClick={() => void engineRef.current?.switchCamera()}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-paper/10 text-paper ring-1 ring-paper/20 active:scale-90"
                aria-label="Trocar câmera"
              >
                <Icon name="switchCamera" size={20} />
              </button>
            </>
          ) : (
            <button
              data-testid="btn-go-stage"
              onClick={() => void goOnStage()}
              className="flex h-12 items-center gap-2 whitespace-nowrap rounded-full bg-brand px-5 text-sm font-bold text-paper active:scale-95"
            >
              <Icon name="mic" size={18} />
              Subir no palco
            </button>
          )}
          <button
            onClick={testSound}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-paper/10 text-paper ring-1 ring-paper/20 active:scale-90"
            aria-label="Testar som"
            title="Testar som"
          >
            <Icon name="soundTest" size={20} />
          </button>
          <button
            onClick={() => setTab('gifts')}
            className={`flex h-12 w-12 items-center justify-center rounded-full text-paper active:scale-90 ${
              onStage ? 'bg-brand' : 'bg-paper/10 ring-1 ring-paper/20'
            }`}
            aria-label="Enviar presente"
          >
            <Icon name="gift" size={20} />
          </button>
          <button
            onClick={onLeave}
            className="rounded-full bg-paper/15 px-5 py-3 text-sm font-bold text-paper active:scale-95"
          >
            Sair
          </button>
        </div>
        <p className="flex items-center justify-center gap-1.5 pb-2 text-center text-[11px] text-faint/40">
          {onStage ? (
            <>
              {micOn ? 'Mic ligado' : 'Mic desligado'} • {camOn ? 'Câmera ligada' : 'Câmera desligada'}
            </>
          ) : (
            'Você está na plateia — escuta e usa o chat'
          )}
          {isHost && (
            <span className="flex items-center gap-1 text-mist">
              <Icon name="crown" size={11} />
              Você é o host
            </span>
          )}
        </p>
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
    </div>
  );
}
