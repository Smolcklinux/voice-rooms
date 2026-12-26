/**
 * Escada cena x preço dos presentes (frente presentes, 2026-12-26).
 *
 * Antes a escada era invertida: Buquê (40) e Pet DJ (60) tomavam a
 * tela cheia com som longo só por terem vídeo, enquanto Planeta
 * Fallou (4.999) caía numa cena CSS curta igual à de 499. Agora o
 * TOTAL enviado (preço x quantidade) decide o tamanho da cena:
 *
 * - `voo`   total < 99: só o voo de quem mandou até quem recebeu,
 *           com impacto na cadeira e som curto. Vídeo barato entra
 *           como mini-cena muda (sem tela cheia, sem som longo).
 * - `palco` 99 a 498: cena animada em cartão no centro da sala
 *           (a sala continua visível), duração curta.
 * - `grande` 499 a 998: cena em tela cheia limpa.
 * - `topo`  999+: tela cheia limpa mais longa; é SÓ aqui que o
 *           vídeo toca em tela cheia com o som original completo
 *           (Alianças 999 e Castelo 1.999). Quem mandou/recebeu
 *           aparece no balão flutuante do topo, nunca sobre o vídeo.
 *
 * Sem palavra de raridade, sem selo e sem combo em vídeo: combo
 * continua só em presente sem vídeo. Nenhum preço muda aqui — a
 * escada lê o catálogo como ele está.
 *
 * Módulo puro (sem imports) para os testes executarem a lógica de
 * verdade no Node, igual a giftGuard/baixosLogic.
 */

export type GiftSceneTier = 'voo' | 'palco' | 'grande' | 'topo';

export const GIFT_STAGE_MIN_TOTAL = 99;
export const GIFT_FULLSCREEN_MIN_TOTAL = 499;
export const GIFT_TOP_MIN_TOTAL = 999;
/** Balão global só para cena grande/topo (mesmo piso de 499). */
export const GIFT_ANNOUNCE_MIN_TOTAL = GIFT_FULLSCREEN_MIN_TOTAL;

export interface GiftScenePlan {
  tier: GiftSceneTier;
  /** Total em cristais que decidiu a cena (preço x quantidade). */
  total: number;
  /** Cena ocupa a tela cheia limpa (grande/topo). */
  fullscreen: boolean;
  /** Vídeo em tela cheia com som original: só no topo. */
  fullscreenVideo: boolean;
  /** Vídeo barato: mini-cena muda, sem tela cheia nem som longo. */
  miniVideo: boolean;
  /** Duração da cena CSS/mini em ms; vídeo do topo roda completo. */
  durationMs: number;
  /** Combo só em presente sem vídeo (regra do Gabriel). */
  comboAllowed: boolean;
  /** Anuncia no balão global do topo (grande/topo). */
  announce: boolean;
}

function cleanTotal(price: number, qty?: number, total?: number): number {
  const fromTotal =
    typeof total === 'number' && Number.isFinite(total) && total > 0
      ? Math.floor(total)
      : null;
  if (fromTotal !== null) return fromTotal;
  const unit = Number.isFinite(price) && price > 0 ? Math.floor(price) : 0;
  const count =
    typeof qty === 'number' && Number.isFinite(qty)
      ? Math.max(1, Math.min(100, Math.floor(qty)))
      : 1;
  return unit * count;
}

/**
 * Duração cresce com o preço (escala log, sem cena de 15-75s):
 * 99 -> ~2,9s, 499 -> ~3,7s, 999 -> ~4,1s, 4.999 -> ~5,0s.
 * O voo é o mais curto; o teto fica bem abaixo de qualquer vídeo.
 */
export function giftSceneDurationMs(total: number): number {
  const t = Math.max(1, Math.floor(total) || 1);
  if (t < GIFT_STAGE_MIN_TOTAL) return 1800;
  const ms = 1600 + 1250 * Math.log10(t / 10 + 1);
  return Math.round(Math.min(6800, Math.max(2400, ms)) / 100) * 100;
}

export function giftScenePlan(input: {
  price: number;
  qty?: number;
  total?: number;
  video?: boolean;
}): GiftScenePlan {
  const total = cleanTotal(input.price, input.qty, input.total);
  const video = input.video === true;
  const tier: GiftSceneTier =
    total >= GIFT_TOP_MIN_TOTAL
      ? 'topo'
      : total >= GIFT_FULLSCREEN_MIN_TOTAL
        ? 'grande'
        : total >= GIFT_STAGE_MIN_TOTAL
          ? 'palco'
          : 'voo';
  const fullscreen = tier === 'grande' || tier === 'topo';
  return {
    tier,
    total,
    fullscreen,
    fullscreenVideo: video && tier === 'topo',
    miniVideo: video && tier !== 'topo',
    durationMs: giftSceneDurationMs(total),
    comboAllowed: !video,
    announce: total >= GIFT_ANNOUNCE_MIN_TOTAL,
  };
}

