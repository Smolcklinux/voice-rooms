/**
 * Anti-spam dos emojis da sala (Gabriel, 2026-12-22).
 *
 * Envio: 1 emoji a cada 1,2s por pessoa — o GIF dura ~1,8s na cadeira,
 * então ninguém empilha animação em cima da própria foto.
 * Recepção: mesmo remetente mais rápido que 0,9s é ignorado na tela
 * (cliente modificado não vira metralhadora de GIF na sala dos outros;
 * o teto do wire, 30/10s, continua valendo por baixo).
 */
export const EMOJI_SEND_COOLDOWN_MS = 1200;
export const EMOJI_RECEIVE_MIN_INTERVAL_MS = 900;
export const SEAT_EMOJI_MS = 1800;

/** Portão de envio: true e marca o instante, ou false se em cooldown. */
export function trySendEmoji(lastSentAt: number, now: number): boolean {
  return now - lastSentAt >= EMOJI_SEND_COOLDOWN_MS;
}

/** Quanto falta do cooldown de envio (0 = pode enviar). */
export function emojiCooldownLeft(lastSentAt: number, now: number): number {
  return Math.max(0, EMOJI_SEND_COOLDOWN_MS - (now - lastSentAt));
}

/**
 * Portão de recepção por remetente. `seen` guarda o último instante
 * aceito de cada peerId; devolve true se o evento entra na tela.
 */
export function acceptReceivedEmoji(
  seen: Map<string, number>,
  fromPeerId: string,
  now: number,
): boolean {
  const last = seen.get(fromPeerId) ?? 0;
  if (now - last < EMOJI_RECEIVE_MIN_INTERVAL_MS) return false;
  seen.set(fromPeerId, now);
  // Não deixa o mapa crescer sem fim numa sala longa.
  if (seen.size > 64) {
    for (const [id, at] of seen) {
      if (now - at > 60_000) seen.delete(id);
    }
  }
  return true;
}
