/**
 * Dado do Ludo (Criador B) — puro.
 *
 * NEUTRO ANTES DE ROLAR: valor 0 (ainda não rolou / vez nova)
 * NÃO mostra a face 1. O cubo fica numa pose isométrica
 * (três faces visíveis, nenhuma de frente), que ninguém lê
 * como resultado. Só depois da rolagem ele pousa de frente
 * no valor recebido.
 *
 * PROVENIÊNCIA HONESTA: o valor pode vir do servidor ou do
 * fallback local. A tela mostra de onde veio — nunca chama
 * dado local de "do servidor". Ver README: a RPC 092 atual
 * NÃO é segura para publicar (qualquer membro fresco da sala
 * pode pré-rolar seqs futuros e ler os valores / queimar seq);
 * sem SQL novo aprovado, o fallback é o dado criptográfico
 * local da autoridade, rotulado como local.
 */

export type DiceSource = 'servidor' | 'local';

export interface DiceResult {
  value: number;
  source: DiceSource;
}

/** Pose neutra: isométrica, nenhuma face de frente. */
export const DICE_NEUTRAL_ROTATION = { rx: -24, ry: 34 };

/** Rotação final que traz a face do valor para a frente.
 * Faces opostas somam 7 (1/6, 2/5, 3/4), como dado de verdade. */
export const DICE_ROTATION: Record<number, { rx: number; ry: number }> = {
  1: { rx: 0, ry: 0 },
  2: { rx: 0, ry: -90 },
  3: { rx: -90, ry: 0 },
  4: { rx: 90, ry: 0 },
  5: { rx: 0, ry: 90 },
  6: { rx: 0, ry: 180 },
};

export const isDiceValue = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 6;

/** 0/inválido = neutro (nunca face 1 disfarçada de resultado). */
export function diceRotation(value: number): { rx: number; ry: number; neutral: boolean } {
  if (!isDiceValue(value)) return { ...DICE_NEUTRAL_ROTATION, neutral: true };
  return { ...DICE_ROTATION[value], neutral: false };
}

export function diceLabel(value: number, source?: DiceSource): string {
  if (!isDiceValue(value)) return 'Dado ainda não rolado';
  return source === 'local'
    ? `Dado: ${value} (sorteio local)`
    : source === 'servidor'
      ? `Dado: ${value} (sorteio do servidor)`
      : `Dado: ${value}`;
}

export const diceSourceLabel = (source: DiceSource): string =>
  source === 'servidor' ? 'Dado do servidor' : 'Dado local (servidor pendente)';

/** Dado criptográfico local (fallback honesto), sem viés de módulo. */
export function rollLocalDie(
  random: (buf: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> =
    (buf) => globalThis.crypto.getRandomValues(buf),
): number {
  const buf = new Uint8Array(1);
  for (;;) {
    random(buf);
    if (buf[0] < 252) return (buf[0] % 6) + 1; // 252 = maior múltiplo de 6 ≤ 256
  }
}

/**
 * Resolve a rolagem: valor válido do servidor manda; qualquer
 * outra coisa (null, fora de 1..6, erro) cai no fallback local
 * ROTULADO. Nunca inventa proveniência.
 */
export function resolveDiceRoll(serverValue: unknown): DiceResult {
  if (isDiceValue(serverValue)) return { value: serverValue, source: 'servidor' };
  return { value: rollLocalDie(), source: 'local' };
}

export const DICE_SOUND_KEY = 'fallou.ludoSound';
export function diceSoundOn(
  storage: Pick<Storage, 'getItem'> | null =
    typeof localStorage !== 'undefined' ? localStorage : null,
): boolean {
  try {
    return storage?.getItem(DICE_SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}
