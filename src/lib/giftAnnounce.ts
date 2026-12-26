import { GIFT_CATALOG } from './gifts';
import { getSupabase } from './supabase';
import { cleanText, isValidUid, safeImageUrl } from './wireGuard';
import { GiftAnnounceGuard, isOfficialName } from './giftGuard';
import { verifyGiftEventOnServer } from './serverRpc';
export { ANNOUNCE_GLOBAL_PER_MINUTE, ANNOUNCE_SENDER_COOLDOWN_MS, GiftAnnounceGuard } from './giftGuard';

/**
 * Balão flutuante global de presente grande (pedido do Gabriel, 2026-12-13):
 * quando um presente de animação maior é enviado, um balão passa voando no
 * topo da tela em TODO o app e em TODAS as salas — foto + nome de quem
 * mandou, "mandou um {presente} para", foto + nome de quem recebeu — e o
 * clique leva para a sala onde o presente foi mandado.
 *
 * Critério de "animação maior" (escada cena x preço, lib/giftScene):
 * total enviado de 499+ cristais (cena grande/topo). Vídeo barato
 * (Buquê 40, Pet DJ 60) NÃO anuncia mais — antes tomava o balão
 * global e a tela cheia, invertendo a escada. Presente comum não
 * anuncia — é o que mantém o balão raro, sem virar spam.
 *
 * Transporte: Supabase Realtime BROADCAST num canal global próprio
 * (fallou-gift-announce), sem tabela nova. O tópico é o MESMO para todos
 * (broadcast só chega em quem está no mesmo tópico); o canal é singleton
 * neste módulo para nunca assinar duas vezes. Quem envia mostra o balão
 * localmente na hora (evento local) e o broadcast usa self:false, então
 * não duplica. Payload recebido é sanitizado e limitado aqui.
 */

export interface GiftAnnouncement {
  id: string;
  fromUid: string;
  fromName: string;
  fromAvatarUrl?: string;
  toUid: string;
  toName: string;
  toAvatarUrl?: string;
  giftId: string;
  /** Nome vem do catálogo (nunca do payload) — quem recebe resolve. */
  qty: number;
  /** Total em cristais (catálogo x qty), conferido no recebimento. */
  total?: number;
  roomCode: string;
  /**
   * Prova de sala aberta: só anuncia sala pública SEM senha (lote 1).
   * Obrigatório e fail-closed — anúncio sem roomPublic:true (cliente
   * antigo ou forjado) é descartado, porque anunciar sala privada/
   * com senha vaza quem está onde e expõe o código clicável.
   * Quem envia (RoomView) passa roomPublic: !room.isPrivate && !room.hasPassword.
   */
  roomPublic: true;
  at: number;
}

export const GIFT_ANNOUNCE_MIN_TOTAL = 499; // = GIFT_FULLSCREEN_MIN_TOTAL (giftScene)
const CHANNEL_TOPIC = 'fallou-gift-announce';
const EVENT_NAME = 'gift-announce';
export const LOCAL_ANNOUNCE_EVENT = 'fallou:gift-announce-local';

/** Presente de animação maior anuncia no balão global? */
export function isBigGiftAnnouncement(giftId: string, qty = 1): boolean {
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  if (!def) return false;
  const count = Math.max(1, Math.min(100, Math.floor(qty) || 1));
  return def.price * count >= GIFT_ANNOUNCE_MIN_TOTAL;
}

/**
 * Sanitiza um anúncio vindo da nuvem (ou local). Qualquer campo fora do
 * padrão descarta o anúncio inteiro: presente fora do catálogo, presente
 * que não é "grande", código de sala inválido, nome vazio, evento velho
 * (mais de 2 min) ou do futuro. Fotos só dos hosts esperados.
 */
