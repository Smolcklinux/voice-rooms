import { useCallback, useEffect, useRef, useState } from 'react';
import type { GiftEvent, Profile, RoomInfo } from '../lib/types';
import { randomUid } from '../lib/types';
import { GIFT_CATALOG, RECHARGE_OPTIONS } from '../lib/gifts';
import { VoiceEngine } from '../lib/voice';
import type { PeerState, RoomSnapshot } from '../lib/voice';
import { reportGift } from '../lib/roomsApi';
import { AvatarBadge, GiftIcon, Icon } from './icons';

interface RoomViewProps {
  room: RoomInfo;
  profile: Profile;
  coins: number;
  isHost: boolean;
  onCoinsChange: (n: number) => void;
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
      className={`relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-2xl ring-2 transition ${
        peer.speaking ? 'speaking' : 'ring-white/10'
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
      <span className="absolute bottom-1 left-1 right-1 flex items-center justify-center gap-1 truncate rounded-full bg-black/60 px-2 py-0.5 text-center text-[11px] font-bold">
        {peer.meta.isHost && <Icon name="crown" size={12} className="shrink-0 text-amber-300" />}
        <span className="truncate">{peer.meta.name}</span>
      </span>
      <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
        <Icon name={peer.meta.micOn ? 'mic' : 'micOff'} size={13} />
      </span>
      {peer.speaking && (
        <span className="absolute left-1 top-1 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
          FALANDO
        </span>
      )}
    </button>
  );
}

type Tab = 'chat' | 'gifts' | 'ranking';

export default function RoomView({ room, profile, coins, isHost, onCoinsChange, onLeave }: RoomViewProps) {
  const engineRef = useRef<VoiceEngine | null>(null);
  const startedRef = useRef(false);
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  const [snap, setSnap] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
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
      },
      onError: (msg) => {
        setError(msg);
        setJoining(false);
      },
      onKicked: () => {
        setError('Você foi expulso da sala pelo host.');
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
      setError(
        'Não consegui acessar microfone/câmera. Permita o acesso nas configurações do navegador e entre de novo. ' +
          String(e),
      );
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
  }, [snap?.chat.length]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const peers = snap?.peers ?? [];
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

  const testSound = () => {
    engineRef.current?.unlockAudio();
    engineRef.current?.playTestTone();
    showToast('Tom de teste tocado — você ouviu o som?');
  };

  const sendChat = () => {
    const text = chatText.trim();
    if (!text) return;
    engineRef.current?.sendChat(text.slice(0, 200));
    setChatText('');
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
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/20 text-rose-300">
          <Icon name="close" size={28} />
        </div>
        <h2 className="mt-4 text-xl font-bold text-white">Não foi possível entrar na sala</h2>
        <p className="mt-2 max-w-sm text-sm text-purple-200/70">{error}</p>
        <button
          onClick={onLeave}
          className="mt-6 rounded-full bg-brand px-6 py-3 text-sm font-bold text-white active:scale-95"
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
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
          <button
            onClick={onLeave}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-lg text-white active:scale-95"
            aria-label="Sair da sala"
          >
            ←
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-white">{room.name}</p>
            <p className="truncate text-xs text-purple-200/60">
              {room.topic} • {peers.length} na sala • Código{' '}
              <button onClick={() => void copyCode()} className="font-bold text-purple-300">
                {room.code} {copied ? 'Copiado' : ''}
              </button>
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-1 text-xs font-bold text-rose-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
            AO VIVO
          </span>
          <button
            onClick={() => setShowRecharge(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
          >
            <Icon name="coins" size={16} />
            {coins.toLocaleString('pt-BR')}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-40 pt-4">
        {joining && (
          <div className="rounded-2xl bg-panel p-6 text-center ring-1 ring-white/10">
            <div className="mx-auto flex h-12 w-12 animate-pulse items-center justify-center rounded-full bg-brand/20 text-purple-300">
              <Icon name="mic" size={24} />
            </div>
            <p className="mt-2 font-bold text-white">Entrando na sala...</p>
            <p className="mt-1 text-sm text-purple-200/60">
              Ligando microfone e câmera e conectando com os participantes.
            </p>
          </div>
        )}

        {/* aviso de áudio bloqueado pelo navegador */}
        {audioBlocked.size > 0 && (
          <button
            onClick={unlockAllAudio}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-400/15 px-4 py-3 text-sm font-bold text-amber-300 ring-1 ring-amber-400/50 active:scale-[0.99]"
          >
            <Icon name="volume" size={18} />
            O navegador bloqueou o som — toque aqui para ativar o áudio
          </button>
        )}

        {/* palco */}
        <div className="mt-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-purple-200/80">
            <Icon name="users" size={16} />
            PALCO ({stage.length}/8)
          </h2>
          <span className="text-xs text-purple-200/50">toque num participante para interagir</span>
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
          {Array.from({ length: Math.max(0, 4 - (stage.length % 4 || 4)) }).map((_, i) =>
            stage.length > 0 && stage.length % 4 !== 0 ? (
              <div
                key={'empty-' + i}
                className="flex aspect-square items-center justify-center rounded-2xl bg-white/[0.03] text-2xl text-purple-200/30 ring-1 ring-white/5"
              >
                +
              </div>
            ) : null,
          )}
        </div>

        {/* plateia */}
        {audience.length > 0 && (
          <>
            <h2 className="mt-5 flex items-center gap-2 text-sm font-bold text-purple-200/80">
              <Icon name="users" size={16} />
              PLATEIA ({audience.length})
            </h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {audience.map((p) => (
                <button
                  key={p.meta.peerId}
                  onClick={() => setSelectedPeer(p.meta.peerId)}
                  className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm font-bold ring-1 active:scale-95 ${
                    selectedPeer === p.meta.peerId ? 'bg-brand/30 ring-brand' : 'bg-panel ring-white/10'
                  } ${p.speaking ? 'speaking' : ''}`}
                >
                  <AvatarBadge name={p.meta.name} color={p.meta.color} size={26} fontSize={12} />
                  {p.meta.name}
                  {!p.meta.micOn && <Icon name="micOff" size={14} className="text-rose-300" />}
                </button>
              ))}
            </div>
          </>
        )}

        {/* ações sobre o participante selecionado */}
        {selectedPeer && (
          <div className="mt-4 animate-pop-in rounded-2xl bg-panel2 p-4 ring-1 ring-brand/50">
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
                      <p className="flex items-center gap-1.5 truncate font-bold text-white">
                        {p.meta.name}
                        {p.meta.isHost && (
                          <span className="flex items-center gap-1 text-xs font-bold text-amber-300">
                            <Icon name="crown" size={13} />
                            Host
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-purple-200/60">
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
                        className="flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-bold text-white active:scale-95"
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
                          className="flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-sm font-bold active:scale-95"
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
                          className="rounded-full bg-rose-600 px-4 py-2 text-sm font-bold text-white active:scale-95"
                        >
                          Expulsar
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => setSelectedPeer(null)}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/5 text-sm font-bold active:scale-95"
                      aria-label="Fechar"
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                  {!isSelf && (
                    <div className="mt-3 border-t border-white/10 pt-3">
                      <p className="text-xs font-bold text-purple-200/70">
                        Volume de {p.meta.name}
                      </p>
                      <div className="mt-2 flex items-center gap-3">
                        <button
                          onClick={() => togglePeerMuted(p.meta.peerId)}
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-1 active:scale-90 ${
                            setting.muted
                              ? 'bg-rose-500/80 text-white ring-rose-400'
                              : 'bg-white/10 text-white ring-white/20'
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
                          className="flex-1 accent-fuchsia-500 disabled:opacity-40"
                          aria-label={`Volume de ${p.meta.name}`}
                        />
                        <span className="w-10 text-right text-xs font-bold text-purple-200/80">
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
        <div className="mt-5 overflow-hidden rounded-2xl bg-panel ring-1 ring-white/10">
          <div className="flex border-b border-white/10">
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
                className={`flex flex-1 items-center justify-center gap-2 py-3 text-sm font-bold ${
                  tab === key ? 'bg-brand/25 text-white' : 'text-purple-200/60'
                }`}
              >
                <Icon name={icon} size={16} />
                {label}
              </button>
            ))}
          </div>

          {tab === 'chat' && (
            <div className="flex h-64 flex-col">
              <div className="flex-1 overflow-y-auto px-4 py-3">
                {(snap?.chat ?? []).length === 0 && (
                  <p className="text-center text-sm text-purple-200/50">
                    Ninguém falou nada ainda. Diga oi!
                  </p>
                )}
                {(snap?.chat ?? []).map((m) =>
                  m.system ? (
                    <p key={m.id} className="py-1 text-center text-xs text-purple-300/70">
                      {m.text}
                    </p>
                  ) : (
                    <p key={m.id} className="py-1 text-sm leading-snug">
                      <span style={{ color: m.color }} className="font-bold">
                        {m.from}:
                      </span>{' '}
                      <span className="text-purple-50">{m.text}</span>
                    </p>
                  ),
                )}
                <div ref={chatEndRef} />
              </div>
              <div className="flex gap-2 border-t border-white/10 p-3">
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') sendChat();
                  }}
                  placeholder="Escreva uma mensagem..."
                  maxLength={200}
                  className="flex-1 rounded-full bg-ink px-4 py-2.5 text-sm outline-none ring-1 ring-white/10 placeholder:text-purple-200/40 focus:ring-brand"
                />
                <button
                  onClick={sendChat}
                  className="flex items-center gap-1.5 rounded-full bg-brand px-5 text-sm font-bold text-white active:scale-95"
                >
                  <Icon name="send" size={15} />
                  Enviar
                </button>
              </div>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-purple-200/70">
                Presente para:
                {targetPeer && (
                  <span className="flex items-center gap-2 font-bold text-white">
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
                    className="flex flex-col items-center rounded-xl bg-ink px-1 py-3 ring-1 ring-white/10 transition active:scale-90 disabled:opacity-40"
                  >
                    <GiftIcon icon={g.icon} color={g.color} size={34} />
                    <span className="mt-1 text-[11px] font-bold text-white">{g.name}</span>
                    <span className="flex items-center gap-1 text-[11px] font-bold text-amber-300">
                      <Icon name="coins" size={11} />
                      {g.price}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-purple-200/50">
                O presente anima na tela de todo mundo na sala e conta no ranking. Suas moedas ficam salvas neste
                aparelho.
              </p>
            </div>
          )}

          {tab === 'ranking' && (
            <div className="p-4">
              {(snap?.leaderboard ?? []).length === 0 ? (
                <p className="py-4 text-center text-sm text-purple-200/50">
                  Ninguém recebeu presentes ainda. Seja o primeiro!
                </p>
              ) : (
                <ol className="space-y-2">
                  {(snap?.leaderboard ?? []).map((entry, i) => (
                    <li
                      key={entry.name}
                      className="flex items-center gap-3 rounded-xl bg-ink px-4 py-3 ring-1 ring-white/10"
                    >
                      <span className="w-8 text-center text-sm font-bold text-purple-200/80">
                        {i + 1}º
                      </span>
                      <AvatarBadge name={entry.name} color={entry.color} size={32} fontSize={14} />
                      <span className="flex-1 truncate font-bold text-white">{entry.name}</span>
                      <span className="flex items-center gap-1 text-sm font-bold text-amber-300">
                        <Icon name="coins" size={14} />
                        {entry.total.toLocaleString('pt-BR')}
                      </span>
                      <span className="text-xs text-purple-200/60">{entry.count} presentes</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-3 text-xs text-purple-200/50">
                Ranking da sala em tempo real, somando todos os presentes recebidos.
              </p>
            </div>
          )}
        </div>
      </main>

      {/* presentes flutuando */}
      <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
        {floats.map((f) => (
          <span
            key={f.id}
            className="gift-float absolute bottom-24 drop-shadow-[0_0_12px_rgba(168,85,247,0.8)]"
            style={{ left: `${f.left}%` }}
          >
            <GiftIcon icon={f.icon} color={f.color} size={48} />
          </span>
        ))}
      </div>

      {/* controles fixos */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-center gap-3 px-4 py-3">
          <button
            onClick={toggleMic}
            className={`flex h-12 w-12 items-center justify-center rounded-full text-white ring-1 active:scale-90 ${
              micOn ? 'bg-white/10 ring-white/20' : 'bg-rose-600 ring-rose-400'
            }`}
            aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
          >
            <Icon name={micOn ? 'mic' : 'micOff'} size={20} />
          </button>
          <button
            onClick={toggleCam}
            className={`flex h-12 w-12 items-center justify-center rounded-full text-white ring-1 active:scale-90 ${
              camOn ? 'bg-white/10 ring-white/20' : 'bg-rose-600 ring-rose-400'
            }`}
            aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'}
          >
            <Icon name={camOn ? 'video' : 'videoOff'} size={20} />
          </button>
          <button
            onClick={() => void engineRef.current?.switchCamera()}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/20 active:scale-90"
            aria-label="Trocar câmera"
          >
            <Icon name="switchCamera" size={20} />
          </button>
          <button
            onClick={testSound}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/20 active:scale-90"
            aria-label="Testar som"
            title="Testar som"
          >
            <Icon name="soundTest" size={20} />
          </button>
          <button
            onClick={() => setTab('gifts')}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-white shadow-lg shadow-fuchsia-900/50 active:scale-90"
            aria-label="Enviar presente"
          >
            <Icon name="gift" size={20} />
          </button>
          <button
            onClick={onLeave}
            className="rounded-full bg-rose-600 px-5 py-3 text-sm font-bold text-white active:scale-95"
          >
            Sair
          </button>
        </div>
        <p className="flex items-center justify-center gap-1.5 pb-2 text-center text-[11px] text-purple-200/40">
          {micOn ? 'Mic ligado' : 'Mic desligado'} • {camOn ? 'Câmera ligada' : 'Câmera desligada'}
          {isHost && (
            <span className="flex items-center gap-1 text-amber-300">
              <Icon name="crown" size={11} />
              Você é o host
            </span>
          )}
        </p>
      </div>

      {/* modal recarga */}
      {showRecharge && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-2xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="flex items-center gap-2 text-lg font-bold text-white">
              <Icon name="coins" size={20} className="text-amber-300" />
              Recarregar moedas
            </h3>
            <p className="mt-1 text-sm text-purple-200/70">
              Recarga simulada para demonstração — nenhum pagamento real é feito e nenhuma cobrança acontece.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {RECHARGE_OPTIONS.map((amount) => (
                <button
                  key={amount}
                  onClick={() => {
                    onCoinsChange(coins + amount);
                    setShowRecharge(false);
                    showToast(`+${amount} moedas adicionadas (recarga simulada)`);
                  }}
                  className="rounded-xl bg-amber-400/15 px-4 py-4 font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <Icon name="coins" size={16} />
                    {amount.toLocaleString('pt-BR')}
                  </span>
                  <span className="block text-xs font-normal text-amber-200/60">moedas</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowRecharge(false)}
              className="mt-4 w-full rounded-xl bg-white/10 py-3 text-sm font-bold active:scale-95"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 animate-pop-in rounded-full bg-white px-4 py-2 text-sm font-bold text-black shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
