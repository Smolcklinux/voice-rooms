import type { GiftEvent } from './types';

/**
 * Guardas puras do lote 3 (sem dependências, testáveis no Node):
 * anti-replay/taxa/agregação de presente e balão, nome oficial.
 * A validação completa do wire mora em wireGuard/giftAnnounce.
 */

function cleanName(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return 'Usuário';
  const clean = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '').trim().slice(0, max);
  return clean || 'Usuário';
}

/** Nome reservado da conta oficial: só UID 0 (canal oficial) e UID 1
 * podem aparecer como "Fallou Oficial". Usuário comum com esse nome
 * (cadastro, meta do wire ou linha da nuvem) é exibido como
 * "Usuário" — nunca com a identidade oficial. */
export function isOfficialName(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const norm = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return norm === 'fallou oficial' || norm === 'fallouoficial';
}

export function safeDisplayName(raw: unknown, uid: string, max = 20): string {
  const name = cleanName(raw, max);
  if (uid !== '0' && uid !== '1' && isOfficialName(name)) return 'Usuário';
  return name;
}


/** Maior total legítimo de um evento: presente mais caro x100. */
/** Presente mais caro do catálogo (Planeta Fallou, 4.999) x100. */
export const GIFT_EVENT_MAX_TOTAL = 4999 * 100;
export const GIFT_EVENT_MAX_AGE_MS = 120_000;
/** Combo rápido: até aqui cada evento aparece sozinho na tela. */
export const GIFT_VISUAL_BUDGET = 20;
export const GIFT_RATE_WINDOW_MS = 10_000;
/** Teto absoluto anti-spam/forja por remetente (muito acima do combo
 * humano: o envio legítimo é sequencial, travado pelo lote 1). */
export const GIFT_HARD_CAP_PER_WINDOW = 200;

export type GiftRateDecision =
  | { action: 'show' }
  | { action: 'aggregate' }
  | { action: 'duplicate' }
  | { action: 'drop' };

/**
 * Anti-replay + taxa do presente recebido (lote 3), compartilhado
 * pelos dois motores. Antes: 20 eventos/10 s e o excedente do combo
 * rápido (pago!) simplesmente sumia na tela dos outros. Agora o
 * excedente é AGREGADO pelo motor num evento somado (quantidade e
 * total preservados, PK/rank contam tudo) e só o abuso absurdo
 * (acima do teto absoluto) é descartado. Id repetido nunca conta
 * duas vezes, mesmo dentro da agregação.
 */
export class GiftWireGuard {
  private seen = new Set<string>();
  private hits = new Map<string, number[]>();

  accept(
    eventId: string,
    senderKey: string,
    now = Date.now(),
    serverEventId?: string,
  ): GiftRateDecision {
    if (this.seen.has(eventId)) return { action: 'duplicate' };
    // Idempotência por presente provado (073): o mesmo event_id do
    // servidor nunca toca cena/PK duas vezes neste aparelho, mesmo
    // com id de fio novo e destinatário trocado (replay A2). Envio
    // para várias pessoas tem um event_id por destinatário, então
    // destinatário legítimo não cai aqui.
    const serverKey =
      typeof serverEventId === 'string' && serverEventId
        ? `srv:${serverEventId}`
        : null;
    if (serverKey && this.seen.has(serverKey)) return { action: 'duplicate' };
    const hits = (this.hits.get(senderKey) ?? []).filter((t) => now - t < GIFT_RATE_WINDOW_MS);
    if (hits.length >= GIFT_HARD_CAP_PER_WINDOW) {
      this.hits.set(senderKey, hits);
      return { action: 'drop' };
    }
    hits.push(now);
    this.hits.set(senderKey, hits);
    this.seen.add(eventId);
    if (serverKey) this.seen.add(serverKey);
    if (this.seen.size > 1000) this.seen = new Set([...this.seen].slice(-500));
    return hits.length <= GIFT_VISUAL_BUDGET ? { action: 'show' } : { action: 'aggregate' };
  }

  /** Meu próprio envio: replay/eco dele não conta de novo. */
  noteOwn(eventId: string): void {
    this.seen.add(eventId);
  }
}

/**
 * Agrega o excedente do combo rápido (lote 3): eventos do mesmo
 * remetente/presente/destinatário viram UM evento somado (qty e
 * total preservados) para a tela/PK/rank — nada pago some, sem
 * inundar a sala com animação por toque.
 */
export class GiftComboAggregator {
  private pending = new Map<string, GiftEvent>();

  add(event: GiftEvent): void {
    const key = `${event.fromPeerId ?? event.fromName}|${event.giftId}|${event.toPeerId}`;
    const cur = this.pending.get(key);
    const qty = event.qty ?? 1;
    if (!cur) {
      this.pending.set(key, { ...event, id: `agg-${event.id}`, qty, total: event.price * qty });
      return;
    }
    cur.qty = (cur.qty ?? 1) + qty;
    cur.total = cur.price * cur.qty;
    cur.at = event.at;
  }

  take(): GiftEvent[] {
    const out = [...this.pending.values()];
    this.pending.clear();
    return out;
  }

  get size(): number {
    return this.pending.size;
  }
}


