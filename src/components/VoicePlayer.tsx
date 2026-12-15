import { useRef, useState } from 'react';
import { Icon } from './icons';
import { safeAudioUrl } from '../lib/wireGuard';

/** "0:07" — duração curta de áudio de voz. Valores inválidos viram 0:00. */
export function formatVoiceDuration(totalSeconds: number): string {
  const s = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Player pequeno de mensagem de voz: tocar/pausar, barra de progresso
 * (toque para pular) e tempo atual/total. O áudio vem do Cloudinary.
 */
export default function VoicePlayer({
  url,
  duration,
}: {
  url: string;
  duration?: number;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(duration ?? 0);
  // Áudio só do Cloudinary (onde o app grava); blob: é prévia local.
  const safeUrl = url?.startsWith('blob:') ? url : safeAudioUrl(url);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) el.pause();
    else void el.play().catch(() => undefined);
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    const bar = barRef.current;
    if (!el || !bar || !total) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    el.currentTime = ratio * total;
    setCurrent(el.currentTime);
  };

  const pct = total > 0 ? Math.min(100, (current / total) * 100) : 0;
  return (
    <span className="flex items-center gap-2 py-0.5">
      <audio
        ref={audioRef}
        src={safeUrl}
        preload="none"
        onLoadedMetadata={(e) => {
          // Alguns áudios (webm gravado, data URI) reportam Infinity até
          // carregar de verdade — nesse caso fica a duração informada.
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotal(d);
        }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onEnded={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button
        onClick={toggle}
        aria-label={playing ? 'Pausar áudio' : 'Ouvir áudio'}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90"
      >
        <Icon name={playing ? 'pause' : 'play'} size={15} />
      </button>
      <span
        ref={barRef}
        onClick={seek}
        className="relative h-1.5 min-w-20 flex-1 cursor-pointer rounded-full bg-paper/20"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={Math.round(total)}
        aria-valuenow={Math.round(current)}
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-paper"
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="shrink-0 text-xs font-semibold text-paper/80">
        {formatVoiceDuration(current)} / {formatVoiceDuration(total)}
      </span>
    </span>
  );
}
