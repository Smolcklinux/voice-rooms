import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import VoicePlayer, { formatVoiceDuration } from './VoicePlayer';

/** Máximo de 60 segundos por mensagem de voz. */
const MAX_SECONDS = 60;

function pickMimeType(): string | undefined {
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) return t;
  }
  return undefined;
}

/**
 * Gravador de mensagem de voz: toca no microfone, grava (até 60 s),
 * ouve a prévia, descarta ou envia. O envio (upload p/ Cloudinary) é
 * feito por quem usa o componente, via `onSend(blob, segundos)`.
 * `onActiveChange` avisa quando entra/sai de gravação/prévia, para quem
 * usa esconder o campo de texto enquanto grava. Sem microfone ou sem
 * permissão, mostra o erro honestamente e não quebra.
 */
export default function VoiceRecorder({
  onSend,
  disabled,
  onActiveChange,
}: {
  onSend: (blob: Blob, durationSeconds: number) => void;
  disabled?: boolean;
  onActiveChange?: (active: boolean) => void;
}) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'preview'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [error, setError] = useState('');
  const mediaRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  // Item 55 (check-up 2026-12-16): toque duplo não abre dois microfones,
  // desmontar no meio não vaza stream/recorder e a URL revogada é sempre
  // a da prévia atual (ref, não o estado velho do primeiro render).
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const sentRef = useRef(false);
  const mountedRef = useRef(true);
  const previewUrlRef = useRef('');

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // Avisa quem usa quando começa/termina de gravar (para esconder o campo de texto).
  useEffect(() => {
    onActiveChange?.(state !== 'idle');
  }, [state, onActiveChange]);

  const revokePreview = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = '';
  };

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      const rec = mediaRef.current;
      mediaRef.current = null;
      if (rec) {
        // Sem onstop: desmontar não cria prévia nem URL nova.
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.onerror = null;
        if (rec.state !== 'inactive') {
          try { rec.stop(); } catch { /* já parou */ }
        }
      }
      stopStream();
      revokePreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stop = () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    clearTimer();
    const rec = mediaRef.current;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch { stopStream(); setState('idle'); }
    } else {
      stopStream();
      setState('idle');
    }
  };

  const start = async () => {
    if (startingRef.current || state !== 'idle') return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Este navegador não suporta gravação de áudio.');
      return;
    }
    startingRef.current = true;
    stoppingRef.current = false;
    sentRef.current = false;
    setState('starting');
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mime = pickMimeType();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onerror = () => {
        clearTimer();
        stopStream();
        mediaRef.current = null;
        if (mountedRef.current) {
          setError('A gravação falhou. Tente de novo.');
          setState('idle');
        }
      };
      rec.onstop = () => {
        stopStream();
        mediaRef.current = null;
        if (!mountedRef.current) return;
        const b = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const dur = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        revokePreview();
        const url = URL.createObjectURL(b);
        previewUrlRef.current = url;
        setBlob(b);
        setPreviewUrl(url);
        setSeconds(dur);
        setState('preview');
      };
      mediaRef.current = rec;
      rec.start(250);
      startedAtRef.current = Date.now();
      setSeconds(0);
      setState('recording');
      timerRef.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setSeconds(s);
        if (s >= MAX_SECONDS) stop();
      }, 250);
    } catch {
      // Permissão negada ou recorder que não nasceu: nenhum stream fica aberto.
      stream?.getTracks().forEach((t) => t.stop());
      if (streamRef.current === stream) streamRef.current = null;
      mediaRef.current = null;
      if (mountedRef.current) {
        setError('Não consegui acessar o microfone. Permita o acesso e tente de novo.');
        setState('idle');
      }
    } finally {
      startingRef.current = false;
    }
  };

  const discard = () => {
    revokePreview();
    setPreviewUrl('');
    setBlob(null);
    setSeconds(0);
    setState('idle');
  };

  const send = () => {
    if (!blob || sentRef.current) return;
    sentRef.current = true;
    onSend(blob, seconds);
    discard();
  };

  if (state === 'recording') {
    return (
      <span className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-2 text-sm font-medium text-red-300 ring-1 ring-red-500/40">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
          Gravando {formatVoiceDuration(seconds)}
        </span>
        <button
          onClick={stop}
          data-testid="btn-voice-stop"
          aria-label="Parar gravação"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-500 text-paper active:scale-90"
        >
          <span className="h-3.5 w-3.5 rounded-sm bg-paper" />
        </button>
      </span>
    );
  }

  if (state === 'preview' && blob) {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-1">
          <VoicePlayer url={previewUrl} duration={seconds} />
        </span>
        <button
          onClick={discard}
          data-testid="btn-voice-discard"
          aria-label="Descartar áudio"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90"
        >
          <Icon name="trash" size={16} />
        </button>
        <button
          onClick={send}
          data-testid="btn-voice-send"
          aria-label="Enviar áudio"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-paper active:scale-90"
        >
          <Icon name="send" size={16} />
        </button>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-2">
      {error && <span className="max-w-44 text-xs leading-snug text-red-300">{error}</span>}
      <button
        onClick={start}
        disabled={disabled || state === 'starting'}
        data-testid="btn-voice-record"
        aria-label="Gravar mensagem de voz"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-panel2 text-paper ring-1 ring-paper/20 active:scale-90 disabled:opacity-40"
      >
        <Icon name="mic" size={18} />
      </button>
    </span>
  );
}