/**
 * Anti-replay/anti-spam do balão (lote 3): mesmo id nunca mostra
 * duas vezes, mesmo remetente só de novo depois do cooldown e teto
 * global por minuto — vale no canal da nuvem E no componente (antes
 * só o componente segurava, e anúncio forjado em massa enchia a fila
 * de todo mundo). LIMITE FASE 2: sem prova de pagamento no servidor,
 * cliente modificado ainda anuncia presente que não pagou; isto só
 * limita frequência/replay. O fechamento é o broadcast nascer da
 * RPC de débito no servidor.
 */
export const ANNOUNCE_SENDER_COOLDOWN_MS = 15_000;
export const ANNOUNCE_GLOBAL_PER_MINUTE = 10;

export class GiftAnnounceGuard {
  private seen = new Set<string>();
  private lastBySender = new Map<string, number>();
  private recent: number[] = [];

  accept(ann: { id: string; fromUid: string }, now = Date.now()): boolean {
    if (this.seen.has(ann.id)) return false;
    if (now - (this.lastBySender.get(ann.fromUid) ?? 0) < ANNOUNCE_SENDER_COOLDOWN_MS) return false;
    this.recent = this.recent.filter((t) => now - t < 60_000);
    if (this.recent.length >= ANNOUNCE_GLOBAL_PER_MINUTE) return false;
    this.seen.add(ann.id);
    if (this.seen.size > 500) this.seen = new Set([...this.seen].slice(-250));
    this.lastBySender.set(ann.fromUid, now);
    this.recent.push(now);
    return true;
  }
}


/* ---------------- envio de presente: presença, chave e timeout ----------------
 * Lote 2 (dinheiro): presente para quem saiu é barrado ANTES do
 * débito, a chave de idempotência é estável por tentativa incerta e
 * o timeout nunca diz "nada foi debitado" quando o débito pode ter
 * acontecido — isso convidava reenvio duplicado (A10). */

export interface GiftRecipientCheck {
  ok: boolean;
  /** Selecionados que continuam na sala. */
  presentIds: string[];
  /** Selecionados que saíram (ou nunca estiveram) — barrar o envio. */
  missingIds: string[];
}

/**
 * Confere a seleção contra quem está na sala AGORA. Se alguém saiu
 * com a loja aberta, o envio inteiro é barrado (não manda para menos
 * gente cobrando outro total em silêncio): a pessoa escolhe de novo.
 */
export function checkGiftRecipients(
  selectedIds: readonly string[],
  presentPeerIds: readonly string[],
): GiftRecipientCheck {
  const present = new Set(presentPeerIds);
  const uniqueSelected = [...new Set(selectedIds)];
  const presentIds = uniqueSelected.filter((id) => present.has(id));
  const missingIds = uniqueSelected.filter((id) => !present.has(id));
  return {
    ok: uniqueSelected.length > 0 && missingIds.length === 0,
    presentIds,
    missingIds,
  };
}

/**
 * Impressão digital da tentativa de envio: mesma SALA, mesmo
 * presente, mesma quantidade e mesmos destinatários = mesma chave
 * de idempotência enquanto a tentativa estiver incerta. Repetir
 * igual devolve a prova do servidor sem debitar de novo; mudar
 * qualquer parte — inclusive mandar o mesmo presente para as
 * mesmas pessoas em OUTRA sala — é outra tentativa (sem a sala, a
 * chave reusada devolvia a prova antiga sem registrar na sala
 * nova). Sem sala conhecida, mantém o formato antigo
 * `gift:<presente>:<qtd>:<pessoas>`, que também serve para
 * reconhecer tentativa incerta gravada antes desta mudança.
 */
export function giftSendFingerprint(
  giftId: string,
  qty: number,
  toUids: readonly string[],
  roomId?: string | null,
): string {
  const people = [...new Set(toUids)].sort().join(',');
  const room = typeof roomId === 'string' ? roomId.trim() : '';
  return room
    ? `gift:${room}:${giftId}:${qty}:${people}`
    : `gift:${giftId}:${qty}:${people}`;
}

/** Resultado que a sala devolve para a loja (boolean antigo continua aceito). */
export type GiftSendOutcome =
  | boolean
  | { ok: boolean; uncertain?: boolean; message?: string };

export function normalizeGiftSendOutcome(outcome: GiftSendOutcome): {
  ok: boolean;
  uncertain: boolean;
  message?: string;
} {
  if (typeof outcome === 'boolean') return { ok: outcome, uncertain: false };
  return { ok: outcome.ok, uncertain: outcome.uncertain === true, message: outcome.message };
}

/** Aviso enquanto o envio passa do tempo normal: continua confirmando. */
export const GIFT_SEND_SLOW_NOTICE =
  'Ainda confirmando o presente com o servidor — não toque em enviar de novo. Se o débito confirmar, a animação e o extrato mostram.';

/**
 * Aviso de falha honesto: incerto NUNCA promete "nada foi debitado".
 * Orienta conferir saldo/extrato e repetir só o mesmo envio (mesma
 * chave), nunca um envio diferente por cima da tentativa incerta.
 */
export function giftSendFailureNotice(uncertain: boolean, message?: string): string {
  if (message) return message;
  return uncertain
    ? 'Não consegui confirmar se o presente debitou. Confira seu saldo/extrato antes de tentar de novo — e repita só este mesmo envio, para não debitar duas vezes.'
    : 'Não consegui enviar agora — nada foi debitado.';
}
