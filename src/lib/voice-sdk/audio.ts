/**
 * Áudio de saída compartilhado pelos motores do SDK.
 *
 * No Android/Chrome, um AudioContext criado sem gesto fica "suspended" e o
 * autoplay com som de elementos criados depois é bloqueado. O desbloqueio
 * precisa de um gesto do usuário (toque) — a sala chama unlockAudio() em
 * qualquer toque. Isolado aqui para os dois motores usarem o mesmo código
 * (e para o futuro app de celular trocar só esta implementação).
 */

let audioCtx: AudioContext | null = null;

export function unlockAudioContext(): void {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  } catch {
    // sem áudio de análise — a reprodução pelos elementos continua
  }
}

/** Toca um tom curto (880 Hz, 0,5 s) para confirmar que a saída de áudio funciona. */
export function playTestTone(): void {
  try {
    unlockAudioContext();
    const ctx = audioCtx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.55);
  } catch {
    // ignora — o botão apenas não toca o tom
  }
}

/** Fecha o contexto de áudio (ao sair da sala). */
export function closeAudioContext(): void {
  audioCtx?.close().catch(() => undefined);
  audioCtx = null;
}