export function sanitizeGiftAnnouncement(raw: unknown, now = Date.now()): GiftAnnouncement | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  // Id bem-formado e obrigatório (anti-replay de verdade), remetente
  // e destinatário diferentes, quantidade inteira e total fechando
  // com o catálogo — anúncio forjado fora disso cai inteiro.
  if (typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.id)) return null;
  const id = m.id;
  if (!isValidUid(m.fromUid) || !isValidUid(m.toUid) || m.fromUid === m.toUid) return null;
  const giftId = typeof m.giftId === 'string' ? m.giftId : '';
  const def = GIFT_CATALOG.find((g) => g.id === giftId);
  if (!def) return null;
  if (typeof m.qty !== 'undefined' && (!Number.isInteger(m.qty) || (m.qty as number) < 1 || (m.qty as number) > 100)) return null;
  const qty = typeof m.qty === 'number' ? m.qty : 1;
  const total = def.price * qty;
  if (typeof m.total !== 'undefined' && m.total !== total) return null;
  if (!isBigGiftAnnouncement(giftId, qty)) return null;
  const roomCode = typeof m.roomCode === 'string' ? m.roomCode.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{4,8}$/.test(roomCode)) return null;
  if (m.roomPublic !== true) return null;
  const at = typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0;
  if (!at || now - at > 120_000 || at - now > 30_000) return null;
  const fromName = cleanText(m.fromName, 24);
  const toName = cleanText(m.toName, 24);
  if (!fromName || !toName) return null;
  // Nome oficial no balão só do UID 1; comum se passando por
  // "Fallou Oficial" no anúncio global é descartado.
  if ((isOfficialName(fromName) && m.fromUid !== '1') || (isOfficialName(toName) && m.toUid !== '1')) return null;
  return {
    id,
    fromUid: m.fromUid,
    fromName,
    fromAvatarUrl: safeImageUrl(m.fromAvatarUrl),
    toUid: m.toUid,
    toName,
    toAvatarUrl: safeImageUrl(m.toAvatarUrl),
    giftId,
    qty,
    total,
    roomCode,
    roomPublic: true,
    at,
  };
}

const channelGuard = new GiftAnnounceGuard();

/* ---------------- canal global (singleton) ---------------- */

type Listener = (ann: GiftAnnouncement) => void;

let channel: ReturnType<NonNullable<ReturnType<typeof getSupabase>>['channel']> | null = null;
let subscribed = false;
const listeners = new Set<Listener>();

function ensureChannel() {
  const sb = getSupabase();
  if (!sb) return null;
  if (!channel) {
    channel = sb.channel(CHANNEL_TOPIC, {
      config: { broadcast: { self: false } },
    });
    channel.on('broadcast', { event: EVENT_NAME }, (msg) => {
      const ann = sanitizeGiftAnnouncement((msg as { payload?: unknown }).payload);
      if (!ann || !channelGuard.accept(ann)) return;
      // Lote 6 (065, V19): balão só com evento provado — o id do
      // anúncio é o event_id do gift_send_server. No servidor de
      // hoje (sem gift_event_verify) é 'legacy' e o balão atual
      // continua; no novo, anúncio forjado ou de cliente antigo sem
      // prova não voa. O balão local de quem enviou não passa aqui
      // (a prova dele é o débito confirmado).
      void verifyGiftEventOnServer(ann.id, {
        fromUid: ann.fromUid,
        toUid: ann.toUid,
        giftId: ann.giftId,
        amount: ann.total ?? 0,
        // Balão anuncia sala pública: a prova precisa ser dela.
        roomCode: ann.roomCode,
        roomCodeRequired: true,
      }).then((verdict) => {
        if (verdict === 'unproven') return;
        for (const fn of [...listeners]) fn(ann);
      });
    });
  }
  if (!subscribed) {
    subscribed = true;
    channel.subscribe();
  }
  return channel;
}

/** Assina os anúncios globais. Retorna a função para cancelar. */
export function subscribeGiftAnnouncements(fn: Listener): () => void {
  listeners.add(fn);
  ensureChannel();
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Anuncia um presente grande: mostra o balão neste aparelho na hora
 * (confirmação bonita para quem enviou) e transmite para todo o app.
 * Sem Supabase configurado, fica só o balão local — nunca quebra.
 */
export function announceBigGift(ann: GiftAnnouncement): void {
  const clean = sanitizeGiftAnnouncement(ann);
  if (!clean) return;
  try {
    window.dispatchEvent(new CustomEvent(LOCAL_ANNOUNCE_EVENT, { detail: clean }));
  } catch {
    // ignora
  }
  const ch = ensureChannel();
  if (ch) {
    void ch.send({ type: 'broadcast', event: EVENT_NAME, payload: clean }).catch(() => undefined);
  }
}
