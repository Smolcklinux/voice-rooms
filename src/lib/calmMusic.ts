import { useEffect, useRef, useState } from 'react';

/**
 * Música calma gerada na hora (WebAudio, sem arquivo e sem direitos autorais).
 *
 * Honestidade do rótulo: navegador nenhum deixa áudio nascer sozinho sem
 * gesto — o AudioContext nasce suspenso. Antes o botão dizia "Música
 * calma" (tocando) com a tela muda, e só alternar 2× resolvia. Agora
 * `muted` também cobre "ainda não liberada pelo navegador": o primeiro
 * toque em qualquer lugar da tela libera e o rótulo acompanha o estado
 * real; tocar no botão com ela bloqueada libera na hora (gesto válido).
 */
export function useCalmMusic(enabled = true) {
  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const [mutedByUser, setMutedByUser] = useState(false);
  const [blocked, setBlocked] = useState(true);
  const mutedRef = useRef(false);
  mutedRef.current = mutedByUser;

  useEffect(() => {
    if (!enabled) return;
    const notes = [261.63, 329.63, 392, 493.88, 392, 329.63];
    let i = 0;
    const ensureCtx = () => {
      ctxRef.current ??= new AudioContext();
      return ctxRef.current;
    };
    const tryResume = () => {
      try {
        const ctx = ensureCtx();
        if (ctx.state === 'suspended' && !mutedRef.current) {
          void ctx.resume().then(() => setBlocked(ctx.state !== 'running'));
        } else {
          setBlocked(ctx.state !== 'running' && !mutedRef.current);
        }
      } catch {
        setBlocked(true);
      }
    };
    const play = () => {
      try {
        const ctx = ensureCtx();
        setBlocked(ctx.state !== 'running' && !mutedRef.current);
        if (ctx.state !== 'running') return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = notes[i % notes.length];
        i += 1;
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.05, ctx.currentTime + 0.4);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 1.8);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 1.9);
      } catch { /* sem áudio, segue */ }
    };
    tryResume();
    play();
    timerRef.current = window.setInterval(play, 2000);
    // Primeiro gesto na tela libera o áudio (regra do navegador).
    window.addEventListener('pointerdown', tryResume);
    return () => {
      window.removeEventListener('pointerdown', tryResume);
      if (timerRef.current) window.clearInterval(timerRef.current);
      void ctxRef.current?.close().catch(() => undefined);
      ctxRef.current = null;
    };
  }, [enabled]);

  const toggle = () => {
    const ctx = ctxRef.current;
    // Bloqueada pelo navegador (não pelo usuário): este toque é o gesto
    // que libera — não vira "desligar" uma música que nem começou.
    if (blocked && !mutedByUser && ctx) {
      void ctx.resume().then(() => setBlocked(ctx.state !== 'running'));
      return;
    }
    setMutedByUser((m) => {
      if (!m) void ctxRef.current?.suspend();
      else void ctxRef.current?.resume().then(() => setBlocked(ctxRef.current?.state !== 'running'));
      return !m;
    });
  };
  return { muted: mutedByUser || blocked, toggle };
}
