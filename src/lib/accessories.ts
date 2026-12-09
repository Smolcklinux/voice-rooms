import type { CSSProperties } from 'react';

/**
 * Catálogo de acessórios (Parte 3) — arte original em CSS/SVG, nada copiado
 * do SoulChill. Cada acessório é desenhado com gradientes e texto próprios.
 *
 * Categorias: Luz traseira, Molduras, Efeitos de Entrada, Assento de Mic,
 * Cartões de Sala e Janela de bate-papo. Um acessório por categoria por vez;
 * tocar veste, tocar de novo remove.
 *
 * Como se consegue: subindo de nível, completando o ciclo de tarefas
 * (60 corações em 3 dias) ou na loja (simulada, com moedas — sem pagamento
 * real). Os gratuitos já vêm com a conta.
 */

export type Unlock =
  | { type: 'free' }
  | { type: 'level'; level: number }
  | { type: 'cycle' }
  | { type: 'shop'; price: number }
  | { type: 'exclusive'; uid: string };

export interface AccessoryItem {
  id: string;
  name: string;
  desc: string;
  unlock: Unlock;
  /** Texto do selo/moldura na prévia. */
  badge: string;
  /** Fundo CSS da prévia. */
  bg: string;
  fg?: string;
  /** Classe CSS de animação (balões e molduras novos, loja) — aplicada na
   * prévia da mochila/loja e no uso real (chat e avatar). */
  animClass?: string;
  /** Arquivo Lottie (em public/animated-frames/) da moldura — animação
   * gratuita do LottieFiles, renderizada por cima da foto no AvatarBadge.
   * Só para molduras; sem ele a moldura usa o anel CSS de sempre. */
  lottie?: string;
}

export interface AccessoryCategory {
  id: string;
  label: string;
  hint: string;
  items: AccessoryItem[];
}

