import { useEffect, useRef, useState } from 'react';
import type { GiftEvent, Profile, RoomInfo } from '../lib/types';
import { randomUid } from '../lib/types';
import { GIFT_CATALOG, RECHARGE_OPTIONS } from '../lib/gifts';
import { VoiceEngine } from '../lib/voice';
import type { PeerState, RoomSnapshot } from '../lib/voice';
import { reportGift } from '../lib/roomsApi';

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
  emoji: string;
  left: number;
}

function VideoTile({
  peer,
  isSelf,
  selected,
  onSelect,
}: {
  peer: PeerState;
  isSelf: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = peer.stream;
  }, [peer.stream]);

  useEffect(() => {
    if (audioRef.current && !isSelf) audioRef.current.srcObject = peer.stream;
  }, [peer.stream, isSelf]);

  const hasVideo = peer.stream && peer.meta.camOn && peer.stream.getVideoTracks().some((t) => t.enabled);

  return (
    <button
      onClick={onSelect}
      className={`relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-3xl ring-2 transition ${
        peer.speaking ? 'speaking' : 'ring-white/10'
      } ${selected ? 'ring-brand' : ''}`}
      style={{ background: peer.meta.color + '33' }}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="text-4xl drop-shadow-lg">{peer.meta.avatar}</span>
      )}
      {!isSelf && <audio ref={audioRef} autoPlay playsInline />}
      <span className="absolute bottom-1 left-1 right-1 truncate rounded-full bg-black/60 px-2 py-0.5 text-center text-[11px] font-bold">
        {peer.meta.isHost ? '👑 ' : ''}
        {peer.meta.name}
      </span>
      <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-xs">
        {peer.meta.micOn ? '🎙️' : '🔇'}
      </span>
      {peer.speaking && (
        <span className="absolute left-1 top-1 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black">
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
  const chatEndRef = useRef<HTMLDivElement>(null);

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
        setFloats((f) => [
          ...f,
          { id: event.id + '-' + randomUid(), emoji: event.emoji, left: 15 + Math.random() * 70 },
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
      emoji: gift.emoji,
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
    showToast(`${gift.emoji} ${gift.name} enviado para ${targetPeer.meta.name}!`);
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
        <p className="text-5xl">😕</p>
        <h2 className="mt-4 text-xl font-bold">Não foi possível entrar na sala</h2>
        <p className="mt-2 max-w-sm text-sm text-purple-200/70">{error}</p>
        <button
          onClick={onLeave}
          className="mt-6 rounded-full bg-gradient-to-r from-brand to-brand2 px-6 py-3 text-sm font-bold active:scale-95"
        >
          Voltar ao lobby
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-gradient-to-b from-[#150b28] via-ink to-ink">
      {/* topo da sala */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/85 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
          <button
            onClick={onLeave}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-lg active:scale-95"
            aria-label="Sair da sala"
          >
            ←
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold">
              {room.emoji} {room.name}
            </p>
            <p className="truncate text-xs text-purple-200/60">
              {room.topic} • {peers.length} na sala • Código{' '}
              <button onClick={() => void copyCode()} className="font-bold text-purple-300">
                {room.code} {copied ? '✓ copiado' : '📋'}
              </button>
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-rose-500/20 px-2.5 py-1 text-xs font-black text-rose-300">
            ● AO VIVO
          </span>
          <button
            onClick={() => setShowRecharge(true)}
            className="flex shrink-0 items-center gap-1 rounded-full bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
          >
            🪙 {coins.toLocaleString('pt-BR')}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-40 pt-4">
        {joining && (
          <div className="rounded-3xl bg-panel p-6 text-center ring-1 ring-white/10">
            <p className="animate-wiggle text-4xl">🎙️</p>
            <p className="mt-2 font-bold">Entrando na sala...</p>
            <p className="mt-1 text-sm text-purple-200/60">
              Ligando microfone e câmera e conectando com os participantes.
            </p>
          </div>
        )}

        {/* palco */}
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black tracking-wide text-purple-200/80">🎤 PALCO ({stage.length}/8)</h2>
          <span className="text-xs text-purple-200/50">toque num participante para interagir</span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {stage.map((p) => (
            <VideoTile
              key={p.meta.peerId}
              peer={p}
              isSelf={p.meta.peerId === snap?.selfId}
              selected={selectedPeer === p.meta.peerId}
              onSelect={() => setSelectedPeer(p.meta.peerId)}
            />
          ))}
          {Array.from({ length: Math.max(0, 4 - (stage.length % 4 || 4)) }).map((_, i) =>
            stage.length > 0 && stage.length % 4 !== 0 ? (
              <div
                key={'empty-' + i}
                className="flex aspect-square items-center justify-center rounded-3xl bg-white/[0.03] text-2xl text-purple-200/30 ring-1 ring-white/5"
              >
                +
              </div>
            ) : null,
          )}
        </div>

        {/* plateia */}
        {audience.length > 0 && (
          <>
            <h2 className="mt-5 text-sm font-black tracking-wide text-purple-200/80">
              👀 PLATEIA ({audience.length})
            </h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {audience.map((p) => (
                <button
                  key={p.meta.peerId}
                  onClick={() => setSelectedPeer(p.meta.peerId)}
                  className={`flex items-center gap-2 rounded-full px-3 py-2 text-sm font-bold ring-1 active:scale-95 ${
                    selectedPeer === p.meta.peerId ? 'bg-brand/30 ring-brand' : 'bg-panel ring-white/10'
                  } ${p.speaking ? 'speaking' : ''}`}
                >
                  <span>{p.meta.avatar}</span>
                  {p.meta.name}
                  {!p.meta.micOn && <span>🔇</span>}
                </button>
              ))}
            </div>
          </>
        )}

        {/* ações sobre o participante selecionado */}
        {selectedPeer && (
          <div className="mt-4 animate-pop-in rounded-3xl bg-panel2 p-4 ring-1 ring-brand/50">
            {(() => {
              const p = peers.find((x) => x.meta.peerId === selectedPeer);
              if (!p) return null;
              const isSelf = p.meta.peerId === snap?.selfId;
              return (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-2xl">{p.meta.avatar}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold">
                      {p.meta.name} {p.meta.isHost ? '👑 Host' : ''}
                    </p>
                    <p className="text-xs text-purple-200/60">
                      {p.meta.seat < 8 ? 'No palco' : 'Na plateia'} • {p.meta.micOn ? 'Mic ligado' : 'Mic desligado'}
                    </p>
                  </div>
                  {!isSelf && (
                    <button
                      onClick={() => {
                        setGiftTarget(p.meta.peerId);
                        setTab('gifts');
                        setSelectedPeer(null);
                      }}
                      className="rounded-full bg-gradient-to-r from-brand to-brand2 px-4 py-2 text-sm font-bold active:scale-95"
                    >
                      🎁 Presentear
                    </button>
                  )}
                  {isHost && !isSelf && (
                    <>
                      <button
                        onClick={() => {
                          engineRef.current?.hostMute(p.meta.peerId);
                          showToast(`${p.meta.name} foi mutado`);
                        }}
                        className="rounded-full bg-white/10 px-4 py-2 text-sm font-bold active:scale-95"
                      >
                        🔇 Mutar
                      </button>
                      <button
                        onClick={() => {
                          engineRef.current?.hostKick(p.meta.peerId);
                          setSelectedPeer(null);
                          showToast(`${p.meta.name} foi expulso`);
                        }}
                        className="rounded-full bg-rose-500/80 px-4 py-2 text-sm font-bold active:scale-95"
                      >
                        🚫 Expulsar
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setSelectedPeer(null)}
                    className="rounded-full bg-white/5 px-3 py-2 text-sm font-bold active:scale-95"
                  >
                    ✕
                  </button>
                </div>
              );
            })()}
          </div>
        )}

        {/* abas: chat / presentes / ranking */}
        <div className="mt-5 overflow-hidden rounded-3xl bg-panel ring-1 ring-white/10">
          <div className="flex border-b border-white/10">
            {(
              [
                ['chat', '💬 Chat'],
                ['gifts', '🎁 Presentes'],
                ['ranking', '🏆 Ranking'],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex-1 py-3 text-sm font-bold ${
                  tab === key ? 'bg-brand/25 text-white' : 'text-purple-200/60'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'chat' && (
            <div className="flex h-64 flex-col">
              <div className="flex-1 overflow-y-auto px-4 py-3">
                {(snap?.chat ?? []).length === 0 && (
                  <p className="text-center text-sm text-purple-200/50">
                    Ninguém falou nada ainda. Diga oi! 👋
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
                        {m.avatar} {m.from}:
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
                  className="rounded-full bg-gradient-to-r from-brand to-brand2 px-5 text-sm font-bold active:scale-95"
                >
                  Enviar
                </button>
              </div>
            </div>
          )}

          {tab === 'gifts' && (
            <div className="p-4">
              <p className="text-sm text-purple-200/70">
                Presente para:{' '}
                <button
                  onClick={() => setTab('ranking')}
                  className="font-bold text-white underline decoration-dotted"
                >
                  {targetPeer ? `${targetPeer.meta.avatar} ${targetPeer.meta.name}` : 'ninguém'}
                </button>{' '}
                — toque num participante no palco para trocar o destino.
              </p>
              <div className="mt-3 grid grid-cols-5 gap-2">
                {GIFT_CATALOG.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => sendGift(g.id)}
                    disabled={!targetPeer}
                    className="flex flex-col items-center rounded-2xl bg-ink px-1 py-3 ring-1 ring-white/10 transition active:scale-90 disabled:opacity-40"
                  >
                    <span className="text-3xl">{g.emoji}</span>
                    <span className="mt-1 text-[11px] font-bold">{g.name}</span>
                    <span className="text-[11px] font-bold text-amber-300">🪙 {g.price}</span>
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
                  Ninguém recebeu presentes ainda. Seja o primeiro! 🎁
                </p>
              ) : (
                <ol className="space-y-2">
                  {(snap?.leaderboard ?? []).map((entry, i) => (
                    <li
                      key={entry.name}
                      className="flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 ring-1 ring-white/10"
                    >
                      <span className="text-lg font-black">
                        {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}
                      </span>
                      <span className="text-2xl">{entry.avatar}</span>
                      <span className="flex-1 truncate font-bold">{entry.name}</span>
                      <span className="text-sm font-bold text-amber-300">
                        🪙 {entry.total.toLocaleString('pt-BR')} • {entry.count}🎁
                      </span>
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
            className="gift-float absolute bottom-24 text-5xl drop-shadow-[0_0_12px_rgba(168,85,247,0.8)]"
            style={{ left: `${f.left}%` }}
          >
            {f.emoji}
          </span>
        ))}
      </div>

      {/* controles fixos */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-center gap-3 px-4 py-3">
          <button
            onClick={toggleMic}
            className={`flex h-12 w-12 flex-col items-center justify-center rounded-full p-3 text-xl ring-1 active:scale-90 ${
              micOn ? 'bg-white/10 ring-white/20' : 'bg-rose-500/80 ring-rose-400'
            }`}
            aria-label={micOn ? 'Desligar microfone' : 'Ligar microfone'}
          >
            {micOn ? '🎙️' : '🔇'}
          </button>
          <button
            onClick={toggleCam}
            className={`flex flex-col items-center justify-center rounded-full p-3 text-xl ring-1 active:scale-90 ${
              camOn ? 'bg-white/10 ring-white/20' : 'bg-rose-500/80 ring-rose-400'
            }`}
            aria-label={camOn ? 'Desligar câmera' : 'Ligar câmera'}
          >
            {camOn ? '📹' : '🚫'}
          </button>
          <button
            onClick={() => void engineRef.current?.switchCamera()}
            className="flex flex-col items-center justify-center rounded-full bg-white/10 p-3 text-xl ring-1 ring-white/20 active:scale-90"
            aria-label="Trocar câmera"
          >
            🔄
          </button>
          <button
            onClick={() => setTab('gifts')}
            className="flex flex-col items-center justify-center rounded-full bg-gradient-to-r from-brand to-brand2 p-3 text-xl shadow-lg shadow-fuchsia-900/50 active:scale-90"
            aria-label="Enviar presente"
          >
            🎁
          </button>
          <button
            onClick={onLeave}
            className="rounded-full bg-rose-600 px-5 py-3 text-sm font-bold active:scale-95"
          >
            Sair
          </button>
        </div>
        <p className="pb-2 text-center text-[11px] text-purple-200/40">
          {micOn ? 'Mic ligado' : 'Mic desligado'} • {camOn ? 'Câmera ligada' : 'Câmera desligada'}
          {isHost ? ' • Você é o host 👑' : ''}
        </p>
      </div>

      {/* modal recarga */}
      {showRecharge && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-md animate-pop-in rounded-3xl bg-panel2 p-5 ring-1 ring-white/15">
            <h3 className="text-lg font-bold">🪙 Recarregar moedas</h3>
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
                  className="rounded-2xl bg-amber-400/15 px-4 py-4 font-bold text-amber-300 ring-1 ring-amber-400/40 active:scale-95"
                >
                  🪙 {amount.toLocaleString('pt-BR')}
                  <span className="block text-xs font-normal text-amber-200/60">moedas</span>
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowRecharge(false)}
              className="mt-4 w-full rounded-2xl bg-white/10 py-3 text-sm font-bold active:scale-95"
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
