import { useEffect, useRef, useState } from 'react';

/** Música calma gerada na hora (WebAudio, sem arquivo e sem direitos autorais). */
export function useCalmMusic(enabled = true) {
  const ctxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<number | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const notes = [261.63, 329.63, 392, 493.88, 392, 329.63];
    let i = 0;
    const play = () => {
      try {
        ctxRef.current ??= new AudioContext();
        const ctx = ctxRef.current;
        if (ctx.state === 'suspended') void ctx.resume();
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
    play();
    timerRef.current = window.setInterval(play, 2000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      void ctxRef.current?.close().catch(() => undefined);
    };
  }, [enabled]);

  const toggle = () => {
    setMuted((m) => {
      if (!m) void ctxRef.current?.suspend();
      else void ctxRef.current?.resume();
      return !m;
    });
  };
  return { muted, toggle };
}
