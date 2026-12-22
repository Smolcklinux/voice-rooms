/**
 * Visual aprovado do Ludo B (protótipo 89/100) — constantes puras,
 * sem React, para o componente e os testes usarem a mesma fonte.
 *
 * Cores Fallou do protótipo aprovado: azul, vermelho, verde e
 * amarelo-dourado. Nada de laranja nem âmbar (o integrado tinha
 * #f59e0b na cadeirinha amarela, anel #b45309 na peça e
 * text-amber-300 no relógio da vez).
 */

/** Cor principal por cadeirinha: duplas 0+2 (azul/verde) x 1+3
 * (vermelho/amarelo), cantos opostos. */
export const LUDO_COLORS = ['#3b6fe0', '#e0483e', '#2fae5f', '#f0b41c'];

/** Par claro/escuro de cada cor: pedestal esmaltado, base do canto
 * e reta final usam o degradê do protótipo aprovado. */
export const LUDO_COLOR_PAIRS: [string, string][] = [
  ['#6d97ef', '#2c56c4'], // azul (Misterioso)
  ['#f08076', '#cf352b'], // vermelho (Ousado)
  ['#5cc98a', '#21914c'], // verde (Astuto)
  ['#ffd35c', '#e09d08'], // amarelo (Energético)
];

/** Dourado do aro do pedestal, do filete da moldura e do medalhão. */
export const LUDO_GOLD = '#f5c451';
export const LUDO_GOLD_LIGHT = '#ffdf8e';

/** Pet oficial pintado de cada cadeirinha (mesma dupla cor/pet do
 * aprovado: Misterioso azul, Ousado vermelho, Astuto verde,
 * Energético amarelo). */
export const LUDO_SEAT_PETS = ['misterioso', 'ousado', 'astuto', 'energetico'];

/** Casas seguras com estrela dourada (coordenadas do protótipo). */
export const LUDO_SAFE_CELLS: [number, number][] = [
  [6, 2], [2, 6], [2, 8], [6, 12], [8, 12], [12, 8], [12, 6], [8, 2],
];

export interface LudoFanSpot {
  /** Deslocamento horizontal do leque, em % da largura do tabuleiro. */
  dx: number;
  /** Deslocamento vertical do leque, em % da largura do tabuleiro. */
  dy: number;
  /** Escala da peça: quanto mais gente na casa, menor a peça. */
  scale: number;
  /** Inclinação do leque, em graus. */
  rot: number;
}

/**
 * Leque da mesma casa (sem captura): peças dividem a casa lado a
 * lado, menores e em arco, em vez de empilhar uma sobre a outra.
 * `count` = quantas peças estão na casa; `idx` = posição desta.
 */
export function ludoFanLayout(count: number, idx: number): LudoFanSpot {
  if (count <= 1) return { dx: 0, dy: 0, scale: 1, rot: 0 };
  if (count === 2) {
    return idx === 0
      ? { dx: -2.3, dy: 0.35, scale: 0.86, rot: -7 }
      : { dx: 2.3, dy: 0.35, scale: 0.86, rot: 7 };
  }
  if (count === 3) {
    const spots: LudoFanSpot[] = [
      { dx: -3.1, dy: 0.55, scale: 0.77, rot: -10 },
      { dx: 0, dy: -0.75, scale: 0.77, rot: 0 },
      { dx: 3.1, dy: 0.55, scale: 0.77, rot: 10 },
    ];
    return spots[idx] ?? spots[1];
  }
  if (count === 4) {
    const spots: LudoFanSpot[] = [
      { dx: -3.5, dy: 0.85, scale: 0.69, rot: -12 },
      { dx: -1.2, dy: -0.55, scale: 0.69, rot: -4 },
      { dx: 1.2, dy: -0.55, scale: 0.69, rot: 4 },
      { dx: 3.5, dy: 0.85, scale: 0.69, rot: 12 },
    ];
    return spots[idx] ?? spots[1];
  }
  // 5+ peças: grade compacta centrada na casa.
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  return {
    dx: ((idx % cols) - (cols - 1) / 2) * 2.6,
    dy: (Math.floor(idx / cols) - (rows - 1) / 2) * 2.6,
    scale: 0.57,
    rot: 0,
  };
}

/** Tutorial de 3 passos do aprovado (acende conforme o estado). */
export const LUDO_TUTORIAL_STEPS = [
  { title: 'Role o dado', text: 'Toque em Rolar.' },
  { title: 'Toque no pet', text: 'Ele anda as casas.' },
  { title: 'Chegue ao centro', text: 'Todos no centro vencem.' },
] as const;

export const LUDO_NO_CAPTURE_TEXT =
  'Caiu na mesma casa? Sem captura: vocês só dividem a casa, lado a lado. Ninguém volta pra base.';
