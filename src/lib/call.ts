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

/**
 * Privacidade da chamada 1 a 1 (caça-bugs B9 / hackers V15, lote 3):
 * quem está no palco de uma sala e liga/aceita chamada NÃO pode
 * continuar audível para a sala. A sala (RoomView) registra aqui o
 * fechamento do microfone do palco; ligar (requestCall) e aceitar
 * (answer interceptado em createCallPeer) fecham o mic do palco
 * ANTES de a chamada abrir, com aviso na tela da sala. O mic fica
 * fechado ao encerrar — reabrir é gesto manual, nunca automático
 * (reabrir sozinho vazaria a conversa seguinte para a sala).
 */
let stageMicCloser: (() => boolean) | null = null;
export function registerStageMicCloser(fn: (() => boolean) | null): void {
  stageMicCloser = fn;
}
/** Fecha o mic do palco se houver sala aberta; true se fechou algo. */
export function closeStageMicForCall(): boolean {
  try {
    return stageMicCloser?.() ?? false;
  } catch {
    return false;
  }
}

export function requestCall(c: CallTarget): void {
  if (!handler) return;
  // Ligar de dentro da sala: palco fecha antes de discar.
  closeStageMicForCall();
  handler(c);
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
  const m = String(peerId).match(/^fallou-call-([1-9]|[1-4]\d|50|[1-9]\d{5,})(?:-[A-Za-z0-9]{8,32})?$/);
  return m ? m[1] : null;
}

/** UID da faixa de equipe (1–50) declarado numa chamada: sem prova. */
export function isUnverifiedStaffCallUid(uid: string | null | undefined): boolean {
  const n = Number(uid);
  return Number.isInteger(n) && n >= 1 && n <= 50 && String(n) === String(uid);
}

/** Prazo máximo entre aceitar e o áudio chegar (ringing sem prender). */
export const CALL_ANSWER_STREAM_TIMEOUT_MS = 20_000;
/** Anti-spam de toque (V15): no máximo 3 chamadas/min do mesmo UID. */
export const CALL_INCOMING_PER_MINUTE = 3;

/**
 * Recusa local de chamada (B9): forja com o próprio UID e anti-spam
 * fecham a conexão aqui, mas o handler do App roda em seguida no
 * mesmo evento 'call' — sem marca, ele abria a tela de ringing (com
 * ringtone) de uma chamada já recusada. A flag vai no metadata da
 * conexão (objeto local, lido pelo App logo depois) e o App ignora
 * a chamada marcada. Quem liga declarar a flag só suprime o próprio
 * toque no aparelho de quem recebe — nada ganha com isso.
 */
export type CallRefusalReason = 'forged-self' | 'rate-limit';
function markCallRefused(conn: MediaConnection, reason: CallRefusalReason): void {
  const holder = conn as { metadata?: Record<string, unknown> };
  if (!holder.metadata || typeof holder.metadata !== 'object') holder.metadata = {};
  holder.metadata.callRefused = true;
  holder.metadata.callRefusedReason = reason;
}