export const ACCESSORY_CATEGORIES: AccessoryCategory[] = [
  {
    id: 'backlight',
    label: 'Luz traseira',
    hint: 'Selo que aparece atrás do seu nome na sala.',
    items: [
      { id: 'pk-top2', name: 'Top 2 do PK', desc: 'Para quem chegou ao Top 2 do PK.', unlock: { type: 'level', level: 2 }, badge: 'Top 2', bg: 'linear-gradient(135deg,#3b82f6,#1e3a8a)' },
      { id: 'pk-king-4-10', name: 'Rei do PK 4-10', desc: 'Para quem ficou entre o 4º e o 10º lugar no PK.', unlock: { type: 'level', level: 3 }, badge: 'PK Rei', bg: 'linear-gradient(135deg,#ec4899,#7c3aed)' },
      { id: 'charm-4-10', name: 'Charme 4-10', desc: 'Para os mais queridos da semana.', unlock: { type: 'level', level: 5 }, badge: 'Charme', bg: 'linear-gradient(135deg,#f472b6,#a855f7)' },
      { id: 'pk-top3', name: 'Top 3 do PK', desc: 'Para quem chegou ao Top 3 do PK.', unlock: { type: 'level', level: 8 }, badge: 'Top 3', bg: 'linear-gradient(135deg,#f59e0b,#92400e)' },
      { id: 'pk-king-1', name: 'Rei do PK Top 1', desc: 'Só para o vencedor do PK.', unlock: { type: 'level', level: 10 }, badge: 'PK Rei', bg: 'linear-gradient(135deg,#fbbf24,#b45309)', fg: '#1e1710' },
    ],
  },
  {
    id: 'frame',
    label: 'Molduras',
    hint: 'Moldura ao redor do seu avatar.',
    items: [
      { id: 'frame-simple', name: 'Moldura simples', desc: 'Uma borda limpa no seu avatar.', unlock: { type: 'free' }, badge: 'Você', bg: '#1c2534' },
      { id: 'frame-purple', name: 'Moldura roxa', desc: 'Roxo profundo, a cor do app.', unlock: { type: 'level', level: 2 }, badge: 'Você', bg: '#7c3aed' },
      { id: 'frame-gold', name: 'Moldura dourada', desc: 'Dourada, para quem subiu de nível.', unlock: { type: 'level', level: 5 }, badge: 'Você', bg: '#e0a93e', fg: '#1e1710' },
      { id: 'frame-hearts', name: 'Moldura de corações', desc: 'Ganhe completando o ciclo de tarefas.', unlock: { type: 'cycle' }, badge: 'Você', bg: '#ec4899' },
      { id: 'frame-rainbow', name: 'Moldura arco-íris', desc: 'Todas as cores, para os mais dedicados.', unlock: { type: 'level', level: 10 }, badge: 'Você', bg: 'linear-gradient(135deg,#ef4444,#f59e0b,#10b981,#3b82f6,#a855f7)', animClass: 'avatar-frame-rainbow' },
      { id: 'frame-neon', name: 'Moldura neon', desc: 'Brilho neon na loja.', unlock: { type: 'shop', price: 500 }, badge: 'Você', bg: '#0ea5e9' },
      { id: 'frame-fofo', name: 'Moldura fofa', desc: 'Rosa com corações, pulsa de carinho. Animada.', unlock: { type: 'shop', price: 400 }, badge: 'Você', bg: 'linear-gradient(135deg,#f9a8d4,#ec4899)', animClass: 'avatar-frame-fofo' },
      { id: 'frame-ouro', name: 'Moldura dourada', desc: 'Dourado girando, para chamar atenção. Animada.', unlock: { type: 'shop', price: 700 }, badge: 'Você', bg: 'linear-gradient(135deg,#fde68a,#d97706)', fg: '#1e1710', animClass: 'avatar-frame-ouro' },
      { id: 'frame-neon-vivo', name: 'Moldura neon viva', desc: 'Neon pulsante em volta da foto. Animada.', unlock: { type: 'shop', price: 800 }, badge: 'Você', bg: '#0ea5e9', animClass: 'avatar-frame-neon' },
      { id: 'frame-natal', name: 'Moldura de Natal', desc: 'Verde e vermelho de Natal com neve caindo. Animada.', unlock: { type: 'shop', price: 900 }, badge: 'Você', bg: 'linear-gradient(135deg,#166534,#dc2626)', animClass: 'avatar-frame-natal' },
      { id: 'frame-lottie-asas', name: 'Moldura alada dourada', desc: 'Anel dourado com asas e estrela, animado. Arte do LottieFiles.', unlock: { type: 'shop', price: 600 }, badge: 'Você', bg: 'linear-gradient(135deg,#fde68a,#b45309)', fg: '#1e1710', lottie: 'asas.json' },
      { id: 'frame-lottie-estrelas', name: 'Moldura de estrelas douradas', desc: 'Anel dourado com estrelas cintilando. Animada. Arte do LottieFiles.', unlock: { type: 'shop', price: 700 }, badge: 'Você', bg: 'linear-gradient(135deg,#fde68a,#92400e)', fg: '#1e1710', lottie: 'estrelas.json' },
      { id: 'frame-lottie-real', name: 'Moldura real dourada', desc: 'Anel dourado com espirais e estrelas. Animada. Arte do LottieFiles.', unlock: { type: 'shop', price: 800 }, badge: 'Você', bg: 'linear-gradient(135deg,#fbbf24,#92400e)', fg: '#1e1710', lottie: 'real.json' },
      { id: 'frame-lottie-neon-rosa', name: 'Moldura neon rosa', desc: 'Anel neon rosa, ciano e branco girando. Animada. Criada pela IA Nemotron 3 Ultra.', unlock: { type: 'shop', price: 650 }, badge: 'Você', bg: 'linear-gradient(135deg,#ec4899,#22d3ee)', lottie: 'anel-neon-rosa.json' },
      { id: 'frame-lottie-por-do-sol', name: 'Moldura pôr do sol', desc: 'Anel em gradiente de pôr do sol se desenhando. Animada. Criada pela IA Nemotron 3 Ultra.', unlock: { type: 'shop', price: 750 }, badge: 'Você', bg: 'linear-gradient(135deg,#f97316,#a855f7)', lottie: 'anel-por-do-sol.json' },
      { id: 'frame-lottie-anel-duplo', name: 'Moldura anel duplo', desc: 'Dois anéis girando em sentidos opostos. Animada. Criada pela IA Nemotron 3 Ultra.', unlock: { type: 'shop', price: 850 }, badge: 'Você', bg: 'linear-gradient(135deg,#8b5cf6,#ec4899)', lottie: 'anel-duplo.json' },
      { id: 'frame-oficial', name: 'Moldura Fallou Oficial', desc: 'Só para o dono do Fallou. Anel que troca de cor, asas e o selo Fallou Oficial em LED mudando de cor. Exclusiva, não está à venda.', unlock: { type: 'exclusive', uid: '1' }, badge: 'Você', bg: 'linear-gradient(135deg,#a855f7,#f59e0b)', lottie: 'oficial-led.json' },
    ],
  },
  {
    id: 'entry',
    label: 'Efeitos de Entrada',
    hint: 'Animação quando você entra numa sala.',
    items: [
      { id: 'entry-glow', name: 'Brilho dourado', desc: 'Um brilho dourado ao entrar.', unlock: { type: 'level', level: 3 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#fbbf24,#92400e)', fg: '#1e1710' },
      { id: 'entry-stars', name: 'Chuva de estrelas', desc: 'Estrelas caindo na sua entrada.', unlock: { type: 'level', level: 8 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#312e81,#7c3aed)' },
      { id: 'entry-confetti', name: 'Confete', desc: 'Ganhe completando o ciclo de tarefas.', unlock: { type: 'cycle' }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#ec4899,#f59e0b)' },
      { id: 'entry-wave', name: 'Onda', desc: 'Uma onda suave na loja.', unlock: { type: 'shop', price: 300 }, badge: 'Entrando...', bg: 'linear-gradient(135deg,#0ea5e9,#14b8a6)' },
    ],
  },
  {
    id: 'seat',
    label: 'Assento de Mic',
    hint: 'Moldura do seu assento no palco.',
    items: [
      { id: 'seat-classic', name: 'Assento clássico', desc: 'O assento padrão do palco.', unlock: { type: 'free' }, badge: 'Nº 1', bg: '#1c2534' },
      { id: 'seat-neon', name: 'Assento neon', desc: 'Neon roxo no palco.', unlock: { type: 'level', level: 5 }, badge: 'Nº 1', bg: '#7c3aed' },
      { id: 'seat-flames', name: 'Assento em chamas', desc: 'Chamas na loja.', unlock: { type: 'shop', price: 800 }, badge: 'Nº 1', bg: 'linear-gradient(135deg,#ef4444,#f59e0b)' },
      { id: 'seat-throne', name: 'Trono dourado', desc: 'Um trono para quem chegou longe.', unlock: { type: 'level', level: 10 }, badge: 'Nº 1', bg: 'linear-gradient(135deg,#fbbf24,#b45309)', fg: '#1e1710' },
    ],
  },
  {
    id: 'card',
    label: 'Cartões de Sala',
    hint: 'Faixa no topo da sua sala.',
    items: [
      { id: 'card-forest', name: 'Floresta', desc: 'Verde calmo para a sua sala.', unlock: { type: 'free' }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#166534,#10b981)' },
      { id: 'card-stars', name: 'Noite estrelada', desc: 'O céu da noite na sua sala.', unlock: { type: 'level', level: 2 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#0b0f16,#312e81)' },
      { id: 'card-sunset', name: 'Pôr do sol', desc: 'O pôr do sol na sua sala.', unlock: { type: 'level', level: 5 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#f97316,#ec4899)' },
      { id: 'card-ocean', name: 'Oceano', desc: 'O azul do mar na loja.', unlock: { type: 'shop', price: 400 }, badge: 'Minha sala', bg: 'linear-gradient(135deg,#0369a1,#38bdf8)' },
    ],
  },
  {
    id: 'bubble',
    label: 'Janela de bate-papo',
    hint: 'Bolha das suas mensagens no chat da sala.',
    items: [
      { id: 'bubble-default', name: 'Bolha padrão', desc: 'A bolha normal do chat.', unlock: { type: 'free' }, badge: 'Oi, tudo bem?', bg: '#232f42' },
      { id: 'bubble-green', name: 'Bolha verde', desc: 'Verde suave no chat.', unlock: { type: 'level', level: 2 }, badge: 'Oi, tudo bem?', bg: '#166534' },
      { id: 'bubble-purple', name: 'Bolha roxa', desc: 'Roxo profundo no chat.', unlock: { type: 'level', level: 5 }, badge: 'Oi, tudo bem?', bg: '#6d28d9' },
      { id: 'bubble-pink', name: 'Bolha rosa', desc: 'Rosa na loja.', unlock: { type: 'shop', price: 200 }, badge: 'Oi, tudo bem?', bg: '#be185d' },
      { id: 'bubble-fofo', name: 'Bolha fofa', desc: 'Rosa com corações flutuando. Animada.', unlock: { type: 'shop', price: 300 }, badge: 'Oi, tudo bem?', bg: 'linear-gradient(135deg,#fbcfe8,#f472b6)', fg: '#831843', animClass: 'chat-bubble-fofo' },
      { id: 'bubble-ouro', name: 'Bolha dourada', desc: 'Dourado chamativo com brilho passando. Animada.', unlock: { type: 'shop', price: 600 }, badge: 'Oi, tudo bem?', bg: 'linear-gradient(135deg,#fde68a,#d97706)', fg: '#1e1710', animClass: 'chat-bubble-ouro' },
      { id: 'bubble-neon', name: 'Bolha neon', desc: 'Neon pulsante, não passa despercebida. Animada.', unlock: { type: 'shop', price: 800 }, badge: 'Oi, tudo bem?', bg: '#0f172a', animClass: 'chat-bubble-neon' },
      { id: 'bubble-natal', name: 'Bolha de Natal', desc: 'Verde e vermelho com neve caindo. Animada.', unlock: { type: 'shop', price: 900 }, badge: 'Feliz Natal!', bg: 'linear-gradient(135deg,#166534,#b91c1c)', animClass: 'chat-bubble-natal' },
    ],
  },
];

/** Itens gratuitos que já vêm com a conta. */
export function defaultOwned(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const cat of ACCESSORY_CATEGORIES) {
    out[cat.id] = cat.items.filter((i) => i.unlock.type === 'free').map((i) => i.id);
  }
  return out;
}

/** Concede automaticamente os acessórios desbloqueados por nível, ciclo ou exclusividade (só o UID certo). */
export function refreshUnlockedAccessories(
  level: number,
  cycleDone: boolean,
  state: { owned: Record<string, string[]>; equipped: Record<string, string> },
  uid?: string,
): { owned: Record<string, string[]>; equipped: Record<string, string> } {
  const next: Record<string, string[]> = { ...state.owned };
  let changed = false;
  for (const cat of ACCESSORY_CATEGORIES) {
    for (const item of cat.items) {
      const list = next[cat.id] ?? [];
      if (list.includes(item.id)) continue;
      const ok =
        item.unlock.type === 'free' ||
        (item.unlock.type === 'level' && level >= item.unlock.level) ||
        (item.unlock.type === 'cycle' && cycleDone) ||
        (item.unlock.type === 'exclusive' && uid !== undefined && item.unlock.uid === uid);
      if (ok) {
        next[cat.id] = [...list, item.id];
        changed = true;
      }
    }
  }
  return changed ? { owned: next, equipped: state.equipped } : state;
}

export function unlockLabel(item: AccessoryItem): string {
  switch (item.unlock.type) {
    case 'free':
      return 'Grátis';
    case 'level':
      return `Nível ${item.unlock.level}`;
    case 'cycle':
      return 'Ciclo de tarefas';
    case 'shop':
      return `${item.unlock.price} moedas`;
    case 'exclusive':
      return 'Exclusivo';
  }
}

/** Acha um item do catálogo pela categoria e id. */
export function findAccessory(category: string, id: string): AccessoryItem | null {
  return ACCESSORY_CATEGORIES.find((c) => c.id === category)?.items.find((i) => i.id === id) ?? null;
}

/**
 * Classe CSS do balão de chat vestido (id do catálogo). Balões novos
 * (fofo/ouro/neon/natal) são animados; balões antigos de cor sólida usam
 * só o fundo (bubbleStyleFor). Sem balão = '' (visual padrão do chat).
 */
export function bubbleClassFor(bubbleId?: string | null): string {
  if (!bubbleId) return '';
  return findAccessory('bubble', bubbleId)?.animClass ?? '';
}

/** Fundo inline do balão (para os antigos de cor sólida, sem animação). */
export function bubbleStyleFor(bubbleId?: string | null): CSSProperties | undefined {
  if (!bubbleId) return undefined;
  const item = findAccessory('bubble', bubbleId);
  if (!item || item.animClass) return undefined;
  return { background: item.bg, color: item.fg ?? '#eef1f6' };
}

/**
 * Classe CSS da moldura de avatar vestida (id do catálogo). Molduras
 * novas (fofa/dourada/neon-viva/natal) são animadas; molduras antigas
 * ganham um anel estático na cor do item. Sem moldura = ''.
 */
export function frameClassFor(frameId?: string | null): string {
  if (!frameId) return '';
  return findAccessory('frame', frameId)?.animClass ?? 'avatar-frame-static';
}

/** Cor do anel estático (molduras antigas sem animação). */
export function frameColorFor(frameId?: string | null): string | undefined {
  if (!frameId) return undefined;
  const item = findAccessory('frame', frameId);
  if (!item || item.animClass) return undefined;
  return item.bg;
}

/**
 * Arquivo Lottie (em public/animated-frames/) da moldura vestida — só
 * para as molduras novas do LottieFiles. Sem ele, a moldura usa o anel
 * CSS de sempre. O arquivo é buscado sob demanda, nunca entra no pacote
 * JavaScript do app.
 */
export function frameLottieFor(frameId?: string | null): string | undefined {
  if (!frameId) return undefined;
  return findAccessory('frame', frameId)?.lottie;
}
