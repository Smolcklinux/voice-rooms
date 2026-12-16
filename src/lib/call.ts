import Peer from 'peerjs';
import type { MediaConnection } from 'peerjs';

/**
 * Chamada de voz 1 a 1 (item 8) — voz direta entre dois usuários via PeerJS.
 *
 * Como funciona: cada usuário logado mantém um Peer enquanto o app
 * está aberto (id `fallou-call-<uid>-<aleatório por sessão>`,
 * diferente do Peer da sala — nunca há conflito de id). O peer id
 * fica no perfil (coluna `peer_id`, migração 005_voice.sql) para o
 * outro lado achar: descoberta pela nuvem, então o id não precisa
 * ser previsível nem ocupável antes por um impostor (lote 3).
 * Sem peer id (usuário nunca abriu o app com a chamada ligada, ou sem
 * Supabase), quem liga vê "usuário offline" — nunca simula atendimento.
 *
 * O convite é a própria chamada de mídia do PeerJS: quem recebe vê a tela
 * de aceite/recusa; aceitar responde com o microfone dele. Sem resposta
 * em 45 s, quem ligou vê "sem resposta" e quem recebeu vê a chamada
 * expirar (fica registrada como perdida). Recusar fecha a conexão e quem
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

/**
 * Id do Peer de chamadas: UID + sufixo aleatório por sessão.
 * Quem liga descobre o id atual pela nuvem (profiles.peer_id);
 * quem recebe confere o UID embutido no peer da conexão.
 * LIMITE FASE 2: sem autenticação no PeerJS, um cliente modificado
 * ainda gera id com UID alheio — fechar exige token assinado.
 */
export function callPeerId(uid: string): string {
  const rand = Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
  return `fallou-call-${uid}-${rand}`;
}

/** UID embutido num peerId de chamada (formato novo ou antigo). */
export function uidFromCallPeerId(peerId: string): string | null {
  const m = String(peerId).match(/^fallou-call-([1-9]|[1-4]\d|50|[1-9]\d{7})(?:-[A-Za-z0-9]{8,32})?$/);
  return m ? m[1] : null;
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