/** A cena entra na fila de cenas da sala? Voo sem vídeo, não. */
export function giftSceneQueued(plan: GiftScenePlan): boolean {
  return plan.tier !== 'voo' || plan.miniVideo;
}

/* ---------------- fila de cenas sem descartar pago ----------------
 * Antes: fila FIFO com teto de 10 e o mais antigo caía em silêncio
 * (`slice(-9)`) — cena paga sumia sem ninguém saber. Agora:
 * - mesma cena (remetente+presente+destinatário) FUNDE somando
 *   quantidade e total, com contador de cenas fundidas;
 * - prioridade pelo total: cena do topo passa na frente de cena
 *   menor que ainda espera (a que já toca nunca é cortada);
 * - teto alto de entradas distintas; acima dele, as menores fundem
 *   numa entrada-resumo que preserva contagem e total — nada pago
 *   é descartado em silêncio, o contador aparece na tela. */

export interface QueuedGiftScene<E> {
  event: E;
  combo: number;
  key: number;
  /** Cenas pagas fundidas nesta entrada (1 = só ela). */
  mergedScenes: number;
  /** Total em cristais de tudo que esta entrada representa. */
  mergedTotal: number;
}

export const GIFT_SCENE_QUEUE_MAX = 24;

interface SceneEventLike {
  giftId: string;
  price: number;
  qty?: number;
  total?: number;
  fromName: string;
  fromPeerId?: string;
  toPeerId: string;
}

function sceneKey(e: SceneEventLike): string {
  return `${e.fromPeerId ?? e.fromName}|${e.giftId}|${e.toPeerId}`;
}

/**
 * Enfileira uma cena paga devolvendo a fila nova (não muta a atual).
 * Ordem: maior total primeiro; empate mantém a ordem de chegada.
 */
export function enqueueGiftScene<E extends SceneEventLike>(
  queue: readonly QueuedGiftScene<E>[],
  next: QueuedGiftScene<E>,
): QueuedGiftScene<E>[] {
  const key = sceneKey(next.event);
  const existing = queue.find((q) => sceneKey(q.event) === key);
  let out: QueuedGiftScene<E>[];
  if (existing) {
    // Fusão da mesma cena: quantidade/total somam, contador sobe.
    const qty = (existing.event.qty ?? 1) + (next.event.qty ?? 1);
    const merged: QueuedGiftScene<E> = {
      ...existing,
      event: { ...existing.event, qty, total: existing.event.price * qty },
      combo: Math.max(existing.combo, next.combo),
      mergedScenes: existing.mergedScenes + next.mergedScenes,
      mergedTotal: existing.mergedTotal + next.mergedTotal,
    };
    out = queue.map((q) => (q === existing ? merged : q));
  } else {
    out = [...queue, next];
  }
  // Prioridade estável pelo total representado.
  out = out
    .map((q, i) => ({ q, i }))
    .sort((a, b) => b.q.mergedTotal - a.q.mergedTotal || a.i - b.i)
    .map(({ q }) => q);
  // Acima do teto, funde as duas menores numa entrada-resumo: a
  // cena maior das duas continua sendo a que toca, e contagem +
  // total das duas ficam preservados no contador honesto.
  while (out.length > GIFT_SCENE_QUEUE_MAX) {
    const [smallest, second, ...rest] = [...out].reverse();
    const resumo: QueuedGiftScene<E> = {
      ...second,
      mergedScenes: second.mergedScenes + smallest.mergedScenes,
      mergedTotal: second.mergedTotal + smallest.mergedTotal,
    };
    out = [...rest.reverse(), resumo];
  }
  return out
    .map((q, i) => ({ q, i }))
    .sort((a, b) => b.q.mergedTotal - a.q.mergedTotal || a.i - b.i)
    .map(({ q }) => q);
}

/** Quantas cenas pagas esperam atrás da atual (contador honesto). */
export function queuedSceneCount<E>(
  queue: readonly QueuedGiftScene<E>[],
): number {
  return queue.reduce((sum, q) => sum + q.mergedScenes, 0);
}
