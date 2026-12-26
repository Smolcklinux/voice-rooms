import { useEffect, useRef, useState } from 'react';
import type { CinemaState } from '../lib/types';
import { expectedCinemaPosition } from '../lib/pkCinema';
import { Icon } from './icons';

/**
 * Player do Cinema sincronizado.
 *
 * Embed youtube-nocookie com enablejsapi=1 via postMessage (sem script
 * externo — a CSP só permite frame do youtube-nocookie). Estado
 * autoritativo do controlador (dono/admin): posição + relógio; a cada
 * 4s corrige a deriva com seek e acompanha play/pause.
 *
 * Som: o vídeo entra MUTADO (autoplay com som é bloqueado pelo
 * navegador e o filme nem começava). Um botão discreto "Ativar som"
 * sobre o telão libera o áudio com um toque, sem janela feia. Uma
 * camada transparente impede o toque no vídeo de pausar localmente e
 * dessincronizar — quem pausa é só o controlador.
 */
// Escolha de som do usuário sobrevive à remontagem (Cinema <-> mini
// player) na mesma sessão — antes voltava a pedir "Ativar som".
let cinemaSoundChoice = false;

export default function CinemaPlayer({
  state,
  onInfo,
  onEnded,
  onError,
}: {
  state: CinemaState;
  onInfo?: (info: { currentTime: number; duration: number; playerState: number }) => void;
  onEnded?: () => void;
  /** Vídeo não incorporável/removido (erro do player). */
  onError?: (code: number) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const infoRef = useRef({ currentTime: 0, duration: 0, playerState: -1, muted: true });
  const stateRef = useRef(state);
  stateRef.current = state;
  const callbacksRef = useRef({ onInfo, onEnded, onError });
  callbacksRef.current = { onInfo, onEnded, onError };
  const [soundOn, setSoundOn] = useState(cinemaSoundChoice);
  // Cortininha de abertura: abre sozinha por cima do telão e some —
  // nunca segura o filme (pointer-events-none, ~1,6s, só transform).
  const [curtainFor, setCurtainFor] = useState(state.videoId);
  const [curtain, setCurtain] = useState(true);
  if (curtainFor !== state.videoId) { setCurtainFor(state.videoId); setCurtain(true); }
  useEffect(() => {
    const t = window.setTimeout(() => setCurtain(false), 1700);
    return () => window.clearTimeout(t);
  }, [state.videoId]);
  const soundRef = useRef(cinemaSoundChoice);

  const command = (func: string, args: unknown[] = []) => {
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      'https://www.youtube-nocookie.com',
    );
  };
  const commandRef = useRef(command);
  commandRef.current = command;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== 'https://www.youtube-nocookie.com') return;
      let data: { event?: string; info?: unknown };
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (data.event === 'infoDelivery' && data.info && typeof data.info === 'object') {
        const raw = data.info as { currentTime?: number; duration?: number; playerState?: number; muted?: boolean };
        const info = {
          currentTime: Number(raw.currentTime) || 0,
          duration: Number(raw.duration) || 0,
          playerState: Number(raw.playerState ?? -1),
        };
        infoRef.current = { ...info, muted: raw.muted ?? infoRef.current.muted };
        callbacksRef.current.onInfo?.(info);
        // O som é escolha do usuário (botão Ativar som): um vídeo novo
        // da fila nasce mutado (mute=1 no src) e isso NÃO pode apagar a
        // escolha nem fazer o botão reaparecer — o handshake desmuta.
        // Só confirmamos "som ligado" quando o player diz que desmutou.
        if (raw.muted === false && !soundRef.current) {
          soundRef.current = true;
          cinemaSoundChoice = true;
          setSoundOn(true);
        }
      }
      if (data.event === 'onStateChange') {
        const st = Number(data.info);
        if (st === 0) callbacksRef.current.onEnded?.();
      }
      if (data.event === 'onError') {
        callbacksRef.current.onError?.(Number(data.info) || 0);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Handshake + sincronização inicial ao trocar de vídeo.
  useEffect(() => {
    // Posição/duração do vídeo anterior não valem para o novo.
    infoRef.current = { currentTime: 0, duration: 0, playerState: -1, muted: true };
    const t = window.setTimeout(() => {
      frameRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: 'fallou-cinema' }),
        'https://www.youtube-nocookie.com',
      );
      const s = stateRef.current;
      // Vídeo novo nasce mutado no src: se o usuário já tinha ativado o
      // som, desmuta aqui no handshake (sem pedir o toque de novo).
      if (soundRef.current) {
        commandRef.current('unMute');
        commandRef.current('setVolume', [100]);
      } else {
        commandRef.current('mute');
      }
      commandRef.current('seekTo', [expectedCinemaPosition(s, Date.now()), true]);
      commandRef.current(s.playing ? 'playVideo' : 'pauseVideo');
    }, 900);
    return () => window.clearTimeout(t);
  }, [state.videoId]);

  // Correção de deriva + play/pause acompanhando o controlador.
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = stateRef.current;
      const info = infoRef.current;
      const expected = expectedCinemaPosition(s, Date.now());
      // Bufferizando (playerState 3): seek só piora em conexão lenta
      // (pulava para frente repetidamente) — espera o vídeo voltar.
      if (info.playerState !== 3 && info.duration > 0 && expected <= info.duration && Math.abs(info.currentTime - expected) > 2.5) {
        commandRef.current('seekTo', [expected, true]);
      }
      if (s.playing && (info.playerState === 2 || info.playerState === 5 || info.playerState === -1)) {
        commandRef.current('playVideo');
      }
      if (!s.playing && info.playerState === 1) commandRef.current('pauseVideo');
      // Se o desmute do handshake se perdeu (player ainda carregando),
      // reaplica: som ativado pelo usuário não some na troca de vídeo.
      if (soundRef.current && info.muted) {
        commandRef.current('unMute');
        commandRef.current('setVolume', [100]);
      }
    }, 4000);
    return () => window.clearInterval(id);
  }, []);

  // Sincronia imediata (Gabriel 2026-12-22): dono pausa/toca/avança
  // ou volta e TODOS refletem na hora — não espera o ciclo de deriva.
  // Estado novo do controlador: se a posição esperada fugiu >1,2s da
  // minha (seek do dono ou deriva), busca já; play/pause acompanha.
  // Quem entra tarde monta o iframe já no start esperado e este
  // efeito confirma o tempo certo assim que o player responde.
  const appliedRef = useRef('');
  useEffect(() => {
    const key = `${state.videoId}:${state.updatedAt}:${state.playing ? 1 : 0}`;
    if (appliedRef.current === key) return;
    appliedRef.current = key;
    const expected = expectedCinemaPosition(state, Date.now());
    const info = infoRef.current;
    if (info.playerState !== 3 && Math.abs(info.currentTime - expected) > 1.2) {
      commandRef.current('seekTo', [expected, true]);
    }
    commandRef.current(state.playing ? 'playVideo' : 'pauseVideo');
  }, [state]);

  // CRÍTICO (auditoria 2026-12-14): o src é CONGELADO por videoId.
  // Antes, `start` era recalculado a cada render e o pai re-renderiza
  // ~1x/s (posição do filme, relógio do PK, retransmissão) — o iframe
  // recarregava ~1x/s, o vídeo nunca engrenava, o handshake se perdia
  // e o som sumia. start/autoplay só valem na montagem/troca de
  // vídeo; play/pause/seek depois disso são só via postMessage.
  // Estado (não useMemo, cujo cache o React pode descartar e remontar
  // o src com start novo): só troca quando o videoId troca.
  const buildSrc = (s: CinemaState) => {
    const start = Math.floor(expectedCinemaPosition(s, Date.now()));
    return `https://www.youtube-nocookie.com/embed/${s.videoId}?rel=0&autoplay=${s.playing ? 1 : 0}&mute=1&start=${start}&enablejsapi=1&playsinline=1&controls=0&modestbranding=1&origin=${encodeURIComponent(window.location.origin)}`;
  };
  const [frozen, setFrozen] = useState(() => ({ videoId: state.videoId, src: buildSrc(state) }));
  if (frozen.videoId !== state.videoId) {
    setFrozen({ videoId: state.videoId, src: buildSrc(state) });
  }
  const frozenSrc = frozen.src;
  // Só YouTube, só ID válido: estado forjado com videoId fora do
  // formato nunca vira iframe (V35, parte cliente).
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(state.videoId)) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-panel px-6 text-center">
        <Icon name="play" size={36} className="text-paper/70" />
        <p className="text-sm font-medium text-faint">Vídeo do Cinema indisponível.</p>
      </div>
    );
  }
  return (
    <div className="relative">
      <iframe
        ref={frameRef}
        key={state.videoId}
        title="Cinema da sala"
        src={frozenSrc}
        className="aspect-video w-full"
        allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allowFullScreen
      />
      {/* Escudo: toque no telão não pausa localmente nem dessincroniza. */}
      <div className="absolute inset-0" aria-hidden="true" />
      {curtain && (
        <div className="cinema-curtain pointer-events-none absolute inset-0 z-[5] overflow-hidden" aria-hidden="true">
          <div className="cinema-curtain-left absolute inset-y-0 left-0 w-1/2" />
          <div className="cinema-curtain-right absolute inset-y-0 right-0 w-1/2" />
          <div className="cinema-curtain-valance absolute inset-x-0 top-0 h-[12%]" />
        </div>
      )}
      {!soundOn && (
        <button
          onClick={() => {
            soundRef.current = true;
            cinemaSoundChoice = true;
            setSoundOn(true);
            commandRef.current('unMute');
            commandRef.current('setVolume', [100]);
            if (stateRef.current.playing) commandRef.current('playVideo');
          }}
          className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5 rounded-full bg-inkdeep/85 px-3.5 py-2 text-xs font-semibold text-paper shadow-xl ring-1 ring-paper/25 active:scale-95"
          aria-label="Ativar som do cinema"
        >
          <Icon name="volume" size={15} /> Ativar som
        </button>
      )}
    </div>
  );
}