export function createCallPeer(uid: string): Peer {
  const peer = new Peer(callPeerId(uid), {
    host: import.meta.env.VITE_PEER_HOST ?? '0.peerjs.com',
    port: Number(import.meta.env.VITE_PEER_PORT ?? 443),
    path: import.meta.env.VITE_PEER_PATH ?? '/',
    secure: import.meta.env.VITE_PEER_SECURE !== 'false',
    debug: 0,
  });

  // Reconexão do peer de chamadas (B9): queda de rede não pode matar
  // as chamadas recebidas em silêncio até recarregar. 'disconnected'
  // e erros de rede tentam reconnect() com espera crescente (mesmo
  // peer id e mesmos handlers do App; o 'open' novo regrava o
  // peer_id na nuvem). Peer destruído ('close') não revive aqui —
  // recriar exige o App religar os handlers (patch sugerido no
  // relatório do lote 3).
  let reconnectTries = 0;
  let reconnectTimer: number | null = null;
  const scheduleReconnect = () => {
    if (peer.destroyed || reconnectTimer !== null || reconnectTries >= 6) return;
    reconnectTries += 1;
    const wait = Math.min(30_000, 1000 * 2 ** reconnectTries);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (peer.destroyed) return;
      try {
        if (peer.disconnected) peer.reconnect();
      } catch {
        scheduleReconnect();
      }
    }, wait);
  };
  peer.on('open', () => {
    reconnectTries = 0;
  });
  peer.on('disconnected', scheduleReconnect);
  peer.on('error', (err: { type?: string }) => {
    if (
      err?.type === 'network' ||
      err?.type === 'server-error' ||
      err?.type === 'socket-error' ||
      err?.type === 'socket-closed'
    ) {
      scheduleReconnect();
    }
  });

  // Chamada chegando: este handler roda ANTES do handler do App
  // (registrado depois, na criação), então dá para neutralizar a
  // identidade declarada e armar as proteções sem tocar no App.
  const incomingAt = new Map<string, number[]>();
  peer.on('call', (conn: MediaConnection) => {
    const claimedUid = uidFromCallPeerId(String(conn.peer ?? ''));
    // Ligando "para si mesmo" com meu UID: forja, fecha na hora.
    if (claimedUid && claimedUid === uid) {
      markCallRefused(conn, 'forged-self');
      try { conn.close(); } catch { /* ignora */ }
      return;
    }
    // Anti-spam de toque por UID declarado.
    if (claimedUid) {
      const now = Date.now();
      const recent = (incomingAt.get(claimedUid) ?? []).filter((t) => now - t < 60_000);
      recent.push(now);
      incomingAt.set(claimedUid, recent);
      if (recent.length > CALL_INCOMING_PER_MINUTE) {
        markCallRefused(conn, 'rate-limit');
        try { conn.close(); } catch { /* ignora */ }
        return;
      }
    }
    // Identidade sem prova (V15): UID 1–50 declarado no peerId não
    // ganha nome oficial nem foto de equipe nesta chamada — o App
    // lê o metadata já neutralizado e a tela não mostra selo de
    // equipe (CallOverlay). Fechar de vez exige token assinado.
    if (isUnverifiedStaffCallUid(claimedUid)) {
      const meta = (conn.metadata ?? {}) as Record<string, unknown>;
      const name = typeof meta.fromName === 'string' ? meta.fromName : '';
      // metadata é readonly no tipo, mas o objeto é mutável e o App
      // lê depois deste handler: neutraliza no próprio objeto.
      meta.fromName = /oficial|fallou/i.test(name) ? 'Usuário não verificado' : name;
      meta.fromAvatarUrl = undefined;
      meta.unverifiedStaffClaim = true;
    }
    // Aceitar fecha o mic do palco e arma o prazo do áudio: se o
    // stream não chegar em 20 s (quem ligou cancelou logo após a
    // resposta, rede caiu), a conexão fecha e a tela sai do ringing
    // pelo handler de 'close' do App — nunca presa com mic aberto.
    const originalAnswer = conn.answer.bind(conn);
    let answered = false;
    conn.answer = (stream?: MediaStream) => {
      if (answered) return;
      answered = true;
      closeStageMicForCall();
      let streamArrived = false;
      const watchdog = window.setTimeout(() => {
        if (!streamArrived) {
          try { conn.close(); } catch { /* ignora */ }
        }
      }, CALL_ANSWER_STREAM_TIMEOUT_MS);
      conn.on('stream', () => {
        streamArrived = true;
        window.clearTimeout(watchdog);
      });
      conn.on('close', () => window.clearTimeout(watchdog));
      conn.on('error', () => window.clearTimeout(watchdog));
      originalAnswer(stream);
    };
  });

  return peer;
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
