import { useEffect, useRef } from 'react';
import type { CinemaState } from '../lib/types';
import { expectedCinemaPosition } from '../lib/pkCinema';

/**
 * Player do Cinema sincronizado.
 *
 * Usa o embed youtube-nocookie com enablejsapi=1 e conversa por
 * postMessage (sem carregar script externo do YouTube — a CSP do app
 * só permite frame do youtube-nocookie). O estado autoritativo vem do
 * controlador (dono/admin): posição + relógio. A cada 4s este aparelho
 * compara onde o vídeo está com onde deveria estar e corrige a deriva
 * com um seek suave; play/pause também acompanham o controlador.
 *
 * Autoplay com som pode ser bloqueado pelo navegador até a pessoa tocar
 * na tela — nesse caso o toque no próprio vídeo libera (controls=0,
 * mas o clique no player continua valendo como gesto).
 */
export default function CinemaPlayer({
  state,
  onInfo,
  onEnded,
}: {
  state: CinemaState;
  /** Posição/duração reais deste player (o controlador retransmite). */
  onInfo?: (info: { currentTime: number; duration: number; playerState: number }) => void;
  onEnded?: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const infoRef = useRef({ currentTime: 0, duration: 0, playerState: -1 });
  const stateRef = useRef(state);
  stateRef.current = state;
  const callbacksRef = useRef({ onInfo, onEnded });
  callbacksRef.current = { onInfo, onEnded };

  const command = (func: string, args: unknown[] = []) => {
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube-nocookie.com',
    );
  };
  const commandRef = useRef(command);
  commandRef.current = command;

  // Escuta as informações do player (posição, duração, estado).
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== 'https://www.youtube-nocookie.com') return;
      let data: { event?: string; info?: { currentTime?: number; duration?: number; playerState?: number } };
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (data.event === 'infoDelivery' && data.info) {
        const info = {
          currentTime: Number(data.info.currentTime) || 0,
          duration: Number(data.info.duration) || 0,
          playerState: Number(data.info.playerState ?? -1),
        };
        infoRef.current = info;
        callbacksRef.current.onInfo?.(info);
      }
      if (data.event === 'onStateChange') {
        const st = Number((data as { info?: number }).info);
        if (st === 0) callbacksRef.current.onEnded?.();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Handshake + sincronização inicial ao trocar de vídeo.
  useEffect(() => {
    const t = window.setTimeout(() => {
      frameRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: 'fallou-cinema' }),
        'https://www.youtube-nocookie.com',
      );
      const s = stateRef.current;
      commandRef.current('seekTo', [expectedCinemaPosition(s, Date.now()), true]);
      commandRef.current(s.playing ? 'playVideo' : 'pauseVideo');
    }, 900);
    return () => window.clearTimeout(t);
  }, [state.videoId]);

  // Correção de deriva: acompanha o relógio do controlador.
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = stateRef.current;
      const info = infoRef.current;
      const expected = expectedCinemaPosition(s, Date.now());
      if (info.duration > 0 && Math.abs(info.currentTime - expected) > 2.5) {
        commandRef.current('seekTo', [expected, true]);
      }
      // playerState: 1 = tocando, 2 = pausado, 0 = terminou.
      if (s.playing && info.playerState === 2) commandRef.current('playVideo');
      if (!s.playing && info.playerState === 1) commandRef.current('pauseVideo');
    }, 4000);
    return () => window.clearInterval(id);
  }, []);

  // Play/pause imediato quando o controlador muda (sem esperar a deriva).
  const playingRef = useRef(state.playing);
  useEffect(() => {
    if (playingRef.current === state.playing) return;
    playingRef.current = state.playing;
    commandRef.current('seekTo', [expectedCinemaPosition(state, Date.now()), true]);
    commandRef.current(state.playing ? 'playVideo' : 'pauseVideo');
  }, [state]);

  const start = Math.floor(expectedCinemaPosition(state, Date.now()));
  return (
    <iframe
      ref={frameRef}
      key={state.videoId}
      title="Cinema da sala"
      src={`https://www.youtube-nocookie.com/embed/${state.videoId}?rel=0&autoplay=${state.playing ? 1 : 0}&start=${start}&enablejsapi=1&playsinline=1&controls=0&modestbranding=1&origin=${encodeURIComponent(window.location.origin)}`}
      className="aspect-video w-full"
      allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-presentation"
      allowFullScreen
    />
  );
}
