import type { RefObject } from 'react';
import { AvatarBadge, Icon } from './icons';
import Pet from './Pet';
import { formatVoiceDuration } from './VoicePlayer';

/**
 * Tela da chamada de voz 1 a 1 (item 8): toque de entrada, chamada de
 * saída e chamada em andamento — mudo, volume, encerrar, duração.
 * O botão é VOLUME (alto/baixo) de verdade: no navegador não há como
 * rotear entre alto-falante e fone de ouvido, então nada de prometer
 * "alto-falante" que só muda o volume. O <audio> do outro lado fica
 * aqui; o App liga o stream nele.
 */

export interface CallUiState {
  status: 'idle' | 'calling' | 'ringing' | 'in-call';
  peerUid: string;
  peerName: string;
  peerColor: string;
  peerAvatarUrl?: string;
  /** true quando a chamada chegou (eu recebo); false quando eu liguei. */
  incoming: boolean;
  muted: boolean;
  speaker: boolean;
  seconds: number;
  /** Item 80: segundos restantes para atender (só em ringing). */
  ringingLeft?: number;
}

interface CallOverlayProps {
  call: CallUiState;
  audioRef: RefObject<HTMLAudioElement | null>;
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
}

export default function CallOverlay({
  call,
  audioRef,
  onAccept,
  onDecline,
  onEnd,
  onToggleMute,
  onToggleSpeaker,
}: CallOverlayProps) {
  if (call.status === 'idle') return null;

  const statusText =
    call.status === 'ringing'
      ? 'Chamada de voz recebida…'
      : call.status === 'calling'
        ? 'Chamando…'
        : formatVoiceDuration(call.seconds);

  return (
    <div className="fixed inset-0 z-[80] flex flex-col items-center justify-between bg-ink/95 px-6 py-14 text-center backdrop-blur">
      {/* Áudio do outro lado — sem controles visíveis. */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      <div className="flex flex-col items-center">
        <Pet size={56} />
        <AvatarBadge
          name={call.peerName}
          color={call.peerColor}
          size={110}
          fontSize={44}
          imageUrl={call.peerAvatarUrl}
        />
        <p className="mt-5 flex items-center gap-2 text-2xl font-bold text-paper">
          {call.peerName}
        </p>
        <p className="mt-1 text-sm text-faint/70">UID {call.peerUid}</p>
        {/* Identidade da chamada não tem prova (V15): UID de equipe
            declarado no PeerJS não ganha selo aqui — quem se passar
            pelo UID 1 aparece como usuário comum, com este aviso. */}
        {/^[1-9]\d?$/.test(call.peerUid) && Number(call.peerUid) <= 50 && (
          <p className="mt-2 max-w-xs rounded-2xl bg-amber-400/15 px-3 py-2 text-xs font-medium text-amber-200 ring-1 ring-amber-400/40">
            UID de equipe sem prova nesta chamada. Se pedirem algo em nome do Fallou, confirme antes pelo canal oficial.
          </p>
        )}
        <p className="mt-3 text-base font-semibold text-mist">{statusText}</p>
        {call.status === 'calling' && (
          <p className="mt-1 text-xs text-faint/60">
            Sem resposta em 45 s, a chamada encerra sozinha.
          </p>
        )}
        {call.status === 'ringing' && (
          <p className={`mt-1 text-xs ${(call.ringingLeft ?? 45) <= 10 ? 'font-semibold text-amber-300' : 'text-faint/60'}`}>
            Atenda em até {Math.max(0, call.ringingLeft ?? 45)} s — depois a chamada expira.
          </p>
        )}
        {(call.status === 'ringing' || call.status === 'calling') && (
          <p className="mt-1 max-w-xs text-xs text-faint/60">
            Ao {call.status === 'ringing' ? 'atender' : 'ligar'}, o microfone do palco da sala é fechado — a sala não ouve esta conversa.
          </p>
        )}
      </div>

      {call.status === 'ringing' ? (
        <div className="flex items-center gap-10">
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onDecline}
              data-testid="call-decline-btn"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white shadow-lg active:scale-90"
              aria-label="Recusar chamada"
            >
              <Icon name="close" size={26} />
            </button>
            <span className="text-xs font-medium text-faint">Recusar</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onAccept}
              data-testid="call-accept-btn"
              className="flex h-16 w-16 animate-pop-in items-center justify-center rounded-full bg-green-500 text-white shadow-lg active:scale-90"
              aria-label="Aceitar chamada"
            >
              <Icon name="phone" size={26} />
            </button>
            <span className="text-xs font-medium text-faint">Aceitar</span>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-6">
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onToggleMute}
              data-testid="call-mute-btn"
              className={`flex h-14 w-14 items-center justify-center rounded-full active:scale-90 ${
                call.muted ? 'bg-red-500 text-white' : 'bg-paper/10 text-paper'
              }`}
              aria-label={call.muted ? 'Ativar microfone' : 'Silenciar microfone'}
            >
              <Icon name={call.muted ? 'micOff' : 'mic'} size={22} />
            </button>
            <span className="text-xs font-medium text-faint">{call.muted ? 'Mudo' : 'Microfone'}</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onEnd}
              data-testid="call-end-btn"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500 text-white shadow-lg active:scale-90"
              aria-label="Encerrar chamada"
            >
              <Icon name="close" size={26} />
            </button>
            <span className="text-xs font-medium text-faint">Encerrar</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onToggleSpeaker}
              data-testid="call-speaker-btn"
              className={`flex h-14 w-14 items-center justify-center rounded-full active:scale-90 ${
                call.speaker ? 'bg-brand text-paper' : 'bg-paper/10 text-paper'
              }`}
              aria-label={call.speaker ? 'Volume baixo' : 'Volume alto'}
            >
              <Icon name={call.speaker ? 'volume' : 'volumeLow'} size={22} />
            </button>
            <span className="text-xs font-medium text-faint">{call.speaker ? 'Volume alto' : 'Volume baixo'}</span>
          </div>
        </div>
      )}
    </div>
  );
}
