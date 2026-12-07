import Peer from 'peerjs';
import type { MediaConnection } from 'peerjs';

/**
 * Chamada de voz 1 a 1 (item 8) — voz direta entre dois usuários via PeerJS.
 *
 * Como funciona: cada usuário logado mantém um Peer persistente enquanto
 * o app está aberto (id `fallou-call-<uid>`, diferente do Peer da sala,
 * que é por sala — nunca há conflito de id). O peer id fica no perfil
 * (coluna `peer_id`, migração 005_voice.sql) para o outro lado achar.
 * Sem peer id (usuário nunca abriu o app com a chamada ligada, ou sem
 * Supabase), quem liga vê "usuário offline" — nunca simula atendimento.
 *
 * O convite é a própria chamada de mídia do PeerJS: quem recebe vê a tela
 * de aceite/recusa; aceitar responde com o microfone dele. Sem resposta
 * em 30 s, quem ligou vê "sem resposta". Recusar fecha a conexão e quem
 * ligou vê "recusou a chamada".
 */

export interface CallTarget {
  uid: string;
  name: string;
  color: string;
  avatarUrl?: string;
}

export type { MediaConnection };

/** Pedido de ligação vindo de qualquer tela (DM, perfil, sala). */
let handler: ((c: CallTarget) => void) | null = null;
export function setCallRequestHandler(h: ((c: CallTarget) => void) | null): void {
  handler = h;
}
export function requestCall(c: CallTarget): void {
  handler?.(c);
}

/** Id do Peer persistente de chamadas de um usuário. */
export function callPeerId(uid: string): string {
  return `fallou-call-${uid}`;
}

export function createCallPeer(uid: string): Peer {
  return new Peer(callPeerId(uid), {
    host: import.meta.env.VITE_PEER_HOST ?? '0.peerjs.com',
    port: Number(import.meta.env.VITE_PEER_PORT ?? 443),
    path: import.meta.env.VITE_PEER_PATH ?? '/',
    secure: import.meta.env.VITE_PEER_SECURE !== 'false',
    debug: 0,
  });
}

/**
 * Toque de chamada: dois tons alternados via WebAudio + vibração no
 * Android. Sem som quando o navegador bloqueia áudio sem gesto — o
 * visual da chamada continua valendo.
 */
export function createRingtone(): { start: () => void; stop: () => void } {
  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  const stop = () => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (ctx) {
      void ctx.close().catch(() => undefined);
      ctx = null;
    }
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(0);
  };
  const start = () => {
    try {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      const gain = ctx.createGain();
      gain.gain.value = 0.07;
      gain.connect(ctx.destination);
      let high = false;
      const beep = () => {
        if (!ctx) return;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = high ? 620 : 440;
        high = !high;
        o.connect(gain);
        o.start();
        o.stop(ctx.currentTime + 0.38);
      };
      beep();
      timer = window.setInterval(beep, 900);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([300, 200, 300, 200, 300]);
      }
      void ctx.resume().catch(() => undefined);
    } catch {
      // sem som — o visual da chamada continua
    }
  };
  return { start, stop };
}
